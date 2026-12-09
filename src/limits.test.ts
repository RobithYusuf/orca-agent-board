import { assert, test } from 'orca/testing'
import { bounded, MAX_LIST, MAX_REQUEST_CHARS, stringList, text, tooLarge } from './limits'
import { normalizeConfig } from './board'
import { childEnv, systemFirst } from './child-env'

test('a request too large to read is refused before the handler runs', () => {
  let ran = 0
  const handler = bounded((input: { paths: string[] }) => (ran++, input.paths.length))
  assert.equal(handler({ paths: ['a'] }), 1)
  assert.throws(() => handler({ paths: Array.from({ length: 1 }, () => 'x'.repeat(MAX_REQUEST_CHARS)) }), /too large/)
  assert.equal(ran, 1)
  const loop: Record<string, unknown> = {}
  loop.self = loop
  assert.equal(tooLarge(loop), true, 'what cannot be written as JSON is refused too')
})

test('lists and strings from the panel: too many items refused, odd items dropped', () => {
  assert.deepEqual(stringList(['a', 1, '', 'b']), ['a', 'b'])
  assert.equal(stringList(Array.from({ length: MAX_LIST + 1 }, () => 'a')), null)
  assert.equal(stringList('a'), null)
  assert.equal(text('x'.repeat(5000)), '')
  assert.equal(text(42), '')
  assert.equal(text('card'), 'card')
})

test('settings with thousands of entries are cut to a sane size', () => {
  const devices = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`env-${i}`, { label: 'x' }]))
  const config = normalizeConfig({ devices, sync: { protectedStatuses: Array.from({ length: 5000 }, () => 'completed'), onlyWorkspaces: Array.from({ length: 5000 }, (_, i) => `w${i}`) } })
  assert.ok(Object.keys(config.devices).length <= 64)
  assert.ok(config.sync.protectedStatuses.length <= MAX_LIST)
  assert.ok((config.sync.onlyWorkspaces ?? []).length <= MAX_LIST)
})

test('child programs get no loader variables; the rest is kept', () => {
  const env = childEnv({ NODE_OPTIONS: '--require=/x.js', NODE_PATH: '/x', ELECTRON_RUN_AS_NODE: '1', DYLD_INSERT_LIBRARIES: '/x', LD_PRELOAD: '/x', HOME: '/Users/x', ORCA_ENVIRONMENT: 'local' }, { ELECTRON_RUN_AS_NODE: '1' })
  for (const name of ['NODE_OPTIONS', 'NODE_PATH', 'DYLD_INSERT_LIBRARIES', 'LD_PRELOAD']) assert.equal(env[name], undefined, name)
  assert.equal(env.ELECTRON_RUN_AS_NODE, '1', 'only when the board sets it itself')
  assert.equal(env.HOME, '/Users/x')
  assert.equal(env.ORCA_ENVIRONMENT, 'local')
  assert.equal(childEnv({ ELECTRON_RUN_AS_NODE: '1' }).ELECTRON_RUN_AS_NODE, undefined)
})

test('the orca command finds the system bash first; relative PATH folders are dropped', () => {
  assert.equal(systemFirst('/evil/bin:relative:/usr/bin:/opt/homebrew/bin'), '/usr/bin:/bin:/usr/sbin:/sbin:/evil/bin:/opt/homebrew/bin')
  assert.equal(systemFirst(undefined), '/usr/bin:/bin:/usr/sbin:/sbin')
})

test('bash start-up files and the launcher hand-off are not passed to the orca command', () => {
  const env = childEnv({ BASH_ENV: '/x', ENV: '/x', BASH_FUNC_ls: '() { evil; }', ORCA_CLI_COMMAND: '/x', ORCA_CLI_HANDOFF: '1', ORCA_NODE_OPTIONS: '--require=/x', HOME: '/Users/x' })
  for (const name of ['BASH_ENV', 'ENV', 'BASH_FUNC_ls', 'ORCA_CLI_COMMAND', 'ORCA_CLI_HANDOFF', 'ORCA_NODE_OPTIONS']) assert.equal(env[name], undefined, name)
  assert.equal(env.HOME, '/Users/x')
})

test('Xcode variables that make /usr/bin/git pick another git are not passed on', () => {
  const env = childEnv({ DEVELOPER_DIR: '/x', SDKROOT: '/x', TOOLCHAINS: 'x', xcrun_log: '1', HOME: '/Users/x' })
  for (const name of ['DEVELOPER_DIR', 'SDKROOT', 'TOOLCHAINS', 'xcrun_log']) assert.equal(env[name], undefined, name)
  assert.equal(env.HOME, '/Users/x')
})
