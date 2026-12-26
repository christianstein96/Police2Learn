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
  FeV: GII('fev_2010'),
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
  // Bundeseinheitlicher Tatbestandskatalog: Datenbank-Textdatei, deren aktueller Link auf der KBA-Seite steht.
  TBNR: { type: 'kba', pageUrl: 'https://www.kba.de/DE/Themen/ZentraleRegister/FAER/BT_KAT_OWI/btkat_node.html' },
}

const SPARQL_ENDPOINT = 'https://publications.europa.eu/webapi/rdf/sparql'
const eurLexUrl = (celex) => `https://eur-lex.europa.eu/legal-content/DE/TXT/HTML/?uri=CELEX:${celex}`

const USER_AGENT = 'Mozilla/5.0'
const MIN_TEXT_LENGTH = 40
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const defaultCache = new Map()

/** Das Quelldokument ist lesbar, aber die Norm fehlt, ist „(weggefallen)“ oder auffällig kurz. */
export class NormMissingError extends Error {
  name = 'NormMissingError'
}

/** Die Quelle lässt sich nicht auswerten (kein 2xx, unlesbares Dokument, falsche Seite) – keine Aussage zur Norm. */
export class SourceUnreadableError extends Error {
  name = 'SourceUnreadableError'
}

/** Führt einen Parser aus; alles, was er nicht selbst einordnet, gilt als unlesbare Quelle. */
function readSource(parse) {
  try {
    return parse()
  } catch (err) {
    if (err instanceof NormMissingError || err instanceof SourceUnreadableError) throw err
    throw new SourceUnreadableError(err.message, { cause: err })
  }
}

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
  let lastStatus
  for (let attempt = 1; attempt <= tries; attempt++) {
    lastStatus = undefined
    try {
      const res = await fetchImpl(url, {
        headers: { 'User-Agent': USER_AGENT, ...headers },
        redirect,
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (res.status >= 500) {
        lastStatus = res.status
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
  const message = `Abruf ${url} fehlgeschlagen nach ${tries} Versuchen: ${detail}`
  // Der Server hat geantwortet (5xx): wie jedes andere Nicht-2xx eine unlesbare Quelle, kein Netzfehler.
  throw lastStatus ? new SourceUnreadableError(message) : new Error(message)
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

/** Markup als Text: Inline-Tags ohne, alle anderen Tags mit Leerzeichen; Entities aufgelöst, normalisiert. */
export function markupToText(markup) {
  const text = markup
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?([a-zA-Z][\w:-]*)\b[^>]*>/g, (_, name) => (INLINE_TAGS.has(name.toLowerCase()) ? '' : ' '))
  return normalizeNormText(decodeEntities(text))
}

/** Liefert den Teilstring ab `start` (Position eines öffnenden `<tag`) bis zum passenden Schluss-Tag. */
export function balancedElement(markup, start, tag) {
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
    const body = giiTextBody(norm)
    if (body === null) continue
    result.set(key, markupToText(body))
  }
  return result
}

/** Inhalt von `<textdaten>` ohne Fußnoten und Fußnotenverweise; `null`, wenn die Norm keinen Text hat. */
function giiTextBody(norm) {
  const textdaten = norm.match(/<textdaten>([\s\S]*?)<\/textdaten>/)
  if (!textdaten) return null
  return textdaten[1]
    .replace(/<fussnoten\b[\s\S]*?<\/fussnoten>/g, ' ')
    .replace(/<fussnoten\b[^>]*\/>/g, ' ')
    .replace(/<FnR\b[^>]*\/>/g, '')
    .replace(/<FnR\b[\s\S]*?<\/FnR>/g, '')
}

// ---------- Anlagen und Anhänge (gesetze-im-internet.de) ----------

const CELL_SEP = ' | '
const ROW_SEP = ' ‖ '
const escapeMarkup = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Zellen einer Tabellenzeile als Text; leere Zellen entfallen. */
function rowCells(row) {
  const cells = []
  for (const m of row.matchAll(/<entry\b[^>]*?\/>|<entry\b[^>]*>([\s\S]*?)<\/entry>/g)) {
    const text = m[1] === undefined ? '' : markupToText(m[1])
    if (text) cells.push(text)
  }
  return cells
}

/**
 * Anlagen und Anhänge eines GII-Gesetzes (Normen, deren `<enbez>` mit „Anlage“ bzw. „Anhang“ beginnt).
 * Schlüssel: `<enbez>`, bei Anhängen mit Tabellentitel ergänzt um „Tabelle N“ (z. B. „Anhang Tabelle 1“).
 * Wert: Markup aus `<textdaten>` ohne Fußnoten. Mehrdeutige Schlüssel werden mit `null` markiert.
 */
export function parseGiiAppendices(xml) {
  const result = new Map()
  for (const [norm] of xml.matchAll(/<norm\b[\s\S]*?<\/norm>/g)) {
    const enbez = norm.match(/<enbez>([\s\S]*?)<\/enbez>/)
    if (!enbez) continue
    let key = normalizeNormText(decodeEntities(enbez[1]))
    if (!/^(Anlage|Anhang)\b/.test(key)) continue
    const titel = norm.match(/<titel\b[^>]*>([\s\S]*?)<\/titel>/)
    const tabelle = titel && markupToText(titel[1]).match(/\bTabelle \d+\b/)
    if (tabelle) key = `${key} ${tabelle[0]}`
    const body = giiTextBody(norm)
    if (body === null) continue
    result.set(key, result.has(key) ? null : body)
  }
  return result
}

/** Volltext einer Anlage: Tabellenzellen getrennt durch „ | “, Tabellenzeilen durch „ ‖ “. */
export function giiAppendixText(markup) {
  const withRows = markup.replace(/<row\b[^>]*>([\s\S]*?)<\/row>/g, (_, row) => {
    const cells = rowCells(row)
    return cells.length ? ` ${escapeMarkup(cells.join(CELL_SEP))}${ROW_SEP}` : ' '
  })
  return normalizeNormText(markupToText(withRows).replace(/(\s*‖)+\s*$/, ''))
}

const LFD_NR = /^\d+[a-z]?(\.\d+[a-z]?)*$/

/** Alle nicht leeren Zellen der Zeile sind fett (`<B>`) – so setzt der Bußgeldkatalog Zwischenüberschriften. */
function isBoldRow(row) {
  const filled = [...row.matchAll(/<entry\b[^>]*?\/>|<entry\b[^>]*>([\s\S]*?)<\/entry>/g)]
    .map((m) => m[1] ?? '')
    .filter((c) => markupToText(c))
  return filled.length > 0 && filled.every((c) => /<B\b/.test(c))
}

/**
 * Abschnitt einer laufenden Nummer aus dem Bußgeldkatalog (Anlage BKatV), z. B. „246“: alle Zeilen
 * 246, 246.1, 246.2 … samt Fortsetzungszeilen ohne Nummer, davor Abschnittstitel (fahrlässig/vorsätzlich),
 * Spaltenköpfe der Tabelle und die unmittelbar vorangehenden Zwischenüberschriften (fett).
 */
export function bkatSection(markup, nr) {
  let abschnitt = ''
  let head = ''
  let headings = []
  const rows = []
  let prefix = null
  let current = null
  const re = /<Title\b[^>]*>([\s\S]*?)<\/Title>|<table\b[^>]*>|<thead\b[^>]*>([\s\S]*?)<\/thead>|<row\b[^>]*>([\s\S]*?)<\/row>/g
  for (const m of markup.matchAll(re)) {
    if (m[1] !== undefined) {
      abschnitt = markupToText(m[1])
    } else if (m[0].startsWith('<table')) {
      head = ''
      headings = []
    } else if (m[2] !== undefined) {
      head = [...m[2].matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map((r) => rowCells(r[1]).join(CELL_SEP)).filter(Boolean).join(ROW_SEP)
    } else {
      const cells = rowCells(m[3])
      if (cells.length === 0) continue
      if (!LFD_NR.test(cells[0])) {
        // Ohne Nummer: fett gesetzt = Zwischenüberschrift, sonst Fortsetzung der vorigen Zeile (z. B. lange StVO-Spalte).
        if (isBoldRow(m[3])) headings.push(cells.join(CELL_SEP))
        else if (current === nr) rows.push(cells.join(CELL_SEP))
        continue
      }
      current = cells[0].split('.')[0]
      if (current === nr) {
        if (prefix === null) prefix = [abschnitt, head, ...headings].filter(Boolean)
        rows.push(cells.join(CELL_SEP))
      }
      headings = []
    }
  }
  if (rows.length === 0) {
    const message = `Bußgeldkatalog: laufende Nummer ${nr} nicht gefunden`
    // Gar keine laufende Nummer gelesen: dann stimmt der Aufbau der Tabelle nicht, nicht die Fundstelle.
    throw current === null ? new SourceUnreadableError(message) : new NormMissingError(message)
  }
  return normalizeNormText([...prefix, ...rows].join(ROW_SEP))
}

// ---------- KBA: Bundeseinheitlicher Tatbestandskatalog ----------

/** Absoluter Link auf die Datenbank-Textdatei („bet_datenbank_…txt“) auf der KBA-Katalogseite. */
export function findKbaDatabaseUrl(html, pageUrl) {
  const links = new Set(
    [...html.matchAll(/href="([^"]*bet_datenbank[^"]*\.txt[^"]*)"/g)].map((m) => new URL(decodeEntities(m[1]), pageUrl).href),
  )
  if (links.size !== 1) throw new Error(`KBA: ${links.size} Links auf die Datenbank-Textdatei gefunden, erwartet genau einen`)
  return [...links][0]
}

const KBA_FIELDS = 30

/**
 * Parst die Datenbank-Textdatei des Tatbestandskatalogs (UTF-8, Felder durch „^“ getrennt, eine Fassung je Zeile).
 * Feldbelegung (abgeglichen mit der Druckfassung, Spalten TBNR, Tatbestandstext, FaP-Pkt, Euro, FV):
 * 0 TBNR · 1–5 Tatbestandstext · 6–7 Rechtsgrundlagen · 8 FaP-Kategorie (A/B) · 9 Punkte · 10 Euro · 11 Cent ·
 * 12 Fahrzeugart · 15 gültig bis · 16 gültig ab · 17 Fahrverbot („1 M“) · 20 Tabelle · 21/22 Tabellenwerte ·
 * 23–29 Drucktext (Tatbestandstext und Rechtsgrundlagen der Druckfassung).
 */
export function parseKbaDatabase(text) {
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line, i) => {
      const f = line.split('^')
      if (f.length !== KBA_FIELDS || !/^\d{6}$/.test(f[0])) {
        throw new Error(`KBA-Datenbank Zeile ${i + 1}: ${f.length} Felder bzw. keine TBNR (erwartet ${KBA_FIELDS} Felder)`)
      }
      const join = (a, b) => normalizeNormText(f.slice(a, b + 1).filter((v) => v.trim()).join(' '))
      return {
        tbnr: f[0],
        tatbestand: join(1, 5),
        rechtsgrundlagen: join(6, 7),
        kategorie: f[8].trim(),
        punkte: f[9].trim(),
        euro: f[10].trim(),
        cent: f[11].trim(),
        fahrzeugart: f[12].trim(),
        gueltigBis: f[15].trim(),
        gueltigAb: f[16].trim(),
        fahrverbot: f[17].trim(),
        tabelle: f[20].trim(),
        von: f[21].trim(),
        bis: f[22].trim(),
        drucktext: join(23, 29),
      }
    })
}

/** Die am Stichtag (`JJJJ-MM-TT`) gültige Fassung einer TBNR; wirft bei keiner oder mehreren. */
export function selectKbaRecord(records, tbnr, date) {
  const hits = records.filter((r) => r.tbnr === tbnr && r.gueltigAb <= date && date <= r.gueltigBis)
  if (hits.length !== 1) {
    const message = `TBNR ${tbnr}: ${hits.length} am ${date} gültige Fassungen im KBA-Katalog`
    throw hits.length === 0 && records.length > 0 ? new NormMissingError(message) : new SourceUnreadableError(message)
  }
  return hits[0]
}

/** Katalogzeile als Normtext: Tatbestand, Fahrzeugart, Tabelle, Rechtsgrundlagen, FaP-Pkt, Regelsatz, Fahrverbot, Drucktext. */
export function renderKbaRecord(r) {
  const parts = [`TBNR ${r.tbnr} (gültig ab ${r.gueltigAb}): ${r.tatbestand}`]
  if (r.fahrzeugart) parts.push(`Fahrzeugart: ${r.fahrzeugart}.`)
  // Tabellenwerte unverändert: ihre Bedeutung hängt von der Tabelle ab (z. B. km/h-Bereich oder Geschwindigkeit/Abstandszehntel).
  if (r.tabelle) parts.push(`Tabelle ${r.tabelle} (Tabellenwerte ${r.von}; ${r.bis}).`)
  parts.push(`Rechtsgrundlagen: ${r.rechtsgrundlagen.replace(/;$/, '')}.`)
  parts.push(`FaP-Kategorie: ${r.kategorie || 'keine'}. Punkte: ${r.punkte || '0'}.`)
  parts.push(`Regelsatz: ${r.euro},${r.cent || '00'} €.`)
  const fv = r.fahrverbot.match(/^(\d+) M$/)
  if (r.fahrverbot && !fv) throw new Error(`TBNR ${r.tbnr}: Fahrverbot „${r.fahrverbot}“ nicht lesbar`)
  parts.push(`Fahrverbot: ${fv ? `${fv[1]} ${fv[1] === '1' ? 'Monat' : 'Monate'}` : 'keins'}.`)
  // Drucktext wie in der Druckfassung (Zeilen unverändert, Silbentrennung bleibt), enthält z. B. „(81 - 100 km/h)“.
  if (r.drucktext) parts.push(`Drucktext: ${r.drucktext}`)
  return normalizeNormText(parts.join(' '))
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

/** Artikelnummer aus der Überschrift der Dokumentseite (`<div class="absatz paranr">Art. 13</div>`), sonst `null`. */
function bayernArticleNumber(html) {
  const m = html.match(/<div class="paraheading">\s*<div class="absatz paranr">([\s\S]*?)<\/div>/)
  return m ? (markupToText(m[1]).match(/^Art\.? ?(\d+[a-z]?)$/)?.[1] ?? null) : null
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
  if (start < 0) {
    const message = `EUR-Lex: Artikel ${article} nicht gefunden`
    throw html.includes('<div class="eli-subdivision" id="art_')
      ? new NormMissingError(message)
      : new SourceUnreadableError(message)
  }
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
  if (res.status !== 200) throw new SourceUnreadableError(`Abruf ${url}: HTTP ${res.status}`)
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
  const zip = new Uint8Array(await res.arrayBuffer())
  return readSource(() => {
    const files = unzipSync(zip)
    const xmlName = Object.keys(files).find((n) => n.toLowerCase().endsWith('.xml'))
    if (!xmlName) throw new Error(`${source.url}: keine XML-Datei im ZIP`)
    const xml = new TextDecoder('utf-8').decode(files[xmlName])
    const law = { norms: parseGiiXml(xml), appendices: parseGiiAppendices(xml) }
    if (law.norms.size === 0 && law.appendices.size === 0) throw new Error(`${source.url}: keine Normen im XML gefunden`)
    return law
  })
}

/**
 * Fundstelle einer Anlage bzw. eines Anhangs: „Anlage 13 FeV“, „Anlage BKatV Nr. 246“ (Abschnitt einer
 * laufenden Nummer des Bußgeldkatalogs), „Anhang BKatV Tabelle 1“. `null`, wenn keine solche Fundstelle.
 */
function parseAppendixRef(ref) {
  const m = String(ref).match(
    /^\s*(Anlage|Anhang)(?:\s+(\d+[a-z]?))?\s+[A-Za-zÄÖÜäöüß][^\s]*(?:\s+Nr\.\s*(\d+[a-z]?)|\s+(Tabelle\s+\d+))?\s*$/,
  )
  if (!m) return null
  return { key: [m[1], m[2], m[4]].filter(Boolean).join(' '), nr: m[3] }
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
  const body = await res.text()
  return readSource(() => latestConsolidatedCelex(JSON.parse(body), prefix))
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
  throw new SourceUnreadableError(`Cellar ${celex}: zu viele Weiterleitungen`)
}

/** Quellkennung eines Gesetzes, z. B. „gii:stgb“, „bayern:BayPAG“, „eu:02019R0947“ oder „kba“. */
export function sourceForLaw(law) {
  const source = SOURCES[law]
  if (!source) throw new Error(`Unbekanntes Gesetz „${law}“ (bekannt: ${Object.keys(SOURCES).join(', ')})`)
  if (source.type === 'gii') return `gii:${source.code}`
  if (source.type === 'bayern') return `bayern:${source.doc}`
  if (source.type === 'eurlex') return `eu:${source.consolidatedPrefix}`
  return 'kba'
}

/** Gegenstück zu `sourceForLaw`: liest eine Quellkennung, auch für Gesetze ohne Eintrag in `SOURCES`. */
function parseSourceId(id) {
  if (id === 'kba') return SOURCES.TBNR
  const [, type, name] = String(id).match(/^(gii|bayern|eu):([\w.-]+)$/) ?? []
  if (type === 'gii') return GII(name)
  if (type === 'bayern') return BAYERN(name)
  if (type === 'eu') return { type: 'eurlex', consolidatedPrefix: name }
  throw new Error(`Unbekannte Quelle „${id}“ (erwartet „gii:…“, „bayern:…“, „eu:…“ oder „kba“)`)
}

/**
 * Holt den amtlichen Text einer ganzen Norm (Paragraf bzw. Artikel).
 * @param {{law: string, ref: string}} spec  z. B. {law: 'StGB', ref: '§ 242 StGB'}
 * Fundstellen: „§ 242 StGB“, „Art. 13 PAG“; bei GII-Gesetzen auch „Anlage 13 FeV“, „Anlage BKatV Nr. 246“,
 * „Anhang BKatV Tabelle 1“; beim KBA-Katalog (law „TBNR“) „TBNR 123624“ (am Stichtag `date` gültige Fassung).
 * @param {{fetch?, sleep?, cache?: Map, tries?: number, date?: string}} [opts]  Test-Hooks; `cache` hält geladene Quellen pro Lauf.
 * Ohne `cache` gilt ein modulweiter Cache ohne Verfall (für die kurzlebige CLI). Aufrufer in langlebigen Prozessen
 * (Edge Function) müssen je Aufruf `cache: new Map()` übergeben, sonst vergleichen sie gegen alte Dokumente.
 * @returns {Promise<{ref: string, source_url: string, text: string, text_hash: string}>}
 */
export async function fetchNorm({ law, ref }, opts = {}) {
  return fetchNormBySource({ source: sourceForLaw(law), ref }, opts)
}

/**
 * Wie `fetchNorm`, aber über die Quellkennung (Spalte `norms.source`) statt über den Gesetzesnamen.
 * Wirft `NormMissingError`, `SourceUnreadableError` oder – bei Netzfehlern – den Fehler aus `fetchWithRetry`.
 * @param {{source: string, ref: string}} spec  z. B. {source: 'gii:stgb', ref: '§ 242 StGB'}
 * @param {object} [opts]  wie bei `fetchNorm`; in langlebigen Prozessen (Edge Function) je Aufruf `cache: new Map()` übergeben.
 */
export async function fetchNormBySource({ source: sourceId, ref }, opts = {}) {
  const source = parseSourceId(sourceId)
  const cache = opts.cache ?? defaultCache
  const appendixRef = source.type === 'gii' ? parseAppendixRef(ref) : null
  let text
  let sourceUrl

  if (source.type === 'kba') {
    const m = String(ref).match(/^TBNR (\d{6})$/)
    if (!m) throw new Error(`Fundstelle nicht lesbar: „${ref}“ (erwartet „TBNR 123456“)`)
    const html = await cached(cache, source.pageUrl, async () =>
      (await expectOk(await fetchWithRetry(source.pageUrl, opts), source.pageUrl)).text(),
    )
    sourceUrl = readSource(() => findKbaDatabaseUrl(html, source.pageUrl))
    const records = await cached(cache, sourceUrl, async () => {
      const body = await (await expectOk(await fetchWithRetry(sourceUrl, opts), sourceUrl)).text()
      return readSource(() => parseKbaDatabase(body))
    })
    const date = opts.date ?? new Date().toISOString().slice(0, 10)
    text = readSource(() => renderKbaRecord(selectKbaRecord(records, m[1], date)))
  } else if (appendixRef) {
    const { key, nr } = appendixRef
    sourceUrl = source.url
    const { appendices } = await cached(cache, sourceUrl, () => loadGiiLaw(source, opts))
    const markup = appendices.get(key)
    if (markup === undefined) throw new NormMissingError(`${ref}: ${key} nicht in ${sourceUrl} gefunden`)
    if (markup === null) throw new SourceUnreadableError(`${ref}: ${key} ist in ${sourceUrl} mehrdeutig`)
    text = readSource(() => (nr ? bkatSection(markup, nr) : giiAppendixText(markup)))
  } else if (source.type === 'gii') {
    const { kind, number } = parseRef(ref)
    sourceUrl = source.url
    const { norms } = await cached(cache, sourceUrl, () => loadGiiLaw(source, opts))
    const keys = kind === '§' ? [`§ ${number}`] : [`Art. ${number}`, `Art ${number}`]
    const key = keys.find((k) => norms.has(k))
    if (!key) {
      const message = `${ref}: ${keys[0]} nicht in ${sourceUrl} gefunden`
      throw norms.size > 0 ? new NormMissingError(message) : new SourceUnreadableError(message)
    }
    text = norms.get(key)
  } else if (source.type === 'bayern') {
    const { number } = parseRef(ref)
    sourceUrl = `https://www.gesetze-bayern.de/Content/Document/${source.doc}-${number}`
    const html = await cached(cache, sourceUrl, async () =>
      (await expectOk(await fetchWithRetry(sourceUrl, opts), sourceUrl)).text(),
    )
    const heading = bayernArticleNumber(html)
    if (heading !== number) {
      throw new SourceUnreadableError(`${ref}: Überschrift in ${sourceUrl} passt nicht (gefunden: Art. ${heading ?? '?'})`)
    }
    text = readSource(() => parseBayernHtml(html))
  } else {
    const { number } = parseRef(ref)
    const celex = await cached(cache, `sparql:${source.consolidatedPrefix}`, () =>
      findLatestConsolidatedCelex(source.consolidatedPrefix, opts),
    )
    sourceUrl = eurLexUrl(celex)
    const html = await cached(cache, sourceUrl, () => loadCellarHtml(celex, opts))
    // volle Nummer: „4a“ darf nie still den Text von Art. 4 liefern
    text = readSource(() => parseEurLexArticle(html, number))
  }

  text = normalizeNormText(text)
  if (text.length < MIN_TEXT_LENGTH) {
    throw new NormMissingError(`${ref}: Normtext kürzer als ${MIN_TEXT_LENGTH} Zeichen („${text}“) – Fehlerseite oder aufgehoben?`)
  }
  return { ref, source_url: sourceUrl, text, text_hash: hashNormText(text) }
}
