---
name: dsh-safe-restart
description: Use before updating any dsh-maestro-* client bundle or DSH Web asset, before reloading the running dsh web host process, or when a rebuilt plugin's lib/ is newer than the running supervisor daemon; validate first and perform a user-approved host restart through the bundled guarded recipe. In-session agents use the `dsh_web_restart` tool; hand off to a human only if the tool is unavailable.
compatibility: dsh
---

# Safe DSH Web Restart

## Purpose

One `dsh web` process owns the whole Web surface: the webserver on
`127.0.0.1:3082`, authenticated by DSH 0.3.x native remote access (the
Maestro PIN proxies on `:3080` and `:3081` were removed on 2026-12-22; port
3000 is deprecated/unbound). The named cloudflared tunnel points straight at
3082. A host restart drops the live
socket and the in-flight turn, although sessions rehydrate from the
append-only log when the browser reconnects. Treat a restart as disruptive:
validate first and get explicit user consent before a real swap.

## Classify the change before touching the live process

- **Static asset in `apps/web/dist/`** — patch the asset and verify served
  bytes with `curl`; no restart.
- **Client plugin bundle** (client JavaScript, CSS, slots, React) — run that
  package's `build:client`, confirm a bundle marker, then refresh the browser;
  no host restart.
- **Host Node library, `cordis.patch.yml`, or profile plugin composition** —
  validate a candidate and restart only after the user says to do so.

## Required preflight for a host restart

1. Run relevant package tests and build steps, then check the output really
   carries the expected marker.
2. **Assert no bundle is silently skipped.** Editing a profile manifest does NOT
   relink `node_modules`: a `link:` row whose target has moved or been deleted
   leaves a broken symlink, and the boot then drops that plugin with a
   `skipping profile bundle ... cannot resolve profile bundle` line on stderr
   rather than erroring. The user sees a working host missing a toolset, which
   reads as "my tools vanished", not as a failure. Check BOTH arms — the
   workspace's upgrade-preflight grep does not cover this one:

   ```sh
   dsh --profile <p> --dump-config 2>&1 \
     | grep -E "skipping profile bundle|cannot resolve profile bundle|name mismatch|entry .* not found"
   ```

   Expect no output, and confirm every declared bundle appears as a `# == `
   header. A clean upgrade-preflight result alone is NOT evidence here: it
   prints "clean" on exactly the broken state. Run
   `dsh plugin --profile <p> install` after any manifest edit so `node_modules`
   is relinked before the check.
3. Dry-boot the candidate on an ephemeral port with an isolated `DSH_HOME`.
   Keep the live process and its sessions/settings untouched. If the review
   webhook conflicts on a bound port, exclude that provider for the candidate
   or run a no-server composition check instead.
4. Verify HTTP 200 and the new marker on the candidate. Keep the previous working tree available
   until the real swap has passed post-swap checks.
5. Check the **second** long-lived process, not only `dsh web`: the standalone
   `dsh-web-supervisor` daemon also caches this package's `lib/*.js` in RAM at
   start, and it is the process that judges the new boot. A daemon older than
   the newest build still applies the OLD rollback rules — on 2026-09-13 that
   is exactly what rolled `dsh web` back in a loop every ~90s
   (`rollback — degraded: This operation was aborted`) while `:3080` answered
   in 1.4ms. Compare the daemon's start with the newest build:
   `ps -o lstart= -p "$(pgrep -f 'lib/bin.js daemon')"` against
   `stat -c '%y' <package>/lib/*.js`; a build newer than the daemon's start
   means the daemon is **stale** and must be reloaded BEFORE the swap.
   `restart-dsh-web.sh --check-supervisor` reports this and changes nothing.
6. Ask for explicit consent and timing. An explicit “restart now” is consent; silence is
   not.

## Run the bundled helper only after consent

The skill loader provides this directory as the skill resource base. Substitute
that real path for `<skill-resource-base>`; never use a copied, machine-specific
path from documentation.

```bash
# Safe inspection only: resolves the serving tree but changes nothing.
bash <skill-resource-base>/scripts/restart-dsh-web.sh --dry-run
```

