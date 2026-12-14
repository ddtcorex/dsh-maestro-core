# dsh-maestro-core

Supervisor for DSH Web resilience, together with the settings store, the Maestro settings card and the tool guard that used to be separate packages.

Runs **outside** the `pnpm → sh → node` tree (systemd daemon) to survive tree crashes, plus **inside** `dsh web` as a host+client Cordis plugin for session-log health, restart tools and browser auto-reload. Session auto-resume comes from `@deepseek-ai/dsh-session-auto-resume`.

- **Daemon:** Polls `:3080` every 3s, restarts on crash (`debounce 60s`, `flock` lock), writes `report-<ts>.md` (health + `git diff` + log tail), and notifies via Telegram (loose, never blocks).
- **Host plugin:** Session-log health scan over the loopback `/dsh-maestro-supervisor-session-health` channel, restart and dry-boot tools, the settings store and the tool guard.
- **Client plugin:** Hybrid auto-reload — `fetch HEAD /` polling 1s on `offline`/`WebSocket close`/`visibilitychange` → `200` → `location.reload()`. Served as a `window.__ModuleLoader__.load` bundle registered through `dsh.client` and fetched from the per-boot combined URL `plugins/??@ddtcorex/dsh-maestro-core/client.js&rev=<hash>` that the root HTML boot payload lists.

## Modules

One package, four host rows and one client bundle.

| Module | Source | Row id | Channel | What it does |
|---|---|---|---|---|
| Supervisor | `src/host/*.ts` | `maestro-supervisor` | `/dsh-maestro-supervisor-session-health` (loopback-reachable) | Crash polling, restart on crash, session-log health, auto-reload |
| Store | `src/host/store/` | — | — | The namespaced `settings.json` every other module reads and writes |
| Config | `src/host/config/` | `maestro-config` | `/dsh-maestro-config` | `maestroConfig` service over the store, backing the Maestro settings card |
| Guard | `src/host/guard/` | `dsh-maestro-guard` | `/dsh-maestro-guard` | Rule classification, the approval gate and its journal |

Row `name`s for the absorbed modules are subpaths of this package (`@ddtcorex/dsh-maestro-core/lib/<module>/index.js`), which is why `exports["./lib/*"]` exists: a row name the exports map cannot resolve is skipped silently at boot.

The store is also published on its own (`@ddtcorex/dsh-maestro-core/store`) and can be vendored into a consumer with `scripts/vendor-store.mjs`, which writes one self-verifying file with a body hash.

## Registered tools

Host tools registered with `ctx.tools.register`:

| Tool | Module | What it does |
|---|---|---|
| `dsh_web_restart` | supervisor | Schedule a supervised `dsh web` restart (consent-gated) |
| `dsh_web_restart_status` | supervisor | Report the state of the last restart request |
| `dsh_web_dryboot` | supervisor | Dry-boot on an ephemeral port with an isolated `DSH_HOME` |
| `dsh_web_gc` | supervisor | Preview, then reap, verified dry-boot orphans |
| `maestro_session_health` | supervisor | Session-log health scan (re-encode or quarantine) |
| `maestro_repair_session_preset` | supervisor | Re-link an agent that joined no preset |
| `maestro_guard_status`, `maestro_guard_stats`, `maestro_full_scan` | guard | Guard state, counters and a full rule scan |

## Requirements

- Node.js `^22.19.0 || >=24.0.0` and pnpm 11+. A shell that defaults to Node 20 fails with `No such built-in module: node:sqlite`; put a Node 22 `bin` first on `PATH` before running `dsh` or `pnpm`.
- DSH 0.1.x through 0.3.x (peer ranges admit both lines and stop below 0.4.0).

## Install

One package, one command:

```bash
dsh plugin --profile web add @ddtcorex/dsh-maestro-core
```

The package ships its own `cordis.patch.yml`, applied automatically. It includes a
`connection` entry that declares `webServer`, which DSH 0.2.x needs before
`rpc.handle` can register a channel. Do not copy it into the profile patch, and do not
add the rows by hand (duplicate ids crash the loader). Restart `dsh web` after install.

To get an exact release instead of whatever the package manager resolves, pin it:
`dsh plugin --profile web add @ddtcorex/dsh-maestro-core@<version>`.

Installed with `link:` from a checkout? After every `git pull`, run `pnpm install && pnpm build`
(`lib/` is gitignored) and restart `dsh web`.


In a workspace checkout, build and link instead:

