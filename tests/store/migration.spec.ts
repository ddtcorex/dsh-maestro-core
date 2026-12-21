import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile, writeFile, mkdir, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { load, get, set, resetForTests } from '../../src/host/store/index.js'

let home: string
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'cfg-migrate-'))
  resetForTests()
})
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

const newPath = (root = home) => join(root, 'dsh-maestro-supervisor', 'settings.json')
const oldPath = (root = home) => join(root, 'dsh-maestro-config', 'settings.json')
const absent = async (path: string) => {
  try { await access(path); return false } catch { return true }
}
const seedOld = async (doc: unknown, root = home) => {
  await mkdir(join(root, 'dsh-maestro-config'), { recursive: true })
  await writeFile(oldPath(root), JSON.stringify(doc), 'utf8')
}
const seedNew = async (doc: unknown, root = home) => {
  await mkdir(join(root, 'dsh-maestro-supervisor'), { recursive: true })
  await writeFile(newPath(root), JSON.stringify(doc), 'utf8')
}

describe('supervisor settings migration', () => {
  it('load returns the old supervisor domain and never creates the new file', async () => {
    await seedOld({ version: 1, domains: { supervisor: { intervalMs: 7000 } } })
    const doc = await load({ dshHome: home })
    expect(doc).toEqual({ version: 1, domains: { supervisor: { intervalMs: 7000 } } })
    expect(await absent(newPath())).toBe(true)
  })

  it('set seeds the new file with the old domain merged under the patch and leaves the old file byte-identical', async () => {
    await seedOld({ version: 1, domains: { supervisor: { intervalMs: 7000, degradedThreshold: 4 } } })
    const before = await readFile(oldPath(), 'utf8')
    await set('supervisor', { intervalMs: 1000 }, { dshHome: home })
    const raw = JSON.parse(await readFile(newPath(), 'utf8'))
    expect(raw.domains.supervisor).toEqual({ intervalMs: 1000, degradedThreshold: 4 })
    expect(await readFile(oldPath(), 'utf8')).toBe(before)
  })

  it('copies only the supervisor domain: tunnel-only old file yields an empty domain and writes only the patch', async () => {
    await seedOld({ version: 1, domains: { tunnel: { hostname: 'a.example.com' } } })
    const doc = await load({ dshHome: home })
    expect(doc).toEqual({ version: 1, domains: {} })
    await set('supervisor', { intervalMs: 2500 }, { dshHome: home })
    const raw = JSON.parse(await readFile(newPath(), 'utf8'))
    expect(raw.domains).toEqual({ supervisor: { intervalMs: 2500 } })
  })

  it('missing or malformed old file starts empty without throwing', async () => {
    expect(await load({ dshHome: home })).toEqual({ version: 1, domains: {} })
    await mkdir(join(home, 'dsh-maestro-config'), { recursive: true })
    await writeFile(oldPath(), '{not json', 'utf8')
    await resetForTests()
    expect(await load({ dshHome: home })).toEqual({ version: 1, domains: {} })
    await expect(set('supervisor', { intervalMs: 5000 }, { dshHome: home })).resolves.toBeUndefined()
    expect(JSON.parse(await readFile(newPath(), 'utf8')).domains.supervisor).toEqual({ intervalMs: 5000 })
  })

  it('ignores a non-object old domain', async () => {
    await seedOld({ version: 1, domains: { supervisor: null } })
    expect(await load({ dshHome: home })).toEqual({ version: 1, domains: {} })
    expect(await get('supervisor', { dshHome: home })).toBeUndefined()
  })

  it('an existing new file always wins over the old file', async () => {
    await seedOld({ version: 1, domains: { supervisor: { intervalMs: 99 } } })
    await seedNew({ version: 1, domains: { supervisor: { intervalMs: 42 } } })
    expect(await get('supervisor', { dshHome: home })).toEqual({ intervalMs: 42 })
    await set('supervisor', { degradedThreshold: 2 }, { dshHome: home })
    const raw = JSON.parse(await readFile(newPath(), 'utf8'))
    expect(raw.domains.supervisor).toEqual({ intervalMs: 42, degradedThreshold: 2 })
  })

  it('dshHome override resolves both files under that home', async () => {
    const other = await mkdtemp(join(tmpdir(), 'cfg-migrate-other-'))
    try {
      await seedOld({ version: 1, domains: { supervisor: { intervalMs: 777 } } }, other)
      expect(await get('supervisor', { dshHome: home })).toBeUndefined()
      expect(await get('supervisor', { dshHome: other })).toEqual({ intervalMs: 777 })
      await set('supervisor', { intervalMs: 888 }, { dshHome: other })
      expect(JSON.parse(await readFile(newPath(other), 'utf8')).domains.supervisor).toEqual({ intervalMs: 888 })
      expect(await absent(newPath(home))).toBe(true)
    } finally {
      await rm(other, { recursive: true, force: true })
    }
  })
})
