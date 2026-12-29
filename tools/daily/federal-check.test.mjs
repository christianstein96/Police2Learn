// @vitest-environment node
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { NormMissingError, SourceUnreadableError } from '../content/sources.mjs'
import { hashNormText } from '../content/norm-text.mjs'
import { fetchSourceWithRetry } from './fetch.mjs'
import {
  checkFederalSources,
  finalizeRetrySql,
  finalizeSql,
  parseTargets,
  phase1Sql,
  phase2Sql,
  retry1Sql,
  retry2Sql,
  retryTargets,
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
  it('akzeptiert die Zeilenform aus execute_sql und liefert die Lauf-ID', () => {
    const t = parseTargets([{ result: { run_id: 'x', targets, md5: sum } }])
    expect(t.list).toHaveLength(2)
    expect(t.runId).toBe('x')
  })
  it('verweigert eine ver\u00e4nderte Abschrift', () => {
    expect(() => parseTargets({ targets: [['gii:stgb', '\u00a7 1 StGB'], ['gii:stvo_2013', '\u00a7 25 StVO']], md5: sum })).toThrow(/Pr\u00fcfsumme/)
  })
  it('alle Quellen des Wochenlaufs (gii, bayern, eu, kba)', () => {
    const t = [['bayern:BayPAG', 'Art. 13 PAG'], ['eu:02019R0947', 'Art. 2 EU 2019/947'], ['gii:stgb', '\u00a7 1 StGB'], ['kba', 'TBNR 123456']]
    const sum2 = md5(t.map(([s, r]) => `${s}|${r}`).join('\n'))
    expect(parseTargets({ targets: t, md5: sum2 }).list.map((x) => x.source)).toEqual(['bayern:BayPAG', 'eu:02019R0947', 'gii:stgb', 'kba'])
  })
  it('unbekannte Quellkennung wird abgelehnt', () => {
    const t = [['xyz:foo', '\u00a7 1']]
    expect(() => parseTargets({ targets: t, md5: md5('xyz:foo|\u00a7 1') })).toThrow(/Quelle/)
  })
})

