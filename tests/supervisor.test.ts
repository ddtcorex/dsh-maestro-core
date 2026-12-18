import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Supervisor } from '../src/host/supervisor.js'

vi.mock('../src/host/config.js', () => ({
  readSupervisorConfig: async () => ({}),
}))

describe('supervisor', () => {
  it('writes the restart outcome once the supervised boot is healthy', async () => {
    const writeOutcome = vi.fn()
    const s = new Supervisor({
      pollHealth: async () => ({ up: true, httpCode: 200 }),
      writeReport: vi.fn(async () => '/tmp/report.md'),
      notify: vi.fn(async () => {}),
      intervalMs: 10,
      writeOutcome,
      listenerPid: () => 22,
      getTime: () => 999,
    } as any)
    ;(s as any).awaitingHealthyBoot = true
    ;(s as any).pendingRestartRequest = { callerSessionId: 'proj/a', oldPid: 11 }
    await s.tick()
    expect(writeOutcome).toHaveBeenCalledWith('proj/a', {
      state: 'ok', oldPid: 11, newPid: 22, httpStatus: 200, swappedAt: 999,
    })
  })

  it('does not snapshot or report when healthy', async () => {
    const writeReport = vi.fn(async () => '/tmp/report.md')
    const notify = vi.fn(async () => {})
    const s = new Supervisor({
      pollHealth: async () => ({ up: true, httpCode: 200 }),
      writeReport,
      notify,
      intervalMs: 10,
    })
    await s.tick()
    expect(writeReport).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })

  it('marker: restartWeb uses the boot budget as the marker TTL', async () => {
    const writes: string[] = []
    const s = new Supervisor({
      pollHealth: async () => ({ up: true, httpCode: 200 }),
      writeReport: vi.fn(async () => '/tmp/report.md'),
      restartWeb: async () => { writes.push('restart') },
      notify: vi.fn(async () => {}),
      bootGraceMs: 180_000,
      // injected marker writer for test isolation — TTL follows bootGraceMs (D5)
      writePlannedRestart: ((ttl?: number) => { writes.push(`marker:${ttl}`) }) as any,
    } as any)
    await s.restartWeb()
    expect(writes[0]).toBe('marker:180000')
    expect(writes[1]).toBe('restart')
  })

  it('clears the suppression marker on the first healthy poll', async () => {
    const cleared = vi.fn()
    const s = new Supervisor({
      pollHealth: async () => ({ up: true, httpCode: 200 }),
      writeReport: vi.fn(async () => '/tmp/report.md'),
      notify: vi.fn(async () => {}),
      intervalMs: 10,
      checkPlannedRestart: () => true,
      clearPlannedRestart: cleared,
    } as any)
    await s.tick()
    expect(cleared).toHaveBeenCalledTimes(1)
  })

  it('marker: tick suppressed when planned restart active (no writeReport/restartWeb)', async () => {
    const writeReport = vi.fn(async () => '/tmp/report.md')
    const restartWeb = vi.fn(async () => {})
    const s = new Supervisor({
      pollHealth: async () => ({ up: true, httpCode: 200, degraded: true, error: 'plugin X' }),
      writeReport,
      restartWeb,
      notify: vi.fn(async () => {}),
      intervalMs: 10,
      checkPlannedRestart: () => true,
    } as any)
    for (let i = 0; i < 6; i++) await s.tick()
    expect(writeReport).not.toHaveBeenCalled()
    expect(restartWeb).not.toHaveBeenCalled()
  })
})

