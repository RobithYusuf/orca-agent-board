import { assert, test } from 'orca/testing'
import { BEACON_PREFIX, createBeaconWriter, decodeBeacon, encodeBeacon, latestReading, readerKeys } from './beacon'

const GB = 2 ** 30
const mac = { total: 16 * GB, used: 9 * GB, app: 5 * GB, wired: 2 * GB, compressed: 2 * GB, cached: 4 * GB }

test('a reading survives the log line: CPU to a tenth, RAM in bytes, nothing but numbers', () => {
  const line = encodeBeacon({ t: 1000, cores: 8, cpu: 41.26, mac }, { run: 'abcdef', seq: 3 })
  assert.ok(line.startsWith(BEACON_PREFIX))
  assert.ok(line.length < 300)
  assert.deepEqual(decodeBeacon(line), { t: 1000, cores: 8, cpu: 41.3, mac, source: 'agent-board' })
  assert.deepEqual(decodeBeacon(encodeBeacon({ t: 1000, cores: 8, cpu: null, mac: null }, { run: 'a', seq: 0 })), { t: 1000, cores: 8, cpu: null, mac: null, source: 'agent-board' })
})

test('Fleet Monitor\'s line is read too; anything out of shape is no reading', () => {
  const fleet = `FLEETMON1 ${JSON.stringify({ v: 1, r: 'e6', q: 2, t: 5000, iv: 5000, n: 10, c: 46.1, mt: 64 * GB, mf: 1, mm: { t: 64 * GB, u: 40 * GB, a: 30 * GB, w: 6 * GB, c: 4 * GB, k: 15 * GB, ps: 16384 } })}`
  const reading = decodeBeacon(fleet)
  assert.deepEqual([reading?.source, reading?.cpu, reading?.cores, reading?.mac?.used], ['fleet-monitor', 46.1, 10, 40 * GB])
  assert.equal(decodeBeacon('FLEETPS1 {"v":1}'), null, 'its process lines are not readings')
  assert.equal(decodeBeacon('AGENTBOARD1 {not json'), null)
  assert.equal(decodeBeacon('AGENTBOARD1 {"v":2,"t":1,"n":8,"c":5}'), null, 'another version')
  assert.equal(decodeBeacon('AGENTBOARD1 {"v":1,"t":1,"n":0,"c":5}'), null, 'no cores')
  assert.equal(decodeBeacon(`AGENTBOARD1 ${'x'.repeat(9000)}`), null)
  assert.equal(decodeBeacon(42), null)
  assert.equal(decodeBeacon('AGENTBOARD1 {"v":1,"t":1,"n":8,"c":250}')?.cpu, 100, 'CPU stays within 0 to 100')
  assert.equal(decodeBeacon('AGENTBOARD1 {"v":1,"t":1,"n":8,"c":-4}')?.cpu, 0)
  assert.equal(decodeBeacon('AGENTBOARD1 {"v":1,"t":1,"n":8,"c":5,"mm":{"t":1,"u":1,"a":1,"w":1,"c":1,"k":1}}')?.mac, null, 'a total that small is not a machine')
  const over = decodeBeacon(`AGENTBOARD1 ${JSON.stringify({ v: 1, t: 1, n: 8, c: 5, mm: { t: 8 * GB, u: 99 * GB, a: 1, w: 1, c: 1, k: 1 } })}`)
  assert.equal(over?.mac?.used, 8 * GB, 'no part is larger than the total')
})

test('the newest line counts, judged on the server\'s own clock', () => {
  const line = (t: number, c: number) => ({ ts: t, level: 'info', line: encodeBeacon({ t, cores: 8, cpu: c, mac: null }, { run: 'r', seq: t }) })
  const result = { lines: [line(1000, 10), { line: 'worker started' }, line(6000, 20), { line: 'noise' }] }
  assert.equal(latestReading(result, 8000)?.cpu, 20)
  assert.equal(latestReading(result, 6000 + 15000)?.cpu, 20, 'three intervals old is still current')
  assert.equal(latestReading(result, 6000 + 15001), null, 'older than that is stale: the worker stopped')
  assert.equal(latestReading(result, null), null, 'without the server\'s time nothing is judged current')
  assert.equal(latestReading({ lines: [line(60000, 5)] }, 1000), null, 'a line from far in the server\'s future is not trusted')
  assert.equal(latestReading({ lines: 'no' }, 1000), null)
  assert.equal(latestReading(null, 1000), null)
})

test('which plugins to read on a server: Agent Board first, then Fleet Monitor, only while running', () => {
  const keys = readerKeys({
    plugins: [
      { pluginKey: 'mswdev.fleet-monitor', status: 'running' },
      { pluginKey: 'acme.notes', status: 'running' },
      { pluginKey: 'robithyusuf.agent-board', status: 'running' },
      { pluginKey: 'local.agent-board', status: 'disabled' },
      { pluginKey: '--evil.agent-board', status: 'running' },
      { pluginKey: 7 }
    ]
  })
  assert.deepEqual(keys, ['robithyusuf.agent-board', 'mswdev.fleet-monitor'])
  assert.deepEqual(readerKeys(null), [])
})

test('the writer logs one line a beat and hands its CPU figure to the board', async () => {
  let clock = 1000
  const lines: string[] = []
  let samples = 0
  const writer = createBeaconWriter({ sample: async () => (samples++, 33.3), mac: async () => mac, cores: 8, log: (l) => lines.push(l), now: () => clock, run: 'run1' })
  await writer.beat()
  await writer.beat()
  assert.deepEqual(lines.map((l) => decodeBeacon(l)?.cpu), [33.3, 33.3])
  assert.deepEqual(lines.map((l) => JSON.parse(l.slice(BEACON_PREFIX.length)).q), [0, 1])
  assert.equal(await writer.cpu(), 33.3)
  assert.equal(samples, 2, 'the board reuses the last beat, it does not measure again')
  clock += 60000
  await writer.cpu()
  assert.equal(samples, 3, 'unless the last beat is old')
  const failing = createBeaconWriter({ sample: async () => { throw new Error('no') }, mac: async () => { throw new Error('no') }, cores: 4, log: (l) => lines.push(l), now: () => clock })
  await failing.beat()
  assert.deepEqual(decodeBeacon(lines.at(-1)), { t: clock, cores: 4, cpu: null, mac: null, source: 'agent-board' })
})
