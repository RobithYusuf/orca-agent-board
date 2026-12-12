import { assert, test } from 'orca/testing'
import { createBoard, INTERVALS, KEYS, shortError, type BoardDeps, type StatusBarItem } from './board'
import { DEFAULT_SYNC, type Snapshot } from './protocol'
import { agent, fail, fakeCli, memoryStore, MIN, NOW, ok, ps, worktree } from './testing/fixtures'

function setup(cli: ReturnType<typeof fakeCli>, store = memoryStore(), git?: BoardDeps['git'], gitIndex?: BoardDeps['git'], extra: Partial<BoardDeps> = {}) {
  let clock = NOW
  const posts: Snapshot[] = []
  const bars: StatusBarItem[] = []
  const notes: { title: string; body: string }[] = []
  const deps: BoardDeps = {
    run: cli,
    store,
    now: () => clock,
    localLabel: 'M1 Max',
    post: (s) => posts.push(s),
    statusBar: (item) => bars.push(item),
    log: () => undefined,
    notify: (title, body) => notes.push({ title, body }),
    ...(git ? { git } : {}),
    ...(gitIndex ? { gitIndex } : {}),
    ...extra
  }
  const board = createBoard(deps)
  return { board, store, posts, bars, notes, advance: (ms: number) => (clock += ms) }
}

const ENVS = [
  { id: 'env-pro', name: 'm1-pro', createdAt: 1 },
  { id: 'env-m4', name: 'm4pro', createdAt: 2 }
]

test('reads this Mac and every paired server; an unreachable one is marked offline', async () => {
  const cli = fakeCli({
    environments: ENVS,
    ps: {
      local: ps([worktree({ id: 'w1', agents: [agent({ pane: 'a', state: 'working' })] })]),
      'env-pro': ps([worktree({ id: 'w9', repo: 'chat', agents: [agent({ pane: 'b', state: 'waiting' })] })])
    },
    waits: { term_b: { source: 'hook', since: NOW } }
  })
  const { board, bars } = setup(cli)
  const snap = await board.snapshotFor({ watch: true })
  assert.deepEqual(snap.hosts.map((h) => [h.label, h.state, h.color]), [
    ['M1 Max', 'online', 0],
    ['M1 Pro', 'online', 1],
    ['M4 Pro', 'offline', 2]
  ])
  assert.match(snap.hosts[2].error ?? '', /Could not connect/)
  assert.deepEqual(snap.cards.map((c) => [c.key, c.column]), [
    ['local|a', 'running'],
    ['env-pro|b', 'needs']
  ])
  assert.equal(bars.at(-1)?.text, '1 needs you')
  assert.equal(bars.at(-1)?.tone, 'warning')
})

test('device labels and colors from the config win over the defaults', async () => {
  const store = memoryStore({ [KEYS.config]: { devices: { local: { label: 'Kantor', color: 5 } }, sync: DEFAULT_SYNC } })
  const { board } = setup(fakeCli({ ps: { local: ps([]) } }), store)
  const snap = await board.snapshotFor({})
  assert.deepEqual([snap.hosts[0].label, snap.hosts[0].color], ['Kantor', 5])
})

test('a host that goes offline keeps its last cards, moved to "Tanpa update"', async () => {
  let up = true
  const cli = fakeCli({
    environments: [ENVS[0]],
    ps: (env) =>
      env === null ? ok(ps([])) : up ? ok(ps([worktree({ id: 'w', agents: [agent({ pane: 'b', state: 'working' })] })])) : fail('remote_runtime_unavailable', 'gone')
  })
  const { board, advance } = setup(cli)
  await board.snapshotFor({ watch: true })
  up = false
  advance(6000)
  await board.tick()
  const snap = await board.snapshotFor({})
  assert.equal(snap.hosts[1].state, 'offline')
  assert.equal(snap.cards[0].column, 'stale')
})

test('a local agent event makes the next tick read this Mac again', async () => {
  const cli = fakeCli({ ps: { local: ps([]) } })
  const { board, advance } = setup(cli)
  await board.snapshotFor({})
  const before = cli.calls.filter((c) => c[1] === 'ps').length
  advance(1500)
  board.localChanged()
  await board.tick()
  assert.equal(cli.calls.filter((c) => c[1] === 'ps').length, before + 1)
})

test('without a way to show it here, a paired session opens on its own server\'s screen', async () => {
  const cli = fakeCli({
    environments: [ENVS[0]],
    ps: { local: ps([]), 'env-pro': ps([worktree({ id: 'w', agents: [agent({ pane: 'b', state: 'done' })] })]) }
  })
  const { board } = setup(cli)
  await board.snapshotFor({})
  const opened = await board.open('env-pro|b')
  assert.equal(opened.ok, true)
  assert.match(opened.message ?? '', /M1 Pro/)
  assert.deepEqual(cli.calls.at(-1), ['terminal', 'switch', '--terminal', 'term_b', '--environment', 'env-pro'])
  assert.equal((await board.open('nope')).ok, false)
})

test('an Orca Bot\'s chat opens through orca bot chats open; another chat opens its git workspace, or says where it is', async () => {
  const chatOf = (pane: string) => agent({ pane, state: 'working', address: `orca_session_id:${pane}` })
  const cli = fakeCli({
    environments: [],
    ps: {
      local: ps([
        worktree({ id: 'lead', repo: 'Bots', name: 'Lead', kind: 'folder-workspace', bot: 'Lead', agents: [chatOf('lead-chat')] }),
        worktree({ id: 'w2', repo: 'proj', name: 'notes', agents: [chatOf('plain-chat')] }),
        worktree({ id: 'f3', repo: 'Folders', name: 'loose', kind: 'folder-workspace', agents: [chatOf('folder-chat')] })
      ])
    }
  })
  const { board } = setup(cli)
  const snap = await board.snapshotFor({})
  const lead = snap.cards.find((c) => c.key === 'local|lead-chat')!
  assert.equal(lead.bot, 'Lead')
  assert.equal(lead.canOpen, false)
  const before = cli.calls.length
  assert.deepEqual(await board.open('local|lead-chat'), { ok: true })
  assert.deepEqual(cli.calls.at(-1), ['bot', 'chats', 'open', 'lead-chat', '--bot', 'Lead', '--focus'])
  const opened = await board.open('local|plain-chat')
  assert.equal(opened.ok, true)
  assert.match(opened.message ?? '', /Opened its workspace/)
  assert.deepEqual(cli.calls.at(-1), ['worktree', 'activate', '--worktree', 'identity:wt2:local:w2'])
  const calls = cli.calls.length
  assert.deepEqual(await board.open('local|folder-chat'), { ok: false, message: "The board can't open Orca chats yet. Open it from Orca's sidebar: Folders › loose." })
  assert.equal(cli.calls.length, calls, "Orca's CLI cannot open a folder workspace: not tried")
  assert.ok(!cli.calls.slice(before).some((c) => c[0] === 'terminal' && c[1] === 'switch'), 'no terminal command was tried')
})