```bash
pnpm --dir packages/dsh-maestro-core install
pnpm --dir packages/dsh-maestro-core build   # tsc host + tsc client + esbuild bundle -> lib/ + lib/client.js
pnpm --dir packages/dsh-maestro-core verify  # tsc --noEmit host + client
pnpm --dir packages/dsh-maestro-core test    # vitest run
test -f packages/dsh-maestro-core/lib/index.js
test -f packages/dsh-maestro-core/lib/client.js
# link:() the checkout into ~/.dsh/profiles/web/package.json, then
pnpm --dir ~/.dsh/profiles/web install
```

`pnpm build` is required after any `src/` change; `lib/` is gitignored build output. The client needs both `tsc` steps and the `build-client.mjs` bundle — plain `tsc` alone leaves `lib/client.js` as a bare ES module and `dsh web` will fail with `exports no "./client" bundle`.

The package declares `dsh.client` (`platform: web`, `inject: ["@deepseek-ai/dsh-client-connection", "@deepseek-ai/dsh-client-ui-slots"]`) so the browser half is auto-loaded — no extra `dsh.client` flag needed.

**Pre-flight (required):** before adding to a live profile's `bundles`, dry-boot must pass:

```bash
DSH_HOME=$(mktemp -d) "$DSH_BIN" web --port 0 &
# wait for "dsh web: http://127.0.0.1:<port>" and curl 200, then kill
# This catches load-time failures (missing lib/index.js, stale build, bad cordis.patch.yml)
# that no in-code try/catch can catch. See dsh-safe-restart skill.
```

This exact failure class caused `dsh web` outages on 2026-08-27 (missing `lib/index.js`). See `AGENTS.md` Conventions.

### Systemd daemon (optional, for crash detection outside the tree)

```bash
bash packages/dsh-maestro-core/scripts/install-systemd.sh
systemctl --user daemon-reload
systemctl --user enable --now dsh-web-supervisor
systemctl --user status dsh-web-supervisor
journalctl --user -u dsh-web-supervisor -f
```

The template leaves `Environment=TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` commented — uncomment via `systemctl --user edit dsh-web-supervisor` if you want Telegram, otherwise it logs only.

To run without systemd (foreground, for debugging):

```bash
node packages/dsh-maestro-core/lib/index.js daemon   # poll every 3s
node packages/dsh-maestro-core/lib/index.js status
```

## Configuration

The standalone daemon reads `intervalMs`, `downThreshold`, `degradedThreshold` and `bootGraceMs` from `~/.dsh/.supervisor/config.json`, with overrides from the Maestro settings card. Interrupted sessions are resumed by `@deepseek-ai/dsh-session-auto-resume`, so this package has no resume window or resume toggle.

## CLI

```bash
node packages/dsh-maestro-core/lib/index.js --help
node packages/dsh-maestro-core/lib/index.js status
node packages/dsh-maestro-core/lib/index.js daemon   # poll 3s, debounce 60s
node packages/dsh-maestro-core/lib/index.js boot-guard acquire|release --pid <pid>   # boot.lock + boot-boundary, used by the safe-restart script
```

The CLI has no `logs` or `rollback` command: rollback runs inside the daemon, and reports are files under `~/.dsh/.supervisor/reports/`.

## RPC (reachable from loopback, `connection.isLoopback`)

The only loopback channel this plugin registers is `/dsh-maestro-supervisor-session-health`. It runs the session-log health check with repair on and quarantine off, mirroring the safe-restart pre-flight. Session resume is owned upstream by `@deepseek-ai/dsh-session-auto-resume`.

## Auto-Reload Details (Hybrid)

- **Client** (`src/client/auto-reload.ts`, `lib/client.js` via `window.__ModuleLoader__.load`): `ctx.effect` hooks `WebSocket` (patches `window.WebSocket` to catch `close` for same-origin DSH ws), `offline`/`online`, `visibilitychange` → `setInterval(fetch HEAD / 1s)` when down → `200` → `location.reload()` (once, `reloading` guard). Also checks `HEAD /` on load in case the page was opened while down.
- **Host** (`supervisor.ts` `pollHealth` 3s + `notify`): health check + restart + notify is the host half; together with client polling they cover manual, supervisor, and systemd restarts without `F5`. No extra host push channel needed. Client polling is primary, host health is secondary; the `window.__ModuleLoader__` bundle is registered through `ClientModuleRegistry` (`dsh.client` + `exports["./client"]`) and served from the combined `plugins/??` URL listed in the boot payload, never from a per-package `/plugins/<package>/client.js` path.

## Verification

