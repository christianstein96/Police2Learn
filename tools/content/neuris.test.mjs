// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { zipSync, strToU8 } from 'fflate'
import {
  NEURIS_LAWS,
  NEURIS_BASE,
  fetchNormFromNeuris,
  neurisArticleText,
  aknToGiiLike,
} from '../../supabase/functions/_shared/norms/neuris.mjs'
import { fetchNormBySource, NormMissingError, SourceUnreadableError } from '../../supabase/functions/_shared/norms/sources.mjs'

// Kurze Ausschnitte: § 1 BKatV, Bußgeldkatalog Nr. 52 und 246, Anhang „Tabelle 2“ (Nr. 12.6) –
// dieselben Stellen wie im GII-Ausschnitt gii-bkatv-excerpt.xml.
const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
const mainXml = fixture('neuris-bkatv-excerpt.xml')
const anlage1Xml = fixture('neuris-bkatv-anlage-rt1-excerpt.xml')
const anlage3Xml = fixture('neuris-bkatv-anlage-rt3-excerpt.xml')
const giiZip = zipSync({ 'BJNR049800013.xml': strToU8(fixture('gii-bkatv-excerpt.xml')) })

const DATE = '2026-12-26'
const WORK = 'eli/bund/bgbl-1/2013/s498'
const EXPR = `${WORK}/2026-08-12/1/deu`
const MANIF = `/v1/legislation/${EXPR}/2026-12-09`
const searchJson = (items) => ({
  '@type': 'hydra:Collection',
  totalItems: items.length,
  member: items.map((item) => ({ '@type': 'SearchResult', item })),
})
const bkatvItem = {
  legislationIdentifier: EXPR,
  abbreviation: 'BKatV',
  exampleOfWork: { legislationIdentifier: WORK },
  encoding: [
    { contentUrl: `${MANIF}/regelungstext-1.html` },
    { contentUrl: `${MANIF}/regelungstext-1.xml` },
    { contentUrl: `${MANIF}.zip` },
  ],
}

/** Gefälschtes NeuRIS: Suche, Regelungstext und Anlagen; einzelne Antworten lassen sich ersetzen. */
function neuris(overrides = {}) {
  const routes = {
    [`${NEURIS_BASE}/v1/legislation?eli=${encodeURIComponent(WORK)}&mostRelevantOn=${DATE}`]: () =>
      JSON.stringify(searchJson([bkatvItem])),
    [`${NEURIS_BASE}${MANIF}/regelungstext-1.xml`]: () => mainXml,
    [`${NEURIS_BASE}${MANIF}/anlage-regelungstext-1.xml`]: () => anlage1Xml,
    [`${NEURIS_BASE}${MANIF}/anlage-regelungstext-3.xml`]: () => anlage3Xml,
    ...overrides,
  }
  return vi.fn(async (url) => {
    const route = routes[url]
    if (!route) return new Response('not found', { status: 404 })
    const body = route()
    return body instanceof Response ? body : new Response(body, { status: 200 })
  })
}
const noSleep = { sleep: async () => {}, tries: 1 }
const get = (ref, fetch = neuris(), extra = {}) =>
  fetchNormFromNeuris({ source: 'gii:bkatv_2013', ref }, { fetch, cache: new Map(), date: DATE, ...noSleep, ...extra })
const gii = (ref) =>
  fetchNormBySource(
    { source: 'gii:bkatv_2013', ref },
    { fetch: async () => new Response(giiZip, { status: 200 }), cache: new Map(), ...noSleep },
  )

describe('NEURIS_LAWS', () => {
  it('ordnet genau die fünf Bundesgesetze ihrem Werk-ELI zu', () => {
    expect(NEURIS_LAWS).toEqual({
      'gii:stvo_2013': 'eli/bund/bgbl-1/2013/s367',
      'gii:bkatv_2013': 'eli/bund/bgbl-1/2013/s498',
      'gii:aufenthg_2004': 'eli/bund/bgbl-1/2004/s1950',
      'gii:freiz_gg_eu_2004': 'eli/bund/bgbl-1/2004/s1986',
      'gii:luftvo_2015': 'eli/bund/bgbl-1/2015/s1894',
    })
  })
})

describe('fetchNormFromNeuris: gleicher Text wie der GII-Parser', () => {
  it.each(['§ 1 BKatV', 'Anlage BKatV Nr. 52', 'Anlage BKatV Nr. 246', 'Anhang BKatV Tabelle 2'])('%s', async (ref) => {
    const [n, g] = await Promise.all([get(ref), gii(ref)])
    expect(n.text).toBe(g.text)
    expect(n.text_hash).toBe(g.text_hash)
    expect(n.ref).toBe(ref)
  })

  it('liefert die URL des Paragrafen bzw. der Anlage', async () => {
    expect((await get('§ 1 BKatV')).url).toBe(`${NEURIS_BASE}${MANIF}/regelungstext-1/art-z1.html`)
    expect((await get('Anlage BKatV Nr. 246')).url).toBe(`${NEURIS_BASE}${MANIF}/anlage-regelungstext-1.xml`)
    expect((await get('Anhang BKatV Tabelle 2')).url).toBe(`${NEURIS_BASE}${MANIF}/anlage-regelungstext-3.xml`)
  })

  it('lädt Suche, Regelungstext und Anlage je Lauf nur einmal', async () => {
    const fetch = neuris()
    const cache = new Map()
    const opts = { fetch, cache, date: DATE, ...noSleep }
    for (const ref of ['§ 1 BKatV', 'Anlage BKatV Nr. 52', 'Anlage BKatV Nr. 246']) {
      await fetchNormFromNeuris({ source: 'gii:bkatv_2013', ref }, opts)
    }
    expect(fetch).toHaveBeenCalledTimes(3)
  })
})

