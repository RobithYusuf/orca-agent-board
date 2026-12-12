// Panel glue: asks the worker for the board, keeps UI state, re-renders, and routes clicks.
import type { BoardConfig, Column, GitDiffSource, GitSummary, Snapshot } from '../src/protocol'
import { newGitUi, type GitUi } from './git-view'
import { installTips } from './gx-tips'
import { texts } from '../src/i18n'
import { DEFAULT_PREFS, DONE_PAGE, LIVE_CYCLE_MS, MAX_PINS, orderOf, render, words, type Prefs, type SetupPage, type UiState, REPO_URL, normalizePrefs, devicesOpen } from './view'

const PREFS_KEY = 'ui'
const HEARTBEAT_MS = 5000
const CLOCK_MS = 30000

const root = document.getElementById('app') as HTMLElement

const state: UiState & { expanded: Set<string> } = {
  snapshot: null,
  query: '',
  prefs: { ...DEFAULT_PREFS },
  popover: null,
  settings: false,
  expanded: new Set(),
  now: Date.now(),
  error: null,
  notice: null,
  tidy: { phase: 'idle', changes: [] },
  logOpen: false,
  log: [],
  advancedOpen: false,
  colorPicker: null,
  opening: null,
  opened: null
}

let lastSnapshotJson = ''
let pendingRender = false
/** A pointer is pressed on the board: redraws wait until it is let go (see `letGo`). */
let pressed = false
let gitListTop = 0
let gitDiffScroll = { key: '', top: 0, left: 0 }
/** Each chart's sideways scroll from its centre, by its coordinator's card key, kept across redraws. */
const chartScrolls = new Map<string, number>()
/** The scroll that puts a chart's middle (its coordinator) in the middle of the panel. */
const chartCentre = (el: HTMLElement) => Math.max(0, (el.scrollWidth - el.clientWidth) / 2)

function isEditing(): boolean {
  const el = document.activeElement
  return !!el && root.contains(el) && ((el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'text') || el.tagName === 'TEXTAREA')
}

/**
 * "Show more" only under a commit message longer than its one line; such a message also shows the
 * whole of it as a tip when pointed at.
 */
function fitMessages(): void {
  for (const button of root.querySelectorAll<HTMLElement>('.gx-more-btn[aria-expanded="false"]')) {
    const message = button.previousElementSibling as HTMLElement | null
    const cut = !!message && message.scrollHeight > message.clientHeight + 1
    button.hidden = !cut
    if (!message) continue
    if (cut && message.dataset.whole) message.dataset.gxTip = message.dataset.whole
    else delete message.dataset.gxTip
  }
}
// A narrower panel wraps a message onto more lines.
new ResizeObserver(() => fitMessages()).observe(root)

/** Boxes with a scroll of their own that a redraw would send back to the top. */
const KEPT_SCROLLS = '.gx-branches, .detail-text, .tidy-list, .log, .dd-list'

/** Each such box by its kind, its card and its place among its kind there: the same after a redraw. */
function scrollPositions(): Map<string, number> {
  const seen = new Map<string, number>()
  const out = new Map<string, number>()
  root.querySelectorAll<HTMLElement>(KEPT_SCROLLS).forEach((el) => {
    const base = `${el.className}|${el.closest<HTMLElement>('[data-key]')?.dataset.key ?? ''}`
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    out.set(`${base}|${n}`, el.scrollTop)
  })
  return out
}

function restoreScrolls(before: Map<string, number>): void {
  const seen = new Map<string, number>()
  root.querySelectorAll<HTMLElement>(KEPT_SCROLLS).forEach((el) => {
    const base = `${el.className}|${el.closest<HTMLElement>('[data-key]')?.dataset.key ?? ''}`
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    const top = before.get(`${base}|${n}`)
    if (top) el.scrollTop = top
  })
}

/** A memory file open in the editor: the page waits for Save or Cancel, so typing and clicks are never redrawn away. */
function editingMemory(): boolean {
  return !!state.setup?.file?.edit
}

function paint(force = false): void {
  if (isEditing() || (editingMemory() && !force) || pressed) {
    pendingRender = true
    return
  }
  pendingRender = false
  state.now = Date.now()
  // Redraws replace the markup; starting the pulse at the clock's phase keeps it from jumping.
  root.style.setProperty('--live-cycle', `${LIVE_CYCLE_MS}ms`)
  root.style.setProperty('--live-phase', `-${state.now % LIVE_CYCLE_MS}ms`)
  // Keep each column's own scroll and the focused control across a redraw.
  const scrolls = new Map<string, number>()
  root.querySelectorAll<HTMLElement>('[data-column] .column-body').forEach((el) => {
    const key = el.parentElement?.dataset.column
    if (key) scrolls.set(key, el.scrollTop)
  })
  const focused = document.activeElement as HTMLElement | null
  // Focus comes back after a redraw for the keyboard and text boxes only: a button just clicked
  // with the mouse would come back outlined, as if reached with Tab.
  const keepFocus = focused && root.contains(focused) && (focused instanceof HTMLInputElement || focused.matches(':focus-visible'))
  const focusKey = keepFocus ? focusSignature(focused) : null
  // The search box is redrawn on every key; keep the caret where it was.
  const caret = focused instanceof HTMLInputElement ? [focused.selectionStart, focused.selectionEnd] : null
  // The git preview's list and its diff keep their own scroll too (the list's, across a diff).
  const gitList = root.querySelector<HTMLElement>('[data-gx-scroll]')
  if (gitList) gitListTop = gitList.scrollTop
  const gitDiff = root.querySelector<HTMLElement>('.gx-diff-scroll')
  if (gitDiff) gitDiffScroll = { key: state.git?.opened ?? '', top: gitDiff.scrollTop, left: gitDiff.scrollLeft }
  const kept = scrollPositions()
  root.querySelectorAll<HTMLElement>('.tree-chart-scroll[data-chart]').forEach((el) => chartScrolls.set(el.dataset.chart ?? '', el.scrollLeft - chartCentre(el)))
  root.innerHTML = render(state)
  restoreScrolls(kept)
  // A chart opens on its coordinator; one you scrolled keeps your place, counted from the centre,
  // so a worker added on either side does not move what you look at.
  root.querySelectorAll<HTMLElement>('.tree-chart-scroll[data-chart]').forEach((el) => {
    el.scrollLeft = chartCentre(el) + (chartScrolls.get(el.dataset.chart ?? '') ?? 0)
  })
  fitMessages()
  root.querySelectorAll<HTMLElement>('[data-column] .column-body').forEach((el) => {
    const key = el.parentElement?.dataset.column
    if (key && scrolls.has(key)) el.scrollTop = scrolls.get(key)!
  })
  const newList = root.querySelector<HTMLElement>('[data-gx-scroll]')
  if (newList) newList.scrollTop = gitListTop
  const newDiff = root.querySelector<HTMLElement>('.gx-diff-scroll')
  if (newDiff && gitDiffScroll.key === (state.git?.opened ?? '')) {
    newDiff.scrollTop = gitDiffScroll.top
    newDiff.scrollLeft = gitDiffScroll.left
  }
  if (focusKey) {
    const target = root.querySelector<HTMLElement>(focusKey)
    target?.focus({ preventScroll: true })
    if (caret && target instanceof HTMLInputElement && caret[0] !== null) {
      try {
        target.setSelectionRange(caret[0], caret[1])
      } catch {
        // Some input types keep no selection.
      }
    }
  }
  // A new page size draws once more; the second measure finds the same size.
  if (!refitting && !state.settings && !state.setup && fitDone()) {
    refitting = true
    try {
      paint()
    } finally {
      refitting = false
    }
  }
}

