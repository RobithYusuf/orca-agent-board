import { assert, test } from 'orca/testing'
import { newGitUi } from './git-view'
import type { Card, Snapshot } from '../src/protocol'
import { DEFAULT_SYNC } from '../src/protocol'
import { agoText, durationText, texts } from '../src/i18n'
import { bytes, bytesShort, cardMeta, cardPlace, DEFAULT_PREFS, filtersActive, normalizePrefs, ramFigure, readable, render, treeGroups, visibleCards, workspaceItems, type UiState } from './view'

const NOW = Date.UTC(2026, 11, 7, 12)

function card(key: string, column: Card['column'], extra: Partial<Card> = {}): Card {
  return {
    key: `local|${key}`,
    hostKey: 'local',
    workspaceKey: 'local|w1',
    project: 'api',
    workspace: 'w1',
    workspaceNote: '',
    activity: '',
    activityKind: '',
    repoKey: 'local|repo1',
    memory: 0,
    branch: 'main',
    agent: 'claude',
    title: `Sesi ${key}`,
    lastMessage: 'Selesai <b>tebal</b>',
    prompt: 'tolong',
    column,
    state: column === 'needs' ? 'waiting' : column === 'done' ? 'done' : 'working',
    interrupted: false,
    listed: true,
    lastActiveAt: NOW - 5 * 60000,
    stateSince: NOW - 5 * 60000,
    canOpen: true,
    subagents: 0,
    parentKey: null,
    runKey: null,
    waiting: false,
    ...extra
  }
}

function snapshot(cards: Card[]): Snapshot {
  return {
    generatedAt: NOW,
    hosts: [
      { key: 'local', name: 'local', label: 'M1 Max', color: 0, state: 'online', readAt: NOW },
      { key: 'env-pro', name: 'm1-pro', label: 'M1 Pro', color: 1, state: 'online', readAt: NOW },
      { key: 'env-m4', name: 'm4pro', label: 'M4 Pro', color: 2, state: 'offline', error: 'gone', readAt: null }
    ],
    cards,
    workspaces: [{ key: 'local|w1', hostKey: 'local', project: 'api', workspace: 'w1', branch: 'main', boardStatus: 'in-progress', column: 'needs', lastActiveAt: NOW }],
    runs: [],
    here: [],
    icons: {},
    git: {},
    config: { devices: {}, sync: DEFAULT_SYNC, language: 'id', notify: true, highlight: 'visible', gitPreview: true },
    syncError: null,
    lastBatchId: null,
    star: { cli: false, done: false }
  }
}

function ui(over: Partial<UiState> = {}): UiState {
  return {
    snapshot: snapshot([card('a', 'needs'), card('b', 'done'), card('c', 'running', { listed: false })]),
    prefs: { ...DEFAULT_PREFS },
    popover: null,
    settings: false,
    expanded: new Set(),
    now: NOW,
    error: null,
    notice: null,
    tidy: { phase: 'idle', changes: [] },
    logOpen: false,
    log: [],
    advancedOpen: false,
    colorPicker: null,
    ...over
  }
}

test('the first view is simple: four columns, devices, three closed icons, no popover or details', () => {
  const html = render(ui())
  for (const label of ['Perlu kamu', 'Sedang jalan', 'Tanpa update', 'Selesai']) assert.ok(html.includes(label), label)
  assert.ok(html.includes('aria-label="Filter"'))
  assert.ok(html.includes('aria-label="Tampilan"'))
  assert.ok(html.includes('aria-label="Pengaturan"'))
  assert.ok(!html.includes('class="popover"'))
  assert.ok(!html.includes('class="details"'))
  assert.equal((html.match(/aria-expanded="true"/g) ?? []).length, 0)
  assert.match(html, /data-action="toggle-devices"[^>]*aria-expanded="false" data-warn="true"><svg class="icon"/, 'devices are one laptop icon, marked while one is offline')
  assert.match(html, /aria-label="Perangkat: M1 Max terhubung, M1 Pro terhubung, M4 Pro offline"/)
  assert.ok(!html.includes('class="strip"'))
})

test('the device button opens the list: status and show or hide its cards', () => {
  const html = render(ui({ popover: 'devices' }))
  assert.ok(html.includes('data-action="filter-host" data-host="env-m4" checked><span class="dot is-offline"></span><span class="dev-name">M4 Pro</span><span class="dev-state is-offline" data-gx-tip="gone">offline</span>'))
  const hidden = render(ui({ prefs: { ...DEFAULT_PREFS, hostsOff: ['env-pro'] }, popover: 'devices' }))
  assert.ok(hidden.includes('data-host="env-pro" ><span class="dot is-online">'), 'a hidden device is unticked')
  assert.ok(!/data-action="toggle-filter"[^>]*data-active="true"/.test(hidden), 'the Filter icon is for project and cleared sessions')
})

test('settings: each device is one line, its name readable in the box, the status on the right', () => {
  const html = render(ui({ settings: true }))
  assert.ok(html.includes('value="M1 Max" data-action="set-label" data-host="local"'))
  assert.match(html, /<span class="device-where">Mac ini<\/span><span class="device-state is-online">/)
  assert.ok(!html.includes('<span class="device-where">m1-pro</span>'), 'a server name that only repeats its label is left out')
  assert.ok(html.includes('<span class="device-state is-offline" data-gx-tip="gone">'))
})

