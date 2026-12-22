-- Smoke-Cleanup: Profile, Resets entfallen per Kaskade
-- Zuerst die im E2E gemeldeten Karten wieder aktivieren: die Meldungen verschwinden mit den Testnutzern,
-- danach ist die Verknüpfung zur Karte weg. Nur Karten mit Meldung eines Testnutzers; Karten mit offener
-- Meldung eines echten Nutzers bleiben ausgeblendet, hidden_law_change bleibt unberührt.
update public.cards c set status = 'active', updated_at = now()
 where c.status = 'hidden_report'
   and exists (
     select 1 from public.reports r join auth.users u on u.id = r.user_id
      where r.card_id = c.id and u.email like '%@example.test')
   and not exists (
     select 1 from public.reports r join auth.users u on u.id = r.user_id
      where r.card_id = c.id and r.status = 'open' and u.email not like '%@example.test');
delete from auth.users where email like '%@example.test';
delete from public.password_resets where token = '00000000-0000-4000-8000-0000000000b1';
delete from public.invites where token in ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000a2');
