import { createHash } from 'node:crypto'
import { hashNormText, normalizeNormText } from './norm-text.mjs'
import { SOURCES, sourceForLaw } from './sources.mjs'

/** Quellkennung wie in norms.source (siehe sourceForLaw). */
export const SOURCE_ID = /^(kba|(gii|bayern|eu):[\w.-]+)$/

/**
 * Quelle eines vom Admin angelegten Gesetzes (nicht in LAWS/SOURCES): gesetze-im-internet.de, gesetze-bayern.de
 * oder EUR-Lex. Der KBA-Katalog gehört nur zum Tatbestandskatalog.
 */
export const NEW_LAW_SOURCE = /^(gii|bayern|eu):[\w.-]+$/

/** Die 15 short_names aus supabase/seed_katalog.sql. */
export const LAWS = [
  'PAG', 'StPO', 'StGB', 'BtMG', 'StVG', 'StVO', 'TBNR', 'OWiG',
  'BayVersG', 'AufenthG', 'AsylG', 'FreizügG/EU', 'LuftVG', 'LuftVO', 'EU 2019/947',
]

const EINGRIFFSRECHT = new Set(['PAG', 'StPO'])
const PLACEHOLDER_FRONT = 'Testkarte – wird ersetzt'
const LOAD_LOCK_MESSAGE = 'Ladesperre: Gesetz hat bereits Karten, Laden nur für Gesetze ohne Karten: '
const NORM_EXISTS_MESSAGE = 'Norm existiert mit anderem Text oder anderer Quelle: Änderungen nur über apply_manual_check'
const CARD_EXISTS_MESSAGE = 'Anhängen abgebrochen: Karte existiert bereits mit gleicher Vorderseite im Gesetz '
const NORM_HASH_MESSAGE = 'Anhängen abgebrochen: Normtext passt nicht zum text_hash (SQL unverändert übergeben?)'
const NORM_MISSING_MESSAGE = 'Anhängen abgebrochen: Norm fehlt oder hat anderen Text (erst die Normteile laden)'
const CARDS_SUM_MESSAGE = 'Anhängen abgebrochen: Prüfsumme der Karten passt nicht (SQL unverändert übergeben?)'
// Trennzeichen der Kartenprüfsumme (ASCII Unit/Record/Group Separator); in Kartentexten verboten.
const US = String.fromCharCode(31)
const RS = String.fromCharCode(30)
const GS = String.fromCharCode(29)
const CONTROL = /[\u0000-\u001f]/
/** Byteweise Ordnung wie `collate "C"` in Postgres (UTF-8-Bytes). */
const byteOrder = (a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))

/**
 * Prüfsumme über alle Karten in Dateireihenfolge: je Karte kind, front, back, explanation, norm_ref und die
 * Normen (eindeutig, byteweise sortiert), getrennt durch US/RS/GS; sha256 hex über UTF-8. Das Anhänge-SQL
 * berechnet denselben Wert aus den eingefügten Zeilen (samt card_norms) und bricht bei Abweichung ab.
 */
export function cardsChecksum(cards) {
  const s = cards
    .map((c) => [c.kind, c.front, c.back, c.explanation, c.norm_ref, [...new Set(c.norms)].sort(byteOrder).join(RS)].join(US))
    .join(GS)
  return createHash('sha256').update(s, 'utf8').digest('hex')
}

/** Kartenanzahl einer Datei: Neuaufbau eines Gesetzes 20–30, Anhängen an ein Gesetz mit Karten 1–150. */
const CARD_COUNT = { load: [20, 30], append: [1, 150] }
const isText = (v) => typeof v === 'string' && v.trim() !== ''

/** Erlaubter Fallanteil (0..1) je Gesetz: [min, max]. */
function fallRange(law) {
  if (law === 'TBNR') return [0, 0]
  if (EINGRIFFSRECHT.has(law)) return [0.4, 0.6]
  return [0.25, 0.4]
}

/**
 * Quelle eines Gesetzes für fetch-norms.mjs und die Kartendatei: bekannte Gesetze aus SOURCES (eine angegebene
 * Quelle muss passen), neue Gesetze (vom Admin angelegt) nur mit angegebener Quelle gii:…, bayern:… oder eu:….
 * @param {string} law  short_name
 * @param {string} [source]  z. B. 'gii:waffg_2002' (bei fetch-norms.mjs `--source`)
 */
