-- Zwischenschritt: Smoke-Admin befördern, Reset-Token für Smoke-Learner anlegen
update public.profiles set role = 'admin'
  where id = (select id from auth.users where email = 'smoke-admin@example.test');
insert into public.password_resets (token, user_id)
  select '00000000-0000-4000-8000-0000000000b1', id from auth.users where email = 'smoke-learner@example.test'
on conflict (token) do update set used_at = null;
