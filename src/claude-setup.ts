// Claude Code's own setup for one workspace on this Mac, read from Claude's files when the panel
// asks for it: the defaults in settings.json, MCP servers (name, where it is set, on or off; never
// its command, address, headers or keys), skills, plugins, hooks (events and counts), the
// CLAUDE.md files Claude loads there, and the project's memory. It writes one thing only, when
// you press Save or Delete on a memory file: that file, and its line in the project's MEMORY.md.
import { lstat, readFile, readdir, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

import type { ClaudeFileKind, ClaudeHit, ClaudeSetup, McpScope, McpState, SettingSource, SetupFile, SetupHook, SetupMcp, SetupPlugin, SetupSkill, SetupValue } from './protocol'
export type { ClaudeFileKind, ClaudeSetup } from './protocol'

export interface ClaudePlaces {
  home: string
  /** Claude's folder: $CLAUDE_CONFIG_DIR, else ~/.claude. */
  configDir: string
  /** Claude's own state file: $CLAUDE_CONFIG_DIR/.claude.json, else ~/.claude.json. */
  stateFile: string
}

export function claudePlaces(env: Record<string, string | undefined> = process.env, home = homedir()): ClaudePlaces {
  const custom = env.CLAUDE_CONFIG_DIR && isAbsolute(env.CLAUDE_CONFIG_DIR) ? env.CLAUDE_CONFIG_DIR : null
  return { home, configDir: custom ?? join(home, '.claude'), stateFile: custom ? join(custom, '.claude.json') : join(home, '.claude.json') }
}

/** A file's text is shown up to this size; more is cut. */
export const MAX_SHOWN_BYTES = 256 * 1024
/** Files and folders larger than this are not parsed (Claude's state file is a few hundred KB). */
const MAX_JSON_BYTES = 16 * 1024 * 1024
const MAX_LIST = 500

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [])

async function readText(path: string, max = MAX_JSON_BYTES): Promise<string | null> {
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size > max) return null
    return new TextDecoder().decode(await readFile(path))
  } catch {
    return null
  }
}

async function readJson(path: string): Promise<Json | null> {
  const text = await readText(path)
  if (text === null) return null
  try {
    return obj(JSON.parse(text))
  } catch {
    return null
  }
}

async function list(path: string): Promise<string[]> {
  try {
    return (await readdir(path)).sort((a: string, b: string) => a.localeCompare(b)).slice(0, MAX_LIST)
  } catch {
    return []
  }
}

async function size(path: string): Promise<number | null> {
  return (await fileInfo(path))?.size ?? null
}

async function fileInfo(path: string): Promise<{ size: number; modifiedAt: number } | null> {
  try {
    const info = await stat(path)
    return info.isFile() ? { size: info.size, modifiedAt: Math.round(info.mtimeMs) } : null
  } catch {
    return null
  }
}

/** Claude's folder name for a project: every character but a letter or digit becomes "-". */
export function projectFolderName(path: string): string {
  return path.replace(/[^a-zA-Z0-9]/g, '-')
}

/**
 * The folder Claude files a workspace's memory and project entry under: for a git worktree, the
 * main checkout (where its common .git sits); for a checkout, its top folder; otherwise the folder itself.
 */