Run the `dsh_web_restart` tool instead of executing the helper — the helper is
for external agents and humans. In-session agents must never run it from their
own turn (see "Never do these" below).

A systemd-managed `dsh-web.service` needs no checkout. Without systemd the
helper launches `DSH_BIN` (the packaged `@deepseek-ai/dsh` bin) and only falls
back to `--repo` / `DSH_REPO` for a source launch. `--log` or `DSH_RESTART_LOG` changes
the append-only log destination. The helper refuses a real swap without
`--confirm`, dynamically resolves listeners rather than trusting saved PIDs,
and refuses to launch if ports are still occupied. `--dry-run` never runs
`kill` or `setsid`.

The helper reloads a stale supervisor daemon itself, before it stops `dsh web`,
and aborts the swap (exit 70) when that reload fails — keeping the old process
beats handing a fresh boot to old rollback rules. Both daemon modes are
standalone: no `--repo`, no listeners, no `--confirm`, and they never touch
`dsh web`.

```bash
bash <skill-resource-base>/scripts/restart-dsh-web.sh --check-supervisor   # fresh|stale|absent
bash <skill-resource-base>/scripts/restart-dsh-web.sh --reload-supervisor  # reload only when stale
```

`DSH_SUPERVISOR_RELOAD_WAIT` (seconds, default 15) bounds the wait for systemd
to bring the daemon back. Only systemd owns that relaunch
(`dsh-web-supervisor.service` is `Restart=always`), so a hand-started daemon is
reported and left running, never killed.

## In-session validation without restart

In-session agents have three tools (same row as `dsh_web_restart`) that never
touch the live process:

- `dsh_web_dryboot` (`{ timeoutMs? }`) — boots a copy of the live profile on an
  ephemeral port with an isolated `DSH_HOME` and returns `{ ok, detail }`.
  Prefer this over hand-rolled `cp -r` + spawn: the copy repairs relative
  `link:` symlinks and the child is always killed with the temp home removed.
- `dsh_web_gc` (`{ confirm? }`) — lists orphaned dry-boot processes
  (`DSH_HOME=/tmp/dsh-dryboot-*` + ephemeral listener, never self / live ports
  / real-home processes). Default returns the preview list; `confirm:true`
  SIGKILLs and verifies absence.
- `dsh_web_restart_status` (no params) — reads the calling session's restart
  outcome: `pending` until the daemon swaps, then `ok`/`failed` with
  `oldPid`/`newPid`/`httpStatus`. `dsh_web_restart` itself now returns
  `{ ok, detail, oldPid }` — quote all three when reporting. Its
  `detail` also carries the supervisor-daemon verdict and the real swap budget
  (see "Budget the turn, not the tool call").

Settings-staging rule: the settings store memoizes settings per process, so an
out-of-band settings edit is invisible to the host until restart. Stage ALL
such edits, then restart ONCE. Prefer in-host Settings UI saves — they are
visible immediately with no restart at all.

TLS note for plugin authors: Node/undici reads `NODE_EXTRA_CA_CERTS` from the
birth environment only; assigning it at runtime is silently ignored. The
durable path for a local CA (e.g. a Govard/Caddy dev CA) is a systemd user
drop-in (`~/.config/systemd/user/dsh-web.service.d/*.conf` with
`Environment=NODE_EXTRA_CA_CERTS=<path>`), followed by a daemon reload and a
host restart.

## Budget the turn, not the tool call

`dsh_web_restart` returns in well under a second. The swap does not: measured
2026-10-02, schedule → outcome took **5m04s** — the dry-boot gate, the daemon's
poll for the request, the ~90s SIGTERM stop and the new boot all sit inside
that window. Plan against minutes, and shape the turn so the swap costs one
turn instead of five.

- **Call it as the LAST action of the turn.** The swap kills the calling turn
  mid-flight; a `sleep`/verify tool call issued in the same turn is discarded
  (`tool call interrupted … no result durably recorded`) and has to be re-issued.
  Verify with `dsh_web_restart_status` in the **next** turn.
- **Do not call `dsh_web_dryboot` first when the plugin tree changed.** The
  restart tool runs that gate itself; a separate call just pays for a second
  full boot of every linked plugin.
