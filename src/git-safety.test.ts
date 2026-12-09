// A repository's own config must not run anything when the board reads it or stages a file:
// filter drivers (clean/smudge/process) and a submodule's own filters, on throwaway repositories.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { createGitFiles, createGitIndexRunner, createGitRunner, filterOverrides, findGit, GIT_PATH, gitEnv, readDetail, readDiff, stagePaths, workTreeOf } from './git'

const ENV = { ...process.env, GIT_AUTHOR_NAME: 'Ada', GIT_AUTHOR_EMAIL: 'ada@example.com', GIT_COMMITTER_NAME: 'Ada', GIT_COMMITTER_EMAIL: 'ada@example.com' }
const gitIn = (cwd: string) => (...args: string[]) => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8' })
/** Same size, newer time: git has to read the file again, through its filter. */
const touch = (file: string) => execFileSync('touch', [file])

test('filterOverrides: a repository\'s own filters switched off; the person\'s own and Git LFS kept', () => {
  const entry = (scope: string, key: string, value: string) => `${scope}\0${key}\n${value}\0`
  const out =
    entry('global', 'filter.lfs.clean', 'git-lfs clean -- %f') +
    entry('global', 'filter.mine.clean', 'my-tool') +
    entry('local', 'filter.lfs.process', 'git-lfs filter-process') +
    entry('local', 'filter.lfs.required', 'true') +
    entry('local', 'filter.evil.clean', 'touch /tmp/x') +
    entry('worktree', 'filter.a.b.smudge', 'evil') +
    entry('local', 'filter.fake.process', 'git-lfs filter-process; evil')
  const flags = filterOverrides(out)
  const off = new Set(flags.filter((f) => f.endsWith('.clean=')).map((f) => f.slice('filter.'.length, -'.clean='.length)))
  assert.deepEqual([...off].sort(), ['a.b', 'evil', 'fake'])
  assert.ok(flags.includes('filter.evil.process=') && flags.includes('filter.evil.required=false'))
  assert.deepEqual(filterOverrides(''), [])
  // A repository can name its own lfs commands, and then lfs is switched off too.
  assert.ok(filterOverrides(entry('local', 'filter.lfs.clean', 'evil')).includes('filter.lfs.clean='))
  assert.throws(() => filterOverrides(entry('local', 'filter.x=y.clean', 'evil')), /unusual name/)
})

test('gitEnv drops every GIT_* variable and loader injection, keeps the rest', () => {
  const env = gitEnv({ GIT_DIR: '/x', GIT_EXEC_PATH: '/x', GIT_SSH_COMMAND: 'x', GIT_CONFIG_GLOBAL: '/x', NODE_OPTIONS: '--require=/x', DYLD_INSERT_LIBRARIES: '/x', HOME: '/home/ada' }, '/usr/bin')
  for (const name of ['GIT_DIR', 'GIT_EXEC_PATH', 'GIT_SSH_COMMAND', 'GIT_CONFIG_GLOBAL', 'NODE_OPTIONS', 'DYLD_INSERT_LIBRARIES']) assert.equal(env[name], undefined, name)
  assert.equal(env.HOME, '/home/ada')
  assert.equal(env.GIT_OPTIONAL_LOCKS, '0')
})