```bash
# Build & unit
pnpm --dir packages/dsh-maestro-core verify   # host + client
pnpm --dir packages/dsh-maestro-core test     # vitest run
test -f packages/dsh-maestro-core/lib/index.js
test -f packages/dsh-maestro-core/lib/client.js
grep -o 'window.location.reload' packages/dsh-maestro-core/lib/client.js | wc -l  # 2
# Served bytes: resolve the combined plugins/??@ddtcorex/dsh-maestro-core/client.js&rev=... URL
# from the root HTML boot payload and curl it with the launch-token cookie (AGENTS.md "Verify the link").
# /plugins/@ddtcorex/dsh-maestro-core/client.js is NOT served any more and answers 404.

# Live
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3080/manifest.webmanifest  # 200; a cookie-less GET / mints a device credential
```

The session-health channel is connection RPC, reached over the DSH WebSocket: an HTTP `POST`
to its path answers `401` on `:3080` and `404` on `:3082`, so it is no probe. The safe-restart
pre-flight prints the scan result (`[session-health] fixed=0 quarantined=0 remaining=0`).

## Troubleshooting

| Symptom | Cause | Fix |
|---------|-------|-----|
| `Cannot find package '.../dsh-maestro-core/index.js'` | `pnpm build` not run or `lib/` stale | `pnpm --dir packages/dsh-maestro-core build && pnpm --dir ~/.dsh/profiles/web install` |
| `exports no "./client" bundle` / `client bundle not found` | Missing `lib/client.js` or `exports["./client"]` | `pnpm build` (runs `tsc` + `tsc -p tsconfig.client.json` + `node scripts/build-client.mjs`), check `package.json` `exports` and `dsh.client`, `test -f lib/client.js`, `curl .../client.js` |
| `EADDRINUSE` on a fixed port of `dsh web` | A previous `dsh web` still holds the listener tree: `:3080` (LAN proxy), `:3081` (public proxy), `:3082` (raw webserver); `:3000` is unbound | `ss -tlnp | grep -E ':308[012]'` → pid, hand the restart to the human or `dsh_web_restart`; never kill a live session's process yourself, and never `pkill -f "dsh web"`, it kills the invoking shell. |
| `uses .jsonl but backend is zstd` | Hand-written `session.jsonl` while backend is `zstd` | Use `zstd -c plain.jsonl > session.jsonl.zstd` or `JsonlSessionPersistence` API. Never hand-write opposite encoding — `listArtifacts` checks every project dir on boot and one stray file blocks all of `dsh web`. |
| `first frame is not exactly one header line` | zstd without `type: session` header | Use `toHeaderLine` + `compressZstdFrame(header)` + `compressZstdFrame(body)` as in `encodeMaterialization`. |
| Page does not reload after restart | `lib/client.js` not served or browser cache | `curl .../client.js | grep -c "window.location.reload"` → 2, hard refresh `Ctrl+Shift+R`, check `window.__ModuleLoader__` in console. Client polls `HEAD /` 1s on `offline`/`WS close`. |

## Known Issues

- **Manual `session.jsonl` vs `zstd`:** One stray opposite-encoding file under `~/.dsh/sessions/` blocks the entire `workspace` `listArtifacts` on every boot (`encodingMismatch`). See Troubleshooting.
- **Port map:** `:3080` is the LAN proxy (PIN login), `:3081` the public proxy, `:3082` the raw `dsh web` webserver; `:3000` is unbound. Inspect with `ss -tlnp`; never `pkill -f "dsh web"`.
- **Client bundling:** `lib/client.js` must be `window.__ModuleLoader__.load` wrapper via `scripts/build-client.mjs`, not bare `export`. Add new client files under `src/client/` and ensure `tsconfig.client.json` includes them, then `pnpm build`.

## Development

```sh
pnpm --dir packages/dsh-maestro-core verify
pnpm --dir packages/dsh-maestro-core test
pnpm --dir packages/dsh-maestro-core build
```

For daemon changes: `DSH_HOME=$(mktemp -d) "$DSH_BIN" web --port 0` + corrupt `settings.json` → assert `report` + `rollback`.

## Telegram

Loose by default: `notifier.ts` tries `import('@ddtcorex/dsh-maestro-notifier')`, then `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` env, then `console.log`. Enable via `systemctl --user edit dsh-web-supervisor` → uncomment `Environment=TELEGRAM_*` → `daemon-reload` + `restart`.

Hard mode (optional): `package.json` add `"@ddtcorex/dsh-maestro-notifier": "workspace:^0.1.0"` + `pnpm-workspace.yaml` `packages: ["../dsh-maestro-notifier"]` → `pnpm install` links it.

## See Also

- Spec: `<workspace-root>/docs/specs/2026-09-13-supervisor-restart-resilience-design.md`
- Skill: `skills/dsh-safe-restart/` (`restart-dsh-web.sh` with `dry_boot_and_verify()` and `--auto`)
- Client bundling: `dsh-maestro-mobile` (`scripts/build-client.mjs` pattern)
