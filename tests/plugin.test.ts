import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, it, expect, vi } from 'vitest'
import { apply, createSessionHealthRpcHandler, inject } from '../src/host/plugin.js'


/**
 * The plugin's own source text. The `inject` contract below is about WHICH
 * services block activation, and that cannot be asserted from the exported
 * array alone — the interesting half is that the source resolves each service
 * lazily instead of reading it off ctx directly.
 */
const sourceOfPlugin = readFileSync(
  fileURLToPath(new URL('../src/host/plugin.ts', import.meta.url)),
  'utf8',
)

const restartToolSource = readFileSync(
  fileURLToPath(new URL('../src/host/restart-tool.ts', import.meta.url)),
  'utf8',
)

function makeCtx(overrides: Record<string, any> = {}) {
  const logs: string[] = []
  return {
    logger: {
      info: (msg: string) => logs.push(`info:${msg}`),
      warn: (msg: string) => logs.push(`warn:${msg}`),
    },
    sessions: { get: () => undefined },
    get: (key: string) => (overrides[key] !== undefined ? overrides[key] : undefined),
    _logs: logs,
    ...overrides,
  }
}


function makeCtxWithEffect(overrides: Record<string, any> = {}) {
  const logs: string[] = []
  const rpcHandlers: { channel: string; arity: number }[] = []
  return {
    logger: { info: (m: string) => logs.push(`info:${m}`), warn: (m: string) => logs.push(`warn:${m}`) },
    effect: (fn: any) => fn(),
    connection: {
      rpc: {
        // Mirrors the real HostConnectionRpc.handle(channel, handler) — two
        // parameters. Loopback is a transport property (connection.isLoopback),
        // never a per-channel option, so the mock must not accept one.
        handle: (...args: any[]) => {
          rpcHandlers.push({ channel: args[0], arity: args.length })
          return () => {}
        },
      },
    },
    sessions: { get: () => undefined },
    get: () => undefined,
    _logs: logs,
    _rpcHandlers: rpcHandlers,
    ...overrides,
  }
}