test('a bot chat Orca cannot show (not one of its chats, or not focused) says where to open it', async () => {
  const chatOf = (pane: string) => agent({ pane, state: 'done', address: `orca_session_id:${pane}` })
  const listed = () =>
    ps([
      worktree({ id: 'lead', repo: 'Bots', name: 'Lead', kind: 'folder-workspace', bot: 'Lead', agents: [chatOf('gone-chat')] }),
      worktree({ id: 'job', repo: 'Bots', name: 'Job', kind: 'folder-workspace', bot: 'Lead', agents: [chatOf('hidden-chat')] })
    ])
  const cli = fakeCli({
    environments: [],
    ps: { local: listed() },
    botOpen: (args) => (args[3] === 'gone-chat' ? { ok: false, result: null, error: { code: 'invalid_argument', message: 'Lead has no chat gone-chat.' } } : ok({ focused: false }))
  })
  const { board } = setup(cli)
  await board.snapshotFor({})
  const refused = { ok: false, message: "Orca could not open this chat of Lead. Open it from Bots in Orca's sidebar." }
  assert.deepEqual(await board.open('local|gone-chat'), refused)
  assert.deepEqual(await board.open('local|hidden-chat'), refused)
})

test("a bot's worker chat in a git workspace (not one of the bot's chats) opens that workspace", async () => {
  const cli = fakeCli({
    environments: [],
    ps: { local: ps([worktree({ id: 'job', repo: 'mcp', name: 'split', bot: 'Lead', agents: [agent({ pane: 'worker', state: 'working', address: 'orca_session_id:worker' })] })]) },
    botOpen: () => ({ ok: false, result: null, error: { code: 'invalid_argument', message: 'Lead has no chat worker.' } })
  })
  const { board } = setup(cli)
  await board.snapshotFor({})
  const answer = await board.open('local|worker')
  assert.equal(answer.ok, true)
  assert.deepEqual(cli.calls.slice(-2).map((c) => c.slice(0, 2).join(' ')), ['bot chats', 'worktree activate'])
  assert.deepEqual(cli.calls.at(-1), ['worktree', 'activate', '--worktree', 'identity:wt2:local:job'])
})

test("Claude's setup page: Claude sessions on this Mac only", async () => {
  const cli = fakeCli({
    environments: [],
    ps: { local: ps([worktree({ id: 'w1', agents: [agent({ pane: 'a', state: 'working' }), agent({ pane: 'b', state: 'working', agentType: 'codex' })] })]) }
  })
  const seen: string[] = []
  const claude: BoardDeps['claude'] = {
    setup: async (cwd) => {
      seen.push(cwd)
      return { workspace: cwd, project: cwd, model: null, effort: null, permissionMode: null, memory: [], instructions: [], mcp: [], skills: [], plugins: [], hooks: [] }
    },
    file: async () => ({ text: 'hi', truncated: false, modifiedAt: 5 }),
    saveMemory: async (_cwd, id, _text, modifiedAt) => (modifiedAt === 5 ? { ok: true, modifiedAt: 6, size: 2 } : { ok: false, reason: 'changed' }),
    deleteMemory: async (_cwd, id) => (id === 'm:MEMORY.md' ? { ok: false, reason: 'index' } : { ok: true, removedFromIndex: 1 }),
    search: async (cwd, kind, query) => (kind === 'memory' && query === 'demo' ? [{ id: 'm:x.md', snippet: `demo in ${cwd}` }] : [])
  }
  const { board } = setup(cli, memoryStore(), undefined, undefined, { claude })
  await board.snapshotFor({})
  const answer = await board.claudeSetup('local|a')
  assert.equal(answer.ok, true)
  assert.deepEqual(seen, ['/work/w1'], "read in the session's own folder")
  assert.deepEqual(await board.claudeSetup('local|b'), { ok: false, message: "This page shows Claude Code's setup; this session runs another agent." })
  assert.deepEqual(await board.claudeFile('local|a', 'memory', 'm:x'), { ok: true, text: 'hi', truncated: false, modifiedAt: 5 })
  assert.deepEqual(await board.claudeMemorySave('local|a', 'm:x.md', 'hi', 5), { ok: true, modifiedAt: 6, size: 2, message: 'Saved.' })
  assert.deepEqual(await board.claudeMemorySave('local|a', 'm:x.md', 'hi', 4), { ok: false, message: 'This file changed since you opened it (Claude may have written it). Open it again, then edit.' })
  assert.deepEqual(await board.claudeMemoryDelete('local|a', 'm:x.md'), { ok: true, message: 'Deleted x.md and its line in MEMORY.md.' })
  assert.deepEqual(await board.claudeMemoryDelete('local|a', 'm:MEMORY.md'), { ok: false, message: 'MEMORY.md is the index; it can be edited, not deleted.' })
  assert.equal((await board.claudeMemorySave('local|b', 'm:x.md', 'hi', 5)).ok, false, "another agent's session writes nothing")
  assert.deepEqual(await board.claudeSearch('local|a', 'memory', 'demo'), { ok: true, hits: [{ id: 'm:x.md', snippet: 'demo in /work/w1' }] }, "searched in the session's own folder")
  assert.equal((await board.claudeSearch('local|b', 'memory', 'demo')).ok, false)
  const { board: bare } = setup(cli)
  await bare.snapshotFor({})
  assert.equal((await bare.claudeSetup('local|a')).ok, false, 'no reader: nothing is read')
})

