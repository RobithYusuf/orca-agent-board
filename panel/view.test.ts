import { assert, test } from 'orca/testing'
import { newGitUi, reflow, treeRows } from './git-view'
import type { Card, Snapshot } from '../src/protocol'
import { DEFAULT_SYNC } from '../src/protocol'
import { agoText, durationText, texts } from '../src/i18n'
import { bytes, bytesShort, cardMeta, chatRef, cardPlace, chart, DEFAULT_PREFS, deviceHealth, installCommand, filtersActive, marked, MAX_PINS, normalizePrefs, orderOf, placing, ramFigure, readable, render, sortCards, treeGroups, visibleCards, workspaceItems, type UiState } from './view'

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
  assert.match(html, /data-action="filter-host" data-host="env-m4" aria-label="Tampilkan kartu M4 Pro" checked><button type="button" class="dev-main" data-action="device-details" data-host="env-m4" aria-expanded="false"[^>]*><span class="dev-who"><span class="dot is-offline"><\/span><span class="dev-name">M4 Pro<\/span><\/span><span class="dev-status"><span class="dev-state is-offline" data-gx-tip="gone">offline<\/span><\/span>/)
  assert.match(html, /<div class="dev-row is-bare" style="--dc: var\(--device-\d+\)"><input type="checkbox" data-action="filter-host" data-host="env-m4"/, 'no figures: the state takes their room')
  const hidden = render(ui({ prefs: { ...DEFAULT_PREFS, hostsOff: ['env-pro'] }, popover: 'devices' }))
  assert.match(hidden, /data-host="env-pro" aria-label="[^"]*" ><button/, 'a hidden device is unticked')
  assert.ok(!/data-action="toggle-filter"[^>]*data-active="true"/.test(hidden), 'the Filter icon is for project and cleared sessions')
})

test('settings: each device is one line, its name readable in the box, the status on the right', () => {
  const html = render(ui({ settings: true }))
  assert.ok(html.includes('value="M1 Max" data-action="set-label" data-host="local"'))
  assert.match(html, /<span class="device-where">Mac ini<\/span><span class="device-state is-online">/)
  assert.ok(!html.includes('<span class="device-where">m1-pro</span>'), 'a server name that only repeats its label is left out')
  assert.ok(html.includes('<span class="device-state is-offline" data-gx-tip="gone">'))
})

