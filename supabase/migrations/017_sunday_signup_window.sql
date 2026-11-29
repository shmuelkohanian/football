-- Weekly signup runs Sunday 09:00–21:00 in Israel time.
-- Finalize the roster as soon as the 12-hour signup window closes.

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
     or local_now::time < time '21:00'
     or local_now::time >= time '22:00' then
    return;
  end if;
  v_week := local_now::date;
  return query select * from private.finalize_weekly_signup_internal(v_week);
end;
$$;

create or replace function public.finalize_weekly_signup(p_week date)
returns table (selected_player_id uuid, selected_rank integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  local_now timestamp := timezone('Asia/Jerusalem', now());
  this_week date := local_now::date - extract(dow from local_now)::integer;
begin
  if not public.is_manager() then raise exception 'Manager access required'; end if;
  if p_week > this_week then raise exception 'Cannot finalize a future week'; end if;
  if local_now < p_week + time '21:00' and not exists (
    select 1 from public.signup_overrides o
    where o.week_start = p_week and o.is_open = false
  ) then
    raise exception 'Signup is still open';
  end if;
  return query select * from private.finalize_weekly_signup_internal(p_week);
end;
$$;

grant execute on function public.signup_week_for_now() to anon, authenticated;
grant execute on function public.finalize_due_signup() to service_role;
