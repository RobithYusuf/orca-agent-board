// A small, safe Markdown view for Claude's memory and CLAUDE.md files: every character is escaped
// first, then only headings, lists, quotes, rules, code, bold and links are drawn. No HTML from the
// file ever reaches the page.

const esc = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** A YAML scalar as written: quotes taken off, a double-quoted one's escapes read. */
function unquote(value: string): string {
  if (/^"[\s\S]*"$/.test(value)) {
    try {
      return String(JSON.parse(value))
    } catch {
      return value.slice(1, -1)
    }
  }
  return /^'[\s\S]*'$/.test(value) ? value.slice(1, -1).replace(/''/g, "'") : value
}

/** A file's front matter, flattened (`metadata:` children become `type`, …), and the text after it. */
export function splitFrontMatter(text: string): { fields: Record<string, string>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!match) return { fields: {}, body: text }
  const fields: Record<string, string> = {}
  const lines = match[1].split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[i])
    if (!m) continue
    let value = m[2].trim()
    if (value === '>' || value === '|' || value === '>-' || value === '|-') {
      const parts: string[] = []
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]) && !/^\s*[A-Za-z][\w-]*:\s/.test(lines[i + 1])) parts.push(lines[++i].trim())
      value = parts.join(' ')
    }
    if (value) fields[m[1]] = unquote(value)
  }
  return { fields, body: text.slice(match[0].length) }
}

/**
 * Draws a link: `link(href, label)` may return a button (a memory file the panel can open); else
 * the label shows as link text, its target in the tooltip, and nothing opens.
 */
export type LinkDraw = (href: string, labelHtml: string) => string | null

function inline(text: string, link: LinkDraw | undefined): string {
  // Code spans become placeholders first, so bold may hold one (`**`README.md`**`) and nothing
  // inside one is drawn; the placeholder cannot occur in escaped text.
  const codes: string[] = []
  const held = text.replace(/`([^`]+)`/g, (_m, code: string) => `\u0001${codes.push(`<code>${esc(code)}</code>`) - 1}\u0001`)
  return esc(held)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) => link?.(href, label) ?? `<span class="md-link" data-gx-tip="${href}">${label}</span>`)
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])_([^_\s][^_]*[^_\s]|[^_\s])_(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>')
    .replace(/\u0001(\d+)\u0001/g, (_m, i: string) => codes[Number(i)] ?? '')
}

/** A table row's cells, without the outer pipes. */
const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim())

export function markdownHtml(text: string, link?: LinkDraw): string {
  const out: string[] = []
  let paragraph: string[] = []
  let code: string[] | null = null
  let table: string[] = []
  // The list item a following indented line continues.
  let item: { at: number; parts: string[]; open: string } | null = null
  const closeItem = () => {
    if (item) out[item.at] = `${item.open}${item.parts.join('<br>')}</span></div>`
    item = null
  }
  const flushTable = () => {
    if (!table.length) return
    const rows = table.filter((l) => !/^\s*\|?\s*:?-{2,}/.test(l)).map(cells)
    const [head, ...body] = rows
    out.push(
      `<div class="md-table"><table><thead><tr>${head.map((c) => `<th>${inline(c, link)}</th>`).join('')}</tr></thead><tbody>${body
        .map((r) => `<tr>${r.map((c) => `<td>${inline(c, link)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table></div>`
    )
    table = []
  }
  const flush = () => {
    closeItem()
    flushTable()
    if (paragraph.length) out.push(`<p class="md-p">${paragraph.join('<br>')}</p>`)
    paragraph = []
  }
  for (const raw of text.split(/\r?\n/)) {
    if (code) {
      if (/^\s*```/.test(raw)) {
        out.push(`<pre class="md-code">${esc(code.join('\n'))}</pre>`)
        code = null
      } else code.push(raw)
      continue
    }
    if (/^\s*```/.test(raw)) {
      flush()
      code = []
      continue
    }
    const line = raw.replace(/\s+$/, '')
    if (!line.trim()) {
      flush()
      continue
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (!table.length) flush()
      table.push(line)
      continue
    }
    flushTable()
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      flush()
      out.push(`<div class="md-h md-h${Math.min(heading[1].length, 3)}">${inline(heading[2], link)}</div>`)
      continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush()
      out.push('<hr class="md-hr">')
      continue
    }
    const bullet = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line)
    if (bullet) {
      flush()
      const level = Math.min(Math.floor(bullet[1].replace(/\t/g, '  ').length / 2), 4)
      const box = /^\[( |x|X)\]\s+(.*)$/.exec(bullet[3])
      const mark = box ? (box[1] === ' ' ? '☐' : '☑') : /\d/.test(bullet[2]) ? esc(bullet[2]) : '•'
      item = { at: out.length, parts: [inline(box ? box[2] : bullet[3], link)], open: `<div class="md-li" style="--level:${level}"><span class="md-mark">${mark}</span><span>` }
      out.push('')
      continue
    }
    // An indented line right under a list item goes on with that item.
    if (item && /^\s+\S/.test(line)) {
      item.parts.push(inline(line.trim(), link))
      continue
    }
    const quote = /^\s*>\s?(.*)$/.exec(line)
    if (quote) {
      flush()
      out.push(`<blockquote class="md-quote">${inline(quote[1], link)}</blockquote>`)
      continue
    }
    closeItem()
    paragraph.push(inline(line.trim(), link))
  }
  if (code) out.push(`<pre class="md-code">${esc(code.join('\n'))}</pre>`)
  flush()
  return out.join('')
}
