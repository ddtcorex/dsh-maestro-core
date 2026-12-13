import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync, symlinkSync, readlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { registerRestartTool, isPluginTreeChanged, dryBootVerify, copyProfileForDryBoot } from '../src/host/restart-tool.js'

// Point os.homedir() at a per-file temp home: tool registration, dry-boot
// gating and the intent sidecar never touch the real ~/.dsh — a live
// supervisor daemon there would act on a real restart-request marker and
// restart the running dsh web.
let fakeHome = ''
beforeEach(() => {
  fakeHome = mkdtempSync(join(tmpdir(), 'dsh-tool-home-'))
})
afterEach(() => {
  vi.unstubAllGlobals()
})
afterAll(() => {
  if (fakeHome) {
    try { rmSync(fakeHome, { recursive: true, force: true }) } catch {}
  }
})

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return {
    ...actual,
    homedir: () => fakeHome,
  }
})

// dryBootVerify must be unit-tested with a mocked spawn (never a real node
// boot). The fake child keeps `exitCode` null while the fetch stub serves 200.
const { spawnMock, childKillMock, execFileSyncMock } = vi.hoisted(() => ({
  spawnMock: vi.fn(),
  childKillMock: vi.fn(),
  // Stubs the daemon-freshness probe's read-only `systemctl --user show`, so the
  // suite never asks the real systemd about a real daemon. Empty output reads
  // as "no daemon", i.e. verdict `absent`.
  execFileSyncMock: vi.fn(() => ''),
}))
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return {
    ...actual,
    spawn: spawnMock,
    execFileSync: execFileSyncMock,
  }
})

function fakeChild(exitCode: number | null) {
  return {
    exitCode,
    stdout: { on: () => {} },
    stderr: { on: () => {} },
    kill: childKillMock,
  } as any
}

