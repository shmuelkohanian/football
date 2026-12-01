-- Live match events. Events are append-only except for manager cancellation;
-- public reads are exposed through a narrowly-scoped RPC.

create table public.match_events (
  id uuid primary key,
  match_id uuid not null references public.matches(id) on delete cascade,
  player_id uuid not null references public.profiles(id) on delete cascade,
  event_type text not null check (event_type in ('goal', 'assist')),
  reported_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles(id),
  check ((cancelled_at is null) = (cancelled_by is null))
);

create index match_events_match_active_created_idx
  on public.match_events (match_id, created_at desc) where cancelled_at is null;
create index match_events_player_recent_idx
  on public.match_events (match_id, player_id, event_type, created_at desc) where cancelled_at is null;

alter table public.match_events enable row level security;
revoke all on public.match_events from public, anon, authenticated;

-- A public read-only view model; write permissions are computed for the
-- caller, while player and event details are intentionally public on this page.
create or replace function public.get_match_game_page(p_week_start date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_match public.matches%rowtype;
  v_opens_at timestamptz := ((p_week_start + 1 + time '20:45')::timestamp at time zone 'Asia/Jerusalem');
  v_is_enrolled boolean := false;
  v_is_manager boolean := public.is_manager();
  v_game_open boolean := false;
  v_players jsonb := '[]'::jsonb;
  v_events jsonb := '[]'::jsonb;
begin
  select * into v_match from public.matches m where m.week_start = p_week_start;
  if not found then
    return jsonb_build_object(
      'match_id', null, 'week_start', p_week_start, 'status', 'not_created',
      'opens_at', v_opens_at, 'game_open', false, 'can_report', false,
      'players', '[]'::jsonb, 'events', '[]'::jsonb
    );
  end if;

  v_game_open := v_match.status = 'selected' and now() >= v_opens_at;
  select exists (
    select 1 from public.match_entries e
    join public.profiles p on p.id = e.player_id
    where e.match_id = v_match.id and e.player_id = auth.uid()
      and e.cancelled_at is null and p.status = 'approved'
  ) into v_is_enrolled;

  -- Managers need event totals in the attendance form after the match, even
  -- if the page is opened before the public match-page start time.
  if v_game_open or v_match.status = 'completed' or v_is_manager then
    select coalesce(jsonb_agg(jsonb_build_object(
      'player_id', p.id, 'first_name', p.first_name, 'last_name', p.last_name,
      'rank', e.selection_rank,
      'goals', (select count(*)::integer from public.match_events ev where ev.match_id = v_match.id and ev.player_id = p.id and ev.event_type = 'goal' and ev.cancelled_at is null),
      'assists', (select count(*)::integer from public.match_events ev where ev.match_id = v_match.id and ev.player_id = p.id and ev.event_type = 'assist' and ev.cancelled_at is null)
    ) order by e.selection_rank nulls last, e.signed_up_at), '[]'::jsonb)
    into v_players
    from public.match_entries e join public.profiles p on p.id = e.player_id
    where e.match_id = v_match.id and e.cancelled_at is null;
  end if;

  if v_game_open or v_match.status = 'completed' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', ev.id, 'player_id', ev.player_id,
      'player_name', player.first_name || ' ' || player.last_name,
      'event_type', ev.event_type, 'reported_by', reporter.first_name || ' ' || reporter.last_name,
      'created_at', ev.created_at
    ) order by ev.created_at desc, ev.id desc), '[]'::jsonb)
    into v_events
    from public.match_events ev
    join public.profiles player on player.id = ev.player_id
    join public.profiles reporter on reporter.id = ev.reported_by
    where ev.match_id = v_match.id and ev.cancelled_at is null;
  end if;

  return jsonb_build_object(
    'match_id', v_match.id, 'week_start', v_match.week_start, 'status', v_match.status,
    'opens_at', v_opens_at, 'game_open', v_game_open,
    'can_report', v_is_enrolled and v_game_open,
    'is_manager', v_is_manager, 'players', v_players, 'events', v_events
  );
end;
$$;

