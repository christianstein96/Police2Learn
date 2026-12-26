// Ersatzquelle rechtsinformationen.bund.de (NeuRIS, Testphase) für fünf Bundesgesetze, wenn
// gesetze-im-internet.de (GII) nicht antwortet. Liefert denselben Normtext wie der GII-Parser:
// LegalDocML wird in GII-ähnliches Markup umgesetzt, danach laufen dieselben Funktionen wie für GII.
import { normalizeNormText, hashNormText } from './norm-text.mjs'
import {
  NormMissingError,
  SourceUnreadableError,
  fetchWithRetry,
  markupToText,
  balancedElement,
  bkatSection,
  giiAppendixText,
} from './sources.mjs'

// Hinweis: Nodes fetch geht nur mit NODE_USE_ENV_PROXY=1 über HTTPS_PROXY.

export const NEURIS_BASE = 'https://testphase.rechtsinformationen.bund.de'

/**
 * GII-Quellkennung (`norms.source`) → NeuRIS-Werk-ELI. Die Fassung (Expression) wechselt bei jeder
 * Konsolidierung und wird deshalb bei jedem Abruf über die Suche ermittelt, nie gespeichert.
 */
export const NEURIS_LAWS = {
  'gii:stvo_2013': 'eli/bund/bgbl-1/2013/s367',
  'gii:bkatv_2013': 'eli/bund/bgbl-1/2013/s498',
  'gii:aufenthg_2004': 'eli/bund/bgbl-1/2004/s1950',
  'gii:freiz_gg_eu_2004': 'eli/bund/bgbl-1/2004/s1986',
  'gii:luftvo_2015': 'eli/bund/bgbl-1/2015/s1894',
}

/**
 * BKatV-Anhänge: GII „Anhang Tabelle N“ → NeuRIS `anlage-regelungstext-K` (fest eingetragen) und der
 * Bezug, den der Dokumenttitel der Anlage tragen muss. Die Anlage (Bußgeldkatalog) ist `anlage-regelungstext-1`.
 */
const BKATV_SOURCE = 'gii:bkatv_2013'
const BKATV_ANLAGE = { doc: 1, bezug: '(zu § 1 Absatz 1)' }
const BKATV_ANHAENGE = {
  1: { doc: 2, bezug: '(zu Nummer 11 der Anlage)' },
  2: { doc: 3, bezug: '(zu Nummer 12 der Anlage)' },
}

const MIN_TEXT_LENGTH = 40
const defaultCache = new Map()

/** Führt einen Parser aus; alles, was er nicht selbst einordnet, gilt als unlesbare Quelle. */
function readSource(parse) {
  try {
    return parse()
  } catch (err) {
    if (err instanceof NormMissingError || err instanceof SourceUnreadableError) throw err
    throw new SourceUnreadableError(err.message, { cause: err })
  }
}

function cached(cache, key, load) {
  if (!cache.has(key)) {
    const p = load()
    p.catch(() => cache.delete(key))
    cache.set(key, p)
  }
  return cache.get(key)
}

async function getOk(url, opts, headers = {}) {
  const res = await fetchWithRetry(url, { ...opts, headers })
  if (res.status !== 200) throw new SourceUnreadableError(`Abruf ${url}: HTTP ${res.status}`)
  return res.text()
}

/** Entfernt alle Elemente `tag` samt Inhalt (verschachtelt möglich). */
function removeElements(markup, tag) {
  let i
  while ((i = markup.search(new RegExp(`<${tag}\\b`))) >= 0) {
    const el = balancedElement(markup, i, tag)
    markup = markup.slice(0, i) + ' ' + markup.slice(i + el.length)
  }
  return markup
}

/**
 * LegalDocML.de → GII-ähnliches Markup, damit `markupToText`, `bkatSection` und `giiAppendixText`
 * unverändert dasselbe Ergebnis liefern wie für GII:
 * Fußnoten (`authorialNote`) und Satzende-Marker entfallen, `ref`/`inline` werden Inline-Tags,
 * Tabellen werden zu `table`/`thead`/`tbody`/`row`/`entry`, Fettdruck zu `B`, Absätze mit Titel zu `Title`.
 * Der Fundstellen-Vorspann (`inline name="comment"`) bleibt erhalten – GII führt ihn ebenfalls.
 */
