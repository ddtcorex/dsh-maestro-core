import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  OUTCOME_RETENTION_MS,
  outcomesDir,
  outcomePath,
  writeRestartOutcome,
  readRestartOutcome,
} from '../src/host/restart-outcome.js'

let tmp = ''

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'outcomes-'))
  vi.stubEnv('DSH_HOME', tmp)
})

afterEach(() => {
  vi.unstubAllEnvs()
  if (tmp) rmSync(tmp, { recursive: true, force: true })
})

describe('restart outcome sidecar', () => {
  it('round-trips an outcome under DSH_HOME', () => {
    writeRestartOutcome('proj/abc', { state: 'ok', oldPid: 11, newPid: 22, httpStatus: 200, swappedAt: 123 })
    expect(outcomePath('proj/abc')).toBe(join(outcomesDir(), 'proj_abc.json'))
    expect(readRestartOutcome('proj/abc')).toEqual({
      state: 'ok', oldPid: 11, newPid: 22, httpStatus: 200, swappedAt: 123,
    })
    expect(readRestartOutcome('proj/nonexistent')).toBeUndefined()
  })

  it('prunes old outcome files on write and keeps fresh ones', () => {
    mkdirSync(outcomesDir(), { recursive: true })
    const old = join(outcomesDir(), 'old.json')
    const fresh = join(outcomesDir(), 'fresh.json')
    writeFileSync(old, '{}')
    writeFileSync(fresh, '{}')
    const ancient = new Date(Date.now() - OUTCOME_RETENTION_MS - 60_000)
    utimesSync(old, ancient, ancient)

    writeRestartOutcome('proj/abc', { state: 'ok', swappedAt: 1 })

    expect(existsSync(old)).toBe(false)
    expect(existsSync(fresh)).toBe(true)
    expect(existsSync(outcomePath('proj/abc'))).toBe(true)
  })

  it('returns undefined when the outcomes dir is missing', () => {
    expect(readRestartOutcome('proj/abc')).toBeUndefined()
  })
})
