# AGENTS.md — dsh-maestro-core (published as `@ddtcorex/dsh-maestro-core`)

> `CLAUDE.md` at the repo root is a symlink to `AGENTS.md`. Claude Code follows the same rule set as Codex CLI. Only edit `AGENTS.md` — never edit `CLAUDE.md` directly or replace the symlink with a copy.

## Purpose

This repository is **dsh-maestro-core**: the DSH Web resilience supervisor plus the settings store, the Maestro settings card and the tool guard, all shipped as one package with one client bundle. The npm package, the GitHub repository and the workspace directory all carry the `dsh-maestro-core` name; the previous `dsh-maestro-supervisor` spelling survives only in dated history (`CHANGELOG.md`, `docs/history/`) and in the RPC channel names, which are wire protocol and did not change. See `## Modules`.

Supervisor for DSH Web resilience — three cooperating layers:

1. **Standalone daemon** (`dsh-web-supervisor` binary, systemd `dsh-web-supervisor.service`): runs **outside** the `pnpm → sh → node` tree so it survives tree crashes. Polls `:3080` every 3s, restarts on crash, writes `report-<ts>.md`, and optionally notifies via Telegram.
2. **In-tree host plugin** (`src/host/plugin.ts`, `src/host/session-health.ts`, `src/host/restart-tool.ts`): runs **inside** `dsh web` to serve the session-health RPC, register restart and dry-boot tools, own the settings store and deny self-kill shell commands. It does not resume sessions; the `web` profile mounts `@deepseek-ai/dsh-session-auto-resume` for that.
3. **In-tree client plugin** (`src/client/auto-reload.ts`): runs **in the browser**. Hybrid auto-reload polls `HEAD /` when the server is down (offline/WebSocket close) and reloads as soon as `200`. Host health polling is the secondary half. Survives `dsh web` restarts without manual `F5`.

Names by boundary: npm package `@ddtcorex/dsh-maestro-core`; binary `dsh-web-supervisor`; Cordis row `maestro-supervisor`; RPC channel `/dsh-maestro-supervisor-session-health` (reachable from loopback). The daemon itself is **not** a Cordis plugin, it is a standalone daemon (see `<workspace-root>/docs/specs/2026-09-13-supervisor-restart-resilience-design.md`). The host+client plugins are the one deliberate in-tree exception, see `## Conventions`.

Part of the Maestro Harness suite. See spec for Phase 2 (loader isolation) and Phase 3 (deterministic debug auto-fix, NO LLM, plus Telegram). Interrupted sessions are resumed by the upstream bundle in the `web` profile.

### Absorbed repositories

`dsh-maestro-config-lib`, `dsh-maestro-config` and `dsh-maestro-guard` were absorbed here as source, **not as history**: `git log --follow <path>` on an absorbed module stops at the absorbing commit, and `git merge-base --is-ancestor <old-tip> HEAD` is false, because the modules arrived as a fresh start rather than a history merge. Measured 2026-10-05. The per-repository changelogs are the surviving record and are kept under `docs/history/<name>.md`; the git history behind them stays in the original repositories, which is why they are archived rather than deleted. Each module's tests run from `tests/<name>/`. A core-side fix for a module belongs to this repository; do not reopen the absorbed repositories.

## Architecture

```
┌─ Host (Node, isolate) ──────────────────┐     ┌─ Client (Browser) ──────────────┐
│  daemon (systemd, outside tree)          │     │  auto-reload.ts (poll + WS)    │
│   pollHealth() -> supervisor.tick()      │     │   offline/online/WS close ->   │
│   restart on crash                       │     │   setInterval HEAD / 1s ->     │
│   report + notify                        │     │   200 -> location.reload()     │
│  ─────────────────────────────────────   │     │                                 │
│  plugin.ts (inside tree)                 │◄───►│  dsh.client inject runtime      │
│   session-health RPC                     │     │   window.__ModuleLoader__.load  │
│   restart and dry-boot tools             │     └─────────────────────────────────┘
│   settings store and tool guard          │
│  RPC /dsh-maestro-supervisor-session-    │     Session resume is owned by the
│    health (loopback)                     │     upstream web-profile bundle
└──────────────────────────────────────────┘
```

