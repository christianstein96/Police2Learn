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
