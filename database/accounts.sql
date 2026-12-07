-- Student accounts: NIAT number + password (Supabase Auth), like the course app.
-- Run this file once AFTER schema.sql: Supabase → SQL Editor → New query → paste → Run.
-- Then run add-validation.sql (again): it replaces the sign-in checks in this file with stricter ones.
-- Students create accounts through create_student_account() below (the login is created already confirmed),
-- so the "Confirm email" setting in Supabase does not matter. Logins look like niat24a1234@students.escape-rooms.app.
--
-- After this file:
--   the game calls my_status / start_my_run / log_answer / update_run / finish_run as the logged-in student only;
--   the old check_student / start_run (any user ID, no password) can no longer be called.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- a student row per account
alter table public.students add column if not exists auth_id uuid unique references auth.users(id) on delete set null;
alter table public.students add column if not exists email   text;
create unique index if not exists students_email_unique on public.students (lower(email)) where email is not null;

-- sign-up → student row (NIAT number = user_id = roll_no). Dashboard admins have no NIAT number and are skipped.
create or replace function public.on_student_signup() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_niat text := upper(trim(coalesce(new.raw_user_meta_data ->> 'niat', '')));
  v_name text := regexp_replace(trim(coalesce(new.raw_user_meta_data ->> 'name', '')), '\s+', ' ', 'g');
  v_mail text := lower(trim(coalesce(new.raw_user_meta_data ->> 'email', '')));
begin
  if v_niat = '' then return new; end if;
  if exists (select 1 from students where user_id = v_niat and auth_id is not null) then
    raise exception 'An account with this NIAT number already exists';
  end if;
  insert into students (user_id, roll_no, name, email, auth_id)
  values (v_niat, v_niat, coalesce(nullif(v_name, ''), v_niat), nullif(v_mail, ''), new.id)
  on conflict (user_id) do update set name = excluded.name, email = excluded.email, auth_id = excluded.auth_id, updated_at = now();
  return new;
end $$;
drop trigger if exists on_student_signup on auth.users;
create trigger on_student_signup after insert on auth.users for each row execute function public.on_student_signup();

