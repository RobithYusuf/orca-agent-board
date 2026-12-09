// Agent Board's worker. Orca keeps it running while the plugin is enabled (it owns a status bar
// item), so it can read the paired servers, which send no events, and run the opt-in sync.
import type { OrcaWorkerApi } from 'orca/worker'
import { cpus } from 'node:os'
import { createBoard, type Board } from './board'
import { createCliRunner, type CliRunner } from './cli'
import { createGitFiles, createGitIndexRunner, createGitRunner } from './git'
import { createMacMemoryReader } from './mac-memory'
import { localLabelFromCpu } from './model'
import { createStar } from './star'
import { createCpuSampler } from './cpu'
import { BEACON_INTERVAL_MS, createBeaconWriter } from './beacon'
import type { BoardConfig } from './protocol'

let runnerForTests: CliRunner | null = null
let current: Board | null = null

/** Tests swap Orca's command line for a fake before mounting the worker. */
export function useCliRunnerForTests(run: CliRunner | null): void {
  runnerForTests = run
}

let beaconTimer: ReturnType<typeof setInterval> | null = null

export default function activate(orca: OrcaWorkerApi): void {
  // This machine's CPU and RAM in use, one log line every few seconds, for the board on a paired Mac.
  const beacon = runnerForTests
    ? null
    : createBeaconWriter({ sample: createCpuSampler(), mac: createMacMemoryReader(), cores: Math.max(1, cpus().length), log: (line) => orca.log(line) })
  if (beacon) {
    void beacon.beat()
    beaconTimer = setInterval(() => void beacon.beat(), BEACON_INTERVAL_MS)
  }
  const board = createBoard({
    run: runnerForTests ?? createCliRunner(),
    store: {
      get: (key) => orca.storage.get(key),
      set: (key, value) => orca.storage.set(key, value as never)
    },
    now: () => Date.now(),
    localLabel: localLabelFromCpu(cpus()[0]?.model),
    post: (snapshot) => orca.panels.post('board.changed', snapshot),
    statusBar: (item) => {
      orca.host.call('statusBar.update', { id: 'summary', icon: 'agent', ...item }).catch(() => undefined)
    },
    log: (message) => orca.log(message),
    notify: (title, body) => {
      orca.host.call('notifications.show', { title, body }).catch((error: unknown) => orca.log(`notification failed: ${(error as Error).message}`))
    },
    ...(runnerForTests ? {} : { macMemory: createMacMemoryReader(), git: createGitRunner(), gitFiles: createGitFiles(), gitIndex: createGitIndexRunner(), star: createStar(), cpu: beacon!.cpu })
  })
  current = board

  orca.events.on('agent.status.changed', () => board.localChanged())

  orca.panels.handle('board.snapshot', (input) => board.snapshotFor(input ?? {}))
  orca.panels.handle('board.open', ({ cardKey }) => board.open(cardKey))
  orca.panels.handle('board.startAgent', ({ cardKey }) => board.startAgent(String(cardKey)))
  orca.panels.handle('board.icon', ({ repoKey }) => board.icon(repoKey))
  orca.panels.handle('board.diff', ({ cardKey, path, staged }) => board.diff(String(cardKey), String(path), staged === true))
  orca.panels.handle('board.git', ({ cardKey, limit, ref, path }) =>
    board.gitDetail(String(cardKey), typeof limit === 'number' ? limit : undefined, typeof ref === 'string' ? ref : undefined, typeof path === 'string' ? path : undefined)
  )
  orca.panels.handle('board.gitBranches', ({ cardKey }) => board.gitBranches(String(cardKey)))
  orca.panels.handle('board.gitCommit', ({ cardKey, sha }) => board.gitCommit(String(cardKey), String(sha)))
  orca.panels.handle('board.gitDiff', ({ cardKey, source }) => board.gitDiff(String(cardKey), source))
  orca.panels.handle('board.gitStage', ({ cardKey, stage, paths, all }) => {
    const list = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : []
    if (all !== true && list.length === 0) return { ok: false as const, message: 'no files to stage' }
    return board.gitStage(String(cardKey), stage === true, all === true ? 'all' : list)
  })
  orca.panels.handle('board.star', () => board.star())
  orca.panels.handle('config.set', ({ config }) => board.setConfig(config as BoardConfig))
  orca.panels.handle('sync.preview', () => board.syncPreview())
  orca.panels.handle('sync.apply', ({ workspaceKeys }) => board.syncApply(workspaceKeys))
  orca.panels.handle('sync.undo', ({ batchId }) => board.syncUndo(batchId))
  orca.panels.handle('sync.log', () => board.syncLog())

  board.start()
}

export function deactivate(): void {
  if (beaconTimer) clearInterval(beaconTimer)
  beaconTimer = null
  current?.stop()
  current = null
}
