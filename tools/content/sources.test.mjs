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
  parseGiiAppendices,
  giiAppendixText,
  bkatSection,
  findKbaDatabaseUrl,
  parseKbaDatabase,
  selectKbaRecord,
  renderKbaRecord,
  fetchNorm,
  lawFileName,
  SOURCES,
  sourceForLaw,
  fetchNormBySource,
  NormMissingError,
  SourceUnreadableError,
} from './sources.mjs'
import { hashNormText } from './norm-text.mjs'

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
const giiXml = fixture('gii-btmg-excerpt.xml')
const bayernHtml = fixture('bayern-pag-13.html')
const eurLexHtml = fixture('eurlex-2019-947-art4.html')
const consolidatedHtml = fixture('eurlex-2019-947-consolidated.html')
const bkatvXml = fixture('gii-bkatv-excerpt.xml')
const fevXml = fixture('gii-fev-anlage13-excerpt.xml')
const kbaText = fixture('kba-btkat-excerpt.txt')
const kbaPage = fixture('kba-btkat-page.html')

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

describe('parseGiiAppendices', () => {
  const appendices = parseGiiAppendices(bkatvXml)

  it('liefert Anlage und Anhänge (mit Tabellennummer) als eigene Schlüssel', () => {
    expect([...appendices.keys()]).toEqual(['Anlage', 'Anhang Tabelle 1', 'Anhang Tabelle 2'])
  })

  it('übernimmt keine Normen mit § und keine Fußnoten', () => {
    expect(appendices.has('§ 1')).toBe(false)
    expect(giiAppendixText(appendices.get('Anlage'))).not.toContain('aufgeboben')
  })

  it('erkennt „Anlage 13“ der FeV', () => {
    expect([...parseGiiAppendices(fevXml).keys()]).toEqual(['Anlage 13'])
  })
})

describe('giiAppendixText', () => {
  it('trennt Tabellenzellen mit „ | “ und Zeilen mit „ ‖ “, ohne leere Zellen', () => {
    const text = giiAppendixText(parseGiiAppendices(bkatvXml).get('Anhang Tabelle 1'))
    expect(text).toContain('11.3.4 | 21 – 25 | 115 | 100 | – | – ‖ 11.3.5 | 26 – 30 | 180 | 150')
    expect(text).toContain('11.3.6 | 31 – 40 | 260 | 200 | 1 Monat | –')
    expect(text).toContain('Fahrverbote in Monaten bei Begehung')
  })

  it('behält Text außerhalb von Tabellen', () => {
    const text = giiAppendixText(parseGiiAppendices(fevXml).get('Anlage 13'))
    expect(text).toContain('1. mit drei Punkten folgende Straftaten')
    expect(text).toContain('2.2.3 | Zulässige Höchstgeschwindigkeit überschritten | 9.1 bis 9.3')
    expect(text).toContain('1.1 | Fahrlässige Tötung | § 222 StGB ‖ 1.2 | Fahrlässige Körperverletzung')
  })
})

describe('bkatSection', () => {
  const anlage = parseGiiAppendices(bkatvXml).get('Anlage')

  it('liefert alle Zeilen einer laufenden Nummer mit Abschnitt, Spaltenköpfen und Zwischenüberschriften', () => {
    const text = bkatSection(anlage, '246')
    expect(text).toMatch(/^Abschnitt II Vorsätzlich begangene Ordnungswidrigkeiten ‖ Lfd\. Nr\. \| Tatbestand \| StVO \| Regelsatz/)
    expect(text).toContain('‖ Sonstige Pflichten von Fahrzeugführenden ‖ 246 | Elektronisches Gerät rechtswidrig benutzt')
    expect(text).toContain('246.1 | beim Führen eines Fahrzeugs | 100 €')
    expect(text).toContain('246.4 | beim Radfahren')
    expect(text).not.toContain('247')
  })

  it('trennt Nummer 1 von Nummer 11', () => {
    const one = bkatSection(anlage, '1')
    expect(one).toMatch(/^Abschnitt I Fahrlässig begangene Ordnungswidrigkeiten ‖ /)
    expect(one).toContain('Grundregeln ‖ 1 | Durch Außer-Acht-Lassen')
    expect(one).toContain('1.4 | einen Anderen geschädigt')
    expect(one).not.toContain('11.1')
    expect(bkatSection(anlage, '11')).toContain('11.3 | anderen als den in Nummer 11.1 oder 11.2 genannten Kraftfahrzeugen | Tabelle 1 Buchstabe c')
  })

  it('behält Fortsetzungszeilen ohne Nummer (nicht fett) und lässt Zwischenüberschriften (fett) weg', () => {
    const text = bkatSection(anlage, '52')
    expect(text).toContain('52 | Unzulässig geparkt (§ 12 Absatz 2 StVO) in den Fällen, in denen das Halten verboten ist |')
    expect(text).toMatch(/Spalte 3 Nummer 2, \| 25 € ‖ lfd\. Nr\. 8 \(Zeichen 215\) Spalte 3 Nummer 3,[^‖]*§ 49 Absatz 3 Nummer 4 ‖ 52\.1 \| – mit Behinderung/)
    expect(text).not.toContain('Halten und Parken')
  })

  it('wirft bei unbekannter Nummer', () => {
    expect(() => bkatSection(anlage, '999')).toThrow(/999/)
  })
})