test('cleared sessions are hidden until the filter asks for them', () => {
  assert.ok(!render(ui()).includes('Sesi c'))
  assert.ok(render(ui({ prefs: { ...DEFAULT_PREFS, showCleared: true } })).includes('Sesi c'))
})

test('text from agents is escaped', () => {
  const html = render(ui())
  assert.ok(!html.includes('<b>tebal</b>'))
  assert.ok(html.includes('&lt;b&gt;tebal&lt;/b&gt;'))
})

test('details open only for the expanded card', () => {
  const html = render(ui({ expanded: new Set(['local|a']) }))
  assert.equal((html.match(/class="details"/g) ?? []).length, 1)
  assert.ok(html.includes('Permintaan terakhir'))
})

test('per project groups and per workspace cards', () => {
  const byProject = render(ui({ prefs: { ...DEFAULT_PREFS, arrange: 'project' } }))
  assert.ok(byProject.includes('class="groups"'))
  assert.ok(byProject.includes('data-project="api"'))
  const state = ui({ prefs: { ...DEFAULT_PREFS, unit: 'workspace' } })
  const items = workspaceItems(state.snapshot!, state.prefs)
  assert.equal(items.length, 1)
  assert.equal(items[0].agents[0].column, 'needs')
  assert.ok(render(state).includes('board: In progress'))
})

test('device filter hides that device\'s cards and marks the device button', () => {
  const base = ui({ prefs: { ...DEFAULT_PREFS, hostsOff: ['local'] } })
  const online = { ...base.snapshot!, hosts: base.snapshot!.hosts.map((h) => ({ ...h, state: 'online' as const })) }
  const html = render({ ...base, snapshot: online })
  assert.ok(!html.includes('Sesi a'))
  assert.match(html, /data-action="toggle-devices"[^>]*data-active="true"/)
})

