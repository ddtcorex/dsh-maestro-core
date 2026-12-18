// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { apply } from '../src/client/auto-reload.js'

describe('client auto-reload', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('probes /manifest.webmanifest on offline and registers no supervisor-reload listener', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(async () => ({ ok: false }) as any)
    vi.stubGlobal('fetch', fetchMock)
    const addListener = vi.spyOn(window, 'addEventListener')
    let dispose: (() => void) | undefined
    try {
      apply({ effect: (fn: () => unknown) => { dispose = fn() as () => void } })
      window.dispatchEvent(new Event('offline'))
      await vi.advanceTimersByTimeAsync(1000)
      expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2)
      for (const [url, init] of fetchMock.mock.calls) {
        expect(url).toBe('/manifest.webmanifest')
        expect(init).toMatchObject({ method: 'HEAD', cache: 'no-store' })
      }
      expect(addListener.mock.calls.map((c) => c[0])).not.toContain('dsh-maestro-supervisor-reload')
    } finally {
      dispose?.()
    }
  })
})
