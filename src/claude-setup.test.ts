import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { assert, test } from 'orca/testing'
import { deleteClaudeMemory, frontMatter, projectFolderName, readClaudeFile, readClaudeSetup, saveClaudeMemory, searchClaudeFiles, withoutPointer, type ClaudePlaces } from './claude-setup'

const SECRET = 'sk-live-do-not-show-123'

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

/** A home with Claude's files, a repository and a git worktree of it. */
function fixture(): { dir: string; places: ClaudePlaces; main: string; worktree: string } {
  const dir = mkdtempSync(join(tmpdir(), 'agent-board-claude-'))
  const home = join(dir, 'home')
  const config = join(home, '.claude')
  const main = join(dir, 'repo')
  const worktree = join(dir, 'worktrees', 'feature')
  mkdirSync(join(main, '.git', 'worktrees', 'feature'), { recursive: true })
  put(join(main, '.git', 'worktrees', 'feature', 'commondir'), '../..\n')
  put(join(worktree, '.git'), `gitdir: ${join(main, '.git', 'worktrees', 'feature')}\n`)
  put(join(config, 'settings.json'), JSON.stringify({
    model: 'opus', effortLevel: 'high', permissions: { defaultMode: 'acceptEdits' },
    env: { API_KEY: SECRET },
    enabledPlugins: { 'helper@market': true, 'quiet@market': false, 'missing@market': true },
    hooks: { Stop: [{ hooks: [{ type: 'command', command: `notify ${SECRET}` }, { type: 'command', command: 'b' }] }] }
  }))
  put(join(worktree, '.claude', 'settings.local.json'), JSON.stringify({ model: 'sonnet' }))
  put(join(home, '.claude.json'), JSON.stringify({
    mcpServers: { docs: { type: 'http', url: `https://x.example/?key=${SECRET}` }, mail: { command: 'mail-mcp', env: { TOKEN: SECRET } } },
    projects: { [main]: { mcpServers: { db: { command: 'db', args: [SECRET] } }, disabledMcpServers: ['mail'], enabledMcpjsonServers: ['shared'] } }
  }))
  put(join(worktree, '.mcp.json'), JSON.stringify({ mcpServers: { shared: { command: 's' }, fresh: { command: 'f' } } }))
  put(join(config, 'skills', 'writer', 'SKILL.md'), '---\nname: writer\ndescription: >\n  Writes clear\n  copy.\n---\n# Writer\n')
  put(join(worktree, '.claude', 'skills', 'deploy', 'SKILL.md'), '---\nname: deploy\ndescription: "Ships it"\n---\n')
  const helper = join(config, 'plugins', 'cache', 'market', 'helper', '1.0.0')
  const quiet = join(config, 'plugins', 'cache', 'market', 'quiet', '1.0.0')
  put(join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
    'helper@market': [{ scope: 'user', installPath: helper }],
    'quiet@market': [{ scope: 'user', installPath: quiet }]
  } }))
  put(join(helper, 'skills', 'lint', 'SKILL.md'), '---\nname: lint\ndescription: Lints\n---\n')
  put(join(helper, '.mcp.json'), JSON.stringify({ helperdb: { command: 'h' } }))
  put(join(helper, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'x' }] }] } }))
  put(join(quiet, 'skills', 'hidden', 'SKILL.md'), '---\nname: hidden\ndescription: Off\n---\n')
  const memory = join(config, 'projects', projectFolderName(main), 'memory')
  put(join(memory, 'MEMORY.md'), '- [Prefs](prefs.md) — short answers\n')
  put(join(memory, 'prefs.md'), '---\nname: prefs\ndescription: "Short \\"answers\\" in Indonesian"\nmetadata:\n  type: feedback\n  originSessionId: x\n---\nBody of the memory.\n')
  put(join(worktree, 'CLAUDE.md'), '# Rules\n')
  return { dir, places: { home, configDir: config, stateFile: join(home, '.claude.json') }, main, worktree }
}

