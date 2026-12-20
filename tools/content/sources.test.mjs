// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { zipSync, strToU8 } from 'fflate'
import {
  fetchWithRetry,
  parseGiiXml,
  parseBayernHtml,
  parseEurLexArticle,
  latestConsolidatedCelex,
  fetchNorm,
  lawFileName,
  SOURCES,
} from './sources.mjs'
import { hashNormText } from './norm-text.mjs'

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
const giiXml = fixture('gii-btmg-excerpt.xml')
const bayernHtml = fixture('bayern-pag-13.html')
const eurLexHtml = fixture('eurlex-2019-947-art4.html')
const consolidatedHtml = fixture('eurlex-2019-947-consolidated.html')

const sparqlJson = (...values) => ({
  head: { vars: ['celex'] },
  results: { bindings: values.map((value) => ({ celex: { type: 'literal', value } })) },
})

const noSleep = { sleep: async () => {} }

describe('parseGiiXml', () => {
  const norms = parseGiiXml(giiXml)

  it('liefert § 29 mit dem Volltext', () => {
    const text = norms.get('§ 29')
    expect(text).toContain('Mit Freiheitsstrafe bis zu fünf Jahren')
    expect(text).toContain('(2) In den Fällen des Absatzes 1')
  })

  it('trennt Absätze und Listenpunkte durch Leerzeichen', () => {
    expect(norms.get('§ 29')).toContain('wer 1. Betäubungsmittel unerlaubt anbaut')
    expect(norms.get('§ 1')).toMatch(/aufgeführten Stoffe und Zubereitungen\. \(2\) Die Bundesregierung/)
  })

  it('übernimmt keine Fußnoten', () => {
    expect(norms.get('§ 29')).not.toContain('BVerfGE')
  })

  it('überspringt Normen ohne § bzw. Art. in <enbez>', () => {
    expect([...norms.keys()]).toEqual(['§ 1', '§ 29'])
  })
})

describe('parseBayernHtml', () => {
  const text = parseBayernHtml(bayernHtml)

  it('liefert den Artikeltext', () => {
    expect(text).toContain('Identität')
    expect(text).toMatch(/^\(1\) Die Polizei kann die Identität einer Person feststellen 1\. zur Abwehr a\) einer Gefahr/)
    expect(text).toContain('(3) Die Polizei kann verlangen')
  })

  it('enthält keine Navigation, keine Überschrift und keine Satznummern', () => {
    expect(text).not.toContain('Inhaltsverzeichnis')
    expect(text).not.toContain('Impressum')
    expect(text).not.toContain('Art. 13 Identitätsfeststellung')
    expect(text).toContain('(2) Die Polizei kann zur Feststellung der Identität')
  })
})

describe('parseEurLexArticle', () => {
  it('liefert Art. 4 bis vor Art. 5', () => {
    const text = parseEurLexArticle(eurLexHtml, 4)
    expect(text.startsWith('Artikel 4 Die UAS-Betriebskategorie „offen“ (1) Die Betriebskategorie')).toBe(true)
    expect(text).toContain('a) Das UAS fällt unter eine der')
    expect(text).toContain('in drei Unterkategorien eingeteilt.')
    expect(text).not.toContain('Artikel 5')
  })

  it('wirft bei unbekanntem Artikel', () => {
    expect(() => parseEurLexArticle(eurLexHtml, 40)).toThrow(/Artikel 40/)
  })

  describe('konsolidierte Fassung', () => {
    it('liefert Art. 4 (Überschriften title-article-norm)', () => {
      const text = parseEurLexArticle(consolidatedHtml, 4)
      expect(text.startsWith('Artikel 4 Die UAS-Betriebskategorie „offen“ (1) Die Betriebskategorie')).toBe(true)
      expect(text).toContain('a) Das UAS fällt unter eine der')
      expect(text).not.toContain('Artikel 5')
    })

    it('entfernt Änderungsmarker (▼M4, ►M2 ◄) und Fußnotenverweise', () => {
      const text = parseEurLexArticle(consolidatedHtml, 22)
      expect(text).toContain('für einen Übergangszeitraum gestattet, der am 31. Dezember 2023 endet, sofern a)')
      expect(text).toContain('Delegierten Verordnung (EU) 2019/945 der Kommission nicht genügen')
      expect(text).not.toMatch(/[▼►◄]/)
      expect(text).not.toMatch(/\bM\d\b/)
      const art23 = parseEurLexArticle(consolidatedHtml, 23)
      expect(art23).toContain('Sie gilt ab dem 31. Dezember 2020. (2) Artikel 5 Absatz 5 gilt ab dem 1. Januar 2024.')
      expect(art23).not.toMatch(/[▼►◄]/)
    })

    it('lässt den letzten Artikel vor Schlussformel und Anhang enden', () => {
      const text = parseEurLexArticle(consolidatedHtml, 23)
      expect(text.startsWith('Artikel 23 (1) Diese Verordnung tritt am zwanzigsten Tag')).toBe(true)
      expect(text.endsWith('(5) Artikel 15 Absatz 3 gilt ab dem 1. Januar 2022.')).toBe(true)
      expect(text).not.toContain('in allen ihren Teilen verbindlich')
      expect(text).not.toContain('ANHANG')
      expect(text.length).toBeLessThan(2000)
    })
  })
})

