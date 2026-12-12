// Pure rendering: UI state in, HTML string out. No DOM, no Orca, so it runs in tests as is.
import { agentIcon } from './agent-icons'
import type { Card, ClaudeFileKind, ClaudeSetup, Column, GitSummary, HostInfo, HostSystem, RunInfo, Snapshot, SyncChange, SyncLogEntry, WorkspaceRow } from '../src/protocol'
import { renderGitPanel, type GitUi } from './git-view'
import { markdownHtml, splitFrontMatter } from './markdown'
import { COLUMNS, REPOSITORY } from '../src/protocol'
import { agoText, durationText, texts, type Texts } from '../src/i18n'

/** The words of the language being drawn; `render` sets it from the board's settings. */
let T: Texts = texts('en')
/** CSS class of each project icon the panel has loaded, by `repoKey`; `render` sets it. */
let REPO_ICONS: Record<string, string> = {}

export interface Prefs {
  /** Kanban (default) or the tree of coordinators and their workers. */
  mode: 'kanban' | 'tree'
  arrange: 'status' | 'project'
  unit: 'session' | 'workspace'
  hostsOff: string[]
  project: string
  showCleared: boolean
  /** Projects left off the board (Filter → the eye beside each project). */
  hiddenProjects: string[]
  /** Orca Bots and chats left off the board. */
  hideBots: boolean
  /** Only cards in these columns (Filter → Status); none picked shows all. */
  statuses: Column[]
  /** Long diff lines wrap to the card's width (on), or stay one line and scroll sideways. */
  diffWrap: boolean
  /** The git preview's files in their folders. */
  gitTree: boolean
  /** The RAM figure in Devices: Orca's (memory pressure on a Mac), or RAM in use as Activity Monitor counts it. */
  ramMode: RamMode
  /** Devices stays open, also after the panel is shown again (another sidebar tab and back). */
  pinDevices: boolean
  collapsed: string[]
  /** Tree groups opened or closed against their default (active groups open, finished ones closed). */
  treeToggled: string[]
  /** The tree's shape: workers indented under their coordinator, or side by side below it (wide panels). */
  treeStyle: TreeStyle
  /** Groups closed on the Claude setup lists ("page:group"), kept for the next time they open. */
  setupFolded: string[]
  /** Session cards pinned to the top of their column, in the order they were pinned. */
  pinned: string[]
}

export type TreeStyle = 'indent' | 'chart'

export type RamMode = 'pressure' | 'used'

const MAX_PREF_ITEMS = 500
/** Pins kept at most; the oldest goes first. */
export const MAX_PINS = 100
const MAX_PREF_TEXT = 300
const prefStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length <= MAX_PREF_TEXT).slice(0, MAX_PREF_ITEMS) : []

/** Stored preferences made safe to use: whatever is missing, of another type or oversized becomes the default. */
export function normalizePrefs(stored: unknown): Prefs {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>
  return {
    mode: s.mode === 'tree' ? 'tree' : 'kanban',
    arrange: s.arrange === 'project' ? 'project' : 'status',
    unit: s.unit === 'workspace' ? 'workspace' : 'session',
    hostsOff: prefStrings(s.hostsOff),
    project: typeof s.project === 'string' && s.project.length <= MAX_PREF_TEXT ? s.project : '',
    showCleared: s.showCleared === true,
    hiddenProjects: prefStrings(s.hiddenProjects),
    hideBots: s.hideBots === true,
    statuses: prefStrings(s.statuses).filter((c): c is Column => (COLUMNS as readonly string[]).includes(c)),
    diffWrap: s.diffWrap !== false,
    gitTree: s.gitTree === true,
    ramMode: s.ramMode === 'used' ? 'used' : 'pressure',
    pinDevices: s.pinDevices === true,
    collapsed: prefStrings(s.collapsed),
    treeToggled: prefStrings(s.treeToggled),
    treeStyle: s.treeStyle === 'chart' ? 'chart' : 'indent',
    setupFolded: prefStrings(s.setupFolded),
    pinned: [...new Set(prefStrings(s.pinned))].slice(-MAX_PINS)
  }
}

/** The plugin's source, opened from the link at the foot of the board. */
export const REPO_URL = `https://github.com/${REPOSITORY}`

export const DEFAULT_PREFS: Prefs = {
  mode: 'kanban',
  arrange: 'status',
  unit: 'session',
  hostsOff: [],
  project: '',
  showCleared: false,
  hiddenProjects: [],
  hideBots: false,
  statuses: [],
  diffWrap: true,
  gitTree: false,
  ramMode: 'pressure',
  pinDevices: false,
  collapsed: [],
  treeToggled: [],
  treeStyle: 'indent',
  setupFolded: [],
  pinned: []
}

export type Popover = 'devices' | 'filter' | 'view' | null

export interface TidyState {
  phase: 'idle' | 'loading' | 'preview' | 'applying' | 'done'
  changes: SyncChange[]
  message?: string
  batchId?: string
}

export type SetupPage = 'main' | 'memory' | 'instructions' | 'mcp' | 'skills' | 'plugins' | 'hooks'
export interface SetupUi {
  card: string
  page: SetupPage
  loading: boolean
  data?: ClaudeSetup
  error?: string
  /** One memory or instruction file, open for reading. */
  file?: {
    kind: ClaudeFileKind
    id: string
    title: string
    where: string
    size?: number
    modifiedAt?: number
    loading: boolean
    text?: string
    truncated?: boolean
    error?: string
    raw?: boolean
    /** A memory file open for editing: the text as typed so far. */
    edit?: { draft: string; saving: boolean; error?: string } | null
    /** Delete asked; waiting for its confirm. */
    confirmDelete?: boolean
    deleting?: boolean
  } | null
  /** What the last save or delete did, under the header. */
  message?: string | null
  /** Words typed in a list page's filter box. */
  query?: string
  /** Memory or instruction files whose text holds those words, by id, with the line they stand in (asked from the worker). */
  found?: { kind: ClaudeFileKind; query: string; hits: Record<string, string> } | null
}

export interface UiState {
  snapshot: Snapshot | null
  prefs: Prefs
  popover: Popover
  settings: boolean
  /** Claude's setup page for a card's workspace, open in place of the board. */
  setup?: SetupUi | null
  expanded: ReadonlySet<string>
  now: number
  error: string | null
  notice: string | null
  tidy: TidyState
  logOpen: boolean
  log: SyncLogEntry[]
  advancedOpen: boolean
  colorPicker: string | null
  /** While the pointer is over the board: the order cards, workspaces and groups had when it came (see `orderOf`). */
  held?: readonly string[] | null
  /** The card being opened right now, and the one that just opened (shown for a moment). */
  opening?: string | null
  opened?: string | null
  /** What is typed in the search bar. */
  query?: string
  /** The page of the Done column, from 0. */
  donePage?: number
  /** Finished cards per page: as many as fit the screen, measured by the panel. */
  donePageSize?: number
  /** The columns Done is laid out in when the board is very wide (1 to 3), as the panel's styles say. */
  doneColumns?: number
  /** Loaded project icons: `repoKey` -> CSS class holding the picture. */
  repoIcons?: Record<string, string>
  /** The card whose RAM note is open (opened by a click, closed by the next one). */
  tip?: string | null
  /** The git preview open under a card (its chip toggles it). */
  git?: GitUi | null
  /** The open dropdown (`project`), if any. */
  dropdown?: string | null
  /** The footer's star: being sent, or it could not be done from here (the link then opens the page). */
  starring?: boolean
  starFailed?: boolean
  /** The star was given in this visit: the footer says thank you until the panel closes. */
  starThanks?: boolean
  /** The device whose details are open in Devices. */
  device?: string | null
  /** Text just copied (the install command), shown as "Copied" for a moment. */
  copied?: string | null
  /** An ended session clicked: its notice offers a new agent in its workspace (while that notice shows). */
  offer?: { card: string; text: string } | null
  /** The card whose new agent is being opened. */
  startingAgent?: string | null
}

/** The notice of an ended session, with its "Open a new agent here" button. */
function offerButton(state: UiState): string {
  const offer = state.offer
  if (!offer || state.notice !== offer.text) return ''
  const card = state.snapshot?.cards.find((c) => c.key === offer.card)
  if (!card || card.canOpen || card.chat || card.bot || card.agent === 'agent') return ''
  const place = [...new Set([card.project, card.workspace].filter(Boolean))].join(' › ')
  const busy = state.startingAgent === card.key
  return `<button type="button" class="btn small notice-action" data-action="start-agent" data-card="${esc(card.key)}" data-gx-tip="${esc(T.startAgentTip(agentName(card.agent), place))}" ${busy ? 'aria-busy="true" disabled' : ''}>${busy ? T.startingAgent : esc(T.startAgentHere)}</button>`
}


/** Claude's setup for the card's workspace: memory, skills, MCP and the rest. Claude sessions on this Mac only. */
function setupButton(card: Card): string {
  if (card.hostKey !== 'local' || card.agent !== 'claude') return ''
  return `<button type="button" class="setup-btn" data-action="setup-open" data-card="${esc(card.key)}" aria-label="${esc(T.claudeSetup)}" data-gx-tip="${esc(T.claudeSetupTip)}">${icon('sliders')}</button>`
}


const label = (column: Column) => T.columns[column]

const BOARD_LABEL: Record<string, string> = {
  todo: 'Todo',
  'in-progress': 'In progress',
  'in-review': 'In review',
  completed: 'Done'
}

/** Finished cards per page of the Done column. */
export const DONE_PAGE = 10

export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function agentName(agent: string): string {
  const known: Record<string, string> = { claude: 'Claude', codex: 'Codex', omp: 'OMP', gemini: 'Gemini', opencode: 'OpenCode' }
  return known[agent] ?? (agent ? agent.charAt(0).toUpperCase() + agent.slice(1) : 'Agent')
}

export function boardLabel(status: string | null): string {
  return status ? BOARD_LABEL[status] ?? status : '—'
}

export function ago(at: number, now: number): string {
  return agoText(T, at, now)
}

const fullDate = (at: number) => (at ? new Date(at).toLocaleString(T.locale, { dateStyle: 'medium', timeStyle: 'short' }) : '')

/**
 * The first line of an agent's message worth reading on a card: markdown marks dropped, and lines
 * that are only an exit code, JSON or a code fence skipped.
 */
