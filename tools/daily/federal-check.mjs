#!/usr/bin/env node
// Wochenprüfung der geplanten Claude-Sitzung (Nachträge 2026-12-26 und 2026-12-28): alle Normen mit mindestens
// einer Karte aus allen Quellen (gesetze-im-internet.de, gesetze-bayern.de, EUR-Lex/Cellar, KBA), für fünf
// Bundesgesetze ersatzweise bei rechtsinformationen.bund.de. Die Ergebnisse gehen in norm_check_results eines Laufs
// im Bereich 'bund' (seit 0011: „Claude-Lauf, alle Quellen“); finalize_norm_check bewertet sie (Notbremse, Wegfall,
// offene Änderung, 7-Tage-Regel). Der Dateiname bleibt aus Gründen der Erlaubnisregeln und des Runbooks.
//
//   node tools/daily/federal-check.mjs prepare [--dir D]          → D/start.sql, D/targets.sql, D/finalize.sql
//   (Sitzung: start.sql ausführen, Ergebnis-JSON unverändert als D/targets.json speichern)
//   node tools/daily/federal-check.mjs phase1 [--dir D] [--dry]   → D/phase1.sql (bzw. phase1-dry.sql), D/state.json
//   (Sitzung: phase1.sql ausführen; need_text nennt die Normen mit abweichendem Hash)
//   node tools/daily/federal-check.mjs phase2 [--dir D] [--dry] <idx,idx,…>   → D/phase2.sql (bzw. phase2-dry.sql)
//   (Sitzung: phase2.sql ausführen, dann finalize.sql)
//   node tools/daily/federal-check.mjs retry [--dir D] [--gap-min 15]   → D/retry1.sql, D/finalize-retry.sql, D/retry-state.json
//   (Nachabruf am Ende der Sitzung, genau einmal: nur die im ersten Abruf ungeprüften Normen, frühestens 15 min
//   nach dem ersten Abruf; retry1.sql, ggf. retry2 <Nummern> → retry2.sql, dann finalize-retry.sql)
//
// Kein Abtippen von Daten: Gespeicherte Hashes und IDs verlassen die Datenbank nie. Phase 1 schickt je Norm nur
// Nummer und Hash-Präfix; die Datenbank vergleicht selbst mit text_hash. Phase 2 schickt Text und vollen Hash nur
// für abweichende Normen, die Datenbank prüft sha256(Text) = Hash. Die einzige Abschrift ist die Zielliste
// (Quelle, Fundstelle); sie ist durch eine md5-Prüfsumme der Datenbank gesichert, jede Abweichung bricht ab.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { classifySourceBatch } from '../../supabase/functions/_shared/norms/classify.mjs'
import { pickTag } from '../content/cards.mjs'
import { fetchSourceWithRetry } from './fetch.mjs'
import { contentPath, reexecWithProxy } from './cli.mjs'

export const DEFAULT_DIR = fileURLToPath(new URL('../../content/daily/bund/', import.meta.url))
/** Hash-Präfix in Phase 1 (64 Bit): eine zufällige Übereinstimmung eines geänderten Texts ist ausgeschlossen. */
const PREFIX = 16
/**
 * Platzhalter-Text für geänderte Normen, wenn Phase 1 die Notbremse vorhersagt. finalize_norm_check zählt eine
 * Ergebniszeile nur mit Text als `changed`; mit dem Platzhalter zählt sie, die Notbremse greift, und finalize
 * verwirft Text und Hash (unchecked, Fehlertext `Notbremse`). Der Platzhalter-Hash ist das 16-stellige Präfix,
 * also nie ein gültiger sha256: finalize.sql bricht ab, falls er je in pending_hash landen würde.
 */
const BRAKE_PLACEHOLDER = ''
/** finalize_norm_check: Notbremse bei mehr als 10 geänderten Normen oder mehr als 10 % der gemeldeten. */
const BRAKE_MAX = 10
const HASH = /^[0-9a-f]{64}$/
const KINDS = new Set(['found', 'changed', 'unchecked'])
/** Quellkennungen wie in der Edge Function: gii:…, bayern:…, eu:… oder kba. */
const SOURCE = /^(kba|(gii|bayern|eu):[\w.-]+)$/

const lit = (s) => (s === null || s === undefined ? 'null' : `'${String(s).replace(/\u0000/g, '').replace(/'/g, "''")}'`)
const md5 = (s) => createHash('md5').update(s, 'utf8').digest('hex')

// Zielliste: eindeutige (source, ref) aller Normen mit Karte (alle Quellen), nummeriert in fester Reihenfolge.
const TARGETS = `tg as (
  select row_number() over (order by s.source collate "C", s.ref collate "C") as idx, s.source, s.ref
    from (select distinct n.source, n.ref from public.norms n
           where exists (select 1 from public.card_norms cn where cn.norm_id = n.id)) s
), tgsum as (
  select md5(coalesce(string_agg(tg.source || '|' || tg.ref, E'\\n' order by tg.idx), '')) as md5, count(*) as n from tg
)`
const TARGETS_JSON = `'targets', coalesce((select json_agg(json_build_array(tg.source, tg.ref) order by tg.idx) from tg), '[]'::json),
  'md5', (select md5 from tgsum)`

