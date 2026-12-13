import { describe, it, expect } from 'vitest'
import { SUPERVISOR_SOURCE_KIND } from '../src/host/source.js'

// Messages the core injects into a session are machine-initiated. The shared
// constant keeps that attribution distinct from a human prompt: claiming
// `kind: 'user'` made plugin turns indistinguishable from a human one, and a
// bare 'plugin' is rejected by session format v4.
describe('supervisor message attribution', () => {
  it('has a producer-owned kind that never claims a human prompt', () => {
    expect(SUPERVISOR_SOURCE_KIND).toBe('plugin:@ddtcorex/dsh-maestro-core')
    expect(SUPERVISOR_SOURCE_KIND).not.toBe('user')
    expect(SUPERVISOR_SOURCE_KIND).not.toBe('plugin')
  })
})
