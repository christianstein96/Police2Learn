// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { contentPath } from './cli.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

describe('contentPath', () => {
  it('erlaubt Pfade unter content/', () => {
    expect(contentPath(ROOT + 'content/daily/ops-1.sql')).toBe(ROOT + 'content/daily/ops-1.sql')
  })
  it('verweigert Pfade außerhalb von content/', () => {
    expect(() => contentPath(ROOT + 'src/x.sql')).toThrow(/content/)
    expect(() => contentPath(ROOT + 'content/../.claude/settings.json')).toThrow(/content/)
    expect(() => contentPath(ROOT + 'content')).toThrow(/content/)
    expect(() => contentPath('/tmp/x.sql')).toThrow(/content/)
  })
})
