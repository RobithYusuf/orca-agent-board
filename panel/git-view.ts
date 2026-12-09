// The git preview under a card, drawn as Commits Mini draws its panel: "STAGED CHANGES" and
// "CHANGES" with Source Control's file rows, then "COMMITS" with the graph; a commit opens its
// message and files, a file opens its diff in place of the lists. Pure: `app.ts` keeps the state
// and turns clicks on `data-action` elements into requests. Classes start with `gx-` so the
// board's own styles never reach in.
import type { GitArea, GitBranch, GitBranches, GitWorktree, GitCommit, GitCommitDetail, GitCommitRef, GitDetail, GitDiff, GitDiffSource, GitFileChange, GitStatus, GitWorkingChange } from '../src/protocol'
import { continuationSvg, graphFit, graphSvg, layoutGraph, LANE_WIDTH, type GraphRow } from './git-graph'

export type CommitDetailState = { status: 'loading' } | { status: 'ready'; detail: GitCommitDetail } | { status: 'error'; message: string }

/** The open preview: one card's at a time. */
export interface GitUi {
  card: string
  workspaceKey: string
  status: 'loading' | 'ready' | 'error'
  message: string | null
  detail: GitDetail | null
  /** Commits asked for; scrolling to the end asks for more. */
  limit: number
  loadingMore: boolean
  expanded: Set<string>
  details: Map<string, CommitDetailState>
  fullMessages: Set<string>
  /** Files in their folders rather than a flat list (the panel's stored preference). */
  tree?: boolean
  /** Commits narrowed to those that changed this file (through its renames). */
  history: string | null
  folded: Set<string>
  /** The file last opened, marked in its list. */
  opened: string | null
  /** A + or − is running; the buttons wait. */
  staging: boolean
  stageError: { action: 'stage' | 'unstage'; message: string } | null
  diff: { source: GitDiffSource; status: 'loading' | 'ready' | 'error'; diff?: GitDiff; message?: string } | null
  tabError: string | null
  /** The branch list behind the branch icon; null while it is closed. */
  branchList: { status: 'loading' | 'ready' | 'error'; value?: GitBranches; message?: string } | null
  /** A branch (or a detached worktree's commit) whose commits are shown instead of HEAD's. Only read. */
  viewRef: { ref: string; name: string } | null
}

export function newGitUi(card: string, workspaceKey: string, limit: number): GitUi {
  return {
    card,
    workspaceKey,
    status: 'loading',
    message: null,
    detail: null,
    limit,
    loadingMore: false,
    expanded: new Set(),
    details: new Map(),
    fullMessages: new Set(),
    history: null,
    folded: new Set(),
    opened: null,
    staging: false,
    stageError: null,
    diff: null,
    tabError: null,
    branchList: null,
    viewRef: null
  }
}

// ---------------------------------------------------------------------------------------------
// Words, as Commits Mini says them.

const EN = {
  commits: 'Commits',
  changes: 'Changes',
  staged: 'Staged Changes',
  noChanges: 'No uncommitted changes',
  changesTruncated: 'Only the first 1000 files are listed.',
  untracked: 'Untracked',
  conflict: 'Conflict',
  area: { staged: 'Staged', unstaged: 'Not staged', untracked: 'Untracked' } as Record<GitArea, string>,
  tracks: (upstream: string) => `Tracks ${upstream}`,
  toPush: (count: number) => `${count} to push`,
  toPull: (count: number) => `${count} to pull`,
  detached: 'Detached HEAD',
  showMore: 'Show more',
  viewAsTree: 'View as tree',
  historyOf: (file: string) => `History of ${file}`,
  allCommits: 'All commits',
  viewAsList: 'View as list',
  unpushed: 'Not pushed yet',
  showLess: 'Show less',
  refresh: 'Refresh',
  close: 'Close',
  stageFile: 'Stage Changes',
  unstageFile: 'Unstage Changes',
  stageAll: 'Stage All Changes',
  unstageAll: 'Unstage All Changes',
  stageFailed: (reason: string) => `Could not stage: ${reason}`,
  unstageFailed: (reason: string) => `Could not unstage: ${reason}`,
  back: 'Back',
  openInOrca: 'Open in an Orca tab',
  wrapOn: 'Long lines wrap to fit; click for one line each',
  wrapOff: 'One line each; click to wrap long lines to fit',
  tabFailed: (reason: string) => `Could not open a tab (${reason}), so the diff is shown here.`,
  loading: 'Loading…',
  error: 'Could not read the repository',
  retry: 'Retry',
  empty: 'No commits yet',
  noFiles: 'No file changes in this commit',
  binary: 'Binary file',
  noDiff: 'No changes to show',
  showFiles: 'Show files',
  hideFiles: 'Hide files',
  filesTruncated: 'Only the first 500 files are listed.',
  firstLines: (count: number) => `Showing the first ${count} lines.`,
  shown: (shown: number, total: number) => `Showing ${shown} of ${total} lines.`,
  renamedFrom: (path: string) => `Renamed from ${path}`,
  copiedFrom: (path: string) => `Copied from ${path}`,
  linesAdded: (count: number) => `${count} added`,
  linesRemoved: (count: number) => `${count} removed`,
  branches: 'Branches and worktrees',
  worktrees: 'Worktrees',
  local: 'Local',
  remote: 'On server',
  here: 'Here',
  viewing: 'Viewing',
  backToHead: "Back to the workspace's branch",
  noBranches: 'No branches',
  branchesTruncated: 'Only the newest 300 branches are listed.',
  detachedAt: (sha: string) => `Detached at ${sha}`,
  checkedOutIn: (path: string) => `Checked out in ${path}`,
  upstreamGone: (upstream: string) => `${upstream} was deleted`,
  worktreeGone: 'Its folder is gone',
  worktreeLocked: 'Locked',
  previewOnly: 'Shows its history; nothing is checked out',
  status: { A: 'Added', M: 'Modified', D: 'Deleted', R: 'Renamed', C: 'Copied', T: 'Type changed', U: 'Unmerged', X: 'Unknown' } as Record<GitStatus, string>
}

export type GitText = typeof EN

