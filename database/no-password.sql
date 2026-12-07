-- No-password start: students type their NIAT ID, name, email, batch and section once; the game remembers them
-- on that device and next time they only confirm and start. Run AFTER schema.sql and accounts.sql:
-- Supabase → SQL Editor → New query → paste → Run. Safe to run again.
-- Then run add-validation.sql (again): it replaces the sign-in checks in this file with stricter ones.
--
-- Students already in the database keep their runs (matched by NIAT ID = user_id).
-- The password functions in accounts.sql keep working for pages that still use them.

alter table public.students add column if not exists batch   text;
alter table public.students add column if not exists section text;
drop index if exists public.students_email_unique;     -- no checks: two NIAT IDs may share an email

-- save (or update) the student's details and return their attempts for this room
drop function if exists public.student_start(text, text, text, text, text, text);   -- add-validation.sql replaces it again (university)
create or replace function public.student_start(p_niat text, p_name text, p_email text, p_batch text, p_section text, p_room text)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_niat text := upper(trim(coalesce(p_niat, '')));
  v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_mail text := lower(trim(coalesce(p_email, '')));
  v_batch text := regexp_replace(trim(coalesce(p_batch, '')), '\s+', ' ', 'g');
  v_sec  text := upper(regexp_replace(trim(coalesce(p_section, '')), '\s+', ' ', 'g'));
  v_used int; v_max int;
begin
  if v_niat !~ '^[A-Z0-9_-]{3,30}$' then raise exception 'Enter your NIAT ID (letters and digits only).'; end if;
  if length(v_name) < 2 or length(v_name) > 80 then raise exception 'Enter your full name.'; end if;
  if v_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_mail) > 120 then raise exception 'Enter your email.'; end if;
  if v_batch = '' or length(v_batch) > 40 then raise exception 'Enter your batch.'; end if;
  if v_sec = '' or length(v_sec) > 20 then raise exception 'Enter your section.'; end if;
  insert into students (user_id, roll_no, name, email, batch, section)
  values (v_niat, v_niat, v_name, v_mail, v_batch, v_sec)
  on conflict (user_id) do update set name = excluded.name, email = excluded.email, batch = excluded.batch,
                                      section = excluded.section, updated_at = now();
  select count(*) into v_used from runs where user_id = v_niat and room = p_room;
  v_max := attempts_limit(v_niat, p_room);
  return json_build_object('user_id', v_niat, 'name', v_name, 'email', v_mail, 'batch', v_batch, 'section', v_sec,
                           'attempts_used', v_used, 'max_attempts', v_max, 'attempts_left', greatest(v_max - v_used, 0),
                           'is_test', is_test_account(v_niat), 'runs', runs_of(v_niat, p_room))
         ::jsonb || best_of(v_niat, p_room)::jsonb;
end $$;

-- start a run for that NIAT ID (test IDs such as TEST-01 play without saving anything)
create or replace function public.student_run(p_niat text, p_room text, p_total int, p_locks_total int)
returns json language plpgsql security definer set search_path = public as $$
declare v_user text := upper(trim(coalesce(p_niat, ''))); v_used int; v_max int; v_id uuid;
begin
  if not exists (select 1 from students where user_id = v_user) then raise exception 'Unknown student'; end if;
  if is_test_account(v_user) then
    return json_build_object('test', true, 'attempt_no', 1, 'max_attempts', attempts_limit(v_user, p_room), 'attempts_left', attempts_limit(v_user, p_room));
  end if;
  perform pg_advisory_xact_lock(hashtext(v_user || '|' || p_room));   -- two tabs can't both take the last attempt
  select count(*) into v_used from runs where user_id = v_user and room = p_room;
  v_max := attempts_limit(v_user, p_room);
  if v_used >= v_max then
    return json_build_object('blocked', true, 'attempts_used', v_used, 'max_attempts', v_max);
  end if;
  insert into runs (user_id, room, attempt_no, total, locks_total)
  values (v_user, p_room, v_used + 1, greatest(p_total, 0), greatest(p_locks_total, 0))
  returning id into v_id;
  return json_build_object('run_id', v_id, 'attempt_no', v_used + 1, 'max_attempts', v_max, 'attempts_left', v_max - v_used - 1);
