import * as fs from 'node:fs'
import * as path from 'node:path'

/**
 * Resolve the Maestro Harness root: env > walk up for the workspace marker >
 * this package's own directory.
 */
export function resolveHarnessRoot(): string {
  if (process.env.MAESTRO_HARNESS_ROOT) return process.env.MAESTRO_HARNESS_ROOT
  try {
    const here = path.dirname(new URL(import.meta.url).pathname)
    let dir = here
    for (let i = 0; i < 8; i++) {
      try {
        if (fs.existsSync(path.join(dir, 'packages', 'dsh-maestro-supervisor', 'package.json'))) return dir
      } catch {}
      const up = path.dirname(dir)
      if (up === dir) break
      dir = up
    }
  } catch {}
  return resolveSupervisorPackageDir()
}

/**
 * Resolve this package's own directory (the one holding its package.json),
 * walking up from this file. Works from `src/host/` and from the built `lib/`,
 * and from an npm install under `node_modules/@ddtcorex/dsh-maestro-supervisor`
 * — so no call site has to assume a workspace layout.
 */
export function resolveSupervisorPackageDir(): string {
  const here = path.dirname(new URL(import.meta.url).pathname)
  let dir = here
  for (let i = 0; i < 6; i++) {
    try {
      const pkg = path.join(dir, 'package.json')
      if (fs.existsSync(pkg) && JSON.parse(fs.readFileSync(pkg, 'utf8')).name === '@ddtcorex/dsh-maestro-supervisor') {
        return dir
      }
    } catch {}
    const up = path.dirname(dir)
    if (up === dir) break
    dir = up
  }
  // Fallback: one level above the dir this module was loaded from — `lib/` in
  // production, `src/host/` from vitest. Only used when the walk above fails.
  return path.resolve(here, '..')
}
