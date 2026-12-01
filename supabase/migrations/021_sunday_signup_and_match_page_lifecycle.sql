-- The weekly signup opens Sunday at 09:00 and closes Sunday at 21:00
-- in Jerusalem. Cloudflare invokes this RPC at 18:01 and 19:01 UTC to
-- cover Israel's summer and winter offsets; only the invocation that lands
-- at 21:01 Jerusalem time performs finalization.
create or replace function public.signup_week_for_now()
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  local_now timestamp := timezone('Asia/Jerusalem', now());
  sunday date := local_now::date - extract(dow from local_now)::integer;
begin
  if exists (
    select 1 from public.matches m
    where m.week_start = sunday and m.status <> 'signup'
  ) then
    return null;
  end if;

  if local_now < sunday + time '09:00'
     or local_now >= sunday + time '21:00' then
    return null;
  end if;
  return sunday;
end;
$$;

create or replace function public.finalize_due_signup()
returns table (selected_player_id uuid, selected_rank integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  local_now timestamp := timezone('Asia/Jerusalem', now());
  v_week date;
begin
  if extract(isodow from local_now) <> 7
     or local_now::time < time '21:01'
     or local_now::time >= time '22:00' then
    return;
  end if;
  v_week := local_now::date;
  return query select * from private.finalize_weekly_signup_internal(v_week);
end;
$$;

grant execute on function public.signup_week_for_now() to anon, authenticated;
grant execute on function public.finalize_due_signup() to service_role;

-- Return the selected roster as soon as the Sunday-night lottery completes.
-- Event totals and the public event history remain hidden until 20:45 Monday.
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

  if v_match.status in ('selected', 'completed') then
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

revoke execute on function public.get_match_game_page(date) from public;
grant execute on function public.get_match_game_page(date) to anon, authenticated;