describe('apply', () => {
  it('declares no blocking service dependency', () => {
    // Cordis holds activation until every name in `inject` exists, so an empty
    // list keeps registration off the boot's service-arrival path.
    expect([...inject]).toEqual([])
  })

  // Each consumer resolves its service inside a child fiber, so a late service
  // cannot hold the row's own activation. Measured 2026-10-05: with five
  // declared names, registration fired 343s after the host started.
  it.each(['tools', 'skills', 'connection'])(
    'does not gate activation on %s, resolving it lazily instead',
    (service) => {
      expect(inject, `inject still blocks activation on '${service}'`)
        .not.toContain(service)
      expect(sourceOfPlugin).toContain(`'${service}'`)
    },
  )

  it('resolves tools and connection through a lazy lookup before touching ctx', () => {
    // Both registrations used to depend on the service being injected. Each now
    // asks ctx.get first, with the property read kept only as a fallback.
    expect(sourceOfPlugin).toContain("ctx.get?.('tools') as any) ?? ctx.tools")
    expect(sourceOfPlugin).toContain("ctx.get?.('connection')")
    // registerRestartTool had four ctx.tools.register calls that would each
    // throw inside the effect whenever only the lazy lookup answered.
    expect(restartToolSource).not.toMatch(/\bctx\.tools\.register\b/)
  })
  it('still registers the restart tool when tools arrives only via ctx.get', async () => {
    const registered: any[] = []
    const disposers: (() => void)[] = []
    const ctx = makeCtxWithEffect({
      effect: (fn: any) => { const d = fn(); disposers.push(d); return d },
      // No `tools` property — only the lazy lookup answers.
      get: (key: string) => (key === 'tools'
        ? { register: (def: any) => { registered.push(def); return () => {} } }
        : undefined),
    })

    expect(() => apply(ctx)).not.toThrow()
    expect(registered.some(t => t.name === 'dsh_web_restart'))
      .toBe(true)
    for (const d of disposers) { expect(() => d()).not.toThrow() }
  })

  it('still registers the skills provider when skills arrives only via ctx.get', () => {
    const registerProviderSpy = vi.fn(() => () => {})
    const disposers: (() => void)[] = []
    const ctx = makeCtxWithEffect({
      effect: (fn: any) => { const d = fn(); disposers.push(d); return d },
      get: (key: string) => (key === 'skills' ? { registerProvider: registerProviderSpy } : undefined),
    })

    expect(() => apply(ctx)).not.toThrow()
    expect(registerProviderSpy).toHaveBeenCalledTimes(1)
    for (const d of disposers) { expect(() => d()).not.toThrow() }
  })

  it('resolves skills lazily so the provider registers without a blocking inject', () => {
    // The lookup moved into the `['skills']` child fiber, where `skills` is
    // guaranteed active; what the assertion protects is a lazy lookup rather
    // than a bare property read that only works under a declared inject.
    expect(sourceOfPlugin).toContain("get?.('skills')")
    expect(sourceOfPlugin).toContain("['skills']")
  })

  it('resolves tools lazily so the restart tool registers without a blocking inject', () => {
    // registerRestartTool used to read ctx.tools.register directly, which made
    // the tool silently never register whenever only ctx.get answered. It now
    // resolves tools first and throws a clear error if neither path answers.
    expect(sourceOfPlugin).toContain("ctx.get?.('tools') as any) ?? ctx.tools")
    expect(restartToolSource).not.toMatch(/\bctx\.tools\.register\b/)
  })

  it('registers dsh_web_restart through apply() wiring via ctx.tools', async () => {
    const registered: any[] = []
    const disposers: (() => void)[] = []
    // Cordis inject exposes the 'tools' service as the plugin ctx's `tools`
    // property — simulate that exactly (ctx.get('tools') is NOT the path used).
    const ctx = makeCtxWithEffect({
      effect: (fn: any) => { const d = fn(); disposers.push(d); return d },
      tools: { register: (def: any) => { registered.push(def); return () => {} } },
      get: () => undefined,
    })
    expect(() => apply(ctx)).not.toThrow()
    expect(registered.some(t => t.name === 'dsh_web_restart')).toBe(true)
    for (const d of disposers) { expect(() => d()).not.toThrow() }
  })

  it('registers a skills provider via ctx.get(skills) that lists the dsh-safe-restart candidate and unregisters on dispose', async () => {
    const unregisterSpy = vi.fn(() => {})
    const registerProviderSpy = vi.fn(() => unregisterSpy)
    const disposers: (() => void)[] = []
    const ctx = makeCtxWithEffect({
      effect: (fn: any) => { const d = fn(); disposers.push(d); return d },
      get: (key: string) => (key === 'skills' ? { registerProvider: registerProviderSpy } : undefined),
    })

    expect(() => apply(ctx)).not.toThrow()

    // registration went through the real apply() wiring, not a direct call
    expect(registerProviderSpy).toHaveBeenCalledTimes(1)
    const providerFactory = registerProviderSpy.mock.calls[0][0] as () => any
    const provider = providerFactory()
    const candidates = await provider.list({})
    expect(candidates.map((c: any) => c.name)).toEqual(['dsh-safe-restart'])
    expect(candidates[0].provider).toBe('maestro-supervisor')
    expect(candidates[0].resourceBase?.path).toMatch(/skills[\\/]dsh-safe-restart$/)

    // effect disposers unregister RPC and attempt skill deregistration without throwing
    expect(disposers.length).toBeGreaterThanOrEqual(2)
    expect(() => disposers.forEach((d) => d())).not.toThrow()
    expect(unregisterSpy).toHaveBeenCalledTimes(1)
  })

  it('registers the dsh_web_restart tool through apply() when ctx.tools.register is available', () => {
    const registered: any[] = []
    const ctx = makeCtxWithEffect({ tools: { register: (d: any) => { registered.push(d); return () => {} } } })
    expect(() => apply(ctx)).not.toThrow()
    expect(registered.some(t => t.name === 'dsh_web_restart')).toBe(true)
  })

  it('does not throw when ctx.tools is missing entirely (restart tool degrades to a logged skip)', () => {
    const ctx = makeCtxWithEffect() // no tools key
    expect(() => apply(ctx)).not.toThrow()
  })

  /**
   * Models the LIVE boot ordering: `inject` is empty, so this row activates as
   * soon as its entry loads, which is before the `tools`/`skills` fibers are
   * ACTIVE. `ctx.get` is strict — ReflectService only resolves an ACTIVE
   * providing fiber — so reading those services during apply() yields
   * undefined. Every other apply() test hands the services over synchronously
   * and therefore cannot observe a registration dropped for a late service.
   */
  function makeDeferredServiceCtx() {
    const logs: string[] = []
    const registered: any[] = []
    const providers: any[] = []
    const active = new Set<string>()
    const waiting: { names: string[]; body: (scoped: any) => void }[] = []

    const service = (name: string) => (name === 'skills'
      ? { registerProvider: (factory: any) => { providers.push(factory); return () => {} } }
      : { register: (def: any) => { registered.push(def); return () => {} } })

    const ctx: any = {
      logger: { info: (m: string) => logs.push(`info:${m}`), warn: (m: string) => logs.push(`warn:${m}`) },
      effect: (fn: any) => fn(),
      connection: { rpc: { handle: () => () => {} } },
      sessions: { get: () => undefined },
      get: (key: string) => (active.has(key) ? service(key) : undefined),
      // A child fiber carries its own inject list and activates independently
      // once those services exist; the parent row is not held up by it.
      inject: (names: string[], body: (scoped: any) => void) => { waiting.push({ names, body }) },
      _logs: logs,
    }

    return {
      ctx,
      registered,
      providers,
      /** Activate the named services, then run every waiting child fiber. */
      arrive(names: string[]) {
        for (const n of names) active.add(n)
        for (let i = waiting.length - 1; i >= 0; i--) {
          const w = waiting[i]!
          if (!w.names.every((n) => active.has(n))) continue
          waiting.splice(i, 1)
          const scoped: any = { ...ctx, get: (k: string) => (active.has(k) ? service(k) : undefined) }
          for (const n of w.names) scoped[n] = service(n)
          w.body(scoped)
        }
      },
    }
  }

  it('registers dsh_web_restart once tools arrives after the row has activated', () => {
    const h = makeDeferredServiceCtx()
    expect(() => apply(h.ctx)).not.toThrow()
    // Nothing may be claimed before the service exists.
    expect(h.registered.map((t) => t.name)).not.toContain('dsh_web_restart')

    h.arrive(['tools'])
    expect(h.registered.map((t) => t.name)).toContain('dsh_web_restart')
  })

  it('registers the dsh-safe-restart skill provider once skills arrives late', () => {
    const h = makeDeferredServiceCtx()
    apply(h.ctx)
    expect(h.providers).toHaveLength(0)

    h.arrive(['skills'])
    expect(h.providers).toHaveLength(1)
  })

  it('registers the restart tool when skills is absent, so a missing skill service cannot suppress it', () => {
    const h = makeDeferredServiceCtx()
    apply(h.ctx)
    h.arrive(['tools']) // skills never activates
    expect(h.registered.map((t) => t.name)).toContain('dsh_web_restart')
  })

  it('defers tool registration to a child fiber instead of gating the row on tools', () => {
    const h = makeDeferredServiceCtx()
    apply(h.ctx)
    // The row finished activating while tools was still unavailable, so the
    // boot resume scan kept its own timing.
    expect(h.ctx._logs.filter((l: string) => l.includes('tools service unavailable'))).toHaveLength(0)
  })

  it('registers a tools/pre-execute self-kill guard via apply when ctx.on exists', () => {
    const onCalls: any[] = []
    const ctx = makeCtxWithEffect({ on: (ev: string, h: any) => { onCalls.push([ev, h]); return () => {} } })
    expect(() => apply(ctx)).not.toThrow()
    expect(onCalls.some(([ev]) => ev === 'tools/pre-execute')).toBe(true)
  })

  it('denies a bash self-kill through the pre-execute guard registered by apply', async () => {
    let handler: any
    const ctx = makeCtxWithEffect({ on: (ev: string, h: any) => { if (ev === 'tools/pre-execute') handler = h; return () => {} } })
    apply(ctx)
    expect(typeof handler).toBe('function')
    const res = await handler({ name: 'bash', args: { command: 'systemctl --user restart dsh-web' } }, async () => ({ kind: 'allow' }))
    expect(res).toMatchObject({ kind: 'deny' })
    expect(res.reason).toContain('dsh_web_restart')
    const benign = await handler({ name: 'bash', args: { command: 'ls -la' } }, async () => ({ kind: 'allow' }))
    expect(benign).toEqual({ kind: 'allow' })
  })

  it('does not throw when ctx.on is missing entirely', () => {
    const ctx = makeCtxWithEffect() // no on method
    expect(() => apply(ctx)).not.toThrow()
  })

  it('registers each RPC handler exactly once on host-valid channel names', () => {
    const ctx = makeCtxWithEffect()
    apply(ctx)
    const channels = ctx._rpcHandlers.map((r: any) => r.channel)
    expect(channels).toEqual(['/dsh-maestro-supervisor-session-health'])
    // Every channel must satisfy the host channel contract (/^\/[A-Za-z0-9._~-]+$/ —
    // assertChannel rejects inner slashes, so the sibling dash convention applies).
    for (const ch of channels) expect(ch).toMatch(/^\/[A-Za-z0-9._~-]+$/)
    // handle() takes exactly (channel, handler): passing an `authority` option
    // is silently ignored by the real host, so pin the arity, not an option.
    for (const r of ctx._rpcHandlers) expect(r.arity).toBe(2)
  })

  it('routes a loopback session-health request to runSessionHealthCheck with repair on', async () => {
    const ctx = makeCtx()
    const run = vi.fn(async () => ({ fixed: 1, quarantined: 0, remaining: 2 }))
    const handler = createSessionHealthRpcHandler(ctx, { run, config: { sessionLogRoot: '/sessions/root' } })

    await expect(handler('scan', {}, new AbortController().signal))
      .resolves.toEqual({ ok: true, value: { fixed: 1, quarantined: 0, remaining: 2 } })
    expect(run).toHaveBeenCalledWith('/sessions/root', { repair: true, quarantine: false })
  })

  it('prefers payload.root over config.sessionLogRoot for the session-health root', async () => {
    const ctx = makeCtx()
    const run = vi.fn(async () => ({ fixed: 0, quarantined: 0, remaining: 0 }))
    const handler = createSessionHealthRpcHandler(ctx, { run, config: { sessionLogRoot: '/cfg/root' } })

    await handler('scan', { root: '/payload/root' }, new AbortController().signal)
    expect(run).toHaveBeenCalledWith('/payload/root', { repair: true, quarantine: false })
  })

  it('reports a failed session-health scan as an error envelope instead of throwing', async () => {
    const ctx = makeCtx()
    const run = vi.fn(async () => { throw new Error('scan boom') })
    const handler = createSessionHealthRpcHandler(ctx, { run })

    await expect(handler('scan', {}, new AbortController().signal))
      .resolves.toEqual({ ok: false, error: { code: 'session-health-failed', message: 'scan boom' } })
  })

  it('registers the maestro_session_health host tool through apply() wiring', () => {
    const registered: any[] = []
    const ctx = makeCtxWithEffect({ tools: { register: (d: any) => { registered.push(d); return () => {} } } })
    apply(ctx)
    expect(registered.some(t => t.name === 'maestro_session_health')).toBe(true)
  })

  it('does not throw when ctx.connection.rpc.handle itself throws', () => {
    const ctx = makeCtxWithEffect({
      connection: { rpc: { handle: () => { throw new Error('bad channel') } } },
    })
    expect(() => apply(ctx)).not.toThrow()
  })

  it('does not throw when ctx.connection is missing entirely', () => {
    const ctx = makeCtxWithEffect({ connection: undefined })
    expect(() => apply(ctx)).not.toThrow()
  })

  it('returns a disposer from the guard effect without throwing', () => {
    const ctx = makeCtxWithEffect()
    let disposer: any
    ctx.effect = (fn: any) => { disposer = fn(); return disposer }
    apply(ctx)
    expect(typeof disposer).toBe('function')
    expect(() => disposer()).not.toThrow()
  })

  it('does not throw when ctx.effect itself throws', () => {
    const ctx = makeCtxWithEffect({
      effect: () => { throw new Error('effect boom') },
    })
    expect(() => apply(ctx)).not.toThrow()
  })

  it('does not throw when ctx.effect is missing entirely', () => {
    const ctx = makeCtxWithEffect({ effect: undefined })
    expect(() => apply(ctx)).not.toThrow()
  })

  it('does not throw when ctx.connection.rpc.handle throws AND the logger.warn used to report it also throws', () => {
    const ctx = makeCtxWithEffect({
      connection: { rpc: { handle: () => { throw new Error('bad channel') } } },
      logger: {
        info: () => {},
        warn: () => { throw new Error('logger boom') },
      },
    })
    expect(() => apply(ctx)).not.toThrow()
  })
})