test('Orca\'s long errors are cut to their first sentence', () => {
  const long = 'orca_session_id:76ef is a chat session, not a terminal, so terminal commands cannot address it. Message it with `orca orchestration send --to x`.'
  assert.equal(shortError(long), 'orca_session_id:76ef is a chat session, not a terminal, so terminal commands cannot address it.')
  assert.equal(shortError(undefined), undefined)
  assert.equal(shortError('x'.repeat(300))!.length, 158)
})

test('a paired server\'s session opens through `orca terminal switch` alone; Orca picks the window', async () => {
  let navigated: boolean | undefined = true
  const cli = fakeCli({
    environments: [ENVS[0]],
    ps: { local: ps([]), 'env-pro': ps([worktree({ id: 'w', agents: [agent({ pane: 'b', state: 'done' })] })]) },
    switch: () => ok(navigated === undefined ? {} : { focus: { navigated } })
  })
  const board = createBoard({ run: cli, store: memoryStore(), now: () => NOW, localLabel: 'M1 Max', post: () => undefined, statusBar: () => undefined, log: () => undefined })
  await board.snapshotFor({})
  const shown = await board.open('env-pro|b')
  assert.equal(shown.ok, true)
  assert.equal(shown.message, "Opened in Orca on M1 Pro. While Orca is open there, the session shows on M1 Pro's screen, not here.")
  assert.deepEqual(cli.calls.at(-1), ['terminal', 'switch', '--terminal', 'term_b', '--environment', 'env-pro'])
  navigated = false
  const nowhere = await board.open('env-pro|b')
  assert.equal(nowhere.ok, false, 'Orca says no window moved: that is told, not passed off as opened')
  assert.match(nowhere.message ?? '', /could not show this session/)
  navigated = undefined
  assert.equal((await board.open('env-pro|b')).ok, true, 'an answer without that field is taken as shown')
})

test('Orca\'s workspace.changed moves the green card at once, to the workspace it names', async () => {
  let focus: string | null = 'term_a'
  const cli = fakeCli({
    environments: [],
    focused: () => focus,
    ps: { local: ps([worktree({ id: 'w1', active: true, agents: [agent({ pane: 'a', state: 'working' })] }), worktree({ id: 'w2', agents: [agent({ pane: 'x', state: 'done' })] })]) }
  })
  const board = createBoard({ run: cli, store: memoryStore(), now: () => NOW, localLabel: 'M1 Max', post: () => undefined, statusBar: () => undefined, log: () => undefined })
  const here = async () => (await board.snapshotFor({ watch: true })).here
  await here()
  await board.tick()
  assert.deepEqual(await here(), ['local|a'])
  const lastList = () => cli.calls.filter((c) => c[0] === 'terminal' && c[1] === 'list').at(-1)
  focus = 'term_x'
  board.workspaceShown('identity:wt2:local:w2')
  await new Promise((r) => setTimeout(r, 0))
  assert.deepEqual(lastList()?.slice(0, 4), ['terminal', 'list', '--worktree', 'id:w2'], 'Orca names a git workspace by its identity; worktree ps still says w1')
  assert.deepEqual(await here(), ['local|x'])
  focus = 'term_a'
  board.workspaceShown('w1')
  await new Promise((r) => setTimeout(r, 0))
  assert.deepEqual(await here(), ['local|a'], 'a folder workspace comes by its own id')
  focus = 'term_x'
  board.workspaceShown('w2')
  await new Promise((r) => setTimeout(r, 0))
  board.workspaceShown('w-unknown')
  focus = 'term_a'
  await board.tick()
  await new Promise((r) => setTimeout(r, 0))
  assert.deepEqual(lastList()?.slice(0, 4), ['terminal', 'list', '--worktree', 'id:w1'], 'a workspace the board does not know: worktree ps decides')
  board.workspaceShown(null)
  await new Promise((r) => setTimeout(r, 0))
  assert.deepEqual(await here(), [], 'no workspace of this Mac on screen')
})

