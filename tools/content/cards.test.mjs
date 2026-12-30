// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildAppendBatches, buildLoadBlock, buildLoadSql, cardsChecksum, mergeNormsFile, resolveLawSource, validateLawFile } from './cards.mjs'
import { hashNormText } from './norm-text.mjs'

const TEXT = 'Wer eine fremde bewegliche Sache einem anderen wegnimmt, um sie sich rechtswidrig zuzueignen, wird bestraft.'
const norm = (ref, text = TEXT) => ({ ref, source_url: 'https://example.test/x', text, text_hash: hashNormText(text) })

function make({ law = 'StGB', falls = 7, n = 20, normRef = '§ 242 StGB' } = {}) {
  return {
    law,
    norms: [norm(normRef)],
    cards: Array.from({ length: n }, (_, i) => ({
      kind: i < falls ? 'fall' : 'wissen',
      front: `Frage ${i}`,
      back: `Antwort ${i}`,
      explanation: 'Erklärung.',
      norm_ref: '§ 242 Abs. 1 StGB',
      norms: [normRef],
    })),
  }
}

describe('validateLawFile', () => {
  it('akzeptiert ein gültiges Beispiel', () => {
    expect(validateLawFile(make())).toEqual([])
  })
  it('meldet 19 Karten', () => {
    const errs = validateLawFile(make({ n: 19, falls: 6 }))
    expect(errs).toHaveLength(1)
    expect(errs[0]).toMatch(/19/)
  })
  it('meldet unbekannte Norm', () => {
    const d = make()
    d.cards[3].norms = ['§ 999 StGB']
    const errs = validateLawFile(d)
    expect(errs).toHaveLength(1)
    expect(errs[0]).toMatch(/§ 999 StGB/)
  })
  it('meldet falschen Hash', () => {
    const d = make()
    d.norms[0].text_hash = 'abc'
    const errs = validateLawFile(d)
    expect(errs).toHaveLength(1)
    expect(errs[0]).toMatch(/text_hash/)
  })
  it('meldet PAG mit 20 % Fall', () => {
    const errs = validateLawFile(make({ law: 'PAG', falls: 4, normRef: 'Art. 13 PAG' }))
    expect(errs).toHaveLength(1)
    expect(errs[0]).toMatch(/Fallanteil/)
  })
  it('meldet TBNR-Karte ohne sechsstellige Nummer', () => {
    const d = make({ law: 'TBNR', falls: 0, normRef: 'BKatV' })
    d.cards.forEach((c, i) => (c.back = `Nr. 141${String(i).padStart(3, '0')}, 70 €`))
    expect(validateLawFile(d)).toEqual([])
    d.cards[5].back = 'Nr. 1234, 70 €'
    const errs = validateLawFile(d)
    expect(errs).toHaveLength(1)
    expect(errs[0]).toMatch(/Tatbestandsnummer/)
  })
  it('meldet doppelte front', () => {
    const d = make()
    d.cards[1].front = d.cards[0].front
    const errs = validateLawFile(d)
    expect(errs).toHaveLength(1)
    expect(errs[0]).toMatch(/doppelt/)
  })
  it('meldet „Stand 01.01.2026“ in back', () => {
    const d = make()
    d.cards[2].back = 'Antwort, Stand 01.01.2026'
    const errs = validateLawFile(d)
    expect(errs.some((e) => /Stand/.test(e))).toBe(true)
    expect(errs.some((e) => /Datum/.test(e))).toBe(true)
  })
  it('meldet TBNR ohne BKatV-Norm', () => {
    const d = make({ law: 'TBNR', falls: 0, normRef: '§ 41 StVO' })
    d.cards.forEach((c, i) => (c.back = `Nr. 141${String(i).padStart(3, '0')}, 70 €`))
    const errs = validateLawFile(d)
    expect(errs).toHaveLength(1)
    expect(errs[0]).toMatch(/BKatV/)
  })
})

