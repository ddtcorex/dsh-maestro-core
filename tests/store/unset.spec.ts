import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { get, set, unset, defineDomain, resetForTests } from '../../src/host/store/index.js'

let home: string
const storePath = () => join(home, 'dsh-maestro-supervisor', 'settings.json')

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'cfgunset-'))
  resetForTests()
  defineDomain('tunnel', {
    parse(v: any) {
      if (v == null) return { ok: true }
      if (typeof v !== 'object') return { ok: false, error: 'object' }
      if (v.patterns && !Array.isArray(v.patterns)) return { ok: false, error: 'patterns array' }
      if (v.placeholders !== undefined && typeof v.placeholders !== 'object') return { ok: false, error: 'placeholders object' }
      return { ok: true }
    },
  })
})
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

async function seedStore(domains: Record<string, unknown>): Promise<void> {
  await mkdir(join(home, 'dsh-maestro-supervisor'), { recursive: true })
  await writeFile(storePath(), JSON.stringify({ version: 1, domains }), 'utf8')
}

describe('unset()', () => {
  it('deletes an existing key and returns true', async () => {
    await set('tunnel', { patterns: ['a'], placeholders: { a: 'b' } }, { dshHome: home })
    expect(await unset('tunnel', 'placeholders', { dshHome: home })).toBe(true)
    expect(await get('tunnel', { dshHome: home })).toEqual({ patterns: ['a'] })
    const raw = JSON.parse(await readFile(storePath(), 'utf8'))
    expect('placeholders' in raw.domains.tunnel).toBe(false)
  })

  it('is a no-op false when the domain, bucket or key is absent (no write)', async () => {
    expect(await unset('nope', 'k', { dshHome: home })).toBe(false)
    await set('tunnel', { patterns: [] }, { dshHome: home })
    expect(await unset('tunnel', 'placeholders', { dshHome: home })).toBe(false)
  })

  it('rejects dotted and empty keys without touching the file', async () => {
    await set('tunnel', { patterns: [] }, { dshHome: home })
    await expect(unset('tunnel', 'a.b', { dshHome: home })).rejects.toThrow()
    await expect(unset('tunnel', '', { dshHome: home })).rejects.toThrow()
    expect(await get('tunnel', { dshHome: home })).toEqual({ patterns: [] })
  })
})
