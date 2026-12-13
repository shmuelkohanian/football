-- Persist only attendance choices as manager drafts. Match statistics remain
-- sourced from live match events and are committed with final attendance.
create table public.match_attendance_drafts (
  match_id uuid not null,
  player_id uuid not null,
  status text not null check (status in ('attended', 'late', 'player_16', 'no_show', 'excused')),
  primary key (match_id, player_id),
  foreign key (match_id, player_id)
    references public.match_entries (match_id, player_id) on delete cascade
);

alter table public.match_attendance_drafts enable row level security;

create policy "Managers can read attendance drafts"
on public.match_attendance_drafts for select to authenticated
using (public.is_manager());

grant select on public.match_attendance_drafts to authenticated;
revoke insert, update, delete on public.match_attendance_drafts from public, anon, authenticated;

create or replace function public.save_match_attendance_draft(
  p_match_id uuid,
  p_player_id uuid,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match_status public.match_status;
begin
  if not public.is_manager() then raise exception 'Manager access required'; end if;
  if p_status not in ('attended', 'late', 'player_16', 'no_show', 'excused') then
    raise exception 'Invalid attendance status';
  end if;

  select m.status into v_match_status
  from public.matches m
  where m.id = p_match_id
  for update;
  if not found or v_match_status <> 'selected' then raise exception 'Match is not awaiting attendance'; end if;
  if not exists (
    select 1 from public.match_entries e
    where e.match_id = p_match_id and e.player_id = p_player_id and e.cancelled_at is null
  ) then raise exception 'Player is not registered for this match'; end if;

  insert into public.match_attendance_drafts (match_id, player_id, status)
  values (p_match_id, p_player_id, p_status)
  on conflict (match_id, player_id) do update set status = excluded.status;
end;
$$;

revoke execute on function public.save_match_attendance_draft(uuid, uuid, text) from public, anon;
grant execute on function public.save_match_attendance_draft(uuid, uuid, text) to authenticated;

-- p_attendance now carries final goals/assists only. Attendance statuses are
-- read from the shared draft table so a stale manager page cannot overwrite a
-- newer choice made by another manager.
create or replace function public.save_match_attendance(p_match_id uuid, p_attendance jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_registered_count integer;
  v_draft_count integer;
  v_value_count integer;
  v_distinct_player_count integer;
  v_item jsonb;
  v_value numeric;
  v_field text;
  v_match_status public.match_status;
begin
  if not public.is_manager() then raise exception 'Manager access required'; end if;
  if jsonb_typeof(p_attendance) <> 'array' then raise exception 'Attendance values must be an array'; end if;

  select m.status into v_match_status
  from public.matches m
  where m.id = p_match_id
  for update;
  if not found or v_match_status <> 'selected' then raise exception 'Match is not awaiting attendance'; end if;

  select count(*)::integer into v_registered_count
  from public.match_entries e
  where e.match_id = p_match_id and e.cancelled_at is null;

  select count(*)::integer into v_draft_count
  from public.match_attendance_drafts d
  join public.match_entries e on e.match_id = d.match_id and e.player_id = d.player_id
  where d.match_id = p_match_id and e.cancelled_at is null;
  if v_draft_count <> v_registered_count then raise exception 'Choose one attendance status for every registrant'; end if;

  select count(*)::integer, count(distinct item->>'player_id')::integer
  into v_value_count, v_distinct_player_count
  from jsonb_array_elements(p_attendance) item;
  if v_value_count <> v_registered_count or v_distinct_player_count <> v_value_count then
    raise exception 'Provide final statistics for every registrant';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_attendance) item
    where item->>'player_id' is null
      or not exists (
        select 1 from public.match_entries e
        where e.match_id = p_match_id and e.player_id = (item->>'player_id')::uuid and e.cancelled_at is null
      )
  ) then raise exception 'Attendance values contain an invalid registrant'; end if;

  for v_item in select value from jsonb_array_elements(p_attendance) loop
    foreach v_field in array array['goals', 'assists'] loop
      if not (v_item ? v_field) or jsonb_typeof(v_item->v_field) <> 'number' then
        raise exception 'Goals and assists must be whole numbers from 0 to 14';
      end if;
      v_value := (v_item->>v_field)::numeric;
      if v_value < 0 or v_value > 14 or v_value <> trunc(v_value) then
        raise exception 'Goals and assists must be whole numbers from 0 to 14';
      end if;
    end loop;
  end loop;

  update public.match_entries e
  set attendance_status = d.status,
      result = case d.status
        when 'attended' then 'attended'::public.participation_result
        when 'player_16' then 'attended'::public.participation_result
        when 'no_show' then 'no_show'::public.participation_result
        else e.result end,
      goals = case when d.status in ('attended', 'late', 'player_16') then (item->>'goals')::integer else 0 end,
      assists = case when d.status in ('attended', 'late', 'player_16') then (item->>'assists')::integer else 0 end
  from public.match_attendance_drafts d,
       jsonb_array_elements(p_attendance) item
  where d.match_id = p_match_id
    and d.player_id = e.player_id
    and e.match_id = p_match_id
    and e.cancelled_at is null
    and d.player_id = (item->>'player_id')::uuid;

  delete from public.match_attendance_drafts where match_id = p_match_id;
  update public.matches set status = 'completed' where id = p_match_id;
end;
$$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'match_attendance_drafts'
    ) then
      alter publication supabase_realtime add table public.match_attendance_drafts;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'matches'
    ) then
      alter publication supabase_realtime add table public.matches;
    end if;
  end if;
end;
$$;
