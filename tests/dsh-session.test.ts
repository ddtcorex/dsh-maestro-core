import { describe, it, expect, vi, afterEach } from 'vitest'
import { parseLaunchTarget, mintDshSessionCookie } from '../src/host/dsh-session.js'

describe('dsh session cookie for the resume RPC', () => {
  it('parseLaunchTarget reads the newest boot line port + token', () => {
    const target = parseLaunchTarget(
      'old: dsh web: http://127.0.0.1:3080/?token=oldtok\nnew: dsh web: http://127.0.0.1:3082/?token=newtok\n',
    )
    expect(target).toEqual({ port: 3082, token: 'newtok' })
  })

  it('parseLaunchTarget returns undefined when no boot line exists', () => {
    expect(parseLaunchTarget('nothing here')).toBeUndefined()
  })

  it('mints the dsh-auth cookie by trading the launch token (303 + set-cookie)', async () => {
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('http://127.0.0.1:3082/?token=newtok')
      expect(init.redirect).toBe('manual')
      return new Response('', {
        status: 303,
        headers: { 'set-cookie': 'dsh-auth-127.0.0.1:3082=abc123; Path=/; HttpOnly; SameSite=Lax' },
      })
    })
    const cookie = await mintDshSessionCookie(fetchFn, {
      readFileImpl: async () => 'dsh web: http://127.0.0.1:3082/?token=newtok\n',
    })
    expect(cookie).toBe('dsh-auth-127.0.0.1:3082=abc123')
  })

  it('mint returns undefined when the token trade does not mint a cookie', async () => {
    const fetchFn = vi.fn(async () => new Response('', { status: 401 }))
    const cookie = await mintDshSessionCookie(fetchFn, {
      readFileImpl: async () => 'dsh web: http://127.0.0.1:3082/?token=newtok\n',
    })
    expect(cookie).toBeUndefined()
  })

})

afterEach(() => vi.restoreAllMocks())
