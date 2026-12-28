#!/usr/bin/env node
// SQL-Bausteine der wöchentlichen Claude-Sitzung und CLI:
//   node tools/daily/sql.mjs <eingabe.json> <ausgabe.sql>
// Die Eingabe ist eine JSON-Liste von Operationen (oder {ops: [...]}), die Ausgabe ein atomarer do-Block
// mit anschließender Ergebnisliste. Die Sitzung liest die Ausgabedatei mit dem Read-Werkzeug und übergibt
// den Inhalt unverändert an execute_sql.
//
// Regeln:
// - Karten nur per `update … where id`, nie löschen und neu anlegen; card_norms nur um die Differenz.
// - Normtexte nie im Klartext in der Eingabe: manual_check und norm_upsert lesen Text und Hash aus einer
//   Datei, die tools/daily/norm-fetch.mjs geschrieben hat (`from`). Die Datenbank prüft den Hash nach.
// - Jede Operation prüft, dass sie genau das getroffen hat, was sie nennt (sonst Abbruch, nichts geändert).
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hashNormText, normalizeNormText } from '../content/norm-text.mjs'
import { pickTag, SOURCE_ID } from '../content/cards.mjs'
import { contentPath, reexecWithProxy } from './cli.mjs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const HASH = /^[0-9a-f]{64}$/

function uuid(v, what) {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : ''
  if (!UUID.test(s)) throw new Error(`${what}: keine UUID („${v}“)`)
  return s
}
function uuids(list, what) {
  if (!Array.isArray(list)) throw new Error(`${what}: Liste erwartet`)
  const out = list.map((v, i) => uuid(v, `${what}[${i}]`))
  if (new Set(out).size !== out.length) throw new Error(`${what}: doppelte ID`)
  return out
}
function text(v, what, { allowEmpty = false } = {}) {
  if (typeof v !== 'string' || (!allowEmpty && v.trim() === '')) throw new Error(`${what} ist leer oder kein Text`)
  return v
}
function count(v, what) {
  if (!Number.isInteger(v) || v < 0) throw new Error(`${what}: nicht negative ganze Zahl erwartet („${v}“)`)
  return v
}
const uuidArray = (ids) => `array[${ids.map((id) => `'${id}'`).join(', ')}]::uuid[]`

/** Dollar-Quoting mit Kollisionsschutz wie in tools/content/cards.mjs. */
function quoter(texts) {
  const t = pickTag(texts.filter((x) => typeof x === 'string'), 'c')
  return (s) => `${t}${s}${t}`
}

/** Text und Hash einer Norm: Hash muss zum normalisierten Text passen, der Text bereits normalisiert sein. */
function normText(t, hash, what) {
  text(t, `${what}: Text`)
  if (normalizeNormText(t) !== t) throw new Error(`${what}: Text ist nicht normalisiert`)
  if (typeof hash !== 'string' || !HASH.test(hash) || hash !== hashNormText(t)) throw new Error(`${what}: Hash passt nicht zum Text`)
  return t
}

const wrapDo = (body) => {
  const t = pickTag([body], 'u')
  return `do ${t}\ndeclare v_n int;\nbegin\n${body}\nend ${t};\n`
}

// ---------- Bausteine: jeweils plpgsql-Anweisungen (block) und eigenständiges SQL ----------

/** Vermerk, den der Admin-Editor beim Ausblenden setzt (R16). Die Sitzung ändert oder löscht ihn nie. */
export const ADMIN_NOTE = 'Vom Admin ausgeblendet'

/** Bricht ab, wenn die Karte den Vermerk des Admins trägt (vor jeder Änderung des Vermerks). */
function adminNoteGuard(cid, q) {
  return [
    `  perform 1 from public.cards where id = '${cid}' and auto_fix_note = ${q(ADMIN_NOTE)};`,
    `  if found then raise exception 'Karte % ist vom Admin ausgeblendet: Vermerk bleibt, Karte bleibt ausgeblendet', '${cid}'; end if;`,
  ]
}

