import { describe, it, expect } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { pollHealth } from '../src/host/health-poller.js'
import { Supervisor } from '../src/host/supervisor.js'
import { writeReport } from '../src/host/report.js'

// All realistic fault cases from DSH local experience (spec §7 + local incidents)
// fetch 200 + log error → DEGRADED (up:true, degraded:true, report + notify, restart only after repeats)
// fetch 500 → DOWN (up:false, systemd owns the restart; the daemon reports nothing)
const cases = [
  {
    id: 'A1-settings-corrupted-json',
    log: 'SyntaxError: Unexpected token { in JSON at position 2 (settings.json)',
    fetchStatus: 200,
    expectUp: true,
    expectDegraded: true,
    expectErrorContains: 'SyntaxError',
  },
  {
    id: 'A2-settings-parse-error',
    log: 'ParseError: settings.json: invalid schema — missing required field',
    fetchStatus: 200,
    expectUp: true,
    expectDegraded: true,
    expectErrorContains: 'ParseError',
  },
  {
    id: 'B1-plugin-lib-missing',
    log: 'Error: Cannot find module \'/home/user/.dsh/profiles/web/node_modules/@ddtcorex/maestro-memory/lib/index.js\'\nERR_MODULE_NOT_FOUND',
    fetchStatus: 500,
    expectUp: false,
    expectDegraded: false,
    expectErrorContains: 'ERR_MODULE_NOT_FOUND',
  },
  {
    id: 'B2-cordis-channel-missing-slash',
    log: 'Error: assertChannel failed: channel must match /^\\/[A-Za-z0-9._~-]+$/ — got "maestro-memory" (missing leading /)',
    fetchStatus: 500,
    expectUp: false,
    expectDegraded: false,
    expectErrorContains: 'assertChannel',
  },
  {
    id: 'B3-allowBuilds-missing',
    log: 'ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL  @ddtcorex/maestro-memory — allowBuilds.esbuild is not set',
    fetchStatus: 500,
    expectUp: false,
    expectDegraded: false,
    expectErrorContains: 'Failed to load',
  },
  {
    id: 'B4-rootDir-wrong',
    log: 'Error: Failed to load host plugin @ddtcorex/dsh-maestro-config — ERR_MODULE_NOT_FOUND: Cannot find module lib/index.js (tried lib/host/index.js)',
    fetchStatus: 500,
    expectUp: false,
    expectDegraded: false,
    expectErrorContains: 'Cannot find module',
  },
  {
    id: 'C1-agent-preset-invalid-yaml',
    log: 'YAMLParseError: bad indentation in ~/.dsh/.agent-presets/test/agent.cordis.yml',
    fetchStatus: 200,
    expectUp: true,
    expectDegraded: true,
    expectErrorContains: 'Failed to load',
  },
  {
    id: 'C2-profile-package-json-corrupted',
    log: 'SyntaxError: Unexpected token in ~/.dsh/profiles/web/package.json',
    fetchStatus: 200,
    expectUp: true,
    expectDegraded: true,
    expectErrorContains: 'SyntaxError',
  },
]

describe('realistic cases — health poller', () => {
  for (const c of cases) {
    it(`${c.id} — pollHealth flags correctly`, async () => {
      const r = await pollHealth({
        fetch: async () => ({ status: c.fetchStatus, text: async () => 'ok' }) as any,
        psAlive: async () => c.fetchStatus === 200,
        logTail: async () => c.log,
      })
      expect(r.up).toBe(c.expectUp)
      expect(!!r.degraded).toBe(c.expectDegraded)
      if (!c.expectUp || c.expectDegraded) {
        expect(r.error).toBeDefined()
      }
    })
  }
})

describe('realistic cases — supervisor restart + report', () => {
  for (const c of cases) {
    it(`${c.id} — supervisor handles ${c.expectDegraded ? 'degraded' : 'full'}`, async () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `case-${c.id}-`))
      const reportsRoot = path.join(tmp, 'reports')

      let restarted = false
      let reportPath = ''
      let notifyMsg = ''
      const healthMock = c.expectDegraded
        ? { up: true, degraded: true, httpCode: c.fetchStatus, error: c.log.slice(0, 100) }
        : { up: false, degraded: false, httpCode: c.fetchStatus, error: c.log.slice(0, 100) }
      const s = new Supervisor({
        pollHealth: async () => healthMock as any,
        writeReport: async (opts) => {
          reportPath = await writeReport({
            reportsRoot,
            ts: opts.ts,
            health: opts.health,
            gitDiff: `fault: ${c.id}`,
            logTail: c.log,
            action: `${c.expectDegraded ? 'degraded' : 'restart'} — ${c.id}`,
          })
          return reportPath
        },
        restartWeb: async () => { restarted = true },
        notify: async (msg) => { notifyMsg = msg },
        debounceMs: 0,
      })
      await s.tick()
      if (c.expectDegraded) {
        // Single degraded poll reports + notifies; restart needs repeats.
        expect(restarted).toBe(false)
        expect(notifyMsg).toContain('DEGRADED')
        expect(fs.existsSync(reportPath)).toBe(true)
        const content = fs.readFileSync(reportPath, 'utf-8')
        expect(content).toContain(c.id)
      } else {
        // A down host is left to systemd: no report, no restart, no notification.
        expect(restarted).toBe(false)
        expect(reportPath).toBe('')
        expect(notifyMsg).toBe('')
      }
      fs.rmSync(tmp, { recursive: true, force: true })
    })
  }
})