describe('registerRestartTool', () => {
  it('registers the tool and hands off via restart-request marker (never restarts itself)', async () => {
    const registered: any[] = []
    const ctx: any = {
      tools: { register: (def: any) => { registered.push(def); return () => {} } },
      logger: { info: () => {}, warn: () => {} },
      get: () => undefined,
    }
    const deps = {
      sessionIdOf: () => 'proj/abc',
      dryBoot: async () => ({ ok: true, detail: '200' }),
      writeRestartRequest: vi.fn(),
    }
    const dispose = registerRestartTool(ctx, deps as any)
    const tool = registered.find(t => t.name === 'dsh_web_restart')
    expect(tool).toBeDefined()
    const result = await tool.execute({ reason: 'plugin fixed' }, {})
    expect(result.ok).toBe(true)
    expect(deps.writeRestartRequest).toHaveBeenCalledWith(
      expect.objectContaining({ callerSessionId: 'proj/abc', reason: 'plugin fixed' }), expect.any(Number))
    expect(result.detail).toMatch(/scheduled/)
    dispose()
  })

  it('refuses when the dry-boot gate fails (bad plugin change)', async () => {
    const tool: any[] = []
    const ctx: any = {
      tools: { register: (d: any) => { tool.push(d); return () => {} } },
      logger: { info: () => {}, warn: () => {} },
      get: () => undefined,
    }
    const deps = {
      sessionIdOf: () => 'proj/abc',
      dryBoot: async () => ({ ok: false, detail: 'ERR_MODULE_NOT_FOUND' }),
      writeRestartRequest: vi.fn(),
    }
    registerRestartTool(ctx, deps as any)
    const t = tool.find(x => x.name === 'dsh_web_restart')
    const result = await t.execute({}, {})
    expect(result.ok).toBe(false)
    expect(deps.writeRestartRequest).not.toHaveBeenCalled()
  })

  it('schedules without a dry-boot when pluginChanged is explicitly false', async () => {
    const registered: any[] = []
    const ctx: any = {
      tools: { register: (def: any) => { registered.push(def); return () => {} } },
      logger: { info: () => {}, warn: () => {} },
      get: () => undefined,
    }
    const dryBoot = vi.fn(async () => ({ ok: false, detail: 'should not run' }))
    const deps = { sessionIdOf: () => 'proj/abc', dryBoot, writeRestartRequest: vi.fn() }
    registerRestartTool(ctx, deps as any)
    const t = registered.find(x => x.name === 'dsh_web_restart')
    const result = await t.execute({ pluginChanged: false }, {})
    expect(result.ok).toBe(true)
    expect(dryBoot).not.toHaveBeenCalled()
  })

  // Measured 2026-10-02: schedule → outcome took 5m04s, not the "≈30s" this
  // tool used to promise. The estimate is the agent's only plan, so it has to
  // match the clock — and it has to say where to verify from, because the swap
  // kills the calling turn.
  it('states the measured swap budget and sends verification to the next turn', async () => {
    const registered: any[] = []
    const ctx: any = {
      tools: { register: (def: any) => { registered.push(def); return () => {} } },
      logger: { info: () => {}, warn: () => {} },
      get: () => undefined,
    }
    const deps = {
      sessionIdOf: () => 'proj/abc',
      dryBoot: async () => ({ ok: true, detail: '200' }),
      writeRestartRequest: vi.fn(),
      daemonState: () => ({ verdict: 'fresh' as const, pid: 31181, startMs: 1, libMs: 2 }),
    }
    const dispose = registerRestartTool(ctx, deps as any)
    const t = registered.find(x => x.name === 'dsh_web_restart')
    const result = await t.execute({}, {})
    expect(result.detail).not.toMatch(/≈30s/)
    expect(result.detail).toMatch(/1-5 min/)
    expect(result.detail).toMatch(/next turn/i)
    expect(result.detail).toMatch(/dsh_web_restart_status/)
    dispose()
  })

  it('carries the daemon reload command when that daemon is stale', async () => {
    const registered: any[] = []
    const ctx: any = {
      tools: { register: (def: any) => { registered.push(def); return () => {} } },
      logger: { info: () => {}, warn: () => {} },
      get: () => undefined,
    }
    const deps = {
      sessionIdOf: () => 'proj/abc',
      dryBoot: async () => ({ ok: true, detail: '200' }),
      writeRestartRequest: vi.fn(),
      daemonState: () => ({ verdict: 'stale' as const, pid: 2080, startMs: 1, libMs: 2 }),
    }
    const dispose = registerRestartTool(ctx, deps as any)
    const t = registered.find(x => x.name === 'dsh_web_restart')
    const result = await t.execute({}, {})
    expect(result.detail).toContain('stale')
    expect(result.detail).toContain('kill -TERM 2080')
    dispose()
  })

  it('reports the daemon as absent instead of failing when no systemd owns it', async () => {
    const registered: any[] = []
    const ctx: any = {
      tools: { register: (def: any) => { registered.push(def); return () => {} } },
      logger: { info: () => {}, warn: () => {} },
      get: () => undefined,
    }
    const deps = {
      sessionIdOf: () => 'proj/abc',
      dryBoot: async () => ({ ok: true, detail: '200' }),
      writeRestartRequest: vi.fn(),
    }
    const dispose = registerRestartTool(ctx, deps as any)
    const t = registered.find(x => x.name === 'dsh_web_restart')
    const result = await t.execute({}, {})
    // execFileSync is stubbed to '' → no MainPID → absent, and the restart is
    // still scheduled: an unmeasurable daemon must never block a swap.
    expect(result.ok).toBe(true)
    expect(result.detail).toMatch(/absent/)
    dispose()
  })

  it('refuses to schedule when the calling session cannot be identified', async () => {
    const registered: any[] = []
    const ctx: any = {
      tools: { register: (def: any) => { registered.push(def); return () => {} } },
      logger: { info: () => {}, warn: () => {} },
      get: () => undefined,
    }
    const deps = {
      dryBoot: async () => ({ ok: true, detail: '200' }),
      writeRestartRequest: vi.fn(),
    } // no sessionIdOf and no agent on the exec → truly caller-less
    registerRestartTool(ctx, deps as any)
    const t = registered.find(x => x.name === 'dsh_web_restart')
    const result = await t.execute({ pluginChanged: false }, { name: 'bash', arguments: {} })
    expect(result.ok).toBe(false)
    expect(result.detail).toMatch(/cannot identify the calling session/)
    expect(deps.writeRestartRequest).not.toHaveBeenCalled()
  })

  it('identifies the calling session from the ToolRunContext agent.id without sessionIdOf', async () => {
    const registered: any[] = []
    const ctx: any = {
      tools: { register: (def: any) => { registered.push(def); return () => {} } },
      logger: { info: () => {}, warn: () => {} },
      get: () => undefined,
    }
    const deps = {
      dryBoot: async () => ({ ok: true, detail: '200' }),
      writeRestartRequest: vi.fn(),
    } // no injected sessionIdOf — the real dsh-tools dispatch shape carries the id on exec.agent
    registerRestartTool(ctx, deps as any)
    const t = registered.find(x => x.name === 'dsh_web_restart')
    // Realistic ToolRunContext: { callId, rootCallId, name, arguments, agent: Agent, ... }
    const exec = { name: 'bash', arguments: {}, agent: { id: 'proj/s-1' } }
    const result = await t.execute({ pluginChanged: false, reason: 'plugin v2' }, exec)
    expect(result.ok).toBe(true)
    expect(deps.writeRestartRequest).toHaveBeenCalledWith(
      expect.objectContaining({ callerSessionId: 'proj/s-1', reason: 'plugin v2' }), expect.any(Number))
    expect(result.detail).toMatch(/caller proj\/s-1/)
  })

  it('falls back to the agent session id when agent.id is absent', async () => {
    const registered: any[] = []
    const ctx: any = {
      tools: { register: (def: any) => { registered.push(def); return () => {} } },
      logger: { info: () => {}, warn: () => {} },
      get: () => undefined,
    }
    const deps = { dryBoot: async () => ({ ok: true, detail: '200' }), writeRestartRequest: vi.fn() }
    registerRestartTool(ctx, deps as any)
    const t = registered.find(x => x.name === 'dsh_web_restart')
    const exec = { name: 'bash', arguments: {}, agent: { session: { id: 'proj/s-9' } } }
    const result = await t.execute({ pluginChanged: false }, exec)
    expect(result.ok).toBe(true)
    expect(deps.writeRestartRequest).toHaveBeenCalledWith(
      expect.objectContaining({ callerSessionId: 'proj/s-9' }), expect.any(Number))
  })

  it('writes the intent sidecar with a flattened filename for slash-namespaced ids', async () => {
    const registered: any[] = []
    const ctx: any = {
      tools: { register: (def: any) => { registered.push(def); return () => {} } },
      logger: { info: () => {}, warn: () => {} },
      get: () => undefined,
    }
    const deps = {
      sessionIdOf: () => 'proj/abc',
      dryBoot: async () => ({ ok: true, detail: '200' }),
      writeRestartRequest: vi.fn(),
    }
    registerRestartTool(ctx, deps as any)
    const t = registered.find(x => x.name === 'dsh_web_restart')
    const result = await t.execute({ reason: 'plugin fixed' }, {})
    expect(result.ok).toBe(true)
    // 'proj/abc' must flatten to a single file — never a nested intents/proj/ dir.
    const sidecar = join(fakeHome, '.dsh/.supervisor/intents/proj_abc.json')
    expect(existsSync(sidecar)).toBe(true)
    const j = JSON.parse(readFileSync(sidecar, 'utf8'))
    expect(j.sessionId).toBe('proj/abc')
    expect(j.reason).toBe('plugin fixed')
  })
})