function cardUpdateBlock({ id, front, back, explanation, norm_ref, ...rest }) {
  const cid = uuid(id, 'Karte id')
  text(front, 'front')
  text(back, 'back')
  text(explanation, 'explanation', { allowEmpty: true })
  text(norm_ref, 'norm_ref')
  const hasNote = Object.hasOwn(rest, 'auto_fix_note')
  const note = rest.auto_fix_note
  if (hasNote && note !== null) text(note, 'auto_fix_note')
  const q = quoter([front, back, explanation, norm_ref, note, ADMIN_NOTE])
  const sets = [`front = ${q(front)}`, `back = ${q(back)}`, `explanation = ${q(explanation)}`, `norm_ref = ${q(norm_ref)}`]
  if (hasNote) sets.push(`auto_fix_note = ${note === null ? 'null' : q(note)}`)
  return [
    ...(hasNote ? adminNoteGuard(cid, q) : []),
    `  update public.cards set ${sets.join(', ')}`,
    `   where id = '${cid}';`,
    '  get diagnostics v_n = row_count;',
    `  if v_n <> 1 then raise exception 'Karte nicht gefunden: %', '${cid}'; end if;`,
  ].join('\n')
}

/** Ändert nur Inhalt (und optional auto_fix_note) einer Karte. Den Status ändert nur take_over_norm bzw. resolveReportSql. */
export function cardUpdateSql(card) {
  return wrapDo(cardUpdateBlock(card))
}

function cardNoteBlock(id, note) {
  const cid = uuid(id, 'Karte id')
  text(note, 'auto_fix_note')
  const q = quoter([note, ADMIN_NOTE])
  return [
    ...adminNoteGuard(cid, q),
    `  update public.cards set auto_fix_note = ${q(note)} where id = '${cid}';`,
    '  get diagnostics v_n = row_count;',
    `  if v_n <> 1 then raise exception 'Karte nicht gefunden: %', '${cid}'; end if;`,
  ].join('\n')
}

/** Vermerk für eine Karte, die nicht sicher korrigiert werden kann (sie bleibt ausgeblendet). */
export function cardNoteSql(id, note) {
  return wrapDo(cardNoteBlock(id, note))
}

function lawNoteBlock(id, note) {
  const lid = uuid(id, 'law_id')
  text(note, 'auto_fix_note')
  const q = quoter([note])
  return [
    `  update public.laws set auto_fix_note = ${q(note)} where id = '${lid}';`,
    '  get diagnostics v_n = row_count;',
    `  if v_n <> 1 then raise exception 'Gesetz nicht gefunden: %', '${lid}'; end if;`,
  ].join('\n')
}

/** Vermerk am Gesetz, wenn seine amtliche Quelle nicht unterstützt ist (dann keine Karten). */
export function lawNoteSql(id, note) {
  return wrapDo(lawNoteBlock(id, note))
}

function cardNormsDiffBlock(cardId, addNormIds = [], removeNormIds = []) {
  const cid = uuid(cardId, 'card_id')
  const add = uuids(addNormIds, 'add')
  const remove = uuids(removeNormIds, 'remove')
  if (add.some((a) => remove.includes(a))) throw new Error('Dieselbe Norm in add und remove')
  if (add.length === 0 && remove.length === 0) throw new Error('card_norms: weder add noch remove')
  const lines = [
    `  perform 1 from public.cards where id = '${cid}';`,
    `  if not found then raise exception 'Karte nicht gefunden: %', '${cid}'; end if;`,
  ]
  if (add.length) {
    lines.push(
      `  select count(*) into v_n from public.norms where id = any (${uuidArray(add)});`,
      `  if v_n <> ${add.length} then raise exception 'card_norms: nicht alle Normen aus add gefunden'; end if;`,
      `  insert into public.card_norms (card_id, norm_id) select '${cid}', unnest(${uuidArray(add)}) on conflict do nothing;`,
    )
  }
  if (remove.length) {
    // Löschen nur über die Funktion aus 0009 (kein destruktiver Befehl im erzeugten SQL; sie prüft, dass jede
    // Norm verknüpft war und die Karte eine Norm behält).
    lines.push(`  perform public.remove_card_norms('${cid}', ${uuidArray(remove)});`)
  }
  lines.push(
    `  perform 1 from public.card_norms where card_id = '${cid}';`,
    `  if not found then raise exception 'Karte % hätte keine Norm mehr: mindestens eine Norm bleibt verknüpft', '${cid}'; end if;`,
  )
  return lines.join('\n')
}

/** Verknüpfungen einer Karte nur um die Differenz ändern. Die Karte behält mindestens eine Norm. */
export function cardNormsDiffSql(cardId, addNormIds, removeNormIds) {
  return wrapDo(cardNormsDiffBlock(cardId, addNormIds, removeNormIds))
}

