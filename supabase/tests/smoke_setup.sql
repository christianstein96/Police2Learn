-- Smoke-Setup: zwei Einladungen mit festen Tokens
insert into public.invites (token, label) values
  ('00000000-0000-4000-8000-0000000000a1', 'smoke-admin'),
  ('00000000-0000-4000-8000-0000000000a2', 'smoke-learner')
on conflict (token) do update set used_at = null, used_by = null;
