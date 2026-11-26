-- Creates the test login NIAT number TEST-01 (an Auth user that can log in at once).
-- Replace CHANGE-ME with the password you want, then run once in Supabase → SQL Editor.
-- TEST-01 is in test_accounts, so playing with it saves nothing (database/accounts.sql, start_my_run).
do $$
declare v_id uuid := gen_random_uuid(); v_pw text := 'CHANGE-ME';
begin
  if exists (select 1 from auth.users where email = 'test-01@students.escape-rooms.app') then
    update auth.users set encrypted_password = extensions.crypt(v_pw, extensions.gen_salt('bf')), updated_at = now()
    where email = 'test-01@students.escape-rooms.app';
    return;
  end if;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', 'test-01@students.escape-rooms.app',
          extensions.crypt(v_pw, extensions.gen_salt('bf')), now(),
          '{"provider":"email","providers":["email"]}', '{"niat":"TEST-01","name":"Test Account"}', now(), now(), '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_id::text, v_id, json_build_object('sub', v_id::text, 'email', 'test-01@students.escape-rooms.app', 'email_verified', true), 'email', now(), now(), now());
  insert into public.test_accounts (user_id, note) values ('TEST-01', 'built-in test login') on conflict do nothing;
end $$;
