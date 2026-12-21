/**
 * Maestro Settings — DSH-native redesign.
 * Reuses DeepSeek Harness design tokens & primitive geometry maximally:
 *  - --dsw-alias-* color family (no hard-coded hex except the brand tile)
 *  - Button variants primary/ghost/outline (h36 capsule / h28 small) — same as @deepseek-ai/dsh-client-ui-primitives/Button
 *  - Input atom (h32, radius 8, bg-layer-1, focus border brand) — same as primitives/Input
 */

import { createElement as h, useEffect, useState } from 'react'
import { BrandBadge } from './components/BrandMark.js'

// ---------------------------------------------------------------------------
// DSH tokens — single source, no custom hex
// ---------------------------------------------------------------------------
const t = {
  bgLayer1: 'var(--dsw-alias-bg-layer-1)',
  bgLayer2: 'var(--dsw-alias-bg-layer-2)',
  bgLayer3: 'var(--dsw-alias-bg-layer-3)',
  borderL2: 'var(--dsw-alias-border-l2)',
  borderL4: 'var(--dsw-alias-border-l4)',
  labelPrimary: 'var(--dsw-alias-label-primary)',
  labelSecondary: 'var(--dsw-alias-label-secondary)',
  labelTertiary: 'var(--dsw-alias-label-tertiary)',
  labelDimmed: 'var(--dsw-alias-label-dimmed)',
  labelFg: 'var(--dsw-alias-label-primary-foreground)',
  primaryFill: 'var(--dsw-alias-button-primary-fill)',
  primaryHover: 'var(--dsw-alias-button-primary-hover)',
  interactiveHover: 'var(--dsw-alias-interactive-bg-hover)',
  interactiveActive: 'var(--dsw-alias-interactive-bg-active)',
  stateError: 'var(--dsw-alias-state-error-primary)',
  brand: 'var(--dsw-alias-brand-primary)',
  shadowLv3: 'var(--dsw-shadow-lv3)',
  scrollbarL2: 'var(--dsw-alias-scrollbar-bg-l2)',
}

// ---------------------------------------------------------------------------
// Lightweight DSH primitive mirrors (geometry + tokens identical to host)
// Usage is identical to @deepseek-ai/dsh-client-ui-primitives at runtime.
// ---------------------------------------------------------------------------
function InputWrap({
  icon,
  children,
  style,
  focused,
}: {
  icon?: unknown
  children: unknown
  style?: Record<string, unknown>
  focused?: boolean
}) {
  return h(
    'span',
    {
      style: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        height: 36,
        padding: '0 12px',
        border: `1px solid ${focused ? t.brand : t.borderL2}`,
        borderRadius: 10,
        background: t.bgLayer1,
        flex: 1,
        minWidth: 0,
        boxSizing: 'border-box' as const,
        ...(style as object),
      },
    },
    icon
      ? h('span', { style: { display: 'inline-flex', width: 16, height: 16, color: t.labelTertiary } }, icon as any)
      : null,
    children as any,
  )
}

function FieldInput(props: React.InputHTMLAttributes<HTMLInputElement> & { icon?: unknown }) {
  const [focused, setFocused] = useState(false)
  const { icon, style, ...rest } = props as any
  return h(
    InputWrap as any,
    { icon, focused, style: { ...(style as object), flex: '1 1 auto' } },
    h('input', {
      ...(rest as any),
      onFocus: (e: any) => {
        setFocused(true)
        ;(rest as any).onFocus?.(e)
      },
      onBlur: (e: any) => {
        setFocused(false)
        ;(rest as any).onBlur?.(e)
      },
      style: {
        flex: 1,
        minWidth: 0,
        border: 'none',
        outline: 'none',
        background: 'transparent',
        fontSize: 14,
        lineHeight: '22px',
        color: t.labelPrimary,
        fontFamily: 'inherit',
      },
    }),
  )
}

