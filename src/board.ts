// The worker's state: every host's latest read, the board snapshot, jumping to a card and the
// opt-in sync. Orca-free except for the injected dependencies, so tests run it with fakes.
import type { HostPoint, HostSystem } from './protocol'
import { latestReading, readerKeys, type RemoteReading } from './beacon'
import type { MemoryChange } from './claude-setup'
import type { BoardConfig, Card, ClaudeFileKind, ClaudeHit, ClaudeSetup, GitAnswer, GitBranches, GitCommitDetail, GitDetail, GitDiff, GitDiffSource, GitSummary, HostInfo, HostMemory, RunInfo, Snapshot, SyncChange, SyncLogEntry, WorkspaceRow } from './protocol'
import { isChanged, readBranches, readCommit, readDetail, readDiff, readSummary, stagePaths, unstagePaths, type GitFiles, type GitRunner } from './git'
import { DEFAULT_SYNC } from './protocol'
import { DEVICE_COLORS, prettyHostName, hasAddresslessAgents, parseAsleep, parseLivePanes, probeTargets, readHost, waitOf, type HostRead, type WaitInfo } from './model'
import { listRepos, parseMemory, parseRepoIcons, readMemory, type MemoryRead, listPlugins, pluginLogs } from './cli'
import type { MacMemory } from './mac-memory'
import type { StarSource } from './star'
import { activateWorkspace, launchAgent, listTerminals, openBotChat, listWorkspaceTerminals, listEnvironments, listRuns, listWorkers, readWorktrees, setWorkspaceStatus, showTerminal, switchTerminal, type CliRunner } from './cli'
import { linkHost, parseRuns, parseWorkers, type Orchestration } from './runs'
import { visibleTerminalsOf } from './cli'
import { texts } from './i18n'

/** Orca's error cut to its first sentence: a notice is one line, not a manual. */
const AGENT_LABELS: Record<string, string> = { claude: 'Claude', codex: 'Codex', omp: 'OMP', gemini: 'Gemini', opencode: 'OpenCode' }
const agentLabel = (agent: string) => AGENT_LABELS[agent] ?? agent.charAt(0).toUpperCase() + agent.slice(1)

export function shortError(message: string | undefined): string | undefined {
  if (!message) return undefined
  const first = message.split(/(?<=[.!?])\s/)[0] ?? message
  return first.length > 160 ? `${first.slice(0, 157)}…` : first
}
import { bucketOf, normalizeSync, planAutoSync, planTidy, planUndo, warningsOf, type SyncState } from './sync'

export interface Store {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
}

export interface StatusBarItem {
  text: string
  tone: 'neutral' | 'accent' | 'warning'
  tooltip: string
}

export interface ClaudeReader {
  setup(workspace: string): Promise<ClaudeSetup>
  file(workspace: string, kind: ClaudeFileKind, id: string): Promise<{ text: string; truncated: boolean; modifiedAt: number } | null>
  /** Saves a memory file you edited in the panel; refused when it changed since it was read. */
  saveMemory(workspace: string, id: string, text: string, modifiedAt: number): Promise<MemoryChange>
  /** Deletes a memory file and its line in MEMORY.md. */
  deleteMemory(workspace: string, id: string): Promise<{ ok: true; removedFromIndex: number } | { ok: false; reason: string }>
  /** The listed files whose text holds every word of `query`. */
  search(workspace: string, kind: ClaudeFileKind, query: string): Promise<ClaudeHit[]>
}

export interface BoardDeps {
  run: CliRunner
  store: Store
  now: () => number
  localLabel: string
  post: (snapshot: Snapshot) => void
  statusBar: (item: StatusBarItem) => void
  log: (message: string) => void
  /** A desktop notification (Orca's notifications.show). */
  notify?: (title: string, body: string) => void
  /** RAM in use on this Mac as Activity Monitor counts it; null when it cannot be read (or this is not a Mac). */
  macMemory?: () => Promise<MacMemory | null>
  /** Reads git on this Mac, for the preview under active cards. */
  git?: GitRunner
  /** Reads untracked files on this Mac, for their line counts and diffs. */
  gitFiles?: GitFiles
  /** Stages and unstages on this Mac: the index only, when you press + or − in a preview. */
  gitIndex?: GitRunner
  /** Stars this plugin's repository with the GitHub CLI, when the footer link is pressed. */
  star?: StarSource
  /** CPU busy on this Mac, measured; null when it cannot be read. */
  cpu?: () => Promise<number | null>
  /** Reads Claude Code's own setup and files for a workspace on this Mac (src/claude-setup.ts). */
  claude?: ClaudeReader
}

/** Plugins on a paired server checked for one that writes its CPU and RAM: often while none does, so an install shows soon. */
const READERS_FOUND_MS = 10 * 60000
const READERS_NONE_MS = 60000

interface HostRuntime {
  key: string
  name: string
  environment: string | null
  order: number
  state: HostInfo['state']
  error?: string
  readAt: number | null
  lastTry: number
  read: (HostRead & { runs: RunInfo[] }) | null
  inflight: Promise<void> | null
  dirty: boolean
  orchestration: Orchestration | null
  orchestrationAt: number
  /** Cards of this host in "needs you" at its last read; null before the first read (no alerts for what was already waiting). */
  needsSeen: Set<string> | null
  memory: MemoryRead | null
  memoryAt: number
  /** This Mac's own reading, beside Orca's figure. */
  inUse: MacMemory | null
  /** Measured CPU at the last reading (this Mac, or a server's own Agent Board or Fleet Monitor); null for an estimate. */
  cpu: number | null
  cpuSource: 'here' | 'agent-board' | 'fleet-monitor' | null
  /** A paired server's plugins that write their reading to their log, and when they were listed. */
  readers: string[] | null
  readersAt: number
  /** CPU and RAM of the last 30 minutes, one point per reading while the panel is open. */
  history: HostPoint[]
  /** Project icons by repo id. */
  icons: Record<string, string>
  iconsAt: number
  /** Git state by workspace key, and when each was read (this Mac only). */
  git: Record<string, GitSummary>
  gitAt: Record<string, number>
  gitBusy: boolean
}

export const KEYS = {
  config: 'config',
  syncState: 'syncState',
  syncLog: 'syncLog',
  syncError: 'syncError',
  lastBatch: 'lastBatch',
  starred: 'starred'
} as const

const PANEL_ACTIVE_MS = 12000
const ENV_REFRESH_MS = 60000
const LOG_LIMIT = 200
const POST_LIMIT = 230000
/** Without file access (tests), untracked files have no line counts and no diff. */
/** Orca's figure with this Mac's own reading beside it, when the two are of the same machine. */
export function hostMemory(orca: NonNullable<MemoryRead['host']>, mac: MacMemory | null): HostMemory {
  // The same machine has the same RAM: a reading for another total is not shown beside this one.
  if (!mac || mac.total <= 0 || Math.abs(mac.total - orca.total) > orca.total * 0.01) return orca
  const { used, app, wired, compressed, cached } = mac
  return { ...orca, inUse: { used, percent: Math.round((used / mac.total) * 100), app, wired, compressed, cached } }
}

