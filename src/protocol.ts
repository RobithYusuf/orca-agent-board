// The panel <-> worker contract and the shapes both sides share.

/** This plugin's own repository on GitHub: the page the footer link opens, and the only one it can star. */
export const REPOSITORY = 'RobithYusuf/orca-agent-board'

/** Kanban columns, in priority order: the first one wins when a workspace has several agents. */
export type Column = 'needs' | 'running' | 'stale' | 'done'
export const COLUMNS: readonly Column[] = ['needs', 'running', 'stale', 'done']

export type HostState = 'loading' | 'online' | 'offline'

export interface HostInfo {
  /** `local` for this Mac, else the paired environment's id. */
  key: string
  /** The pairing name (`m1-pro`), or `local`. */
  name: string
  label: string
  /** Index into the device palette. */
  color: number
  state: HostState
  /** Why it is offline, in Orca's words. */
  error?: string
  /** When its agents were last read successfully. */
  readAt: number | null
  /** The machine's RAM in bytes, read while the panel is open. */
  memory?: HostMemory
  /** CPU, Orca's own use and the busiest workspaces, read with the RAM. */
  system?: HostSystem
}

/** One reading of the last 30 minutes: CPU and RAM in percent, null where there was none. */
export interface HostPoint {
  at: number
  cpu: number | null
  pressure: number | null
  inUse: number | null
}

export interface HostSystem {
  cores: number
  /** The 1-minute load average. */
  load1: number
  /** Percent of all cores busy, 0–100, measured; null where nothing measures it (never an estimate). */
  cpu: number | null
  /** Who measured it: this Mac itself, or the server's own Agent Board or Fleet Monitor. */
  source: 'here' | 'agent-board' | 'fleet-monitor' | null
  /** Orca's own processes. `cpu` is percent of one core, as Activity Monitor counts it (it can pass 100). */
  orca: { cpu: number; memory: number }
  /** Workspaces using the most CPU (then RAM), at most three; `cpu` is percent of one core. */
  busiest: { name: string; project: string; cpu: number; memory: number }[]
  /** Readings of the last 30 minutes, taken while the panel was open. */
  history: HostPoint[]
  /** When this reading was taken. */
  readAt: number
}

/**
 * A machine's RAM, two ways. `used`/`percent` are Orca's own figure: on a Mac the kernel's memory
 * pressure (what the system cannot hand back at once), elsewhere memory in use. `inUse` is RAM in
 * use as Activity Monitor counts it (app + wired + compressed), the figure Fleet Monitor shows; it
 * needs the Mac's own page counts, so it exists for this Mac only.
 */
export interface HostMemory {
  used: number
  total: number
  percent: number
  /** What Orca's figure is: `pressure` (a Mac), `used` (memory in use), `free` (only free memory could be read). */
  kind: 'pressure' | 'used' | 'free'
  inUse?: { used: number; percent: number; app: number; wired: number; compressed: number; cached: number }
}

export interface Card {
  /** `<hostKey>|<paneKey>` */
  key: string
  hostKey: string
  /** `<hostKey>|<worktreeId>` */
  workspaceKey: string
  project: string
  workspace: string
  /** The note written on the workspace in Orca (its comment), if any. */
  workspaceNote: string
  branch: string | null
  /** claude, codex, omp, ... */
  agent: string
  title: string
  lastMessage: string
  prompt: string
  column: Column
  /** Orca's own agent state: working, blocked, waiting, done. */
  state: string
  interrupted: boolean
  /** Shown in Orca's own agent list (not cleared). */
  listed: boolean
  lastActiveAt: number
  stateSince: number
  canOpen: boolean
  /** Its terminal handle (`term_…`), for `orca terminal read/send`; none for a chat. */
  terminal?: string
  /** Put to sleep in Orca: the tab is kept, its agent stopped; opening it resumes the agent. */
  sleeping?: true
  /** Orca's session id of this agent. */
  sessionId?: string
  /** An Orca chat (no terminal): the board can't open it, Orca's sidebar can. */
  chat?: boolean
  /** The Orca Bot this session belongs to, if any (bots run as chats). */
  bot?: string
  /** How many agents on the board this one started (its children in the tree). */
  subagents: number
  /** The agent that started this one: Orca's parentPaneKey, else the coordinator of the run that
   *  dispatched it. Always a card on the same host. */
  parentKey: string | null
  /** `<hostKey>|<runId>` of the orchestration run it works in or coordinates. */
  runKey: string | null
  /** Its terminal reports it is waiting for its owner (Orca's agentWait). */
  waiting: boolean
  /** `hostKey|repoId` of its project, to find the project's icon; '' when Orca gives no repo. */
  repoKey: string
  /** RAM its terminal uses, in bytes; 0 when not measured. */
  memory: number
  /**
   * What is happening right now, from Orca's program status: the question or permission it waits
   * on, or what a working agent is doing (a command's own description, else the tool and its input).
   */
  activity: string
  /** `background`: the agent has answered, and work it started (a shell, a subagent) still runs. */
  activityKind: 'question' | 'permission' | 'tool' | 'background' | ''
}