export function resolveLawSource(law, source) {
  if (SOURCES[law]) {
    const known = sourceForLaw(law)
    if (source !== undefined && source !== known) throw new Error(`Quelle „${source}“ passt nicht zu ${law} (${known})`)
    return known
  }
  if (typeof source !== 'string' || !NEW_LAW_SOURCE.test(source)) {
    throw new Error(`Gesetz „${law}“ ist nicht fest hinterlegt: amtliche Quelle mit --source angeben (gii:<kürzel>, bayern:<dokument> oder eu:<celex>)`)
  }
  return source
}

/**
 * Führt eine Kartendatei ohne eigene Normen mit der Datei von fetch-norms.mjs zusammen ({law, source, norms}),
 * damit kein Normtext abgetippt wird. Übernommen werden nur die Normen, auf die eine Karte verweist.
 * Hat die Kartendatei eigene Normen, bleibt sie unverändert.
 */
export function mergeNormsFile(data, normsData) {
  if (!data || typeof data !== 'object' || Array.isArray(data.norms)) return data
  if (!normsData || !Array.isArray(normsData.norms)) throw new Error('Kartendatei ohne norms und keine Normdatei von fetch-norms.mjs')
  if (normsData.law !== data.law) throw new Error(`Normdatei gehört zu „${normsData.law}“, nicht zu „${data.law}“`)
  const used = new Set((data.cards ?? []).flatMap((c) => (Array.isArray(c?.norms) ? c.norms : [])))
  const out = { ...data, norms: normsData.norms.filter((n) => used.has(n.ref)) }
  if (out.source === undefined && normsData.source !== undefined) out.source = normsData.source
  return out
}

/**
 * Prüft eine Kartendatei. Liefert Fehlertexte; leer = gültig.
 * @param {{append?: boolean}} [opts]  `append`: Karten werden an ein Gesetz mit Karten angehängt (1–150 statt 20–30).
 */