let refitting = false

/**
 * Done fills the screen: as many finished cards per page as fit between where the column starts
 * and the bottom of the panel (a full screen when it starts below the fold), in every column Done
 * is laid out in. True when it changed.
 */
function fitDone(): boolean {
  const body = root.querySelector<HTMLElement>('.col-done .column-body')
  // A card with its git preview or its details open is far taller than the rest: measure another.
  const card = body?.querySelector<HTMLElement>('.card:not(.has-git):not(:has(.expand[aria-expanded="true"]))') ?? body?.querySelector<HTMLElement>('.card:not(.has-git)')
  if (!body || !card) return false
  // A hidden or collapsed panel has (almost) no height: measuring then would shrink Done to its
  // minimum until the next resize, so keep the old size and measure once it shows again.
  if (document.visibilityState !== 'visible' || window.innerHeight < 240 || body.clientWidth === 0) return false
  const style = getComputedStyle(body)
  const step = card.getBoundingClientRect().height + (parseFloat(style.rowGap) || 0)
  // Very wide, Done is a list in two or three columns: the styles say how many fit.
  const columns = Math.max(1, Math.min(3, parseInt(style.getPropertyValue('--done-columns'), 10) || 1))
  const pager = 40
  const top = body.getBoundingClientRect().top + window.scrollY
  let room = window.innerHeight - top - 16
  if (room < step * 5) room = window.innerHeight - 80
  const size = Math.max(5, Math.min(40, Math.floor((room - pager) / step))) * columns
  const old = state.donePageSize ?? DONE_PAGE
  if (size === old && columns === (state.doneColumns ?? 1)) return false
  state.doneColumns = columns
  // Stay on the page that holds the first card shown so far.
  state.donePage = Math.floor(((state.donePage ?? 0) * old) / size)
  state.donePageSize = size
  return true
}

function focusSignature(el: HTMLElement): string | null {
  const action = el.dataset.action
  if (!action) return null
  const parts = [`[data-action="${action}"]`]
  for (const attr of ['card', 'host', 'value', 'project', 'batch', 'group', 'sha', 'path', 'area', 'fold']) {
    const v = el.dataset[attr]
    if (v !== undefined) parts.push(`[data-${attr}="${CSS.escape(v)}"]`)
  }
  return parts.join('')
}

// ---- project icons ----
// Orca keeps each project's icon at full size (up to hundreds of KB). The panel asks for one at a
// time, shrinks it to 32 px and keeps it in a style sheet, so redraws carry only a class name.
const iconSheet = new CSSStyleSheet()
document.adoptedStyleSheets = [...document.adoptedStyleSheets, iconSheet]
const iconLoaded = new Map<string, number>()
let iconSeq = 0
let iconBusy = false

function shrink(src: string, size = 32): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      const ctx = canvas.getContext('2d')
      const w = img.naturalWidth || size
      const h = img.naturalHeight || size
      if (!ctx) return reject(new Error('no canvas'))
      const scale = Math.min(size / w, size / h)
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img, (size - w * scale) / 2, (size - h * scale) / 2, w * scale, h * scale)
      resolve(canvas.toDataURL('image/png'))
    }
    img.onerror = () => reject(new Error('icon did not load'))
    img.src = src
  })
}

async function syncIcons(icons: Record<string, number>): Promise<void> {
  if (iconBusy) return
  iconBusy = true
  try {
    for (const [repoKey, version] of Object.entries(icons)) {
      if (iconLoaded.get(repoKey) === version) continue
      // Marked first: an icon that fails is not asked for again until it changes.
      iconLoaded.set(repoKey, version)
      const answer = await orca.plugin.request('board.icon', { repoKey }).catch(() => null)
      const small = answer?.src ? await shrink(answer.src).catch(() => null) : null
      if (!small) continue
      const cls = state.repoIcons?.[repoKey] ?? `ri-${++iconSeq}`
      iconSheet.insertRule(`.${cls} { background-image: url("${small}"); }`, iconSheet.cssRules.length)
      state.repoIcons = { ...state.repoIcons, [repoKey]: cls }
      paint()
    }
  } finally {
    iconBusy = false
  }
}

/** Since when each pinned session is missing from a device that reads fine. */
const pinMissing = new Map<string, number>()
/** A pinned session gone this long from a device that reads fine (closed in Orca) lets go of its pin. */
const PIN_GONE_MS = 120000

/** Pins of sessions that ended. A device offline or still loading says nothing about its sessions: their pins stay. */
function dropEndedPins(snapshot: Snapshot): void {
  const pins = state.prefs.pinned
  if (pins.length === 0) return
  const present = new Set(snapshot.cards.map((c) => c.key))
  const reading = new Set(snapshot.hosts.filter((h) => h.state === 'online').map((h) => h.key))
  const now = Date.now()
  const keep = pins.filter((key) => {
    if (present.has(key) || !reading.has(key.slice(0, key.indexOf('|')))) {
      pinMissing.delete(key)
      return true
    }
    const since = pinMissing.get(key) ?? now
    pinMissing.set(key, since)
    if (now - since < PIN_GONE_MS) return true
    pinMissing.delete(key)
    return false
  })
  if (keep.length === pins.length) return
  state.prefs = { ...state.prefs, pinned: keep }
  savePrefs()
}

function applySnapshot(snapshot: Snapshot): void {
  void syncIcons(snapshot.icons ?? {})
  syncGit(snapshot)
  dropEndedPins(snapshot)
  const { generatedAt: _t, ...rest } = snapshot
  const json = JSON.stringify(rest)
  state.snapshot = snapshot
  state.error = null
  if (json === lastSnapshotJson) return
  lastSnapshotJson = json
  paint()
}

async function loadPrefs(): Promise<void> {
  try {
    const stored: unknown = await orca.storage.get(PREFS_KEY)
    if (stored && typeof stored === 'object') state.prefs = normalizePrefs(stored)
  } catch {
    // Prefs are a convenience; the board works without them.
  }
}

function savePrefs(): void {
  void orca.storage.set(PREFS_KEY, state.prefs as never).catch(() => undefined)
}

async function fetchSnapshot(fresh = false): Promise<void> {
  try {
    applySnapshot(await orca.plugin.request('board.snapshot', { watch: true, fresh, devices: devicesOpen(state) }, { timeoutMs: 30000 }))
  } catch (error) {
    if (!state.snapshot) {
      state.error = words(state).boardLoadFailed((error as Error).message)
      paint()
    }
  }
}