* **Daemon ↔ Web:** the daemon owns crash detection and restart, and never blocks on notifier. The in-tree plugin serves `/dsh-maestro-supervisor-session-health` for the safe-restart pre-flight. Reachability is loopback because callers dial `127.0.0.1`, not because registration requests it: `connection.rpc.handle(channel, handler)` takes exactly two parameters and has no `authority` option (a third argument is silently ignored; loopback is reported by `connection.isLoopback`).
* **Host ↔ Client:** Client polling is primary (works when host is down). Host `pollHealth` plus `notify` after `restartWeb` is the secondary half; there is no host push channel for resume.
* **Sessions:** Stored at `~/.dsh/sessions/<projectKey>/<sessionId>/` as ONE log file named by Session format generation — `session.jsonl[.zstd]` for generation 0, `session.v<N>.jsonl[.zstd]` for every later generation (currently `session.v4.jsonl.zstd` on DSH 0.1.7-rc.1; the harness names it via `generationLogFilename(version, compression)`, and generations are unbounded). Older generations stay beside it as migration artifacts. Always resolve the log through `resolveSessionLogPath()` (`src/host/session-log-file.ts`) — never by literal filename. `projectKey` is `sha1(cwd)` humanized (`--home-kai-Work-htdocs-maestro-harness--`). Subagents have `origin: subagent`, `parentSession`, same storage.

## Layout

