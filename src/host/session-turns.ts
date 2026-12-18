import * as fs from 'node:fs'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { resolveSessionLogPath } from './session-log-file.js'

export const DANGLING_TURN_WINDOW_MS = 5 * 60 * 1000

function readLogText(file: string): string {
  const raw = fs.readFileSync(file)
  return file.endsWith('.zstd') ? zstdDecompressSync(raw).toString('utf8') : raw.toString('utf8')
}

/** Count session logs modified within the window whose last turn/start has no later turn/end. */
export async function countDanglingTurns(root: string, withinMs = DANGLING_TURN_WINDOW_MS, now = Date.now()): Promise<number> {
  let projects: string[]
  try { projects = fs.readdirSync(root) } catch { return 0 }
  let count = 0
  for (const project of projects) {
    const projectDir = join(root, project)
    let sessions: string[]
    try {
      if (!fs.statSync(projectDir).isDirectory()) continue
      sessions = fs.readdirSync(projectDir)
    } catch { continue }
    for (const session of sessions) {
      const dir = join(projectDir, session)
      const file = resolveSessionLogPath(dir)
      if (file === undefined) continue
      try {
        if (now - fs.statSync(file).mtimeMs > withinMs) continue
        const tail = readLogText(file).split('\n').slice(-20).join('\n')
        const lastStart = tail.lastIndexOf('"type":"turn/start"')
        if (lastStart !== -1 && !tail.slice(lastStart).includes('"type":"turn/end"')) count++
      } catch {}
    }
  }
  return count
}