export function validateLawFile(data, { append = false } = {}) {
  const errors = []
  if (!data || typeof data !== 'object') return ['Datei ist kein Objekt']
  const law = data.law
  // Bekannte Gesetze haben eine feste Quelle; ein vom Admin angelegtes Gesetz (I1) braucht `source` in der Datei.
  // Ob das Gesetz in public.laws steht, prüft das Lade-SQL.
  const isNew = !LAWS.includes(law)
  if (typeof law !== 'string' || law.trim() === '') errors.push('law fehlt')
  else if (isNew || data.source !== undefined) {
    try {
      resolveLawSource(law, data.source)
    } catch (err) {
      errors.push(`source: ${err.message}`)
    }
  }
  const norms = Array.isArray(data.norms) ? data.norms : []
  const cards = Array.isArray(data.cards) ? data.cards : []
  if (!Array.isArray(data.norms)) errors.push('norms fehlt oder ist kein Array')
  if (!Array.isArray(data.cards)) errors.push('cards fehlt oder ist kein Array')

  const [minCards, maxCards] = append ? CARD_COUNT.append : CARD_COUNT.load
  if (cards.length < minCards || cards.length > maxCards) errors.push(`Kartenanzahl ${cards.length}, erlaubt sind ${minCards}–${maxCards}`)

  const refs = new Set()
  norms.forEach((n, i) => {
    const label = `Norm ${n?.ref ?? '#' + (i + 1)}`
    if (!isText(n?.ref)) errors.push(`Norm #${i + 1}: ref fehlt`)
    else if (refs.has(n.ref)) errors.push(`${label}: ref doppelt`)
    else refs.add(n.ref)
    if (!isText(n?.source_url)) errors.push(`${label}: source_url fehlt`)
    // Nur das Format; fehlt die Angabe im Tatbestandskatalog, bricht buildLoadBlock mit Hinweis ab.
    if (n?.source !== undefined && !(typeof n.source === 'string' && SOURCE_ID.test(n.source))) {
      errors.push(`${label}: source „${n.source}“ unlesbar (erwartet gii:…, bayern:…, eu:… oder kba)`)
    } else if (isNew && n?.source !== undefined && !NEW_LAW_SOURCE.test(n.source)) {
      errors.push(`${label}: source „${n.source}“ ist für ein neues Gesetz nicht erlaubt (nur gii:…, bayern:…, eu:…)`)
    }
    if (typeof n?.text !== 'string' || n.text.length < 40) {
      errors.push(`${label}: Text fehlt oder kürzer als 40 Zeichen`)
    } else if (n.text_hash !== hashNormText(n.text)) {
      errors.push(`${label}: text_hash passt nicht zum Text`)
    }
  })

  let falls = 0
  const fronts = new Set()
  const standRe = /\bStand\b/
  const dateRe = /\d{1,2}\.\d{1,2}\.\d{4}/
  cards.forEach((c, i) => {
    const id = `Karte ${i + 1}`
    if (c?.kind !== 'wissen' && c?.kind !== 'fall') errors.push(`${id}: kind „${c?.kind}“ ungültig`)
    if (c?.kind === 'fall') falls++
    for (const f of ['front', 'back', 'explanation', 'norm_ref']) {
      if (!isText(c?.[f])) errors.push(`${id}: ${f} ist leer`)
    }
    if (typeof c?.front === 'string' && c.front.length > 400) errors.push(`${id}: front länger als 400 Zeichen`)
    if (typeof c?.back === 'string' && c.back.length > 700) errors.push(`${id}: back länger als 700 Zeichen`)
    if (!Array.isArray(c?.norms) || c.norms.length === 0) {
      errors.push(`${id}: keine Norm angegeben`)
    } else {
      for (const r of c.norms) if (!refs.has(r)) errors.push(`${id}: unbekannte Norm „${r}“`)
    }
    if (isText(c?.front)) {
      if (fronts.has(c.front)) errors.push(`${id}: front doppelt`)
      fronts.add(c.front)
    }
    for (const f of ['front', 'back', 'explanation', 'norm_ref']) {
      const v = c?.[f]
      if (typeof v !== 'string') continue
      if (standRe.test(v)) errors.push(`${id}: ${f} enthält „Stand“`)
      if (dateRe.test(v)) errors.push(`${id}: ${f} enthält ein Datum`)
    }
    if (law === 'TBNR' && typeof c?.back === 'string') {
      if (!/\b\d{6}\b/.test(c.back)) errors.push(`${id}: back ohne sechsstellige Tatbestandsnummer`)
      if (!c.back.includes('€')) errors.push(`${id}: back ohne „€“`)
    }
  })

  if (cards.length > 0 && typeof law === 'string') {
    const share = falls / cards.length
    const [min, max] = fallRange(law)
    if (share < min - 1e-9 || share > max + 1e-9) {
      errors.push(
        `Fallanteil ${Math.round(share * 100)} % (${falls}/${cards.length}), erlaubt ${Math.round(min * 100)}–${Math.round(max * 100)} %`,
      )
    }
  }

  if (law === 'TBNR' && !norms.some((n) => n?.ref === 'BKatV' || String(n?.ref).startsWith('Anlage BKatV'))) {
    errors.push('TBNR: keine Norm „BKatV“ bzw. „Anlage BKatV …“')
  }
  return errors
}

/**
 * Wählt ein Dollar-Quoting-Tag `$<prefix>$`, `$<prefix>1$`, … das in keinem Text vorkommt.
 * Geprüft wird `$text$`, damit auch Tags, die erst über die Textgrenze zum Delimiter
 * würden (Text endet auf `$c`, beginnt mit `c$`), ausgeschlossen sind.
 */
export function pickTag(texts, prefix) {
  const padded = texts.map((t) => `$${t}$`)
  for (let i = 0; ; i++) {
    const tag = `$${prefix}${i === 0 ? '' : i}$`
    if (!padded.some((t) => t.includes(tag))) return tag
  }
}

