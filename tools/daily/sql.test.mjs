// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { hashNormText } from '../content/norm-text.mjs'
import {
  buildOpsSql,
  cardNoteSql,
  cardNormsDiffSql,
  cardUpdateSql,
  claudeRunSql,
  lawNoteSql,
  manualCheckSql,
  normUpsertSql,
  resolveReportSql,
  takeOverSql,
} from './sql.mjs'

const CARD = '11111111-1111-4111-8111-111111111111'
const CARD2 = '22222222-2222-4222-8222-222222222222'
const NORM = '33333333-3333-4333-8333-333333333333'
const NORM2 = '44444444-4444-4444-8444-444444444444'
const LAW = '55555555-5555-4555-8555-555555555555'
const REPORT = '66666666-6666-4666-8666-666666666666'
const TEXT = 'Wer eine fremde bewegliche Sache einem anderen wegnimmt, wird bestraft. Er sagte: \u201eHalt!\u201c'
const card = (patch = {}) => ({
  id: CARD,
  front: 'Frage?',
  back: 'Antwort.',
  explanation: 'Erkl\u00e4rung.',
  norm_ref: '\u00a7 242 Abs. 1 StGB',
  ...patch,
})
const UUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g

describe('cardUpdateSql', () => {
  it('nur update an der ID, kein delete und kein insert', () => {
    const sql = cardUpdateSql(card())
    expect(sql).toContain('update public.cards set')
    expect(sql).toMatch(/where id = '11111111-1111-4111-8111-111111111111'/)
    expect(sql.toLowerCase()).not.toMatch(/\bdelete\b/)
    expect(sql.toLowerCase()).not.toMatch(/\binsert\b/)
  })
  it('nennt genau die \u00fcbergebene ID', () => {
    const ids = new Set(cardUpdateSql(card()).match(UUIDS))
    expect([...ids]).toEqual([CARD])
  })
  it('quotet einen Text mit $c$ sicher', () => {
    const tricky = "Er sagte: 'Halt!' und $c$ blieb stehen."
    const sql = cardUpdateSql(card({ back: tricky }))
    expect(sql).toContain(`$c1$${tricky}$c1$`)
    // \u00e4u\u00dferer do-Block-Tag kommt nur als \u00d6ffner und Schlie\u00dfer vor
    const outer = sql.match(/^do (\$[A-Za-z0-9_]*\$)/)[1]
    expect(sql.split(outer).length - 1).toBe(2)
  })
  it('setzt auto_fix_note nur, wenn angegeben', () => {
    expect(cardUpdateSql(card())).not.toContain('auto_fix_note')
    expect(cardUpdateSql(card({ auto_fix_note: 'Grund' }))).toContain('auto_fix_note = $c$Grund$c$')
    expect(cardUpdateSql(card({ auto_fix_note: null }))).toContain('auto_fix_note = null')
  })
  it('pr\u00fcft, dass genau eine Karte getroffen wurde', () => {
    expect(cardUpdateSql(card())).toMatch(/get diagnostics v_n = row_count;\s*if v_n <> 1 then raise exception/)
  })
  it('lehnt eine ung\u00fcltige ID und leere Felder ab', () => {
    expect(() => cardUpdateSql(card({ id: 'abc' }))).toThrow(/UUID/)
    expect(() => cardUpdateSql(card({ front: ' ' }))).toThrow(/front/)
    expect(() => cardUpdateSql(card({ explanation: undefined }))).toThrow(/explanation/)
  })
  it('\u00e4ndert den Status nie', () => {
    expect(cardUpdateSql(card())).not.toMatch(/status/)
  })
  it('R16: Vermerk \u201eVom Admin ausgeblendet\u201c l\u00e4sst sich nicht \u00e4ndern oder l\u00f6schen', () => {
    const guard = /perform 1 from public\.cards where id = '[0-9a-f-]+' and auto_fix_note = \$c\$Vom Admin ausgeblendet\$c\$;\s*if found then raise exception/
    expect(cardUpdateSql(card({ auto_fix_note: null }))).toMatch(guard)
    expect(cardUpdateSql(card({ auto_fix_note: 'Grund' }))).toMatch(guard)
    expect(cardNoteSql(CARD, 'Grund')).toMatch(guard)
    // ohne Vermerk-\u00c4nderung bleibt der Inhalt \u00e4nderbar
    expect(cardUpdateSql(card())).not.toMatch(guard)
    expect(cardUpdateSql(card({ auto_fix_note: null })).indexOf('if found')).toBeLessThan(cardUpdateSql(card({ auto_fix_note: null })).indexOf('update public.cards'))
  })
})