test('where you are: the sessions on screen in Orca, or the card last opened from the board', async () => {
  let focus: string | string[] | null = 'term_a'
  // This Mac's window on a paired server's workspace: no workspace of this Mac is the open one.
  let away = false
  const cli = fakeCli({
    environments: [ENVS[0]],
    focused: () => focus,
    ps: (environment) =>
      ok(
        environment
          ? ps([worktree({ id: 'w', active: true, agents: [agent({ pane: 'r', state: 'done' })] })])
          : ps([worktree({ id: 'w1', active: !away, agents: [agent({ pane: 'a', state: 'working' }), agent({ pane: 'b', state: 'done' }), agent({ pane: 'c', state: 'done' })] })])
      )
  })
  let t = NOW
  const store = memoryStore()
  const board = createBoard({
    run: cli,
    store,
    now: () => t,
    localLabel: 'M1 Max',
    post: () => undefined,
    statusBar: () => undefined,
    log: () => undefined
  })
  const here = async () => (await board.snapshotFor({ watch: true })).here
  const step = async () => {
    t += 3000
    await board.tick()
  }
  const focusReads = () => cli.calls.filter((c) => c[1] === 'list' && c.includes('--include-visual-layouts')).length
  await board.tick()
  assert.equal(focusReads(), 0, 'not asked before the panel is open')
  assert.deepEqual(await here(), ['local|a'], 'the read made when the panel opens marks it at once')
  await step()
  assert.deepEqual(await here(), ['local|a'])
  await board.open('env-pro|r')
  assert.deepEqual(await here(), ['local|a'], 'Orca picks the window for a paired session, so it is not marked as where you are')
  focus = 'term_b'
  await step()
  assert.deepEqual(await here(), ['local|b'], 'you clicked another terminal in Orca')
  focus = null
  await step()
  assert.deepEqual(await here(), ['local|b'], 'a browser tab is no session; the mark stays')
  focus = 'term_shell'
  await step()
  assert.deepEqual(await here(), [], 'a terminal without an agent card')
  await board.open('local|a')
  assert.deepEqual(await here(), ['local|a'])

  // A split window: every pane on screen is green; hidden tabs are not.
  focus = ['term_a', 'term_c']
  await step()
  assert.deepEqual(await here(), ['local|a', 'local|c'])
  await board.open('local|c')
  assert.deepEqual(await here(), ['local|a', 'local|c'], 'opening one already on screen keeps both')
  await board.setConfig({ devices: {}, sync: DEFAULT_SYNC, language: 'en', notify: true, highlight: 'one', gitPreview: true })
  assert.deepEqual(await here(), ['local|c'], 'only one: the one opened from the board')
  focus = ['term_b', 'term_a']
  await step()
  assert.deepEqual(await here(), ['local|b'], 'the board\'s pick left the screen: the first pane')

  // The window moves to a session of the paired server. No card of this Mac stays green, and the
  // server's card is not marked either: it reports its own window, not this one.
  away = true
  for (let i = 0; i < 3; i++) await step()
  assert.deepEqual(await here(), [], 'on a paired server, nothing of this Mac is where you are')
  await board.open('local|b')
  assert.deepEqual(await here(), ['local|b'], 'opened from the board: marked while the window comes back')
  // The open panel keeps asking; 12 seconds later the window is still away.
  for (let i = 0; i < 5; i++) {
    await step()
    await here()
  }
  assert.deepEqual(await here(), [], 'the window never came back')
  away = false
  focus = 'term_a'
  for (let i = 0; i < 3; i++) await step()
  assert.deepEqual(await here(), ['local|a'], 'back on this Mac')
  const asked = cli.calls.filter((c) => c[0] === 'terminal' && c[1] === 'list')
  assert.ok(asked.length > 0 && asked.every((c) => !c.includes('--environment') && c.includes('id:w1')), "only this Mac's open workspace is asked")
})

test('a waiting agent is asked about at its own terminal; done ones are not', async () => {
  const cli = fakeCli({
    ps: { local: ps([worktree({ id: 'w', agents: [agent({ pane: 'a', state: 'working' }), agent({ pane: 'b', state: 'waiting' }), agent({ pane: 'd', state: 'done' })] })]) },
    waits: { term_a: { source: 'hook', since: NOW - 2 * MIN } }
  })
  const { board } = setup(cli)
  const snap = await board.snapshotFor({})
  const shown = cli.calls.filter((c) => c[0] === 'terminal' && c[1] === 'show').map((c) => c[3]).sort()
  assert.deepEqual(shown, ['term_a', 'term_b'])
  const by = new Map(snap.cards.map((c) => [c.key, c]))
  assert.equal(by.get('local|a')!.column, 'needs', 'agentWait says it asks its owner')
  assert.equal(by.get('local|b')!.column, 'running', 'Orca said waiting, the terminal says it is not')
})

test('the tree: parents from parentPaneKey, else from the run, on every host', async () => {
  const cli = fakeCli({
    environments: [ENVS[0]],
    ps: {
      local: ps([worktree({ id: 'w', agents: [agent({ pane: 'c', state: 'working' }), agent({ pane: 'k', state: 'working', parent: 'c' })] })]),
      'env-pro': ps([worktree({ id: 'v', agents: [agent({ pane: 'rc', state: 'working' }), agent({ pane: 'rw', state: 'done' })] })])
    },
    runs: { 'env-pro': [{ id: 'run_9', objective: 'Uji di M1 Pro', coordinator_handle: 'term_rc' }] },
    workers: { 'env-pro': [{ runId: 'run_9', agentTerminalHandle: 'term_rw' }] }
  })
  const { board } = setup(cli)
  const snap = await board.snapshotFor({ watch: true })
  const by = new Map(snap.cards.map((c) => [c.key, c]))
  assert.equal(by.get('local|k')!.parentKey, 'local|c')
  assert.equal(by.get('local|c')!.subagents, 1)
  assert.equal(by.get('env-pro|rw')!.parentKey, 'env-pro|rc')
  assert.deepEqual(snap.runs, [{ key: 'env-pro|run_9', hostKey: 'env-pro', title: 'Uji di M1 Pro' }])
  assert.ok(cli.calls.some((c) => c.join(' ') === 'orchestration run-list --full --environment env-pro'))
})

test('runs and workers are read every 30 s while the panel is open, not on every refresh', async () => {
  const cli = fakeCli({ ps: { local: ps([]) } })
  const { board, advance } = setup(cli)
  await board.snapshotFor({ watch: true })
  const runLists = () => cli.calls.filter((c) => c[1] === 'run-list').length
  assert.equal(runLists(), 1)
  advance(6000)
  await board.tick()
  assert.equal(runLists(), 1)
  advance(30000)
  await board.snapshotFor({ watch: true })
  await board.tick()
  assert.equal(runLists(), 2)
})

// ---- sync ----

function syncWorld(store = memoryStore()) {
  let state: 'working' | 'done' = 'working'
  const writes: string[][] = []
  const cli = fakeCli({
    ps: () => ok(ps([worktree({ id: 'w1', agents: [agent({ pane: 'a', state })] }), worktree({ id: 'w2', status: 'completed', agents: [agent({ pane: 'c', state })] })])),
    set: (args) => {
      writes.push([...args])
      return ok({ worktree: {} })
    }
  })
  const world = setup(cli, store)
  return { ...world, cli, writes, finish: () => (state = 'done') }
}

test('sync off (the default) never writes', async () => {
  const w = syncWorld()
  await w.board.snapshotFor({})
  w.finish()
  w.advance(20 * MIN)
  await w.board.tick()
  assert.deepEqual(w.writes, [])
})

