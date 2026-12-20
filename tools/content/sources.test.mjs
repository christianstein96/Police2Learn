// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { zipSync, strToU8 } from 'fflate'
import {
  fetchWithRetry,
  parseGiiXml,
  parseBayernHtml,
  parseEurLexArticle,
  fetchNorm,
  lawFileName,
  SOURCES,
} from './sources.mjs'
import { hashNormText } from './norm-text.mjs'

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
const giiXml = fixture('gii-btmg-excerpt.xml')
const bayernHtml = fixture('bayern-pag-13.html')
const eurLexHtml = fixture('eurlex-2019-947-art4.html')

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

  it('holt einen EU-Artikel von EUR-Lex', async () => {
    const fetch = vi.fn(async () => new Response(eurLexHtml, { status: 200 }))
    const n = await fetchNorm(
      { law: 'EU 2019/947', ref: 'Art. 4 VO (EU) 2019/947' },
      { fetch, cache: new Map(), ...noSleep },
    )
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(n.source_url).toBe(SOURCES['EU 2019/947'].url)
    expect(n.text.startsWith('Artikel 4')).toBe(true)
  })

  it('weicht bei der EUR-Lex-WAF-Challenge (202, leer) auf den Cellar aus', async () => {
    const fetch = vi.fn(async (url) =>
      url.startsWith('https://eur-lex.europa.eu/')
        ? new Response('', { status: 202, headers: { 'x-amzn-waf-action': 'challenge' } })
        : new Response(eurLexHtml, { status: 200 }),
    )
    const n = await fetchNorm(
      { law: 'EU 2019/947', ref: 'Art. 4 VO (EU) 2019/947' },
      { fetch, cache: new Map(), ...noSleep },
    )
    expect(fetch.mock.calls[1][0]).toBe('https://publications.europa.eu/resource/celex/32019R0947')
    expect(n.source_url).toBe(SOURCES['EU 2019/947'].url)
    expect(n.text).toContain('Die UAS-Betriebskategorie „offen“')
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
