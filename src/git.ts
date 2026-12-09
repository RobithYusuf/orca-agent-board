// The git preview under a card, read the way Commits Mini reads it: uncommitted changes as Source
// Control lists them, the commits of HEAD with their graph, a commit's files, a file's diff.
// Reads: only status, diff, log and diff-tree run, never through a shell, with
// GIT_OPTIONAL_LOCKS=0 (status never rewrites the index), fsmonitor off, literal paths after
// `--`, no external diff or textconv programs, and the filter drivers a repository's own config
// defines (clean, smudge, process) switched off, so it cannot make a read, or staging, run something. Paired servers are out of reach: Orca gives no git state for them.
import { execFile } from 'node:child_process'
import { constants, existsSync } from 'node:fs'
import { lstat, open, readlink, realpath, stat } from 'node:fs/promises'
import type { GitArea, GitBranch, GitBranches, GitWorktree, GitCommit, GitCommitDetail, GitCommitRef, GitDetail, GitDiff, GitDiffSource, GitFileChange, GitStatus, GitSummary, GitWorkingChange } from './protocol'
import { childEnv } from './child-env'

/** Runs one read-only git command in `cwd`; rejects with git's message when it fails. */
export type GitRunner = (cwd: string, args: string[], maxBuffer?: number) => Promise<string>

/** Reads files on this Mac, for untracked files: git has no diff for them. */
export interface GitFiles {
  /** Lines in a regular text file; null when binary, large, a link, not a file or outside `root`. */
  countLines: (path: string, budget: { bytes: number }, root?: string) => Promise<number | null>
  /** An untracked file shown all added, as Commits Mini does; refused when it is not really inside `root`. */
  untrackedDiff: (full: string, path: string, root?: string) => Promise<GitDiff>
}

export const COMMIT_PAGE = 30
export const MAX_COMMITS = 500
export const MAX_CHANGES = 1000
const MAX_FILES = 500
/** Keeps a huge diff from flooding the card; the rest is summarized. */
export const MAX_DIFF_BYTES = 200_000
const MAX_COUNT_BYTES = 1024 * 1024
const COUNT_BUDGET_BYTES = 16 * 1024 * 1024

const READ_ONLY = new Set(['status', 'diff', 'log', 'diff-tree', 'for-each-ref', 'worktree'])
/** `--output` writes a file; external diff and textconv drivers run programs. */
const REFUSED_FLAG = /^(--output|--ext-diff|--textconv|--exec|-o$|--no-index)/

export function assertGitRead(args: readonly string[]): void {
  const [subcommand, ...rest] = args
  if (!subcommand || !READ_ONLY.has(subcommand)) throw new Error(`Agent Board does not run "git ${subcommand ?? ''}"`)
  // `git worktree` also adds, moves and removes them: only its list is read.
  if (subcommand === 'worktree' && rest[0] !== 'list') throw new Error(`Agent Board does not run "git worktree ${rest[0] ?? ''}"`)
  // Only flags before `--` can change what git does; paths after it are plain paths.
  for (const arg of rest) {
    if (arg === '--') break
    if (REFUSED_FLAG.test(arg)) throw new Error(`Agent Board does not run git with ${arg}`)
  }
}

/**
 * Variables that would point git at another repository or index, add config, or name a program to
 * run. Orca's own environment may carry them (started from a hook, a shell inside a repository):
 * the card's workspace decides where git works, nothing else.
 */
const UNSAFE_ENV = /^GIT_/