/**
 * Quelle einer Norm für norms.source (Spalte ist not null): angegebene `source`, sonst die Quelle des
 * Gesetzes (bekannt aus SOURCES oder, bei einem neuen Gesetz, `source` der Datei). Der Tatbestandskatalog mischt Quellen: dort ohne Angabe nur „TBNR nnnnnn“ (→ kba).
 */
export function normSource(law, norm, lawSource) {
  if (norm.source !== undefined) {
    if (typeof norm.source !== 'string' || !SOURCE_ID.test(norm.source)) throw new Error(`${norm.ref}: source „${norm.source}“ unlesbar`)
    return norm.source
  }
  if (law === 'TBNR') {
    if (/^TBNR \d{6}$/.test(String(norm.ref))) return 'kba'
    throw new Error(`${norm.ref}: im Tatbestandskatalog muss die Norm ihre source angeben (z. B. gii:stvo_2013)`)
  }
  return resolveLawSource(law, lawSource)
}

/**
 * Inneres plpgsql-Block-Statement (`declare … begin … end;`) ohne äußeren do-Wrapper.
 * Wirft per exception, wenn das Gesetz in public.laws fehlt.
 * Ladesperre: Hat das Gesetz schon echte Karten (nicht nur Platzhalter), bricht das SQL vor dem Löschen ab.
 * Nur mit `{rebuild: true}` (bewusster Neuaufbau, nie in der täglichen Sitzung) entfällt die Sperre.
 * Mit `{append: true}` werden die Karten an ein Gesetz mit Karten angehängt: keine Ladesperre, nichts wird
 * gelöscht oder geändert (auch nicht der Status des Gesetzes); gibt es schon eine Karte mit gleicher Vorderseite,
 * bricht das SQL vor dem ersten Einfügen ab. Neue Normen wie sonst (M5).
 * @param {object} data
 * @param {{rebuild?: boolean, append?: boolean}} [opts]
 */