describe('takeOverSql', () => {
  it('ruft take_over_norm mit uuid-Array auf', () => {
    expect(takeOverSql(NORM, [CARD])).toContain(
      `select public.take_over_norm('${NORM}', array['${CARD}']::uuid[])`,
    )
  })
  it('leeres Array', () => {
    expect(takeOverSql(NORM, [])).toContain(`select public.take_over_norm('${NORM}', array[]::uuid[])`)
  })
  it('lehnt eine ung\u00fcltige ID ab', () => {
    expect(() => takeOverSql(NORM, ['x'])).toThrow(/UUID/)
  })
})

describe('weitere Bausteine', () => {
  it('cardNormsDiffSql \u00e4ndert nur card_norms und nur die Differenz', () => {
    const sql = cardNormsDiffSql(CARD, [NORM], [NORM2])
    expect(sql).toContain('insert into public.card_norms (card_id, norm_id)')
    expect(sql).toContain('on conflict do nothing')
    expect(sql).toContain(`perform public.remove_card_norms('${CARD}', array['${NORM2}']::uuid[]);`)
    expect(sql).not.toMatch(/delete from public\.cards\b/)
    expect(sql).toMatch(/mindestens eine Norm/)
  })
  it('cardNormsDiffSql lehnt dieselbe Norm in add und remove ab', () => {
    expect(() => cardNormsDiffSql(CARD, [NORM], [NORM])).toThrow()
  })
  it('manualCheckSql ruft apply_manual_check auf und pr\u00fcft den Hash', () => {
    const sql = manualCheckSql(NORM, hashNormText(TEXT), TEXT)
    expect(sql).toContain(`public.apply_manual_check('${NORM}', '${hashNormText(TEXT)}', `)
    expect(sql).toContain(TEXT)
    expect(() => manualCheckSql(NORM, 'a'.repeat(64), TEXT)).toThrow(/Hash/)
  })
  it('normUpsertSql \u00fcberschreibt keinen bestehenden Normtext', () => {
    const sql = normUpsertSql({ law_id: LAW, ref: '\u00a7 1 X', source: 'gii:x', source_url: 'https://x', text: TEXT, text_hash: hashNormText(TEXT) })
    expect(sql).toContain('insert into public.norms (law_id, ref, source, source_url, text, text_hash, fetched_at)')
    expect(sql).toContain('on conflict (law_id, ref) do nothing')
    expect(sql).not.toMatch(/do update/)
    expect(() => normUpsertSql({ law_id: LAW, ref: '\u00a7 1 X', source: 'nirgends', source_url: 'https://x', text: TEXT, text_hash: hashNormText(TEXT) })).toThrow(/source/)
  })
  it('resolveReportSql erledigt nur offene Meldungen und schaltet nur hidden_report frei', () => {
    const sql = resolveReportSql(REPORT, 'rejected', 'Karte stimmt mit \u00a7 242 StGB \u00fcberein.')
    expect(sql).toContain("status = 'rejected'")
    expect(sql).toContain("where id = '66666666-6666-4666-8666-666666666666' and status = 'open'")
    expect(sql).toContain("c.status = 'hidden_report'")
    expect(sql).toMatch(/pending_hash is not null or n\.stale/)
    expect(() => resolveReportSql(REPORT, 'open', 'x')).toThrow()
    expect(() => resolveReportSql(REPORT, 'fixed', ' ')).toThrow()
  })
  it('claudeRunSql ruft record_claude_run auf', () => {
    const sql = claudeRunSql({ cards_fixed: 1, cards_released: 2, reports_unfounded: 0, cards_noted: 0, laws_built: 0, summary: 'Nichts zu tun' })
    expect(sql).toMatch(/^select public\.record_claude_run\(1, 2, 0, 0, 0, \$c\$Nichts zu tun\$c\$\);/)
    expect(() => claudeRunSql({ cards_fixed: -1, summary: 'x' })).toThrow()
  })
  it('lawNoteSql setzt nur den Vermerk am Gesetz', () => {
    const sql = lawNoteSql(LAW, 'Amtliche Quelle nicht unterstützt')
    expect(sql).toContain(`update public.laws set auto_fix_note = $c$Amtliche Quelle nicht unterstützt$c$ where id = '${LAW}'`)
  })
  it('cardNoteSql setzt nur den Vermerk', () => {
    const sql = cardNoteSql(CARD, 'Nachfolgenorm unklar')
    expect(sql).toContain('update public.cards set auto_fix_note = $c$Nachfolgenorm unklar$c$')
    expect(sql).not.toMatch(/status/)
  })
})

