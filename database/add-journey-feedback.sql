-- Learning Journey feedback (the "Rate this material" form at the end of every Run the Map Learning Journey).
-- A student gives a rating (1-5, required) and optional written feedback. No login: the page calls
-- submit_journey_feedback() with the public anon key. Nobody can read the table except dashboard admins.
-- Run AFTER schema.sql: Supabase → SQL Editor → New query → paste → Run. Safe to run again.

create table if not exists public.journey_feedback (
  id          uuid primary key default gen_random_uuid(),
  session     text not null,                          -- e.g. 'Introduction to LangGraph'
  rating      int  not null check (rating between 1 and 5),
  feedback    text,                                   -- optional
  reader_id   text,                                   -- random id kept in the student's browser (spots repeat ratings)
  page        text,                                   -- where the form was sent from
  created_at  timestamptz not null default now()
);
create index if not exists journey_feedback_session on public.journey_feedback (session, created_at desc);

create or replace function public.submit_journey_feedback(p_session text, p_rating int, p_feedback text, p_reader text, p_page text)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_session  text := left(trim(coalesce(p_session, '')), 120);
  v_feedback text := nullif(left(trim(coalesce(p_feedback, '')), 2000), '');
  v_reader   text := nullif(left(trim(coalesce(p_reader, '')), 64), '');
begin
  if v_session = '' then raise exception 'session is required'; end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'rating must be 1 to 5'; end if;
  -- one browser can send at most 5 ratings a minute
  if v_reader is not null and (select count(*) from journey_feedback
        where reader_id = v_reader and created_at > now() - interval '1 minute') >= 5 then
    raise exception 'too many ratings, try again in a minute';
  end if;
  insert into journey_feedback (session, rating, feedback, reader_id, page)
  values (v_session, p_rating, v_feedback, v_reader, left(coalesce(p_page, ''), 300));
  return json_build_object('ok', true);
end $$;

-- average rating and count per session, newest first (for a quick look in the SQL Editor or Table Editor)
create or replace view public.journey_feedback_summary with (security_invoker = true) as
  select session,
         count(*)                         as ratings,
         round(avg(rating)::numeric, 2)   as average_rating,
         count(*) filter (where rating <= 2) as low_ratings,
         count(feedback)                  as written_feedback,
         max(created_at)                  as last_rating_at
  from public.journey_feedback
  group by session
  order by last_rating_at desc;

-- access rules: anon may only call the function; dashboard admins may read
alter table public.journey_feedback enable row level security;
drop policy if exists admin_read on public.journey_feedback;
create policy admin_read on public.journey_feedback for select to authenticated using (public.is_dashboard_admin());
revoke all on public.journey_feedback from anon, authenticated;
grant select on public.journey_feedback to authenticated;
revoke all on public.journey_feedback_summary from anon, authenticated;
grant select on public.journey_feedback_summary to authenticated;
revoke execute on function public.submit_journey_feedback(text, int, text, text, text) from public;
grant execute on function public.submit_journey_feedback(text, int, text, text, text) to anon, authenticated;

-- tell the API about the new function straight away (fixes "Could not find the function ... in the schema cache")
notify pgrst, 'reload schema';
