import { assert, test } from 'orca/testing'
import { agentActivity, agentColumn, aggregateColumn, hasAddresslessAgents, isBackground, parseAsleep, parseLivePanes, localLabelFromCpu, prettyHostName, probeTargets, readHost, STALE_AFTER_MS, waitOf } from './model'
import { agent, MIN, NOW, ps, worktree } from './testing/fixtures'

test('each agent lands in the column its real status says', () => {
  assert.equal(agentColumn(agent({ pane: 'a', state: 'blocked' }), NOW), 'needs')
  assert.equal(agentColumn(agent({ pane: 'a', state: 'waiting' }), NOW), 'needs')
  assert.equal(agentColumn(agent({ pane: 'a', state: 'working', updatedAgo: 2 }), NOW), 'running')
  assert.equal(agentColumn(agent({ pane: 'a', state: 'done' }), NOW), 'done')
})

test('working without an update for 30 minutes, or unverifiable, is "Tanpa update"', () => {
  assert.equal(agentColumn(agent({ pane: 'a', state: 'working', updatedAgo: 29 }), NOW), 'running')
  assert.equal(agentColumn(agent({ pane: 'a', state: 'working', updatedAgo: 30 }), NOW), 'stale')
  assert.equal(agentColumn(agent({ pane: 'a', state: 'working', status: 'unverifiable', updatedAgo: 1 }), NOW), 'stale')
  assert.equal(STALE_AFTER_MS, 30 * MIN)
})

test('a cleared agent still gets its column from its own state', () => {
  assert.equal(agentColumn(agent({ pane: 'a', state: 'done', listed: false }), NOW), 'done')
})

test('a workspace takes its most urgent agent: needs > running > stale > done', () => {
  assert.equal(aggregateColumn(['done', 'needs', 'done']), 'needs')
  assert.equal(aggregateColumn(['done', 'running']), 'running')
  assert.equal(aggregateColumn(['stale', 'done']), 'stale')
  assert.equal(aggregateColumn(['done', 'done']), 'done')
  assert.equal(aggregateColumn([]), null)
})

test('readHost makes a card for every agent, workers included, and one row per workspace with agents', () => {
  const result = ps([
    worktree({
      id: 'w1',
      repo: 'api',
      branch: 'feat/x',
      agents: [
        agent({ pane: 'p1', state: 'done' }),
        agent({ pane: 'p2', state: 'blocked', title: 'Butuh izin' }),
        agent({ pane: 's1', state: 'working', parent: 'p2' })
      ]
    }),
    worktree({ id: 'w2', agents: [] }),
    worktree({ id: 'w3', archived: true, agents: [agent({ pane: 'p9', state: 'working' })] }),
    worktree({ id: 'w4', agents: [agent({ pane: 'p4', state: 'done', listed: false, live: false })] })
  ])
  const read = readHost('local', result, NOW)
  assert.deepEqual(read.cards.map((c) => [c.key, c.parentKey]), [
    ['local|p1', null],
    ['local|p2', null],
    ['local|s1', 'local|p2']
  ])
  const blocked = read.cards[1]
  assert.equal(blocked.title, 'Butuh izin')
  assert.equal(blocked.column, 'needs')
  assert.equal(blocked.branch, 'feat/x')
  assert.equal(blocked.project, 'api')
  assert.equal(blocked.workspaceKey, 'local|w1')
  assert.equal(read.workspaces.length, 1)
  assert.equal(read.workspaces[0].column, 'needs')
  assert.equal(read.workspaces[0].boardStatus, 'in-progress')
  assert.equal(read.selectors['local|w1'], 'identity:wt2:local:w1')
  assert.equal(read.terminals['local|p2'], 'term_p2')
})

test('a card without a terminal handle cannot be opened', () => {
  const read = readHost('local', ps([worktree({ id: 'w1', agents: [agent({ pane: 'p1', state: 'done', address: null })] })]), NOW)
  assert.equal(read.cards[0].canOpen, false)
})

test('long text is clipped and the title falls back to the prompt', () => {
  const a = agent({ pane: 'p1', state: 'done', message: 'x'.repeat(2000) })
  a.conversationName = null
  const read = readHost('local', ps([worktree({ id: 'w1', agents: [a] })]), NOW)
  assert.ok(read.cards[0].lastMessage.length <= 600)
  assert.equal(read.cards[0].title, 'kerjakan sesuatu')
})

test('malformed answers give an empty board instead of throwing', () => {
  assert.deepEqual(readHost('local', null, NOW).cards, [])
  assert.deepEqual(readHost('local', { worktrees: [null, 3, { agents: 'x' }] }, NOW).cards, [])
})