const ID: GitText = {
  commits: 'Commit',
  changes: 'Perubahan',
  staged: 'Perubahan Di-stage',
  noChanges: 'Tidak ada perubahan yang belum di-commit',
  changesTruncated: 'Hanya 1000 file pertama yang ditampilkan.',
  untracked: 'Belum dilacak',
  conflict: 'Konflik',
  area: { staged: 'Di-stage', unstaged: 'Belum di-stage', untracked: 'Belum dilacak' },
  tracks: (upstream) => `Mengikuti ${upstream}`,
  toPush: (count) => `${count} belum di-push`,
  toPull: (count) => `${count} belum di-pull`,
  detached: 'HEAD terlepas (detached)',
  showMore: 'Selengkapnya',
  viewAsTree: 'Tampilkan sebagai pohon',
  historyOf: (file: string) => `Riwayat ${file}`,
  allCommits: 'Semua commit',
  viewAsList: 'Tampilkan sebagai daftar',
  unpushed: 'Belum di-push',
  showLess: 'Ringkas',
  refresh: 'Muat ulang',
  close: 'Tutup',
  stageFile: 'Stage Perubahan',
  unstageFile: 'Batalkan Stage',
  stageAll: 'Stage Semua Perubahan',
  unstageAll: 'Batalkan Stage Semua',
  stageFailed: (reason) => `Gagal men-stage: ${reason}`,
  unstageFailed: (reason) => `Gagal membatalkan stage: ${reason}`,
  back: 'Kembali',
  openInOrca: 'Buka di tab Orca',
  wrapOn: 'Baris panjang dibungkus agar muat; klik untuk satu baris',
  wrapOff: 'Satu baris (geser ke samping); klik untuk membungkus baris panjang',
  tabFailed: (reason) => `Tab tidak bisa dibuka (${reason}), jadi diff ditampilkan di sini.`,
  loading: 'Memuat…',
  error: 'Gagal membaca repositori',
  retry: 'Coba lagi',
  empty: 'Belum ada commit',
  noFiles: 'Tidak ada perubahan file di commit ini',
  binary: 'File biner',
  noDiff: 'Tidak ada perubahan untuk ditampilkan',
  showFiles: 'Tampilkan file',
  hideFiles: 'Sembunyikan file',
  filesTruncated: 'Hanya 500 file pertama yang ditampilkan.',
  firstLines: (count) => `Menampilkan ${count} baris pertama.`,
  shown: (shown, total) => `Menampilkan ${shown} dari ${total} baris.`,
  renamedFrom: (path) => `Diganti nama dari ${path}`,
  copiedFrom: (path) => `Disalin dari ${path}`,
  linesAdded: (count) => `${count} ditambah`,
  linesRemoved: (count) => `${count} dihapus`,
  branches: 'Branch dan worktree',
  worktrees: 'Worktree',
  local: 'Lokal',
  remote: 'Di server',
  here: 'Di sini',
  viewing: 'Melihat',
  backToHead: 'Kembali ke branch workspace',
  noBranches: 'Tidak ada branch',
  branchesTruncated: 'Hanya 300 branch terbaru yang ditampilkan.',
  detachedAt: (sha) => `Terlepas di ${sha}`,
  checkedOutIn: (path) => `Dipakai di ${path}`,
  upstreamGone: (upstream) => `${upstream} sudah dihapus`,
  worktreeGone: 'Foldernya sudah tidak ada',
  worktreeLocked: 'Dikunci',
  previewOnly: 'Hanya menampilkan riwayatnya; tidak ada yang di-checkout',
  status: { A: 'Ditambah', M: 'Diubah', D: 'Dihapus', R: 'Diganti nama', C: 'Disalin', T: 'Tipe berubah', U: 'Belum di-merge', X: 'Tidak diketahui' }
}

export const gitText = (lang: 'en' | 'id'): GitText => (lang === 'id' ? ID : EN)

// ---------------------------------------------------------------------------------------------
// Icons from Lucide (ISC license), the set Orca draws with: the same shapes as Commits Mini.

const SHAPES = {
  'file': "<path d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/><path d='M14 2v4a2 2 0 0 0 2 2h4'/>",
  'file-code': "<path d='M10 12.5 8 15l2 2.5'/><path d='m14 12.5 2 2.5-2 2.5'/><path d='M14 2v4a2 2 0 0 0 2 2h4'/><path d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z'/>",
  'file-text': "<path d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/><path d='M14 2v4a2 2 0 0 0 2 2h4'/><path d='M10 9H8'/><path d='M16 13H8'/><path d='M16 17H8'/>",
  'file-json': "<path d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/><path d='M14 2v4a2 2 0 0 0 2 2h4'/><path d='M10 12a1 1 0 0 0-1 1v1a1 1 0 0 1-1 1 1 1 0 0 1 1 1v1a1 1 0 0 0 1 1'/><path d='M14 18a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1 1 1 0 0 1-1-1v-1a1 1 0 0 0-1-1'/>",
  'file-image': "<path d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/><path d='M14 2v4a2 2 0 0 0 2 2h4'/><circle cx='10' cy='12' r='2'/><path d='m20 17-1.296-1.296a2.41 2.41 0 0 0-3.408 0L9 22'/>",
  'file-archive': "<path d='M10 12v-1'/><path d='M10 18v-2'/><path d='M10 7V6'/><path d='M14 2v4a2 2 0 0 0 2 2h4'/><path d='M15.5 22H18a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v16a2 2 0 0 0 .274 1.01'/><circle cx='10' cy='20' r='2'/>",
  'file-terminal': "<path d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/><path d='M14 2v4a2 2 0 0 0 2 2h4'/><path d='m8 16 2-2-2-2'/><path d='M12 18h4'/>",
  'file-lock': "<path d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/><rect width='8' height='6' x='8' y='12' rx='1'/><path d='M10 12v-2a2 2 0 1 1 4 0v2'/>",
  'file-key': "<path d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/><circle cx='10' cy='16' r='2'/><path d='m16 10-4.5 4.5'/><path d='m15 11 1 1'/>",
  'file-type': "<path d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/><path d='M14 2v4a2 2 0 0 0 2 2h4'/><path d='M9 13v-1h6v1'/><path d='M12 12v6'/><path d='M11 18h2'/>",
  'file-spreadsheet': "<path d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/><path d='M14 2v4a2 2 0 0 0 2 2h4'/><path d='M8 13h2'/><path d='M14 13h2'/><path d='M8 17h2'/><path d='M14 17h2'/>",
  'file-diff': "<path d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/><path d='M9 10h6'/><path d='M12 13V7'/><path d='M9 17h6'/>",
  'file-sliders': "<path d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/><path d='M14 2v4a2 2 0 0 0 2 2h4'/><path d='M8 12h8'/><path d='M10 11v2'/><path d='M8 17h8'/><path d='M14 16v2'/>",
  'database': "<ellipse cx='12' cy='5' rx='9' ry='3'/><path d='M3 5V19A9 3 0 0 0 21 19V5'/><path d='M3 12A9 3 0 0 0 21 12'/>",
  'file-music': "<path d='M10.5 22H18a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v8.4'/><path d='M8 18v-7.7L16 9v7'/><circle cx='14' cy='16' r='2'/><circle cx='6' cy='18' r='2'/>",
  'file-video': "<path d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/><path d='M14 2v4a2 2 0 0 0 2 2h4'/><path d='m10 11 5 3-5 3v-6Z'/>",
  'chevron-down': "<path d='m6 9 6 6 6-6'/>",
  'git-branch': "<line x1='6' x2='6' y1='3' y2='15'/><circle cx='18' cy='6' r='3'/><circle cx='6' cy='18' r='3'/><path d='M18 9a9 9 0 0 1-9 9'/>",
  'refresh-cw': "<path d='M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8'/><path d='M21 3v5h-5'/><path d='M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16'/><path d='M8 16H3v5'/>",
  'arrow-left': "<path d='m12 19-7-7 7-7'/><path d='M19 12H5'/>",
  'arrow-up': "<path d='m5 12 7-7 7 7'/><path d='M12 19V5'/>",
  'arrow-down': "<path d='M12 5v14'/><path d='m19 12-7 7-7-7'/>",
  'x': "<path d='M18 6 6 18'/><path d='m6 6 12 12'/>",
  'history': "<path d='M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8'/><path d='M3 3v5h5'/><path d='M12 7v5l4 2'/>",
  'list-tree': "<path d='M21 12h-8'/><path d='M21 6H8'/><path d='M21 18h-8'/><path d='M3 6v4c0 1.1.9 2 2 2h3'/><path d='M3 10v6c0 1.1.9 2 2 2h3'/>",
  'list': "<path d='M3 12h.01'/><path d='M3 18h.01'/><path d='M3 6h.01'/><path d='M8 12h13'/><path d='M8 18h13'/><path d='M8 6h13'/>",
  'folder': "<path d='M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'/>",
  'plus': "<path d='M5 12h14'/><path d='M12 5v14'/>",
  'minus': "<path d='M5 12h14'/>",
  'wrap-text': "<path d='m16 16-3 3 3 3'/><path d='M3 12h14.5a1 1 0 0 1 0 7H13'/><path d='M3 19h6'/><path d='M3 5h18'/>",
  'external': "<path d='M15 3h6v6'/><path d='M10 14 21 3'/><path d='M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'/>"
} as const

