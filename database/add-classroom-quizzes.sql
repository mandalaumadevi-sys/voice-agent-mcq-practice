-- Optional: lets the dashboard change the attempts allowed for the two classroom quizzes.
-- Without these rows the quizzes still work (10 attempts each, the default).
-- Supabase → SQL Editor → New query → paste → Run. Safe to run again.
insert into public.room_settings (room, title, max_attempts)
values ('classroom-quiz-a', 'Classroom Quiz A · Mixtape Lab · Building a Voice Agent', 10),
       ('classroom-quiz-b', 'Classroom Quiz B · Live Broadcast · Building a Voice Agent', 10)
on conflict (room) do nothing;
