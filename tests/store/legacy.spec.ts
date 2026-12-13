import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resetForTests } from '../../src/host/store/index.js'
import {
  DOMAIN_KEY_MAP, RUNTIME_KEYS,
  splitLegacyPatch, writeLegacyPatch, readFlat,
} from '../../src/host/store/legacy.js'

let home: string
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'cfgadap-')); resetForTests() })
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

describe('single-source key map', () => {
  it('covers the live MaestroUserConfig surface minus runtime keys', () => {
    for (const k of [
      'tunnelMode', 'quickTarget', 'tunnelId',
      'tunnelCredentialsFile', 'tunnelHostname', 'proxyPort', 'proxyHost',
      'lanPinEnabled', 'lanPort', 'lanHost', 'pinSessionTtlHours', 'telegramBotToken', 'telegramChatId',
    ]) expect(DOMAIN_KEY_MAP[k], k).toBeTruthy()
    expect(RUNTIME_KEYS).toEqual(['lastTunnelRunning'])
    expect(DOMAIN_KEY_MAP.lastTunnelRunning).toBeUndefined()
  })

  it('maps no key of the retired GitLab review service', () => {
    const retired = Object.entries(DOMAIN_KEY_MAP)
      .filter(([, dotted]) => /^(gitlab|review)\./.test(dotted) || dotted === 'notifier.policy.reviewNotifications')
    expect(retired).toEqual([])
  })
})

describe('splitLegacyPatch / writeLegacyPatch / readFlat round-trip', () => {
  it('routes each key to its owning domain and reads back flat', async () => {
    await writeLegacyPatch({
      tunnelHostname: 'h.example.com',
      lanPort: 3080,
      lanHost: '0.0.0.0',
      telegramChatId: '42',
      telegramBotToken: 'b',
    }, { dshHome: home })
    const flat = await readFlat({ dshHome: home })
    expect(flat.tunnelHostname).toBe('h.example.com')
    expect(flat.lanPort).toBe(3080)
    expect(flat.lanHost).toBe('0.0.0.0')
    expect(flat.telegramChatId).toBe('42')
    expect(flat.telegramBotToken).toBe('b')
  })

  it('splitLegacyPatch groups by domain without writing', () => {
    const groups = splitLegacyPatch({ telegramChatId: 'a', tunnelMode: 'named' })
    expect(groups).toContainEqual({ domain: 'notifier', patch: { telegram: { chatId: 'a' } } })
    expect(groups).toContainEqual({ domain: 'tunnel', patch: { mode: 'named' } })
  })

  it('ignores runtime keys entirely (adapters own them)', async () => {
    await writeLegacyPatch({ lastTunnelRunning: true } as Record<string, unknown>, { dshHome: home })
    expect(await readFlat({ dshHome: home })).toEqual({})
  })

  it('round-trips pinSessionTtlHours into the tunnel domain', async () => {
    await writeLegacyPatch({ pinSessionTtlHours: 12 }, { dshHome: home })
    expect((await readFlat({ dshHome: home })).pinSessionTtlHours).toBe(12)
    // The domain file is the contract other plugins read: prove it really landed
    // in `tunnel`, not merely in the flat view.
    const raw = JSON.parse(await readFile(join(home, 'dsh-maestro-config', 'settings.json'), 'utf8'))
    expect(raw.domains.tunnel.pinSessionTtlHours).toBe(12)
  })
})

describe('legacy adapter location', () => {
  it('is exported from store/legacy', () => {
    expect(typeof readFlat).toBe('function')
    expect(typeof splitLegacyPatch).toBe('function')
    expect(Object.keys(DOMAIN_KEY_MAP).length).toBeGreaterThan(0)
    expect(RUNTIME_KEYS).toContain('lastTunnelRunning')
  })
})
