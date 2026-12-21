// @vitest-environment jsdom
/**
 * The Maestro settings section renders its supervisor controls from one
 * stateful tab component. The tab reads `error` while rendering and writes it
 * from every save handler, so a lost state declaration does not fail the
 * component's own tests — it fails at the first browser render, after the
 * plugin has already been installed and every local gate has passed.
 *
 * This spec renders the tab the way the shell does: with the RPC seam in place
 * and the host answering. A render that throws is the regression it pins; so is
 * a control that never appears, which is what the crash left behind.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import * as React from 'react'
import { render, screen, cleanup, waitFor } from '@testing-library/react'
import { MaestroSettingsTab } from '../../src/client/config/MaestroSettings.js'

const carrier = (value: unknown) => ({ ok: true, value })

/** The store read the tab issues on mount, keyed by domain. */
function configRpc(domain: string): unknown {
  if (domain === 'supervisor') return { intervalMs: 5000, downThreshold: 3 }
  return {}
}

function makeProps() {
  return {
    configRpcCall: async (endpoint: string, payload: any) =>
      endpoint === 'get' ? carrier(configRpc(payload.domain)) : carrier({}),
  }
}

describe('MaestroSettingsTab', () => {
  beforeEach(() => {
    document.head.innerHTML = ''
  })
  afterEach(() => {
    cleanup()
  })

  it('renders its controls without throwing', async () => {
    // The crash under repair was `ReferenceError: error is not defined`, raised
    // while rendering — a tab that throws here mounted an empty panel in the
    // live Settings dialog and every gate stayed green.
    expect(() => render(<MaestroSettingsTab {...makeProps() as any} />)).not.toThrow()
    await waitFor(() => {
      expect(screen.getByText('Maestro Supervisor')).toBeInTheDocument()
    })
  })

  it('shows only the Maestro Supervisor surface, with no tab bar', async () => {
    render(<MaestroSettingsTab {...makeProps() as any} />)
    await waitFor(() => {
      expect(screen.getByText('Maestro Supervisor')).toBeInTheDocument()
    })
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.queryByRole('tab')).toBeNull()
    expect(screen.queryByRole('tab', { name: /Guard/ })).toBeNull()
    await waitFor(() => {
      expect(screen.getByText('Check interval')).toBeInTheDocument()
    })
    expect(screen.queryByText('Down threshold')).toBeNull()
    expect(screen.queryByText(/Blacklist patterns/)).toBeNull()
    expect(screen.queryByText(/shared Maestro store/)).toBeNull()
  })
})
