# Escape Rooms — database + live dashboard setup

Everything runs on one free Supabase project. Do these steps once (about 10 minutes).

## 1. Create the database
1. Go to https://supabase.com → New project (any name, e.g. `escape-rooms`). Keep the database password safe.
2. Open **SQL Editor → New query**, paste all of `database/schema.sql`, press **Run**.
   It is safe to run again after an update.
3. Then paste all of `database/accounts.sql` and press **Run** (student accounts: NIAT number + password).

## 2. Connect the game and the dashboard
1. Supabase → **Project Settings → API** (Data API).
2. Copy the **Project URL** and the **anon public** key into `shared/config.js`:
   ```js
   window.ESCAPE_DB = window.ESCAPE_DB || {
     url: 'https://abcd1234.supabase.co',
     anonKey: 'eyJhbGciOi...'
   };
   ```
   The anon key is meant to be public. Logged-in students can only call the game functions for their own runs; they cannot read or change any table.
   Never put the `service_role` key here.

## 3. Your dashboard login
1. Supabase → **Authentication → Users → Add user → Create new user**: your email + a password, tick **Auto Confirm**.
2. SQL Editor, run (with your email):
   ```sql
   insert into public.dashboard_admins (email) values ('you@example.com') on conflict do nothing;
   ```
3. **Authentication → Sign In / Providers → Email**: keep **Allow new users to sign up** ON (students create their own accounts)
   and turn **Confirm email** OFF (student logins such as `niat24a1234@students.escape-rooms.app` receive no mail).
4. Open `dashboard/index.html` and sign in. Add more instructors the same way.

## How students play
- Open the room. First visit: **Create your account** (NIAT number, full name, email, password, confirm password), or **Log in** (NIAT number + password).
- The device remembers the login; the intro has **Change password** and **Log out**.
- Forgot password: open the student on the dashboard → **Reset password**, tell them the new one, and ask them to change it.
- The test account TEST-01 has no password at first: create an account with NIAT number `TEST-01` to use it.
- 10 attempts per room (change it on the dashboard). An attempt counts when they press **Enter the room**; closing the tab mid-game still uses that attempt.
- Every answer, opened lock, a heartbeat every 20 s, and the escape are saved. Students see all their attempts on the intro and escape screens.

## The dashboard
Tiles (students, plays, escaped %, average best score and time, playing now), **Playing now** with each student's lock progress, **Live answers**, **Question difficulty** (first-try % per question, ▲ HARD below 50%), best-score spread, the student table (search, sort, click a student for every attempt and their first-try results), **Export CSV**, and the attempts limit per room.
Updates arrive instantly through Supabase Realtime; it also refreshes every 15 s.

## Tests (no Supabase needed)
`NODE_PATH=<node_modules with playwright> node tests/<file>.js …`
- `play-through.js <w> <h> <outdir>` plays the whole room (`MOCK_DB=1` = with a fake database)
- `tracking.js <outdir>` checks accounts (create, log in, remembered login, change password, wrong password, duplicates), what reaches the database, and the attempt limit
- `dashboard.js <outdir>` opens the dashboard with sample data
- `database/schema.sql` + `accounts.sql` were tested in PGlite (Postgres in WebAssembly): limits, scoring, access rules
