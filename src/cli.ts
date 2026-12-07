// Runs Orca's command line from the worker. Only the commands below are ever run: reading the
// board (`environment list`, `worktree ps`, `terminal show` for agentWait, `orchestration run-list`
// and `worker-list` for the tree), showing a terminal (`terminal switch`) and, for the opt-in sync
// only, `worktree set --workspace-status`. Nothing sends text to an agent or closes one.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'

export interface CliAnswer {
  ok: boolean
  result: unknown
  error: { code: string; message: string } | null
}

export type CliRunner = (args: readonly string[], timeoutMs: number) => Promise<CliAnswer>

const READ_TIMEOUT_MS = 15000
const WRITE_TIMEOUT_MS = 15000
const PROBE_TIMEOUT_MS = 6000

/** Selectors and ids Orca issues (`id:` selectors may hold a path with spaces): never an option,
 *  never a line break. execFile runs no shell, so nothing else can be interpreted. */
const SAFE_VALUE = /^[A-Za-z0-9][^\n\r\0]*$/

const ALLOWED = [
  'environment list',
  'worktree ps',
  'terminal show',
  'terminal list',
  'orchestration run-list',
  'orchestration worker-list',
  'diagnostics memory',
  'repo list',
  'terminal switch',
  'worktree set',
  'file diff'
]

export function cliCandidates(home = homedir(), platform = process.platform): string[] {
  if (platform === 'darwin') {
    return ['/Applications/Orca.app/Contents/Resources/bin/orca', `${home}/Applications/Orca.app/Contents/Resources/bin/orca`]
  }
  if (platform === 'linux') return ['/usr/bin/orca-ide', '/usr/local/bin/orca-ide', `${home}/.local/bin/orca-ide`]
  return []
}

export function findCli(exists: (path: string) => boolean = existsSync): string | null {
  return cliCandidates().find((path) => exists(path)) ?? null
}

/** Rejects any command outside the allowlist, so a bug cannot turn into a write. */
export function assertAllowed(args: readonly string[]): void {
  const command = args.slice(0, 2).join(' ')
  if (!ALLOWED.includes(command)) throw new Error(`Agent Board does not run "orca ${command}"`)
  if (command === 'worktree set') {
    const flags = args.slice(2).filter((arg) => arg.startsWith('--'))
    const allowed = new Set(['--worktree', '--workspace-status', '--environment', '--json'])
    for (const flag of flags) {
      if (!allowed.has(flag)) throw new Error(`Agent Board does not pass ${flag} to orca worktree set`)
    }
  }
}

export function parseAnswer(stdout: string): CliAnswer {
  try {
    const json = JSON.parse(stdout) as { ok?: boolean; result?: unknown; error?: { code?: string; message?: string } }
    const ok = json.ok === true
    return {
      ok,
      result: json.result ?? null,
      error: ok ? null : { code: json.error?.code ?? 'unknown', message: json.error?.message ?? 'Orca answered with an error.' }
    }
  } catch {
    return { ok: false, result: null, error: { code: 'bad_output', message: 'Orca answered with something other than JSON.' } }
  }
}

export function createCliRunner(cli: string | null = findCli()): CliRunner {
  return (args, timeoutMs) =>
    new Promise<CliAnswer>((resolve) => {
      try {
        assertAllowed(args)
      } catch (error) {
        resolve({ ok: false, result: null, error: { code: 'not_allowed', message: (error as Error).message } })
        return
      }
      if (!cli) {
        resolve({ ok: false, result: null, error: { code: 'cli_missing', message: 'Orca command line not found.' } })
        return
      }
      execFile(cli, [...args, '--json'], { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, env: { ...process.env }, windowsHide: true }, (error, stdout) => {
        if (stdout && stdout.trim()) {
          resolve(parseAnswer(stdout))
          return
        }
        const message = error?.killed ? 'Orca did not answer in time.' : error?.message ?? 'Orca gave no answer.'
        resolve({ ok: false, result: null, error: { code: error?.killed ? 'timeout' : 'cli_failed', message } })
      })
    })
}

const envArgs = (environment: string | null): string[] => {
  if (!environment) return []
  if (!SAFE_VALUE.test(environment)) throw new Error('Unexpected environment id')
  return ['--environment', environment]
}

export const listEnvironments = (run: CliRunner) => run(['environment', 'list'], READ_TIMEOUT_MS)

export const readWorktrees = (run: CliRunner, environment: string | null) =>
  run(['worktree', 'ps', '--limit', '1000', ...envArgs(environment)], READ_TIMEOUT_MS)