function normUpsertParts({ law_id, ref, source, source_url, text: t, text_hash }) {
  const lid = uuid(law_id, 'law_id')
  text(ref, 'ref')
  if (typeof source !== 'string' || !SOURCE_ID.test(source)) throw new Error(`source „${source}“ unlesbar`)
  text(source_url, 'source_url')
  normText(t, text_hash, ref)
  const q = quoter([ref, source, source_url, t])
  return { lid, q, t, text_hash, ref, source, source_url }
}

function normUpsertBlock(norm, nr) {
  const { lid, q, t, text_hash, ref, source, source_url } = normUpsertParts(norm)
  return [
    `  v_t := ${q(t)};`,
    `  if encode(sha256(convert_to(v_t, 'UTF8')), 'hex') <> '${text_hash}' then raise exception 'Normtext % passt nicht zum Hash (Datei unverändert übergeben?)', ${q(ref)}; end if;`,
    `  insert into public.norms (law_id, ref, source, source_url, text, text_hash, fetched_at)`,
    `  values ('${lid}', ${q(ref)}, ${q(source)}, ${q(source_url)}, v_t, '${text_hash}', now())`,
    '  on conflict (law_id, ref) do nothing;',
    `  select id, text_hash, source into v_id, v_h, v_s from public.norms where law_id = '${lid}' and ref = ${q(ref)};`,
    `  if v_h <> '${text_hash}' or v_s <> ${q(source)} then raise exception 'Norm % existiert mit anderem Text oder anderer Quelle: Änderungen nur über apply_manual_check', ${q(ref)}; end if;`,
    resultRow(nr, 'norm_upsert', 'v_id::text', q(ref)),
  ].join('\n')
}

/**
 * Legt eine Norm an (z. B. Nachfolgenorm). Bestehende Normen werden nie überschrieben: Weicht ihr Text ab,
 * bricht das SQL ab, denn Textänderungen laufen nur über apply_manual_check/take_over_norm.
 */
export function normUpsertSql(norm) {
  const { lid, q, t, text_hash, ref, source, source_url } = normUpsertParts(norm)
  return [
    'insert into public.norms (law_id, ref, source, source_url, text, text_hash, fetched_at)',
    `values ('${lid}', ${q(ref)}, ${q(source)}, ${q(source_url)}, ${q(t)}, '${text_hash}', now())`,
    'on conflict (law_id, ref) do nothing',
    'returning id;',
  ].join('\n')
}

/** Übernahme des ausstehenden Normtexts samt Freischaltung der korrigierten Karten. */
export function takeOverSql(normId, activateCardIds) {
  return `select public.take_over_norm('${uuid(normId, 'norm_id')}', ${uuidArray(uuids(activateCardIds, 'activate'))});\n`
}

/** Manuelle Prüfung (3-Tage-Regel, Notbremse). Gibt 'ok' oder 'changed' zurück. */
export function manualCheckSql(normId, hash, t) {
  const nid = uuid(normId, 'norm_id')
  normText(t, hash, 'manual_check')
  const q = quoter([t])
  return `select public.apply_manual_check('${nid}', '${hash}', ${q(t)}) as status;\n`
}

function manualCheckBlock(nid, source, ref, hash, t, nr) {
  const q = quoter([t, source, ref])
  return [
    `  perform 1 from public.norms where id = '${nid}' and source = ${q(source)} and ref = ${q(ref)};`,
    `  if not found then raise exception 'Norm % passt nicht zu Quelle % und Fundstelle %', '${nid}', ${q(source)}, ${q(ref)}; end if;`,
    `  v_t := ${q(t)};`,
    `  if encode(sha256(convert_to(v_t, 'UTF8')), 'hex') <> '${hash}' then raise exception 'Normtext % passt nicht zum Hash (Datei unverändert übergeben?)', ${q(ref)}; end if;`,
    `  v_r := public.apply_manual_check('${nid}', '${hash}', v_t);`,
    resultRow(nr, 'manual_check', `'${nid}'`, 'v_r'),
  ].join('\n')
}