create or replace function public.add_match_event(
  p_match_id uuid,
  p_player_id uuid,
  p_event_type text,
  p_event_id uuid,
  p_confirm_duplicate boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match public.matches%rowtype;
  v_existing public.match_events%rowtype;
  v_recent timestamptz;
  v_opens_at timestamptz;
  v_event public.match_events%rowtype;
  v_total integer;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if p_event_type not in ('goal', 'assist') then raise exception 'Invalid event type'; end if;
  if p_event_id is null then raise exception 'Event id required'; end if;

  select * into v_match from public.matches m where m.id = p_match_id for update;
  if not found then raise exception 'Match not found'; end if;

  -- A repeated network request for the same click returns the original event.
  select * into v_existing from public.match_events ev where ev.id = p_event_id;
  if found then
    if v_existing.match_id <> p_match_id or v_existing.player_id <> p_player_id
       or v_existing.event_type <> p_event_type or v_existing.reported_by <> auth.uid() then
      raise exception 'Event id was already used for a different action';
    end if;
    select count(*)::integer into v_total from public.match_events ev
      where ev.match_id = p_match_id and ev.player_id = p_player_id
        and ev.event_type = p_event_type and ev.cancelled_at is null;
    return jsonb_build_object('status', 'added', 'event_id', p_event_id, 'total', v_total, 'created_at', v_existing.created_at);
  end if;

  if v_match.status <> 'selected' then raise exception 'Match is closed'; end if;
  v_opens_at := ((v_match.week_start + 1 + time '20:45')::timestamp at time zone 'Asia/Jerusalem');
  if now() < v_opens_at then raise exception 'Game has not opened yet'; end if;
  if not exists (
    select 1 from public.match_entries e join public.profiles p on p.id = e.player_id
    where e.match_id = p_match_id and e.player_id = auth.uid()
      and e.cancelled_at is null and p.status = 'approved'
  ) then raise exception 'Only registered players can report match events'; end if;
  if not exists (
    select 1 from public.match_entries e
    where e.match_id = p_match_id and e.player_id = p_player_id and e.cancelled_at is null
  ) then raise exception 'Player is not registered for this match'; end if;

  select max(ev.created_at) into v_recent from public.match_events ev
  where ev.match_id = p_match_id and ev.player_id = p_player_id
    and ev.event_type = p_event_type and ev.cancelled_at is null
    and ev.created_at >= now() - interval '30 seconds';
  if v_recent is not null and not p_confirm_duplicate then
    return jsonb_build_object('status', 'confirmation_required', 'previous_event_at', v_recent);
  end if;

  select count(*)::integer into v_total from public.match_events ev
  where ev.match_id = p_match_id and ev.player_id = p_player_id
    and ev.event_type = p_event_type and ev.cancelled_at is null;
  if v_total >= 14 then raise exception 'Maximum per-player match total reached'; end if;

  insert into public.match_events (id, match_id, player_id, event_type, reported_by)
  values (p_event_id, p_match_id, p_player_id, p_event_type, auth.uid())
  returning * into v_event;

  select count(*)::integer into v_total from public.match_events ev
  where ev.match_id = p_match_id and ev.player_id = p_player_id
    and ev.event_type = p_event_type and ev.cancelled_at is null;
  return jsonb_build_object('status', 'added', 'event_id', v_event.id, 'total', v_total, 'created_at', v_event.created_at);
end;
$$;

create or replace function public.cancel_match_event(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match_id uuid;
  v_match public.matches%rowtype;
begin
  if not public.is_manager() then raise exception 'Manager access required'; end if;
  select ev.match_id into v_match_id from public.match_events ev where ev.id = p_event_id;
  if not found then raise exception 'Event not found'; end if;
  select * into v_match from public.matches m where m.id = v_match_id for update;
  if v_match.status <> 'selected' then raise exception 'Match is closed'; end if;
  update public.match_events set cancelled_at = now(), cancelled_by = auth.uid()
  where id = p_event_id and cancelled_at is null;
  if not found then raise exception 'Event is already cancelled'; end if;
end;
$$;

-- Serialize the attendance close against event submissions. The event totals
-- are authoritative and replace any stale client-side numbers in the payload.
create or replace function public.save_match_attendance(p_match_id uuid, p_attendance jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_registered_count integer;
  v_decision_count integer;
  v_distinct_player_count integer;
  v_item jsonb;
  v_value numeric;
  v_field text;
begin
  if not public.is_manager() then raise exception 'Manager access required'; end if;
  if jsonb_typeof(p_attendance) <> 'array' then raise exception 'Attendance must be an array'; end if;
  perform 1 from public.matches m where m.id = p_match_id and m.status = 'selected' for update;
  if not found then raise exception 'Match is not awaiting attendance'; end if;

  select count(*)::integer into v_registered_count from public.match_entries e
    where e.match_id = p_match_id and e.cancelled_at is null;
  select count(*)::integer, count(distinct item->>'player_id')::integer
    into v_decision_count, v_distinct_player_count from jsonb_array_elements(p_attendance) item;
  if v_decision_count <> v_registered_count or v_distinct_player_count <> v_decision_count then
    raise exception 'Choose one attendance status for every registrant';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_attendance) item
    where item->>'player_id' is null or item->>'status' is null
      or item->>'status' not in ('attended', 'late', 'no_show', 'excused')
      or not exists (select 1 from public.match_entries e where e.match_id = p_match_id
        and e.cancelled_at is null and e.player_id = (item->>'player_id')::uuid)
  ) then raise exception 'Attendance contains an invalid registrant or status'; end if;

  for v_item in select value from jsonb_array_elements(p_attendance) loop
    if v_item->>'status' in ('attended', 'late') then
      foreach v_field in array array['goals', 'assists'] loop
        if v_item ? v_field then
          if jsonb_typeof(v_item->v_field) <> 'number' then raise exception 'Invalid goal or assist value'; end if;
          v_value := (v_item->>v_field)::numeric;
          if v_value < 0 or v_value > 14 or v_value <> trunc(v_value) then raise exception 'Invalid goal or assist value'; end if;
        end if;
      end loop;
    end if;
  end loop;

  update public.match_entries e
  set attendance_status = item->>'status',
      result = case item->>'status'
        when 'attended' then 'attended'::public.participation_result
        when 'no_show' then 'no_show'::public.participation_result
        else e.result end,
      goals = case when item->>'status' in ('attended', 'late') then
        case when exists (select 1 from public.match_events ev where ev.match_id = p_match_id and ev.player_id = e.player_id and ev.event_type = 'goal')
          then (select count(*)::integer from public.match_events ev where ev.match_id = p_match_id and ev.player_id = e.player_id and ev.event_type = 'goal' and ev.cancelled_at is null)
          else coalesce((item->>'goals')::integer, 0) end
        else 0 end,
      assists = case when item->>'status' in ('attended', 'late') then
        case when exists (select 1 from public.match_events ev where ev.match_id = p_match_id and ev.player_id = e.player_id and ev.event_type = 'assist')
          then (select count(*)::integer from public.match_events ev where ev.match_id = p_match_id and ev.player_id = e.player_id and ev.event_type = 'assist' and ev.cancelled_at is null)
          else coalesce((item->>'assists')::integer, 0) end
        else 0 end
  from jsonb_array_elements(p_attendance) item
  where e.match_id = p_match_id and e.cancelled_at is null and e.player_id = (item->>'player_id')::uuid;

  update public.matches set status = 'completed' where id = p_match_id;
end;
$$;

revoke execute on function public.get_match_game_page(date) from public;
revoke execute on function public.add_match_event(uuid, uuid, text, uuid, boolean) from public;
revoke execute on function public.cancel_match_event(uuid) from public, anon;
revoke execute on function public.save_match_attendance(uuid, jsonb) from public, anon;
grant execute on function public.get_match_game_page(date) to anon, authenticated;
grant execute on function public.add_match_event(uuid, uuid, text, uuid, boolean) to authenticated;
grant execute on function public.cancel_match_event(uuid) to authenticated;
grant execute on function public.save_match_attendance(uuid, jsonb) to authenticated;
