// Abruf amtlicher Normtexte für die wöchentliche Claude-Sitzung: gesetze-im-internet.de antwortet nur zeitweise
// (etwa 30–50 % der Downloads gelingen). Deshalb je Quelle wiederholen, bis zu 20 Minuten; danach für die fünf
// Gesetze aus NEURIS_LAWS die Ersatzquelle rechtsinformationen.bund.de.
// Node: nur mit NODE_USE_ENV_PROXY=1 (sonst geht fetch nicht über den Proxy).
import { fetchNormBySource, NormMissingError, SourceUnreadableError } from '../content/sources.mjs'
import { fetchNormFromNeuris, NEURIS_LAWS } from '../../supabase/functions/_shared/norms/neuris.mjs'

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const asError = (e) => (e instanceof Error ? e : new Error(String(e)))
const isMissing = (e) => e instanceof NormMissingError

/**
 * Versucht alle Fundstellen; wiederholt nur die mit vorübergehendem Fehler (alles außer NormMissingError),
 * mit wachsender Pause, solange die Frist reicht. Jeder Durchgang nutzt einen neuen Cache.
 */
async function retryLoop(refs, fetchOne, { deadlineMs, now, sleep, firstWaitMs, maxWaitMs, log, label }) {
  const start = now()
  const results = new Map()
  let pending = refs
  let wait = firstWaitMs
  for (let attempt = 1; ; attempt++) {
    const cache = new Map()
    const round = await Promise.all(
      pending.map(async (ref) => {
        try {
          return { ref, result: await fetchOne(ref, cache) }
        } catch (error) {
          return { ref, error: asError(error) }
        }
      }),
    )
    for (const r of round) results.set(r.ref, r)
    pending = round.filter((r) => r.error && !isMissing(r.error)).map((r) => r.ref)
    if (pending.length === 0) break
    if (now() - start + wait > deadlineMs) {
      log(`${label}: ${pending.length} Fundstellen nach ${attempt} Versuchen nicht erreichbar (${results.get(pending[0]).error.message})`)
      break
    }
    log(`${label}: Versuch ${attempt}: ${pending.length} offen, nächster Versuch in ${Math.round(wait / 1000)} s`)
    await sleep(wait)
    wait = Math.min(wait * 2, maxWaitMs)
  }
  return refs.map((ref) => results.get(ref))
}

/**
 * Holt alle Fundstellen einer Quelle.
 * @param {string} source  z. B. 'gii:stgb'
 * @param {string[]} refs
 * @returns {Promise<Array<{ref: string, via: string|null, result?: {text: string, text_hash: string, source_url: string}, error?: Error}>>}
 *   `via` ist die Quelle, deren Dokument gelesen wurde (auch bei fehlender Norm): 'gii', 'neuris' bzw. bei
 *   anderen Quellen deren Typ ('bayern', 'eu', 'kba'); null, wenn kein Dokument gelesen wurde.
 *   Eine Norm, die nur die Ersatzquelle nicht findet, gilt nie als fehlend (nur gesetze-im-internet.de
 *   kann einen Wegfall belegen): Fehler `SourceUnreadableError`, also „ungeprüft“.
 */
export async function fetchSourceWithRetry(source, refs, opts = {}) {
  const {
    fetchNorm = fetchNormBySource,
    fetchFallback = fetchNormFromNeuris,
    fallbackSources = NEURIS_LAWS,
    deadlineMs = 20 * 60_000,
    fallbackDeadlineMs = 5 * 60_000,
    now = Date.now,
    sleep = defaultSleep,
    firstWaitMs = 15_000,
    maxWaitMs = 120_000,
    log = () => {},
    fetchOpts = { tries: 2, timeoutMs: 90_000 },
  } = opts
  const loop = { now, sleep, firstWaitMs, maxWaitMs, log }
  // Kennung der gelesenen Quelle: 'gii' für gesetze-im-internet.de, sonst der Quelltyp (bayern, eu, kba).
  const primaryVia = source.startsWith('gii:') ? 'gii' : source.split(':')[0]
  const primary = await retryLoop(
    refs,
    (ref, cache) => fetchNorm({ source, ref }, { ...fetchOpts, cache }),
    { ...loop, deadlineMs, label: source },
  )
  const out = primary.map((r) => ({
    ref: r.ref,
    via: r.error && !isMissing(r.error) ? null : primaryVia,
    ...(r.error ? { error: r.error } : { result: r.result }),
  }))

  const failed = out.filter((r) => r.via === null)
  if (failed.length === 0 || !Object.hasOwn(fallbackSources, source)) return out
  log(`${source}: Ersatzquelle rechtsinformationen.bund.de für ${failed.length} Fundstellen`)
  const fallback = await retryLoop(
    failed.map((r) => r.ref),
    (ref, cache) => fetchFallback({ source, ref }, { ...fetchOpts, cache }),
    { ...loop, deadlineMs: fallbackDeadlineMs, label: `${source} (Ersatzquelle)` },
  )
  for (const fb of fallback) {
    const item = out.find((r) => r.ref === fb.ref)
    if (!fb.error) {
      const { url, ...rest } = fb.result
      Object.assign(item, { via: 'neuris', result: { source_url: url, ...rest }, error: undefined })
      delete item.error
    } else {
      item.error = new SourceUnreadableError(`${item.error.message}; Ersatzquelle: ${fb.error.message}`)
    }
  }
  return out
}