test('device labels', () => {
  assert.equal(prettyHostName('m1-pro'), 'M1 Pro')
  assert.equal(prettyHostName('m4pro'), 'M4 Pro')
  assert.equal(prettyHostName('workstation'), 'Workstation')
  assert.equal(localLabelFromCpu('Apple M1 Max'), 'M1 Max')
  assert.equal(localLabelFromCpu('Intel(R) Core(TM) i9'), 'Mac ini')
})

test('Perlu kamu follows the terminal\'s own agentWait', () => {
  const asking = agent({ pane: 'a', state: 'working', updatedAgo: 2 })
  assert.equal(agentColumn(asking, NOW, { since: NOW - MIN }), 'needs', 'agentWait wins over "working"')
  // Orca says waiting, but the terminal says it is not: the agent is treated as working.
  assert.equal(agentColumn(agent({ pane: 'a', state: 'waiting', updatedAgo: 2 }), NOW, null), 'running')
  assert.equal(agentColumn(agent({ pane: 'a', state: 'waiting', updatedAgo: 45 }), NOW, null), 'stale')
  // A terminal that could not be asked falls back to Orca's state.
  assert.equal(agentColumn(agent({ pane: 'a', state: 'waiting' }), NOW, undefined), 'needs')
  assert.deepEqual(waitOf({ terminal: { agentWait: { source: 'hook', since: 5 } } }), { since: 5 })
  assert.equal(waitOf({ terminal: { agentWait: null } }), null)
})

test('only live terminals of unfinished agents are asked about agentWait', () => {
  const result = ps([
    worktree({
      id: 'w1',
      agents: [
        agent({ pane: 'run', state: 'working' }),
        agent({ pane: 'ask', state: 'waiting' }),
        agent({ pane: 'fin', state: 'done' }),
        agent({ pane: 'gone', state: 'working', live: false }),
        agent({ pane: 'chat', state: 'working', address: 'orca_session_id:x' })
      ]
    })
  ])
  assert.deepEqual(probeTargets(result).sort(), ['term_ask', 'term_run'])
  const read = readHost('local', result, NOW, { term_ask: { since: NOW - 3 * MIN }, term_run: null })
  const ask = read.cards.find((c) => c.key === 'local|ask')!
  const chat = read.cards.find((c) => c.key === 'local|chat')!
  assert.equal(chat.chat, true, 'an Orca chat is told apart from a terminal')
  assert.equal(chat.canOpen, false, 'terminal commands refuse a chat')
  assert.equal(read.terminals['local|chat'], undefined)
  assert.equal(ask.chat, undefined)
  assert.equal(ask.column, 'needs')
  assert.equal(ask.waiting, true)
  assert.equal(ask.stateSince, NOW - 3 * MIN)
})

test('a worker titled by Orca after its task id shows its task title instead', () => {
  const worker = agent({ pane: 'w', state: 'working', title: 'worker-task_1228e524ca61', displayName: 'MCP admin a-read' })
  assert.equal(readHost('local', ps([worktree({ id: 'w1', agents: [worker] })]), NOW).cards[0].title, 'MCP admin a-read')
  const briefed = agent({ pane: 'b', state: 'done', title: 'worker-task_0d982cc630e0' })
  briefed.prompt = 'You are working inside Orca. Your task ID is: task_1 === TASK === Uji halaman kanvas\nDetail lain'
  assert.equal(readHost('local', ps([worktree({ id: 'w1', agents: [briefed] })]), NOW).cards[0].title, 'Uji halaman kanvas')
})

test('a parent pane that is not on the board leaves the worker as a root', () => {
  const read = readHost('local', ps([worktree({ id: 'w1', agents: [agent({ pane: 'k', state: 'working', parent: 'elsewhere' })] })]), NOW)
  assert.equal(read.cards[0].parentKey, null)
})

test('activity: the question or permission a waiting agent asks; what a working one does', () => {
  const asks = agent({ pane: 'a', state: 'blocked', program: { state: 'blocked', kind: 'question', message: 'answer: Which color?\n(Red · Blue)' } })
  assert.deepEqual(agentActivity(asks, 'needs'), { activity: 'Which color? (Red · Blue)', activityKind: 'question' })
  const perm = agent({ pane: 'p', state: 'blocked', program: { state: 'blocked', kind: 'permission', message: 'Run rm -rf build' } })
  assert.deepEqual(agentActivity(perm, 'needs'), { activity: 'Run rm -rf build', activityKind: 'permission' })
  const approve = agent({ pane: 'q', state: 'blocked', program: { state: 'blocked', kind: 'permission', message: 'approve Bash: cd /tmp && ls' } })
  assert.equal(agentActivity(approve, 'needs').activity, 'Bash: cd /tmp && ls')
  const busy = agent({ pane: 'b', state: 'working', program: { state: 'working', message: 'Inspecting agent fields' } })
  assert.deepEqual(agentActivity(busy, 'running'), { activity: 'Inspecting agent fields', activityKind: 'tool' })
  const tool = agent({ pane: 'c', state: 'working', tool: { name: 'Bash', input: 'npm   test' } })
  assert.deepEqual(agentActivity(tool, 'running'), { activity: 'Bash: npm test', activityKind: 'tool' })
  assert.deepEqual(agentActivity(tool, 'stale'), { activity: '', activityKind: '' }, 'an old tool says nothing about now')
  assert.deepEqual(agentActivity(agent({ pane: 'd', state: 'done' }), 'done'), { activity: '', activityKind: '' })
})