export function buildLoadBlock(data, { rebuild = false, append = false, part } = {}) {
  if (rebuild && append) throw new Error('append und rebuild schließen sich aus')
  if (part !== undefined && (!append || (part !== 'norms' && part !== 'cards'))) throw new Error(`part „${part}“ nur beim Anhängen (norms|cards)`)
  if (append) {
    for (const n of data.norms ?? []) {
      if (normalizeNormText(n.text) !== n.text) throw new Error(`${n.ref}: Normtext ist nicht normalisiert`)
    }
    for (const c of data.cards ?? []) {
      for (const v of [c.kind, c.front, c.back, c.explanation, c.norm_ref, ...c.norms]) {
        if (CONTROL.test(String(v))) throw new Error(`Karte „${c.front}“: Steuerzeichen im Text`)
      }
    }
  }
  // Teile (buildAppendBatches): ein Normteil legt nur Normen an, ein Kartenteil nur Karten und prüft seine Normen.
  const norms = part === 'cards' ? [] : (data.norms ?? [])
  const cards = part === 'norms' ? [] : (data.cards ?? [])
  const needed = part === 'cards' ? neededNorms(data, cards) : []
  const texts = [
    ...needed.flatMap((n) => [n.ref, n.text_hash]),
    NORM_MISSING_MESSAGE,
    data.law,
    ...norms.flatMap((n) => [n.ref, normSource(data.law, n, data.source), n.source_url, n.text, n.text_hash]),
    ...cards.flatMap((c) => [c.kind, c.front, c.back, c.explanation, c.norm_ref, ...c.norms]),
    PLACEHOLDER_FRONT,
    LOAD_LOCK_MESSAGE + data.law,
    NORM_EXISTS_MESSAGE,
    CARD_EXISTS_MESSAGE + data.law,
    NORM_HASH_MESSAGE,
    CARDS_SUM_MESSAGE,
  ].map(String)
  const t = pickTag(texts, 'c')
  const q = (s) => `${t}${s}${t}`
  const lawSel = `(select id from public.laws where short_name = ${q(data.law)})`

  const out = []
  out.push(append ? "declare v_law uuid; v_card uuid; v_ids uuid[] := '{}';" : 'declare v_law uuid; v_card uuid;')
  out.push('begin')
  out.push(`  select id into v_law from public.laws where short_name = ${q(data.law)};`)
  out.push(`  if v_law is null then raise exception ${q('Gesetz fehlt in public.laws: ' + data.law)}; end if;`)
  if (append) {
    // 0. Anhängen: keine Ladesperre, kein Entfernen von Platzhaltern; doppelte Vorderseiten brechen ab.
    if (cards.length > 0) {
      out.push(
        `  if exists (select 1 from public.cards where law_id = v_law and front = any (array[${cards.map((c) => q(c.front)).join(', ')}]::text[])) then raise exception ${q(CARD_EXISTS_MESSAGE + data.law)}; end if;`,
      )
    }
  } else if (!rebuild) {
    // 0./1. Ladesperre und Entfernen der Platzhalter in public.clear_placeholder_cards (0009): Hat das Gesetz
    // echte Karten, bricht sie ab. So enthält das Lade-SQL keinen löschenden Befehl.
    out.push(
      `  if exists (select 1 from public.cards where law_id = v_law and front <> ${q(PLACEHOLDER_FRONT)}) then raise exception ${q(LOAD_LOCK_MESSAGE + data.law)}; end if;`,
    )
    out.push('  perform public.clear_placeholder_cards(v_law);')
  } else {
    // Bewusster Neuaufbau (nur Admin, nie die tägliche Sitzung): alle Karten des Gesetzes ersetzen (card_norms per cascade)
    out.push(`  delete from public.cards where law_id = ${lawSel};`)
  }
  // 2. Normen: nur neue anlegen (M5). Eine bestehende Norm wird nie überschrieben; weicht ihr Text oder ihre
  // Quelle ab, bricht das SQL ab (Textänderungen nur über apply_manual_check/take_over_norm).
  if (norms.length > 0) {
    out.push('  insert into public.norms (law_id, ref, source, source_url, text, text_hash, fetched_at) values')
    out.push(
      norms
        .map((n) => `    (v_law, ${q(n.ref)}, ${q(normSource(data.law, n, data.source))}, ${q(n.source_url)}, ${q(n.text)}, ${q(n.text_hash)}, now())`)
        .join(',\n'),
    )
    out.push('  on conflict (law_id, ref) do nothing;')
    out.push(
      `  if exists (select 1 from (values ${norms.map((n) => `(${q(n.ref)}, ${q(n.text_hash)}, ${q(normSource(data.law, n, data.source))})`).join(', ')}) v(ref, h, s)`,
      '             join public.norms n on n.law_id = v_law and n.ref = v.ref',
      `            where n.text_hash <> v.h or n.source <> v.s) then raise exception ${q(NORM_EXISTS_MESSAGE)}; end if;`,
    )
    if (append) {
      // T4: Ein Übertragungsfehler im Normtext fällt auf, weil der gespeicherte Text nicht mehr zum Hash passt.
      out.push(
        `  if exists (select 1 from public.norms n where n.law_id = v_law and n.ref = any (array[${norms.map((n) => q(n.ref)).join(', ')}]::text[]) and encode(sha256(convert_to(n.text, 'UTF8')), 'hex') <> n.text_hash) then raise exception ${q(NORM_HASH_MESSAGE)}; end if;`,
      )
    }
  }
  // Kartenteil: alle benötigten Normen müssen mit dem erwarteten Text vorhanden sein.
  if (needed.length > 0) {
    out.push(
      `  if (select count(*) from (values ${needed.map((n) => `(${q(n.ref)}, ${q(n.text_hash)})`).join(', ')}) v(ref, h)`,
      "             join public.norms n on n.law_id = v_law and n.ref = v.ref and n.text_hash = v.h and encode(sha256(convert_to(n.text, 'UTF8')), 'hex') = v.h)",
      `     <> ${needed.length} then raise exception ${q(NORM_MISSING_MESSAGE)}; end if;`,
    )
  }
  // 3. + 4. Karten und Verknüpfungen
  for (const c of cards) {
    out.push(
      `  insert into public.cards (law_id, kind, front, back, explanation, norm_ref) values (v_law, ${q(c.kind)}, ${q(c.front)}, ${q(c.back)}, ${q(c.explanation)}, ${q(c.norm_ref)}) returning id into v_card;`,
    )
    out.push(
      `  insert into public.card_norms (card_id, norm_id) select v_card, id from public.norms where law_id = v_law and ref = any (array[${c.norms.map(q).join(', ')}]::text[]);`,
    )
    if (append) out.push('  v_ids := v_ids || v_card;')
  }
  if (append && cards.length > 0) {
    // T4: Prüfsumme über die eingefügten Karten samt verknüpften Normen, wie cardsChecksum sie berechnet.
    out.push(
      '  if (select encode(sha256(convert_to(string_agg(concat_ws(chr(31), c.kind, c.front, c.back, c.explanation, c.norm_ref,',
      "             coalesce((select string_agg(n.ref, chr(30) order by n.ref collate \"C\") from public.card_norms cn join public.norms n on n.id = cn.norm_id where cn.card_id = c.id), '')),",
      "           chr(29) order by o.ord), 'UTF8')), 'hex')",
      '        from unnest(v_ids) with ordinality o(id, ord) join public.cards c on c.id = o.id)',
      `     is distinct from '${cardsChecksum(cards)}' then raise exception ${q(CARDS_SUM_MESSAGE)}; end if;`,
    )
  }
  // 5. Gesetz sichtbar machen (vom Admin angelegte Gesetze stehen auf pending_generation); beim Anhängen nicht
  if (!append) out.push("  update public.laws set status = 'active' where id = v_law;")
  out.push('end;')
  return out.join('\n')
}