describe('latestConsolidatedCelex', () => {
  it('wählt die jüngste konsolidierte Fassung', () => {
    const json = sparqlJson('02019R0947-20220404', '02019R0947-20250501', '02019R0947-20210805')
    expect(latestConsolidatedCelex(json, '02019R0947')).toBe('02019R0947-20250501')
  })

  it('ignoriert fremde und unpassende CELEX-Nummern', () => {
    const json = sparqlJson('02019R0947-20210805', '02019R0947-29991231X', '02019R09470-20300101')
    expect(latestConsolidatedCelex(json, '02019R0947')).toBe('02019R0947-20210805')
  })

  it('wirft, wenn keine konsolidierte Fassung gefunden wird', () => {
    expect(() => latestConsolidatedCelex(sparqlJson(), '02019R0947')).toThrow(/02019R0947/)
  })
})

describe('fetchWithRetry', () => {
  it('wiederholt nach Netzwerkfehlern und liefert dann die Antwort', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }))
    const res = await fetchWithRetry('https://example.test/x', { fetch, ...noSleep })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('ok')
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(fetch.mock.calls[0][1].headers['User-Agent']).toBe('Mozilla/5.0')
  })

  it('wiederholt bei 5xx', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }))
    const res = await fetchWithRetry('https://example.test/x', { fetch, ...noSleep })
    expect(res.status).toBe(200)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('wartet 1 s, 2 s, 4 s, 8 s zwischen den Versuchen und wirft nach dem letzten', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('fetch failed'))
    const sleep = vi.fn(async () => {})
    await expect(fetchWithRetry('https://example.test/x', { fetch, sleep })).rejects.toThrow(
      /5 Versuche/,
    )
    expect(fetch).toHaveBeenCalledTimes(5)
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([1000, 2000, 4000, 8000])
  })

  it('wirft bei immer werfendem fetch und tries: 2', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('fetch failed'))
    await expect(
      fetchWithRetry('https://example.test/x', { tries: 2, fetch, ...noSleep }),
    ).rejects.toThrow()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('wiederholt 4xx nicht', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('nope', { status: 404 }))
    const res = await fetchWithRetry('https://example.test/x', { fetch, ...noSleep })
    expect(res.status).toBe(404)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('fetchNorm', () => {
  const giiZip = zipSync({ 'BJNR106810981.xml': strToU8(giiXml) })

  it('holt eine GII-Norm und lädt das ZIP pro Lauf nur einmal', async () => {
    const fetch = vi.fn(async () => new Response(giiZip, { status: 200 }))
    const cache = new Map()
    const a = await fetchNorm({ law: 'BtMG', ref: '§ 29 BtMG' }, { fetch, cache, ...noSleep })
    const b = await fetchNorm({ law: 'BtMG', ref: '§ 1 BtMG' }, { fetch, cache, ...noSleep })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][0]).toBe('https://www.gesetze-im-internet.de/btmg_1981/xml.zip')
    expect(a.ref).toBe('§ 29 BtMG')
    expect(a.source_url).toBe('https://www.gesetze-im-internet.de/btmg_1981/xml.zip')
    expect(a.text).toContain('Mit Freiheitsstrafe bis zu fünf Jahren')
    expect(a.text_hash).toBe(hashNormText(a.text))
    expect(b.text).toContain('Betäubungsmittel im Sinne dieses Gesetzes')
  })

  it('wirft, wenn die Norm im Gesetz fehlt', async () => {
    const fetch = vi.fn(async () => new Response(giiZip, { status: 200 }))
    await expect(
      fetchNorm({ law: 'BtMG', ref: '§ 999 BtMG' }, { fetch, cache: new Map(), ...noSleep }),
    ).rejects.toThrow(/§ 999/)
  })

  it('holt einen bayerischen Artikel über die Dokument-URL', async () => {
    const fetch = vi.fn(async () => new Response(bayernHtml, { status: 200 }))
    const n = await fetchNorm({ law: 'PAG', ref: 'Art. 13 PAG' }, { fetch, cache: new Map(), ...noSleep })
    expect(fetch.mock.calls[0][0]).toBe('https://www.gesetze-bayern.de/Content/Document/BayPAG-13')
    expect(n.source_url).toBe('https://www.gesetze-bayern.de/Content/Document/BayPAG-13')
    expect(n.text).toContain('Identität')
  })

  it('nutzt für BayVersG die Dokumentkennung BayVersG08', async () => {
    const fetch = vi.fn(async () => new Response(bayernHtml, { status: 200 }))
    await fetchNorm({ law: 'BayVersG', ref: 'Art. 15 BayVersG' }, { fetch, cache: new Map(), ...noSleep })
    expect(fetch.mock.calls[0][0]).toBe('https://www.gesetze-bayern.de/Content/Document/BayVersG08-15')
  })

  it('holt die jüngste konsolidierte EU-Fassung über SPARQL und Cellar', async () => {
    const urls = []
    const fetch = vi.fn(async (url) => {
      urls.push(url)
      if (url.startsWith('https://publications.europa.eu/webapi/rdf/sparql')) {
        return Response.json(sparqlJson('02019R0947-20250501', '02019R0947-20220404'))
      }
      if (url === 'https://publications.europa.eu/resource/celex/02019R0947-20250501') {
        return new Response(null, {
          status: 303,
          headers: { location: 'http://publications.europa.eu/resource/cellar/abc.0004.02/DOC_1' },
        })
      }
      if (url === 'https://publications.europa.eu/resource/cellar/abc.0004.02/DOC_1') {
        return new Response(consolidatedHtml, { status: 200 })
      }
      return new Response('', { status: 404 })
    })
    const cache = new Map()
    const n = await fetchNorm({ law: 'EU 2019/947', ref: 'Art. 22 VO (EU) 2019/947' }, { fetch, cache, ...noSleep })
    await fetchNorm({ law: 'EU 2019/947', ref: 'Art. 4 VO (EU) 2019/947' }, { fetch, cache, ...noSleep })
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(decodeURIComponent(urls[0])).toContain('02019R0947')
    expect(fetch.mock.calls[1][1].headers['Accept-Language']).toBe('deu')
    expect(n.source_url).toBe(
      'https://eur-lex.europa.eu/legal-content/DE/TXT/HTML/?uri=CELEX:02019R0947-20250501',
    )
    expect(n.text).toContain('der am 31. Dezember 2023 endet')
  })

  it('wirft bei HTTP ≠ 200', async () => {
    const fetch = vi.fn(async () => new Response('x', { status: 404 }))
    await expect(
      fetchNorm({ law: 'PAG', ref: 'Art. 13 PAG' }, { fetch, cache: new Map(), ...noSleep }),
    ).rejects.toThrow(/404/)
  })

  it('wirft bei Text unter 40 Zeichen (z. B. aufgehobener Artikel)', async () => {
    const html =
      '<div class="cont"><div class="paraheading"><div class="absatz paranr">Art. 1</div>' +
      '<span class="paratitel"> (aufgehoben)</span></div></div>'
    const fetch = vi.fn(async () => new Response(html, { status: 200 }))
    await expect(
      fetchNorm({ law: 'PAG', ref: 'Art. 1 PAG' }, { fetch, cache: new Map(), ...noSleep }),
    ).rejects.toThrow(/40 Zeichen/)
  })

  it('wirft bei unbekanntem Gesetz oder unlesbarer Fundstelle', async () => {
    await expect(fetchNorm({ law: 'XYZ', ref: '§ 1 XYZ' }, { fetch: vi.fn() })).rejects.toThrow(/XYZ/)
    await expect(fetchNorm({ law: 'StGB', ref: 'Anlage 1' }, { fetch: vi.fn() })).rejects.toThrow(
      /Anlage 1/,
    )
  })
})

describe('lawFileName', () => {
  it('bildet den Dateinamen aus dem short_name', () => {
    expect(lawFileName('StGB')).toBe('stgb')
    expect(lawFileName('FreizügG/EU')).toBe('freizuegg-eu')
    expect(lawFileName('EU 2019/947')).toBe('eu-2019-947')
  })
})