async function saveConfig(mutate: (config: BoardConfig) => BoardConfig): Promise<void> {
  if (!state.snapshot) return
  const next = mutate(structuredClone(state.snapshot.config))
  try {
    applySnapshot(await orca.plugin.request('config.set', { config: next }))
  } catch (error) {
    state.notice = words(state).saveFailed((error as Error).message)
    paint()
  }
}

async function loadLog(): Promise<void> {
  try {
    state.log = (await orca.plugin.request('sync.log')).entries
  } catch {
    state.log = []
  }
  paint()
}

const OPENED_MS = 1500
let openedTimer: ReturnType<typeof setTimeout> | undefined

async function openCard(cardKey: string): Promise<void> {
  // One open at a time: repeated clicks while Orca switches are ignored, not queued.
  if (!cardKey || state.opening) return
  clearTimeout(openedTimer)
  state.opening = cardKey
  state.opened = null
  paint()
  try {
    const result = await orca.plugin.request('board.open', { cardKey }, { timeoutMs: 30000 })
    if (result.ok) state.opened = cardKey
    if (!result.ok || result.message) state.notice = result.message ?? words(state).cannotOpen
  } catch (error) {
    state.notice = words(state).cannotOpenBecause((error as Error).message)
  } finally {
    state.opening = null
    paint()
  }
  if (state.opened === cardKey) {
    openedTimer = setTimeout(() => {
      if (state.opened === cardKey) {
        state.opened = null
        paint()
      }
    }, OPENED_MS)
  }
}

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
}

/** The setup page's lists again, after a save or delete changed a file. */
async function reloadSetup(): Promise<void> {
  const cardKey = state.setup?.card
  if (!cardKey) return
  const answer = await orca.plugin.request('board.claudeSetup', { cardKey }, { timeoutMs: 20000 }).catch(() => null)
  if (!answer?.ok || state.setup?.card !== cardKey) return
  // The files changed: what their text holds is asked again.
  state.setup = { ...state.setup, data: answer.setup, found: null }
  paint()
  searchInside()
}

let searchTimer = 0
/** The filter of Memory and CLAUDE.md asks the worker which files hold the words, once typing pauses. */
function searchInside(): void {
  clearTimeout(searchTimer)
  const setup = state.setup
  const kind = setup?.page === 'memory' || setup?.page === 'instructions' ? setup.page : null
  const query = (setup?.query ?? '').trim()
  if (!setup || !kind || !query || (setup.found?.kind === kind && setup.found.query === query)) return
  const card = setup.card
  searchTimer = window.setTimeout(async () => {
    const answer = await orca.plugin.request('board.claudeSearch', { cardKey: card, kind, query }, { timeoutMs: 20000 }).catch(() => null)
    const now = state.setup
    // Only for the words still typed, on the same page.
    if (!now || now.card !== card || now.page !== kind || (now.query ?? '').trim() !== query) return
    state.setup = { ...now, found: { kind, query, hits: answer?.ok ? Object.fromEntries(answer.hits.map((h) => [h.id, h.snippet])) : {} } }
    paint()
  }, 250)
}

