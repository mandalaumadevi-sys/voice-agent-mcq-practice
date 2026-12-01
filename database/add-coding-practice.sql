-- Coding practice (coding-practice/ on the site): unlimited attempts, 100 points per question,
-- every step's code saved so students can read their earlier answers.
-- Students LOG IN with the escape-rooms account (NIAT number + password, database/accounts.sql), so every
-- attempt is stored under their own account. Run AFTER schema.sql and accounts.sql:
-- Supabase → SQL Editor → New query → paste → Run. Safe to run again.
--
-- The page writes only through the functions below (security definer, logged-in students only);
-- nobody can read the tables directly except dashboard admins.

-- an earlier draft took a typed NIAT ID; those functions are removed
drop function if exists public.coding_status(text, text);
drop function if exists public.coding_start(text, text, int);
drop function if exists public.coding_responses(text, text);

create table if not exists public.coding_runs (
  id          uuid primary key default gen_random_uuid(),
  user_id     text not null references public.students(user_id) on delete cascade,
  practice    text not null,                         -- e.g. 'voice-agent'
  attempt_no  int  not null,
  status      text not null default 'playing' check (status in ('playing', 'finished')),
  score       numeric(6,1) not null default 0,       -- sum of the step points
  total       int  not null default 300,
  q_scores    jsonb not null default '{}'::jsonb,    -- points per question, e.g. {"0": 92.4, "1": 100}
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  last_seen   timestamptz not null default now()
);
create index if not exists coding_runs_user on public.coding_runs (user_id, practice);

create table if not exists public.coding_steps (
  run_id       uuid not null references public.coding_runs(id) on delete cascade,
  question     int  not null,
  step         int  not null,
  title        text,
  points       numeric(5,1) not null default 0,
  max_points   int  not null default 0,
  hints        int  not null default 0,              -- lines that used a hint (each costs 10% of its line)
  answer_lines int  not null default 0,              -- lines filled in by "Show answer" or the solution (0 points)
  code         text,
  saved_at     timestamptz not null default now(),
  primary key (run_id, question, step)
);

-- every score kept as its own column too (added safely if the tables already exist)
alter table public.coding_runs add column if not exists q1_score         numeric(5,1) not null default 0;
alter table public.coding_runs add column if not exists q2_score         numeric(5,1) not null default 0;
alter table public.coding_runs add column if not exists q3_score         numeric(5,1) not null default 0;
alter table public.coding_runs add column if not exists steps_done       int not null default 0;
alter table public.coding_runs add column if not exists hints_used       int not null default 0;
alter table public.coding_runs add column if not exists answer_lines     int not null default 0;
alter table public.coding_runs add column if not exists solutions_opened int not null default 0;
alter table public.coding_runs add column if not exists runs_total       int not null default 0;
alter table public.coding_runs add column if not exists runs_failed      int not null default 0;
alter table public.coding_runs add column if not exists current_question int;
alter table public.coding_runs add column if not exists current_step     int;
alter table public.coding_runs add column if not exists time_limit_sec   int not null default 2100;   -- 35 minutes an attempt
alter table public.coding_runs add column if not exists elapsed_sec      int;                         -- from the first question to the end
alter table public.coding_runs add column if not exists timed_out        boolean not null default false;
alter table public.coding_steps add column if not exists lines       jsonb not null default '[]'::jsonb;  -- [{max, earned, state: own|hint|answer}]
alter table public.coding_steps add column if not exists runs        int not null default 0;
alter table public.coding_steps add column if not exists failed_runs int not null default 0;

