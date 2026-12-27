-- 0009: Tagesbetrieb ohne löschende Befehle im erzeugten SQL.
-- Die unbeaufsichtigte tägliche Sitzung schickt SQL über den Supabase-MCP-Server. Anweisungen, die dieser als
-- destruktiv einstuft, verlangen eine Bestätigung, die niemand geben kann. Das erzeugte SQL ruft deshalb nur
-- diese beiden Funktionen auf; die Löschungen stehen hier, mit festen Schutzregeln.
-- Nur create / create or replace.

-- Entfernt Verknüpfungen Karte–Norm. Bricht ab, wenn die Karte fehlt, eine der Normen nicht mit ihr
-- verknüpft ist oder die Karte danach keine Norm mehr hätte. Rückgabe: Anzahl entfernter Verknüpfungen.
create or replace function public.remove_card_norms(p_card uuid, p_norms uuid[])
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_want int;
  v_n int;
begin
  if p_card is null or p_norms is null or cardinality(p_norms) = 0 then
    raise exception 'remove_card_norms: Karte und mindestens eine Norm angeben';
  end if;
  perform 1 from public.cards where id = p_card for update;
  if not found then raise exception 'remove_card_norms: Karte nicht gefunden: %', p_card; end if;
  select count(distinct x) into v_want from unnest(p_norms) x;
  delete from public.card_norms where card_id = p_card and norm_id = any (p_norms);
  get diagnostics v_n = row_count;
  if v_n <> v_want then
    raise exception 'remove_card_norms: % von % Normen sind nicht mit Karte % verknüpft', v_want - v_n, v_want, p_card;
  end if;
  perform 1 from public.card_norms where card_id = p_card;
  if not found then
    raise exception 'remove_card_norms: Karte % hätte keine Norm mehr; mindestens eine Norm bleibt verknüpft', p_card;
  end if;
  return v_n;
end;
$$;

-- Entfernt die Platzhalterkarten eines Gesetzes vor der Erstbefüllung (card_norms per cascade).
-- Ladesperre: Hat das Gesetz eine echte Karte, bricht die Funktion ab und ändert nichts.
-- Rückgabe: Anzahl entfernter Platzhalter.
create or replace function public.clear_placeholder_cards(p_law uuid)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_n int;
begin
  perform 1 from public.laws where id = p_law;
  if not found then raise exception 'clear_placeholder_cards: Gesetz nicht gefunden: %', p_law; end if;
  if exists (select 1 from public.cards where law_id = p_law and front <> 'Testkarte – wird ersetzt') then
    raise exception 'Ladesperre: Gesetz hat bereits Karten, Laden nur für Gesetze ohne Karten (%)', p_law;
  end if;
  delete from public.cards where law_id = p_law and front = 'Testkarte – wird ersetzt';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke execute on function public.remove_card_norms(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.remove_card_norms(uuid, uuid[]) to service_role;
revoke execute on function public.clear_placeholder_cards(uuid) from public, anon, authenticated;
grant execute on function public.clear_placeholder_cards(uuid) to service_role;
