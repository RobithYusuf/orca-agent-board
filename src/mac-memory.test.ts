import { assert, test } from 'orca/testing'
import { macMemoryOf, parseVmStat } from './mac-memory'
import { hostMemory } from './board'
import { parseMemory } from './cli'

// A real reading of a 64 GB Apple silicon Mac, when Fleet Monitor showed 89% (56.8/64 GB).
const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                    63161.
Pages active:                                 929316.
Pages inactive:                               926032.
Pages speculative:                              3051.
Pages throttled:                                   0.
Pages wired down:                             451402.
Pages purgeable:                                4900.
"Translation faults":                    21854409300.
Pages copy-on-write:                      1783535485.
Pages zero filled:                       13664269680.
Pages reactivated:                         210835238.
Pages purged:                               39910902.
File-backed pages:                            400852.
Anonymous pages:                             1457547.
Pages stored in compressor:                  4368541.
Pages occupied by compressor:                1764666.
Decompressions:                             95266860.
Compressions:                              125025761.
Pageins:                                   361151805.
Pageouts:                                    1548061.
Swapins:                                    10306603.
Swapouts:                                   12987130.
`
const GB = 2 ** 30
const TOTAL = 64 * GB

test('RAM in use on a Mac: app + wired + compressed, as Activity Monitor and Fleet Monitor count it', () => {
  const pages = parseVmStat(VM_STAT)!
  assert.equal(pages.pageSize, 16384)
  assert.equal(pages.compressor, 1764666, 'the pages the compressor occupies, not the pages stored in it')
  const memory = macMemoryOf(pages, TOTAL)!
  // counted = free + active + inactive + speculative + wired + compressor; the rest of the RAM goes with wired
  const counted = (63161 + 929316 + 926032 + 3051 + 451402 + 1764666) * 16384
  assert.equal(memory.app, 1457547 * 16384)
  assert.equal(memory.wired, 451402 * 16384 + (TOTAL - counted))
  assert.equal(memory.compressed, 1764666 * 16384)
  assert.equal(memory.used, memory.app + memory.wired + memory.compressed)
  assert.equal(memory.cached, (400852 + 4900) * 16384, 'cached files are apart, never in "used"')
  assert.equal(Math.round((memory.used / TOTAL) * 100), 89)
  assert.equal((memory.used / GB).toFixed(1), '56.9')
})

test('a reading that cannot be right gives nothing, never a guess', () => {
  assert.equal(parseVmStat(null), null)
  assert.equal(parseVmStat('Pages free: 10.'), null, 'no page size')
  assert.equal(parseVmStat(VM_STAT.replace('16384', '5000')), null, 'not a page size')
  assert.equal(parseVmStat(VM_STAT.replace(/^Anonymous pages:.*\n/m, '')), null, 'a count the formula needs is missing')
  assert.equal(parseVmStat(VM_STAT.replace(/^Pages purgeable:.*\n/m, ''))!.purgeable, 0, 'purgeable may be missing')
  const pages = parseVmStat(VM_STAT)!
  assert.equal(macMemoryOf(pages, 8 * GB), null, 'more pages than this much RAM')
  assert.equal(macMemoryOf(pages, 0), null)
  assert.equal(macMemoryOf(pages, Number.NaN), null)
})

test('Orca\'s figure says what it is; this Mac\'s own reading goes beside it only for the same machine', () => {
  const pressure = parseMemory({ host: { totalMemory: TOTAL, usedMemory: 37 * GB, memoryUsagePercent: 54, availableMemorySource: 'memory-pressure' } }).host!
  assert.equal(pressure.kind, 'pressure')
  assert.equal(parseMemory({ host: { totalMemory: TOTAL, usedMemory: GB, availableMemorySource: 'free-memory' } }).host!.kind, 'free')
  assert.equal(parseMemory({ host: { totalMemory: TOTAL, usedMemory: GB, availableMemorySource: 'meminfo' } }).host!.kind, 'used')

  const mac = macMemoryOf(parseVmStat(VM_STAT)!, TOTAL)!
  const both = hostMemory(pressure, mac)
  assert.equal(both.percent, 54, 'Orca\'s figure stays as it is')
  assert.equal(both.inUse?.percent, 89)
  assert.equal(both.inUse?.used, mac.used)
  assert.equal(hostMemory(pressure, null).inUse, undefined)
  assert.equal(hostMemory({ ...pressure, total: 16 * GB }, mac).inUse, undefined, 'a reading of another machine\'s RAM is not shown beside this one')
})