-- one row for every scoring action, in order
create table if not exists public.coding_events (
  id       bigserial primary key,
  run_id   uuid not null references public.coding_runs(id) on delete cascade,
  user_id  text not null,
  at       timestamptz not null default now(),
  kind     text not null check (kind in ('open', 'run', 'hint', 'answer', 'solution', 'step_done', 'finish')),
  question int,
  step     int,
  line     int,                  -- the line a hint pointed at
  count    int,                  -- lines shown by the answer / solution
  points   numeric(6,1),         -- points earned (step_done) or lost (hint, answer, solution)
  ok       boolean,              -- run: did the code pass the checks
  detail   text                  -- run: the message the student saw
);
create index if not exists coding_events_run on public.coding_events (run_id, id);

alter table public.coding_runs  enable row level security;
alter table public.coding_steps enable row level security;
alter table public.coding_events enable row level security;
drop policy if exists admin_read on public.coding_runs;
drop policy if exists admin_read on public.coding_steps;
drop policy if exists admin_read on public.coding_events;
create policy admin_read on public.coding_runs  for select to authenticated using (public.is_dashboard_admin());
create policy admin_read on public.coding_steps for select to authenticated using (public.is_dashboard_admin());
create policy admin_read on public.coding_events for select to authenticated using (public.is_dashboard_admin());
revoke all on public.coding_runs, public.coding_steps, public.coding_events from anon;

-- every attempt of a student, newest first, plus the best finished score (internal)
create or replace function public.coding_status_of(p_user text, p_practice text)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'user_id', p_user,
    'name', (select name from students where user_id = p_user),
    'runs', coalesce((select json_agg(json_build_object('id', r.id, 'attempt_no', r.attempt_no, 'status', r.status,
                        'score', r.score, 'total', r.total, 'q_scores', r.q_scores, 'steps_done', r.steps_done, 'hints_used', r.hints_used,
                        'answer_lines', r.answer_lines, 'solutions_opened', r.solutions_opened, 'runs_total', r.runs_total,
                        'elapsed_sec', r.elapsed_sec, 'timed_out', r.timed_out, 'time_limit_sec', r.time_limit_sec,
                        'started_at', r.started_at, 'finished_at', r.finished_at) order by r.attempt_no desc)
                      from coding_runs r where r.user_id = p_user and r.practice = p_practice), '[]'::json),
    'best', (select max(score) from coding_runs where user_id = p_user and practice = p_practice and status = 'finished'),
    'is_test', is_test_account(p_user))
$$;

-- the logged-in student's attempts
create or replace function public.coding_my_status(p_practice text)
returns json language plpgsql stable security definer set search_path = public as $$
declare v_user text := my_user_id();
begin
  if v_user is null then raise exception 'Log in first'; end if;
  return coding_status_of(v_user, p_practice);
end $$;

-- a new attempt for the logged-in student (no limit). Test accounts such as TEST-01 play without saving anything.
create or replace function public.coding_my_start(p_practice text, p_total int)
returns json language plpgsql security definer set search_path = public as $$
declare v_user text := my_user_id(); v_no int; v_id uuid;
begin
  if v_user is null then raise exception 'Log in first'; end if;
  if is_test_account(v_user) then return json_build_object('test', true, 'attempt_no', 1); end if;
  perform pg_advisory_xact_lock(hashtext(v_user || '|coding|' || p_practice));
  select coalesce(max(attempt_no), 0) + 1 into v_no from coding_runs where user_id = v_user and practice = p_practice;
  insert into coding_runs (user_id, practice, attempt_no, total) values (v_user, p_practice, v_no, greatest(p_total, 0))
  returning id into v_id;
  return json_build_object('run_id', v_id, 'attempt_no', v_no);
end $$;

