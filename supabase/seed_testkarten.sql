-- Seed: Kategorien/Gesetze laut Spec 5.1 und je 2 Platzhalter-Testkarten

insert into public.categories(name, sort) values
  ('Eingriffsrecht', 1),
  ('Strafrecht', 2),
  ('Verkehrsrecht', 3),
  ('Ordnungswidrigkeiten', 4),
  ('Versammlungsrecht', 5),
  ('Ausländerrecht', 6),
  ('Drohnenrecht', 7);

insert into public.laws(category_id, short_name, full_name, sort) values
  ((select id from public.categories where name='Eingriffsrecht'), 'PAG', 'Polizeiaufgabengesetz (Bayern)', 1),
  ((select id from public.categories where name='Eingriffsrecht'), 'StPO', 'Strafprozessordnung', 2),
  ((select id from public.categories where name='Strafrecht'), 'StGB', 'Strafgesetzbuch', 3),
  ((select id from public.categories where name='Strafrecht'), 'BtMG', 'Betäubungsmittelgesetz', 4),
  ((select id from public.categories where name='Verkehrsrecht'), 'StVG', 'Straßenverkehrsgesetz', 5),
  ((select id from public.categories where name='Verkehrsrecht'), 'StVO', 'Straßenverkehrs-Ordnung', 6),
  ((select id from public.categories where name='Verkehrsrecht'), 'TBNR', 'Bundeseinheitlicher Tatbestandskatalog (Tatbestandsnummern)', 7),
  ((select id from public.categories where name='Ordnungswidrigkeiten'), 'OWiG', 'Gesetz über Ordnungswidrigkeiten', 8),
  ((select id from public.categories where name='Versammlungsrecht'), 'BayVersG', 'Bayerisches Versammlungsgesetz', 9),
  ((select id from public.categories where name='Ausländerrecht'), 'AufenthG', 'Aufenthaltsgesetz', 10),
  ((select id from public.categories where name='Ausländerrecht'), 'AsylG', 'Asylgesetz', 11),
  ((select id from public.categories where name='Ausländerrecht'), 'FreizügG/EU', 'Freizügigkeitsgesetz/EU', 12),
  ((select id from public.categories where name='Drohnenrecht'), 'LuftVG', 'Luftverkehrsgesetz', 13),
  ((select id from public.categories where name='Drohnenrecht'), 'LuftVO', 'Luftverkehrs-Ordnung', 14),
  ((select id from public.categories where name='Drohnenrecht'), 'EU 2019/947', 'EU-Durchführungsverordnung 2019/947 (Betrieb unbemannter Luftfahrzeuge)', 15);

insert into public.cards(law_id, kind, front, back, explanation, norm_ref)
select l.id, k.kind, 'Testkarte – wird ersetzt', 'Testkarte – wird ersetzt', 'Testkarte – wird ersetzt', 'Testkarte'
from public.laws l cross join (values ('wissen'), ('fall')) as k(kind);