describe('fetchNormFromNeuris: Fehler', () => {
  it('fehlende Norm im lesbaren Dokument: NormMissingError', async () => {
    for (const ref of ['§ 99 BKatV', 'Anlage BKatV Nr. 999', 'Anhang BKatV Tabelle 9']) {
      await expect(get(ref)).rejects.toThrow(NormMissingError)
    }
  })

  it('Gesetz ohne NeuRIS-Zuordnung: SourceUnreadableError', async () => {
    await expect(
      fetchNormFromNeuris({ source: 'gii:stgb', ref: '§ 242 StGB' }, { fetch: neuris(), cache: new Map(), date: DATE }),
    ).rejects.toThrow(SourceUnreadableError)
  })

  it('keine oder mehrere Fassungen in der Suche: SourceUnreadableError', async () => {
    const searchUrl = `${NEURIS_BASE}/v1/legislation?eli=${encodeURIComponent(WORK)}&mostRelevantOn=${DATE}`
    for (const items of [[], [bkatvItem, bkatvItem], [{ ...bkatvItem, exampleOfWork: { legislationIdentifier: 'eli/x' } }]]) {
      const fetch = neuris({ [searchUrl]: () => JSON.stringify(searchJson(items)) })
      await expect(get('§ 1 BKatV', fetch)).rejects.toThrow(SourceUnreadableError)
    }
  })

  it('HTTP-Fehler und Nicht-LegalDocML: SourceUnreadableError', async () => {
    const xmlUrl = `${NEURIS_BASE}${MANIF}/regelungstext-1.xml`
    await expect(get('§ 1 BKatV', neuris({ [xmlUrl]: () => new Response('x', { status: 404 }) }))).rejects.toThrow(
      SourceUnreadableError,
    )
    await expect(get('§ 1 BKatV', neuris({ [xmlUrl]: () => '<html>Wartung</html>' }))).rejects.toThrow(SourceUnreadableError)
  })

  it('Regelungstext ohne Artikel: SourceUnreadableError, nicht „fehlt“', async () => {
    const xmlUrl = `${NEURIS_BASE}${MANIF}/regelungstext-1.xml`
    const empty = mainXml.replace(/<akn:body\b[\s\S]*<\/akn:body>/, '<akn:body/>')
    await expect(get('§ 1 BKatV', neuris({ [xmlUrl]: () => empty }))).rejects.toThrow(SourceUnreadableError)
  })

  it('Bußgeldkatalog ohne lesbare laufende Nummern: SourceUnreadableError', async () => {
    const url = `${NEURIS_BASE}${MANIF}/anlage-regelungstext-1.xml`
    const broken = anlage1Xml.replace(/<akn:table\b[\s\S]*<\/akn:table>/, '')
    await expect(get('Anlage BKatV Nr. 246', neuris({ [url]: () => broken }))).rejects.toThrow(SourceUnreadableError)
  })

  it('fest zugeordneter Anhang mit anderem Bezug: SourceUnreadableError', async () => {
    const url = `${NEURIS_BASE}${MANIF}/anlage-regelungstext-3.xml`
    const other = anlage3Xml.replace('(zu Nummer 12 der Anlage)', '(zu Nummer 13 der Anlage)')
    await expect(get('Anhang BKatV Tabelle 2', neuris({ [url]: () => other }))).rejects.toThrow(SourceUnreadableError)
  })

  it('unbekannte Fundstellenform: SourceUnreadableError', async () => {
    await expect(get('Art. 3 BKatV')).rejects.toThrow(SourceUnreadableError)
  })
})

describe('neurisArticleText', () => {
  const article = (num, inner) =>
    `<akn:article eId="art-z4a"><akn:num eId="art-z4a_bezeichnung-n1">${num}</akn:num>` +
    `<akn:heading eId="art-z4a_ueberschrift-n1">Überschrift</akn:heading>${inner}</akn:article>`

  it('ohne Bezeichnung, Überschrift, Fußnoten und Satzmarker; Verweise bleiben Wortteile', () => {
    const xml = article(
      '§ 4a',
      '<akn:paragraph eId="art-z4a_abs-z1"><akn:num eId="art-z4a_abs-z1_bezeichnung-n1">(1)</akn:num>' +
        '<akn:content><akn:p>Nach <akn:ref href="#x">§ 3</akn:ref>a gilt.<akn:marker eId="m" refersTo="satzende"/>' +
        '<akn:authorialNote marker="1)"><akn:p>Fußnote</akn:p></akn:authorialNote> Satz 2.</akn:p></akn:content></akn:paragraph>',
    )
    expect(neurisArticleText(xml, '4a')).toEqual({ eId: 'art-z4a', text: '(1) Nach § 3a gilt. Satz 2.' })
  })

  it('eId passt, Bezeichnung nicht: SourceUnreadableError', () => {
    expect(() => neurisArticleText(article('§ 4', '<akn:p>Text</akn:p>'), '4a')).toThrow(SourceUnreadableError)
  })

  it('aknToGiiLike macht Kopfzeilen zu thead und Zellen zu entry', () => {
    const out = aknToGiiLike(
      '<akn:table><akn:tr><akn:th>Kopf</akn:th></akn:tr><akn:tr><akn:td><akn:b>fett</akn:b></akn:td></akn:tr></akn:table>',
    )
    expect(out).toBe('<table><thead><row><entry>Kopf</entry></row></thead><tbody><row><entry><B>fett</B></entry></row></tbody></table>')
  })
})