async function onAction(el: HTMLElement): Promise<void> {
  const action = el.dataset.action
  const host = el.dataset.host ?? ''
  switch (action) {
    case 'open':
      if (el.getAttribute('aria-disabled') === 'true') {
        const t = words(state)
        const card = state.snapshot?.cards.find((c) => c.key === el.dataset.card)
        const place = card ? [...new Set([card.project, card.workspace].filter(Boolean))].join(' › ') : ''
        state.notice = card?.bot ? t.botNoOpen(card.bot) : card?.chat ? t.chatNoOpen(place) : t.noTerminal
        // An ended session: the notice offers a new agent in its workspace; nothing starts on the click itself.
        state.offer = card && !card.bot && !card.chat ? { card: card.key, text: state.notice } : null
        paint()
        return
      }
      await openCard(el.dataset.card ?? '')
      return
    case 'expand': {
      const key = el.dataset.card ?? ''
      if (state.expanded.has(key)) state.expanded.delete(key)
      else state.expanded.add(key)
      break
    }
    case 'toggle-devices':
      // Pinned, Devices shows whatever else is open: its button then closes it and lets the pin go.
      if (state.prefs.pinDevices) {
        state.prefs = { ...state.prefs, pinDevices: false }
        savePrefs()
        if (state.popover === 'devices') state.popover = null
      } else state.popover = state.popover === 'devices' ? null : 'devices'
      if (devicesOpen(state)) void fetchSnapshot()
      break
    case 'pin': {
      const key = el.dataset.card ?? ''
      const pins = state.prefs.pinned
      state.prefs = { ...state.prefs, pinned: pins.includes(key) ? pins.filter((k) => k !== key) : [...pins, key].slice(-MAX_PINS) }
      savePrefs()
      break
    }
    case 'pin-devices':
      state.prefs = { ...state.prefs, pinDevices: !state.prefs.pinDevices }
      // Unpinned, it stays open as before, until closed.
      if (!state.prefs.pinDevices) state.popover = 'devices'
      else if (state.popover === 'devices') state.popover = null
      savePrefs()
      break
    case 'copy-text': {
      const text = el.dataset.text ?? ''
      void copyText(text).then((ok) => {
        if (!ok) {
          // A short command can still be copied by hand from the notice; a long text only says it failed.
          state.notice = text.length <= 200 ? text : texts(state.snapshot?.config.language).copyFailed
          paint()
          return
        }
        state.copied = text
        // A session copied for a chat says what went on the clipboard, for a few seconds.
        const label = el.dataset.label
        const note = label ? texts(state.snapshot?.config.language).copiedSession(label) : null
        if (note) state.notice = note
        paint()
        setTimeout(() => {
          if (state.copied === text) state.copied = null
          if (note && state.notice === note) state.notice = null
          paint()
        }, note ? 5000 : 1600)
      })
      return
    }
    case 'device-details': {
      const host = el.dataset.host ?? ''
      state.device = state.device === host ? null : host
      break
    }
    case 'set-ram-mode':
      state.prefs = { ...state.prefs, ramMode: el.dataset.value === 'used' ? 'used' : 'pressure' }
      savePrefs()
      break
    case 'git-refresh':
      if (state.git) void loadGit(state.git)
      return
    case 'git-close':
      state.git = null
      paint()
      return
    case 'git-toggle-branches': {
      const ui = state.git
      if (!ui) return
      if (ui.branchList) ui.branchList = null
      else void loadBranches(ui)
      paint()
      return
    }
    case 'git-view-branch':
    case 'git-view-head':
    case 'git-history':
    case 'git-history-clear': {
      const ui = state.git
      const ref = el.dataset.ref
      if (!ui) return
      // Only what the preview shows changes: nothing is checked out. A file's history narrows the
      // commits of whatever branch is shown; another branch shows all of its commits.
      if (action === 'git-history') {
        const path = el.dataset.path
        if (!path || ui.history === path) return
        ui.history = path
        ui.folded.delete('commits')
      } else if (action === 'git-history-clear') ui.history = null
      else {
        ui.viewRef = action === 'git-view-branch' && ref ? { ref, name: el.dataset.name || ref } : null
        ui.history = null
      }
      ui.branchList = null
      ui.expanded.clear()
      ui.details.clear()
      ui.fullMessages.clear()
      ui.limit = GIT_PAGE
      ui.detail = ui.detail ? { ...ui.detail, commits: [], hasMore: false } : null
      gitListTop = 0
      void loadGit(ui)
      return
    }
    case 'git-toggle-tree':
      state.prefs = { ...state.prefs, gitTree: state.prefs.gitTree !== true }
      savePrefs()
      paint()
      return
    case 'git-wrap':
      state.prefs = { ...state.prefs, diffWrap: state.prefs.diffWrap === false }
      savePrefs()
      paint()
      return
    case 'git-stage-file':
    case 'git-unstage-file': {
      const ui = state.git
      const path = el.dataset.path
      if (!ui || !path) return
      const old = el.dataset.old
      void stageGit(ui, action === 'git-stage-file', old && old !== path ? [old, path] : [path])
      return
    }
    case 'git-stage-all': {
      const ui = state.git
      if (!ui?.detail) return
      // Everything but conflicts: staging one would mark it resolved.
      const files = ui.detail.changes.filter((file) => file.area !== 'staged')
      void stageGit(ui, true, files.some((file) => file.conflict) ? files.filter((file) => !file.conflict).map((file) => file.path) : 'all')
      return
    }
    case 'git-unstage-all':
      if (state.git) void stageGit(state.git, false, 'all')
      return
    case 'git-fold': {
      const ui = state.git
      const key = el.dataset.fold
      if (!ui || !key) return
      if (ui.folded.has(key)) ui.folded.delete(key)
      else ui.folded.add(key)
      paint()
      return
    }
    case 'git-toggle-commit': {
      const ui = state.git
      const sha = el.dataset.sha
      if (!ui || !sha) return
      if (ui.expanded.has(sha)) ui.expanded.delete(sha)
      else {
        ui.expanded.add(sha)
        const known = ui.details.get(sha)
        if (!known || known.status === 'error') void loadCommit(ui, sha)
      }
      paint()
      return
    }
    case 'git-retry-commit':
      if (state.git && el.dataset.sha) void loadCommit(state.git, el.dataset.sha)
      return
    case 'git-toggle-message': {
      const ui = state.git
      const sha = el.dataset.sha
      if (!ui || !sha) return
      if (ui.fullMessages.has(sha)) ui.fullMessages.delete(sha)
      else ui.fullMessages.add(sha)
      paint()
      return
    }
    case 'git-open-change': {
      const ui = state.git
      const area = el.dataset.area
      const path = el.dataset.path
      if (!ui || !path || (area !== 'staged' && area !== 'unstaged' && area !== 'untracked')) return
      const old = el.dataset.old
      void openGitDiff(ui, { kind: 'change', area, path, ...(old ? { oldPath: old } : {}) }, `change:${area}:${path}`)
      return
    }
    case 'git-open-file': {
      const ui = state.git
      const sha = el.dataset.sha
      const path = el.dataset.path
      const known = sha ? ui?.details.get(sha) : undefined
      const file = known?.status === 'ready' ? known.detail.files.find((f) => f.path === path) : undefined
      if (!ui || !sha || !path || !file) return
      void openGitDiff(ui, { kind: 'commit', sha, path, ...(file.oldPath ? { oldPath: file.oldPath } : {}) }, `file:${sha}:${path}`)
      return
    }
    case 'git-close-diff':
      if (state.git) closeGitDiff(state.git)
      return
    case 'git-open-tab': {
      const ui = state.git
      const source = ui?.diff?.source
      if (!ui || !source || source.kind !== 'change') return
      const answer = await orca.plugin
        .request('board.diff', { cardKey: ui.card, path: source.path, staged: source.area === 'staged' }, { timeoutMs: 20000 })
        .catch((error: Error) => ({ ok: false, message: error.message }))
      if (state.git !== ui) return
      ui.tabError = answer.ok ? null : (answer.message ?? '')
      paint()
      return
    }
    case 'toggle-dropdown': {
      const which = el.dataset.value ?? ''
      state.dropdown = state.dropdown === which ? null : which
      paint()
      if (state.dropdown) root.querySelector<HTMLElement>('.dd-option[aria-selected="true"]')?.focus()
      return
    }
    case 'pick-project':
      state.prefs = { ...state.prefs, project: el.dataset.value ?? '' }
      state.dropdown = null
      state.donePage = 0
      savePrefs()
      paint()
      root.querySelector<HTMLElement>('.dd-button')?.focus()
      return
    case 'toggle-filter':
      state.popover = state.popover === 'filter' ? null : 'filter'
      break
    case 'toggle-view':
      state.popover = state.popover === 'view' ? null : 'view'
      break
    case 'set-language': {
      const language = el.dataset.value === 'id' ? 'id' : 'en'
      await saveConfig((c) => ({ ...c, language }))
      return
    }
    case 'set-highlight': {
      const highlight = el.dataset.value === 'one' ? 'one' : 'visible'
      await saveConfig((c) => ({ ...c, highlight }))
      return
    }
    case 'clear-search':
      state.query = ''
      state.donePage = 0
      paint()
      root.querySelector<HTMLInputElement>('[data-action="search"]')?.focus()
      return
    case 'set-mode':
      state.prefs = { ...state.prefs, mode: el.dataset.value === 'tree' ? 'tree' : 'kanban' }
      if (state.popover === 'view') state.popover = null
      savePrefs()
      break
    case 'toggle-tree-group':
      state.prefs = { ...state.prefs, treeToggled: toggle(state.prefs.treeToggled, el.dataset.group ?? '') }
      savePrefs()
      break
    case 'open-settings':
      state.settings = true
      state.popover = null
      break
    case 'setup-open': {
      const cardKey = el.dataset.card ?? ''
      if (!cardKey) return
      state.setup = { card: cardKey, page: 'main', loading: true }
      state.popover = null
      paint()
      window.scrollTo(0, 0)
      const answer = await orca.plugin.request('board.claudeSetup', { cardKey }, { timeoutMs: 20000 }).catch((error: unknown) => ({ ok: false as const, message: (error as Error).message }))
      if (state.setup?.card !== cardKey) return
      state.setup = answer.ok ? { ...state.setup, loading: false, data: answer.setup } : { ...state.setup, loading: false, error: answer.message }
      paint()
      return
    }
    case 'setup-page':
      if (!state.setup) return
      state.setup = { ...state.setup, page: (el.dataset.page as SetupPage) ?? 'main', file: null, message: null, query: '' }
      window.scrollTo(0, 0)
      break
    case 'setup-file': {
      const setup = state.setup
      const kind = el.dataset.kind === 'instructions' ? 'instructions' : 'memory'
      const id = el.dataset.id ?? ''
      if (!setup || !id) return
      const size = Number(el.dataset.size)
      const modifiedAt = Number(el.dataset.modified)
      state.setup = { ...setup, message: null, file: { kind, id, title: el.dataset.title ?? '', where: el.dataset.where ?? '', ...(Number.isFinite(size) ? { size } : {}), ...(modifiedAt > 0 ? { modifiedAt } : {}), loading: true } }
      paint()
      window.scrollTo(0, 0)
      const answer = await orca.plugin.request('board.claudeFile', { cardKey: setup.card, kind, id }, { timeoutMs: 20000 }).catch((error: unknown) => ({ ok: false as const, message: (error as Error).message }))
      if (state.setup?.file?.id !== id) return
      state.setup = { ...state.setup, file: { ...state.setup.file, loading: false, ...(answer.ok ? { text: answer.text, truncated: answer.truncated, modifiedAt: answer.modifiedAt } : { error: answer.message }) } }
      paint()
      return
    }
    case 'memory-edit': {
      const file = state.setup?.file
      if (!state.setup || !file || file.kind !== 'memory' || file.truncated) return
      state.setup = { ...state.setup, message: null, file: { ...file, confirmDelete: false, edit: { draft: file.text ?? '', saving: false } } }
      paint(true)
      root.querySelector<HTMLTextAreaElement>('.setup-editor')?.focus()
      return
    }
    case 'memory-cancel': {
      const file = state.setup?.file
      if (!state.setup || !file) return
      state.setup = { ...state.setup, file: { ...file, edit: null, confirmDelete: false } }
      paint(true)
      return
    }
    case 'memory-save': {
      const setup = state.setup
      const file = setup?.file
      const edit = file?.edit
      if (!setup || !file || !edit || edit.saving) return
      const draft = root.querySelector<HTMLTextAreaElement>('.setup-editor')?.value ?? edit.draft
      state.setup = { ...setup, file: { ...file, edit: { draft, saving: true } } }
      paint(true)
      const answer = await orca.plugin
        .request('board.claudeMemorySave', { cardKey: setup.card, id: file.id, text: draft, modifiedAt: file.modifiedAt ?? 0 }, { timeoutMs: 20000 })
        .catch((error: unknown) => ({ ok: false as const, message: (error as Error).message }))
      if (state.setup?.file?.id !== file.id) return
      state.setup = answer.ok
        ? { ...state.setup, message: answer.message, file: { ...state.setup.file, text: draft, modifiedAt: answer.modifiedAt, size: answer.size, edit: null } }
        : { ...state.setup, file: { ...state.setup.file, edit: { draft, saving: false, error: answer.message } } }
      paint(true)
      if (answer.ok) void reloadSetup()
      return
    }
    case 'memory-delete-ask': {
      const file = state.setup?.file
      if (!state.setup || !file) return
      state.setup = { ...state.setup, message: null, file: { ...file, confirmDelete: true } }
      break
    }
    case 'memory-delete': {
      const setup = state.setup
      const file = setup?.file
      if (!setup || !file?.confirmDelete || file.deleting) return
      state.setup = { ...setup, file: { ...file, deleting: true } }
      paint(true)
      const answer = await orca.plugin
        .request('board.claudeMemoryDelete', { cardKey: setup.card, id: file.id }, { timeoutMs: 20000 })
        .catch((error: unknown) => ({ ok: false, message: (error as Error).message }))
      if (state.setup?.file?.id !== file.id) return
      state.setup = answer.ok
        ? { ...state.setup, page: 'memory', file: null, message: answer.message }
        : { ...state.setup, message: answer.message, file: { ...state.setup.file, deleting: false, confirmDelete: false } }
      paint(true)
      window.scrollTo(0, 0)
      if (answer.ok) void reloadSetup()
      return
    }
    case 'setup-fold': {
      const key = el.dataset.group
      if (!state.setup || !key) return
      const folded = state.prefs.setupFolded
      state.prefs = { ...state.prefs, setupFolded: folded.includes(key) ? folded.filter((k) => k !== key) : [...folded, key] }
      savePrefs()
      break
    }
    case 'setup-search-clear':
      if (!state.setup) return
      state.setup = { ...state.setup, query: '' }
      paint(true)
      root.querySelector<HTMLInputElement>('[data-action="setup-search"]')?.focus()
      return
    case 'setup-raw':
      if (!state.setup?.file) return
      state.setup = { ...state.setup, file: { ...state.setup.file, raw: !state.setup.file.raw } }
      break
    case 'setup-back':
      if (!state.setup) return
      state.setup = state.setup.file ? { ...state.setup, file: null, message: null } : state.setup.page !== 'main' ? { ...state.setup, page: 'main', message: null, query: '' } : null
      paint(true)
      return
    case 'setup-close':
      state.setup = null
      paint(true)
      return
    case 'close-settings':
      state.settings = false
      state.colorPicker = null
      break
    case 'start-agent': {
      const cardKey = el.dataset.card ?? ''
      if (!cardKey || state.startingAgent) return
      state.startingAgent = cardKey
      paint()
      try {
        const result = await orca.plugin.request('board.startAgent', { cardKey }, { timeoutMs: 60000 })
        state.notice = result.message ?? (result.ok ? null : words(state).startFailed)
      } catch (error) {
        state.notice = `${words(state).startFailed} ${(error as Error).message}`
      } finally {
        state.startingAgent = null
        state.offer = null
        paint()
      }
      return
    }
    case 'dismiss-notice':
      state.notice = null
      break
    case 'star-repo':
      // Stars with the GitHub CLI on this machine. If that cannot be done, the page opens instead.
      if (state.starring) return
      state.starring = true
      paint()
      void orca.plugin
        .request('board.star', undefined, { timeoutMs: 6000 })
        .then((answer) => answer.ok, () => false)
        .then((ok) => {
          state.starring = false
          state.starThanks = ok
          if (!ok) {
            state.starFailed = true
            // Still within the press where Orca allows it; if not, the link left in the footer opens it.
            if (orca.shell) void orca.shell.openExternal(REPO_URL).catch(() => undefined)
          }
          paint()
        })
      return
    case 'open-repo':
      // Orca asks before it opens a site for a plugin. Where it cannot (a browser client), the address is shown instead.
      if (orca.shell) void orca.shell.openExternal(REPO_URL).catch(() => undefined)
      else {
        state.notice = REPO_URL
        paint()
      }
      return
    case 'set-arrange':
      state.prefs = { ...state.prefs, arrange: el.dataset.value === 'project' ? 'project' : 'status' }
      savePrefs()
      break
    case 'set-tree-style':
      state.prefs = { ...state.prefs, treeStyle: el.dataset.value === 'chart' ? 'chart' : 'indent' }
      savePrefs()
      break
    case 'set-unit':
      state.prefs = { ...state.prefs, unit: el.dataset.value === 'workspace' ? 'workspace' : 'session' }
      savePrefs()
      break
    case 'toggle-group':
      state.prefs = { ...state.prefs, collapsed: toggle(state.prefs.collapsed, el.dataset.project ?? '') }
      savePrefs()
      break
    case 'done-page':
      state.donePage = Math.max(0, Number(el.dataset.value) || 0)
      break
    case 'toggle-hide-project': {
      const project = el.dataset.value ?? ''
      if (!project) return
      const hidden = state.prefs.hiddenProjects.includes(project)
      state.prefs = {
        ...state.prefs,
        hiddenProjects: hidden ? state.prefs.hiddenProjects.filter((p) => p !== project) : [...state.prefs.hiddenProjects, project],
        // Hiding the project picked shows all the others again.
        project: !hidden && state.prefs.project === project ? '' : state.prefs.project
      }
      state.donePage = 0
      savePrefs()
      break
    }
    case 'filter-status': {
      const column = el.dataset.value as Column | undefined
      if (!column) return
      const picked = state.prefs.statuses
      state.prefs = { ...state.prefs, statuses: picked.includes(column) ? picked.filter((c) => c !== column) : [...picked, column] }
      state.donePage = 0
      savePrefs()
      break
    }
    case 'filter-reset':
      // Devices have their own button; this resets what the Filter icon holds.
      state.prefs = { ...state.prefs, project: '', showCleared: false, hiddenProjects: [], hideBots: false, statuses: [] }
      savePrefs()
      break
    case 'pick-color':
      state.colorPicker = state.colorPicker === host ? null : host
      break
    case 'set-color': {
      const color = Number(el.dataset.value)
      state.colorPicker = null
      await saveConfig((c) => ({ ...c, devices: { ...c.devices, [host]: { ...c.devices[host], color } } }))
      return
    }
    case 'toggle-advanced':
      state.advancedOpen = !state.advancedOpen
      break
    case 'toggle-log':
      state.logOpen = !state.logOpen
      if (state.logOpen) {
        await loadLog()
        return
      }
      break
    case 'tidy-preview':
      state.tidy = { phase: 'loading', changes: [] }
      paint()
      try {
        state.tidy = { phase: 'preview', changes: (await orca.plugin.request('sync.preview')).changes }
      } catch (error) {
        state.tidy = { phase: 'done', changes: [], message: words(state).tidyCountFailed((error as Error).message) }
      }
      break
    case 'tidy-apply': {
      const keys = state.tidy.changes.map((c) => c.workspaceKey)
      state.tidy = { ...state.tidy, phase: 'applying' }
      paint()
      try {
        const r = await orca.plugin.request('sync.apply', { workspaceKeys: keys }, { timeoutMs: 120000 })
        const message = r.stopped ?? words(state).tidyMoved(r.applied, r.failed)
        state.tidy = { phase: 'done', changes: [], message, ...(r.applied > 0 ? { batchId: r.batchId } : {}) }
      } catch (error) {
        state.tidy = { phase: 'done', changes: [], message: words(state).failedPlain((error as Error).message) }
      }
      if (state.logOpen) await loadLog()
      break
    }
    case 'tidy-undo': {
      const batchId = el.dataset.batch ?? ''
      state.tidy = { phase: 'applying', changes: [] }
      paint()
      try {
        const r = await orca.plugin.request('sync.undo', { batchId }, { timeoutMs: 120000 })
        state.tidy = { phase: 'done', changes: [], message: words(state).tidyRestored(r.restored, r.skipped) }
      } catch (error) {
        state.tidy = { phase: 'done', changes: [], message: words(state).undoFailed((error as Error).message) }
      }
      if (state.logOpen) await loadLog()
      break
    }
    case 'tidy-cancel':
      state.tidy = { phase: 'idle', changes: [] }
      break
    default:
      return
  }
  paint()
}

