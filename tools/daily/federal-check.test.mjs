// @vitest-environment node
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { NormMissingError, SourceUnreadableError } from '../content/sources.mjs'
import { hashNormText } from '../content/norm-text.mjs'
import { fetchSourceWithRetry } from './fetch.mjs'
import {
  checkFederalSources,
  finalizeSql,
  parseTargets,
  phase1Sql,
  phase2Sql,
  startSql,
  targetsSql,
} from './federal-check.mjs'

const md5 = (s) => createHash('md5').update(s, 'utf8').digest('hex')
const TEXT = (n) => `Text der Norm ${n}: Wer vors\u00e4tzlich handelt, handelt ordnungswidrig. `.repeat(2).trim()
const ok = (ref, n = ref) => ({ ref, source_url: 'https://x', text: TEXT(n), text_hash: hashNormText(TEXT(n)) })
const noSleep = async () => {}

function clock(stepMs = 0) {
  let t = 0
  return { now: () => t, sleep: async (ms) => { t += ms + stepMs } }
}

describe('parseTargets', () => {
  const targets = [['gii:stgb', '\u00a7 1 StGB'], ['gii:stvo_2013', '\u00a7 24 StVO']]
  const sum = md5('gii:stgb|\u00a7 1 StGB\ngii:stvo_2013|\u00a7 24 StVO')
  it('liest das Abfrageergebnis und pr\u00fcft die Pr\u00fcfsumme', () => {
    const t = parseTargets({ targets, md5: sum })
    expect(t.md5).toBe(sum)
    expect(t.list).toEqual([
      { idx: 1, source: 'gii:stgb', ref: '\u00a7 1 StGB' },
      { idx: 2, source: 'gii:stvo_2013', ref: '\u00a7 24 StVO' },
    ])
  })
  it('akzeptiert die Zeilenform aus execute_sql', () => {
    expect(parseTargets([{ result: { run_id: 'x', targets, md5: sum } }]).list).toHaveLength(2)
  })
  it('verweigert eine ver\u00e4nderte Abschrift', () => {
    expect(() => parseTargets({ targets: [['gii:stgb', '\u00a7 1 StGB'], ['gii:stvo_2013', '\u00a7 25 StVO']], md5: sum })).toThrow(/Pr\u00fcfsumme/)
  })
  it('nur gii-Quellen', () => {
    const t = [['kba', 'TBNR 123456']]
    expect(() => parseTargets({ targets: t, md5: md5('kba|TBNR 123456') })).toThrow(/gii/)
  })
})

describe('SQL der Bundespr\u00fcfung', () => {
  it('Start: schlie\u00dft liegen gebliebene Bundesl\u00e4ufe als Fehler, startet einen Lauf, liefert Ziele und Pr\u00fcfsumme', () => {
    const sql = startSql()
    expect(sql).toMatch(/update public\.check_runs set finished_at = now\(\), failed = true/)
    expect(sql).toMatch(/scope = 'bund' and finished_at is null/)
    expect(sql).toContain('public.start_federal_check()')
    expect(sql).toContain("source like 'gii:%'")
    expect(sql).toContain('md5(')
    expect(targetsSql()).not.toMatch(/start_federal_check|update|insert/)
  })
  it('Abschluss: finalize_norm_check nur f\u00fcr genau einen offenen Bundeslauf', () => {
    const sql = finalizeSql()
    expect(sql).toContain('perform public.finalize_norm_check(v_run)')
    expect(sql).toMatch(/if v_n <> 1 then raise exception/)
  })

  const items = [
    { idx: 1, source: 'gii:stgb', ref: '\u00a7 1 StGB', via: 'gii', status: 'found', ...ok('\u00a7 1 StGB') },
    { idx: 2, source: 'gii:stgb', ref: '\u00a7 2 StGB', via: null, status: 'changed', error: "\u00a7 2 StGB: \u00a7 2 nicht gefunden ('x')" },
    { idx: 3, source: 'gii:stvo_2013', ref: '\u00a7 3 StVO', via: 'neuris', status: 'found', ...ok('\u00a7 3 StVO') },
    { idx: 4, source: 'gii:luftvg', ref: '\u00a7 4 LuftVG', via: null, status: 'unchecked', error: 'Zeitlimit' },
  ].map(({ text_hash, ...i }) => ({ ...i, hash: text_hash }))
  const MD5 = 'a'.repeat(32)

  it('Phase 1 enth\u00e4lt keine Normtexte, nur Hash-Pr\u00e4fixe, und pr\u00fcft die Zielliste', () => {
    const sql = phase1Sql(items, MD5)
    expect(sql).not.toContain(TEXT('\u00a7 1 StGB'))
    expect(sql).toContain(`(1, '${items[0].hash.slice(0, 16)}', 'found', null, 'gii')`)
    expect(sql).not.toContain(items[0].hash)
    expect(sql).toContain("(2, null, 'changed', '\u00a7 2 StGB: \u00a7 2 nicht gefunden (''x'')', null)")
    expect(sql).toContain(`'${MD5}'`)
    expect(sql).toContain('insert into public.norm_check_results')
    expect(sql).toMatch(/genau ein offener Lauf/)
  })
  it('Phase 1 trocken schreibt nichts', () => {
    const sql = phase1Sql(items, MD5, { dry: true })
    expect(sql).not.toMatch(/\binsert\b|\bupdate\b|\bdelete\b|start_federal_check|finalize_norm_check/i)
  })
  it('Phase 2 \u00fcbertr\u00e4gt Text und Hash nur f\u00fcr die genannten Normen und pr\u00fcft den Hash in der Datenbank', () => {
    const sql = phase2Sql(items, [3], MD5)
    expect(sql).toContain(TEXT('\u00a7 3 StVO'))
    expect(sql).not.toContain(TEXT('\u00a7 1 StGB'))
    expect(sql).toContain("encode(sha256(convert_to(d.txt, 'UTF8')), 'hex') = d.hash")
    expect(sql).toContain('update public.norm_check_results')
  })
  it('Phase 2 lehnt Normen ohne Text ab', () => {
    expect(() => phase2Sql(items, [2], MD5)).toThrow(/kein Text/)
    expect(() => phase2Sql(items, [99], MD5)).toThrow(/unbekannt/)
  })
  it('Phase 2 begrenzt auf 11 Texte, wenn die Notbremse ohnehin greift', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ idx: i + 1, source: 'gii:stgb', ref: `\u00a7 ${i + 1} StGB`, via: 'gii', status: 'found', text: TEXT(i), hash: hashNormText(TEXT(i)) }))
    const sql = phase2Sql(many, many.map((m) => m.idx), MD5)
    const rows = sql.match(/^\s*\(\d+, '[0-9a-f]{64}'/gm)
    expect(rows).toHaveLength(11)
  })
})

