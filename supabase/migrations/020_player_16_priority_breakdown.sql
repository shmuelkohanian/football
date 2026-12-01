-- Expose player 16 appearances separately for the priority breakdown.
-- The priority calculation itself remains in refresh_signup_priorities().
create or replace view public.player_recent_stats
with (security_invoker = true)
as
with recent_weeks as (
  select m.id
  from public.matches m
  where m.status = 'completed'
    and m.week_start >= (
      timezone('Asia/Jerusalem', now())::date
      - extract(dow from timezone('Asia/Jerusalem', now()))::integer
      - 49
    )
    and m.week_start <= (
      timezone('Asia/Jerusalem', now())::date
      - extract(dow from timezone('Asia/Jerusalem', now()))::integer
    )
)
select p.id as player_id,
  count(*) filter (where coalesce(e.attendance_status, e.result::text) = 'attended')::integer as attended_last_8,
  count(*) filter (where e.attendance_status = 'player_16')::integer as player_16_last_8,
  count(*) filter (where coalesce(e.attendance_status, e.result::text) = 'no_show')::integer as no_shows_last_8,
  count(*) filter (where e.attendance_status = 'late')::integer as late_last_8
from public.profiles p
left join public.match_entries e on e.player_id = p.id and e.match_id in (select id from recent_weeks)
where p.status = 'approved'
group by p.id;