export function switchTerminal(run: CliRunner, terminal: string, environment: string | null) {
  if (!SAFE_VALUE.test(terminal)) throw new Error('Unexpected terminal handle')
  return run(['terminal', 'switch', '--terminal', terminal, ...envArgs(environment)], READ_TIMEOUT_MS)
}

export function setWorkspaceStatus(run: CliRunner, selector: string, status: string, environment: string | null) {
  if (!SAFE_VALUE.test(selector)) throw new Error('Unexpected workspace selector')
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(status)) throw new Error('Unexpected workspace status id')
  return run(['worktree', 'set', '--worktree', selector, '--workspace-status', status, ...envArgs(environment)], WRITE_TIMEOUT_MS)
}

/** Metadata of one terminal; the board only uses its agentWait. */
export function showTerminal(run: CliRunner, terminal: string, environment: string | null) {
  if (!SAFE_VALUE.test(terminal)) throw new Error('Unexpected terminal handle')
  return run(['terminal', 'show', '--terminal', terminal, ...envArgs(environment)], PROBE_TIMEOUT_MS)
}

/** RAM of the machine and of each agent terminal (the sweep behind Orca's Resource Usage popover). */
export const readMemory = (run: CliRunner, environment: string | null) =>
  run(['diagnostics', 'memory', ...envArgs(environment)], READ_TIMEOUT_MS)

/** The projects Orca knows, with the icon Orca shows for each. */
export const listRepos = (run: CliRunner, environment: string | null) => run(['repo', 'list', ...envArgs(environment)], READ_TIMEOUT_MS)

export interface MemoryRead {
  /** Orca's own figure, and what it is: a Mac's memory pressure, memory in use, or only free memory. */
  host: { used: number; total: number; percent: number; kind: 'pressure' | 'used' | 'free' } | null
  /** RAM per agent terminal, by its pane key. */
  panes: Record<string, number>
}

export function parseMemory(result: unknown): MemoryRead {
  const r = (result ?? {}) as { host?: Record<string, unknown>; worktrees?: unknown }
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
  const total = n(r.host?.totalMemory)
  const used = n(r.host?.usedMemory)
  const source = r.host?.availableMemorySource
  const kind = source === 'memory-pressure' ? ('pressure' as const) : source === 'free-memory' ? ('free' as const) : ('used' as const)
  const host = total > 0 ? { used, total, percent: Math.round(n(r.host?.memoryUsagePercent) || (used / total) * 100), kind } : null
  const panes: Record<string, number> = {}
  for (const w of Array.isArray(r.worktrees) ? r.worktrees : []) {
    for (const s of Array.isArray((w as { sessions?: unknown }).sessions) ? ((w as { sessions: unknown[] }).sessions) : []) {
      const session = s as { paneKey?: unknown; memory?: unknown }
      if (typeof session.paneKey === 'string' && n(session.memory) > 0) panes[session.paneKey] = (panes[session.paneKey] ?? 0) + n(session.memory)
    }
  }
  return { host, panes }
}

/** The biggest project icon the board passes on; Orca answers a panel with at most 1 MiB. */
export const ICON_LIMIT = 700_000

/**
 * Project icons as Orca shows them: a project's own favicon or logo (found in its files, or
 * uploaded). A GitHub avatar is its owner's face, the same on every project, so it is left out.
 */