async function onChange(el: HTMLInputElement | HTMLSelectElement): Promise<void> {
  const action = el.dataset.action
  const host = el.dataset.host ?? ''
  const checked = (el as HTMLInputElement).checked
  switch (action) {
    case 'notify-enabled':
      await saveConfig((c) => ({ ...c, notify: checked }))
      return
    case 'git-enabled':
      await saveConfig((c) => ({ ...c, gitPreview: checked }))
      return
    case 'filter-host':
      state.prefs = { ...state.prefs, hostsOff: checked ? state.prefs.hostsOff.filter((h) => h !== host) : [...state.prefs.hostsOff, host] }
      savePrefs()
      break
    case 'filter-project':
      state.prefs = { ...state.prefs, project: el.value }
      savePrefs()
      break
    case 'filter-cleared':
      state.prefs = { ...state.prefs, showCleared: checked }
      savePrefs()
      break
    case 'filter-hide-bots':
      state.prefs = { ...state.prefs, hideBots: checked }
      state.donePage = 0
      savePrefs()
      break
    case 'set-label': {
      // The box shows the name in use; emptying it goes back to the default name.
      const label = el.value.trim()
      const current = state.snapshot?.hosts.find((h) => h.key === host)?.label
      if (label === current) return
      await saveConfig((c) => ({ ...c, devices: { ...c.devices, [host]: { ...c.devices[host], label } } }))
      return
    }
    case 'sync-enabled':
      await saveConfig((c) => ({ ...c, sync: { ...c.sync, enabled: checked } }))
      return
    case 'sync-host':
      await saveConfig((c) => ({ ...c, sync: { ...c.sync, hosts: { ...c.sync.hosts, [host]: checked } } }))
      return
    case 'sync-active':
    case 'sync-done': {
      const value = el.value.trim()
      if (!/^[a-z0-9][a-z0-9_-]*$/i.test(value)) {
        state.notice = words(state).badStatusId
        break
      }
      const field = action === 'sync-active' ? 'activeStatus' : 'doneStatus'
      await saveConfig((c) => ({ ...c, sync: { ...c.sync, [field]: value } }))
      return
    }
    default:
      return
  }
  paint()
}

