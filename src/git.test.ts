import { assert, test } from 'orca/testing'
import { assertGitRead, assertIndexCommand, gitEnv, isBranchRef, parseRefs, parseWorktrees, readBranches, stagePaths, unstagePaths, isRepoPath, parseDecorations, parseLog, parseNameStatus, parseNumstat, parseStatus, readCommit, readDetail, readDiff, readSummary, truncateDiff, type GitFiles, type GitRunner } from './git'

const SHA1 = 'a'.repeat(40)
const SHA2 = 'b'.repeat(40)
const noFiles: GitFiles = { countLines: async () => 3, untrackedDiff: async (_full, path) => truncateDiff(`diff --git a/${path} b/${path}\n@@ -0,0 +1 @@\n+new`) }

test('status: the branch line, and changes as Source Control lists them', () => {
  const out = [
    `# branch.oid ${SHA1}`,
    '# branch.head main',
    '# branch.upstream origin/main',
    '# branch.ab +2 -1',
    '1 .M N... 100644 100644 100644 h1 h2 src/a b.ts',
    '1 MM N... 100644 100644 100644 h1 h2 src/both.ts',
    '2 R. N... 100644 100644 100644 h1 h2 R100 new.ts',
    'old.ts',
    'u UU N... 100644 100644 100644 100644 h1 h2 h3 clash.ts',
    '? notes.md',
    ''
  ].join('\0')
  const { branch, changes } = parseStatus(out)
  assert.deepEqual(branch, { oid: SHA1, head: 'main', upstream: 'origin/main', ahead: 2, behind: 1 })
  assert.deepEqual(changes, [
    { area: 'unstaged', status: 'M', path: 'src/a b.ts' },
    { area: 'staged', status: 'M', path: 'src/both.ts' },
    { area: 'unstaged', status: 'M', path: 'src/both.ts' },
    { area: 'staged', status: 'R', path: 'new.ts', oldPath: 'old.ts' },
    { area: 'unstaged', status: 'X', path: 'clash.ts', conflict: true },
    { area: 'untracked', status: 'U', path: 'notes.md' }
  ])
  assert.deepEqual(parseStatus('# branch.oid (initial)\0# branch.head (detached)\0').branch, { oid: null, head: null, upstream: null, ahead: 0, behind: 0 })
})

test('log, refs, name-status and numstat read as Commits Mini reads them', () => {
  const log = `${SHA1}\x1fa1b2c3d\x1fAdd the RAM chip\x1f1796600000\x1fAda\x1f${SHA2}\x1fHEAD -> refs/heads/main, refs/remotes/origin/main, tag: refs/tags/v1\x1e\n${SHA2}\x1fb2c3d4e\x1fStart\x1f1796590000\x1fAda\x1f\x1f\x1e`
  const commits = parseLog(log)
  assert.equal(commits.length, 2)
  assert.deepEqual(commits[0].parents, [SHA2])
  assert.deepEqual(commits[0].refs, [
    { name: 'main', kind: 'head' },
    { name: 'origin/main', kind: 'remote' },
    { name: 'v1', kind: 'tag' }
  ])
  assert.equal(commits[1].at, 1796590000000)
  assert.deepEqual(parseDecorations('refs/remotes/origin/HEAD, refs/stash'), [])
  assert.deepEqual(parseNameStatus(['M', 'a.ts', 'R100', 'old.ts', 'new.ts', ''].join('\0')), [
    { status: 'M', path: 'a.ts' },
    { status: 'R', path: 'new.ts', oldPath: 'old.ts' }
  ])
  const counts = parseNumstat(['3\t1\ta.ts', '-\t-\timg.png', '2\t0\t', 'old.ts', 'new.ts', ''].join('\0'))
  assert.deepEqual(counts.get('a.ts'), { added: 3, removed: 1 })
  assert.deepEqual(counts.get('img.png'), { added: null, removed: null })
  assert.deepEqual(counts.get('new.ts'), { added: 2, removed: 0 })
})

/** A fake git: answers by subcommand, and records what ran. */
function fakeGit(answers: Record<string, string | Error>): GitRunner & { calls: string[][] } {
  const calls: string[][] = []
  const run = (async (_cwd: string, args: string[]) => {
    assertGitRead(args)
    calls.push(args)
    const key = args[0] === 'diff' && args.includes('--cached') ? 'diff-cached' : args[0] === 'log' && args.includes('-1') ? 'log-1' : args[0]
    const answer = answers[key] ?? ''
    if (answer instanceof Error) throw answer
    return answer
  }) as GitRunner & { calls: string[][] }
  run.calls = calls
  return run
}