/** Vollständiges, atomares Lade-SQL (`do $load$ … $load$;`). */
export function buildLoadSql(data, opts = {}) {
  const block = buildLoadBlock(data, opts)
  const t = pickTag([block], 'load') // der Block enthält alle Texte samt inneren Tags
  return `do ${t}\n${block}\n${t};\n`
}

/** Normen der Datei, auf die die Karten verweisen (in Reihenfolge der Datei). */
function neededNorms(data, cards) {
  const refs = new Set(cards.flatMap((c) => c.norms))
  const found = (data.norms ?? []).filter((n) => refs.has(n.ref))
  if (found.length !== refs.size) throw new Error(`Karten verweisen auf Normen, die in der Datei fehlen: ${[...refs].filter((r) => !found.some((n) => n.ref === r)).join(', ')}`)
  return found
}

/**
 * Anhänge-SQL in Teilen von höchstens `maxBytes` (UTF-8) für Werkzeuge, die SQL nur in begrenzter Länge
 * annehmen. Jeder Teil ist ein eigener atomarer `do`-Block. Erst die Normteile (nur Normen: on conflict do
 * nothing, M5, sha256-Prüfung; erneutes Laden schadet nicht), dann die Kartenteile (prüfen ihre Normen samt
 * Hash, brechen bei schon vorhandener Vorderseite ab, fügen Karten und Verknüpfungen ein und prüfen ihre eigene
 * Prüfsumme). Eine einzelne Norm über der Grenze bekommt einen eigenen, größeren Teil.
 * @returns {{kind: 'norms'|'cards', sql: string, refs?: string[], cards?: object[]}[]}
 */
export function buildAppendBatches(data, { maxBytes = 35000 } = {}) {
  buildLoadSql(data, { append: true }) // prüft alle Eingaben wie das ungeteilte Anhängen
  const size = (sql) => Buffer.byteLength(sql, 'utf8')
  const pack = (items, make) => {
    const batches = []
    let current = []
    for (const item of items) {
      if (current.length > 0 && size(make([...current, item])) > maxBytes) {
        batches.push(current)
        current = []
      }
      current.push(item)
    }
    if (current.length > 0) batches.push(current)
    return batches
  }
  const normSql = (norms) => buildLoadSql({ ...data, norms }, { append: true, part: 'norms' })
  const cardSql = (cards) => buildLoadSql({ ...data, cards }, { append: true, part: 'cards' })
  return [
    ...pack(data.norms ?? [], normSql).map((norms) => ({ kind: 'norms', refs: norms.map((n) => n.ref), sql: normSql(norms) })),
    ...pack(data.cards ?? [], cardSql).map((cards) => ({ kind: 'cards', cards, sql: cardSql(cards) })),
  ]
}
