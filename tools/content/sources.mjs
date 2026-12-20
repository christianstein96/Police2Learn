// Abruf amtlicher Normtexte: gesetze-im-internet.de (Bund), gesetze-bayern.de (Bayern), EUR-Lex (EU).
import { unzipSync } from 'fflate'
import { normalizeNormText, hashNormText } from './norm-text.mjs'

// Hinweis: Nodes fetch geht nur mit NODE_USE_ENV_PROXY=1 über HTTPS_PROXY – wer dieses Modul direkt importiert, muss das setzen.

const GII = (code) => ({ type: 'gii', code, url: `https://www.gesetze-im-internet.de/${code}/xml.zip` })
const BAYERN = (doc) => ({ type: 'bayern', doc })

/**
 * Quelle je Gesetz (`law` = exakter short_name). Die GII-Kürzel und Bayern-Dokumentkennungen
 * wurden am 2026-12-20 live geprüft. Abweichung vom Bauplan: BayVersG heißt auf gesetze-bayern.de
 * `BayVersG08` (`BayVersG` ist dort das Versicherungsgesetz von 1933).
 */
export const SOURCES = {
  StPO: GII('stpo'),
  StGB: GII('stgb'),
  BtMG: GII('btmg_1981'),
  StVG: GII('stvg'),
  StVO: GII('stvo_2013'),
  BKatV: GII('bkatv_2013'),
  OWiG: GII('owig_1968'),
  AufenthG: GII('aufenthg_2004'),
  AsylG: GII('asylvfg_1992'),
  'FreizügG/EU': GII('freiz_gg_eu_2004'),
  LuftVG: GII('luftvg'),
  LuftVO: GII('luftvo_2015'),
  PAG: BAYERN('BayPAG'),
  BayVersG: BAYERN('BayVersG08'),
  // Immer die jüngste konsolidierte Fassung (CELEX 02019R0947-<Datum>), ermittelt über den Cellar-SPARQL-Endpunkt.
  'EU 2019/947': { type: 'eurlex', consolidatedPrefix: '02019R0947' },
}

const SPARQL_ENDPOINT = 'https://publications.europa.eu/webapi/rdf/sparql'
const eurLexUrl = (celex) => `https://eur-lex.europa.eu/legal-content/DE/TXT/HTML/?uri=CELEX:${celex}`

const USER_AGENT = 'Mozilla/5.0'
const MIN_TEXT_LENGTH = 40
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const defaultCache = new Map()

/** Dateiname zu einem short_name: klein, Umlaute umschrieben, `/` und Leerzeichen zu `-`. */
export function lawFileName(law) {
  return law
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[/\s]+/g, '-')
}

/**
 * fetch mit User-Agent `Mozilla/5.0` und bis zu `tries` Versuchen (Backoff 1 s/2 s/4 s/8 s …).
 * Wiederholt bei Netzwerkfehlern (auch Abbruch beim Lesen des Bodys) und 5xx; wirft nach dem
 * letzten Versuch. Der Body wird vollständig gelesen und in der zurückgegebenen Response gepuffert.
 */
export async function fetchWithRetry(url, opts = {}) {
  const {
    tries = 5,
    fetch: fetchImpl = globalThis.fetch,
    sleep = defaultSleep,
    headers = {},
    redirect = 'follow',
    timeoutMs = 120_000,
  } = opts
  let lastError
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetchImpl(url, {
        headers: { 'User-Agent': USER_AGENT, ...headers },
        redirect,
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (res.status >= 500) {
        lastError = new Error(`HTTP ${res.status}`)
      } else {
        const nullBody = [101, 204, 205, 304].includes(res.status)
        const body = nullBody ? null : await res.arrayBuffer()
        return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers })
      }
    } catch (err) {
      lastError = err
    }
    if (attempt < tries) await sleep(1000 * 2 ** (attempt - 1))
  }
  const detail = lastError?.cause?.code ?? lastError?.message ?? String(lastError)
  throw new Error(`Abruf ${url} fehlgeschlagen nach ${tries} Versuchen: ${detail}`)
}

// ---------- Text aus XML/HTML ----------

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00A0', shy: '\u00AD' }

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m
    }
    return NAMED_ENTITIES[e.toLowerCase()] ?? m
  })
}

// Inline-Elemente werden ohne Leerzeichen entfernt, alle anderen Tags trennen Wörter.
const INLINE_TAGS = new Set(['b', 'i', 'u', 'f', 'sup', 'sub', 'small', 'span', 'a', 'em', 'strong', 'noindex'])

function markupToText(markup) {
  const text = markup
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?([a-zA-Z][\w:-]*)\b[^>]*>/g, (_, name) => (INLINE_TAGS.has(name.toLowerCase()) ? '' : ' '))
  return normalizeNormText(decodeEntities(text))
}