describe('buildLoadSql', () => {
  it('entfernt Platzhalter über clear_placeholder_cards, dann on conflict und card_norms', () => {
    const sql = buildLoadSql(make())
    expect(sql).toContain('perform public.clear_placeholder_cards(v_law);')
    expect(sql).not.toMatch(/\bdelete\s+from\b|\btruncate\b|\bdrop\s/i)
    expect(sql).toContain('on conflict (law_id, ref)')
    expect(sql).toContain('insert into public.card_norms')
    expect(sql.startsWith('do $load$')).toBe(true)
    expect(sql.indexOf('clear_placeholder_cards')).toBeLessThan(sql.indexOf('on conflict'))
    expect(sql.indexOf('on conflict')).toBeLessThan(sql.indexOf('insert into public.cards'))
  })
  it('lässt Texte mit Hochkomma und $c$ unverändert und wählt anderes Tag', () => {
    const d = make()
    const tricky = "Er sagte: 'Halt!' und $c$ blieb stehen."
    d.cards[0].back = tricky
    const sql = buildLoadSql(d)
    expect(sql).toContain(tricky)
    expect(sql).toContain(`$c1$${tricky}$c1$`)
  })
  it('buildLoadBlock hat keinen do-Wrapper', () => {
    const b = buildLoadBlock(make())
    expect(b).not.toContain('$load$')
    expect(b.startsWith('declare')).toBe(true)
  })

  describe('Quoting-Sicherheit', () => {
    /** Zerlegt `do <tag> … <tag>;` und prüft, dass innen kein Vorkommen des Tags liegt. */
    const outerTag = (sql) => sql.match(/^do (\$[A-Za-z0-9_]*\$)\n/)[1]
    const allTexts = (d) => [
      d.law,
      ...d.norms.flatMap((n) => [n.ref, n.source_url, n.text, n.text_hash]),
      ...d.cards.flatMap((c) => [c.kind, c.front, c.back, c.explanation, c.norm_ref, ...c.norms]),
    ]
    const innerTags = (sql) => [...new Set(sql.match(/\$c[A-Za-z0-9_]*\$/g))]
    /** Quote-sichere Prüfung: jeder Text steht genau einmal verbatim zwischen passenden Inner-Tags. */
    function assertSafe(d) {
      const sql = buildLoadSql(d)
      const o = outerTag(sql)
      const body = sql.slice(o.length + 4, sql.length - (o.length + 2)) // "do " + tag + "\n" … "\n" + tag + ";\n"
      expect(sql.split(o).length - 1).toBe(2) // Tag kommt nur als Öffner und Schließer vor
      expect(body).not.toContain(o)
      for (const t of allTexts(d)) {
        const cands = innerTags(sql).filter((tag) => body.includes(tag + t + tag))
        expect(cands.length).toBeGreaterThan(0)
        for (const tag of cands) expect(('$' + t + '$').includes(tag)).toBe(false)
      }
    }
    it('Text mit $load$ beendet den äußeren Block nicht', () => {
      const d = make()
      d.cards[0].back = 'a $load$ b'
      assertSafe(d)
      expect(outerTag(buildLoadSql(d))).not.toBe('$load$')
    })
    it('Text endend auf $c und beginnend mit c$', () => {
      const d = make()
      d.cards[0].back = 'x $c'
      d.cards[1].back = 'c$ y'
      d.cards[2].explanation = '$c'
      d.cards[3].front = 'c$'
      assertSafe(d)
    })
    it('Tag-Wahl, wenn nur norms[].text den Tag enthält', () => {
      const d = make()
      d.norms[0].text = TEXT + ' $c$ und $c1$ und $load$'
      d.norms[0].text_hash = hashNormText(d.norms[0].text)
      assertSafe(d)
    })
    it('Text mit ‚$‘ am Rand und viele Tag-Kollisionen', () => {
      const d = make()
      d.cards[0].back = '$c$ $c1$ $c2$ $c3$ $'
      d.cards[1].back = '$'
      assertSafe(d)
    })
  })
})

