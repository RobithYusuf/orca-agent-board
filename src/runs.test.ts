import { assert, test } from 'orca/testing'
import { readHost } from './model'
import { linkHost, parseRuns, parseWorkers } from './runs'
import { agent, NOW, ps, worktree } from './testing/fixtures'

function host(agents: Record<string, unknown>[]) {
  return readHost('local', ps([worktree({ id: 'w1', agents })]), NOW)
}

test('parentPaneKey links a worker to the agent that started it, across workspaces', () => {
  const read = readHost(
    'local',
    ps([
      worktree({ id: 'coord', agents: [agent({ pane: 'c', state: 'working' })] }),
      worktree({ id: 'feat', agents: [agent({ pane: 'w1', state: 'working', parent: 'c' }), agent({ pane: 'w2', state: 'done', parent: 'c' })] })
    ]),
    NOW
  )
  const { cards } = linkHost('local', read.cards, read.terminals, null)
  assert.deepEqual(cards.map((c) => [c.key, c.parentKey, c.subagents]), [
    ['local|c', null, 2],
    ['local|w1', 'local|c', 0],
    ['local|w2', 'local|c', 0]
  ])
})

test('without parentPaneKey, the run that dispatched a worker gives its coordinator as parent', () => {
  const read = host([agent({ pane: 'c', state: 'working' }), agent({ pane: 'w', state: 'working' }), agent({ pane: 'x', state: 'done' })])
  const orchestration = {
    runs: parseRuns({ runs: [{ id: 'run_1', objective: 'Bangun fitur', coordinator_handle: 'term_c' }] }),
    workers: parseWorkers({ workers: [{ runId: 'run_1', agentTerminalHandle: 'term_w' }] })
  }
  const { cards, runs } = linkHost('local', read.cards, read.terminals, orchestration)
  const by = new Map(cards.map((c) => [c.key, c]))
  assert.equal(by.get('local|w')!.parentKey, 'local|c')
  assert.equal(by.get('local|w')!.runKey, 'local|run_1')
  assert.equal(by.get('local|c')!.runKey, 'local|run_1', 'the coordinator joins its run')
  assert.equal(by.get('local|x')!.parentKey, null)
  assert.equal(by.get('local|x')!.runKey, null)
  assert.deepEqual(runs, [{ key: 'local|run_1', hostKey: 'local', title: 'Bangun fitur' }])
})

test('parentPaneKey wins over the run; a coordinator whose handle changed still joins via its workers', () => {
  const read = host([
    agent({ pane: 'c', state: 'working' }),
    agent({ pane: 'other', state: 'working' }),
    agent({ pane: 'w', state: 'working', parent: 'c' })
  ])
  const orchestration = {
    // The run still names the coordinator's old terminal.
    runs: [{ id: 'run_1', objective: 'Run', coordinator: 'term_old' }],
    workers: [{ runId: 'run_1', terminal: 'term_w' }]
  }
  const { cards } = linkHost('local', read.cards, read.terminals, orchestration)
  const by = new Map(cards.map((c) => [c.key, c]))
  assert.equal(by.get('local|w')!.parentKey, 'local|c')
  assert.equal(by.get('local|c')!.runKey, 'local|run_1')
})

test('a loop of parents is cut so every agent stays on the tree', () => {
  const read = host([agent({ pane: 'a', state: 'working', parent: 'b' }), agent({ pane: 'b', state: 'working', parent: 'a' })])
  const { cards } = linkHost('local', read.cards, read.terminals, null)
  assert.ok(cards.some((c) => c.parentKey === null))
})

test('odd orchestration answers are ignored', () => {
  assert.deepEqual(parseRuns(null), [])
  assert.deepEqual(parseRuns({ runs: [null, { objective: 'x' }] }), [])
  assert.deepEqual(parseWorkers({ workers: [{ runId: 'r' }, 4] }), [])
})
