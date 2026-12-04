import { describe, expect, it } from 'vitest'
import { runner } from './yaml-formatter'

const run = (input: string, mode?: string) =>
  runner.run(input, { mode }) as { output: string; error?: string; meta?: Record<string, unknown> }

const yaml = [
  'service:   web',
  'ports: [80, 443]',
  'defaults: &d',
  '  image: nginx:1.27',
  '  restart: always',
  'app:',
  '  <<: *d',
  '  host: app.example.com',
  'released: 2024-01-05',
  'enabled: yes',
].join('\n')

describe('yaml-formatter runner', () => {
  it('formats YAML by default, resolving merge keys and keeping YAML 1.2 scalars', () => {
    expect(run(yaml).output).toBe(
      [
        'service: web',
        'ports:',
        '  - 80',
        '  - 443',
        'defaults:',
        '  image: nginx:1.27',
        '  restart: always',
        'app:',
        '  image: nginx:1.27',
        '  restart: always',
        '  host: app.example.com',
        "released: '2024-01-05'",
        'enabled: \'yes\'',
        '',
      ].join('\n'),
    )
  })

  it('validates YAML', () => {
    expect(run(yaml, 'validate')).toEqual({ output: 'Valid YAML' })
    const bad = run('a: 1\n  b: 2', 'validate')
    expect(bad.output).toBe('')
    expect(bad.error).toMatch(/^Invalid YAML: bad indentation of a mapping entry/)
  })

  it('converts YAML to JSON (dates stay strings)', () => {
    expect(run('name: demo\nreleased: 2024-01-05\nlist:\n  - 1\n  - true\n  - null', 'yaml-to-json').output).toBe(
      '{\n  "name": "demo",\n  "released": "2024-01-05",\n  "list": [\n    1,\n    true,\n    null\n  ]\n}',
    )
    expect(run('# only a comment', 'yaml-to-json').output).toBe('null')
  })

  it('converts JSON to YAML', () => {
    expect(run('{"name":"demo","tags":["a","b"],"nested":{"on":true}}', 'json-to-yaml').output).toBe(
      'name: demo\ntags:\n  - a\n  - b\nnested:\n  \'on\': true\n',
    )
    expect(run('{bad', 'json-to-yaml').error).toMatch(/^Invalid JSON: /)
  })

  it('reports invalid YAML in format and yaml-to-json', () => {
    expect(run('a: [1, 2', 'format').error).toMatch(/^Invalid YAML: /)
    expect(run('a: [1, 2', 'yaml-to-json').error).toMatch(/^Invalid YAML: /)
  })

  it('returns nothing for blank input', () => {
    expect(run('  \n ')).toEqual({ output: '' })
  })
})