/** An orchestration run, for the tree's group headings. */
export interface RunInfo {
  /** `<hostKey>|<runId>` */
  key: string
  hostKey: string
  title: string
}

export interface WorkspaceRow {
  key: string
  hostKey: string
  project: string
  workspace: string
  branch: string | null
  /** The Workspace board column Orca stores (todo, in-progress, ...). */
  boardStatus: string | null
  /** Highest-priority column of its agents; null without agents. */
  column: Column | null
  lastActiveAt: number
}

export interface SyncConfig {
  enabled: boolean
  /** Per host key; a host missing here is synced when `enabled`. */
  hosts: Record<string, boolean>
  activeStatus: string
  doneStatus: string
  /** Board statuses the sync never changes. */
  protectedStatuses: string[]
  /** When set, only these workspace keys are written (used for testing on one workspace). */
  onlyWorkspaces?: string[]
}

export interface DeviceConfig {
  label?: string
  color?: number
}

export interface BoardConfig {
  devices: Record<string, DeviceConfig>
  sync: SyncConfig
  /** The panel's language; English unless set to Indonesian. */
  language: 'en' | 'id'
  /** A desktop notification when an agent starts needing you. On unless turned off. */
  notify: boolean
  /** Green marks every session on screen in Orca (split panes too), or only one. */
  highlight: 'visible' | 'one'
  /** Changed files and the last commits under active cards (sessions on this Mac). On unless turned off. */
  gitPreview: boolean
}

/** A workspace's git state on this Mac, read every few seconds while the panel is open: the chip on its cards. */
export interface GitSummary {
  branch: string | null
  /** The commit checked out; null before the first commit. */
  head: string | null
  upstream: string | null
  ahead: number
  behind: number
  /** Files with uncommitted changes; one staged and changed again counts once. */
  files: number
}

/** Source Control's letters; X is a conflict (unmerged). */
export type GitStatus = 'A' | 'M' | 'D' | 'R' | 'C' | 'T' | 'U' | 'X'
export type GitArea = 'staged' | 'unstaged' | 'untracked'

/** A file in a commit; lines added and removed (null for a binary file). */
export interface GitFileChange {
  path: string
  oldPath?: string
  status: GitStatus
  added?: number | null
  removed?: number | null
}

/** An uncommitted file, as Source Control lists it: staged, not staged, or untracked. */
export interface GitWorkingChange extends GitFileChange {
  area: GitArea
  conflict?: boolean
}

export interface GitCommitRef {
  name: string
  kind: 'head' | 'branch' | 'remote' | 'tag'
}

export interface GitCommit {
  sha: string
  short: string
  subject: string
  at: number
  author: string
  parents: string[]
  refs: GitCommitRef[]
  /** On no remote branch yet: not pushed. Absent in a repository without remote branches. */
  unpushed?: true
}

/** What the preview under a card shows: uncommitted changes, then the commits of HEAD. */
export interface GitDetail {
  summary: GitSummary
  changes: GitWorkingChange[]
  changesTruncated: boolean
  commits: GitCommit[]
  hasMore: boolean
}