describe('buildLoadBlock: Quelle der Normen (norms.source ist not null)', () => {
  it('setzt source aus dem Gesetz', () => {
    const b = buildLoadBlock(make())
    expect(b).toContain('insert into public.norms (law_id, ref, source, source_url, text, text_hash, fetched_at) values')
    expect(b).toContain('$c$gii:stgb$c$')
  })
  it('übernimmt eine angegebene source', () => {
    const d = make({ law: 'TBNR' })
    d.norms[0].source = 'gii:stvo_2013'
    expect(buildLoadBlock(d)).toContain('$c$gii:stvo_2013$c$')
  })
  it('TBNR: TBNR-Fundstelle ohne source wird kba', () => {
    const d = make({ law: 'TBNR', normRef: 'TBNR 123624' })
    expect(buildLoadBlock(d)).toContain('$c$kba$c$')
  })
  it('TBNR: andere Fundstelle ohne source wirft', () => {
    const d = make({ law: 'TBNR', normRef: '§ 24 StVO' })
    expect(() => buildLoadBlock(d)).toThrow(/source/)
  })
  it('validateLawFile meldet eine unlesbare source', () => {
    const d = make()
    d.norms[0].source = 'irgendwo'
    expect(validateLawFile(d).join(' ')).toMatch(/source/)
  })
})

describe('Ladesperre', () => {
  it('Standard: bricht ab, wenn das Gesetz schon echte Karten hat, vor dem delete', () => {
    const sql = buildLoadSql(make())
    expect(sql).toMatch(/if exists \(select 1 from public\.cards where law_id = v_law and front <> \$c\$Testkarte – wird ersetzt\$c\$\) then raise exception \$c\$Ladesperre/)
    expect(sql.indexOf('Ladesperre')).toBeLessThan(sql.indexOf('clear_placeholder_cards'))
  })
  it('rebuild: true lässt die Sperre weg', () => {
    const sql = buildLoadSql(make(), { rebuild: true })
    expect(sql).not.toContain('Ladesperre')
    expect(sql).toContain('delete from public.cards where law_id')
  })
})

describe('I1: neues Gesetz (vom Admin angelegt, nicht in LAWS)', () => {
  const neu = (patch = {}) => ({ ...make({ law: 'WaffG', normRef: '§ 1 WaffG' }), source: 'gii:waffg_2002', ...patch })
  it('validateLawFile akzeptiert ein Gesetz außerhalb der Liste mit amtlicher Quelle', () => {
    expect(validateLawFile(neu())).toEqual([])
  })
  it('validateLawFile verlangt für ein neues Gesetz eine Quelle (gii:, bayern:, eu:)', () => {
    const d = neu()
    delete d.source
    expect(validateLawFile(d).join(' ')).toMatch(/source/)
    expect(validateLawFile(neu({ source: 'kba' })).join(' ')).toMatch(/source/)
    expect(validateLawFile(neu({ source: 'irgendwo' })).join(' ')).toMatch(/source/)
  })
  it('validateLawFile prüft den Fallanteil auch für neue Gesetze', () => {
    expect(validateLawFile(neu({ ...make({ law: 'WaffG', falls: 2, normRef: '§ 1 WaffG' }), source: 'gii:waffg_2002' })).join(' ')).toMatch(/Fallanteil/)
  })
  it('validateLawFile meldet eine Norm mit fremder Quellart', () => {
    const d = neu()
    d.norms[0].source = 'kba'
    expect(validateLawFile(d).join(' ')).toMatch(/source/)
  })
  it('validateLawFile: eine angegebene Quelle eines bekannten Gesetzes muss passen', () => {
    expect(validateLawFile({ ...make(), source: 'gii:stgb' })).toEqual([])
    expect(validateLawFile({ ...make(), source: 'gii:stpo' }).join(' ')).toMatch(/source/)
  })
  it('buildLoadBlock nimmt die Quelle des Gesetzes aus der Datei und setzt das Gesetz aktiv', () => {
    const b = buildLoadBlock(neu())
    expect(b).toContain('$c$gii:waffg_2002$c$')
    expect(b).toContain("update public.laws set status = 'active' where id = v_law;")
    expect(b.indexOf("set status = 'active'")).toBeGreaterThan(b.lastIndexOf('insert into public.card_norms'))
    expect(b).toContain('Ladesperre')
  })
  it('buildLoadBlock ohne Quelle für ein neues Gesetz wirft', () => {
    const d = neu()
    delete d.source
    expect(() => buildLoadBlock(d)).toThrow(/source/)
  })
  it('mergeNormsFile übernimmt Normen und Quelle aus der Datei von fetch-norms.mjs (ohne Abtippen)', () => {
    const cards = neu()
    const normsFile = { law: 'WaffG', source: 'gii:waffg_2002', norms: [...cards.norms, norm('§ 99 WaffG')] }
    delete cards.norms
    delete cards.source
    const merged = mergeNormsFile(cards, normsFile)
    expect(merged.source).toBe('gii:waffg_2002')
    expect(merged.norms.map((n) => n.ref)).toEqual(['§ 1 WaffG']) // nur von Karten genutzte Normen
    expect(validateLawFile(merged)).toEqual([])
    expect(() => mergeNormsFile(cards, { ...normsFile, law: 'StGB' })).toThrow(/gehört/)
  })
  it('mergeNormsFile lässt eine Kartendatei mit eigenen Normen unverändert', () => {
    const d = make()
    expect(mergeNormsFile(d, null)).toBe(d)
  })
  it('resolveLawSource: bekannte Gesetze aus SOURCES, neue nur mit --source gii:/bayern:/eu:', () => {
    expect(resolveLawSource('StGB')).toBe('gii:stgb')
    expect(resolveLawSource('StGB', 'gii:stgb')).toBe('gii:stgb')
    expect(() => resolveLawSource('StGB', 'gii:stpo')).toThrow(/Quelle/)
    expect(resolveLawSource('WaffG', 'gii:waffg_2002')).toBe('gii:waffg_2002')
    expect(resolveLawSource('BayKSG', 'bayern:BayKSG')).toBe('bayern:BayKSG')
    expect(() => resolveLawSource('WaffG')).toThrow(/--source/)
    expect(() => resolveLawSource('WaffG', 'kba')).toThrow(/--source/)
  })
})