export function gitEnv(base: Record<string, string | undefined>, path: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {}
  // Every GIT_* variable goes (another repository, config, exec path, ssh or askpass programs),
  // and childEnv drops the loader variables that would put code into git.
  for (const [name, value] of Object.entries(childEnv(base))) if (!UNSAFE_ENV.test(name)) env[name] = value
  return { ...env, PATH: path, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', GIT_LITERAL_PATHSPECS: '1', LC_ALL: 'C' }
}

export function createGitRunner(): GitRunner {
  return gitRunner(assertGitRead, false)
}

/** Runs only the staging commands below: the one place Agent Board writes, and only to the index. */
export function createGitIndexRunner(): GitRunner {
  return gitRunner(assertIndexCommand, true)
}

/** Git LFS's own commands, as `git lfs install --local` writes them into a repository's config. */
const LFS_COMMANDS: Record<string, string> = { clean: 'git-lfs clean -- %f', smudge: 'git-lfs smudge -- %f', process: 'git-lfs filter-process' }
/**
 * Config the repository cannot write: ~/.gitconfig, the system one, and the one built into git
 * itself (Apple's git reads its own gitconfig, with credential.helper=osxkeychain, as "unknown").
 * A repository's config and the files it includes show as local or worktree; the board passes no
 * --file and keeps no GIT_CONFIG* variable, so nothing else can be "unknown".
 */
const OWN_SCOPES = new Set(['global', 'system', 'unknown'])

/**
 * `-c` flags that switch off the filter drivers a repository brings with it. A driver's clean,
 * smudge and process commands are programs, run by `git status`, `git diff` and `git add` on any
 * file whose attributes name it, and --no-ext-diff / --no-textconv do not stop them. A driver set
 * in the person's own global or system config runs as their own git would run it (Git LFS keeps
 * working); one set in the repository's config (or anywhere else) is switched off, unless it is
 * exactly Git LFS. Empty commands and `required=false` make git read the file as it is.
 *
 * Git LFS itself reads the repository's config and runs what it names there: `lfs.extension.*`
 * programs on every clean and smudge, custom transfer agents, and the ssh, askpass, proxy and
 * credential programs it uses to download. When the repository's own config sets any of them
 * (an `lfs.*` key beyond LFS_DATA_KEY, `core.sshcommand`, `core.askpass`, `core.gitproxy`,
 * `credential.*`), Git LFS is switched off too. A committed `.lfsconfig` is safe: Git LFS ignores
 * those keys there.
 * `configOut` is `git config -z --show-scope --get-regexp` with CONFIG_PATTERN.
 */
/**
 * `lfs.*` keys that only hold data, which Git LFS itself writes into a repository's config (a
 * private repository gets `lfs.<url>.access=basic` after signing in; a custom server `lfs.url`).
 * Any other `lfs.*` key (extension, customtransfer, standalonetransferagent, one not known here)
 * switches Git LFS off. Matched against the key in lower case.
 */
const LFS_DATA_KEY =
  /^lfs\.(repositoryformatversion|url|locksverify|setlockablereadonly|lockignoredfiles|fetchinclude|fetchexclude|fetchrecent[a-z]*|pruneoffsetdays|pruneremotetocheck|allowincompletepush|concurrenttransfers|activitytimeout|dialtimeout|tlstimeout|keepalive|batch|skipdownloaderrors|cachecredentials|basictransfersonly|tustransfers|transfer\.[a-z]+)$|^lfs\..+\.(access|locksverify|contenttype)$/

export const CONFIG_PATTERN = '^(filter|lfs|credential)\\.|^core\\.(sshcommand|askpass|gitproxy)$'

export function filterOverrides(configOut: string): string[] {
  const parts = configOut.split('\0')
  const unsafe = new Set<string>()
  let lfsDefined = false
  let lfsConfigured = false
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const scope = parts[i] ?? ''
    const entry = parts[i + 1] ?? ''
    const cut = entry.indexOf('\n')
    // Git prints section and variable names in lower case and a filter's own name as it is written:
    // the name keeps its case (`filter.Evil.clean` is not `filter.evil.clean`).
    const key = cut === -1 ? entry : entry.slice(0, cut)
    const lower = key.toLowerCase()
    const value = cut === -1 ? '' : entry.slice(cut + 1)
    if (key.startsWith('filter.lfs.')) lfsDefined = true
    if (OWN_SCOPES.has(scope)) continue
    if ((lower.startsWith('lfs.') && !LFS_DATA_KEY.test(lower)) || lower.startsWith('credential.') || /^core\.(sshcommand|askpass|gitproxy)$/.test(lower)) {
      lfsConfigured = true
      continue
    }
    const match = /^filter\.(.+)\.([^.]+)$/.exec(key)
    if (!match) continue
    const [, name, command] = match as unknown as [string, string, string]
    if (!(command in LFS_COMMANDS)) continue
    if (name === 'lfs' && value === LFS_COMMANDS[command]) continue
    unsafe.add(name)
  }
  if (lfsDefined && lfsConfigured) unsafe.add('lfs')
  const flags: string[] = []
  for (const name of unsafe) {
    // `-c key=value` splits at the first "=": such a name could not be switched off reliably.
    if (name.includes('=')) throw new Error('A git filter in this repository has an unusual name; Agent Board does not run git here')
    for (const command of Object.keys(LFS_COMMANDS)) flags.push('-c', `filter.${name}.${command}=`)
    flags.push('-c', `filter.${name}.required=false`)
  }
  return flags
}

/** The folders git is installed in. Only these: a `git` placed anywhere in an inherited PATH is never run. */
const GIT_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']
/** What git itself finds programs in (git-lfs): the same folders and the system's own, nothing inherited. */
export const GIT_PATH = [...GIT_DIRS, '/bin'].join(':')

/** The git program, as a full path; null when none of the install folders holds one. */
export function findGit(exists: (path: string) => boolean = existsSync): string | null {
  return GIT_DIRS.map((dir) => `${dir}/git`).find((path) => exists(path)) ?? null
}

/** Set on every command, whatever the repository's config says. */
const FIXED_CONFIG = [
  ['core.quotepath', 'off'],
  ['color.ui', 'never'],
  ['core.fsmonitor', 'false'],
  ['log.showSignature', 'false'],
  ['diff.submodule', 'short'],
  ['status.submoduleSummary', 'false'],
  ['submodule.recurse', 'false']
].flatMap(([key, value]) => ['-c', `${key}=${value}`])