export function aknToGiiLike(markup) {
  let m = removeElements(markup, 'akn:authorialNote')
  m = m.replace(/<akn:marker\b[^>]*\/>/g, '')
  m = m.replace(/<(\/?)akn:ref\b/g, '<$1a').replace(/<(\/?)akn:inline\b/g, '<$1span')
  m = m.replace(/<akn:p\b[^>]*>((?:(?!<\/akn:p>)[\s\S])*?class="[^"]*\btitle\b[\s\S]*?)<\/akn:p>/g, (all, inner) =>
    /<akn:t[dh]\b/.test(inner) ? all : `<Title>${inner}</Title>`,
  )
  // führende Zeilen nur aus Kopfzellen → thead
  m = m.replace(/<akn:table\b[^>]*>([\s\S]*?)<\/akn:table>/g, (_, body) => {
    const rows = [...body.matchAll(/<akn:tr\b[^>]*>[\s\S]*?<\/akn:tr>/g)].map((r) => r[0])
    let k = 0
    while (k < rows.length && !/<akn:td\b/.test(rows[k])) k++
    return `<table><thead>${rows.slice(0, k).join('')}</thead><tbody>${rows.slice(k).join('')}</tbody></table>`
  })
  m = m.replace(/<(\/?)akn:tr\b/g, '<$1row').replace(/<(\/?)akn:t[dh]\b/g, '<$1entry')
  m = m.replace(/<(\/?)akn:b\b/g, '<$1B')
  return m.replace(/<(\/?)akn:(\w+)/g, '<$1$2')
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Text des Paragrafen „§ N“ aus dem Regelungstext: Element `<akn:article eId="art-zN">`, dessen eigene
 * Bezeichnung „§ N“ lauten muss; ohne Bezeichnung und Überschrift (wie GII ohne `enbez`/`titel`).
 * @returns {{eId: string, text: string}}
 */
export function neurisArticleText(xml, number) {
  const eId = `art-z${number}`
  const start = xml.search(new RegExp(`<akn:article\\b[^>]*\\beId="${escapeRe(eId)}"`))
  if (start < 0) {
    const message = `NeuRIS: § ${number} (eId ${eId}) nicht gefunden`
    throw /<akn:article\b/.test(xml) ? new NormMissingError(message) : new SourceUnreadableError(message)
  }
  const article = balancedElement(xml, start, 'akn:article')
  const numRe = new RegExp(`<akn:num\\b[^>]*\\beId="${escapeRe(eId)}_bezeichnung-n1"[^>]*>([\\s\\S]*?)</akn:num>`)
  const num = article.match(numRe)
  const label = num ? markupToText(num[1]) : null
  if (label !== `§ ${number}`) {
    throw new SourceUnreadableError(`NeuRIS: ${eId} trägt die Bezeichnung „${label ?? '?'}“ statt „§ ${number}“`)
  }
  const body = article
    .replace(numRe, ' ')
    .replace(new RegExp(`<akn:heading\\b[^>]*\\beId="${escapeRe(eId)}_ueberschrift-n1"[^>]*>[\\s\\S]*?</akn:heading>`), ' ')
  return { eId, text: markupToText(aknToGiiLike(body)) }
}

/** Dokumenttitel einer Anlage (`docTitle`) als Text, z. B. „Anhang (zu Nummer 11 der Anlage) Tabelle 1“. */
function attachmentTitle(xml) {
  const m = xml.match(/<akn:docTitle\b[^>]*>([\s\S]*?)<\/akn:docTitle>/)
  return m ? markupToText(m[1]) : ''
}

/** Inhalt von `<akn:mainBody>` einer Anlage als GII-ähnliches Markup. */
function attachmentBody(xml) {
  const start = xml.indexOf('<akn:mainBody')
  if (start < 0) throw new SourceUnreadableError('NeuRIS: Anlage ohne mainBody')
  return aknToGiiLike(balancedElement(xml, start, 'akn:mainBody'))
}

/** Heute gültige Fassung eines Werks: Suche mit `mostRelevantOn`, dann XML des Regelungstexts. */
async function loadLaw(work, date, opts) {
  const searchUrl = `${NEURIS_BASE}/v1/legislation?eli=${encodeURIComponent(work)}&mostRelevantOn=${date}`
  const body = await getOk(searchUrl, opts, { Accept: 'application/json' })
  const { expression, xmlUrl } = readSource(() => {
    const hits = (JSON.parse(body)?.member ?? [])
      .map((m) => m?.item)
      .filter((item) => item?.exampleOfWork?.legislationIdentifier === work)
    if (hits.length !== 1) throw new SourceUnreadableError(`NeuRIS: ${hits.length} Fassungen für ${work} am ${date}`)
    const xml = (hits[0].encoding ?? []).map((e) => e?.contentUrl).find((u) => /\/regelungstext-1\.xml$/.test(u ?? ''))
    if (!xml) throw new SourceUnreadableError(`NeuRIS: kein XML des Regelungstexts für ${work}`)
    return { expression: hits[0].legislationIdentifier, xmlUrl: new URL(xml, NEURIS_BASE).href }
  })
  const xml = await getOk(xmlUrl, opts)
  if (!/<akn:akomaNtoso\b/.test(xml)) throw new SourceUnreadableError(`NeuRIS: ${xmlUrl} ist kein LegalDocML`)
  return { expression, xmlUrl, xml }
}

