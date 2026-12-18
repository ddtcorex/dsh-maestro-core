import { existsSync, readFileSync, readdirSync, statSync, unlinkSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

/**
 * Post-swap outcome written by the supervisor daemon after acting on a
 * restart request (`~/.dsh/.supervisor/outcomes/<sessionId>.json`, mode 600).
 * Read by `dsh_web_restart_status` so callers learn the new PID + HTTP status
 * without hand-probing `ss`/`curl`.
 */
export interface RestartOutcome {
  state: 'ok' | 'failed'
  oldPid?: number
  newPid?: number
  httpStatus?: number
  swappedAt: number
  error?: string
}

export const OUTCOME_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

export function outcomesDir(): string {
  return join(process.env.DSH_HOME || join(homedir(), '.dsh'), '.supervisor', 'outcomes')
}

export function outcomePath(sessionId: string): string {
  const safe = sessionId.replace(/[^A-Za-z0-9._-]/g, '_')
  return join(outcomesDir(), `${safe}.json`)
}

export function writeRestartOutcome(sessionId: string, outcome: RestartOutcome): void {
  try {
    const dir = outcomesDir()
    mkdirSync(dir, { recursive: true })
    const p = outcomePath(sessionId)
    writeFileSync(p, JSON.stringify(outcome), { encoding: 'utf8', mode: 0o600 })
    const now = Date.now()
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue
      const file = join(dir, name)
      if (file === p) continue
      try {
        if (now - statSync(file).mtimeMs > OUTCOME_RETENTION_MS) unlinkSync(file)
      } catch {}
    }
  } catch {}
}

export function readRestartOutcome(sessionId: string): RestartOutcome | undefined {
  try {
    const p = outcomePath(sessionId)
    if (!existsSync(p)) return undefined
    return JSON.parse(readFileSync(p, 'utf8')) as RestartOutcome
  } catch { return undefined }
}