export const LFS_REFUSED = "Agent Board does not stage in this repository: its own Git LFS settings could run a program. Stage it yourself once you trust the repository's config."

function runGit(git: string, cwd: string, args: string[], maxBuffer: number, env: Record<string, string | undefined>): Promise<{ ok: boolean; code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(git, args, { cwd, timeout: 15000, maxBuffer, env, windowsHide: true }, (error, stdout, stderr) => {
      const code = error ? ((error as { code?: unknown }).code as number | null) ?? null : 0
      resolve({ ok: !error, code: typeof code === 'number' ? code : null, out: String(stdout), err: String(stderr || error?.message || '') })
    })
  })
}

/**
 * The folder holding `.git` (a folder, or a file in a linked worktree), from `cwd` upwards: the
 * working tree as git finds it, before any config. Null when there is none.
 */
export async function workTreeOf(cwd: string, exists: (path: string) => Promise<boolean> = entryExists): Promise<string | null> {
  if (!cwd.startsWith('/')) return null
  let dir = cwd.replace(/\/+$/, '') || '/'
  for (;;) {
    if (await exists(`${dir === '/' ? '' : dir}/.git`)) return dir
    if (dir === '/') return null
    dir = dir.slice(0, dir.lastIndexOf('/')) || '/'
  }
}

async function entryExists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch {
    return false
  }
}

function gitRunner(check: (args: readonly string[]) => void, writes: boolean): GitRunner {
  return async (cwd, args, maxBuffer = 8 * 1024 * 1024) => {
    check(args)
    const git = findGit()
    if (!git) throw new Error('git not found')
    // A repository's config can move its working tree anywhere (core.worktree): git reads, and
    // staging adds, only the folder the card's workspace really is.
    const top = await workTreeOf(cwd)
    if (!top) throw new Error('not a git repository')
    const env = gitEnv(process.env, GIT_PATH)
    // The filter drivers defined right now and where, read just before the command. Reading config
    // runs nothing; exit 1 means none is defined.
    const config = await runGit(git, cwd, [`--work-tree=${top}`, 'config', '-z', '--show-scope', '--get-regexp', CONFIG_PATTERN], 1024 * 1024, env)
    if (!config.ok && config.code !== 1) throw new Error(config.err.trim().split('\n')[0] || 'git config failed')
    const filters = filterOverrides(config.ok ? config.out : '')
    // With Git LFS switched off, `git add` would put a large file itself in the index, not its LFS
    // pointer: the board does not stage in such a repository.
    if (writes && filters.includes('filter.lfs.clean=')) throw new Error(LFS_REFUSED)
    // log.showSignature would run gpg on every commit listed and put its output between them.
    // A submodule's dirt is found by running git inside it, with that submodule's own config (its own
    // filters): status and diff leave it out, and still show a submodule moved to another commit.
    const command = args[0] === 'status' || args[0] === 'diff' ? [args[0], '--ignore-submodules=dirty', ...args.slice(1)] : args
    // diff.submodule=diff would run git inside a submodule, which obeys that submodule's own
    // diff.external (--no-ext-diff does not reach it): submodules are shown as commit ids only.
    const full = [...FIXED_CONFIG, ...filters, `--work-tree=${top}`, ...command]
    const answer = await runGit(git, cwd, full, maxBuffer, env)
    if (answer.ok) return answer.out
    throw new Error(answer.err.trim().split('\n')[0] || 'git failed')
  }
}

/**
 * Is the folder holding `full` really inside `root`? Git lists only files of the workspace, but a
 * folder swapped for a link between that listing and the read must not lead out of it.
 */
async function inside(root: string | undefined, full: string): Promise<boolean> {
  if (!root) return true
  try {
    const [base, dir] = await Promise.all([realpath(root), realpath(full.slice(0, full.lastIndexOf('/')) || '/')])
    return dir === base || dir.startsWith(base.endsWith('/') ? base : `${base}/`)
  } catch {
    return false
  }
}

/**
 * Reads a file of the workspace through one descriptor: opened without following a link, then
 * checked to be the very file that sits at that path inside `root`. So a file or a folder swapped
 * for a link after it was listed and checked never leads the read out of the workspace. Null for
 * anything that is not a plain file, or is larger than `maxBytes`.
 */
async function readInside(root: string | undefined, full: string, maxBytes: number): Promise<Uint8Array | null> {
  // O_NONBLOCK: a path swapped for a pipe must not hold the read forever.
  const handle = await open(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)).catch(() => {
    // A link where a file was listed, or a file gone since: either way there is nothing of the workspace to read.
    throw new Error('not a file of this workspace')
  })
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > maxBytes) return null
    if (root) {
      const [base, real] = await Promise.all([realpath(root), realpath(full)])
      const named = await stat(real)
      const within = real.startsWith(base.endsWith('/') ? base : `${base}/`)
      if (!within || named.ino !== info.ino || named.dev !== info.dev) throw new Error('not a file of this workspace')
    }
    return await handle.readFile()
  } finally {
    await handle.close().catch(() => undefined)
  }
}