-- every total on the attempt, worked out again from its steps and events
create or replace function public.coding_recount(p_run_id uuid) returns void
language sql security definer set search_path = public as $$
  update coding_runs r set
    score        = coalesce((select sum(points) from coding_steps where run_id = p_run_id), 0),
    q_scores     = coalesce((select jsonb_object_agg(q::text, sc) from (select question q, sum(points) sc from coding_steps where run_id = p_run_id group by question) t), '{}'::jsonb),
    q1_score     = coalesce((select sum(points) from coding_steps where run_id = p_run_id and question = 0), 0),
    q2_score     = coalesce((select sum(points) from coding_steps where run_id = p_run_id and question = 1), 0),
    q3_score     = coalesce((select sum(points) from coding_steps where run_id = p_run_id and question = 2), 0),
    steps_done   = (select count(*) from coding_steps where run_id = p_run_id),
    hints_used   = (select count(*) from coding_events where run_id = p_run_id and kind = 'hint'),
    answer_lines = coalesce((select sum(count) from coding_events where run_id = p_run_id and kind in ('answer', 'solution')), 0),
    solutions_opened = (select count(*) from coding_events where run_id = p_run_id and kind = 'solution'),
    runs_total   = (select count(*) from coding_events where run_id = p_run_id and kind = 'run'),
    runs_failed  = (select count(*) from coding_events where run_id = p_run_id and kind = 'run' and not ok),
    last_seen    = now()
  where r.id = p_run_id
$$;

-- one scoring action of the student's own attempt (see coding_events.kind)
create or replace function public.coding_log(p_run_id uuid, p_kind text, p_question int, p_step int, p_line int,
                                             p_count int, p_points numeric, p_ok boolean, p_detail text)
returns void language plpgsql security definer set search_path = public as $$
declare v_user text := my_user_id();
begin
  if v_user is null or not exists (select 1 from coding_runs where id = p_run_id and user_id = v_user and status = 'playing') then return; end if;
  insert into coding_events (run_id, user_id, kind, question, step, line, count, points, ok, detail)
  values (p_run_id, v_user, p_kind, p_question, p_step, p_line, p_count, p_points, p_ok, left(p_detail, 500));
  if p_kind in ('open', 'run') then
    update coding_runs set current_question = p_question, current_step = p_step where id = p_run_id;
  end if;
  perform coding_recount(p_run_id);
end $$;

-- save one finished step of the student's own attempt (a replay doesn't change it: the first save wins)
drop function if exists public.coding_save_step(uuid, int, int, text, numeric, int, int, int, text);
create or replace function public.coding_save_step(p_run_id uuid, p_question int, p_step int, p_title text,
                                                   p_points numeric, p_max int, p_hints int, p_answer_lines int, p_code text,
                                                   p_lines jsonb, p_runs int, p_failed_runs int)
returns void language plpgsql security definer set search_path = public as $$
declare v_user text := my_user_id();
begin
  if v_user is null or not exists (select 1 from coding_runs where id = p_run_id and status = 'playing' and user_id = v_user) then return; end if;
  insert into coding_steps (run_id, question, step, title, points, max_points, hints, answer_lines, code, lines, runs, failed_runs)
  values (p_run_id, p_question, p_step, left(p_title, 120), least(greatest(p_points, 0), greatest(p_max, 0)), greatest(p_max, 0),
          greatest(p_hints, 0), greatest(p_answer_lines, 0), left(p_code, 20000), coalesce(p_lines, '[]'::jsonb),
          greatest(p_runs, 0), greatest(p_failed_runs, 0))
  on conflict (run_id, question, step) do nothing;
  if found then
    insert into coding_events (run_id, user_id, kind, question, step, points)
    values (p_run_id, v_user, 'step_done', p_question, p_step, least(greatest(p_points, 0), greatest(p_max, 0)));
  end if;
  perform coding_recount(p_run_id);
end $$;

