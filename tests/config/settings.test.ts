import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const clientDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/client/config')
const read = (f: string) => readFileSync(resolve(clientDir, f), 'utf8')

describe('Settings UI tabs', () => {
  it('live settings card renders only the Supervisor surface', () => {
    const src = read('MaestroSettings.tsx')
    expect(src).toContain('Supervisor')
    expect(src).not.toContain('Guard')
  })

  it('has no Guard tab and no Blacklist editor', () => {
    const src = read('MaestroSettings.tsx')
    expect(src).not.toContain('Guard')
    expect(src).not.toContain('Blacklist')
    expect(src).not.toContain('guard-view')
    expect(src).not.toContain('Notifier')
    expect(src).not.toMatch(/id: 'blacklist'/)
  })

  it('Supervisor tab has intervalMs etc', () => {
    const src = read('MaestroSettings.tsx')
    expect(src).toContain('intervalMs')
  })

  it('host exposes the supervisor domain via RPC get/set/unset (generic channel)', () => {
    const host = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../src/host/config/index.ts'), 'utf8')
    expect(host).toContain('/dsh-maestro-supervisor')
    expect(host).not.toContain('/dsh-maestro-config')
    expect(host).toContain("'get'")
    expect(host).toContain("'set'")
    expect(host).toContain("'unset'")
  })

  it('client index wires configRpcCall for the config channel', () => {
    const entry = read('index.tsx')
    expect(entry).toContain('configRpcCall')
    expect(entry).toContain('/dsh-maestro-supervisor')
  })
})