test('the preview: changes with line counts (untracked counted from the file), commits with one more to tell there are more', async () => {
  const git = fakeGit({
    status: [`# branch.oid ${SHA1}`, '# branch.head main', '1 .M N... 1 1 1 h h a.ts', '1 M. N... 1 1 1 h h b.ts', '? new.ts', ''].join('\0'),
    diff: ['4\t2\ta.ts', ''].join('\0'),
    'diff-cached': ['1\t0\tb.ts', ''].join('\0'),
    log: `${SHA1}\x1fa\x1fOne\x1f1\x1fR\x1f${SHA2}\x1f\x1e${SHA2}\x1fb\x1fTwo\x1f1\x1fR\x1f\x1f\x1e`
  })
  const detail = await readDetail(git, noFiles, '/work/w1', 1)
  assert.deepEqual(detail.changes, [
    { area: 'unstaged', status: 'M', path: 'a.ts', added: 4, removed: 2 },
    { area: 'staged', status: 'M', path: 'b.ts', added: 1, removed: 0 },
    { area: 'untracked', status: 'U', path: 'new.ts', added: 3, removed: 0 }
  ])
  assert.equal(detail.commits.length, 1)
  assert.equal(detail.hasMore, true)
  assert.deepEqual(detail.summary, { branch: 'main', head: SHA1, upstream: null, ahead: 0, behind: 0, files: 3 })
  assert.ok(git.calls.some((args) => args[0] === 'log' && args.includes('--topo-order') && args.at(-1) === '--'))

  // Before the first commit, no log is read.
  const fresh = fakeGit({ status: ['# branch.oid (initial)', '# branch.head main', '? a.ts', ''].join('\0') })
  const empty = await readDetail(fresh, noFiles, '/work/w2')
  assert.deepEqual(empty.commits, [])
  assert.ok(!fresh.calls.some((args) => args[0] === 'log'))
  assert.equal(await readSummary(fakeGit({ status: new Error('not a git repository') }), '/x'), null)
})

