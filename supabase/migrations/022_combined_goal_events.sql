-- Store each reported goal as one event with a scorer and an optional assister.
-- Legacy standalone assist events remain readable and continue contributing
-- to attendance totals, while all new reports use the combined goal shape.
alter table public.match_events
  add column if not exists scorer_id uuid references public.profiles(id),
  add column if not exists assister_id uuid references public.profiles(id),
  add column if not exists edited_by uuid references public.profiles(id),
  add column if not exists edited_at timestamptz;

update public.match_events
set scorer_id = player_id
where event_type = 'goal' and scorer_id is null;

create index if not exists match_events_match_scorer_recent_idx
  on public.match_events (match_id, scorer_id, assister_id, created_at desc)
  where cancelled_at is null and event_type = 'goal';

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
      'is_manager', v_is_manager, 'players', '[]'::jsonb, 'events', '[]'::jsonb
    );
  end if;

  v_game_open := v_match.status = 'selected' and now() >= v_opens_at;
  select exists (
    select 1 from public.match_entries e
    join public.profiles p on p.id = e.player_id
    where e.match_id = v_match.id and e.player_id = auth.uid()
      and e.cancelled_at is null and p.status = 'approved'
  ) into v_is_enrolled;

  if v_match.status in ('selected', 'completed') then
    select coalesce(jsonb_agg(jsonb_build_object(
      'player_id', p.id, 'first_name', p.first_name, 'last_name', p.last_name,
      'rank', e.selection_rank,
      'goals', (select count(*)::integer from public.match_events ev where ev.match_id = v_match.id and ev.event_type = 'goal' and coalesce(ev.scorer_id, ev.player_id) = p.id and ev.cancelled_at is null),
      'assists', (select count(*)::integer from public.match_events ev where ev.match_id = v_match.id and ev.cancelled_at is null and ((ev.event_type = 'assist' and ev.player_id = p.id) or (ev.event_type = 'goal' and ev.assister_id = p.id)))
    ) order by e.selection_rank nulls last, e.signed_up_at), '[]'::jsonb)
    into v_players
    from public.match_entries e join public.profiles p on p.id = e.player_id
    where e.match_id = v_match.id and e.cancelled_at is null;
  end if;

  if v_game_open or v_match.status = 'completed' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', ev.id,
      'scorer_id', coalesce(ev.scorer_id, ev.player_id),
      'scorer_name', scorer.first_name || ' ' || scorer.last_name,
      'assister_id', ev.assister_id,
      'assister_name', case when ev.assister_id is null then null else assister.first_name || ' ' || assister.last_name end,
      'event_type', ev.event_type,
      'reported_by', reporter.first_name || ' ' || reporter.last_name,
      'created_at', ev.created_at,
      'edited_by', case when ev.edited_by is null then null else editor.first_name || ' ' || editor.last_name end,
      'edited_at', ev.edited_at
    ) order by ev.created_at asc, ev.id asc), '[]'::jsonb)
    into v_events
    from public.match_events ev
    join public.profiles scorer on scorer.id = coalesce(ev.scorer_id, ev.player_id)
    left join public.profiles assister on assister.id = ev.assister_id
    join public.profiles reporter on reporter.id = ev.reported_by
    left join public.profiles editor on editor.id = ev.edited_by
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
  p_scorer_id uuid,
  p_assister_id uuid,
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
  if p_event_id is null or p_scorer_id is null then raise exception 'Scorer and event id are required'; end if;
  if p_assister_id = p_scorer_id then raise exception 'Scorer cannot assist their own goal'; end if;

  select * into v_match from public.matches m where m.id = p_match_id for update;
  if not found then raise exception 'Match not found'; end if;

  select * into v_existing from public.match_events ev where ev.id = p_event_id;
  if found then
    if v_existing.match_id <> p_match_id or coalesce(v_existing.scorer_id, v_existing.player_id) <> p_scorer_id
       or v_existing.assister_id is distinct from p_assister_id or v_existing.event_type <> 'goal' or v_existing.reported_by <> auth.uid() then
      raise exception 'Event id was already used for a different action';
    end if;
    select count(*)::integer into v_total from public.match_events ev
      where ev.match_id = p_match_id and ev.event_type = 'goal' and coalesce(ev.scorer_id, ev.player_id) = p_scorer_id and ev.cancelled_at is null;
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
  if not exists (select 1 from public.match_entries e where e.match_id = p_match_id and e.player_id = p_scorer_id and e.cancelled_at is null) then
    raise exception 'Scorer is not registered for this match';
  end if;
  if p_assister_id is not null and not exists (select 1 from public.match_entries e where e.match_id = p_match_id and e.player_id = p_assister_id and e.cancelled_at is null) then
    raise exception 'Assister is not registered for this match';
  end if;

  select max(ev.created_at) into v_recent from public.match_events ev
  where ev.match_id = p_match_id and ev.event_type = 'goal'
    and coalesce(ev.scorer_id, ev.player_id) = p_scorer_id and ev.assister_id is not distinct from p_assister_id
    and ev.cancelled_at is null and ev.created_at >= now() - interval '30 seconds';
  if v_recent is not null and not p_confirm_duplicate then
    return jsonb_build_object('status', 'confirmation_required', 'previous_event_at', v_recent);
  end if;

  select count(*)::integer into v_total from public.match_events ev
  where ev.match_id = p_match_id and ev.event_type = 'goal' and coalesce(ev.scorer_id, ev.player_id) = p_scorer_id and ev.cancelled_at is null;
  if v_total >= 14 then raise exception 'Maximum per-player goal total reached'; end if;
  if p_assister_id is not null then
    select count(*)::integer into v_total from public.match_events ev
    where ev.match_id = p_match_id and ev.cancelled_at is null
      and ((ev.event_type = 'assist' and ev.player_id = p_assister_id) or (ev.event_type = 'goal' and ev.assister_id = p_assister_id));
    if v_total >= 14 then raise exception 'Maximum per-player assist total reached'; end if;
  end if;

  insert into public.match_events (id, match_id, player_id, scorer_id, assister_id, event_type, reported_by)
  values (p_event_id, p_match_id, p_scorer_id, p_scorer_id, p_assister_id, 'goal', auth.uid())
  returning * into v_event;
  return jsonb_build_object('status', 'added', 'event_id', v_event.id, 'created_at', v_event.created_at);