/** A local or remote branch, for the branch list of the preview. */
export interface GitBranch {
  /** `refs/heads/…` or `refs/remotes/…`. */
  ref: string
  name: string
  remote: boolean
  /** The branch the workspace is on. */
  current: boolean
  /** The branch it tracks (`origin/main`), and how far apart they are; `gone` when that was deleted. */
  upstream?: string
  ahead?: number
  behind?: number
  gone?: boolean
  /** Its last commit: when (ms) and what it says. */
  at?: number
  subject?: string
  /** Checked out in this other worktree (its folder). */
  worktree?: string
}

/** A working tree of the repository, from `git worktree list`. */
export interface GitWorktree {
  path: string
  /** `refs/heads/…`, or null when detached. */
  branch: string | null
  head: string | null
  /** The card's own workspace. */
  current: boolean
  bare: boolean
  locked: boolean
  /** Its folder is gone. */
  prunable: boolean
}

export interface GitBranches {
  branches: GitBranch[]
  worktrees: GitWorktree[]
  /** More branches than the list holds. */
  truncated: boolean
}

export interface GitCommitDetail {
  sha: string
  author: string
  at: number
  subject: string
  body: string
  files: GitFileChange[]
  filesTruncated: boolean
}

export interface GitDiff {
  text: string
  truncated: boolean
  shownLines: number
  totalLines: number
}

/** Which diff to show: an uncommitted file (by area), or a file in a commit. */
export type GitDiffSource =
  | { kind: 'change'; area: GitArea; path: string; oldPath?: string }
  | { kind: 'commit'; sha: string; path: string; oldPath?: string }

export type GitAnswer<T> = { ok: true; value: T } | { ok: false; message: string }

export const DEFAULT_SYNC: SyncConfig = {
  enabled: false,
  hosts: {},
  activeStatus: 'in-progress',
  doneStatus: 'in-review',
  protectedStatuses: ['completed']
}

export interface SyncLogEntry {
  at: number
  workspaceKey: string
  hostKey: string
  workspace: string
  project: string
  from: string | null
  to: string
  reason: 'auto' | 'tidy' | 'undo' | 'revert'
  batchId?: string
  ok: boolean
  error?: string
}

export interface SyncChange {
  workspaceKey: string
  hostKey: string
  workspace: string
  project: string
  from: string | null
  to: string
}

export interface Snapshot {
  generatedAt: number
  hosts: HostInfo[]
  cards: Card[]
  workspaces: WorkspaceRow[]
  runs: RunInfo[]
  /**
   * The cards you are on in Orca right now: the sessions on screen (every pane of a split window,
   * or only one, per `config.highlight`), or the card last opened from the board.
   */
  here: string[]
  /** Project icons there are, by `repoKey`, with a version (the icon's size); fetch one with `board.icon`. */
  icons: Record<string, number>
  /** Git state by workspace key (workspaces with a card that is not done, on this Mac). */
  git: Record<string, GitSummary>
  config: BoardConfig
  syncError: string | null
  lastBatchId: string | null
  /**
   * The footer's "Star on GitHub": `cli` when this machine has the GitHub CLI, so a press stars the
   * repository itself (else it opens the page); `done` once a press did.
   */
  star: { cli: boolean; done: boolean }
}

/** Claude Code's own setup for one workspace on this Mac, as its files say (src/claude-setup.ts). */
export type McpScope = 'user' | 'local' | 'project' | 'plugin'
export type McpState = 'on' | 'off' | 'ask'
export type SettingSource = 'user' | 'project' | 'local'

export interface SetupFile {
  /** Stable within one read: the panel asks for a file's text by it. */
  id: string
  title: string
  description: string
  /** Where it sits, home folder written as ~. */
  where: string
  size: number
  /** When the file last changed (ms). */
  modifiedAt: number
  /** A memory's type from its front matter (user, feedback, project, reference), or ''. */
  kind: string
}
export interface SetupMcp { name: string; scope: McpScope; transport: string; state: McpState; plugin?: string }
export interface SetupSkill { name: string; description: string; source: 'personal' | 'project' | 'plugin'; plugin?: string }
export interface SetupPlugin { name: string; marketplace: string; on: boolean; installed: boolean; skills: number; mcp: number; hooks: number }
export interface SetupHook { event: string; count: number; source: SettingSource | 'plugin'; plugin?: string }
export interface SetupValue { value: string; source: SettingSource }