const OPEN_RUN_CHECK = (sum) => `do $chk$
declare v_n int;
begin
  select count(*) into v_n from public.check_runs where scope = 'bund' and finished_at is null;
  if v_n <> 1 then
    raise exception 'Wochenprüfung: genau ein offener Lauf im Bereich bund erwartet, gefunden: % (zuerst start.sql ausführen)', v_n;
  end if;
  if (with ${TARGETS.replace(/\n/g, '\n  ')} select md5 from tgsum) <> ${lit(sum)} then
    raise exception 'Wochenprüfung: Die Normliste hat sich seit start.sql geändert. Neu beginnen (start.sql).';
  end if;
end $chk$;
`

/** Nur lesen: Zielliste mit Prüfsumme (für den Trockenlauf). */
export function targetsSql() {
  return `with ${TARGETS}\nselect json_build_object(\n  ${TARGETS_JSON}\n) as result;\n`
}

/** Schließt liegen gebliebene Claude-Läufe als Fehler, startet einen neuen Lauf, liefert Zielliste und Prüfsumme. */
export function startSql() {
  return `update public.check_runs set finished_at = started_at, failed = true,
       error = 'Abgebrochen: Wochenlauf nicht abgeschlossen, neuer Lauf gestartet'
 where scope = 'bund' and finished_at is null;
with ${TARGETS}
select json_build_object(
  'run_id', public.start_federal_check(),
  ${TARGETS_JSON}
) as result;
`
}

/** Endstand: Lauf (Zähler) und alle Normen mit Karte, die nicht ok, offen oder stale sind. */
const resultSql = (runWhere) => `select json_build_object(
  'run', (select row_to_json(r) from (select id, started_at, finished_at, ok, changed, unchecked, failed, error
                                         from public.check_runs where ${runWhere} order by started_at desc limit 1) r),
  'not_ok', coalesce((select json_agg(json_build_object('source', n.source, 'ref', n.ref, 'check_status', n.check_status,
                                       'check_error', n.check_error, 'pending', n.pending_hash is not null, 'stale', n.stale)
                              order by n.source, n.ref)
                        from public.norms n
                       where exists (select 1 from public.card_norms cn where cn.norm_id = n.id)
                         and (n.check_status is distinct from 'ok' or n.pending_hash is not null or n.stale)), '[]'::json)
) as result;
`

/** Schließt den offenen Claude-Lauf mit finalize_norm_check ab und zeigt das Ergebnis. */
export function finalizeSql() {
  return `do $fin$
declare v_n int; v_run uuid;
begin
  select count(*) into v_n from public.check_runs where scope = 'bund' and finished_at is null;
  if v_n <> 1 then raise exception 'Wochenprüfung: genau ein offener Lauf im Bereich bund erwartet, gefunden: %', v_n; end if;
  select id into v_run from public.check_runs where scope = 'bund' and finished_at is null;
  perform public.finalize_norm_check(v_run);
  -- Sicherheitsnetz: Ein Notbremse-Platzhalter (kein 64-stelliger Hash) darf nie zur offenen Änderung werden.
  if exists (select 1 from public.norms
              where pending_hash is not null
                and pending_hash <> 'weggefallen' and pending_hash !~ '^[0-9a-f]{64}$') then
    raise exception 'Wochenprüfung: Notbremse-Platzhalter wäre als Normtext übernommen worden. Abbruch, nichts geändert.';
  end if;
end $fin$;
${resultSql("scope = 'bund'")}`
}

/**
 * Liest das Ergebnis von start.sql bzw. targets.sql (Objekt {targets, md5} oder die Zeilenliste aus execute_sql)
 * und prüft die Abschrift gegen die Prüfsumme der Datenbank.
 * @returns {{md5: string, list: Array<{idx: number, source: string, ref: string}>}}
 */
export function parseTargets(data) {
  let obj = data
  if (Array.isArray(obj)) obj = obj[0]
  if (obj && !obj.targets && typeof obj === 'object') {
    const inner = Object.values(obj).find((v) => v && typeof v === 'object' && Array.isArray(v.targets))
    if (inner) obj = inner
  }
  if (!obj || !Array.isArray(obj.targets) || typeof obj.md5 !== 'string') {
    throw new Error('targets.json: erwartet {"targets": [[source, ref], …], "md5": "…"} aus start.sql')
  }
  const list = obj.targets.map((t, i) => {
    if (!Array.isArray(t) || t.length !== 2 || typeof t[0] !== 'string' || typeof t[1] !== 'string') {
      throw new Error(`targets.json: Eintrag ${i + 1} ist kein [source, ref]`)
    }
    if (!SOURCE.test(t[0])) throw new Error(`targets.json: Eintrag ${i + 1} hat keine bekannte Quelle („${t[0]}“)`)
    return { idx: i + 1, source: t[0], ref: t[1] }
  })
  const sum = md5(list.map((t) => `${t.source}|${t.ref}`).join('\n'))
  if (sum !== obj.md5) {
    throw new Error('targets.json: Prüfsumme passt nicht. Die Abschrift weicht vom Datenbankergebnis ab: Ergebnis unverändert neu speichern.')
  }
  return { md5: sum, list, runId: typeof obj.run_id === 'string' ? obj.run_id : null }
}

