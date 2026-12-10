import { assert, test } from 'orca/testing'
import { activateWorkspace, assertAllowed, createCliRunner, parseAnswer, setWorkspaceStatus, showTerminal, switchTerminal } from './cli'
import { parseMemory, parseRepoIcons, visibleTerminalsOf } from './cli'
import { fakeCli } from './testing/fixtures'

test('a workspace is activated by an Orca selector only, never a folder one', () => {
  const run = fakeCli({ environments: [] })
  assert.throws(() => activateWorkspace(run, 'folder:abc'), /Unexpected workspace/)
  assert.throws(() => activateWorkspace(run, '--environment'), /Unexpected workspace/)
})

test('only reading, switching and setting a board status are allowed', () => {
  assertAllowed(['worktree', 'ps', '--limit', '1000'])
  assertAllowed(['environment', 'list'])
  assertAllowed(['terminal', 'switch', '--terminal', 'term_1'])
  assertAllowed(['bot', 'chats', 'open', 's-1', '--bot', 'Tukang Bot', '--focus', '--environment', 'env-1', '--json'])
  assert.throws(() => assertAllowed(['bot', 'chats', '--bot', 'Tukang Bot']), /only runs orca bot chats open/)
  assert.throws(() => assertAllowed(['bot', 'reply', '--text', 'x']), /does not run/)
  assert.throws(() => assertAllowed(['bot', 'chats', 'open', 's-1', '--bot', 'x', '--message', 'hi']), /does not pass --message/)
  assertAllowed(['worktree', 'activate', '--worktree', 'identity:wt2:local:x', '--json'])
  assert.throws(() => assertAllowed(['worktree', 'activate', '--worktree', 'x', '--environment', 'srv']), /does not pass --environment/)
  assertAllowed(['worktree', 'set', '--worktree', 'identity:x', '--workspace-status', 'in-review'])
  assertAllowed(['terminal', 'show', '--terminal', 'term_1'])
  assertAllowed(['orchestration', 'run-list', '--full'])
  assertAllowed(['orchestration', 'worker-list', '--terminal-state', 'active', '--limit', '100', '--full'])
  assert.throws(() => assertAllowed(['orchestration', 'send', '--to', 't', '--body', 'hi']))
  assert.throws(() => assertAllowed(['orchestration', 'worker-stop', '--dispatch', 'x']))
  assert.throws(() => assertAllowed(['orchestration', 'deny', '--dispatch', 'x']))
  assert.throws(() => assertAllowed(['orchestration', 'reply', '--id', 'x']))
  assert.throws(() => assertAllowed(['terminal', 'send', '--terminal', 't', '--text', 'hi']))
  assert.throws(() => assertAllowed(['terminal', 'close', '--terminal', 't']))
  assert.throws(() => assertAllowed(['worktree', 'rm', '--worktree', 'x']))
  assert.throws(() => assertAllowed(['worktree', 'set', '--worktree', 'x', '--comment', 'hi']))
  assert.throws(() => assertAllowed(['worktree', 'set', '--worktree', 'x', '--display-name', 'y']))
  // A new agent in a workspace, never with a prompt or another option.
  assertAllowed(['agent', 'launch', '--agent', 'claude', '--worktree', 'identity:x', '--focus', '--environment', 'env-1'])
  assert.throws(() => assertAllowed(['agent', 'launch', '--agent', 'claude', '--worktree', 'x', '--prompt', 'hi']))
  assert.throws(() => assertAllowed(['agent', 'launch', '--agent', 'claude', '--model', 'm']))
  assert.throws(() => assertAllowed(['agent', 'send', '--id', 'x', '--text', 'hi']))
})

test('the real runner refuses a disallowed command without starting a process', async () => {
  const run = createCliRunner('/nonexistent/orca')
  const answer = await run(['terminal', 'send'], 1000)
  assert.equal(answer.ok, false)
  assert.equal(answer.error?.code, 'not_allowed')
})

test('values that could become options are refused', async () => {
  const run = fakeCli({})
  assert.throws(() => switchTerminal(run, '--evil', null))
  assert.throws(() => showTerminal(run, '-x', null))
  assert.throws(() => setWorkspaceStatus(run, 'identity:x', 'in review', null))
  assert.throws(() => setWorkspaceStatus(run, '-x', 'todo', null))
  assert.equal(run.calls.length, 0)
})

test('paired servers are addressed with --environment', async () => {
  const run = fakeCli({})
  await switchTerminal(run, 'term_1', 'env-1')
  await setWorkspaceStatus(run, 'identity:wt2:local:a', 'in-review', 'env-1')
  assert.deepEqual(run.calls, [
    ['terminal', 'switch', '--terminal', 'term_1', '--environment', 'env-1'],
    ['worktree', 'set', '--worktree', 'identity:wt2:local:a', '--workspace-status', 'in-review', '--environment', 'env-1']
  ])
})

