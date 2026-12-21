import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const clientDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/client/config')
const read = (f: string) => readFileSync(resolve(clientDir, f), 'utf8')

describe('settings section registration contract', () => {
  const entry = read('index.tsx')

  it('registers as "Maestro Supervisor" after the archived-sessions page, never tied with it', () => {
    expect(entry).toContain("id: 'maestro-supervisor'")
    // The shell sorts settings.section rows by order alone, so a shared number
    // leaves the relative order undefined: upstream's archived-sessions page
    // owns 25 and this tab used to collide with it, swapping places between
    // loads. Pin the resolved value through the exported constant the
    // registration reads, and keep the literal out of the register call.
    expect(entry).toContain('export const MAESTRO_SETTINGS_ORDER = 26')
    expect(entry).toContain('order: MAESTRO_SETTINGS_ORDER')
    expect(entry).not.toContain('order: 25')
    expect(entry).toMatch(/label:\s*\(\)\s*=>\s*'Maestro Supervisor'/)
    expect(entry).not.toContain('Maestro Config')
    expect(entry).toContain("SUPERVISOR_SECTION_ID = 'maestro-supervisor'")
    expect(entry).toContain("SUPERVISOR_RPC_CHANNEL = '/dsh-maestro-supervisor'")
  })

  it('speaks only the config channel, never the review channel', () => {
    expect(entry).toContain("'/dsh-maestro-supervisor'")
    expect(entry).not.toContain('/dsh-maestro-supervisor-resume')
    expect(entry).toMatch(/inject:\s*\(\)\s*=>\s*\(\{\s*configRpcCall\s*\}\)/)
    expect(entry).not.toContain('maestro-reviewer')
    expect(entry).not.toContain('MAESTRO_RPC_CHANNEL')
    expect(existsSync(resolve(clientDir, 'api.ts'))).toBe(false)
  })

  it('renders the Maestro Supervisor surface with no tab bar', () => {
    const live = read('MaestroSettings.tsx')
    expect(live).toContain('Maestro Supervisor')
    expect(live).not.toContain('data-maestro-tabs')
    expect(live).not.toContain("TABS")
    expect(live).not.toContain("id: 'guard'")
    expect(live).not.toContain('Guard')
    expect(live).not.toContain('Blacklist')
    expect(live).not.toContain('shared Maestro store')
    for (const gone of ['tunnel', 'gitlab', 'review', 'notifier']) expect(live).not.toContain(`{ id: '${gone}'`)
    expect(existsSync(resolve(clientDir, 'guard-view.ts'))).toBe(false)
  })

  it('leaves the settings-nav glyph to the shell', () => {
    // DSH 0.2.x renders a section row as `button > span.navIcon > svg` through
    // the settings.section.icon slot, with the gear as fallback. The 0.1.x
    // marker + ::before mask hid nothing there (the svg stopped being a direct
    // child and the hashed class changed), so the row painted the injected M
    // beside the shell's gear. The default gear is the icon now.
    expect(entry).not.toContain('registerSettingsNavIcon')
    expect(entry).not.toContain('SETTINGS_NAV')
    expect(entry).not.toContain('navIcon')
    expect(existsSync(resolve(clientDir, 'settings-nav-icon.ts'))).toBe(false)
  })

  it('keeps the card visuals (alias tokens, sections)', () => {
    const card = read('MaestroSettings.tsx')
    expect(card).toContain('--dsw-alias-border-l2')
    expect(card).toContain('--dsw-alias-bg-layer-3')
    // The M glyph itself stays: BrandBadge draws it as an <svg>, so the mark
    // constants remain the single declaration (see brand-mark.spec.ts).
    expect(card).toContain('BrandBadge')
  })
})

/**
 * Cross-repo Settings UI remediation (2026-09-14). Each case pins a defect the
 * audit found on a live install, so a refactor breaks a test instead of
 * silently restoring the defect.
 */
describe('settings UI remediation pins', () => {
  const live = read('MaestroSettings.tsx')

  it('removes the guard and blacklist editors entirely', () => {
    expect(live).not.toContain('guardBlacklist')
    expect(live).not.toContain('PlaceholderMappingsEditor')
    expect(live).not.toContain('protectedBranches')
    expect(live).not.toContain('protectedPaths')
    expect(live).not.toContain('workingDirContainment')
    expect(live).not.toContain('Publish scan list')
  })

  it('explains the supervisor interval rows belong to the standalone daemon', () => {
    expect(live).toContain('standalone dsh-web-supervisor daemon')
  })
})