- `src/host/index.ts`: CLI entry (`daemon|status|boot-guard`, plus `--help`)
- `src/host/cli.ts` — argument parsing and command dispatch
- `src/host/bin.ts` — daemon binary entry (`dsh-web-supervisor`), wires `Supervisor` and starts poll loop
- `src/host/paths.ts` — shared `~/.dsh/.supervisor/**` path helpers (reports, lock, config, intents) + `resolveSupervisorPackageDir()` (walks up from this file to the package root, so `src/host/` and the built `lib/` both resolve it)
- `src/host/daemon-freshness.ts` — in-tree supervisor-daemon freshness behind injectable probes (`mainPid`/`cmdline`/`startMs`/`newestLibMs`) → `fresh|stale|absent|unknown`, plus `describeDaemonState()`. The port of the bash helper's `supervisor_daemon_state`: `dsh_web_restart` reports the verdict at schedule time because an in-session agent can neither run the helper (self-kill guard) nor be trusted to remember the check. Read-only — it never signals the daemon.
- `src/host/supervisor.ts`: `Supervisor` class: poll loop (3s), debounce (60s), rolling guard, crash restart, restart-request hand-off, deterministic debug-agent notifications and the boot lock. It has no session-resume RPC.
- `src/host/health-poller.ts` — `pollHealth()` with injectable `fetch/psAlive/logTail`; detects `ERR_MODULE_NOT_FOUND` / `assertChannel` / `unhandledRejection` / `EADDRINUSE`
- `src/host/report.ts` — `writeReport()` → `~/.dsh/.supervisor/reports/report-<ts>.md` (health + git diff + log tail 200)
- `src/host/notifier.ts` — Telegram bridge via `dsh-maestro-notifier` (swallow errors, never block restart)
- `src/host/debug-agent.ts` — deterministic rule-based auto-fix + dry-boot transient detection (Phase 3; **NO LLM** — never calls a model), spawned on-demand on a crash report (max 3 attempts, cooldown)
- `src/host/session-health.ts` — session-log health scan: re-encodes single-whole-file-frame logs to canonical multi-frame (data preserved), quarantines corrupt first frames; run as the `dsh-safe-restart` pre-flight + loopback RPC `/dsh-maestro-supervisor-session-health` (fzstd + `node:zlib.zstdCompressSync`, Node ≥22.15)
- `src/host/preset.ts` — agent-preset composition: `resolveSessionPresetId()` (attached projection → persisted header → raw-log header), `makePresetSetup()` (the `setup` handed to `agents.resume`), `composedPresetId()` (the roster's authoritative `agentPresets.composedPreset` answer) and `repairAgentPreset()` (`agentPresets.recompose` for an agent that joined no preset)
- `src/host/resume-tools.ts`: the manual `maestro_repair_session_preset` tool for a live agent that lost its preset tools after an upstream resume. There is no resume health tool or resume channel here.
- `src/host/session-log-file.ts`: the single owner of "which file is a session's log": `resolveSessionLogPath(dir)` (newest generation in that dir wins; `.zstd` over plaintext within a generation) and `sessionLogGeneration(name)`. Generations are PARSED, never listed. A literal list goes blind at every harness bump (v3 on 2026-09-11, v4 on 2026-09-23). `session-health.ts` and `preset.ts` resolve through it.
- `src/host/plugin.ts`: in-tree Cordis host plugin: empty top-level `inject`, an `apply()` that never throws, late services resolved in child fibers, the session-health RPC, the restart and repair tools, the self-kill guard and the settings store. Session resume is not implemented here.
- `src/client/auto-reload.ts` — in-tree Cordis client plugin: `apply()` with `ctx.effect`, `fetch HEAD /` polling on `offline`/`WebSocket close`/`visibilitychange`, `window.location.reload()` on `200`. Built via `tsc -p tsconfig.client.json && node scripts/build-client.mjs` → `lib/client.js` (`window.__ModuleLoader__.load` wrapper).
- `src/client/index.tsx` — the ONE composed client entry: `inject: ['slots','connection']` plus an `apply()` that calls `auto-reload` and `config` in a loop, each in its own `try`/`catch` so one failing surface cannot cost the others their registration.
- `lib/` — gitignored build output. Generated; do not hand-edit, never commit. `lib/client.js` is the browser bundle, `lib/types/client/` for its d.ts (the only `declarationDir` in the build; host declarations land beside their js).
- `scripts/build-client.mjs` — esbuild bundle of `src/client/index.tsx` into the `window.__ModuleLoader__.load` wrapper (react and the DSH platform modules stay external).
- `scripts/vendor-store.mjs` — writes a consumer's embedded store copy (`<dir>/src/host/vendor/store.ts`) as one file with a `sha256` header; also exports `verifyVendored(file, sourceDir?)` for a consumer's drift test.
- `tsconfig.json` — host: `rootDir src/host → lib`, `module nodenext`. **This contract is load-bearing**: a `rootDir`/`include` that does not emit a flat `lib/index.js` bricks the plugin-tree boot before any code runs.
- `tsconfig.client.json` — client: `rootDir src/client → .client-build` (typecheck + d.ts), `jsx react-jsx`, `declarationDir lib/types/client`
- `vitest.config.ts` — `environment: node`; the three client specs opt into jsdom with a `// @vitest-environment jsdom` pragma
- `cordis.patch.yml` — three `- insert:` rows: `maestro-supervisor`, `dsh-maestro-guard`, `maestro-config` (see `## Modules`)
- `systemd/dsh-web-supervisor.service.template` — systemd user unit (`Restart=always`, `Environment=TELEGRAM_*` commented)
- `scripts/install-systemd.sh` — installs unit to `~/.config/systemd/user/`
- `tests/*.test.ts` — vitest suites (one integration suite stays skipped unless `DSH_INTEGRATION=1`)

## Modules

One package, three host rows and one client bundle. The four absorbed repositories keep their history, their `docs/history/<name>.md` changelog and their own tests under `tests/<name>/`.

| Row id | Source | Channel | Notes |
|---|---|---|---|
| `maestro-supervisor` | `src/host/*.ts` | `/dsh-maestro-supervisor-session-health` (loopback-reachable) | `name` is the package root; no Cordis `config:` block |
| `dsh-maestro-guard` | `src/host/guard/` | `/dsh-maestro-guard` | Channel declared by the row only; guard answers through the harness approval prompt, it registers no `rpc.handle` |
| `maestro-config` | `src/host/config/` | `/dsh-maestro-config` | `inject: ['connection','webServer']`, `config: {}` |

**`webServer` lives on the `connection` entry.** On DSH 0.2.x `rpc.handle` resolves `webServer` on the `connection` row's own fiber, so the row-level `inject: [..., 'webServer']` below is not sufficient on its own: `cordis.patch.yml` also carries a top-level `- id: connection` entry with `inject: [webStartup, webServer]` (`inject` replaces the base list, so `webStartup` is repeated). Pinned by `tests/connection-inject.spec.ts`.

**Row names are subpaths.** `dsh-maestro-guard` and `maestro-config` use `name: '@ddtcorex/dsh-maestro-core/lib/<module>/index.js'`, which is why `exports["./lib/*"]` exists in the manifest: with an `exports` map present, a subpath that is not listed does not resolve, and a row whose module cannot be imported is skipped at load time. Two failure arms are silent on a normal boot, so check them deliberately with `dsh --profile web --dump-config` and grep for `name mismatch` and `entry … not found`. A row `name` that names a package which no longer exists fails as `entry … not found` and is skipped at load time, so a rename has to rewrite all three subpath names in the same commit.

### Module: store (`src/host/store/`)

The namespaced settings document at `<DSH_HOME>/dsh-maestro-config/settings.json`, written atomically (temp file + `rename`, mode 600, temp file removed on failure) under a `wx` lock (0600, owner token, 5s acquire timeout, stolen only after 30s, released only by its owner). The settings directory is created 0700; modes apply at creation and existing paths are never chmod-ed. The load cache is keyed on mtime, inode and size. A throwing `onChange` callback is logged with `console.warn` and never breaks a write or other listeners.

- **The store owns no domain knowledge.** It exports `defineDomain`, `definedDomains`, `load`, `get`, `set`, `unset`, `onChange`, `resetForTests` and registers **no** validator at import. A domain owner calls `defineDomain(name, validator)` from its own module — the guard validators live in `src/host/guard/validators.ts` and are imported for their side effect by the guard row. A write to an unregistered domain is accepted as-is, by design.
- `store/legacy.ts` is the flat-key adapter (`DOMAIN_KEY_MAP`, `RUNTIME_KEYS`, `splitLegacyPatch`, `writeLegacyPatch`, `readFlat`). It is a **consumer** view for plugins that still read legacy flat keys; it imports `get`/`set`/`load` from `./index.js` and is vendored together with it.
- **`onChange(cb)` fires for writes made by ANOTHER copy.** Because every plugin embeds its own copy, a listener must also hear a write that went through a different instance (or another process). While at least one listener exists the copy watches the file (`fs.watch`, debounced 50ms) and polls every 2s as a backstop; `checkExternal()` compares a JSON fingerprint per domain and fires once per changed or removed domain. `set()`/`unset()` refresh the fingerprint **before** firing their callbacks, so a local write never fires twice. The disposer is idempotent and the last one stops the watcher.
- The watcher resolves `DSH_HOME` when it starts. A store pinned to an explicit `dshHome` opts out of notification and never fires.
- `resetForTests()` stops the watcher and drops listeners.
- The store's thrown messages still carry the `config-lib:` prefix. That is the name of a retired package, kept on purpose: consumers match on the text, and renaming a prefix that shipped is a breaking change, not a cleanup.

### Module: config (`src/host/config/`)

`maestroConfig` over the store, and the `Maestro` settings card client section (`id: maestro`, `order: 26`, tabs Guard and Supervisor). It calls only `/dsh-maestro-config`. The `/dsh-maestro-config` channel serves ONLY the domains `guard`, `guardBlacklist` and `supervisor` (`RPC_DOMAINS`) on all four endpoints, `list` included; other domains hold other plugins' secrets and are refused. Do not widen the list without an owner-side review. The tunnel, GitLab, review and notifier tabs moved to their owning plugins; the card helpers that had no owner left in core (PIN TTL presets, GitLab webhook secret) are parked in the workspace at `docs/plans/2026-10-05-cross-repo-regroup-wave-1-ports/` for the wave-2 port.

### Module: guard (`src/host/guard/`)

Rule classification, the approval gate and its journal. It answers through the DSH approval prompt, not through an RPC handler, so `channel: /dsh-maestro-guard` is declared by the row alone. `validators.ts` registers the `guard` and `guardBlacklist` domains with the store at module load — that import is the registration, so removing it silently disables validation for the whole package.

### Vendoring the store into another package

```bash
node scripts/vendor-store.mjs <consumer-package-dir>   # writes src/host/vendor/store.ts
```

The consumer's import becomes `./vendor/store.js` and its dependency on a published settings library goes away. A drift test calls `verifyVendored(file, <core>/src/host/store)`: the header hash catches a hand edit, the source comparison catches a copy generated from an older core store.

## Configuration

The standalone daemon reads `intervalMs`, `downThreshold`, `degradedThreshold` and `bootGraceMs` from `~/.dsh/.supervisor/config.json`. The Settings card can write the first two through `/dsh-maestro-config`. Session resume keys are no longer read here: interrupted sessions are resumed by `@deepseek-ai/dsh-session-auto-resume` in the `web` profile, and a settings file that still carries the old keys loads without a boot error.

`notifier` uses `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` from the environment or the systemd unit. The import is loose and never blocks a restart.

## Setup

### 1. Build

```sh
pnpm --dir packages/dsh-maestro-core install
pnpm --dir packages/dsh-maestro-core build   # tsc host + tsc client + node scripts/build-client.mjs → lib/ + lib/client.js
pnpm --dir packages/dsh-maestro-core verify  # tsc --noEmit host + client
pnpm --dir packages/dsh-maestro-core test    # vitest run
test -f packages/dsh-maestro-core/lib/index.js
test -f packages/dsh-maestro-core/lib/client.js
```

`pnpm build` is required after any `src/` change; `lib/` is gitignored, so rebuild locally after pull and before restart.

### 2. Add to DSH Web profile (host + client)

```sh
# from any shell (profile is at ~/.dsh/profiles/web)
# the package declares dsh.client automatically — no extra flag needed
dsh plugin --profile web add @ddtcorex/dsh-maestro-core
# or manually: edit ~/.dsh/profiles/web/package.json
# "@ddtcorex/dsh-maestro-core": "link:<workspace-root>/packages/dsh-maestro-core"
# then:
pnpm --dir ~/.dsh/profiles/web install
```

Verify the link:

```sh
ls -l ~/.dsh/profiles/web/node_modules/@ddtcorex/dsh-maestro-core  # → .../packages/dsh-maestro-core
cat ~/.dsh/profiles/web/node_modules/@ddtcorex/dsh-maestro-core/package.json | grep -A2 '"version"'

# Client bundle: the built artifact, then the bytes the host actually serves.
grep -o 'window.location.reload' ~/.dsh/profiles/web/node_modules/@ddtcorex/dsh-maestro-core/lib/client.js | wc -l  # 2
TOK=$(grep -o 'token=[A-Za-z0-9_-]*' ~/.dsh/dsh-web.log | tail -1 | cut -d= -f2)
JAR=$(mktemp); curl -s -c "$JAR" -o /dev/null "http://127.0.0.1:3082/?token=$TOK"
URL=$(curl -s -b "$JAR" "http://127.0.0.1:3082/" | grep -oE '"@ddtcorex/dsh-maestro-core","url":"[^"]+"' | head -1 | sed -E 's/.*"url":"([^"]+)".*/\1/')
curl -s -b "$JAR" "http://127.0.0.1:3082/$URL" | grep -o 'window.location.reload' | wc -l  # 2
rm -f "$JAR"
```

**Never curl `/plugins/<package>/client.js`.** The host serves every client bundle through ONE combined URL, `plugins/??<package>/client.js&rev=<hash>`, listed in the root HTML boot payload; the per-package path answers `404` and reads as "the bundle is missing" when it is not (measured on DSH 0.2.2-rc.2, 2026-11-12). Resolve the URL from the payload as above, and count with `grep -o | wc -l` rather than `grep -c`, because the minified bundle is one line.

**Critical pre-flight (AGENTS.md Conventions):** before adding to a live profile's `bundles`, `pnpm build` must succeed **and** a dry-boot on an ephemeral port with isolated `DSH_HOME` must pass. `$DSH_BIN` is the installed `@deepseek-ai/dsh` bin (the systemd templates set `~/.local/share/dsh/current/bin/dsh`):

```sh
DSH_HOME=$(mktemp -d) "$DSH_BIN" web --port 0 &  # or --port <ephemeral>
# wait for "dsh web: http://127.0.0.1:<port>" and curl 200, then kill
# This catches load-time failures (missing lib/index.js, stale build, bad cordis.patch.yml) that no in-code try/catch can catch.
# See dsh-safe-restart skill for the guarded helper: skills/dsh-safe-restart/scripts/restart-dsh-web.sh
```

This exact failure class caused `dsh web` outages on 2026-08-27 (missing `lib/index.js`, stale `link:`). See `<workspace-root>/docs/specs/2026-09-13-supervisor-restart-resilience-design.md`.

### 3. Systemd daemon (optional, for crash detection outside the tree)

```sh
bash packages/dsh-maestro-core/scripts/install-systemd.sh
systemctl --user daemon-reload
systemctl --user enable --now dsh-web-supervisor
systemctl --user status dsh-web-supervisor
journalctl --user -u dsh-web-supervisor -f
```

The template leaves `Environment=TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` commented — uncomment via `systemctl --user edit dsh-web-supervisor` if you want Telegram, otherwise it logs only.

To run without systemd (foreground, for debugging):

```sh
node packages/dsh-maestro-core/lib/index.js daemon   # poll every 3s
node packages/dsh-maestro-core/lib/index.js status
node packages/dsh-maestro-core/lib/index.js boot-guard acquire|release --pid <pid>   # used by the safe-restart script
```

### 4. Verify after install

```sh
# 1. DSH Web is up (the PWA manifest answers through the proxy without a PIN)
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3080/manifest.webmanifest  # 200; a cookie-less GET / mints a device credential
ss -tlnp | grep 3080  # MainThread pid

# 2. The session-health scan runs (the safe-restart pre-flight prints it)
skills/dsh-safe-restart/scripts/restart-dsh-web.sh --confirm   # ... [session-health] fixed=0 quarantined=0 remaining=0
```

The channels are connection RPC: the client reaches them over the DSH WebSocket, so a plain
HTTP `POST` to a channel path is no probe (`401` on `:3080`, `404` on `:3082`). Prove the host
layer through the pre-flight line above, or by calling a maestro tool in a session.

## Development

Run from the repository root (or `packages/dsh-maestro-core`):

```sh
pnpm verify   # tsc --noEmit host + client
pnpm test     # vitest run
pnpm build    # tsc host + tsc client + node scripts/build-client.mjs → lib/ + lib/client.js
```

Client: `src/client/index.tsx` is the browser half (auto-reload + settings card), typechecked via `tsconfig.client.json` (`rootDir src/client → .client-build`, d.ts to `lib/types/client/`) then esbuild-bundled by `scripts/build-client.mjs` into `lib/client.js` (`window.__ModuleLoader__.load` wrapper). Host: `src/host/*` → `lib/*.js` (flat, `rootDir src/host`).

`pnpm build` is required after any source change; `lib/` and `lib/client.js` are gitignored, so rebuild locally after pull and before restart. `test -f lib/index.js && test -f lib/client.js` after build.

CLI:

```sh
node lib/index.js --help
node lib/index.js status
node lib/index.js daemon   # poll every 3s, debounce 60s
DSH_INTEGRATION=1 pnpm test -- tests/integration.test.ts  # needs real DSH web
```

## Git workflow

- Default branch `master`. No direct commits to `master` — use `feat/<topic>` / `fix/<topic>` and a PR against `ddtcorex/dsh-maestro-core`.
- Conventional commits, imperative mood (`feat:`, `fix:`, `docs:`, `chore:`). Scope without `dsh-maestro-` prefix (e.g. `fix(supervisor):`).
- One TDD task = one commit; never commit while `pnpm verify` is red.
- When the base moves, rebase the feature branch onto `origin/master`.
- `lib/` is gitignored — rebuild locally after pull and before restart, never commit build output.
- **Always request approval before merge or release:** never merge a PR/MR or publish a release (`git tag`/`pnpm publish`/`gh release`) without an explicit human `APPROVED` — request review (`gh pr ready` / `gh pr request-review` / ask in chat) and wait for `APPROVED`.

## Conventions

- **Deterministic, no LLM** — supervisor never calls a model; decisions are rule-based (`http !=200` → down, log pattern → error). Debug auto-fix (Phase 3) is rule-based (`autoFixKnownPatterns` + dry-boot transient check) and is spawned on-demand on a crash report (max 3 attempts).
- **Daemon stays outside the tree** — the daemon (`bin.ts`/`supervisor.ts`/`health-poller.ts`/`restart-web.ts`, run via systemd) never adds a Cordis row or `cordis.patch.yml`; it must survive tree crashes. PID/port resolution via `ss -tlnp` + `resolve_tree()` like `dsh-safe-restart`.
- **The host and client plugins (`plugin.ts`/`index.ts` + `client/auto-reload.ts`) are the one deliberate exception**: they run in-tree because they need `connection` (host) and `window`/`fetch`/`WebSocket` (client) context the daemon cannot reach. This is permitted only under two non-negotiable conditions:
  1. **`apply()` must never throw synchronously or let a rejected promise escape.** Every failure, expected or not, is logged and degraded rather than crashing the host. `tests/plugin.test.ts` pins that contract for a throwing RPC registration and a missing service.
  2. **Before this package is ever added to a live profile's `bundles`** (e.g. `~/.dsh/profiles/web/package.json`), `pnpm build` must succeed AND a dry-boot on an ephemeral port with an isolated `DSH_HOME` must pass, per the `dsh-safe-restart` skill. This is not optional guidance — it is the only defense against a *load-time* failure (a missing `lib/index.js`, a stale build), which no amount of in-code `try`/`catch` can catch. This exact failure class caused repeated `dsh web` outages on 2026-08-27 (see the workspace's `<workspace-root>/docs/reports/2026-08-27-dsh-web-outage-postmortem.md`).