/** Liefert den Teilstring ab `start` (Position eines öffnenden `<tag`) bis zum passenden Schluss-Tag. */
function balancedElement(markup, start, tag) {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*?(/?)>`, 'gi')
  re.lastIndex = start
  let depth = 0
  let m
  while ((m = re.exec(markup))) {
    if (m[1]) depth--
    else if (!m[2]) depth++
    if (depth === 0) return markup.slice(start, re.lastIndex)
  }
  throw new Error(`Kein schließendes </${tag}> gefunden`)
}

// ---------- gesetze-im-internet.de ----------

/**
 * Parst das GII-XML eines Gesetzes. Schlüssel: Normbezeichnung aus `<enbez>` (z. B. „§ 29“),
 * Wert: Text aus `<textdaten>/<text>` ohne Tags und ohne Fußnoten. Normen ohne `<enbez>` mit
 * § bzw. Art. (Gliederung, Anlagen, Inhaltsübersicht) werden übersprungen.
 */
export function parseGiiXml(xml) {
  const result = new Map()
  for (const [norm] of xml.matchAll(/<norm\b[\s\S]*?<\/norm>/g)) {
    const enbez = norm.match(/<enbez>([\s\S]*?)<\/enbez>/)
    if (!enbez) continue
    const key = normalizeNormText(decodeEntities(enbez[1]))
    if (!/^(§|Art\b)/.test(key) || result.has(key)) continue
    const textdaten = norm.match(/<textdaten>([\s\S]*?)<\/textdaten>/)
    if (!textdaten) continue
    const body = textdaten[1]
      .replace(/<fussnoten\b[\s\S]*?<\/fussnoten>/g, ' ')
      .replace(/<fussnoten\b[^>]*\/>/g, ' ')
      .replace(/<FnR\b[^>]*\/>/g, '')
      .replace(/<FnR\b[\s\S]*?<\/FnR>/g, '')
    result.set(key, markupToText(body))
  }
  return result
}

// ---------- gesetze-bayern.de ----------

/**
 * Volltext eines Artikels aus einer gesetze-bayern.de-Dokumentseite: Inhalt von `<div class="cont">`
 * ohne Navigation, ohne Artikelüberschrift (`paraheading`) und ohne Satznummern.
 */
export function parseBayernHtml(html) {
  const start = html.search(/<div class="cont">/)
  if (start < 0) throw new Error('gesetze-bayern: Dokument-Body (div.cont) nicht gefunden')
  let body = balancedElement(html, start, 'div')
  let h
  while ((h = body.search(/<div class="paraheading">/)) >= 0) {
    const heading = balancedElement(body, h, 'div')
    body = body.slice(0, h) + ' ' + body.slice(h + heading.length)
  }
  body = body.replace(/<sup class="satznr">[\s\S]*?<\/sup>/g, '')
  return markupToText(body)
}

// ---------- EUR-Lex ----------

/**
 * Text von „Artikel N“ (einschließlich Überschrift) bis zum Ende des Artikels. Nutzt das ELI-Element
 * `<div class="eli-subdivision" id="art_N">`, das sowohl die Amtsblatt-Fassung als auch die
 * konsolidierte Fassung haben; Schlussformel und Anhang liegen außerhalb. Entfernt Änderungsmarker
 * der konsolidierten Fassung (▼M4, ►M2 … ◄) und Fußnotenverweise.
 */
export function parseEurLexArticle(html, article) {
  const start = html.indexOf(`<div class="eli-subdivision" id="art_${article}">`)
  if (start < 0) throw new Error(`EUR-Lex: Artikel ${article} nicht gefunden`)
  const body = balancedElement(html, start, 'div')
    .replace(/<p class="modref">[\s\S]*?<\/p>/g, ' ')
    // Fußnotenverweise: Amtsblatt „<a>(<span class="oj-note-tag">1</span>)</a>“, konsolidiert „(<a href="#E0008"><span class="superscript">8</span></a>)“
    .replace(/<a\b[^>]*>\s*\(<span class="[^"]*note-tag[^"]*">[\s\S]*?<\/span>\)\s*<\/a>/g, '')
    .replace(/\(\s*<a\b[^>]*href="#[^"]*"[^>]*>\s*<span class="superscript">[\s\S]*?<\/span>\s*<\/a>\s*\)/g, '')
  const text = markupToText(body).replace(/[▼►]\s*[A-Z]\d*/g, ' ').replace(/◄/g, ' ')
  return normalizeNormText(text).replace(/ ([,.;:])/g, '$1')
}

/** Wählt aus einer SPARQL-JSON-Antwort die jüngste CELEX-Nummer `<prefix>-JJJJMMTT`. */
export function latestConsolidatedCelex(json, prefix) {
  const pattern = new RegExp(`^${prefix}-\\d{8}$`)
  const celexes = (json?.results?.bindings ?? [])
    .map((b) => b?.celex?.value)
    .filter((v) => typeof v === 'string' && pattern.test(v))
    .sort()
  if (celexes.length === 0) throw new Error(`Keine konsolidierte Fassung ${prefix}-… im Cellar gefunden`)
  return celexes[celexes.length - 1]
}

// ---------- fetchNorm ----------

function parseRef(ref) {
  const m = String(ref).match(/^\s*(§|Art\.?)\s*(\d+[a-z]?)(?![\w])/)
  if (!m) throw new Error(`Fundstelle nicht lesbar: „${ref}“ (erwartet „§ 242 StGB“ oder „Art. 13 PAG“)`)
  return { kind: m[1] === '§' ? '§' : 'Art.', number: m[2] }
}

async function expectOk(res, url) {
  if (res.status !== 200) throw new Error(`Abruf ${url}: HTTP ${res.status}`)
  return res
}

function cached(cache, key, load) {
  if (!cache.has(key)) {
    const p = load()
    p.catch(() => cache.delete(key))
    cache.set(key, p)
  }
  return cache.get(key)
}

async function loadGiiLaw(source, opts) {
  const res = await expectOk(await fetchWithRetry(source.url, opts), source.url)
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()))
  const xmlName = Object.keys(files).find((n) => n.toLowerCase().endsWith('.xml'))
  if (!xmlName) throw new Error(`${source.url}: keine XML-Datei im ZIP`)
  return parseGiiXml(new TextDecoder('utf-8').decode(files[xmlName]))
}

async function findLatestConsolidatedCelex(prefix, opts) {
  const query =
    'PREFIX cdm: <http://publications.europa.eu/ontology/cdm#> SELECT DISTINCT ?celex WHERE { ' +
    `?w cdm:resource_legal_id_celex ?celex . FILTER(STRSTARTS(STR(?celex), "${prefix}-")) } ORDER BY DESC(?celex)`
  const url = `${SPARQL_ENDPOINT}?query=${encodeURIComponent(query)}`
  const res = await expectOk(
    await fetchWithRetry(url, { ...opts, headers: { Accept: 'application/sparql-results+json' } }),
    SPARQL_ENDPOINT,
  )
  return latestConsolidatedCelex(await res.json(), prefix)
}

// Text über die offizielle Cellar-Schnittstelle des Amtsblatts (EUR-Lex selbst antwortet automatisierten
// Abrufen oft mit einer AWS-WAF-Challenge). Der Cellar leitet per 303 auf http:// weiter; der Proxy kann nur
// https, deshalb werden Weiterleitungen von Hand und als https verfolgt.
async function loadCellarHtml(celex, opts) {
  let url = `https://publications.europa.eu/resource/celex/${celex}`
  for (let hop = 0; hop < 5; hop++) {
    const r = await fetchWithRetry(url, {
      ...opts,
      redirect: 'manual',
      headers: { Accept: 'application/xhtml+xml, text/html', 'Accept-Language': 'deu' },
    })
    const location = r.headers.get('location')
    if (r.status >= 300 && r.status < 400 && location) {
      url = new URL(location, url).href.replace(/^http:/, 'https:')
      continue
    }
    await expectOk(r, url)
    return r.text()
  }
  throw new Error(`Cellar ${celex}: zu viele Weiterleitungen`)
}