/**
 * Cards keep still under the pointer. While it moves over the board their order holds (statuses and
 * texts still update; a card that changes column still moves), and comes up to date when it leaves
 * or rests a moment. A press holds the whole board until it is let go, and a click counts only on
 * the card it was pressed on.
 */
const HOLD_REST_MS = 3000
const PRESS_MAX_MS = 1500
let holdTimer = 0
let pressTimer = 0
/** The card a pointer was pressed on (null: outside any card); undefined when no press is under way. */
let pressedCard: string | null | undefined
const cardOf = (el: Element | null) => el?.closest<HTMLElement>('.card[data-key]')?.dataset.key ?? null

function holdOrder(): void {
  if (!state.held) state.held = orderOf(state)
  clearTimeout(holdTimer)
  holdTimer = window.setTimeout(releaseOrder, HOLD_REST_MS)
}

function releaseOrder(): void {
  clearTimeout(holdTimer)
  const held = state.held
  if (!held) return
  state.held = null
  // Redraw only when the order really changed meanwhile.
  if (orderOf(state).join('\n') !== held.join('\n')) paint()
}

function letGo(): void {
  if (!pressed) return
  pressed = false
  clearTimeout(pressTimer)
  // After the click that follows the release has been handled.
  if (pendingRender) setTimeout(() => paint(), 0)
}

root.addEventListener('pointermove', (event) => {
  // A finger has no hover: nothing to hold for.
  if (event.pointerType !== 'touch' && !state.settings && !state.setup) holdOrder()
})
root.addEventListener('pointerleave', () => releaseOrder())
root.addEventListener('pointerdown', (event) => {
  pressedCard = cardOf(event.target as Element)
  pressed = true
  clearTimeout(pressTimer)
  // A release outside the panel may never arrive: the board does not wait for it long.
  pressTimer = window.setTimeout(letGo, PRESS_MAX_MS)
})
window.addEventListener('pointerup', letGo)
window.addEventListener('pointercancel', letGo)
window.addEventListener('blur', letGo)

