/**
 * How to start the `dsh` CLI on this host. `DSH_BIN` (the installed package's
 * bin, e.g. `~/.local/share/dsh/current/bin/dsh`) runs through the current
 * node; unset, the `dsh` binary on PATH runs directly.
 */
export interface DshLaunch {
  command: string
  args: string[]
}

export interface DshLaunchDeps {
  env?: Record<string, string | undefined>
  execPath?: string
}

export function resolveDshLaunch(args: string[], deps: DshLaunchDeps = {}): DshLaunch {
  const env = deps.env ?? process.env
  const bin = env.DSH_BIN?.trim()
  if (bin) return { command: deps.execPath ?? process.execPath, args: [bin, ...args] }
  return { command: 'dsh', args }
}

/**
 * Whether a process command line is a `dsh web` boot in either form: the
 * package entry (`lib/bin.js web`) or the installed bin (`.../dsh web`).
 */
export function isDshWebCommand(cmd: string): boolean {
  return /(?:\bbin\.[jt]s|\/dsh)\s+web(?:\s|$)/.test(cmd)
}