-- the attempt ends: all questions done, or the 35 minutes ran out (timed_out)
drop function if exists public.coding_finish(uuid);
create or replace function public.coding_finish(p_run_id uuid, p_elapsed_sec int, p_timed_out boolean)
returns json language plpgsql security definer set search_path = public as $$
declare r coding_runs;
begin
  update coding_runs set status = 'finished', finished_at = now(), last_seen = now(), current_question = null, current_step = null,
         elapsed_sec = least(greatest(coalesce(p_elapsed_sec, 0), 0), time_limit_sec), timed_out = coalesce(p_timed_out, false)
  where id = p_run_id and status = 'playing' and user_id = my_user_id() returning * into r;
  if found then insert into coding_events (run_id, user_id, kind, points, detail)
                values (r.id, r.user_id, 'finish', r.score, case when r.timed_out then 'time up' else 'all questions done' end); end if;
  if not found then select * into r from coding_runs where id = p_run_id and user_id = my_user_id(); end if;
  if r.id is null then return null; end if;
  return coding_status_of(r.user_id, r.practice);
end $$;

-- the saved code of every step of every attempt of the logged-in student (results screen)
create or replace function public.coding_my_responses(p_practice text)
returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('attempt_no', r.attempt_no, 'question', s.question, 'step', s.step, 'title', s.title,
                   'points', s.points, 'max_points', s.max_points, 'hints', s.hints, 'answer_lines', s.answer_lines, 'code', s.code,
                   'lines', s.lines, 'runs', s.runs, 'failed_runs', s.failed_runs)
                   order by r.attempt_no desc, s.question, s.step), '[]'::json)
  from coding_runs r join coding_steps s on s.run_id = r.id
  where r.user_id = my_user_id() and r.practice = p_practice
$$;

revoke execute on function public.coding_status_of(text, text)                                     from public, anon, authenticated;
revoke execute on function public.coding_my_status(text)                                           from public, anon, authenticated;
revoke execute on function public.coding_my_start(text, int)                                       from public, anon, authenticated;
revoke execute on function public.coding_recount(uuid)                                            from public, anon, authenticated;
revoke execute on function public.coding_log(uuid, text, int, int, int, int, numeric, boolean, text) from public, anon, authenticated;
revoke execute on function public.coding_save_step(uuid, int, int, text, numeric, int, int, int, text, jsonb, int, int) from public, anon, authenticated;
revoke execute on function public.coding_finish(uuid, int, boolean)                                from public, anon, authenticated;
revoke execute on function public.coding_my_responses(text)                                        from public, anon, authenticated;
grant execute on function public.coding_my_status(text)                                           to authenticated;
grant execute on function public.coding_my_start(text, int)                                       to authenticated;
grant execute on function public.coding_log(uuid, text, int, int, int, int, numeric, boolean, text) to authenticated;
grant execute on function public.coding_save_step(uuid, int, int, text, numeric, int, int, int, text, jsonb, int, int) to authenticated;
grant execute on function public.coding_finish(uuid, int, boolean)                                to authenticated;
grant execute on function public.coding_my_responses(text)                                        to authenticated;

-- one row per student: attempts, best total, best per question, latest attempt (dashboard admins; or the SQL Editor)
drop view if exists public.coding_summary;
create view public.coding_summary with (security_invoker = true) as
select s.user_id, s.name, s.email, r.practice,
       count(r.id)                                         as attempts,
       count(r.id) filter (where r.status = 'finished')    as finished_attempts,
       max(r.score) filter (where r.status = 'finished')   as best_score,
       max(r.q1_score)                                     as best_q1,
       max(r.q2_score)                                     as best_q2,
       max(r.q3_score)                                     as best_q3,
       (array_agg(r.score order by r.attempt_no desc))[1]  as latest_score,
       sum(r.hints_used)                                   as hints_used,
       sum(r.answer_lines)                                 as answer_lines,
       sum(r.solutions_opened)                             as solutions_opened,
       count(r.id) filter (where r.timed_out)              as timed_out_attempts,
       min(r.elapsed_sec) filter (where r.status = 'finished' and not r.timed_out) as fastest_finish_sec,
       max(r.total)                                        as total,
       max(r.last_seen)                                    as last_seen
from public.students s
join public.coding_runs r on r.user_id = s.user_id
group by s.user_id, s.name, s.email, r.practice;
grant select on public.coding_summary to authenticated;
