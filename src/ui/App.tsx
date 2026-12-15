Warning: truncated output (original token count: 21757)
Total output lines: 1173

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
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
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
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null)
      setProfile(null)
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
      const { data: entries } = await supabase!.from('match_entries').sele…7757 tokens truncated…an className="weather-hour-time" dir="ltr">{hour.time}</span>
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
          {requestSent ? <div className="success-state"><span>✓</span><h2 id="join-title">{authMode === 'login' ? 'תצוגת התחברות' : live ? 'הבקשה התקבלה' : 'בקשת ההצטרפות התקבלה'}</h2><p>{authMode === 'login' ? 'התחברות תופעל לאחר חיבור הפרויקט למסד הנתונים.' : live ? needsEmailConfirmation ? 'שלחנו קישור אימות לאימייל. אחרי האימות, מנהל המועדון יאשר את הבקשה.' : 'מנהל המועדון יעבור על הבקשה לפני שתוכל להירשם למשחק.' : 'זו תצוגה מקדימה. חיבור למסד הנתונים ישמור את בקשת ההצטרפות ויעביר אותה למנהל.'}</p><button className="button button-primary" onClick={() => setShowJoin(false)}>הבנתי</button></div> : <>
            <span className="section-kicker">{authMode === 'join' ? 'ברוכים הבאים לקבוצה' : 'טוב לראות אותך שוב'}</span><h2 id="join-title">{authMode === 'join' ? 'בקשת הצטרפות' : 'התחברות'}</h2>
            <p className="modal-intro">{authMode === 'join' ? 'מלאו את הפרטים. מנהל המועדון יאשר את הבקשה לפני ההרשמה הראשונה.' : 'התחברו לחשבון המאושר כדי לנהל את ההרשמה השבועית.'}</p>
            <form onSubmit={submitAuth}>
              {authMode === 'join' && <><label>שם פרטי<input required value={firstName} onChange={(event) => setFirstName(event.target.value)} placeholder="למשל, עידו" /></label><label>שם משפחה<input required value={lastName} onChange={(event) => setLastName(event.target.value)} placeholder="למשל, ישראלי" /></label></>}
              <label>כתובת אימייל<input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" dir="ltr" /></label>
              <label>סיסמה<input required type="password" minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="לפחות 8 תווים" dir="ltr" /></label>
              {authMode === 'join' && <label className="check-label"><input required type="checkbox" checked={community} onChange={(event) => setCommunity(event.target.checked)} /><span>נרשמתי במתנ״ס</span></label>}
              {formError && <p className="form-error" role="alert">{formError}</p>}
              <button className="button button-primary modal-submit" type="submit" disabled={busy}>{busy ? 'רק רגע…' : authMode === 'join' ? 'שליחת בקשת הצטרפות' : 'התחברות'}</button>
              <button className="switch-auth" type="button" onClick={() => { setAuthMode(authMode === 'join' ? 'login' : 'join'); setFormError('') }}>{authMode === 'join' ? 'כבר יש לך חשבון? התחברות' : 'חדש במועדון? בקשת הצטרפות'}</button>
              {authMode === 'join' && <p className="form-footnote">הבקשה תמתין לאישור מנהל לפני יצירת חשבון פעיל.</p>}
            </form>
          </>}
        </section>
      </div>}
    </main>
  )
}

export default App
