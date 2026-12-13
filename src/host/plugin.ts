/**
 * dsh-maestro-core: host plugin for DSH Web resilience.
 * Runs inside the DSH host process: session-log health, restart tools,
 * the settings card store and the tool guard. The standalone daemon
 * (systemd) handles crash detection and web restart; interrupted sessions
 * are resumed by @deepseek-ai/dsh-session-auto-resume in the web profile.
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { fileURLToPath } from 'node:url'
import { makeSkillProvider } from './skill-provider.js'
import { registerRestartTool } from './restart-tool.js'
import { makePreExecuteGuard } from './self-kill-guard.js'
import { runSessionHealthCheck } from './session-health.js'
import { registerRepairPresetService } from './resume-tools.js'
export * from './resume-tools.js'
export * from './preset.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/**
 * Declared service dependencies.
 *
 * Kept EMPTY on purpose. Every service this plugin uses is resolved lazily with
 * `ctx.get?.(…)`, so a declared `inject` entry buys nothing and costs boot
 * latency: Cordis holds activation of the whole plugin until every named
 * service exists.
 *
 * Measured 2026-10-05 on the live host: with five declared names the row's
 * registration fired 343s after the process started, waiting for the LAST of
 * them. Every consumer now resolves its service inside a child fiber.
 */
export const inject = [] as unknown as readonly ['sessions']

export interface SupervisorPluginConfig {
  sessionLogRoot?: string // session-log dir for the session-health scan (env SESSIONS_ROOT wins)
}




/**
 * Session-log root resolution shared with the safe-restart pre-flight script
 * (skills/dsh-safe-restart/scripts/restart-dsh-web.sh): SESSIONS_ROOT wins,
 * else DSH_HOME/sessions, else ~/.dsh/sessions. Kept in lockstep with the
 * shell derivation so the RPC/tool and the pre-flight always scan the same
 * store.
 */
function defaultSessionsRoot(): string {
  if (typeof process.env.SESSIONS_ROOT === 'string' && process.env.SESSIONS_ROOT) return process.env.SESSIONS_ROOT
  return path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'sessions')
}

/** Extract a non-empty payload.root, else the resolved default session root. */
function resolveHealthRoot(payload: unknown, config?: SupervisorPluginConfig): string {
  const root = (payload as any)?.root
  if (typeof root === 'string' && root) return root
  return config?.sessionLogRoot ?? defaultSessionsRoot()
}

/**
 * Loopback RPC handler for /dsh-maestro-supervisor-session-health. Runs the
 * A1 session-log health check over the resolved root with repair on and
 * quarantine off (mirrors the safe-restart pre-flight — single-frame logs get
 * re-encoded, corrupt logs stay in place and are only counted). Same
 * `{ ok, value | error }` envelope shape as the resume handler.
 */
export function createSessionHealthRpcHandler(
  ctx: any,
  deps: { run?: typeof runSessionHealthCheck; config?: SupervisorPluginConfig } = {},
) {
  const run = deps.run ?? runSessionHealthCheck
  const config = deps.config ?? (ctx as any).config
  return async (_endpoint: string, payload: unknown, _signal: AbortSignal) => {
    try {
      return { ok: true, value: await run(resolveHealthRoot(payload, config), { repair: true, quarantine: false }) }
    } catch (e: any) {
      return { ok: false, error: { code: 'session-health-failed', message: e?.message ?? String(e) } }
    }
  }
}

