import { useEffect, useMemo, useState, type FormEvent } from 'react'
import type { User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'

type Player = { id: string; first: string; last: string; attended: number; late: number; missed: number; player16?: number; registered: boolean; selectionRank?: number | null; signupTime?: string }
type Profile = { id: string; first_name: string; last_name: string; status: 'pending' | 'approved' | 'rejected'; role: 'player' | 'manager' }
type AttendanceStatus = 'attended' | 'late' | 'player_16' | 'no_show' | 'excused'
type ManagerMatch = { id: string; week_start: string; status: string; players: Array<Player & { result: string; attendanceStatus: AttendanceStatus | null; goalsInput: string; assistsInput: string }> }
type LeaderboardRow = { player_id: string; first_name: string; last_name: string; total: number; place: number }
type LeaderboardSnapshot = { previous_ready: boolean; previous_has_data: boolean; current_has_data: boolean; current_month: string; previous_month: string; current_goals: LeaderboardRow[]; current_assists: LeaderboardRow[]; previous_goals: LeaderboardRow[]; previous_assists: LeaderboardRow[] }
type WeatherHour = { time: string; temperature: number; apparentTemperature: number | null; weatherCode: number; precipitationProbability: number | null; windSpeed: number | null }
type WeatherForecast = { hours: WeatherHour[] }
type MatchGamePlayer = { player_id: string; first_name: string; last_name: string; rank: number | null; goals: number; assists: number }
type MatchGameEvent = { id: string; scorer_id: string; scorer_name: string; assister_id: string | null; assister_name: string | null; event_type: 'goal' | 'assist'; reported_by: string; created_at: string; edited_by?: string | null; edited_at?: string | null }
type MatchGamePage = { match_id: string | null; week_start: string; status: string; opens_at: string; game_open: boolean; can_report: boolean; is_manager: boolean; players: MatchGamePlayer[]; events: MatchGameEvent[] }
type PendingGameEvent = { scorerId: string; assisterId: string | null; eventId: string; previousAt: string }
type AuthStep = 'credentials' | 'forgot-password' | 'reset-email-sent' | 'choose-password' | 'password-updated'

function buildMatchLeaderboard(players: MatchGamePlayer[], metric: 'goals' | 'assists'): LeaderboardRow[] {
  const ranked = players
    .filter((player) => player[metric] > 0)
    .sort((a, b) => b[metric] - a[metric] || a.first_name.localeCompare(b.first_name, 'he') || a.last_name.localeCompare(b.last_name, 'he'))
  let place = 0
  let previousTotal = -1
  return ranked.map((player, index) => {
    if (player[metric] !== previousTotal) place = index + 1
    previousTotal = player[metric]
    return { player_id: player.player_id, first_name: player.first_name, last_name: player.last_name, total: player[metric], place }
  })
}

const weatherForecastCache = new Map<string, { fetchedAt: number; forecast: WeatherForecast }>()
const WEATHER_CACHE_DURATION_MS = 60 * 60 * 1000

function getWeatherDescription(code: number) {
  if (code === 0) return 'בהיר'
  if (code <= 2) return 'מעונן חלקית'
  if (code === 3) return 'מעונן'
  if (code <= 48) return 'ערפל'
  if (code <= 55) return 'טפטוף'
  if (code <= 57) return 'טפטוף קופא'
  if (code <= 65) return 'גשם'
  if (code <= 67) return 'גשם קופא'
  if (code <= 77) return 'שלג'
  if (code <= 82) return 'ממטרים'
  if (code <= 86) return 'ממטרי שלג'
  return 'סופת רעמים'
}

function getWindStrength(speedKmh: number) {
  if (speedKmh <= 19) return 'חלשה'
  if (speedKmh <= 28) return 'מתונה'
  return 'חזקה'
}

function getWeatherIcon(code: number) {
  if (code === 0) return '☀'
  if (code <= 2) return '◐'
  if (code <= 3) return '☁'
  if (code <= 48) return '≋'
  if (code <= 67 || (code >= 80 && code <= 82)) return '☂'
  if (code <= 77 || code <= 86) return '❄'
  return '⚡'
}

async function loadWeatherForecast(date: string): Promise<WeatherForecast> {
  const cachedForecast = weatherForecastCache.get(date)
  if (cachedForecast && Date.now() - cachedForecast.fetchedAt < WEATHER_CACHE_DURATION_MS) return cachedForecast.forecast
  try {
    const storedForecast = localStorage.getItem(`football-weather-v3-${date}`)
    if (storedForecast) {
      const parsed = JSON.parse(storedForecast) as { fetchedAt?: number; forecast?: WeatherForecast }
      if (typeof parsed.fetchedAt === 'number' && Date.now() - parsed.fetchedAt < WEATHER_CACHE_DURATION_MS && parsed.forecast?.hours?.length === 3) {
        weatherForecastCache.set(date, { fetchedAt: parsed.fetchedAt, forecast: parsed.forecast })
        return parsed.forecast
      }
      localStorage.removeItem(`football-weather-v3-${date}`)
    }
  } catch {
    // Browsers that block local storage can still use the forecast for this page session.
  }

  const query = new URLSearchParams({
    latitude: '32.1722',
    longitude: '35.0978',
    hourly: 'temperature_2m,apparent_temperature,weather_code,precipitation_probability,wind_speed_10m',
    timezone: 'Asia/Jerusalem',
    start_date: date,
    end_date: date,
  })
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${query}`)
  if (!response.ok) throw new Error('Weather forecast request failed')

  const data = await response.json() as {
    hourly?: { time?: string[]; temperature_2m?: number[]; apparent_temperature?: number[]; weather_code?: number[]; precipitation_probability?: number[]; wind_speed_10m?: number[] }
  }
  const times = data.hourly?.time ?? []
  const temperatures = data.hourly?.temperature_2m ?? []
  const apparentTemperatures = data.hourly?.apparent_temperature ?? []
  const weatherCodes = data.hourly?.weather_code ?? []
  const precipitationProbabilities = data.hourly?.precipitation_probability ?? []
  const windSpeeds = data.hourly?.wind_speed_10m ?? []
  const hours = ['21:00', '22:00', '23:00'].flatMap((time) => {
    const index = times.findIndex((forecastTime) => forecastTime === `${date}T${time}`)
    if (index < 0 || temperatures[index] == null || weatherCodes[index] == null) return []
    return [{ time, temperature: Math.round(temperatures[index]), apparentTemperature: apparentTemperatures[index] == null ? null : Math.round(apparentTemperatures[index]), weatherCode: weatherCodes[index], precipitationProbability: precipitationProbabilities[index] ?? null, windSpeed: windSpeeds[index] == null ? null : Math.round(windSpeeds[index]) }]
  })
  if (hours.length !== 3) throw new Error('Weather forecast hours are incomplete')

  const forecast: WeatherForecast = { hours }
  weatherForecastCache.set(date, { fetchedAt: Date.now(), forecast })
  try {
    localStorage.setItem(`football-weather-v3-${date}`, JSON.stringify({ fetchedAt: Date.now(), forecast }))
  } catch {
    // The in-memory cache still prevents repeated requests while the page stays open.
  }
  return forecast
}

function isValidStatInput(value: string) {
  return value === '' || (/^\d+$/.test(value) && Number(value) <= 14)
}

function getJerusalemTimestamp(week: string, hour: number) {
  const [year, month, day] = week.split('-').map(Number)
  const desiredLocalAsUtc = Date.UTC(year, month - 1, day, hour)
  let timestamp = desiredLocalAsUtc
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const parts = formatter.formatToParts(new Date(timestamp))
    const value = (type: string) => Number(parts.find((part) => part.type === type)?.value)
    const renderedLocalAsUtc = Date.UTC(value('year'), value('month') - 1, value('day'), value('hour'), value('minute'), value('second'))
    timestamp += desiredLocalAsUtc - renderedLocalAsUtc
  }

  return timestamp
}

function formatWeekDate(week: string | null, offsetDays = 0) {
  if (!week) return ''
  const date = new Date(`${week}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + offsetDays)
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }).format(date)
}