test('sync on: baseline first, then done -> in-review; completed is never touched', async () => {
  const w = syncWorld()
  await w.board.snapshotFor({})
  await w.board.setConfig({ devices: {}, language: 'id', notify: true, highlight: 'visible', gitPreview: true, sync: { ...DEFAULT_SYNC, enabled: true } })
  w.advance(20 * MIN)
  await w.board.tick()
  assert.deepEqual(w.writes, [], 'first sighting is a baseline')
  w.finish()
  w.advance(20 * MIN)
  await w.board.tick()
  assert.deepEqual(w.writes, [['worktree', 'set', '--worktree', 'identity:wt2:local:w1', '--workspace-status', 'in-review']])
  const log = (await w.board.syncLog()).entries
  assert.equal(log[0].reason, 'auto')
  assert.equal(log[0].from, 'in-progress')
})

test('an unknown status id is reverted and turns the sync off', async () => {
  let current = 'in-progress'
  const writes: string[][] = []
  let state: 'working' | 'done' = 'working'
  const cli = fakeCli({
    ps: () => ok(ps([worktree({ id: 'w1', status: current, agents: [agent({ pane: 'a', state })] })])),
    set: (args) => {
      writes.push([...args])
      const to = args[args.indexOf('--workspace-status') + 1]
      current = to
      return ok({ worktree: {}, ...(to === 'review-x' ? { warnings: ['Unknown workspace status "review-x"'] } : {}) })
    }
  })
  const { board, advance, store } = setup(cli)
  await board.snapshotFor({})
  await board.setConfig({ devices: {}, language: 'id', notify: true, highlight: 'visible', gitPreview: true, sync: { ...DEFAULT_SYNC, enabled: true, doneStatus: 'review-x' } })
  advance(20 * MIN)
  await board.tick()
  state = 'done'
  advance(20 * MIN)
  await board.tick()
  assert.deepEqual(writes.map((a) => a[a.indexOf('--workspace-status') + 1]), ['review-x', 'in-progress'])
  const snap = await board.snapshotFor({})
  assert.equal(snap.config.sync.enabled, false)
  assert.match(snap.syncError ?? '', /review-x/)
  assert.deepEqual(store.data[KEYS.syncState], {})
  // Fixing the settings clears the message.
  const fixed = await board.setConfig({ devices: {}, language: 'id', notify: true, highlight: 'visible', gitPreview: true, sync: { ...DEFAULT_SYNC } })
  assert.equal(fixed.syncError, null)
})

test('"Rapikan board": preview, apply only the chosen keys, then undo', async () => {
  const statuses: Record<string, string> = { w1: 'in-progress', w2: 'in-progress', w3: 'completed' }
  const cli = fakeCli({
    ps: () =>
      ok(
        ps(['w1', 'w2', 'w3'].map((id) => worktree({ id, status: statuses[id], agents: [agent({ pane: `p-${id}`, state: 'done' })] })))
      ),
    set: (args) => {
      const id = args[args.indexOf('--worktree') + 1].split(':').pop()!
      statuses[id] = args[args.indexOf('--workspace-status') + 1]
      return ok({ worktree: {} })
    }
  })
  const { board, advance } = setup(cli)
  await board.snapshotFor({})
  const preview = await board.syncPreview()
  assert.deepEqual(preview.changes.map((c) => c.workspace), ['w1', 'w2'])
  const result = await board.syncApply(['local|w1'])
  assert.deepEqual([result.applied, result.failed, result.stopped], [1, 0, null])
  assert.deepEqual(statuses, { w1: 'in-review', w2: 'in-progress', w3: 'completed' })
  advance(20 * MIN)
  await board.tick()
  const undo = await board.syncUndo(result.batchId)
  assert.deepEqual(undo, { restored: 1, skipped: 0 })
  assert.equal(statuses.w1, 'in-progress')
})

test('a notification when an agent starts needing you; not for ones already waiting, not when turned off', async () => {
  const asks = { state: 'blocked', kind: 'question', message: 'answer: Which color do you like? (Red · Blue)' }
  let agents = [agent({ pane: 'a', state: 'working' }), agent({ pane: 'b', state: 'blocked', program: asks })]
  // Only a terminal that says it waits for its owner puts an agent in "needs you".
  const waits: Record<string, { source: string; since: number }> = { term_b: { source: 'hook', since: NOW } }
  const wait = (...panes: string[]) => panes.forEach((p) => (waits[`term_${p}`] = { source: 'hook', since: NOW }))
  const cli = fakeCli({ ps: () => ok(ps([worktree({ id: 'w1', agents })])), waits })
  const store = memoryStore()
  const { board, notes, advance } = setup(cli, store)
  await board.snapshotFor({})
  assert.equal(notes.length, 0, 'what was already waiting at the first read is not news')

  agents = [agent({ pane: 'a', state: 'blocked', title: 'Fix login', program: asks }), agents[1]]
  wait('a')
  advance(1500)
  board.localChanged()
  await board.tick()
  assert.equal(notes.length, 1)
  assert.equal(notes[0].title, 'Fix login needs you')
  assert.match(notes[0].body, /^Which color do you like\? \(Red · Blue\)\nw1 · M1 Max$/)

  advance(1500)
  board.localChanged()
  await board.tick()
  assert.equal(notes.length, 1, 'still waiting is not news again')

  await board.setConfig({ devices: {}, sync: DEFAULT_SYNC, language: 'id', notify: false, highlight: 'visible', gitPreview: true })
  agents = [agents[0], agents[1], agent({ pane: 'c', state: 'blocked' })]
  wait('c')
  advance(1500)
  board.localChanged()
  await board.tick()
  assert.equal(notes.length, 1, 'turned off in the settings')

  await board.setConfig({ devices: {}, sync: DEFAULT_SYNC, language: 'id', notify: true, highlight: 'visible', gitPreview: true })
  agents = [agents[0], agents[1], agents[2], agent({ pane: 'd', state: 'blocked' }), agent({ pane: 'e', state: 'blocked' })]
  wait('d', 'e')
  advance(1500)
  board.localChanged()
  await board.tick()
  assert.equal(notes.length, 2)
  assert.equal(notes[1].title, '2 agent butuh kamu', 'several at once make one notification, in the chosen language')
})

