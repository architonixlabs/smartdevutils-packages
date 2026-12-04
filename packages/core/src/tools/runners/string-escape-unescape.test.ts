import { describe, expect, it } from 'vitest'
import { runner } from './string-escape-unescape'

const run = (input: string, mode?: string, options?: Record<string, unknown>) =>
  runner.run(input, { mode, options }) as { output: string; error?: string }

describe('string-escape-unescape runner', () => {
  it('escapes for JSON by default', () => {
    expect(run('Say "hi"\n\tto C:\\temp').output).toBe('Say \\"hi\\"\\n\\tto C:\\\\temp')
  })

  it('round-trips a Windows path (website vector)', () => {
    const raw = String.raw`C:\Users\demo\new\report.docx`
    const esc = run(raw, 'escape', { lang: 'json' }).output
    expect(esc).toBe(String.raw`C:\\Users\\demo\\new\\report.docx`)
    expect(run(esc, 'unescape', { lang: 'json' }).output).toBe(raw)
  })

  it('escapes other control characters as \\uXXXX so JSON stays valid', () => {
    const esc = run('a\u0001b"', 'escape').output
    expect(esc).toBe('a\\u0001b\\"')
    expect(JSON.parse(`"${esc}"`)).toBe('a\u0001b"')
    expect(run('x\u2028y\u007f', 'escape').output).toBe('x\\u2028y\\u007F')
  })

  it('uses the right quote per language', () => {
    expect(run(`it's "x"`, 'escape', { lang: 'python' }).output).toBe(`it\\'s "x"`)
    for (const lang of ['js', 'java', 'csharp']) expect(run(`it's "x"`, 'escape', { lang }).output).toBe(`it's \\"x\\"`)
  })

  it('escapes SQL and regex', () => {
    expect(run("O'Brien", 'escape', { lang: 'sql' }).output).toBe("O''Brien")
    expect(run('a.b*(c)/[d]', 'escape', { lang: 'regex' }).output).toBe('a\\.b\\*\\(c\\)\\/\\[d\\]')
  })

  it('unescapes \\u, \\u{}, \\x and short escapes (website vector)', () => {
    expect(run('\\u00e9\\u{1F600}\\x41\\t', 'unescape').output).toBe('é😀A\t')
    expect(run('\\U0001F600\\0\\v\\q', 'unescape', { lang: 'csharp' }).output).toBe('😀\0\vq')
  })

  it('unescapes SQL and regex (website vectors)', () => {
    expect(run("O''Brien", 'unescape', { lang: 'sql' }).output).toBe("O'Brien")
    expect(run(String.raw`a\.b\*`, 'unescape', { lang: 'regex' }).output).toBe('a.b*')
  })

  it('reports an invalid code point escape', () => {
    expect(run('\\u{110000}', 'unescape')).toEqual({ output: '', error: 'Invalid code point escape: \\u{110000}' })
  })

  it('returns nothing for empty input and falls back to JSON for an empty language', () => {
    expect(run('')).toEqual({ output: '' })
    expect(run('"', 'escape', { lang: '' }).output).toBe('\\"')
  })
})