const captionStyle: Record<string, string> = {
  fontSize: '12px',
  lineHeight: '16px',
  color: t.labelSecondary as string,
  margin: '4px 0',
}

// ---------------------------------------------------------------------------
// DSH General row — title + desc left, control right, 16px 0, border-bottom
// ---------------------------------------------------------------------------
const rowStyle: Record<string, string> = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  padding: '16px 0',
  borderBottom: `1px solid ${t.borderL2}`,
  minWidth: '0',
}
const rowTextStyle: Record<string, string> = {
  flex: '1',
  minWidth: '0',
  display: 'flex',
  flexDirection: 'column',
  gap: '4px',
  paddingRight: '48px',
}
const rowTitleStyle: Record<string, string> = {
  fontSize: '14px',
  fontWeight: '400',
  lineHeight: '22px',
  color: t.labelPrimary as string,
}
const rowDescStyle: Record<string, string> = {
  fontSize: '12px',
  fontWeight: '400',
  lineHeight: '18px',
  color: t.labelTertiary as string,
}
function SettingRow({ title, description, control }: { title: string; description?: string; control: unknown }) {
  return h(
    'div',
    { 'data-maestro-row': '', style: rowStyle },
    h('div', { 'data-maestro-row-text': '', style: rowTextStyle }, h('div', { style: rowTitleStyle }, title), description ? h('div', { style: rowDescStyle }, description) : null),
    h('div', { 'data-maestro-control': '', style: { flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, minHeight: '36px' } }, control as any),
  )
}