describe('buildOpsSql', () => {
  const ops = [
    { op: 'card_update', ...card() },
    { op: 'take_over', norm_id: NORM, activate: [CARD] },
    { op: 'claude_run', cards_fixed: 1, cards_released: 1, reports_unfounded: 0, cards_noted: 0, laws_built: 0, summary: 'ok' },
  ]
  it('ein atomarer do-Block, danach die Ergebnisliste', () => {
    const sql = buildOpsSql(ops)
    expect(sql.startsWith('do $ops$')).toBe(true)
    expect(sql).toContain('perform public.take_over_norm(')
    expect(sql).toContain('perform public.record_claude_run(')
    expect(sql).toContain("perform set_config('daily.ops_result', v_res::text, false);")
    expect(sql.trim().endsWith("from jsonb_array_elements(current_setting('daily.ops_result')::jsonb) r order by 1;")).toBe(true)
    expect(sql).not.toMatch(/pg_temp|temp table/)
  })
  it('lehnt unbekannte Operationen ab', () => {
    expect(() => buildOpsSql([{ op: 'drop_everything' }])).toThrow(/unbekannte Operation/i)
  })
  it('lehnt Normtext im Klartext ab (nur aus Datei)', () => {
    expect(() => buildOpsSql([{ op: 'manual_check', norm_id: NORM, text: TEXT, text_hash: hashNormText(TEXT) }])).toThrow(/from/)
  })
  it('manual_check aus Datei pr\u00fcft Quelle, Fundstelle und Hash in der Datenbank', () => {
    const norms = { 'gii:stgb|\u00a7 242 StGB': { source: 'gii:stgb', ref: '\u00a7 242 StGB', source_url: 'https://x', text: TEXT, text_hash: hashNormText(TEXT) } }
    const sql = buildOpsSql([{ op: 'manual_check', norm_id: NORM, from: 'f.json', source: 'gii:stgb', ref: '\u00a7 242 StGB' }], { loadNorm: (f, s, r) => norms[`${s}|${r}`] })
    expect(sql).toContain("encode(sha256(convert_to(v_t, 'UTF8')), 'hex')")
    expect(sql).toContain('v_r := public.apply_manual_check(')
    expect(sql).toMatch(/source = \$c\$gii:stgb\$c\$ and ref = \$c\$\u00a7 242 StGB\$c\$/)
  })
  it('kein erzeugtes SQL enth\u00e4lt delete from public.cards', () => {
    const all = [
      ...ops,
      { op: 'card_note', id: CARD2, auto_fix_note: 'x' },
      { op: 'card_norms', card_id: CARD, add: [NORM], remove: [NORM2] },
      { op: 'resolve_report', id: REPORT, status: 'fixed', resolution: 'korrigiert' },
    ]
    const sql = buildOpsSql(all)
    expect(sql).not.toMatch(/delete\s+from\s+public\.cards\b/i)
    for (const s of [
      cardUpdateSql(card()), cardNoteSql(CARD, 'x'), cardNormsDiffSql(CARD, [NORM], [NORM2]), takeOverSql(NORM, [CARD]),
      resolveReportSql(REPORT, 'fixed', 'x'), manualCheckSql(NORM, hashNormText(TEXT), TEXT),
    ]) expect(s).not.toMatch(/delete\s+from\s+public\.cards\b/i)
  })
})

const CONTENT_TMP = fileURLToPath(new URL('../../content/daily/test-tmp/', import.meta.url))

describe('CLI node tools/daily/sql.mjs', () => {
  afterAll(() => rmSync(CONTENT_TMP, { recursive: true, force: true }))
  const cli = fileURLToPath(new URL('./sql.mjs', import.meta.url))
  const run = (ops) => {
    mkdirSync(CONTENT_TMP, { recursive: true })
    const dir = mkdtempSync(join(CONTENT_TMP, 'daily-sql-'))
    const input = join(dir, 'ops.json')
    const output = join(dir, 'ops.sql')
    writeFileSync(input, JSON.stringify(ops))
    const r = spawnSync(process.execPath, [cli, input, output], { encoding: 'utf8' })
    return { ...r, output }
  }
  it('schreibt eine SQL-Datei', () => {
    const r = run([{ op: 'take_over', norm_id: NORM, activate: [] }])
    expect(r.status).toBe(0)
    expect(readFileSync(r.output, 'utf8')).toContain('perform public.take_over_norm(')
  })
  it('lehnt unbekannte Operationen ab', () => {
    const r = run([{ op: 'delete_card', id: CARD }])
    expect(r.status).not.toBe(0)
    expect(r.stderr).toMatch(/unbekannte Operation/i)
  })
})