describe('caller restart-request handling', () => {
  it('fires restartWeb exactly once after the grace when a caller marker is present', async () => {
    vi.useFakeTimers()
    const restartWeb = vi.fn(async () => {})
    const notify = vi.fn(async () => {})
    const req = { ts: Date.now(), ttl: 180_000, callerSessionId: 'proj/s-1', reason: 'plugin v2' }
    const supervisor = new Supervisor({
      pollHealth: async () => ({ up: false }),
      writeReport: async (o: any) => o.ts,
      restartWeb,
      notify,
      getTime: () => Date.now(),
      // Hermetic: never write the real ~/.dsh/.supervisor/planned-restart.json
      // (a live daemon and parallel test files contend on that path).
      writePlannedRestart: () => {},
      bootGraceMs: 180_000,
      readRestartRequest: () => req,
    } as any)
    await supervisor.tick()
    await vi.advanceTimersByTimeAsync(6000)
    expect(restartWeb).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith(expect.stringMatching(/self-restart by session proj\/s-1/))
    supervisor.stop()
    vi.useRealTimers()
  })

  it('does nothing when the marker has no caller', async () => {
    vi.useFakeTimers()
    const restartWeb = vi.fn(async () => {})
    const supervisor = new Supervisor({
      pollHealth: async () => ({ up: false }),
      writeReport: async (o: any) => o.ts,
      restartWeb,
      notify: async () => {},
      getTime: () => Date.now(),
      writePlannedRestart: () => {},
      bootGraceMs: 180_000,
      readRestartRequest: () => undefined,
    } as any)
    await supervisor.tick()
    await vi.advanceTimersByTimeAsync(6000)
    expect(restartWeb).not.toHaveBeenCalled()
    supervisor.stop()
    vi.useRealTimers()
  })

  it('clears the suppression marker on the post-restart up-tick (held until boot proves healthy)', async () => {
    vi.useFakeTimers()
    const restartWeb = vi.fn(async () => {})
    const cleared = vi.fn()
    let up = false
    let marker: any = { ts: Date.now(), ttl: 180_000, callerSessionId: 'proj/s-1', reason: 'plugin v2' }
    const supervisor = new Supervisor({
      pollHealth: async () => ({ up }),
      writeReport: async (o: any) => o.ts,
      restartWeb,
      notify: async () => {},
      getTime: () => Date.now(),
      writePlannedRestart: () => {},
      bootGraceMs: 180_000,
      readRestartRequest: () => marker,
      clearPlannedRestart: cleared,
      writeOutcome: vi.fn(),
    } as any)
    await supervisor.tick()
    await vi.advanceTimersByTimeAsync(6000)
    expect(restartWeb).toHaveBeenCalledTimes(1)
    // The suppression marker must NOT be cleared before the restart boot
    // proves healthy — clearing early would drop crash suppression mid-boot.
    expect(cleared).not.toHaveBeenCalled()
    // Boot completes: the up-tick clears the pending marker/flag exactly once
    // and does not re-fire restartWeb.
    up = true
    marker = undefined
    await supervisor.tick()
    expect(cleared).toHaveBeenCalledTimes(1)
    expect(restartWeb).toHaveBeenCalledTimes(1)
    // Marker cleared + latch re-armed → a fresh request is handled again.
    marker = { ts: Date.now(), ttl: 180_000, callerSessionId: 'proj/s-2', reason: 'again' }
    await supervisor.tick()
    await vi.advanceTimersByTimeAsync(6000)
    expect(restartWeb).toHaveBeenCalledTimes(2)
    supervisor.stop()
    vi.useRealTimers()
  })

  it('keeps the single-flight latch when the up-tick marker clear fails', async () => {
    vi.useFakeTimers()
    const restartWeb = vi.fn(async () => {})
    let up = false
    const supervisor = new Supervisor({
      pollHealth: async () => ({ up }),
      writeReport: async (o: any) => o.ts,
      restartWeb,
      notify: async () => {},
      getTime: () => Date.now(),
      writePlannedRestart: () => {},
      bootGraceMs: 180_000,
      readRestartRequest: () => ({ ts: Date.now(), ttl: 180_000, callerSessionId: 'proj/s-1' }),
      clearPlannedRestart: () => { throw new Error('disk error') },
      writeOutcome: vi.fn(),
    } as any)
    await supervisor.tick()
    await vi.advanceTimersByTimeAsync(6000)
    expect(restartWeb).toHaveBeenCalledTimes(1)
    // Boot completes but the clear throws → the latch must stay set so the
    // still-present marker is never re-handled into a second restart.
    up = true
    await supervisor.tick()
    up = false
    await supervisor.tick()
    await vi.advanceTimersByTimeAsync(6000)
    expect(restartWeb).toHaveBeenCalledTimes(1)
    supervisor.stop()
    vi.useRealTimers()
  })

  it('does not re-fire restartWeb on a down tick within the restart debounce', async () => {
    vi.useFakeTimers()
    const restartWeb = vi.fn(async () => {})
    let up = false
    const supervisor = new Supervisor({
      pollHealth: async () => ({ up }),
      writeReport: async (o: any) => o.ts,
      restartWeb,
      notify: async () => {},
      getTime: () => Date.now(),
      writePlannedRestart: () => {},
      bootGraceMs: 180_000,
      readRestartRequest: () => ({ ts: Date.now(), ttl: 180_000, callerSessionId: 'proj/s-1' }),
    } as any)
    await supervisor.tick()
    await vi.advanceTimersByTimeAsync(6000)
    expect(restartWeb).toHaveBeenCalledTimes(1)
    // Still booting (down). The debounce set when the grace branch issued the
    // restart must hold: no racing second restart.
    await supervisor.tick()
    await vi.advanceTimersByTimeAsync(6000)
    expect(restartWeb).toHaveBeenCalledTimes(1)
    supervisor.stop()
    vi.useRealTimers()
  })
})