/**
 * Holt alle Ziele, je Quelle mit Wiederholungen, und ordnet je Quelle mit classifySourceBatch ein.
 * Gefundene Normen heißen `found`: ob sie geändert sind, entscheidet die Datenbank (Phase 1).
 * @returns {Promise<Array<{idx, source, ref, via, status: 'found'|'changed'|'unchecked', hash?, text?, source_url?, error?}>>}
 */
export async function checkFederalSources(targets, opts = {}) {
  const { log = (m) => console.error(m), concurrency = Infinity, ...fetchOpts } = opts
  const bySource = new Map()
  for (const t of targets) {
    if (!bySource.has(t.source)) bySource.set(t.source, [])
    bySource.get(t.source).push(t)
  }
  const sources = [...bySource.keys()]
  const out = new Map()
  let next = 0
  const worker = async () => {
    while (next < sources.length) {
      const source = sources[next++]
      const list = bySource.get(source)
      const fetched = await fetchSourceWithRetry(source, list.map((t) => t.ref), { log, ...fetchOpts })
      const classified = classifySourceBatch(
        fetched.map((f) => ({ ref: f.ref, storedHash: null, result: f.result, error: f.error })),
      )
      list.forEach((t, i) => {
        const f = fetched[i]
        const c = classified[i]
        const found = !f.error && f.result?.text_hash
        out.set(
          t.idx,
          found
            ? { ...t, via: f.via, status: 'found', hash: f.result.text_hash, text: f.result.text, source_url: f.result.source_url }
            : { ...t, via: f.via, status: c.status === 'ok' ? 'unchecked' : c.status, error: c.error ?? 'Kein Abrufergebnis' },
        )
      })
      const n = (s) => list.filter((t) => out.get(t.idx).status === s).length
      log(`${source}: ${list.length} Normen, gefunden ${n('found')} (Ersatzquelle ${list.filter((t) => out.get(t.idx).via === 'neuris').length}), fehlend ${n('changed')}, ungeprüft ${n('unchecked')}`)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, sources.length) }, worker))
  return targets.map((t) => out.get(t.idx))
}

function phase1Row(i) {
  if (!Number.isInteger(i.idx) || i.idx < 1) throw new Error(`Nummer „${i.idx}“ ungültig`)
  if (!KINDS.has(i.status)) throw new Error(`${i.ref}: Status „${i.status}“ ungültig`)
  if (i.status === 'found') {
    if (!HASH.test(i.hash ?? '')) throw new Error(`${i.ref}: Hash fehlt`)
    return `  (${i.idx}, '${i.hash.slice(0, PREFIX)}', 'found', null, ${lit(i.via)})`
  }
  if (!i.error) throw new Error(`${i.ref}: ${i.status} ohne Fehlertext`)
  return `  (${i.idx}, null, '${i.status}', ${lit(String(i.error).slice(0, 300))}, ${lit(i.via)})`
}

/**
 * Gemeinsame CTEs von Phase 1 und Nachabruf Teil 1 (setzt d und tg voraus): m (Normen zu den Zeilen), e0
 * (Einordnung gegen text_hash/pending_hash), brk (Notbremse, Zählung wie finalize_norm_check bzw.
 * finalize_norm_retry), e (Platzhalter-Text im Bremsfall).
 */
const evalCtes = ({ runJoin = '', eligible = '', brake = `(x.changed_n > ${BRAKE_MAX} or x.changed_n * 10 > x.reported_n)`, reported = 'count(*)' } = {}) => `m as (
  select d.*, tg.source, tg.ref, n.id as norm_id, n.text_hash, n.pending_hash, n.pending_text
    from d join tg on tg.idx = d.idx
    join public.norms n on n.source = tg.source and n.ref = tg.ref${runJoin}
   where exists (select 1 from public.card_norms cn where cn.norm_id = n.id)${eligible}
), e0 as (
  select m.*,
         case when m.kind <> 'found' then m.kind when left(m.text_hash, ${PREFIX}) = m.hash then 'ok' else 'changed' end as status,
         case when m.kind = 'found' and left(m.text_hash, ${PREFIX}) <> m.hash and left(m.pending_hash, ${PREFIX}) = m.hash
              then m.pending_text end as text0,
         case when m.kind = 'found' and left(m.text_hash, ${PREFIX}) <> m.hash
              then case when left(m.pending_hash, ${PREFIX}) = m.hash then m.pending_hash else m.hash end end as new_hash
    from m
), brk as (
  -- Zählung wie die Abschlussfunktion (0010) je Normzeile: geändert = abweichender Hash, fehlende Norm
  -- oder ok bei offener Änderung (Rückkehr zum alten Text), jeweils nur, wenn das Ergebnis nicht bloß die schon
  -- offene Änderung wiederholt (M3: neuer Hash = pending_hash, d. h. text0 gesetzt; erneut weggefallen;
  -- Rückkehr bei pending_hash = text_hash).
  select x.changed_n, x.reported_n, ${brake} as brake
    from (select count(*) filter (where (status = 'changed' and kind = 'found' and text0 is null)
                                     or (kind = 'changed' and pending_hash is distinct from 'weggefallen')
                                     or (status = 'ok' and pending_hash is not null and pending_hash <> text_hash)) as changed_n,
                 ${reported} as reported_n
            from e0) x${runJoin ? ' cross join run' : ''}
), e as (
  select e0.*,
         case when brk.brake and e0.status = 'changed' and e0.kind = 'found' and e0.text0 is null
              then ${lit(BRAKE_PLACEHOLDER)} else e0.text0 end as new_text
    from e0 cross join brk
)`