test('the language setting: English unless set to Indonesian', async () => {
  const cli = fakeCli({ ps: { local: ps([worktree({ id: 'w1', agents: [agent({ pane: 'a', state: 'working' })] })]) } })
  const { board, bars } = setup(cli)
  const first = await board.snapshotFor({})
  assert.equal(first.config.language, 'en')
  assert.equal(first.config.notify, true)
  assert.equal(bars.at(-1)?.text, '1 running')
  await board.setConfig({ ...first.config, language: 'id' })
  assert.equal(bars.at(-1)?.text, '1 sedang jalan')
})

test('git preview: the chip reads this Mac only (done workspaces too, less often); the preview, commits and diffs read on request', async () => {
  const cli = fakeCli({
    environments: [ENVS[0]],
    ps: {
      local: ps([
        worktree({ id: 'w1', agents: [agent({ pane: 'run', state: 'working' })] }),
        worktree({ id: 'w2', agents: [agent({ pane: 'fin', state: 'done' })] })
      ]),
      'env-pro': ps([worktree({ id: 'w9', agents: [agent({ pane: 'far', state: 'working' })] })])
    }
  })
  const SHA = 'c'.repeat(40)
  const read: string[] = []
  const git: BoardDeps['git'] = async (cwd, args) => {
    read.push(`${cwd} ${args[0]}`)
    if (args[0] === 'status') return [`# branch.oid ${SHA}`, '# branch.head main', '1 .M N... 1 1 1 h h src/a.ts', ''].join('\0')
    if (args[0] === 'diff') return args.includes('--numstat') ? ['5\t1\tsrc/a.ts', ''].join('\0') : 'diff --git a/src/a.ts b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\n'
    if (args[0] === 'log') return `${SHA}\x1fccccccc\x1fWork\x1f1796600000\x1fR\x1f\x1fHEAD -> refs/heads/main\x1e`
    return ''
  }
  const { board } = setup(cli, memoryStore(), git)
  await board.snapshotFor({ watch: true })
  await new Promise((r) => setTimeout(r, 10))
  const snap = await board.snapshotFor({ watch: true })
  assert.deepEqual(Object.keys(snap.git).sort(), ['local|w1', 'local|w2'], 'paired servers are not read')
  assert.deepEqual(snap.git['local|w1'], { branch: 'main', head: SHA, upstream: null, ahead: 0, behind: 0, files: 1 })
  assert.ok(read.every((r) => r.startsWith('/work/w1 ') || r.startsWith('/work/w2 ')))
  assert.ok(INTERVALS.gitDone > INTERVALS.git, 'done-only workspaces are read less often')

  const detail = await board.gitDetail('local|run')
  assert.ok(detail.ok)
  assert.deepEqual(detail.value.changes, [{ area: 'unstaged', status: 'M', path: 'src/a.ts', added: 5, removed: 1 }])
  assert.equal(detail.value.commits[0].subject, 'Work')
  const diff = await board.gitDiff('local|run', { kind: 'change', area: 'unstaged', path: 'src/a.ts' })
  assert.ok(diff.ok && diff.value.text.includes('+b'))
  assert.deepEqual(await board.gitDetail('env-pro|far'), { ok: false, message: 'Diffs open only for sessions on this Mac.' })

  const before = cli.calls.length
  assert.deepEqual(await board.diff('local|run', 'src/a.ts', false), { ok: true })
  assert.deepEqual(cli.calls.at(-1), ['file', 'diff', '--path', 'src/a.ts', '--worktree', 'identity:wt2:local:w1', '--focus'])
  assert.equal((await board.diff('local|run', '../../etc/passwd', false)).ok, false, 'only a file that has changes')
  assert.equal((await board.diff('env-pro|far', 'src/a.ts', false)).message, 'Diffs open only for sessions on this Mac.')
  assert.equal(cli.calls.length, before + 1)

  const off = await board.setConfig({ ...snap.config, gitPreview: false })
  assert.deepEqual(off.git, {})
})

test('git staging: + and − change the index only, in fixed shapes, on this Mac; the answer is the preview after', async () => {
  const cli = fakeCli({ environments: [ENVS[0]], ps: { local: ps([worktree({ id: 'w1', agents: [agent({ pane: 'run', state: 'working' })] })]), 'env-pro': ps([worktree({ id: 'w9', agents: [agent({ pane: 'far', state: 'working' })] })]) } })
  const SHA = 'd'.repeat(40)
  let staged = false
  const git: BoardDeps['git'] = async (_cwd, args) => {
    if (args[0] === 'status') return [`# branch.oid ${SHA}`, '# branch.head main', staged ? '1 M. N... 1 1 1 h h a.ts' : '1 .M N... 1 1 1 h h a.ts', ''].join('\0')
    return ''
  }
  const writes: string[][] = []
  const gitIndex: BoardDeps['git'] = async (_cwd, args) => {
    writes.push(args)
    staged = args[0] === 'add'
    return ''
  }
  const { board } = setup(cli, memoryStore(), git, gitIndex)
  await board.snapshotFor({ watch: true })
  const after = await board.gitStage('local|run', true, ['a.ts'])
  assert.ok(after.ok)
  assert.deepEqual(after.value.changes.map((c) => c.area), ['staged'])
  assert.deepEqual(await board.gitStage('local|run', false, 'all'), await board.gitDetail('local|run'))
  assert.deepEqual(writes, [['add', '-A', '--', 'a.ts'], ['restore', '--staged', '--', '.']])
  assert.equal((await board.gitStage('local|run', true, ['../x'])).ok, false)
  assert.equal((await board.gitStage('env-pro|far', true, ['a.ts'])).ok, false)
  assert.equal(writes.length, 2)
})

