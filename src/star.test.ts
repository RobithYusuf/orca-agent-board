import { assert, test } from 'orca/testing'
import { createStar, ghPlaces, STAR_ARGS, starAccepted } from './star'
import { REPOSITORY } from './protocol'

test('the star goes to this plugin\'s own repository on github.com, and only a 204 counts', () => {
  assert.deepEqual([...STAR_ARGS], ['api', '--hostname', 'github.com', '--include', '--method', 'PUT', '-H', 'Accept: application/vnd.github+json', `/user/starred/${REPOSITORY}`])
  assert.equal(REPOSITORY, 'RobithYusuf/orca-agent-board')
  assert.ok(starAccepted('HTTP/2.0 204 No Content\r\nDate: x\r\n'))
  assert.ok(starAccepted('\nHTTP/1.1 204 No Content'))
  for (const other of ['HTTP/2.0 401 Unauthorized', 'HTTP/2.0 404 Not Found', 'HTTP/2.0 2040', '', 'ok', null, 204]) assert.equal(starAccepted(other), false)
})

test('where gh is looked for: absolute PATH folders first, then the usual places', () => {
  assert.deepEqual(ghPlaces('darwin', '/custom/bin:relative/bin::/opt/homebrew/bin/', '/Users/x'), ['/custom/bin/gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh', '/Users/x/.local/bin/gh'])
  assert.deepEqual(ghPlaces('win32', 'C:\\Tools;bin;D:\\gh\\', undefined), ['C:\\Tools\\gh.exe', 'D:\\gh\\gh.exe'])
})

test('a press stars once, with fixed arguments; without gh or without a 204 it reports false', async () => {
  const calls: { file: string; args: readonly string[]; env: Record<string, string | undefined> }[] = []
  let answer = 'HTTP/2.0 204 No Content\r\n'
  const exec = async (file: string, args: readonly string[], env: Record<string, string | undefined>) => {
    calls.push({ file, args, env })
    await new Promise((r) => setTimeout(r, 5))
    if (answer === 'throw') throw new Error('gh: not logged in')
    return answer
  }
  let clock = 0
  let installed = true
  const star = createStar({ platform: 'darwin', env: { PATH: '/usr/bin', GH_DEBUG: 'api', HOME: '/Users/x' }, home: '/Users/x', exists: (file) => installed && file === '/opt/homebrew/bin/gh', exec, now: () => clock })
  assert.equal(star.available(), true)
  assert.equal(calls.length, 0, 'looking for gh sends nothing')
  const [a, b] = await Promise.all([star.star(), star.star()])
  assert.ok(a && b)
  assert.equal(calls.length, 1, 'two presses at once are one call')
  assert.equal(calls[0].file, '/opt/homebrew/bin/gh')
  assert.deepEqual([...calls[0].args], [...STAR_ARGS])
  assert.equal(calls[0].env.GH_PROMPT_DISABLED, '1')
  assert.equal(calls[0].env.GH_DEBUG, undefined)
  answer = 'HTTP/2.0 401 Unauthorized\r\n'
  assert.equal(await star.star(), false)
  answer = 'throw'
  assert.equal(await star.star(), false)
  installed = false
  assert.equal(star.available(), true, 'remembered for a minute')
  assert.equal(await star.star(), false)
  assert.equal(calls.length, 3, 'no gh, no call')
  clock += 60000
  assert.equal(star.available(), false)
})
