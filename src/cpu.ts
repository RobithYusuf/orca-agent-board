// CPU busy on this machine, measured as Activity Monitor's total does: from the time every core
// spent busy and idle (os.cpus()). Orca gives no such counts for a paired server, so each machine
// measures its own and tells the others (see beacon.ts); nothing is ever estimated from a load average.
import { cpus } from 'node:os'

export interface CoreTimes {
  user: number
  nice: number
  sys: number
  idle: number
  irq: number
}

/** A reading older than this is not compared with: the share would cover hours, not the last moments. */
const STALE_MS = 120000
/** With no recent reading, two are taken this far apart. */
const QUICK_MS = 1000

/**
 * Percent of all cores busy between two readings, 0–100; null when they cannot be compared.
 *
 * Two rules depend on the system, as Fleet Monitor applies them. On Windows Node's `sys` already
 * holds interrupt time (libuv: kernel time less idle time), so `irq` is not added again. On Linux
 * `os.cpus()` leaves out the time a core waited for disk or lost to a hypervisor, so its times can
 * add up to less than the time that passed (`elapsedMs`); a core's total is never taken as less
 * than that, or a core that mostly waited would read as busy.
 */
export function busyShare(before: readonly CoreTimes[], after: readonly CoreTimes[], options: { platform?: string; elapsedMs?: number | null } = {}): number | null {
  if (before.length === 0 || before.length !== after.length) return null
  const windows = options.platform === 'win32'
  const elapsed = options.platform === 'linux' && typeof options.elapsedMs === 'number' && Number.isFinite(options.elapsedMs) && options.elapsedMs > 0 ? options.elapsedMs : 0
  let busy = 0
  let total = 0
  for (let i = 0; i < after.length; i++) {
    const a = after[i]
    const b = before[i]
    const parts = [a.user - b.user, a.nice - b.nice, a.sys - b.sys, a.irq - b.irq]
    const idle = a.idle - b.idle
    if ([...parts, idle].some((v) => !Number.isFinite(v) || v < 0)) return null
    const working = parts[0] + parts[1] + parts[2] + (windows ? 0 : parts[3])
    busy += working
    total += Math.max(working + idle, elapsed)
  }
  return total > 0 ? Math.max(0, Math.min(100, (busy / total) * 100)) : null
}

/** Each call: CPU busy since the previous call (5 s apart, from the worker's beat), or over one second after a pause. */
export function createCpuSampler(
  options: { read?: () => CoreTimes[]; now?: () => number; wait?: (ms: number) => Promise<void>; platform?: string } = {}
): () => Promise<number | null> {
  const platform = options.platform ?? process.platform
  const read = options.read ?? (() => cpus().map((core) => core.times))
  const now = options.now ?? Date.now
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  let last: { at: number; times: CoreTimes[] } | null = null
  return async () => {
    try {
      let before = last
      if (!before || now() - before.at > STALE_MS) {
        before = { at: now(), times: read() }
        await wait(QUICK_MS)
      }
      const times = read()
      last = { at: now(), times }
      return busyShare(before.times, times, { platform, elapsedMs: last.at - before.at })
    } catch {
      return null
    }
  }
}
