// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildLoadBlock, buildLoadSql, validateLawFile } from './cards.mjs'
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
