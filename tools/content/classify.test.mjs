// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { classifyNormFetch } from '../../supabase/functions/_shared/norms/classify.mjs'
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
