// @vitest-environment node
// Der Supabase-MCP-Server lässt destruktive Anweisungen bestätigen; die unbeaufsichtigte Sitzung kann das nicht.
// Kein SQL, das die Skripte der täglichen Sitzung erzeugen, darf daher truncate, drop, alter oder ein
// „delete from“ enthalten. Löschungen laufen nur über Funktionen aus Migration 0009.
import { describe, expect, it } from 'vitest'
import { hashNormText } from '../content/norm-text.mjs'
import { buildAppendBatches, buildLoadSql } from '../content/cards.mjs'
import {
  buildOpsSql, cardNoteSql, cardNormsDiffSql, cardUpdateSql, claudeRunSql, lawNoteSql, manualCheckSql,
  normUpsertSql, resolveReportSql, takeOverSql,
} from './sql.mjs'
import { finalizeRetrySql, finalizeSql, phase1Sql, phase2Sql, retry1Sql, retry2Sql, startSql, targetsSql } from './federal-check.mjs'
import { worklistQuery } from './worklist.mjs'

const DESTRUCTIVE = /\btruncate\b|\bdrop\s|\balter\s|\bdelete\s+from\b/i

const CARD = '11111111-1111-4111-8111-111111111111'
const NORM = '33333333-3333-4333-8333-333333333333'
const NORM2 = '44444444-4444-4444-8444-444444444444'
const LAW = '55555555-5555-4555-8555-555555555555'
const REPORT = '66666666-6666-4666-8666-666666666666'
const TEXT = 'Wer eine fremde bewegliche Sache einem anderen wegnimmt, wird bestraft.'
const H = hashNormText(TEXT)
const loadNorm = (f, source, ref) => ({ source, ref, source_url: 'https://x', text: TEXT, text_hash: H })
const card = { id: CARD, front: 'F?', back: 'A.', explanation: 'E.', norm_ref: '§ 242 StGB' }

const items = [
  { idx: 1, source: 'gii:stgb', ref: '§ 1 StGB', via: 'gii', status: 'found', text: TEXT, hash: H },
  { idx: 2, source: 'gii:stgb', ref: '§ 2 StGB', via: null, status: 'changed', error: 'nicht gefunden' },
  { idx: 3, source: 'gii:stgb', ref: '§ 3 StGB', via: null, status: 'unchecked', error: 'Zeitlimit' },
]
const MD5 = 'a'.repeat(32)

