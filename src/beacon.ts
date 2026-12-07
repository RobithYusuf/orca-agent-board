// A machine's measured CPU and RAM in use, carried to the Mac that shows the board. Orca gives a
// paired server only its memory pressure and load average; where Agent Board (or Fleet Monitor)
// also runs on that server, its worker writes one log line with its own figures every few seconds,
// and this Mac reads it back with `orca plugin logs <key> --environment <id> --json`, the way
// Fleet Monitor does. A line holds numbers only: no names, paths or sessions.
import type { MacMemory } from './mac-memory'

export const BEACON_PREFIX = 'AGENTBOARD1 '
export const FLEET_PREFIX = 'FLEETMON1 '
export const BEACON_INTERVAL_MS = 5000
/** A reading older than this many intervals, on the server's own clock, is stale. */
const STALE_INTERVALS = 3
/** The server's clock and its log may be a little ahead of its diagnostics answer. */
const AHEAD_MS = 10000
const MAX_MEMORY = 2 ** 46
const MAX_LINE = 8192

export interface BeaconSample {
  t: number
  cores: number
  /** Percent of all cores busy, 0–100; null when it could not be measured. */
  cpu: number | null
  mac: MacMemory | null
}

/** One log line for this machine's reading. */
export function encodeBeacon(sample: BeaconSample, meta: { run: string; seq: number }): string {
  const m = sample.mac
  return (
    BEACON_PREFIX +
    JSON.stringify({
      v: 1,
      r: meta.run.slice(0, 16),
      q: meta.seq,
      t: sample.t,
      iv: BEACON_INTERVAL_MS,
      n: sample.cores,
      c: sample.cpu === null ? null : Math.round(sample.cpu * 10) / 10,
      ...(m ? { mm: { t: m.total, u: m.used, a: m.app, w: m.wired, c: m.compressed, k: m.cached } } : {})
    })
  )
}

/** What another machine says about itself. */
export interface RemoteReading {
  t: number
  cores: number
  cpu: number | null
  mac: MacMemory | null
  source: 'agent-board' | 'fleet-monitor'
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** `mm` of either writer: the same keys for total, used, app, wired, compressed and cached. */
function decodeMac(raw: unknown): MacMemory | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const w = raw as Record<string, unknown>
  const total = num(w.t)
  if (total === null || total < 2 ** 26 || total > MAX_MEMORY) return null
  const part = (v: unknown) => {
    const n = num(v)
    return n === null || n < 0 ? null : Math.min(total, n)
  }
  const [used, app, wired, compressed, cached] = [w.u, w.a, w.w, w.c, w.k].map(part)
  if (used === null || app === null || wired === null || compressed === null || cached === null) return null
  return { total, used, app, wired, compressed, cached }
}

/** One log line, if it is a whole reading from Agent Board or Fleet Monitor; else null. */
export function decodeBeacon(line: unknown): RemoteReading | null {
  if (typeof line !== 'string' || line.length > MAX_LINE) return null
  const source = line.startsWith(BEACON_PREFIX) ? 'agent-board' : line.startsWith(FLEET_PREFIX) ? 'fleet-monitor' : null
  if (!source) return null
  let raw: unknown
  try {
    raw = JSON.parse(line.slice(source === 'agent-board' ? BEACON_PREFIX.length : FLEET_PREFIX.length))
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const w = raw as Record<string, unknown>
  const t = num(w.t)
  const cores = num(w.n)
  if (w.v !== 1 || t === null || t <= 0 || cores === null || cores < 1 || cores > 4096) return null
  const cpu = num(w.c)
  return { t, cores: Math.round(cores), cpu: cpu === null ? null : Math.max(0, Math.min(100, cpu)), mac: decodeMac(w.mm), source }
}

/**
 * The newest reading in a `plugin logs` answer, if it is current: judged on the server's own
 * clock (`remoteNow`, from its diagnostics answer), so two Macs whose clocks differ still agree.
 * Orca returns a plugin's lines in the order they were written, so the last one is the newest.
 */
export function latestReading(result: unknown, remoteNow: number | null): RemoteReading | null {
  const lines = (result as { lines?: unknown })?.lines
  if (!Array.isArray(lines)) return null
  for (let i = lines.length - 1; i >= 0 && i >= lines.length - 400; i--) {
    const reading = decodeBeacon((lines[i] as { line?: unknown } | null)?.line)
    if (!reading) continue
    if (remoteNow === null) return null
    const age = remoteNow - reading.t
    return age >= -AHEAD_MS && age <= BEACON_INTERVAL_MS * STALE_INTERVALS ? reading : null
  }
  return null
}

/** Plugin keys worth reading on a server: Agent Board's (any publisher) first, then Fleet Monitor's. */
export function readerKeys(result: unknown): string[] {
  const plugins = (result as { plugins?: unknown })?.plugins
  const keys: string[] = []
  for (const p of Array.isArray(plugins) ? plugins : []) {
    const key = (p as { pluginKey?: unknown })?.pluginKey
    const status = (p as { status?: unknown })?.status
    if (typeof key !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(key) || (status !== undefined && status !== 'running')) continue
    if (/\.agent-board$/.test(key)) keys.unshift(key)
    else if (key === 'mswdev.fleet-monitor') keys.push(key)
  }
  return keys
}

/**
 * Writes this machine's reading to the plugin's log every few seconds, so a paired Mac's board can
 * read it. The CPU figure it measures is also the one the board shows for this Mac.
 */
export function createBeaconWriter(options: {
  sample: () => Promise<number | null>
  mac: () => Promise<MacMemory | null>
  cores: number
  log: (line: string) => void
  now?: () => number
  run?: string
}) {
  const now = options.now ?? Date.now
  const run = options.run ?? Math.floor(Math.random() * 2 ** 32).toString(16)
  let seq = 0
  let last: { at: number; cpu: number | null } | null = null
  let busy = false
  async function beat(): Promise<void> {
    if (busy) return
    busy = true
    try {
      const cpu = await options.sample().catch(() => null)
      const mac = await options.mac().catch(() => null)
      last = { at: now(), cpu }
      options.log(encodeBeacon({ t: now(), cores: options.cores, cpu, mac }, { run, seq: seq++ }))
    } finally {
      busy = false
    }
  }
  return {
    beat,
    /** The last measured CPU while it is recent, else a fresh measurement. */
    cpu: async (): Promise<number | null> => (last && now() - last.at < BEACON_INTERVAL_MS * STALE_INTERVALS ? last.cpu : options.sample())
  }
}