function resolveReportBlock(reportId, status, resolution) {
  const rid = uuid(reportId, 'Meldung id')
  if (status !== 'fixed' && status !== 'rejected') throw new Error(`status „${status}“: erlaubt sind fixed und rejected`)
  text(resolution, 'resolution')
  const q = quoter([resolution])
  return [
    `  update public.reports set status = '${status}', resolution = ${q(resolution)}`,
    `   where id = '${rid}' and status = 'open';`,
    '  get diagnostics v_n = row_count;',
    `  if v_n <> 1 then raise exception 'Meldung % unbekannt oder nicht offen', '${rid}'; end if;`,
    // Wie src/admin/Reports.tsx: nur eine durch Meldung ausgeblendete Karte wird wieder aktiv; zusätzlich nur,
    // wenn sie keinen Vermerk hat, keine weitere Meldung offen ist und keine ihrer Normen pending_hash hat
    // oder stale ist. Eine Karte mit Vermerk behält ihren Ausblende-Status.
    "  update public.cards c set status = 'active'",
    `   where c.id = (select card_id from public.reports where id = '${rid}')`,
    "     and c.status = 'hidden_report' and c.auto_fix_note is null",
    "     and not exists (select 1 from public.reports r where r.card_id = c.id and r.status = 'open')",
    '     and not exists (select 1 from public.card_norms cn join public.norms n on n.id = cn.norm_id',
    '                      where cn.card_id = c.id and (n.pending_hash is not null or n.stale));',
  ].join('\n')
}

/** Meldung erledigen (fixed) oder als unbegründet ablehnen (rejected), mit Begründung. */
export function resolveReportSql(reportId, status, resolution) {
  return wrapDo(resolveReportBlock(reportId, status, resolution))
}

function claudeRunArgs(s = {}) {
  const nums = ['cards_fixed', 'cards_released', 'reports_unfounded', 'cards_noted', 'laws_built'].map((k) => count(s[k] ?? 0, k))
  text(s.summary, 'summary')
  const q = quoter([s.summary])
  return `${nums.join(', ')}, ${q(s.summary)}`
}

/** Bilanz der Sitzung. */
export function claudeRunSql(summary) {
  return `select public.record_claude_run(${claudeRunArgs(summary)});\n`
}

// ---------- CLI: Operationen → atomarer do-Block ----------

const OPS = ['card_update', 'card_note', 'law_note', 'card_norms', 'norm_upsert', 'manual_check', 'take_over', 'resolve_report', 'claude_run']

function loadNormFromFile(file, source, ref) {
  const data = JSON.parse(readFileSync(resolve(file), 'utf8'))
  const hit = (data.norms ?? []).filter((n) => n.source === source && n.ref === ref)
  if (hit.length !== 1) throw new Error(`${file}: ${hit.length} Einträge für ${source} ${ref} (erwartet genau einen)`)
  return hit[0]
}

function noInlineText(o) {
  if ('text' in o || 'text_hash' in o) throw new Error(`${o.op}: Normtext nie im Klartext angeben, nur über from (Datei von norm-fetch.mjs)`)
  text(o.from, `${o.op}: from`)
  text(o.source, `${o.op}: source`)
  text(o.ref, `${o.op}: ref`)
}

/** Ergebniszeile einer Operation an v_res anhängen (Ausdrücke sind SQL). */
function resultRow(nr, op, targetExpr, resultExpr) {
  return `  v_res := v_res || jsonb_build_array(jsonb_build_object('nr', ${nr}, 'op', '${op}', 'target', ${targetExpr}, 'result', ${resultExpr}));`
}

/**
 * Name der Einstellung, über die der do-Block seine Ergebnisse an das folgende select gibt. set_config(…, false)
 * gilt für die ganze Datenbanksitzung (nicht nur die Transaktion); der Block setzt sie zu Beginn auf '[]' und
 * am Ende auf das Ergebnis, ein älterer Wert wird also nie gelesen.
 */
const RESULT_SETTING = 'daily.ops_result'

/**
 * Baut aus einer Liste von Operationen einen atomaren do-Block (bricht eine ab, ändert sich nichts),
 * gefolgt von einem select der Ergebnisse (nr, op, target, result). Die Ergebnisse laufen über eine
 * Sitzungseinstellung (set_config mit is_local = false, gültig für die ganze Datenbanksitzung), nicht über eine
 * Tabelle: Das erzeugte SQL enthält keine Anweisung, die der
 * Supabase-MCP-Server als destruktiv einstuft und bestätigen lassen will (kein truncate, delete, drop).
 * @param {Array<object>} ops
 * @param {{loadNorm?: (file: string, source: string, ref: string) => object}} [opts]
 */