function formatMonthLabel(month: string | undefined) {
  if (!month) return 'טוען…'
  return new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${month}T12:00:00Z`))
}

function getPriorityPoints(player: Player) {
  return player.attended * 0.5 + player.late * 0.75 + player.missed + (player.player16 ?? 0) * 0.25
}

function formatPriorityPoints(player: Player) {
  return String(Number(getPriorityPoints(player).toFixed(2))) + ' נק׳'
}

function PriorityScore({ player }: { player: Player }) {
  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const tooltipId = 'priority-details-' + player.id
  const player16 = player.player16 ?? 0

  return <span className="player-priority" onMouseEnter={() => setOpen(true)} onMouseLeave={() => { if (!pinned) setOpen(false) }} onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setOpen(false)
      setPinned(false)
    }
  }} onKeyDown={(event) => {
    if (event.key === 'Escape') {
      setOpen(false)
      setPinned(false)
    }
  }}>
    <button type="button" className="player-priority-trigger" aria-label={'פירוט ניקוד קדימות: ' + formatPriorityPoints(player)} aria-expanded={open} aria-describedby={open ? tooltipId : undefined} onClick={() => {
      const nextPinned = !pinned
      setPinned(nextPinned)
      setOpen(nextPinned)
    }}>{formatPriorityPoints(player)}</button>
    {open && <span id={tooltipId} className="player-priority-popover" role="tooltip">
      <span className="player-priority-breakdown"><span>הגעות (0.5)</span><strong>{player.attended}</strong></span>
      <span className="player-priority-breakdown"><span>איחורים (0.75)</span><strong>{player.late}</strong></span>
      <span className="player-priority-breakdown"><span>הברזות (1)</span><strong>{player.missed}</strong></span>
      <span className="player-priority-breakdown"><span>שחקן 16 (0.25)</span><strong>{player16}</strong></span>
      <span className="player-priority-divider" aria-hidden="true" />
      <span className="player-priority-total"><span>סה״כ נק׳</span><strong>{formatPriorityPoints(player)}</strong></span>
    </span>}
  </span>
}

function formatRelativeMonthLabel(now: Date, offset: number) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit' }).formatToParts(now)
  const year = Number(parts.find((part) => part.type === 'year')?.value)
  const month = Number(parts.find((part) => part.type === 'month')?.value)
  const date = new Date(Date.UTC(year, month - 1 + offset, 1, 12))
  return formatMonthLabel(date.toISOString().slice(0, 10))
}

const initialPlayers: Player[] = [
  { id: 'demo-1', first: 'איתי', last: 'כהן', attended: 2, late: 0, missed: 0, registered: true },
  { id: 'demo-2', first: 'נועם', last: 'לוי', attended: 4, late: 0, missed: 1, registered: false },
  { id: 'demo-3', first: 'דניאל', last: 'פרץ', attended: 1, late: 0, missed: 0, registered: true },
  { id: 'demo-4', first: 'עומר', last: 'מזרחי', attended: 3, late: 0, missed: 0, registered: false },
]
const FALLBACK_SIGNUP_CAPACITY = 15

function App() {
  const live = Boolean(supabase)
  const [now, setNow] = useState(() => new Date())
  const [weatherForecast, setWeatherForecast] = useState<WeatherForecast | null>(null)
  const [weatherLoading, setWeatherLoading] = useState(false)
  const [weatherUnavailable, setWeatherUnavailable] = useState(false)
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [players, setPlayers] = useState(initialPlayers)
  const [rosterFinalized, setRosterFinalized] = useState(false)
  const [registered, setRegistered] = useState(true)
  const [registrationOpen, setRegistrationOpen] = useState(true)
  const [currentMatchId, setCurrentMatchId] = useState<string | null>(null)
  const [currentMatchStatus, setCurrentMatchStatus] = useState<string | null>(null)
  const [signupCapacity, setSignupCapacity] = useState(FALLBACK_SIGNUP_CAPACITY)
  const [openSignupWeek, setOpenSignupWeek] = useState<string | null>(null)
  const [showJoin, setShowJoin] = useState(false)
  const [authMode, setAuthMode] = useState<'join' | 'login'>('join')
  const [authStep, setAuthStep] = useState<AuthStep>('credentials')
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [passwordConfirmation, setPasswordConfirmation] = useState('')
  const [community, setCommunity] = useState(false)
  const [requestSent, setRequestSent] = useState(false)
  const [needsEmailConfirmation, setNeedsEmailConfirmation] = useState(false)
  const [formError, setFormError] = useState('')
  const [notice, setNotice] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [showManager, setShowManager] = useState(false)
  const [showGame, setShowGame] = useState(false)
  const [gamePage, setGamePage] = useState<MatchGamePage | null>(null)
  const [gameLoading, setGameLoading] = useState(false)
  const [pendingGameEvent, setPendingGameEvent] = useState<PendingGameEvent | null>(null)
  const [gameActionBusy, setGameActionBusy] = useState(false)
  const [showGoalEventModal, setShowGoalEventModal] = useState(false)
  const [goalScorerId, setGoalScorerId] = useState('')
  const [goalAssisterId, setGoalAssisterId] = useState('')
  const [editingGameEvent, setEditingGameEvent] = useState<MatchGameEvent | null>(null)
  const [openMemberMenuId, setOpenMemberMenuId] = useState<string | null>(null)
  const [showAddPlayer, setShowAddPlayer] = useState(false)
  const [addPlayerCandidates, setAddPlayerCandidates] = useState<Profile[]>([])
  const [addPlayerSelection, setAddPlayerSelection] = useState<Profile | null>(null)
  const [addPlayerConfirmation, setAddPlayerConfirmation] = useState<Profile | null>(null)
  const [addingPlayer, setAddingPlayer] = useState(false)
  const [pendingMembers, setPendingMembers] = useState<Profile[]>([])
  const [approvedMembers, setApprovedMembers] = useState<Profile[]>([])
  const [managerMatches, setManagerMatches] = useState<ManagerMatch[]>([])
  const [savingAttendanceDrafts, setSavingAttendanceDrafts] = useState<Set<string>>(() => new Set())
  const [showStats, setShowStats] = useState(false)
  const [leaderboards, setLeaderboards] = useState<LeaderboardSnapshot | null>(null)
  const [leaderboardsLoading, setLeaderboardsLoading] = useState(false)
  const [leaderboardsError, setLeaderboardsError] = useState(false)
  const [busy, setBusy] = useState(false)

  const canRemoveWeeklySignup = profile?.role === 'manager' && profile.status === 'approved' && currentMatchId !== null && !registrationOpen && rosterFinalized && currentMatchStatus === 'selected'
  const canAddWeeklyPlayer = canRemoveWeeklySignup
  const registeredCount = useMemo(() => players.filter((player) => player.registered).length, [players])
  const selectedPlayers = useMemo(() => players.filter((player) => player.selectionRank != null && player.selectionRank <= signupCapacity).sort((a, b) => a.selectionRank! - b.selectionRank!), [players, signupCapacity])
  const additionalPlayers = useMemo(() => players.filter((player) => player.selectionRank != null && player.selectionRank > signupCapacity).sort((a, b) => a.selectionRank! - b.selectionRank!), [players, signupCapacity])
  const rankedOpenPlayers = useMemo(() => [...players].sort((a, b) => (a.selectionRank ?? Number.MAX_SAFE_INTEGER) - (b.selectionRank ?? Number.MAX_SAFE_INTEGER) || (a.signupTime ?? '').localeCompare(b.signupTime ?? '')), [players])
  const gameGoalLeaderboard = useMemo(() => buildMatchLeaderboard(gamePage?.players ?? [], 'goals'), [gamePage?.players])
  const gameAssistLeaderboard = useMemo(() => buildMatchLeaderboard(gamePage?.players ?? [], 'assists'), [gamePage?.players])
  const alphabeticalGamePlayers = useMemo(() => [...(gamePage?.players ?? [])].sort((a, b) => a.first_name.localeCompare(b.first_name, 'he') || a.last_name.localeCompare(b.last_name, 'he')), [gamePage?.players])
  const latestClosedMatch = useMemo(() => managerMatches[0]?.status !== 'signup' ? managerMatches[0] : undefined, [managerMatches])
  const nextSignupBoundary = useMemo(() => {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now)
    const value = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(value('weekday'))
    const hour = Number(value('hour'))
    const isOpen = day === 0 && hour >= 9 && hour < 21
    const isPreparingSignup = (day === 6 && hour >= 21) || (day === 0 && hour < 9)
    const daysUntilBoundary = isOpen ? 0 : day === 0 ? (hour < 9 ? 0 : 7) : 7 - day
    const boundary = new Date(Date.UTC(Number(value('year')), Number(value('month')) - 1, Number(value('day')) + daysUntilBoundary, isOpen ? 21 : 9))
    const weekStart = new Date(Date.UTC(Number(value('year')), Number(value('month')) - 1, Number(value('day')) - day))
    if (day === 6 && isPreparingSignup) weekStart.setUTCDate(weekStart.getUTCDate() + 7)
    if (day === 0 && hour < 9 && !isPreparingSignup) weekStart.setUTCDate(weekStart.getUTCDate() - 7)
    const cycleWeekStart = `${weekStart.getUTCFullYear()}-${String(weekStart.getUTCMonth() + 1).padStart(2, '0')}-${String(weekStart.getUTCDate()).padStart(2, '0')}`
    const formattedDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }).format(boundary)
    return { isOpen, isPreparingSignup, isClosingHour: day === 0 && hour === 21, date: formattedDate, time: isOpen ? '21:00' : '09:00', weekStart: cycleWeekStart }
  }, [now])
  const signupCountdown = useMemo(() => {
    if (!nextSignupBoundary.isPreparingSignup) return null
    const target = getJerusalemTimestamp(nextSignupBoundary.weekStart, 9)
    const totalSeconds = Math.max(0, Math.floor((target - now.getTime()) / 1000))
    const hours = String(Math.floor(totalSeconds / 3600)).padStart(2, '0')
    const minutes = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0')
    const seconds = String(totalSeconds % 60).padStart(2, '0')
    return { value: hours + ':' + minutes + ':' + seconds, hours, minutes, seconds }
  }, [nextSignupBoundary.isPreparingSignup, nextSignupBoundary.weekStart, now])

  const displayedSignupBoundary = useMemo(() => {
    if (registrationOpen && openSignupWeek) return { label: 'סגירת ההרשמה', date: formatWeekDate(openSignupWeek), time: '21:00' }
    if (!registrationOpen && nextSignupBoundary.isOpen) return { label: 'פתיחת הרשמה הבאה', date: formatWeekDate(nextSignupBoundary.weekStart, 7), time: '09:00' }
    return { label: nextSignupBoundary.isOpen ? 'סגירת ההרשמה' : 'פתיחת הרשמה הבאה', date: nextSignupBoundary.date, time: nextSignupBoundary.time }
  }, [registrationOpen, openSignupWeek, nextSignupBoundary])
  const rosterWeek = registrationOpen && openSignupWeek ? openSignupWeek : nextSignupBoundary.weekStart
  const gamePageWeek = useMemo(() => {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now)
    const value = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(value('weekday'))
    const hour = Number(value('hour'))
    const weekStart = new Date(Date.UTC(Number(value('year')), Number(value('month')) - 1, Number(value('day'))))
    weekStart.setUTCDate(weekStart.getUTCDate() - day - (day === 0 && hour < 9 ? 7 : 0))
    return `${weekStart.getUTCFullYear()}-${String(weekStart.getUTCMonth() + 1).padStart(2, '0')}-${String(weekStart.getUTCDate()).padStart(2, '0')}`
  }, [now])
  const weatherDate = useMemo(() => {
    if (!rosterWeek) return null
    const monday = new Date(`${rosterWeek}T12:00:00Z`)
    monday.setUTCDate(monday.getUTCDate() + 1)
    return monday.toISOString().slice(0, 10)
  }, [rosterWeek])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!weatherDate) return
    let active = true
    setWeatherForecast(null)
    setWeatherLoading(true)
    setWeatherUnavailable(false)
    loadWeatherForecast(weatherDate).then((forecast) => {
      if (active) setWeatherForecast(forecast)
    }).catch(() => {
      if (active) {
        setWeatherForecast(null)
        setWeatherUnavailable(true)
      }
    }).finally(() => {
      if (active) setWeatherLoading(false)
    })
    return () => { active = false }
  }, [weatherDate])

  useEffect(() => {
    if (registrationOpen || !nextSignupBoundary.isClosingHour) return
    const timer = window.setTimeout(() => setRefreshKey((value) => value + 1), 10_000)
    return () => window.clearTimeout(timer)
  }, [registrationOpen, nextSignupBoundary.isClosingHour])

  useEffect(() => {
    if (!supabase) {
      setRegistrationOpen(nextSignupBoundary.isOpen)
      return
    }
    let active = true
    Promise.all([supabase.rpc('signup_week_for_now'), supabase.rpc('signup_capacity')]).then(([signupResponse, capacityResponse]) => {
      if (active && !signupResponse.error) {
        const week = signupResponse.data as string | null
        setOpenSignupWeek(week)
        setRegistrationOpen(Boolean(week))
      }
      if (active && !capacityResponse.error && typeof capacityResponse.data === 'number') setSignupCapacity(capacityResponse.data)
    })
    return () => { active = false }
  }, [nextSignupBoundary.isOpen, refreshKey])

  useEffect(() => {
    if (!supabase) return
    let active = true
    supabase.auth.getSession().then(({ data }) => {
      if (active) setUser(data.session?.user ?? null)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setUser(session?.user ?? null)
      setProfile(null)
      if (event === 'PASSWORD_RECOVERY') {
        setAuthMode('login')
        setAuthStep('choose-password')
        setRequestSent(false)
        setPassword('')
        setPasswordConfirmation('')
        setFormError('')
        setShowJoin(true)
      }
    })
    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!supabase || !user) {
      setProfile(null)
      return
    }
    let active = true
    supabase.from('profiles').select('id, first_name, last_name, status, role').eq('id', user.id).maybeSingle()
      .then(({ data }) => { if (active) setProfile(data as Profile | null) })
    return () => { active = false }
  }, [user])

  useEffect(() => {
    if (!supabase) {
      setPlayers(initialPlayers)
      setRegistered(true)
      setRegistrationOpen(true)
      return
    }
    if (!user) {
      setPlayers([])
      setRegistered(false)
      setRosterFinalized(false)
      setCurrentMatchId(null)
      setCurrentMatchStatus(null)
      return
    }
    let active = true
    async function loadWeek() {
      setPlayers([])
      setRegistered(false)
      setRosterFinalized(false)
      setCurrentMatchId(null)
      setCurrentMatchStatus(null)
      const openResponse = await supabase!.rpc('signup_week_for_now')
      if (!active) return
      if (openResponse.error) {
        setNotice('לא הצלחנו לטעון את מצב ההרשמה כרגע.')
        return
      }
      const openWeek = openResponse.data as string | null
      setRegistrationOpen(Boolean(openWeek))
      setOpenSignupWeek(openWeek)
      const weekToLoad = openWeek ?? rosterWeek
      if (!weekToLoad) return
      const { data: match, error: matchError } = await supabase!.from('matches').select('id, status').eq('week_start', weekToLoad).maybeSingle()
      if (!active) return
      if (matchError || !match) {
        setPlayers([])
        setRegistered(false)
        setRosterFinalized(false)
        setCurrentMatchId(null)
        setCurrentMatchStatus(null)
        return
      }
      setCurrentMatchId(match.id)
      setCurrentMatchStatus(match.status)
      const { data: entries, error: entriesError } = await supabase!.from('match_entries')
        .select('player_id, result, selection_rank, signed_up_at').eq('match_id', match.id).is('cancelled_at', null)
      if (!active) return
      if (entriesError || !entries) return
      setRegistered(entries.some((entry) => entry.player_id === user!.id))
      const selectionComplete = match.status !== 'signup'
      setRosterFinalized(!nextSignupBoundary.isPreparingSignup && (match.status === 'selected' || match.status === 'completed'))
      const visibleEntries = openWeek ? entries : nextSignupBoundary.isPreparingSignup ? [] : selectionComplete ? entries : []
      const ids = visibleEntries.map((entry) => entry.player_id)
      if (!ids.length) {
        setPlayers([])
        return
      }
      const [profilesResponse, statsResponse] = await Promise.all([
        supabase!.from('profiles').select('id, first_name, last_name').in('id', ids),
        supabase!.from('player_recent_stats').select('player_id, attended_last_8, late_last_8, no_shows_last_8, player_16_last_8').in('player_id', ids),
      ])
      if (!active) return
      const stats = new Map((statsResponse.data ?? []).map((row) => [row.player_id, row]))
      const names = new Map((profilesResponse.data ?? []).map((row) => [row.id, row]))
      const orderedEntries = [...visibleEntries].sort((a, b) => {
        if (a.selection_rank !== null && b.selection_rank !== null) return a.selection_rank - b.selection_rank
        if (a.selection_rank !== null) return -1
        if (b.selection_rank !== null) return 1
        return a.signed_up_at.localeCompare(b.signed_up_at)
      })
      const fetchedPlayers = orderedEntries.flatMap((entry) => {
        const name = names.get(entry.player_id)
        if (!name) return []
        const playerStats = stats.get(entry.player_id)
        return [{
          id: entry.player_id,
          first: name.first_name,
          last: name.last_name,
          attended: playerStats?.attended_last_8 ?? 0,
          late: playerStats?.late_last_8 ?? 0,
          missed: playerStats?.no_shows_last_8 ?? 0,
          player16: playerStats?.player_16_last_8 ?? 0,
          registered: true,
          selectionRank: entry.selection_rank,
          signupTime: entry.signed_up_at,
        }]
      })
      setPlayers(fetchedPlayers)
    }
    void loadWeek()
    return () => { active = false }
  }, [user, refreshKey, nextSignupBoundary.isOpen, nextSignupBoundary.weekStart, rosterWeek])

  useEffect(() => {
    if (!supabase || !showManager || profile?.role !== 'manager' || profile.status !== 'approved') return
    let active = true
    async function loadManagerBoard() {
      const [pendingResponse, approvedResponse, matchesResponse] = await Promise.all([
        supabase!.from('profiles').select('id, first_name, last_name, status, role').eq('status', 'pending').order('created_at'),
        supabase!.from('profiles').select('id, first_name, last_name, status, role').eq('status', 'approved').order('first_name').order('last_name'),
        supabase!.from('matches').select('id, week_start, status').in('status', ['selected', 'completed']).order('week_start', { ascending: false }).limit(8),
      ])
      if (!active) return
      setPendingMembers((pendingResponse.data ?? []) as Profile[])
      setApprovedMembers((approvedResponse.data ?? []) as Profile[])
      const matches = matchesResponse.data ?? []
      const ids = matches.map((match) => match.id)
      if (!ids.length) { setManagerMatches([]); return }
      const { data: entries } = await supabase!.from('match_entries').select('match_id, player_id, result, selection_rank, attendance_status, goals, assists').in('match_id', ids).is('cancelled_at', null).not('selection_rank', 'is', null).order('selection_rank')
      const draftsResponse = await supabase!.from('match_attendance_drafts').select('match_id, player_id, status').in('match_id', ids)
      if (draftsResponse.error) {
        if (active) {
          setManagerMatches([])
          setNotice('לא הצלחנו לטעון את טיוטת הנוכחות השמורה.')
        }
        return
      }
      const playerIds = [...new Set((entries ?? []).map((entry) => entry.player_id))]
      const { data: names } = playerIds.length
        ? await supabase!.from('profiles').select('id, first_name, last_name').in('id', playerIds)
        : { data: [] }
      const selectedMatches = matches.filter((match) => match.status === 'selected')
      const eventPages = await Promise.all(selectedMatches.map(async (match) => {
        const { data, error } = await supabase!.rpc('get_match_game_page', { p_week_start: match.week_start })
        return { matchId: match.id, page: error ? null : data as MatchGamePage }
      }))
      if (!active) return
      const nameMap = new Map((names ?? []).map((item) => [item.id, item]))
      const attendanceDraftMap = new Map((draftsResponse.data ?? []).map((draft) => [`${draft.match_id}:${draft.player_id}`, draft.status as AttendanceStatus]))
      const eventTotals = new Map(eventPages.flatMap(({ matchId, page }) => page?.players.map((player) => [`${matchId}:${player.player_id}`, player] as const) ?? []))
      setManagerMatches(matches.map((match) => ({
        id: match.id,
        week_start: match.week_start,
        status: match.status,
        players: (entries ?? []).filter((entry) => entry.match_id === match.id).flatMap((entry) => {
          const name = nameMap.get(entry.player_id)
          const eventTotalsForPlayer = eventTotals.get(`${match.id}:${entry.player_id}`)
          const savedStatus = entry.attendance_status as AttendanceStatus | null
          const legacyStatus = entry.result === 'attended' || entry.result === 'no_show' ? entry.result as AttendanceStatus : null
          const attendanceStatus = match.status === 'selected'
            ? attendanceDraftMap.get(`${match.id}:${entry.player_id}`) ?? null
            : savedStatus ?? legacyStatus
          return name ? [{ id: entry.player_id, first: name.first_name, last: name.last_name, attended: 0, late: 0, missed: 0, registered: true, result: entry.result, attendanceStatus, goalsInput: eventTotalsForPlayer ? String(eventTotalsForPlayer.goals) : String(entry.goals ?? 0), assistsInput: eventTotalsForPlayer ? String(eventTotalsForPlayer.assists) : String(entry.assists ?? 0) }] : []
        }),
      })))
    }
    void loadManagerBoard()
    return () => { active = false }
  }, [showManager, profile, refreshKey, signupCapacity, nextSignupBoundary.isOpen])

  useEffect(() => {
    if (!supabase || !showManager || profile?.role !== 'manager' || profile.status !== 'approved') return
    const channel = supabase
      .channel('manager-attendance-drafts')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'match_attendance_drafts' }, (payload) => {
        if (payload.eventType === 'DELETE') return
        const draft = payload.new as { match_id: string; player_id: string; status: AttendanceStatus }
        setManagerMatches((current) => current.map((match) => match.id === draft.match_id
          ? { ...match, players: match.players.map((player) => player.id === draft.player_id ? { ...player, attendanceStatus: draft.status } : player) }
          : match))
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'matches' }, (payload) => {
        const match = payload.new as { id: string; status: string }
        if (match.status === 'completed') setRefreshKey((value) => value + 1)
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') setRefreshKey((value) => value + 1)
      })
    return () => { void supabase!.removeChannel(channel) }
  }, [showManager, profile])

  useEffect(() => {
    if (!showStats || !supabase || profile?.status !== 'approved') return
    let active = true
    setLeaderboards(null)
    setLeaderboardsError(false)
    setLeaderboardsLoading(true)
    let timedOut = false
    const timeoutId = window.setTimeout(() => {
      timedOut = true
      if (active) {
        setLeaderboardsError(true)
        setLeaderboardsLoading(false)
      }
    }, 12_000)
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('get_personal_leaderboards')
        if (!active || timedOut) return
        if (error) throw error
        setLeaderboards(data as LeaderboardSnapshot | null)
      } catch {
        if (active && !timedOut) setLeaderboardsError(true)
      } finally {
        window.clearTimeout(timeoutId)
        if (active && !timedOut) setLeaderboardsLoading(false)
      }
    })()
    return () => { active = false; window.clearTimeout(timeoutId) }
  }, [showStats, profile, refreshKey])

  function openAuth(mode: 'join' | 'login') {
    setAuthMode(mode)
    setAuthStep('credentials')
    setRequestSent(false)
    setFormError('')
    setShowJoin(true)
  }

  async function requestPasswordReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError('')
    if (!supabase) { setFormError('איפוס סיסמה אינו זמין כרגע. נסו שוב מאוחר יותר.'); return }
    setBusy(true)
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/?password-reset=1`,
    })
    setBusy(false)
    if (error) { setFormError('לא הצלחנו לשלוח קישור כרגע. בדקו את כתובת האימייל ונסו שוב מאוחר יותר.'); return }
    setAuthStep('reset-email-sent')
  }

  async function updateRecoveredPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError('')
    if (password.length < 8) { setFormError('הסיסמה צריכה להכיל לפחות 8 תווים.'); return }
    if (password !== passwordConfirmation) { setFormError('הסיסמאות אינן תואמות.'); return }
    if (!supabase) { setFormError('איפוס סיסמה אינו זמין כרגע. נסו שוב מאוחר יותר.'); return }
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (error) { setFormError('לא הצלחנו לעדכן את הסיסמה. ייתכן שהקישור פג תוקף; בקשו קישור חדש.'); return }
    setPassword('')
    setPasswordConfirmation('')
    setAuthStep('password-updated')
  }

  async function toggleSignup() {
    if (!supabase) {
      setRegistered((current) => !current)
      setPlayers((current) => current.map((player) => player.id === 'demo-1' ? { ...player, registered: !registered } : player))
      return
    }
    if (!user) { openAuth('login'); return }
    if (profile?.status !== 'approved') { setNotice('בקשת ההצטרפות שלך עדיין ממתינה לאישור מנהל.'); return }
    if (!registrationOpen) { setNotice('ההרשמה נסגרה.'); return }
    setBusy(true)
    const { error } = await supabase.rpc('set_weekly_signup', { p_join: !registered })
    setBusy(false)
    if (error) setNotice(error.message.includes('Signup is closed') ? 'ההרשמה נסגרה.' : error.message.includes('Signup was removed by a manager') ? 'מנהל ביטל את הרישום שלך לשבוע הזה.' : 'לא הצלחנו לעדכן את ההרשמה.')
    else { setNotice(!registered ? 'נרשמת למשחק השבועי.' : 'ההרשמה שלך בוטלה.'); setRefreshKey((value) => value + 1) }
  }

  async function removeWeeklySignup(player: Player) {
    if (!supabase || !currentMatchId || !canRemoveWeeklySignup) return
    const playerName = `${player.first} ${player.last}`
    const prompt = registrationOpen
      ? `לבטל את הרישום של ${playerName} לשבוע הזה? הוא יוסר מהרשימה, לא יופיע בעדכון הנוכחות ולא יוכל להירשם שוב למחזור הזה. ההגרלה תתבצע כרגיל בסגירת ההרשמה.`
      : `להסיר את ${playerName} מההרכב השבועי? ההגרלה לא תתבצע שוב; הבא בתור יעלה מקום אחד, והשחקן שהוסר לא יופיע בעדכון הנוכחות.`
    if (!window.confirm(prompt)) return
    setBusy(true)
    const { error } = await supabase.rpc('manager_remove_match_signup', {
      p_match_id: currentMatchId,
      p_player_id: player.id,
    })
    setBusy(false)
    if (error) {
      setNotice(error.message.includes('Manager access required') ? 'הפעולה זמינה למנהלים בלבד.' : 'לא הצלחנו להסיר את הרישום. רעננו את העמוד ונסו שוב.')
      return
    }
    setNotice(`הרישום של ${playerName} הוסר מהשבוע.`)
    setRefreshKey((value) => value + 1)
  }

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError('')
    if (!supabase) { setRequestSent(true); return }
    setBusy(true)
    if (authMode === 'login') {
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      setBusy(false)
      if (error) setFormError('פרטי ההתחברות לא אומתו. בדקו את האימייל והסיסמה.')
      else setShowJoin(false)
      return
    }
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { first_name: firstName, last_name: lastName, community_registered: community } },
    })
    setBusy(false)
    if (error) { setFormError(error.message.includes('already registered') ? 'כבר קיים חשבון עם כתובת האימייל הזו.' : 'לא הצלחנו לשלוח את הבקשה. בדקו את הפרטים ונסו שוב.'); return }
    setNeedsEmailConfirmation(!data.session)
    setRequestSent(true)
  }

  async function signOut() {
    if (supabase) await supabase.auth.signOut()
    setShowManager(false)
    setNotice('התנתקת מהחשבון.')
  }

  async function approveMember(id: string, approve: boolean) {
    if (!supabase) return
    const { error } = await supabase.rpc('request_approval', { p_player_id: id, p_approve: approve })
    if (error) setNotice('לא הצלחנו לעדכן את בקשת ההצטרפות.')
    else { setNotice(approve ? 'השחקן אושר.' : 'בקשת ההצטרפות נדחתה.'); setRefreshKey((value) => value + 1) }
  }

  async function revokeApproval(member: Profile) {
    if (!supabase || member.id === user?.id) return
    if (!window.confirm(`להסיר את ${member.first_name} ${member.last_name} מהקבוצה? החשבון יועבר לבקשות הממתינות.`)) return
    const { error } = await supabase.rpc('revoke_member_approval', { p_player_id: member.id })
    if (error) setNotice('לא הצלחנו להסיר את האישור.')
    else { setOpenMemberMenuId(null); setNotice(`${member.first_name} ${member.last_name} הועבר לבקשות הממתינות.`); setRefreshKey((value) => value + 1) }
  }

  async function changeMemberRole(member: Profile, role: Profile['role']) {
    if (!supabase || member.id === user?.id) return
    const action = role === 'manager' ? 'להפוך למנהל' : 'להסיר את הרשאת המנהל של'
    if (!window.confirm(`${action} ${member.first_name} ${member.last_name}?`)) return
    const { error } = await supabase.rpc('set_member_role', { p_player_id: member.id, p_role: role })
    if (error) setNotice('לא הצלחנו לעדכן את הרשאת המשתמש.')
    else { setOpenMemberMenuId(null); setNotice(role === 'manager' ? `${member.first_name} ${member.last_name} הוגדר כמנהל.` : `הרשאת המנהל של ${member.first_name} ${member.last_name} הוסרה.`); setRefreshKey((value) => value + 1) }
  }

  async function addAbsence(member: Profile) {
    if (!supabase || registrationOpen) return
    if (!window.confirm(`לסמן את ${member.first_name} ${member.last_name} כמי שנרשם ולא הגיע בהרשמה האחרונה שנסגרה?`)) return
    const { error } = await supabase.rpc('add_absence_for_closed_signup', { p_player_id: member.id })
    if (error) setNotice(error.message.includes('No eligible player') ? 'המשתמש לא נבחר בהרכב האחרון שנסגר.' : 'לא הצלחנו להוסיף את ההיעדרות.')
    else { setOpenMemberMenuId(null); setNotice(`ההיעדרות של ${member.first_name} ${member.last_name} נשמרה להרשמה האחרונה שנסגרה.`); setRefreshKey((value) => value + 1) }
  }

  async function markAttendance(matchId: string, playerId: string, attendanceStatus: AttendanceStatus) {
    if (!supabase) return
    const draftKey = `${matchId}:${playerId}`
    if (savingAttendanceDrafts.has(draftKey)) return
    setSavingAttendanceDrafts((current) => new Set(current).add(draftKey))
    setManagerMatches((current) => current.map((match) => match.id === matchId
      ? { ...match, players: match.players.map((player) => player.id === playerId ? { ...player, attendanceStatus } : player) }
      : match))
    const { error } = await supabase.rpc('save_match_attendance_draft', {
      p_match_id: matchId,
      p_player_id: playerId,
      p_status: attendanceStatus,
    })
    setSavingAttendanceDrafts((current) => { const next = new Set(current); next.delete(draftKey); return next })
    if (error) {
      setNotice('לא הצלחנו לשמור את סימון הנוכחות. נסו שוב.')
      setRefreshKey((value) => value + 1)
    }
  }

  function markAttendanceStat(matchId: string, playerId: string, field: 'goalsInput' | 'assistsInput', value: string) {
    setManagerMatches((current) => current.map((match) => match.id === matchId
      ? { ...match, players: match.players.map((player) => player.id === playerId ? { ...player, [field]: value } : player) }
      : match))
  }

  async function saveAttendance(match: ManagerMatch) {
    if (!supabase || match.players.length === 0 || match.players.some((player) => player.attendanceStatus === null || ((player.attendanceStatus === 'attended' || player.attendanceStatus === 'late' || player.attendanceStatus === 'player_16') && (!isValidStatInput(player.goalsInput) || !isValidStatInput(player.assistsInput))))) return
    setBusy(true)
    const { error } = await supabase.rpc('save_match_attendance', {
      p_match_id: match.id,
      p_attendance: match.players.map((player) => ({
        player_id: player.id,
        goals: player.attendanceStatus === 'attended' || player.attendanceStatus === 'late' || player.attendanceStatus === 'player_16' ? Number(player.goalsInput || 0) : 0,
        assists: player.attendanceStatus === 'attended' || player.attendanceStatus === 'late' || player.attendanceStatus === 'player_16' ? Number(player.assistsInput || 0) : 0,
      })),
    })
    setBusy(false)
    if (error) setNotice('לא הצלחנו לשמור את הנוכחות. נסו שוב.')
    else { setNotice(`הנוכחות למשחק מ־${formatWeekDate(match.week_start)} נשמרה.`); setRefreshKey((value) => value + 1) }
  }

  const userIsRegistered = live ? Boolean(user && registered) : registered
  const displayedPlayerCount = registrationOpen ? registeredCount : selectedPlayers.length
  const canSignUp = !nextSignupBoundary.isPreparingSignup && (!live || (user !== null && profile?.status === 'approved' && registrationOpen))
  async function copyWeeklyLineup() {
    const rankedClosedPlayers = [...players].filter((player) => player.selectionRank != null).sort((a, b) => a.selectionRank! - b.selectionRank!)
    const selected = rankedClosedPlayers.filter((player) => player.selectionRank! <= signupCapacity)
    const sixteenth = rankedClosedPlayers.find((player) => player.selectionRank! === signupCapacity + 1)
    const waiting = rankedClosedPlayers.filter((player) => player.selectionRank! > signupCapacity + 1)
    const numberedNames = (items: Player[]) => items.map((player, index) => `${index + 1}. ${player.first} ${player.last}`)
    const lines = [
      '*ההרכב שנבחר:*',
      ...numberedNames(selected),
      '',
      '*שחקן 16:*',
      sixteenth ? `${sixteenth.first} ${sixteenth.last}` : 'אין',
      '',
      '*רשימת המתנה:*',
      ...(waiting.length ? numberedNames(waiting) : ['אין']),
    ].join('\n')
    try {
      await navigator.clipboard.writeText(lines)
    } catch {
      const textarea = document.createElement('textarea')
      textarea.value = lines
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.append(textarea)
      textarea.select()
      const copied = document.execCommand('copy')
      textarea.remove()
      if (!copied) {
        setNotice('לא הצלחנו להעתיק את ההרכב.')
        return
      }
    }
    setNotice('ההרכב השבועי הועתק.')
  }

  async function openAddPlayer() {
    if (!supabase || !canAddWeeklyPlayer || !currentMatchId) return
    setAddingPlayer(true)
    setNotice('')
    const [profilesResponse, entriesResponse] = await Promise.all([
      supabase.from('profiles').select('id, first_name, last_name, status, role').eq('status', 'approved').eq('role', 'player').order('first_name').order('last_name'),
      supabase.from('match_entries').select('player_id').eq('match_id', currentMatchId).is('cancelled_at', null),
    ])
    setAddingPlayer(false)
    if (profilesResponse.error || entriesResponse.error || !profilesResponse.data || !entriesResponse.data) {
      setNotice('לא הצלחנו לטעון את רשימת השחקנים. נסו שוב.')
      return
    }
    const activeIds = new Set(entriesResponse.data.map((entry) => entry.player_id))
    setAddPlayerCandidates(profilesResponse.data.filter((candidate) => !activeIds.has(candidate.id)))
    setAddPlayerSelection(null)
    setAddPlayerConfirmation(null)
    setShowAddPlayer(true)
  }

  async function confirmAddWeeklyPlayer() {
    if (!supabase || !currentMatchId || !addPlayerConfirmation || !canAddWeeklyPlayer) return
    setAddingPlayer(true)
    const { error } = await supabase.rpc('manager_add_player_to_final_roster', {
      p_match_id: currentMatchId,
      p_player_id: addPlayerConfirmation.id,
    })
    setAddingPlayer(false)
    if (error) {
      setAddPlayerConfirmation(null)
      setNotice(error.message.includes('already') ? 'השחקן כבר מופיע ברשימה.' : 'לא הצלחנו להוסיף את השחקן. נסו לרענן ולבדוק את הרשימה.')
      setRefreshKey((key) => key + 1)
      return
    }
    setShowAddPlayer(false)
    setAddPlayerConfirmation(null)
    setAddPlayerSelection(null)
    setNotice(`${addPlayerConfirmation.first_name} ${addPlayerConfirmation.last_name} נוסף לסוף הרשימה.`)
    setRefreshKey((key) => key + 1)
  }
  const attendanceValid = (match: ManagerMatch) => match.players.length > 0 && match.players.every((player) =>
    player.attendanceStatus !== null && ((player.attendanceStatus !== 'attended' && player.attendanceStatus !== 'late' && player.attendanceStatus !== 'player_16') || (isValidStatInput(player.goalsInput) && isValidStatInput(player.assistsInput))))
  const renderLeaderboard = (title: string, rows: LeaderboardRow[], metric: 'goals' | 'assists') => (
    <section className="personal-stats-card">
      <div className="personal-stats-card-heading"><span className="personal-stats-icon">{metric === 'goals' ? '⚽' : '✦'}</span><h3>{title}</h3></div>
      {rows.length ? <ol className="personal-stats-list">{rows.map((row) => <li key={row.player_id}><span className="personal-stats-rank">{String(row.place).padStart(2, '0')}</span><strong>{row.first_name} {row.last_name}</strong><span className="personal-stats-total">{row.total} {metric === 'goals' ? 'שערים' : 'בישולים'}</span></li>)}</ol> : <p className="personal-stats-empty">עדיין אין נתונים להצגה.</p>}
    </section>
  )

  function formatEventTime(value: string) {
    return new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date(value))
  }

  async function refreshGamePage(weekStart = gamePageWeek) {
    if (!supabase || !weekStart) return
    const { data, error } = await supabase.rpc('get_match_game_page', { p_week_start: weekStart })
    if (error) {
      setNotice('לא הצלחנו לטעון את עמוד המשחק. נסו לרענן את העמוד.')
      return
    }
    setGamePage(data as MatchGamePage)
  }

  async function submitGameEvent(action: PendingGameEvent, confirmDuplicate = false) {
    if (!supabase || !gamePage?.match_id) return
    setGameActionBusy(true)
    const { data, error } = await supabase.rpc('add_match_event', {
      p_match_id: gamePage.match_id,
      p_scorer_id: action.scorerId,
      p_assister_id: action.assisterId,
      p_event_id: action.eventId,
      p_confirm_duplicate: confirmDuplicate,
    })
    setGameActionBusy(false)
    if (error) {
      setPendingGameEvent(null)
      setNotice(error.message.includes('Only registered players') ? 'רק מי שנרשם למשחק יכול לדווח.' : 'לא הצלחנו לרשום את האירוע. בדקו את החיבור ונסו שוב.')
      await refreshGamePage()
      return
    }
    const result = data as { status?: string; previous_event_at?: string }
    if (result.status === 'confirmation_required' && result.previous_event_at) {
      setPendingGameEvent({ ...action, previousAt: result.previous_event_at })
      return
    }
    setPendingGameEvent(null)
    setShowGoalEventModal(false)
    await refreshGamePage()
  }

  async function saveGoalEvent(confirmDuplicate = false) {
    if (!goalScorerId) return
    const event = pendingGameEvent ?? { scorerId: goalScorerId, assisterId: goalAssisterId || null, eventId: crypto.randomUUID(), previousAt: '' }
    await submitGameEvent(event, confirmDuplicate)
  }

  async function editGameEvent() {
    if (!supabase || !editingGameEvent || !goalScorerId) return
    setGameActionBusy(true)
    const { error } = await supabase.rpc('edit_match_event', {
      p_event_id: editingGameEvent.id,
      p_scorer_id: goalScorerId,
      p_assister_id: goalAssisterId || null,
    })
    setGameActionBusy(false)
    if (error) setNotice('לא הצלחנו לעדכן את האירוע. ייתכן שהמשחק כבר נסגר.')
    else {
      setEditingGameEvent(null)
      setShowGoalEventModal(false)
      await refreshGamePage()
    }
  }

  function openGoalEvent(event?: MatchGameEvent) {
    setPendingGameEvent(null)
    setEditingGameEvent(event ?? null)
    setGoalScorerId(event?.scorer_id ?? '')
    setGoalAssisterId(event?.assister_id ?? '')
    setShowGoalEventModal(true)
  }

  async function cancelGameEvent(event: MatchGameEvent) {
    if (!supabase || !window.confirm(`לבטל את השער של ${event.scorer_name}?`)) return
    setGameActionBusy(true)
    const { error } = await supabase.rpc('cancel_match_event', { p_event_id: event.id })
    setGameActionBusy(false)
    if (error) setNotice('לא הצלחנו לבטל את הדיווח. ייתכן שהמשחק כבר נסגר.')
    else await refreshGamePage()
  }

  useEffect(() => {
    if (!showGame) return
    if (!supabase || !gamePageWeek) {
      setGamePage(null)
      setGameLoading(false)
      return
    }
    let active = true
    let requestPending = false
    const load = async () => {
      if (requestPending || document.visibilityState !== 'visible') return
      requestPending = true
      const { data, error } = await supabase!.rpc('get_match_game_page', { p_week_start: gamePageWeek })
      requestPending = false
      if (!active) return
      setGameLoading(false)
      if (error) setNotice('לא הצלחנו לטעון את עמוד המשחק. נסו לרענן את העמוד.')
      else setGamePage(data as MatchGamePage)
    }
    setGameLoading(true)
    void load()
    const timer = window.setInterval(() => void load(), 5_000)
    return () => { active = false; window.clearInterval(timer) }
  }, [showGame, gamePageWeek, refreshKey])

  return (
    <main className="page-shell">
      <div className="preview-note"><span className="preview-dot" />{live ? 'מחובר למסד הנתונים · אזור ההרשמה פעיל' : 'תצוגה מקדימה · ההרשמות נשמרות רק בתצוגה הזו'}</div>
      <header className="topbar">
        <a className="brand" href="#home" aria-label="מועדון הכדורגל — עמוד הבית">
          <span className="brand-mark" aria-hidden="true">⚽</span>
          <span><strong>המשחק השבועי</strong><small>מועדון הכדורגל שלנו</small></span>
        </a>
        <div className="top-actions">
          <button className="button button-quiet game-toggle" onClick={() => { setShowGame((open) => !open); setShowManager(false); setShowStats(false) }}>{showGame ? 'עמוד ההרשמה' : 'עמוד המשחק'}</button>
          {profile?.status === 'approved' && <button className="button button-quiet stats-toggle" onClick={() => { setShowStats((open) => !open); setShowManager(false); setShowGame(false) }}>{showStats ? 'עמוד ההרשמה' : 'סטטיסטיקות אישיות'}</button>}
          {profile?.role === 'manager' && profile.status === 'approved' && <button className="button button-quiet manager-toggle" onClick={() => { setShowManager((open) => !open); setShowStats(false); setShowGame(false) }}>{showManager ? 'עמוד ההרשמה' : 'לוח מנהל'}</button>}
          {user ? <button className="button button-quiet desktop-join" onClick={signOut}>התנתקות</button> : <>
            <button className="button button-quiet desktop-join" onClick={() => openAuth('login')}>התחברות</button>
            <button className="button button-quiet desktop-join" onClick={() => openAuth('join')}>הצטרפות למועדון</button>
          </>}
          {user
            ? <button className="button button-quiet mobile-menu" aria-label="התנתקות" onClick={signOut}>יציאה</button>
            : <>
              <button className="button button-quiet mobile-menu" onClick={() => openAuth('login')}>התחברות</button>
              <button className="button button-quiet mobile-menu" aria-label="הצטרפות למועדון" onClick={() => openAuth('join')}>הצטרפות</button>
            </>}
        </div>
      </header>

      {showGame && <section className="match-game-panel">
        <span className="section-kicker">עדכון בזמן אמת</span>
        <h2>עמוד המשחק</h2>
        {gameLoading && <p className="match-game-message">טוען את נתוני המשחק…</p>}
        {!gameLoading && !gamePage && <p className="match-game-message">לא נמצאו נתוני משחק להצגה.</p>}
        {!gameLoading && gamePage && (gamePage.status === 'not_created' || gamePage.status === 'signup') && <p className="match-game-message">נתוני המשחק ייטענו קרוב יותר למשחק.</p>}
        {!gameLoading && gamePage && gamePage.status === 'selected' && !gamePage.game_open && <p className="match-game-message">ההרכב נקבע. עדכוני המשחק ייפתחו ביום שני {formatWeekDate(gamePage.week_start, 1)} בשעה 20:45.</p>}
        {!gameLoading && gamePage && (gamePage.status === 'selected' || gamePage.status === 'completed') && <>
          <div className="match-game-heading"><h3>יום שני {formatWeekDate(gamePage.week_start, 1)}</h3><span className={gamePage.game_open ? 'match-game-live' : gamePage.status === 'completed' ? 'match-game-closed' : 'match-game-upcoming'}>{gamePage.game_open ? 'המשחק פתוח לעדכונים' : gamePage.status === 'completed' ? 'המשחק הסתיים' : 'המשחק טרם התחיל'}</span></div>
          {gamePage.can_report && <div className="match-game-actions match-game-goal-action"><button type="button" className="game-event-goal" disabled={gameActionBusy} onClick={() => openGoalEvent()}>נכבש גול</button></div>}
          {!gamePage.can_report && gamePage.game_open && user && <p className="match-game-hint">אפשר לדווח רק מחשבון של שחקן שנרשם למשחק.</p>}
          {!user && gamePage.game_open && <p className="match-game-hint">התחברו עם חשבון שנרשם למשחק כדי להוסיף אירועים.</p>}
          {gamePage.events.some((event) => event.event_type === 'goal') && <section className="match-game-summary"><div className="list-heading"><h3>סיכום המשחק · יום שני {formatWeekDate(gamePage.week_start, 1)}</h3></div><div className="personal-stats-grid">{renderLeaderboard('מלך השערים', gameGoalLeaderboard, 'goals')}{renderLeaderboard('מלך הבישולים', gameAssistLeaderboard, 'assists')}</div></section>}
          {(gamePage.game_open || gamePage.status === 'completed') && <div className="match-game-history"><div className="list-heading"><h3>אירועי המשחק</h3><span>{gamePage.events.length} אירועים</span></div>
            {gamePage.events.length ? <ol>{gamePage.events.map((event) => <li key={event.id}><span className="match-event-description">{event.event_type === 'assist' ? `בישול של ${event.scorer_name}` : `שער ל${event.scorer_name} · ${event.assister_name ? `בישל ${event.assister_name}` : 'ללא מבשל'}`}</span><span className="match-event-meta">דווח בשעה {formatEventTime(event.created_at)} על ידי {event.reported_by}{event.edited_by ? ` · נערך על ידי ${event.edited_by}` : ''}</span>{gamePage.is_manager && gamePage.game_open && event.event_type === 'goal' && <><button type="button" className="match-event-edit" disabled={gameActionBusy} onClick={() => openGoalEvent(event)}>עריכה</button><button type="button" className="match-event-cancel" disabled={gameActionBusy} onClick={() => void cancelGameEvent(event)}>בטל דיווח</button></>}</li>)}</ol> : <p className="match-game-message">עדיין לא נרשמו אירועים.</p>}
          </div>}
        </>}
      </section>}

      {!showManager && !showStats && !showGame && <>
        <section className="hero" id="home">
          <div className="hero-copy">
            <div className="eyebrow"><span className="live-dot" /> {registrationOpen ? 'ההרשמה פתוחה עכשיו' : nextSignupBoundary.isPreparingSignup ? 'ההרשמה נפתחת ביום ראשון ב־09:00' : 'ההרשמה השבועית נסגרה'}</div>
            <h1>נתראה<br /><em>על הדשא.</em></h1>
            <p className="intro">משחק טוב מתחיל בקבוצה טובה. שריינו מקום למשחק השבועי שלנו.</p>
            <div className="hero-meta">
              <div className="meta-item"><span className="meta-icon">◷</span><span><small>{displayedSignupBoundary.label}</small><strong>{displayedSignupBoundary.date} · {displayedSignupBoundary.time}</strong></span></div>
              <div className="meta-item"><span className="meta-icon">⌖</span><span><small>מיקום המשחק</small><strong>גינות שומרון</strong></span></div>
            </div>
            <div className="weather-forecast" aria-label={`תחזית מזג האוויר למשחק ביום שני ${weatherDate ? formatWeekDate(weatherDate) : ''}`}>
              <div className="weather-heading">
                <span className="weather-heading-icon" aria-hidden="true">☁</span>
                <span><strong>תחזית למשחק</strong><small>יום שני {weatherDate ? formatWeekDate(weatherDate) : ''} · 23:00–21:00</small></span>
              </div>
              {weatherLoading && <p className="weather-message">טוען תחזית…</p>}
              {weatherUnavailable && <p className="weather-message">התחזית לא זמינה כרגע.</p>}
              {weatherForecast && <div className="weather-hours">
                {weatherForecast.hours.map((hour) => <div className="weather-hour" key={hour.time}>
                  <span className="weather-hour-time" dir="ltr">{hour.time}</span>
                  <strong>{hour.temperature}°</strong>
                  <span className="weather-hour-condition"><i aria-hidden="true">{getWeatherIcon(hour.weatherCode)}</i>{getWeatherDescription(hour.weatherCode)}</span>
                  <span className="weather-wind">{hour.windSpeed === null ? 'נתוני רוח לא זמינים' : `רוח ${hour.windSpeed} קמ״ש (${getWindStrength(hour.windSpeed)})`}</span>
                  <span className="weather-feels-like">{hour.apparentTemperature === null ? 'תחושה לא זמינה' : `מרגיש כמו ${hour.apparentTemperature}°`}</span>
                </div>)}
              </div>}
            </div>
            {signupCountdown && <div
              className="signup-countdown"
              role="timer"
              aria-label={`ההרשמה נפתחת בעוד ${signupCountdown.hours} שעות, ${signupCountdown.minutes} דקות ו־${signupCountdown.seconds} שניות`}
            >
              <span className="signup-countdown-icon" aria-hidden="true">◷</span>
              <span className="signup-countdown-label">ההרשמה נפתחת בעוד</span>
              <strong dir="ltr">{signupCountdown.value}</strong>
            </div>}
            <div className="hero-actions">
              <button className={`button button-primary ${userIsRegistered ? 'button-registered' : ''}`} onClick={() => { if (canSignUp) void toggleSignup(); else if (nextSignupBoundary.isPreparingSignup) return; else if (live && !user) openAuth('login'); else setNotice(profile?.status === 'pending' ? 'בקשת ההצטרפות ממתינה לאישור מנהל.' : profile?.status === 'rejected' ? 'בקשת ההצטרפות נדחתה. פנו למנהל המועדון.' : 'ההרשמה נסגרה.') }} disabled={busy || nextSignupBoundary.isPreparingSignup}>
                {busy ? 'שומרים…' : nextSignupBoundary.isPreparingSignup ? 'ההרשמה תיפתח ב־09:00' : live && !user ? 'התחברות להרשמה' : live && profile?.status === 'pending' ? 'ממתין לאישור מנהל' : live && profile?.status === 'rejected' ? 'הבקשה נדחתה' : live && !registrationOpen ? 'ההרשמה נסגרה' : userIsRegistered ? '✓  נרשמת למשחק' : 'הרשמה למשחק'}
              </button>
              {userIsRegistered && registrationOpen && <button className="text-button" onClick={toggleSignup}>ביטול הרשמה</button>}
              {!registrationOpen && rosterFinalized && profile?.status === 'approved' && profile.role === 'manager' && selectedPlayers.length > 0 && <button type="button" className="copy-roster-button" onClick={() => void copyWeeklyLineup()}>העתק הרכב שבועי</button>}
              {canAddWeeklyPlayer && <button type="button" className="copy-roster-button add-roster-player-button" onClick={() => void openAddPlayer()} disabled={addingPlayer}>{addingPlayer ? 'טוענים…' : 'הוסף שחקן'}</button>}
            </div>
            {(profile?.status === 'pending' || registrationOpen) && <p className="timezone-note">{profile?.status === 'pending' ? 'לאחר האישור תוכל להירשם למשחק השבועי.' : 'אפשר להירשם או לבטל עד סגירת ההרשמה'}</p>}
          </div>
          <div className="hero-art hero-video-frame" role="group" aria-label="קטע משחק כדורגל">
            <video className="hero-video" autoPlay muted loop playsInline preload="metadata" aria-label="שחקנים מכדררים ומנסים להבקיע במשחק כדורגל">
              <source src="/football-highlights.mp4" type="video/mp4" />
            </video>
            <div className="hero-video-shade" aria-hidden="true" />
            <div className="art-caption"><span>01 / 08</span><span>שומרים על המסורת</span></div>
          </div>
        </section>

        <section className="signup-panel" aria-label="מצב ההרשמה">
          <div className="signup-summary">
            <div><span className="section-kicker">ההרשמה השבועית</span><h2>{registrationOpen ? 'מי עולה למגרש?' : `ההרכב השבועי ${formatWeekDate(rosterWeek, 1)}`}</h2></div>
            <div className="spots"><strong>{String(displayedPlayerCount).padStart(2, '0')}</strong><span>{registrationOpen || nextSignupBoundary.isPreparingSignup ? 'נרשמו' : 'נבחרו'}<br />עד עכשיו</span><i /> <span className="spots-total">{signupCapacity}<br />מקומות בהרכב</span></div>
          </div>
          <div className="progress-track"><span style={{ width: `${Math.min(100, displayedPlayerCount / signupCapacity * 100)}%` }} /></div>
          <div className="list-heading"><h3>{registrationOpen ? 'העדיפות כרגע' : nextSignupBoundary.isPreparingSignup ? 'ההרשמה תיפתח ב־09:00' : 'ההרכב שנבחר'}</h3><span>{registrationOpen ? 'דירוג לפי היסטוריית הגעה והיעדרות · שוויון יוכרע בהגרלה בסגירה' : nextSignupBoundary.isPreparingSignup ? 'הרשימה תתעדכן עם פתיחת ההרשמה' : 'ההרכב והמשך רשימת הנרשמים'}</span></div>
          <div className="player-list">
            {(registrationOpen ? rankedOpenPlayers : selectedPlayers).map((player, index) => (
              <div className="player-row" key={player.id}>
                <span className="player-number">{registrationOpen && index > 0 && player.selectionRank != null && player.selectionRank === rankedOpenPlayers[index - 1]?.selectionRank ? '—' : String(registrationOpen ? (player.selectionRank ?? index + 1) : index + 1).padStart(2, '0')}</span><span className="avatar">{player.first.slice(0, 1)}</span>
                <strong>{player.first} {player.last}</strong><span className="player-stat"><PriorityScore player={player} /></span>
                {player.id === user?.id && <span className="you-badge">אתה</span>}
                {canRemoveWeeklySignup && <button type="button" className="manager-remove-registration" onClick={() => void removeWeeklySignup(player)} disabled={busy}>ביטול רישום</button>}
              </div>
            ))}
            {!registrationOpen && additionalPlayers.length > 0 && <div className="player-list-divider"><span>נרשמו ולא נבחרו להרכב</span></div>}
            {!registrationOpen && additionalPlayers.map((player, index) => (
              <div className="player-row" key={player.id}>
                <span className="player-number">{String(selectedPlayers.length + index + 1).padStart(2, '0')}</span><span className="avatar">{player.first.slice(0, 1)}</span>
                <strong>{player.first} {player.last}</strong><span className="player-stat"><PriorityScore player={player} /></span>
                {player.id === user?.id && <span className="you-badge">אתה</span>}
                {canRemoveWeeklySignup && <button type="button" className="manager-remove-registration" onClick={() => void removeWeeklySignup(player)} disabled={busy}>ביטול רישום</button>}
              </div>
            ))}
            {registeredCount === 0 && <p className="empty-list">{live && !user && !nextSignupBoundary.isPreparingSignup ? 'התחברו כדי לראות את רשימת הנרשמים.' : registrationOpen ? 'עוד לא נרשמו השבוע. אולי תהיה הראשון?' : nextSignupBoundary.isPreparingSignup ? 'ההרשמה עדיין לא נפתחה.' : 'הבחירה השבועית מתבצעת. הרשימה תוצג כאן.'}</p>}
          </div>
          {!nextSignupBoundary.isPreparingSignup && <div className="selection-note"><span className="info-mark">i</span><p>כל השחקנים יכולים להירשם עד סגירת ההרשמה. אז ייקבעו {signupCapacity} שחקני ההרכב לפי היסטוריית ההשתתפות בשמונת השבועות האחרונים, ושאר הנרשמים יוצגו בהמשך הרשימה.</p></div>}
        </section>
      </>}

      {showAddPlayer && <div className="modal-backdrop" role="presentation" onClick={() => { if (!addingPlayer) { setShowAddPlayer(false); setAddPlayerConfirmation(null) } }}><section className="game-confirm-modal add-player-modal" role="dialog" aria-modal="true" aria-labelledby="add-player-title" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="modal-close" aria-label="סגירה" disabled={addingPlayer} onClick={() => { setShowAddPlayer(false); setAddPlayerConfirmation(null) }}>×</button>
        {addPlayerConfirmation ? <>
          <h2 id="add-player-title">אישור הוספת שחקן</h2>
          <p>בטוח להוסיף את {addPlayerConfirmation.first_name} {addPlayerConfirmation.last_name} למקום {registeredCount + 1} ברשימה?</p>
          <div className="game-confirm-actions"><button type="button" className="button button-quiet" disabled={addingPlayer} onClick={() => setAddPlayerConfirmation(null)}>חזרה</button><button type="button" className="button button-primary" disabled={addingPlayer} onClick={() => void confirmAddWeeklyPlayer()}>{addingPlayer ? 'מוסיף…' : 'כן, הוסף'}</button></div>
        </> : <>
          <h2 id="add-player-title">הוספת שחקן לרשימה</h2>
          <p>בחרו שחקן שלא מופיע כרגע ברשימת המשחק. הוא יתווסף לסוף הרשימה.</p>
          <div className="add-player-candidates" role="radiogroup" aria-label="בחירת שחקן">
            {addPlayerCandidates.map((candidate) => <button type="button" role="radio" aria-checked={addPlayerSelection?.id === candidate.id} className={`add-player-candidate${addPlayerSelection?.id === candidate.id ? ' selected' : ''}`} key={candidate.id} onClick={() => setAddPlayerSelection(candidate)}><span className="avatar">{candidate.first_name.slice(0, 1)}</span><span>{candidate.first_name} {candidate.last_name}</span><span aria-hidden="true">{addPlayerSelection?.id === candidate.id ? '✓' : ''}</span></button>)}
            {addPlayerCandidates.length === 0 && <p className="add-player-empty">אין שחקנים נוספים להוספה.</p>}
          </div>
          <div className="game-confirm-actions"><button type="button" className="button button-quiet" disabled={addingPlayer} onClick={() => setShowAddPlayer(false)}>ביטול</button><button type="button" className="button button-primary" disabled={!addPlayerSelection || addingPlayer} onClick={() => setAddPlayerConfirmation(addPlayerSelection)}>{addingPlayer ? 'טוענים…' : 'הוסף'}</button></div>
        </>}
      </section></div>}

      {showStats && !showGame && <section className="personal-stats-panel">
        <span className="section-kicker">המספרים של המועדון</span><h2>סטטיסטיקות אישיות</h2>
        <p className="personal-stats-intro">הטבלאות מתעדכנות לאחר שמנהל שומר את עדכון הנוכחות של מפגש.</p>
        <div className="personal-stats-period"><span>החודש הקודם</span><h3>{leaderboards ? formatMonthLabel(leaderboards.previous_month) : formatRelativeMonthLabel(now, -1)}</h3></div>
        {leaderboardsLoading ? <p className="personal-stats-empty">טוען את טבלאות המובילים…</p> : leaderboardsError ? <p className="personal-stats-empty">עדיין אין נתונים.</p> : leaderboards?.previous_ready && leaderboards.previous_has_data ? <div className="personal-stats-grid">{renderLeaderboard('מלך השערים', leaderboards.previous_goals, 'goals')}{renderLeaderboard('מלך הבישולים', leaderboards.previous_assists, 'assists')}</div> : <p className="personal-stats-empty">עדיין אין נתונים.</p>}
        <div className="personal-stats-period personal-stats-period-current"><span>החודש הנוכחי</span><h3>{leaderboards ? formatMonthLabel(leaderboards.current_month) : formatRelativeMonthLabel(now, 0)}</h3></div>
        {leaderboardsLoading ? <p className="personal-stats-empty">טוען את טבלאות המובילים…</p> : leaderboardsError ? <p className="personal-stats-empty">עדיין אין נתונים.</p> : leaderboards?.current_has_data ? <div className="personal-stats-grid">{renderLeaderboard('מלך השערים', leaderboards.current_goals, 'goals')}{renderLeaderboard('מלך הבישולים', leaderboards.current_assists, 'assists')}</div> : <p className="personal-stats-empty">עדיין אין נתונים.</p>}
      </section>}

      {showManager && !showGame && <section className="manager-panel">
        <span className="section-kicker">ניהול המועדון</span><h2>לוח מנהל</h2>
        <div className="manager-section manager-section-attendance"><div className="list-heading"><h3>עדכון נוכחות</h3><span>משחקים סגורים שממתינים לסימון ולשמירה</span></div>
          {managerMatches.some((match) => match.status === 'selected') ? managerMatches.filter((match) => match.status === 'selected').map((match) => {
            const allMarked = attendanceValid(match)
            return <div className="attendance-match" key={match.id}><h4>{formatWeekDate(match.week_start)} · טיוטת הסימונים נשמרת אוטומטית; העדכון הסופי טרם נשמר</h4>
              {match.players.length ? <>
                {[...match.players].sort((a, b) => a.first.localeCompare(b.first, 'he') || a.last.localeCompare(b.last, 'he')).map((player) => {
                  const statsVisible = player.attendanceStatus === 'attended' || player.attendanceStatus === 'late' || player.attendanceStatus === 'player_16'
                  const goalsInvalid = statsVisible && !isValidStatInput(player.goalsInput)
                  const assistsInvalid = statsVisible && !isValidStatInput(player.assistsInput)
                  return <div className="attendance-player" key={player.id}>
                    <div className="manager-row attendance-row"><strong>{player.first} {player.last}</strong><div className="attendance-actions">
                      <button type="button" className={player.attendanceStatus === 'attended' ? 'attendance-choice attendance-attended attendance-active' : 'attendance-choice attendance-attended'} onClick={() => void markAttendance(match.id, player.id, 'attended')} disabled={busy || savingAttendanceDrafts.has(`${match.id}:${player.id}`)} aria-pressed={player.attendanceStatus === 'attended'}>הגיע</button>
                      <button type="button" className={player.attendanceStatus === 'late' ? 'attendance-choice attendance-late attendance-active' : 'attendance-choice attendance-late'} onClick={() => void markAttendance(match.id, player.id, 'late')} disabled={busy || savingAttendanceDrafts.has(`${match.id}:${player.id}`)} aria-pressed={player.attendanceStatus === 'late'}>איחר</button>
                      <button type="button" className={player.attendanceStatus === 'player_16' ? 'attendance-choice attendance-player-16 attendance-active' : 'attendance-choice attendance-player-16'} onClick={() => void markAttendance(match.id, player.id, 'player_16')} disabled={busy || savingAttendanceDrafts.has(`${match.id}:${player.id}`)} aria-pressed={player.attendanceStatus === 'player_16'}>שחקן 16</button>
                      <button type="button" className={player.attendanceStatus === 'no_show' ? 'attendance-choice attendance-no-show attendance-active' : 'attendance-choice attendance-no-show'} onClick={() => void markAttendance(match.id, player.id, 'no_show')} disabled={busy || savingAttendanceDrafts.has(`${match.id}:${player.id}`)} aria-pressed={player.attendanceStatus === 'no_show'}>הבריז</button>
                      <button type="button" className={player.attendanceStatus === 'excused' ? 'attendance-choice attendance-excused attendance-active' : 'attendance-choice attendance-excused'} onClick={() => void markAttendance(match.id, player.id, 'excused')} disabled={busy || savingAttendanceDrafts.has(`${match.id}:${player.id}`)} aria-pressed={player.attendanceStatus === 'excused'}>חיסור מוצדק</button>
                    </div></div>
                    {statsVisible && <div className="attendance-stats-row">
                      <span className="attendance-stats-caption">נתוני המשחק</span>
                      <label className={goalsInvalid ? 'attendance-stat-field attendance-stat-invalid' : 'attendance-stat-field'}><span>שערים</span><input type="number" inputMode="numeric" min="0" max="14" step="1" value={player.goalsInput} onFocus={(event) => { if (event.currentTarget.value === '0') markAttendanceStat(match.id, player.id, 'goalsInput', '') }} onChange={(event) => markAttendanceStat(match.id, player.id, 'goalsInput', event.currentTarget.value)} disabled={busy} aria-label={`שערים של ${player.first} ${player.last}`} aria-invalid={goalsInvalid} /><small>{goalsInvalid ? 'יש להזין מספר שלם בין 0 ל־14' : '0–14'}</small></label>
                      <label className={assistsInvalid ? 'attendance-stat-field attendance-stat-invalid' : 'attendance-stat-field'}><span>בישולים</span><input type="number" inputMode="numeric" min="0" max="14" step="1" value={player.assistsInput} onFocus={(event) => { if (event.currentTarget.value === '0') markAttendanceStat(match.id, player.id, 'assistsInput', '') }} onChange={(event) => markAttendanceStat(match.id, player.id, 'assistsInput', event.currentTarget.value)} disabled={busy} aria-label={`בישולים של ${player.first} ${player.last}`} aria-invalid={assistsInvalid} /><small>{assistsInvalid ? 'יש להזין מספר שלם בין 0 ל־14' : '0–14'}</small></label>
                    </div>}
                  </div>
                })}
                <button type="button" className="approve-button attendance-save" onClick={() => void saveAttendance(match)} disabled={!allMarked || busy || savingAttendanceDrafts.size > 0}>שמור נוכחות</button>
              </> : <p className="empty-list">לא נמצאו נרשמים למשחק הזה.</p>}
            </div>
          }) : <p className="empty-list">אין משחקים שממתינים לעדכון נוכחות.</p>}
        </div>
        <div className="manager-section manager-section-pending"><div className="list-heading"><h3>בקשות הצטרפות ממתינות</h3><span>{pendingMembers.length} בקשות</span></div>
          {pendingMembers.length ? pendingMembers.map((member) => <div className="manager-row" key={member.id}><div><strong>{member.first_name} {member.last_name}</strong><small>נרשם במתנ״ס</small></div><div className="manager-actions"><button className="approve-button" onClick={() => approveMember(member.id, true)}>אישור</button><button className="reject-button" onClick={() => approveMember(member.id, false)}>דחייה</button></div></div>) : <p className="empty-list">אין בקשות שממתינות לאישור.</p>}
        </div>
        <div className="manager-section manager-section-approved"><div className="list-heading"><h3>משתמשים מאושרים</h3><span>{approvedMembers.length} משתמשים</span></div>
          {approvedMembers.length ? approvedMembers.map((member) => {
            const canAddAbsence = !registrationOpen && latestClosedMatch?.players.some((player) => player.id === member.id && (player.result === 'selected' || player.result === 'attended'))
            return <div className="manager-row" key={member.id}><strong>{member.first_name} {member.last_name}</strong><div className="manager-member-actions">{member.role === 'manager' && <span className="manager-role-badge">מנהל</span>}{(member.id !== user?.id || canAddAbsence) && <div className="manager-member-menu"><button type="button" className="manager-member-menu-trigger" aria-label={`אפשרויות עבור ${member.first_name} ${member.last_name}`} aria-haspopup="menu" aria-expanded={openMemberMenuId === member.id} onClick={() => setOpenMemberMenuId((openId) => openId === member.id ? null : member.id)}>⋮</button>{openMemberMenuId === member.id && <div className="manager-member-menu-panel" role="menu">{member.id !== user?.id && (member.role === 'player' ? <button type="button" role="menuitem" onClick={() => void changeMemberRole(member, 'manager')}>הפוך למנהל</button> : <button type="button" role="menuitem" onClick={() => void changeMemberRole(member, 'player')}>הסר הרשאת מנהל</button>)}{canAddAbsence && <button type="button" role="menuitem" onClick={() => void addAbsence(member)}>הוסף היעדרות</button>}{member.id !== user?.id && <button type="button" role="menuitem" className="danger-menu-item" onClick={() => void revokeApproval(member)}>הסר משתמש</button>}</div>}</div>}</div></div>
          }) : <p className="empty-list">אין משתמשים מאושרים.</p>}
        </div>

      </section>}

      {notice && <div className="notice" role="status"><span>{notice}</span><button aria-label="סגירה" onClick={() => setNotice('')}>×</button></div>}
      <footer className="footer"><span>כדורגל זה יותר ממשחק.</span><span>נפגשים על הדשא <b>·</b> כל שבוע</span><a className="weather-attribution" href="https://open-meteo.com/" target="_blank" rel="noreferrer">נתוני תחזית: Open-Meteo</a></footer>

      {showGoalEventModal && gamePage && <div className="modal-backdrop" role="presentation" onClick={() => { if (!gameActionBusy) { setShowGoalEventModal(false); setEditingGameEvent(null) } }}><section className="game-confirm-modal game-event-modal" role="dialog" aria-modal="true" aria-labelledby="goal-event-title" onClick={(event) => event.stopPropagation()}><button type="button" className="modal-close" aria-label="סגירה" disabled={gameActionBusy} onClick={() => { setShowGoalEventModal(false); setEditingGameEvent(null) }}>×</button><h2 id="goal-event-title">{editingGameEvent ? 'עריכת אירוע' : 'דיווח על שער'}</h2><label>כבש<select value={goalScorerId} onChange={(event) => setGoalScorerId(event.target.value)}><option value="">בחירת כובש</option>{alphabeticalGamePlayers.map((player) => <option key={player.player_id} value={player.player_id}>{player.first_name} {player.last_name}</option>)}</select></label><label>בישל<select value={goalAssisterId} onChange={(event) => setGoalAssisterId(event.target.value)}><option value="">ללא מבשל</option>{alphabeticalGamePlayers.filter((player) => player.player_id !== goalScorerId).map((player) => <option key={player.player_id} value={player.player_id}>{player.first_name} {player.last_name}</option>)}</select></label><div className="game-confirm-actions"><button type="button" className="button button-quiet" disabled={gameActionBusy} onClick={() => { setShowGoalEventModal(false); setEditingGameEvent(null) }}>ביטול</button><button type="button" className="button button-primary" disabled={gameActionBusy || !goalScorerId} onClick={() => editingGameEvent ? void editGameEvent() : void saveGoalEvent()}>{gameActionBusy ? 'שומרים…' : 'שמור'}</button></div></section></div>}
      {pendingGameEvent && gamePage && <div className="modal-backdrop" role="presentation" onClick={() => { if (!gameActionBusy) setPendingGameEvent(null) }}><section className="game-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="game-confirm-title" onClick={(event) => event.stopPropagation()}><h2 id="game-confirm-title">לשחקן זה סומן שער בחצי הדקה האחרונה</h2><p>{gamePage.players.find((player) => player.player_id === pendingGameEvent.scorerId)?.first_name} {gamePage.players.find((player) => player.player_id === pendingGameEvent.scorerId)?.last_name} · האירוע הקודם דווח ב־{formatEventTime(pendingGameEvent.previousAt)}.</p><p>האם הוא כבש שוב?</p><div className="game-confirm-actions"><button type="button" className="button button-quiet" disabled={gameActionBusy} onClick={() => setPendingGameEvent(null)}>לא</button><button type="button" className="button button-primary" disabled={gameActionBusy} onClick={() => void saveGoalEvent(true)}>{gameActionBusy ? 'שומרים…' : 'כן'}</button></div></section></div>}

      {showJoin && <div className="modal-backdrop" role="presentation" onClick={() => setShowJoin(false)}>
        <section className="join-modal" role="dialog" aria-modal="true" aria-labelledby="join-title" onClick={(event) => event.stopPropagation()}>
          <button className="modal-close" aria-label="סגירה" onClick={() => setShowJoin(false)}>×</button>
          {requestSent ? <div className="success-state"><span>✓</span><h2 id="join-title">{authMode === 'login' ? 'תצוגת התחברות' : live ? 'הבקשה התקבלה' : 'בקשת ההצטרפות התקבלה'}</h2><p>{authMode === 'login' ? 'התחברות תופעל לאחר חיבור הפרויקט למסד הנתונים.' : live ? needsEmailConfirmation ? 'שלחנו קישור אימות לאימייל. אחרי האימות, מנהל המועדון יאשר את הבקשה.' : 'מנהל המועדון יעבור על הבקשה לפני שתוכל להירשם למשחק.' : 'זו תצוגה מקדימה. חיבור למסד הנתונים ישמור את בקשת ההצטרפות ויעביר אותה למנהל.'}</p><button className="button button-primary" onClick={() => setShowJoin(false)}>הבנתי</button></div>
          : authStep === 'reset-email-sent' ? <div className="success-state"><span>✓</span><h2 id="join-title">בדקו את האימייל</h2><p>אם קיים חשבון עם הכתובת הזו, נשלח אליו קישור לאיפוס הסיסמה.</p><button className="button button-primary" onClick={() => { setAuthStep('credentials'); setFormError('') }}>חזרה להתחברות</button></div>
          : authStep === 'password-updated' ? <div className="success-state"><span>✓</span><h2 id="join-title">הסיסמה עודכנה</h2><p>אפשר להמשיך לאתר עם הסיסמה החדשה.</p><button className="button button-primary" onClick={() => { setShowJoin(false); setAuthStep('credentials') }}>המשך לאתר</button></div>
          : authStep === 'choose-password' ? <>
            <span className="section-kicker">אבטחת החשבון</span><h2 id="join-title">בחירת סיסמה חדשה</h2>
            <p className="modal-intro">בחרו סיסמה חדשה באורך 8 תווים לפחות.</p>
            <form onSubmit={updateRecoveredPassword}>
              <label>סיסמה חדשה<input required type="password" minLength={8} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="לפחות 8 תווים" dir="ltr" /></label>
              <label>אימות סיסמה<input required type="password" minLength={8} autoComplete="new-password" value={passwordConfirmation} onChange={(event) => setPasswordConfirmation(event.target.value)} placeholder="הקלידו שוב את הסיסמה" dir="ltr" /></label>
              {formError && <p className="form-error" role="alert">{formError}</p>}
              <button className="button button-primary modal-submit" type="submit" disabled={busy}>{busy ? 'מעדכנים…' : 'עדכון סיסמה'}</button>
            </form>
          </>
          : authStep === 'forgot-password' ? <>
            <span className="section-kicker">שחזור גישה</span><h2 id="join-title">איפוס סיסמה</h2>
            <p className="modal-intro">נשלח קישור לאיפוס לכתובת האימייל של החשבון.</p>
            <form onSubmit={requestPasswordReset}>
              <label>כתובת אימייל<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" dir="ltr" /></label>
              {formError && <p className="form-error" role="alert">{formError}</p>}
              <button className="button button-primary modal-submit" type="submit" disabled={busy}>{busy ? 'שולחים…' : 'שליחת קישור איפוס'}</button>
              <button className="switch-auth" type="button" onClick={() => { setAuthStep('credentials'); setFormError('') }}>חזרה להתחברות</button>
            </form>
          </> : <>
            <span className="section-kicker">{authMode === 'join' ? 'ברוכים הבאים לקבוצה' : 'טוב לראות אותך שוב'}</span><h2 id="join-title">{authMode === 'join' ? 'בקשת הצטרפות' : 'התחברות'}</h2>
            <p className="modal-intro">{authMode === 'join' ? 'מלאו את הפרטים. מנהל המועדון יאשר את הבקשה לפני ההרשמה הראשונה.' : 'התחברו לחשבון המאושר כדי לנהל את ההרשמה השבועית.'}</p>
            <form onSubmit={submitAuth}>
              {authMode === 'join' && <><label>שם פרטי<input required value={firstName} onChange={(event) => setFirstName(event.target.value)} placeholder="למשל, עידו" /></label><label>שם משפחה<input required value={lastName} onChange={(event) => setLastName(event.target.value)} placeholder="למשל, ישראלי" /></label></>}
              <label>כתובת אימייל<input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" dir="ltr" /></label>
              <label>סיסמה<input required type="password" minLength={8} autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="לפחות 8 תווים" dir="ltr" /></label>
              {authMode === 'join' && <label className="check-label"><input required type="checkbox" checked={community} onChange={(event) => setCommunity(event.target.checked)} /><span>נרשמתי במתנ״ס</span></label>}
              {formError && <p className="form-error" role="alert">{formError}</p>}
              <button className="button button-primary modal-submit" type="submit" disabled={busy}>{busy ? 'רק רגע…' : authMode === 'join' ? 'שליחת בקשת הצטרפות' : 'התחברות'}</button>
              {authMode === 'login' && <button className="switch-auth" type="button" onClick={() => { setAuthStep('forgot-password'); setPassword(''); setFormError('') }}>שכחתי סיסמה</button>}
              <button className="switch-auth" type="button" onClick={() => { setAuthMode(authMode === 'join' ? 'login' : 'join'); setAuthStep('credentials'); setFormError('') }}>{authMode === 'join' ? 'כבר יש לך חשבון? התחברות' : 'חדש במועדון? בקשת הצטרפות'}</button>
              {authMode === 'join' && <p className="form-footnote">הבקשה תמתין לאישור מנהל לפני יצירת חשבון פעיל.</p>}
            </form>
          </>}
        </section>
      </div>}
    </main>
  )
}

export default App