export function parseRepoIcons(result: unknown): Record<string, string> {
  const repos = (result as { repos?: unknown })?.repos
  const icons: Record<string, string> = {}
  for (const repo of Array.isArray(repos) ? repos : []) {
    const r = repo as { id?: unknown; repoIcon?: { type?: unknown; src?: unknown; source?: unknown } }
    const src = r.repoIcon?.src
    if (typeof r.id !== 'string' || r.repoIcon?.type !== 'image' || typeof src !== 'string') continue
    if (r.repoIcon.source === 'github' || !/^data:image\/(png|jpeg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,/.test(src)) continue
    if (src.length <= ICON_LIMIT) icons[r.id] = src
  }
  return icons
}

export const listRuns = (run: CliRunner, environment: string | null) =>
  run(['orchestration', 'run-list', '--full', ...envArgs(environment)], READ_TIMEOUT_MS)

/** Workers whose terminal still exists: `active` (working) or `retained` (kept open after finishing). */
export const listWorkers = (run: CliRunner, terminalState: 'active' | 'retained', environment: string | null) =>
  run(['orchestration', 'worker-list', '--terminal-state', terminalState, '--limit', '100', '--full', ...envArgs(environment)], READ_TIMEOUT_MS)

/**
 * The terminals of one workspace on this Mac, with its tab and pane layout. (`--worktree active`
 * would mean the workspace of the caller's folder, not the one open in the window.)
 */
export function listWorkspaceTerminals(run: CliRunner, worktreeId: string) {
  if (!SAFE_VALUE.test(worktreeId)) throw new Error('Unexpected worktree id')
  return run(['terminal', 'list', '--worktree', `id:${worktreeId}`, '--include-visual-layouts', '--limit', '50'], PROBE_TIMEOUT_MS)
}

/**
 * Every terminal on screen in a workspace: the open tab of each pane group (a split window has
 * several), with all the panes of that tab. Orca does not say which group has the keyboard, so the
 * left or top group comes first.
 */
export function visibleTerminalsOf(result: unknown): string[] {
  const layouts = (result as { visualLayouts?: unknown })?.visualLayouts
  if (!Array.isArray(layouts)) return []
  const out: string[] = []
  const collect = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(collect)
    const n = node as Record<string, unknown>
    if (n.type === 'terminal' && typeof n.handle === 'string') {
      if (!out.includes(n.handle)) out.push(n.handle)
      return
    }
    for (const value of Object.values(n)) collect(value)
  }
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(walk)
    const n = node as Record<string, unknown>
    if (n.type === 'group' && Array.isArray(n.tabs)) {
      const tabs = n.tabs as Record<string, unknown>[]
      const open = tabs.find((t) => t?.tabId === n.activeTabId) ?? tabs[0]
      if (open) collect(open.panes ?? open)
      return
    }
    for (const value of Object.values(n)) walk(value)
  }
  walk(layouts)
  return out
}

/** Where a paired server's terminal sits, as `terminal show` on that server reports it. */
export interface PanePlace {
  worktreeId: string
  tabId: string
  leafId: string
}

export function panePlaceOf(result: unknown): PanePlace | null {
  const t = (result as { terminal?: Record<string, unknown> } | null)?.terminal
  const pick = (k: string) => (typeof t?.[k] === 'string' ? (t[k] as string) : '')
  const place = { worktreeId: pick('worktreeId'), tabId: pick('tabId'), leafId: pick('leafId') }
  return place.worktreeId && place.tabId && place.leafId ? place : null
}

/** Shows a paired server's terminal in THIS Mac's Orca window; resolves whether it moved there. */
export type LocalRevealer = (place: PanePlace, environmentId: string) => Promise<boolean>

// `orca terminal switch --environment` asks the server's own window first, so with Orca open on
// the other Mac the session shows over there. Orca's CLI shows it here only as a fallback, through
// the desktop's `terminal.reveal`; this calls that same request directly. It only moves the view.
const REVEAL_SCRIPT = `
const [clientPath, json] = process.argv.slice(-2)
const { RuntimeClient } = require(clientPath)
const a = JSON.parse(json)
new RuntimeClient(undefined, 10000, null, null)
  .call('terminal.reveal', { worktreeId: a.worktreeId, tabId: a.tabId, leafId: a.leafId, executionHostId: 'runtime:' + encodeURIComponent(a.environmentId) })
  .then((r) => { process.stdout.write(JSON.stringify({ navigated: r?.result?.reveal?.navigated === true })) }, () => process.exit(2))
`

export function createLocalRevealer(cli: string | null = findCli(), platform = process.platform): LocalRevealer {
  const contents = cli && platform === 'darwin' ? cli.replace(/\/Resources\/bin\/orca$/, '') : null
  return (place, environmentId) =>
    new Promise<boolean>((resolve) => {
      const values = [place.worktreeId, place.tabId, place.leafId, environmentId]
      if (!contents || contents === cli || !values.every((v) => SAFE_VALUE.test(v))) {
        resolve(false)
        return
      }
      const electron = `${contents}/MacOS/Orca`
      const client = `${contents}/Resources/app.asar.unpacked/out/cli/runtime/client.js`
      if (!existsSync(electron) || !existsSync(client)) {
        resolve(false)
        return
      }
      const input = JSON.stringify({ ...place, environmentId })
      execFile(electron, ['-e', REVEAL_SCRIPT, client, input], { timeout: 12000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true }, (_error, stdout) => {
        try {
          resolve((JSON.parse(stdout) as { navigated?: boolean }).navigated === true)
        } catch {
          resolve(false)
        }
      })
    })
}