const generated = {
  ops: buildOpsSql([
    { op: 'card_update', ...card, auto_fix_note: null },
    { op: 'card_note', id: CARD, auto_fix_note: 'x' },
    { op: 'law_note', law_id: LAW, auto_fix_note: 'x' },
    { op: 'card_norms', card_id: CARD, add: [NORM], remove: [NORM2] },
    { op: 'norm_upsert', law_id: LAW, source: 'gii:stgb', ref: '§ 242 StGB', from: 'f.json' },
    { op: 'manual_check', norm_id: NORM, source: 'gii:stgb', ref: '§ 242 StGB', from: 'f.json' },
    { op: 'take_over', norm_id: NORM, activate: [CARD] },
    { op: 'resolve_report', id: REPORT, status: 'rejected', resolution: 'x' },
    { op: 'claude_run', cards_fixed: 0, cards_released: 0, reports_unfounded: 0, cards_noted: 0, laws_built: 0, summary: 'Nichts zu tun' },
  ], { loadNorm }),
  cardUpdate: cardUpdateSql(card),
  cardNote: cardNoteSql(CARD, 'x'),
  lawNote: lawNoteSql(LAW, 'x'),
  cardNorms: cardNormsDiffSql(CARD, [NORM], [NORM2]),
  normUpsert: normUpsertSql({ law_id: LAW, ref: '§ 242 StGB', source: 'gii:stgb', source_url: 'https://x', text: TEXT, text_hash: H }),
  takeOver: takeOverSql(NORM, [CARD]),
  manualCheck: manualCheckSql(NORM, H, TEXT),
  resolveReport: resolveReportSql(REPORT, 'fixed', 'x'),
  claudeRun: claudeRunSql({ cards_fixed: 0, cards_released: 0, reports_unfounded: 0, cards_noted: 0, laws_built: 0, summary: 'x' }),
  start: startSql(),
  targets: targetsSql(),
  phase1: phase1Sql(items, MD5),
  phase1Dry: phase1Sql(items, MD5, { dry: true }),
  phase2: phase2Sql(items, [1], MD5),
  phase2Dry: phase2Sql(items, [1], MD5, { dry: true }),
  finalize: finalizeSql(),
  retry1: retry1Sql(items, '77777777-7777-4777-8777-777777777777'),
  retry1Dry: retry1Sql(items, '77777777-7777-4777-8777-777777777777', { dry: true }),
  retry2: retry2Sql(items, [1], '77777777-7777-4777-8777-777777777777'),
  finalizeRetry: finalizeRetrySql('77777777-7777-4777-8777-777777777777'),
  worklist: worklistQuery(),
  load: buildLoadSql({
    law: 'StGB',
    norms: [{ ref: '§ 242 StGB', source_url: 'https://x', text: TEXT, text_hash: H }],
    cards: [{ kind: 'wissen', front: 'F?', back: 'A.', explanation: 'E.', norm_ref: '§ 242 StGB', norms: ['§ 242 StGB'] }],
  }),
  loadAppend: buildLoadSql({
    law: 'StVO',
    norms: [{ ref: 'Anlage 2 StVO Nr. 72', source_url: 'https://x', text: TEXT, text_hash: H }],
    cards: [{ kind: 'wissen', front: 'F?', back: 'A.', explanation: 'E.', norm_ref: 'Anlage 2 StVO', norms: ['Anlage 2 StVO Nr. 72'] }],
  }, { append: true }),
  ...Object.fromEntries(buildAppendBatches({
    law: 'StVO',
    norms: [{ ref: 'Anlage 2 StVO Nr. 72', source_url: 'https://x', text: TEXT, text_hash: H }],
    cards: [{ kind: 'wissen', front: 'F?', back: 'A.', explanation: 'E.', norm_ref: 'Anlage 2 StVO', norms: ['Anlage 2 StVO Nr. 72'] }],
  }).map((b, i) => [`loadAppendPart${i + 1}`, b.sql])),
}

describe('kein löschender Befehl im erzeugten SQL der täglichen Sitzung', () => {
  for (const [name, sql] of Object.entries(generated)) {
    it(name, () => {
      expect(sql).not.toMatch(DESTRUCTIVE)
      expect(sql).not.toMatch(/\btemp(orary)?\s+table\b/i)
    })
  }
  it('Löschungen nur über die Funktionen aus 0009', () => {
    expect(generated.ops).toContain(`perform public.remove_card_norms('${CARD}', array['${NORM2}']::uuid[]);`)
    expect(generated.load).toContain('perform public.clear_placeholder_cards(v_law);')
  })
  it('Anhängen ändert und löscht nichts Bestehendes', () => {
    expect(generated.loadAppend).not.toMatch(/\bupdate\b|\bdelete\b|clear_placeholder_cards/i)
    expect(generated.loadAppendPart1).toContain('insert into public.norms')
    expect(generated.loadAppendPart2).toContain('insert into public.cards')
    for (const k of ['loadAppendPart1', 'loadAppendPart2']) expect(generated[k]).not.toMatch(/\bupdate\b|\bdelete\b|clear_placeholder_cards/i)
  })
  it('nur der bewusste Neuaufbau (nie in der täglichen Sitzung) löscht direkt', () => {
    const rebuild = buildLoadSql({ law: 'StGB', norms: [], cards: [] }, { rebuild: true })
    expect(rebuild).toMatch(/delete from public\.cards/)
  })
})