test('git preview switched off: nothing is read or staged, whatever asks', async () => {
  const cli = fakeCli({ environments: [], ps: { local: ps([worktree({ id: 'w1', agents: [agent({ pane: 'run', state: 'working' })] })]) } })
  const asked: string[][] = []
  const git: BoardDeps['git'] = async (_cwd, args) => {
    asked.push(args)
    return ['# branch.oid ' + 'e'.repeat(40), '# branch.head main', ''].join('\0')
  }
  const writes: string[][] = []
  const gitIndex: BoardDeps['git'] = async (_cwd, args) => {
    writes.push(args)
    return ''
  }
  const { board } = setup(cli, memoryStore(), git, gitIndex)
  const snap = await board.snapshotFor({ watch: true })
  await board.setConfig({ ...snap.config, gitPreview: false })
  asked.length = 0
  assert.equal((await board.gitDetail('local|run')).ok, false)
  assert.equal((await board.gitCommit('local|run', 'e'.repeat(40))).ok, false)
  assert.equal((await board.gitDiff('local|run', { kind: 'change', area: 'unstaged', path: 'a.ts' })).ok, false)
  assert.equal((await board.gitStage('local|run', true, 'all')).ok, false)
  assert.equal((await board.diff('local|run', 'a.ts', false)).ok, false)
  assert.deepEqual(asked, [])
  assert.deepEqual(writes, [])
})

test('git preview stored as off: a request that arrives while the settings still load is refused too', async () => {
  const cli = fakeCli({ environments: [], ps: { local: ps([worktree({ id: 'w1', agents: [agent({ pane: 'run', state: 'working' })] })]) } })
  const asked: string[][] = []
  const git: BoardDeps['git'] = async (_cwd, args) => {
    asked.push(args)
    return ['# branch.oid ' + 'e'.repeat(40), '# branch.head main', '1 .M N... 1 1 1 h h a.ts', ''].join('\0')
  }
  const writes: string[][] = []
  const gitIndex: BoardDeps['git'] = async (_cwd, args) => {
    writes.push(args)
    return ''
  }
  const stored = memoryStore({ [KEYS.config]: { devices: {}, sync: DEFAULT_SYNC, language: 'en', notify: true, highlight: 'visible', gitPreview: false } })
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  // A slow store: the settings arrive only after the first requests were made.
  const store = { ...stored, get: async (key: string) => (await gate, stored.get(key)) }
  const { board } = setup(cli, store, git, gitIndex)
  const reading = board.tick()
  await new Promise((r) => setTimeout(r, 10))
  const early = [board.gitStage('local|run', true, 'all'), board.gitDetail('local|run'), board.diff('local|run', 'a.ts', false)]
  await new Promise((r) => setTimeout(r, 10))
  release()
  await reading
  for (const answer of await Promise.all(early)) assert.equal(answer.ok, false)
  await board.snapshotFor({ watch: true })
  await new Promise((r) => setTimeout(r, 10))
  assert.equal((await board.gitStage('local|run', true, ['a.ts'])).ok, false)
  assert.deepEqual(asked, [])
  assert.deepEqual(writes, [])
})

test('git staging runs one at a time, in the order asked', async () => {
  const cli = fakeCli({ environments: [], ps: { local: ps([worktree({ id: 'w1', agents: [agent({ pane: 'run', state: 'working' })] })]) } })
  const git: BoardDeps['git'] = async () => ['# branch.oid ' + 'e'.repeat(40), '# branch.head main', '1 .M N... 1 1 1 h h a.ts', ''].join('\0')
  const order: string[] = []
  const gitIndex: BoardDeps['git'] = async (_cwd, args) => {
    order.push(`start ${args[0]}`)
    await new Promise((r) => setTimeout(r, 5))
    order.push(`end ${args[0]}`)
    return ''
  }
  const { board } = setup(cli, memoryStore(), git, gitIndex)
  await board.snapshotFor({ watch: true })
  await Promise.all([board.gitStage('local|run', true, ['a.ts']), board.gitStage('local|run', false, ['a.ts'])])
  assert.deepEqual(order, ['start add', 'end add', 'start restore', 'end restore'])
})

test('the footer star: only with the GitHub CLI, only when asked, and remembered once GitHub accepted it', async () => {
  const cli = fakeCli({ environments: [], ps: { local: ps([]) } })
  const store = memoryStore()
  const plain = setup(cli, store)
  assert.deepEqual((await plain.board.snapshotFor({})).star, { cli: false, done: false })
  assert.deepEqual(await plain.board.star(), { ok: false })

  let presses = 0
  let accepted = false
  const source = { available: () => true, star: async () => (presses++, accepted) }
  const deps = { run: cli, store, now: () => NOW, localLabel: 'M1 Max', post: () => undefined, statusBar: () => undefined, log: () => undefined, star: source }
  const board = createBoard(deps)
  assert.deepEqual((await board.snapshotFor({})).star, { cli: true, done: false })
  assert.equal(presses, 0, 'reading the board never stars')
  await board.tick()
  assert.equal(presses, 0)
  assert.deepEqual(await board.star(), { ok: false })
  assert.equal((await board.snapshotFor({})).star.done, false)
  accepted = true
  assert.deepEqual(await board.star(), { ok: true })
  assert.equal(presses, 2)
  assert.equal(store.data[KEYS.starred], true)
  // A new worker (Orca restarted) still knows.
  assert.deepEqual((await createBoard(deps).snapshotFor({})).star, { cli: true, done: true })
})

