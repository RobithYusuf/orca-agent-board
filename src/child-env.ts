// The environment every program the board starts gets: Orca's own, without the variables that
// load extra code into a program or name another program to run: Node and Electron options,
// dynamic-library injection, files and functions bash runs at start (the `orca` command is a bash
// script), the launcher's own hand-off to another Orca command, and the Xcode variables that make
// /usr/bin/git (an xcrun shim on macOS) pick another git. Orca started from a shell can
// carry them; the board's commands need none of them.

const LOADER_ENV =
  /^(NODE_OPTIONS|NODE_PATH|NODE_REPL_EXTERNAL_MODULE|ELECTRON_.*|DYLD_.*|LD_PRELOAD|LD_LIBRARY_PATH|LD_AUDIT|BASH_ENV|ENV|CDPATH|SHELLOPTS|BASHOPTS|GLOBIGNORE|PS4|BASH_FUNC_.*|ORCA_CLI_COMMAND|ORCA_CLI_HANDOFF|ORCA_CLI_ELECTRON_EXECUTABLE|ORCA_APP_EXECUTABLE|ORCA_NODE_OPTIONS|ORCA_NODE_REPL_EXTERNAL_MODULE|DEVELOPER_DIR|SDKROOT|TOOLCHAINS|xcrun_.*)$/

export function childEnv(base: Record<string, string | undefined>, extra: Record<string, string> = {}): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {}
  for (const [name, value] of Object.entries(base)) if (!LOADER_ENV.test(name)) env[name] = value
  return { ...env, ...extra }
}

/**
 * PATH with the system folders first. The `orca` command is a script that starts with
 * `#!/usr/bin/env bash`: env looks bash up in PATH, and a bash placed earlier in an inherited PATH
 * must not be the one it finds. The rest of PATH stays for what Orca itself runs.
 */
export function systemFirst(path: string | undefined): string {
  const system = ['/usr/bin', '/bin', '/usr/sbin', '/sbin']
  const rest = (path ?? '').split(':').filter((dir) => dir.startsWith('/') && !system.includes(dir))
  return [...system, ...rest].join(':')
}