- **Read the daemon verdict in the tool's own result.** It now classifies the
  supervisor daemon (`fresh` / `stale` / `absent` / `unknown`) at schedule time.
  A `stale` line carries the exact `kill -TERM <daemon pid>` to run **now, in
  this turn, before the swap lands** — systemd brings it back in ~2s. Reloading
  it after the restart is the mistake that costs an extra cycle (2026-10-02:
  build 19:58:19, daemon started 19:18:01, discovered only after the swap).
- **Skip the fixed "sleep 150s and hope" tail.** Poll `dsh_web_restart_status`
  and the listener tree instead; a rollback loop shows up in the daemon's
  outcome and the pid, not in an arbitrary wait.
- **One restart per batch.** Stage every settings/lib change, then restart once.
  The settings store memoizes per process, so N edits need N restarts unless they are
  staged together.

## Post-swap checks

Do not read the top of an old append-only log as liveness evidence. Instead:

1. Confirm exactly one healthy process owns the listener 127.0.0.1:3082 with
   `ss -tlnp` (ports 3080/3081 and 3000 are no longer bound).
2. Confirm the webserver answers on 127.0.0.1:3082:
   `curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3082/manifest.webmanifest`
   returns 200, and a bare `http://127.0.0.1:3082/` returns 401 (the native
   sign-in fence).
3. Check served bytes contain the **new**, unique marker; or make a fresh
   browser/Playwright probe for the changed UI. Shared third-party markers are
   not sufficient proof.
4. If a marker or live behaviour is wrong, restore the previous working tree
   and relaunch with the same guarded process.

## Never do these

- Kill the process from an inline agent shell; the killing action can terminate
  that shell before it relaunches DSH.
- **Never invoke this skill from inside a DSH chat session's agent turn.** The agent itself runs inside `dsh web`; killing `dsh web` from its own turn interrupts that turn (`interrupted` in the append-only log) and the `setsid nohup` relaunch never completes from the killed shell. If you are an agent, run the `dsh_web_restart` tool instead — it performs the swap from the safe side of the tree. Print the exact `setsid nohup ... --confirm` command only when the tool is unavailable, and only for the human to run in their own terminal; do not execute it yourself.
- Restart for a client-only or static change.
- Hard-code a PID or a local developer's workspace path.
- Treat a 200 response alone as proof that a rebuilt plugin was loaded.
- Treat a rebuilt `lib/` as loaded while the supervisor daemon that judges the
  boot still runs the previous one; the two processes load the code separately.
- Sleep, curl or otherwise verify inside the same turn that called
  `dsh_web_restart` — that turn dies at the swap and the check is thrown away.
- Run a separate `dsh_web_dryboot` before `dsh_web_restart`; the restart tool
  already gates on it, and a second boot is pure wall-clock cost.

## Agent handoff (required when you are an agent)

If you are running inside `dsh web` (any `dsh-*` skill, `maestro-*` skill, or subagent), you **must not** execute the helper or the restart yourself:

1. Run all preflight checks (`--dry-run`, `pnpm verify`, marker grep) and report the results.
2. Run the `dsh_web_restart` tool instead of executing the helper — the helper is for external agents and humans.
3. If the tool reports it is unavailable, print the exact detached `setsid nohup ... --confirm` command for the human to run; then wait for explicit human confirmation in a new terminal. The interrupted turn will rehydrate from the log when the browser reconnects — no data is lost.
4. A stale supervisor daemon blocks a correct restart just as much as a stale `lib/`, and in-session you cannot run the helper (`restart-dsh-web` in a command is refused by the self-kill guard, as is any `systemctl`). Compare the daemon start (`ps -o lstart= -p "$(pgrep -f 'lib/bin.js daemon')"` — quote the pid you actually resolved) with `stat -c '%y' <package>/lib/*.js`; when the build is newer, reload with a bare `kill -TERM <daemon pid>` after confirming `/proc/<pid>/cmdline` contains `bin.js daemon`. systemd restarts it in ~2s and `dsh web`, the browser and the session are untouched — never signal the `dsh web` pid for this. If that form is refused, or the daemon does not come back as a new pid, stop and hand the human the exact pid plus the reload command (same handoff as step 3); never fall back to `systemctl` or a broad `pkill`.