test('CPU: measured on this Mac; a paired server shows none until its own Agent Board or Fleet Monitor reports; 30 minutes kept', async () => {
  const GB = 2 ** 30
  const memory = (load: number) => ({ collectedAt: NOW, host: { totalMemory: 64 * GB, usedMemory: 30 * GB, memoryUsagePercent: 47, availableMemorySource: 'memory-pressure', cpuCoreCount: 8, loadAverage1m: load }, app: { cpu: 9, memory: 5 }, worktrees: [] })
  const logs: Record<string, { line: string }[]> = {}
  const plugins: Record<string, { pluginKey: string; status?: string }[]> = { 'env-pro': [] }
  const cli = fakeCli({ environments: [ENVS[0]], ps: { local: ps([]), 'env-pro': ps([]) }, memory: { local: memory(2), 'env-pro': memory(6) }, plugins, pluginLogs: logs })
  let measured = 41.6
  const { board, advance } = setup(cli, memoryStore(), undefined, undefined, { cpu: async () => measured })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
  const read = async (devices = false) => {
    await board.snapshotFor({ watch: true, devices })
    await board.tick()
    await settle()
    return board.snapshotFor({ watch: true, devices })
  }
  let snap = await read()
  const local = snap.hosts.find((h) => h.key === 'local')!.system!
  let paired = snap.hosts.find((h) => h.key === 'env-pro')!
  assert.deepEqual([local.cpu, local.source, local.cores], [42, 'here', 8])
  assert.deepEqual([paired.system!.cpu, paired.system!.source, paired.system!.load1], [null, null, 6], 'a load of 6 on 8 cores is not turned into a CPU figure')
  assert.equal(paired.memory?.inUse, undefined)
  assert.deepEqual(local.orca, { cpu: 9, memory: 5 })
  assert.deepEqual([local.history.length, local.history[0].cpu, local.history[0].pressure], [1, 42, 47])
  assert.equal(paired.system!.history[0].cpu, null)

  // Devices open: read every few seconds, not every 30. Fleet Monitor now runs on the server.
  measured = 80
  plugins['env-pro'] = [{ pluginKey: 'mswdev.fleet-monitor', status: 'running' }, { pluginKey: 'acme.notes', status: 'running' }]
  const mm = { t: 64 * GB, u: 20 * GB, a: 12 * GB, w: 5 * GB, c: 3 * GB, k: 9 * GB, ps: 16384 }
  logs['env-pro|mswdev.fleet-monitor'] = [{ line: 'something else' }, { line: `FLEETMON1 ${JSON.stringify({ v: 1, r: 'ab', q: 1, t: NOW - 3000, iv: 5000, n: 8, c: 63.4, mt: 64 * GB, mf: 1, mm })}` }]
  advance(60000)
  cli.calls.length = 0
  snap = await read(true)
  // The server's clock (collectedAt = NOW) judges the reading, not this Mac's, which has moved on a minute.
  paired = snap.hosts.find((h) => h.key === 'env-pro')!
  assert.deepEqual([paired.system!.cpu, paired.system!.source], [63, 'fleet-monitor'])
  assert.deepEqual([paired.memory!.inUse!.used, paired.memory!.inUse!.percent], [20 * GB, 31])
  assert.deepEqual(snap.hosts[0].system!.history.map((p) => p.cpu), [42, 80])
  assert.equal(snap.hosts[0].system!.readAt, snap.hosts[0].system!.history[1].at)
  assert.ok(cli.calls.some((c) => c.join(' ') === 'plugin logs mswdev.fleet-monitor --environment env-pro'))
  assert.ok(!cli.calls.some((c) => c[0] === 'plugin' && !c.includes('--environment')), 'this Mac is measured directly, its plugin log is not read')

  // Agent Board on the server wins over Fleet Monitor; a stale line counts as no reading.
  plugins['env-pro'] = [{ pluginKey: 'mswdev.fleet-monitor', status: 'running' }, { pluginKey: 'robithyusuf.agent-board', status: 'running' }]
  logs['env-pro|robithyusuf.agent-board'] = [{ line: `AGENTBOARD1 ${JSON.stringify({ v: 1, r: 'cd', q: 9, t: NOW - 1000, iv: 5000, n: 8, c: 12.2 })}` }]
  advance(11 * MIN)
  snap = await read(true)
  paired = snap.hosts.find((h) => h.key === 'env-pro')!
  assert.deepEqual([paired.system!.cpu, paired.system!.source], [12, 'agent-board'])
  assert.equal(paired.memory?.inUse, undefined, 'that line carried no RAM figures: none are shown')
  logs['env-pro|robithyusuf.agent-board'] = [{ line: `AGENTBOARD1 ${JSON.stringify({ v: 1, r: 'cd', q: 10, t: NOW - 60000, iv: 5000, n: 8, c: 99 })}` }]
  logs['env-pro|mswdev.fleet-monitor'] = []
  advance(INTERVALS.memoryDevices)
  snap = await read(true)
  assert.equal(snap.hosts.find((h) => h.key === 'env-pro')!.system!.cpu, null, 'a reading a minute old on the server\'s clock is not shown')

  advance(31 * MIN)
  snap = await read()
  assert.equal(snap.hosts[0].system!.history.length, 1, 'readings older than 30 minutes are dropped')
})

test('a running session Orca lists without its terminal address: found by its tab, green when on screen (seen 11 Dec 2026)', async () => {
  // worktree ps: hasLivePty true, no address. terminal list: its tab and leaf, connected.
  let rows: Record<string, unknown>[] = []
  const cli = fakeCli({
    environments: [],
    focused: () => 'term_live',
    terminals: () => rows,
    ps: { local: ps([worktree({ id: 'w1', active: true, agents: [{ ...agent({ pane: 'tabA:leafA', state: 'done', address: null }), hasLivePty: true }] })]) }
  })
  let t = NOW
  const board = createBoard({ run: cli, store: memoryStore(), now: () => t, localLabel: 'M1 Max', post: () => undefined, statusBar: () => undefined, log: () => undefined })
  const snap = async () => board.snapshotFor({ watch: true })
  await board.tick()
  assert.deepEqual((await snap()).here, [], 'its terminal is not known yet')
  // The same screen; Orca's terminal list now names the tab's terminal. Before, the board kept
  // its first answer for as long as the screen did not change.
  rows = [{ handle: 'term_live', tabId: 'tabA', leafId: 'leafA', connected: true, orphaned: false }]
  for (let i = 0; i < 4; i++) {
    t += 5000
    await board.tick()
  }
  const after = await snap()
  assert.deepEqual(after.here, ['local|tabA:leafA'])
  const card = after.cards.find((c) => c.key === 'local|tabA:leafA')!
  assert.equal(card.canOpen, true, 'its terminal can be shown again')
  assert.equal(card.sleeping, undefined, 'a connected terminal is not asleep')
})
