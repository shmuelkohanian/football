# Supabase setup

1. Create a Supabase project and copy its project URL and publishable key into `.env.local`.
2. Apply migrations `001_initial_schema.sql` through `024_manager_add_final_roster_player.sql` in order in the Supabase SQL editor. Migrations 008–014 remove the temporary registration limit, set the roster size to 15, rank every registrant, add attendance statuses, calculate weighted priority over the previous eight weeks, save goals and assists, and provide monthly leaderboards that skip empty periods. Migration 016 restores automatic signup scheduling if migration 015 was applied. Migrations 019–022 add the live-match event system, migration 023 adds shared attendance drafts for managers, and migration 024 lets managers append an approved player to the published weekly roster without rerunning selection.
3. Create the first account through the app, then promote it from a trusted SQL Editor session:

   ```sql
   update public.profiles
   set status = 'approved', role = 'manager', approved_at = now()
   where id = (select id from auth.users where email = 'manager@example.com');
   ```

4. Set `SUPABASE_URL` and the project's secret API key as Cloudflare Worker variables/secrets. The secret key must never be placed in browser variables or committed to Git. The Worker sends it only as an `apikey` header.
5. Deploy the Worker. Its Sunday 18:01 and 19:01 UTC triggers cover the 21:01 Israel-time signup close in both standard and daylight time; the database function is idempotent.

The app uses these schema functions for account registration, unlimited weekly signup, manager approvals, roster selection, attendance, and live match event reporting. The live list shows the current ranking as it changes; when signup closes, the first 15 are selected and all remaining registrants appear in priority order. The match page opens for reporting at 20:45 Israel time on the scheduled Monday. Registered players can report events, and a manager's attendance save closes event reporting while transferring event totals into the attendance record. Before inviting players, configure the Supabase Auth email settings and the Cloudflare Worker secrets, then deploy the app.
