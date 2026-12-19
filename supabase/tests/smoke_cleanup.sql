-- Smoke-Cleanup: Profile, Resets entfallen per Kaskade
delete from auth.users where email like '%@example.test';
delete from public.password_resets where token = '00000000-0000-4000-8000-0000000000b1';
delete from public.invites where token in ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000a2');