end $$;

-- the run functions work from the run's own ID (a random UUID only that game tab knows), with or without a login
create or replace function public.log_answer(p_run_id uuid, p_object_id text, p_question_idx int, p_question text,
                                             p_correct boolean, p_first_try boolean, p_try_no int)
returns void language plpgsql security definer set search_path = public as $$
declare r runs;
begin
  select * into r from runs where id = p_run_id;
  if not found or r.status <> 'playing' then return; end if;
  insert into answers (run_id, user_id, room, object_id, question_idx, question, correct, first_try, try_no)
  values (p_run_id, r.user_id, r.room, p_object_id, p_question_idx, left(p_question, 500), p_correct, p_first_try, p_try_no);
  update runs set
    score = (select count(*) from answers where run_id = p_run_id and first_try and correct),
    current_lock = p_object_id,
    last_seen = now()
  where id = p_run_id;
end $$;

create or replace function public.update_run(p_run_id uuid, p_locks_opened int, p_current_lock text, p_elapsed_sec int)
returns void language sql security definer set search_path = public as $$
  update runs set
    locks_opened = greatest(locks_opened, least(p_locks_opened, locks_total)),
    current_lock = coalesce(p_current_lock, current_lock),
    elapsed_sec  = greatest(elapsed_sec, p_elapsed_sec),
    last_seen    = now()
  where id = p_run_id and status = 'playing'
$$;

create or replace function public.finish_run(p_run_id uuid, p_elapsed_sec int)
returns json language plpgsql security definer set search_path = public as $$
declare r runs;
begin
  update runs set
    status = 'escaped',
    locks_opened = locks_total,
    current_lock = null,
    elapsed_sec = greatest(elapsed_sec, p_elapsed_sec),
    score = (select count(*) from answers where run_id = p_run_id and first_try and correct),
    finished_at = now(), last_seen = now()
  where id = p_run_id and status = 'playing'
  returning * into r;
  if not found then return null; end if;
  return json_build_object('score', r.score, 'attempt_no', r.attempt_no, 'attempts_left',
                           attempts_limit(r.user_id, r.room) - (select count(*) from runs where user_id = r.user_id and room = r.room)::int,
                           'runs', runs_of(r.user_id, r.room))
         ::jsonb || best_of(r.user_id, r.room)::jsonb;
end $$;

-- dashboard list: batch and section next to each student
drop view if exists public.student_summary;
create or replace view public.student_summary with (security_invoker = true) as
select s.user_id, s.roll_no, s.name, r.room,
       count(r.id)                                           as attempts_used,
       count(r.id) filter (where r.status = 'escaped')        as escapes,
       max(r.score) filter (where r.status = 'escaped')       as best_score,
       min(r.elapsed_sec) filter (where r.status = 'escaped') as best_time,
       max(r.total)                                          as total,
       max(r.last_seen)                                      as last_seen,
       bool_or(r.status = 'playing' and r.last_seen > now() - interval '60 seconds') as playing_now,
       exists (select 1 from public.test_accounts t where t.user_id = s.user_id) as is_test,
       s.batch, s.section
from public.students s
join public.runs r on r.user_id = s.user_id
group by s.user_id, s.roll_no, s.name, s.batch, s.section, r.room;
grant select on public.student_summary to authenticated;

revoke execute on function public.student_start(text, text, text, text, text, text) from public;
revoke execute on function public.student_run(text, text, int, int)                 from public;
grant execute on function public.student_start(text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.student_run(text, text, int, int)                 to anon, authenticated;
grant execute on function public.log_answer(uuid, text, int, text, boolean, boolean, int) to anon, authenticated;
grant execute on function public.update_run(uuid, int, text, int)                to anon, authenticated;
grant execute on function public.finish_run(uuid, int)                           to anon, authenticated;