test('cleared sessions are hidden until the filter asks for them, except the one on screen', () => {
  assert.ok(!render(ui()).includes('Sesi c'))
  assert.ok(render(ui({ prefs: { ...DEFAULT_PREFS, showCleared: true } })).includes('Sesi c'))
  const base = ui()
  const cleared = base.snapshot!.cards.find((c) => c.title === 'Sesi c')!
  const onScreen = render({ ...base, snapshot: { ...base.snapshot!, here: [cleared.key] } })
  assert.ok(onScreen.includes('Sesi c'), 'the session you are looking at shows, green')
  assert.match(onScreen, new RegExp(`class="card [^"]*is-here[^"]*" data-key="${cleared.key.replace('|', '\\|')}"`))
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
  assert.ok(!fitted.includes('class="done-col"'), 'one column: the cards sit in the column itself')
  // Very wide, Done is a list in columns read top to bottom: 15 cards in two columns are 8 and 7.
  const wide = render(ui({ snapshot: snapshot(cards), donePageSize: 15, doneColumns: 2 }))
  const cols = wide.split('class="done-col"').slice(1).map((part) => (part.split('</div>')[0]!.match(/class="card is-done/g) ?? []).length)
  assert.deepEqual(cols, [8, 7])
  assert.ok(wide.indexOf('Sesi d7<') < wide.indexOf('class="done-col"', wide.indexOf('class="done-col"') + 1) && wide.indexOf('Sesi d8<') > wide.indexOf('class="done-col"', wide.indexOf('class="done-col"') + 1), 'the first column ends with the eighth card')
  assert.ok(wide.indexOf('class="pager"') > wide.lastIndexOf('class="done-col"'), 'the pager after the columns')
})

test('RAM: per device in the device list, per session in the details', () => {
  const base = ui({ popover: 'devices', expanded: new Set(['local|a']) })
  const snap = base.snapshot!
  const hosts = snap.hosts.map((h) => (h.key === 'local' ? { ...h, memory: { used: 33.7 * 2 ** 30, total: 64 * 2 ** 30, percent: 49, kind: 'used' as const } } : h))
  const cards = snap.cards.map((c) => (c.key === 'local|a' ? { ...c, memory: 1.35 * 2 ** 30 } : c))
  const html = render({ ...base, snapshot: { ...snap, hosts, cards } })
  assert.match(html, /<span class="dev-ram" data-gx-tip="RAM 49%: 33.7 GB dari 64 GB"><span class="dev-label">RAM<\/span><span class="ram-bar"><span style="width: 49%"><\/span><\/span><span class="ram-text">33.7<span class="ram-unit"> GB<\/span><span class="ram-total"> \/ 64 GB<\/span><\/span><\/span>/)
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
  assert.ok(!html.includes('tree-chart-scroll'), 'indented by default')
  const view = render({ ...state, popover: 'view' })
  assert.ok(view.includes('data-action="set-tree-style" data-value="indent"') && !view.includes('set-arrange'), 'in the tree, View holds the tree shape only')
  const chart = render({ ...state, prefs: { ...state.prefs, treeStyle: 'chart' } })
  assert.ok(chart.includes('<ul class="tree is-chart">') && chart.includes('<div class="tree-chart-scroll" data-chart="local|c"><div class="tree-chart">'))
  assert.equal(normalizePrefs({ treeStyle: 'chart' }).treeStyle, 'chart')
  assert.equal(normalizePrefs({ treeStyle: 'odd' }).treeStyle, 'indent')
  assert.deepEqual(normalizePrefs({ setupFolded: ['memory:feedback', 7] }).setupFolded, ['memory:feedback'], 'closed setup groups are kept with the other preferences')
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
  // The wide view lays a finished card out as one row: its flags must be one element to get a column.
  const flagged = render(ui({ snapshot: snapshot([card('b', 'done', { bot: 'Lead', interrupted: true })]) }))
  assert.match(flagged, /<span class="flags"><span class="flag">[^<]+<\/span><span class="flag"[^>]*>bot<\/span><\/span>/)
  assert.ok(!done.includes('class="flags"'), 'no empty flags element')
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

test('an Orca Bot and a chat get a small mark; a bot chat opens in Orca, another chat says where to open it', () => {
  const base = ui()
  const snap = base.snapshot!
  const cards = snap.cards.map((c) => (c.key === 'local|a' ? { ...c, canOpen: false, chat: true, bot: 'Lead', sessionId: 's-a' } : c.key === 'local|b' ? { ...c, canOpen: false, chat: true, sessionId: 's-b' } : c))
  const html = render({ ...base, snapshot: { ...snap, cards } })
  assert.ok(html.includes('<span class="flag" data-gx-tip="Chat sebuah Orca Bot">bot</span>'))
  assert.ok(html.includes('<span class="flag" data-gx-tip="Chat Orca: buka dari sidebar Orca">chat</span>'))
  const bot = html.match(/<button type="button" class="card-main" data-action="open" data-card="local\|a"[^>]*>/)?.[0] ?? ''
  assert.ok(bot && !bot.includes('aria-disabled'), 'a bot chat is clickable')
  assert.match(bot, /data-gx-tip="Buka sesi di Orca"/)
  assert.match(html, /data-card="local\|b" aria-disabled="true"[^>]*data-gx-tip="Chat Orca: buka dari sidebar Orca"/)
  const noId = render({ ...base, snapshot: { ...snap, cards: cards.map((c) => (c.key === 'local|a' ? { ...c, sessionId: undefined } : c)) } })
  assert.match(noId, /data-card="local\|a" aria-disabled="true"/, 'without its session id a bot chat has nothing to open')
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

  // Branches and worktrees behind the branch icon: a click shows that one's commits, nothing is checked out.
  assert.ok(html.includes('data-action="git-toggle-branches" aria-pressed="false"'))
  open.branchList = {
    status: 'ready',
    value: {
      branches: [
        { ref: 'refs/heads/main', name: 'main', remote: false, current: true },
        { ref: 'refs/heads/feat', name: 'feat', remote: false, current: false, subject: 'Feature', worktree: '/w/feat' },
        { ref: 'refs/remotes/origin/main', name: 'origin/main', remote: true, current: false }
      ],
      worktrees: [
        { path: '/w/repo', branch: 'refs/heads/main', head: SHA, current: true, bare: false, locked: false, prunable: false },
        { path: '/w/feat', branch: 'refs/heads/feat', head: SHA, current: false, bare: false, locked: false, prunable: false }
      ],
      truncated: false
    }
  }
  const listed = render({ ...base, snapshot: { ...snap, git }, git: open })
  assert.ok(listed.includes('data-action="git-toggle-branches" aria-pressed="true"'))
  assert.ok(listed.includes('<span class="gx-section-label">Worktree</span><span class="gx-section-count">2</span>'))
  assert.ok(listed.includes('<span class="gx-section-label">Lokal</span><span class="gx-section-count">2</span>'))
  assert.ok(listed.includes('<span class="gx-section-label">Di server</span><span class="gx-section-count">1</span>'))
  assert.ok(listed.includes('data-action="git-view-branch" data-ref="refs/heads/feat" data-name="feat"'))
  assert.ok(listed.includes('data-action="git-view-branch" data-ref="refs/remotes/origin/main" data-name="origin/main"'))
  assert.ok(!listed.includes('data-ref="refs/heads/main"'), "the workspace's own branch goes back to it, not to a picked view")
  const list = listed.slice(listed.indexOf('data-gx-branches'), listed.indexOf('data-gx-scroll'))
  assert.ok(list.length > 0 && !/checkout|switch/i.test(list.replace(/tidak ada yang di-checkout/g, '')), 'nothing offers to check out')
  open.branchList = null
  open.viewRef = { ref: 'refs/heads/feat', name: 'feat' }
  const viewing = render({ ...base, snapshot: { ...snap, git }, git: open })
  assert.match(viewing, /<span class="gx-where picked"[^>]*>.*<span class="gx-trunc">feat<\/span><button type="button" class="gx-icon-btn tiny" data-action="git-view-head"/)
  open.viewRef = null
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
  // "34.6 GB / 64 GB", in the parts a narrow list can drop.
  const ram = (used: string, total: string) => `${used}<span class="ram-unit"> GB</span><span class="ram-total"> / ${total} GB</span>`
  assert.ok(first.includes(ram('34.6', '64')) && first.includes(ram('6.2', '16')))
  assert.ok(!first.includes('tidak tersedia'))

  const used = render({ ...base, snapshot: { ...snap, hosts }, prefs: { ...DEFAULT_PREFS, ramMode: 'used' } })
  assert.ok(used.includes(ram('56.9', '64')))
  assert.match(used, /data-gx-tip="RAM terpakai 89%: 56.9 GB dari 64 GB\nApp 22.2 GB · Wired 7.8 GB · Terkompresi 26.9 GB\nCache file 6.2 GB \(tidak dihitung\)"/)
  assert.match(used, /<span class="dev-ram is-none" data-gx-tip="RAM terpakai server berpasangan butuh angka dari server itu sendiri[^"]*" aria-label="RAM: tidak tersedia"><span class="dev-label">RAM<\/span><span class="ram-text">—<\/span><\/span>/)
  assert.ok(used.includes('<p class="hint">RAM terpakai server berpasangan butuh angka dari server itu sendiri'), 'the reason is on the page, not only in a tooltip')
  assert.ok(!used.includes(ram('6.2', '16')), 'pressure is not passed off as RAM in use')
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
  const done = withCli({ cli: true, done: true }, { starThanks: true })
  assert.ok(done.includes('Sudah diberi bintang di GitHub. Terima kasih.') && !done.includes('data-action='.concat('"star-repo"')) && !done.includes('data-action="open-repo"'), 'thanked in the visit the star was given')
  const later = withCli({ cli: true, done: true })
  assert.ok(!later.includes('class="foot"'), 'starred before this visit: no footer at all')
})

test('stored preferences: anything missing, of another type or oversized becomes the default', () => {
  assert.deepEqual(normalizePrefs(null), DEFAULT_PREFS)
  assert.deepEqual(normalizePrefs({ mode: 'x', arrange: 3, unit: [], hostsOff: 'local', project: {}, showCleared: 'yes', collapsed: { a: 1 }, treeToggled: 7, ramMode: 'all', diffWrap: 0 }), DEFAULT_PREFS)
  const kept = normalizePrefs({ mode: 'tree', arrange: 'project', unit: 'workspace', hostsOff: ['env-pro', 4, null], project: 'backend', showCleared: true, hiddenProjects: ['infra'], hideBots: true, statuses: ['needs'], diffWrap: false, ramMode: 'used', pinDevices: true, collapsed: ['done'], treeToggled: ['g1'], extra: 'dropped' })
  assert.deepEqual(kept, { mode: 'tree', arrange: 'project', unit: 'workspace', hostsOff: ['env-pro'], project: 'backend', showCleared: true, hiddenProjects: ['infra'], hideBots: true, statuses: ['needs'], diffWrap: false, gitTree: false, ramMode: 'used', pinDevices: true, collapsed: ['done'], treeToggled: ['g1'], treeStyle: 'indent', setupFolded: [], pinned: [] })
  const many = normalizePrefs({ collapsed: Array.from({ length: 5000 }, (_, i) => `k${i}`), hiddenProjects: ['x'.repeat(5000), 'ok'] })
  assert.equal(many.collapsed.length, 500)
  assert.deepEqual(many.hiddenProjects, ['ok'])
})

test('Devices: CPU and RAM under each name, health as Fleet Monitor judges it, details on a click', () => {
  const base = ui({ popover: 'devices' })
  const snap = base.snapshot!
  const point = (minutesAgo: number, cpu: number | null) => ({ at: NOW - minutesAgo * 60000, cpu, pressure: 50, inUse: 60 })
  const system = (cpu: number | null, source: 'here' | 'fleet-monitor' | null = cpu === null ? null : 'here') => ({
    cores: 10, load1: 7.8, cpu, source, orca: { cpu: 9, memory: 2 * 2 ** 30 },
    busiest: [{ name: 'search', project: 'shop', cpu: 87.1, memory: 1.8 * 2 ** 30 }],
    history: [point(20, 30), point(19.5, 40), point(2, 70), point(1.5, cpu)], readAt: NOW - 4000
  })
  const hosts = snap.hosts.map((h) =>
    h.key === 'local'
      ? { ...h, memory: { used: 40 * 2 ** 30, total: 64 * 2 ** 30, percent: 90, kind: 'pressure' as const }, system: system(54) }
      : h.key === 'env-pro'
        ? { ...h, memory: { used: 4 * 2 ** 30, total: 16 * 2 ** 30, percent: 29, kind: 'pressure' as const }, system: system(null) }
        : h
  )
  const html = render({ ...base, snapshot: { ...snap, hosts } })
  assert.match(html, /<span class="dev-age" data-age="\d+">4 dtk lalu<\/span><span class="dev-health is-strained" data-gx-tip="Berat: tekanan memori 90% \(mulai 88%\)\. Sibuk mulai CPU 70%[^"]*"><span class="sig is-strained" aria-hidden="true"><i class="on"><\/i><i class="on"><\/i><i class="on"><\/i><i><\/i><\/span><span class="dev-health-word">Berat<\/span><\/span><\/span>/)
  assert.match(html, /<span class="dev-health is-ok" data-gx-tip="OK: tekanan memori 29%\. Sibuk mulai CPU 70% atau memori 75%, berat mulai 85% atau 88%, kritis mulai 95%\.">/, 'the marks are told where the mark is')
  assert.match(html, /<span class="dev-cpu is-none" data-gx-tip="Tidak ditebak\. Orca hanya melaporkan load average M1 Pro \(7\.8 pada 10 core\)[^"]*" aria-label="CPU: tidak terukur"><span class="dev-label">CPU<\/span><span class="ram-text">—<\/span><\/span>/, 'no CPU figure is made up from the load average')
  assert.ok(html.includes('<p class="hint">— berarti belum terukur. Klik perangkatnya untuk melihat caranya.</p>'), 'the dash is explained on the page, in one short line')
  // One line a device: who, CPU, RAM, health and the arrow, in one button.
  assert.match(html, /<button type="button" class="dev-main" data-action="device-details" data-host="local"[^>]*><span class="dev-who">.*?<\/span><\/span><span class="dev-cpu"[^>]*>.*?<\/span><\/span><span class="dev-ram[^"]*"[^>]*>.*?<\/span><\/span><span class="dev-status">.*?<\/span><\/span><svg class="icon"[^>]*>.*?<\/svg><\/button>/)
  assert.ok(!html.includes('dev-line') && !html.includes('dev-metrics'), 'no second line')
  const inUse = render({ ...base, prefs: { ...DEFAULT_PREFS, ramMode: 'used' }, snapshot: { ...snap, hosts } })
  assert.equal(inUse.split('<p class="hint">— berarti belum terukur.').length, 2, 'one line covers both dashes')
  assert.ok(!inUse.includes('<p class="hint">RAM terpakai server berpasangan butuh'), 'not said twice')
  const unmeasured = render({ ...base, snapshot: { ...snap, hosts: hosts.map((h) => (h.key === 'local' ? { ...h, system: system(null) } : h)) } })
  assert.match(unmeasured, /data-gx-tip="CPU mesin ini sedang tidak bisa diukur, jadi tidak ada angka yang ditampilkan \(bukan perkiraan\)\. 10 core, load 7\.8\."/, 'this machine without a reading: no figure, and no advice meant for a server')
  assert.ok(!html.includes('~'), 'nothing is marked as an estimate, because nothing is one')
  assert.ok(!html.includes('class="dev-detail"'), 'details start closed')

  const open = render({ ...base, device: 'local', snapshot: { ...snap, hosts } })
  assert.match(open, /data-host="local" aria-expanded="true"/)
  assert.match(open, /<div class="dev-chart-head"><span>CPU<\/span><strong>54%<\/strong><span class="muted">terukur<\/span><\/div><span class="chart is-ok">/)
  assert.match(open, /10 core · load 7.8/)
  assert.match(open, /<span class="dev-busy-name">shop › search<\/span><span class="dev-busy-fig"[^>]*>87%<\/span>/)
  assert.ok(open.includes('<p class="hint">Berat: tekanan memori 90% (mulai 88%)</p>'), 'something is off: the detail says which figure')
  assert.ok(!open.includes('<p class="hint">Sibuk mulai'), 'the marks are not repeated as a line in every detail')
  assert.ok(open.includes('<p class="hint">30 menit terakhir, selama panel terbuka.</p>'))

  const pairedOpen = render({ ...base, device: 'env-pro', snapshot: { ...snap, hosts } })
  assert.match(pairedOpen, /<code>orca plugin install RobithYusuf\/orca-agent-board --environment &quot;m1-pro&quot;<\/code><button type="button" class="btn small" data-action="copy-text"/)
  assert.ok(pairedOpen.includes('10 core · load 7.8'), 'the load average is shown as what it is')
  assert.ok(pairedOpen.includes('<p class="hint">CPU dan RAM terpakai butuh Agent Board di M1 Pro. Jalankan di Mac ini, lalu setujui:</p>'), 'what the command is for, in one line')
  assert.ok(!/<p class="hint">(OK|Sibuk|Berat|Kritis):/.test(pairedOpen.split('class="dev-detail"')[1] ?? ''), 'all well: no health line in the detail')
  const pairedUsed = render({ ...base, device: 'env-pro', prefs: { ...DEFAULT_PREFS, ramMode: 'used' }, snapshot: { ...snap, hosts } })
  assert.match(pairedUsed, /<div class="dev-chart-head"><span>Tekanan memori<\/span><strong>29%<\/strong><\/div>/, 'no RAM in use for it: the pressure Orca reports is charted, under its own name')
  assert.equal(installCommand({ ...hosts[1], name: 'my server' }, hosts), 'orca plugin install RobithYusuf/orca-agent-board --environment=env-pro', 'a name that is not plain: the id')
  const fleet = hosts.map((h) => (h.key === 'env-pro' ? { ...h, system: system(63, 'fleet-monitor') } : h))
  const measured = render({ ...base, device: 'env-pro', snapshot: { ...snap, hosts: fleet } })
  assert.match(measured, /data-gx-tip="CPU terpakai di M1 Pro, diukur di sana oleh Fleet Monitor\./)
  assert.ok(measured.includes('<dt>Sumber</dt><dd>Fleet Monitor, berjalan di M1 Pro</dd>') && !measured.includes('class="dev-install"'), 'measured there: the source is named, no install hint')
  const unknown = deviceHealth({ ...hosts[2] })
  assert.equal(unknown, null, 'offline: no level')
})

test('a chart breaks where the panel was closed and ends in a dot', () => {
  const svg = chart([{ at: NOW - 20 * 60000, value: 30 }, { at: NOW - 19 * 60000, value: 40 }, { at: NOW - 2 * 60000, value: 70 }, { at: NOW - 60000, value: null }, { at: NOW - 30000, value: 50 }], NOW, 'busy')
  assert.equal((svg.match(/class="chart-line"/g) ?? []).length, 3, 'a long gap and a missing reading each break the line')
  assert.match(svg, /^<span class="chart is-busy">/)
  assert.match(svg, /class="chart-dot" style="left: 98\.3\d*%; top: 53\.3\d*%/)
  assert.ok(!chart([], NOW, 'ok').includes('chart-dot'))
})

test('copy for a chat: four short lines naming the session, where it runs, and how an agent reaches it', () => {
  const snap = snapshot([])
  const [local, pro] = snap.hosts
  const here = card('a', 'running', { terminal: 'term_a1', sessionId: 'sess-1', prompt: 'Fix the login', lastMessage: 'long reply' })
  assert.equal(
    chatRef(here, local),
    [
      'Orca agent session: Sesi a (claude, running)',
      'Where: api › w1 (branch main) on M1 Max',
      'Terminal: term_a1 · session id sess-1',
      'Reach it: orca terminal read|send --terminal term_a1'
    ].join('\n')
  )
  assert.ok(!chatRef(here, local).includes('Fix the login') && !chatRef(here, local).includes('long reply'), 'no task or reply: the agent reads the terminal')
  const remote = chatRef(card('r', 'done', { hostKey: 'env-pro', key: 'env-pro|r', terminal: 'term_r', branch: 'w1' }), pro)
  assert.equal(remote.split('\n')[1], 'Where: api › w1 on M1 Pro (paired Orca server "m1-pro")')
  assert.match(remote, /--terminal term_r --environment "m1-pro"$/)
  const chat = chatRef(card('c', 'done', { canOpen: false, chat: true, sessionId: 'orca-chat-9' }), local)
  assert.equal(chat.split('\n').slice(2).join('\n'), 'No terminal (an Orca chat) · session id orca-chat-9')

  // On the card: a copy button carrying that text.
  const html = render(ui({ snapshot: { ...snap, cards: [here] } }))
  assert.ok(html.includes('class="copy-ref" data-action="copy-text" data-text="Orca agent session: Sesi a (claude, running)\nWhere:'))
  const copied = render(ui({ snapshot: { ...snap, cards: [here] }, copied: chatRef(here, local) }))
  assert.ok(copied.includes('class="copy-ref is-copied"'))
})

test('an ended session: its notice offers a new agent in its workspace, not a chat or a bot', () => {
  const t = texts('id')
  const gone = card('g', 'done', { canOpen: false })
  const html = render(ui({ snapshot: snapshot([gone]), notice: t.noTerminal, offer: { card: gone.key, text: t.noTerminal } }))
  assert.ok(html.includes('data-action="start-agent" data-card="local|g"'))
  assert.ok(html.includes('Buka agent baru di sini'))
  // Another notice took its place: no button.
  assert.ok(!render(ui({ snapshot: snapshot([gone]), notice: 'lain', offer: { card: gone.key, text: t.noTerminal } })).includes('start-agent'))
  const chat = card('c', 'done', { canOpen: false, chat: true })
  assert.ok(!render(ui({ snapshot: snapshot([chat]), notice: t.noTerminal, offer: { card: chat.key, text: t.noTerminal } })).includes('start-agent'))
  const busy = render(ui({ snapshot: snapshot([gone]), notice: t.noTerminal, offer: { card: gone.key, text: t.noTerminal }, startingAgent: gone.key }))
  assert.ok(busy.includes('aria-busy="true" disabled'))
})

test('an opened commit: its message on one line, the whole of it as a tip; list items rejoined', () => {
  assert.equal(
    reflow('- Git preview: the branch icon lists\n  local and remote branches.\n- Copy icon on every card.\n\n    code stays\n    as it is'),
    '- Git preview: the branch icon lists local and remote branches.\n- Copy icon on every card.\n\n    code stays\n    as it is'
  )
  const base = ui()
  const snap = base.snapshot!
  const a = snap.cards.find((c) => c.key === 'local|a')!
  const git = { [a.workspaceKey]: { branch: 'main', head: 'f'.repeat(40), upstream: null, ahead: 0, behind: 0, files: 0 } }
  const sha = 'f'.repeat(40)
  const open = newGitUi('local|a', a.workspaceKey, 30)
  open.status = 'ready'
  open.detail = { summary: git[a.workspaceKey], changes: [], changesTruncated: false, commits: [{ sha, short: 'fffffff', subject: 'Main work', at: NOW, author: 'Ada', parents: [], refs: [] }], hasMore: false }
  open.expanded.add(sha)
  open.details.set(sha, { status: 'ready', detail: { sha, author: 'Ada', at: NOW, subject: 'Main work', body: 'Why:\nbecause <b>.', files: [], filesTruncated: false } })
  const html = render({ ...base, snapshot: { ...snap, git }, git: open })
  assert.ok(html.includes('<div class="gx-message" data-whole="Main work\nWhy: because &lt;b&gt;.">Why: because &lt;b&gt;.</div>'))
  open.fullMessages.add(sha)
  const full = render({ ...base, snapshot: { ...snap, git }, git: open })
  assert.ok(full.includes('<div class="gx-message full">'), 'opened in full: no tip')
})

test('an unpushed commit carries a small up arrow and says so in its tip', () => {
  const base = ui()
  const snap = base.snapshot!
  const a = snap.cards.find((c) => c.key === 'local|a')!
  const git = { [a.workspaceKey]: { branch: 'main', head: 'a'.repeat(40), upstream: 'origin/main', ahead: 1, behind: 0, files: 0 } }
  const open = newGitUi('local|a', a.workspaceKey, 30)
  open.status = 'ready'
  const commit = (sha: string, subject: string, unpushed: boolean) => ({ sha, short: sha.slice(0, 7), subject, at: NOW, author: 'Ada', parents: [], refs: [], ...(unpushed ? { unpushed: true as const } : {}) })
  open.detail = { summary: git[a.workspaceKey], changes: [], changesTruncated: false, commits: [commit('a'.repeat(40), 'Local', true), commit('b'.repeat(40), 'Pushed', false)], hasMore: false }
  const html = render({ ...base, snapshot: { ...snap, git }, git: open })
  assert.equal(html.split('class="gx-unpushed"').length - 1, 1)
  assert.ok(html.includes('class="gx-unpushed" aria-label="Belum di-push"'))
  assert.ok(html.includes('Belum di-push"') && /data-gx-tip="Local\n[^"]*\nBelum di-push"/.test(html))
})

test('commit badges: a branch and its pushed twin side by side, two at most, the rest as +N', () => {
  const base = ui()
  const snap = base.snapshot!
  const a = snap.cards.find((c) => c.key === 'local|a')!
  const git = { [a.workspaceKey]: { branch: 'main', head: 'a'.repeat(40), upstream: 'origin/main', ahead: 0, behind: 0, files: 0 } }
  const open = newGitUi('local|a', a.workspaceKey, 30)
  open.status = 'ready'
  const refs = [
    { name: 'v1.0', kind: 'tag' as const },
    { name: 'origin/main', kind: 'remote' as const },
    { name: 'HEAD', kind: 'head' as const },
    { name: 'main', kind: 'head' as const },
    { name: 'origin/feat', kind: 'remote' as const }
  ]
  open.detail = { summary: git[a.workspaceKey], changes: [], changesTruncated: false, commits: [{ sha: 'a'.repeat(40), short: 'aaaaaaa', subject: 'Work', at: NOW, author: 'Ada', parents: [], refs }], hasMore: false }
  const html = render({ ...base, snapshot: { ...snap, git }, git: open })
  assert.ok(
    html.includes(
      '<span class="gx-refs"><span class="gx-badge head" data-gx-tip="main">main</span><span class="gx-badge remote" data-gx-tip="origin/main">origin/main</span><span class="gx-more" data-gx-tip="origin/feat, v1.0">+2</span></span>'
    )
  )
})

test('files as a tree: one row for a folder of one folder, folders before files by name, folders fold', () => {
  const files = [{ path: 'src/search/b.ts' }, { path: 'README.md' }, { path: 'public/build/assets/app.css' }, { path: 'src/search/a.ts' }, { path: 'src/z.ts' }]
  const rows = (folded: Set<string> = new Set()) => treeRows(files, 'changes', folded, (f, depth) => `[${f.path}@${depth}]`)
  const html = rows()
  const order = [...html.matchAll(/data-gx-tip="([^"]+)">|\[([^\]]+)\]/g)].map((m) => m[1] ?? m[2])
  assert.deepEqual(order, ['public/build/assets', 'public/build/assets/app.css@1', 'src', 'src/search', 'src/search/a.ts@2', 'src/search/b.ts@2', 'src/z.ts@1', 'README.md@0'])
  assert.ok(html.includes('<span class="gx-file-name">public/build/assets</span></span><span class="gx-dir-count">1</span>'))
  assert.ok(html.includes('data-fold="dir:changes:src" aria-expanded="true"') && html.includes('<span class="gx-dir-count">3</span>'))
  const folded = rows(new Set(['dir:changes:src']))
  assert.ok(folded.includes('data-fold="dir:changes:src" aria-expanded="false"') && !folded.includes('src/search/a.ts'))

  // In the preview: the toggle on the first header, and file rows without their folder beside them.
  const base = ui()
  const snap = base.snapshot!
  const a = snap.cards.find((c) => c.key === 'local|a')!
  const git = { [a.workspaceKey]: { branch: 'main', head: null, upstream: null, ahead: 0, behind: 0, files: 1 } }
  const open = newGitUi('local|a', a.workspaceKey, 30)
  open.status = 'ready'
  open.detail = { summary: git[a.workspaceKey], changes: [{ area: 'unstaged', status: 'M', path: 'src/a.ts', added: 1, removed: 0 }], changesTruncated: false, commits: [], hasMore: false }
  const list = render({ ...base, snapshot: { ...snap, git }, git: open })
  assert.ok(list.includes('data-action="git-toggle-tree"') && list.includes('aria-pressed="false"') && list.includes('<span class="gx-file-dir">src</span>'))
  const tree = render({ ...base, snapshot: { ...snap, git }, git: open, prefs: { ...DEFAULT_PREFS, gitTree: true } })
  assert.ok(tree.includes('aria-pressed="true"') && tree.includes('gx-file-row tree" style="--depth:1"') && !tree.includes('gx-file-dir'))
})

test("a file's history: a clock on tracked files, a bar naming the file with a way back, the graph's lines hidden", () => {
  const base = ui()
  const snap = base.snapshot!
  const a = snap.cards.find((c) => c.key === 'local|a')!
  const git = { [a.workspaceKey]: { branch: 'main', head: 'a'.repeat(40), upstream: null, ahead: 0, behind: 0, files: 2 } }
  const open = newGitUi('local|a', a.workspaceKey, 30)
  open.status = 'ready'
  const commit = (c: string, parents: string[]) => ({ sha: c.repeat(40), short: c.repeat(7), subject: c, at: NOW, author: 'Ada', parents, refs: [] })
  open.detail = {
    summary: git[a.workspaceKey],
    changes: [
      { area: 'unstaged', status: 'M', path: 'src/a.ts', added: 1, removed: 0 },
      { area: 'untracked', status: 'U', path: 'new.ts', added: 1, removed: 0 }
    ],
    changesTruncated: false,
    commits: [commit('a', ['c'.repeat(40)]), commit('b', ['d'.repeat(40)])],
    hasMore: false
  }
  const all = render({ ...base, snapshot: { ...snap, git }, git: open })
  assert.ok(all.includes('data-action="git-history" data-path="src/a.ts"'))
  assert.ok(!all.includes('data-action="git-history" data-path="new.ts"'), 'an untracked file has no history')
  assert.ok(!all.includes('class="gx-history"'))
  open.history = 'src/a.ts'
  const one = render({ ...base, snapshot: { ...snap, git }, git: open })
  assert.ok(one.includes('class="gx-history" role="status"') && one.includes('>Riwayat a.ts</span>') && one.includes('data-action="git-history-clear"'))
  // The full list draws lines between commits; a file's commits are dots alone.
  const lines = (html: string) => (html.slice(html.indexOf('class="gx-commits')).match(/<path d="[^"]*" data-l=/g) ?? []).length
  assert.ok(lines(all) > 0)
  assert.equal(lines(one), 0)
})

test('an asleep session: a moon chip, a wake tip, and the copy says it sleeps', () => {
  const base = ui()
  const snap = base.snapshot!
  const a = snap.cards.find((c) => c.key === 'local|a')!
  const asleep = { ...a, sleeping: true as const, canOpen: true, terminal: 'term_x', memory: 0 }
  const html = render({ ...base, snapshot: { ...snap, cards: snap.cards.map((c) => (c.key === a.key ? asleep : c)) } })
  assert.ok(html.includes('class="sleep-chip" role="img" aria-label="Tidur"'))
  assert.ok(html.includes('is-asleep'))
  assert.ok(html.includes('Tidur: buka di Orca untuk membangunkannya'))
  assert.ok(chatRef(asleep, undefined).includes('term_x (asleep: it wakes when opened in Orca)'))
  assert.ok(!render(base).includes('class="sleep-chip"'))
})

test('an ended session: a power mark and a faded card; a chat or a live one has none', () => {
  const base = ui()
  const snap = base.snapshot!
  const a = snap.cards.find((c) => c.key === 'local|a')!
  const ended = { ...a, canOpen: false, terminal: undefined }
  const html = render({ ...base, snapshot: { ...snap, cards: snap.cards.map((c) => (c.key === a.key ? ended : c)) } })
  assert.ok(html.includes('class="ended-chip" role="img" aria-label="Berakhir"'))
  assert.ok(html.includes('is-ended'))
  const chat = render({ ...base, snapshot: { ...snap, cards: snap.cards.map((c) => (c.key === a.key ? { ...ended, chat: true as const } : c)) } })
  assert.ok(!chat.includes('class="ended-chip"'))
  assert.ok(!render(base).includes('class="ended-chip"') || snap.cards.some((c) => !c.canOpen && !c.chat && !c.bot))
})

const SETUP: import('../src/protocol').ClaudeSetup = {
  workspace: '/Users/a/orca/workspaces/api/w1',
  project: '/Users/a/projects/api',
  model: { value: 'opus', source: 'user' },
  effort: null,
  permissionMode: { value: 'bypassPermissions', source: 'user' },
  memory: [
    { id: 'm:MEMORY.md', title: 'MEMORY.md', description: '', where: '~/.claude/projects/-x/memory/MEMORY.md', size: 300, modifiedAt: NOW - 3600000, kind: '' },
    { id: 'm:prefs.md', title: 'prefs', description: 'Short answers', where: '~/.claude/projects/-x/memory/prefs.md', size: 10, modifiedAt: Date.UTC(2026, 11, 8, 15), kind: 'feedback' },
    { id: 'm:old.md', title: 'old', description: 'From last year', where: '~/.claude/projects/-x/memory/old.md', size: 10, modifiedAt: Date.UTC(2025, 2, 1, 15), kind: '' }
  ],
  instructions: [],
  mcp: [
    { name: 'docs<script>', scope: 'user', transport: 'http', state: 'on' },
    { name: 'fresh', scope: 'project', transport: 'stdio', state: 'ask' },
    { name: 'mail', scope: 'user', transport: 'stdio', state: 'off' }
  ],
  skills: [{ name: 'writer', description: 'Writes', source: 'personal' }],
  plugins: [{ name: 'helper', marketplace: 'market', on: true, installed: true, skills: 1, mcp: 0, hooks: 0 }],
  hooks: [{ event: 'Stop', count: 2, source: 'user' }]
}

test("Claude's setup: a button on local Claude cards only, then rows like Orca's bot settings", () => {
  const board = render(ui({ snapshot: snapshot([card('a', 'running'), card('b', 'running', { agent: 'codex' }), card('c', 'running', { hostKey: 'srv' })]) }))
  assert.equal((board.match(/data-action="setup-open"/g) ?? []).length, 1)
  assert.ok(board.includes('data-action="setup-open" data-card="local|a"'))

  const main = render(ui({ setup: { card: 'local|a', page: 'main', loading: false, data: SETUP } }))
  assert.ok(!main.includes('class="board'), 'the page takes the board\'s place')
  for (const text of ['Setelan Claude', 'Claude Code', 'opus', 'Lewati izin', '3 file', '1 aktif', 'Mac ini', 'Hanya membaca']) assert.ok(main.includes(text), text)
  assert.ok(main.includes('data-action="setup-page" data-page="mcp"'))

  const mcp = render(ui({ setup: { card: 'local|a', page: 'mcp', loading: false, data: SETUP } }))
  assert.ok(mcp.includes('docs&lt;script&gt;'), 'names are escaped')
  for (const text of ['Aktif', 'Belum disetujui', 'Mati', 'Semua project', 'Workspace ini (.mcp.json)']) assert.ok(mcp.includes(text), text)

  const memory = render(ui({ setup: { card: 'local|a', page: 'memory', loading: false, data: SETUP } }))
  assert.ok(memory.includes('Semua worktree repo ini memakainya bersama.'), "a worktree's memory is its repository's")
  assert.ok(memory.includes('data-action="setup-file" data-kind="memory" data-id="m:MEMORY.md"'))
  const at = (title: string) => memory.indexOf(title)
  assert.ok(at('Daftar isi') < at('Masukan') && at('Masukan') < at('Lainnya'), 'the index first, then each kind, files without one last')
  assert.ok(memory.includes('>8 Des<') && memory.includes('>1 Mar 2025<'), 'a date on each file; the year only when it is not this one')

  const where = '~/.claude/projects/-Users-a-projects-api/memory/MEMORY.md'
  const memoryFile = { kind: 'memory' as const, id: 'm:MEMORY.md', title: 'MEMORY.md', where, size: 300, loading: false, text: '---\nname: x\ndescription: Short answers\nmetadata:\n  type: feedback\n---\n# Index\n- [Prefs](prefs.md) <b>hi</b>\n- [Gone](gone.md)', truncated: true }
  const file = render(ui({ setup: { card: 'local|a', page: 'memory', loading: false, data: SETUP, file: memoryFile } }))
  assert.ok(file.includes('>memory / MEMORY.md<'), 'the path in one short line')
  assert.ok(file.includes(`data-action="copy-text" data-text="${where}"`), 'the whole path copies')
  assert.ok(file.includes('<p>Short answers</p>') && file.includes('Masukan'), 'the front matter reads as a summary')
  assert.ok(!file.includes('name: x'), 'not as YAML')
  assert.ok(file.includes('data-action="setup-file" data-kind="memory" data-id="m:prefs.md"'), 'a link to another memory file opens it')
  assert.ok(file.includes('data-gx-tip="gone.md">Gone</span>'), 'a link to nothing known only shows')
  assert.ok(file.includes('&lt;b&gt;hi&lt;/b&gt;') && !file.includes('<b>hi'), 'HTML in a file stays text')
  assert.ok(file.includes('256 KB'))
  const raw = render(ui({ setup: { card: 'local|a', page: 'memory', loading: false, data: SETUP, file: { ...memoryFile, raw: true } } }))
  assert.ok(raw.includes('<pre class="setup-text">---\nname: x'), 'the text as written, one tap away')

  const failed = render(ui({ setup: { card: 'local|a', page: 'main', loading: false, error: 'tidak bisa' } }))
  assert.ok(failed.includes('tidak bisa'))
})

test('a memory file: Edit and Delete under its path; the index cannot be deleted; delete asks first', () => {
  const base = { kind: 'memory' as const, where: '~/m/prefs.md', size: 10, modifiedAt: NOW, loading: false, text: 'Body </textarea>' }
  const view = (file: object) => render(ui({ setup: { card: 'local|a', page: 'memory', loading: false, data: SETUP, file: { id: 'm:prefs.md', title: 'prefs', ...base, ...file } } }))
  const plain = view({})
  assert.ok(plain.includes('data-action="memory-edit"') && plain.includes('data-action="memory-delete-ask"'))
  const index = render(ui({ setup: { card: 'local|a', page: 'memory', loading: false, data: SETUP, file: { id: 'm:MEMORY.md', title: 'MEMORY.md', ...base } } }))
  assert.ok(index.includes('data-action="memory-edit"') && !index.includes('memory-delete-ask'), 'the index is edited, never deleted')
  assert.ok(!view({ truncated: true }).includes('data-action="memory-edit"'), 'a file shown in part is not edited')
  const editing = view({ edit: { draft: 'Body </textarea><b>', saving: false } })
  assert.ok(editing.includes('<textarea class="setup-editor" data-action="setup-draft"'))
  assert.ok(editing.includes('Body &lt;/textarea&gt;&lt;b&gt;</textarea>'), 'the draft stays inside its box')
  assert.ok(editing.includes('data-action="memory-save"') && editing.includes('data-action="memory-cancel"'))
  const asking = view({ confirmDelete: true })
  assert.ok(asking.includes('Hapus &quot;prefs&quot;?') && asking.includes('data-action="memory-delete"'))
})

test('setup lists: a filter box, groups that open and close, filtering opens every group with a match', () => {
  // The worker found nothing inside the files for these words.
  const page = (setup: { query?: string; folded?: string[] }) =>
    render(ui({ prefs: { ...DEFAULT_PREFS, setupFolded: setup.folded ?? [] }, setup: { card: 'local|a', page: 'memory', loading: false, data: SETUP, query: setup.query, found: { kind: 'memory', query: (setup.query ?? '').trim(), hits: {} } } }))
  const all = page({})
  assert.ok(all.includes('data-action="setup-search"'))
  assert.ok(all.includes('data-action="setup-fold" data-group="memory:feedback" aria-expanded="true"'))
  const closed = page({ folded: ['memory:feedback'] })
  assert.ok(closed.includes('data-group="memory:feedback" aria-expanded="false"'))
  assert.ok(!closed.includes('data-id="m:prefs.md"'), 'a closed group hides its rows')
  const found = page({ folded: ['memory:feedback'], query: 'SHORT answers' })
  assert.ok(found.includes('data-id="m:prefs.md"') && found.includes('aria-expanded="true"'), 'a match shows in its group, open')
  assert.ok(!found.includes('data-id="m:MEMORY.md"'), 'what does not match is hidden')
  assert.ok(page({ query: 'zzz-nothing' }).includes('Tidak ada yang cocok.'))
  assert.ok(!render(ui({ setup: { card: 'local|a', page: 'main', loading: false, data: SETUP } })).includes('setup-search'), 'the first page has no filter')
})

test('Filter → Status: only the picked columns; the tree keeps the coordinator of a match; kanban hides the rest', () => {
  const coordinator = card('c', 'running', { title: 'Koordinator', runKey: 'local|run_1', subagents: 2 })
  const busy = card('w1', 'running', { title: 'Worker jalan', parentKey: 'local|c', runKey: 'local|run_1' })
  const finished = card('w2', 'done', { title: 'Worker selesai', parentKey: 'local|c', runKey: 'local|run_1' })
  const waits = card('n', 'needs', { title: 'Minta jawaban', project: 'web' })
  const snap = { ...snapshot([coordinator, busy, finished, waits]), runs: [{ key: 'local|run_1', hostKey: 'local', title: 'Run' }] }
  const done = { ...DEFAULT_PREFS, mode: 'tree' as const, statuses: ['done' as const] }
  const groups = treeGroups(snap, done)
  assert.deepEqual(groups.map((g) => g.key), ['run:local|run_1'])
  assert.deepEqual(groups[0].roots.map((r) => [r.card.title, r.children.map((c) => c.card.title)]), [['Koordinator', ['Worker selesai']]], 'a finished worker shows under its running coordinator')
  assert.deepEqual(visibleCards(snap, { ...DEFAULT_PREFS, statuses: ['needs', 'running'] }).map((c) => c.title).sort(), ['Koordinator', 'Minta jawaban', 'Worker jalan'])
  assert.ok(filtersActive(done))
  const kanban = render(ui({ snapshot: snap, prefs: { ...DEFAULT_PREFS, statuses: ['running'] } }))
  assert.ok(kanban.includes('data-column="running"') && !kanban.includes('data-column="needs"') && !kanban.includes('data-column="done"'))
  assert.ok(kanban.includes('--live-columns:1'))
  const panel = render(ui({ snapshot: snap, popover: 'filter', prefs: { ...DEFAULT_PREFS, statuses: ['running'] } }))
  assert.ok(panel.includes('data-action="filter-status" data-value="running" aria-pressed="true"'))
  assert.ok(/data-value="done" aria-pressed="false"><span class="col-dot"><\/span>Selesai<span class="count">1<\/span>/.test(panel), 'each status says how many it holds')
  assert.deepEqual(normalizePrefs({ statuses: ['running', 'bogus', 3] }).statuses, ['running'])
})

test('a card whose agent answered but still runs a shell says Background', () => {
  const bg = card('b', 'running', { activity: '1 shell still running', activityKind: 'background' })
  const html = render(ui({ snapshot: snapshot([bg]) }))
  assert.ok(html.includes('card-doing is-background') && html.includes('<span class="bg-kind">Background</span> 1 shell still running'))
})

test('pinned cards: first in their own column, in the order pinned; a cleared one still shows', () => {
  const cards = [
    card('r1', 'running', { lastActiveAt: NOW - 1000 }),
    card('r2', 'running', { lastActiveAt: NOW - 9000 }),
    card('r3', 'running', { lastActiveAt: NOW - 5000 }),
    card('d1', 'done', { lastActiveAt: NOW - 1000 }),
    card('d2', 'done', { lastActiveAt: NOW - 9000, listed: false })
  ]
  const keys = (list: { key: string }[]) => list.map((c) => c.key.replace('local|', ''))
  assert.deepEqual(keys(sortCards(cards)), ['r1', 'r3', 'r2', 'd1', 'd2'], 'unpinned: latest activity first')
  const pins = placing({ pinned: ['local|d2', 'local|r2', 'local|r3'] })
  assert.deepEqual(keys(sortCards(cards, pins)), ['r2', 'r3', 'r1', 'd2', 'd1'], 'a pin never moves a card out of its column')
  const prefs = { ...DEFAULT_PREFS, pinned: ['local|d2'] }
  assert.ok(visibleCards(snapshot(cards), prefs).some((c) => c.key === 'local|d2'), 'cleared in Orca, pinned here: it stays')
  assert.ok(!visibleCards(snapshot(cards), DEFAULT_PREFS).some((c) => c.key === 'local|d2'))
  assert.ok(!visibleCards(snapshot(cards), { ...prefs, hiddenProjects: ['api'] }).length, 'other filters still apply')
  assert.deepEqual(normalizePrefs({ pinned: ['a', 'a', 'b', 3] }).pinned, ['a', 'b'])
  assert.equal(normalizePrefs({ pinned: Array.from({ length: 300 }, (_, i) => `k${i}`) }).pinned.length, MAX_PINS)
})

test('a pinned card shows its pin and a button to let go; others get a button to pin', () => {
  const html = render(ui({ prefs: { ...DEFAULT_PREFS, pinned: ['local|b'] } }))
  assert.match(html, /class="card [^"]*is-pinned[^"]*" data-key="local\|b"/)
  assert.match(html, /<span class="pin-mark" role="img" aria-label="Disematkan">/)
  assert.ok(html.includes('data-action="pin" data-card="local|b" aria-pressed="true" aria-label="Lepas sematan"'))
  assert.ok(html.includes('data-action="pin" data-card="local|a" aria-pressed="false" aria-label="Sematkan di atas kolomnya"'))
  // Done is paged: a pinned card is on the first page, wherever its time would put it.
  const done = Array.from({ length: 12 }, (_, i) => card(`d${i}`, 'done', { lastActiveAt: NOW - i * 60000 }))
  const paged = render(ui({ snapshot: snapshot(done), donePageSize: 5, prefs: { ...DEFAULT_PREFS, pinned: ['local|d11'] } }))
  assert.ok(paged.includes('data-key="local|d11"'))
  assert.ok(!paged.includes('data-key="local|d4"'), 'the pinned card took a place on page 1')
})

test('while the pointer is over the board the order holds; a new card comes below, a status change moves at once', () => {
  const first = [card('r1', 'running', { lastActiveAt: NOW - 1000 }), card('r2', 'running', { lastActiveAt: NOW - 5000 }), card('d1', 'done')]
  const state = ui({ snapshot: snapshot(first) })
  const held = orderOf(state)
  assert.deepEqual(held.slice(0, 3), ['local|r1', 'local|r2', 'local|d1'])
  // r2 works again, a new session starts, and r1 finishes.
  const later = [card('r1', 'done', { lastActiveAt: NOW - 1000 }), card('r2', 'running', { lastActiveAt: NOW }), card('r3', 'running', { lastActiveAt: NOW + 1 }), card('d1', 'done')]
  const keys = (html: string) => [...html.matchAll(/<article class="card[^"]*" data-key="local\|(\w+)"/g)].map((m) => m[1])
  assert.deepEqual(keys(render({ ...state, snapshot: snapshot(later) })), ['r3', 'r2', 'r1', 'd1'], 'not held: latest first')
  assert.deepEqual(keys(render({ ...state, snapshot: snapshot(later), held })), ['r2', 'r3', 'r1', 'd1'], 'held: r2 keeps its place, the new r3 comes below, r1 is Done at once')
  assert.deepEqual(keys(render({ ...state, snapshot: snapshot(later), held, prefs: { ...DEFAULT_PREFS, pinned: ['local|r3'] } })), ['r3', 'r2', 'r1', 'd1'], 'a pin still goes first')
})

test('tree: a pinned root first in its group, and its group first among its kind', () => {
  const cards = [
    card('x', 'running', { project: 'alpha', lastActiveAt: NOW }),
    card('y', 'running', { project: 'beta', lastActiveAt: NOW - 9000 }),
    card('z', 'running', { project: 'beta', lastActiveAt: NOW - 1000 })
  ]
  const plain = treeGroups(snapshot(cards), DEFAULT_PREFS)
  assert.deepEqual(plain.map((g) => g.title), ['alpha', 'beta'])
  assert.deepEqual(plain[1].roots.map((n) => n.card.key), ['local|z', 'local|y'])
  const pinned = treeGroups(snapshot(cards), { ...DEFAULT_PREFS, pinned: ['local|y'] })
  assert.deepEqual(pinned.map((g) => g.title), ['beta', 'alpha'])
  assert.deepEqual(pinned[0].roots.map((n) => n.card.key), ['local|y', 'local|z'])
})

test('the Memory filter also shows files found by their text, with the line the words stand in', () => {
  const page = (query: string, found?: Record<string, string>) =>
    render(ui({ setup: { card: 'local|a', page: 'memory', loading: false, data: SETUP, query, found: found ? { kind: 'memory', query: query.trim(), hits: found } : null } }))
  const waiting = page('demo')
  assert.ok(waiting.includes('Mencari di isi file…'), 'nothing by name yet; the worker is still looking')
  const found = page('demo', { 'm:old.md': 'the Demo checkout <b>here</b>' })
  assert.ok(found.includes('data-id="m:old.md"') && !found.includes('data-id="m:prefs.md"'))
  assert.ok(found.includes('<span class="hint set-snippet">the <mark>Demo</mark> checkout &lt;b&gt;here&lt;/b&gt;</span>'), 'the line, its words marked, escaped')
  // A file that matches by its name needs no line.
  const named = page('prefs', { 'm:prefs.md': 'name: prefs' })
  assert.ok(named.includes('data-id="m:prefs.md"') && !named.includes('set-snippet'))
  // An answer for other words is not used.
  const stale = render(ui({ setup: { card: 'local|a', page: 'memory', loading: false, data: SETUP, query: 'demo x', found: { kind: 'memory', query: 'demo', hits: { 'm:old.md': 'demo' } } } }))
  assert.ok(!stale.includes('data-id="m:old.md"'))
  assert.equal(marked('a.b A.B', 'a.b'), '<mark>a.b</mark> <mark>A.B</mark>', 'words are text, not patterns')
})