test('answers are parsed, errors keep Orca\'s code', () => {
  assert.deepEqual(parseAnswer('{"ok":true,"result":{"a":1}}'), { ok: true, result: { a: 1 }, error: null })
  const offline = parseAnswer('{"ok":false,"error":{"code":"remote_runtime_unavailable","message":"no"}}')
  assert.equal(offline.error?.code, 'remote_runtime_unavailable')
  assert.equal(parseAnswer('not json').error?.code, 'bad_output')
})

test('RAM: the machine, and each agent terminal by its pane key', () => {
  const mem = parseMemory({
    host: { totalMemory: 64, usedMemory: 32, memoryUsagePercent: 49.0000001 },
    worktrees: [{ sessions: [{ paneKey: 'p1', memory: 10 }, { paneKey: 'p2', memory: 0 }] }, { sessions: [{ paneKey: 'p1', memory: 5 }] }]
  })
  assert.deepEqual(mem, { host: { used: 32, total: 64, percent: 49, kind: 'used' }, panes: { p1: 15 }, system: null, at: null }, 'no core count, no system figures')
  assert.deepEqual(parseMemory(null), { host: null, panes: {}, system: null, at: null })
  assert.equal(parseMemory({ collectedAt: 1796657193996 }).at, 1796657193996, 'the machine\'s own time of the reading')
})

test('CPU: cores, load, Orca itself and the three busiest workspaces, from the same answer', () => {
  const mem = parseMemory({
    host: { totalMemory: 64, usedMemory: 32, cpuCoreCount: 10, loadAverage1m: 7.8 },
    app: { cpu: 8.7, memory: 2000 },
    worktrees: [
      { worktreeName: 'quiet', repoName: 'docs', cpu: 0, memory: 0 },
      { worktreeName: 'b', repoName: 'shop', cpu: 2.8, memory: 900 },
      { worktreeName: 'a', repoName: 'shop', cpu: 87.1, memory: 1800 },
      { worktreeName: 'x'.repeat(500), repoName: 7, cpu: 'lots', memory: 400 },
      { worktreeName: 'c', repoName: 'api', cpu: 1.9, memory: 4800 }
    ]
  })
  assert.deepEqual(mem.system?.cores, 10)
  assert.equal(mem.system?.load1, 7.8)
  assert.deepEqual(mem.system?.orca, { cpu: 8.7, memory: 2000 })
  assert.deepEqual(
    mem.system?.busiest.map((w) => [w.project, w.name.length, w.cpu]),
    [['shop', 1, 87.1], ['shop', 1, 2.8], ['api', 1, 1.9]],
    'most CPU first; idle ones left out; odd values read as nothing'
  )
  const odd = parseMemory({ host: { cpuCoreCount: 4, loadAverage1m: -3 }, worktrees: [{ worktreeName: 'y'.repeat(500), repoName: null, cpu: 0, memory: 5 }] })
  assert.equal(odd.system?.load1, 0)
  assert.equal(odd.system?.busiest[0].name.length, 120, 'names are cut short')
  assert.equal(odd.system?.busiest[0].project, '')
})

test('project icons: its own favicon or upload; never a GitHub avatar or a link', () => {
  const icons = parseRepoIcons({
    repos: [
      { id: 'a', repoIcon: { type: 'image', source: 'file', src: 'data:image/png;base64,AAAA' } },
      { id: 'b', repoIcon: { type: 'image', source: 'upload', src: 'data:image/webp;base64,BBBB' } },
      { id: 'c', repoIcon: { type: 'image', source: 'github', src: 'https://github.com/x.png?size=64' } },
      { id: 'd', repoIcon: { type: 'image', source: 'file', src: 'javascript:alert(1)' } },
      { id: 'e', repoIcon: { type: 'image', source: 'file', src: `data:image/png;base64,${'A'.repeat(800_000)}` } },
      { id: 'f' }
    ]
  })
  assert.deepEqual(Object.keys(icons), ['a', 'b'])
})

test('on screen: the open tab of every pane group, all its panes; hidden tabs are not', () => {
  const term = (handle: string) => ({ type: 'terminal', handle })
  const layout = {
    visualLayouts: [
      {
        root: {
          type: 'split',
          first: { type: 'group', activeTabId: 't2', tabs: [{ tabId: 't1', panes: term('hidden') }, { tabId: 't2', panes: { type: 'split', first: term('a'), second: term('b') } }] },
          second: { type: 'group', activeTabId: 't3', tabs: [{ tabId: 't3', panes: term('c') }] }
        }
      }
    ]
  }
  assert.deepEqual(visibleTerminalsOf(layout), ['a', 'b', 'c'])
  assert.deepEqual(visibleTerminalsOf({}), [])
})
