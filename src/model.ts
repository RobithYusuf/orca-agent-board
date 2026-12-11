// Turns `orca worktree ps --json` answers into cards and workspace rows. Pure: no Orca, no Node.
import type { Card, Column, WorkspaceRow } from './protocol'
import { COLUMNS } from './protocol'

/** Orca treats an agent status older than this as stale (AGENT_STATUS_STALE_AFTER_MS). */
export const STALE_AFTER_MS = 30 * 60 * 1000
const MESSAGE_LIMIT = 600
const PROMPT_LIMIT = 300
const TITLE_LIMIT = 140

type Json = Record<string, unknown>

const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const num = (value: unknown): number => {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) ? n : 0
}
const obj = (value: unknown): Json | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null

export function clip(text: string, limit: number): string {
  const clean = text.replace(/\r/g, '').trim()
  return clean.length > limit ? `${clean.slice(0, limit - 1).trimEnd()}…` : clean
}

const firstLine = (text: string): string => text.split('\n').find((line) => line.trim())?.trim() ?? ''

/** What the agent's own terminal says (`orca terminal show`, agentWait): `since` when it waits for
 *  its owner, null when it does not. A terminal that was not asked has no entry. */
export type WaitInfo = { since: number } | null

/** The agentWait of a `terminal show` answer. */
export function waitOf(result: unknown): WaitInfo {
  const wait = obj(obj(obj(result)?.terminal)?.agentWait)
  return wait ? { since: num(wait.since) } : null
}

/**
 * Terminals worth asking whether their agent waits for its owner: live terminals of agents that
 * have not finished. Done agents and agents without a terminal are never asked.
 */
/** Whether any agent has no terminal address: only then can one be asleep (Orca drops the address). */
export function hasAddresslessAgents(result: unknown): boolean {
  const worktrees = Array.isArray(obj(result)?.worktrees) ? (obj(result)!.worktrees as unknown[]) : []
  return worktrees.some((entry) => {
    const w = obj(entry)
    return Boolean(w && w.isArchived !== true && Array.isArray(w.agents) && w.agents.map(obj).some((a) => a && !str(a.address)))
  })
}

/**
 * Asleep terminals by pane (`tabId:leafId`): Orca's sleep stops the pty and keeps the tab, so
 * `terminal list` still lists it, not connected. Opening the tab wakes it and resumes the agent.
 */
export function parseAsleep(result: unknown): Record<string, string> {
  const list = obj(result)?.terminals
  const asleep: Record<string, string> = {}
  for (const entry of Array.isArray(list) ? list : []) {
    const t = obj(entry)
    const handle = str(t?.handle)
    if (!t || !handle.startsWith('term_') || t.connected !== false || t.orphaned === true) continue
    const tab = str(t.tabId)
    const leaf = str(t.leafId)
    if (tab && leaf) asleep[`${tab}:${leaf}`] = handle
  }
  return asleep
}

/**
 * Live terminals by pane (`tabId:leafId`). Orca at times lists a running session without its
 * terminal address (seen 11 Dec 2026: `hasLivePty` true, no `address`); its tab still names the
 * terminal, so the card can still be opened and marked as the one on screen.
 */
export function parseLivePanes(result: unknown): Record<string, string> {
  const list = obj(result)?.terminals
  const live: Record<string, string> = {}
  for (const entry of Array.isArray(list) ? list : []) {
    const t = obj(entry)
    const handle = str(t?.handle)
    if (!t || !handle.startsWith('term_') || t.connected !== true || t.orphaned === true) continue
    const tab = str(t.tabId)
    const leaf = str(t.leafId)
    if (tab && leaf) live[`${tab}:${leaf}`] = handle
  }
  return live
}

