-- Allow approved managers to append an approved player after the weekly
-- selection has been published, without recalculating or drawing again.
create or replace function public.manager_add_player_to_final_roster(
  p_match_id uuid,
  p_player_id uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.match_status;
  v_selection_completed_at timestamptz;
  v_rank integer;
  v_capacity integer := public.signup_capacity();
begin
  if not public.is_manager() then
    raise exception 'Manager access required';
  end if;

  select m.status, m.selection_completed_at
  into v_status, v_selection_completed_at
  from public.matches m
  where m.id = p_match_id
  for update;

  if not found then raise exception 'Match not found'; end if;
  if v_status <> 'selected' or v_selection_completed_at is null then
    raise exception 'Final roster is not available for changes';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = p_player_id
      and p.status = 'approved'
      and p.role = 'player'
  ) then
    raise exception 'Approved player not found';
  end if;

  if exists (
    select 1 from public.match_entries e
    where e.match_id = p_match_id
      and e.player_id = p_player_id
      and e.cancelled_at is null
  ) then
    raise exception 'Player is already registered';
  end if;

  select coalesce(max(e.selection_rank), 0) + 1 into v_rank
  from public.match_entries e
  where e.match_id = p_match_id and e.cancelled_at is null;

  insert into public.match_entries (
    match_id, player_id, signed_up_at, cancelled_at, result,
    selection_rank, attendance_status, goals, assists
  ) values (
    p_match_id, p_player_id, now(), null,
    case when v_rank <= v_capacity then 'selected'::public.participation_result
      else 'not_selected'::public.participation_result end,
    v_rank, null, 0, 0
  )
  on conflict (match_id, player_id) do update set
    signed_up_at = excluded.signed_up_at,
    cancelled_at = null,
    result = excluded.result,
    selection_rank = excluded.selection_rank,
    attendance_status = null,
    goals = 0,
    assists = 0;

  return v_rank;
end;
$$;

revoke execute on function public.manager_add_player_to_final_roster(uuid, uuid) from public, anon;
grant execute on function public.manager_add_player_to_final_roster(uuid, uuid) to authenticated;