-- create a student account (called by the game before the first login; no confirmation email is sent)
create or replace function public.create_student_account(p_niat text, p_name text, p_email text, p_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_niat text := upper(trim(coalesce(p_niat, '')));
  v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_mail text := lower(trim(coalesce(p_email, '')));
  v_login text := lower(trim(coalesce(p_niat, ''))) || '@students.escape-rooms.app';
  v_id uuid := gen_random_uuid();
begin
  if v_niat !~ '^[A-Z0-9_-]{3,30}$' then raise exception 'Enter your NIAT number (letters and digits only).'; end if;
  if length(v_name) < 2 then raise exception 'Enter your full name.'; end if;
  if v_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter your email. We use it only to help you reset your password.'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'Passwords are at least 8 characters.'; end if;
  if exists (select 1 from auth.users where email = v_login) or exists (select 1 from students where user_id = v_niat and auth_id is not null) then
    raise exception 'An account with this NIAT number already exists. Log in instead.';
  end if;
  if exists (select 1 from students where lower(email) = v_mail) then raise exception 'Another account already uses this email.'; end if;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_login,
          crypt(p_password, gen_salt('bf')), now(),
          '{"provider":"email","providers":["email"]}', json_build_object('niat', v_niat, 'name', v_name, 'email', v_mail), now(), now(), '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_id::text, v_id, json_build_object('sub', v_id::text, 'email', v_login, 'email_verified', true), 'email', now(), now(), now());
end $$;

-- the logged-in student's user_id (null for dashboard admins and anonymous callers)
create or replace function public.my_user_id() returns text
language sql stable security definer set search_path = public as $$
  select user_id from students where auth_id = auth.uid()
$$;

-- ---------------------------------------------------------------- game functions (logged-in student only)
create or replace function public.my_status(p_room text) returns json
language plpgsql security definer set search_path = public as $$
declare v_user text := my_user_id(); v_s students; v_used int; v_max int;
begin
  if v_user is null then raise exception 'No student account for this login'; end if;
  select * into v_s from students where user_id = v_user;
  select count(*) into v_used from runs where user_id = v_user and room = p_room;
  v_max := attempts_limit(v_user, p_room);
  return json_build_object('user_id', v_user, 'name', v_s.name, 'email', v_s.email,
                           'attempts_used', v_used, 'max_attempts', v_max, 'attempts_left', greatest(v_max - v_used, 0),
                           'is_test', is_test_account(v_user), 'runs', runs_of(v_user, p_room))
         ::jsonb || best_of(v_user, p_room)::jsonb;
end $$;

create or replace function public.start_my_run(p_room text, p_total int, p_locks_total int) returns json
language plpgsql security definer set search_path = public as $$
declare v_user text := my_user_id(); v_used int; v_max int; v_id uuid;
begin
  if v_user is null then raise exception 'No student account for this login'; end if;
  if is_test_account(v_user) then                                    -- test logins play without saving anything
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

-- the run functions now only touch the caller's own runs
create or replace function public.log_answer(p_run_id uuid, p_object_id text, p_question_idx int, p_question text,
                                             p_correct boolean, p_first_try boolean, p_try_no int)
returns void language plpgsql security definer set search_path = public as $$
declare r runs;
begin
  select * into r from runs where id = p_run_id and user_id = my_user_id();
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
  where id = p_run_id and status = 'playing' and user_id = my_user_id()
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
  where id = p_run_id and status = 'playing' and user_id = my_user_id()
  returning * into r;
  if not found then return null; end if;
  return json_build_object('score', r.score, 'attempt_no', r.attempt_no, 'attempts_left',
                           attempts_limit(r.user_id, r.room) - (select count(*) from runs where user_id = r.user_id and room = r.room)::int,
                           'runs', runs_of(r.user_id, r.room))
         ::jsonb || best_of(r.user_id, r.room)::jsonb;
end $$;

-- ---------------------------------------------------------------- dashboard: reset a student's password
create or replace function public.admin_set_password(p_user_id text, p_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare v_auth uuid;
begin
  if not is_dashboard_admin() then raise exception 'Only dashboard admins can do this'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'Passwords are at least 8 characters'; end if;
  select auth_id into v_auth from students where user_id = p_user_id;
  if v_auth is null then raise exception 'This student has no account yet'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now() where id = v_auth;
end $$;

-- ---------------------------------------------------------------- who can call what
revoke execute on function public.on_student_signup()                           from public, anon, authenticated;
revoke execute on function public.my_user_id()                                   from public, anon, authenticated;
revoke execute on function public.check_student(text, text, text, text)          from public, anon, authenticated;
revoke execute on function public.start_run(text, text, int, int)                from public, anon, authenticated;
revoke execute on function public.my_status(text)                                from public, anon;
revoke execute on function public.start_my_run(text, int, int)                   from public, anon;
revoke execute on function public.log_answer(uuid, text, int, text, boolean, boolean, int) from public, anon;
revoke execute on function public.update_run(uuid, int, text, int)               from public, anon;
revoke execute on function public.finish_run(uuid, int)                          from public, anon;
revoke execute on function public.admin_set_password(text, text)                from public, anon;
revoke execute on function public.create_student_account(text, text, text, text) from public;
grant execute on function public.create_student_account(text, text, text, text) to anon, authenticated;
grant execute on function public.my_status(text)                                 to authenticated;
grant execute on function public.start_my_run(text, int, int)                    to authenticated;
grant execute on function public.log_answer(uuid, text, int, text, boolean, boolean, int) to authenticated;
grant execute on function public.update_run(uuid, int, text, int)                to authenticated;
grant execute on function public.finish_run(uuid, int)                           to authenticated;
grant execute on function public.admin_set_password(text, text)                  to authenticated;
grant execute on function public.my_user_id()                                    to supabase_auth_admin;
grant execute on function public.on_student_signup()                             to supabase_auth_admin;

-- Test logins: any student in test_accounts (e.g. TEST-01) plays with no runs or answers saved,
-- so testing never shows up in tracking or the dashboard. TEST-01 gets its login when the account is created
-- (tools/create-test-login.sql, run once with a password of your choice).
