-- Removes everything saved for the test ID N00TEST01 (student row, runs, answers, login), so sign-up can be tested again.
-- Supabase → SQL Editor → New query → paste → Run.
delete from public.students where user_id = 'N00TEST01';
delete from auth.users where email = 'n00test01@students.escape-rooms.app';
