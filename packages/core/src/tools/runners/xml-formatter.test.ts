import { describe, expect, it } from 'vitest'
import { processXml, runner } from './xml-formatter'

type R = { output: string; error?: string; meta?: Record<string, unknown> }
const run = (input: string, mode?: string) => runner.run(input, { mode }) as R

const MIXED = '<?xml version="1.0"?><r><!-- note --><a x="1">t<b/>u</a><![CDATA[<raw>]]><e></e></r>'

describe('xml-formatter runner', () => {
  it('formats by default', () => {
    expect(run('<root><child>text</child></root>')).toEqual({ output: '<root>\n  <child>text</child>\n</root>' })
  })

  it('keeps the declaration, comments, CDATA and mixed content when formatting', () => {
    expect(run(MIXED, 'format').output).toBe(
      '<?xml version="1.0"?>\n<r>\n  <!-- note -->\n  <a x="1">\n    t\n    <b/>\n    u\n  </a>\n  <![CDATA[<raw>]]>\n  <e/>\n</r>',
    )
  })

  it('minifies', () => {
    expect(run('<root>\n  <child>text</child>\n</root>', 'minify').output).toBe('<root><child>text</child></root>')
    expect(run(MIXED, 'minify').output).toBe('<?xml version="1.0"?><r><!-- note --><a x="1">t<b/>u</a><![CDATA[<raw>]]><e/></r>')
  })

  it('converts XML to JSON, keeping leading zeros as text', () => {
    const xml = '<person id="7"><name>Alice</name><age>30</age><zip>007</zip><tag>a</tag><tag>b</tag></person>'
    expect(run(xml, 'xml-to-json').output).toBe(
      '{\n  "person": {\n    "name": "Alice",\n    "age": 30,\n    "zip": "007",\n    "tag": [\n      "a",\n      "b"\n    ],\n    "@_id": 7\n  }\n}',
    )
  })

  it('converts JSON to XML', () => {
    expect(run('{"root":{"@_id":1,"item":["a","b"],"empty":""}}', 'json-to-xml').output).toBe(
      '<root id="1">\n  <item>a</item>\n  <item>b</item>\n  <empty/>\n</root>\n',
    )
  })

  it('reports invalid XML with the website wording', () => {
    expect(run('<unclosed>', 'format')).toEqual({ output: '', error: "Invalid XML: Unclosed tag 'unclosed'. (line 1, col 1)" })
    expect(run('<unclosed>', 'minify').error).toBe("Invalid XML: Unclosed tag 'unclosed'. (line 1, col 1)")
    expect(run('<unclosed>', 'xml-to-json')).toEqual({ output: '', error: "Invalid XML: Unclosed tag 'unclosed'." })
  })

  it('reports bad JSON input', () => {
    expect(run('[1,2]', 'json-to-xml')).toEqual({
      output: '',
      error: 'JSON root must be an object whose keys become element names, e.g. {"root": {...}}.',
    })
    expect(run('{bad', 'json-to-xml').error).toMatch(/^Invalid JSON: /)
  })

  it('returns nothing for blank input (the service itself says it is empty)', () => {
    expect(run('   ')).toEqual({ output: '' })
    expect(processXml('  ', 'format')).toEqual({ output: '', error: 'Input is empty.' })
  })
})