export function probeTargets(result: unknown, limit = 24): string[] {
  const worktrees = Array.isArray(obj(result)?.worktrees) ? (obj(result)!.worktrees as unknown[]) : []
  const found: { handle: string; at: number }[] = []
  for (const entry of worktrees) {
    const w = obj(entry)
    if (!w || w.isArchived === true || !Array.isArray(w.agents)) continue
    for (const a of w.agents.map(obj)) {
      const handle = str(a?.address)
      if (!a || !handle.startsWith('term_') || a.hasLivePty !== true || str(a.state) === 'done') continue
      found.push({ handle, at: Math.max(num(a.updatedAt), num(a.stateStartedAt)) })
    }
  }
  return found.sort((x, y) => y.at - x.at).slice(0, limit).map((f) => f.handle)
}

/**
 * The column for one agent.
 * Perlu kamu: the agent's own terminal reports it waits for its owner (agentWait). Orca's
 * waiting/blocked state only counts when the terminal could not be asked; a terminal that says
 * it is not waiting wins, because that state can also be raised while the agent works.
 * Sedang jalan: working with an update in the last 30 min. Tanpa update: working without one, or
 * unverifiable. Selesai: done.
 */
const ACTIVITY_LIMIT = 200

/** One line of text: whitespace runs folded. */
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/**
 * What the agent is doing or waits on. Orca's `programStatus` says it in words ("answer: Which
 * color?", "Inspecting agent fields"); a working agent without it falls back to its current tool.
 */
/**
 * Work left running after the agent answered: Orca lists it as "monitoring", or its main turn is
 * done while it still works and says so.
 */
export function isBackground(agent: Json): boolean {
  if (str(obj(agent.activity)?.status) === 'monitoring') return true
  return str(agent.state) === 'working' && str(obj(agent.mainAgent)?.state) === 'done' && str(obj(agent.programStatus)?.state) === 'working'
}

export function agentActivity(agent: Json, column: Column): Pick<Card, 'activity' | 'activityKind'> {
  const status = obj(agent.programStatus)
  const message = oneLine(str(status?.message))
  if (column === 'needs' && message && str(status?.state) === 'blocked') {
    const kind = str(status?.kind) === 'permission' ? 'permission' : 'question'
    // "answer: Which color do you like?" -> "Which color do you like?"; "approve Bash: ls" -> "Bash: ls"
    const text = message.replace(/^[a-z]{3,12}:\s+/, '').replace(/^(approve|allow)\s+/i, '')
    return { activity: clip(text, ACTIVITY_LIMIT), activityKind: kind }
  }
  if (column !== 'running' || str(agent.state) !== 'working') return { activity: '', activityKind: '' }
  // Its own turn is over, yet it still works: Orca calls this "monitoring" (a background task
  // runs). Claude says what in its status ("1 shell still running").
  if (isBackground(agent)) return { activity: message && str(status?.state) === 'working' ? clip(message, ACTIVITY_LIMIT) : '', activityKind: 'background' }
  if (message && str(status?.state) === 'working') return { activity: clip(message, ACTIVITY_LIMIT), activityKind: 'tool' }
  const tool = str(agent.toolName)
  if (!tool) return { activity: '', activityKind: '' }
  const input = typeof agent.toolInput === 'string' ? oneLine(agent.toolInput) : ''
  return { activity: clip(input ? `${tool}: ${input}` : tool, ACTIVITY_LIMIT), activityKind: 'tool' }
}

export function agentColumn(agent: Json, now: number, wait?: WaitInfo): Column {
  if (wait) return 'needs'
  const activity = obj(agent.activity)
  const listedStatus = activity?.listed === true ? str(activity.status) : ''
  const raw = listedStatus || str(agent.state)
  const fresh = (): Column => {
    const last = Math.max(num(agent.updatedAt), num(agent.stateStartedAt))
    return last > 0 && now - last >= STALE_AFTER_MS ? 'stale' : 'running'
  }
  switch (raw) {
    case 'blocked':
    case 'waiting':
    case 'permission':
      return wait === null ? fresh() : 'needs'
    case 'unverifiable':
      return 'stale'
    case 'done':
      return 'done'
    case 'working':
    case 'monitoring':
      return fresh()
    default:
      return str(agent.state) === 'done' ? 'done' : 'stale'
  }
}

