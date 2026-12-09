// Bounds on what the panel may send. The panel is our own page, but a request is still checked as
// if anyone wrote it: a huge one is refused before the worker builds anything from it.

/** A whole request, as JSON: far above any real one (a stage of 1000 long paths is ~300 KB). */
export const MAX_REQUEST_CHARS = 512 * 1024
/** Paths staged at once, workspaces tidied at once, names in a settings list. */
export const MAX_LIST = 1000
/** One key, path or name. */
export const MAX_TEXT = 4096

/** Is this request too large to read? Anything that cannot be written as JSON is, too. */
export function tooLarge(input: unknown): boolean {
  try {
    return (JSON.stringify(input ?? null) ?? '').length > MAX_REQUEST_CHARS
  } catch {
    return true
  }
}

/** A list of short strings, or null when it is not one or holds more than `max` items. */
export function stringList(value: unknown, max = MAX_LIST): string[] | null {
  if (!Array.isArray(value) || value.length > max) return null
  return value.filter((s): s is string => typeof s === 'string' && s.length > 0 && s.length <= MAX_TEXT)
}

/** One short string, or '' when it is something else. */
export function text(value: unknown): string {
  return typeof value === 'string' && value.length <= MAX_TEXT ? value : ''
}

/** A request handler that refuses a request too large to read before it starts. */
export function bounded<I, O>(handler: (input: I) => O): (input: I) => O {
  return (input) => {
    if (tooLarge(input)) throw new Error('Agent Board: request too large')
    return handler(input)
  }
}