root.addEventListener('click', (event) => {
  const target = event.target as HTMLElement
  // Pressed on one card and let go on another (a card moved under the pointer meanwhile): no click.
  // A click from the keyboard (detail 0) has no press.
  const was = pressedCard
  pressedCard = undefined
  if (event.detail > 0 && was !== undefined && cardOf(target) !== null && cardOf(target) !== was) return
  // A RAM chip sits inside the card's open button: its click opens or closes its note only.
  // The git chip, likewise, opens or closes the git preview under its card.
  const gitChip = target.closest<HTMLElement>('[data-git]')
  if (gitChip && root.contains(gitChip)) {
    toggleGit(gitChip.dataset.git ?? '')
    return
  }
  const chip = target.closest<HTMLElement>('[data-tip]')
  if (chip && root.contains(chip)) {
    state.tip = state.tip === chip.dataset.tip ? null : chip.dataset.tip ?? null
    paint()
    return
  }
  // Any other click closes an open note or dropdown first.
  let closed = false
  if (state.tip) {
    state.tip = null
    closed = true
  }
  if (state.dropdown && !target.closest('.dropdown')) {
    state.dropdown = null
    closed = true
  }
  const el = target.closest<HTMLElement>('button[data-action]')
  if (el && root.contains(el)) void onAction(el)
  else if (closed) paint()
})
/**
 * Puts text on the clipboard. Orca's panel frame may refuse the Clipboard API; the older copy
 * command, run inside the same click, still works there.
 */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none'
    const before = document.activeElement as HTMLElement | null
    document.body.append(area)
    area.select()
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    area.remove()
    before?.focus?.({ preventScroll: true })
    return ok
  }
}

root.addEventListener('change', (event) => {
  const el = event.target as HTMLInputElement | HTMLSelectElement
  if (el?.dataset?.action) void onChange(el)
})
root.addEventListener('input', (event) => {
  const el = event.target as HTMLInputElement
  // The memory editor keeps what is typed; nothing is redrawn until Save or Cancel.
  if (el?.dataset?.action === 'setup-draft') {
    const edit = state.setup?.file?.edit
    if (edit) edit.draft = (el as unknown as HTMLTextAreaElement).value
    return
  }
  if (el?.dataset?.action === 'setup-search') {
    if (state.setup) state.setup = { ...state.setup, query: el.value }
    paint()
    searchInside()
    return
  }
  if (el?.dataset?.action !== 'search') return
  state.query = el.value
  state.donePage = 0
  paint()
})
root.addEventListener('keydown', (event) => {
  const el = event.target as HTMLInputElement
  if (event.key === 'Escape' && el?.dataset?.action === 'setup-search' && state.setup?.query) {
    state.setup = { ...state.setup, query: '' }
    paint()
    return
  }
  if (event.key === 'Escape' && el?.dataset?.action === 'search' && state.query) {
    state.query = ''
    state.donePage = 0
    paint()
    return
  }
  if (event.key === 'Enter' && el?.dataset?.action === 'set-label') el.blur()
  // Arrow keys move through an open dropdown's choices.
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && state.dropdown) {
    const options = [...root.querySelectorAll<HTMLElement>('.dd-option')]
    if (options.length) {
      event.preventDefault()
      const at = options.indexOf(document.activeElement as HTMLElement)
      const next = event.key === 'ArrowDown' ? Math.min(options.length - 1, at + 1) : Math.max(0, at - 1)
      options[next].focus()
    }
    return
  }
  if (event.key === 'Escape' && (state.tip || state.dropdown)) {
    const wasDropdown = state.dropdown
    state.tip = null
    state.dropdown = null
    paint()
    if (wasDropdown) root.querySelector<HTMLElement>('.dd-button')?.focus()
    return
  }
  // Escape leaves a diff for its list, then closes the git preview.
  if (event.key === 'Escape' && state.git) {
    if (state.git.diff) closeGitDiff(state.git)
    else {
      state.git = null
      paint()
    }
    return
  }
  if (event.key === 'Escape' && (state.popover || state.colorPicker)) {
    state.popover = null
    state.colorPicker = null
    paint()
  }
})
root.addEventListener('focusout', () => {
  if (pendingRender) setTimeout(() => (isEditing() ? undefined : paint()), 0)
})

// ---- git preview under a card ----
// Commits Mini's view of the card's workspace: read on open, again every few seconds while it is
// open and when the chip's numbers change, and more commits when the list is scrolled to its end.
const GIT_PAGE = 30
const GIT_MAX = 500
const GIT_POLL_MS = 8000
let gitBusy = false
/** A read asked for while another runs (another branch picked): it runs right after. */
let gitAgain = false
let gitDiffGen = 0

const gitSig = (s: GitSummary | null | undefined): string => (s ? [s.head, s.branch, s.upstream, s.files, s.ahead, s.behind].join('|') : '')

function toggleGit(cardKey: string): void {
  state.tip = null
  if (state.git?.card === cardKey) {
    state.git = null
    paint()
    return
  }
  const card = state.snapshot?.cards.find((c) => c.key === cardKey)
  if (!card) return
  state.git = newGitUi(cardKey, card.workspaceKey, GIT_PAGE)
  gitListTop = 0
  paint()
  void loadGit(state.git)
}

/** Closes the preview when its card is gone or the preview is turned off; reads again when the chip changed. */
function syncGit(snapshot: Snapshot): void {
  const ui = state.git
  if (!ui) return
  const card = snapshot.cards.find((c) => c.key === ui.card)
  const summary = snapshot.config.gitPreview && card ? snapshot.git?.[card.workspaceKey] : undefined
  if (!summary) {
    state.git = null
    return
  }
  if (ui.detail && !ui.diff && gitSig(summary) !== gitSig(ui.detail.summary)) void loadGit(ui, { silent: true })
}

async function loadGit(ui: GitUi, options: { limit?: number; silent?: boolean } = {}): Promise<void> {
  if (gitBusy) {
    if (!options.silent) gitAgain = true
    return
  }
  gitBusy = true
  const ref = ui.viewRef?.ref
  const path = ui.history ?? undefined
  const limit = options.limit ?? ui.limit
  const before = JSON.stringify([ui.status, ui.message, ui.detail])
  if (!options.silent) {
    ui.status = 'loading'
    paint()
  }
  const first = !ui.detail
  try {
    const answer = await orca.plugin.request('board.git', { cardKey: ui.card, limit, ...(ref ? { ref } : {}), ...(path !== undefined ? { path } : {}) }, { timeoutMs: 30000 })
    // Closed, or another branch or file picked meanwhile: that one is read next.
    if (state.git !== ui || ui.viewRef?.ref !== ref || (ui.history ?? undefined) !== path) return
    if (answer.ok) {
      if (first) requestAnimationFrame(revealGit)
      ui.detail = answer.value
      ui.status = 'ready'
      ui.message = null
      ui.limit = limit
    } else {
      ui.status = 'error'
      ui.message = answer.message
    }
  } catch (error) {
    if (state.git !== ui) return
    ui.status = 'error'
    ui.message = (error as Error).message
  } finally {
    gitBusy = false
    if (state.git === ui) {
      const wasMore = ui.loadingMore
      ui.loadingMore = false
      if (!options.silent || wasMore || JSON.stringify([ui.status, ui.message, ui.detail]) !== before) paint()
    }
    const again = gitAgain || (state.git === ui && ui.viewRef?.ref !== ref)
    gitAgain = false
    if (again && state.git) void loadGit(state.git)
  }
}