/**
 * Phase 1: Ergebnisse ohne Normtexte. Je Ziel Nummer, Hash-Präfix bzw. Fehlerklasse (`changed` = fehlende
 * Norm mit Fehlertext, `unchecked`). Die Datenbank vergleicht mit text_hash, schreibt norm_check_results
 * (geänderte Normen vorerst ohne Text: ohne Phase 2 wertet finalize sie als ungeprüft) und nennt in
 * `need_text` die Nummern, für die Phase 2 den Text liefern muss. Stimmt der neue Hash mit einer schon
 * offenen Änderung (pending_hash) überein, übernimmt die Datenbank deren Text selbst.
 *
 * Notbremse: Die Datenbank zählt in derselben Anweisung genau wie finalize_norm_check (0010), wie viele
 * Normen als geändert zählen würden (abweichender Hash, fehlende Norm, Rückkehr zum alten Text bei offener
 * Änderung; nicht, wenn das Ergebnis nur die schon offene Änderung wiederholt). Mehr als 10 oder mehr als 10 % der gemeldeten Normen: Geänderte Normen
 * bekommen einen Platzhalter-Text statt eines echten, `need_text` bleibt leer, Phase 2 entfällt. finalize
 * zählt dieselben Zeilen, bremst sicher, setzt alle betroffenen Normen auf unchecked/`Notbremse` und
 * nennt die wahre Zahl im Fehlertext des Laufs.
 * @param {{dry?: boolean}} [opts]  dry: nur lesen, nichts schreiben.
 */
export function phase1Sql(items, targetsMd5, { dry = false } = {}) {
  if (!/^[0-9a-f]{32}$/.test(targetsMd5)) throw new Error('Prüfsumme der Zielliste fehlt')
  if (items.length === 0) throw new Error('Keine Ergebnisse')
  const rows = items.map(phase1Row).join(',\n')
  const e = evalCtes()
  const summary = `  'targets', (select n from tgsum),
  'md5_ok', (select md5 from tgsum) = ${lit(targetsMd5)},
  'reported', (select count(*) from d),
  'ok', (select count(distinct idx) from e where status = 'ok'),
  'changed', (select count(distinct idx) from e where status = 'changed' and kind = 'found'),
  'missing', (select count(distinct idx) from e where kind = 'changed'),
  'unchecked', (select count(distinct idx) from e where kind = 'unchecked'),
  'brake', (select brake from brk),
  'brake_changed', (select changed_n from brk),
  'brake_reported', (select reported_n from brk),
  'need_text', coalesce((select json_agg(distinct idx order by idx) from e
                          where status = 'changed' and kind = 'found' and new_text is null), '[]'::json),
  'unmatched', coalesce((select json_agg(d.idx order by d.idx) from d where not exists (select 1 from tg where tg.idx = d.idx)), '[]'::json),
  'not_in_file', coalesce((select json_agg(tg.idx order by tg.idx) from tg where not exists (select 1 from d where d.idx = tg.idx)), '[]'::json),
  'by_source', (select json_object_agg(source, j order by source) from (
      select source, json_build_object(
        'targets', count(distinct idx),
        'via_source', count(distinct idx) filter (where via is not null and via <> 'neuris'),
        'via_neuris', count(distinct idx) filter (where via = 'neuris'),
        'not_reached', count(distinct idx) filter (where via is null),
        'hash_match', count(distinct idx) filter (where status = 'ok'),
        'hash_differs', count(distinct idx) filter (where status = 'changed' and kind = 'found'),
        'missing', count(distinct idx) filter (where kind = 'changed'),
        'unchecked', count(distinct idx) filter (where kind = 'unchecked')) as j
        from e group by source) s),
  'not_ok', coalesce((select json_agg(json_build_object('idx', idx, 'source', source, 'ref', ref, 'status', status,
                                                        'kind', kind, 'via', via, 'error', error) order by idx)
                        from (select distinct on (idx) * from e where status <> 'ok' order by idx) x), '[]'::json)`
  const values = `d(idx, hash, kind, error, via) as (values\n${rows}\n)`
  if (dry) {
    return `-- Wochenprüfung Phase 1, TROCKENLAUF: liest nur, schreibt nichts.
with ${TARGETS},
${values},
${e}
select json_build_object(
  'dry', true,
${summary}
) as result;
`
  }
  return `-- Wochenprüfung Phase 1: Ergebnisse ohne Normtexte.
${OPEN_RUN_CHECK(targetsMd5)}with ${TARGETS},
run as (select id from public.check_runs where scope = 'bund' and finished_at is null),
${values},
${e},
ins as (
  insert into public.norm_check_results (run_id, norm_id, status, new_text, new_hash, error)
  select run.id, e.norm_id, e.status, e.new_text, e.new_hash, e.error from e cross join run
  on conflict (run_id, norm_id) do update
     set status = excluded.status, new_text = excluded.new_text, new_hash = excluded.new_hash, error = excluded.error
  returning norm_id
)
select json_build_object(
  'written', (select count(*) from ins),
${summary}
) as result;
`
}