export function createGitFiles(): GitFiles {
  return {
    async countLines(full, budget, root) {
      try {
        if (!(await inside(root, full))) return null
        const info = await lstat(full)
        if (!info.isFile() || info.size > MAX_COUNT_BYTES || info.size > budget.bytes) return null
        budget.bytes -= info.size
        const bytes = await readInside(root, full, MAX_COUNT_BYTES)
        if (!bytes || bytes.includes(0)) return null
        const text = new TextDecoder().decode(bytes)
        if (!text) return 0
        return text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
      } catch {
        return null
      }
    },
    async untrackedDiff(full, path, root) {
      if (!(await inside(root, full))) throw new Error('not a file of this workspace')
      const info = await lstat(full)
      const header = `diff --git a/${path} b/${path}\nnew file mode ${info.isSymbolicLink() ? '120000' : '100644'}\n`
      // A link is shown as git shows it: the path it points to, never the file behind it.
      if (info.isSymbolicLink()) return truncateDiff(`${header}@@ -0,0 +1 @@\n+${await readlink(full)}`)
      if (!info.isFile()) return truncateDiff(header)
      // A file too large to show is not read at all.
      if (info.size > MAX_DIFF_BYTES * 4) return { ...truncateDiff(header), truncated: true, totalLines: 0 }
      const bytes = await readInside(root, full, MAX_DIFF_BYTES * 4)
      if (!bytes) return { ...truncateDiff(header), truncated: true, totalLines: 0 }
      if (bytes.includes(0)) return truncateDiff(`${header}Binary files /dev/null and b/${path} differ`)
      const text = new TextDecoder().decode(bytes)
      const lines = text.split('\n')
      if (text.endsWith('\n')) lines.pop()
      if (lines.length === 0) return truncateDiff(header)
      return truncateDiff(`${header}@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join('\n')}`)
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Checks on what the panel sends.

export function isSha(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{7,64}$/.test(value)
}

/** A full branch name, local or remote: never an option, a range or a revision expression. */
export function isBranchRef(value: unknown): value is string {
  return typeof value === 'string' && value.length < 1024 && /^refs\/(heads|remotes)\/[^\s~^:?*[\\]+$/.test(value) && !value.includes('..') && !value.endsWith('.lock')
}

/** A path inside the repository as git prints it: relative, no `..`, no option-looking start. */
export function isRepoPath(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 4096 || value.includes('\0')) return false
  if (value.startsWith('/') || value.startsWith('-') || /^[A-Za-z]:/.test(value)) return false
  return !value.split(/[\\/]/).includes('..')
}

// ---------------------------------------------------------------------------------------------
// Status: the branch, and changes as Source Control lists them.

interface BranchInfo {
  oid: string | null
  head: string | null
  upstream: string | null
  ahead: number
  behind: number
}

const STATUSES = new Set<GitStatus>(['A', 'M', 'D', 'R', 'C', 'T', 'U', 'X'])

/**
 * Parses `git status --porcelain=v2 -z --branch`. A file staged and then edited again shows
 * twice, once per area, as Source Control lists it.
 */
export function parseStatus(out: string): { branch: BranchInfo; changes: GitWorkingChange[] } {
  const tokens = out.split('\0')
  const branch: BranchInfo = { oid: null, head: null, upstream: null, ahead: 0, behind: 0 }
  const changes: GitWorkingChange[] = []
  const letter = (c: string): GitStatus => (STATUSES.has(c as GitStatus) ? (c as GitStatus) : 'M')
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (!token) continue
    const kind = token[0]
    if (token.startsWith('# branch.oid ')) {
      const oid = token.slice(13)
      branch.oid = oid === '(initial)' ? null : oid
    } else if (token.startsWith('# branch.head ')) {
      const head = token.slice(14)
      branch.head = head === '(detached)' ? null : head
    } else if (token.startsWith('# branch.upstream ')) {
      branch.upstream = token.slice(18)
    } else if (token.startsWith('# branch.ab ')) {
      const m = /^\+(\d+) -(\d+)$/.exec(token.slice(12))
      if (m) {
        branch.ahead = Number(m[1])
        branch.behind = Number(m[2])
      }
    } else if (kind === '?') {
      changes.push({ area: 'untracked', status: 'U', path: token.slice(2) })
    } else if (kind === '1' || kind === '2') {
      const fields = token.split(' ')
      const xy = fields[1] ?? '..'
      // Type 1 has 8 fields before the path, type 2 one more (the rename score); a path may hold spaces.
      const path = fields.slice(kind === '1' ? 8 : 9).join(' ')
      const oldPath = kind === '2' ? tokens[++i] : undefined
      if (xy[0] !== '.') changes.push({ area: 'staged', status: letter(xy[0]), path, ...(oldPath && /[RC]/.test(xy[0]) ? { oldPath } : {}) })
      if (xy[1] !== '.') changes.push({ area: 'unstaged', status: letter(xy[1]), path, ...(oldPath && /[RC]/.test(xy[1]) ? { oldPath } : {}) })
    } else if (kind === 'u') {
      const path = token.split(' ').slice(10).join(' ')
      changes.push({ area: 'unstaged', status: 'X', path, conflict: true })
    }
  }
  return { branch, changes }
}

const STATUS_ARGS = ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all']

function summaryOf(branch: BranchInfo, changes: readonly GitWorkingChange[]): GitSummary {
  return {
    branch: branch.head,
    head: branch.oid,
    upstream: branch.upstream,
    ahead: branch.ahead,
    behind: branch.behind,
    files: new Set(changes.map((c) => c.path)).size
  }
}

/** The chip's numbers; null when the folder is not a git repository. */
export async function readSummary(run: GitRunner, cwd: string): Promise<GitSummary | null> {
  try {
    const { branch, changes } = parseStatus(await run(cwd, STATUS_ARGS, 32 * 1024 * 1024))
    return summaryOf(branch, changes)
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------------------------
// Commits.

const US = '\x1f'
const RS = '\x1e'
export const LOG_FORMAT = '--format=%H%x1f%h%x1f%s%x1f%ct%x1f%an%x1f%P%x1f%D%x1e'

/**
 * Parses `%D` with `--decorate=full`: `HEAD -> refs/heads/main, refs/remotes/origin/main,
 * tag: refs/tags/v1`. Symbolic remote HEADs and the stash are left out.
 */
export function parseDecorations(text: string): GitCommitRef[] {
  const refs: GitCommitRef[] = []
  for (const raw of text.split(', ')) {
    let part = raw.trim()
    if (!part) continue
    let head = false
    if (part === 'HEAD') {
      refs.push({ name: 'HEAD', kind: 'head' })
      continue
    }
    if (part.startsWith('HEAD -> ')) {
      head = true
      part = part.slice('HEAD -> '.length)
    }
    if (part.startsWith('tag: ')) refs.push({ name: part.slice('tag: '.length).replace(/^refs\/tags\//, ''), kind: 'tag' })
    else if (part.startsWith('refs/remotes/')) {
      if (!part.endsWith('/HEAD')) refs.push({ name: part.slice('refs/remotes/'.length), kind: 'remote' })
    } else if (part.startsWith('refs/heads/')) refs.push({ name: part.slice('refs/heads/'.length), kind: head ? 'head' : 'branch' })
    else if (part !== 'refs/stash') refs.push({ name: part, kind: head ? 'head' : 'branch' })
  }
  return refs
}

export function parseLog(out: string): GitCommit[] {
  const commits: GitCommit[] = []
  for (const record of out.split(RS)) {
    const line = record.replace(/^\n+/, '')
    if (!line) continue
    const [sha, short, subject, seconds, author, parents, decorations] = line.split(US)
    if (!isSha(sha)) continue
    commits.push({
      sha,
      short: short || sha.slice(0, 7),
      subject: subject ?? '',
      at: Number(seconds) * 1000,
      author: author ?? '',
      parents: (parents ?? '').trim().split(' ').filter(isSha),
      refs: parseDecorations(decorations ?? '')
    })
  }
  return commits
}

/** Parses `--name-status -z`: `M\0path\0`, and `R100\0old\0new\0` for renames and copies. */
export function parseNameStatus(out: string): GitFileChange[] {
  const tokens = out.split('\0')
  const files: GitFileChange[] = []
  let i = 0
  while (i < tokens.length) {
    const token = tokens[i++]
    if (!token) continue
    const letter = token[0] as GitStatus
    if (!STATUSES.has(letter)) continue
    if (letter === 'R' || letter === 'C') {
      const oldPath = tokens[i++]
      const path = tokens[i++]
      if (oldPath && path) files.push({ status: letter, path, oldPath })
    } else {
      const path = tokens[i++]
      if (path) files.push({ status: letter, path })
    }
  }
  return files
}

/**
 * Parses `--numstat -z`: `added\tremoved\tpath\0`, or `added\tremoved\t\0old\0new\0` for a
 * rename; `-\t-` for a binary file. Keyed by the (new) path.
 */
export function parseNumstat(out: string): Map<string, { added: number | null; removed: number | null }> {
  const counts = new Map<string, { added: number | null; removed: number | null }>()
  const tokens = out.split('\0')
  let i = 0
  while (i < tokens.length) {
    const token = tokens[i++]
    if (!token) continue
    // The path is everything after the second tab: it may itself hold tabs or line breaks.
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(token)
    if (!match) continue
    let path = match[3]
    if (path === '') {
      i++ // the old path of a rename
      path = tokens[i++] ?? ''
    }
    if (!path) continue
    counts.set(path, { added: match[1] === '-' ? null : Number(match[1]), removed: match[2] === '-' ? null : Number(match[2]) })
  }
  return counts
}

/**
 * Changes and the first `limit` commits of HEAD, newest first, children before parents. With
 * `ref` (a branch, or a detached worktree's commit) the commits are that one's: only read, nothing
 * is checked out.
 */
export async function readDetail(run: GitRunner, files: GitFiles, cwd: string, limit = COMMIT_PAGE, ref?: string, path?: string): Promise<GitDetail> {
  if (ref !== undefined && !isBranchRef(ref) && !isSha(ref)) throw new Error('not a branch')
  // One file's history, through its renames: a path inside the repository, read literally.
  if (path !== undefined && !isRepoPath(path)) throw new Error('not a file path')
  const target = ref ?? 'HEAD'
  const big = 32 * 1024 * 1024
  const plain = ['--no-color', '--no-ext-diff', '--no-textconv', '--numstat', '-z']
  const count = Number.isFinite(limit) ? Math.max(1, Math.min(MAX_COMMITS, Math.floor(limit))) : COMMIT_PAGE
  const [status, unstaged, staged] = await Promise.all([
    run(cwd, STATUS_ARGS, big),
    run(cwd, ['diff', ...plain], big).catch(() => ''),
    run(cwd, ['diff', '--cached', '-M', ...plain], big).catch(() => '')
  ])
  const { branch, changes: all } = parseStatus(status)
  // Before the first commit there is no history to read.
  const follow = path === undefined ? [] : ['--follow']
  const log = branch.oid || ref ? await run(cwd, ['log', '--topo-order', '--decorate=full', LOG_FORMAT, ...follow, '-n', String(count + 1), target, '--', ...(path === undefined ? [] : [path])]) : ''
  const found = parseLog(log)
  const changes = all.slice(0, MAX_CHANGES)
  const counts = { staged: parseNumstat(staged), unstaged: parseNumstat(unstaged) }
  // New files are read to count their lines; a folder of large ones must not stall the preview.
  const budget = { bytes: COUNT_BUDGET_BYTES }
  for (const file of changes) {
    if (file.area === 'untracked') {
      const lines = await files.countLines(joinPath(cwd, file.path), budget, cwd)
      file.added = lines
      file.removed = lines === null ? null : 0
    } else if (!file.conflict) Object.assign(file, counts[file.area].get(file.path))
  }
  return {
    summary: summaryOf(branch, all),
    changes,
    changesTruncated: all.length > MAX_CHANGES,
    commits: await markUnpushed(run, cwd, target, found.slice(0, count)),
    hasMore: found.length > count
  }
}

const MAX_UNPUSHED = 1000

/**
 * Marks the commits on no remote branch: those `git log <target> --not --remotes` finds. A
 * repository without remote branches has nothing to push to: none is marked. Read only.
 */
export async function markUnpushed(run: GitRunner, cwd: string, target: string, commits: GitCommit[]): Promise<GitCommit[]> {
  if (commits.length === 0) return commits
  try {
    const remotes = await run(cwd, ['for-each-ref', '--count=1', '--format=%(refname)', 'refs/remotes'], 64 * 1024)
    if (!remotes.trim()) return commits
    const out = await run(cwd, ['log', '--format=%H', `-n${MAX_UNPUSHED}`, target, '--not', '--remotes', '--'], 1024 * 1024)
    const local = new Set(out.split('\n').filter(Boolean))
    if (local.size === 0) return commits
    return commits.map((commit) => (local.has(commit.sha) ? { ...commit, unpushed: true as const } : commit))
  } catch {
    return commits
  }
}

// ---------------------------------------------------------------------------------------------
// Branches and worktrees, as Commits Mini lists them: read only, nothing is checked out.

const MAX_BRANCHES = 300
const REF_FIELDS = ['%(refname)', '%(refname:short)', '%(HEAD)', '%(symref)', '%(upstream:short)', '%(upstream:track,nobracket)', '%(committerdate:unix)', '%(contents:subject)']
/** Where a branch is checked out: git 2.23 and later. */
const WORKTREE_FIELD = '%(worktreepath)'

const samePath = (a: string, b: string) => a.replace(/[\\/]+$/, '') === b.replace(/[\\/]+$/, '')

/** Parses `for-each-ref` lines of REF_FIELDS (and the worktree path). `top` is the card's worktree. */
export function parseRefs(out: string, top = ''): GitBranch[] {
  const branches: GitBranch[] = []
  for (const line of out.split('\n')) {
    if (!line) continue
    const [ref, name, head, symref, upstream, track, unix, subject, worktree] = line.split(US)
    if (!ref || symref) continue // origin/HEAD and other symbolic refs
    const remote = ref.startsWith('refs/remotes/')
    if (!remote && !ref.startsWith('refs/heads/')) continue
    const branch: GitBranch = { ref, name: name || ref, remote, current: head === '*' }
    if (upstream) {
      branch.upstream = upstream
      if (track === 'gone') branch.gone = true
      const ahead = Number(/ahead (\d+)/.exec(track ?? '')?.[1] ?? 0)
      const behind = Number(/behind (\d+)/.exec(track ?? '')?.[1] ?? 0)
      if (ahead) branch.ahead = ahead
      if (behind) branch.behind = behind
    }
    const seconds = Number(unix)
    if (unix && Number.isFinite(seconds)) branch.at = seconds * 1000
    if (subject) branch.subject = subject
    if (worktree && !samePath(worktree, top)) branch.worktree = worktree
    branches.push(branch)
  }
  return branches
}

/** Parses `git worktree list --porcelain`: blocks of `key value` lines, a blank line between. */
export function parseWorktrees(out: string, top: string): GitWorktree[] {
  const trees: GitWorktree[] = []
  for (const block of out.split(/\n\s*\n/)) {
    let tree: GitWorktree | null = null
    for (const line of block.split('\n')) {
      const space = line.indexOf(' ')
      const key = space < 0 ? line : line.slice(0, space)
      const value = space < 0 ? '' : line.slice(space + 1)
      if (key === 'worktree') tree = { path: value, branch: null, head: null, current: samePath(value, top), bare: false, locked: false, prunable: false }
      else if (!tree) continue
      else if (key === 'HEAD') tree.head = isSha(value) ? value : null
      else if (key === 'branch') tree.branch = isBranchRef(value) ? value : null
      else if (key === 'bare') tree.bare = true
      else if (key === 'locked') tree.locked = true
      else if (key === 'prunable') tree.prunable = true
    }
    if (tree?.path) trees.push(tree)
  }
  return trees
}

/** The repository's branches, newest first, and its working trees. */
export async function readBranches(run: GitRunner, cwd: string): Promise<GitBranches> {
  const args = (fields: string[]) => ['for-each-ref', '--sort=-committerdate', `--count=${MAX_BRANCHES + 1}`, `--format=${fields.join('%1f')}`, 'refs/heads', 'refs/remotes']
  const big = 8 * 1024 * 1024
  const [refs, trees] = await Promise.all([
    // An older git without the worktree field: the rest still tells a lot.
    run(cwd, args([...REF_FIELDS, WORKTREE_FIELD]), big).catch(() => run(cwd, args(REF_FIELDS), big)),
    run(cwd, ['worktree', 'list', '--porcelain'], big).catch(() => '')
  ])
  const branches = parseRefs(refs, cwd)
  return { branches: branches.slice(0, MAX_BRANCHES), worktrees: parseWorktrees(trees, cwd).filter((t) => !t.bare), truncated: branches.length > MAX_BRANCHES }
}

export async function readCommit(run: GitRunner, cwd: string, sha: string): Promise<GitCommitDetail> {
  if (!isSha(sha)) throw new Error('not a commit hash')
  const out = await run(cwd, ['log', '-1', '--format=%H%x1f%an%x1f%ct%x1f%P%x1f%B', sha, '--'])
  const [full, author, seconds, parentList, ...messageParts] = out.split(US)
  const message = messageParts.join(US).replace(/\s+$/, '')
  const newline = message.indexOf('\n')
  const subject = newline === -1 ? message : message.slice(0, newline)
  const body = newline === -1 ? '' : message.slice(newline + 1).trim()
  const parents = (parentList ?? '').split(' ').filter(isSha)
  // A merge is shown against its first parent, as most tools do.
  const range = parents.length === 0 ? ['--root', full] : [parents[0], full]
  // No patch is asked for here, but the two flags stay on every diff: no program of the repository's runs.
  const base = ['diff-tree', '-r', '-M', '--no-commit-id', '--no-ext-diff', '--no-textconv', '-z']
  const [names, numbers] = await Promise.all([run(cwd, [...base, '--name-status', ...range]), run(cwd, [...base, '--numstat', ...range])])
  const counts = parseNumstat(numbers)
  const changed = parseNameStatus(names).map((file) => ({ ...file, ...counts.get(file.path) }))
  return {
    sha: full,
    author: author ?? '',
    at: Number(seconds) * 1000,
    subject,
    body,
    files: changed.slice(0, MAX_FILES),
    filesTruncated: changed.length > MAX_FILES
  }
}

// ---------------------------------------------------------------------------------------------
// Diffs.

const encoder = new TextEncoder()
const byteLength = (text: string): number => encoder.encode(text).length

export function truncateDiff(text: string, maxBytes = MAX_DIFF_BYTES): GitDiff {
  const lines = text.replace(/\n$/, '').split('\n')
  if (byteLength(text) <= maxBytes) return { text: lines.join('\n'), truncated: false, shownLines: lines.length, totalLines: lines.length }
  const kept: string[] = []
  let bytes = 0
  for (const line of lines) {
    const size = byteLength(line) + 1
    if (bytes + size > maxBytes) break
    kept.push(line)
    bytes += size
  }
  return { text: kept.join('\n'), truncated: true, shownLines: kept.length, totalLines: lines.length }
}

function joinPath(cwd: string, path: string): string {
  return `${cwd.replace(/\/+$/, '')}/${path}`
}

/** Is `path` (in `area`) an uncommitted change right now? Only those diffs open. */
export async function isChanged(run: GitRunner, cwd: string, path: string, area?: GitArea): Promise<boolean> {
  if (!isRepoPath(path)) return false
  const { changes } = parseStatus(await run(cwd, ['status', '--porcelain=v2', '-z', '--untracked-files=all', '--', path]))
  return changes.some((c) => c.path === path && (!area || c.area === area))
}

export async function readDiff(run: GitRunner, files: GitFiles, cwd: string, source: GitDiffSource): Promise<GitDiff> {
  if (!source || typeof source !== 'object') throw new Error('not a file path')
  const { path, oldPath } = source
  if (!isRepoPath(path) || (oldPath !== undefined && !isRepoPath(oldPath))) throw new Error('not a file path')
  const paths = oldPath && oldPath !== path ? [oldPath, path] : [path]
  const common = ['--no-color', '--no-ext-diff', '--no-textconv', '-M']
  if (source.kind === 'commit') {
    if (!isSha(source.sha)) throw new Error('not a commit hash')
    const parent = (await run(cwd, ['log', '-1', '--format=%P', source.sha, '--'])).trim().split(' ').find(isSha)
    const out = parent
      ? await run(cwd, ['diff', ...common, parent, source.sha, '--', ...paths], 64 * 1024 * 1024)
      : await run(cwd, ['diff-tree', '-p', '--root', '--no-commit-id', ...common, source.sha, '--', ...paths], 64 * 1024 * 1024)
    return truncateDiff(out)
  }
  // An untracked file is read from disk, but only one git lists as untracked: nothing else on the Mac.
  if (source.area === 'untracked') {
    if (!(await isChanged(run, cwd, path, 'untracked'))) throw new Error('not an untracked file')
    return files.untrackedDiff(joinPath(cwd, path), path, cwd)
  }
  const args = ['diff', ...common, ...(source.area === 'staged' ? ['--cached'] : []), '--', ...paths]
  return truncateDiff(await run(cwd, args, 64 * 1024 * 1024))
}

// ---------------------------------------------------------------------------------------------
// Staging, as Commits Mini does it: the only commands that write, and only to the index (what is
// staged). The files in the working tree, HEAD, branches and history are never touched.

/** Each index command in the one shape it may run in; paths come after `--`. */
const INDEX_SHAPES: Record<string, readonly string[]> = {
  add: ['-A'],
  restore: ['--staged'],
  rm: ['--cached', '-r', '-q']
}

export function assertIndexCommand(args: readonly string[]): void {
  const [subcommand, ...rest] = args
  const shape = subcommand ? INDEX_SHAPES[subcommand] : undefined
  const dash = rest.indexOf('--')
  const flags = dash === -1 ? rest : rest.slice(0, dash)
  const paths = dash === -1 ? [] : rest.slice(dash + 1)
  const ok =
    shape !== undefined &&
    flags.length === shape.length &&
    flags.every((flag, i) => flag === shape[i]) &&
    paths.every((p) => p === '.' || isRepoPath(p)) &&
    // Only `add -A` may go without paths (everything); the others always name what they unstage.
    (paths.length > 0 || (subcommand === 'add' && dash === -1))
  if (!ok) throw new Error(`Agent Board does not run "git ${args.join(' ')}"`)
}

async function runIndex(write: GitRunner, cwd: string, args: string[], wait: (ms: number) => Promise<void>): Promise<void> {
  assertIndexCommand(args)
  for (let attempt = 0; ; attempt++) {
    try {
      await write(cwd, args)
      return
    } catch (error) {
      // Another git (Orca's own Source Control, an agent) holds the index for a moment.
      if (attempt < 3 && /index\.lock/.test(String((error as Error)?.message))) {
        await wait(150 * (attempt + 1))
        continue
      }
      throw error
    }
  }
}

const inChunks = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size))

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** Stages files (new, changed or deleted), or everything: `git add -A`. */
export async function stagePaths(write: GitRunner, cwd: string, paths: readonly string[] | 'all', wait = pause): Promise<void> {
  if (paths === 'all') return runIndex(write, cwd, ['add', '-A'], wait)
  if (!paths.every(isRepoPath)) throw new Error('not a file path')
  for (const chunk of inChunks(paths, 200)) await runIndex(write, cwd, ['add', '-A', '--', ...chunk], wait)
}

/**
 * Unstages files, or everything: the index goes back to HEAD for them (`git restore --staged`);
 * in a repository without commits yet, they leave the index (`git rm --cached`). Never the files.
 */
export async function unstagePaths(run: GitRunner, write: GitRunner, cwd: string, paths: readonly string[] | 'all', wait = pause): Promise<void> {
  const list = paths === 'all' ? ['.'] : [...paths]
  if (paths !== 'all' && !list.every(isRepoPath)) throw new Error('not a file path')
  if (list.length === 0) return
  const born = parseStatus(await run(cwd, ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=no'])).branch.oid !== null
  for (const chunk of inChunks(list, 200)) {
    await runIndex(write, cwd, born ? ['restore', '--staged', '--', ...chunk] : ['rm', '--cached', '-r', '-q', '--', ...chunk], wait)
  }
}