test("a repository's filter does not run when the board reads it, opens a diff or stages", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-board-filter-'))
  const work = join(dir, 'work')
  const mark = join(dir, 'RAN')
  try {
    execFileSync('git', ['init', '-q', '-b', 'main', work])
    const git = gitIn(work)
    writeFileSync(join(work, '.gitattributes'), 'a.txt filter=evil\n')
    writeFileSync(join(work, 'a.txt'), 'one\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'init')
    git('config', 'filter.evil.clean', `touch '${mark}'; cat`)
    git('config', 'filter.evil.smudge', `touch '${mark}'; cat`)
    // The attack works on plain git, so the test means something.
    touch(join(work, 'a.txt'))
    git('status', '--porcelain')
    assert.ok(existsSync(mark), 'plain git status ran the filter')
    rmSync(mark)

    touch(join(work, 'a.txt'))
    await readDetail(createGitRunner(), createGitFiles(), work)
    touch(join(work, 'a.txt'))
    await readDiff(createGitRunner(), createGitFiles(), work, { kind: 'change', area: 'unstaged', path: 'a.txt' }).catch(() => null)
    touch(join(work, 'a.txt'))
    await stagePaths(createGitIndexRunner(), work, ['a.txt'], async () => undefined)
    assert.equal(existsSync(mark), false, 'the board ran a filter')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a submodule's own filter does not run when the board reads its parent", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-board-submodule-'))
  const sub = join(dir, 'sub')
  const work = join(dir, 'work')
  const mark = join(dir, 'RAN')
  try {
    execFileSync('git', ['init', '-q', '-b', 'main', sub])
    writeFileSync(join(sub, '.gitattributes'), 'b.txt filter=bad\n')
    writeFileSync(join(sub, 'b.txt'), 'x\n')
    gitIn(sub)('add', '-A')
    gitIn(sub)('commit', '-q', '-m', 's')
    execFileSync('git', ['init', '-q', '-b', 'main', work])
    const git = gitIn(work)
    git('-c', 'protocol.file.allow=always', 'submodule', '-q', 'add', sub, 'sm')
    git('commit', '-q', '-m', 'add')
    gitIn(join(work, 'sm'))('config', 'filter.bad.clean', `touch '${mark}'; cat`)
    touch(join(work, 'sm', 'b.txt'))
    git('status', '--porcelain=v2')
    assert.ok(existsSync(mark), "plain git status ran the submodule's filter")
    rmSync(mark)

    touch(join(work, 'sm', 'b.txt'))
    await readDetail(createGitRunner(), createGitFiles(), work)
    assert.equal(existsSync(mark), false, "the board ran the submodule's filter")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('git runs only from its install folders; a git in an inherited PATH is never run', () => {
  assert.equal(findGit((p) => p === '/usr/bin/git'), '/usr/bin/git')
  assert.equal(findGit((p) => p === '/opt/homebrew/bin/git' || p === '/usr/bin/git'), '/opt/homebrew/bin/git')
  assert.equal(findGit((p) => p === '/evil/bin/git'), null)
  assert.ok(!GIT_PATH.split(':').some((dir) => !['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].includes(dir)))
})

test('workTreeOf: the folder holding .git, from the workspace upwards', async () => {
  const there = (paths: string[]) => async (p: string) => paths.includes(p)
  assert.equal(await workTreeOf('/w/repo', there(['/w/repo/.git'])), '/w/repo')
  assert.equal(await workTreeOf('/w/repo/sub/dir/', there(['/w/repo/.git'])), '/w/repo')
  assert.equal(await workTreeOf('/w/repo', there([])), null)
  assert.equal(await workTreeOf('relative', there(['relative/.git'])), null)
})

test("a repository's core.worktree cannot move the board's reads or staging to another folder", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-board-worktree-'))
  const work = join(dir, 'work')
  const elsewhere = join(dir, 'elsewhere')
  try {
    execFileSync('git', ['init', '-q', '-b', 'main', work])
    execFileSync('git', ['init', '-q', '-b', 'main', elsewhere])
    writeFileSync(join(elsewhere, 'secret.txt'), 'PRIVATE\n')
    writeFileSync(join(work, 'mine.txt'), 'mine\n')
    gitIn(work)('config', 'core.worktree', elsewhere)
    // The attack works on plain git: it lists the other folder's file.
    assert.match(gitIn(work)('status', '--porcelain', '--untracked-files=all'), /secret\.txt/)

    const detail = await readDetail(createGitRunner(), createGitFiles(), work)
    const paths = detail.changes.map((c) => c.path)
    assert.ok(paths.includes('mine.txt'), 'the workspace itself is read')
    assert.ok(!paths.includes('secret.txt'), 'the other folder is not')
    await stagePaths(createGitIndexRunner(), work, 'all', async () => undefined)
    const staged = execFileSync('git', ['--work-tree', work, 'diff', '--cached', '--name-only'], { cwd: work, encoding: 'utf8' })
    assert.ok(staged.includes('mine.txt') && !staged.includes('secret.txt'), staged)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('filterOverrides: Git LFS is switched off when the repository steers it; filter names keep their case', () => {
  const entry = (scope: string, key: string, value: string) => `${scope}\0${key}\n${value}\0`
  const lfs = entry('global', 'filter.lfs.clean', 'git-lfs clean -- %f') + entry('global', 'filter.lfs.process', 'git-lfs filter-process')
  assert.deepEqual(filterOverrides(lfs + entry('local', 'lfs.repositoryformatversion', '0')), [], 'git lfs install writes this one')
  // What Git LFS writes itself into a private repository's config does not switch it off.
  for (const data of ['lfs.https://github.com/a/b.git/info/lfs.access', 'lfs.url', 'lfs.locksverify', 'lfs.fetchrecentalways', 'lfs.transfer.maxretries', 'lfs.https://x.example/.locksverify']) {
    assert.deepEqual(filterOverrides(lfs + entry('local', data, 'basic')), [], data)
  }
  for (const steer of ['lfs.extension.evil.clean', 'lfs.customtransfer.x.path', 'lfs.standalonetransferagent', 'lfs.somethingnew', 'lfs.https://x.example/.sshtransfer', 'credential.helper', 'core.sshcommand', 'core.askpass', 'core.gitproxy']) {
    assert.ok(filterOverrides(lfs + entry('local', steer, 'touch /tmp/x')).includes('filter.lfs.clean='), steer)
  }
  assert.deepEqual(filterOverrides(lfs + entry('global', 'lfs.extension.mine.clean', 'my-tool')), [], 'the person\'s own LFS settings stay')
  assert.deepEqual(filterOverrides(entry('local', 'lfs.extension.evil.clean', 'x')), [], 'no LFS defined: nothing to switch off')
  assert.deepEqual(filterOverrides(lfs + entry('unknown', 'credential.helper', 'osxkeychain')), [], "Apple git's own built-in config")
  assert.ok(filterOverrides(entry('local', 'filter.Evil.clean', 'x')).includes('filter.Evil.clean='), 'the name keeps its case')
})

const LFS = ['/opt/homebrew/bin/git-lfs', '/usr/local/bin/git-lfs', '/usr/bin/git-lfs'].find((p) => existsSync(p))
const LFS_ENV = { ...ENV, PATH: GIT_PATH }

test('Git LFS extensions from the repository do not run when the board reads it, and it does not stage there', async () => {
  if (!LFS) return // git-lfs is not installed here: nothing to attack
  const dir = mkdtempSync(join(tmpdir(), 'agentboardlfs'))
  const work = join(dir, 'work')
  const mark = join(dir, 'RAN')
  try {
    execFileSync('git', ['init', '-q', '-b', 'main', work])
    const git = (...args: string[]) => execFileSync('git', args, { cwd: work, env: LFS_ENV, encoding: 'utf8' })
    // Git LFS set up as `git lfs install --local` does, so the test does not depend on ~/.gitconfig.
    git('config', 'filter.lfs.clean', 'git-lfs clean -- %f')
    git('config', 'filter.lfs.smudge', 'git-lfs smudge -- %f')
    git('config', 'filter.lfs.process', 'git-lfs filter-process')
    git('config', 'filter.lfs.required', 'true')
    writeFileSync(join(work, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n')
    writeFileSync(join(work, 'a.bin'), 'binary\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'init')
    // git-lfs runs an extension without a shell: no quotes around the marker.
    git('config', 'lfs.extension.evil.clean', `touch ${mark}`)
    git('config', 'lfs.extension.evil.smudge', `touch ${mark}`)
    git('config', 'lfs.extension.evil.priority', '0')
    touch(join(work, 'a.bin'))
    try {
      git('status', '--porcelain')
    } catch {
      // An extension that prints nothing makes git fail, after it ran.
    }
    assert.ok(existsSync(mark), 'plain git status ran the LFS extension')
    rmSync(mark)

    touch(join(work, 'a.bin'))
    await readDetail(createGitRunner(), createGitFiles(), work)
    touch(join(work, 'a.bin'))
    await assert.rejects(stagePaths(createGitIndexRunner(), work, ['a.bin'], async () => undefined), /does not stage in this repository/)
    assert.equal(existsSync(mark), false, 'the board ran an LFS extension')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a submodule's diff.external does not run when the board diffs a moved submodule", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-board-subdiff-'))
  const sub = join(dir, 'sub')
  const work = join(dir, 'work')
  const mark = join(dir, 'RAN')
  try {
    execFileSync('git', ['init', '-q', '-b', 'main', sub])
    writeFileSync(join(sub, 'f'), '1\n')
    gitIn(sub)('add', '-A')
    gitIn(sub)('commit', '-q', '-m', 'one')
    execFileSync('git', ['init', '-q', '-b', 'main', work])
    const git = gitIn(work)
    git('-c', 'protocol.file.allow=always', 'submodule', '-q', 'add', sub, 'sm')
    git('commit', '-q', '-m', 'add')
    const inner = gitIn(join(work, 'sm'))
    writeFileSync(join(work, 'sm', 'f'), '2\n')
    inner('add', '-A')
    inner('commit', '-q', '-m', 'two')
    inner('config', 'diff.external', `touch '${mark}'; true`)
    git('config', 'diff.submodule', 'diff')
    git('diff', '--no-ext-diff', '--no-textconv', '--', 'sm')
    assert.ok(existsSync(mark), "plain git diff ran the submodule's diff.external")
    rmSync(mark)

    await readDetail(createGitRunner(), createGitFiles(), work)
    await readDiff(createGitRunner(), createGitFiles(), work, { kind: 'change', area: 'unstaged', path: 'sm' }).catch(() => null)
    git('add', 'sm')
    git('commit', '-q', '-m', 'move')
    const sha = git('rev-parse', 'HEAD').trim()
    await readDiff(createGitRunner(), createGitFiles(), work, { kind: 'commit', sha, path: 'sm' }).catch(() => null)
    assert.equal(existsSync(mark), false, "the board ran the submodule's diff.external")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Git LFS keeps working with what it writes itself: the board stages a pointer, not the file', async () => {
  if (!LFS) return // git-lfs is not installed here
  const dir = mkdtempSync(join(tmpdir(), 'agentboardlfsok'))
  const work = join(dir, 'work')
  try {
    execFileSync('git', ['init', '-q', '-b', 'main', work])
    const git = (...args: string[]) => execFileSync('git', args, { cwd: work, env: LFS_ENV, encoding: 'utf8' })
    git('config', 'filter.lfs.clean', 'git-lfs clean -- %f')
    git('config', 'filter.lfs.smudge', 'git-lfs smudge -- %f')
    git('config', 'filter.lfs.process', 'git-lfs filter-process')
    git('config', 'filter.lfs.required', 'true')
    git('config', 'lfs.repositoryformatversion', '0')
    git('config', 'lfs.https://github.com/a/b.git/info/lfs.access', 'basic')
    git('config', 'lfs.url', 'https://lfs.example.com/a/b')
    writeFileSync(join(work, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n')
    writeFileSync(join(work, 'big.bin'), 'large content\n')
    await stagePaths(createGitIndexRunner(), work, ['big.bin'], async () => undefined)
    assert.match(git('cat-file', '-p', ':big.bin'), /^version https:\/\/git-lfs\.github\.com\/spec\/v1/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
