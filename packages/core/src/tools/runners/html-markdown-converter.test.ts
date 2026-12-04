import { describe, expect, it } from 'vitest'
import { runner } from './html-markdown-converter'
import { htmlToMarkdown, parseHtml } from './lib/html-to-markdown'
import { markdownToHtml } from './lib/markdown-to-html'

const run = (input: string, mode?: string) => runner.run(input, { mode }) as { output: string; error?: string }

// Expected outputs were produced by the website's own setup: turndown 7.2.5 with the MarkdownUtilityService rules,
// and marked 18 (marked.parse with default options).
const HTML_CASES: [string, string][] = [
  [
    '<h1>Release notes</h1>\n<p>Version <strong>2.3</strong> adds <em>dark mode</em> and fixes a <a href="https://example.com/issues/42" title="Issue 42">crash</a>.</p>\n<ul>\n  <li>Faster search</li>\n  <li>New <code>--json</code> flag</li>\n</ul>',
    '# Release notes\n\nVersion **2.3** adds _dark mode_ and fixes a [crash](https://example.com/issues/42 "Issue 42").\n\n*   Faster search\n*   New `--json` flag',
  ],
  ['<ol start="3"><li>Install</li><li>Configure<ul><li>Set <code>PORT</code></li></ul></li></ol>', '3.  Install\n4.  Configure\n    *   Set `PORT`'],
  ['<pre><code class="language-js">const x = 1;\nconsole.log(x);\n</code></pre>', '```js\nconst x = 1;\nconsole.log(x);\n```'],
  [
    '<blockquote><p>Quote one</p><p>Quote two</p></blockquote><hr><p>Line<br>break</p>',
    '> Quote one\n> \n> Quote two\n\n* * *\n\nLine  \nbreak',
  ],
  [
    '<table><thead><tr><th>Name</th><th>Role</th></tr></thead><tbody><tr><td>Ada</td><td>Dev | Lead</td></tr><tr><td>Bob</td><td>QA</td></tr></tbody></table>',
    '| Name | Role |\n| --- | --- |\n| Ada | Dev \\| Lead |\n| Bob | QA |',
  ],
  [
    '<script>alert(1)</script><style>p{color:red}</style><p>Kept &amp; escaped: 1. * _ [x]</p><img src="/logo.png" alt="Logo" title="Our logo">',
    'Kept & escaped: 1. \\* \\_ \\[x\\]\n\n![Logo](/logo.png "Our logo")',
  ],
  [
    '<!DOCTYPE html><html><head><title>Doc</title></head><body><h2>Hi</h2><!-- note --><p>Body text</p></body></html>',
    'Doc\n\n## Hi\n\nBody text',
  ],
]

const MD_CASES: [string, string][] = [
  [
    '# Title\n\nHello **world** and _you_.\n\n- one\n- two\n\n```js\nconst x = 1;\n```',
    '<h1>Title</h1>\n<p>Hello <strong>world</strong> and <em>you</em>.</p>\n<ul>\n<li>one</li>\n<li>two</li>\n</ul>\n<pre><code class="language-js">const x = 1;\n</code></pre>\n',
  ],
  [
    '| A | B |\n|---|:-:|\n| 1 | 2 |\n\n> quote\n\n[link](https://example.com/?a=1&b=2 "Ex") and https://example.com/x?y=1&z=2',
    '<table>\n<thead>\n<tr>\n<th>A</th>\n<th align="center">B</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td align="center">2</td>\n</tr>\n</tbody></table>\n<blockquote>\n<p>quote</p>\n</blockquote>\n<p><a href="https://example.com/?a=1&amp;b=2" title="Ex">link</a> and <a href="https://example.com/x?y=1&amp;z=2">https://example.com/x?y=1&amp;z=2</a></p>\n',
  ],
  [
    'Para\n\n<div>raw html</div>\n\n- [ ] todo\n- [x] done',
    '<p>Para</p>\n<div>raw html</div><ul>\n<li><input disabled="" type="checkbox"> todo</li>\n<li><input checked="" disabled="" type="checkbox"> done</li>\n</ul>\n',
  ],
]

describe('html-markdown-converter runner', () => {
  it('converts HTML to Markdown by default', () => {
    expect(runner.spec.defaultMode).toBe('html-to-md')
    expect(run('<p>Hello <b>there</b></p>')).toEqual({ output: 'Hello **there**' })
  })

  it.each(HTML_CASES)('html-to-md matches the website: %#', (html, md) => {
    expect(run(html, 'html-to-md').output).toBe(md)
  })

  it.each(MD_CASES)('md-to-html matches the website: %#', (md, html) => {
    expect(run(md, 'md-to-html').output).toBe(html)
  })

  it('returns the website error for blank input', () => {
    expect(run('  ')).toEqual({ output: '', error: 'Input is empty.' })
    expect(run('\n', 'md-to-html')).toEqual({ output: '', error: 'Input is empty.' })
  })
})

describe('DOM-free HTML handling', () => {
  it('closes implied elements the way an HTML parser does', () => {
    expect(htmlToMarkdown('<ul><li>one<li>two</ul><p>a<p>b')).toBe('*   one\n*   two\n\na\n\nb')
    expect(htmlToMarkdown('<table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>')).toBe(
      '| a | b |\n| --- | --- |\n| c | d |',
    )
  })

  it('drops the newline after <pre> and keeps code text as written', () => {
    // With the newline dropped, <code> is the first child of <pre>, so it becomes a fenced block.
    expect(htmlToMarkdown('<pre>\n<code>if (a &lt; b) {}</code></pre>')).toBe('```\nif (a < b) {}\n```')
    // A newline inside <code> is code text and stays.
    expect(htmlToMarkdown('<pre><code>\nif (a &lt; b) {}\n</code></pre>')).toBe('```\n\nif (a < b) {}\n```')
  })

  it('decodes entities in text and attributes', () => {
    expect(htmlToMarkdown('<a href="https://example.com/?a=1&amp;b=2">A &copy; B</a>')).toBe('[A © B](https://example.com/?a=1&b=2)')
  })

  it('builds a tree with text, comments and void elements', () => {
    const root = parseHtml('<p>a<br>b<!--c--></p>')
    const p = root.childNodes[0]
    expect(p.nodeName).toBe('P')
    expect(p.childNodes.map((n) => n.nodeName)).toEqual(['#text', 'BR', '#text', '#comment'])
    expect(p.textContent).toBe('ab')
  })

  it('renders Markdown without touching the shared marked instance', () => {
    expect(markdownToHtml('[x](https://example.com/?a=1&b=2)')).toBe('<p><a href="https://example.com/?a=1&amp;b=2">x</a></p>\n')
  })
})
