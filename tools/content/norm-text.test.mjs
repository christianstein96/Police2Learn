// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { normalizeNormText, hashNormText } from './norm-text.mjs'

describe('normalizeNormText', () => {
  it('entfernt weiche Trennzeichen und fasst Whitespace zusammen', () => {
    expect(normalizeNormText('a\u00AD b\n\n  c ')).toBe('a b c')
  })

  it('entfernt Zero-Width-Zeichen und normalisiert nach NFC', () => {
    expect(normalizeNormText('Pr\u200Bu\u0308fung\uFEFF')).toBe('Pr\u00FCfung')
  })

  it('behandelt geschützte Leerzeichen und Tabs wie Leerzeichen', () => {
    expect(normalizeNormText('§\u00A0242\t(1)')).toBe('§ 242 (1)')
  })
})

describe('hashNormText', () => {
  it('liefert 64 Zeichen hex', () => {
    expect(hashNormText('Wer eine fremde bewegliche Sache')).toMatch(/^[0-9a-f]{64}$/)
  })

  it('ist unabhängig von Umbrüchen', () => {
    expect(hashNormText('Wer eine fremde\nbewegliche  Sache')).toBe(
      hashNormText('  Wer eine fremde bewegliche\r\n\tSache'),
    )
  })

  it('ändert sich bei einem anderen Wort', () => {
    expect(hashNormText('Wer eine fremde bewegliche Sache')).not.toBe(
      hashNormText('Wer eine eigene bewegliche Sache'),
    )
  })
})