/** Zeilen (Nummer, voller Hash, Text) für Phase 2 bzw. Nachabruf Teil 2; höchstens BRAKE_MAX Nummern. */
function textRows(items, indices) {
  const wanted = [...new Set(indices.map(Number))].sort((a, b) => a - b)
  if (wanted.length === 0) throw new Error('Keine Nummern angegeben')
  if (wanted.length > BRAKE_MAX) {
    throw new Error(`${wanted.length} Nummern: Bei mehr als ${BRAKE_MAX} geänderten Normen setzt Phase 1 die Notbremse, Phase 2 entfällt.`)
  }
  const chosen = wanted.map((idx) => {
    const item = items.find((i) => i.idx === idx)
    if (!item) throw new Error(`Nummer ${idx} unbekannt`)
    if (item.status !== 'found' || typeof item.text !== 'string' || !HASH.test(item.hash ?? '')) {
      throw new Error(`Nummer ${idx} (${item.ref}): kein Text abgerufen`)
    }
    return item
  })
  const t = pickTag(chosen.map((i) => i.text), 'c')
  return chosen.map((i) => `  (${i.idx}, '${i.hash}', ${t}${i.text}${t})`).join(',\n')
}

/**
 * Phase 2: Text und voller Hash nur für die Nummern aus need_text. Die Datenbank prüft sha256(Text) = Hash
 * und ergänzt nur Ergebniszeilen, die Phase 1 mit genau diesem Hash-Präfix als geändert ohne Text
 * geschrieben hat. Mehr als 10 Nummern gibt es nicht: Dann hat Phase 1 die Notbremse gesetzt (need_text leer).
 */
export function phase2Sql(items, indices, targetsMd5, { dry = false } = {}) {
  if (!/^[0-9a-f]{32}$/.test(targetsMd5)) throw new Error('Prüfsumme der Zielliste fehlt')
  const rows = textRows(items, indices)
  const head = `with ${TARGETS},
d(idx, hash, txt) as (values
${rows}
),
v as (select d.*, encode(sha256(convert_to(d.txt, 'UTF8')), 'hex') = d.hash as valid from d),
m as (select v.*, n.id as norm_id, n.text_hash
        from v join tg on tg.idx = v.idx join public.norms n on n.source = tg.source and n.ref = tg.ref
       where exists (select 1 from public.card_norms cn where cn.norm_id = n.id))`
  if (dry) {
    return `-- Wochenprüfung Phase 2, TROCKENLAUF: liest nur, schreibt nichts.
${head}
select json_build_object(
  'dry', true,
  'texts', (select count(*) from d),
  'invalid_hash', coalesce((select json_agg(idx order by idx) from v where not valid), '[]'::json),
  'differs_from_stored', coalesce((select json_agg(distinct idx order by idx) from m where valid and hash <> text_hash), '[]'::json)
) as result;
`
  }
  return `-- Wochenprüfung Phase 2: Texte nur für abweichende Normen.
${OPEN_RUN_CHECK(targetsMd5)}${head.replace(/^with /, 'with run as (select id from public.check_runs where scope = \'bund\' and finished_at is null),\n')},
before as (
  select count(*) as n from public.norm_check_results r, run
   where r.run_id = run.id and r.status = 'changed' and r.error is null and r.new_text is null
),
upd as (
  update public.norm_check_results r set new_text = m.txt, new_hash = m.hash
    from m, run
   where m.valid and r.run_id = run.id and r.norm_id = m.norm_id
     and r.status = 'changed' and r.error is null and r.new_text is null and r.new_hash = left(m.hash, ${PREFIX})
  returning r.norm_id
)
select json_build_object(
  'texts', (select count(*) from d),
  'updated', (select count(*) from upd),
  'invalid_hash', coalesce((select json_agg(idx order by idx) from v where not valid), '[]'::json),
  'still_without_text', (select n from before) - (select count(*) from upd)
) as result;
`
}

