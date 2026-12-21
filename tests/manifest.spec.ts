/**
 * The manifest is what the harness reads before any code runs: the subpath
 * exports decide whether a row's `name` resolves at all, and `cordis.patch.yml`
 * decides which modules load. A typo in either is silent at build time and
 * fatal at boot, so both are pinned here.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const root = join(__dirname, '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const rows = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')

describe('core manifest', () => {
  it('declares the new name, the bin, the lib subpath and one client, with no store subpath', () => {
    expect(pkg.name).toBe('@ddtcorex/dsh-maestro-supervisor')
    expect(pkg.bin['dsh-web-supervisor']).toBe('./lib/bin.js')
    expect(pkg.exports['./lib/*']).toBe('./lib/*')
    expect(pkg.exports['./store']).toBeUndefined()
    expect(pkg.exports['./client']).toBeTruthy()
    expect(pkg.dsh.client.platform).toBe('web')
    expect(pkg.dsh.client.inject).toEqual(
      expect.arrayContaining(['@deepseek-ai/dsh-client-connection', '@deepseek-ai/dsh-client-ui-slots']),
    )
  })

  it('declares types where tsc actually emits them', () => {
    // The host project emits declarations beside their js; only the client
    // project sets a declarationDir, so lib/types holds client types alone.
    const tsClient = JSON.parse(readFileSync(join(root, 'tsconfig.client.json'), 'utf8'))
    expect(pkg.exports['.'].types).toBe('./lib/index.d.ts')
    // The legacy top-level field must agree with the exports map.
    expect(pkg.types).toBe(pkg.exports['.'].types)
    expect(pkg.exports['./client'].types).toBe(
      `./${tsClient.compilerOptions.declarationDir}/index.d.ts`.replace(/^\.\//, './'),
    )
  })

  it.skipIf(!existsSync(join(root, 'lib/index.js')))('points every declared types path at a file the build emits', () => {
    const paths = [pkg.types, pkg.exports['.'].types, pkg.exports['./client'].types]
    for (const rel of paths) expect(existsSync(join(root, rel)), rel).toBe(true)
  })

  it('keeps rootDir src/host and has no dependency on config-lib', () => {
    const ts = JSON.parse(readFileSync(join(root, 'tsconfig.json'), 'utf8'))
    expect(ts.compilerOptions.rootDir).toBe('src/host')
    expect(JSON.stringify(pkg.dependencies ?? {})).not.toContain('config-lib')
  })

  it('has the two rows with their ids and channels', () => {
    for (const id of ['maestro-supervisor', 'maestro-supervisor-config']) {
      expect(rows).toContain(`id: ${id}`)
    }
    // The sync row retired on 2026-11-17 and the guard row moved to the
    // maestro-guard plugin on 2026-12-21: rows that name a module which no
    // longer exists are skipped silently at boot.
    expect(rows).not.toContain('dsh-maestro-sync')
    expect(rows).not.toMatch(/lib\/sync\/index\.js/)
    expect(rows).not.toContain('dsh-maestro-guard')
    expect(rows).not.toContain('/dsh-maestro-guard')
    expect(rows).not.toMatch(/lib\/guard\/index\.js/)
    expect(rows).toMatch(/lib\/config\/index\.js/)
    expect(rows).not.toContain('id: maestro-config')
  })

  it('lists every absorbed module entry as a build artifact name', () => {
    // The sync module was retired on 2026-11-17 and the guard moved out on
    // 2026-12-21; neither entry may linger.
    expect(existsSync(join(root, 'src/host/sync/index.ts'))).toBe(false)
    expect(existsSync(join(root, 'src/host/guard/index.ts'))).toBe(false)
    expect(existsSync(join(root, 'src/host/config/index.ts'))).toBe(true)
    expect(existsSync(join(root, 'src/host/store/index.ts'))).toBe(true)
  })

  it('points every row name at a path the exports map can resolve', () => {
    // A row `name` that the exports map does not admit is skipped at boot, so
    // the subpath pattern and the row names have to agree.
    expect(pkg.exports['./lib/*']).toBe('./lib/*')
    let absorbed = 0
    for (const match of rows.matchAll(/^\s+name: '(.+)'$/gm)) {
      const name = match[1]
      if (!name.startsWith('@ddtcorex/dsh-maestro-supervisor/')) continue
      const subpath = name.slice('@ddtcorex/dsh-maestro-supervisor/'.length)
      expect(subpath, name).toMatch(/^lib\/.+\.js$/)
      absorbed += 1
    }
    expect(absorbed).toBe(1)
    expect(rows).toContain("'@ddtcorex/dsh-maestro-supervisor'")
  })

  it('composes one client entry that guards every module apply', () => {
    const entry = readFileSync(join(root, 'src/client/index.tsx'), 'utf8')
    expect(entry).toContain("from './auto-reload.js'")
    expect(entry).toContain("from './config/index.js'")
    // One loop, one try/catch around it: a module that throws on register must
    // not cost the remaining modules their registration.
    expect(entry.match(/\['[a-z-]+', apply[A-Za-z]+\]/g)?.length ?? 0).toBe(2)
    expect(entry).toMatch(/for \(const \[name, register\] of MODULES\)/)
    expect(entry).toMatch(/catch \(err\)/)
  })
})