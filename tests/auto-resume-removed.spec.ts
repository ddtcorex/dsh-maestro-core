import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply } from '../src/host/plugin.js'
import { createMaestroConfigService } from '../src/host/config/service.js'

const removedKeys = ['autoResumeEnabled', 'autoResumeWithin', 'resumeCoreToolPolicy', 'resumeAutoRepair'] as const

const readSrc = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

function makeCtx(overrides: Record<string, any> = {}) {
  const disposers: (() => void)[] = []
  return {
    logger: { info: () => {}, warn: () => {} },
    effect: (fn: any) => { const d = fn(); if (typeof d === 'function') disposers.push(d); return d },
    connection: { rpc: { handle: () => () => {} } },
    get: () => undefined,
    _disposers: disposers,
    ...overrides,
  }
}

describe('auto-resume removed from the core plugin', () => {
  let home: string
  let savedHome: string | undefined
  let savedDshHome: string | undefined

  beforeEach(() => {
    vi.useRealTimers()
    home = mkdtempSync(join(tmpdir(), 'core-no-resume-'))
    savedHome = process.env.HOME
    savedDshHome = process.env.DSH_HOME
    process.env.HOME = home
    delete process.env.DSH_HOME
  })

  afterEach(() => {
    vi.useRealTimers()
    if (savedHome === undefined) delete process.env.HOME
    else process.env.HOME = savedHome
    if (savedDshHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = savedDshHome
    rmSync(home, { recursive: true, force: true })
  })

  it('registers no resume health tool and still registers the manual preset repair tool', () => {
    const registered: string[] = []
    const tools = { register: (def: any) => { registered.push(def.name); return () => {} } }
    const ctx = makeCtx({ tools, get: (key: string) => (key === 'tools' ? tools : undefined) })

    expect(() => apply(ctx)).not.toThrow()
    expect(registered).not.toContain('maestro_resume_tool_health')
    expect(registered).toContain('maestro_repair_session_preset')
    for (const d of ctx._disposers) expect(() => d()).not.toThrow()
  })

  it('does not resume or follow up after boot when a session log holds an interrupted turn', async () => {
    const sessionsDir = join(home, '.dsh', 'sessions', 'proj', 'session-1')
    mkdirSync(sessionsDir, { recursive: true })
    const now = Date.now()
    writeFileSync(join(sessionsDir, 'session.jsonl'), [
      JSON.stringify({ type: 'request/context', time: now, data: { provider: 'example-provider', model: 'example-model' } }),
      JSON.stringify({ type: 'turn/end', time: now, data: { reason: { kind: 'interrupted' } } }),
    ].join('\n') + '\n')

    const resume = vi.fn(async () => ({ agent: { followup: vi.fn() } }))
    const followup = vi.fn()
    const ctx = makeCtx({
      get: (key: string) => {
        if (key === 'agents') return { resume, get: () => undefined }
        return undefined
      },
    })

    vi.useFakeTimers()
    expect(() => apply(ctx)).not.toThrow()
    await vi.advanceTimersByTimeAsync(9000)
    // The resume path awaits a dynamic import; let that import settle on the
    // real event loop before asserting on the spies.
    vi.useRealTimers()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(resume).not.toHaveBeenCalled()
    expect(followup).not.toHaveBeenCalled()
  })

  it('keeps the canonical docs free of the removed feature', () => {
    const removed = [
      '/dsh-maestro-supervisor-resume',
      'runAutoResume',
      'resumeInterrupted',
      'findInterrupted',
      'findDanglingOpenTurns',
      'autoResumeEnabled',
      'autoResumeWithin',
      'resumeCoreToolPolicy',
      'resumeAutoRepair',
    ]
    for (const file of ['AGENTS.md', 'CONTRIBUTING.md', 'README.md']) {
      const text = readSrc(`../${file}`)
      for (const token of removed) {
        expect(text, `${file} must not instruct readers to use ${token}`).not.toContain(token)
      }
    }
  })

  it('loads a settings file carrying stale supervisor keys with no effective config for them', async () => {
    const settingsDir = join(home, 'dsh-maestro-config')
    mkdirSync(settingsDir, { recursive: true })
    writeFileSync(join(settingsDir, 'settings.json'), JSON.stringify({
      version: 1,
      domains: {
        supervisor: {
          autoResumeEnabled: false,
          autoResumeWithin: 9,
          resumeCoreToolPolicy: 'park',
          resumeAutoRepair: false,
          intervalMs: 5000,
        },
      },
    }))

    const cfg: any = await createMaestroConfigService({ dshHome: home }).get('supervisor')
    expect(cfg.intervalMs).toBe(5000)
    const patch = readSrc('../cordis.patch.yml')
    const plugin = readSrc('../src/host/plugin.ts')
    for (const key of removedKeys) {
      expect(patch).not.toContain(key)
      expect(plugin).not.toContain(key)
    }
  })
})
