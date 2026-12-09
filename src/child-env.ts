// The environment every program the board starts gets: Orca's own, without the variables that
// load extra code into a program (Node and Electron options, dynamic-library injection). Orca
// started from a shell can carry them; the board's commands do not need any of them.

const LOADER_ENV = /^(NODE_OPTIONS|NODE_PATH|NODE_REPL_EXTERNAL_MODULE|ELECTRON_.*|DYLD_.*|LD_PRELOAD|LD_LIBRARY_PATH|LD_AUDIT)$/

export function childEnv(base: Record<string, string | undefined>, extra: Record<string, string> = {}): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {}
  for (const [name, value] of Object.entries(base)) if (!LOADER_ENV.test(name)) env[name] = value
  return { ...env, ...extra }
}
