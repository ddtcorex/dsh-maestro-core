/**
 * Settings nav order for every Maestro section.
 *
 * The shell sorts `settings.section` rows by `order` alone, so two registrants
 * sharing a number have no defined relative order. Upstream's
 * `archived-sessions` page occupies 25, which is exactly where this plugin used
 * to register: the Maestro tab and Archived sessions swapped places between
 * loads. The Maestro section therefore registers at order 26 and must never
 * reuse 25.
 */
export const MAESTRO_SETTINGS_ORDER = 26
export const SUPERVISOR_SECTION_ID = 'maestro-supervisor'
export const SUPERVISOR_RPC_CHANNEL = '/dsh-maestro-supervisor'

// DSH-native redesign — reuses DSH tokens & primitive geometry maximally (see MaestroSettings.tsx).
import { MaestroSettingsTab } from './MaestroSettings.js'

/**
 * The nav row keeps the shell's default gear. DSH 0.2.x paints a section row
 * through the settings.section.icon slot: the glyph sits inside a wrapping
 * span, so a marker + `::before` mask hides
 * nothing and paints a second glyph beside the gear. A custom row icon is a
 * slot registration, not a DOM rewrite, and no Maestro section asks for one.
 */

type SlotsApi = {
  inject(name: string, factory: () => unknown): void
  register(
    options: Record<string, unknown>,
    render: (props: { configRpcCall: RpcCall }) => unknown,
  ): unknown
}
type RpcCall = (endpoint: string, payload?: unknown, signal?: AbortSignal) => Promise<unknown>

interface ClientCtx {
  get?(name: string): unknown
}

export const inject = ['slots', 'connection'] as const

export function apply(ctx: ClientCtx): void {
  const slots = ctx.get?.('slots') as SlotsApi | undefined
  if (slots === undefined) return

  // Supervisor config RPC
  const configRpcCall: RpcCall = (endpoint, payload, signal) => {
    const connection = ctx.get?.('connection') as
      | { rpc: { call(ch: string, ep: string, p?: unknown, s?: AbortSignal): Promise<unknown> } }
      | undefined
    if (!connection?.rpc?.call) return Promise.reject(new Error('RPC not available'))
    return connection.rpc.call(SUPERVISOR_RPC_CHANNEL, endpoint, payload, signal)
  }
  slots.inject('settings.section', () =>
    slots.register(
      { name: 'settings.section', id: 'maestro-supervisor', order: MAESTRO_SETTINGS_ORDER, label: () => 'Maestro Supervisor', inject: () => ({ configRpcCall }) },
      MaestroSettingsTab as unknown as (props: { configRpcCall: RpcCall }) => unknown,
    ),
  )
}
