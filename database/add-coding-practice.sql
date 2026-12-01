-- Coding practice (coding-practice/ on the site): unlimited attempts, 100 points per question,
-- every step's code saved so students can read their earlier answers.
-- Run AFTER schema.sql, accounts.sql and no-password.sql:
-- Supabase → SQL Editor → New query → paste → Run. Safe to run again.
--
-- Students sign in with the same details as the escape rooms (student_start), so they stay in public.students.
-- The page writes only through the functions below (security definer); anon can't read the tables.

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

alter table public.coding_runs  enable row level security;
alter table public.coding_steps enable row level security;
drop policy if exists admin_read on public.coding_runs;
drop policy if exists admin_read on public.coding_steps;
create policy admin_read on public.coding_runs  for select to authenticated using (public.is_dashboard_admin());
create policy admin_read on public.coding_steps for select to authenticated using (public.is_dashboard_admin());
revoke all on public.coding_runs, public.coding_steps from anon;

-- every attempt of a student, newest first, plus the best finished score
create or replace function public.coding_status(p_niat text, p_practice text)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'runs', coalesce((select json_agg(json_build_object('id', r.id, 'attempt_no', r.attempt_no, 'status', r.status,
                        'score', r.score, 'total', r.total, 'q_scores', r.q_scores,
                        'started_at', r.started_at, 'finished_at', r.finished_at) order by r.attempt_no desc)
                      from coding_runs r where r.user_id = upper(trim(p_niat)) and r.practice = p_practice), '[]'::json),
    'best', (select max(score) from coding_runs where user_id = upper(trim(p_niat)) and practice = p_practice and status = 'finished'),
    'is_test', is_test_account(upper(trim(p_niat))))
$$;

-- a new attempt (no limit). Test IDs such as TEST-01 play without saving anything.
create or replace function public.coding_start(p_niat text, p_practice text, p_total int)
returns json language plpgsql security definer set search_path = public as $$
declare v_user text := upper(trim(coalesce(p_niat, ''))); v_no int; v_id uuid;
begin
  if not exists (select 1 from students where user_id = v_user) then raise exception 'Unknown student'; end if;
  if is_test_account(v_user) then return json_build_object('test', true, 'attempt_no', 1); end if;
  perform pg_advisory_xact_lock(hashtext(v_user || '|coding|' || p_practice));
  select coalesce(max(attempt_no), 0) + 1 into v_no from coding_runs where user_id = v_user and practice = p_practice;
  insert into coding_runs (user_id, practice, attempt_no, total) values (v_user, p_practice, v_no, greatest(p_total, 0))
  returning id into v_id;
  return json_build_object('run_id', v_id, 'attempt_no', v_no);
end $$;

-- save one finished step (again on a replay: the first save wins, like the score on the page)
create or replace function public.coding_save_step(p_run_id uuid, p_question int, p_step int, p_title text,
                                                   p_points numeric, p_max int, p_hints int, p_answer_lines int, p_code text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from coding_runs where id = p_run_id and status = 'playing') then return; end if;
  insert into coding_steps (run_id, question, step, title, points, max_points, hints, answer_lines, code)
  values (p_run_id, p_question, p_step, left(p_title, 120), least(greatest(p_points, 0), greatest(p_max, 0)), greatest(p_max, 0),
          greatest(p_hints, 0), greatest(p_answer_lines, 0), left(p_code, 20000))
  on conflict (run_id, question, step) do nothing;
  update coding_runs set
    score = (select coalesce(sum(points), 0) from coding_steps where run_id = p_run_id),
    q_scores = (select coalesce(jsonb_object_agg(q::text, s), '{}'::jsonb) from
                 (select question q, sum(points) s from coding_steps where run_id = p_run_id group by question) t),
    last_seen = now()
  where id = p_run_id;
end $$;

-- all questions done
create or replace function public.coding_finish(p_run_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare r coding_runs;
begin
  update coding_runs set status = 'finished', finished_at = now(), last_seen = now()
  where id = p_run_id and status = 'playing' returning * into r;
  if not found then select * into r from coding_runs where id = p_run_id; end if;
  if r.id is null then return null; end if;
  return coding_status(r.user_id, r.practice);
end $$;

-- the saved code of every step of every attempt (shown on the results screen)
create or replace function public.coding_responses(p_niat text, p_practice text)
returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('attempt_no', r.attempt_no, 'question', s.question, 'step', s.step, 'title', s.title,
                   'points', s.points, 'max_points', s.max_points, 'hints', s.hints, 'answer_lines', s.answer_lines, 'code', s.code)
                   order by r.attempt_no desc, s.question, s.step), '[]'::json)
  from coding_runs r join coding_steps s on s.run_id = r.id
  where r.user_id = upper(trim(p_niat)) and r.practice = p_practice
$$;

revoke execute on function public.coding_status(text, text)                                        from public, anon, authenticated;
revoke execute on function public.coding_start(text, text, int)                                    from public, anon, authenticated;
revoke execute on function public.coding_save_step(uuid, int, int, text, numeric, int, int, int, text) from public, anon, authenticated;
revoke execute on function public.coding_finish(uuid)                                              from public, anon, authenticated;
revoke execute on function public.coding_responses(text, text)                                     from public, anon, authenticated;
grant execute on function public.coding_status(text, text)                                        to anon, authenticated;
grant execute on function public.coding_start(text, text, int)                                    to anon, authenticated;
grant execute on function public.coding_save_step(uuid, int, int, text, numeric, int, int, int, text) to anon, authenticated;
grant execute on function public.coding_finish(uuid)                                              to anon, authenticated;
grant execute on function public.coding_responses(text, text)                                     to anon, authenticated;
