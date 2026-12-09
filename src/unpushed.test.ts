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
