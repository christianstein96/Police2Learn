#!/usr/bin/env node
// Arbeitsliste der täglichen Claude-Sitzung.
//   node tools/daily/worklist.mjs [ausgabe.sql]   (Standard: content/daily/worklist.sql)
// Die Sitzung liest die Datei mit dem Read-Werkzeug und übergibt sie unverändert an execute_sql.
import { mkdirSync, writeFileSync } from 'node:fs'
import { contentPath } from './cli.mjs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Ein SQL-Text (nur lesen), der ein JSON-Objekt liefert:
 * - changedNorms: Normen mit pending_hash und verknüpften Karten (Karten samt Inhalt und allen ihren Normen).
 *   Eine weggefallene Norm (pending_hash = 'weggefallen') nur, solange noch eine ihrer Karten keinen Vermerk hat.
 * - openReports: offene Meldungen, deren Karte keinen auto_fix_note hat oder die jünger sind als die letzte
 *   Änderung der Karte (updated_at; den Zeitpunkt des Vermerks speichert die Datenbank nicht eigens).
 * - staleCandidates: Normen mit Karte ohne offene Änderung, die die Sitzung selbst prüfen muss: Prüfung seit mehr
 *   als 3 Tagen erfolglos (unchecked_since) oder stale (auch bei check_status 'ok', stale zählt als ungeprüft),
 *   jeweils außerhalb von gesetze-im-internet.de (die prüft die Bundesprüfung täglich), sowie jede Norm mit
 *   check_error 'Notbremse'.
 * - newLaws: Gesetze ohne Karten und ohne auto_fix_note.
 */
export function worklistQuery() {
  return `-- Arbeitsliste der täglichen Claude-Sitzung (nur lesen)
with card_json as (
  select c.id, c.updated_at, c.auto_fix_note, json_build_object(
           'id', c.id, 'law', l.short_name, 'status', c.status, 'auto_fix_note', c.auto_fix_note,
           'updated_at', c.updated_at, 'kind', c.kind, 'front', c.front, 'back', c.back,
           'explanation', c.explanation, 'norm_ref', c.norm_ref,
           'norms', (select json_agg(json_build_object(
                       'id', n.id, 'ref', n.ref, 'source', n.source, 'check_status', n.check_status,
                       'pending', n.pending_hash is not null, 'weggefallen', n.pending_hash = 'weggefallen',
                       'stale', n.stale) order by n.ref)
                       from public.card_norms cn join public.norms n on n.id = cn.norm_id
                      where cn.card_id = c.id)) as j
    from public.cards c join public.laws l on l.id = c.law_id
)
select json_build_object(
  'generated_at', now(),
  'changedNorms', coalesce((
    select json_agg(json_build_object(
             'norm_id', n.id, 'law', l.short_name, 'law_id', n.law_id, 'source', n.source, 'ref', n.ref,
             'weggefallen', n.pending_hash = 'weggefallen', 'check_error', n.check_error, 'checked_at', n.checked_at,
             'text', n.text, 'pending_text', n.pending_text,
             'cards', (select json_agg(cj.j order by cj.id) from public.card_norms cn join card_json cj on cj.id = cn.card_id
                        where cn.norm_id = n.id)
           ) order by l.short_name, n.ref)
      from public.norms n join public.laws l on l.id = n.law_id
     where n.pending_hash is not null
       and exists (select 1 from public.card_norms cn where cn.norm_id = n.id)
       and (n.pending_hash <> 'weggefallen'
            or exists (select 1 from public.card_norms cn join public.cards c on c.id = cn.card_id
                        where cn.norm_id = n.id and c.auto_fix_note is null))
  ), '[]'::json),
  'openReports', coalesce((
    select json_agg(json_build_object(
             'report_id', r.id, 'created_at', r.created_at, 'text', r.text, 'card', cj.j,
             'norm_texts', (select json_agg(json_build_object('id', n.id, 'ref', n.ref, 'text', n.text,
                                                              'pending_text', n.pending_text) order by n.ref)
                              from public.card_norms cn join public.norms n on n.id = cn.norm_id
                             where cn.card_id = c.id)
           ) order by r.created_at)
      from public.reports r
      join public.cards c on c.id = r.card_id
      join card_json cj on cj.id = c.id
     where r.status = 'open'
       and (c.auto_fix_note is null or r.created_at > c.updated_at)
  ), '[]'::json),
  'staleCandidates', coalesce((
    select json_agg(json_build_object(
             'norm_id', n.id, 'law', l.short_name, 'source', n.source, 'ref', n.ref, 'check_status', n.check_status,
             'check_error', n.check_error, 'checked_at', n.checked_at, 'unchecked_since', n.unchecked_since,
             'stale', n.stale
           ) order by n.source, n.ref)
      from public.norms n join public.laws l on l.id = n.law_id
     where n.pending_hash is null
       and exists (select 1 from public.card_norms cn where cn.norm_id = n.id)
       and (n.check_error = 'Notbremse'
            or (n.source not like 'gii:%'
                and (n.unchecked_since < now() - interval '3 days' or n.stale)))
  ), '[]'::json),
  'newLaws', coalesce((
    select json_agg(json_build_object('law_id', l.id, 'short_name', l.short_name, 'full_name', l.full_name,
                                      'status', l.status) order by l.sort, l.short_name)
      from public.laws l
     where not exists (select 1 from public.cards c where c.law_id = l.id)
       and l.auto_fix_note is null
  ), '[]'::json)
) as result;
`
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const out = contentPath(process.argv[2] ?? fileURLToPath(new URL('../../content/daily/worklist.sql', import.meta.url)))
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, worklistQuery())
  console.log(`→ ${out}`)
  console.log('Nächster Schritt: Datei mit dem Read-Werkzeug lesen und unverändert an execute_sql übergeben.')
}
