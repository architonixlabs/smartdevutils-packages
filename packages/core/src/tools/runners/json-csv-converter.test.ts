import { describe, expect, it } from 'vitest'
import { csvToJson, jsonToCsv, parseCsvRows, runner } from './json-csv-converter'

const run = (input: string, mode?: string, options?: Record<string, unknown>) =>
  runner.run(input, { mode, options }) as { output: string; error?: string }

describe('parseCsvRows (website vectors)', () => {
  it('keeps quoted newlines, delimiters and doubled quotes inside one cell', () => {
    expect(parseCsvRows('a,b\n"x\ny",2\n"say ""hi""",3')).toEqual([['a', 'b'], ['x\ny', '2'], ['say "hi"', '3']])
  })
  it('handles CRLF, a BOM and other delimiters', () => {
    expect(parseCsvRows('\uFEFFa;b\r\n1;2\r\n', ';')).toEqual([['a', 'b'], ['1', '2']])
  })
})

describe('json-csv-converter runner', () => {
  it('json-to-csv flattens nested objects by default (the workflow builder default)', () => {
    expect(run('[{"a":{"b":{"c":1}},"d":2}]').output).toBe('a.b.c,d\n1,2')
  })

  it('json-to-csv with flattening off writes nested values as JSON (website vector)', () => {
    expect(run('[{"id":1,"meta":{"a":1},"tags":["x","y"]}]', 'json-to-csv', { flattenNested: false }).output).toBe(
      'id,meta,tags\n1,"{""a"":1}","[""x"",""y""]"',
    )
  })

  it('json-to-csv unions keys, quotes when needed, honours delimiter, quote char and noHeaders', () => {
    const json = '[{"name":"Ada, L.","city":"London"},{"name":"Bob","email":"bob@example.com"}]'
    expect(run(json).output).toBe('name,city,email\n"Ada, L.",London,\nBob,,bob@example.com')
    expect(run(json, 'json-to-csv', { delimiter: ';', noHeaders: true }).output).toBe('Ada, L.;London;\nBob;;bob@example.com')
    expect(run('[{"q":"it\'s"}]', 'json-to-csv', { quoteChar: "'" }).output).toBe("q\n'it''s'")
    expect(run('[]').output).toBe('')
  })

  it('json-to-csv errors', () => {
    expect(run('[1,2]').error).toBe('Item 0 is not an object. Input must be a JSON array of objects, e.g. [{"id":1}].')
    expect(run('{"a":1}').error).toBe('Input must be a JSON array of objects.')
    expect(run('{bad').error).toMatch(/^Invalid JSON: /)
  })

  it('csv-to-json keeps a multi-line quoted cell in its row (website vector)', () => {
    expect(run('name,note\nAda,"line 1\nline 2"\nBob,ok', 'csv-to-json').output).toBe(
      '[\n  {\n    "name": "Ada",\n    "note": "line 1\\nline 2"\n  },\n  {\n    "name": "Bob",\n    "note": "ok"\n  }\n]',
    )
  })

  it('csv-to-json trims cells, names blank headers and honours the delimiter', () => {
    expect(JSON.parse(run('id\t\n 1 \tx', 'csv-to-json', { delimiter: '\t' }).output)).toEqual([{ id: '1', col1: 'x' }])
    expect(run('only,header', 'csv-to-json').error).toBe('CSV must have at least a header row and one data row.')
  })

  it('exported helpers match the website service defaults', () => {
    expect(jsonToCsv('[{"a":{"b":1}}]').output).toBe('a\n"{""b"":1}"')
    expect(csvToJson('').error).toBe('Input is empty.')
    expect(JSON.parse(csvToJson('1,2\n3', { noHeaders: true }).output)).toEqual([
      { col0: '1', col1: '2' },
      { col0: '3', col1: '' },
    ])
  })

  it('returns nothing for blank input', () => {
    expect(run('  ', 'csv-to-json')).toEqual({ output: '' })
  })
})
