// The worker as Orca runs it: activate(orca) over a mock host, with a fake orca CLI.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { agent, fakeCli, ps, worktree } from './testing/fixtures'

test('answers the panel, marks the status bar and refuses nothing', async () => {
  const cli = fakeCli({
    environments: [{ id: 'env-pro', name: 'm1-pro' }],
    ps: {
      local: ps([worktree({ id: 'w1', agents: [agent({ pane: 'a', state: 'blocked' })] })]),
      'env-pro': ps([])
    },
    waits: { term_a: { source: 'hook', since: Date.now() } }
  })
  main.useCliRunnerForTests(cli)
  const host = mockHost({})
  const worker = await mountWorker(main, { host })
  try {
    const snap = await worker.request('board.snapshot', { watch: true })
    assert.equal(snap.hosts.length, 2)
    assert.equal(snap.cards[0].column, 'needs')
    assert.equal(snap.config.sync.enabled, false)
    const bar = host.callsOf('statusBar.update').at(-1) as { params?: { text?: string } } | undefined
    assert.ok(bar)
    await worker.emit('agent.status.changed', { workspaceId: null, paneKey: 'x:y', state: 'done', receivedAt: Date.now() })
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    main.useCliRunnerForTests(null)
  }
})

test('the panel can preview the tidy without writing anything', async () => {
  const cli = fakeCli({ ps: { local: ps([worktree({ id: 'w1', agents: [agent({ pane: 'a', state: 'done' })] })]) } })
  main.useCliRunnerForTests(cli)
  const worker = await mountWorker(main, { host: mockHost({}) })
  try {
    await worker.request('board.snapshot', {})
    const preview = await worker.request('sync.preview')
    assert.equal(preview.changes.length, 1)
    assert.equal(cli.calls.filter((c) => c[1] === 'set').length, 0)
  } finally {
    await worker.deactivate()
    main.useCliRunnerForTests(null)
  }
})
