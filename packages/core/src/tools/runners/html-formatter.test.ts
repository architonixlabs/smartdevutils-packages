import { describe, expect, it } from 'vitest'
import { formatHtml, minifyHtml, runner } from './html-formatter'

type R = { output: string; error?: string; meta?: Record<string, unknown> }
const run = (input: string, mode?: string, options?: Record<string, unknown>) => runner.run(input, { mode, options }) as R
const min = (s: string, conservative = false, removeComments = true) => run(s, 'minify', { conservative, removeComments }).output

describe('html-formatter runner: format', () => {
  it('indents nested blocks by two spaces by default', () => {
    const page =
      '<!doctype html><html><head><title>Demo</title></head><body><main><h1>Hello</h1><p>Some <b>bold</b> text.</p></main></body></html>'
    expect(run(page).output).toBe(
      '<!doctype html>\n<html>\n<head>\n  <title>Demo</title>\n</head>\n<body>\n  <main>\n    <h1>Hello</h1>\n    <p>Some <b>bold</b> text.</p>\n  </main>\n</body>\n</html>',
    )
  })

  it('honours 4 spaces and tabs', () => {
    expect(run('<div><p>a</p></div>', 'format', { indent: '4' })).toEqual({
      output: '<div>\n    <p>a</p>\n</div>',
      meta: { inputLength: 19, outputLength: 25 },
    })
    expect(run('<div><p>a</p></div>', 'format', { indent: 4 }).output).toBe('<div>\n    <p>a</p>\n</div>')
    expect(run('<div><p>a</p></div>', 'format', { indent: 'tab' }).output).toBe('<div>\n\t<p>a</p>\n</div>')
  })

  it('wraps long lines at the given width', () => {
    const long = `<p>${'word '.repeat(60)}</p>`
    const lines = run(long, 'format', { wrap: 80 }).output.split('\n')
    expect(lines.length).toBeGreaterThan(3)
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(80)
    expect(run(long).output.split('\n').length).toBe(1)
  })

  it('leaves pre and textarea content as written and keeps unicode', () => {
    const out = run('<div><pre>  a\n     b  </pre><textarea>\n x\n   y</textarea></div>').output
    expect(out).toContain('<pre>  a\n     b  </pre>')
    expect(out).toContain('<textarea>\n x\n   y</textarea>')
    expect(formatHtml('<p>héllo 🌍 日本</p>')).toBe('<p>héllo 🌍 日本</p>')
  })
})

describe('html-formatter runner: minify', () => {
  it('minifies a card and reports sizes', () => {
    const input =
      '<!-- header -->\n<div class="card">\n  <h2>  Title  </h2>\n  <p>\n    Read <a href="/more">more</a> <em>here</em>.\n  </p>\n  <pre>\n  keep   this\n  </pre>\n</div>\n'
    expect(min(input)).toBe(
      '<div class="card"><h2>Title</h2><p>Read <a href="/more">more</a> <em>here</em>.</p><pre>\n  keep   this\n  </pre></div>',
    )
    expect(run('<div>\n\n\n  <p>a</p>\n\n\n</div>', 'minify').meta).toEqual({ inputLength: 27, outputLength: 19, savedPercent: 29.6 })
  })

  it('never joins inline text', () => {
    expect(min('a <b>b</b> c')).toBe('a <b>b</b> c')
    expect(min('<p>a   <b>b</b>\n\n<i>c</i>  d</p>')).toBe('<p>a <b>b</b> <i>c</i> d</p>')
    expect(min('<a>x</a>\n<a>y</a>')).toBe('<a>x</a> <a>y</a>')
    expect(min('a <!-- x --> b')).toBe('a b')
  })

  it('keeps conditional comments, and ordinary ones when removeComments is off', () => {
    const ie = '<!--[if lt IE 9]>\n  <script src="html5shiv.js"></script>\n<![endif]-->'
    expect(min(`<head>\n${ie}\n<!-- gone -->\n</head>`)).toBe(`<head>${ie}</head>`)
    expect(min('<p>a</p><!-- keep? -->', false, false)).toBe('<p>a</p><!-- keep? -->')
  })

  it('collapses whitespace between attributes but not inside values', () => {
    expect(min('<a   href="x  y"\n   title = \'a   b\'   >t</a>')).toBe('<a href="x  y" title=\'a   b\'>t</a>')
    expect(min('<br  />')).toBe('<br />')
  })

  it('copies script and style byte for byte', () => {
    const s = '<script>\n  if (a <  b) {  console.log("<!-- not a comment -->  </div>");  }\n</script>'
    expect(min(`<div>  ${s}  </div>`)).toContain(s)
  })

  it('conservative mode never removes a space completely', () => {
    expect(min('<div>\n  <p> a </p>\n</div>', true)).toBe('<div> <p> a </p> </div>')
    expect(minifyHtml('<div>\n  <p> a </p>\n</div>', { removeComments: true, conservative: false })).toBe('<div><p>a</p></div>')
  })

  it('handles CRLF and unterminated constructs', () => {
    expect(min('<p>\r\n  héllo 🌍\r\n  日本\r\n</p>\r\n')).toBe('<p>héllo 🌍 日本</p>')
    expect(min('<p>a</p>  <div class="x')).toBe('<p>a</p><div class="x')
  })

  it('returns nothing for blank input', () => {
    expect(run(' \n ')).toEqual({ output: '' })
    expect(run(' \n ', 'minify')).toEqual({ output: '' })
  })
})
