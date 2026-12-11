// Synthetic `orca worktree ps` answers for tests. No real session data.
import type { CliAnswer, CliRunner } from '../cli'

export const NOW = Date.UTC(2026, 11, 7, 12, 0, 0)
export const MIN = 60 * 1000

export interface AgentSpec {
  pane: string
  state: 'working' | 'blocked' | 'waiting' | 'done'
  status?: string
  listed?: boolean
  live?: boolean
  updatedAgo?: number
  title?: string
  message?: string
  parent?: string
  agentType?: string
  interrupted?: boolean
  address?: string | null
  displayName?: string
  /** Orca's programStatus: what the agent waits on or is doing. */
  program?: { state: string; kind?: string; message: string }
  tool?: { name: string; input?: unknown }
}

export function agent(spec: AgentSpec): Record<string, unknown> {
  const updatedAt = NOW - (spec.updatedAgo ?? 1) * MIN
  const listed = spec.listed ?? true
  return {
    paneKey: spec.pane,
    address: spec.address === null ? undefined : spec.address ?? `term_${spec.pane}`,
    parentPaneKey: spec.parent ?? null,
    state: spec.state,
    agentType: spec.agentType ?? 'claude',
    displayName: spec.displayName ?? null,
    prompt: 'kerjakan sesuatu',
    conversationName: spec.title ?? `Sesi ${spec.pane}`,
    lastAssistantMessage: spec.message ?? `Pesan dari ${spec.pane}`,
    interrupted: spec.interrupted ?? false,
    stateStartedAt: updatedAt,
    updatedAt,
    hasLivePty: spec.live ?? true,
    ...(spec.program ? { programStatus: { ...spec.program, observedAt: updatedAt } } : {}),
    ...(spec.tool ? { toolName: spec.tool.name, toolInput: spec.tool.input ?? null } : {}),
    activity: listed ? { listed: true, status: spec.status ?? spec.state, unread: false, sortAt: updatedAt } : { listed: false }
  }
}

export interface WorktreeSpec {
  id: string
  repo?: string
  name?: string
  branch?: string
  status?: string
  agents: Record<string, unknown>[]
  archived?: boolean
  kind?: string
  /** Open in that host's Orca window. */
  active?: boolean
  /** An Orca Bot's home workspace (its sessions are chats). */
  bot?: string
}

export function worktree(spec: WorktreeSpec): Record<string, unknown> {
  return {
    workspaceKind: spec.kind ?? 'git',
    worktreeId: spec.id,
    repo: spec.repo ?? 'proj',
    displayName: spec.name ?? spec.id,
    path: `/work/${spec.id}`,
    branch: `refs/heads/${spec.branch ?? spec.id}`,
    isArchived: spec.archived ?? false,
    isActive: spec.active ?? false,
    workspaceStatus: spec.status ?? 'in-progress',
    lastActivityAt: NOW - 60 * MIN,
    // As Orca names them: a git workspace by its identity, a folder workspace by `folder:<id>`.
    ...(spec.kind === 'folder-workspace'
      ? { address: { environment: 'local', worktree: `folder:${spec.id}` } }
      : { identity: { key: `wt2:local:${spec.id}` }, address: { environment: 'local', worktree: `identity:wt2:local:${spec.id}` } }),
    ...(spec.bot ? { bot: spec.bot, botHome: true } : {}),
    agents: spec.agents
  }
}

export const ps = (worktrees: Record<string, unknown>[]) => ({ worktrees, totalCount: worktrees.length, truncated: false })

export const ok = (result: unknown): CliAnswer => ({ ok: true, result, error: null })
export const fail = (code: string, message: string): CliAnswer => ({ ok: false, result: null, error: { code, message } })