// ---------- Nachabruf (0012) ----------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Mindestabstand zwischen dem ersten Abruf und dem Nachabruf: die Quelle bekommt Zeit, sich zu erholen. */
export const RETRY_GAP_MIN = 15

/**
 * Ziele des Nachabrufs: jede Norm, die der erste Abruf nicht erreicht hat (`unchecked`). Gefundene Normen
 * (`found`) und als fehlend gemeldete (`changed`) hat der erste Durchgang bereits bewertet.
 * @returns {Array<{idx: number, source: string, ref: string}>}
 */
export function retryTargets(items) {
  return items.filter((i) => i.status === 'unchecked').map(({ idx, source, ref }) => ({ idx, source, ref }))
}

function checkRunId(runId) {
  if (!UUID.test(runId ?? '')) throw new Error('Lauf-ID fehlt (run_id aus targets.json)')
  return runId.toLowerCase()
}

const tgValues = (items) =>
  `tg(idx, source, ref) as (values\n${items.map((i) => `  (${i.idx}, ${lit(i.source)}, ${lit(i.ref)})`).join(',\n')}\n)`

const RETRY_RUN_CHECK = (runId) => `do $chk$
begin
  if not exists (select 1 from public.check_runs where id = '${runId}' and scope = 'bund' and finished_at is not null) then
    raise exception 'Nachabruf: Lauf ${runId} ist kein abgeschlossener Claude-Lauf (zuerst finalize.sql)';
  end if;
end $chk$;
`

/**
 * Nachabruf Teil 1: wie Phase 1, aber für den schon abgeschlossenen Lauf `runId` und nur für Normen, die genau
 * dieser Lauf als ungeprüft gesetzt hat (check_status 'unchecked', checked_at = finished_at, nicht 'Notbremse').
 * Die Zielliste (Nummer, Quelle, Fundstelle) kommt aus state.json, nicht aus einer Abschrift. Die Ergebniszeilen
 * des Laufs werden überschrieben; finalize-retry.sql wertet sie aus. Notbremse wie finalize_norm_retry: über
 * den ganzen Lauf (Zähler des Laufs plus neue Änderungen); war der Lauf schon gebremst, bremst jede Änderung.
 */
export function retry1Sql(items, runId, { dry = false } = {}) {
  const run = checkRunId(runId)
  if (items.length === 0) throw new Error('Keine Ergebnisse')
  const head = `with run as (select id, finished_at, coalesce(ok, 0) as ok, coalesce(changed, 0) as changed, failed
               from public.check_runs where id = '${run}' and scope = 'bund' and finished_at is not null),
${tgValues(items)},
d(idx, hash, kind, error, via) as (values
${items.map(phase1Row).join(',\n')}
),
${evalCtes({
    runJoin: '\n    cross join run',
    eligible: "\n     and n.check_status = 'unchecked' and n.checked_at = run.finished_at\n     and n.check_error is distinct from 'Notbremse'",
    brake: `(x.changed_n > 0 and (run.failed or run.changed + x.changed_n > ${BRAKE_MAX} or (run.changed + x.changed_n) * 10 > run.ok + run.changed + x.reported_n))`,
    reported: "count(*) filter (where status <> 'unchecked')",
  })}`
  const summary = `  'run_ok', (select count(*) = 1 from run),
  'targets', (select count(*) from tg),
  'eligible', (select count(distinct idx) from m),
  'ok', (select count(distinct idx) from e where status = 'ok'),
  'changed', (select count(distinct idx) from e where status = 'changed' and kind = 'found'),
  'missing', (select count(distinct idx) from e where kind = 'changed'),
  'unchecked', (select count(distinct idx) from e where kind = 'unchecked'),
  'brake', coalesce((select brake from brk), false),
  'need_text', coalesce((select json_agg(distinct idx order by idx) from e
                          where status = 'changed' and kind = 'found' and new_text is null), '[]'::json),
  'not_eligible', coalesce((select json_agg(tg.idx order by tg.idx) from tg where not exists (select 1 from m where m.idx = tg.idx)), '[]'::json),
  'not_ok', coalesce((select json_agg(json_build_object('idx', idx, 'source', source, 'ref', ref, 'status', status,
                                                        'kind', kind, 'via', via, 'error', error) order by idx)
                        from (select distinct on (idx) * from e where status <> 'ok' order by idx) x), '[]'::json)`
  if (dry) {
    return `-- Nachabruf Teil 1, TROCKENLAUF: liest nur, schreibt nichts.
${head}
select json_build_object(
  'dry', true,
${summary}
) as result;
`
  }
  return `-- Nachabruf Teil 1: Ergebnisse ohne Normtexte für die ungeprüften Normen des Laufs.
${RETRY_RUN_CHECK(run)}${head},
ins as (
  insert into public.norm_check_results (run_id, norm_id, status, new_text, new_hash, error)
  select run.id, e.norm_id, e.status, e.new_text, e.new_hash, e.error from e cross join run
  on conflict (run_id, norm_id) do update
     set status = excluded.status, new_text = excluded.new_text, new_hash = excluded.new_hash, error = excluded.error
  returning norm_id
)
select json_build_object(
  'written', (select count(*) from ins),
${summary}
) as result;
`
}

