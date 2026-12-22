import { createHash } from 'node:crypto'

// Weiche Trennzeichen und Zero-Width-Zeichen (ZWSP, ZWNJ, ZWJ, Word Joiner, BOM).
const INVISIBLE = /[\u00AD\u200B\u200C\u200D\u2060\uFEFF]/g

/** Normalisiert einen Normtext so, dass nur inhaltliche Änderungen den Hash ändern. */
export function normalizeNormText(text) {
  return String(text).normalize('NFC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim()
}

/** sha256 (hex) über den normalisierten Text. Teil 3 vergleicht mit genau dieser Funktion. */
export function hashNormText(text) {
  return createHash('sha256').update(normalizeNormText(text), 'utf8').digest('hex')
}