test('background: answered, yet a shell or subagent it started still runs (as Orca read it on 10 Dec 2026)', () => {
  // Orca's "monitoring": the main turn is done, Claude says what still runs.
  const shell = { ...agent({ pane: 'e', state: 'working', status: 'monitoring', program: { state: 'working', message: '1 shell still running' } }), mainAgent: { state: 'done' } }
  assert.equal(isBackground(shell), true)
  assert.deepEqual(agentActivity(shell, 'running'), { activity: '1 shell still running', activityKind: 'background' })
  // Listed otherwise, the main turn done while it still works says the same.
  const quiet = { ...agent({ pane: 'f', state: 'working', program: { state: 'working', message: 'Monitoring background tasks' } }), mainAgent: { state: 'done' } }
  assert.equal(agentActivity(quiet, 'running').activityKind, 'background')
  // Main done, its status done too, Orca unsure: nothing claimed.
  const unsure = { ...agent({ pane: 'g', state: 'working', status: 'unverifiable', program: { state: 'done', message: '' } }), mainAgent: { state: 'done' } }
  assert.equal(isBackground(unsure), false)
  // Still on its own turn: ordinary work.
  const turn = { ...agent({ pane: 'h', state: 'working', program: { state: 'working', message: 'Reading files' } }), mainAgent: { state: 'working' } }
  assert.deepEqual(agentActivity(turn, 'running'), { activity: 'Reading files', activityKind: 'tool' })
})

test('a session Orca put to sleep: found by its kept tab, openable, marked asleep', () => {
  // Asleep: no address in worktree ps; terminal list still has its tab, not connected.
  const slept = { ...agent({ pane: 'tab1:leaf1', state: 'done', address: null }), hasLivePty: undefined }
  const closed = agent({ pane: 'tab2:leaf2', state: 'done', address: null })
  const result = ps([worktree({ id: 'w1', agents: [slept, closed] })])
  assert.equal(hasAddresslessAgents(result), true)
  assert.equal(hasAddresslessAgents(ps([worktree({ id: 'w2', agents: [agent({ pane: 'p', state: 'done' })] })])), false)
  const asleep = parseAsleep({
    terminals: [
      { handle: 'term_slept', tabId: 'tab1', leafId: 'leaf1', connected: false, orphaned: false, exitCause: { kind: 'operator_close' } },
      { handle: 'term_live', tabId: 'tab3', leafId: 'leaf3', connected: true, orphaned: false },
      { handle: 'term_orphan', tabId: 'tab4', leafId: 'leaf4', connected: false, orphaned: true }
    ]
  })
  assert.deepEqual(asleep, { 'tab1:leaf1': 'term_slept' })
  const read = readHost('local', result, NOW, {}, asleep)
  const card = read.cards.find((c) => c.key === 'local|tab1:leaf1')!
  assert.equal(card.sleeping, true)
  assert.equal(card.canOpen, true)
  assert.equal(card.terminal, 'term_slept')
  assert.equal(read.terminals['local|tab1:leaf1'], 'term_slept')
  const ended = read.cards.find((c) => c.key === 'local|tab2:leaf2')!
  assert.equal(ended.sleeping, undefined)
  assert.equal(ended.canOpen, false)
  // The live one, by its tab, when Orca leaves out a running session's address.
  assert.deepEqual(parseLivePanes({ terminals: [{ handle: 'term_live', tabId: 'tab3', leafId: 'leaf3', connected: true }, { handle: 'term_slept', tabId: 'tab1', leafId: 'leaf1', connected: false }] }), { 'tab3:leaf3': 'term_live' })
  const running = { ...agent({ pane: 'tab3:leaf3', state: 'done', address: null }), hasLivePty: true }
  const live = readHost('local', ps([worktree({ id: 'w3', agents: [running] })]), NOW, {}, {}, { 'tab3:leaf3': 'term_live' })
  assert.equal(live.terminals['local|tab3:leaf3'], 'term_live')
  assert.equal(live.cards[0].canOpen, true)
  assert.equal(live.cards[0].sleeping, undefined)
})