describe('KBA-Tatbestandskatalog', () => {
  it('findet die Datenbank-Textdatei auf der KBA-Seite', () => {
    expect(findKbaDatabaseUrl(kbaPage, 'https://www.kba.de/DE/Themen/ZentraleRegister/FAER/BT_KAT_OWI/btkat_node.html')).toBe(
      'https://www.kba.de/DE/Themen/ZentraleRegister/FAER/BT_KAT_OWI/bet_datenbank_08102026_txt.txt?__blob=publicationFile&v=9',
    )
    expect(() => findKbaDatabaseUrl('<html></html>', 'https://www.kba.de/')).toThrow(/Datenbank/)
  })

  const records = parseKbaDatabase(kbaText)

  it('liest alle Zeilen mit 30 Feldern', () => {
    expect(records).toHaveLength(26)
    expect(records[0].tbnr).toMatch(/^\d{6}$/)
    expect(() => parseKbaDatabase('123456^zu wenig')).toThrow(/Felder/)
  })

  it('wählt die am Stichtag gültige Fassung', () => {
    expect(selectKbaRecord(records, '123624', '2026-12-21').euro).toBe('100')
    expect(selectKbaRecord(records, '123624', '2016-01-01').euro).toBe('60')
    expect(() => selectKbaRecord(records, '999999', '2026-12-21')).toThrow(/999999/)
  })

  it('gibt eine Katalogzeile mit Regelsatz, Punkten und Fahrverbot aus', () => {
    const text = renderKbaRecord(selectKbaRecord(records, '123625', '2026-12-21'))
    expect(text).toMatch(/^TBNR 123625 \(gültig ab 2021-07-28\): Sie benutzten als Führer des Kraftfahrzeuges ein elektronisches Gerät/)
    expect(text).toContain('Rechtsgrundlagen: § 23 Abs. 1a, § 1 Abs. 2, § 49 StVO; § 24 Abs. 1, 3 Nr. 5, § 25 StVG; 246.2 BKat; § 4 Abs. 1 BKatV; § 19 OWiG.')
    expect(text).toContain('FaP-Kategorie: A. Punkte: 2. Regelsatz: 150,00 €. Fahrverbot: 1 Monat.')
  })

  it('gibt zusätzlich den Drucktext (Felder 23–29) aus, z. B. mit dem Geschwindigkeitsbereich', () => {
    const text = renderKbaRecord(selectKbaRecord(records, '104600', '2026-12-21'))
    expect(text).toContain('Drucktext: Sie hielten bei einer Geschwindigkeit von *)... km/h (81 - 100 km/h)')
    expect(text).toContain('des halben Tachowertes. Toleranzen sind zu Ihren Gunsten berücksichtigt.')
    expect(text.indexOf('Drucktext:')).toBeGreaterThan(text.indexOf('Fahrverbot: keins.'))
  })

  it('gibt Tabelle mit unveränderten Tabellenwerten und Fahrzeugart aus; ohne Kategorie und Fahrverbot', () => {
    const speed = renderKbaRecord(selectKbaRecord(records, '103762', '2026-12-21'))
    expect(speed).toContain('Fahrzeugart: (andere Kfz). Tabelle 703010 (Tabellenwerte 000021; 000025).')
    expect(speed).toContain('11.3.4 BKat. FaP-Kategorie: A. Punkte: 1. Regelsatz: 115,00 €. Fahrverbot: keins.')
    const top = renderKbaRecord(selectKbaRecord(records, '103768', '2026-12-21'))
    expect(top).toContain('Tabelle 703010 (Tabellenwerte 000071; 999999).')
    expect(top).toContain('Fahrverbot: 3 Monate.')
    const gurt = renderKbaRecord(selectKbaRecord(records, '121172', '2026-12-21'))
    expect(gurt).toContain('FaP-Kategorie: keine. Punkte: 0. Regelsatz: 30,00 €. Fahrverbot: keins.')
    expect(gurt).not.toContain('Tabelle')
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
    const html = bayernHtml.replace('<div class="absatz paranr">Art. 13</div>', '<div class="absatz paranr">Art. 15</div>')
    const fetch = vi.fn(async () => new Response(html, { status: 200 }))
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

  it('wirft bei EU-Artikel mit Buchstabenzusatz, statt den Artikel ohne Zusatz zu liefern', async () => {
    const fetch = vi.fn(async (url) =>
      url.includes('sparql')
        ? new Response(JSON.stringify({ results: { bindings: [{ celex: { value: '02019R0947-20250501' } }] } }), {
            status: 200,
          })
        : new Response(consolidatedHtml, { status: 200 }),
    )
    await expect(
      fetchNorm({ law: 'EU 2019/947', ref: 'Art. 4a VO (EU) 2019/947' }, { fetch, cache: new Map(), ...noSleep }),
    ).rejects.toThrow(/Artikel 4a nicht gefunden/)
  })

  it('holt Abschnitte der BKatV-Anlage, Anhang-Tabellen und Anlage 13 FeV', async () => {
    const bkatvZip = zipSync({ 'BJNR049800013.xml': strToU8(bkatvXml) })
    const fevZip = zipSync({ 'BJNR198000010.xml': strToU8(fevXml) })
    const fetch = vi.fn(async (url) =>
      new Response(url.includes('fev_2010') ? fevZip : bkatvZip, { status: 200 }),
    )
    const cache = new Map()
    const nr = await fetchNorm({ law: 'BKatV', ref: 'Anlage BKatV Nr. 246' }, { fetch, cache, ...noSleep })
    const tab = await fetchNorm({ law: 'BKatV', ref: 'Anhang BKatV Tabelle 1' }, { fetch, cache, ...noSleep })
    const fev = await fetchNorm({ law: 'FeV', ref: 'Anlage 13 FeV' }, { fetch, cache, ...noSleep })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(nr.source_url).toBe('https://www.gesetze-im-internet.de/bkatv_2013/xml.zip')
    expect(nr.text).toContain('246.1 | beim Führen eines Fahrzeugs | 100 €')
    expect(tab.text).toContain('11.3.4 | 21 – 25 | 115 | 100')
    expect(fev.source_url).toBe('https://www.gesetze-im-internet.de/fev_2010/xml.zip')
    expect(fev.text).toContain('2.2.1 | Kraftfahrzeug geführt mit einer Atemalkoholkonzentration')
    expect(fev.text_hash).toBe(hashNormText(fev.text))
    await expect(
      fetchNorm({ law: 'BKatV', ref: 'Anhang BKatV Tabelle 9' }, { fetch, cache, ...noSleep }),
    ).rejects.toThrow(/Tabelle 9/)
  })

  it('holt eine TBNR aus der aktuellen Datenbank-Datei des KBA', async () => {
    const page = 'https://www.kba.de/DE/Themen/ZentraleRegister/FAER/BT_KAT_OWI/btkat_node.html'
    const db = 'https://www.kba.de/DE/Themen/ZentraleRegister/FAER/BT_KAT_OWI/bet_datenbank_08102026_txt.txt?__blob=publicationFile&v=9'
    const fetch = vi.fn(async (url) => {
      if (url === page) return new Response(kbaPage, { status: 200 })
      if (url === db) return new Response(kbaText, { status: 200 })
      return new Response('', { status: 404 })
    })
    const cache = new Map()
    const a = await fetchNorm({ law: 'TBNR', ref: 'TBNR 123624' }, { fetch, cache, date: '2026-12-21', ...noSleep })
    const b = await fetchNorm({ law: 'TBNR', ref: 'TBNR 121172' }, { fetch, cache, date: '2026-12-21', ...noSleep })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(a.source_url).toBe(db)
    expect(a.text).toContain('Regelsatz: 100,00 €')
    expect(b.text).toContain('Sicherheitsgurt')
    await expect(
      fetchNorm({ law: 'TBNR', ref: '§ 1 TBNR' }, { fetch, cache, ...noSleep }),
    ).rejects.toThrow(/TBNR/)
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
    await expect(
      fetchNorm({ law: 'PAG', ref: 'Art. 1 PAG' }, { fetch, cache: new Map(), ...noSleep }),
    ).rejects.toThrow(NormMissingError)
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

describe('sourceForLaw', () => {
  it('liefert die Quellkennung zu jedem Gesetz', () => {
    expect(sourceForLaw('StGB')).toBe('gii:stgb')
    expect(sourceForLaw('PAG')).toBe('bayern:BayPAG')
    expect(sourceForLaw('BayVersG')).toBe('bayern:BayVersG08')
    expect(sourceForLaw('EU 2019/947')).toBe('eu:02019R0947')
    expect(sourceForLaw('TBNR')).toBe('kba')
    for (const law of Object.keys(SOURCES)) expect(sourceForLaw(law)).toMatch(/^(gii:|bayern:|eu:|kba$)/)
  })

  it('wirft bei unbekanntem Gesetz', () => {
    expect(() => sourceForLaw('XYZ')).toThrow(/XYZ/)
  })
})

describe('fetchNormBySource', () => {
  const zip = (xml) => zipSync({ 'x.xml': strToU8(xml) })
  const respond = (body, status = 200) => vi.fn(async () => new Response(body, { status }))
  const get = (source, ref, fetch, more = {}) =>
    fetchNormBySource({ source, ref }, { fetch, cache: new Map(), ...noSleep, ...more })

  it('liefert für eine GII-Kennung dasselbe wie fetchNorm', async () => {
    const stgb = '<dokumente><norm><metadaten><enbez>§ 242</enbez></metadaten><textdaten><text><Content><P>' +
      '(1) Wer eine fremde bewegliche Sache einem anderen in der Absicht wegnimmt, wird bestraft.' +
      '</P></Content></text></textdaten></norm></dokumente>'
    const bySource = await get('gii:stgb', '§ 242 StGB', respond(zip(stgb)))
    const byLaw = await fetchNorm({ law: 'StGB', ref: '§ 242 StGB' }, { fetch: respond(zip(stgb)), cache: new Map(), ...noSleep })
    expect(bySource).toEqual(byLaw)
    expect(bySource.source_url).toBe('https://www.gesetze-im-internet.de/stgb/xml.zip')
    expect(bySource.text).toContain('fremde bewegliche Sache')
  })

  it('wirft bei unbekannter Kennung, ohne abzurufen', async () => {
    const fetch = vi.fn()
    for (const source of ['ftp:x', 'gii', 'gii:', 'bayern:', 'eu:', 'kba:x', '']) {
      await expect(get(source, '§ 1 X', fetch)).rejects.toThrow(/Quelle/)
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  describe('NormMissingError: Dokument lesbar, Norm fehlt', () => {
    it('GII: angefragter § fehlt', async () => {
      await expect(get('gii:btmg_1981', '§ 999 BtMG', respond(zip(giiXml)))).rejects.toThrow(NormMissingError)
    })

    it('GII: § ist nur noch „(weggefallen)“', async () => {
      const xml = giiXml.replace(
        '</dokumente>',
        '<norm><metadaten><enbez>§ 30</enbez></metadaten><textdaten><text><Content><P>(weggefallen)</P></Content></text></textdaten></norm></dokumente>',
      )
      expect(xml).not.toBe(giiXml)
      await expect(get('gii:btmg_1981', '§ 30 BtMG', respond(zip(xml)))).rejects.toThrow(NormMissingError)
    })

    it('GII: Anlage, Anhang-Tabelle oder laufende Nummer fehlt', async () => {
      for (const ref of ['Anlage 7 BKatV', 'Anhang BKatV Tabelle 9', 'Anlage BKatV Nr. 999']) {
        await expect(get('gii:bkatv_2013', ref, respond(zip(bkatvXml)))).rejects.toThrow(NormMissingError)
      }
    })

    it('EUR-Lex: Artikel fehlt, andere Artikel sind da', async () => {
      const fetch = vi.fn(async (url) =>
        url.includes('sparql')
          ? Response.json(sparqlJson('02019R0947-20250501'))
          : new Response(consolidatedHtml, { status: 200 }),
      )
      await expect(get('eu:02019R0947', 'Art. 99 VO', fetch)).rejects.toThrow(NormMissingError)
    })

    it('KBA: keine am Stichtag gültige Fassung', async () => {
      const fetch = vi.fn(async (url) => new Response(url.includes('bet_datenbank') ? kbaText : kbaPage, { status: 200 }))
      await expect(get('kba', 'TBNR 999999', fetch, { date: '2026-12-21' })).rejects.toThrow(NormMissingError)
    })
  })

  describe('SourceUnreadableError: Quelle nicht auswertbar', () => {
    it('GII: leeres oder kaputtes XML im ZIP', async () => {
      for (const xml of ['', '<dokumente><norm><metadaten><enbez>§ 29</enb']) {
        await expect(get('gii:btmg_1981', '§ 29 BtMG', respond(zip(xml)))).rejects.toThrow(SourceUnreadableError)
      }
    })

    it('GII: kein ZIP', async () => {
      await expect(get('gii:btmg_1981', '§ 29 BtMG', respond('<html>Wartung</html>'))).rejects.toThrow(SourceUnreadableError)
    })

    it('GII-Anlage: keine laufende Nummer lesbar', async () => {
      const xml = '<dokumente><norm><metadaten><enbez>Anlage</enbez></metadaten><textdaten><text><Content><P>leer</P></Content></text></textdaten></norm></dokumente>'
      await expect(get('gii:bkatv_2013', 'Anlage BKatV Nr. 246', respond(zip(xml)))).rejects.toThrow(SourceUnreadableError)
    })

    it('Bayern: Überschrift zeigt einen anderen Artikel', async () => {
      const html = bayernHtml.replace('<div class="absatz paranr">Art. 13</div>', '<div class="absatz paranr">Art. 14</div>')
      expect(html).not.toBe(bayernHtml)
      await expect(get('bayern:BayPAG', 'Art. 13 PAG', respond(html))).rejects.toThrow(SourceUnreadableError)
      await expect(get('bayern:BayPAG', 'Art. 1 PAG', respond(bayernHtml))).rejects.toThrow(SourceUnreadableError)
    })

    it('Bayern: Seite ohne Dokument-Body oder ohne Überschrift', async () => {
      for (const html of ['<html>Wartung</html>', '<div class="cont"><p>Bitte später erneut versuchen, die Seite wird gewartet.</p></div>']) {
        await expect(get('bayern:BayPAG', 'Art. 13 PAG', respond(html))).rejects.toThrow(SourceUnreadableError)
      }
    })

    it('HTTP 404', async () => {
      await expect(get('bayern:BayPAG', 'Art. 13 PAG', respond('x', 404))).rejects.toThrow(SourceUnreadableError)
      await expect(get('gii:stgb', '§ 242 StGB', respond('x', 404))).rejects.toThrow(SourceUnreadableError)
    })

    it('EUR-Lex: Seite ohne Artikel oder keine konsolidierte Fassung', async () => {
      const challenge = vi.fn(async (url) =>
        url.includes('sparql') ? Response.json(sparqlJson('02019R0947-20250501')) : new Response('<html></html>', { status: 200 }),
      )
      await expect(get('eu:02019R0947', 'Art. 4 VO', challenge)).rejects.toThrow(SourceUnreadableError)
      await expect(get('eu:02019R0947', 'Art. 4 VO', respond(JSON.stringify(sparqlJson())))).rejects.toThrow(SourceUnreadableError)
      await expect(get('eu:02019R0947', 'Art. 4 VO', respond('<html>'))).rejects.toThrow(SourceUnreadableError)
    })

    it('KBA: Seite ohne Link oder unlesbare Datei', async () => {
      await expect(get('kba', 'TBNR 123624', respond('<html></html>'))).rejects.toThrow(SourceUnreadableError)
      for (const db of ['', '<html>Wartung</html>']) {
        const fetch = vi.fn(async (url) => new Response(url.includes('bet_datenbank') ? db : kbaPage, { status: 200 }))
        await expect(get('kba', 'TBNR 123624', fetch)).rejects.toThrow(SourceUnreadableError)
      }
    })
  })

  it('wirft SourceUnreadableError, wenn auch der letzte Versuch 5xx liefert', async () => {
    const fetch = respond('busy', 503)
    const error = await get('gii:stgb', '§ 242 StGB', fetch, { tries: 2 }).catch((e) => e)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(error).toBeInstanceOf(SourceUnreadableError)
    expect(error.message).toMatch(/HTTP 503/)
  })

  it('lässt Netzfehler als bisherige Fehler durch', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('fetch failed'))
    const error = await get('gii:stgb', '§ 242 StGB', fetch, { tries: 1 }).catch((e) => e)
    expect(error).not.toBeInstanceOf(SourceUnreadableError)
    expect(error).not.toBeInstanceOf(NormMissingError)
    expect(error.message).toMatch(/fehlgeschlagen/)
  })
})
