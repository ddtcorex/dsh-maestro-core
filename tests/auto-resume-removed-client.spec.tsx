// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import '@testing-library/jest-dom/vitest'
import * as React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MaestroSettingsTab } from '../src/client/config/MaestroSettings.js'

describe('auto-resume removed from the settings card', () => {
  afterEach(() => cleanup())

  it('renders the supervisor tab with no auto-resume control', async () => {
    const carrier = (value: unknown) => ({ ok: true, value })
    const configRpcCall = async (endpoint: string, payload: any) =>
      endpoint === 'get'
        ? carrier(payload.domain === 'guardBlacklist' ? { patterns: [] } : payload.domain === 'supervisor' ? { intervalMs: 5000, downThreshold: 3 } : {})
        : carrier({})

    render(React.createElement(MaestroSettingsTab as any, { configRpcCall: configRpcCall as any }))
    fireEvent.click(screen.getByRole('tab', { name: /Supervisor/ }))
    await waitFor(() => expect(screen.getAllByText(/Check interval/).length).toBeGreaterThan(0))
    expect(screen.queryByLabelText(/auto-resume/i)).toBeNull()
    expect(screen.queryByText(/Auto-resume sessions/i)).toBeNull()
  })
})
