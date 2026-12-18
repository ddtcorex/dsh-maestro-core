import { describe, it, expect } from 'vitest'
import { performSingleBootRestart } from '../src/host/restart-web.js'

function harness(over: Record<string, unknown> = {}) {
  const calls: string[] = []
  const deps: any = {
    bootGraceMs: 180_000,
    writeMarker: (ttl?: number) => { calls.push(`marker:${ttl}`) },
    serializedRestart: async () => { calls.push('systemd:serialized') },
    // Canary: restart-web must never shell out on its own. While the old
    // implementation exists, its default exec would run the real
    // kill-stale-ports command and kill the live dsh web this test runs under.
    exec: (cmd: string) => { void cmd; calls.push('exec') },
    lock: {
      lockPath: '/tmp/dsh-boot-lock-test',
      createExclusive: () => { calls.push('lock'); return true },
      readLock: () => undefined,
      remove: () => { calls.push('unlock') },
      portUp: async () => true,
      now: () => 1,
      waitTimeoutMs: 0,
    },
    ...over,
  }
  return { deps, calls }
}

describe('performSingleBootRestart', () => {
  it('writes the marker, then runs the serialized restart under the lock', async () => {
    const { deps, calls } = harness()
    const res = await performSingleBootRestart(deps)
    expect(res).toEqual({ restarted: true })
    expect(calls).toEqual(['lock', 'marker:180000', 'systemd:serialized', 'unlock'])
  })

  it('propagates a failed systemd restart', async () => {
    const { deps } = harness({
      serializedRestart: async () => { throw new Error('start refused') },
    })
    await expect(performSingleBootRestart(deps)).rejects.toThrow('start refused')
  })

  it('skips the whole restart — marker included — when another boot holds the lock', async () => {
    const { deps, calls } = harness({
      lock: {
        lockPath: '/tmp/dsh-boot-lock-test',
        createExclusive: () => false,
        readLock: () => JSON.stringify({ pid: 4242, ts: 0 }),
        pidAlive: () => true,
        remove: () => {},
        now: () => 1,
        portUp: async () => true,
        waitTimeoutMs: 0,
      },
    })
    const res = await performSingleBootRestart(deps)
    expect(res.restarted).toBe(false)
    expect(res.reason).toContain('boot.lock')
    expect(calls).toEqual([])
  })
})