/** XML von `anlage-regelungstext-K`, verlinkt über `akn:documentRef` im Regelungstext. */
async function loadAttachment(law, k, opts) {
  const name = `anlage-regelungstext-${k}.xml`
  const href = [...law.xml.matchAll(/<akn:documentRef\b[^>]*\bhref="([^"]+)"/g)].map((m) => m[1]).find((h) => h.endsWith(`/${name}`))
  const path = href?.match(/\/(eli\/[^"]+)$/)?.[1]
  if (!path) throw new SourceUnreadableError(`NeuRIS: ${name} nicht im Regelungstext ${law.expression} verlinkt`)
  const url = `${NEURIS_BASE}/v1/legislation/${path}`
  const xml = await getOk(url, opts)
  if (!/<akn:akomaNtoso\b/.test(xml)) throw new SourceUnreadableError(`NeuRIS: ${url} ist kein LegalDocML`)
  return { url, xml }
}

/**
 * Holt eine Norm der fünf Gesetze aus `NEURIS_LAWS` von rechtsinformationen.bund.de, mit demselben Text
 * (und damit demselben Hash) wie `fetchNormBySource` von gesetze-im-internet.de.
 * Fundstellen: „§ 4a StVO“, „Anlage BKatV Nr. 246“, „Anhang BKatV Tabelle 1“.
 * Wirft `NormMissingError`, `SourceUnreadableError` oder – bei Netzfehlern – den Fehler aus `fetchWithRetry`.
 * @param {{source: string, ref: string}} spec  z. B. {source: 'gii:stvo_2013', ref: '§ 4 StVO'}
 * @param {{fetch?, sleep?, cache?: Map, tries?: number, date?: string}} [opts]  `date` = Stichtag JJJJ-MM-TT (Standard heute);
 *   in langlebigen Prozessen je Lauf `cache: new Map()` übergeben.
 * @returns {Promise<{ref: string, text: string, text_hash: string, url: string}>}
 */
export async function fetchNormFromNeuris({ source, ref }, opts = {}) {
  const work = NEURIS_LAWS[source]
  if (!work) throw new SourceUnreadableError(`NeuRIS: keine Zuordnung für Quelle „${source}“`)
  const cache = opts.cache ?? defaultCache
  const date = opts.date ?? new Date().toISOString().slice(0, 10)
  const law = await cached(cache, `neuris:${work}:${date}`, () => loadLaw(work, date, opts))
  const attachment = (k) => cached(cache, `neuris:${law.xmlUrl}:${k}`, () => loadAttachment(law, k, opts))

  let text
  let url
  let m
  if ((m = String(ref).match(/^\s*§\s*(\d+[a-z]?)\s+\S/))) {
    const article = neurisArticleText(law.xml, m[1])
    text = article.text
    url = law.xmlUrl.replace(/\.xml$/, `/${article.eId}.html`)
  } else if (source === BKATV_SOURCE && (m = String(ref).match(/^\s*Anlage BKatV Nr\.\s*(\d+[a-z]?)\s*$/))) {
    const doc = await attachment(BKATV_ANLAGE.doc)
    checkTitle(doc, 'Anlage', BKATV_ANLAGE.bezug)
    url = doc.url
    text = readSource(() => bkatSection(attachmentBody(doc.xml), m[1]))
  } else if (source === BKATV_SOURCE && (m = String(ref).match(/^\s*Anhang BKatV Tabelle\s+(\d+)\s*$/))) {
    const anhang = BKATV_ANHAENGE[m[1]]
    if (!anhang) throw new NormMissingError(`${ref}: kein Anhang „Tabelle ${m[1]}“ bekannt`)
    const doc = await attachment(anhang.doc)
    checkTitle(doc, 'Anhang', anhang.bezug)
    url = doc.url
    text = readSource(() => giiAppendixText(attachmentBody(doc.xml)))
  } else {
    throw new SourceUnreadableError(`NeuRIS: Fundstelle „${ref}“ wird nicht unterstützt`)
  }

  text = normalizeNormText(text)
  if (text.length < MIN_TEXT_LENGTH) {
    throw new NormMissingError(`${ref}: Normtext kürzer als ${MIN_TEXT_LENGTH} Zeichen – aufgehoben?`)
  }
  return { ref, text, text_hash: hashNormText(text), url }
}

/** Die fest zugeordnete Anlage muss den erwarteten Titel tragen, sonst stimmt die Zuordnung nicht mehr. */
function checkTitle(doc, kind, bezug) {
  const title = attachmentTitle(doc.xml)
  if (!title.startsWith(kind) || !title.includes(bezug)) {
    throw new SourceUnreadableError(`NeuRIS: ${doc.url} trägt den Titel „${title}“, erwartet „${kind} ${bezug}“`)
  }
}