describe('SQL der Bundespr\u00fcfung', () => {
  it('Start: schlie\u00dft liegen gebliebene Bundesl\u00e4ufe als Fehler, startet einen Lauf, liefert Ziele und Pr\u00fcfsumme', () => {
    const sql = startSql()
    expect(sql).toMatch(/update public\.check_runs set finished_at = started_at, failed = true/)
    expect(sql).toMatch(/scope = 'bund' and finished_at is null/)
    expect(sql).toContain('public.start_federal_check()')
    // Wochenlauf: alle Normen mit Karte, keine Einschränkung auf gesetze-im-internet.de
    expect(sql).not.toContain('gii:')
    expect(sql).toContain('exists (select 1 from public.card_norms cn where cn.norm_id = n.id)')
    expect(sql).toContain('md5(')
    expect(targetsSql()).not.toMatch(/start_federal_check|update|insert/)
  })
  it('Abschluss: finalize_norm_check nur f\u00fcr genau einen offenen Claude-Lauf', () => {
    const sql = finalizeSql()
    expect(sql).toContain('perform public.finalize_norm_check(v_run)')
    expect(sql).toMatch(/if v_n <> 1 then raise exception/)
    // Platzhalter-Prüfung und Liste der nicht-ok-Normen über alle Quellen
    expect(sql).not.toContain('gii:')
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
  it('Phase 2 verweigert mehr als 10 Nummern (dann hat Phase 1 die Notbremse gesetzt)', () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ idx: i + 1, source: 'gii:stgb', ref: `\u00a7 ${i + 1} StGB`, via: 'gii', status: 'found', text: TEXT(i), hash: hashNormText(TEXT(i)) }))
    expect(() => phase2Sql(many, many.map((m) => m.idx), MD5)).toThrow(/Notbremse/)
    expect(() => phase2Sql(many, many.slice(0, 10).map((m) => m.idx), MD5)).not.toThrow()
  })
  it('Notbremse: Phase 1 z\u00e4hlt wie finalize und gibt ge\u00e4nderten Normen statt Text einen Platzhalter', () => {
    const sql = phase1Sql(items, MD5)
    // Z\u00e4hlung wie finalize_norm_check 0007b: abweichend, fehlend (au\u00dfer erneut weggefallen), Rückkehr bei offener \u00c4nderung
    expect(sql).toContain("(status = 'changed' and kind = 'found' and text0 is null)")
    expect(sql).toContain("(kind = 'changed' and pending_hash is distinct from 'weggefallen')")
    expect(sql).toContain("(status = 'ok' and pending_hash is not null and pending_hash <> text_hash)")
    expect(sql).toContain('(x.changed_n > 10 or x.changed_n * 10 > x.reported_n) as brake')
    expect(sql).toMatch(/case when brk\.brake and e0\.status = 'changed' and e0\.kind = 'found' and e0\.text0 is null\s+then '' else e0\.text0 end as new_text/)
    // need_text nur f\u00fcr Zeilen ohne Text: im Bremsfall leer
    expect(sql).toMatch(/where status = 'changed' and kind = 'found' and new_text is null/)
    expect(sql).toContain("'brake', (select brake from brk)")
  })
  it('M3: Wiederholung einer offenen Änderung zählt nicht für die Notbremse (wie finalize 0010)', () => {
    const sql = phase1Sql(items, MD5)
    // abweichender Hash gleich pending_hash → text0 gesetzt → nicht gezählt; Rückkehr bei pending_hash = text_hash ebenso
    expect(sql).toMatch(/kind = 'found' and text0 is null\)/)
    expect(sql).toMatch(/pending_hash <> text_hash\)/)
  })
  it('Abschluss bricht ab, wenn ein Platzhalter je in pending_hash l\u00e4nde', () => {
    expect(finalizeSql()).toMatch(/pending_hash !~ '\^\[0-9a-f\]\{64\}\$'\) then\s+raise exception/)
  })
  it('liegen gebliebener Lauf: finished_at = started_at (8-Tage-Alarm bleibt)', () => {
    expect(startSql()).toContain('set finished_at = started_at, failed = true')
  })
})

