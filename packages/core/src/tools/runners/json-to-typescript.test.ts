import { describe, expect, it } from 'vitest'
import { jsonToTypescript, runner } from './json-to-typescript'

const run = (input: string, mode?: string, options?: Record<string, unknown>) =>
  runner.run(input, { mode, options }) as { output: string; error?: string }

describe('json-to-typescript runner', () => {
  // Vectors from the website's json-to-typescript.vitest.ts, with exact outputs.
  it('generates an interface from a flat object', () => {
    expect(run('{"id":1,"name":"Alice","active":true}').output).toBe(
      'interface Root {\n  id: number;\n  name: string;\n  active: boolean;\n}',
    )
  })

  it('generates nested interfaces, dependencies first', () => {
    expect(run('{"user":{"id":1,"email":"a@example.com"}}').output).toBe(
      'interface User {\n  id: number;\n  email: string;\n}\n\ninterface Root {\n  user: User;\n}',
    )
  })

  it('handles nulls, string arrays and quoted keys', () => {
    expect(run('{"name":"Alice","lastLogin":null,"tags":["ts","js"],"first-name":"A"}').output).toBe(
      'interface Root {\n  name: string;\n  lastLogin: unknown | null;\n  tags: string[];\n  "first-name": string;\n}',
    )
  })

  it('merges arrays of objects: optional and nullable fields, singular names', () => {
    expect(run('{"categories":[{"id":1,"label":"a"},{"id":2,"label":null},{"id":3}]}').output).toBe(
      'interface Category {\n  id: number;\n  label?: string | null;\n}\n\ninterface Root {\n  categories: Category[];\n}',
    )
    expect(run('[{"id":1,"name":"Alice"},{"id":2}]').output).toBe('interface Root {\n  id: number;\n  name?: string;\n}')
  })

  it('resolves name clashes', () => {
    expect(run('{"a":{"item":{"x":1}},"b":{"item":{"y":"z"}}}').output).toBe(
      [
        'interface Item {\n  x: number;\n}',
        'interface A {\n  item: Item;\n}',
        'interface Item2 {\n  y: string;\n}',
        'interface B {\n  item: Item2;\n}',
        'interface Root {\n  a: A;\n  b: B;\n}',
      ].join('\n\n'),
    )
  })

  it('wraps arrays of primitives and scalar roots', () => {
    expect(run('[1,"a",null]').output).toBe('interface Root {\n  items: (number | string | null)[];\n}')
    expect(run('42').output).toBe('interface Root {\n  value: number;\n}')
  })

  it('type alias mode', () => {
    expect(run('{"id":1,"meta":{}}', 'type').output).toBe(
      'type Meta = {\n  [key: string]: unknown;\n};\n\ntype Root = {\n  id: number;\n  meta: Meta;\n};',
    )
  })

  it('uses a custom root name, trimmed, falling back to Root', () => {
    expect(run('{"id":1}', 'interface', { rootName: 'ApiResponse' }).output).toBe('interface ApiResponse {\n  id: number;\n}')
    expect(run('{"id":1}', 'interface', { rootName: '  ' }).output).toBe('interface Root {\n  id: number;\n}')
    expect(run('{"id":1}', 'interface', { rootName: 'api response' }).output).toBe('interface ApiResponse {\n  id: number;\n}')
  })

  it('reports invalid JSON', () => {
    const r = run('{not valid}')
    expect(r.output).toBe('')
    expect(r.error).toMatch(/^Invalid JSON: /)
    expect(jsonToTypescript('{', 'interface').error).toMatch(/^Invalid JSON: /)
  })

  it('returns nothing for blank input', () => {
    expect(run('   ')).toEqual({ output: '' })
  })
})