/** A fake `orca` CLI: answers per command and environment, and records every call. */
export function fakeCli(answers: {
  environments?: { id: string; name: string; createdAt?: number }[]
  ps?: Record<string, unknown> | ((environment: string | null) => CliAnswer)
  set?: (args: readonly string[]) => CliAnswer
  switch?: (args: readonly string[]) => CliAnswer
  launch?: (args: readonly string[]) => CliAnswer
  /** `worktree activate`; by default Orca opens the workspace. */
  activate?: (args: readonly string[]) => CliAnswer
  /** `bot chats open`; by default Orca shows the chat (focused: true). */
  botOpen?: (args: readonly string[]) => CliAnswer
  /** agentWait per terminal handle; a handle missing here is not waiting. */
  waits?: Record<string, { source: string; since: number }>
  /** `orchestration run-list` rows per environment (`local` for this Mac). */
  runs?: Record<string, { id: string; objective: string; coordinator_handle: string | null }[]>
  /** `orchestration worker-list` rows per environment, any terminal state. */
  workers?: Record<string, { runId: string; agentTerminalHandle: string }[]>
  /** The terminals on screen in this Mac's Orca window (several when it is split), asked on every call. */
  focused?: () => string | string[] | null
  /** `terminal list` rows (handle, tabId, leafId, connected), asked on every call. */
  terminals?: () => Record<string, unknown>[]
  /** `diagnostics memory` per environment (`local` for this Mac). */
  memory?: Record<string, unknown>
  /** `plugin list` rows per environment, and `plugin logs` lines per `environment|pluginKey`. */
  plugins?: Record<string, { pluginKey: string; status?: string }[]>
  pluginLogs?: Record<string, { ts?: number; line: string }[]>
}): CliRunner & { calls: string[][] } {
  const calls: string[][] = []
  const run = (async (args: readonly string[]) => {
    calls.push([...args])
    const env = args.includes('--environment') ? args[args.indexOf('--environment') + 1] : null
    const command = args.slice(0, 2).join(' ')
    if (command === 'environment list') return ok({ environments: answers.environments ?? [] })
    if (command === 'worktree ps') {
      const value = answers.ps ?? {}
      if (typeof value === 'function') return value(env)
      const result = (value as Record<string, unknown>)[env ?? 'local']
      return result ? ok(result) : fail('remote_runtime_unavailable', 'Could not connect to the remote Orca runtime.')
    }
    if (command === 'worktree set') return answers.set ? answers.set(args) : ok({ worktree: {} })
    if (command === 'terminal switch') return answers.switch ? answers.switch(args) : ok({})
    if (command === 'agent launch') return answers.launch ? answers.launch(args) : ok({ outcome: { kind: 'terminal' } })
    if (command === 'bot chats' && args[2] === 'open') return answers.botOpen ? answers.botOpen(args) : ok({ bot: args[args.indexOf('--bot') + 1], chatId: args[3], sessionId: args[3], focused: true })
    if (command === 'file diff') return ok({ opened: true })
    if (command === 'worktree activate') return answers.activate ? answers.activate(args) : ok({ activated: true })
    if (command === 'terminal show') {
      const handle = args[args.indexOf('--terminal') + 1]
      return ok({ terminal: { handle, agentWait: answers.waits?.[handle] ?? null } })
    }
    if (command === 'terminal list') {
      const on = answers.focused?.() ?? null
      // One pane group per terminal on screen, side by side; each group also holds a hidden tab.
      const group = (handle: string | null, i: number) => ({
        type: 'group',
        activeTabId: `t${i}`,
        tabs: [
          { tabId: `t${i}`, panes: handle ? { type: 'terminal', handle, tabId: `t${i}`, leafId: `l${i}`, active: true } : { type: 'browser', tabId: `t${i}`, active: true } },
          { tabId: `hidden${i}`, panes: { type: 'terminal', handle: `term_hidden${i}`, tabId: `hidden${i}`, leafId: `h${i}`, active: true } }
        ]
      })
      const list = Array.isArray(on) ? on : [on]
      const root = list.length > 1 ? { type: 'split', direction: 'horizontal', first: group(list[0], 1), second: group(list[1], 2) } : group(list[0], 1)
      return ok({ terminals: answers.terminals?.() ?? [], visualLayouts: [{ worktreeId: 'w', root }] })
    }
    if (command === 'diagnostics memory') {
      const answer = answers.memory?.[env ?? 'local']
      return answer ? ok(answer) : fail('not_allowed', command)
    }
    if (command === 'plugin list') return ok({ plugins: answers.plugins?.[env ?? 'local'] ?? [] })
    if (command === 'plugin logs') return ok({ pluginKey: args[2], lines: answers.pluginLogs?.[`${env ?? 'local'}|${args[2]}`] ?? [] })
    if (command === 'orchestration run-list') return ok({ runs: answers.runs?.[env ?? 'local'] ?? [] })
    if (command === 'orchestration worker-list') {
      const terminalState = args[args.indexOf('--terminal-state') + 1]
      return ok({ workers: terminalState === 'active' ? answers.workers?.[env ?? 'local'] ?? [] : [] })
    }
    return fail('not_allowed', command)
  }) as unknown as CliRunner & { calls: string[][] }
  run.calls = calls
  return run
}

export function memoryStore(initial: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { ...initial }
  return {
    data,
    get: async (key: string) => (key in data ? structuredClone(data[key]) : null),
    set: async (key: string, value: unknown) => {
      data[key] = structuredClone(value)
    }
  }
}