describe('Nachabruf (0012)', () => {
  const RUN = '3dd02d53-65fd-4d76-8ebf-eb32409d9bf6'
  const items = [
    { idx: 1, source: 'gii:stgb', ref: '\u00a7 1 StGB', via: 'gii', status: 'found', ...ok('\u00a7 1 StGB') },
    { idx: 2, source: 'gii:stpo', ref: '\u00a7 2 StPO', via: null, status: 'unchecked', error: 'UND_ERR_CONNECT_TIMEOUT' },
    { idx: 3, source: 'gii:stgb', ref: '\u00a7 3 StGB', via: 'gii', status: 'changed', error: 'nicht gefunden' },
    { idx: 4, source: 'kba', ref: 'TBNR 1', via: null, status: 'unchecked', error: 'Zeitlimit' },
    { idx: 5, source: 'gii:btmg_1981', ref: "\u00a7 5 BtMG ('x')", via: null, status: 'unchecked', error: 'Zeitlimit' },
  ].map(({ text_hash, ...i }) => (text_hash ? { ...i, hash: text_hash } : i))

  it('Ziele: nur die im ersten Abruf ungepr\u00fcften Normen, mit ihrer Nummer', () => {
    expect(retryTargets(items)).toEqual([
      { idx: 2, source: 'gii:stpo', ref: '\u00a7 2 StPO' },
      { idx: 4, source: 'kba', ref: 'TBNR 1' },
      { idx: 5, source: 'gii:btmg_1981', ref: "\u00a7 5 BtMG ('x')" },
    ])
    expect(retryTargets(items.filter((i) => i.status !== 'unchecked'))).toEqual([])
  })

  const again = [
    { idx: 2, source: 'gii:stpo', ref: '\u00a7 2 StPO', via: 'gii', status: 'found', ...ok('\u00a7 2 StPO') },
    { idx: 4, source: 'kba', ref: 'TBNR 1', via: null, status: 'unchecked', error: 'Zeitlimit' },
    { idx: 5, source: 'gii:btmg_1981', ref: "\u00a7 5 BtMG ('x')", via: 'gii', status: 'changed', error: 'nicht gefunden' },
  ].map(({ text_hash, ...i }) => (text_hash ? { ...i, hash: text_hash } : i))

  it('Teil 1: abgeschlossener Lauf per ID, nur dessen ungepr\u00fcfte Normen, keine Normtexte', () => {
    const sql = retry1Sql(again, RUN)
    expect(sql).toContain(`where id = '${RUN}' and scope = 'bund' and finished_at is not null`)
    expect(sql).toContain("n.check_status = 'unchecked' and n.checked_at = run.finished_at")
    expect(sql).toContain("n.check_error is distinct from 'Notbremse'")
    expect(sql).toContain("(5, 'gii:btmg_1981', '\u00a7 5 BtMG (''x'')')")
    expect(sql).toContain(`(2, '${again[0].hash.slice(0, 16)}', 'found', null, 'gii')`)
    expect(sql).not.toContain(again[0].hash)
    expect(sql).not.toContain(TEXT('\u00a7 2 StPO'))
    expect(sql).toContain('insert into public.norm_check_results')
    expect(sql).toContain('on conflict (run_id, norm_id) do update')
    expect(sql).not.toMatch(/finalize_norm|scope = 'bund' and finished_at is null/)
  })
  it('Teil 1: Notbremse \u00fcber den ganzen Lauf wie finalize_norm_retry', () => {
    const sql = retry1Sql(again, RUN)
    expect(sql).toContain('(x.changed_n > 0 and (run.failed or run.changed + x.changed_n > 10 or (run.changed + x.changed_n) * 10 > run.ok + run.changed + x.reported_n))')
    expect(sql).toContain("count(*) filter (where status <> 'unchecked') as reported_n")
    expect(sql).toMatch(/case when brk\.brake and e0\.status = 'changed' and e0\.kind = 'found' and e0\.text0 is null\s+then '' else e0\.text0 end as new_text/)
  })
  it('Teil 1 trocken schreibt nichts', () => {
    expect(retry1Sql(again, RUN, { dry: true })).not.toMatch(/\binsert\b|\bupdate\b|\bdelete\b|finalize_norm/i)
  })
  it('Teil 1 verlangt eine Lauf-ID', () => {
    expect(() => retry1Sql(again, null)).toThrow(/Lauf-ID/)
    expect(() => retry1Sql(again, "x'; select 1; --")).toThrow(/Lauf-ID/)
  })
  it('Teil 2: Texte nur f\u00fcr need_text, Hash in der Datenbank gepr\u00fcft', () => {
    const sql = retry2Sql(again, [2], RUN)
    expect(sql).toContain(TEXT('\u00a7 2 StPO'))
    expect(sql).toContain("encode(sha256(convert_to(d.txt, 'UTF8')), 'hex') = d.hash")
    expect(sql).toContain(`with run as (select id from public.check_runs where id = '${RUN}')`)
    expect(() => retry2Sql(again, [4], RUN)).toThrow(/kein Text/)
  })
  it('Abschluss: finalize_norm_retry genau f\u00fcr diesen Lauf, Platzhalter-Sperre, Endstand', () => {
    const sql = finalizeRetrySql(RUN)
    expect(sql).toContain(`perform public.finalize_norm_retry('${RUN}')`)
    expect(sql).toMatch(/pending_hash !~ '\^\[0-9a-f\]\{64\}\$'\) then\s+raise exception/)
    expect(sql).toContain(`where id = '${RUN}' order by started_at desc limit 1`)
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
