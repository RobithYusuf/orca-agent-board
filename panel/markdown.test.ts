import { assert, test } from 'orca/testing'
import { markdownHtml, splitFrontMatter } from './markdown'

test('front matter: flattened fields and the body after it', () => {
  const { fields, body } = splitFrontMatter('---\nname: a\ndescription: "Two words"\nmetadata:\n  type: project\n---\nBody')
  assert.deepEqual(fields, { name: 'a', description: 'Two words', type: 'project' })
  assert.equal(body, 'Body')
  assert.deepEqual(splitFrontMatter('No front matter'), { fields: {}, body: 'No front matter' })
})

test('Markdown: headings, lists, quotes, code and bold are drawn; HTML never is', () => {
  const html = markdownHtml('# Title\n\nLine one\nLine **two**\n- item `a<b`\n  - nested\n1. first\n- [x] done\n> quoted\n---\n```\n<script>x</script>\n```\n<img src=x onerror=1>')
  assert.ok(html.includes('<div class="md-h md-h1">Title</div>'))
  assert.ok(html.includes('<p class="md-p">Line one<br>Line <strong>two</strong></p>'), "the author's line breaks are kept")
  assert.ok(html.includes('<span class="md-mark">•</span><span>item <code>a&lt;b</code></span>'))
  assert.ok(html.includes('style="--level:1"'), 'nested items step in')
  assert.ok(html.includes('<span class="md-mark">1.</span>'))
  assert.ok(html.includes('<span class="md-mark">☑</span><span>done</span>'))
  assert.ok(html.includes('<blockquote class="md-quote">quoted</blockquote>'))
  assert.ok(html.includes('<hr class="md-hr">'))
  assert.ok(html.includes('<pre class="md-code">&lt;script&gt;x&lt;/script&gt;</pre>'))
  assert.ok(html.includes('&lt;img src=x onerror=1&gt;'))
  assert.ok(!/<(script|img)/.test(html))
})

test('Markdown links: drawn by the caller, else shown with their target and never followed', () => {
  const html = markdownHtml('[A](a.md) and [B](https://x.example/?q="1")', (href, label) => (href === 'a.md' ? `<button>${label}</button>` : null))
  assert.ok(html.includes('<button>A</button>'))
  assert.ok(html.includes('<span class="md-link" data-gx-tip="https://x.example/?q=&quot;1&quot;">B</span>'))
  assert.ok(!html.includes('<a '))
  assert.equal(markdownHtml('snake_case_name and _soft_'), '<p class="md-p">snake_case_name and <em>soft</em></p>')
})

test("Markdown as CLAUDE.md files write it: bold around code, an item's next lines, tables", () => {
  const html = markdownHtml('1. **`README.md`** — overview\n- **Jangan `git add .`** — selalu\n  `expires_at = now`, lalu\n  disimpan\nAfter\n\n| A | B |\n|---|---|\n| `x` | **y** |')
  assert.ok(html.includes('<strong><code>README.md</code></strong> — overview'))
  assert.ok(html.includes('<strong>Jangan <code>git add .</code></strong> — selalu<br><code>expires_at = now</code>, lalu<br>disimpan</span></div>'), 'indented lines stay in their item')
  assert.ok(html.includes('<p class="md-p">After</p>'))
  assert.ok(html.includes('<thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td><code>x</code></td><td><strong>y</strong></td></tr></tbody>'))
  assert.ok(!html.includes('**'))
})
