import { assert, test } from 'orca/testing'
import { busyShare, createCpuSampler, type CoreTimes } from './cpu'

const core = (busy: number, idle: number): CoreTimes => ({ user: busy, nice: 0, sys: 0, idle, irq: 0 })

test('CPU busy is the share of every core\'s time spent working between two readings', () => {
  assert.equal(busyShare([core(0, 0), core(0, 0)], [core(30, 70), core(10, 90)]), 20)
  assert.equal(busyShare([core(0, 0)], [core(100, 0)]), 100)
  assert.equal(busyShare([core(5, 5)], [core(5, 5)]), null, 'no time passed')
  assert.equal(busyShare([core(5, 5)], [core(4, 6)]), null, 'counters went back: not comparable')
  assert.equal(busyShare([core(0, 0)], [core(1, 1), core(1, 1)]), null, 'a core more or less: not comparable')
  assert.equal(busyShare([], []), null)
})

test('CPU busy follows each system\'s own counting: Windows holds interrupts in sys, Linux leaves waiting out', () => {
  const zero: CoreTimes = { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 }
  const after: CoreTimes = { user: 20, nice: 0, sys: 20, idle: 60, irq: 10 }
  assert.equal(busyShare([zero], [after], { platform: 'win32' }), 40, 'Windows: irq is inside sys already')
  assert.equal(Math.round(busyShare([zero], [after], { platform: 'darwin' })! * 10) / 10, 45.5, 'elsewhere irq is its own time')
  // A Linux core that worked 10 ms, idled 40 ms and waited for disk the other 50 ms of 100 ms.
  const waited: CoreTimes = { user: 10, nice: 0, sys: 0, idle: 40, irq: 0 }
  assert.equal(busyShare([zero], [waited], { platform: 'linux', elapsedMs: 100 }), 10, 'the time that passed is the total, so waiting is not read as busy')
  assert.equal(busyShare([zero], [waited], { platform: 'linux', elapsedMs: 30 }), 20, 'never less than the times counted')
  assert.equal(busyShare([zero], [waited], { platform: 'linux' }), 20, 'no elapsed time known: the times counted')
  assert.equal(busyShare([zero], [waited], { platform: 'darwin', elapsedMs: 100 }), 20, 'a Mac counts all of a core\'s time itself')
})

test('the sampler compares with its last reading, or takes two a second apart after a pause', async () => {
  let clock = 0
  let busy = 0
  let idle = 0
  const waits: number[] = []
  const sample = createCpuSampler({
    platform: 'darwin',
    read: () => [core(busy, idle)],
    now: () => clock,
    wait: async (ms) => {
      waits.push(ms)
      clock += ms
      busy += 25
      idle += 75
    }
  })
  assert.equal(await sample(), 25, 'first call: two readings one second apart')
  assert.deepEqual(waits, [1000])
  clock += 30000
  busy += 300
  idle += 2700
  assert.equal(await sample(), 10, 'next call: since the last one, no waiting')
  assert.deepEqual(waits, [1000])
  clock += 600000
  assert.equal(await sample(), 25, 'after a long pause: a fresh one-second reading')
  const broken = createCpuSampler({ read: () => { throw new Error('no') }, wait: async () => undefined })
  assert.equal(await broken(), null)
})