test('Done shows ten cards a page, with a pager', () => {
  const cards = Array.from({ length: 23 }, (_, i) => card(`d${i}`, 'done', { lastActiveAt: NOW - i * 60000 }))
  const page = (donePage: number) => render(ui({ snapshot: snapshot(cards), donePage }))
  const first = page(0)
  assert.equal((first.match(/class="card is-done/g) ?? []).length, 10)
  assert.ok(first.includes('>1 / 3<') && first.includes('Sesi d0') && !first.includes('Sesi d10<'))
  assert.match(first, /data-action="done-page" data-value="-1"[^>]*disabled/, 'no page before the first')
  const last = page(2)
  assert.equal((last.match(/class="card is-done/g) ?? []).length, 3)
  assert.ok(last.includes('Sesi d22') && last.includes('>3 / 3<'))
  assert.ok(page(9).includes('>3 / 3<'), 'a page past the end shows the last one')
  assert.ok(!render(ui()).includes('class="pager"'), 'no pager for a short column')
  const fitted = render(ui({ snapshot: snapshot(cards), donePageSize: 15 }))
  assert.equal((fitted.match(/class="card is-done/g) ?? []).length, 15, 'as many as fit the screen')
  assert.ok(fitted.includes('>1 / 2<'))
})

test('RAM: per device in the device list, per session in the details', () => {
  const base = ui({ popover: 'devices', expanded: new Set(['local|a']) })
  const snap = base.snapshot!
  const hosts = snap.hosts.map((h) => (h.key === 'local' ? { ...h, memory: { used: 33.7 * 2 ** 30, total: 64 * 2 ** 30, percent: 49, kind: 'used' as const } } : h))
  const cards = snap.cards.map((c) => (c.key === 'local|a' ? { ...c, memory: 1.35 * 2 ** 30 } : c))
  const html = render({ ...base, snapshot: { ...snap, hosts, cards } })
  assert.match(html, /<span class="dev-ram" data-gx-tip="RAM 49%: 33.7 GB dari 64 GB"><span class="ram-bar"><span style="width: 49%"><\/span><\/span><span class="ram-text">33.7 GB \/ 64 GB<\/span>/)
  assert.ok(html.includes('Pemakaian RAM') && html.includes('1.4 GB'))
  assert.equal(bytes(640 * 2 ** 20), '640 MB')
  assert.equal(bytes(5.6 * 2 ** 30), '5.6 GB')
})

test('a project with its own icon shows it in place of the folder', () => {
  const html = render(ui({ repoIcons: { 'local|repo1': 'ri-7' } }))
  assert.ok(html.includes('<span class="repo-icon ri-7" aria-hidden="true"></span><span class="project-name">api</span>'))
  assert.ok(!render(ui()).includes('repo-icon'), 'without one, the folder stays')
})

test('settings: the green marker marks everything on screen, or only one', () => {
  const html = render(ui({ settings: true }))
  assert.ok(html.includes('aria-checked="true" data-action="set-highlight" data-value="visible"'))
  assert.ok(html.includes('Penanda hijau'))
})

test('settings: sync is off, tidy needs a preview first', () => {
  const html = render(ui({ settings: true }))
  assert.ok(html.includes('data-action="sync-enabled"'))
  assert.ok(!html.includes('data-action="sync-enabled" checked'))
  assert.ok(html.includes('Rapikan board…'))
  assert.ok(!html.includes('data-action="tidy-apply"'))
  const preview = render(
    ui({ settings: true, tidy: { phase: 'preview', changes: [{ workspaceKey: 'local|w1', hostKey: 'local', workspace: 'w1', project: 'api', from: 'in-progress', to: 'in-review' }] } })
  )
  assert.ok(preview.includes('Terapkan (1)'))
  assert.ok(preview.includes('In progress → In review'))
})

test('kanban is the default; the tree is one small icon away', () => {
  const html = render(ui())
  assert.ok(html.includes('data-value="kanban" aria-pressed="true"'))
  assert.ok(html.includes('data-value="tree" aria-pressed="false"'))
  assert.ok(!html.includes('class="tree"'))
})

test('tree: coordinator on top, its workers under it, grouped by run then project', () => {
  const coordinator = card('c', 'running', { title: 'Koordinator', runKey: 'local|run_1', subagents: 2 })
  const w1 = card('w1', 'needs', { title: 'Worker B', parentKey: 'local|c', runKey: 'local|run_1', hostKey: 'env-pro', key: 'env-pro|w1' })
  const w2 = card('w2', 'done', { title: 'Worker A', parentKey: 'local|c', runKey: 'local|run_1' })
  const lone = card('l', 'done', { title: 'Sendiri', project: 'web' })
  const snap = { ...snapshot([coordinator, w1, w2, lone]), runs: [{ key: 'local|run_1', hostKey: 'local', title: 'Bangun fitur X' }] }
  const state = ui({ snapshot: snap, prefs: { ...DEFAULT_PREFS, mode: 'tree' } })
  const groups = treeGroups(snap, state.prefs)
  assert.deepEqual(groups.map((g) => [g.key, g.open]), [
    ['run:local|run_1', true],
    ['project:web', false]
  ])
  assert.deepEqual(groups[0].roots.map((r) => r.card.title), ['Koordinator'])
  assert.deepEqual(groups[0].roots[0].children.map((n) => n.card.title), ['Worker A', 'Worker B'], 'workers keep their place by name')
  const html = render(state)
  assert.ok(html.includes('data-value="tree" aria-pressed="true"'))
  assert.ok(html.includes('Bangun fitur X'))
  assert.ok(html.includes('class="branch"'))
  assert.ok(html.includes('M1 Pro'), 'device label stays on every card')
  assert.ok(!html.includes('Sendiri'), 'a finished group starts closed')
  assert.ok(!html.includes('aria-label="Tampilan"'), 'kanban-only options hide in the tree')
  const opened = render({ ...state, prefs: { ...state.prefs, treeToggled: ['project:web'] } })
  assert.ok(opened.includes('Sendiri'))
})

test('tree: a worker whose coordinator is filtered out becomes a root of its run', () => {
  const coordinator = card('c', 'running', { runKey: 'local|run_1' })
  const worker = card('w', 'running', { parentKey: 'local|c', runKey: 'local|run_1', hostKey: 'env-pro', key: 'env-pro|w', title: 'Worker' })
  const snap = { ...snapshot([coordinator, worker]), runs: [{ key: 'local|run_1', hostKey: 'local', title: 'Run' }] }
  const groups = treeGroups(snap, { ...DEFAULT_PREFS, mode: 'tree', hostsOff: ['local'] })
  assert.deepEqual(groups.map((g) => [g.key, g.roots.map((r) => r.card.title)]), [['run:local|run_1', ['Worker']]])
})

test('a click shows "membuka…" while Orca switches, then "✓ dibuka"', () => {
  const opening = render(ui({ opening: 'local|a' }))
  assert.ok(opening.includes('membuka…'))
  assert.ok(opening.includes('aria-busy="true"'))
  assert.equal((opening.match(/is-opening/g) ?? []).length, 1)
  const opened = render(ui({ opened: 'local|a' }))
  assert.ok(opened.includes('✓ dibuka'))
  assert.ok(!opened.includes('membuka…'))
})

test('where a session lives sits on top: project › workspace; repeats are left out', () => {
  const strip = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, '[icon]').replace(/<[^>]+>/g, '')
  const named = card('a', 'running', { workspace: 'Plugin Agent Board', project: 'orca-agent-board', branch: 'main' })
  assert.equal(strip(cardPlace(named, true)), '[icon]orca-agent-board›Plugin Agent Board')
  assert.equal(strip(cardPlace(named, false)), '[icon]Plugin Agent Board', 'the group heading names the project')
  assert.equal(strip(cardMeta(named)), 'main[icon]Claude')
  assert.ok(cardMeta(named).includes('class="agent-icon"'), 'the agent name comes with its mark')
  const omp = cardMeta(card('o', 'running', { agent: 'omp' }))
  assert.ok(omp.includes('viewBox="0 0 64 64"') && omp.includes('url(#agent-omp-gradient)'), "OMP gets Orca's gradient π, not the robot")
  assert.ok(cardMeta(card('x', 'running', { agent: 'something-new' })).includes('M12 8V4H8'), 'an unknown agent gets the robot')
  assert.ok(!cardMeta(named).includes('·'), 'no separator dots')
  const worktree = card('b', 'running', { workspace: 'admin-redesign', project: 'backend', branch: 'ada/admin-redesign' })
  assert.equal(strip(cardMeta(worktree)), '[icon]Claude', 'a branch that repeats the workspace is left out')
  const root = card('c', 'done', { workspace: 'projects', project: 'projects', branch: null })
  assert.equal(strip(cardPlace(root, true)), '[icon]projects')
  assert.equal(cardPlace(root, false), '', 'nothing left to say under its own project heading')
  const html = render(ui())
  assert.ok(html.indexOf('class="card-place"') < html.indexOf('class="card-title"'), 'the place comes before the title')
})

test('running agents carry a live dot: by the time on the kanban, in the pill on the tree', () => {
  const kanban = render(ui({ snapshot: snapshot([card('r', 'running'), card('b', 'done')]) }))
  const article = (html: string, key: string) => {
    const start = html.indexOf(`data-key="${key}"`)
    assert.ok(start >= 0, key)
    return html.slice(start, html.indexOf('</article>', start))
  }
  assert.ok(article(kanban, 'local|r').includes('class="live"'), 'the running card pulses')
  assert.ok(!article(kanban, 'local|b').includes('class="live"'), 'a finished card does not')
  const doneStart = kanban.indexOf('data-key="local|b"')
  assert.ok(!kanban.slice(doneStart, kanban.indexOf('</article>', doneStart)).includes('class="live"'), 'a finished card does not')
  const tree = render(ui({ snapshot: snapshot([card('r', 'running'), card('b', 'done')]), prefs: { ...DEFAULT_PREFS, mode: 'tree' } }))
  assert.ok(tree.includes('<span class="pill pill-running"><span class="live" aria-hidden="true"></span>Sedang jalan</span>'))
  assert.equal((tree.match(/class="live"/g) ?? []).length, (tree.match(/pill-running/g) ?? []).length, 'one pulse per running card, not two')
})

test('the device name sits on the right of the last line', () => {
  const html = render(ui())
  const start = html.indexOf('data-key="local|a"')
  const meta = html.slice(html.indexOf('class="card-meta"', start), html.indexOf('</button>', start))
  assert.ok(meta.indexOf('class="device"') > meta.indexOf('class="meta-text"'), 'after branch and agent')
})

test('status accent on active cards; finished cards on the kanban are two quiet lines', () => {
  const html = render(ui({ snapshot: snapshot([card('n', 'needs', { lastMessage: 'Tanya' }), card('r', 'running', { lastMessage: 'Kerja' }), card('d', 'done', { lastMessage: 'Beres' })]) }))
  const article = (key: string) => {
    const start = html.lastIndexOf('<article', html.indexOf(`data-key="${key}"`))
    return html.slice(start, html.indexOf('</article>', start))
  }
  assert.match(article('local|n'), /class="card is-needs/)
  assert.match(article('local|r'), /class="card is-running/)
  const done = article('local|d')
  assert.ok(done.includes('is-compact') && !done.includes('card-msg'), 'no message line on a finished card')
  assert.ok(done.includes('class="where"') && done.includes('class="device"'), 'still says where and on which device')
  assert.ok(article('local|r').includes('Kerja'), 'active cards keep their last message')
  const tree = render(ui({ snapshot: snapshot([card('d', 'done')]), prefs: { ...DEFAULT_PREFS, mode: 'tree', treeToggled: ['project:api'] } }))
  assert.ok(tree.includes('data-key="local|d"'), 'the finished group is open')
  assert.ok(!tree.includes('is-compact'), 'the tree keeps full cards')
})

test('the session you are on stays green', () => {
  const base = ui()
  const html = render({ ...base, snapshot: { ...base.snapshot!, here: ['local|a'] } })
  const start = html.indexOf('data-key="local|a"')
  assert.ok(html.slice(html.lastIndexOf('<article', start), start).includes('is-here'))
  assert.equal((html.match(/is-here/g) ?? []).length, 1, 'only that card')
  assert.ok(html.includes('aria-current="true"'))
  assert.ok(!render(base).includes('is-here'), 'nothing marked when Orca says nothing')
})

test('relative time and durations, in both languages', () => {
  const id = texts('id')
  const en = texts('en')
  assert.equal(agoText(id, NOW - 10_000, NOW), 'baru saja')
  assert.equal(agoText(id, NOW - 5 * 60000, NOW), '5 mnt')
  assert.equal(agoText(id, NOW - 3 * 3600000, NOW), '3 jam')
  assert.equal(agoText(id, NOW - 26 * 3600000, NOW), 'kemarin')
  assert.equal(agoText(en, NOW - 26 * 3600000, NOW), 'yesterday')
  assert.equal(durationText(en, NOW - 20_000, NOW), '<1m')
  assert.equal(durationText(en, NOW - 75 * 60000, NOW), '1h')
  assert.equal(durationText(id, NOW - 12 * 60000, NOW), '12 mnt')
})

test('English unless the settings say Indonesian', () => {
  const base = ui()
  const en = render({ ...base, snapshot: { ...base.snapshot!, config: { ...base.snapshot!.config, language: 'en' } } })
  for (const label of ['Needs you', 'Running', 'No update', 'Done', 'aria-label="Settings"', 'waiting 5m']) assert.ok(en.includes(label), label)
  assert.ok(!en.includes('Perlu kamu'))
  assert.ok(render(base).includes('menunggu 5 mnt'))
})

test('a card says what it waits on or is doing; otherwise the readable part of its last message', () => {
  const html = render(
    ui({
      snapshot: snapshot([
        card('q', 'needs', { activity: 'Which color do you like? (Red · Blue)', activityKind: 'question' }),
        card('p', 'needs', { activity: 'Run rm -rf build', activityKind: 'permission' }),
        card('r', 'running', { activity: 'Inspecting agent fields', activityKind: 'tool', stateSince: NOW - 12 * 60000 }),
        card('m', 'stale', { lastMessage: 'Exit code 1\n## **Build** failed in `api`' })
      ])
    })
  )
  assert.match(html, /<span class="ask-kind">Bertanya<\/span> Which color do you like\? \(Red · Blue\)/)
  assert.match(html, /<span class="ask-kind">Minta izin<\/span> Run rm -rf build/)
  assert.match(html, /<span class="doing-text">Inspecting agent fields<\/span>/)
  assert.ok(html.includes('sudah 12 mnt'), 'a running card tells how long it has run')
  assert.match(html, /<span class="card-msg">Build failed in api<\/span>/)
})

test('readable(): markdown marks dropped; exit codes, JSON and code fences skipped', () => {
  assert.equal(readable('Exit code 0\n{"ok":true}\n```ts\n- **Done**: see [docs](http://x)'), 'Done: see docs')
  assert.equal(readable('> 1. `npm test` passes'), 'npm test passes')
  assert.equal(readable('Exit code 2'), '')
})

test('search: every word must match the title, place, agent or device; the box keeps what was typed', () => {
  const cards = [card('a', 'needs', { title: 'Fix login' }), card('b', 'running', { title: 'Write docs', hostKey: 'env-pro', key: 'env-pro|b' })]
  const found = (query: string) => {
    const html = render(ui({ snapshot: snapshot(cards), query }))
    return ['Fix login', 'Write docs'].filter((t) => html.includes(t))
  }
  assert.deepEqual(found(''), ['Fix login', 'Write docs'])
  assert.deepEqual(found('login'), ['Fix login'])
  assert.deepEqual(found('m1 pro'), ['Write docs'])
  assert.deepEqual(found('claude docs'), ['Write docs'])
  const none = render(ui({ snapshot: snapshot(cards), query: 'zzz "<x>' }))
  assert.ok(none.includes('Tidak ada sesi yang cocok.'))
  assert.ok(none.includes('value="zzz &quot;&lt;x&gt;"'))
  assert.ok(none.includes('data-action="clear-search"'))
  assert.ok(!render(ui()).includes('data-action="clear-search"'))
})

test('settings: language and notifications', () => {
  const html = render(ui({ settings: true }))
  assert.ok(html.includes('aria-checked="true" data-action="set-language" data-value="id"'))
  assert.match(html, /data-action="notify-enabled" checked/)
})

test('each session shows a small RAM chip; a click on it opens a note with its share of the device', () => {
  const base = ui()
  const snap = base.snapshot!
  const hosts = snap.hosts.map((h) => (h.key === 'local' ? { ...h, memory: { used: 32 * 2 ** 30, total: 64 * 2 ** 30, percent: 50, kind: 'used' as const } } : h))
  const cards = snap.cards.map((c) => (c.key === 'local|a' ? { ...c, memory: 1.35 * 2 ** 30 } : c))
  const closed = render({ ...base, snapshot: { ...snap, hosts, cards } })
  assert.ok(closed.includes('<span class="ram-chip" data-tip="local|a">'))
  assert.ok(closed.includes('1.4G</span><span class="device"'), 'right beside the device')
  assert.ok(!closed.includes('class="tip"'))
  const open = render({ ...base, snapshot: { ...snap, hosts, cards }, tip: 'local|a' })
  assert.match(open, /<div class="tip" role="tooltip">.*<strong>1.4 GB<\/strong> RAM.*2% dari 64 GB di M1 Max/s)
  assert.equal(bytesShort(640 * 2 ** 20), '640M')
  assert.equal(bytesShort(12.4 * 2 ** 30), '12G')
  assert.equal(bytesShort(1009 * 2 ** 20), '1.0G')
})

test('the project filter is the board\'s own dropdown, with project icons', () => {
  const closed = render(ui({ popover: 'filter' }))
  assert.ok(!closed.includes('<select'))
  assert.match(closed, /class="dd-button" id="filter-project" data-action="toggle-dropdown" data-value="project" aria-haspopup="listbox" aria-expanded="false">/)
  assert.ok(!closed.includes('dd-list'))
  const open = render(ui({ popover: 'filter', dropdown: 'project', repoIcons: { 'local|repo1': 'ri-2' } }))
  assert.match(open, /role="option" aria-selected="true" data-action="pick-project" data-value="">/)
  assert.match(open, /data-value="api"><span class="repo-icon ri-2" aria-hidden="true"><\/span><span class="dd-text">api<\/span>/)
})

test('an Orca Bot and a chat get a small mark, and their card says where to open them', () => {
  const base = ui()
  const snap = base.snapshot!
  const cards = snap.cards.map((c) => (c.key === 'local|a' ? { ...c, canOpen: false, chat: true, bot: 'Lead' } : c.key === 'local|b' ? { ...c, canOpen: false, chat: true } : c))
  const html = render({ ...base, snapshot: { ...snap, cards } })
  assert.ok(html.includes('<span class="flag" data-gx-tip="Orca Bot: buka dari bagian Bots di sidebar Orca">bot</span>'))
  assert.ok(html.includes('<span class="flag" data-gx-tip="Chat Orca: buka dari sidebar Orca">chat</span>'))
  assert.match(html, /data-card="local\|a" aria-disabled="true"[^>]*data-gx-tip="Orca Bot: buka dari bagian Bots di sidebar Orca"/)
})

test('git preview: a chip on cards on this Mac; a click opens Commits Mini\'s view under the card', () => {
  const base = ui()
  const snap = base.snapshot!
  const a = snap.cards.find((c) => c.key === 'local|a')!
  const SHA = 'a'.repeat(40)
  const summary = { branch: 'main', head: SHA, upstream: 'origin/main', ahead: 2, behind: 0, files: 2 }
  const git = { [a.workspaceKey]: summary }
  const closed = render({ ...base, snapshot: { ...snap, git } })
  assert.ok(closed.includes(`<span class="git-chip has-changes" data-git="local|a" data-gx-tip="2 perubahan belum di-commit">`))
  assert.ok(!closed.includes('class="git-panel'))

  const open = newGitUi('local|a', a.workspaceKey, 30)
  open.status = 'ready'
  open.detail = {
    summary,
    changes: [
      { area: 'staged', status: 'A', path: 'src/new.ts', added: 30, removed: 0 },
      { area: 'unstaged', status: 'M', path: 'panel/view.ts', added: 42, removed: 8 }
    ],
    changesTruncated: false,
    commits: [{ sha: SHA, short: 'aaaaaaa', subject: 'Add the RAM chip', at: snap.generatedAt - 2 * 3600 * 1000, author: 'R', parents: [], refs: [{ name: 'main', kind: 'head' }] }],
    hasMore: true
  }
  const html = render({ ...base, snapshot: { ...snap, git }, git: open })
  assert.ok(html.includes('data-git-panel="local|a"'))
  assert.ok(html.includes('<span class="gx-section-label">Perubahan Di-stage</span><span class="gx-section-count">1</span>'))
  assert.ok(html.includes('<span class="gx-section-label">Perubahan</span><span class="gx-section-count">1</span>'))
  assert.match(html, /data-action="git-open-change" data-area="unstaged" data-path="panel\/view.ts"[^>]*>.*<span class="gx-file-name">view.ts<\/span><span class="gx-file-dir">panel<\/span><\/span><span class="gx-counts"[^>]*><span class="gx-added">\+42<\/span><span class="gx-removed">-8<\/span><\/span><span class="gx-status st-M">M<\/span>/)
  assert.ok(html.includes('<span class="gx-section-label">Commit</span><span class="gx-section-count">1+</span>'))
  assert.ok(html.includes('<span class="gx-subject">Add the RAM chip</span><span class="gx-refs"><span class="gx-badge head" data-gx-tip="main">main</span></span>'))
  assert.ok(!/class="gx[^"]*"[^>]* title="/.test(html), 'tooltips in Commits Mini\'s style, not the browser\'s')
  assert.ok(html.includes('data-action="git-unstage-file" data-path="src/new.ts"'))
  assert.ok(html.includes('data-action="git-stage-file" data-path="panel/view.ts"'))
  assert.ok(html.includes('data-action="git-stage-all"') && html.includes('data-action="git-unstage-all"'))
  assert.ok(html.includes('data-action="git-close"'))
  assert.ok(html.includes('data-git-more'), 'more commits load on scroll')

  open.diff = { source: { kind: 'change', area: 'unstaged', path: 'panel/view.ts' }, status: 'ready', diff: { text: '@@ -1 +1 @@\n-old\n+new', truncated: false, shownLines: 3, totalLines: 3 } }
  const diff = render({ ...base, snapshot: { ...snap, git }, git: open })
  assert.ok(diff.includes('data-action="git-close-diff"') && diff.includes('data-action="git-open-tab"'))
  assert.ok(diff.includes('<div class="gx-dl add"><span class="ln"></span><span class="ln">1</span><span class="tx"><span class="sign">+</span>new</span></div>'))

  const doneCards = snap.cards.map((c) => (c.key === 'local|a' ? { ...c, column: 'done' as const } : c))
  assert.ok(render({ ...base, snapshot: { ...snap, cards: doneCards, git } }).includes('data-git="local|a"'), 'done cards have the chip too')
  const off = { ...snap, git, config: { ...snap.config, gitPreview: false } }
  assert.ok(!render({ ...base, snapshot: off }).includes('git-chip'), 'turned off in Settings')
  assert.match(render({ ...base, settings: true }), /data-action="git-enabled" checked/)
})

test('filter exclusions: hidden projects and Orca Bots and chats leave the board; a project picked shows even if hidden', () => {
  const snap = snapshot([card('a', 'running', { project: 'api' }), card('b', 'done', { project: 'projects' }), card('j', 'done', { project: 'Bots', bot: 'Jarvis' }), card('t', 'done', { project: 'chat', chat: true })])
  const keys = (prefs: Partial<typeof DEFAULT_PREFS>) => visibleCards(snap, { ...DEFAULT_PREFS, ...prefs }).map((c) => c.key)
  assert.deepEqual(keys({}), ['local|a', 'local|b', 'local|j', 'local|t'])
  assert.deepEqual(keys({ hiddenProjects: ['projects'] }), ['local|a', 'local|j', 'local|t'])
  assert.deepEqual(keys({ hideBots: true }), ['local|a', 'local|b'])
  assert.deepEqual(keys({ hiddenProjects: ['projects'], project: 'projects' }), ['local|b'])
  assert.ok(filtersActive({ ...DEFAULT_PREFS, hideBots: true }))

  const base = ui({ snapshot: snap, popover: 'filter', dropdown: 'project', prefs: { ...DEFAULT_PREFS, hiddenProjects: ['projects'] } })
  const html = render(base)
  assert.match(html, /<li class="dd-row is-hidden"><button type="button" class="dd-option"[^>]*data-value="projects">.*?<\/button><button type="button" class="dd-hide is-hidden" data-action="toggle-hide-project" data-value="projects" aria-pressed="true"/)
  assert.ok(html.includes('class="hidden-chip" data-action="toggle-hide-project" data-value="projects"'))
  assert.ok(html.includes('data-action="filter-hide-bots"'))
  assert.ok(!/ title="/.test(html), 'every tooltip in Commits Mini\'s style')
})

test('diffs wrap long lines to the card by default; the toggle keeps one line each', () => {
  const base = ui()
  const snap = base.snapshot!
  const a = snap.cards.find((c) => c.key === 'local|a')!
  const git = { [a.workspaceKey]: { branch: 'main', head: null, upstream: null, ahead: 0, behind: 0, files: 1 } }
  const open = newGitUi('local|a', a.workspaceKey, 30)
  open.status = 'ready'
  open.detail = { summary: git[a.workspaceKey], changes: [{ area: 'untracked', status: 'U', path: 'a.py', added: 1, removed: 0 }], changesTruncated: false, commits: [], hasMore: false }
  open.diff = { source: { kind: 'change', area: 'untracked', path: 'a.py' }, status: 'ready', diff: { text: '@@ -0,0 +1 @@\n+x', truncated: false, shownLines: 2, totalLines: 2 } }
  const wrapped = render({ ...base, snapshot: { ...snap, git }, git: open })
  assert.ok(wrapped.includes('class="gx-diff-scroll wrap"') && wrapped.includes('data-action="git-wrap" aria-pressed="true"'))
  const one = render({ ...base, snapshot: { ...snap, git }, git: open, prefs: { ...DEFAULT_PREFS, diffWrap: false } })
  assert.ok(one.includes('class="gx-diff-scroll"') && one.includes('aria-pressed="false"'))
})

test('RAM in Devices has two modes: Orca\'s pressure (default), or RAM in use as Fleet Monitor counts it; no figure is ever guessed', () => {
  const GB = 2 ** 30
  const base = ui({ popover: 'devices' })
  const snap = base.snapshot!
  const hosts = snap.hosts.map((h) =>
    h.key === 'local'
      ? { ...h, memory: { used: 34.6 * GB, total: 64 * GB, percent: 54, kind: 'pressure' as const, inUse: { used: 56.9 * GB, percent: 89, app: 22.2 * GB, wired: 7.8 * GB, compressed: 26.9 * GB, cached: 6.2 * GB } } }
      : { ...h, state: 'online' as const, memory: { used: 6.2 * GB, total: 16 * GB, percent: 39, kind: 'pressure' as const } }
  )
  const [local, paired] = [hosts.find((h) => h.key === 'local')!, hosts.find((h) => h.key !== 'local')!]
  assert.deepEqual(ramFigure(local, 'pressure'), { used: 34.6 * GB, total: 64 * GB, percent: 54 })
  assert.deepEqual(ramFigure(local, 'used'), { used: 56.9 * GB, total: 64 * GB, percent: 89 })
  assert.deepEqual(ramFigure(paired, 'used'), { missing: 'paired' })
  assert.deepEqual(ramFigure({ ...local, memory: { ...local.memory, inUse: undefined } }, 'used'), { missing: 'local' })
  assert.deepEqual(ramFigure({ ...paired, memory: { ...paired.memory, kind: 'used' } }, 'used'), { used: 6.2 * GB, total: 16 * GB, percent: 39 }, 'off a Mac, Orca\'s figure is RAM in use')
  assert.deepEqual(ramFigure({ ...paired, memory: { ...paired.memory, kind: 'free' } }, 'used'), { missing: 'free' })

  const first = render({ ...base, snapshot: { ...snap, hosts } })
  assert.ok(first.includes('data-action="set-ram-mode" data-value="pressure"') && first.includes('aria-checked="true" data-action="set-ram-mode" data-value="pressure"'), 'pressure is the default')
  assert.ok(first.includes('data-gx-tip="Tekanan memori 54%: 34.6 GB dari 64 GB"'))
  assert.ok(first.includes('34.6 GB / 64 GB') && first.includes('6.2 GB / 16 GB'))
  assert.ok(!first.includes('tidak tersedia'))

  const used = render({ ...base, snapshot: { ...snap, hosts }, prefs: { ...DEFAULT_PREFS, ramMode: 'used' } })
  assert.ok(used.includes('56.9 GB / 64 GB'))
  assert.match(used, /data-gx-tip="RAM terpakai 89%: 56.9 GB dari 64 GB\nApp 22.2 GB · Wired 7.8 GB · Terkompresi 26.9 GB\nCache file 6.2 GB \(tidak dihitung\)"/)
  assert.match(used, /<span class="dev-ram is-none" data-gx-tip="RAM terpakai tidak tersedia untuk server berpasangan[^"]*">tidak tersedia<\/span>/)
  assert.ok(used.includes('<p class="hint">RAM terpakai tidak tersedia untuk server berpasangan'), 'the reason is on the page, not only in a tooltip')
  assert.ok(!used.includes('6.2 GB / 16 GB'), 'pressure is not passed off as RAM in use')
})

test('Devices can be pinned: it stays open with nothing else open, and beside Filter', () => {
  const pinned = { ...DEFAULT_PREFS, pinDevices: true }
  const closed = render(ui())
  assert.ok(!closed.includes('data-action="filter-host"'))
  const alone = render(ui({ prefs: pinned }))
  assert.ok(alone.includes('data-action="filter-host"') && alone.includes('data-action="pin-devices" aria-pressed="true"'))
  assert.ok(alone.includes('data-action="toggle-devices"') && /data-action="toggle-devices"[^>]*aria-expanded="true"/.test(alone))
  const withFilter = render(ui({ prefs: pinned, popover: 'filter' }))
  assert.ok(withFilter.includes('data-action="filter-host"') && withFilter.includes('data-action="filter-cleared"'))
  assert.ok(render(ui({ popover: 'devices' })).includes('data-action="pin-devices" aria-pressed="false"'))
})

test('the board ends with a quiet star link: it opens the page, or stars with the GitHub CLI where there is one', () => {
  const html = render(ui())
  assert.match(html, /<\/main><footer class="foot"><button type="button" class="link" data-action="open-repo" data-gx-tip="Membuka halaman project di GitHub">.*Beri bintang di GitHub<\/button><\/footer>$/s)
  assert.ok(!render(ui({ settings: true })).includes('class="foot"'), 'not in Settings')
  const withCli = (star: Snapshot['star'], over: Partial<UiState> = {}) => {
    const base = ui(over)
    return render({ ...base, snapshot: { ...base.snapshot!, star } })
  }
  const cli = withCli({ cli: true, done: false })
  assert.ok(cli.includes('data-action="star-repo"') && !cli.includes('data-action="open-repo"'))
  assert.ok(cli.includes('data-gx-tip="Memberi bintang ke RobithYusuf/orca-agent-board lewat GitHub CLI (gh) kamu"'), 'the tooltip says what a press does')
  const busy = withCli({ cli: true, done: false }, { starring: true })
  assert.ok(busy.includes('Memberi bintang…') && !busy.includes('data-action="star-repo"'), 'no second press while it runs')
  const failed = withCli({ cli: true, done: false }, { starFailed: true })
  assert.ok(failed.includes('Tidak bisa memberi bintang dari sini.') && failed.includes('data-action="open-repo"') && !failed.includes('data-action="star-repo"'))
  const done = withCli({ cli: true, done: true })
  assert.ok(done.includes('Sudah diberi bintang di GitHub. Terima kasih.') && !done.includes('data-action='.concat('"star-repo"')) && !done.includes('data-action="open-repo"'))
})

test('stored preferences: anything missing, of another type or oversized becomes the default', () => {
  assert.deepEqual(normalizePrefs(null), DEFAULT_PREFS)
  assert.deepEqual(normalizePrefs({ mode: 'x', arrange: 3, unit: [], hostsOff: 'local', project: {}, showCleared: 'yes', collapsed: { a: 1 }, treeToggled: 7, ramMode: 'all', diffWrap: 0 }), DEFAULT_PREFS)
  const kept = normalizePrefs({ mode: 'tree', arrange: 'project', unit: 'workspace', hostsOff: ['env-pro', 4, null], project: 'backend', showCleared: true, hiddenProjects: ['infra'], hideBots: true, diffWrap: false, ramMode: 'used', pinDevices: true, collapsed: ['done'], treeToggled: ['g1'], extra: 'dropped' })
  assert.deepEqual(kept, { mode: 'tree', arrange: 'project', unit: 'workspace', hostsOff: ['env-pro'], project: 'backend', showCleared: true, hiddenProjects: ['infra'], hideBots: true, diffWrap: false, ramMode: 'used', pinDevices: true, collapsed: ['done'], treeToggled: ['g1'] })
  const many = normalizePrefs({ collapsed: Array.from({ length: 5000 }, (_, i) => `k${i}`), hiddenProjects: ['x'.repeat(5000), 'ok'] })
  assert.equal(many.collapsed.length, 500)
  assert.deepEqual(many.hiddenProjects, ['ok'])
})