end;
$$;

create or replace function public.edit_match_event(p_event_id uuid, p_scorer_id uuid, p_assister_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.match_events%rowtype;
  v_match public.matches%rowtype;
begin
  if not public.is_manager() then raise exception 'Manager access required'; end if;
  if p_scorer_id is null or p_scorer_id = p_assister_id then raise exception 'Choose a valid scorer and assister'; end if;
  select * into v_event from public.match_events ev where ev.id = p_event_id;
  if not found then raise exception 'Event not found'; end if;
  select * into v_match from public.matches m where m.id = v_event.match_id for update;
  if v_match.status <> 'selected' then raise exception 'Match is closed'; end if;
  if v_event.event_type <> 'goal' or v_event.cancelled_at is not null then raise exception 'Only active goal events can be edited'; end if;
  if not exists (select 1 from public.match_entries e where e.match_id = v_event.match_id and e.player_id = p_scorer_id and e.cancelled_at is null) then raise exception 'Scorer is not registered for this match'; end if;
  if p_assister_id is not null and not exists (select 1 from public.match_entries e where e.match_id = v_event.match_id and e.player_id = p_assister_id and e.cancelled_at is null) then raise exception 'Assister is not registered for this match'; end if;
  update public.match_events
  set player_id = p_scorer_id, scorer_id = p_scorer_id, assister_id = p_assister_id,
      edited_by = auth.uid(), edited_at = now()
  where id = p_event_id;
end;
$$;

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
  if not exists (select 1 from public.matches m where m.id = p_match_id and m.status = 'selected') then
    raise exception 'Match is not awaiting attendance';
  end if;
  select count(*)::integer into v_registered_count from public.match_entries e where e.match_id = p_match_id and e.cancelled_at is null;
  select count(*)::integer, count(distinct item->>'player_id')::integer into v_decision_count, v_distinct_player_count from jsonb_array_elements(p_attendance) item;
  if v_decision_count <> v_registered_count or v_distinct_player_count <> v_decision_count then raise exception 'Choose one attendance status for every registrant'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_attendance) item
    where item->>'player_id' is null or item->>'status' is null
      or item->>'status' not in ('attended', 'late', 'no_show', 'excused', 'player_16')
      or not exists (select 1 from public.match_entries e where e.match_id = p_match_id and e.cancelled_at is null and e.player_id = (item->>'player_id')::uuid)
  ) then raise exception 'Attendance contains an invalid registrant or status'; end if;
  for v_item in select value from jsonb_array_elements(p_attendance) loop
    if v_item->>'status' in ('attended', 'late', 'player_16') then
      foreach v_field in array array['goals', 'assists'] loop
        if v_item ? v_field then
          if jsonb_typeof(v_item->v_field) <> 'number' then raise exception 'Goals and assists must be whole numbers from 0 to 14'; end if;
          v_value := (v_item->>v_field)::numeric;
          if v_value < 0 or v_value > 14 or v_value <> trunc(v_value) then raise exception 'Goals and assists must be whole numbers from 0 to 14'; end if;
        end if;
      end loop;
    end if;
  end loop;
  update public.match_entries e
  set attendance_status = item->>'status',
      result = case item->>'status'
        when 'attended' then 'attended'::public.participation_result
        when 'player_16' then 'attended'::public.participation_result
        when 'no_show' then 'no_show'::public.participation_result
        else e.result end,
      goals = case when item->>'status' in ('attended', 'late', 'player_16') then
        (select count(*)::integer from public.match_events ev where ev.match_id = p_match_id and ev.event_type = 'goal' and coalesce(ev.scorer_id, ev.player_id) = e.player_id and ev.cancelled_at is null)
        else 0 end,
      assists = case when item->>'status' in ('attended', 'late', 'player_16') then
        (select count(*)::integer from public.match_events ev where ev.match_id = p_match_id and ev.cancelled_at is null and ((ev.event_type = 'assist' and ev.player_id = e.player_id) or (ev.event_type = 'goal' and ev.assister_id = e.player_id)))
        else 0 end
  from jsonb_array_elements(p_attendance) item
  where e.match_id = p_match_id and e.cancelled_at is null and e.player_id = (item->>'player_id')::uuid;
  update public.matches set status = 'completed' where id = p_match_id;
end;
$$;

revoke execute on function public.get_match_game_page(date) from public;
revoke execute on function public.add_match_event(uuid, uuid, uuid, uuid, boolean) from public;
revoke execute on function public.edit_match_event(uuid, uuid, uuid) from public, anon;
revoke execute on function public.cancel_match_event(uuid) from public, anon;
revoke execute on function public.save_match_attendance(uuid, jsonb) from public, anon;
grant execute on function public.get_match_game_page(date) to anon, authenticated;
grant execute on function public.add_match_event(uuid, uuid, uuid, uuid, boolean) to authenticated;
grant execute on function public.edit_match_event(uuid, uuid, uuid) to authenticated;
grant execute on function public.cancel_match_event(uuid) to authenticated;
grant execute on function public.save_match_attendance(uuid, jsonb) to authenticated;