describe('boot-settled counter gate', () => {
  function makeSupervisor(over: Record<string, unknown>) {
    return new Supervisor({
      writeReport: vi.fn(async () => '/tmp/report.md'),
      notify: vi.fn(async () => {}),
      intervalMs: 10,
      // Hermetic: never read the operator's real planned-restart marker.
      checkPlannedRestart: () => false,
      ...over,
    } as any)
  }

  it('never advances the degraded counter while the boot is unproven', async () => {
    const restartWeb = vi.fn(async () => {})
    const s = makeSupervisor({
      pollHealth: async () => ({ up: true, httpCode: 200, error: 'This operation was aborted', degraded: true, bootPhase: 'booting' }),
      restartWeb,
    })
    for (let i = 0; i < 8; i++) await s.tick()
    expect((s as any).consecutiveDegraded).toBe(0)
    expect((s as any).deps.writeReport).not.toHaveBeenCalled()
    expect(restartWeb).not.toHaveBeenCalled()
  })

  it('takes the boot grace from deps when injected', async () => {
    const s = makeSupervisor({ pollHealth: async () => ({ up: true }), bootGraceMs: 90_000 })
    await expect((s as any).getEffectiveBootGraceMs()).resolves.toBe(90_000)
  })
})

describe('systemd owns crash restarts', () => {
  it('does not restart a down host; systemd owns crash restarts', async () => {
    const restartWeb = vi.fn(async () => {})
    const notify = vi.fn(async () => {})
    const writeReport = vi.fn(async () => '/tmp/report.md')
    let now = 0
    const s = new Supervisor({
      pollHealth: async () => ({ up: false, error: 'crash' }),
      writeReport,
      restartWeb,
      notify,
      debounceMs: 0,
      getTime: () => { now += 10_000; return now },
      checkPlannedRestart: () => false,
    } as any)
    for (let i = 0; i < 10; i++) await s.tick()
    expect(restartWeb).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
    expect(writeReport).not.toHaveBeenCalled()
  })

  it('restarts degraded once and notifies once', async () => {
    const restartWeb = vi.fn(async () => {})
    const notify = vi.fn(async () => {})
    const writeReport = vi.fn(async () => '/tmp/report.md')
    const s = new Supervisor({
      pollHealth: async () => ({ up: true, httpCode: 200, degraded: true, error: 'plugin X' }),
      writeReport,
      restartWeb,
      notify,
      debounceMs: 0,
      getTime: () => 1000,
      checkPlannedRestart: () => false,
    } as any)
    for (let i = 0; i < 5; i++) await s.tick()
    expect(restartWeb).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(String(notify.mock.calls[0][0])).toMatch(/^DEGRADED → restart \(report: \/tmp\/report\.md, error: plugin X\)$/)
  })
})
