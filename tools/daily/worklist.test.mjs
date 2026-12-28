// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { worklistQuery } from './worklist.mjs'

describe('worklistQuery', () => {
  const sql = worklistQuery()
  it('liefert die vier Listen als JSON', () => {
    for (const key of ['changedNorms', 'openReports', 'staleCandidates', 'newLaws']) expect(sql).toContain(`'${key}'`)
    expect(sql).toMatch(/^select json_build_object\(/m)
  })
  it('liest nur', () => {
    expect(sql).not.toMatch(/\b(insert|update|delete|drop|alter|create|truncate)\b/i)
  })
  it('enth\u00e4lt die Kriterien', () => {
    expect(sql).toContain('pending_hash is not null')
    expect(sql).toContain("check_error = 'Notbremse'")
    expect(sql).toContain('n.stale')
    expect(sql).toContain("r.status = 'open'")
    expect(sql).toContain('r.created_at > c.updated_at')
    expect(sql).toContain('l.auto_fix_note is null')
  })
  it('Wochenlauf: staleCandidates nur Notbremse-Normen, aus allen Quellen (Schritt 0 prüft alle Normen)', () => {
    const stale = sql.slice(sql.indexOf("'staleCandidates'"), sql.indexOf("'newLaws'"))
    expect(stale).toContain("n.check_error = 'Notbremse'")
    expect(stale).not.toContain('gii:')
    expect(stale).not.toContain("interval '3 days'")
  })
})
