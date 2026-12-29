// @vitest-environment node
// I1: Ganzer Pfad für ein vom Admin angelegtes Gesetz (nicht fest hinterlegt) ohne Programmänderung:
// fetch-norms.mjs mit --source, Kartendatei ohne Normen, check-cards.mjs führt zusammen und schreibt das Lade-SQL.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { hashNormText } from './norm-text.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const content = `${root}content/`
const BASE = 'zz-neugesetz-test'
const LAW = 'ZZ-Neugesetz-Test'
const run = (script, args) =>
  spawnSync(process.execPath, [`${root}tools/content/${script}`, ...args], { encoding: 'utf8', env: { ...process.env, HTTPS_PROXY: '', https_proxy: '' } })
const TEXT = 'Wer ohne Erlaubnis eine Schusswaffe führt, handelt ordnungswidrig und wird mit Geldbuße belegt.'

afterAll(() => {
  for (const f of ['json', 'norms.json', 'load.sql']) rmSync(`${content}${BASE}.${f}`, { force: true })
})

describe('neues Gesetz über die Kommandozeile', () => {
  it('fetch-norms.mjs verlangt für ein neues Gesetz --source und lehnt kba ab', () => {
    const r = run('fetch-norms.mjs', [LAW, '§ 1 X'])
    expect(r.status).toBe(2)
    expect(r.stderr).toMatch(/--source/)
    const k = run('fetch-norms.mjs', [LAW, '--source', 'kba', '§ 1 X'])
    expect(k.status).toBe(2)
    expect(k.stderr).toMatch(/--source/)
  })
  it('check-cards.mjs führt Kartendatei und Normdatei zusammen und schreibt ein Lade-SQL, das das Gesetz aktiv setzt', () => {
    mkdirSync(content, { recursive: true })
    // so, wie fetch-norms.mjs die Normdatei schreibt
    writeFileSync(`${content}${BASE}.norms.json`, JSON.stringify({
      law: LAW, source: 'gii:zzneu',
      norms: [{ ref: '§ 1 ZZNEU', source_url: 'https://www.gesetze-im-internet.de/zzneu/xml.zip', text: TEXT, text_hash: hashNormText(TEXT), source: 'gii:zzneu' }],
    }))
    writeFileSync(`${content}${BASE}.json`, JSON.stringify({
      law: LAW,
      cards: Array.from({ length: 20 }, (_, i) => ({
        kind: i < 6 ? 'fall' : 'wissen', front: `Frage ${i}`, back: `Antwort ${i}`, explanation: 'E.', norm_ref: '§ 1 ZZNEU', norms: ['§ 1 ZZNEU'],
      })),
    }))
    const r = run('check-cards.mjs', [BASE])
    expect(r.stderr).toBe('')
    expect(r.status).toBe(0)
    const sql = readFileSync(`${content}${BASE}.load.sql`, 'utf8')
    expect(sql).toContain('gii:zzneu')
    expect(sql).toContain(TEXT)
    expect(sql).toContain('Ladesperre')
    expect(sql).toContain('on conflict (law_id, ref) do nothing;')
    expect(sql).toContain("update public.laws set status = 'active' where id = v_law;")
    expect(sql).not.toMatch(/\btruncate\b|\bdrop\s|\balter\s|\bdelete\s+from\b/i)
  })
  it('check-cards.mjs lehnt ein neues Gesetz ohne Quelle ab', () => {
    writeFileSync(`${content}${BASE}.norms.json`, JSON.stringify({
      law: LAW, norms: [{ ref: '§ 1 ZZNEU', source_url: 'https://x', text: TEXT, text_hash: hashNormText(TEXT) }],
    }))
    rmSync(`${content}${BASE}.load.sql`, { force: true })
    const r = run('check-cards.mjs', [BASE])
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/source/)
    expect(existsSync(`${content}${BASE}.load.sql`)).toBe(false)
  })
})

describe('check-cards.mjs --append (Anhängen an ein Gesetz mit Karten)', () => {
  const APPEND = `${BASE}-zusatz`
  afterAll(() => {
    for (const f of ['json', 'load.sql']) rmSync(`${content}${APPEND}.${f}`, { force: true })
  })
  const write = (n, falls) =>
    writeFileSync(`${content}${APPEND}.json`, JSON.stringify({
      law: LAW, source: 'gii:zzneu',
      norms: [{ ref: '§ 2 ZZNEU', source_url: 'https://www.gesetze-im-internet.de/zzneu/xml.zip', text: TEXT, text_hash: hashNormText(TEXT), source: 'gii:zzneu' }],
      cards: Array.from({ length: n }, (_, i) => ({
        kind: i < falls ? 'fall' : 'wissen', front: `Zusatzfrage ${i}`, back: `Antwort ${i}`, explanation: 'E.', norm_ref: '§ 2 ZZNEU', norms: ['§ 2 ZZNEU'],
      })),
    }))
  it('schreibt aus <datei>-<zusatz>.json ein Lade-SQL, das nur anhängt', () => {
    mkdirSync(content, { recursive: true })
    write(40, 12)
    const r = run('check-cards.mjs', [APPEND, '--append'])
    expect(r.stderr).toBe('')
    expect(r.status).toBe(0)
    const sql = readFileSync(`${content}${APPEND}.load.sql`, 'utf8')
    expect(sql).toContain('Karte existiert bereits')
    expect(sql).not.toContain('Ladesperre')
    expect(sql).not.toMatch(/\bupdate\b|\bdelete\b|\btruncate\b|\bdrop\s|\balter\s/i)
  })
  it('ohne --append bleibt es beim Dateinamen des Gesetzes und bei 20–30 Karten', () => {
    write(40, 12)
    const r = run('check-cards.mjs', [APPEND])
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/Dateiname/)
  })
  it('--append mit --rebuild wird abgelehnt', () => {
    write(40, 12)
    const r = run('check-cards.mjs', [APPEND, '--append', '--rebuild'])
    expect(r.status).toBe(2)
    expect(r.stderr).toMatch(/append/)
  })
})