/** Nachabruf Teil 2: Texte nur für die Nummern aus need_text von Teil 1 (wie Phase 2, Lauf `runId`). */
export function retry2Sql(items, indices, runId) {
  const run = checkRunId(runId)
  const rows = textRows(items, indices)
  return `-- Nachabruf Teil 2: Texte nur für abweichende Normen.
${RETRY_RUN_CHECK(run)}with run as (select id from public.check_runs where id = '${run}'),
${tgValues(items)},
d(idx, hash, txt) as (values
${rows}
),
v as (select d.*, encode(sha256(convert_to(d.txt, 'UTF8')), 'hex') = d.hash as valid from d),
m as (select v.*, n.id as norm_id
        from v join tg on tg.idx = v.idx join public.norms n on n.source = tg.source and n.ref = tg.ref
       where exists (select 1 from public.card_norms cn where cn.norm_id = n.id)),
upd as (
  update public.norm_check_results r set new_text = m.txt, new_hash = m.hash
    from m, run
   where m.valid and r.run_id = run.id and r.norm_id = m.norm_id
     and r.status = 'changed' and r.error is null and r.new_text is null and r.new_hash = left(m.hash, ${PREFIX})
  returning r.norm_id
)
select json_build_object(
  'texts', (select count(*) from d),
  'updated', (select count(*) from upd),
  'invalid_hash', coalesce((select json_agg(idx order by idx) from v where not valid), '[]'::json),
  'still_without_text', (select count(*) from public.norm_check_results r, run
                          where r.run_id = run.id and r.status = 'changed' and r.error is null and r.new_text is null)
                        - (select count(*) from upd)
) as result;
`
}

/** Wertet den Nachabruf mit finalize_norm_retry aus (genau einmal) und zeigt den Endstand des Laufs. */
export function finalizeRetrySql(runId) {
  const run = checkRunId(runId)
  return `do $fin$
begin
  perform public.finalize_norm_retry('${run}');
  if exists (select 1 from public.norms
              where pending_hash is not null
                and pending_hash <> 'weggefallen' and pending_hash !~ '^[0-9a-f]{64}$') then
    raise exception 'Nachabruf: Notbremse-Platzhalter wäre als Normtext übernommen worden. Abbruch, nichts geändert.';
  end if;
end $fin$;
${resultSql(`id = '${run}'`)}`
}

// ---------- CLI ----------

function parseArgs(argv) {
  const args = { dir: DEFAULT_DIR, dry: false, deadlineMin: 20, gapMin: RETRY_GAP_MIN, rest: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dir') args.dir = contentPath(argv[++i])
    else if (a === '--dry') args.dry = true
    else if (a === '--deadline-min') args.deadlineMin = Number(argv[++i])
    else if (a === '--gap-min') args.gapMin = Number(argv[++i])
    else args.rest.push(a)
  }
  return args
}