/** Highest-priority column among a workspace's agents: needs > running > stale > done. */
export function aggregateColumn(columns: readonly Column[]): Column | null {
  let best: Column | null = null
  for (const column of columns) {
    if (best === null || COLUMNS.indexOf(column) < COLUMNS.indexOf(best)) best = column
  }
  return best
}

export function branchName(branch: unknown): string | null {
  const name = str(branch).replace(/^refs\/heads\//, '')
  return name || null
}

/** Orca names a dispatched worker's conversation after its task id; its task title says more. */
const AUTO_NAME = /^worker-task_[0-9a-f]+$/i

/** The task text of an orchestration dispatch brief: "... === TASK === <task>". */
function briefTask(prompt: string): string {
  const at = prompt.indexOf('=== TASK ===')
  return at < 0 ? '' : clip(prompt.slice(at + 12).trim().split('\n')[0] ?? '', 90)
}

function cardTitle(agent: Json, workspace: string): string {
  const activity = obj(agent.activity)
  const auto = AUTO_NAME.test(str(agent.conversationName).trim())
  const activityTitle = AUTO_NAME.test(str(activity?.title).trim()) ? '' : activity?.title
  const candidates = [agent.displayName, auto ? '' : agent.conversationName, agent.taskTitle, briefTask(str(agent.prompt)), activityTitle, agent.conversationName]
  for (const candidate of candidates) {
    const text = firstLine(str(candidate))
    if (text) return clip(text, TITLE_LIMIT)
  }
  const prompt = firstLine(str(agent.prompt))
  if (prompt) return clip(prompt, TITLE_LIMIT)
  return `${str(agent.agentType) || 'Agent'} · ${workspace}`
}

export interface HostRead {
  cards: Card[]
  workspaces: WorkspaceRow[]
  /** The selector `orca worktree set --worktree` takes, per workspace key. */
  selectors: Record<string, string>
  /** The terminal handle `orca terminal switch --terminal` takes, per card key. */
  terminals: Record<string, string>
  /** The workspace open in that host's own Orca window (worktree ps `isActive`), if any. */
  activeWorktree: string | null
  /** Where each workspace lives on its host's disk, per workspace key. */
  paths: Record<string, string>
}

/**
 * Cards for every agent Orca lists or still runs (workers started by another agent included), and a
 * row per workspace that has any. `waits` holds the terminals that were asked about agentWait.
 */
export function readHost(hostKey: string, result: unknown, now: number, waits: Record<string, WaitInfo> = {}, asleep: Record<string, string> = {}, live: Record<string, string> = {}): HostRead {
  const read: HostRead = { cards: [], workspaces: [], selectors: {}, terminals: {}, activeWorktree: null, paths: {} }
  /** card key -> the card key of the pane that started it (Orca's parentPaneKey). */
  const parents = new Map<string, string>()
  const worktrees = Array.isArray(obj(result)?.worktrees) ? (obj(result)!.worktrees as unknown[]) : []
  for (const entry of worktrees) {
    const w = obj(entry)
    if (!w || w.isArchived === true) continue
    const worktreeId = str(w.worktreeId)
    if (!worktreeId) continue
    if (w.isActive === true) read.activeWorktree = worktreeId
    const workspaceKey = `${hostKey}|${worktreeId}`
    const workspace = str(w.displayName) || str(w.path).split('/').pop() || worktreeId
    const project = str(w.repo) || workspace
    const branch = str(w.workspaceKind) === 'git' ? branchName(w.branch) : null
    const workspaceNote = clip(firstLine(str(w.comment)), 200)
    const agents = (Array.isArray(w.agents) ? w.agents : []).map(obj).filter((a): a is Json => a !== null)
    const columns: Column[] = []
    let lastActiveAt = num(w.lastActivityAt)
    for (const agent of agents) {
      const paneKey = str(agent.paneKey)
      if (!paneKey) continue
      const listed = obj(agent.activity)?.listed === true
      // Terminals have a `term_` handle; a chat (Orca Bots run as chats) has an Orca session id,
      // which terminal commands refuse. A slept agent has none: its kept tab gives one. So does a
      // running one Orca listed without its address.
      const address = str(agent.address)
      const sleeping = !address && paneKey in asleep
      if (!listed && agent.hasLivePty !== true && !sleeping) continue
      const chat = address.startsWith('orca_session_id:')
      const terminal = chat ? '' : address || (sleeping ? asleep[paneKey] : (live[paneKey] ?? ''))
      const wait = terminal && terminal in waits ? waits[terminal] : undefined
      const column = agentColumn(agent, now, wait)
      columns.push(column)
      const active = Math.max(num(agent.updatedAt), num(agent.stateStartedAt))
      lastActiveAt = Math.max(lastActiveAt, active)
      const key = `${hostKey}|${paneKey}`
      if (terminal) read.terminals[key] = terminal
      const parentPane = str(agent.parentPaneKey)
      if (parentPane) parents.set(key, `${hostKey}|${parentPane}`)
      read.cards.push({
        key,
        hostKey,
        workspaceKey,
        project,
        workspace,
        workspaceNote,
        branch,
        agent: str(agent.agentType) || 'agent',
        title: cardTitle(agent, workspace),
        lastMessage: clip(str(agent.lastAssistantMessage), MESSAGE_LIMIT),
        prompt: clip(str(agent.prompt), PROMPT_LIMIT),
        column,
        state: str(agent.state),
        interrupted: agent.interrupted === true,
        listed,
        lastActiveAt: active,
        stateSince: wait?.since || num(agent.stateStartedAt),
        canOpen: Boolean(terminal),
        ...(terminal ? { terminal } : {}),
        ...(str(agent.orcaSessionId) || chat ? { sessionId: str(agent.orcaSessionId) || address.slice('orca_session_id:'.length) } : {}),
        ...(chat ? { chat: true } : {}),
        ...(sleeping ? { sleeping: true } : {}),
        ...(str(w.bot) ? { bot: str(w.bot) } : {}),
        subagents: 0,
        parentKey: null,
        runKey: null,
        waiting: Boolean(wait),
        repoKey: str(w.repoId) ? `${hostKey}|${str(w.repoId)}` : '',
        memory: 0,
        ...agentActivity(agent, column)
      })
    }
    if (columns.length === 0) continue
    const selector = str(obj(w.address)?.worktree) || (w.identity ? `identity:${str(obj(w.identity)?.key)}` : `id:${worktreeId}`)
    read.selectors[workspaceKey] = selector
    if (str(w.path)) read.paths[workspaceKey] = str(w.path)
    read.workspaces.push({
      key: workspaceKey,
      hostKey,
      project,
      workspace,
      branch,
      boardStatus: str(w.workspaceStatus) || null,
      column: aggregateColumn(columns),
      lastActiveAt
    })
  }
  // A parent counts only when it is on the board itself (it may be on another workspace).
  const onBoard = new Set(read.cards.map((c) => c.key))
  for (const card of read.cards) {
    const parent = parents.get(card.key)
    if (parent && parent !== card.key && onBoard.has(parent)) card.parentKey = parent
  }
  return read
}

/** `m1-pro` -> `M1 Pro`, `m4pro` -> `M4 Pro`, `workstation` -> `Workstation`. */
export function prettyHostName(name: string): string {
  const tokens = name
    .split(/[-_\s.]+/)
    .flatMap((part) => part.split(/(?<=\d)(?=[a-zA-Z])/))
    .filter(Boolean)
  return tokens
    .map((token) => (/\d/.test(token) ? token.toUpperCase() : token.charAt(0).toUpperCase() + token.slice(1)))
    .join(' ') || name
}

/** `Apple M1 Max` -> `M1 Max`; anything else falls back to `Mac ini`. */
export function localLabelFromCpu(model: string | undefined): string {
  const match = /Apple\s+(M\d+(?:\s+(?:Pro|Max|Ultra))?)/i.exec(model ?? '')
  return match ? match[1] : 'Mac ini'
}

/** Number of colors in the device palette (panel/style.css defines --device-0 .. --device-7). */
export const DEVICE_COLORS = 8