export interface ClaudeSetup {
  /** The folder the session works in. */
  workspace: string
  /** The folder Claude files memory and project settings under: a git worktree's main checkout. */
  project: string
  model: SetupValue | null
  effort: SetupValue | null
  permissionMode: SetupValue | null
  memory: SetupFile[]
  instructions: SetupFile[]
  mcp: SetupMcp[]
  skills: SetupSkill[]
  plugins: SetupPlugin[]
  hooks: SetupHook[]
}

export type ClaudeFileKind = 'memory' | 'instructions'

/** A memory or instruction file whose text holds the words searched for, with the line they stand in. */
export interface ClaudeHit {
  id: string
  snippet: string
}

declare module 'orca' {
  interface PluginRequests {
    /** The current board; `watch` marks the panel as open so paired servers are read faster. */
    /** `devices`: the Devices list is open, so machines are read every few seconds. */
    'board.snapshot': { input: { watch?: boolean; fresh?: boolean; devices?: boolean }; output: Snapshot }
    /** Shows the card's terminal in Orca. */
    'board.open': { input: { cardKey: string }; output: { ok: boolean; message?: string } }
    'board.startAgent': { input: { cardKey: string }; output: { ok: boolean; message?: string } }
    'board.icon': { input: { repoKey: string }; output: { src: string } | null }
    /** The git preview of a card's workspace (this Mac only): changes and the first `limit` commits. */
    'board.git': { input: { cardKey: string; limit?: number; ref?: string; path?: string }; output: GitAnswer<GitDetail> }
    'board.gitBranches': { input: { cardKey: string }; output: GitAnswer<GitBranches> }
    'board.gitCommit': { input: { cardKey: string; sha: string }; output: GitAnswer<GitCommitDetail> }
    'board.gitDiff': { input: { cardKey: string; source: GitDiffSource }; output: GitAnswer<GitDiff> }
    /** Stages or unstages files (or all), as Source Control's + and −; the answer is the preview after. */
    'board.gitStage': { input: { cardKey: string; stage: boolean; paths?: string[]; all?: boolean }; output: GitAnswer<GitDetail> }
    /** Opens an uncommitted file's diff as an Orca tab, in the card's workspace. */
    'board.diff': { input: { cardKey: string; path: string; staged: boolean }; output: { ok: boolean; message?: string } }
    /** Stars this plugin's repository with the person's GitHub CLI. Only ever sent by a press on the footer link. */
    'board.star': { output: { ok: boolean } }
    'board.claudeSetup': { input: { cardKey: string }; output: { ok: true; setup: ClaudeSetup } | { ok: false; message: string } }
    'board.claudeFile': { input: { cardKey: string; kind: ClaudeFileKind; id: string }; output: { ok: true; text: string; truncated: boolean; modifiedAt: number } | { ok: false; message: string } }
    /** The listed memory or instruction files whose text holds every word typed in the page's filter. */
    'board.claudeSearch': { input: { cardKey: string; kind: ClaudeFileKind; query: string }; output: { ok: true; hits: ClaudeHit[] } | { ok: false; message: string } }
    /** Saves a memory file edited in the panel; `modifiedAt` is the date it had when read, so a newer one is not overwritten. */
    'board.claudeMemorySave': { input: { cardKey: string; id: string; text: string; modifiedAt: number }; output: { ok: true; modifiedAt: number; size: number; message: string } | { ok: false; message: string } }
    /** Deletes a memory file (never MEMORY.md) and its line in MEMORY.md. */
    'board.claudeMemoryDelete': { input: { cardKey: string; id: string }; output: { ok: boolean; message: string } }
    'config.set': { input: { config: BoardConfig }; output: Snapshot }
    /** What "Rapikan board" would change, without changing anything. */
    'sync.preview': { output: { changes: SyncChange[] } }
    'sync.apply': {
      input: { workspaceKeys: string[] }
      output: { batchId: string; applied: number; failed: number; stopped: string | null }
    }
    'sync.undo': { input: { batchId: string }; output: { restored: number; skipped: number } }
    'sync.log': { output: { entries: SyncLogEntry[] } }
  }
  interface PluginPanelEvents {
    'board.changed': Snapshot
  }
}