async function main() {
  reexecWithProxy()
  const [command, ...argv] = process.argv.slice(2)
  const args = parseArgs(argv)
  mkdirSync(args.dir, { recursive: true })
  const file = (name) => join(args.dir, name)
  const written = (name) => console.log(`→ ${file(name)}`)

  if (command === 'prepare') {
    writeFileSync(file('start.sql'), startSql())
    writeFileSync(file('targets.sql'), targetsSql())
    writeFileSync(file('finalize.sql'), finalizeSql())
    ;['start.sql', 'targets.sql', 'finalize.sql'].forEach(written)
    console.log(`Nächster Schritt: start.sql ausführen (Read → execute_sql), das Ergebnisobjekt {run_id, targets, md5} unverändert als ${file('targets.json')} speichern.`)
    return
  }
  if (command === 'phase1') {
    const { md5: sum, list } = parseTargets(JSON.parse(readFileSync(file('targets.json'), 'utf8')))
    console.error(`${list.length} Normen aus ${new Set(list.map((t) => t.source)).size} Quellen, Frist ${args.deadlineMin} min je Quelle`)
    const items = await checkFederalSources(list, { deadlineMs: args.deadlineMin * 60_000 })
    writeFileSync(file('state.json'), JSON.stringify({ created_at: new Date().toISOString(), md5: sum, items }, null, 1))
    const name = args.dry ? 'phase1-dry.sql' : 'phase1.sql'
    writeFileSync(file(name), phase1Sql(items, sum, { dry: args.dry }))
    const count = (f) => items.filter(f).length
    console.log(
      `Gefunden ${count((i) => i.status === 'found')} (gesetze-im-internet.de ${count((i) => i.status === 'found' && i.via === 'gii')}, ` +
        `gesetze-bayern.de ${count((i) => i.status === 'found' && i.via === 'bayern')}, EUR-Lex ${count((i) => i.status === 'found' && i.via === 'eu')}, ` +
        `KBA ${count((i) => i.status === 'found' && i.via === 'kba')}, ` +
        `Ersatzquelle ${count((i) => i.via === 'neuris')}), fehlend ${count((i) => i.status === 'changed')}, ungeprüft ${count((i) => i.status === 'unchecked')}`,
    )
    written('state.json')
    written(name)
    console.log(`Nächster Schritt: ${name} ausführen. Bei brake true: keine Phase 2, direkt finalize.sql. Sonst, ist need_text nicht leer: node tools/daily/federal-check.mjs phase2 ${args.dry ? '--dry ' : ''}<Nummern aus need_text>`)
    return
  }
  if (command === 'phase2') {
    const state = JSON.parse(readFileSync(file('state.json'), 'utf8'))
    const indices = args.rest.flatMap((a) => a.split(/[\s,]+/)).filter(Boolean).map(Number)
    if (indices.length === 0 || indices.some((n) => !Number.isInteger(n))) throw new Error('Nummern aus need_text angeben, z. B. 3,17')
    const name = args.dry ? 'phase2-dry.sql' : 'phase2.sql'
    writeFileSync(file(name), phase2Sql(state.items, indices, state.md5, { dry: args.dry }))
    written(name)
    console.log(`Nächster Schritt: ${name} ausführen, dann ${args.dry ? 'Ende des Trockenlaufs' : 'finalize.sql'}.`)
    return
  }
  if (command === 'retry') {
    const parsed = parseTargets(JSON.parse(readFileSync(file('targets.json'), 'utf8')))
    const runId = checkRunId(parsed.runId)
    const state = JSON.parse(readFileSync(file('state.json'), 'utf8'))
    if (state.md5 !== parsed.md5) throw new Error('state.json gehört nicht zu targets.json (anderer Lauf)')
    const stateName = args.dry ? 'retry-state-dry.json' : 'retry-state.json'
    if (!args.dry && existsSync(file('retry-state.json'))) {
      const prev = JSON.parse(readFileSync(file('retry-state.json'), 'utf8'))
      if (prev.run_id === runId) throw new Error('Nachabruf für diesen Lauf ist schon gelaufen: genau einmal je Lauf')
    }
    const targets = retryTargets(state.items)
    if (targets.length === 0) {
      console.log('Keine ungeprüften Normen: kein Nachabruf nötig. Weiter mit der Bilanz.')
      return
    }
    const wait = Date.parse(state.created_at) + args.gapMin * 60_000 - Date.now()
    if (wait > 0) {
      console.error(`Warte ${Math.ceil(wait / 60_000)} min, bis ${args.gapMin} min seit dem ersten Abruf vergangen sind`)
      await new Promise((r) => setTimeout(r, wait))
    }
    console.error(`Nachabruf: ${targets.length} Normen aus ${new Set(targets.map((t) => t.source)).size} Quellen, Frist ${args.deadlineMin} min je Quelle`)
    const items = await checkFederalSources(targets, { deadlineMs: args.deadlineMin * 60_000 })
    writeFileSync(file(stateName), JSON.stringify({ created_at: new Date().toISOString(), run_id: runId, md5: parsed.md5, items }, null, 1))
    const name = args.dry ? 'retry1-dry.sql' : 'retry1.sql'
    writeFileSync(file(name), retry1Sql(items, runId, { dry: args.dry }))
    if (!args.dry) writeFileSync(file('finalize-retry.sql'), finalizeRetrySql(runId))
    const count = (f) => items.filter(f).length
    console.log(`Nachabruf: gefunden ${count((i) => i.status === 'found')}, fehlend ${count((i) => i.status === 'changed')}, weiter ungeprüft ${count((i) => i.status === 'unchecked')}`)
    ;[stateName, name, ...(args.dry ? [] : ['finalize-retry.sql'])].forEach(written)
    console.log(`Nächster Schritt: ${name} ausführen. Bei brake true: kein Teil 2. Sonst, ist need_text nicht leer: node tools/daily/federal-check.mjs retry2 <Nummern aus need_text>. Danach finalize-retry.sql.`)
    return
  }
  if (command === 'retry2') {
    const state = JSON.parse(readFileSync(file('retry-state.json'), 'utf8'))
    const indices = args.rest.flatMap((a) => a.split(/[\s,]+/)).filter(Boolean).map(Number)
    if (indices.length === 0 || indices.some((n) => !Number.isInteger(n))) throw new Error('Nummern aus need_text angeben, z. B. 3,17')
    writeFileSync(file('retry2.sql'), retry2Sql(state.items, indices, state.run_id))
    written('retry2.sql')
    console.log('Nächster Schritt: retry2.sql ausführen, dann finalize-retry.sql.')
    return
  }
  console.error('Aufruf: node tools/daily/federal-check.mjs prepare|phase1|phase2|retry|retry2 [--dir D] [--dry] [--deadline-min N] [--gap-min N] [Nummern]')
  process.exit(2)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((err) => {
    console.error(`FEHLER: ${err.message}`)
    process.exit(1)
  })
}