type IconName = keyof typeof SHAPES

function gxIcon(name: IconName, className = 'gx-icon'): string {
  return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SHAPES[name]}</svg>`
}

const BY_EXTENSION: Record<string, IconName> = {}
const groups: [IconName, string][] = [
  ['file-code', 'ts tsx js jsx mjs cjs mts cts vue svelte astro py rb go rs java kt kts swift c h cc cpp hpp cs php lua dart scala ex exs erl hs clj sol html htm r pl'],
  ['file-text', 'md mdx txt rst adoc tex log pdf doc docx rtf'],
  ['file-json', 'json json5 jsonc'],
  ['file-image', 'png jpg jpeg gif webp avif svg ico bmp tif tiff heic psd ai eps'],
  ['file-archive', 'zip gz tgz tar rar 7z bz2 xz dmg iso'],
  ['file-terminal', 'sh bash zsh fish ps1 bat cmd nu'],
  ['file-lock', 'lock p12 pfx'],
  ['file-key', 'pem key crt cer pub asc gpg'],
  ['file-type', 'css scss sass less ttf otf woff woff2 eot'],
  ['file-spreadsheet', 'csv tsv xls xlsx ods'],
  ['file-diff', 'diff patch'],
  ['file-sliders', 'yaml yml toml ini cfg conf properties tf tfvars hcl'],
  ['database', 'sql sqlite sqlite3 db prisma'],
  ['file-music', 'mp3 wav ogg flac aac m4a opus'],
  ['file-video', 'mp4 mov mkv webm avi m4v mpg mpeg']
]
for (const [name, list] of groups) for (const ext of list.split(' ')) BY_EXTENSION[ext] = name

function fileIconName(path: string): IconName {
  const name = (path.split('/').pop() ?? '').toLowerCase()
  if (name === '.env' || name.startsWith('.env.')) return 'file-lock'
  if (name === 'dockerfile' || name === 'makefile') return 'file-terminal'
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return 'file'
  return BY_EXTENSION[name.slice(dot + 1)] ?? 'file'
}

// ---------------------------------------------------------------------------------------------
// Text helpers.

function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

const STEPS: [string, number][] = [
  ['year', 365 * 86_400],
  ['month', 30 * 86_400],
  ['week', 7 * 86_400],
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
  ['second', 1]
]

/** A commit's age in the fewest characters the language allows: "3h", "3 j". */
export function shortAge(at: number, now: number, locale: string): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  const [unit, size] = STEPS.find(([, step]) => seconds >= step) ?? ['second', 1]
  const unitDisplay = unit === 'month' ? 'short' : 'narrow'
  try {
    return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay }).format(Math.floor(seconds / size))
  } catch {
    return new Intl.NumberFormat('en', { style: 'unit', unit, unitDisplay }).format(Math.floor(seconds / size))
  }
}

function fullDate(at: number, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(at)
  } catch {
    return new Date(at).toISOString()
  }
}

function splitPath(path: string): { name: string; dir: string } {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? { name: path, dir: '' } : { name: path.slice(slash + 1), dir: path.slice(0, slash) }
}

export type DiffLine =
  | { kind: 'hunk'; text: string }
  | { kind: 'add' | 'del' | 'ctx'; text: string; old: number | null; new: number | null }
  | { kind: 'note'; text: string }

const HEADER = /^(diff --git |index |--- |\+\+\+ |new file mode|deleted file mode|similarity index|dissimilarity index|rename from|rename to|copy from|copy to)/

/** Splits `git diff` output into lines with their old and new line numbers. */
export function parseDiff(text: string): { lines: DiffLine[]; binary: boolean } {
  const lines: DiffLine[] = []
  let binary = false
  let inHunk = false
  let oldNo = 0
  let newNo = 0
  for (const line of text.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (hunk) {
      inHunk = true
      oldNo = Number(hunk[1])
      newNo = Number(hunk[2])
      lines.push({ kind: 'hunk', text: line })
      continue
    }
    if (!inHunk || line.startsWith('diff --git ')) {
      inHunk = false
      if (/^Binary files .* differ$/.test(line) || line.startsWith('GIT binary patch')) binary = true
      else if (line && !HEADER.test(line)) lines.push({ kind: 'note', text: line })
      continue
    }
    if (line.startsWith('+')) lines.push({ kind: 'add', text: line.slice(1), old: null, new: newNo++ })
    else if (line.startsWith('-')) lines.push({ kind: 'del', text: line.slice(1), old: oldNo++, new: null })
    else if (line.startsWith('\\')) lines.push({ kind: 'note', text: line.slice(1).trim() })
    else if (line.startsWith(' ') || line === '') lines.push({ kind: 'ctx', text: line.slice(1), old: oldNo++, new: newNo++ })
  }
  const last = lines[lines.length - 1]
  if (last && last.kind === 'ctx' && last.text === '' && text.endsWith('\n')) lines.pop()
  return { lines, binary }
}

const LIST_ITEM = /^\s*([-*+•]|\d+[.)])\s/
const TRAILER = /^[A-Za-z][\w-]*: /

/** A commit body for a narrow card: hard breaks within a paragraph are joined; lists, code and trailers keep their lines. */
const MESSAGE_TIP_CHARS = 700
const clipText = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

export function reflow(body: string): string {
  return body
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n+/)
    .map((paragraph) => {
      const lines = paragraph.split('\n')
      if (lines.every((line) => TRAILER.test(line))) return paragraph
      let out = lines[0]
      let inItem = LIST_ITEM.test(lines[0])
      for (const line of lines.slice(1)) {
        if (LIST_ITEM.test(line)) {
          out += `\n${line}`
          inItem = true
        } else if (/^[ \t]/.test(line) && !inItem) out += `\n${line}`
        else out += ` ${line.trimStart()}`
      }
      return out
    })
    .join('\n\n')
}

// ---------------------------------------------------------------------------------------------
// Drawing.

const LETTER: Record<GitStatus, string> = { A: 'A', M: 'M', D: 'D', R: 'R', C: 'C', T: 'T', U: 'U', X: '?' }

function sectionHeader(key: string, label: string, count: number | string | null, folded: boolean, extraClass = '', actions = ''): string {
  return (
    `<div class="gx-section${extraClass}"><button type="button" class="gx-section-btn" data-action="git-fold" data-fold="${esc(key)}" aria-expanded="${!folded}">` +
    `<span class="gx-section-label">${esc(label)}</span>${count === null ? '' : `<span class="gx-section-count">${esc(String(count))}</span>`}` +
    `${gxIcon('chevron-down', folded ? 'gx-icon gx-chevron folded' : 'gx-icon gx-chevron')}</button>` +
    (actions ? `<span class="gx-section-acts">${actions}</span>` : '') +
    '</div>'
  )
}

/** The clock beside a file: its commits only, through its renames. */
function historyButton(path: string, text: GitText): string {
  return actButton('git-history', 'history', text.historyOf(path), `data-path="${esc(path)}"`, false)
}

/** A small button beside a row or a section, as Source Control's + and −. */
function actButton(action: string, name: 'plus' | 'minus' | 'list' | 'list-tree' | 'history', label: string, data: string, disabled: boolean): string {
  return (
    `<button type="button" class="gx-act" data-action="${action}"${data ? ` ${data}` : ''} data-gx-tip="${esc(label)}" aria-label="${esc(label)}"${disabled ? ' disabled' : ''}>` +
    `${gxIcon(name)}</button>`
  )
}

function counts(file: GitFileChange, text: GitText): string {
  const added = typeof file.added === 'number' && file.added > 0 ? file.added : 0
  const removed = typeof file.removed === 'number' && file.removed > 0 ? file.removed : 0
  if (!added && !removed) return ''
  const title = [added ? text.linesAdded(added) : '', removed ? text.linesRemoved(removed) : ''].filter(Boolean).join(', ')
  return (
    `<span class="gx-counts" data-gx-tip="${esc(title)}">` +
    (added ? `<span class="gx-added">+${added}</span>` : '') +
    (removed ? `<span class="gx-removed">-${removed}</span>` : '') +
    '</span>'
  )
}

function fileStatus(file: GitFileChange | GitWorkingChange, text: GitText): { letter: string; className: string; label: string } {
  const working = 'area' in file ? file : null
  if (working?.conflict) return { letter: '!', className: 'st-conflict', label: text.conflict }
  if (working?.area === 'untracked') return { letter: 'U', className: 'st-U', label: text.untracked }
  return { letter: LETTER[file.status], className: `st-${file.status}`, label: text.status[file.status] }
}

/** One file, as Source Control draws it: icon, name, folder dimmed, +N -N, status letter. */
function fileRow(file: GitFileChange | GitWorkingChange, text: GitText, open: boolean, data: string, depth?: number): string {
  const { name, dir: folder } = splitPath(file.path)
  // In a tree the folder rows say where it is; its name stands alone, indented one step a level.
  const dir = depth === undefined ? folder : ''
  const tree = depth === undefined ? '' : ` tree" style="--depth:${depth}`
  const from = file.oldPath ? (file.status === 'C' ? text.copiedFrom(file.oldPath) : text.renamedFrom(file.oldPath)) : ''
  const status = fileStatus(file, text)
  const title = [file.path, from, status.label].filter(Boolean).join('\n')
  return (
    `<button type="button" class="gx-row gx-file-row${open ? ' open' : ''}${tree}" ${data} data-gx-tip="${esc(title)}">` +
    gxIcon(fileIconName(file.path), `gx-icon gx-file-icon ${status.className}`) +
    `<span class="gx-file-label"><span class="gx-file-name">${esc(name)}</span>${dir ? `<span class="gx-file-dir">${esc(dir)}</span>` : ''}</span>` +
    counts(file, text) +
    `<span class="gx-status ${status.className}">${status.letter}</span>` +
    '</button>'
  )
}

const changeKey = (area: string, path: string) => `change:${area}:${path}`
const commitFileKey = (sha: string, path: string) => `file:${sha}:${path}`

function group(key: string, inner: string): string {
  return `<section class="gx-group" data-group="${key}">${inner}</section>`
}

/** A changed file with its + (stage) or − (unstage), shown on hover; a conflict is left to the editor. */
function changeRow(file: GitWorkingChange, text: GitText, open: boolean, busy: boolean, depth?: number): string {
  const old = file.oldPath ? ` data-old="${esc(file.oldPath)}"` : ''
  const row = fileRow(file, text, open, `data-action="git-open-change" data-area="${esc(file.area)}" data-path="${esc(file.path)}"${old}`, depth)
  const data = `data-path="${esc(file.path)}"${old}`
  const history = file.area === 'untracked' ? '' : historyButton(file.path, text)
  const act =
    history +
    (file.area === 'staged'
      ? actButton('git-unstage-file', 'minus', text.unstageFile, data, busy)
      : file.conflict
        ? ''
        : actButton('git-stage-file', 'plus', text.stageFile, data, busy))
  return `<div class="gx-file-line${open ? ' open' : ''}">${row}${act ? `<span class="gx-row-acts">${act}</span>` : ''}</div>`
}

interface Folder<T> {
  name: string
  path: string
  dirs: Map<string, Folder<T>>
  files: T[]
  /** Files under it, at any depth. */
  count: number
}

function folderTree<T extends { path: string }>(files: readonly T[]): Folder<T> {
  const root: Folder<T> = { name: '', path: '', dirs: new Map(), files: [], count: 0 }
  for (const file of files) {
    const parts = file.path.split('/')
    parts.pop()
    let node = root
    node.count++
    for (const part of parts) {
      let next = node.dirs.get(part)
      if (!next) {
        next = { name: part, path: node.path ? `${node.path}/${part}` : part, dirs: new Map(), files: [], count: 0 }
        node.dirs.set(part, next)
      }
      next.count++
      node = next
    }
    node.files.push(file)
  }
  return root
}

/**
 * Files in their folders, as Commits Mini draws them: a folder holding only one folder shows as one
 * row (`src/panel`); folders first, then files, by name. A folder folds (`dir:<scope>:<path>`).
 */
export function treeRows<T extends { path: string }>(files: readonly T[], scope: string, folded: ReadonlySet<string>, fileHtml: (file: T, depth: number) => string): string {
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  const walk = (folder: Folder<T>, depth: number): string => {
    let html = ''
    for (const start of [...folder.dirs.values()].sort((a, b) => byName(a.name, b.name))) {
      let dir = start
      let name = dir.name
      while (dir.files.length === 0 && dir.dirs.size === 1) {
        dir = [...dir.dirs.values()][0]!
        name += `/${dir.name}`
      }
      const key = `dir:${scope}:${dir.path}`
      const open = !folded.has(key)
      html +=
        `<button type="button" class="gx-row gx-dir-row tree" style="--depth:${depth}" data-action="git-fold" data-fold="${esc(key)}" aria-expanded="${open}" data-gx-tip="${esc(dir.path)}">` +
        gxIcon('chevron-down', open ? 'gx-icon gx-chevron' : 'gx-icon gx-chevron folded') +
        gxIcon('folder', 'gx-icon gx-file-icon gx-muted') +
        `<span class="gx-file-label"><span class="gx-file-name">${esc(name)}</span></span><span class="gx-dir-count">${dir.count}</span></button>` +
        (open ? walk(dir, depth + 1) : '')
    }
    const sorted = [...folder.files].sort((a, b) => byName(a.path.split('/').pop() ?? '', b.path.split('/').pop() ?? ''))
    return html + sorted.map((file) => fileHtml(file, depth)).join('')
  }
  return walk(folderTree(files), 0)
}

function renderChanges(ui: GitUi, detail: GitDetail, text: GitText): string {
  const staged = detail.changes.filter((file) => file.area === 'staged')
  const rest = detail.changes.filter((file) => file.area !== 'staged')
  const busy = ui.staging
  const part = (key: 'staged' | 'changes', label: string, files: GitWorkingChange[]) => {
    const folded = ui.folded.has(key)
    const row = (file: GitWorkingChange, depth?: number) => changeRow(file, text, ui.opened === changeKey(file.area, file.path), busy, depth)
    const rows = folded ? '' : ui.tree ? treeRows(files, key, ui.folded, row) : files.map((file) => row(file)).join('')
    let actions = ''
    if (key === 'staged') actions = actButton('git-unstage-all', 'minus', text.unstageAll, '', busy)
    else if (files.some((file) => !file.conflict)) actions = actButton('git-stage-all', 'plus', text.stageAll, '', busy)
    // List or tree, for the changes and the files of commits: on the first header.
    if (key === 'staged' || !staged.length) actions = actButton('git-toggle-tree', ui.tree ? 'list' : 'list-tree', ui.tree ? text.viewAsList : text.viewAsTree, `aria-pressed="${ui.tree === true}"`, false) + actions
    return group(key, sectionHeader(key, label, files.length, folded, ' group-head', actions) + rows)
  }
  let html = staged.length ? part('staged', text.staged, staged) : ''
  if (rest.length || !staged.length) html += part('changes', text.changes, rest)
  if (detail.changes.length === 0 && !ui.folded.has('changes')) html = html.replace(/<\/section>$/, `<div class="gx-note">${esc(text.noChanges)}</div></section>`)
  if (detail.changesTruncated) html += `<div class="gx-note">${esc(text.changesTruncated)}</div>`
  if (ui.stageError) {
    const why = ui.stageError.action === 'stage' ? text.stageFailed : text.unstageFailed
    html = `<div class="gx-note error" role="alert">${esc(why(ui.stageError.message))}</div>` + html
  }
  return html
}

function refBadges(refs: GitCommitRef[]): string {
  // Branches first, the checked-out one leading; a local branch's remote twin (it is pushed) right
  // after it; then other remote branches, then tags.
  const shown = refs.filter((r) => r.name !== 'HEAD')
  const KIND = { head: 0, branch: 1, remote: 2, tag: 3 }
  const order = [...shown].sort((a, b) => KIND[a.kind] - KIND[b.kind])
  const twinOf = (r: GitCommitRef) => (r.kind === 'remote' ? order.findIndex((o) => (o.kind === 'head' || o.kind === 'branch') && o.name === r.name.replace(/^[^/]+\//, '')) : -1)
  const rank = (r: GitCommitRef) => (twinOf(r) === -1 ? order.indexOf(r) : twinOf(r) + 0.5)
  shown.sort((a, b) => rank(a) - rank(b))
  if (shown.length === 0) return ''
  const rest = shown.slice(2)
  return (
    '<span class="gx-refs">' +
    shown
      .slice(0, 2)
      .map((r) => `<span class="gx-badge ${esc(r.kind)}" data-gx-tip="${esc(r.name)}">${esc(r.name)}</span>`)
      .join('') +
    (rest.length ? `<span class="gx-more" data-gx-tip="${esc(rest.map((r) => r.name).join(', '))}">+${rest.length}</span>` : '') +
    '</span>'
  )
}

function commitFiles(ui: GitUi, commit: GitCommit, row: GraphRow, text: GitText, locale: string): string {
  const state = ui.details.get(commit.sha)
  const meta = [commit.author, fullDate(commit.at, locale)].filter(Boolean).map(esc).join(' · ')
  let body: string
  if (!state || state.status === 'loading') body = `<div class="gx-note">${esc(text.loading)}</div>`
  else if (state.status === 'error')
    body = `<div class="gx-note error">${esc(state.message)} <button type="button" class="gx-link" data-action="git-retry-commit" data-sha="${esc(commit.sha)}">${esc(text.retry)}</button></div>`
  else body = commitBody(ui, state.detail, text)
  return (
    `<div class="gx-commit-files">${continuationSvg(row)}<div class="gx-commit-files-inner">` +
    `<div class="gx-meta">${meta} · <span class="gx-mono">${esc(commit.short)}</span></div>` +
    body +
    '</div></div>'
  )
}

function commitBody(ui: GitUi, detail: GitCommitDetail, text: GitText): string {
  // The first line; "Show more" (when there is more) opens the rest below. While it is cut short,
  // pointing at it shows the whole message (`data-whole` becomes its tip once the panel sees it cut).
  const full = ui.fullMessages.has(detail.sha)
  const body = detail.body ? reflow(detail.body) : ''
  const whole = full ? '' : ` data-whole="${esc(`${detail.subject}\n${clipText(body, MESSAGE_TIP_CHARS)}`)}"`
  const message = body
    ? `<div class="gx-message${full ? ' full' : ''}"${whole}>${esc(body)}</div>` +
      `<button type="button" class="gx-more-btn" data-action="git-toggle-message" data-sha="${esc(detail.sha)}" aria-expanded="${full}">` +
      `${gxIcon('chevron-down', 'gx-icon gx-chevron')}<span>${esc(full ? text.showLess : text.showMore)}</span></button>`
    : ''
  if (detail.files.length === 0) return message + `<div class="gx-note">${esc(text.noFiles)}</div>`
  const key = `files:${detail.sha}`
  const folded = ui.folded.has(key)
  const row = (file: GitFileChange, depth?: number) => {
    const open = ui.opened === commitFileKey(detail.sha, file.path)
    const line = fileRow(file, text, open, `data-action="git-open-file" data-sha="${esc(detail.sha)}" data-path="${esc(file.path)}"`, depth)
    // A deleted file has no history at HEAD to follow.
    const history = file.status === 'D' ? '' : `<span class="gx-row-acts">${historyButton(file.path, text)}</span>`
    return `<div class="gx-file-line${open ? ' open' : ''}${depth === undefined ? '' : ' tree'}">${line}${history}</div>`
  }
  const files = folded ? '' : ui.tree ? treeRows(detail.files, `c:${detail.sha}`, ui.folded, row) : detail.files.map((file) => row(file)).join('')
  const truncated = detail.filesTruncated && !folded ? `<div class="gx-note">${esc(text.filesTruncated)}</div>` : ''
  return message + sectionHeader(key, text.changes, detail.files.length, folded, ' in-commit') + files + truncated
}

function commitsSection(ui: GitUi, detail: GitDetail, text: GitText, locale: string, now: number): string {
  const folded = ui.folded.has('commits')
  const commits = detail.commits
  const count = commits.length > 0 ? `${commits.length}${detail.hasMore ? '+' : ''}` : null
  const filter = ui.history
    ? `<div class="gx-history" role="status">${gxIcon('history', 'gx-icon xs')}<span class="gx-trunc" data-gx-tip="${esc(ui.history)}">${esc(text.historyOf(splitPath(ui.history).name))}</span>` +
      `<button type="button" class="gx-icon-btn tiny" data-action="git-history-clear" data-gx-tip="${esc(text.allCommits)}" aria-label="${esc(text.allCommits)}">${gxIcon('x', 'gx-icon xs')}</button></div>`
    : ''
  const head = sectionHeader('commits', text.commits, count, folded, ' group-head') + filter
  if (folded) return head
  if (commits.length === 0) return head + (ui.status === 'loading' ? `<div class="gx-note">${esc(text.loading)}</div>` : `<div class="gx-empty">${esc(text.empty)}</div>`)
  // A file's commits skip the ones between them: their lines would lie, so each is a dot alone.
  const graph = layoutGraph(ui.history ? commits.map((c) => ({ ...c, parents: [] })) : commits)
  const fit = graphFit(Math.max(...graph.map((r) => r.columns)))
  const rows = commits
    .map((commit, index) => {
      const row = graph[index]
      const expanded = ui.expanded.has(commit.sha)
      const title = `${commit.subject}\n${commit.short} · ${commit.author} · ${fullDate(commit.at, locale)}${commit.unpushed ? `\n${text.unpushed}` : ''}`
      const label = `${expanded ? text.hideFiles : text.showFiles}: ${commit.short} ${commit.subject}`
      return (
        `<div class="gx-commit${expanded ? ' expanded' : ''}">` +
        `<button type="button" class="gx-row gx-commit-row" data-action="git-toggle-commit" data-sha="${esc(commit.sha)}" aria-expanded="${expanded}" aria-label="${esc(label)}" data-gx-tip="${esc(title)}">` +
        graphSvg(row, { head: detail.summary.head === commit.sha }) +
        gxIcon('chevron-down', expanded ? 'gx-icon gx-chevron' : 'gx-icon gx-chevron folded') +
        `<span class="gx-subject">${esc(commit.subject)}</span>` +
        refBadges(commit.refs) +
        (commit.unpushed ? `<span class="gx-unpushed" aria-label="${esc(text.unpushed)}">${gxIcon('arrow-up', 'gx-icon xs')}</span>` : '') +
        `<span class="gx-age">${esc(shortAge(commit.at, now, locale))}</span>` +
        '</button>' +
        (expanded ? commitFiles(ui, commit, row, text, locale) : '') +
        '</div>'
      )
    })
    .join('')
  const style = `--graph-w:${fit.width}px;--lane-scale:${Math.round((fit.step / LANE_WIDTH) * 1000) / 1000}`
  const tail = detail.hasMore ? `<div class="gx-note gx-more-loading" data-git-more>${ui.loadingMore ? esc(text.loading) : ''}</div>` : ''
  return `${head}<div class="gx-commits${fit.crowded ? ' crowded' : ''}" style="${style}" role="list">${rows}</div>${tail}`
}

// ---------------------------------------------------------------------------------------------
// Branches and worktrees (behind the branch icon), as Commits Mini lists them. A click shows that
// one's commits; nothing is checked out.

const folderName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path

function worktreeRow(tree: GitWorktree, shown: boolean, text: GitText): string {
  const branch = tree.branch ? tree.branch.replace(/^refs\/heads\//, '') : tree.head ? text.detachedAt(tree.head.slice(0, 7)) : ''
  const ref = tree.branch ?? tree.head ?? ''
  const tip = [tree.path, branch, tree.prunable ? text.worktreeGone : '', tree.locked ? text.worktreeLocked : '', text.previewOnly].filter(Boolean).join('\n')
  const action = tree.current ? 'data-action="git-view-head"' : `data-action="git-view-branch" data-ref="${esc(ref)}" data-name="${esc(branch || folderName(tree.path))}"`
  return (
    `<button type="button" class="gx-row gx-branch-row${shown ? ' current' : ''}${tree.prunable ? ' gone' : ''}" ${action} data-gx-tip="${esc(tip)}"${ref || tree.current ? '' : ' disabled'}>` +
    `${gxIcon('folder', 'gx-icon gx-muted')}<span class="gx-branch-name gx-trunc">${esc(folderName(tree.path))}</span>` +
    `<span class="gx-branch-sub gx-trunc">${esc(branch)}</span>` +
    (tree.current ? `<span class="gx-badge head">${esc(text.here)}</span>` : '') +
    '</button>'
  )
}

function branchRow(branch: GitBranch, shown: boolean, text: GitText, locale: string, now: number): string {
  const sync: string[] = []
  if (branch.ahead) sync.push(text.toPush(branch.ahead))
  if (branch.behind) sync.push(text.toPull(branch.behind))
  const tracking = branch.upstream ? (branch.gone ? text.upstreamGone(branch.upstream) : [text.tracks(branch.upstream), ...sync].join(' · ')) : ''
  const tip = [branch.name, branch.subject ?? '', branch.at ? fullDate(branch.at, locale) : '', tracking, branch.worktree ? text.checkedOutIn(branch.worktree) : '', text.previewOnly]
    .filter(Boolean)
    .join('\n')
  const counts =
    branch.ahead || branch.behind
      ? `<span class="gx-sync" aria-label="${esc(sync.join(', '))}">` +
        (branch.ahead ? `<span>${gxIcon('arrow-up', 'gx-icon xs')}${branch.ahead}</span>` : '') +
        (branch.behind ? `<span>${gxIcon('arrow-down', 'gx-icon xs')}${branch.behind}</span>` : '') +
        '</span>'
      : ''
  const action = branch.current ? 'data-action="git-view-head"' : `data-action="git-view-branch" data-ref="${esc(branch.ref)}" data-name="${esc(branch.name)}"`
  return (
    `<button type="button" class="gx-row gx-branch-row${shown ? ' current' : ''}" ${action} data-gx-tip="${esc(tip)}">` +
    `${gxIcon('git-branch', 'gx-icon gx-muted')}<span class="gx-branch-name gx-trunc">${esc(branch.name)}</span>` +
    `<span class="gx-branch-sub gx-trunc">${esc(branch.subject ?? '')}</span>` +
    counts +
    (branch.worktree ? `<span class="gx-wt-mark" aria-label="${esc(text.checkedOutIn(branch.worktree))}">${gxIcon('folder', 'gx-icon xs')}</span>` : '') +
    (branch.at ? `<span class="gx-age">${esc(shortAge(branch.at, now, locale))}</span>` : '') +
    '</button>'
  )
}

function branchList(ui: GitUi, text: GitText, locale: string, now: number): string {
  const list = ui.branchList
  if (!list) return ''
  let body: string
  if (list.status === 'loading' && !list.value) body = `<div class="gx-note">${esc(text.loading)}</div>`
  else if (list.status === 'error' && !list.value) body = `<div class="gx-note error">${esc(list.message ?? text.error)}</div>`
  else {
    const { branches, worktrees, truncated } = list.value!
    const view = ui.viewRef?.ref
    const section = (key: string, label: string, count: number, rows: () => string) =>
      count === 0 ? '' : sectionHeader(key, label, count, ui.folded.has(key), ' tight') + (ui.folded.has(key) ? '' : rows())
    const trees = [...worktrees].sort((a, b) => Number(b.current) - Number(a.current))
    const local = branches.filter((b) => !b.remote)
    const remote = branches.filter((b) => b.remote)
    body =
      (branches.length === 0 ? `<div class="gx-note">${esc(text.noBranches)}</div>` : '') +
      // One working tree is just this one: the list starts to tell something from two.
      section('branches-worktrees', text.worktrees, trees.length > 1 ? trees.length : 0, () =>
        trees.map((tree) => worktreeRow(tree, view ? view === (tree.branch ?? tree.head) : tree.current, text)).join('')
      ) +
      section('branches-local', text.local, local.length, () => local.map((b) => branchRow(b, view ? view === b.ref : b.current, text, locale, now)).join('')) +
      section('branches-remote', text.remote, remote.length, () => remote.map((b) => branchRow(b, view === b.ref, text, locale, now)).join('')) +
      (truncated ? `<div class="gx-note">${esc(text.branchesTruncated)}</div>` : '')
  }
  return `<div class="gx-branches" data-gx-branches>${body}</div>`
}

/** The branch line: where HEAD is and how far from the branch it tracks; refresh on the right. */
function bar(ui: GitUi, text: GitText): string {
  const summary = ui.detail?.summary
  const name = summary ? (summary.branch ?? (summary.head ? summary.head.slice(0, 7) : 'HEAD')) : ''
  const sync: string[] = []
  if (summary?.ahead) sync.push(text.toPush(summary.ahead))
  if (summary?.behind) sync.push(text.toPull(summary.behind))
  const tip = summary ? [summary.branch ?? text.detached, summary.upstream ? text.tracks(summary.upstream) : '', ...sync].filter(Boolean).join('\n') : ''
  const counts =
    summary && (summary.ahead || summary.behind)
      ? `<span class="gx-sync" aria-label="${esc(sync.join(', '))}">` +
        (summary.ahead ? `<span>${gxIcon('arrow-up', 'gx-icon xs')}${summary.ahead}</span>` : '') +
        (summary.behind ? `<span>${gxIcon('arrow-down', 'gx-icon xs')}${summary.behind}</span>` : '') +
        '</span>'
      : ''
  const busy = ui.status === 'loading'
  const open = ui.branchList !== null
  const where = ui.viewRef
    ? `<span class="gx-where picked" data-gx-tip="${esc(`${text.viewing}: ${ui.viewRef.name}\n${text.previewOnly}`)}">${gxIcon('git-branch', 'gx-icon xs')}<span class="gx-trunc">${esc(ui.viewRef.name)}</span>` +
      `<button type="button" class="gx-icon-btn tiny" data-action="git-view-head" data-gx-tip="${esc(text.backToHead)}" aria-label="${esc(text.backToHead)}">${gxIcon('x', 'gx-icon xs')}</button></span>`
    : `<span class="gx-where" data-gx-tip="${esc(tip)}">${name ? `${gxIcon('git-branch', 'gx-icon xs')}<span class="gx-trunc">${esc(name)}</span>${summary?.upstream ? `<span class="gx-upstream gx-trunc">${esc(summary.upstream)}</span>` : ''}` : ''}</span>`
  return (
    '<div class="gx-bar">' +
    where +
    (ui.viewRef ? '' : counts) +
    `<button type="button" class="gx-icon-btn${open ? ' on' : ''}" data-action="git-toggle-branches" aria-pressed="${open}" data-gx-tip="${esc(text.branches)}" aria-label="${esc(text.branches)}">${gxIcon('git-branch')}</button>` +
    `<button type="button" class="gx-icon-btn" data-action="git-refresh" data-gx-tip="${esc(text.refresh)}" aria-label="${esc(text.refresh)}">${gxIcon('refresh-cw', busy ? 'gx-icon spin' : 'gx-icon')}</button>` +
    `<button type="button" class="gx-icon-btn" data-action="git-close" data-gx-tip="${esc(text.close)}" aria-label="${esc(text.close)}">${gxIcon('x')}</button>` +
    '</div>'
  )
}

function skeleton(): string {
  const widths = [72, 55, 80, 46, 64, 58]
  return `<div class="gx-skeleton" aria-busy="true">${widths
    .map((w) => `<div class="gx-skeleton-row"><span class="gx-skeleton-dot"></span><span class="gx-skeleton-bar" style="width:${w}%"></span></div>`)
    .join('')}</div>`
}

function truncatedNote(diff: GitDiff, text: GitText): string {
  if (!diff.truncated) return ''
  const words = diff.totalLines > diff.shownLines ? text.shown(diff.shownLines, diff.totalLines) : text.firstLines(diff.shownLines)
  return `<div class="gx-note">${esc(words)}</div>`
}

export function diffBody(raw: string, text: GitText): string {
  const { lines, binary } = parseDiff(raw)
  if (binary) return `<div class="gx-note">${esc(text.binary)}</div>`
  if (lines.length === 0) return `<div class="gx-note">${esc(text.noDiff)}</div>`
  const out = lines.map((line) => {
    if (line.kind === 'hunk') return `<div class="gx-dl hunk"><span class="ln"></span><span class="ln"></span><span class="tx">${esc(line.text)}</span></div>`
    if (line.kind === 'note') return `<div class="gx-dl note-line"><span class="ln"></span><span class="ln"></span><span class="tx">${esc(line.text)}</span></div>`
    const sign = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '
    return `<div class="gx-dl ${line.kind}"><span class="ln">${line.old ?? ''}</span><span class="ln">${line.new ?? ''}</span><span class="tx"><span class="sign">${sign}</span>${esc(line.text)}</span></div>`
  })
  return `<div class="gx-diff">${out.join('')}</div>`
}

/** A file's diff, in place of the lists; back returns to them. */
function renderDiff(ui: GitUi, text: GitText, wrap: boolean): string {
  const diff = ui.diff!
  const source = diff.source
  let file: GitFileChange | GitWorkingChange | undefined
  let sub = ''
  if (source.kind === 'change') {
    file = ui.detail?.changes.find((f) => f.area === source.area && f.path === source.path)
    sub = `<div class="gx-diff-sub">${esc(text.area[source.area])}</div>`
  } else {
    const detail = ui.details.get(source.sha)
    const commit = ui.detail?.commits.find((c) => c.sha === source.sha)
    file = detail?.status === 'ready' ? detail.detail.files.find((f) => f.path === source.path) : undefined
    if (commit) sub = `<div class="gx-diff-sub" data-gx-tip="${esc(commit.subject)}"><span class="gx-mono">${esc(commit.short)}</span> ${esc(commit.subject)}</div>`
  }
  const { name, dir } = splitPath(source.path)
  const status = file ? fileStatus(file, text) : { letter: 'M', className: 'st-M', label: '' }
  const openTab =
    source.kind === 'change'
      ? `<button type="button" class="gx-icon-btn" data-action="git-open-tab" data-gx-tip="${esc(text.openInOrca)}" aria-label="${esc(text.openInOrca)}">${gxIcon('external')}</button>`
      : ''
  const wrapLabel = wrap ? text.wrapOn : text.wrapOff
  const wrapButton = `<button type="button" class="gx-icon-btn${wrap ? ' on' : ''}" data-action="git-wrap" aria-pressed="${wrap}" data-gx-tip="${esc(wrapLabel)}" aria-label="${esc(wrapLabel)}">${gxIcon('wrap-text')}</button>`
  const head =
    '<div class="gx-diff-head">' +
    `<button type="button" class="gx-icon-btn" data-action="git-close-diff" data-gx-tip="${esc(text.back)}" aria-label="${esc(text.back)}">${gxIcon('arrow-left')}</button>` +
    gxIcon(fileIconName(source.path), `gx-icon gx-file-icon ${status.className}`) +
    `<span class="gx-file-label" data-gx-tip="${esc(source.path)}"><span class="gx-file-name">${esc(name)}</span>${dir ? `<span class="gx-file-dir">${esc(dir)}</span>` : ''}</span>` +
    (file ? counts(file, text) : '') +
    `<span class="gx-status ${status.className}">${status.letter}</span>` +
    wrapButton +
    openTab +
    '</div>'
  let body: string
  if (diff.status === 'loading') body = `<div class="gx-note">${esc(text.loading)}</div>`
  else if (diff.status === 'error') body = `<div class="gx-note error">${esc(diff.message ?? text.error)}</div>`
  else body = diffBody(diff.diff!.text, text) + truncatedNote(diff.diff!, text)
  const failed = ui.tabError ? `<div class="gx-note">${esc(text.tabFailed(ui.tabError))}</div>` : ''
  return head + sub + failed + `<div class="gx-diff-scroll${wrap ? ' wrap' : ''}" tabindex="0">${body}</div>`
}

/** The whole preview under a card. */
export function renderGitPanel(ui: GitUi, lang: 'en' | 'id', now: number, wrap = true, tree = false): string {
  ui = { ...ui, tree }
  const text = gitText(lang)
  const locale = lang
  if (ui.diff) return `<div class="git-panel gx" data-git-panel="${esc(ui.card)}">${renderDiff(ui, text, wrap)}</div>`
  let body: string
  if (!ui.detail) {
    body =
      ui.status === 'error'
        ? `<div class="gx-empty"><div class="gx-empty-title">${esc(text.error)}</div><div class="gx-empty-body">${esc(ui.message ?? '')}</div>` +
          `<button type="button" class="gx-btn" data-action="git-refresh">${esc(text.retry)}</button></div>`
        : skeleton()
  } else {
    body = renderChanges(ui, ui.detail, text) + group('commits', commitsSection(ui, ui.detail, text, locale, now))
    if (ui.status === 'error' && ui.message) body = `<div class="gx-note error">${esc(ui.message)}</div>` + body
  }
  return `<div class="git-panel gx" data-git-panel="${esc(ui.card)}">${bar(ui, text)}${branchList(ui, text, locale, now)}<div class="gx-scroll" data-gx-scroll>${body}</div></div>`
}
