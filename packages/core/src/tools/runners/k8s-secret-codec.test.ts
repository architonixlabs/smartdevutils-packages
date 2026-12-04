import { describe, expect, it } from 'vitest'
import { dumpYaml, loadAllYaml, loadYaml } from '../../yaml'
import { runner } from './k8s-secret-codec'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any
const run = (input: string, mode?: string) =>
  runner.run(input, { mode }) as { output: string; error?: string; meta?: Record<string, unknown> }
const load = (s: string) => loadAllYaml(s) as Any[]
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')

// The website's registry examples, with obviously fake values.
const EXAMPLE_DECODE = `apiVersion: v1\nkind: Secret\nmetadata:\n  name: db-credentials\n  namespace: prod\ntype: Opaque\ndata:\n  username: ${b64('admin')}\n  password: ${b64('demo-pass')}\n`
const EXAMPLE_ENCODE = 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: api-keys\ntype: Opaque\nstringData:\n  API_KEY: demo-key\n  config.json: |\n    {"debug": false}\n'

describe('k8s-secret-codec runner', () => {
  it('decodes data to stringData by default, keeping the other fields', () => {
    expect(runner.spec.defaultMode).toBe('decode')
    const r = run(EXAMPLE_DECODE)
    expect(r.output).toBe(
      'apiVersion: v1\nkind: Secret\nmetadata:\n  name: db-credentials\n  namespace: prod\ntype: Opaque\nstringData:\n  username: admin\n  password: demo-pass\n',
    )
    expect(r.meta).toEqual({ secrets: 1, decoded: 2, keptAsBase64: 0, notes: [] })
  })

  it('uses RFC 4648 section 10 test vectors', () => {
    const vectors: Record<string, string> = { a: 'Zg==', b: 'Zm8=', c: 'Zm9v', d: 'Zm9vYg==', e: 'Zm9vYmE=', f: 'Zm9vYmFy', empty: '' }
    const r = run(`kind: Secret\ndata:\n${Object.entries(vectors).map(([k, v]) => `  ${k}: "${v}"`).join('\n')}\n`)
    expect(load(r.output)[0].stringData).toEqual({ a: 'f', b: 'fo', c: 'foo', d: 'foob', e: 'fooba', f: 'foobar', empty: '' })
  })

  it('handles multi-document YAML with CRLF and leaves non-Secrets alone', () => {
    const input =
      'apiVersion: v1\r\nkind: ConfigMap\r\nmetadata:\r\n  name: cm\r\ndata:\r\n  a: YWRtaW4=\r\n---\r\nkind: Secret\r\nmetadata:\r\n  name: s\r\ndata:\r\n  a: YWRtaW4=\r\n'
    const r = run(input)
    expect(r.output).toBe(
      'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: cm\ndata:\n  a: YWRtaW4=\n---\nkind: Secret\nmetadata:\n  name: s\nstringData:\n  a: admin\n\n# ConfigMap/cm is not a Secret; left unchanged.\n',
    )
  })

  it('keeps binary and invalid values as Base64 with a note', () => {
    const r = run('kind: Secret\nmetadata:\n  name: tls\ndata:\n  cert: /+7/gA==\n  bad: "not base64!"\n  nul: AAEC\n  ok: b2s=\n')
    const doc = load(r.output)[0]
    expect(doc.data).toEqual({ cert: '/+7/gA==', bad: 'not base64!', nul: 'AAEC' })
    expect(doc.stringData).toEqual({ ok: 'ok' })
    expect(r.output).toContain('# Secret/tls: "cert" is binary (4 bytes, not UTF-8); left under data as it was.')
    expect(r.output).toContain('"bad" is not valid Base64')
    expect(r.output).toContain('"nul" is binary (3 bytes with control characters)')
    expect(r.meta).toMatchObject({ decoded: 1, keptAsBase64: 3 })
  })

  it('quotes decoded values YAML could misread', () => {
    const values = { greeting: 'héllo 🌍', port: '5432', flag: 'yes', nothing: 'null' }
    const r = run(`kind: Secret\ndata:\n${Object.entries(values).map(([k, v]) => `  ${k}: ${b64(v)}`).join('\n')}\n`)
    expect(load(r.output)[0].stringData).toEqual(values)
    expect(r.output).toMatch(/port: ['"]5432['"]/)
    expect(r.output).toMatch(/flag: ['"]yes['"]/)
  })

  it('existing stringData wins over data; List objects and JSON input work', () => {
    const doc = load(run('kind: Secret\ndata:\n  a: YWRtaW4=\n  b: YWRtaW4=\nstringData:\n  a: override\n').output)[0]
    expect(doc.stringData).toEqual({ b: 'admin', a: 'override' })
    const json = JSON.stringify({
      apiVersion: 'v1', kind: 'List',
      items: [{ kind: 'Secret', metadata: { name: 'x', creationTimestamp: '2024-01-01T00:00:00Z' }, data: { a: 'YWRtaW4=' } }],
    })
    const list = load(run(json).output)[0]
    expect(list.items[0].stringData).toEqual({ a: 'admin' })
    expect(list.items[0].metadata.creationTimestamp).toBe('2024-01-01T00:00:00Z')
  })

  it('encodes stringData to data', () => {
    const r = run(EXAMPLE_ENCODE, 'encode')
    expect(r.output).toBe(
      `apiVersion: v1\nkind: Secret\nmetadata:\n  name: api-keys\ntype: Opaque\ndata:\n  API_KEY: ${b64('demo-key')}\n  config.json: eyJkZWJ1ZyI6IGZhbHNlfQo=\n`,
    )
    expect(r.meta).toEqual({ secrets: 1, encoded: 2, keptAsBase64: 0, notes: [] })
  })

  it('merges into existing data and notes non-string values', () => {
    const r = run('kind: Secret\ndata:\n  keep: a2VlcA==\nstringData:\n  port: 5432\n  u: "ü"\n', 'encode')
    expect(load(r.output)[0].data).toEqual({ keep: 'a2VlcA==', port: 'NTQzMg==', u: 'w7w=' })
    expect(r.output).toContain('# document 1: "port" was number, not a string; encoded as "5432". Quote it in stringData.')
  })

  it('round-trips encode and decode', () => {
    const manifest = dumpYaml({ apiVersion: 'v1', kind: 'Secret', metadata: { name: 'rt' }, stringData: { small: "it's", multi: 'a\nb\n' } })
    const encoded = run(manifest, 'encode').output
    expect(load(encoded)[0].stringData).toBeUndefined()
    expect(load(run(encoded, 'decode').output)[0]).toEqual(loadYaml(manifest))
  })

  it('reports empty, malformed and secret-less input with the website wording', () => {
    expect(run('')).toEqual({ output: '', error: 'Paste a Kubernetes Secret manifest.' })
    expect(run('a: [').error).toMatch(/^Invalid YAML: /)
    expect(run('kind: Deployment\nspec: {}', 'encode').error).toBe(
      'No Secret found. Expected a manifest with "kind: Secret" and a data: or stringData: map.',
    )
  })
})
