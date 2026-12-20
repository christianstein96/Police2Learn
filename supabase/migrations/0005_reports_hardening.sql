-- 0005: Meldungen härten
-- I3: Eine Meldung blendet nur aktive Karten aus. Eine wegen Gesetzesänderung ausgeblendete Karte
--     (hidden_law_change) behält ihren Status, sonst würde das spätere Erledigen der Meldung die
--     veraltete Karte wieder aktivieren.
-- I5: Learner legen Meldungen nur im Ausgangszustand an (offen, ungesehen, ohne Bearbeitung).

create or replace function public.reports_hide_card() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.cards set status = 'hidden_report', updated_at = now()
   where id = new.card_id and status = 'active';
  return new;
end;
$$;
revoke execute on function public.reports_hide_card() from public, anon, authenticated;

drop policy reports_ins on public.reports;
create policy reports_ins on public.reports for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'open'
    and not seen_by_admin
    and resolution is null
  );
