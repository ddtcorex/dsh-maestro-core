import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { storePath } from '../src/host/store/index.js'
import {
  SUPERVISOR_SECTION_ID,
  SUPERVISOR_RPC_CHANNEL,
} from '../src/client/config/index.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const FOREIGN_DEP = /^@ddtcorex\/dsh-maestro-/

function srcFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...srcFiles(full))
    else out.push(full)
  }
  return out
}

describe('plugin independence', () => {
  it('publishes under its own name and depends on no other dsh-maestro package', () => {
    expect(pkg.name).toBe('@ddtcorex/dsh-maestro-supervisor')
    for (const section of ['dependencies', 'peerDependencies', 'devDependencies']) {
      for (const key of Object.keys(pkg[section] ?? {})) {
        expect(key, `${section}.${key}`).not.toMatch(FOREIGN_DEP)
      }
    }
    expect(JSON.stringify(pkg.dependencies ?? {})).not.toContain('@ddtcorex/dsh-maestro-config-lib')
  })

  it('imports no other dsh-maestro package anywhere under src/', () => {
    const own = pkg.name as string
    const specifiers: Array<{ file: string; spec: string }> = []
    for (const file of srcFiles(join(root, 'src'))) {
      const text = readFileSync(file, 'utf8')
      const matches = text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"](@ddtcorex\/dsh-maestro-[^'"]+)['"]/g)
      for (const m of matches) specifiers.push({ file, spec: m[1] })
    }
    for (const { file, spec } of specifiers) {
      const name = spec.split('/').slice(0, 2).join('/')
      expect(name, `${file} imports ${spec}`).toBe(own)
    }
  })

  it('resolves its settings file under its own directory', async () => {
    const home = await mkdtemp(join(tmpdir(), 'indep-'))
    try {
      expect(storePath({ dshHome: home })).toBe(join(home, 'dsh-maestro-supervisor', 'settings.json'))
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('owns its settings section id and RPC channel', () => {
    expect(SUPERVISOR_SECTION_ID).toBe('maestro-supervisor')
    expect(SUPERVISOR_RPC_CHANNEL).toBe('/dsh-maestro-supervisor')
  })
})
