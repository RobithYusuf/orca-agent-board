// Decides when the opt-in sync moves a workspace on Orca's Workspace board. Pure: the worker writes.
//
// Rules:
// - A workspace's agents give it one column (needs > running > stale > done). needs, running and
//   stale are "active" and map to `activeStatus` (in-progress); done maps to `doneStatus` (in-review).
// - Auto sync writes only when that bucket changes, never on the first sighting after the sync is
//   turned on, and only when the board shows something else. A manual move therefore stays until
//   the agents' status changes again.
// - Statuses in `protectedStatuses` (completed) are never changed. `todo` and `completed` are never
//   written.
// - "Rapikan board" (planTidy) is the only way to fix the existing backlog, after a preview.
import type { Column, SyncChange, SyncConfig, WorkspaceRow } from './protocol'
import { MAX_LIST, MAX_TEXT } from './limits'

export type Bucket = 'active' | 'done'
export type SyncState = Record<string, { bucket: Bucket }>

export function bucketOf(column: Column | null): Bucket | null {
  if (column === null) return null
  return column === 'done' ? 'done' : 'active'
}

export function targetStatus(bucket: Bucket, config: SyncConfig): string {
  return bucket === 'done' ? config.doneStatus : config.activeStatus
}

export function hostSynced(config: SyncConfig, hostKey: string): boolean {
  return config.enabled && config.hosts[hostKey] !== false
}

function inScope(config: SyncConfig, workspaceKey: string): boolean {
  return !config.onlyWorkspaces || config.onlyWorkspaces.includes(workspaceKey)
}

function change(row: WorkspaceRow, to: string): SyncChange {
  return { workspaceKey: row.key, hostKey: row.hostKey, workspace: row.workspace, project: row.project, from: row.boardStatus, to }
}

/**
 * Auto sync for one host's fresh rows. Returns the writes to make and the state to store.
 * Rows of other hosts keep their state untouched.
 */
export function planAutoSync(
  hostKey: string,
  rows: readonly WorkspaceRow[],
  state: SyncState,
  config: SyncConfig
): { writes: SyncChange[]; state: SyncState } {
  const next: SyncState = { ...state }
  const writes: SyncChange[] = []
  if (!hostSynced(config, hostKey)) return { writes, state: next }
  for (const row of rows) {
    if (row.hostKey !== hostKey) continue
    const bucket = bucketOf(row.column)
    if (bucket === null) continue
    const previous = state[row.key]?.bucket
    next[row.key] = { bucket }
    if (previous === undefined || previous === bucket) continue
    const to = targetStatus(bucket, config)
    if (row.boardStatus !== null && config.protectedStatuses.includes(row.boardStatus)) continue
    if (row.boardStatus === to) continue
    if (!inScope(config, row.key)) continue
    writes.push(change(row, to))
  }
  return { writes, state: next }
}

/** Everything "Rapikan board" would change now: rows whose board status differs from its agents. */
export function planTidy(rows: readonly WorkspaceRow[], config: SyncConfig): SyncChange[] {
  const changes: SyncChange[] = []
  for (const row of rows) {
    if (!hostSynced({ ...config, enabled: true }, row.hostKey)) continue
    const bucket = bucketOf(row.column)
    if (bucket === null) continue
    if (row.boardStatus !== null && config.protectedStatuses.includes(row.boardStatus)) continue
    const to = targetStatus(bucket, config)
    if (row.boardStatus === to) continue
    if (!inScope(config, row.key)) continue
    changes.push(change(row, to))
  }
  return changes
}

/** Undo only what still shows the value the batch wrote; anything moved since is left alone. */
export function planUndo(
  entries: readonly { workspaceKey: string; from: string | null; to: string; ok: boolean }[],
  rows: readonly WorkspaceRow[]
): { restore: { workspaceKey: string; from: string; to: string }[]; skipped: number } {
  const byKey = new Map(rows.map((row) => [row.key, row]))
  const restore: { workspaceKey: string; from: string; to: string }[] = []
  let skipped = 0
  for (const entry of entries) {
    const row = byKey.get(entry.workspaceKey)
    if (!entry.ok || entry.from === null || !row || row.boardStatus !== entry.to) {
      skipped += 1
      continue
    }
    restore.push({ workspaceKey: entry.workspaceKey, from: entry.to, to: entry.from })
  }
  return { restore, skipped }
}

/** Orca accepts an unknown status id with only a warning; any warning stops the sync. */
export function warningsOf(result: unknown): string[] {
  const warnings = (result as { warnings?: unknown } | null)?.warnings
  if (!Array.isArray(warnings)) return []
  return warnings.map((w) => (typeof w === 'string' ? w : typeof (w as { message?: unknown })?.message === 'string' ? (w as { message: string }).message : JSON.stringify(w)))
}

export function normalizeSync(value: unknown, defaults: SyncConfig): SyncConfig {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<SyncConfig>
  const id = (s: unknown, fallback: string) => (typeof s === 'string' && /^[a-z0-9][a-z0-9_-]*$/i.test(s) ? s : fallback)
  const hosts: Record<string, boolean> = {}
  if (v.hosts && typeof v.hosts === 'object') {
    for (const [key, on] of Object.entries(v.hosts)) if (typeof on === 'boolean') hosts[key] = on
  }
  return {
    enabled: v.enabled === true,
    hosts,
    activeStatus: id(v.activeStatus, defaults.activeStatus),
    doneStatus: id(v.doneStatus, defaults.doneStatus),
    // Lists from stored settings or the panel: short strings, at most MAX_LIST of them.
    protectedStatuses: Array.isArray(v.protectedStatuses)
      ? v.protectedStatuses.slice(0, MAX_LIST).filter((s): s is string => typeof s === 'string' && s.length <= MAX_TEXT)
      : [...defaults.protectedStatuses],
    ...(Array.isArray(v.onlyWorkspaces) ? { onlyWorkspaces: v.onlyWorkspaces.slice(0, MAX_LIST).filter((s): s is string => typeof s === 'string' && s.length <= MAX_TEXT) } : {})
  }
}
