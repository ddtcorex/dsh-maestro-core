import { describe, it, expect, vi } from 'vitest'
import { makeRepairPresetToolDef } from '../src/host/resume-tools.js'

const ctxWith = (services: Record<string, any>) => ({ get: (key: string) => services[key], ...services })

describe('maestro_repair_session_preset tool', () => {
  it('re-links a preset-less live agent and reports the outcome', async () => {
    let composed: string | undefined
    const ctx = ctxWith({
      agents: { get: () => ({ ctx: { agentCtx: true } }) },
      agentPresets: {
        composedPreset: () => composed,
        recompose: async (_agentCtx: unknown, id: string) => { composed = id; return { id } },
      },
      sessionQuery: { observeSession: async () => ({ header: { agentPreset: 'cordis' } }) },
    })
    const def = makeRepairPresetToolDef(ctx)
    expect(def.name).toBe('maestro_repair_session_preset')
    expect(def.parameters.required).toEqual(['sessionId'])
    await expect(def.execute({ sessionId: 's1' }, {})).resolves.toMatchObject({
      ok: true,
      repaired: true,
      presetId: 'cordis',
      reason: 'repaired',
      composedAfter: 'cordis',
    })
  })

  it('is a no-op for an agent that is already joined to a preset', async () => {
    const recompose = vi.fn()
    const ctx = ctxWith({
      agents: { get: () => ({ ctx: {} }) },
      agentPresets: { composedPreset: () => 'cordis', recompose },
    })
    await expect(makeRepairPresetToolDef(ctx).execute({ sessionId: 's1' }, {})).resolves.toMatchObject({
      ok: true,
      repaired: false,
      reason: 'already-composed',
    })
    expect(recompose).not.toHaveBeenCalled()
  })

  it('reports a missing session instead of throwing', async () => {
    const ctx = ctxWith({ agents: { get: () => undefined } })
    await expect(makeRepairPresetToolDef(ctx).execute({ sessionId: 'gone' }, {})).resolves.toMatchObject({
      ok: true,
      repaired: false,
      reason: 'no-live-agent',
    })
  })

  it('rejects an empty session id without touching the runtime', async () => {
    const ctx = ctxWith({})
    await expect(makeRepairPresetToolDef(ctx).execute({}, {})).resolves.toMatchObject({ ok: false, repaired: false })
  })
})
