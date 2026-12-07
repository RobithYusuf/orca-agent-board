// RAM in use on this Mac as Activity Monitor counts it: the figure the Fleet Monitor plugin shows
// for a Mac it runs on (its formula, written again here). From one `vm_stat`:
//   in use       = anonymous pages + wired pages + pages the compressor occupies
//                  + memory no page count accounts for (counted with wired)
//   cached files = file-backed pages + purgeable pages (not in use: the system gives them back)
// Pages are of vm_stat's own size (its header). Orca's own figure is another thing, the kernel's
// memory pressure, and it is all Orca gives for a paired server: this reading exists for this Mac only.
import { execFile } from 'node:child_process'
import { totalmem } from 'node:os'

export interface MacMemory {
  total: number
  /** app + wired + compressed. */
  used: number
  app: number
  wired: number
  compressed: number
  /** Not part of `used`. */
  cached: number
}

interface VmPages {
  pageSize: number
  free: number
  active: number
  inactive: number
  speculative: number
  wired: number
  purgeable: number
  fileBacked: number
  anonymous: number
  compressor: number
}

/** vm_stat's labels, exactly: "Pages stored in compressor" (what was compressed) is another count. */
const LABELS: Record<string, keyof Omit<VmPages, 'pageSize'>> = {
  'Pages free': 'free',
  'Pages active': 'active',
  'Pages inactive': 'inactive',
  'Pages speculative': 'speculative',
  'Pages wired down': 'wired',
  'Pages purgeable': 'purgeable',
  'File-backed pages': 'fileBacked',
  'Anonymous pages': 'anonymous',
  'Pages occupied by compressor': 'compressor'
}
const NEEDED = ['free', 'active', 'inactive', 'speculative', 'wired', 'fileBacked', 'anonymous', 'compressor'] as const
const MAX_OUTPUT = 64 * 1024

/** vm_stat's page counts, or null when the page size or a count the formula needs is missing. */
export function parseVmStat(text: unknown): VmPages | null {
  if (typeof text !== 'string' || text.length > MAX_OUTPUT) return null
  const pageSize = Number(/page size of (\d+) bytes/.exec(text)?.[1])
  // A power of two from 1 KiB to 1 MiB: 16384 on Apple silicon, 4096 on Intel.
  if (!Number.isSafeInteger(pageSize) || pageSize < 1024 || pageSize > 1024 * 1024 || (pageSize & (pageSize - 1)) !== 0) return null
  const found: Partial<Record<keyof Omit<VmPages, 'pageSize'>, number>> = {}
  for (const line of text.split('\n')) {
    // `Pages free:      63161.` or `"Translation faults":   21854409300.`
    const colon = line.indexOf(':')
    if (colon === -1) continue
    const label = line.slice(0, colon).trim().replace(/^"|"$/g, '')
    const digits = /^(\d+)\.?$/.exec(line.slice(colon + 1).trim())?.[1]
    const key = Object.prototype.hasOwnProperty.call(LABELS, label) ? LABELS[label] : undefined
    if (!key || digits === undefined || found[key] !== undefined) continue
    const count = Number(digits)
    if (Number.isSafeInteger(count)) found[key] = count
  }
  if (NEEDED.some((key) => found[key] === undefined)) return null
  return {
    pageSize,
    free: found.free!,
    active: found.active!,
    inactive: found.inactive!,
    speculative: found.speculative!,
    wired: found.wired!,
    purgeable: found.purgeable ?? 0,
    fileBacked: found.fileBacked!,
    anonymous: found.anonymous!,
    compressor: found.compressor!
  }
}

/** The figures for a Mac with `total` bytes of RAM; null when the counts cannot be right for it. */
export function macMemoryOf(pages: VmPages, total: number): MacMemory | null {
  if (!Number.isSafeInteger(total) || total < 2 ** 26) return null
  const size = pages.pageSize
  const counted = (pages.free + pages.active + pages.inactive + pages.speculative + pages.wired + pages.compressor) * size
  // More pages than RAM: a wrong page size, say. Never a guess.
  if (!Number.isFinite(counted) || counted > total * 1.02) return null
  const app = pages.anonymous * size
  const wired = pages.wired * size + Math.max(0, total - counted)
  const compressed = pages.compressor * size
  return {
    total,
    used: Math.min(total, app + wired + compressed),
    app: Math.min(total, app),
    wired: Math.min(total, wired),
    compressed: Math.min(total, compressed),
    cached: Math.min(total, (pages.fileBacked + pages.purgeable) * size)
  }
}

/** Reads this Mac's memory with one `vm_stat`; null on another system or when it cannot be read. */
export function createMacMemoryReader(platform: string = process.platform, total: () => number = totalmem): () => Promise<MacMemory | null> {
  return () =>
    new Promise((resolve) => {
      if (platform !== 'darwin') return resolve(null)
      execFile('/usr/bin/vm_stat', [], { timeout: 2000, maxBuffer: MAX_OUTPUT, env: { LC_ALL: 'C' }, windowsHide: true }, (error, stdout) => {
        const pages = error ? null : parseVmStat(String(stdout))
        resolve(pages ? macMemoryOf(pages, total()) : null)
      })
    })
}