/** The device charts cover this much. */
export const HISTORY_MS = 30 * 60000
/** Thirty minutes of readings 5 s apart are 360 points; a few more for readings that came early. */
const HISTORY_POINTS = 400

const NO_FILES: GitFiles = {
  countLines: async () => null,
  untrackedDiff: async () => {
    throw new Error('untracked files cannot be read here')
  }
}

export const INTERVALS = {
  watched: 5000,
  background: 15000,
  offlineWatched: 20000,
  offlineBackground: 60000,
  localEventThrottle: 1000,
  /** Runs and workers change slowly, and parentPaneKey already links most workers. */
  orchestrationWatched: 30000,
  /** RAM and CPU of each machine while the Devices list is open, as often as Fleet Monitor reads them. */
  memoryDevices: 5000,
  /** RAM of each machine and agent terminal, while the panel is open. */
  memory: 30000,
  /** Project icons change rarely. */
  icons: 600000,
  /** Changed files of workspaces with an active card on this Mac, while the panel is open. */
  git: 15000,
  /** ...and of workspaces with only done cards: many, and they rarely change. */
  gitDone: 60000,
  orchestrationBackground: 120000,
  /** Which terminal is focused in Orca, asked only while the panel is open. */
  focus: 3000
}
/** Terminals asked about agentWait at once. */
const PROBE_CONCURRENCY = 4
/** `screenSeen` while this Mac's window shows none of this Mac's workspaces. */
const AWAY = '\u0000away'
/** How long a card opened from the board stays marked while the window has not shown it yet. */
const PIN_GRACE_MS = 12000

/** Paired servers plus this Mac: far above any real setup. */
const MAX_DEVICES = 64

export function normalizeConfig(value: unknown): BoardConfig {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<BoardConfig>
  const devices: BoardConfig['devices'] = {}
  if (v.devices && typeof v.devices === 'object') {
    // A few machines at most; a settings object with thousands of entries is cut, not kept.
    for (const [key, device] of Object.entries(v.devices).slice(0, MAX_DEVICES)) {
      if (!device || typeof device !== 'object' || key.length > 200) continue
      const label = typeof device.label === 'string' ? device.label.trim().slice(0, 32) : ''
      const color = Number.isInteger(device.color) && device.color! >= 0 && device.color! < DEVICE_COLORS ? device.color : undefined
      devices[key] = { ...(label ? { label } : {}), ...(color !== undefined ? { color } : {}) }
    }
  }
  return {
    devices,
    sync: normalizeSync(v.sync, DEFAULT_SYNC),
    language: v.language === 'id' ? 'id' : 'en',
    notify: v.notify !== false,
    highlight: v.highlight === 'one' ? 'one' : 'visible',
    gitPreview: v.gitPreview !== false
  }
}

