import { assert, test } from 'orca/testing'
import { DEFAULT_SYNC, type WorkspaceRow } from './protocol'
import { normalizeSync, planAutoSync, planTidy, planUndo, warningsOf } from './sync'

const on = { ...DEFAULT_SYNC, enabled: true }

function row(key: string, column: WorkspaceRow['column'], boardStatus: string | null = 'in-progress', hostKey = 'local'): WorkspaceRow {
  return { key: `${hostKey}|${key}`, hostKey, project: 'proj', workspace: key, branch: key, boardStatus, column, lastActiveAt: 0 }
}

test('the first sighting after switching on is a baseline: nothing is written', () => {
  const { writes, state } = planAutoSync('local', [row('a', 'done')], {}, on)
  assert.deepEqual(writes, [])
  assert.deepEqual(state, { 'local|a': { bucket: 'done' } })
})

test('all agents done moves the workspace to in-review; a new active agent moves it back', () => {
  const done = planAutoSync('local', [row('a', 'done')], { 'local|a': { bucket: 'active' } }, on)
  assert.deepEqual(done.writes.map((w) => [w.workspaceKey, w.from, w.to]), [['local|a', 'in-progress', 'in-review']])
  const back = planAutoSync('local', [row('a', 'running', 'in-review')], done.state, on)
  assert.deepEqual(back.writes.map((w) => w.to), ['in-progress'])
})

test('needs, running and stale are one bucket: moving between them writes nothing', () => {
  const { writes } = planAutoSync('local', [row('a', 'needs')], { 'local|a': { bucket: 'active' } }, on)
  assert.deepEqual(writes, [])
})

test('a manual move stays until the agents change bucket again', () => {
  // The user put it in "todo" by hand; agents are still running: no write.
  const still = planAutoSync('local', [row('a', 'running', 'todo')], { 'local|a': { bucket: 'active' } }, on)
  assert.deepEqual(still.writes, [])
})

test('completed is never touched, and nothing is written when the board already matches', () => {
  const s = { 'local|a': { bucket: 'active' as const }, 'local|b': { bucket: 'active' as const } }
  const { writes } = planAutoSync('local', [row('a', 'done', 'completed'), row('b', 'done', 'in-review')], s, on)
  assert.deepEqual(writes, [])
})

test('the sync is off by default and per host', () => {
  assert.equal(DEFAULT_SYNC.enabled, false)
  const s = { 'm1|a': { bucket: 'active' as const } }
  assert.deepEqual(planAutoSync('m1', [row('a', 'done', 'in-progress', 'm1')], s, DEFAULT_SYNC).writes, [])
  assert.deepEqual(planAutoSync('m1', [row('a', 'done', 'in-progress', 'm1')], s, { ...on, hosts: { m1: false } }).writes, [])
  assert.equal(planAutoSync('m1', [row('a', 'done', 'in-progress', 'm1')], s, on).writes.length, 1)
})

test('onlyWorkspaces limits writes to the test workspace', () => {
  const s = { 'local|a': { bucket: 'active' as const }, 'local|t': { bucket: 'active' as const } }
  const { writes, state } = planAutoSync('local', [row('a', 'done'), row('t', 'done')], s, { ...on, onlyWorkspaces: ['local|t'] })
  assert.deepEqual(writes.map((w) => w.workspaceKey), ['local|t'])
  assert.equal(state['local|a'].bucket, 'done')
})

test('workspaces without agents are left alone', () => {
  const { writes, state } = planAutoSync('local', [row('a', null)], { 'local|a': { bucket: 'active' } }, on)
  assert.deepEqual(writes, [])
  assert.deepEqual(state, { 'local|a': { bucket: 'active' } })
})

test('tidy previews only mismatches and skips completed', () => {
  const rows = [row('a', 'done'), row('b', 'running'), row('c', 'done', 'completed'), row('d', 'done', 'in-review'), row('e', null)]
  assert.deepEqual(planTidy(rows, DEFAULT_SYNC).map((c) => [c.workspace, c.to]), [['a', 'in-review']])
})

test('undo restores only what still shows the value the batch wrote', () => {
  const entries = [
    { workspaceKey: 'local|a', from: 'in-progress', to: 'in-review', ok: true },
    { workspaceKey: 'local|b', from: 'in-progress', to: 'in-review', ok: true },
    { workspaceKey: 'local|c', from: 'in-progress', to: 'in-review', ok: false }
  ]
  const rows = [row('a', 'done', 'in-review'), row('b', 'done', 'completed'), row('c', 'done', 'in-progress')]
  const { restore, skipped } = planUndo(entries, rows)
  assert.deepEqual(restore, [{ workspaceKey: 'local|a', from: 'in-review', to: 'in-progress' }])
  assert.equal(skipped, 2)
})

test('warnings and config normalising', () => {
  assert.deepEqual(warningsOf({ warnings: ['unknown status'] }), ['unknown status'])
  assert.deepEqual(warningsOf({ warnings: [{ message: 'x' }] }), ['x'])
  assert.deepEqual(warningsOf({}), [])
  const n = normalizeSync({ enabled: 'yes', activeStatus: '--bad', doneStatus: 'review', hosts: { a: false, b: 'x' } }, DEFAULT_SYNC)
  assert.equal(n.enabled, false)
  assert.equal(n.activeStatus, 'in-progress')
  assert.equal(n.doneStatus, 'review')
  assert.deepEqual(n.hosts, { a: false })
})
