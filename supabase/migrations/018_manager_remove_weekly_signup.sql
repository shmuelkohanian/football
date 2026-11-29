-- Managers can remove a player from one match without recording attendance.
-- The separate blocklist prevents that player from rejoining the same week.
create table public.manager_removed_signups (
  match_id uuid not null references public.matches(id) on delete cascade,
  player_id uuid not null references public.profiles(id) on delete cascade,
  removed_at timestamptz not null default now(),
  removed_by uuid not null references public.profiles(id),
  primary key (match_id, player_id)
);

alter table public.manager_removed_signups enable row level security;
revoke all on public.manager_removed_signups from public, anon, authenticated;

create or replace function public.set_weekly_signup(p_join boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_week date := public.signup_week_for_now();
  v_match_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'approved') then
    raise exception 'Approved membership required';
  end if;
  if v_week is null then raise exception 'Signup is closed'; end if;

  insert into public.matches (week_start, status) values (v_week, 'signup')
  on conflict (week_start) do update set week_start = excluded.week_start
  returning id into v_match_id;

  if exists (select 1 from public.matches m where m.id = v_match_id and m.status <> 'signup') then
    raise exception 'Signup is closed';
  end if;

  perform 1 from public.matches m where m.id = v_match_id for update;

  if p_join and exists (
    select 1 from public.manager_removed_signups r
    where r.match_id = v_match_id and r.player_id = auth.uid()
  ) then
    raise exception 'Signup was removed by a manager for this week';
  end if;

  if p_join then
    insert into public.match_entries (match_id, player_id)
    values (v_match_id, auth.uid())
    on conflict (match_id, player_id) do update set
      cancelled_at = null, signed_up_at = now(), result = 'selected', selection_rank = null;
  else
    update public.match_entries set cancelled_at = now()
    where match_id = v_match_id and player_id = auth.uid() and cancelled_at is null;
  end if;

  perform private.refresh_signup_priorities(v_match_id);
end;
$$;

create or replace function public.manager_remove_match_signup(p_match_id uuid, p_player_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.match_status;
  v_capacity integer := public.signup_capacity();
begin
  if not public.is_manager() then raise exception 'Manager access required'; end if;

  select m.status into v_status
  from public.matches m
  where m.id = p_match_id
  for update;

  if not found then raise exception 'Match not found'; end if;
  if v_status not in ('signup', 'selected') then
    raise exception 'This match is no longer available for signup removal';
  end if;
  if not exists (
    select 1 from public.match_entries e
    where e.match_id = p_match_id and e.player_id = p_player_id and e.cancelled_at is null
  ) then
    raise exception 'Active signup not found';
  end if;

  insert into public.manager_removed_signups (match_id, player_id, removed_by)
  values (p_match_id, p_player_id, auth.uid())
  on conflict (match_id, player_id) do update
    set removed_at = now(), removed_by = excluded.removed_by;

  delete from public.match_entries
  where match_id = p_match_id and player_id = p_player_id;

  if v_status = 'signup' then
    perform private.refresh_signup_priorities(p_match_id);
    return;
  end if;

  -- Finalized ranks already contain the tie-break lottery. Preserve their
  -- order, compact the list, and promote the next player without a new draw.
  with remaining_players as (
    select e.player_id,
      row_number() over (order by e.selection_rank, e.signed_up_at, e.player_id)::integer as new_rank
    from public.match_entries e
    where e.match_id = p_match_id and e.cancelled_at is null
  )
  update public.match_entries e
  set selection_rank = r.new_rank,
      result = case when r.new_rank <= v_capacity
        then 'selected'::public.participation_result
        else 'not_selected'::public.participation_result
      end
  from remaining_players r
  where e.match_id = p_match_id and e.player_id = r.player_id;
end;
$$;

revoke execute on function public.set_weekly_signup(boolean) from public, anon;
grant execute on function public.set_weekly_signup(boolean) to authenticated;
revoke execute on function public.manager_remove_match_signup(uuid, uuid) from public, anon;
grant execute on function public.manager_remove_match_signup(uuid, uuid) to authenticated;
