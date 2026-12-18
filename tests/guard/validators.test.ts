import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { guardValidator, guardBlacklistValidator } from '../../src/host/guard/validators.js'
import { definedDomains, resetForTests, set } from '../../src/host/store/index.js'

describe('guard validators', () => {
  it('guard domain accepts schema v2 fields', () => {
    const r = guardValidator.parse({
      rules: { 'git.push.protected': 'ask', 'secret.access': null },
      protectedBranches: ['master', 'main'],
      protectedPaths: [],
      guardPaths: ['~/x'],
      workingDirContainment: { enabled: true, spillReads: false },
      journal: { enabled: true, allowCounters: false, retainDays: 30, retainFiles: 14 },
    })
    expect(r.ok).toBe(true)
  })
  it('guard domain rejects invalid schema v2 fields', () => {
    expect(guardValidator.parse({ rules: { 'git.push.protected': 'bogus' } }).ok).toBe(false)
    expect(guardValidator.parse({ journal: { retainDays: 0 } }).ok).toBe(false)
    expect(guardValidator.parse({ workingDirContainment: { enabled: 'yes' } }).ok).toBe(false)
  })
  it('guardBlacklist accepts patterns and placeholders', () => {
    const r = guardBlacklistValidator.parse({ patterns: ['example-project', 'example-project-large'], placeholders: { 'example-project': 'placeholder' } })
    expect(r.ok).toBe(true)
  })
  it('guardBlacklist rejects non-array patterns', () => {
    expect(guardBlacklistValidator.parse({ patterns: 'x' }).ok).toBe(false)
  })
})

describe('guard module registers its domains', () => {
  let home: string
  beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'guardreg-')) })
  afterEach(async () => { await rm(home, { recursive: true, force: true }) })

  it('importing the guard module defines guard and guardBlacklist', async () => {
    // The registry survives resetForTests by design; read it right after the import.
    await import('../../src/host/guard/index.js')
    resetForTests()
    expect(definedDomains()).toEqual(expect.arrayContaining(['guard', 'guardBlacklist']))
    await expect(set('guard', { rules: { 'git.push.protected': 'bogus' } }, { dshHome: home })).rejects.toThrow(/validation failed for 'guard'/)
  })
})