describe('fetchSourceWithRetry', () => {
  it('wiederholt bei Netzfehlern bis zum Erfolg', async () => {
    let calls = 0
    const fetchNorm = async ({ ref }) => {
      calls++
      if (calls <= 2) throw new Error('fetch failed')
      return ok(ref)
    }
    const c = clock()
    const r = await fetchSourceWithRetry('gii:stgb', ['\u00a7 1 StGB'], { fetchNorm, ...c, deadlineMs: 60_000 })
    expect(r[0]).toMatchObject({ ref: '\u00a7 1 StGB', via: 'gii' })
    expect(r[0].result.text_hash).toBe(hashNormText(TEXT('\u00a7 1 StGB')))
  })
  it('fehlende Norm wird nicht wiederholt', async () => {
    let calls = 0
    const fetchNorm = async ({ ref }) => {
      calls++
      if (ref.includes('2')) throw new NormMissingError('weg')
      return ok(ref)
    }
    const r = await fetchSourceWithRetry('gii:stgb', ['\u00a7 1 StGB', '\u00a7 2 StGB'], { fetchNorm, ...clock(), deadlineMs: 60_000 })
    expect(calls).toBe(2)
    expect(r[1].error).toBeInstanceOf(NormMissingError)
  })
  it('nach Ablauf der Frist: Ersatzquelle f\u00fcr die f\u00fcnf Gesetze', async () => {
    const fetchNorm = async () => { throw new SourceUnreadableError('HTTP 503') }
    const fetchFallback = async ({ ref }) => ok(ref)
    const c = clock()
    const r = await fetchSourceWithRetry('gii:stvo_2013', ['\u00a7 3 StVO'], { fetchNorm, fetchFallback, ...c, deadlineMs: 120_000 })
    expect(r[0].via).toBe('neuris')
    expect(c.now()).toBeGreaterThanOrEqual(100_000)
  })
  it('keine Ersatzquelle f\u00fcr andere Gesetze', async () => {
    let fallback = 0
    const fetchNorm = async () => { throw new Error('fetch failed') }
    const r = await fetchSourceWithRetry('gii:stgb', ['\u00a7 1 StGB'], { fetchNorm, fetchFallback: async () => { fallback++ }, ...clock(), deadlineMs: 30_000 })
    expect(fallback).toBe(0)
    expect(r[0].via).toBe(null)
    expect(r[0].error.message).toMatch(/fetch failed/)
  })
  it('Ersatzquelle meldet fehlende Norm: unchecked, nie weggefallen', async () => {
    const fetchNorm = async () => { throw new Error('fetch failed') }
    const fetchFallback = async () => { throw new NormMissingError('nicht in NeuRIS') }
    const r = await fetchSourceWithRetry('gii:stvo_2013', ['\u00a7 3 StVO'], { fetchNorm, fetchFallback, ...clock(), deadlineMs: 1000 })
    expect(r[0].error).not.toBeInstanceOf(NormMissingError)
    expect(r[0].error.message).toMatch(/Ersatzquelle/)
  })
})

describe('checkFederalSources', () => {
  it('ordnet je Quelle mit classifySourceBatch ein', async () => {
    const targets = [
      { idx: 1, source: 'gii:stgb', ref: '\u00a7 1 StGB' },
      { idx: 2, source: 'gii:stgb', ref: '\u00a7 2 StGB' },
      { idx: 3, source: 'gii:stgb', ref: '\u00a7 3 StGB' },
      { idx: 4, source: 'gii:luftvg', ref: '\u00a7 4 LuftVG' },
      { idx: 5, source: 'gii:luftvg', ref: '\u00a7 5 LuftVG' },
    ]
    const fetchNorm = async ({ source, ref }) => {
      if (ref === '\u00a7 2 StGB') throw new NormMissingError('weg')
      if (source === 'gii:luftvg') throw new NormMissingError('weg') // alle fehlen: Seitenaufbau, nicht Aufhebung
      return ok(ref)
    }
    const items = await checkFederalSources(targets, { fetchNorm, sleep: noSleep, deadlineMs: 0, log: () => {} })
    expect(items.map((i) => i.status)).toEqual(['found', 'changed', 'found', 'unchecked', 'unchecked'])
    expect(items[1].error).toMatch(/weg/)
    expect(items[0].hash).toBe(hashNormText(TEXT('\u00a7 1 StGB')))
    expect(items[0].via).toBe('gii')
  })
})