- **Injectable deps for testability**: `pollHealth`, `writeReport`, `restartWeb` and `notify` are constructor-injected; tests mock them and the real daemon wires to `health-poller`/`report`/`restart-web`.
- **Debounce + restarting guard** — at most 1 restart per 60s, single `restarting` flag, `flock` on `~/.dsh/.supervisor/lock` for cross-process safety.
- **Never block on notifier** — Telegram failures are swallowed and retried. Daemon never blocks restart on `notify`.
- **Client auto-reload is hybrid:** client polling (`HEAD /` 1s on `offline`/`WebSocket close`) is primary (works when host is down); host `pollHealth` + `notify` after `restartWeb` is secondary. Together they cover manual, supervisor, and systemd restarts without `F5`.
- **Preset repair stays a manual tool.** `maestro_repair_session_preset` re-links a live agent whose preset tools were lost. The authoritative answer is `agentPresets.composedPreset(agent.ctx)`, never a tool count (see `## Known Issues`). Upstream resume owns activation; this package does not.

## Dependency patterns

### Supervisor → Notifier (1-way, loose by default, hard optional)

- **Loose (recommended):** No `package.json` dependency. `notifier.ts` tries `import('@ddtcorex/dsh-maestro-notifier')` dynamically, then `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` env, then falls back to `console.log`. `systemd` template leaves `Environment=TELEGRAM_*` commented — uncomment if you want Telegram, otherwise daemon logs only and never blocks restart. This keeps supervisor runnable when notifier is not installed.
- **Hard (workspace):** Add to `package.json` `"dependencies": {"@ddtcorex/dsh-maestro-notifier": "workspace:^0.1.0"}` and to `pnpm-workspace.yaml` `packages: [".", "../dsh-maestro-notifier"]` + `allowBuilds.esbuild: true`. Then `pnpm install` resolves the link and `defaultSend` hits the hard import on every call. Use only if you want a guaranteed Telegram path and accept the coupled publish order (notifier must be published before supervisor).