export async function projectRoot(workspace: string): Promise<string> {
  const real = await realpath(workspace).catch(() => workspace)
  let dir = real
  for (let depth = 0; depth < 64; depth++) {
    const dotGit = join(dir, '.git')
    const info = await stat(dotGit).catch(() => null)
    if (info?.isDirectory()) return dir
    if (info?.isFile()) {
      const pointer = /^gitdir:\s*(.+)\s*$/m.exec((await readText(dotGit, 4096)) ?? '')?.[1]
      if (!pointer) return dir
      const gitDir = resolve(dir, pointer)
      const common = ((await readText(join(gitDir, 'commondir'), 4096)) ?? '').trim()
      const commonDir = common ? resolve(gitDir, common) : null
      return commonDir && commonDir.endsWith('/.git') ? dirname(commonDir) : dir
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return real
}

/** A YAML scalar as written: quotes taken off, a double-quoted one's escapes read. */
function unquote(value: string): string {
  if (/^"[\s\S]*"$/.test(value)) {
    try {
      return String(JSON.parse(value))
    } catch {
      return value.slice(1, -1).replace(/\\"/g, '"')
    }
  }
  return /^'[\s\S]*'$/.test(value) ? value.slice(1, -1).replace(/''/g, "'") : value
}

/**
 * The front matter of a Markdown file: `key: value` lines, folded values joined, and the keys of a
 * nested map (`metadata:` with `type: project` under it) taken up unless the top level has them.
 */
export function frontMatter(text: string): Record<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  const out: Record<string, string> = {}
  if (!match) return out
  const nested: Record<string, string> = {}
  const lines = match[1].split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[i])
    if (!m) continue
    let value = m[2].trim()
    if (value === '' || value === '>' || value === '|' || value === '>-' || value === '|-') {
      const children: string[] = []
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) children.push(lines[++i])
      const pairs = children.map((l) => /^\s+([A-Za-z][\w-]*):\s*(.*)$/.exec(l))
      if (value === '' && children.length && pairs.every(Boolean)) {
        for (const p of pairs) if (p) nested[p[1]] = unquote(p[2].trim()).slice(0, 400)
        continue
      }
      value = children.map((l) => l.trim()).join(' ')
    }
    out[m[1]] = unquote(value).slice(0, 400)
  }
  for (const [key, value] of Object.entries(nested)) if (!(key in out)) out[key] = value
  return out
}