/**
 * Holt den amtlichen Text einer ganzen Norm (Paragraf bzw. Artikel).
 * @param {{law: string, ref: string}} spec  z. B. {law: 'StGB', ref: '§ 242 StGB'}
 * @param {{fetch?, sleep?, cache?: Map, tries?: number}} [opts]  Test-Hooks; `cache` hält geladene Quellen pro Lauf.
 * @returns {Promise<{ref: string, source_url: string, text: string, text_hash: string}>}
 */
export async function fetchNorm({ law, ref }, opts = {}) {
  const source = SOURCES[law]
  if (!source) throw new Error(`Unbekanntes Gesetz „${law}“ (bekannt: ${Object.keys(SOURCES).join(', ')})`)
  const { kind, number } = parseRef(ref)
  const cache = opts.cache ?? defaultCache
  let text
  let sourceUrl

  if (source.type === 'gii') {
    sourceUrl = source.url
    const norms = await cached(cache, sourceUrl, () => loadGiiLaw(source, opts))
    const keys = kind === '§' ? [`§ ${number}`] : [`Art. ${number}`, `Art ${number}`]
    const key = keys.find((k) => norms.has(k))
    if (!key) throw new Error(`${ref}: ${keys[0]} nicht in ${sourceUrl} gefunden`)
    text = norms.get(key)
  } else if (source.type === 'bayern') {
    sourceUrl = `https://www.gesetze-bayern.de/Content/Document/${source.doc}-${number}`
    const html = await cached(cache, sourceUrl, async () =>
      (await expectOk(await fetchWithRetry(sourceUrl, opts), sourceUrl)).text(),
    )
    text = parseBayernHtml(html)
  } else {
    const celex = await cached(cache, `sparql:${source.consolidatedPrefix}`, () =>
      findLatestConsolidatedCelex(source.consolidatedPrefix, opts),
    )
    sourceUrl = eurLexUrl(celex)
    const html = await cached(cache, sourceUrl, () => loadCellarHtml(celex, opts))
    text = parseEurLexArticle(html, Number.parseInt(number, 10))
  }

  text = normalizeNormText(text)
  if (text.length < MIN_TEXT_LENGTH) {
    throw new Error(`${ref}: Normtext kürzer als ${MIN_TEXT_LENGTH} Zeichen („${text}“) – Fehlerseite oder aufgehoben?`)
  }
  return { ref, source_url: sourceUrl, text, text_hash: hashNormText(text) }
}
