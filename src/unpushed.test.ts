import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { createGitFiles, createGitRunner, readDetail } from './git'

/** A throwaway repository with a remote: one commit pushed, one not. */
function repoWithRemote(): { dir: string; work: string; git: (...args: string[]) => string } {
  const dir = mkdtempSync(join(tmpdir(), 'agent-board-unpushed-'))
  const work = join(dir, 'work')
  const env = { ...process.env, GIT_AUTHOR_NAME: 'Ada', GIT_AUTHOR_EMAIL: 'ada@example.com', GIT_COMMITTER_NAME: 'Ada', GIT_COMMITTER_EMAIL: 'ada@example.com' }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: work, env, encoding: 'utf8' })
  execFileSync('git', ['init', '-q', '--bare', join(dir, 'remote.git')])
  execFileSync('git', ['init', '-q', '-b', 'main', work])
  return { dir, work, git }
}

test('commits on no remote branch are marked unpushed; a repository without a remote marks none', async () => {
  const { dir, work, git } = repoWithRemote()
  try {
    writeFileSync(join(work, 'a.txt'), 'one\n')
    git('add', 'a.txt')
    git('commit', '-q', '-m', 'Pushed')
    // No remote yet: nothing to push to, nothing marked.
    const alone = await readDetail(createGitRunner(), createGitFiles(), work)
    assert.deepEqual(alone.commits.map((c) => c.unpushed ?? false), [false])

    git('remote', 'add', 'origin', join(dir, 'remote.git'))
    git('push', '-q', 'origin', 'main')
    writeFileSync(join(work, 'a.txt'), 'two\n')
    git('commit', '-q', '-am', 'Local only')
    const detail = await readDetail(createGitRunner(), createGitFiles(), work)
    assert.deepEqual(detail.commits.map((c) => [c.subject, c.unpushed ?? false]), [['Local only', true], ['Pushed', false]])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a file's history: only the commits that changed it, through a rename; odd paths refused", async () => {
  const { dir, work, git } = repoWithRemote()
  try {
    writeFileSync(join(work, 'old.txt'), 'one\n')
    writeFileSync(join(work, 'other.txt'), 'x\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'Add both')
    writeFileSync(join(work, 'other.txt'), 'y\n')
    git('commit', '-q', '-am', 'Only the other')
    git('mv', 'old.txt', 'new.txt')
    git('commit', '-q', '-m', 'Rename')
    writeFileSync(join(work, 'new.txt'), 'two\n')
    git('commit', '-q', '-am', 'Edit the renamed one')
    const run = createGitRunner()
    const detail = await readDetail(run, createGitFiles(), work, 30, undefined, 'new.txt')
    assert.deepEqual(detail.commits.map((c) => c.subject), ['Edit the renamed one', 'Rename', 'Add both'])
    for (const bad of ['../x', '/etc/passwd', '--output=/tmp/x', 'a\0b']) {
      await assert.rejects(readDetail(run, createGitFiles(), work, 30, undefined, bad), /not a file path/)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