### Two Cordis plugins that need each other (A ↔ B)

Never `A inject: ['B']` and `B inject: ['A']` — Cordis will deadlock. Pick one:

1. **Extract shared lib C** (like this package's own store): `C` provides `serviceC`, both `A` and `B` do `inject: ['serviceC']`, `C` injects nobody. When `C` is a package, put it in `pnpm-workspace.yaml` `packages: ["../dsh-maestro-C"]` for both. When `A` and `B` ship in one package, `C` is just a module they both import — which is what the store now does, and it costs no dependency at all. This is the cleanest for true mutual data shared by two rows.
2. **One-way + events:** `A` provides `serviceA`, `B` does `inject: ['serviceA']` and `ctx.emit('b:done', payload)`; `A` listens with `ctx.on('b:done', ...)`. No reverse inject, so no cycle.
3. **Isolate + RPC:** If they must stay separate, use `isolate` realms and a `/dsh-maestro-A` RPC channel instead of direct `inject`.

### Client bundling

Host `tsc` outputs `lib/*.js` (flat, `rootDir src/host`). Client `tsc` outputs `.client-build/*.js` (CommonJS) for the typecheck and the d.ts in `lib/types/client/`, then `scripts/build-client.mjs` esbuild-bundles the ONE entry `src/client/index.tsx` into `lib/client.js` (`window.__ModuleLoader__.load` wrapper). `package.json` `dsh.client` declares `platform: web` + `inject: ["@deepseek-ai/dsh-client-connection", "@deepseek-ai/dsh-client-ui-slots"]` and `exports["./client"]` points to `lib/client.js`. The `ClientModuleRegistry` (`@deepseek-ai/dsh-client-modules`) registers `lib/client.js` as a client module and the host serves it through one combined URL per boot, `plugins/??<package>/client.js&rev=<hash>`, listed in the root HTML boot payload; the per-package path `/plugins/<package>/client.js` is not served. `pnpm build` must run both steps; `lib/client.js` is gitignored, so rebuild locally after pull and before restart.

## Validation

- `pnpm verify` + `pnpm test` green before any success claim (a suite needing `DSH_INTEGRATION=1` stays skipped by default). `test -f lib/index.js && test -f lib/client.js` after build.
- For daemon changes, manual ephemeral check: `DSH_HOME=$(mktemp -d) "$DSH_BIN" web --port 0` + corrupt `settings.json` → assert report + restart within 10s.
- For plugin changes, live check the session-health scan (the safe-restart pre-flight line `[session-health] ...`) and confirm the repair tool registers in a session; the channel is connection RPC, so an HTTP `POST` to it proves nothing. For the client bundle, run the artifact + served-bytes check from Setup ("Verify the link"), which resolves the combined `plugins/??` URL from the boot payload: the marker counts 2 on both the built file and the served bytes, and after `kill` + restart, `fetch HEAD /` polling reloads the page without `F5`.
- `"$DSH_BIN" web --port 0` dry-boot must pass before adding to a live profile (see Conventions).

## Troubleshooting

| Symptom | Cause | Fix |
|---------|-------|-----|
| `dsh: plugin tree failed to load: Cannot find package '.../dsh-maestro-core/index.js'` | `pnpm build` not run or `lib/` stale, `link:` specifier left in lockfile | `pnpm --dir packages/dsh-maestro-core build && pnpm --dir ~/.dsh/profiles/web install` then `DSH_HOME=$(mktemp -d) "$DSH_BIN" web --port 0` dry-boot |
| `ERR_MODULE_NOT_FOUND` / `assertChannel` / `client-modules: ... declares dsh.client but exports no "./client" bundle` | Missing `lib/client.js` or `exports["./client"]` | `pnpm build` (host + client + `node scripts/build-client.mjs`), check `package.json` `exports` and `dsh.client`, `test -f lib/client.js` |
| `EADDRINUSE` on a dry-boot ephemeral port | Another process holds the ephemeral port (or a stale dry-boot orphan) | Run `dsh_web_gc` (preview, then `confirm:true`) to reap verified dry-boot orphans; for a live-tree collision pick another port. Never hardcode a PID, and never `pkill -f "dsh web"` (matches the invoking shell itself). |
| `session artifact ... uses .jsonl but backend is zstd` | Manually created `session.jsonl` while backend is `zstd` | Use `zstd -c plain.jsonl > session.jsonl.zstd` or use `JsonlSessionPersistence` API (`create`/`append`) which writes header + `compressZstdFrame`. Never hand-write `session.jsonl` when `compression: zstd`. |
| `corrupt Zstandard session log: first frame is not exactly one header line` | Hand-written zstd without `type: session` header (`version`, `id`, `createdAt`, `delegationDepth`) | Use `toHeaderLine` + `compressZstdFrame(header)` + `compressZstdFrame(body)` as in `encodeMaterialization`, or copy a real header via `zstd -d -c real.zstd \| head -n 1`. |
| Page does not reload after `dsh web` restart | Client `lib/client.js` not served (missing `exports` or not built) or browser cache | Run the artifact + served-bytes check from Setup ("Verify the link"), which resolves the combined `plugins/??` URL from the boot payload; do not expect `/plugins/<package>/client.js` to answer, it 404s on current DSH. Then hard refresh `Ctrl+Shift+R` and check `window.__ModuleLoader__` in devtools console. Client polls `HEAD /` 1s on `offline`/`WebSocket close` — it needs `dsh.client` to be loaded. |
| Daemon `reports` not written | `flock` on `~/.dsh/.supervisor/lock` failed | Check `cat ~/.dsh/.supervisor/supervisor.log`, `ls -l ~/.dsh/.supervisor/lock`. Daemon never blocks on notifier. |

## Known Issues

- **A tool count is not a composition oracle.** Do not decide "this agent is
  healthy" from `tools.schemas(...)` read out of band: measured 2026-09-14, a
  plugin-side read returned the 76-tool deployment-global view even for a
  perfectly healthy session, while the harness's own Tool inspect provider
  (`ctx.tools.schemas(context.agent)`) resolved the same agent to its full set.
  The authoritative question is `agentPresets.composedPreset(agent.ctx)`,
  exposed as `composedPresetId()` in `preset.ts` and used by the manual repair tool.
- **Session log names are generation-numbered, never enumerate them.** The harness writes the log as `session.jsonl[.zstd]` (generation 0) or `session.v<N>.jsonl[.zstd]`, chosen by `generationLogFilename(version, compression)` with an unbounded `N`. A literal list of names goes blind the moment the harness bumps the generation. `resolveSessionLogPath()` in `src/host/session-log-file.ts` parses the generation and picks the newest; `session-health.ts` and `preset.ts` resolve through it. When adding a caller, resolve, do not list.
- **Manual `session.jsonl` vs `zstd`:** Hand-writing `session.jsonl` when the backend is `zstd` crashes the entire `dsh web` at `workspace` init (`encodingMismatch`). Always use the backend's `zstd` path and header (`type: session`) or the `dsh` CLI to create sessions. The workspace `listArtifacts` checks every project dir for opposite-encoding files on every boot — one stray file blocks all of `dsh web`.
- **Port map:** `:3080` is the LAN proxy (PIN login), `:3081` the public proxy, `:3082` the raw `dsh web` webserver; `:3000` is unbound. Inspect owners with `ss -tlnp`, and never kill the process serving a live session. `pkill -f "dsh web"` matches the invoking shell itself, so never use it.
- **Client `lib/client.js` must be `window.__ModuleLoader__.load`:** Plain `export function apply` from `tsc` is not enough; `scripts/build-client.mjs` wraps `.client-build` into the loader shape. If you add a new client file, add it under `src/client/` and ensure `tsconfig.client.json` includes it, then `pnpm build` (which runs the wrapper).

## See Also

- Spec: `<workspace-root>/docs/specs/2026-09-13-supervisor-restart-resilience-design.md` (Maestro Harness workspace)
- Skill: `skills/dsh-safe-restart/` (guarded `restart-dsh-web.sh` with `dry_boot_and_verify()` and `--auto`, ephemeral `DSH_HOME`, `ss -tlnp` pid resolution)
- Client bundling: `dsh-maestro-mobile` (`scripts/build-client.mjs` pattern, `window.__ModuleLoader__.load`)

- **Auto merge exception:** a merge may proceed without a per merge approval only when the verification loop CLI's `decide` returned `merge` for the current HEAD, with effective mode full, an owner grant for the diff's change class in this repo, every floor passed and real CI green. Tags, publishes and releases stay human approved. A merge that deploys to production may proceed only under the same `decide` verdict, effective mode full, owner grant for the diff's change class, every floor passed and real CI green. Every auto merge is recorded in the loop's review queue.
