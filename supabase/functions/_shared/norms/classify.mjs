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
 * Ordnet alle Normen einer Quelle gemeinsam ein. Fehlt mehr als die Hälfte, spricht das für einen geänderten
 * Seitenaufbau und nicht für Aufhebungen: diese Normen werden `unchecked`.
 * Die Edge Function übergibt immer alle Normen einer Quelle als einen Stapel; ein Stapel aus einer
 * einzigen fehlenden Norm ergibt deshalb `changed`.
 * @param {Array<{ref: string, storedHash: string, result?: {text_hash: string}, error?: Error}>} items
 * @returns {Array<{ref: string, status: 'ok'|'changed'|'unchecked', error?: string}>}
 */
export function classifySourceBatch(items) {
  const isMissing = (item) => item.error instanceof NormMissingError
  const mostMissing = items.length > 1 && items.filter(isMissing).length * 2 > items.length
  return items.map((item) =>
    mostMissing && isMissing(item)
      ? { ref: item.ref, status: 'unchecked', error: 'Mehrzahl der Normen dieser Quelle fehlt' }
      : { ref: item.ref, ...classifyNormFetch(item) },
  )
}