export function createBoard(deps: BoardDeps) {
  const { run, store, now, log } = deps
  const hosts = new Map<string, HostRuntime>()
  hosts.set('local', newHost('local', 'local', null, 0))
  let envReadAt = 0
  let envInflight: Promise<void> | null = null
  let panelSeenAt = 0
  /** When the panel last said its Devices list is open. */
  let devicesSeenAt = 0
  let config: BoardConfig | null = null
  let syncError: string | null = null
  let lastBatchId: string | null = null
  let lastPosted = ''
  // Where you are: the sessions on screen in this Mac's Orca window, and the card of this Mac last
  // opened from the board (`pinned`) until the window shows it. A paired server's session is never
  // marked: Orca decides which window shows it, and a server reports its own window's tabs, not the
  // ones this window is on.
  let screenKeys: string[] = []
  let screenSeen: string | undefined
  let pinned: string | null = null
  let pinnedAt = 0
  let focusAt = 0
  let focusInflight: Promise<void> | null = null
  /** A focus read asked for while one was running: it may have read the window before the change. */
  let focusAgain = false
  /** The workspace Orca's window shows, from its `workspace.changed` event; undefined until one came. */
  let shown: string | null | undefined
  /** The workspace the last focus read looked at. */
  let focusedWorktree: string | null | undefined
  let timer: ReturnType<typeof setInterval> | null = null
  let lock: Promise<unknown> = Promise.resolve()
  let starred = false

  function newHost(key: string, name: string, environment: string | null, order: number): HostRuntime {
    return { key, name, environment, order, state: 'loading', readAt: null, lastTry: 0, read: null, inflight: null, dirty: false, orchestration: null, orchestrationAt: 0, needsSeen: null, memory: null, memoryAt: 0, inUse: null, cpu: null, cpuSource: null, readers: null, readersAt: 0, history: [], icons: {}, iconsAt: 0, git: {}, gitAt: {}, gitBusy: false }
  }

  /** One staging at a time: clicks in two views (sidebar and wide tab) never interleave on the index. */
  let stageLock: Promise<unknown> = Promise.resolve()

  /** Runs sync writes one at a time, so auto sync and "Rapikan board" never interleave. */
  function exclusive<T>(task: () => Promise<T>): Promise<T> {
    const next = lock.then(task, task)
    lock = next.catch(() => undefined)
    return next
  }

  async function loadConfig(): Promise<BoardConfig> {
    if (!config) {
      config = normalizeConfig(await store.get(KEYS.config))
      const storedError = await store.get(KEYS.syncError)
      syncError = typeof storedError === 'string' ? storedError : null
      const storedBatch = await store.get(KEYS.lastBatch)
      lastBatchId = typeof storedBatch === 'string' ? storedBatch : null
      starred = (await store.get(KEYS.starred)) === true
    }
    return config
  }

  const panelActive = () => now() - panelSeenAt < PANEL_ACTIVE_MS

  function due(host: HostRuntime): boolean {
    const t = now()
    if (host.inflight) return false
    if (host.dirty) return t - host.lastTry >= INTERVALS.localEventThrottle
    const watched = panelActive()
    const interval =
      host.state === 'offline'
        ? watched ? INTERVALS.offlineWatched : INTERVALS.offlineBackground
        : watched ? INTERVALS.watched : INTERVALS.background
    return t - host.lastTry >= interval
  }

  function refreshEnvironments(): Promise<void> {
    if (envInflight) return envInflight
    envInflight = (async () => {
      envReadAt = now()
      const answer = await listEnvironments(run)
      if (!answer.ok) {
        log(`environment list failed: ${answer.error?.message}`)
        return
      }
      const list = (answer.result as { environments?: unknown[] } | null)?.environments ?? []
      const seen = new Set(['local'])
      const environments = list
        .map((e) => e as { id?: unknown; name?: unknown; createdAt?: unknown })
        .filter((e) => typeof e.id === 'string' && e.id)
        .sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), undefined, { numeric: true }))
      environments.forEach((e, index) => {
        const id = e.id as string
        seen.add(id)
        const name = typeof e.name === 'string' && e.name ? e.name : id.slice(0, 8)
        const existing = hosts.get(id)
        if (existing) {
          existing.name = name
          existing.order = index + 1
        } else {
          hosts.set(id, newHost(id, name, id, index + 1))
        }
      })
      for (const key of [...hosts.keys()]) if (!seen.has(key)) hosts.delete(key)
    })().finally(() => {
      envInflight = null
    })
    return envInflight
  }

  /** agentWait of each terminal, a few at a time. A terminal that could not be asked is left out. */
  async function probeWaits(handles: string[], environment: string | null): Promise<Record<string, WaitInfo>> {
    const waits: Record<string, WaitInfo> = {}
    let next = 0
    const lane = async () => {
      while (next < handles.length) {
        const handle = handles[next++]
        const answer = await showTerminal(run, handle, environment).catch(() => null)
        if (answer?.ok) waits[handle] = waitOf(answer.result)
      }
    }
    await Promise.all(Array.from({ length: Math.min(PROBE_CONCURRENCY, handles.length) }, lane))
    return waits
  }

  /**
   * RAM (every 30 s) and project icons (every 10 min), only while the panel is open. Neither holds
   * up the cards: each posts the board again when it arrives.
   */
  function refreshExtras(host: HostRuntime): void {
    if (!panelActive()) return
    const t = now()
    const every = t - devicesSeenAt < PANEL_ACTIVE_MS ? INTERVALS.memoryDevices : INTERVALS.memory
    if (!host.memoryAt || t - host.memoryAt >= every) {
      host.memoryAt = t
      void readMemory(run, host.environment)
        .then(async (answer) => {
          if (!answer.ok) return
          host.memory = parseMemory(answer.result)
          if (!host.environment) {
            host.cpu = deps.cpu ? await deps.cpu().catch(() => null) : null
            host.cpuSource = host.cpu === null ? null : 'here'
          } else {
            // A paired server's own Agent Board or Fleet Monitor, when it runs there; else no CPU figure at all.
            const remote = await remoteReading(host).catch(() => null)
            host.cpu = remote?.cpu ?? null
            host.cpuSource = remote && remote.cpu !== null ? remote.source : null
            host.inUse = remote?.mac ?? null
          }
          recordPoint(host)
          publish()
        })
        .catch(() => undefined)
      // This Mac only: a paired server's page counts are out of reach, Orca gives its pressure alone.
      if (!host.environment && deps.macMemory) {
        void deps
          .macMemory()
          .then((reading) => {
            host.inUse = reading
            publish()
          })
          .catch(() => {
            host.inUse = null
          })
      }
    }
    if (!host.iconsAt || t - host.iconsAt >= INTERVALS.icons) {
      host.iconsAt = t
      void listRepos(run, host.environment)
        .then((answer) => {
          if (!answer.ok) return
          host.icons = parseRepoIcons(answer.result)
          publish()
        })
        .catch(() => undefined)
    }
    // Only once the stored settings are known: a preview switched off is never read, not even at startup.
    if (!host.environment && deps.git && config?.gitPreview === true) void refreshGit(host, deps.git)
  }

  /**
   * Reads git for each workspace on this Mac with a card on the board, one at a time: those with an
   * active card at most every INTERVALS.git, those with only done cards (many, rarely changing)
   * every INTERVALS.gitDone. Publishes when one changed.
   */
  async function refreshGit(host: HostRuntime, git: GitRunner): Promise<void> {
    if (host.gitBusy || !host.read) return
    host.gitBusy = true
    try {
      const listed = host.read.cards.filter((c) => c.listed)
      const active = new Set(listed.filter((c) => c.column !== 'done').map((c) => c.workspaceKey))
      const all = new Set([...active, ...listed.map((c) => c.workspaceKey)])
      for (const key of Object.keys(host.git)) if (!all.has(key)) delete host.git[key]
      let changed = false
      for (const key of all) {
        const path = host.read.paths[key]
        const every = active.has(key) ? INTERVALS.git : INTERVALS.gitDone
        if (!path || now() - (host.gitAt[key] ?? 0) < every) continue
        host.gitAt[key] = now()
        const preview = await readSummary(git, path)
        if (JSON.stringify(preview) === JSON.stringify(host.git[key] ?? null)) continue
        if (preview) host.git[key] = preview
        else delete host.git[key]
        changed = true
      }
      if (changed) publish()
    } finally {
      host.gitBusy = false
    }
  }

  /** Runs and the terminals of their workers. A host without orchestration keeps the last answer. */
  async function refreshOrchestration(host: HostRuntime): Promise<void> {
    const interval = panelActive() ? INTERVALS.orchestrationWatched : INTERVALS.orchestrationBackground
    if (host.orchestrationAt && now() - host.orchestrationAt < interval) return
    host.orchestrationAt = now()
    const [runs, active, retained] = await Promise.all([
      listRuns(run, host.environment),
      listWorkers(run, 'active', host.environment),
      listWorkers(run, 'retained', host.environment)
    ])
    if (!runs.ok) {
      log(`orchestration on ${host.name}: ${runs.error?.message}`)
      return
    }
    host.orchestration = {
      runs: parseRuns(runs.result),
      workers: [...(active.ok ? parseWorkers(active.result) : []), ...(retained.ok ? parseWorkers(retained.result) : [])]
    }
  }

  /** Terminals by tab for agents listed without a terminal address: slept ones (kept, not connected) and live ones. Read only while some agent has none. */
  async function readPanes(result: unknown, environment: string | null): Promise<{ asleep: Record<string, string>; live: Record<string, string> }> {
    if (!hasAddresslessAgents(result)) return { asleep: {}, live: {} }
    const answer = await listTerminals(run, environment).catch(() => null)
    return answer?.ok ? { asleep: parseAsleep(answer.result), live: parseLivePanes(answer.result) } : { asleep: {}, live: {} }
  }

  function refreshHost(host: HostRuntime): Promise<void> {
    if (host.inflight) return host.inflight
    host.inflight = (async () => {
      host.lastTry = now()
      host.dirty = false
      const answer = await readWorktrees(run, host.environment)
      if (answer.ok) {
        // Settings first: alerts and git reads below follow what is stored, not the defaults.
        await loadConfig()
        const [waits, , panes] = await Promise.all([
          probeWaits(probeTargets(answer.result), host.environment),
          refreshOrchestration(host),
          readPanes(answer.result, host.environment)
        ])
        const read = readHost(host.key, answer.result, now(), waits, panes.asleep, panes.live)
        const linked = linkHost(host.key, read.cards, read.terminals, host.orchestration)
        host.read = { ...read, cards: linked.cards, runs: linked.runs }
        // The first read, or one naming another workspace on screen: the green card follows now.
        if (!host.environment && panelActive() && activeWorktreeOf(host.read) !== focusedWorktree) void refreshFocus()
        alertNewNeeds(host)
        refreshExtras(host)
        host.state = 'online'
        host.error = undefined
        host.readAt = now()
        await exclusive(() => autoSync(host))
      } else {
        host.state = 'offline'
        host.error = answer.error?.message
      }
      publish()
    })()
      .catch((error: unknown) => {
        host.state = 'offline'
        host.error = (error as Error).message
        log(`read ${host.name} failed: ${host.error}`)
      })
      .finally(() => {
        host.inflight = null
      })
    return host.inflight
  }

  /** The workspace this Mac's window shows: Orca's event when it names none or one the board knows, else `worktree ps`.
   *  The event names a git workspace by its identity (`identity:wt2:local:…`) and a folder by its id (`folder:…`):
   *  the same selectors `worktree ps` gives, kept per workspace. */
  function activeWorktreeOf(local: HostRead): string | null {
    if (shown === null) return null
    if (shown !== undefined) {
      const key = local.selectors[`local|${shown}`] !== undefined ? `local|${shown}` : Object.keys(local.selectors).find((k) => local.selectors[k] === shown)
      if (key) return key.slice('local|'.length)
    }
    return local.activeWorktree
  }

  function refreshFocus(): Promise<void> {
    if (focusInflight) {
      focusAgain = true
      return focusInflight
    }
    focusAt = now()
    focusInflight = (async () => {
      const local = hosts.get('local')?.read
      if (!local) return
      const active = activeWorktreeOf(local)
      focusedWorktree = active
      if (!active) {
        // This window shows no workspace of this Mac: a paired server's, or none. No card of this
        // Mac is where you are then. A card just opened from the board keeps its mark for the
        // moment the window needs to come back to it.
        const settled = pinned === null || now() - pinnedAt >= PIN_GRACE_MS
        if (screenSeen === AWAY && (pinned === null || !settled)) return
        screenSeen = AWAY
        screenKeys = []
        if (settled) pinned = null
        publish()
        return
      }
      const answer = await listWorkspaceTerminals(run, active).catch(() => null)
      // No answer says nothing about where you are; keep the mark.
      if (!answer?.ok) return
      const handles = visibleTerminalsOf(answer.result)
      const seen = handles.join(' ')
      const terminals = hosts.get('local')?.read?.terminals ?? {}
      const keys = handles.flatMap((handle) => Object.keys(terminals).filter((key) => terminals[key] === handle))
      // The same screen can still find its card later: a session that just started, or one whose
      // terminal Orca named only at a later read. So the cards are matched again at every read.
      const moved = seen !== screenSeen
      if (!moved && keys.join(' ') === screenKeys.join(' ')) return
      screenSeen = seen
      // The open tab is no terminal (a browser, a file, this board): keep the mark.
      if (handles.length === 0) return
      screenKeys = keys
      // The screen moved away from the card opened from the board.
      if (moved && pinned && !screenKeys.includes(pinned)) pinned = null
      publish()
    })().finally(() => {
      focusInflight = null
      if (focusAgain) {
        focusAgain = false
        void refreshFocus()
      }
    })
    return focusInflight
  }

  /** A notification for agents that started needing you since this host's last read. */
  function alertNewNeeds(host: HostRuntime): void {
    const needs = (host.read?.cards ?? []).filter((c) => c.column === 'needs' && c.listed)
    const seen = host.needsSeen
    host.needsSeen = new Set(needs.map((c) => c.key))
    if (!seen || !deps.notify || config?.notify === false) return
    const fresh = needs.filter((c) => !seen.has(c.key))
    if (fresh.length === 0) return
    const t = texts(config?.language)
    const label = hostInfos(config ?? normalizeConfig(null)).find((h) => h.key === host.key)?.label ?? host.name
    try {
      if (fresh.length === 1) {
        const card = fresh[0]
        deps.notify(t.notifyOne(card.title), `${card.activity || t.notifyWaiting}\n${card.workspace} · ${label}`)
      } else {
        deps.notify(t.notifyMany(fresh.length), fresh.map((c) => `• ${c.title}`).join('\n'))
      }
    } catch (error) {
      log(`notify failed: ${(error as Error).message}`)
    }
  }

  async function tick(): Promise<void> {
    if (now() - envReadAt >= ENV_REFRESH_MS) await refreshEnvironments().catch(() => undefined)
    const focusDue = panelActive() && now() - focusAt >= INTERVALS.focus
    await Promise.all([...[...hosts.values()].filter(due).map(refreshHost), focusDue ? refreshFocus() : undefined])
  }

  function orderedHosts(): HostRuntime[] {
    return [...hosts.values()].sort((a, b) => a.order - b.order)
  }

  /** What a paired server says about itself in its plugin log, if that is current. */
  async function remoteReading(host: HostRuntime): Promise<RemoteReading | null> {
    const t = now()
    const every = host.readers?.length ? READERS_FOUND_MS : READERS_NONE_MS
    if (!host.readers || t - host.readersAt >= every) {
      host.readersAt = t
      const answer = await listPlugins(run, host.environment).catch(() => null)
      if (answer?.ok) host.readers = readerKeys(answer.result)
      else if (!host.readers) host.readers = []
    }
    for (const key of host.readers ?? []) {
      const answer = await pluginLogs(run, key, host.environment).catch(() => null)
      const reading = answer?.ok ? latestReading(answer.result, host.memory?.at ?? null) : null
      if (reading) return reading
    }
    return null
  }

  /** Adds the reading just taken to the host's last 30 minutes. */
  function recordPoint(host: HostRuntime): void {
    const t = now()
    const memory = host.memory?.host ?? null
    const system = host.memory?.system ?? null
    if (!memory && !system) return
    const point: HostPoint = {
      at: t,
      cpu: host.cpu === null ? null : Math.round(host.cpu),
      pressure: memory ? memory.percent : null,
      inUse: memory ? (hostMemory(memory, host.inUse).inUse?.percent ?? null) : null
    }
    host.history = [...host.history.filter((p) => t - p.at <= HISTORY_MS && p.at <= t), point].slice(-HISTORY_POINTS)
  }

  function systemOf(host: HostRuntime): HostSystem | null {
    const system = host.memory?.system
    if (!system || host.state === 'offline') return null
    const history = host.history.filter((p) => now() - p.at <= HISTORY_MS)
    const cpu = host.cpu === null ? null : Math.round(host.cpu)
    return { ...system, cpu, source: cpu === null ? null : host.cpuSource, history, readAt: history.at(-1)?.at ?? now() }
  }

  function hostInfos(cfg: BoardConfig): HostInfo[] {
    return orderedHosts().map((host, index) => {
      const device = cfg.devices[host.key] ?? {}
      const label = device.label || (host.key === 'local' ? deps.localLabel : prettyHostName(host.name))
      return {
        key: host.key,
        name: host.name,
        label,
        color: device.color ?? index % DEVICE_COLORS,
        state: host.state,
        ...(host.error ? { error: host.error } : {}),
        readAt: host.readAt,
        ...(host.memory?.host && host.state !== 'offline' ? { memory: hostMemory(host.memory.host, host.inUse) } : {}),
        ...(systemOf(host) ? { system: systemOf(host)! } : {})
      }
    })
  }

  function snapshot(): Snapshot {
    const cfg = config ?? normalizeConfig(null)
    const cards: Card[] = []
    const workspaces: WorkspaceRow[] = []
    const runs: RunInfo[] = []
    for (const host of orderedHosts()) {
      if (!host.read) continue
      // A host Orca cannot reach is unverifiable, never gone: its last cards move to "Tanpa update".
      const offline = host.state === 'offline'
      const panes = host.memory?.panes ?? {}
      const pane = (card: Card) => panes[card.key.slice(host.key.length + 1)] ?? 0
      for (const card of host.read.cards) {
        const memory = offline ? 0 : pane(card)
        cards.push(offline ? { ...card, column: 'stale', waiting: false, memory } : memory ? { ...card, memory } : card)
      }
      for (const row of host.read.workspaces) workspaces.push(offline && row.column ? { ...row, column: 'stale' } : row)
      runs.push(...host.read.runs)
    }
    return {
      generatedAt: now(),
      hosts: hostInfos(cfg),
      cards,
      workspaces,
      runs,
      here: hereKeys(cards),
      icons: iconVersions(),
      git: cfg.gitPreview ? gitSummaries() : {},
      config: cfg,
      syncError,
      lastBatchId,
      star: { cli: deps.star?.available() ?? false, done: starred }
    }
  }

  /** Keeps a post under Orca's 256 KiB limit by shortening card text when the board is huge. */
  function fit(snap: Snapshot): Snapshot {
    if (JSON.stringify(snap).length <= POST_LIMIT) return snap
    return { ...snap, cards: snap.cards.map((c) => ({ ...c, prompt: '', lastMessage: c.lastMessage.slice(0, 120) })) }
  }

  function updateStatusBar(snap: Snapshot): void {
    const t = texts(snap.config.language)
    const listed = snap.cards.filter((c) => c.listed)
    const needs = listed.filter((c) => c.column === 'needs').length
    const running = listed.filter((c) => c.column === 'running').length
    const lines = snap.hosts.map((h) => {
      if (h.state === 'offline') return t.statusHostOffline(h.label)
      if (h.state === 'loading') return t.statusHostLoading(h.label)
      const mine = listed.filter((c) => c.hostKey === h.key)
      const n = mine.filter((c) => c.column === 'needs').length
      const r = mine.filter((c) => c.column === 'running').length
      return t.statusHost(h.label, n, r)
    })
    deps.statusBar({
      text: needs > 0 ? t.statusNeeds(needs) : running > 0 ? t.statusRunning(running) : 'Agent Board',
      tone: needs > 0 ? 'warning' : running > 0 ? 'accent' : 'neutral',
      tooltip: ['Agent Board', ...lines].join('\n')
    })
  }

  function publish(): void {
    const snap = fit(snapshot())
    const { generatedAt: _ignored, ...rest } = snap
    const key = JSON.stringify(rest)
    if (key === lastPosted) return
    lastPosted = key
    updateStatusBar(snap)
    try {
      deps.post(snap)
    } catch (error) {
      log(`post failed: ${(error as Error).message}`)
    }
  }

  // ---- sync ----

  async function appendLog(entries: SyncLogEntry[]): Promise<void> {
    if (entries.length === 0) return
    const stored = await store.get(KEYS.syncLog)
    const list = Array.isArray(stored) ? (stored as SyncLogEntry[]) : []
    await store.set(KEYS.syncLog, [...list, ...entries].slice(-LOG_LIMIT))
  }

  async function setSyncError(message: string | null): Promise<void> {
    syncError = message
    await store.set(KEYS.syncError, message)
  }

  function allRows(): WorkspaceRow[] {
    return orderedHosts().flatMap((host) => (host.state === 'online' && host.read ? host.read.workspaces : []))
  }

  /** Writes one change. A warning (unknown status id) reverts it and turns the sync off. */
  async function write(change: SyncChange, reason: SyncLogEntry['reason'], batchId?: string): Promise<{ ok: boolean; stopped: string | null }> {
    const host = hosts.get(change.hostKey)
    const selector = host?.read?.selectors[change.workspaceKey]
    const base = { at: now(), workspaceKey: change.workspaceKey, hostKey: change.hostKey, workspace: change.workspace, project: change.project, from: change.from, to: change.to, reason, ...(batchId ? { batchId } : {}) }
    if (!host || !selector) {
      await appendLog([{ ...base, ok: false, error: texts(config?.language).workspaceGone }])
      return { ok: false, stopped: null }
    }
    const answer = await setWorkspaceStatus(run, selector, change.to, host.environment)
    if (!answer.ok) {
      await appendLog([{ ...base, ok: false, error: answer.error?.message ?? texts(config?.language).failedShort }])
      return { ok: false, stopped: null }
    }
    const warnings = warningsOf(answer.result)
    if (warnings.length > 0) {
      const entries: SyncLogEntry[] = [{ ...base, ok: false, error: warnings[0] }]
      if (change.from) {
        const back = await setWorkspaceStatus(run, selector, change.from, host.environment)
        entries.push({ ...base, at: now(), from: change.to, to: change.from, reason: 'revert', ok: back.ok, ...(back.ok ? {} : { error: back.error?.message }) })
      }
      await appendLog(entries)
      const cfg = await loadConfig()
      config = { ...cfg, sync: { ...cfg.sync, enabled: false } }
      await store.set(KEYS.config, config)
      await store.set(KEYS.syncState, {})
      const stopped = texts(config?.language).syncStopped(change.to, warnings[0] ?? '')
      await setSyncError(stopped)
      return { ok: false, stopped }
    }
    const row = host.read?.workspaces.find((r) => r.key === change.workspaceKey)
    if (row) row.boardStatus = change.to
    await appendLog([{ ...base, ok: true }])
    return { ok: true, stopped: null }
  }

  async function autoSync(host: HostRuntime): Promise<void> {
    const cfg = await loadConfig()
    if (!cfg.sync.enabled || !host.read) return
    const stored = await store.get(KEYS.syncState)
    const state = (stored && typeof stored === 'object' ? stored : {}) as SyncState
    const { writes, state: next } = planAutoSync(host.key, host.read.workspaces, state, cfg.sync)
    for (const change of writes) {
      const result = await write(change, 'auto')
      if (result.stopped) return
      if (!result.ok) {
        // Retry on the next read: put the previous bucket back.
        const previous = state[change.workspaceKey]
        if (previous) next[change.workspaceKey] = previous
        else delete next[change.workspaceKey]
      }
    }
    if (JSON.stringify(next) !== JSON.stringify(state)) await store.set(KEYS.syncState, next)
  }

  async function syncPreview(): Promise<{ changes: SyncChange[] }> {
    const cfg = await loadConfig()
    return { changes: planTidy(allRows(), cfg.sync) }
  }

  function syncApply(workspaceKeys: string[]) {
    return exclusive(async () => {
      const cfg = await loadConfig()
      const wanted = new Set(workspaceKeys)
      const changes = planTidy(allRows(), cfg.sync).filter((c) => wanted.has(c.workspaceKey))
      const batchId = `b${now()}`
      let applied = 0
      let failed = 0
      let stopped: string | null = null
      const stored = await store.get(KEYS.syncState)
      const state = { ...((stored && typeof stored === 'object' ? stored : {}) as SyncState) }
      for (const change of changes) {
        const result = await write(change, 'tidy', batchId)
        if (result.ok) {
          applied += 1
          const row = allRows().find((r) => r.key === change.workspaceKey)
          const bucket = bucketOf(row?.column ?? null)
          if (bucket) state[change.workspaceKey] = { bucket }
        } else failed += 1
        if (result.stopped) {
          stopped = result.stopped
          break
        }
      }
      if (!stopped && cfg.sync.enabled) await store.set(KEYS.syncState, state)
      if (applied > 0) {
        lastBatchId = batchId
        await store.set(KEYS.lastBatch, batchId)
      }
      publish()
      return { batchId, applied, failed, stopped }
    })
  }

  function syncUndo(batchId: string) {
    return exclusive(async () => {
      const stored = await store.get(KEYS.syncLog)
      const entries = (Array.isArray(stored) ? (stored as SyncLogEntry[]) : []).filter((e) => e.batchId === batchId && e.reason === 'tidy')
      const { restore, skipped } = planUndo(entries, allRows())
      let restored = 0
      for (const item of restore) {
        const row = allRows().find((r) => r.key === item.workspaceKey)
        if (!row) continue
        const result = await write({ workspaceKey: row.key, hostKey: row.hostKey, workspace: row.workspace, project: row.project, from: item.from, to: item.to }, 'undo', batchId)
        if (result.ok) restored += 1
        if (result.stopped) break
      }
      if (lastBatchId === batchId) {
        lastBatchId = null
        await store.set(KEYS.lastBatch, null)
      }
      publish()
      return { restored, skipped: skipped + (restore.length - restored) }
    })
  }

  async function setConfig(next: BoardConfig): Promise<Snapshot> {
    const before = await loadConfig()
    const normalized = normalizeConfig(next)
    // Each time the sync is switched on or off its memory starts over: the first sighting after
    // switching on is a baseline, never a write.
    if (normalized.sync.enabled !== before.sync.enabled) await store.set(KEYS.syncState, {})
    // An error asks the person to look at the sync settings; any change there answers it.
    if (syncError && JSON.stringify(normalized.sync) !== JSON.stringify(before.sync)) await setSyncError(null)
    config = normalized
    await store.set(KEYS.config, normalized)
    publish()
    return snapshot()
  }

  async function snapshotFor(input: { watch?: boolean; fresh?: boolean; devices?: boolean }): Promise<Snapshot> {
    await loadConfig()
    // A panel that just opened marks where you are with this answer, not at the next focus read.
    const opening = input.watch && !panelActive()
    if (input.watch) panelSeenAt = now()
    if (opening && hosts.get('local')?.read) await refreshFocus()
    if (input.watch && input.devices) devicesSeenAt = now()
    const neverRead = [...hosts.values()].some((h) => h.state === 'loading')
    if (input.fresh || neverRead || envReadAt === 0) {
      let timeout: ReturnType<typeof setTimeout> | undefined
      await Promise.race([
        (async () => {
          if (envReadAt === 0) await refreshEnvironments().catch(() => undefined)
          await Promise.all([...hosts.values()].filter((h) => input.fresh || h.state === 'loading').map(refreshHost))
        })(),
        new Promise((resolve) => {
          timeout = setTimeout(resolve, 10000)
        })
      ])
      clearTimeout(timeout)
    }
    return fit(snapshot())
  }

  async function open(cardKey: string): Promise<{ ok: boolean; message?: string }> {
    const host = orderedHosts().find((h) => h.read?.terminals[cardKey] !== undefined)
    const terminal = host?.read?.terminals[cardKey]
    const t = texts(config?.language)
    if (!host || !terminal) {
      const card = orderedHosts().flatMap((h) => h.read?.cards ?? []).find((c) => c.key === cardKey)
      if (card?.bot) {
        const answer = await openBot(card)
        return answer.ok ? answer : ((await openChatWorkspace(card)) ?? answer)
      }
      if (card?.chat) return (await openChatWorkspace(card)) ?? { ok: false, message: t.chatNoOpen(placeOf(card)) }
      return { ok: false, message: t.noTerminal }
    }
    if (host.state === 'offline') return { ok: false, message: t.deviceOffline }
    // `orca terminal switch` and nothing else. For a paired server Orca decides where the session
    // shows: in that server's own window when one is open there, otherwise in this one. Its answer
    // does not say which, so nothing here is marked as where you are.
    const answer = await switchTerminal(run, terminal, host.environment)
    if (!answer.ok) return { ok: false, message: shortError(answer.error?.message) ?? t.orcaCannotOpen }
    if (!host.environment) return opened(cardKey)
    const label = hostInfos(config ?? normalizeConfig(null)).find((h) => h.key === host.key)?.label ?? host.name
    const moved = (answer.result as { focus?: { navigated?: unknown } } | null)?.focus?.navigated
    return moved === false ? { ok: false, message: t.notShown(label) } : { ok: true, message: t.openedPaired(label) }
  }

  const starting = new Set<string>()


  /**
   * A session whose terminal is gone: a new agent of the same kind in the same workspace, shown in
   * Orca as its new agent tab would be. No prompt: nothing is typed into it, and the old
   * conversation does not continue (Orca does not give its agent's own session id).
   */
  async function startAgent(cardKey: string): Promise<{ ok: boolean; message?: string }> {
    const t = texts(config?.language)
    const host = orderedHosts().find((h) => h.read?.cards.some((c) => c.key === cardKey))
    const card = host?.read?.cards.find((c) => c.key === cardKey)
    if (!host || !card) return { ok: false, message: t.startFailed }
    if (card.canOpen || card.chat || card.bot) return { ok: false, message: t.startFailed }
    if (host.state === 'offline') return { ok: false, message: t.deviceOffline }
    const selector = host.read?.selectors[card.workspaceKey]
    if (!selector || !/^[a-z0-9][a-z0-9_-]*$/i.test(card.agent) || card.agent === 'agent') return { ok: false, message: t.startFailed }
    if (starting.has(card.workspaceKey)) return { ok: true }
    starting.add(card.workspaceKey)
    try {
      const answer = await launchAgent(run, card.agent, selector, host.environment)
      if (!answer.ok) return { ok: false, message: shortError(answer.error?.message) ?? t.startFailed }
      host.dirty = true
      void refreshHost(host).then(publish, () => undefined)
      const label = hostInfos(config ?? normalizeConfig(null)).find((h) => h.key === host.key)?.label ?? host.name
      return { ok: true, message: t.agentStarted(agentLabel(card.agent), placeOf(card), host.environment ? label : null) }
    } finally {
      starting.delete(card.workspaceKey)
    }
  }

  /** "Bots › Lead": where a session sits in Orca's sidebar. */
  function placeOf(card: Card): string {
    return [...new Set([card.project, card.workspace].filter(Boolean))].join(' › ')
  }

  /**
   * A chat Orca has no command to show (a bot's worker, or a chat outside any bot): its workspace
   * opens instead, where the chat is one of its tabs. Git workspaces on this Mac only: Orca's CLI
   * cannot open a folder workspace. Null when it cannot be done.
   */
  async function openChatWorkspace(card: Card): Promise<{ ok: boolean; message?: string } | null> {
    const host = hosts.get(card.hostKey)
    const selector = host?.read?.selectors[card.workspaceKey]
    if (!host || host.environment || host.state === 'offline' || !selector || selector.startsWith('folder:')) return null
    const answer = await activateWorkspace(run, selector).catch(() => null)
    if (!answer?.ok) return null
    opened(card.key)
    return { ok: true, message: texts(config?.language).chatWorkspaceOpened }
  }

  /** A bot's chat: Orca's own `bot chats open --focus` makes it the active tab in its window. */
  async function openBot(card: Card): Promise<{ ok: boolean; message?: string }> {
    const t = texts(config?.language)
    const host = hosts.get(card.hostKey)
    const name = card.bot ?? ''
    if (!host || !card.sessionId) return { ok: false, message: t.botNoOpen(name) }
    if (host.state === 'offline') return { ok: false, message: t.deviceOffline }
    const answer = await openBotChat(run, name, card.sessionId, host.environment).catch(() => null)
    if (!answer?.ok) return { ok: false, message: t.botNoOpen(name) }
    // Orca answers focused: false when it gave the chat its tab but could not show it in a window.
    if ((answer.result as { focused?: unknown } | null)?.focused !== true) return { ok: false, message: t.botNoOpen(name) }
    if (!host.environment) return opened(card.key)
    const label = hostInfos(config ?? normalizeConfig(null)).find((h) => h.key === host.key)?.label ?? host.name
    return { ok: true, message: t.openedPaired(label) }
  }

  function opened(cardKey: string): { ok: true } {
    pinned = cardKey
    pinnedAt = now()
    publish()
    return { ok: true }
  }

  function gitSummaries(): Record<string, GitSummary> {
    const out: Record<string, GitSummary> = {}
    for (const host of hosts.values()) Object.assign(out, host.git)
    return out
  }

  /** The card's workspace folder on this Mac, or why its git cannot be read. */
  /** The folder of a Claude session on this Mac, for its setup page; or why there is none. */
  function claudePlace(cardKey: string): { cwd: string; reader: ClaudeReader } | { message: string } {
    const t = texts(config?.language)
    const host = orderedHosts().find((h) => h.read?.cards.some((c) => c.key === cardKey))
    const card = host?.read?.cards.find((c) => c.key === cardKey)
    if (!host || !card) return { message: t.claudeMissing }
    if (host.environment || !deps.claude) return { message: t.claudeOnlyHere }
    if (card.agent !== 'claude') return { message: t.claudeOnlyClaude }
    const cwd = host.read?.paths[card.workspaceKey]
    if (!cwd) return { message: t.claudeMissing }
    return { cwd, reader: deps.claude }
  }

  async function claudeSetup(cardKey: string): Promise<{ ok: true; setup: ClaudeSetup } | { ok: false; message: string }> {
    await loadConfig()
    const place = claudePlace(cardKey)
    if ('message' in place) return { ok: false, message: place.message }
    try {
      return { ok: true, setup: await place.reader.setup(place.cwd) }
    } catch (error) {
      log(`claude setup failed: ${(error as Error).message}`)
      return { ok: false, message: texts(config?.language).claudeMissing }
    }
  }

  async function claudeMemorySave(cardKey: string, id: string, text: string, modifiedAt: number): Promise<{ ok: true; modifiedAt: number; size: number; message: string } | { ok: false; message: string }> {
    await loadConfig()
    const t = texts(config?.language)
    const place = claudePlace(cardKey)
    if ('message' in place) return { ok: false, message: place.message }
    const answer = await place.reader.saveMemory(place.cwd, id, text, modifiedAt).catch(() => ({ ok: false as const, reason: 'failed' as const }))
    if (answer.ok) {
      log(`memory saved: ${id.slice(2)}`)
      return { ok: true, modifiedAt: answer.modifiedAt, size: answer.size, message: t.memorySaved }
    }
    return { ok: false, message: answer.reason === 'changed' ? t.memoryChanged : answer.reason === 'too-large' ? t.memoryTooLarge : answer.reason === 'missing' ? t.claudeFileMissing : t.memorySaveFailed }
  }

  async function claudeMemoryDelete(cardKey: string, id: string): Promise<{ ok: boolean; message: string }> {
    await loadConfig()
    const t = texts(config?.language)
    const place = claudePlace(cardKey)
    if ('message' in place) return { ok: false, message: place.message }
    const answer = await place.reader.deleteMemory(place.cwd, id).catch(() => ({ ok: false as const, reason: 'failed' }))
    if (answer.ok) {
      log(`memory deleted: ${id.slice(2)}`)
      return { ok: true, message: t.memoryDeleted(id.slice(2), answer.removedFromIndex > 0) }
    }
    return { ok: false, message: answer.reason === 'index' ? t.memoryIndexKept : answer.reason === 'missing' ? t.claudeFileMissing : t.memoryDeleteFailed }
  }

  async function claudeSearch(cardKey: string, kind: ClaudeFileKind, query: string): Promise<{ ok: true; hits: ClaudeHit[] } | { ok: false; message: string }> {
    await loadConfig()
    const place = claudePlace(cardKey)
    if ('message' in place) return { ok: false, message: place.message }
    const hits = await place.reader.search(place.cwd, kind, query).catch(() => null)
    return hits ? { ok: true, hits } : { ok: false, message: texts(config?.language).claudeMissing }
  }

  async function claudeFile(cardKey: string, kind: ClaudeFileKind, id: string): Promise<{ ok: true; text: string; truncated: boolean; modifiedAt: number } | { ok: false; message: string }> {
    await loadConfig()
    const place = claudePlace(cardKey)
    if ('message' in place) return { ok: false, message: place.message }
    const answer = await place.reader.file(place.cwd, kind, id).catch(() => null)
    return answer ? { ok: true, ...answer } : { ok: false, message: texts(config?.language).claudeFileMissing }
  }

  function gitPlace(cardKey: string): { host: HostRuntime; card: Card; cwd: string } | { message: string } {
    const t = texts(config?.language)
    const host = orderedHosts().find((h) => h.read?.cards.some((c) => c.key === cardKey))
    const card = host?.read?.cards.find((c) => c.key === cardKey)
    if (!host || !card) return { message: t.diffMissing }
    // Git preview switched off in Settings (or settings not read yet): nothing is read or staged, whatever asks.
    if (config?.gitPreview !== true) return { message: t.diffMissing }
    if (host.environment || !deps.git) return { message: t.diffOnlyHere }
    const cwd = host.read?.paths[card.workspaceKey]
    if (!cwd) return { message: t.diffMissing }
    return { host, card, cwd }
  }

  async function gitAnswer<T>(cardKey: string, read: (cwd: string, git: GitRunner, files: GitFiles) => Promise<T>): Promise<GitAnswer<T>> {
    await loadConfig()
    const place = gitPlace(cardKey)
    if ('message' in place) return { ok: false, message: place.message }
    try {
      return { ok: true, value: await read(place.cwd, deps.git!, deps.gitFiles ?? NO_FILES) }
    } catch (error) {
      return { ok: false, message: shortError(error instanceof Error ? error.message : String(error)) ?? texts(config?.language).gitReadFailed }
    }
  }

  /** The preview under a card: changes, and commits of HEAD or of `ref`. Its numbers also refresh the chip at once. */
  async function gitDetail(cardKey: string, limit?: number, ref?: string, path?: string): Promise<GitAnswer<GitDetail>> {
    const answer = await gitAnswer(cardKey, (cwd, git, files) => readDetail(git, files, cwd, limit, ref, path))
    const place = gitPlace(cardKey)
    if (answer.ok && !('message' in place)) {
      const key = place.card.workspaceKey
      const before = JSON.stringify(place.host.git[key] ?? null)
      place.host.git[key] = answer.value.summary
      place.host.gitAt[key] = now()
      if (JSON.stringify(answer.value.summary) !== before) publish()
    }
    return answer
  }

  /** The branch list of the preview: branches and worktrees, only read. */
  const gitBranches = (cardKey: string): Promise<GitAnswer<GitBranches>> => gitAnswer(cardKey, (cwd, git) => readBranches(git, cwd))
  const gitCommit = (cardKey: string, sha: string): Promise<GitAnswer<GitCommitDetail>> => gitAnswer(cardKey, (cwd, git) => readCommit(git, cwd, sha))
  const gitDiff = (cardKey: string, source: GitDiffSource): Promise<GitAnswer<GitDiff>> => gitAnswer(cardKey, (cwd, git, files) => readDiff(git, files, cwd, source))

  /** Source Control's + and −: stages or unstages, then reads the preview again. */
  function gitStage(cardKey: string, stage: boolean, paths: string[] | 'all'): Promise<GitAnswer<GitDetail>> {
    const next = stageLock.then(() => stageNow(cardKey, stage, paths))
    stageLock = next.catch(() => undefined)
    return next
  }

  async function stageNow(cardKey: string, stage: boolean, paths: string[] | 'all'): Promise<GitAnswer<GitDetail>> {
    const write = deps.gitIndex
    if (!write) return { ok: false, message: texts(config?.language).diffOnlyHere }
    const done = await gitAnswer(cardKey, (cwd, git) => (stage ? stagePaths(write, cwd, paths) : unstagePaths(git, write, cwd, paths)))
    if (!done.ok) return done
    return gitDetail(cardKey)
  }

  /** Opens an uncommitted file's diff as an Orca tab, in the workspace of the card (sessions on this Mac). */
  async function diff(cardKey: string, path: string, staged: boolean): Promise<{ ok: boolean; message?: string }> {
    await loadConfig()
    const t = texts(config?.language)
    const place = gitPlace(cardKey)
    if ('message' in place) return { ok: false, message: place.message }
    // Only a file that has changes now: nothing else typed in the panel reaches the command line.
    const changed = await isChanged(deps.git!, place.cwd, path, staged ? 'staged' : undefined).catch(() => false)
    if (!changed) return { ok: false, message: t.diffMissing }
    const selector = place.host.read?.selectors[place.card.workspaceKey]
    if (!selector) return { ok: false, message: t.diffMissing }
    const answer = await run(['file', 'diff', '--path', path, '--worktree', selector, ...(staged ? ['--staged'] : []), '--focus'], 15000)
    return answer.ok ? { ok: true } : { ok: false, message: shortError(answer.error?.message) ?? t.diffMissing }
  }

  /** The footer link, pressed: stars with the GitHub CLI and remembers it. False sends the panel to the page instead. */
  async function star(): Promise<{ ok: boolean }> {
    await loadConfig()
    if (!deps.star?.available()) return { ok: false }
    const ok = await deps.star.star().catch(() => false)
    if (ok && !starred) {
      starred = true
      await store.set(KEYS.starred, true)
      publish()
    }
    return { ok }
  }

  function iconVersions(): Record<string, number> {
    const out: Record<string, number> = {}
    for (const host of hosts.values()) for (const [repo, src] of Object.entries(host.icons)) out[`${host.key}|${repo}`] = src.length
    return out
  }

  /** One project icon (a data URL), by `hostKey|repoId`. */
  function icon(repoKey: string): { src: string } | null {
    for (const host of hosts.values()) {
      if (!repoKey.startsWith(`${host.key}|`)) continue
      const src = host.icons[repoKey.slice(host.key.length + 1)]
      if (src) return { src }
    }
    return null
  }

  /** The green cards: what is on screen (all of it, or one), or the card just opened from the board. */
  function hereKeys(cards: Card[]): string[] {
    const known = (key: string) => cards.some((c) => c.key === key)
    // Opened from the board and not yet seen on this Mac's screen: the window has not switched yet.
    if (pinned && !screenKeys.includes(pinned)) return known(pinned) ? [pinned] : []
    if (config?.highlight === 'one') return [pinned ?? screenKeys[0]].filter((k): k is string => !!k && known(k))
    return screenKeys.filter(known)
  }

  return {
    start(): void {
      if (timer) return
      void tick()
      timer = setInterval(() => void tick().catch((e: unknown) => log(`tick failed: ${(e as Error).message}`)), 1000)
    },
    stop(): void {
      if (timer) clearInterval(timer)
      timer = null
    },
    localChanged(): void {
      const local = hosts.get('local')
      if (local) local.dirty = true
    },
    /** Orca's window shows another workspace (`workspace.changed`): the green card follows now, not at the next poll. */
    workspaceShown(workspaceId: string | null): void {
      shown = workspaceId
      if (panelActive()) void refreshFocus()
    },
    tick,
    snapshotFor,
    open,
    startAgent,
    diff,
    gitDetail,
    gitBranches,
    gitCommit,
    gitDiff,
    gitStage,
    star,
    icon,
    claudeSetup,
    claudeFile,
    claudeSearch,
    claudeMemorySave,
    claudeMemoryDelete,
    setConfig,
    syncPreview,
    syncApply,
    syncUndo,
    async syncLog(): Promise<{ entries: SyncLogEntry[] }> {
      const stored = await store.get(KEYS.syncLog)
      return { entries: (Array.isArray(stored) ? (stored as SyncLogEntry[]) : []).slice(-50).reverse() }
    },
    /** For tests. */
    hosts
  }
}

export type Board = ReturnType<typeof createBoard>
