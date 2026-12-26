// Einordnung eines Abrufs für den nächtlichen Abgleich. „Ungeprüft“ darf nie als „ok“ erscheinen.
import { NormMissingError } from './sources.mjs'

/**
 * @param {{storedHash: string, result?: {text_hash: string}, error?: Error}} input
 * @returns {{status: 'ok'|'changed'|'unchecked', error?: string}}
 */
export function classifyNormFetch({ storedHash, result, error }) {
  if (error) return { status: error instanceof NormMissingError ? 'changed' : 'unchecked', error: error.message }
  if (!result?.text_hash) return { status: 'unchecked', error: 'Kein Abrufergebnis' }
  return { status: result.text_hash === storedHash ? 'ok' : 'changed' }
}

/**
 * Ordnet alle Normen einer Quelle gemeinsam ein. Fehlt die Mehrzahl der Normen, deren Dokument tatsächlich
 * gelesen wurde (gefunden + fehlend; Zeitüberschreitungen und unlesbare Abrufe zählen nicht mit), spricht das
 * für einen geänderten Seitenaufbau und nicht für Aufhebungen: diese Normen werden `unchecked`.
 * Wurde keine einzige Norm gefunden, gilt jede fehlende Norm als `unchecked` – auch in einem Stapel aus
 * nur einer Norm: ohne einen Treffer ist nicht belegt, dass das Dokument normal gelesen wurde.
 * @param {Array<{ref: string, storedHash: string, result?: {text_hash: string}, error?: Error}>} items
 * @returns {Array<{ref: string, status: 'ok'|'changed'|'unchecked', error?: string}>}
 */
export function classifySourceBatch(items) {
  const isMissing = (item) => item.error instanceof NormMissingError
  const isFound = (item) => !item.error && Boolean(item.result?.text_hash)
  const missing = items.filter(isMissing).length
  const found = items.filter(isFound).length
  const mostMissing = missing > 0 && (found === 0 || missing * 2 > found + missing)
  return items.map((item) =>
    mostMissing && isMissing(item)
      ? { ref: item.ref, status: 'unchecked', error: 'Mehrzahl der Normen dieser Quelle fehlt' }
      : { ref: item.ref, ...classifyNormFetch(item) },
  )
}
