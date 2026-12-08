# Escape Rooms — database + live dashboard setup

Everything runs on one free Supabase project. Do these steps once (about 10 minutes).

## 1. Create the database
1. Go to https://supabase.com → New project (any name, e.g. `escape-rooms`). Keep the database password safe.
2. Open **SQL Editor → New query**, paste all of `database/schema.sql`, press **Run**.
   It is safe to run again after an update.
3. Then paste all of `database/accounts.sql` and press **Run**, then `database/no-password.sql` and **Run** (students start with their details, no password).
4. Then `database/add-validation.sql` and **Run**: proper checks for every sign-in (NIAT ID like `NIAT24A1234`, a real email, strong passwords for new accounts). The start form asks for University and Section (Batch is no longer asked; it is saved in `students.university`). Run it again whenever you re-run `accounts.sql` or `no-password.sql`. The pages run the same checks from `shared/validate.js`; every sign-in page loads that file.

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
- Open the room. First visit: one short form (**NIAT ID, full name, email, batch, section**) → **Start game**. No password.
- The browser remembers the details (also inside the learning portal's iframe). Next visit: a card with their details → **Yes, start game**.
- The intro page has **Edit details** (change batch, section, …) and **Not you?** (clears the saved details, empty form).
- Test login: start with NIAT ID `TEST-01` (any name and details). It plays with no attempt limit and saves nothing.
- The dashboard shows each student's batch and section, filters by both, and the CSV has NIAT ID, batch, section and email.

## The dashboard
`dashboard/index.html` (Practice HQ) tracks every practice in one place: escape rooms, classroom quizzes, coding practice, module quizzes and reading-material feedback. Pages:
- **Overview**: action cards (practising now, may need help, away 7+ days, feedback), key numbers, **Who needs help** (average best under 50%, never finished, out of attempts without passing, quiz ended early, 7+ days away, no practice 3 days after joining), students and minutes per day (30 days), session funnel.
- **Live now**: everyone active in the last 3 / 15 minutes, in any practice, with where they are.
- **Students**: every account with practices done, attempts, average best, passed, time, module quiz; click for the full record (every attempt of every practice, its answers, test-account and password actions).
- **Time spent**: all time / 7 days / today, per-day chart, by-student table. One attempt counts at most 60 min.
- **Practice**: every practice grouped by session, hardest questions, lowest pass rates. Click a practice for its own view (live progress, answers, question difficulty, attempts limit).
- **Module quizzes** and **Feedback**.
Pass = best finished attempt at 80%+ (`PASS` at the top of the script; module quizzes keep 70%, `QUIZ_PASS`). Every practice page shows the same 80% pass mark to students. Test accounts never count.
**Add every new practice to `shared/rooms.js`** (`ESCAPE_ROOMS`, `CODING_PRACTICES` or `MODULE_QUIZZES`) so it gets its name and session. A practice with data that is not listed still shows, under "Not in the practice list".
No extra SQL: the dashboard reads the tables the other scripts already create. Updates arrive through Supabase Realtime; everything also refreshes every 60 s.

## Tests (no Supabase needed)
`NODE_PATH=<node_modules with playwright> node tests/<file>.js …`
- `play-through.js <w> <h> <outdir>` plays the whole room (`MOCK_DB=1` = with a fake database)
- `tracking.js <outdir>` checks the start flow (form, remembered details, edit, Not you?), what reaches the database, the attempt limit, the test login and the offline error (`ROOM=coding-agent-cli` for the other room)
- `dashboard.js <outdir>` opens the dashboard with sample data for every practice and clicks through every page
- `database/schema.sql` + `accounts.sql` + `no-password.sql` were tested in PGlite (Postgres in WebAssembly): limits, scoring, access rules

## Module quiz (LangGraph League)
- Every module quiz lives in `module-quizzes/<quiz>/`; `module-quizzes/` lists them. Page: `module-quizzes/langgraph-league/`. Same start as the rooms: NIAT ID, full name, email, batch, section once; remembered on later visits (Welcome back card, Edit details, Not you?).
- Database: run `database/add-module-quiz.sql` once in the SQL Editor (after `add-validation.sql`). Safe to run again.
- One attempt per student by default. To allow more: `update room_settings set max_attempts = 2 where room = 'module-quiz-langgraph-league';`
- Results: `select * from exam_summary where exam = 'module-quiz-langgraph-league' order by score desc;` (every answer is in `exam_answers`, the full attempt in `exam_runs.state`).
- `TEST-01` takes the exam with no limit and saves nothing.