describe('M5: buildLoadBlock überschreibt keine bestehende Norm', () => {
  it('Normen nur neu anlegen (on conflict do nothing) und Abweichung abbrechen', () => {
    const b = buildLoadBlock(make())
    expect(b).toContain('on conflict (law_id, ref) do nothing;')
    expect(b).not.toMatch(/do update set/)
    expect(b).toMatch(/n\.text_hash <> v\.h or n\.source <> v\.s\) then raise exception/)
  })
})

describe('Anhängen an ein Gesetz mit Karten (append)', () => {
  const many = () => make({ n: 94, falls: 24 })
  it('validateLawFile erlaubt beim Anhängen mehr als 30 Karten, prüft aber weiter den Fallanteil', () => {
    expect(validateLawFile(many()).join(' ')).toMatch(/Kartenanzahl/)
    expect(validateLawFile(many(), { append: true })).toEqual([])
    expect(validateLawFile(make({ n: 94, falls: 10 }), { append: true }).join(' ')).toMatch(/Fallanteil/)
  })
  it('validateLawFile verlangt beim Anhängen mindestens eine Karte und höchstens 150', () => {
    expect(validateLawFile(make({ n: 0, falls: 0 }), { append: true }).join(' ')).toMatch(/Kartenanzahl/)
    expect(validateLawFile(make({ n: 151, falls: 40 }), { append: true }).join(' ')).toMatch(/Kartenanzahl/)
  })
  it('ohne Ladesperre und ohne Platzhalter-Entfernung, ohne delete, update oder Statuswechsel', () => {
    const sql = buildLoadSql(many(), { append: true })
    expect(sql).not.toContain('Ladesperre')
    expect(sql).not.toContain('clear_placeholder_cards')
    expect(sql).not.toMatch(/\bdelete\b|\btruncate\b|\bdrop\s|\balter\s|\bupdate\b/i)
  })
  it('legt Normen nur neu an und bricht bei abweichender Norm ab (M5)', () => {
    const sql = buildLoadSql(many(), { append: true })
    expect(sql).toContain('on conflict (law_id, ref) do nothing;')
    expect(sql).toMatch(/n\.text_hash <> v\.h or n\.source <> v\.s\) then raise exception/)
  })
  it('bricht vor dem ersten Einfügen ab, wenn eine Karte mit gleicher Vorderseite schon existiert', () => {
    const d = many()
    const sql = buildLoadSql(d, { append: true })
    const check = sql.indexOf('Karte existiert bereits')
    expect(check).toBeGreaterThan(-1)
    expect(check).toBeLessThan(sql.indexOf('insert into public.norms'))
    expect(check).toBeLessThan(sql.indexOf('insert into public.cards'))
    expect(sql).toMatch(/if exists \(select 1 from public\.cards where law_id = v_law and front = any \(array\[/)
    for (const c of d.cards) expect(sql).toContain(`$c$${c.front}$c$`)
  })
  it('fügt jede Karte samt Verknüpfung ein', () => {
    const sql = buildLoadSql(many(), { append: true })
    expect(sql.match(/insert into public\.cards /g)).toHaveLength(94)
    expect(sql.match(/insert into public\.card_norms /g)).toHaveLength(94)
  })
  it('append und rebuild schließen sich aus', () => {
    expect(() => buildLoadSql(many(), { append: true, rebuild: true })).toThrow(/append/)
  })
})

describe('Anhängen: Prüfsummen gegen Übertragungsfehler (T4)', () => {
  const many = () => make({ n: 40, falls: 12 })
  it('prüft nach dem Einfügen jeden Normtext per sha256 gegen seinen text_hash', () => {
    const sql = buildLoadSql(many(), { append: true })
    const check = sql.indexOf("encode(sha256(convert_to(n.text, 'UTF8')), 'hex') <> n.text_hash")
    expect(check).toBeGreaterThan(sql.indexOf('insert into public.norms'))
    expect(sql).toMatch(/where n\.law_id = v_law and n\.ref = any \(array\[\$c\$§ 242 StGB\$c\$\]::text\[\]\) and encode\(sha256\(convert_to\(n\.text, 'UTF8'\)\), 'hex'\) <> n\.text_hash\) then raise exception/)
  })
  it('vergleicht eine in SQL berechnete Prüfsumme über alle eingefügten Karten mit der des Generators', () => {
    const d = many()
    const sql = buildLoadSql(d, { append: true })
    const sum = cardsChecksum(d.cards)
    expect(sum).toMatch(/^[0-9a-f]{64}$/)
    expect(sql).toContain(`is distinct from '${sum}' then raise exception`)
    expect(sql.match(/v_ids := v_ids \|\| v_card;/g)).toHaveLength(40)
    expect(sql.indexOf(`'${sum}'`)).toBeGreaterThan(sql.lastIndexOf('insert into public.card_norms'))
    expect(sql).toContain('from unnest(v_ids) with ordinality')
    expect(sql).toContain('collate "C"')
    expect(sql).not.toMatch(/\bdelete\b|\btruncate\b|\bdrop\s|\balter\s|\bupdate\b/i)
  })
  it('cardsChecksum hängt von Inhalt, Reihenfolge und Normliste ab, nicht von der Reihenfolge der Normen einer Karte', () => {
    const a = many().cards
    const base = cardsChecksum(a)
    const changed = structuredClone(a)
    changed[3].back += ' '
    expect(cardsChecksum(changed)).not.toBe(base)
    expect(cardsChecksum([a[1], a[0], ...a.slice(2)])).not.toBe(base)
    const withNorm = structuredClone(a)
    withNorm[0].norms = ['§ 242 StGB', '§ 243 StGB']
    const reversed = structuredClone(withNorm)
    reversed[0].norms = ['§ 243 StGB', '§ 242 StGB']
    expect(cardsChecksum(withNorm)).not.toBe(base)
    expect(cardsChecksum(reversed)).toBe(cardsChecksum(withNorm))
  })
  it('lehnt beim Anhängen nicht normalisierte Normtexte und Steuerzeichen in Karten ab', () => {
    const d = many()
    d.norms[0].text = TEXT + '  '
    expect(() => buildLoadSql(d, { append: true })).toThrow(/normalisiert/)
    const e = many()
    e.cards[0].back = 'a\u001fb'
    expect(() => buildLoadSql(e, { append: true })).toThrow(/Steuerzeichen/)
  })
})

describe('Anhängen in Teilen (buildAppendBatches)', () => {
  const longText = (i) => `${TEXT} Absatz ${i}. ` + 'Weiterer amtlicher Text. '.repeat(40).trim()
  const big = () => {
    const d = make({ n: 60, falls: 18 })
    d.norms = Array.from({ length: 12 }, (_, i) => norm(`§ ${i + 1} StGB`, longText(i)))
    d.cards.forEach((c, i) => {
      c.norms = [`§ ${(i % 12) + 1} StGB`, `§ ${((i + 5) % 12) + 1} StGB`]
      c.back = `Antwort ${i} ` + 'mit etwas mehr Text. '.repeat(10)
    })
    return d
  }
  const MAX = 4000
  it('erst Normteile, dann Kartenteile; jeder Teil ein eigener atomarer Block unter der Grenze', () => {
    const batches = buildAppendBatches(big(), { maxBytes: MAX })
    expect(batches.length).toBeGreaterThan(3)
    const kinds = batches.map((b) => b.kind)
    expect(kinds.indexOf('cards')).toBeGreaterThan(0)
    expect(kinds.slice(kinds.indexOf('cards')).every((k) => k === 'cards')).toBe(true)
    for (const b of batches) {
      expect(Buffer.byteLength(b.sql, 'utf8')).toBeLessThanOrEqual(MAX)
      expect(b.sql).toMatch(/^do \$load\d*\$\n/)
      expect(b.sql).not.toMatch(/\bdelete\b|\btruncate\b|\bdrop\s|\balter\s|\bupdate\b/i)
    }
  })
  it('Normteile: nur Normen, on conflict do nothing, M5 und sha256-Prüfung', () => {
    const d = big()
    const batches = buildAppendBatches(d, { maxBytes: MAX }).filter((b) => b.kind === 'norms')
    expect(batches.flatMap((b) => b.refs)).toEqual(d.norms.map((n) => n.ref))
    for (const b of batches) {
      expect(b.sql).not.toContain('insert into public.cards')
      expect(b.sql).toContain('on conflict (law_id, ref) do nothing;')
      expect(b.sql).toMatch(/n\.text_hash <> v\.h or n\.source <> v\.s\) then raise exception/)
      expect(b.sql).toContain("encode(sha256(convert_to(n.text, 'UTF8')), 'hex') <> n.text_hash")
    }
  })
  it('Kartenteile: jede Karte genau einmal in Reihenfolge, Normprüfung, eigene Doppel-Sperre und eigene Prüfsumme', () => {
    const d = big()
    const batches = buildAppendBatches(d, { maxBytes: MAX }).filter((b) => b.kind === 'cards')
    expect(batches.flatMap((b) => b.cards.map((c) => c.front))).toEqual(d.cards.map((c) => c.front))
    for (const b of batches) {
      expect(b.sql).not.toContain('insert into public.norms')
      expect(b.sql).toContain('Anhängen abgebrochen: Norm fehlt oder hat anderen Text')
      const needed = [...new Set(b.cards.flatMap((c) => c.norms))]
      for (const r of needed) expect(b.sql).toContain(`(${'$c$'}${r}${'$c$'}, ${'$c$'}${d.norms.find((n) => n.ref === r).text_hash}${'$c$'})`)
      expect(b.sql).toContain(`is distinct from '${cardsChecksum(b.cards)}' then raise exception`)
      expect(b.sql).toMatch(/if exists \(select 1 from public\.cards where law_id = v_law and front = any \(array\[/)
      for (const c of d.cards) {
        expect(b.sql.includes(`$c$${c.front}$c$`)).toBe(b.cards.includes(c))
      }
      expect(b.sql.indexOf('Karte existiert bereits')).toBeLessThan(b.sql.indexOf('insert into public.cards'))
    }
  })
  it('eine Norm über der Grenze bekommt einen eigenen Teil', () => {
    const d = big()
    d.norms[3] = norm('§ 4 StGB', longText(3) + ' Langer Zusatz.'.repeat(400))
    const batches = buildAppendBatches(d, { maxBytes: MAX })
    const own = batches.find((b) => b.kind === 'norms' && b.refs.includes('§ 4 StGB'))
    expect(own.refs).toEqual(['§ 4 StGB'])
    expect(Buffer.byteLength(own.sql, 'utf8')).toBeGreaterThan(MAX)
  })
  it('wirft bei ungültigen Eingaben wie das ungeteilte Anhängen', () => {
    const d = big()
    d.cards[0].back = 'a\u001fb'
    expect(() => buildAppendBatches(d, { maxBytes: MAX })).toThrow(/Steuerzeichen/)
  })
})