test('a commit: its full message and files; a diff: by area or commit, untracked only when git lists it', async () => {
  const git = fakeGit({
    'log-1': `${SHA1}\x1fAda\x1f1796600000\x1f${SHA2}\x1fAdd the chip\n\nWhy it helps.\n`,
    'diff-tree': ['M', 'a.ts', ''].join('\0'),
    diff: 'diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-old\n+new\n',
    status: ['? new.ts', ''].join('\0')
  })
  const commit = await readCommit(git, '/w', SHA1)
  assert.equal(commit.subject, 'Add the chip')
  assert.equal(commit.body, 'Why it helps.')
  assert.equal(commit.files[0].path, 'a.ts')
  // A commit's file list never runs a program the repository names (diff.external, a textconv driver).
  for (const args of git.calls.filter((call) => call[0] === 'diff-tree')) assert.ok(args.includes('--no-ext-diff') && args.includes('--no-textconv'), args.join(' '))
  const diff = await readDiff(git, noFiles, '/w', { kind: 'change', area: 'unstaged', path: 'a.ts' })
  assert.ok(diff.text.includes('+new'))
  assert.deepEqual(git.calls.at(-1), ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M', '--', 'a.ts'])
  assert.ok((await readDiff(git, noFiles, '/w', { kind: 'change', area: 'untracked', path: 'new.ts' })).text.includes('+new'))
  await assert.rejects(readDiff(git, noFiles, '/w', { kind: 'change', area: 'untracked', path: 'other.ts' }))
  await assert.rejects(readDiff(git, noFiles, '/w', { kind: 'change', area: 'unstaged', path: '../../etc/passwd' }))
  await assert.rejects(readCommit(git, '/w', 'HEAD; rm -rf'))
})

test('git runs only reads; paths stay inside the repository', () => {
  assertGitRead(['status', '--porcelain=v2', '-z'])
  assertGitRead(['diff', '--no-ext-diff', '--', '--output=x'])
  assert.throws(() => assertGitRead(['commit', '-m', 'x']))
  assert.throws(() => assertGitRead(['checkout', 'main']))
  assert.throws(() => assertGitRead(['diff', '--output=/tmp/x']))
  assert.throws(() => assertGitRead(['diff', '--ext-diff']))
  assert.throws(() => assertGitRead(['diff', '--no-index', '/etc/passwd']))
  assert.ok(isRepoPath('src/a.ts'))
  for (const bad of ['', '/etc/passwd', '../x', 'a/../../x', '-rf', 'C:\\x']) assert.equal(isRepoPath(bad), false, bad)
  assert.deepEqual(truncateDiff('a\nb\nc\n', 4), { text: 'a\nb', truncated: true, shownLines: 2, totalLines: 3 })
})

test('staging runs only add -A, restore --staged and rm --cached, with paths after --; retries a held index', async () => {
  assertIndexCommand(['add', '-A'])
  assertIndexCommand(['add', '-A', '--', 'a.ts'])
  assertIndexCommand(['restore', '--staged', '--', '.'])
  assertIndexCommand(['rm', '--cached', '-r', '-q', '--', 'a.ts'])
  for (const bad of [['commit', '-m', 'x'], ['restore', '--', 'a.ts'], ['restore', '--staged'], ['add', '-A', '--', '../x'], ['rm', '--', 'a.ts'], ['reset', '--hard'], ['checkout', '--', 'a.ts']]) {
    assert.throws(() => assertIndexCommand(bad))
  }
  const writes: string[][] = []
  let held = 1
  const write: GitRunner = async (_cwd, args) => {
    if (held-- > 0) throw new Error("Unable to create '/w/.git/index.lock': File exists.")
    writes.push(args)
    return ''
  }
  const wait = async () => {}
  await stagePaths(write, '/w', ['a.ts', 'b c.ts'], wait)
  assert.deepEqual(writes, [['add', '-A', '--', 'a.ts', 'b c.ts']])
  const born: GitRunner = async () => [`# branch.oid ${SHA1}`, ''].join('\0')
  const unborn: GitRunner = async () => ['# branch.oid (initial)', ''].join('\0')
  await unstagePaths(born, write, '/w', ['a.ts'], wait)
  await unstagePaths(unborn, write, '/w', 'all', wait)
  assert.deepEqual(writes.slice(1), [['restore', '--staged', '--', 'a.ts'], ['rm', '--cached', '-r', '-q', '--', '.']])
  await assert.rejects(stagePaths(write, '/w', ['/etc/passwd'], wait))
})

test('git runs where the card says: variables that point it elsewhere or name a program are not inherited', () => {
  const env = gitEnv(
    { HOME: '/Users/x', GIT_DIR: '/other/.git', GIT_WORK_TREE: '/other', GIT_INDEX_FILE: '/other/index', GIT_EXTERNAL_DIFF: '/bin/evil', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.pager', GIT_CONFIG_VALUE_0: 'evil', GIT_AUTHOR_NAME: 'Ada' },
    '/usr/bin'
  )
  for (const gone of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_EXTERNAL_DIFF', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) assert.equal(env[gone], undefined, gone)
  assert.equal(env.HOME, '/Users/x')
  // Every GIT_* variable goes, harmless ones too: the board never commits.
  assert.equal(env.GIT_AUTHOR_NAME, undefined)
  assert.equal(env.PATH, '/usr/bin')
  assert.equal(env.GIT_OPTIONAL_LOCKS, '0')
  assert.equal(env.GIT_LITERAL_PATHSPECS, '1')
})

test('odd requests from the panel are refused or read as the default, never passed to git as they are', async () => {
  const calls: string[][] = []
  const run: GitRunner = async (_cwd, args) => {
    calls.push(args)
    if (args[0] === 'status') return [`# branch.oid ${SHA1}`, '# branch.head main', ''].join('\0')
    return ''
  }
  const files: GitFiles = { countLines: async () => null, untrackedDiff: async () => ({ text: '', truncated: false, shownLines: 0, totalLines: 0 }) }
  await readDetail(run, files, '/w', Number.NaN)
  const log = calls.find((args) => args[0] === 'log')!
  assert.equal(log[log.indexOf('-n') + 1], '31', 'a limit that is not a number is the first page')
  await assert.rejects(readDiff(run, files, '/w', null as never))
  await assert.rejects(readDiff(run, files, '/w', { kind: 'commit', sha: 'HEAD; rm -rf /', path: 'a.ts' }))
  await assert.rejects(readDiff(run, files, '/w', { kind: 'change', area: 'unstaged', path: 'a.ts', oldPath: '--output=/tmp/x' }))
})

test('numstat: a path may hold tabs and line breaks', () => {
  const counts = parseNumstat(['3\t1\ta\tb.txt', '-\t-\tbin', '2\t0\t', 'old name', 'new\nname', ''].join('\0'))
  assert.deepEqual(counts.get('a\tb.txt'), { added: 3, removed: 1 })
  assert.deepEqual(counts.get('bin'), { added: null, removed: null })
  assert.deepEqual(counts.get('new\nname'), { added: 2, removed: 0 })
  assert.equal(counts.size, 3)
})

test('branches and worktrees, as Commits Mini lists them: read only, nothing checked out', async () => {
  const US = '\x1f'
  const refs = [
    ['refs/heads/main', 'main', '*', '', 'origin/main', 'ahead 2, behind 1', '1700000000', 'Last on main', '/work/repo'],
    ['refs/heads/feat', 'feat', ' ', '', 'origin/feat', 'gone', '1690000000', 'Feature', '/work/repo-feat'],
    ['refs/remotes/origin/HEAD', 'origin', ' ', 'refs/remotes/origin/main', '', '', '1700000000', '', ''],
    ['refs/remotes/origin/main', 'origin/main', ' ', '', '', '', '1699999999', 'Remote main', ''],
    ['refs/tags/v1', 'v1', ' ', '', '', '', '1', '', '']
  ]
    .map((r) => r.join(US))
    .join('\n')
  assert.deepEqual(parseRefs(refs, '/work/repo/'), [
    { ref: 'refs/heads/main', name: 'main', remote: false, current: true, upstream: 'origin/main', ahead: 2, behind: 1, at: 1700000000000, subject: 'Last on main' },
    { ref: 'refs/heads/feat', name: 'feat', remote: false, current: false, upstream: 'origin/feat', gone: true, at: 1690000000000, subject: 'Feature', worktree: '/work/repo-feat' },
    { ref: 'refs/remotes/origin/main', name: 'origin/main', remote: true, current: false, at: 1699999999000, subject: 'Remote main' }
  ])
  const trees = parseWorktrees(
    ['worktree /work/repo', `HEAD ${SHA1}`, 'branch refs/heads/main', '', 'worktree /work/repo-feat', `HEAD ${SHA2}`, 'detached', 'locked', '', 'worktree /work/old', `HEAD ${SHA2}`, 'branch refs/heads/old', 'prunable gitdir file points to non-existent location', ''].join('\n'),
    '/work/repo'
  )
  assert.deepEqual(
    trees.map((t) => [t.path, t.branch, t.head, t.current, t.locked, t.prunable]),
    [
      ['/work/repo', 'refs/heads/main', SHA1, true, false, false],
      ['/work/repo-feat', null, SHA2, false, true, false],
      ['/work/old', 'refs/heads/old', SHA2, false, false, true]
    ]
  )

  const git = fakeGit({ 'for-each-ref': refs, worktree: `worktree /work/repo\nHEAD ${SHA1}\nbranch refs/heads/main\n` })
  const listed = await readBranches(git, '/work/repo')
  assert.equal(listed.branches.length, 3)
  assert.equal(listed.worktrees.length, 1)
  assert.equal(listed.truncated, false)
  assert.deepEqual(git.calls.map((c) => c[0]), ['for-each-ref', 'worktree'])
  assert.deepEqual(git.calls[1], ['worktree', 'list', '--porcelain'])

  // Only `git worktree list` runs; adding, moving or removing one is refused.
  for (const sub of ['add', 'remove', 'move', 'prune', 'lock', 'repair']) assert.throws(() => assertGitRead(['worktree', sub, 'x']))
  assert.throws(() => assertGitRead(['checkout', 'main']))
  assert.throws(() => assertGitRead(['switch', 'main']))
})

test("another branch's commits: only a full branch name or a commit is read, never an option or a range", async () => {
  const git = fakeGit({ status: [`# branch.oid ${SHA1}`, '# branch.head main', ''].join('\0'), log: `${SHA2}\x1fb\x1fOn feat\x1f1\x1fR\x1f\x1f\x1e` })
  const detail = await readDetail(git, noFiles, '/w', 30, 'refs/heads/feat')
  assert.deepEqual(detail.commits.map((c) => c.subject), ['On feat'])
  const log = git.calls.find((c) => c[0] === 'log')!
  assert.deepEqual(log.slice(-2), ['refs/heads/feat', '--'])
  assert.equal(detail.summary.branch, 'main', 'the workspace stays on its branch')
  await readDetail(git, noFiles, '/w', 30, SHA2)
  for (const bad of ['--output=x', 'main', 'refs/heads/a..b', 'refs/heads/a~1', 'refs/tags/v1', 'refs/heads/x.lock', 'HEAD@{1}']) {
    assert.equal(isBranchRef(bad), false, bad)
    await assert.rejects(() => readDetail(git, noFiles, '/w', 30, bad), /not a branch/)
  }
  assert.equal(isBranchRef('refs/remotes/origin/feat/v1.6.0-monitoring'), true)
})
