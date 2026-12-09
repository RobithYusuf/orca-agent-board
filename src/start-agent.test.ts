import { assert, test } from 'orca/testing'
import { createBoard } from './board'
import { launchAgent } from './cli'
import { agent, fakeCli, memoryStore, NOW, ok, ps, worktree } from './testing/fixtures'

function boardWith(cli: ReturnType<typeof fakeCli>) {
  return createBoard({ run: cli, store: memoryStore(), now: () => NOW, localLabel: 'M1 Max', post: () => undefined, statusBar: () => undefined, log: () => undefined })
}

test('an ended session: a new agent of its kind opens in its workspace, with no prompt', async () => {
  const cli = fakeCli({
    environments: [{ id: 'env-pro', name: 'm1-pro', createdAt: 1 }],
    ps: (environment) =>
      ok(
        environment
          ? ps([worktree({ id: 'w9', repo: 'chat', agents: [agent({ pane: 'r', state: 'done', agentType: 'codex', address: null, live: false })] })])
          : ps([worktree({ id: 'w1', agents: [agent({ pane: 'gone', state: 'done', address: null, live: false }), agent({ pane: 'live', state: 'working' })] })])
      )
  })
  const board = boardWith(cli)
  await board.snapshotFor({ watch: true, fresh: true })

  const local = await board.startAgent('local|gone')
  assert.equal(local.ok, true)
  assert.match(local.message ?? '', /^New Claude session opened in .+\.$/)
  const launch = cli.calls.find((c) => c[0] === 'agent' && c[1] === 'launch')
  assert.deepEqual(launch, ['agent', 'launch', '--agent', 'claude', '--worktree', 'identity:wt2:local:w1', '--focus'])
  assert.ok(!launch!.includes('--prompt'), 'nothing is typed into the new session')

  const remote = await board.startAgent('env-pro|r')
  assert.equal(remote.ok, true)
  assert.match(remote.message ?? '', /New Codex session opened in .+ on M1 Pro\./)
  assert.deepEqual(cli.calls.filter((c) => c[1] === 'launch').at(-1)?.slice(-2), ['--environment', 'env-pro'])

  // A session that is still open is opened, not started again.
  const before = cli.calls.length
  const live = await board.startAgent('local|live')
  assert.equal(live.ok, false)
  assert.ok(!cli.calls.slice(before).some((c) => c[1] === 'launch'))
})

test('an ended session: when Orca refuses, its reason is shown', async () => {
  const cli = fakeCli({
    ps: { local: ps([worktree({ id: 'w1', agents: [agent({ pane: 'gone', state: 'done', address: null, live: false })] })]) },
    launch: () => ({ ok: false, result: null, error: { code: 'agent_not_installed', message: 'Claude is not installed on this host.' } })
  })
  const board = boardWith(cli)
  await board.snapshotFor({ watch: true, fresh: true })
  assert.deepEqual(await board.startAgent('local|gone'), { ok: false, message: 'Claude is not installed on this host.' })
})

test('launchAgent refuses odd agent ids and selectors', () => {
  const cli = fakeCli({})
  assert.throws(() => launchAgent(cli, '--prompt', 'identity:x', null))
  assert.throws(() => launchAgent(cli, 'claude', '--prompt', null))
  assert.throws(() => launchAgent(cli, 'claude', 'identity:x\nrm', null))
})
