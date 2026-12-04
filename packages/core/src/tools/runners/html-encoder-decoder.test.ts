import { describe, expect, it } from 'vitest'
import { HTML_ENTITY_REFERENCE, htmlEncode, runner, searchHtmlEntities } from './html-encoder-decoder'

type R = { output: string; error?: string; meta?: Record<string, unknown> }
const run = (input: string, mode?: string, options?: Record<string, unknown>) => runner.run(input, { mode, options }) as R

const SAMPLE = '<div class="alert">5 > 3 & "quotes" are \'tricky\'</div>'

describe('html-encoder-decoder runner: encode', () => {
  it('encodes unsafe characters as named entities by default', () => {
    expect(run(SAMPLE)).toEqual({
      output: '&lt;div class=&quot;alert&quot;&gt;5 &gt; 3 &amp; &quot;quotes&quot; are &#39;tricky&#39;&lt;/div&gt;',
    })
    expect(run('hello', 'encode').output).toBe('hello')
  })

  it('supports decimal and hex styles', () => {
    expect(run('a & <b>', 'encode', { entityStyle: 'decimal' }).output).toBe('a &#38; &#60;b&#62;')
    expect(run('a & <b>', 'encode', { entityStyle: 'hex' }).output).toBe('a &#x26; &#x3C;b&#x3E;')
  })

  it('supports the all and unicode scopes', () => {
    const t = 'Copyright © 2024 — €49.99 <sale>'
    expect(run(t, 'encode', { entityStyle: 'hex', scope: 'unicode' }).output).toBe(
      'Copyright &#xA9; 2024 &#x2014; &#x20AC;49.99 &#x3C;sale&#x3E;',
    )
    expect(run(t, 'encode', { scope: 'all' }).output).toBe('Copyright &#169; 2024 &#8212; &#8364;49.99 &lt;sale&gt;')
    expect(run('😀', 'encode', { entityStyle: 'decimal', scope: 'all' }).output).toBe('&#128512;')
    expect(run('😀', 'encode', { entityStyle: 'hex', scope: 'unicode' }).output).toBe('&#x1F600;')
  })

  it('attribute-safe escapes quotes in every style', () => {
    expect(run('"v"', 'encode', { attributeSafe: true }).output).toBe('&quot;v&quot;')
    expect(htmlEncode('"v"', 'hex', 'all', true)).toBe('&#x22;v&#x22;')
    expect(htmlEncode('"v"', 'decimal', 'all', true)).toBe('&#34;v&#34;')
  })
})

describe('html-encoder-decoder runner: decode', () => {
  it('decodes named, numeric and hex entities', () => {
    expect(run('&lt;h1&gt;Hello &amp; Welcome&lt;/h1&gt;&nbsp;&mdash;&nbsp;&copy; 2024', 'decode').output).toBe(
      '<h1>Hello & Welcome</h1>\u00a0—\u00a0© 2024',
    )
    expect(run('&#60;&#x3E; &#128512;', 'decode').output).toBe('<> 😀')
  })

  it('follows the browser rules: legacy entities, windows-1252 fix-ups, invalid code points', () => {
    expect(run('&copy 2024 &notit; &notin; &bogus;', 'decode').output).toBe('© 2024 ¬it; ∉ &bogus;')
    expect(run('&#x80; &#0; &#xD800;', 'decode').output).toBe('€ \uFFFD \uFFFD')
  })

  it('keeps tags as text and normalises line breaks like a textarea', () => {
    expect(run('<b>bold</b> &lt;i&gt;', 'decode').output).toBe('<b>bold</b> <i>')
    expect(run('a\r\nb\rc', 'decode').output).toBe('a\nb\nc')
  })

  it('round-trips emoji', () => {
    expect(run(run('a😀b', 'encode', { scope: 'all' }).output, 'decode').output).toBe('a😀b')
  })
})

describe('html-encoder-decoder runner: reference', () => {
  it('lists matching entities as a tab-separated table', () => {
    const r = run('arrow', 'reference')
    expect(r.output.split('\n')).toEqual([
      'Symbol\tNamed Entity\tDecimal\tHex\tDescription',
      '←\t&larr;\t&#8592;\t&#x2190;\tLeftwards arrow',
      '→\t&rarr;\t&#8594;\t&#x2192;\tRightwards arrow',
      '↑\t&uarr;\t&#8593;\t&#x2191;\tUpwards arrow',
      '↓\t&darr;\t&#8595;\t&#x2193;\tDownwards arrow',
      '↔\t&harr;\t&#8596;\t&#x2194;\tLeft right arrow',
    ])
    expect(r.meta?.count).toBe(5)
  })

  it('lists everything for a blank search and nothing when nothing matches', () => {
    expect(searchHtmlEntities('  ')).toHaveLength(HTML_ENTITY_REFERENCE.length)
    expect(run('', 'reference').output.split('\n')).toHaveLength(HTML_ENTITY_REFERENCE.length + 1)
    expect(run('zzz-none', 'reference')).toEqual({ output: '', meta: { entities: [], count: 0 } })
  })
})

describe('html-encoder-decoder runner: blank input', () => {
  it('returns nothing', () => {
    expect(run('  ')).toEqual({ output: '' })
    expect(run('  ', 'decode')).toEqual({ output: '' })
  })
})
