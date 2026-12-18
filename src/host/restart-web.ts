import { writePlannedRestart } from './restart-guards.js'
import { serializedSystemdRestart } from './restart-exec.js'
import { withBootLock, type BootLockDeps } from './boot-lock.js'

/** Boot budget: how long a boot may take before its failures are judged. */
export const DEFAULT_BOOT_GRACE_MS = 180_000

export interface RestartWebDeps {
  writeMarker?: (ttlMs?: number) => void
  serializedRestart?: () => Promise<void>
  bootGraceMs?: number
  lock?: BootLockDeps
}

export interface RestartWebResult {
  restarted: boolean
  reason?: string
}

/**
 * The single implementation of a supervised dsh web restart. Single-flight:
 * boot.lock is held from before the marker is written until the port answers,
 * so a racing tick or a second restart skips instead of producing the second
 * systemd start that turned the incident's log tail toxic (2026-09-13).
 */
export async function performSingleBootRestart(deps: RestartWebDeps = {}): Promise<RestartWebResult> {
  const grace = deps.bootGraceMs ?? DEFAULT_BOOT_GRACE_MS
  const outcome = await withBootLock(async () => {
    // Marker first, and inside the lock: every poll during the boot must know a
    // restart is in flight, and the TTL is the boot budget — not 30 s (D5).
    ;(deps.writeMarker ?? writePlannedRestart)(grace)
    await (deps.serializedRestart ?? serializedSystemdRestart)()
  }, deps.lock ?? {})
  if (!outcome.acquired) return { restarted: false, reason: 'another boot already holds boot.lock' }
  return { restarted: true }
}