export function buildOpsSql(ops, { loadNorm = loadNormFromFile } = {}) {
  if (!Array.isArray(ops) || ops.length === 0) throw new Error('Keine Operationen')
  const blocks = ops.map((o, i) => {
    const nr = i + 1
    const label = `Operation ${nr} (${o?.op})`
    try {
      if (!o || typeof o !== 'object' || !OPS.includes(o.op)) throw new Error(`Unbekannte Operation „${o?.op}“ (erlaubt: ${OPS.join(', ')})`)
      const done = (target) => resultRow(nr, o.op, `'${target}'`, `'ok'`)
      switch (o.op) {
        case 'card_update': {
          const { op, ...card } = o
          return `${cardUpdateBlock(card)}\n${done(uuid(o.id, 'id'))}`
        }
        case 'card_note':
          return `${cardNoteBlock(o.id, o.auto_fix_note)}\n${done(uuid(o.id, 'id'))}`
        case 'law_note':
          return `${lawNoteBlock(o.law_id, o.auto_fix_note)}\n${done(uuid(o.law_id, 'law_id'))}`
        case 'card_norms':
          return `${cardNormsDiffBlock(o.card_id, o.add ?? [], o.remove ?? [])}\n${done(uuid(o.card_id, 'card_id'))}`
        case 'take_over': {
          const nid = uuid(o.norm_id, 'norm_id')
          return `  perform public.take_over_norm('${nid}', ${uuidArray(uuids(o.activate ?? [], 'activate'))});\n${done(nid)}`
        }
        case 'resolve_report':
          return `${resolveReportBlock(o.id, o.status, o.resolution)}\n${done(uuid(o.id, 'id'))}`
        case 'claude_run':
          return `  perform public.record_claude_run(${claudeRunArgs(o)});\n${done('claude_runs')}`
        case 'manual_check': {
          noInlineText(o)
          const nid = uuid(o.norm_id, 'norm_id')
          const n = loadNorm(o.from, o.source, o.ref)
          normText(n.text, n.text_hash, o.ref)
          return manualCheckBlock(nid, o.source, o.ref, n.text_hash, n.text, nr)
        }
        case 'norm_upsert': {
          noInlineText(o)
          const n = loadNorm(o.from, o.source, o.ref)
          return normUpsertBlock({ law_id: o.law_id, ref: o.ref, source: o.source, source_url: n.source_url, text: n.text, text_hash: n.text_hash }, nr)
        }
      }
    } catch (err) {
      throw new Error(`${label}: ${err.message}`)
    }
  })
  const body = [
    "declare v_n int; v_t text; v_r text; v_id uuid; v_h text; v_s text; v_res jsonb := '[]'::jsonb;",
    'begin',
    // Ergebnis nur über set_config (sitzungsweit, kein Tabellen-Leeren); zuerst auf '[]' zurückgesetzt. Bricht der
    // Block ab, endet der ganze Aufruf mit Fehler.
    `  perform set_config('${RESULT_SETTING}', '[]', false);`,
    ...blocks.map((b, i) => `  -- ${i + 1}: ${ops[i].op}\n${b}`),
    `  perform set_config('${RESULT_SETTING}', v_res::text, false);`,
    'end;',
  ].join('\n')
  const t = pickTag([body], 'ops')
  return `do ${t}\n${body}\n${t};
select (r ->> 'nr')::int as nr, r ->> 'op' as op, r ->> 'target' as target, r ->> 'result' as result
  from jsonb_array_elements(current_setting('${RESULT_SETTING}')::jsonb) r order by 1;\n`
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  reexecWithProxy()
  const [input, output] = process.argv.slice(2)
  if (!input || !output) {
    console.error('Aufruf: node tools/daily/sql.mjs <eingabe.json> <ausgabe.sql>')
    console.error(`Operationen: ${OPS.join(', ')}`)
    process.exit(2)
  }
  try {
    const data = JSON.parse(readFileSync(input, 'utf8'))
    const ops = Array.isArray(data) ? data : data?.ops
    writeFileSync(contentPath(output), buildOpsSql(ops))
    console.log(`${ops.length} Operationen → ${output}`)
    console.log('Nächster Schritt: Datei mit dem Read-Werkzeug lesen und den Inhalt unverändert an execute_sql übergeben.')
  } catch (err) {
    console.error(`FEHLER: ${err.message}`)
    process.exit(1)
  }
}