export function MaestroSettingsTab({ configRpcCall }: { configRpcCall?: any }) {
  const [supervisorCfg, setSupervisorCfg] = useState<any>({})
  const [error, setError] = useState<string | null>(null)
  // Mobile: inject responsive overrides once (mirrors dsh-maestro-mobile settings-sheet pill pattern + market catsWrap)
  useEffect(() => {
    const css = `
      [data-maestro-panel] { width:100%; min-width:0; box-sizing:border-box; }
      /* keeps label and input from overlapping: flex column gap + full width */
      [data-maestro-panel] label { gap:6px !important; }
      [data-maestro-row]:last-child { border-bottom:none !important; }
      [data-maestro-panel] label > span { width:100% !important; box-sizing:border-box !important; }
      @media (max-width: 640px) {
        [data-maestro-settings-card] { max-width:100% !important; gap:6px !important; padding:0 2px !important; }
        [data-maestro-panel] label { gap:8px !important; }
        div[data-maestro-row] { flex-direction:column !important; align-items:stretch !important; padding:12px 0 !important; }
        [data-maestro-row-text] { padding-right:0 !important; }
        [data-maestro-control] { width:100% !important; justify-content:flex-start !important; }
        [data-maestro-control] > span { width:100% !important; }
        [data-maestro-control] select { width:100% !important; }
      }
      /* iOS 16px field floor hold (dsh-maestro-mobile zoom guard).
         Every text field on the page is held at 16px under
         html[data-mobile-nav-ios] inside this same predicate, because iOS WebKit
         magnifies the visual viewport for a focused field below 16px. An earlier
         revision of this panel opted its own fields back out to inherit for a
         compact scale - and every tap on those fields zoomed the page on
         iPhone, with modal sheets never blurring back. Function beats pixels:
         hold the same 16px here. The :not(#…) clause matches every element (no node
         carries that id) and exists purely for id-level specificity: the floor
         carries ten :not([type=…]) clauses, so an equal-specificity !important rule
         keeps winning over competing field rules. Android and desktop never carry
         the marker, so the compact scale they were designed with is untouched. */
      @media (max-width: 1023px) and (pointer: coarse) {
        html[data-mobile-nav-ios] [data-maestro-panel] input:not(#dsh-field-floor-opt-out),
        html[data-mobile-nav-ios] [data-maestro-panel] textarea:not(#dsh-field-floor-opt-out),
        html[data-mobile-nav-ios] [data-maestro-panel] select:not(#dsh-field-floor-opt-out) { font-size:16px !important; }
      }
    `
    const tag = document.createElement('style')
    tag.dataset.plugin = '@ddtcorex/dsh-maestro-supervisor'
    tag.dataset.pluginCss = 'maestro/mobile-tabs.css'
    tag.textContent = css
    document.head.appendChild(tag)
    return () => tag.remove()
  }, [])

  const unwrap = (res: any) => {
    if (res && typeof res === 'object' && 'ok' in res) {
      if (res.ok) return res.value
      throw new Error(res.error?.message ?? 'RPC failed')
    }
    return res
  }
  const cfgGet = async (domain: string) => {
    if (!configRpcCall) throw new Error('config RPC not available')
    const res = await configRpcCall('get', { domain })
    return unwrap(res)
  }
  const cfgSet = async (domain: string, patch: object) => {
    if (!configRpcCall) throw new Error('config RPC not available')
    const res = await configRpcCall('set', { domain, patch })
    return unwrap(res)
  }
  const saveSupervisorCfg = async (patch: any) => {
    setError(null)
    setSupervisorCfg((prev: any) => ({ ...prev, ...patch }))
    try {
      await cfgSet('supervisor', patch)
    } catch (e: any) {
      setError(e.message ?? String(e))
    }
  }

  useEffect(() => {
    if (configRpcCall) {
      cfgGet('supervisor').catch(() => ({})).then((sup) => setSupervisorCfg(sup ?? {}))
    }
  }, [])

  const supervisorContent = h(
    'div',
    { style: { display: 'flex', flexDirection: 'column' } },
    h('div', { style: { padding: '12px 0', borderBottom: `1px solid ${t.borderL2}` } }, h('p', { style: captionStyle }, 'The check interval belongs to the standalone dsh-web-supervisor daemon (systemd). The daemon reads it at start, so a change applies after a daemon restart.')),
    h(SettingRow as any, { title: 'Check interval', description: 'Milliseconds between supervisor checks. Read by the daemon at start; applies after a daemon restart. Default 5000.', control: h(FieldInput as any, { type: 'number', value: supervisorCfg.intervalMs ?? '', placeholder: '5000', onChange: (e: any) => { const v = e.target.value === '' ? undefined : Number(e.target.value); saveSupervisorCfg({ intervalMs: v }) }, style: { width: 160 } as any }) }),
  )

  return h(
    'div',
    { 'data-maestro-settings-card': '', style: { display: 'flex', flexDirection: 'column', gap: 8, width: '100%', maxWidth: 640, minWidth: 0, boxSizing: 'border-box' as any } },
    h(
      'div',
      { style: { padding: '2px 2px 8px', display: 'flex', gap: 10, alignItems: 'flex-start' } },
      // Shared BrandBadge — components/BrandMark.tsx, the workspace reference implementation
      h(BrandBadge as any, { style: { alignSelf: 'flex-start', marginTop: 2 } }),
      h('div', { style: { display: 'flex', flexDirection: 'column', minWidth: 0 } },
        h('div', { style: { fontSize: 15, fontWeight: 600, color: t.labelPrimary as string, lineHeight: '22px' } }, 'Maestro Supervisor'),
        h('div', { style: { fontSize: 12, color: t.labelSecondary as string, lineHeight: '16px', marginTop: 2 } }, 'Maestro Supervisor settings. Uses the same tokens and primitives as DSH settings.'),
      )
    ),
    h('style', {}, '[data-maestro-logo]{background:#0A84FF !important; background-color:#0A84FF !important; color:#fff !important;}'),
    h('div', { 'data-maestro-panel': 'supervisor', style: { display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 } }, supervisorContent as any),
    error ? h('p', { style: { color: t.stateError as string, fontSize: 12, margin: '8px 0 0', padding: '8px 10px', borderRadius: 8, background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent)', border: `1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent)` } }, error) : null,
  )
}