describe('dryBootVerify', () => {
  it('kills the spawned child on every exit path (success and failure)', async () => {
    mkdirSync(join(fakeHome, '.dsh/profiles/web'), { recursive: true })
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200 }) as any))

    // Success: the child keeps running after serving 200 — the finally must
    // SIGKILL it, otherwise a dsh web orphan survives on the ephemeral port
    // whose temp DSH_HOME is deleted underneath it.
    childKillMock.mockClear()
    spawnMock.mockReturnValue(fakeChild(null))
    const okRes = await dryBootVerify(fakeHome, { timeoutMs: 10_000 })
    expect(okRes.ok).toBe(true)
    expect(childKillMock).toHaveBeenCalledWith('SIGKILL')

    // Failure: the child exits nonzero before serving — killed and reported.
    childKillMock.mockClear()
    spawnMock.mockReturnValue(fakeChild(7))
    const failRes = await dryBootVerify(fakeHome, { timeoutMs: 10_000 })
    expect(failRes.ok).toBe(false)
    expect(failRes.detail).toMatch(/exit 7/)
    expect(childKillMock).toHaveBeenCalledWith('SIGKILL')
  })

  it('boots the packaged bin named by DSH_BIN instead of the source checkout', async () => {
    mkdirSync(join(fakeHome, '.dsh/profiles/web'), { recursive: true })
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200 }) as any))
    vi.stubEnv('DSH_BIN', '/rt/current/bin/dsh')
    try {
      spawnMock.mockClear()
      spawnMock.mockReturnValue(fakeChild(null))
      await dryBootVerify('/work/deepseek-harness', { timeoutMs: 10_000 })
      const [command, args, opts] = spawnMock.mock.calls[0]
      expect(command).toBe(process.execPath)
      expect(args.slice(0, 3)).toEqual(['/rt/current/bin/dsh', 'web', '--no-open'])
      expect(opts.cwd).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('dsh_web_dryboot', () => {
  it('runs the dry-boot gate and returns its result without scheduling', async () => {
    const registered: any[] = []
    const ctx: any = {
      tools: { register: (d: any) => { registered.push(d); return () => {} } },
      logger: { info: () => {}, warn: () => {} },
      get: () => undefined,
    }
    const dryBoot = vi.fn(async () => ({ ok: true, detail: 'dry-boot ok' }))
    const writeRestartRequest = vi.fn()
    registerRestartTool(ctx, { dryBoot, writeRestartRequest, harnessRoot: '/repo' } as any)
    const t = registered.find(x => x.name === 'dsh_web_dryboot')
    expect(t).toBeDefined()
    const result = await t.execute({ timeoutMs: 5000 }, {})
    expect(dryBoot).toHaveBeenCalledWith('/repo', { timeoutMs: 5000 })
    expect(result).toEqual({ ok: true, detail: 'dry-boot ok' })
    expect(writeRestartRequest).not.toHaveBeenCalled()
  })
})

describe('dsh_web_gc', () => {
  const ORPHAN = { pid: 101, cmd: 'node --import tsx/esm apps/cli/src/bin.ts web --port 9417', env: 'DSH_HOME=/tmp/dsh-dryboot-x\0PATH=/usr/bin' }
  function makeCtx(registered: any[]) {
    return {
      tools: { register: (d: any) => { registered.push(d); return () => {} } },
      logger: { info: () => {}, warn: () => {} },
      get: () => undefined,
    } as any
  }
  it('previews without killing when confirm is not true', async () => {
    const registered: any[] = []
    const killPid = vi.fn()
    registerRestartTool(makeCtx(registered), {
      gcReaders: {
        readProc: () => [ORPHAN],
        ssPortsOf: () => [9417],
        selfPid: 1,
      },
      killPid,
    } as any)
    const t = registered.find(x => x.name === 'dsh_web_gc')
    expect(t).toBeDefined()
    const result = await t.execute({}, {})
    expect(result).toEqual({ killed: [], candidates: [{ pid: 101, port: 9417, dshHome: '/tmp/dsh-dryboot-x' }] })
    expect(killPid).not.toHaveBeenCalled()
  })
  it('kills and verifies absence with confirm:true', async () => {
    const registered: any[] = []
    let alive = true
    const killPid = vi.fn(() => { alive = false })
    registerRestartTool(makeCtx(registered), {
      gcReaders: {
        readProc: () => (alive ? [ORPHAN] : []),
        ssPortsOf: () => (alive ? [9417] : []),
        selfPid: 1,
      },
      killPid,
    } as any)
    const t = registered.find(x => x.name === 'dsh_web_gc')
    const result = await t.execute({ confirm: true }, {})
    expect(killPid).toHaveBeenCalledWith(101, 'SIGKILL')
    expect(result).toEqual({ killed: [101], candidates: [] })
  })
  it('never returns the host itself, live-port holders, or real-home processes', async () => {
    const registered: any[] = []
    const killPid = vi.fn()
    registerRestartTool(makeCtx(registered), {
      gcReaders: {
        readProc: () => [
          { pid: 1, cmd: 'node apps/cli/src/bin.ts web', env: 'DSH_HOME=/home/u/.dsh' },
          { pid: 102, cmd: 'node --import tsx/esm apps/cli/src/bin.ts web', env: 'DSH_HOME=/tmp/dsh-dryboot-y' },
          { pid: 103, cmd: 'node --import tsx/esm apps/cli/src/bin.ts web', env: 'DSH_HOME=/home/u/.dsh' },
        ],
        ssPortsOf: (pid: number) => (pid === 102 ? [3080] : pid === 103 ? [9418] : [3082]),
        selfPid: 1,
      },
      killPid,
    } as any)
    const t = registered.find(x => x.name === 'dsh_web_gc')
    const result = await t.execute({ confirm: true }, {})
    expect(result).toEqual({ killed: [], candidates: [] })
    expect(killPid).not.toHaveBeenCalled()
  })
  it('reaps a dry-boot orphan started from the packaged bin', async () => {
    const registered: any[] = []
    let alive = true
    const killPid = vi.fn(() => { alive = false })
    registerRestartTool(makeCtx(registered), {
      gcReaders: {
        readProc: () => (alive ? [{ pid: 104, cmd: 'node /rt/current/bin/dsh web --no-open --port 9419', env: 'DSH_HOME=/tmp/dsh-dryboot-z' }] : []),
        ssPortsOf: () => (alive ? [9419] : []),
        selfPid: 1,
      },
      killPid,
    } as any)
    const t = registered.find(x => x.name === 'dsh_web_gc')
    const result = await t.execute({ confirm: true }, {})
    expect(killPid).toHaveBeenCalledWith(104, 'SIGKILL')
    expect(result).toEqual({ killed: [104], candidates: [] })
  })
  // Measured 2026-11-28: the debug-agent dry-boot (defaultDryBoot) boots on a
  // `mktemp -d` home (/tmp/tmp.XXXXXX) and a 19000-19999 port, so a leaked one
  // was invisible to this reaper: `dsh_web_gc` answered candidates: [] while
  // the orphan held 253M RSS + 234M swap on an already memory-starved host.
  it('reaps a debug-agent orphan on a mktemp home and a 19xxx port', async () => {
    const registered: any[] = []
    let alive = true
    const killPid = vi.fn(() => { alive = false })
    registerRestartTool(makeCtx(registered), {
      gcReaders: {
        readProc: () => (alive ? [{ pid: 105, cmd: 'node /rt/current/bin/dsh web --port 19515 --no-open', env: 'DSH_HOME=/tmp/tmp.NGDMmVlBrb' }] : []),
        ssPortsOf: () => (alive ? [19515] : []),
        selfPid: 1,
      },
      killPid,
    } as any)
    const t = registered.find(x => x.name === 'dsh_web_gc')
    const result = await t.execute({ confirm: true }, {})
    expect(killPid).toHaveBeenCalledWith(105, 'SIGKILL')
    expect(result).toEqual({ killed: [105], candidates: [] })
  })
  it('still refuses a temp-home dsh web on a non-ephemeral port', async () => {
    const registered: any[] = []
    const killPid = vi.fn()
    registerRestartTool(makeCtx(registered), {
      gcReaders: {
        readProc: () => [{ pid: 106, cmd: 'node /rt/current/bin/dsh web --port 8080', env: 'DSH_HOME=/tmp/tmp.someone-else' }],
        ssPortsOf: () => [8080],
        selfPid: 1,
      },
      killPid,
    } as any)
    const t = registered.find(x => x.name === 'dsh_web_gc')
    const result = await t.execute({ confirm: true }, {})
    expect(result).toEqual({ killed: [], candidates: [] })
    expect(killPid).not.toHaveBeenCalled()
  })
})

describe('dsh_web_restart evidence', () => {
  it('returns oldPid + intentPath and carries oldPid in the marker', async () => {
    const registered: any[] = []
    const ctx: any = {
      tools: { register: (d: any) => { registered.push(d); return () => {} } },
      logger: { info: () => {}, warn: () => {} },
      get: () => undefined,
    }
    const writeRestartRequest = vi.fn()
    const deps = { sessionIdOf: () => 'proj/abc', writeRestartRequest }
    registerRestartTool(ctx, deps as any)
    const t = registered.find(x => x.name === 'dsh_web_restart')
    const result = await t.execute({ reason: 'x' }, {})
    expect(result.oldPid).toBe(process.pid)
    expect(result.intentPath).toContain('intents')
    expect(writeRestartRequest).toHaveBeenCalledWith(
      expect.objectContaining({ oldPid: process.pid }), expect.any(Number))
  })
})

describe('dsh_web_restart_status', () => {
  function makeCtx(registered: any[]) {
    return {
      tools: { register: (d: any) => { registered.push(d); return () => {} } },
      logger: { info: () => {}, warn: () => {} },
      get: () => undefined,
    } as any
  }
  it('reports pending before the outcome lands and ok after', async () => {
    const registered: any[] = []
    registerRestartTool(makeCtx(registered), { sessionIdOf: () => 'proj/a' } as any)
    const t = registered.find(x => x.name === 'dsh_web_restart_status')
    expect(t).toBeDefined()
    expect(await t.execute({}, {})).toEqual({ state: 'none', detail: 'no restart scheduled for this session' })
    const { writeFileSync, mkdirSync } = await import('node:fs')
    const { intentPath } = await import('../src/host/intents.js')
    mkdirSync(join(intentPath('proj/a'), '..'), { recursive: true })
    writeFileSync(intentPath('proj/a'), JSON.stringify({ ts: 1, sessionId: 'proj/a', reason: 'r' }), 'utf8')
    expect(await t.execute({}, {})).toEqual({ state: 'pending', detail: 'restart scheduled, daemon has not reported back yet' })
    const { writeRestartOutcome } = await import('../src/host/intents.js')
    writeRestartOutcome('proj/a', { state: 'ok', oldPid: 11, newPid: 22, httpStatus: 200, swappedAt: 3 })
    expect(await t.execute({}, {})).toEqual({ state: 'ok', oldPid: 11, newPid: 22, httpStatus: 200, swappedAt: 3 })
  })
})

describe('dryBootFailureDetail', () => {
  it('names the colliding port for an EADDRINUSE on the raw webserver port :3082', async () => {
    const { dryBootFailureDetail } = await import('../src/host/restart-tool.js')
    const tail = [
      'node:internal/modules/esm/loader',
      'Error: listen EADDRINUSE: address already in use :::3082',
      '    at Server.setupListenHandle [as _listen] (node:net:...:1)',
    ].join('\n')
    const detail = dryBootFailureDetail(tail, 1)
    expect(detail).toMatch(/EADDRINUSE/)
    expect(detail).toContain('port 3082')
    expect(detail).toMatch(/already in use/)
  })

  it('names the colliding port for an EADDRINUSE in the ephemeral 9000-9999 range', async () => {
    const { dryBootFailureDetail } = await import('../src/host/restart-tool.js')
    const detail = dryBootFailureDetail('Error: listen EADDRINUSE: address already in use :::9417', 1)
    expect(detail).toMatch(/EADDRINUSE/)
    expect(detail).toContain('port 9417')
  })

  it('keeps the load-error classifier for plugin-tree boot failures', async () => {
    const { dryBootFailureDetail } = await import('../src/host/restart-tool.js')
    const detail = dryBootFailureDetail(
      "node:internal/errors:... ERR_MODULE_NOT_FOUND: Cannot find package 'x/plugin'", 7)
    expect(detail).toMatch(/ERR_MODULE_NOT_FOUND/)
  })

  it('falls back to the generic exit detail when nothing is classified', async () => {
    const { dryBootFailureDetail } = await import('../src/host/restart-tool.js')
    expect(dryBootFailureDetail('some other log line', 3)).toBe('dry-boot failed (exit 3)')
  })
})

describe('copyProfileForDryBoot', () => {
  it('rewrites a relative link: symlink that dangles in the copy to its absolute live target', () => {
    const src = mkdtempSync(join(tmpdir(), 'dryboot-src-'))
    const dest = join(tmpdir(), `dryboot-dest-${Date.now()}`)
    try {
      // A link: install: node_modules/@scope/pkg -> ../../shared/pkg,
      // valid in the live tree, dangling under any naive recursive copy.
      const targetDir = join(src, 'shared/pkg')
      mkdirSync(targetDir, { recursive: true })
      writeFileSync(join(targetDir, 'package.json'), JSON.stringify({ name: 'pkg' }))
      const linkDir = join(src, 'node_modules/@scope')
      mkdirSync(linkDir, { recursive: true })
      symlinkSync('../../shared/pkg', join(linkDir, 'pkg'))

      copyProfileForDryBoot(src, dest)

      const copiedLink = join(dest, 'node_modules/@scope/pkg')
      const rewritten = readlinkSync(copiedLink)
      expect(existsSync(rewritten)).toBe(true)
      expect(JSON.parse(readFileSync(join(rewritten, 'package.json'), 'utf8')).name).toBe('pkg')
    } finally {
      rmSync(src, { recursive: true, force: true })
      rmSync(dest, { recursive: true, force: true })
    }
  })
})

describe('isPluginTreeChanged', () => {
  it('always reports changed — there is no snapshot baseline anymore', () => {
    expect(isPluginTreeChanged(fakeHome)).toBe(true)
  })

  it('ignores the legacy baseline arguments', () => {
    expect(isPluginTreeChanged(fakeHome, join(fakeHome, 'baseline-missing'))).toBe(true)
    expect(isPluginTreeChanged(fakeHome, undefined, { statFile: () => ({ mtimeMs: 0 }) })).toBe(true)
  })
})

describe('dsh_web_restart in-flight guard', () => {
  function harness(over: Record<string, unknown> = {}) {
    const registered: any[] = []
    const ctx: any = {
      tools: { register: (d: any) => { registered.push(d); return () => {} } },
      logger: { info: () => {}, warn: () => {} },
      get: () => undefined,
    }
    const dryBoot = vi.fn(async () => ({ ok: true, detail: '200' }))
    const writeRestartRequest = vi.fn()
    const deps: any = {
      sessionIdOf: () => 'session-caller',
      dryBoot,
      writeRestartRequest,
      readRestartRequest: () => undefined,
      ...over,
    }
    registerRestartTool(ctx, deps)
    const t = registered.find(x => x.name === 'dsh_web_restart')
    return { t, dryBoot, writeRestartRequest }
  }

  it('refuses to schedule while another restart request is still fresh', async () => {
    const { t, dryBoot, writeRestartRequest } = harness({
      readRestartRequest: () => ({ ts: Date.now(), ttl: 180_000, callerSessionId: 'session-other', reason: 'earlier' }),
    })
    const result = await t.execute({ pluginChanged: false }, {})
    expect(result.ok).toBe(false)
    expect(result.detail).toMatch(/already in progress/)
    expect(writeRestartRequest).not.toHaveBeenCalled()
    expect(dryBoot).not.toHaveBeenCalled()
  })

  it('schedules once the previous request has expired', async () => {
    const { t, writeRestartRequest } = harness({ readRestartRequest: () => undefined })
    const result = await t.execute({ pluginChanged: false }, {})
    expect(result.ok).toBe(true)
    expect(writeRestartRequest).toHaveBeenCalledTimes(1)
  })
})