/** dsh.tools definition for the maestro_session_health host tool. */
function makeSessionHealthToolDef(config: SupervisorPluginConfig) {
  return {
    name: 'maestro_session_health',
    description:
      'Scan session logs under the operator DSH home sessions dir and report unhealthy shapes (single-frame whole logs, corrupt first frames). ' +
      'Single-frame logs are re-encoded into the canonical multi-frame form (with a backup); corrupt logs are only counted unless quarantine is enabled. ' +
      'Safe to run before or after a dsh web restart.',
    parameters: {
      type: 'object',
      properties: {
        root: { type: 'string', description: 'Session-log root to scan; defaults to the configured/operator DSH home sessions dir' },
        repair: { type: 'boolean', description: 'Re-encode single-frame whole logs into canonical multi-frame form (default true)' },
        quarantine: { type: 'boolean', description: 'Move corrupt-first-frame logs aside instead of leaving them in place (default false)' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', additionalProperties: true, properties: { ok: { type: 'boolean' }, counts: { type: 'object' } } },
      render: (_args: any, value: any) =>
        [{ type: 'text', text: `fixed=${value?.counts?.fixed ?? 0} quarantined=${value?.counts?.quarantined ?? 0} remaining=${value?.counts?.remaining ?? 0}` }],
    },
    execute: async (args: any) => {
      const counts = await runSessionHealthCheck(resolveHealthRoot(args, config), {
        repair: args?.repair !== false,
        quarantine: args?.quarantine === true,
      })
      return { ok: true, counts }
    },
  }
}

/**
 * Register the session-health RPC handle and the
 * maestro_session_health host tool. Fail-safe like the other registrations:
 * any registration error is logged, never thrown, and the returned disposer
 * unregisters everything that did succeed.
 */
export function registerSessionHealthService(ctx: any, config: SupervisorPluginConfig = {}): () => void {
  const disposers: (() => void)[] = []
  try {
    const conn = ctx.connection ?? ctx.get?.('connection')
    if (conn?.rpc?.handle) {
      disposers.push(conn.rpc.handle(
        '/dsh-maestro-supervisor-session-health',
        createSessionHealthRpcHandler(ctx, { config }),
      ))
    }
  } catch (e: any) {
    try { ctx.logger?.warn?.(`[supervisor] session-health RPC registration failed: ${e?.message ?? String(e)}`) } catch {}
  }
  try {
    // Resolved lazily (see the `inject` note): a declared 'tools' would hold
    // this plugin's activation until the tools service exists.
    const tools: any = (ctx.get?.('tools') as any) ?? ctx.tools
    if (typeof tools?.register === 'function') {
      disposers.push(tools.register(makeSessionHealthToolDef(config)))
    }
  } catch (e: any) {
    try { ctx.logger?.warn?.(`[supervisor] session-health tool registration failed: ${e?.message ?? String(e)}`) } catch {}
  }
  return () => { for (const d of disposers) { try { d() } catch {} } }
}

/** Resolve the package-root skills/ dir regardless of module layout. The built
 * host lib is flat (lib/plugin.js → ../skills), but under vitest the same
 * module loads from src/host/ (→ ../../skills). Walking to the nearest
 * package.json yields the same package-root skills/ in both layouts. */
function resolveSkillsDir(fromDir: string): string {
  let dir = fromDir
  for (let i = 0; i < 6; i++) {
    try {
      if (fs.existsSync(path.join(dir, 'package.json'))) return path.join(dir, 'skills')
    } catch {}
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return path.join(fromDir, '..', 'skills')
}

function ensureSystemdKeepalive(ctx: any): void {
  // Best-effort: ensure dsh-web-keepalive.service exists and is enabled, and linger is on.
  // Keeps the user manager alive when its last login session is removed, which
  // would otherwise stop it despite Linger and take dsh-web down with it.
  // Runs inside dsh web (as the current user) so systemctl --user bus is available when manager is alive.
  // Failures are swallowed — never throw from apply().
  try {
    const home = os.homedir()
    const systemdDir = path.join(home, '.config/systemd/user')
    const keepalivePath = path.join(systemdDir, 'dsh-web-keepalive.service')
    // Migrate old keepalive.service (pre-prefix) if present
    const oldKeepalivePath = path.join(systemdDir, 'keepalive.service')
    if (fs.existsSync(oldKeepalivePath) && !fs.existsSync(keepalivePath)) {
      try { fs.renameSync(oldKeepalivePath, keepalivePath); ctx.logger?.info?.('[supervisor] migrated keepalive.service → dsh-web-keepalive.service') } catch { try { fs.copyFileSync(oldKeepalivePath, keepalivePath) } catch {} }
    }
    if (!fs.existsSync(keepalivePath)) {
      try {
        fs.mkdirSync(systemdDir, { recursive: true })
        // Inline template — avoids needing to resolve package's systemd/dsh-web-keepalive.service.template at runtime
        const content = `[Unit]\nDescription=Keepalive for user manager linger — prevents systemd --user exit on manager session close\nAfter=default.target\n\n[Service]\nType=simple\nExecStart=/bin/sleep infinity\nRestart=always\nRestartSec=3\n\n[Install]\nWantedBy=default.target\n`
        fs.writeFileSync(keepalivePath, content, 'utf-8')
        ctx.logger?.info?.('[supervisor] dsh-web-keepalive.service installed')
      } catch (e: any) {
        ctx.logger?.warn?.(`[supervisor] keepalive install failed: ${e?.message ?? String(e)}`)
        return
      }
    }
    // Try to enable linger + enable/start units best-effort (may need sudo for linger, ignore failure)
    try {
      const { execSync } = require('node:child_process') as typeof import('node:child_process')
      const username = (() => { try { return os.userInfo().username } catch { return process.env.USER || process.env.LOGNAME || '' } })()
      const lingerPath = username ? `/var/lib/systemd/linger/${username}` : ''
      if (lingerPath && !fs.existsSync(lingerPath)) {
        try { execSync(`loginctl enable-linger ${username} 2>/dev/null || true`, { timeout: 3000, stdio: 'ignore' }) } catch {}
      }
      try { execSync('systemctl --user daemon-reload 2>/dev/null || true', { timeout: 3000, stdio: 'ignore' }) } catch {}
      try { execSync('systemctl --user enable dsh-web-keepalive.service 2>/dev/null || true', { timeout: 3000, stdio: 'ignore' }) } catch {}
      try { execSync('systemctl --user start dsh-web-keepalive.service 2>/dev/null || true', { timeout: 3000, stdio: 'ignore' }) } catch {}
      // Also ensure dsh-web + supervisor are enabled (in case user installed plugin but never ran install-systemd.sh)
      try { execSync('systemctl --user enable dsh-web.service dsh-web-supervisor.service 2>/dev/null || true', { timeout: 3000, stdio: 'ignore' }) } catch {}
    } catch {}
  } catch {}
}

/**
 * Run `body` once every service in `names` is active, without holding up this row.
 *
 * `inject` is empty on purpose (see its declaration), so the row activates as soon
 * as its entry loads — before the `tools` and `skills` fibers are active.
 * `ctx.get` is strict: ReflectService resolves a service only while the fiber
 * providing it is active, so reading those services during `apply()` returned
 * undefined and every tool and skill registration was dropped — silently, because
 * each registration guards on the lookup answering. A child fiber carries its own
 * inject list and activates on those services independently, which keeps them off
 * the boot resume scan's dependency path. A host without the registry mixin has no
 * child-fiber primitive and registers immediately, which is correct when the
 * services are already active.
 *
 * @param ctx — the row's context.
 * @param names — service names the body needs; each is a separate child fiber's
 *   dependency list, so one absent service cannot suppress the others.
 * @param body — registration callback, receiving the scoped child context.
 */
function whenServicesActive(ctx: any, names: string[], body: (scoped: any) => void): void {
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(names, body)
      return
    }
  } catch (e: any) {
    try { ctx.logger?.warn?.(`[supervisor] ${names.join('/')} fiber failed: ${e?.message ?? String(e)}`) } catch {}
  }
  try {
    body(ctx)
  } catch (e: any) {
    try { ctx.logger?.warn?.(`[supervisor] ${names.join('/')} registration failed: ${e?.message ?? String(e)}`) } catch {}
  }
}

export function apply(ctx: any, config: SupervisorPluginConfig = {}): void {
  // The whole body is wrapped: per AGENTS.md, apply() must never throw
  // synchronously or let a rejected promise escape, no matter what fails.
  try {
    try { ensureSystemdKeepalive(ctx) } catch {}

    whenServicesActive(ctx, ['skills'], (scoped) => {
      const skills: any = scoped.get?.('skills') ?? scoped.skills
      if (!skills?.registerProvider) return
      scoped.effect(() => {
        let unregister: (() => void) | undefined
        try {
          // Package-root skills/ is resolved at runtime by walking to the
          // nearest package.json (robust to lib/ vs src/host/ layouts).
          unregister = skills.registerProvider(() => makeSkillProvider(resolveSkillsDir(__dirname)))
        } catch (e: any) { scoped.logger?.warn?.(`[supervisor] skill provider failed: ${e?.message ?? String(e)}`) }
        return () => { try { unregister?.() } catch {} }
      }, 'supervisor:skill')
    })

    whenServicesActive(ctx, ['tools'], (scoped) => {
      try {
        scoped.effect(() => registerRestartTool(scoped), 'supervisor:restart-tool')
      } catch (e: any) {
        try { scoped.logger?.warn?.(`[supervisor] restart tool effect failed: ${e?.message ?? String(e)}`) } catch {}
      }

      try {
        scoped.effect(() => registerRepairPresetService(scoped), 'supervisor:repair-preset-tool')
      } catch (e: any) {
        try { scoped.logger?.warn?.(`[supervisor] repair-preset tool effect failed: ${e?.message ?? String(e)}`) } catch {}
      }
    })

    // RPC registration must wait for the `connection` fiber (DSH 0.2.x resolves
    // `owner.webServer` on that fiber): registering inline at apply() time
    // silently skips when `connection` is not active yet and the route stays
    // unregistered (HTTP 405).
    whenServicesActive(ctx, ['connection'], (scoped) => {
      try {
        scoped.effect(() => registerSessionHealthService(scoped, config), 'supervisor:session-health')
      } catch (e: any) {
        try { scoped.logger?.warn?.(`[supervisor] session-health effect failed: ${e?.message ?? String(e)}`) } catch {}
      }
    })

    try {
      // Deny bash/shell self-kill commands in-tree; the safe restart path is
      // dsh_web_restart (supervisor daemon owns the actual restart).
      const guard = makePreExecuteGuard()
      ctx.effect(() => {
        const un = ctx.on?.('tools/pre-execute', guard) ?? null
        return () => { try { un?.() } catch {} }
      }, 'supervisor:self-kill-guard')
    } catch (e: any) {
      try { ctx.logger?.warn?.(`[supervisor] self-kill guard effect failed: ${e?.message ?? String(e)}`) } catch {}
    }
  } catch (e: any) {
    try {
      ctx.logger?.warn?.(`[supervisor] apply() failed: ${e?.message ?? String(e)}`)
    } catch {}
  }
}