/** The branch list behind the branch icon: branches and worktrees, only read. */
async function loadBranches(ui: GitUi): Promise<void> {
  const list: NonNullable<GitUi['branchList']> = { status: 'loading', ...(ui.branchList?.value ? { value: ui.branchList.value } : {}) }
  ui.branchList = list
  try {
    const answer = await orca.plugin.request('board.gitBranches', { cardKey: ui.card }, { timeoutMs: 30000 })
    if (state.git !== ui || ui.branchList !== list) return
    ui.branchList = answer.ok ? { status: 'ready', value: answer.value } : { status: 'error', message: answer.message }
  } catch (error) {
    if (state.git !== ui || ui.branchList !== list) return
    ui.branchList = { status: 'error', message: (error as Error).message }
  }
  paint()
}

async function loadCommit(ui: GitUi, sha: string): Promise<void> {
  ui.details.set(sha, { status: 'loading' })
  paint()
  try {
    const answer = await orca.plugin.request('board.gitCommit', { cardKey: ui.card, sha }, { timeoutMs: 30000 })
    if (state.git !== ui) return
    ui.details.set(sha, answer.ok ? { status: 'ready', detail: answer.value } : { status: 'error', message: answer.message })
  } catch (error) {
    if (state.git !== ui) return
    ui.details.set(sha, { status: 'error', message: (error as Error).message })
  }
  paint()
}

async function openGitDiff(ui: GitUi, source: GitDiffSource, key: string): Promise<void> {
  const gen = ++gitDiffGen
  ui.opened = key
  ui.tabError = null
  ui.diff = { source, status: 'loading' }
  paint()
  try {
    const answer = await orca.plugin.request('board.gitDiff', { cardKey: ui.card, source }, { timeoutMs: 30000 })
    if (state.git !== ui || gen !== gitDiffGen || !ui.diff) return
    ui.diff = answer.ok ? { source, status: 'ready', diff: answer.value } : { source, status: 'error', message: answer.message }
  } catch (error) {
    if (state.git !== ui || gen !== gitDiffGen || !ui.diff) return
    ui.diff = { source, status: 'error', message: (error as Error).message }
  }
  paint()
}

/**
 * Brings a preview just opened into view: the board scrolls until its end shows, but never so far
 * that the card's own top leaves the view.
 */
function revealGit(): void {
  const card = root.querySelector<HTMLElement>('[data-git-panel]')?.closest<HTMLElement>('.card')
  if (!card) return
  let box: HTMLElement | null = card.parentElement
  while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement
  const view = box ? box.getBoundingClientRect() : { top: 0, bottom: window.innerHeight }
  const at = card.getBoundingClientRect()
  const by = Math.min(at.bottom - view.bottom + 8, at.top - view.top - 8)
  if (by <= 0) return
  if (box) box.scrollBy({ top: by, behavior: 'smooth' })
  else window.scrollBy({ top: by, behavior: 'smooth' })
}

/** Source Control's + and −: the answer is the preview after, so the file moves at once. */
async function stageGit(ui: GitUi, stage: boolean, paths: string[] | 'all'): Promise<void> {
  if (ui.staging || (paths !== 'all' && paths.length === 0)) return
  ui.staging = true
  ui.stageError = null
  paint()
  try {
    const answer = await orca.plugin.request('board.gitStage', { cardKey: ui.card, stage, ...(paths === 'all' ? { all: true } : { paths }) }, { timeoutMs: 30000 })
    if (state.git !== ui) return
    if (answer.ok) {
      ui.detail = answer.value
      ui.status = 'ready'
    } else ui.stageError = { action: stage ? 'stage' : 'unstage', message: answer.message }
  } catch (error) {
    if (state.git !== ui) return
    ui.stageError = { action: stage ? 'stage' : 'unstage', message: (error as Error).message }
  } finally {
    if (state.git === ui) {
      ui.staging = false
      paint()
    }
  }
}

function closeGitDiff(ui: GitUi): void {
  gitDiffGen++
  ui.diff = null
  ui.tabError = null
  paint()
}

installTips()

// Scrolling the list to its end asks for the next commits.
root.addEventListener(
  'scroll',
  (event) => {
    const el = event.target
    if (!(el instanceof HTMLElement) || !el.matches('[data-gx-scroll]')) return
    const ui = state.git
    if (!ui?.detail?.hasMore || ui.loadingMore || gitBusy || ui.limit >= GIT_MAX) return
    if (el.scrollTop + el.clientHeight < el.scrollHeight - 120) return
    ui.loadingMore = true
    paint()
    void loadGit(ui, { limit: Math.min(GIT_MAX, ui.limit + GIT_PAGE), silent: true })
  },
  true
)
setInterval(() => {
  const ui = state.git
  if (ui && !ui.diff && document.visibilityState === 'visible') void loadGit(ui, { silent: true })
}, GIT_POLL_MS)

orca.plugin.on('board.changed', (snapshot) => applySnapshot(snapshot))

// Paired servers send no events: while the panel is visible it tells the worker so, and the
// worker reads them every few seconds. Hidden, the worker falls back to its slower pace.
setInterval(() => {
  if (document.visibilityState === 'visible') void fetchSnapshot()
}, HEARTBEAT_MS)
setInterval(() => {
  if (document.visibilityState === 'visible') paint()
}, CLOCK_MS)
// "4s ago" beside each device keeps counting between readings, without redrawing the board.
setInterval(() => {
  if (document.visibilityState !== 'visible') return
  const now = Date.now()
  const t = words(state)
  for (const el of root.querySelectorAll<HTMLElement>('[data-age]')) {
    const at = Number(el.dataset.age)
    if (at > 0) el.textContent = t.readAgo(Math.max(0, Math.round((now - at) / 1000)))
  }
}, 1000)
// Redraw on the next frame after a resize (at most once a frame while the sidebar is dragged),
// so the columns and Done's page size follow the new width at once.
let resizeFrame = 0
window.addEventListener('resize', () => {
  if (resizeFrame) return
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0
    paint()
  })
})
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return
  paint()
  void fetchSnapshot()
})

// The wide view: the same board opened as a tab in the middle of Orca (tab bar + -> Agent Board).
// Its file holds nothing and is never written; Orca counts the page as loaded once it asks for it.
if (orca.document) {
  document.documentElement.dataset.place = 'tab'
  void orca.document.get().catch(() => undefined)
}

void (async () => {
  await loadPrefs()
  paint()
  await fetchSnapshot()
})()
