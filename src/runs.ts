// The tree: who started whom. Orca's parentPaneKey (read in model.ts) comes first; for a worker
// without one, the coordinator of the orchestration run that dispatched it is its parent. Pure.
import type { Card, RunInfo } from './protocol'
import { clip } from './model'

export interface RunRow {
  id: string
  objective: string
  /** The coordinator's terminal handle when the run was bound (it can change after a restart). */
  coordinator: string | null
}

export interface WorkerRow {
  runId: string
  terminal: string
}

/** One host's orchestration data, newest first. */
export interface Orchestration {
  runs: RunRow[]
  workers: WorkerRow[]
}

type Json = Record<string, unknown>
const obj = (value: unknown): Json | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null)
const str = (value: unknown): string => (typeof value === 'string' ? value : '')

/** `orca orchestration run-list --full`. */
export function parseRuns(result: unknown): RunRow[] {
  const list = obj(result)?.runs
  if (!Array.isArray(list)) return []
  return list
    .map(obj)
    .filter((r): r is Json => !!r && !!str(r.id))
    .map((r) => ({ id: str(r.id), objective: str(r.objective), coordinator: str(r.coordinator_handle) || null }))
}

/** `orca orchestration worker-list --full`: the terminal each dispatch ran in. */
export function parseWorkers(result: unknown): WorkerRow[] {
  const list = obj(result)?.workers
  if (!Array.isArray(list)) return []
  return list
    .map(obj)
    .filter((w): w is Json => !!w)
    .map((w) => ({ runId: str(w.runId), terminal: str(w.agentTerminalHandle) || str(w.terminal) }))
    .filter((w) => w.runId && w.terminal)
}

/**
 * Fills parentKey (fallback only), runKey and subagents for one host's cards, and lists the runs
 * they belong to. `terminals` maps card key -> terminal handle. Returns new card objects.
 */
export function linkHost(
  hostKey: string,
  input: readonly Card[],
  terminals: Record<string, string>,
  orchestration: Orchestration | null
): { cards: Card[]; runs: RunInfo[] } {
  const cards = input.map((c) => ({ ...c }))
  const byKey = new Map(cards.map((c) => [c.key, c]))
  const byHandle = new Map<string, Card>()
  for (const [key, handle] of Object.entries(terminals)) {
    const card = byKey.get(key)
    if (card) byHandle.set(handle, card)
  }
  const runs = new Map((orchestration?.runs ?? []).map((r) => [r.id, r]))
  const runKey = (id: string) => `${hostKey}|${id}`

  if (orchestration) {
    // Newest dispatch first: a terminal reused by several tasks belongs to its latest run.
    for (const worker of orchestration.workers) {
      const card = byHandle.get(worker.terminal)
      const run = runs.get(worker.runId)
      if (!card || !run) continue
      card.runKey ??= runKey(run.id)
      const coordinator = run.coordinator ? byHandle.get(run.coordinator) : undefined
      if (!card.parentKey && coordinator && coordinator !== card) card.parentKey = coordinator.key
    }
  }

  // A loop would hide its agents from the tree: cut the link that closes it.
  for (const card of cards) {
    const seen = new Set([card.key])
    let up = card.parentKey ? byKey.get(card.parentKey) : undefined
    while (up) {
      if (seen.has(up.key)) {
        card.parentKey = null
        break
      }
      seen.add(up.key)
      up = up.parentKey ? byKey.get(up.parentKey) : undefined
    }
  }

  const children = new Map<string, Card[]>()
  for (const card of cards) {
    if (!card.parentKey) continue
    const list = children.get(card.parentKey) ?? []
    list.push(card)
    children.set(card.parentKey, list)
  }
  for (const card of cards) card.subagents = children.get(card.key)?.length ?? 0

  // A coordinator belongs to the run its newest worker is in; without workers on the board, to the
  // newest run it was bound to.
  for (const card of cards) {
    if (card.runKey) continue
    const kids = (children.get(card.key) ?? []).filter((k) => k.runKey).sort((a, b) => b.lastActiveAt - a.lastActiveAt)
    if (kids[0]) {
      card.runKey = kids[0].runKey
      continue
    }
    const handle = terminals[card.key]
    const bound = handle ? orchestration?.runs.find((r) => r.coordinator === handle) : undefined
    if (bound) card.runKey = runKey(bound.id)
  }

  const used = new Set(cards.map((c) => c.runKey).filter((k): k is string => !!k))
  const infos: RunInfo[] = []
  for (const run of orchestration?.runs ?? []) {
    const key = runKey(run.id)
    if (used.has(key)) infos.push({ key, hostKey, title: clip(run.objective || run.id, 140) })
  }
  return { cards, runs: infos }
}
