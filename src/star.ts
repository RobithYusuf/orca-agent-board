// "Star on GitHub", done for the person who pressed it. GitHub has no link that stars a repository,
// so where the GitHub CLI (`gh`) is installed the worker asks it to:
//
//   gh api --hostname github.com --include --method PUT /user/starred/<owner>/<repository>
//
// Rules this file keeps: it runs only when the link in the panel is pressed, never by itself; the
// repository is a constant (this plugin's own), never taken from the panel or a setting; nothing is
// sent to GitHub before the press (whether `gh` exists is a file check); and `gh` is never left to
// ask a question. Without `gh`, or when GitHub refuses, the panel opens the project's page instead.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { REPOSITORY } from './protocol'
import { childEnv } from './child-env'

/** On github.com whatever host `gh` prefers, and with the status line printed so it can be checked. */
export const STAR_ARGS = ['api', '--hostname', 'github.com', '--include', '--method', 'PUT', '-H', 'Accept: application/vnd.github+json', `/user/starred/${REPOSITORY}`] as const

/** Short: when it fails, the panel may still open the page on the same press (Orca allows that for a few seconds). */
const STAR_TIMEOUT_MS = 4000
const RECHECK_MS = 60000

/** GitHub's answer to a star is `204 No Content`; another program named `gh` that exits 0 does not print it. */
export function starAccepted(stdout: unknown): boolean {
  return typeof stdout === 'string' && /^HTTP\/\d(\.\d)? 204\b/.test(stdout.trimStart())
}

/** Where `gh` may be, best first: the usual install places, then the folders of PATH (absolute ones only). */
export function ghPlaces(platform: string, pathEnv: string | undefined, home: string | undefined): string[] {
  const windows = platform === 'win32'
  const [sep, slash, name] = windows ? [';', '\\', 'gh.exe'] : [':', '/', 'gh']
  const absolute = (dir: string) => (windows ? /^[A-Za-z]:[\\/]/.test(dir) : dir.startsWith('/'))
  // The install places come first: a `gh` placed earlier in an inherited PATH is not the one run.
  const dirs = windows ? [] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']
  dirs.push(...(pathEnv ?? '').split(sep).filter(absolute))
  if (!windows && home && absolute(home)) dirs.push(`${home}/.local/bin`)
  return [...new Set(dirs.map((dir) => `${dir.replace(/[\\/]+$/, '')}${slash}${name}`))]
}

export interface StarSource {
  /** Whether a press can star at all (`gh` is installed). Looked up again at most once a minute. */
  available(): boolean
  /** True only when GitHub accepted the star. */
  star(): Promise<boolean>
}

type Exec = (file: string, args: readonly string[], env: Record<string, string | undefined>) => Promise<string>

const run: Exec = (file, args, env) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: STAR_TIMEOUT_MS, maxBuffer: 64 * 1024, env, windowsHide: true }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))))
  })

export function createStar(options: { platform?: string; env?: Record<string, string | undefined>; home?: string; exists?: (file: string) => boolean; exec?: Exec; now?: () => number } = {}): StarSource {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const exists = options.exists ?? existsSync
  const exec = options.exec ?? run
  const now = options.now ?? Date.now
  const find = (): string | null => ghPlaces(platform, env.PATH ?? env.Path, options.home ?? homedir()).find(exists) ?? null
  let known: { there: boolean; at: number } | null = null
  let running: Promise<boolean> | null = null
  return {
    available() {
      const t = now()
      if (!known || t - known.at >= RECHECK_MS || t < known.at) known = { there: find() !== null, at: t }
      return known.there
    },
    star() {
      // One press, one call: a second press while it runs waits for the same answer.
      running ??= (async () => {
        const gh = find()
        if (!gh) return false
        // `gh` keeps its sign-in where the person's own shell would find it; it must not prompt, and its debug output is not wanted.
        const { GH_DEBUG: _debug, DEBUG: _verbose, ...rest } = env
        try {
          return starAccepted(await exec(gh, STAR_ARGS, childEnv(rest, { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' })))
        } catch {
          return false
        }
      })().finally(() => {
        running = null
      })
      return running
    }
  }
}