export function readable(text: string): string {
  for (const raw of text.split('\n')) {
    let line = raw.trim()
    if (!line || line.startsWith('```')) continue
    if (/^exit code \d+\.?$/i.test(line) || /^[[{]/.test(line)) continue
    line = line
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s*/, '')
      .replace(/^([-*+]|\d+\.)\s+/, '')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/__(.+?)__/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim()
    if (line.length > 1) return line
  }
  return ''
}

// ---- icons: Lucide (https://lucide.dev, ISC License), 24-unit stroke icons like Orca's own ----
const ICON = {
  filter:
    '<path d="M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z"/>',
  kanban: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M8 7v7"/><path d="M12 7v4"/><path d="M16 7v9"/>',
  tree: '<rect x="16" y="16" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="9" y="2" width="6" height="6" rx="1"/><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"/><path d="M12 12V8"/>',
  view: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  settings:
    '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  run: '<rect width="8" height="8" x="3" y="3" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect width="8" height="8" x="13" y="13" rx="2"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  chevronLeft: '<path d="m15 18-6-6 6-6"/>',
  memory: '<path d="M6 19v-3"/><path d="M10 19v-3"/><path d="M14 19v-3"/><path d="M18 19v-3"/><path d="M8 11V9"/><path d="M16 11V9"/><path d="M12 11V9"/><path d="M2 15h20"/><path d="M2 7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v1.1a2 2 0 0 0 0 3.837V17a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-5.1a2 2 0 0 0 0-3.837Z"/>',
  diff: '<path d="M12 3v14"/><path d="M5 10h14"/><path d="M5 21h14"/>',
  commit: '<circle cx="12" cy="12" r="3"/><line x1="3" x2="9" y1="12" y2="12"/><line x1="15" x2="21" y1="12" y2="12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>',
  layers: '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>',
  laptop: '<path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  star: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  sliders: '<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
  search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  ask: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  key: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5"/>',
  doing: '<path d="M12 19h8"/><path d="m4 17 6-6-6-6"/>',
  background: '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
  bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>'
} as const

export function icon(name: keyof typeof ICON): string {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`
}

function iconButton(action: string, name: keyof typeof ICON, label: string, extra = ''): string {
  return `<button type="button" class="icon-btn" data-action="${action}" aria-label="${esc(label)}" data-gx-tip="${esc(label)}" ${extra}>${icon(name)}</button>`
}

// ---- data shaping ----

export function hostMap(snapshot: Snapshot): Map<string, HostInfo> {
  return new Map(snapshot.hosts.map((h) => [h.key, h]))
}

/** Every word typed must appear in the card's title, place, branch, agent, device or activity. */
export function matchesQuery(card: Card, query: string, hosts?: Map<string, HostInfo>): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const hay = [card.title, card.project, card.workspace, card.branch ?? '', agentName(card.agent), card.agent, hosts?.get(card.hostKey)?.label ?? '', card.activity]
    .join(' ')
    .toLowerCase()
  return words.every((w) => hay.includes(w))
}

/** A project picked in Filter shows even when hidden; otherwise hidden projects stay off the board. */
const projectShown = (project: string, prefs: Prefs) => (prefs.project ? project === prefs.project : !prefs.hiddenProjects.includes(project))
const botShown = (card: Card, prefs: Prefs) => !(prefs.hideBots && (card.bot || card.chat))
/** Filter → Status: the columns picked, or every column when none is. */
const statusShown = (column: Column | null, prefs: Prefs) => !prefs.statuses.length || (column !== null && prefs.statuses.includes(column))

/** Cleared from Orca's list: hidden unless Filter shows them, or it is the session on screen now. */
/** Cleared in Orca's sidebar, a session still shows while it is on screen, pinned, or Filter asks for cleared ones. */
const listedOrHere = (card: Card, prefs: Prefs, snapshot: Snapshot) => prefs.showCleared || card.listed || snapshot.here.includes(card.key) || prefs.pinned.includes(card.key)

export function visibleCards(snapshot: Snapshot, prefs: Prefs, query = '', byStatus = true): Card[] {
  const hosts = query ? hostMap(snapshot) : undefined
  return snapshot.cards.filter(
    (c) =>
      (!byStatus || statusShown(c.column, prefs)) &&
      listedOrHere(c, prefs, snapshot) &&
      !prefs.hostsOff.includes(c.hostKey) &&
      projectShown(c.project, prefs) &&
      botShown(c, prefs) &&
      (!query || matchesQuery(c, query, hosts))
  )
}

const rank = (column: Column | null) => (column === null ? COLUMNS.length : COLUMNS.indexOf(column))

/**
 * Where things sit within their column: pinned cards first, in the order they were pinned. While the
 * pointer is over the board the rest keep the order they had (`held`), and new ones come below
 * them, so nothing moves under the pointer; otherwise the latest activity comes first.
 */
export interface Placing {
  pins: ReadonlyMap<string, number>
  held: ReadonlyMap<string, number> | null
}
const indexOf = (keys: readonly string[]) => new Map(keys.map((key, i) => [key, i] as const))
const NOWHERE: Placing = { pins: new Map(), held: null }

export function placing(prefs: Pick<Prefs, 'pinned'>, held?: readonly string[] | null): Placing {
  return { pins: indexOf(prefs.pinned), held: held ? indexOf(held) : null }
}

/** Lower first: a place in a list (pins, or the held order), with items not in it after those that are. */
const byIndex = (at: ReadonlyMap<string, number>, a: string, b: string): number => {
  const x = at.get(a)
  const y = at.get(b)
  return x === undefined ? (y === undefined ? 0 : 1) : y === undefined ? -1 : x - y
}

const byPlace =
  (p: Placing) =>
  (a: { key: string; lastActiveAt: number }, b: { key: string; lastActiveAt: number }): number =>
    byIndex(p.pins, a.key, b.key) || (p.held ? byIndex(p.held, a.key, b.key) : 0) || b.lastActiveAt - a.lastActiveAt

export function sortCards(cards: Card[], p: Placing = NOWHERE): Card[] {
  const place = byPlace(p)
  return [...cards].sort((a, b) => rank(a.column) - rank(b.column) || place(a, b))
}

/**
 * The order the board shows now (session cards, workspaces, tree groups), taken when the pointer
 * comes over the board and kept while it stays (`UiState.held`). A card that changes column still
 * moves at once: its status is never held back.
 */
export function orderOf(state: UiState): string[] {
  const snapshot = state.snapshot
  if (!snapshot) return []
  const held = state.held ?? null
  return [
    ...sortCards(snapshot.cards, placing(state.prefs, held)).map((c) => c.key),
    ...workspaceItems(snapshot, state.prefs, '', held).map((item) => item.row.key),
    ...treeGroups(snapshot, state.prefs, '', held).map((group) => group.key)
  ]
}

export interface WorkspaceItem {
  row: WorkspaceRow
  agents: Card[]
}

/** One item per workspace, with every agent the worker counted for its column. */
export function workspaceItems(snapshot: Snapshot, prefs: Prefs, query = '', held: readonly string[] | null = null): WorkspaceItem[] {
  const hosts = hostMap(snapshot)
  const p = placing(prefs, held)
  // Workspaces are never pinned; only the held order applies to them.
  const rows = byPlace({ pins: NOWHERE.pins, held: p.held })
  const byWorkspace = new Map<string, Card[]>()
  for (const card of snapshot.cards) {
    const list = byWorkspace.get(card.workspaceKey) ?? []
    list.push(card)
    byWorkspace.set(card.workspaceKey, list)
  }
  return snapshot.workspaces
    .filter((row) => !prefs.hostsOff.includes(row.hostKey) && projectShown(row.project, prefs) && statusShown(row.column, prefs))
    .map((row) => ({ row, agents: sortCards((byWorkspace.get(row.key) ?? []).filter((a) => botShown(a, prefs)), p) }))
    .filter((item) => item.agents.some((a) => listedOrHere(a, prefs, snapshot) && matchesQuery(a, query, hosts)))
    .sort((a, b) => rank(a.row.column) - rank(b.row.column) || rows(a.row, b.row))
}

export function filtersActive(prefs: Prefs): boolean {
  return prefs.hostsOff.length > 0 || otherFiltersActive(prefs)
}

/** The filters that live behind the Filter icon (devices have their own). */
const otherFiltersActive = (prefs: Prefs) => prefs.project !== '' || prefs.showCleared || prefs.hiddenProjects.length > 0 || prefs.hideBots || prefs.statuses.length > 0

export function projectsOf(snapshot: Snapshot): string[] {
  return [...new Set(snapshot.cards.map((c) => c.project))].sort((a, b) => a.localeCompare(b))
}

// ---- pieces ----

function deviceChip(host: HostInfo | undefined): string {
  if (!host) return ''
  const offline = host.state === 'offline'
  return `<span class="device" style="--dc: var(--device-${host.color})" data-gx-tip="${esc(host.label)}${offline ? ` · ${T.offline}` : ''}">${esc(host.label)}</span>`
}

/** One beat of the "sedang jalan" pulse. The panel keeps the beat going across redraws. */
export const LIVE_CYCLE_MS = 2400
const LIVE_DOT = '<span class="live" aria-hidden="true"></span>'

function statusPill(column: Column | null): string {
  if (!column) return ''
  return `<span class="pill pill-${column}">${column === 'running' ? LIVE_DOT : ''}${label(column)}</span>`
}

/** Devices shows while opened, and always while pinned. */
export const devicesOpen = (state: Pick<UiState, 'popover' | 'prefs'>) => state.popover === 'devices' || state.prefs.pinDevices === true

const hostState = (h: HostInfo) => (h.state === 'offline' ? T.offline : h.state === 'loading' ? T.loading : T.connected)

/**
 * One small header button: a dot per device in its color, hollow while it is offline or loading.
 * It opens the device list (status, and show or hide its cards).
 */
function devicesButton(snapshot: Snapshot, state: UiState): string {
  const summary = `${T.devices}: ${snapshot.hosts.map((h) => `${h.label} ${hostState(h)}`).join(', ')}`
  const offline = snapshot.hosts.some((h) => h.state === 'offline')
  const mark = offline ? 'data-warn="true"' : state.prefs.hostsOff.length > 0 ? 'data-active="true"' : ''
  return iconButton('toggle-devices', 'laptop', summary, `aria-expanded="${devicesOpen(state)}" ${mark}`)
}

/** "1.3 GB", "640 MB", "64 GB". */
export function bytes(n: number): string {
  const gb = n / 2 ** 30
  if (gb >= 10) return `${Math.round(gb)} GB`
  if (n >= 1000 * 2 ** 20) return `${gb.toFixed(1)} GB`
  return `${Math.max(1, Math.round(n / 2 ** 20))} MB`
}

/** RAM in use in Devices, to a tenth of a gigabyte ("56.6 GB"): two ways of counting are compared there. */
const bytesFine = (n: number): string => (n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(1)} GB` : bytes(n))

/** "1.4G", "640M": the RAM chip on a card. */
export function bytesShort(n: number): string {
  const gb = n / 2 ** 30
  // From 1000 MB on, gigabytes: "1009M" reads worse than "1.0G".
  return n >= 1000 * 2 ** 20 ? `${gb >= 10 ? Math.round(gb) : gb.toFixed(1)}G` : `${Math.max(1, Math.round(n / 2 ** 20))}M`
}

/** A card's workspace git state, for its chip; none on paired servers or when turned off. */
export function gitOf(card: Card, snapshot: Snapshot | null): GitSummary | null {
  if (!snapshot || !snapshot.config.gitPreview) return null
  return snapshot.git?.[card.workspaceKey] ?? null
}

/** A small git chip: how many files changed (or a commit mark when none did); a click opens the preview. */
function gitChip(card: Card, state: UiState): string {
  const git = gitOf(card, state.snapshot)
  if (!git || (git.files === 0 && !git.head)) return ''
  const n = git.files
  const classes = ['git-chip', n ? 'has-changes' : '', state.git?.card === card.key ? 'is-open' : ''].filter(Boolean).join(' ')
  return `<span class="${classes}" data-git="${esc(card.key)}" data-gx-tip="${esc(T.gitChip(n))}">${icon(n ? 'diff' : 'commit')}${n || ''}</span>`
}

/** Under the card: Commits Mini's view of its workspace (changes, commits, diffs). */
function gitPanel(card: Card, state: UiState): string {
  if (!state.git || state.git.card !== card.key || !gitOf(card, state.snapshot)) return ''
  return renderGitPanel(state.git, state.snapshot?.config.language ?? 'en', state.now, state.prefs.diffWrap !== false, state.prefs.gitTree === true)
}

/** A small RAM chip on a session card; a click opens its note. */
/** Opens in Orca: a terminal, or a bot's chat (Orca's `bot chats open`). Other chats have no way in yet. */
export function openable(card: Card): boolean {
  return card.canOpen || Boolean(card.bot && card.sessionId)
}

/** A session Orca put to sleep: a moon in the card's right edge, under its chevron. */
function sleepChip(card: Card): string {
  return card.sleeping ? `<span class="sleep-chip" role="img" aria-label="${esc(T.asleep)}" data-gx-tip="${esc(T.asleepTip)}">${icon('moon')}<span class="zz" aria-hidden="true">z<sup>z</sup></span></span>` : ''
}

/** A session whose terminal is closed: a power mark where an asleep one shows its moon. */
function endedChip(card: Card): string {
  return !card.canOpen && !card.chat && !card.bot ? `<span class="ended-chip" role="img" aria-label="${esc(T.ended)}" data-gx-tip="${esc(T.noTerminal)}">${icon('power')}</span>` : ''
}

function ramChip(card: Card, state: UiState): string {
  if (!(card.memory > 0)) return ''
  return `<span class="ram-chip${state.tip === card.key ? ' is-open' : ''}" data-tip="${esc(card.key)}">${icon('memory')}${bytesShort(card.memory)}</span>`
}

/** The note a RAM chip opens: the session's RAM and its share of the machine's. */
function ramTip(card: Card, host: HostInfo | undefined): string {
  const total = host?.memory?.total
  const share = total ? T.ramShare(`${Math.max(1, Math.round((card.memory / total) * 100))}%`, host!.label, bytes(total)) : ''
  return `<div class="tip" role="tooltip"><span class="tip-main">${icon('memory')}<strong>${bytes(card.memory)}</strong> RAM</span>${share ? `<span class="tip-sub">${esc(share)}</span>` : ''}</div>`
}

export type RamFigure = { used: number; total: number; percent: number } | { missing: 'paired' | 'local' | 'free' }

/**
 * The RAM figure of a machine in a mode, or why that mode has none for it; null when no RAM was
 * read at all. Never a guess: "in use" needs the Mac's own page counts, which exist for this Mac only.
 */
export function ramFigure(host: HostInfo, mode: RamMode): RamFigure | null {
  const memory = host.memory
  if (!memory) return null
  if (mode === 'pressure') return { used: memory.used, total: memory.total, percent: memory.percent }
  if (memory.inUse) return { used: memory.inUse.used, total: memory.total, percent: memory.inUse.percent }
  // Off a Mac, Orca's figure already is memory in use: what Fleet Monitor shows there as well.
  if (memory.kind === 'used') return { used: memory.used, total: memory.total, percent: memory.percent }
  return { missing: memory.kind === 'free' ? 'free' : host.key === 'local' ? 'local' : 'paired' }
}

const ramWhy = (missing: 'paired' | 'local' | 'free') => (missing === 'paired' ? T.ramWhyPaired : missing === 'free' ? T.ramWhyFree : T.ramWhyLocal)

/** How full a machine's RAM is: a short bar and "used / total"; "not available" when the mode has no figure for it. */
function ramMeter(host: HostInfo, mode: RamMode): string {
  const figure = ramFigure(host, mode)
  if (!figure) return ''
  if ('missing' in figure)
    return `<span class="dev-ram is-none" data-gx-tip="${esc(ramWhy(figure.missing))}" aria-label="RAM: ${esc(T.ramUnavailable)}"><span class="dev-label">RAM</span><span class="ram-text">—</span></span>`
  const memory = host.memory!
  const level = figure.percent >= 90 ? ' is-high' : figure.percent >= 75 ? ' is-mid' : ''
  const name = mode === 'used' ? T.ramInUse : memory.kind === 'pressure' ? T.ramPressure : T.ram
  const parts =
    mode === 'used' && memory.inUse
      ? `\n${T.ramParts(bytesFine(memory.inUse.app), bytesFine(memory.inUse.wired), bytesFine(memory.inUse.compressed))}\n${T.ramCached(bytesFine(memory.inUse.cached))}`
      : ''
  const tip = `${name} ${figure.percent}%: ${T.ramOf(bytesFine(figure.used), bytes(figure.total))}${parts}`
  return `<span class="dev-ram${level}" data-gx-tip="${esc(tip)}"><span class="dev-label">RAM</span><span class="ram-bar"><span style="width: ${Math.min(100, Math.max(2, figure.percent))}%"></span></span><span class="ram-text">${ramText(figure.used, figure.total)}</span></span>`
}

/** "31.4 GB / 64 GB", in parts a narrow list can drop: the first unit when both are gigabytes, then the total. */
function ramText(used: number, total: number): string {
  const a = bytesFine(used)
  const b = bytes(total)
  const first = a.endsWith(' GB') && b.endsWith(' GB') ? `${esc(a.slice(0, -3))}<span class="ram-unit"> GB</span>` : esc(a)
  return `${first}<span class="ram-total"> / ${esc(b)}</span>`
}

export type HealthLevel = 'ok' | 'busy' | 'strained' | 'critical'
const HEALTH_ORDER: readonly HealthLevel[] = ['ok', 'busy', 'strained', 'critical']
/** Fleet Monitor's default marks: CPU and memory (pressure, or memory in use off a Mac). */
const CPU_MARKS = { busy: 70, strained: 85, critical: 95 }
const MEMORY_MARKS = { busy: 75, strained: 88, critical: 95 }
/** RAM in use as Activity Monitor counts it, at which this Mac counts as busy. */
const IN_USE_BUSY = 90

const levelFor = (value: number, marks: typeof CPU_MARKS): HealthLevel =>
  value >= marks.critical ? 'critical' : value >= marks.strained ? 'strained' : value >= marks.busy ? 'busy' : 'ok'

/**
 * How a machine is doing, as Fleet Monitor judges it: the worse of its measured CPU and its memory.
 * CPU counts only where it is measured. Null when nothing was read.
 */
export function deviceHealth(host: HostInfo): { level: HealthLevel; reasons: string[] } | null {
  if (host.state !== 'online') return null
  const parts: { level: HealthLevel; text: string; at: number }[] = []
  const add = (level: HealthLevel, text: string, marks: typeof CPU_MARKS) =>
    parts.push({ level, text, at: level === 'critical' ? marks.critical : level === 'strained' ? marks.strained : marks.busy })
  const cpu = host.system?.cpu ?? null
  if (cpu !== null) add(levelFor(cpu, CPU_MARKS), T.healthCpu(cpu), CPU_MARKS)
  if (host.memory) {
    const n = host.memory.percent
    add(levelFor(n, MEMORY_MARKS), host.memory.kind === 'pressure' ? T.healthPressure(n) : T.healthMemory(n), MEMORY_MARKS)
    if (host.memory.inUse) {
      const used = host.memory.inUse.percent
      parts.push({ level: used >= IN_USE_BUSY ? 'busy' : 'ok', text: T.healthInUse(used), at: IN_USE_BUSY })
    }
  }
  if (parts.length === 0) return null
  const rank = (l: HealthLevel) => HEALTH_ORDER.indexOf(l)
  const level = parts.reduce((worst, p) => (rank(p.level) > rank(worst) ? p.level : worst), 'ok' as HealthLevel)
  const reasons = level === 'ok' ? parts.map((p) => p.text) : parts.filter((p) => p.level === level).map((p) => T.healthFrom(p.text, p.at))
  return { level, reasons }
}

/** Four bars like a signal meter: one lit when all is well, four when critical. */
function signal(level: HealthLevel): string {
  const lit = HEALTH_ORDER.indexOf(level) + 1
  return `<span class="sig is-${level}" aria-hidden="true">${[1, 2, 3, 4].map((i) => `<i${i <= lit ? ' class="on"' : ''}></i>`).join('')}</span>`
}

/** "4s ago" beside a device, kept counting by the panel between readings. */
function readAge(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  return `<span class="dev-age" data-age="${at}">${esc(T.readAgo(s))}</span>`
}

const sourceName = (source: HostSystem['source']) => (source === 'agent-board' ? 'Agent Board' : source === 'fleet-monitor' ? 'Fleet Monitor' : null)

/** The command that installs Agent Board on a paired server, by its name when that is plain and unique. */
export function installCommand(host: HostInfo, all: readonly HostInfo[]): string {
  const plain = /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(host.name) && all.filter((h) => h.name === host.name).length === 1
  return `orca plugin install ${REPOSITORY} ${plain ? `--environment "${host.name}"` : `--environment=${host.key}`}`
}

/** A machine's CPU: a short bar and the measured figure; "not measured" where nothing measures it, never a guess. */
function cpuMeter(host: HostInfo): string {
  const system = host.system
  if (!system || host.state === 'offline') return ''
  const load = system.load1.toFixed(1)
  if (system.cpu === null)
    return `<span class="dev-cpu is-none" data-gx-tip="${esc(host.key === 'local' ? T.cpuWhyNoneLocal(system.cores, load) : T.cpuWhyNone(host.label, system.cores, load))}" aria-label="${T.cpu}: ${esc(T.cpuNotMeasured)}"><span class="dev-label">${T.cpu}</span><span class="ram-text">—</span></span>`
  const by = sourceName(system.source)
  const tip = by ? T.cpuTipRemote(host.label, by, system.cores, load) : T.cpuTipMeasured(system.cores, load)
  const level = levelFor(system.cpu, CPU_MARKS)
  const tone = level === 'critical' || level === 'strained' ? ' is-high' : level === 'busy' ? ' is-mid' : ''
  return `<span class="dev-cpu${tone}" data-gx-tip="${esc(tip)}"><span class="dev-label">${T.cpu}</span><span class="ram-bar"><span style="width: ${Math.min(100, Math.max(2, system.cpu))}%"></span></span><span class="ram-text">${system.cpu}%</span></span>`
}

/** The last 30 minutes of a figure: a line over a soft area, broken where the panel was closed. */
export function chart(points: readonly { at: number; value: number | null }[], now: number, level: HealthLevel): string {
  const from = now - 30 * 60000
  const x = (at: number) => Math.max(0, Math.min(100, ((at - from) / (30 * 60000)) * 100))
  const y = (v: number) => 30 - (Math.max(0, Math.min(100, v)) / 100) * 28
  const runs: { at: number; value: number }[][] = []
  let run: { at: number; value: number }[] = []
  let last = 0
  for (const p of points) {
    // A gap of over two minutes is time the panel was closed: the line breaks there.
    if (p.value === null || (run.length && p.at - last > 120000)) {
      if (run.length) runs.push(run)
      run = []
    }
    if (p.value !== null) run.push({ at: p.at, value: p.value })
    last = p.at
  }
  if (run.length) runs.push(run)
  const lines = runs
    .map((r) => {
      const pts = r.length === 1 ? [r[0], { at: r[0].at + 20000, value: r[0].value }] : r
      const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.at).toFixed(2)} ${y(p.value).toFixed(2)}`).join(' ')
      const area = `${line} L${x(pts[pts.length - 1].at).toFixed(2)} 30 L${x(pts[0].at).toFixed(2)} 30 Z`
      return `<path class="chart-area" d="${area}"/><path class="chart-line" d="${line}"/>`
    })
    .join('')
  const end = runs.at(-1)?.at(-1)
  const dot = end ? `<span class="chart-dot" style="left: ${x(end.at)}%; top: ${(y(end.value) / 30) * 100}%"></span>` : ''
  return `<span class="chart is-${level}"><svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>${dot}</span>`
}

/** Under a device: its CPU and RAM of the last 30 minutes, cores and load, Orca's own use and the busiest workspaces. */
function deviceDetail(host: HostInfo, mode: RamMode, now: number, all: readonly HostInfo[] = [], copied: string | null = null): string {
  const system = host.system
  if (host.state === 'offline' || (!system && !host.memory)) return `<div class="dev-detail"><p class="hint">${esc(host.state === 'offline' ? (host.error ?? T.offline) : T.noReading)}</p></div>`
  const history = system?.history ?? []
  const blocks: string[] = []
  if (system && system.cpu !== null) {
    blocks.push(
      `<div class="dev-chart"><div class="dev-chart-head"><span>${T.cpu}</span><strong>${system.cpu}%</strong><span class="muted">${esc(T.cpuMeasured)}</span></div>` +
        chart(history.map((p) => ({ at: p.at, value: p.cpu })), now, levelFor(system.cpu, CPU_MARKS)) +
        `<div class="dev-chart-foot">${esc(T.coresLoad(system.cores, system.load1.toFixed(1)))}</div></div>`
    )
  } else if (system) {
    // Not measured: the load average is what Orca really reports, so that is shown, as itself.
    blocks.push(
      `<div class="dev-chart"><div class="dev-chart-head"><span>${T.cpu}</span><strong class="muted">${esc(T.cpuNotMeasured)}</strong></div>` +
        `<div class="dev-chart-foot">${esc(T.coresLoad(system.cores, system.load1.toFixed(1)))}</div></div>`
    )
  }
  // Where the chosen RAM figure does not exist for this machine, the one Orca does report is charted, under its own name.
  const wanted = ramFigure(host, mode)
  const figure = wanted && 'missing' in wanted ? ramFigure(host, 'pressure') : wanted
  if (figure && !('missing' in figure) && host.memory) {
    const used = mode === 'used' && host.memory.inUse
    const name = used ? T.ramChart : host.memory.kind === 'pressure' ? T.pressureChart : T.memoryChart
    blocks.push(
      `<div class="dev-chart"><div class="dev-chart-head"><span>${esc(name)}</span><strong>${figure.percent}%</strong></div>` +
        chart(history.map((p) => ({ at: p.at, value: used ? p.inUse : p.pressure })), now, levelFor(figure.percent, MEMORY_MARKS)) +
        `<div class="dev-chart-foot">${esc(T.ramOf(bytesFine(figure.used), bytes(figure.total)))}</div></div>`
    )
  }
  const facts: string[] = []
  const by = system && system.cpu !== null ? sourceName(system.source) : null
  if (by) facts.push(`<dt>${T.source}</dt><dd>${esc(T.sourceOn(by, host.label))}</dd>`)
  const inUse = host.memory?.inUse
  if (inUse) facts.push(`<dt>${T.ramInUse}</dt><dd>${esc(T.ramParts(bytesFine(inUse.app), bytesFine(inUse.wired), bytesFine(inUse.compressed)))}</dd>`)
  if (system && (system.orca.cpu > 0 || system.orca.memory > 0))
    facts.push(`<dt>${T.orcaItself}</dt><dd data-gx-tip="${esc(T.oneCore)}">${T.cpu} ${Math.round(system.orca.cpu)}% · RAM ${bytes(system.orca.memory)}</dd>`)
  if (system?.busiest.length) {
    const rows = system.busiest
      .map((w) => {
        const where = [w.project, w.name].filter(Boolean).filter((v, i, all) => all.indexOf(v) === i).join(' › ')
        return `<li><span class="dev-busy-name">${esc(where || '—')}</span><span class="dev-busy-fig" data-gx-tip="${esc(T.oneCore)}">${Math.round(w.cpu)}%</span><span class="dev-busy-fig">${w.memory > 0 ? bytes(w.memory) : ''}</span></li>`
      })
      .join('')
    facts.push(`<dt>${T.busiest}</dt><dd><ul class="dev-busy">${rows}</ul></dd>`)
  }
  // Only when something is off: which figure, and from where it counts. The marks themselves are in the health mark's tooltip.
  const health = deviceHealth(host)
  const judged = health && health.level !== 'ok' ? `<p class="hint">${esc(`${T.health[health.level]}: ${health.reasons.join(', ')}`)}</p>` : ''
  const note = history.length < 2 ? T.chartFilling : T.chartNote
  // A paired server with nothing of its own to tell: the command that gives it measured figures.
  let install = ''
  if (host.key !== 'local' && system && system.cpu === null) {
    const command = installCommand(host, all)
    install =
      `<div class="dev-install"><p class="hint">${esc(T.installForFull(host.label))}</p>` +
      `<div class="dev-command"><code>${esc(command)}</code><button type="button" class="btn small" data-action="copy-text" data-text="${esc(command)}">${copied === command ? `${icon('check')}${T.copied}` : T.copy}</button></div></div>`
  }
  return `<div class="dev-detail"><div class="dev-charts">${blocks.join('')}</div>${facts.length ? `<dl class="dev-facts">${facts.join('')}</dl>` : ''}${install}<p class="hint">${esc(note)}</p>${judged}</div>`
}

function deviceRow(h: HostInfo, prefs: Prefs, mode: RamMode, open: boolean, now: number, all: readonly HostInfo[] = [], copied: string | null = null): string {
  const why = h.state === 'offline' && h.error ? ` data-gx-tip="${esc(h.error)}"` : ''
  const health = deviceHealth(h)
  const status = health
    ? `${h.system ? readAge(h.system.readAt, now) : ''}<span class="dev-health is-${health.level}" data-gx-tip="${esc(`${T.health[health.level]}: ${health.reasons.join(', ')}. ${T.healthMarks}`)}">${signal(health.level)}<span class="dev-health-word">${esc(T.health[health.level])}</span></span>`
    : `<span class="dev-state is-${h.state}"${why}>${hostState(h)}</span>`
  const metrics = h.state === 'offline' ? '' : `${cpuMeter(h)}${ramMeter(h, mode)}`
  const shown = !prefs.hostsOff.includes(h.key)
  // One line: who, CPU, RAM, health. The list is a grid, so each of them lines up down the rows.
  return (
    `<div class="dev-row${open ? ' is-open' : ''}${metrics ? '' : ' is-bare'}" style="--dc: var(--device-${h.color})">` +
    `<input type="checkbox" data-action="filter-host" data-host="${esc(h.key)}" aria-label="${esc(T.showCardsOf(h.label))}" ${shown ? 'checked' : ''}>` +
    `<button type="button" class="dev-main" data-action="device-details" data-host="${esc(h.key)}" aria-expanded="${open}" aria-label="${esc(T.deviceDetails(h.label))}">` +
    `<span class="dev-who"><span class="dot is-${h.state}"></span><span class="dev-name">${esc(h.label)}</span></span>${metrics}<span class="dev-status">${status}</span>${icon(open ? 'chevronDown' : 'chevronRight')}` +
    `</button></div>` +
    (open ? deviceDetail(h, mode, now, all, copied) : '')
  )
}

function devicesPanel(snapshot: Snapshot, prefs: Prefs, open: string | null = null, now = Date.now(), copied: string | null = null): string {
  const mode: RamMode = prefs.ramMode === 'used' ? 'used' : 'pressure'
  const rows = snapshot.hosts.map((h) => deviceRow(h, prefs, mode, open === h.key, now, snapshot.hosts, copied)).join('')
  // Which figure the RAM column shows, chosen here; and a pin, so Devices stays open.
  const modes = snapshot.hosts.some((h) => h.memory)
    ? segmented('set-ram-mode', mode, [['pressure', T.ramModePressure], ['used', T.ramModeUsed]], T.ramMode, { pressure: T.ramPressureHint, used: T.ramUsedHint })
    : ''
  const pinned = prefs.pinDevices === true
  const pinLabel = pinned ? T.unpinDevices : T.pinDevices
  const pin = `<button type="button" class="icon-btn small" data-action="pin-devices" aria-pressed="${pinned}" aria-label="${esc(pinLabel)}" data-gx-tip="${esc(pinLabel)}">${icon('pin')}</button>`
  // A mode with no figure for a machine says why, in words: the row alone reads "not available".
  const missing = new Set<'paired' | 'local' | 'free'>()
  let cpuDash = false
  for (const h of snapshot.hosts) {
    if (h.state === 'offline') continue
    const figure = ramFigure(h, mode)
    if (figure && 'missing' in figure) missing.add(figure.missing)
    if (h.key !== 'local' && h.system && h.system.cpu === null) cpuDash = true
  }
  // A dash in the CPU column of a paired server: one line says what it means and what fills it.
  const notes: string[] = []
  if (cpuDash) {
    missing.delete('paired')
    notes.push(T.dashWhy)
  }
  for (const m of missing) notes.push(ramWhy(m))
  const reasons = notes.map((n) => `<p class="hint">${esc(n)}</p>`).join('')
  return `<div class="popover" role="group" aria-label="${T.devices}">
  <div class="pop-row dev-box"><div class="pop-head"><span class="pop-label">${T.devices}</span><span class="pop-tools">${modes}${pin}</span></div><div class="dev-list">${rows}</div></div>
  <p class="hint">${T.devicesHint}</p>${open ? '' : reasons}
</div>`
}

function cardDetails(card: Card, host: HostInfo | undefined, now: number): string {
  const rows: string[] = []
  if (card.activity) rows.push(`<div class="detail-block"><div class="detail-label">${T.now}</div><div class="detail-text">${esc(card.activity)}</div></div>`)
  if (card.lastMessage) rows.push(`<div class="detail-block"><div class="detail-label">${T.lastMessage}</div><div class="detail-text">${esc(card.lastMessage)}</div></div>`)
  if (card.prompt) rows.push(`<div class="detail-block"><div class="detail-label">${T.lastPrompt}</div><div class="detail-text">${esc(card.prompt)}</div></div>`)
  const facts = [
    [T.workspace, card.workspace],
    ...(card.workspaceNote ? [[T.note, card.workspaceNote]] : []),
    [T.project, card.project],
    ...(card.branch ? [[T.branch, card.branch]] : []),
    [T.agentState, `${card.state || '—'}${card.stateSince ? ` · ${T.since(ago(card.stateSince, now))}` : ''}`],
    [T.device, `${host?.label ?? card.hostKey}${host?.state === 'offline' ? ` (${T.offline})` : ''}`],
    ...(card.memory > 0 ? [[T.ramUse, bytes(card.memory)]] : []),
    ...(card.subagents > 0 ? [[T.subagents, String(card.subagents)]] : []),
    ...(!card.listed ? [[T.orcaList, T.cleared]] : [])
  ]
  rows.push(`<dl class="facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`)
  return `<div class="details">${rows.join('')}</div>`
}

/** Whether a branch only repeats the workspace name (`ada/admin-redesign` in `admin-redesign`). */
function branchRepeats(branch: string, ...names: string[]): boolean {
  return names.some((name) => branch === name || branch.endsWith(`/${name}`))
}

/**
 * Where a session lives, as Orca's sidebar names it: `project › workspace`. It sits on top of
 * the card so it is read first. Under a project heading only the workspace is left, and nothing
 * when the workspace just repeats the project.
 */
/** The project's own favicon or logo when Orca has one, else a folder. */
export function projectIcon(repoKey: string | undefined): string {
  const cls = repoKey ? REPO_ICONS[repoKey] : undefined
  return cls ? `<span class="repo-icon ${cls}" aria-hidden="true"></span>` : icon('folder')
}

export function cardPlace(card: { project: string; workspace: string; repoKey?: string }, showProject: boolean): string {
  const workspace = card.workspace !== card.project ? `<span class="ws-name">${esc(card.workspace)}</span>` : ''
  if (!showProject) return workspace ? `${projectIcon(card.repoKey)}${workspace}` : ''
  return `${projectIcon(card.repoKey)}<span class="project-name">${esc(card.project)}</span>${workspace ? `<span class="sep">›</span>${workspace}` : ''}`
}

/** The grey line under the title: branch (only when it adds something), then the agent with its mark. */
export function cardMeta(card: Card): string {
  const branch = card.branch && !branchRepeats(card.branch, card.workspace, card.project) ? `<span class="branch">${esc(card.branch)}</span>` : ''
  const name = esc(agentName(card.agent))
  return `${branch}<span class="agent" data-gx-tip="${name}">${agentIcon(card.agent)}<span class="agent-name">${name}</span></span>`
}

/** Place row (with the time on its right) above a full-width title; without a place, the title keeps the time. */
function cardHead(place: string, title: string, corner: string, mark = ''): string {
  const titleHtml = `<span class="card-title" data-gx-tip="${esc(title)}">${mark}${esc(title)}</span>`
  return place
    ? `<span class="card-place"><span class="where">${place}</span>${corner}</span>${titleHtml}`
    : `<span class="card-top">${titleHtml}${corner}</span>`
}

/** A session on screen in Orca right now (green). */
const isHereKey = (state: UiState, key: string) => state.snapshot?.here?.includes(key) ?? false

const openingNote = () => `<span class="open-note" role="status"><span class="spinner" aria-hidden="true"></span>${T.opening}</span>`
const openedNote = () => `<span class="open-note done" role="status">${T.opened}</span>`

/**
 * The line under the title: what a waiting agent asks, what a working one is doing, else the
 * readable part of its last message.
 */
export function cardLine(card: Card): string {
  if (card.activity && card.column === 'needs') {
    const permission = card.activityKind === 'permission'
    return `<span class="card-ask" data-gx-tip="${esc(card.activity)}">${icon(permission ? 'key' : 'ask')}<span class="ask-text"><span class="ask-kind">${permission ? T.ask.permission : T.ask.question}</span> ${esc(card.activity)}</span></span>`
  }
  if (card.activityKind === 'background' && card.column === 'running') {
    return `<span class="card-doing is-background" data-gx-tip="${esc(T.backgroundTip)}">${icon('background')}<span class="doing-text"><span class="bg-kind">${T.background}</span>${card.activity ? ` ${esc(card.activity)}` : ''}</span></span>`
  }
  if (card.activity && card.column === 'running') {
    return `<span class="card-doing" data-gx-tip="${esc(card.activity)}">${icon('doing')}<span class="doing-text">${esc(card.activity)}</span></span>`
  }
  const text = readable(card.lastMessage)
  return text ? `<span class="card-msg">${esc(text)}</span>` : ''
}

export function sessionCard(card: Card, hosts: Map<string, HostInfo>, state: UiState, showStatus: boolean, showProject = !showStatus): string {
  const host = hosts.get(card.hostKey)
  const open = state.expanded.has(card.key)
  const flags = [
    card.subagents > 0 ? `<span class="kids" data-gx-tip="${esc(T.startedAgents(card.subagents))}">${icon('tree')}${card.subagents}</span>` : '',
    card.interrupted ? `<span class="flag">${T.interrupted}</span>` : '',
    !card.listed ? `<span class="flag">${T.clearedFlag}</span>` : '',
    card.bot ? `<span class="flag" data-gx-tip="${esc(T.botTip)}">${T.botFlag}</span>` : card.chat ? `<span class="flag" data-gx-tip="${esc(T.chatTip)}">${T.chatFlag}</span>` : ''
  ].join('')
  const opening = state.opening === card.key
  const opened = !opening && state.opened === card.key
  // Running and waiting cards tell how long they have been at it; the rest, how long ago they moved.
  const since = card.stateSince || card.lastActiveAt
  const when =
    card.column === 'running'
      ? T.runningFor(durationText(T, since, state.now))
      : card.column === 'needs'
        ? T.waitingFor(durationText(T, since, state.now))
        : ago(card.lastActiveAt, state.now)
  const corner = opening
    ? openingNote()
    : opened
      ? openedNote()
      : `<time class="ago${card.column === 'needs' ? ' is-waiting' : ''}" data-gx-tip="${esc(fullDate(card.lastActiveAt))}">${
          // A running agent pulses softly; where the status pill shows, the pill carries the pulse.
          card.column === 'running' && !showStatus ? LIVE_DOT : ''
        }${esc(when)}</time>`
  // The session you are on in Orca stays green, so you always know where you are.
  const isHere = isHereKey(state, card.key)
  // A pinned card says so before its title; its button (beside the chevron while hovered) lets go.
  const pinned = state.prefs.pinned.includes(card.key)
  const mark = pinned ? `<span class="pin-mark" role="img" aria-label="${esc(T.pinned)}">${icon('pin')}</span>` : ''
  const pinLabel = pinned ? T.unpinCard : T.pinCard
  // Finished cards on the kanban shrink to two lines; their last message waits in the details.
  const compact = card.column === 'done' && !showStatus
  const place = cardPlace(card, showProject)
  const body = compact
    ? `<span class="card-top"><span class="card-title" data-gx-tip="${esc(card.title)}">${mark}${esc(card.title)}</span>${corner}</span>
    <span class="card-meta"><span class="meta-text">${place ? `<span class="where">${place}</span>` : ''}</span>${flags ? `<span class="flags">${flags}</span>` : ''}<span class="agent" data-gx-tip="${esc(agentName(card.agent))}">${agentIcon(card.agent)}</span>${gitChip(card, state)}${ramChip(card, state)}${deviceChip(host)}</span>`
    : `${cardHead(place, card.title, corner, mark)}
    ${cardLine(card)}
    <span class="card-meta">${showStatus ? statusPill(card.column) : ''}<span class="meta-text">${cardMeta(card)}</span>${flags}${gitChip(card, state)}${ramChip(card, state)}${deviceChip(host)}</span>`
  const classes = ['card', `is-${card.column}`, host?.state === 'offline' ? 'is-offline' : '', compact ? 'is-compact' : '', card.sleeping ? 'is-asleep' : '', !card.canOpen && !card.chat && !card.bot ? 'is-ended' : '', opening ? 'is-opening' : '', opened || isHere ? 'is-here' : '', pinned ? 'is-pinned' : '', state.git?.card === card.key ? 'has-git' : '']
  const ref = chatRef(card, host)
  const copied = state.copied === ref
  return `<article class="${classes.filter(Boolean).join(' ')}" data-key="${esc(card.key)}">
  <button type="button" class="card-main" data-action="open" data-card="${esc(card.key)}" ${openable(card) ? '' : 'aria-disabled="true"'} ${opening ? 'aria-busy="true"' : ''} ${isHere ? 'aria-current="true"' : ''} data-gx-tip="${isHere ? T.youAreHere : card.sleeping ? T.wakeInOrca : openable(card) ? T.openInOrca : card.chat ? T.chatTip : T.noTerminal}">
    ${body}
  </button>
  <button type="button" class="expand" data-action="expand" data-card="${esc(card.key)}" aria-expanded="${open}" aria-label="${open ? T.hideDetails : T.showDetails}" data-gx-tip="${open ? T.hideDetails : T.showDetails}">${icon(open ? 'chevronDown' : 'chevronRight')}</button>
  ${sleepChip(card)}${endedChip(card)}
  ${setupButton(card)}
  <button type="button" class="copy-ref${copied ? ' is-copied' : ''}" data-action="copy-text" data-text="${esc(ref)}" data-label="${esc(card.title)}" aria-label="${esc(T.copyForChat)}" data-gx-tip="${esc(copied ? T.copied : T.copyForChat)}">${icon(copied ? 'check' : 'copy')}</button>
  <button type="button" class="pin-btn" data-action="pin" data-card="${esc(card.key)}" aria-pressed="${pinned}" aria-label="${esc(pinLabel)}" data-gx-tip="${esc(pinLabel)}">${icon('pin')}</button>
  ${state.tip === card.key ? ramTip(card, host) : ''}
  ${gitPanel(card, state)}
  ${open ? cardDetails(card, host, state.now) : ''}
</article>`
}

const STATUS_EN: Record<Column, string> = { needs: 'needs you', running: 'running', stale: 'no update', done: 'done' }

/**
 * What "Copy for a chat" puts on the clipboard: four short lines naming the session, where it runs,
 * and how an agent reaches it with `orca terminal read/send`. Written for an agent, in English.
 * The agent reads the rest from the terminal itself; the board sends nothing.
 */
export function chatRef(card: Card, host: HostInfo | undefined): string {
  const paired = host && host.key !== 'local'
  const env = paired ? ` --environment "${host.name}"` : ''
  const place = [...new Set([card.project, card.workspace])].join(' › ')
  const branch = card.branch && card.branch !== card.workspace ? ` (branch ${card.branch})` : ''
  const device = host ? ` on ${host.label}${paired ? ` (paired Orca server "${host.name}")` : ''}` : ''
  const id = card.sessionId ? ` · session id ${card.sessionId}` : ''
  return [
    `Orca agent session: ${card.title} (${card.agent}, ${STATUS_EN[card.column]})`,
    `Where: ${place}${branch}${device}`,
    card.terminal ? `Terminal: ${card.terminal}${card.sleeping ? ' (asleep: it wakes when opened in Orca)' : ''}${id}` : `No terminal (an Orca chat)${id}`,
    card.terminal ? `Reach it: orca terminal read|send --terminal ${card.terminal}${env}` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

export function workspaceCard(item: WorkspaceItem, hosts: Map<string, HostInfo>, state: UiState, showStatus: boolean): string {
  const { row, agents } = item
  const host = hosts.get(row.hostKey)
  const lead = agents[0]
  const open = state.expanded.has(row.key)
  const counts = COLUMNS.map((c) => [c, agents.filter((a) => a.column === c).length] as const)
    .filter(([, n]) => n > 0)
    .map(([c, n]) => `${n} ${label(c).toLowerCase()}`)
    .join(', ')
  const meta = `${row.branch && !branchRepeats(row.branch, row.workspace, row.project) ? `<span class="branch">${esc(row.branch)}</span>` : ''}<span class="agent">board: ${esc(boardLabel(row.boardStatus))}</span>`
  const agentRows = agents
    .map(
      (a) => `<li><button type="button" class="agent-row${isHereKey(state, a.key) ? ' is-here' : ''}" data-action="open" data-card="${esc(a.key)}" ${openable(a) ? '' : 'aria-disabled="true"'} ${isHereKey(state, a.key) ? 'aria-current="true"' : ''}>${statusPill(a.column)}<span class="agent-title">${esc(a.title)}</span>${
          state.opening === a.key ? openingNote() : state.opened === a.key ? openedNote() : `<span class="ago">${esc(ago(a.lastActiveAt, state.now))}</span>`
        }</button></li>`
    )
    .join('')
  const isHere = agents.some((a) => isHereKey(state, a.key))
  return `<article class="card${isHere ? ' is-here' : ''}" data-key="${esc(row.key)}">
  <button type="button" class="card-main" data-action="open" data-card="${esc(lead?.key ?? '')}" ${lead && openable(lead) ? '' : 'aria-disabled="true"'} data-gx-tip="${T.openMostUrgent}">
    ${cardHead(showStatus ? '' : `${projectIcon(agents[0]?.repoKey)}<span class="project-name">${esc(row.project)}</span>`, row.workspace, `<time class="ago" data-gx-tip="${esc(fullDate(row.lastActiveAt))}">${esc(ago(row.lastActiveAt, state.now))}</time>`)}
    <span class="card-msg">${esc(T.agentCount(agents.length, counts))}</span>
    <span class="card-meta">${showStatus ? statusPill(row.column) : ''}<span class="meta-text">${meta}</span>${deviceChip(host)}</span>
  </button>
  <button type="button" class="expand" data-action="expand" data-card="${esc(row.key)}" aria-expanded="${open}" aria-label="${open ? T.hideAgents : T.showAgents}" data-gx-tip="${open ? T.hideAgents : T.showAgents}">${icon(open ? 'chevronDown' : 'chevronRight')}</button>
  ${open ? `<ul class="agent-list">${agentRows}</ul>` : ''}
</article>`
}

interface Entry {
  key: string
  column: Column | null
  project: string
  html: string
}

function entries(snapshot: Snapshot, state: UiState, showStatus: boolean): Entry[] {
  const hosts = hostMap(snapshot)
  if (state.prefs.unit === 'workspace') {
    return workspaceItems(snapshot, state.prefs, state.query ?? '', state.held).map((item) => ({
      key: item.row.key,
      column: item.row.column,
      project: item.row.project,
      html: workspaceCard(item, hosts, state, showStatus)
    }))
  }
  return sortCards(visibleCards(snapshot, state.prefs, state.query ?? ''), placing(state.prefs, state.held)).map((card) => ({
    key: card.key,
    column: card.column,
    project: card.project,
    html: sessionCard(card, hosts, state, showStatus)
  }))
}

function columnsView(list: Entry[], state: UiState): string {
  const shownColumns = state.prefs.statuses.length ? COLUMNS.filter((c) => state.prefs.statuses.includes(c)) : COLUMNS
  // Wide, the live columns share one row: as many as are picked.
  const live = Math.max(1, shownColumns.filter((c) => c !== 'done').length)
  return `<div class="columns" style="--live-columns:${live}">${shownColumns.map((column) => {
    const items = list.filter((e) => e.column === column)
    // Done grows all day: ten at a time, with a pager instead of an ever longer column.
    const size = Math.max(1, state.donePageSize ?? DONE_PAGE)
    const pages = column === 'done' ? Math.max(1, Math.ceil(items.length / size)) : 1
    const page = Math.min(Math.max(0, state.donePage ?? 0), pages - 1)
    const shown = column === 'done' ? items.slice(page * size, (page + 1) * size) : items
    const toggle = pages > 1 ? pager(page, pages) : ''
    // Wide, Done is a list in two or three columns read top to bottom. Each is its own element,
    // so a row that opens its details pushes down its own column only.
    const columns = column === 'done' && shown.length > 0 ? Math.max(1, Math.min(3, state.doneColumns ?? 1)) : 1
    const each = Math.ceil(shown.length / columns)
    const cards =
      columns > 1
        ? Array.from({ length: columns }, (_, i) => `<div class="done-col">${shown.slice(i * each, (i + 1) * each).map((e) => e.html).join('')}</div>`).join('')
        : shown.map((e) => e.html).join('')
    return `<section class="column col-${column}${items.length === 0 ? ' is-empty' : ''}" aria-label="${label(column)}" data-column="${column}">
  <h2 class="column-head"><span class="col-dot"></span>${label(column)}<span class="count">${items.length}</span></h2>
  <div class="column-body">${cards}${toggle}</div>
</section>`
  }).join('')}</div>`
}

function pager(page: number, pages: number): string {
  const step = (to: number, name: 'chevronLeft' | 'chevronRight', text: string) =>
    `<button type="button" class="icon-btn small" data-action="done-page" data-value="${to}" aria-label="${text}" ${to < 0 || to >= pages ? 'disabled' : ''}>${icon(name)}</button>`
  return `<nav class="pager" aria-label="${esc(T.pageOf(page + 1, pages))}">${step(page - 1, 'chevronLeft', T.prevPage)}<span class="page-no">${page + 1} / ${pages}</span>${step(page + 1, 'chevronRight', T.nextPage)}</nav>`
}

function projectsView(list: Entry[], state: UiState): string {
  const groups = new Map<string, Entry[]>()
  for (const entry of list) {
    const group = groups.get(entry.project) ?? []
    group.push(entry)
    groups.set(entry.project, group)
  }
  const ordered = [...groups.entries()].sort(
    (a, b) => rank(bestColumn(a[1])) - rank(bestColumn(b[1])) || a[0].localeCompare(b[0])
  )
  if (ordered.length === 0) return ''
  return `<div class="groups">${ordered
    .map(([project, items]) => {
      const collapsed = state.prefs.collapsed.includes(project)
      const best = bestColumn(items)
      const counts = COLUMNS.map((c) => [c, items.filter((i) => i.column === c).length] as const).filter(([, n]) => n > 0)
      return `<section class="group">
  <h2 class="group-head"><button type="button" class="group-toggle" data-action="toggle-group" data-project="${esc(project)}" aria-expanded="${!collapsed}">${icon(collapsed ? 'chevronRight' : 'chevronDown')}<span class="group-name">${esc(project)}</span><span class="group-counts">${counts.map(([c, n]) => `<span class="mini mini-${c}" data-gx-tip="${n} ${label(c).toLowerCase()}">${n}</span>`).join('')}</span>${statusPill(best)}</button></h2>
  ${collapsed ? '' : `<div class="group-body">${items.map((i) => i.html).join('')}</div>`}
</section>`
    })
    .join('')}</div>`
}

function bestColumn(items: Entry[]): Column | null {
  return items.reduce<Column | null>((best, e) => (rank(e.column) < rank(best) ? e.column : best), null)
}

// ---- tree ----

export interface TreeNode {
  card: Card
  children: TreeNode[]
}

export interface TreeGroup {
  /** `run:<runKey>` or `project:<name>` */
  key: string
  kind: 'run' | 'project'
  title: string
  roots: TreeNode[]
  cards: Card[]
  best: Column | null
  lastActiveAt: number
  open: boolean
}

const byTitle = (a: TreeNode, b: TreeNode) => a.card.title.localeCompare(b.card.title, undefined, { numeric: true })

/**
 * The visible cards as trees: a card whose parent is visible hangs under it, every other card is a
 * root. Roots are grouped by their run (coordinator and workers together), else by project.
 */
export function treeGroups(snapshot: Snapshot, prefs: Prefs, query = '', held: readonly string[] | null = null): TreeGroup[] {
  const cards = visibleCards(snapshot, prefs, query, false)
  const p = placing(prefs, held)
  const place = byPlace(p)
  const all = new Map(cards.map((card) => [card.key, { card, children: [] } as TreeNode]))
  const tops: TreeNode[] = []
  for (const node of all.values()) {
    const parent = node.card.parentKey ? all.get(node.card.parentKey) : undefined
    if (parent) parent.children.push(node)
    else tops.push(node)
  }
  // Filter → Status keeps the cards in a picked column, and the agents that started them, so a
  // worker still shows under its coordinator.
  const keep = (node: TreeNode): TreeNode | null => {
    const children = node.children.map(keep).filter((c): c is TreeNode => c !== null)
    return children.length || statusShown(node.card.column, prefs) ? { card: node.card, children } : null
  }
  const roots = tops.map(keep).filter((n): n is TreeNode => n !== null)
  const nodes = new Map<string, TreeNode>()
  const index = (node: TreeNode): void => {
    nodes.set(node.card.key, node)
    node.children.forEach(index)
  }
  roots.forEach(index)
  // Workers keep their place by name, so a finished one does not jump around the chart.
  // (Only the kept ones, after Filter → Status.)
  for (const node of nodes.values()) node.children.sort(byTitle)
  const runs = new Map<string, RunInfo>(snapshot.runs.map((r) => [r.key, r]))
  const groups = new Map<string, TreeGroup>()
  const flatten = (node: TreeNode): Card[] => [node.card, ...node.children.flatMap(flatten)]
  for (const root of roots) {
    const run = root.card.runKey ? runs.get(root.card.runKey) : undefined
    const key = run ? `run:${run.key}` : `project:${root.card.project}`
    const group = groups.get(key) ?? {
      key,
      kind: run ? 'run' : 'project',
      title: run ? run.title : root.card.project,
      roots: [],
      cards: [],
      best: null,
      lastActiveAt: 0,
      open: true
    }
    group.roots.push(root)
    for (const card of flatten(root)) {
      group.cards.push(card)
      if (rank(card.column) < rank(group.best)) group.best = card.column
      group.lastActiveAt = Math.max(group.lastActiveAt, card.lastActiveAt)
    }
    groups.set(key, group)
  }
  const list = [...groups.values()]
  for (const group of list) {
    group.roots.sort((a, b) => rank(a.card.column) - rank(b.card.column) || place(a.card, b.card))
    // Finished groups start closed; a click flips the default either way.
    group.open = (group.best !== 'done') !== prefs.treeToggled.includes(group.key)
  }
  // A group holding a pinned card comes first among its kind, by its earliest pin.
  const pin = (group: TreeGroup) => Math.min(...group.cards.map((c) => p.pins.get(c.key) ?? Infinity))
  const groupPlace = byPlace({ pins: NOWHERE.pins, held: p.held })
  return list.sort((a, b) => rank(a.best) - rank(b.best) || pin(a) - pin(b) || groupPlace(a, b))
}

function treeNode(node: TreeNode, hosts: Map<string, HostInfo>, state: UiState, showProject: boolean, chartRoot = false): string {
  const kids = node.children.length
  const inner = `${sessionCard(node.card, hosts, state, true, showProject)}${
    kids ? `<ul class="branch" aria-label="${esc(T.startedBy(node.card.title))}">${node.children.map((c) => treeNode(c, hosts, state, showProject)).join('')}</ul>` : ''
  }`
  // As a chart, a coordinator and its workers scroll sideways together when they do not fit, the
  // coordinator centred over them.
  if (chartRoot && kids) return `<li class="node has-kids chart-root"><div class="tree-chart-scroll" data-chart="${esc(node.card.key)}"><div class="tree-chart">${inner}</div></div></li>`
  return `<li class="node${kids ? ' has-kids' : ''}">${inner}</li>`
}

function treeView(snapshot: Snapshot, state: UiState): string {
  const groups = treeGroups(snapshot, state.prefs, state.query ?? '', state.held)
  if (groups.length === 0) return ''
  const hosts = hostMap(snapshot)
  const chart = state.prefs.treeStyle === 'chart'
  const linked = groups.some((g) => g.roots.some((r) => r.children.length > 0))
  const hint = linked || state.query ? '' : `<p class="hint tree-hint">${T.treeHint}</p>`
  return `${hint}<div class="groups tree-groups">${groups
    .map((g) => {
      const counts = COLUMNS.map((c) => [c, g.cards.filter((card) => card.column === c).length] as const).filter(([, n]) => n > 0)
      const kind = `<span class="group-kind" data-gx-tip="${g.kind === 'run' ? T.orchestrationRun : T.project}">${g.kind === 'run' ? icon('run') : projectIcon(g.cards[0]?.repoKey)}</span>`
      return `<section class="group">
  <h2 class="group-head"><button type="button" class="group-toggle" data-action="toggle-tree-group" data-group="${esc(g.key)}" aria-expanded="${g.open}" data-gx-tip="${esc(g.title)}">${icon(g.open ? 'chevronDown' : 'chevronRight')}${kind}<span class="group-name">${esc(g.title)}</span><span class="group-counts">${counts.map(([c, n]) => `<span class="mini mini-${c}" data-gx-tip="${n} ${label(c).toLowerCase()}">${n}</span>`).join('')}</span></button></h2>
  ${g.open ? `<ul class="tree${chart ? ' is-chart' : ''}">${g.roots.map((r) => treeNode(r, hosts, state, g.kind === 'run', chart)).join('')}</ul>` : ''}
</section>`
    })
    .join('')}</div>`
}

/** A dropdown drawn by the board (not the system's), with the project's icon on each choice. */
function projectDropdown(snapshot: Snapshot, prefs: Prefs, open: boolean): string {
  const repoOf = new Map<string, string>()
  for (const c of snapshot.cards) if (c.repoKey && !repoOf.has(c.project)) repoOf.set(c.project, c.repoKey)
  const choices: [string, string][] = [['', T.allProjects], ...projectsOf(snapshot).map((p): [string, string] => [p, p])]
  const mark = (value: string) => (value ? projectIcon(repoOf.get(value)) : icon('layers'))
  const current = choices.find(([v]) => v === prefs.project) ?? choices[0]
  // Each project has an eye beside it: closed, the project stays off the board.
  const eye = (value: string) => {
    if (!value) return ''
    const hidden = prefs.hiddenProjects.includes(value)
    const label = hidden ? T.showProject(value) : T.hideProject(value)
    return `<button type="button" class="dd-hide${hidden ? ' is-hidden' : ''}" data-action="toggle-hide-project" data-value="${esc(value)}" aria-pressed="${hidden}" aria-label="${esc(label)}" data-gx-tip="${esc(label)}">${icon(hidden ? 'eyeOff' : 'eye')}</button>`
  }
  const list = open
    ? `<ul class="dd-list" role="listbox" aria-label="${T.project}">${choices
        .map(
          ([value, text]) =>
            `<li class="dd-row${prefs.hiddenProjects.includes(value) ? ' is-hidden' : ''}"><button type="button" class="dd-option" role="option" aria-selected="${value === prefs.project}" data-action="pick-project" data-value="${esc(value)}">${mark(value)}<span class="dd-text">${esc(text)}</span>${value === prefs.project ? icon('check') : ''}</button>${eye(value)}</li>`
        )
        .join('')}</ul>`
    : ''
  return `<div class="dropdown${open ? ' is-open' : ''}"><button type="button" class="dd-button" id="filter-project" data-action="toggle-dropdown" data-value="project" aria-haspopup="listbox" aria-expanded="${open}">${mark(current[0])}<span class="dd-text">${esc(current[1])}</span>${icon('chevronDown')}</button>${list}</div>`
}

/** Filter → Status: a button per column, with how many cards it holds under the other filters. */
function statusFilter(snapshot: Snapshot, prefs: Prefs): string {
  const counts = new Map<Column, number>()
  for (const c of visibleCards(snapshot, prefs, '', false)) counts.set(c.column, (counts.get(c.column) ?? 0) + 1)
  return `<div class="pop-row status-row"><span class="pop-label">${T.status}</span><span class="status-picks" role="group" aria-label="${T.status}">${COLUMNS.map((c) => {
    const on = prefs.statuses.includes(c)
    return `<button type="button" class="status-pick pick-${c}" data-action="filter-status" data-value="${c}" aria-pressed="${on}"><span class="col-dot"></span>${label(c)}<span class="count">${counts.get(c) ?? 0}</span></button>`
  }).join('')}</span></div>`
}

function filterPanel(snapshot: Snapshot, prefs: Prefs, dropdown: string | null | undefined): string {
  return `<div class="popover" role="group" aria-label="${T.filter}">
  ${statusFilter(snapshot, prefs)}
  <div class="pop-row"><label class="pop-label" for="filter-project">${T.project}</label>${projectDropdown(snapshot, prefs, dropdown === 'project')}</div>
  ${
    prefs.hiddenProjects.length
      ? `<div class="hidden-list"><span class="pop-label">${T.hiddenProjects}</span>${prefs.hiddenProjects
          .map((p) => `<button type="button" class="hidden-chip" data-action="toggle-hide-project" data-value="${esc(p)}" aria-label="${esc(T.showProject(p))}" data-gx-tip="${esc(T.showProject(p))}"><span class="dd-text">${esc(p)}</span>${icon('close')}</button>`)
          .join('')}</div>`
      : ''
  }
  <label class="check"><input type="checkbox" data-action="filter-hide-bots" ${prefs.hideBots ? 'checked' : ''}>${T.hideBots}</label>
  <label class="check"><input type="checkbox" data-action="filter-cleared" ${prefs.showCleared ? 'checked' : ''}>${T.showCleared}</label>
  ${otherFiltersActive(prefs) ? `<button type="button" class="link" data-action="filter-reset">${T.resetFilter}</button>` : ''}
</div>`
}

function segmented(action: string, value: string, options: [string, string][], label: string, tips: Record<string, string> = {}): string {
  return `<div class="segmented" role="radiogroup" aria-label="${esc(label)}">${options
    .map(
      ([v, text]) =>
        `<button type="button" role="radio" aria-checked="${v === value}" data-action="${action}" data-value="${v}"${tips[v] ? ` data-gx-tip="${esc(tips[v])}"` : ''}>${text}</button>`
    )
    .join('')}</div>`
}

function viewPanel(prefs: Prefs, tree: boolean): string {
  if (tree) {
    return `<div class="popover" role="group" aria-label="${T.view}">
  <div class="pop-row"><span class="pop-label">${T.treeStyle}</span>${segmented('set-tree-style', prefs.treeStyle, [['indent', T.treeIndent], ['chart', T.treeChart]], T.treeStyle, { indent: T.treeIndentTip, chart: T.treeChartTip })}</div>
</div>`
  }
  return `<div class="popover" role="group" aria-label="${T.view}">
  <div class="pop-row"><span class="pop-label">${T.arrange}</span>${segmented('set-arrange', prefs.arrange, [['status', T.byStatus], ['project', T.byProject]], T.arrange)}</div>
  <div class="pop-row"><span class="pop-label">${T.cards}</span>${segmented('set-unit', prefs.unit, [['session', T.perSession], ['workspace', T.perWorkspace]], T.cards)}</div>
</div>`
}

function searchBar(query: string): string {
  return `<div class="search">${icon('search')}<input type="search" data-action="search" value="${esc(query)}" placeholder="${esc(T.search)}" aria-label="${esc(T.search)}" spellcheck="false" autocomplete="off">${
    query ? `<button type="button" class="icon-btn small" data-action="clear-search" aria-label="${esc(T.clearSearch)}" data-gx-tip="${esc(T.clearSearch)}">${icon('close')}</button>` : ''
  }</div>`
}

/**
 * The last line of the board: a quiet "Star on GitHub". Where this machine has the GitHub CLI a
 * press stars the repository itself (the tooltip says so); elsewhere, or when that fails, it opens the page.
 */
function footer(state: UiState): string {
  const star = state.snapshot?.star
  const note = (text: string, cls = '') => `<span class="foot-note${cls}">${icon('star')}${text}</span>`
  // Thanked once, in the visit where the star was given; after that the footer is gone.
  if (star?.done) return state.starThanks ? `<footer class="foot">${note(T.starred, ' is-done')}</footer>` : ''
  if (state.starring) return `<footer class="foot">${note(T.starring)}</footer>`
  const cli = star?.cli === true && !state.starFailed
  const link = `<button type="button" class="link" data-action="${cli ? 'star-repo' : 'open-repo'}" data-gx-tip="${esc(cli ? T.starTipCli(REPOSITORY) : T.starTipOpen)}">${state.starFailed ? '' : icon('star')}${state.starFailed ? T.openOnGitHub : T.starOnGitHub}</button>`
  return `<footer class="foot">${state.starFailed ? `<span class="foot-note">${T.starFailed}</span>` : ''}${link}</footer>`
}

export function renderBoard(state: UiState): string {
  const snapshot = state.snapshot
  const tree = state.prefs.mode === 'tree'
  const header = `<header class="bar">
  <h1 class="title">Agent Board</h1>
  <div class="tools">
    ${snapshot ? devicesButton(snapshot, state) : ''}
    ${iconButton('toggle-filter', 'filter', T.filter, `aria-expanded="${state.popover === 'filter'}" ${snapshot && otherFiltersActive(state.prefs) ? 'data-active="true"' : ''}`)}
    <span class="mode-switch" role="group" aria-label="${T.mode}">${iconButton('set-mode', 'kanban', T.kanban, `data-value="kanban" aria-pressed="${!tree}"`)}${iconButton('set-mode', 'tree', T.tree, `data-value="tree" aria-pressed="${tree}"`)}</span>
    ${iconButton('toggle-view', 'view', T.view, `aria-expanded="${state.popover === 'view'}"`)}
    ${iconButton('open-settings', 'settings', T.settings)}
  </div>
</header>`
  if (!snapshot) {
    return `${header}<div class="empty">${state.error ? `<p class="error">${esc(state.error)}</p>` : `<p class="muted">${T.loadingAgents}</p>`}</div>`
  }
  // Devices can be pinned open; Filter and View then open under it.
  const pop =
    (devicesOpen(state) ? devicesPanel(snapshot, state.prefs, state.device ?? null, state.now, state.copied ?? null) : '') +
    (state.popover === 'filter' ? filterPanel(snapshot, state.prefs, state.dropdown) : state.popover === 'view' ? viewPanel(state.prefs, tree) : '')
  const list = tree ? [] : entries(snapshot, state, state.prefs.arrange === 'project')
  const empty = tree ? visibleCards(snapshot, state.prefs, state.query ?? '').length === 0 : list.length === 0
  const body = empty
    ? `<div class="empty"><p>${filtersActive(state.prefs) || state.query ? T.noMatch : T.noAgents}</p></div>`
    : tree
      ? treeView(snapshot, state)
      : state.prefs.arrange === 'project'
        ? projectsView(list, state)
        : columnsView(list, state)
  const notices = [
    state.notice ? `<div class="notice" role="status"><span class="notice-text">${esc(state.notice)}${offerButton(state)}</span><button type="button" class="icon-btn small" data-action="dismiss-notice" aria-label="${T.close}">${icon('close')}</button></div>` : '',
    snapshot.syncError ? `<div class="notice warn" role="alert">${esc(snapshot.syncError)}</div>` : ''
  ].join('')
  return `${header}${searchBar(state.query ?? '')}${pop}${notices}<main class="board${tree ? ' is-tree' : ''}">${body}</main>${footer(state)}`
}

// ---- settings ----

function devicesSettings(snapshot: Snapshot, state: UiState): string {
  return snapshot.hosts
    .map((h) => {
      const picker =
        state.colorPicker === h.key
          ? `<div class="swatches" role="radiogroup" aria-label="${esc(T.colorOf(h.label))}">${Array.from({ length: 8 }, (_, i) => `<button type="button" role="radio" class="swatch" style="--dc: var(--device-${i})" aria-checked="${i === h.color}" aria-label="${esc(T.colorN(i + 1))}" data-action="set-color" data-host="${esc(h.key)}" data-value="${i}"></button>`).join('')}</div>`
          : ''
      const where = h.name === 'local' ? T.thisMac : h.name
      // A server's own name is shown only when its label says something else ("m1-pro" under "M1 Pro" says nothing).
      const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')
      const origin = h.name === 'local' || plain(h.name) !== plain(h.label) ? `<span class="device-where">${esc(where)}</span>` : ''
      const why = h.state === 'offline' && h.error ? ` data-gx-tip="${esc(h.error)}"` : ''
      return `<div class="set-row device-row">
  <button type="button" class="swatch" style="--dc: var(--device-${h.color})" data-action="pick-color" data-host="${esc(h.key)}" aria-label="${esc(T.changeColorOf(h.label))}" data-gx-tip="${T.changeColor}" aria-expanded="${state.colorPicker === h.key}"></button>
  <input type="text" class="label-input" value="${esc(h.label)}" data-action="set-label" data-host="${esc(h.key)}" aria-label="${esc(T.nameOf(where))}" data-gx-tip="${esc(T.nameOf(where))}" maxlength="32" spellcheck="false">
  ${origin}<span class="device-state is-${h.state}"${why}><span class="state-dot"></span>${hostState(h)}</span>
  ${picker}
</div>`
    })
    .join('')
}

function tidySection(state: UiState): string {
  const t = state.tidy
  if (t.phase === 'loading' || t.phase === 'applying') return `<p class="muted">${t.phase === 'loading' ? T.tidyWorking : T.tidyMoving}</p>`
  if (t.phase === 'preview') {
    if (t.changes.length === 0) return `<p class="muted">${T.tidyNothing}</p><button type="button" class="btn" data-action="tidy-cancel">${T.close}</button>`
    const byTarget = new Map<string, number>()
    for (const c of t.changes) byTarget.set(c.to, (byTarget.get(c.to) ?? 0) + 1)
    const summary = [...byTarget.entries()].map(([to, n]) => `${n} → ${esc(boardLabel(to))}`).join(', ')
    const list = t.changes
      .slice(0, 30)
      .map((c) => `<li><span class="tidy-name">${esc(c.workspace)}</span> <span class="muted">${esc(c.project)}</span> <span class="tidy-move">${esc(boardLabel(c.from))} → ${esc(boardLabel(c.to))}</span></li>`)
      .join('')
    return `<p>${T.tidyWillMove(t.changes.length, summary)}</p>
<ul class="tidy-list">${list}${t.changes.length > 30 ? `<li class="muted">${T.andMore(t.changes.length - 30)}</li>` : ''}</ul>
<div class="btn-row"><button type="button" class="btn primary" data-action="tidy-apply">${T.apply(t.changes.length)}</button><button type="button" class="btn" data-action="tidy-cancel">${T.cancel}</button></div>`
  }
  if (t.phase === 'done') {
    return `<p>${esc(t.message ?? '')}</p><div class="btn-row">${t.batchId ? `<button type="button" class="btn" data-action="tidy-undo" data-batch="${esc(t.batchId)}">${T.undoThese}</button>` : ''}<button type="button" class="btn" data-action="tidy-cancel">${T.close}</button></div>`
  }
  return `<p class="hint">${T.tidyHint}</p><button type="button" class="btn" data-action="tidy-preview">${T.tidyButton}</button>`
}

function logSection(state: UiState): string {
  if (!state.logOpen) return ''
  if (state.log.length === 0) return `<p class="muted">${T.noChanges}</p>`
  const reason = T.reasons
  return `<ul class="log">${state.log
    .map(
      (e) =>
        `<li class="${e.ok ? '' : 'failed'}"><time>${esc(fullDate(e.at))}</time> <span>${esc(e.project)} / ${esc(e.workspace)}</span> <span class="muted">${esc(boardLabel(e.from))} → ${esc(boardLabel(e.to))} · ${reason[e.reason] ?? e.reason}${e.ok ? '' : ` · ${esc(T.failed(e.error ?? ''))}`}</span></li>`
    )
    .join('')}</ul>`
}

/** A row that opens and closes the part under it (Lanjutan, Riwayat perubahan). */
function disclosure(action: string, iconName: keyof typeof ICON, label: string, open: boolean): string {
  return `<button type="button" class="set-row disclosure" data-action="${action}" aria-expanded="${open}">${icon(iconName)}<span>${label}</span>${icon(open ? 'chevronDown' : 'chevronRight')}</button>`
}

export function renderSettings(state: UiState): string {
  const snapshot = state.snapshot
  const header = `<header class="bar">
  <button type="button" class="icon-btn" data-action="close-settings" aria-label="${T.backToBoard}" data-gx-tip="${T.back}">${icon('back')}</button>
  <h1 class="title">${T.settings}</h1>
</header>`
  if (!snapshot) return `${header}<p class="muted">${T.loadingAgents}</p>`
  const sync = snapshot.config.sync
  const hostSwitches = sync.enabled
    ? `<div class="set-row set-stack"><span class="row-label">${T.syncHosts}</span><div class="check-list">${snapshot.hosts
        .map(
          (h) =>
            `<label class="check" style="--dc: var(--device-${h.color})"><input type="checkbox" data-action="sync-host" data-host="${esc(h.key)}" ${sync.hosts[h.key] === false ? '' : 'checked'}><span class="dot"></span>${esc(h.label)}</label>`
        )
        .join('')}</div></div>`
    : ''
  const advanced = state.advancedOpen
    ? `<div class="set-row set-stack advanced">
  <label class="field"><span>${T.activeStatus}</span><input type="text" value="${esc(sync.activeStatus)}" data-action="sync-active" spellcheck="false"></label>
  <label class="field"><span>${T.doneStatus}</span><input type="text" value="${esc(sync.doneStatus)}" data-action="sync-done" spellcheck="false"></label>
  <p class="hint">${T.statusIdHint(sync.protectedStatuses.map((s) => `"${esc(s)}"`).join(', '))}</p>
</div>`
    : ''
  const log = logSection(state)
  return `${header}
<main class="settings">
  <section class="set-section">
    <h2 class="set-title">${T.devices}</h2>
    <div class="set-group">${devicesSettings(snapshot, state)}</div>
    <p class="hint">${T.devicesSettingsHint}</p>
  </section>
  <section class="set-section">
    <h2 class="set-title">${T.notifyTitle}</h2>
    <div class="set-group">
      <label class="set-row toggle-row">
        <span class="toggle-text"><span class="row-label">${T.notifyToggle}</span><span class="hint">${T.notifyHint}</span></span>
        <input type="checkbox" role="switch" class="toggle" data-action="notify-enabled" ${snapshot.config.notify ? 'checked' : ''}>
      </label>
    </div>
  </section>
  <section class="set-section">
    <h2 class="set-title">${T.display}</h2>
    <div class="set-group">
      <div class="set-row choice-row"><span class="row-label">${T.language}</span>${segmented('set-language', snapshot.config.language, [['en', 'English'], ['id', 'Indonesia']], T.language)}</div>
      <label class="set-row toggle-row">
        <span class="toggle-text"><span class="row-label">${T.gitPreview}</span><span class="hint">${T.gitPreviewHint}</span></span>
        <input type="checkbox" role="switch" class="toggle" data-action="git-enabled" ${snapshot.config.gitPreview ? 'checked' : ''}>
      </label>
      <div class="set-row set-stack">
        <div class="choice-row"><span class="row-label">${T.greenMark}</span>${segmented('set-highlight', snapshot.config.highlight, [['visible', T.markVisible], ['one', T.markOne]], T.greenMark)}</div>
        <p class="hint">${esc(T.greenHint)}</p>
      </div>
    </div>
  </section>
  <section class="set-section">
    <h2 class="set-title">${T.syncTitle}</h2>
    <div class="set-group">
      <label class="set-row toggle-row">
        <span class="toggle-text"><span class="row-label">${T.syncToggle}</span><span class="hint">${esc(T.syncHint(boardLabel(sync.activeStatus), boardLabel(sync.doneStatus)))}</span></span>
        <input type="checkbox" role="switch" class="toggle" data-action="sync-enabled" ${sync.enabled ? 'checked' : ''}>
      </label>
      ${hostSwitches}
      ${disclosure('toggle-advanced', 'sliders', T.advanced, state.advancedOpen)}
      ${advanced}
    </div>
    ${snapshot.syncError ? `<div class="notice warn" role="alert">${esc(snapshot.syncError)}</div>` : ''}
  </section>
  <section class="set-section">
    <h2 class="set-title">${T.tidyTitle}</h2>
    <div class="set-group">
      <div class="set-row set-stack tidy">${tidySection(state)}${
        snapshot.lastBatchId && state.tidy.phase === 'idle' ? `<button type="button" class="link" data-action="tidy-undo" data-batch="${esc(snapshot.lastBatchId)}">${T.undoLastTidy}</button>` : ''
      }</div>
      ${disclosure('toggle-log', 'history', T.history, state.logOpen)}
      ${log ? `<div class="set-row set-stack">${log}</div>` : ''}
    </div>
  </section>
</main>`
}

/** A file's size: "640 B", "19.5 KB". */
function fileSize(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** One row of the setup page: a value, or a button into a list when `page` is given. */
function setupRow(iconName: keyof typeof ICON, label: string, value: string, page?: SetupPage, hint?: string): string {
  const inner = `${icon(iconName)}<span class="toggle-text"><span class="row-label">${esc(label)}</span>${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</span><span class="row-value">${esc(value)}</span>`
  return page
    ? `<button type="button" class="set-row nav-row" data-action="setup-page" data-page="${page}">${inner}${icon('chevronRight')}</button>`
    : `<div class="set-row">${inner}</div>`
}

function permissionText(mode: string): string {
  const known: Record<string, string> = { default: T.permDefault, acceptEdits: T.permAcceptEdits, plan: T.permPlan, bypassPermissions: T.permBypass, dontAsk: T.permDontAsk, auto: T.permAuto }
  return known[mode] ?? mode
}

function setupMain(setup: ClaudeSetup): string {
  const on = (n: number) => (n ? T.setupOn(n) : T.setupNone)
  const files = (n: number) => (n ? T.setupFiles(n) : T.setupNone)
  const mcpOn = setup.mcp.filter((m) => m.state === 'on').length
  const pluginsOn = setup.plugins.filter((p) => p.on).length
  const hooks = setup.hooks.reduce((n, h) => n + h.count, 0)
  return `<section class="set-section">
    <h2 class="set-title">${T.setupAgentSection}</h2>
    <div class="set-group">
      ${setupRow('run', T.setupAgent, 'Claude Code')}
      ${setupRow('layers', T.setupModel, setup.model?.value ?? T.setupModelDefault)}
      ${setup.effort ? setupRow('sliders', T.setupEffort, setup.effort.value) : ''}
      ${setupRow('key', T.setupPermissions, setup.permissionMode ? permissionText(setup.permissionMode.value) : T.permDefault)}
      ${setupRow('laptop', T.setupComputer, T.setupThisMac)}
    </div>
    <p class="hint">${esc(T.setupDefaultsHint)}</p>
  </section>
  <section class="set-section">
    <h2 class="set-title">${T.setupMemorySection}</h2>
    <div class="set-group">
      ${setupRow('memory', T.setupMemory, files(setup.memory.length), 'memory')}
      ${setupRow('copy', T.setupInstructions, files(setup.instructions.length), 'instructions')}
    </div>
  </section>
  <section class="set-section">
    <h2 class="set-title">${T.setupAccess}</h2>
    <div class="set-group">
      ${setupRow('globe', T.setupMcp, on(mcpOn), 'mcp')}
      ${setupRow('star', T.setupSkills, setup.skills.length ? String(setup.skills.length) : T.setupNone, 'skills')}
      ${setupRow('view', T.setupPlugins, on(pluginsOn), 'plugins')}
      ${setupRow('bell', T.setupHooks, hooks ? String(hooks) : T.setupNone, 'hooks')}
    </div>
    <p class="hint">${esc(T.setupReadOnly)}</p>
  </section>`
}

/** A file's date, short: "8 Dec" this year, "8 Dec 2025" before it. */
function shortDate(at: number, now: number): string {
  if (!at) return ''
  const d = new Date(at)
  const sameYear = d.getFullYear() === new Date(now).getFullYear()
  return d.toLocaleDateString(T.locale, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })
}

function fileRows(kind: ClaudeFileKind, files: ClaudeSetup['memory'], describe: (f: ClaudeSetup['memory'][number]) => string, now: number, inside: Inside = NOT_INSIDE): string {
  return files
    .map((f) => {
      const tip = [fullDate(f.modifiedAt), fileSize(f.size)].filter(Boolean).join(' · ')
      // Found by its text only: the line the words stand in, under its description.
      const line = inside.lineOf(f)
      return `<button type="button" class="set-row nav-row file-row" data-action="setup-file" data-kind="${kind}" data-id="${esc(f.id)}" data-title="${esc(f.title)}" data-where="${esc(f.where)}" data-size="${f.size}" data-modified="${f.modifiedAt}"><span class="toggle-text"><span class="row-label">${esc(f.title)}</span>${describe(f) ? `<span class="hint clamp">${esc(describe(f))}</span>` : ''}${line ? `<span class="hint set-snippet">${line}</span>` : ''}</span><time class="row-value" data-gx-tip="${esc(tip)}">${esc(shortDate(f.modifiedAt, now))}</time>${icon('chevronRight')}</button>`
    })
    .join('')
}

/**
 * The filter of Memory and CLAUDE.md also looks inside the files: the worker says which hold the
 * words (`SetupUi.found`). A file found by its name or description needs no line; one found by its
 * text shows the line, the words marked.
 */
interface Inside {
  /** Found inside its text (for the words typed now). */
  has(file: { id: string }): boolean
  /** The marked line to show under a file found by its text only, or ''. */
  lineOf(file: { id: string }): string
  /** The worker has not answered for these words yet. */
  searching: boolean
}
const NOT_INSIDE: Inside = { has: () => false, lineOf: () => '', searching: false }

function insideOf(ui: SetupUi, query: string): Inside {
  const kind = ui.page === 'memory' || ui.page === 'instructions' ? ui.page : null
  const words = query.trim()
  if (!kind || !words) return NOT_INSIDE
  const found = ui.found?.kind === kind && ui.found.query === words ? ui.found.hits : null
  if (!found) return { ...NOT_INSIDE, searching: true }
  const named = new Set((kind === 'memory' ? ui.data?.memory ?? [] : ui.data?.instructions ?? []).filter((f) => setupMatch(query, ...fileFields(kind, f))).map((f) => f.id))
  return {
    has: (file) => file.id in found,
    lineOf: (file) => (file.id in found && !named.has(file.id) && found[file.id] ? marked(found[file.id], words) : ''),
    searching: false
  }
}

/** What the filter matches a listed file by, besides its text. */
function fileFields(kind: ClaudeFileKind, f: ClaudeSetup['memory'][number]): string[] {
  return kind === 'memory' ? [f.title, f.description, f.kind ? T.setupMemoryKind(f.kind) : ''] : [f.title, f.where]
}

/** Text with every typed word marked, any case. */
export function marked(text: string, query: string): string {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return esc(text)
  const pattern = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi')
  let out = ''
  let at = 0
  for (const m of text.matchAll(pattern)) {
    out += `${esc(text.slice(at, m.index))}<mark>${esc(m[0])}</mark>`
    at = (m.index ?? 0) + m[0].length
  }
  return out + esc(text.slice(at))
}

/** Whether any field holds the typed words (each word, any case); an empty filter keeps all. */
function setupMatch(query: string, ...fields: (string | undefined)[]): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const text = fields.filter(Boolean).join(' ').toLowerCase()
  return words.every((w) => text.includes(w))
}

/** The filter box above a list page. */
function setupSearch(query: string): string {
  return `<div class="search setup-search">${icon('search')}<input type="search" data-action="setup-search" value="${esc(query)}" placeholder="${esc(T.setupFilter)}" aria-label="${esc(T.setupFilter)}" spellcheck="false" autocomplete="off">${
    query ? `<button type="button" class="icon-btn small" data-action="setup-search-clear" aria-label="${esc(T.clearSearch)}" data-gx-tip="${esc(T.clearSearch)}">${icon('close')}</button>` : ''
  }</div>`
}

/** A group of rows under a heading that opens and closes it. */
function foldSection(key: string, title: string, count: number, rows: string, folded: readonly string[]): string {
  const open = !folded.includes(key)
  return `<section class="set-section">
    <button type="button" class="set-title fold-title" data-action="setup-fold" data-group="${esc(key)}" aria-expanded="${open}">${icon(open ? 'chevronDown' : 'chevronRight')}<span>${esc(title)}</span><span class="count">${count}</span></button>
    ${open ? `<div class="set-group">${rows}</div>` : ''}
  </section>`
}

/** Memory files under their kinds, as Claude files them; the index on its own first. */
function memoryPage(setup: ClaudeSetup, now: number, folded: readonly string[], query: string, inside: Inside): string {
  const shown = setup.memory.filter((f) => setupMatch(query, ...fileFields('memory', f)) || inside.has(f))
  const index = shown.filter((f) => f.title === 'MEMORY.md')
  const rest = shown.filter((f) => f.title !== 'MEMORY.md')
  const order = ['user', 'feedback', 'project', 'reference']
  const kinds = [...order, ...[...new Set(rest.map((f) => f.kind))].filter((k) => !order.includes(k))]
  const section = (key: string, title: string, files: ClaudeSetup['memory'], describe: (f: ClaudeSetup['memory'][number]) => string) =>
    files.length ? foldSection(`memory:${key}`, title, files.length, fileRows('memory', files, describe, now, inside), folded) : ''
  return `<p class="hint">${esc(T.setupMemoryHint)}${setup.project !== setup.workspace ? ` ${esc(T.setupMemoryShared)}` : ''}</p>
  ${shown.length ? '' : `<div class="set-group"><div class="set-row"><span class="hint">${esc(inside.searching ? T.setupSearching : T.setupNoMatch)}</span></div></div>`}
  ${section('index', T.setupMemoryIndexTitle, index, () => T.setupMemoryIndex)}
  ${kinds.map((k) => section(k || 'other', k ? T.setupMemoryKind(k) : T.setupMemoryOther, rest.filter((f) => f.kind === k), (f) => f.description)).join('')}`
}

function stateChip(state: 'on' | 'off' | 'ask'): string {
  return `<span class="state-chip is-${state}">${state === 'on' ? T.setupStateOn : state === 'off' ? T.setupStateOff : T.setupStateAsk}</span>`
}

/** Rows grouped under headings that open and close, in the order the groups are first met. */
function grouped<T>(page: string, items: T[], group: (item: T) => string, row: (item: T) => string, folded: readonly string[]): string {
  const groups = new Map<string, T[]>()
  for (const item of items) groups.set(group(item), [...(groups.get(group(item)) ?? []), item])
  return [...groups].map(([name, list]) => foldSection(`${page}:${name}`, name, list.length, list.map(row).join(''), folded)).join('')
}

function setupList(page: SetupPage, setup: ClaudeSetup, now: number, folded: readonly string[] = [], query = '', inside: Inside = NOT_INSIDE): string {
  const empty = (text: string) => `<div class="set-group"><div class="set-row"><span class="hint">${esc(text)}</span></div></div>`
  // While filtering, every group with a match shows open.
  if (query.trim()) folded = []
  const none = (all: number) => empty(all ? T.setupNoMatch : T.setupNone)
  const instructions = setup.instructions.filter((f) => setupMatch(query, ...fileFields('instructions', f)) || inside.has(f))
  const mcp = setup.mcp.filter((m) => setupMatch(query, m.name, m.transport, m.plugin, m.scope === 'plugin' ? '' : T.setupMcpScope[m.scope]))
  const skills = setup.skills.filter((s) => setupMatch(query, s.name, s.description, s.plugin))
  const plugins = setup.plugins.filter((p) => setupMatch(query, p.name, p.marketplace))
  const hooks = setup.hooks.filter((h) => setupMatch(query, h.event, h.plugin))
  switch (page) {
    case 'memory':
      return setup.memory.length ? memoryPage(setup, now, folded, query, inside) : `<p class="hint">${esc(T.setupMemoryHint)}</p>${empty(T.setupNoMemory)}`
    case 'instructions':
      return `<p class="hint">${esc(T.setupInstructionsHint)}</p>
      ${instructions.length ? `<div class="set-group">${fileRows('instructions', instructions, (f) => `${f.where} · ${T.setupInstructionWhere[f.description as keyof Texts['setupInstructionWhere']] ?? f.description}`, now, inside)}</div>` : setup.instructions.length ? (inside.searching ? empty(T.setupSearching) : none(1)) : empty(T.setupNoInstructions)}`
    case 'mcp':
      return `<p class="hint">${esc(T.setupMcpHint)}</p>
      ${
        mcp.length
          ? grouped(
              'mcp',
              mcp,
              (m) => (m.scope === 'plugin' ? T.setupPluginGroup(m.plugin ?? '') : T.setupMcpScope[m.scope]),
              (m) => `<div class="set-row"><span class="toggle-text"><span class="row-label">${esc(m.name)}</span><span class="hint">${esc(m.transport)}</span></span>${stateChip(m.state)}</div>`,
              folded
            )
          : none(setup.mcp.length)
      }`
    case 'skills':
      return `<p class="hint">${esc(T.setupSkillsHint)}</p>
      ${
        skills.length
          ? grouped(
              'skills',
              skills,
              (s) => (s.source === 'plugin' ? T.setupPluginGroup(s.plugin ?? '') : T.setupSkillSource[s.source]),
              (s) => `<div class="set-row"><span class="toggle-text"><span class="row-label">${esc(s.name)}</span>${s.description ? `<span class="hint clamp">${esc(s.description)}</span>` : ''}</span></div>`,
              folded
            )
          : none(setup.skills.length)
      }`
    case 'plugins':
      return `<p class="hint">${esc(T.setupPluginsHint)}</p>
      ${
        plugins.length
          ? `<div class="set-group">${plugins
              .map((p) => {
                const parts = [p.marketplace, p.skills ? T.setupCountSkills(p.skills) : '', p.mcp ? `${p.mcp} MCP` : '', p.hooks ? T.setupCountHooks(p.hooks) : '', p.installed ? '' : T.setupNotInstalled].filter(Boolean)
                return `<div class="set-row"><span class="toggle-text"><span class="row-label">${esc(p.name)}</span><span class="hint">${esc(parts.join(' · '))}</span></span>${stateChip(p.on && p.installed ? 'on' : 'off')}</div>`
              })
              .join('')}</div>`
          : none(setup.plugins.length)
      }`
    case 'hooks':
      return `<p class="hint">${esc(T.setupHooksHint)}</p>
      ${
        hooks.length
          ? grouped(
              'hooks',
              hooks,
              (h) => (h.source === 'plugin' ? T.setupPluginGroup(h.plugin ?? '') : T.setupHookSource[h.source]),
              (h) => `<div class="set-row"><span class="row-label">${esc(h.event)}</span><span class="row-value">${h.count}</span></div>`,
              folded
            )
          : none(setup.hooks.length)
      }`
    default:
      return setupMain(setup)
  }
}

/** A long path in one short line: its last folder and name, the whole path in the tooltip and the copy button. */
function shortPath(where: string): string {
  const parts = where.split('/').filter(Boolean)
  return parts.length > 2 ? parts.slice(-2).join(' / ') : where
}

/** One memory or CLAUDE.md file: what its front matter says, then its Markdown drawn, or the text as written. */
function setupFileView(f: NonNullable<SetupUi['file']>, setup: ClaudeSetup | undefined, copied: boolean): string {
  const facts = [f.modifiedAt ? fullDate(f.modifiedAt) : '', f.size !== undefined ? fileSize(f.size) : '', f.truncated ? T.setupCutShort : ''].filter(Boolean).join(' · ')
  const pathRow = `<div class="setup-path">
    <span class="path-text" data-gx-tip="${esc(f.where)}">${esc(shortPath(f.where))}</span>
    ${facts ? `<span class="path-facts">${esc(facts)}</span>` : ''}
    <button type="button" class="icon-btn small${copied ? ' is-copied' : ''}" data-action="copy-text" data-text="${esc(f.where)}" aria-label="${esc(T.setupCopyPath)}" data-gx-tip="${esc(copied ? T.copied : T.setupCopyPath)}">${icon(copied ? 'check' : 'copy')}</button>
  </div>`
  if (f.loading) return `${pathRow}<p class="muted">${T.setupLoading}</p>`
  if (f.error) return `${pathRow}<div class="notice warn" role="alert">${esc(f.error)}</div>`
  const text = f.text ?? ''
  if (f.kind === 'memory' && f.edit) {
    const busy = f.edit.saving
    return `${pathRow}
    <textarea class="setup-editor" data-action="setup-draft" spellcheck="false" aria-label="${esc(f.title)}" ${busy ? 'readonly' : ''}>${esc(f.edit.draft)}</textarea>
    ${f.edit.error ? `<div class="notice warn" role="alert">${esc(f.edit.error)}</div>` : ''}
    <div class="setup-actions">
      <button type="button" class="btn small primary" data-action="memory-save" ${busy ? 'aria-busy="true" disabled' : ''}>${busy ? T.memorySaving : T.memorySave}</button>
      <button type="button" class="btn small" data-action="memory-cancel" ${busy ? 'disabled' : ''}>${T.memoryCancel}</button>
      <span class="hint">${esc(T.memoryEditHint)}</span>
    </div>`
  }
  const isIndex = f.title === 'MEMORY.md'
  const actions =
    f.kind !== 'memory'
      ? ''
      : f.confirmDelete
        ? `<div class="setup-confirm" role="alert"><p>${esc(T.memoryDeleteAsk(f.title))}</p><div class="setup-actions">
            <button type="button" class="btn small danger" data-action="memory-delete" ${f.deleting ? 'aria-busy="true" disabled' : ''}>${f.deleting ? T.memoryDeleting : T.memoryDelete}</button>
            <button type="button" class="btn small" data-action="memory-cancel" ${f.deleting ? 'disabled' : ''}>${T.memoryCancel}</button>
          </div></div>`
        : `<div class="setup-actions">
            ${f.truncated ? `<span class="hint">${esc(T.memoryNoEditCut)}</span>` : `<button type="button" class="btn small" data-action="memory-edit">${icon('pencil')}${T.memoryEdit}</button>`}
            ${isIndex ? '' : `<button type="button" class="btn small" data-action="memory-delete-ask">${icon('trash')}${T.memoryDelete}</button>`}
          </div>`
  const toggle = `<button type="button" class="link setup-raw" data-action="setup-raw">${f.raw ? T.setupShowTidy : T.setupShowRaw}</button>`
  if (f.raw) return `${pathRow}${actions}<pre class="setup-text">${esc(text)}</pre>${toggle}`
  const { fields, body } = splitFrontMatter(text)
  // The file's own date is on the path line; the front matter adds its kind.
  const chips = [fields.type ? T.setupMemoryKind(fields.type) : ''].filter(Boolean)
  const lead =
    fields.description || chips.length
      ? `<div class="setup-lead">${fields.description ? `<p>${esc(fields.description)}</p>` : ''}${chips.length ? `<div class="setup-chips">${chips.map((c) => `<span class="state-chip">${esc(c)}</span>`).join('')}</div>` : ''}</div>`
      : ''
  // A link to another memory file (MEMORY.md is a list of them) opens it here.
  const memory = new Map((setup?.memory ?? []).map((m) => [m.id, m]))
  const link = (href: string, label: string): string | null => {
    const target = f.kind === 'memory' ? memory.get(`m:${href.replace(/^\.\//, '')}`) : undefined
    return target
      ? `<button type="button" class="md-link is-file" data-action="setup-file" data-kind="memory" data-id="${esc(target.id)}" data-title="${esc(target.title)}" data-where="${esc(target.where)}" data-size="${target.size}">${label}</button>`
      : null
  }
  return `${pathRow}${actions}${lead}<article class="md">${markdownHtml(body, link) || `<p class="muted">${T.setupEmptyFile}</p>`}</article>${toggle}`
}

/** Claude's setup for a card's workspace, in the panel: read only, like Orca's own bot settings. */
export function renderSetup(state: UiState, ui: SetupUi): string {
  const card = state.snapshot?.cards.find((c) => c.key === ui.card)
  const place = card ? [...new Set([card.project, card.workspace].filter(Boolean))].join(' › ') : ''
  const pageTitle: Record<SetupPage, string> = { main: T.claudeSetup, memory: T.setupMemory, instructions: T.setupInstructions, mcp: T.setupMcp, skills: T.setupSkills, plugins: T.setupPlugins, hooks: T.setupHooks }
  const title = ui.file ? ui.file.title : pageTitle[ui.page]
  // Two short lines, each cut with an ellipsis: where (small), then what (bold).
  const header = `<header class="bar setup-bar">
  <button type="button" class="icon-btn" data-action="setup-back" aria-label="${T.back}" data-gx-tip="${T.back}">${icon('back')}</button>
  <div class="setup-head"><span class="crumb" data-gx-tip="${esc(place)}">${esc(place || 'Claude')}</span><h1 class="title" data-gx-tip="${esc(title)}">${esc(title)}</h1></div>
  <button type="button" class="icon-btn" data-action="setup-close" aria-label="${T.backToBoard}" data-gx-tip="${T.backToBoard}">${icon('close')}</button>
</header>`
  const message = ui.message ? `<div class="notice" role="status">${esc(ui.message)}</div>` : ''
  if (ui.file) return `${header}<main class="settings setup">${message}${setupFileView(ui.file, ui.data, state.copied === ui.file.where)}</main>`
  if (ui.loading && !ui.data) return `${header}<main class="settings setup"><p class="muted">${T.setupLoading}</p></main>`
  if (!ui.data) return `${header}<main class="settings setup"><div class="notice warn" role="alert">${esc(ui.error ?? T.claudeMissing)}</div></main>`
  const who =
    ui.page === 'main'
      ? `<div class="setup-who">${agentIcon('claude')}<span class="toggle-text"><span class="row-label">${esc(card?.workspace ?? '')}</span><span class="hint">${esc(ui.data.workspace)}</span></span></div>`
      : ''
  const query = ui.query ?? ''
  const search = ui.page === 'main' ? '' : setupSearch(query)
  return `${header}<main class="settings setup">${message}${who}${search}${setupList(ui.page, ui.data, state.now, state.prefs.setupFolded, query, insideOf(ui, query))}</main>`
}

export function render(state: UiState): string {
  T = texts(state.snapshot?.config.language)
  REPO_ICONS = state.repoIcons ?? {}
  return state.setup ? renderSetup(state, state.setup) : state.settings ? renderSettings(state) : renderBoard(state)
}

/** The words for the board's current language, for the panel's own messages. */
export function words(state: UiState): Texts {
  return texts(state.snapshot?.config.language)
}
