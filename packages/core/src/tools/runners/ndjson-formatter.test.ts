import { describe, expect, it } from 'vitest'
import { runner } from './ndjson-formatter'

const run = (input: string, mode?: string) => runner.run(input, { mode }) as { output: string; error?: string }

const ndjson = '{"id":1,"host":"a.example.com"}\n\n{ "id" : 2, "tags": ["x"] }\n'

describe('ndjson-formatter runner', () => {
  it('validates by default', () => {
    expect(run(ndjson)).toEqual({
      output: `✓ All 2 lines are valid JSON.\n\nStats:\n  Lines: 2\n  Total chars: ${ndjson.length}`,
    })
  })

  it('validate puts per-line details in output and error (website vector)', () => {
    const r = run('{"valid":true}\n{invalid json here}\n{"also":"valid"}', 'validate')
    expect(r.output).toMatch(/^Line 2: /)
    expect(r.error).toMatch(/^1 invalid line\(s\) found\.\n\nLine 2: /)
  })

  it('tolerates a BOM on the first line (website vector)', () => {
    expect(run('\uFEFF{"a":1}', 'validate').error).toBeUndefined()
  })

  it('formats each line compactly', () => {
    expect(run(ndjson, 'format').output).toBe('{"id":1,"host":"a.example.com"}\n{"id":2,"tags":["x"]}')
  })

  it('reports the real line number when blank lines precede the error (website vector)', () => {
    expect(run('{"a":1}\n\n{bad}', 'format').error).toMatch(/^Line 3:/)
    expect(run('{"a":1}\r\n\r\n{bad}', 'to-array').error).toMatch(/^Line 3:/)
  })

  it('converts NDJSON to an array', () => {
    expect(run(ndjson, 'to-array').output).toBe(
      '[\n  {\n    "id": 1,\n    "host": "a.example.com"\n  },\n  {\n    "id": 2,\n    "tags": [\n      "x"\n    ]\n  }\n]',
    )
  })

  it('converts an array to NDJSON', () => {
    expect(run('[{"id":1},"two",3,null]', 'from-array').output).toBe('{"id":1}\n"two"\n3\nnull')
    expect(run('{"id":1}', 'from-array').error).toBe('Input must be a JSON array.')
    expect(run('[1,', 'from-array').error).toBeTruthy()
  })

  it('returns nothing for blank input', () => {
    expect(run('\n  \n')).toEqual({ output: '' })
  })
})