/** A Markdown file's first heading or line, when it has no front matter. */
function firstLine(text: string): string {
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
  const line = body.split(/\r?\n/).find((l) => l.trim().length > 0) ?? ''
  return line.replace(/^#+\s*/, '').trim().slice(0, 200)
}

function tilde(path: string, home: string): string {
  return path === home ? '~' : path.startsWith(home + '/') ? '~' + path.slice(home.length) : path
}

interface Settings { source: SettingSource; data: Json }

/** The settings Claude merges for a workspace, weakest first: user, project, local. */
async function settingsFor(places: ClaudePlaces, workspace: string): Promise<Settings[]> {
  const found: Settings[] = []
  const user = await readJson(join(places.configDir, 'settings.json'))
  if (user) found.push({ source: 'user', data: user })
  const project = await readJson(join(workspace, '.claude', 'settings.json'))
  if (project) found.push({ source: 'project', data: project })
  const local = await readJson(join(workspace, '.claude', 'settings.local.json'))
  if (local) found.push({ source: 'local', data: local })
  return found
}

function lastValue(settings: Settings[], read: (data: Json) => unknown): SetupValue | null {
  let found: SetupValue | null = null
  for (const s of settings) {
    const v = read(s.data)
    if (typeof v === 'string' && v) found = { value: v.slice(0, 120), source: s.source }
  }
  return found
}

function transportOf(config: unknown): string {
  const c = obj(config)
  if (typeof c.type === 'string' && c.type) return c.type.slice(0, 20)
  return typeof c.url === 'string' ? 'http' : 'stdio'
}

/** Server names of an MCP file: `{ mcpServers: {…} }` or the servers at the top. */
function serversOf(file: Json | null): [string, unknown][] {
  if (!file) return []
  const inner = obj(file.mcpServers)
  return Object.entries(Object.keys(inner).length ? inner : file).filter(([, v]) => v && typeof v === 'object').slice(0, MAX_LIST)
}

async function skillsIn(folder: string): Promise<{ name: string; description: string }[]> {
  const out: { name: string; description: string }[] = []
  for (const entry of await list(folder)) {
    if (entry.startsWith('.')) continue
    const text = await readText(join(folder, entry, 'SKILL.md'), 1024 * 1024)
    if (text === null) continue
    const front = frontMatter(text)
    out.push({ name: (front.name || entry).slice(0, 120), description: front.description || firstLine(text) })
  }
  return out
}

function hookCounts(hooks: unknown): [string, number][] {
  return Object.entries(obj(hooks))
    .map(([event, groups]): [string, number] => [
      event,
      (Array.isArray(groups) ? groups : []).reduce((n: number, g) => n + (Array.isArray(obj(g).hooks) ? (obj(g).hooks as unknown[]).length : 0), 0)
    ])
    .filter(([, n]) => n > 0)
}

interface InstalledPlugin { installPath: string }

function installedPlugin(index: Json | null, name: string, project: string): InstalledPlugin | null {
  const entries = (Array.isArray(obj(index?.plugins)[name]) ? (obj(index?.plugins)[name] as unknown[]) : []).map(obj)
  const pick =
    entries.find((e) => e.scope === 'local' && e.projectPath === project) ??
    entries.find((e) => e.scope === 'project' && e.projectPath === project) ??
    entries.find((e) => e.scope === 'user') ??
    entries[0]
  return typeof pick?.installPath === 'string' ? { installPath: pick.installPath } : null
}

/** Every markdown file Claude loads as instructions for this workspace, nearest last. */
async function instructionFiles(places: ClaudePlaces, workspace: string): Promise<{ path: string; label: string }[]> {
  const found: { path: string; label: string }[] = []
  const user = join(places.configDir, 'CLAUDE.md')
  if ((await size(user)) !== null) found.push({ path: user, label: 'user' })
  const dirs: string[] = []
  for (let dir = workspace, depth = 0; depth < 64; depth++) {
    dirs.unshift(dir)
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  for (const dir of dirs) {
    for (const name of ['CLAUDE.md', join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md']) {
      const path = join(dir, name)
      if (path === user) continue
      if ((await size(path)) !== null) found.push({ path, label: dir === workspace ? 'workspace' : 'parent' })
    }
  }
  return found
}

/** The memory folder of a project: Claude's folder for it, found by name. */
async function memoryFolder(places: ClaudePlaces, project: string): Promise<string | null> {
  const projects = join(places.configDir, 'projects')
  const name = projectFolderName(project)
  const exact = join(projects, name, 'memory')
  if ((await stat(exact).catch(() => null))?.isDirectory()) return exact
  // Long paths: Claude cuts the name and adds a hash. Taken only when exactly one folder fits.
  if (name.length > 200) {
    const fits = (await list(projects)).filter((d) => d.startsWith(name.slice(0, 200) + '-'))
    if (fits.length === 1) return join(projects, fits[0], 'memory')
  }
  return null
}

async function memoryFiles(places: ClaudePlaces, project: string): Promise<{ file: SetupFile; path: string }[]> {
  const folder = await memoryFolder(places, project)
  if (!folder) return []
  const out: { file: SetupFile; path: string }[] = []
  const names = (await list(folder)).filter((n) => n.endsWith('.md'))
  // The index first: it is what Claude reads at the start of every session.
  names.sort((a, b) => (a === 'MEMORY.md' ? -1 : b === 'MEMORY.md' ? 1 : a.localeCompare(b)))
  for (const name of names) {
    const path = join(folder, name)
    const info = await fileInfo(path)
    if (!info) continue
    const text = (await readText(path, 1024 * 1024)) ?? ''
    const front = frontMatter(text)
    out.push({
      path,
      file: {
        id: `m:${name}`,
        title: name === 'MEMORY.md' ? 'MEMORY.md' : front.name || name.replace(/\.md$/, ''),
        description: front.description || (name === 'MEMORY.md' ? '' : firstLine(text)),
        where: tilde(path, places.home),
        size: info.size,
        modifiedAt: info.modifiedAt,
        kind: name === 'MEMORY.md' ? '' : (front.type ?? '').slice(0, 40)
      }
    })
  }
  return out
}

export async function readClaudeSetup(workspace: string, places: ClaudePlaces = claudePlaces()): Promise<ClaudeSetup> {
  const project = await projectRoot(workspace)
  const settings = await settingsFor(places, workspace)
  const state = await readJson(places.stateFile)
  const entry = obj(obj(state?.projects)[project])

  // MCP servers: yours (every project), this project's own (in Claude's state file), the workspace's .mcp.json, and plugins'.
  const disabled = new Set(strings(entry.disabledMcpServers))
  const enabledJson = new Set([...strings(entry.enabledMcpjsonServers), ...settings.flatMap((s) => strings(s.data.enabledMcpjsonServers))])
  const disabledJson = new Set([...strings(entry.disabledMcpjsonServers), ...settings.flatMap((s) => strings(s.data.disabledMcpjsonServers))])
  const allJson = settings.some((s) => s.data.enableAllProjectMcpServers === true)
  const mcp: SetupMcp[] = []
  for (const [name, config] of serversOf({ mcpServers: state?.mcpServers })) mcp.push({ name, scope: 'user', transport: transportOf(config), state: disabled.has(name) ? 'off' : 'on' })
  for (const [name, config] of serversOf({ mcpServers: entry.mcpServers })) mcp.push({ name, scope: 'local', transport: transportOf(config), state: disabled.has(name) ? 'off' : 'on' })
  for (const [name, config] of serversOf(await readJson(join(workspace, '.mcp.json'))))
    mcp.push({ name, scope: 'project', transport: transportOf(config), state: disabledJson.has(name) || disabled.has(name) ? 'off' : enabledJson.has(name) || allJson ? 'on' : 'ask' })

  // Plugins: the last settings file that names one decides whether it is on.
  const pluginOn = new Map<string, boolean>()
  for (const s of settings) for (const [name, on] of Object.entries(obj(s.data.enabledPlugins))) if (typeof on === 'boolean') pluginOn.set(name, on)
  const index = await readJson(join(places.configDir, 'plugins', 'installed_plugins.json'))
  const plugins: SetupPlugin[] = []
  const skills: SetupSkill[] = []
  const hooks: SetupHook[] = []
  for (const s of settings) for (const [event, count] of hookCounts(s.data.hooks)) hooks.push({ event, count, source: s.source })
  for (const [full, on] of [...pluginOn].slice(0, MAX_LIST)) {
    const at = full.lastIndexOf('@')
    const name = at > 0 ? full.slice(0, at) : full
    const marketplace = at > 0 ? full.slice(at + 1) : ''
    const installed = installedPlugin(index, full, project)
    const plugin: SetupPlugin = { name, marketplace, on, installed: installed !== null, skills: 0, mcp: 0, hooks: 0 }
    plugins.push(plugin)
    if (!installed) continue
    const own = await skillsIn(join(installed.installPath, 'skills'))
    plugin.skills = own.length
    const manifest = await readJson(join(installed.installPath, '.claude-plugin', 'plugin.json'))
    const declared = manifest?.mcpServers
    const servers = [
      ...serversOf(await readJson(join(installed.installPath, '.mcp.json'))),
      ...(typeof declared === 'string' ? serversOf(await readJson(resolve(installed.installPath, declared))) : serversOf({ mcpServers: declared }))
    ]
    plugin.mcp = servers.length
    const pluginHooks = hookCounts(obj(await readJson(join(installed.installPath, 'hooks', 'hooks.json'))).hooks)
    plugin.hooks = pluginHooks.reduce((n, [, c]) => n + c, 0)
    if (!on) continue
    for (const skill of own) skills.push({ ...skill, source: 'plugin', plugin: name })
    for (const [server, config] of servers) {
      const key = `plugin:${name}:${server}`
      mcp.push({ name: server, scope: 'plugin', plugin: name, transport: transportOf(config), state: disabled.has(key) || disabled.has(server) ? 'off' : 'on' })
    }
    for (const [event, count] of pluginHooks) hooks.push({ event, count, source: 'plugin', plugin: name })
  }
  for (const skill of await skillsIn(join(workspace, '.claude', 'skills'))) skills.push({ ...skill, source: 'project' })
  for (const skill of await skillsIn(join(places.configDir, 'skills'))) skills.push({ ...skill, source: 'personal' })

  const instructions: SetupFile[] = []
  for (const [i, f] of (await instructionFiles(places, workspace)).entries()) {
    const info = await fileInfo(f.path)
    instructions.push({ id: `i:${i}:${f.path}`, title: f.path.split('/').pop() ?? f.path, description: f.label, where: tilde(f.path, places.home), size: info?.size ?? 0, modifiedAt: info?.modifiedAt ?? 0, kind: '' })
  }

  return {
    workspace,
    project,
    model: lastValue(settings, (d) => d.model),
    effort: lastValue(settings, (d) => d.effortLevel),
    permissionMode: lastValue(settings, (d) => obj(d.permissions).defaultMode),
    memory: (await memoryFiles(places, project)).map((m) => m.file),
    instructions,
    mcp,
    skills: skills.slice(0, MAX_LIST),
    plugins,
    hooks
  }
}

/**
 * The text of one memory or instruction file the setup lists, found again by its id: the panel
 * names a file, never a path, so only a file Claude itself would read can be shown.
 */
export async function readClaudeFile(workspace: string, kind: ClaudeFileKind, id: string, places: ClaudePlaces = claudePlaces()): Promise<{ text: string; truncated: boolean; modifiedAt: number } | null> {
  let path: string | null = null
  if (kind === 'memory') {
    path = (await memoryFiles(places, await projectRoot(workspace))).find((m) => m.file.id === id)?.path ?? null
  } else {
    const files = await instructionFiles(places, workspace)
    path = files.find((f, i) => `i:${i}:${f.path}` === id)?.path ?? null
  }
  if (!path) return null
  // Files above a few MB are not shown at all; the rest is cut to what a panel can show.
  const info = await stat(path).catch(() => null)
  if (!info?.isFile() || info.size > 8 * 1024 * 1024) return null
  const bytes = await readFile(path).catch(() => null)
  if (!bytes) return null
  return { text: new TextDecoder().decode(bytes.subarray(0, MAX_SHOWN_BYTES)), truncated: bytes.length > MAX_SHOWN_BYTES, modifiedAt: Math.round(info.mtimeMs) }
}

/** Words searched for at most, and files found at most. */
export const MAX_SEARCH_WORDS = 8
const MAX_HITS = 200
const SNIPPET = 140

/** The line holding `word`, cut to a short piece around it. */
function snippetOf(text: string, word: string): string {
  const line = text.split('\n').find((l) => l.toLowerCase().includes(word))?.trim() ?? ''
  if (line.length <= SNIPPET) return line
  const at = Math.max(0, line.toLowerCase().indexOf(word))
  const start = Math.max(0, Math.min(at - 50, line.length - SNIPPET))
  return `${start > 0 ? '…' : ''}${line.slice(start, start + SNIPPET).trim()}${start + SNIPPET < line.length ? '…' : ''}`
}

/**
 * The memory or instruction files the setup lists whose text holds every typed word (any case),
 * each with the line where the first word stands. Only those files are read; nothing is written.
 */
export async function searchClaudeFiles(workspace: string, kind: ClaudeFileKind, query: string, places: ClaudePlaces = claudePlaces()): Promise<ClaudeHit[]> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, MAX_SEARCH_WORDS)
  if (!words.length) return []
  const files =
    kind === 'memory'
      ? (await memoryFiles(places, await projectRoot(workspace))).map((m) => ({ id: m.file.id, path: m.path }))
      : (await instructionFiles(places, workspace)).map((f, i) => ({ id: `i:${i}:${f.path}`, path: f.path }))
  const hits: ClaudeHit[] = []
  for (const file of files) {
    const text = await readText(file.path, 1024 * 1024)
    if (!text) continue
    const lower = text.toLowerCase()
    if (!words.every((w) => lower.includes(w))) continue
    hits.push({ id: file.id, snippet: snippetOf(text, words[0]) })
    if (hits.length >= MAX_HITS) break
  }
  return hits
}

export type MemoryChange = { ok: true; modifiedAt: number; size: number } | { ok: false; reason: 'missing' | 'changed' | 'index' | 'too-large' | 'failed' }

/** The largest memory file saved from the panel. */
export const MAX_SAVED_BYTES = MAX_SHOWN_BYTES

/** A memory file the setup lists, still a plain file (not a link) where it was listed. */
async function memoryTarget(workspace: string, id: string, places: ClaudePlaces): Promise<{ path: string; name: string; folder: string } | null> {
  const found = (await memoryFiles(places, await projectRoot(workspace))).find((m) => m.file.id === id)
  if (!found) return null
  const info = await lstat(found.path).catch(() => null)
  if (!info?.isFile() || info.isSymbolicLink()) return null
  return { path: found.path, name: found.path.split('/').pop() ?? '', folder: dirname(found.path) }
}

/** Writes beside the file, then moves it over: a reader never sees half a file. */
async function replaceFile(path: string, text: string): Promise<void> {
  const temp = `${path}.agent-board-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.tmp`
  await writeFile(temp, text, { flag: 'wx', mode: 0o644 })
  try {
    await rename(temp, path)
  } catch (error) {
    await unlink(temp).catch(() => undefined)
    throw error
  }
}

/**
 * Saves a memory file's new text, found again by its id. Refused when the file changed since the
 * panel read it (`modifiedAt` differs): Claude may have written it meanwhile.
 */
export async function saveClaudeMemory(workspace: string, id: string, text: string, modifiedAt: number, places: ClaudePlaces = claudePlaces()): Promise<MemoryChange> {
  if (new TextEncoder().encode(text).length > MAX_SAVED_BYTES) return { ok: false, reason: 'too-large' }
  const target = await memoryTarget(workspace, id, places)
  if (!target) return { ok: false, reason: 'missing' }
  const before = await fileInfo(target.path)
  if (!before) return { ok: false, reason: 'missing' }
  if (before.modifiedAt !== modifiedAt) return { ok: false, reason: 'changed' }
  try {
    await replaceFile(target.path, text)
  } catch {
    return { ok: false, reason: 'failed' }
  }
  const after = await fileInfo(target.path)
  return after ? { ok: true, ...after } : { ok: false, reason: 'failed' }
}

/** Lines of MEMORY.md that point to `name`: `[title](name)` or `(./name)`. */
export function withoutPointer(index: string, name: string): { text: string; removed: number } {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pointer = new RegExp(`\\]\\((?:\\./)?${escaped}\\)`)
  const lines = index.split('\n')
  const kept = lines.filter((line) => !pointer.test(line))
  return { text: kept.join('\n'), removed: lines.length - kept.length }
}

/**
 * Deletes one memory file, found again by its id, and its pointer line in MEMORY.md. The index
 * itself is never deleted here.
 */
export async function deleteClaudeMemory(workspace: string, id: string, places: ClaudePlaces = claudePlaces()): Promise<{ ok: true; removedFromIndex: number } | { ok: false; reason: 'missing' | 'index' | 'failed' }> {
  const target = await memoryTarget(workspace, id, places)
  if (!target) return { ok: false, reason: 'missing' }
  if (target.name === 'MEMORY.md') return { ok: false, reason: 'index' }
  try {
    await unlink(target.path)
  } catch {
    return { ok: false, reason: 'failed' }
  }
  const indexPath = join(target.folder, 'MEMORY.md')
  const index = await readText(indexPath, MAX_SAVED_BYTES)
  if (index === null) return { ok: true, removedFromIndex: 0 }
  const { text, removed } = withoutPointer(index, target.name)
  if (removed) await replaceFile(indexPath, text).catch(() => undefined)
  return { ok: true, removedFromIndex: removed }
}
