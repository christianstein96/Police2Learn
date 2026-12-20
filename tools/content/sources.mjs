// Abruf amtlicher Normtexte: gesetze-im-internet.de (Bund), gesetze-bayern.de (Bayern), EUR-Lex (EU).
import { unzipSync } from 'fflate'
import { normalizeNormText, hashNormText } from './norm-text.mjs'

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
  'EU 2019/947': {
    type: 'eurlex',
    celex: '32019R0947',
    url: 'https://eur-lex.europa.eu/legal-content/DE/TXT/HTML/?uri=CELEX:32019R0947',
  },
}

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

/** Text von „Artikel N“ (einschließlich Überschrift) bis vor den nächsten Artikel. */
export function parseEurLexArticle(html, article) {
  const heads = [...html.matchAll(/<p\b[^>]*class="[^"]*\bti-art\b[^"]*"[^>]*>([\s\S]*?)<\/p>/g)]
  const idx = heads.findIndex((m) => markupToText(m[1]) === `Artikel ${article}`)
  if (idx < 0) throw new Error(`EUR-Lex: Artikel ${article} nicht gefunden`)
  const start = heads[idx].index
  let end = idx + 1 < heads.length ? heads[idx + 1].index : html.length
  // Beim letzten Artikel vor Schlussformel bzw. Anhang aufhören.
  const tail = html.slice(start, end).search(/class="(oj-)?(final|doc-ti)\b/)
  if (tail > 0) end = start + html.slice(start, start + tail).lastIndexOf('<')
  html = html.slice(start, end).replace(/<a\b[^>]*>\s*\(<span class="[^"]*note-tag[^"]*">[\s\S]*?<\/span>\)\s*<\/a>/g, '')
  return markupToText(html)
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

async function loadEurLexHtml(source, opts) {
  const res = await fetchWithRetry(source.url, opts)
  if (res.status === 200) {
    const html = await res.text()
    if (html.trim()) return html
  }
  // EUR-Lex beantwortet automatisierte Abrufe oft mit einer AWS-WAF-Challenge (202, leerer Body).
  // Dann denselben Amtsblatt-Text über die offizielle Cellar-Schnittstelle des Amtsblatts holen.
  let url = `https://publications.europa.eu/resource/celex/${source.celex}`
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
  throw new Error(`Cellar ${source.celex}: zu viele Weiterleitungen`)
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
    sourceUrl = source.url
    const html = await cached(cache, sourceUrl, () => loadEurLexHtml(source, opts))
    text = parseEurLexArticle(html, Number.parseInt(number, 10))
  }

  text = normalizeNormText(text)
  if (text.length < MIN_TEXT_LENGTH) {
    throw new Error(`${ref}: Normtext kürzer als ${MIN_TEXT_LENGTH} Zeichen („${text}“) – Fehlerseite oder aufgehoben?`)
  }
  return { ref, source_url: sourceUrl, text, text_hash: hashNormText(text) }
}
