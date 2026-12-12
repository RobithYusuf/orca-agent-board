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
import { deleteClaudeMemory, MAX_SEARCH_WORDS, readClaudeFile, readClaudeSetup, saveClaudeMemory, searchClaudeFiles } from './claude-setup'
import { createCpuSampler } from './cpu'
import { BEACON_INTERVAL_MS, createBeaconWriter } from './beacon'
import type { BoardConfig } from './protocol'
import { bounded, stringList, text } from './limits'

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
      orca.host.call('statusBar.update', { id: 'summary', icon: 'blocks', ...item }).catch(() => undefined)
    },
    log: (message) => orca.log(message),
    notify: (title, body) => {
      orca.host.call('notifications.show', { title, body }).catch((error: unknown) => orca.log(`notification failed: ${(error as Error).message}`))
    },
    ...(runnerForTests ? {} : { macMemory: createMacMemoryReader(), git: createGitRunner(), gitFiles: createGitFiles(), gitIndex: createGitIndexRunner(), star: createStar(), cpu: beacon!.cpu, claude: {
        setup: (cwd) => readClaudeSetup(cwd),
        file: (cwd, kind, id) => readClaudeFile(cwd, kind, id),
        saveMemory: (cwd, id, body, modifiedAt) => saveClaudeMemory(cwd, id, body, modifiedAt),
        deleteMemory: (cwd, id) => deleteClaudeMemory(cwd, id),
        search: (cwd, kind, query) => searchClaudeFiles(cwd, kind, query)
      }
    })
  })
  current = board

  orca.events.on('agent.status.changed', () => board.localChanged())
  orca.events.on('workspace.changed', (event) => board.workspaceShown(event?.context?.workspaceId ?? null))

  orca.panels.handle('board.snapshot', bounded((input) => board.snapshotFor(input ?? {})))
  orca.panels.handle('board.open', bounded(({ cardKey }) => board.open(text(cardKey))))
  orca.panels.handle('board.startAgent', bounded(({ cardKey }) => board.startAgent(text(cardKey))))
  orca.panels.handle('board.icon', bounded(({ repoKey }) => board.icon(text(repoKey))))
  orca.panels.handle('board.diff', bounded(({ cardKey, path, staged }) => board.diff(text(cardKey), text(path), staged === true)))
  orca.panels.handle('board.git', bounded(({ cardKey, limit, ref, path }) =>
      board.gitDetail(text(cardKey), typeof limit === 'number' ? limit : undefined, typeof ref === 'string' ? text(ref) : undefined, typeof path === 'string' ? text(path) : undefined)
    )
  )
  orca.panels.handle('board.gitBranches', bounded(({ cardKey }) => board.gitBranches(text(cardKey))))
  orca.panels.handle('board.gitCommit', bounded(({ cardKey, sha }) => board.gitCommit(text(cardKey), text(sha))))
  orca.panels.handle('board.gitDiff', bounded(({ cardKey, source }) => board.gitDiff(text(cardKey), source)))
  orca.panels.handle('board.gitStage', bounded(({ cardKey, stage, paths, all }) => {
      // At most MAX_LIST paths, as the change list itself is capped: more is refused, not cut.
      const list = all === true ? [] : stringList(paths)
      if (list === null) return { ok: false as const, message: 'too many files to stage at once' }
      if (all !== true && list.length === 0) return { ok: false as const, message: 'no files to stage' }
      return board.gitStage(text(cardKey), stage === true, all === true ? 'all' : list)
    })
  )
  orca.panels.handle('board.star', bounded(() => board.star()))
  orca.panels.handle('board.claudeSetup', bounded(({ cardKey }) => board.claudeSetup(text(cardKey))))
  orca.panels.handle('board.claudeFile', bounded(({ cardKey, kind, id }) =>
      kind === 'memory' || kind === 'instructions' ? board.claudeFile(text(cardKey), kind, text(id)) : { ok: false as const, message: 'unknown file kind' }
    )
  )
  orca.panels.handle('board.claudeSearch', bounded(({ cardKey, kind, query }) =>
      (kind === 'memory' || kind === 'instructions') && typeof query === 'string' && query.length <= 40 * MAX_SEARCH_WORDS
        ? board.claudeSearch(text(cardKey), kind, query)
        : { ok: false as const, message: 'bad request' }
    )
  )
  orca.panels.handle('board.claudeMemorySave', bounded(({ cardKey, id, text: body, modifiedAt }) =>
      typeof body === 'string' && typeof modifiedAt === 'number' ? board.claudeMemorySave(text(cardKey), text(id), body, modifiedAt) : { ok: false as const, message: 'bad request' }
    )
  )
  orca.panels.handle('board.claudeMemoryDelete', bounded(({ cardKey, id }) => board.claudeMemoryDelete(text(cardKey), text(id))))
  orca.panels.handle('config.set', bounded(({ config }) => board.setConfig(config as BoardConfig)))
  orca.panels.handle('sync.preview', bounded(() => board.syncPreview()))
  orca.panels.handle('sync.apply', bounded(({ workspaceKeys }) => board.syncApply(stringList(workspaceKeys) ?? [])))
  orca.panels.handle('sync.undo', bounded(({ batchId }) => board.syncUndo(text(batchId))))
  orca.panels.handle('sync.log', bounded(() => board.syncLog()))

  board.start()
}

export function deactivate(): void {
  if (beaconTimer) clearInterval(beaconTimer)
  beaconTimer = null
  current?.stop()
  current = null
}