test("a worktree's setup: memory of its main checkout, MCP by scope and state, skills, plugins, hooks", async () => {
  const { dir, places, main, worktree } = fixture()
  try {
    const setup = await readClaudeSetup(worktree, places)
    assert.equal(setup.project, main, 'memory and the project entry belong to the main checkout')
    assert.deepEqual(setup.model, { value: 'sonnet', source: 'local' }, 'the nearest settings file wins')
    assert.deepEqual(setup.effort, { value: 'high', source: 'user' })
    assert.deepEqual(setup.permissionMode, { value: 'acceptEdits', source: 'user' })
    assert.deepEqual(setup.memory.map((m) => [m.title, m.description, m.kind]), [['MEMORY.md', '', ''], ['prefs', 'Short "answers" in Indonesian', 'feedback']], 'the index first; quotes read, the kind from a nested map')
    assert.ok(setup.memory.every((m) => m.modifiedAt > 0), 'each file carries its date')
    assert.deepEqual(setup.mcp.map((m) => `${m.name}:${m.scope}:${m.transport}:${m.state}`), [
      'docs:user:http:on', 'mail:user:stdio:off', 'db:local:stdio:on', 'shared:project:stdio:on', 'fresh:project:stdio:ask', 'helperdb:plugin:stdio:on'
    ])
    assert.deepEqual(setup.skills.map((s) => `${s.source}:${s.name}`), ['plugin:lint', 'project:deploy', 'personal:writer'], "a plugin that is off brings no skills")
    assert.equal(setup.skills.find((s) => s.name === 'writer')?.description, 'Writes clear copy.', 'a folded description is joined')
    assert.deepEqual(setup.plugins.map((p) => `${p.name}:${p.on}:${p.installed}:${p.skills}:${p.mcp}:${p.hooks}`), ['helper:true:true:1:1:1', 'quiet:false:true:1:0:0', 'missing:true:false:0:0:0'])
    assert.deepEqual(setup.hooks.map((h) => `${h.event}:${h.count}:${h.source}`), ['Stop:2:user', 'SessionStart:1:plugin'])
    assert.deepEqual(setup.instructions.map((f) => [f.title, f.description]), [['CLAUDE.md', 'workspace']])
    assert.ok(!JSON.stringify(setup).includes(SECRET), 'no command, address, header, argument or key reaches the panel')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a file is read only by an id the setup listed, never by a path', async () => {
  const { dir, places, worktree } = fixture()
  try {
    const setup = await readClaudeSetup(worktree, places)
    const prefs = setup.memory.find((m) => m.title === 'prefs')
    assert.ok(prefs)
    assert.match((await readClaudeFile(worktree, 'memory', prefs.id, places))?.text ?? '', /Body of the memory/)
    assert.match((await readClaudeFile(worktree, 'instructions', setup.instructions[0].id, places))?.text ?? '', /# Rules/)
    assert.equal(await readClaudeFile(worktree, 'memory', 'm:../../settings.json', places), null)
    assert.equal(await readClaudeFile(worktree, 'instructions', `i:0:${join(places.configDir, 'settings.json')}`, places), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a plain folder is its own project; nothing set reads as empty', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-board-claude-empty-'))
  try {
    const places = { home: join(dir, 'home'), configDir: join(dir, 'home', '.claude'), stateFile: join(dir, 'home', '.claude.json') }
    mkdirSync(join(dir, 'folder'), { recursive: true })
    const setup = await readClaudeSetup(join(dir, 'folder'), places)
    assert.ok(setup.project.endsWith('/folder'))
    assert.deepEqual([setup.model, setup.memory, setup.mcp, setup.skills, setup.plugins, setup.hooks], [null, [], [], [], [], []])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("Claude's folder names and front matter", () => {
  assert.equal(projectFolderName('/Users/a/my.proj_x'), '-Users-a-my-proj-x')
  assert.deepEqual(frontMatter("---\nname: 'a'\ndescription: |\n  one\n  two\n---\nbody"), { name: 'a', description: 'one two' })
  assert.deepEqual(frontMatter('no front matter'), {})
})

test('a memory file is saved only as it was read, and deleted with its line in MEMORY.md; the index stays', async () => {
  const { dir, places, main, worktree } = fixture()
  try {
    const memory = join(places.configDir, 'projects', projectFolderName(main), 'memory')
    const prefs = (await readClaudeSetup(worktree, places)).memory.find((m) => m.title === 'prefs')!
    const read = await readClaudeFile(worktree, 'memory', prefs.id, places)
    assert.ok(read)
    assert.deepEqual(await saveClaudeMemory(worktree, prefs.id, 'new', read.modifiedAt - 1000, places), { ok: false, reason: 'changed' }, 'a file Claude wrote meanwhile is not overwritten')
    const saved = await saveClaudeMemory(worktree, prefs.id, '---\nname: prefs\n---\nShorter.\n', read.modifiedAt, places)
    assert.equal(saved.ok, true)
    assert.equal(readFileSync(join(memory, 'prefs.md'), 'utf8'), '---\nname: prefs\n---\nShorter.\n')
    assert.equal((await saveClaudeMemory(worktree, 'm:../../settings.json', 'x', 0, places)).ok, false, 'only a listed file')
    assert.deepEqual(await deleteClaudeMemory(worktree, 'm:MEMORY.md', places), { ok: false, reason: 'index' })
    assert.deepEqual(await deleteClaudeMemory(worktree, prefs.id, places), { ok: true, removedFromIndex: 1 })
    assert.ok(!existsSync(join(memory, 'prefs.md')))
    assert.equal(readFileSync(join(memory, 'MEMORY.md'), 'utf8'), '', 'its pointer line went with it')
    // A memory file that is a link to somewhere else is neither saved nor deleted.
    writeFileSync(join(dir, 'outside.md'), 'keep')
    symlinkSync(join(dir, 'outside.md'), join(memory, 'link.md'))
    const link = (await readClaudeSetup(worktree, places)).memory.find((m) => m.title === 'link')!
    assert.equal((await deleteClaudeMemory(worktree, link.id, places)).ok, false)
    assert.equal((await saveClaudeMemory(worktree, link.id, 'x', link.modifiedAt, places)).ok, false)
    assert.equal(readFileSync(join(dir, 'outside.md'), 'utf8'), 'keep')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("MEMORY.md pointers: only the deleted file's lines go", () => {
  const index = '- [A](a.md) — one\n- [B](./b.md) — two\n- [Ab](ab.md) — three\nplain line'
  assert.deepEqual(withoutPointer(index, 'b.md'), { text: '- [A](a.md) — one\n- [Ab](ab.md) — three\nplain line', removed: 1 })
  assert.deepEqual(withoutPointer(index, 'a.md'), { text: '- [B](./b.md) — two\n- [Ab](ab.md) — three\nplain line', removed: 1 })
})

test('the filter of Memory and CLAUDE.md also finds words inside the files, with the line they stand in', async () => {
  const { dir, places, main, worktree } = fixture()
  try {
    const memory = join(places.configDir, 'projects', projectFolderName(main), 'memory')
    const long = `${'x '.repeat(80)}the Demo checkout at demo.pxp.io/dropin has a card field ${'y '.repeat(80)}`
    put(join(memory, 'release.md'), `---\nname: release\ndescription: Released 0.24\n---\nTried it.\n${long}\n`)
    const listed = await readClaudeSetup(worktree, places)
    const release = listed.memory.find((m) => m.title === 'release')!
    const hits = await searchClaudeFiles(worktree, 'memory', 'DEMO card', places)
    assert.deepEqual(hits.map((h) => h.id), [release.id], 'any case; every word, anywhere in the file')
    assert.ok(hits[0].snippet.startsWith('…') && hits[0].snippet.endsWith('…'), 'a long line is cut around the word')
    assert.match(hits[0].snippet, /the Demo checkout at demo\.pxp\.io/)
    assert.ok(hits[0].snippet.length <= 142)
    assert.deepEqual(await searchClaudeFiles(worktree, 'memory', 'demo nowhere', places), [], 'a word missing: no hit')
    assert.deepEqual((await searchClaudeFiles(worktree, 'memory', 'body', places)).map((h) => h.id), [listed.memory.find((m) => m.title === 'prefs')!.id])
    assert.deepEqual(await searchClaudeFiles(worktree, 'memory', '   ', places), [])
    const rules = await searchClaudeFiles(worktree, 'instructions', 'rules', places)
    assert.deepEqual(rules.map((h) => h.id), listed.instructions.filter((f) => f.where.endsWith('feature/CLAUDE.md')).map((f) => f.id))
    assert.equal(rules[0].snippet, '# Rules')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
