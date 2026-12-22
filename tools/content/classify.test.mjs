// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { classifyNormFetch, classifySourceBatch } from '../../supabase/functions/_shared/norms/classify.mjs'
import { NormMissingError, SourceUnreadableError } from '../../supabase/functions/_shared/norms/sources.mjs'

describe('classifyNormFetch', () => {
  const storedHash = 'aaa'

  it.each([
    ['gleicher Hash', { result: { text_hash: 'aaa' } }, { status: 'ok' }],
    ['anderer Hash', { result: { text_hash: 'bbb' } }, { status: 'changed' }],
    ['Norm fehlt', { error: new NormMissingError('§ 1 fehlt') }, { status: 'changed', error: '§ 1 fehlt' }],
    ['Quelle unlesbar', { error: new SourceUnreadableError('HTTP 404') }, { status: 'unchecked', error: 'HTTP 404' }],
    ['Netzfehler', { error: new TypeError('fetch failed') }, { status: 'unchecked', error: 'fetch failed' }],
  ])('%s', (_name, input, expected) => {
    expect(classifyNormFetch({ storedHash, ...input })).toEqual(expected)
  })

  it('meldet ohne Ergebnis und ohne Fehler nie „ok“', () => {
    expect(classifyNormFetch({ storedHash }).status).toBe('unchecked')
    expect(classifyNormFetch({ storedHash: undefined, result: {} }).status).toBe('unchecked')
  })
})

describe('classifySourceBatch', () => {
  const found = (ref) => ({ ref, storedHash: 'aaa', result: { text_hash: 'aaa' } })
  const missing = (ref) => ({ ref, storedHash: 'aaa', error: new NormMissingError(`${ref} fehlt`) })
  const unchecked = (ref) => ({ ref, status: 'unchecked', error: 'Mehrzahl der Normen dieser Quelle fehlt' })
  const changed = (ref) => ({ ref, status: 'changed', error: `${ref} fehlt` })

  it('3 von 4 fehlen: alle drei ungeprüft', () => {
    expect(classifySourceBatch([missing('§ 1'), found('§ 2'), missing('§ 3'), missing('§ 4')])).toEqual([
      unchecked('§ 1'),
      { ref: '§ 2', status: 'ok' },
      unchecked('§ 3'),
      unchecked('§ 4'),
    ])
  })

  it('1 von 4 fehlt: changed', () => {
    const out = classifySourceBatch([missing('§ 1'), found('§ 2'), found('§ 3'), found('§ 4')])
    expect(out[0]).toEqual(changed('§ 1'))
  })

  it('genau die Hälfte ist nicht die Mehrzahl', () => {
    const out = classifySourceBatch([missing('§ 1'), missing('§ 2'), found('§ 3'), found('§ 4')])
    expect(out.slice(0, 2)).toEqual([changed('§ 1'), changed('§ 2')])
  })

  it('eine einzelne fehlende Norm bleibt changed', () => {
    expect(classifySourceBatch([missing('§ 1')])).toEqual([changed('§ 1')])
  })

  it('lässt andere Ergebnisse auch bei fehlender Mehrzahl unverändert', () => {
    const other = { ref: '§ 3', storedHash: 'aaa', result: { text_hash: 'bbb' } }
    const out = classifySourceBatch([missing('§ 1'), missing('§ 2'), other])
    expect(out[2]).toEqual({ ref: '§ 3', status: 'changed' })
  })
})
