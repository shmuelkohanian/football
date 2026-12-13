# Weekly Football Signup

A responsive, Hebrew-language web app for managing signup for a weekly football game.

## Stack

- React, TypeScript, and Vite for the website.
- Supabase Auth and PostgreSQL for accounts, manager approvals, signups, and attendance history.
- Cloudflare Workers for hosting and scheduled weekly selection.

## Run locally

1. Copy `.env.example` to `.env.local` and add the Supabase project URL and publishable key.
2. Run `npm install`.
3. Run `npm run dev`.

Apply `supabase/migrations/001_initial_schema.sql` to the Supabase project before using live data.

The first manager account must be promoted through the trusted Supabase SQL editor. Never expose the Supabase service role key in browser code.

## Deployment

Production deploys are built from the `main` branch.

Set `SUPABASE_URL` as a Cloudflare Worker variable and `SUPABASE_SECRET_KEY` as a Worker secret, then run `npm run deploy`. Sunday triggers at 18:01 and 19:01 UTC cover the 21:01 Jerusalem-time signup close in both standard and daylight time. The database finalizes only during the Sunday 21:01–22:00 window, and repeated runs cannot change a completed selection.

The initial interface includes the signup, account request, login, manager approval, and attendance flows. Configure Supabase before inviting players.
