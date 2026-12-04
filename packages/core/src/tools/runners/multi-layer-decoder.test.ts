import { describe, expect, it } from 'vitest'
import { runner } from './multi-layer-decoder'
import { decodeHtmlEntities, decompressBase64, isZlib, parseBase64, parseHex } from './lib/multi-layer-decode'

type R = { output: string; error?: string; meta?: { layers: { kind: string }[]; stop: string; notes: string[] } }
const run = async (input: string, mode?: string) => (await runner.run(input, { mode })) as R

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)))
const b64url = (s: string) => b64(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const hex = (s: string) => Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, '0')).join('')
const kinds = (r: R) => r.meta!.layers.map((l) => l.kind)

async function compress(text: string, format: 'gzip' | 'deflate'): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream(format))
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  return btoa(String.fromCharCode(...bytes))
}

describe('multi-layer-decoder runner', () => {
  it('peels URL → Base64 → JSON and pretty-prints', async () => {
    const r = await run(encodeURIComponent(b64('{"user":"alice","role":"admin"}')))
    expect(kinds(r)).toEqual(['url', 'base64', 'json'])
    expect(r.output).toBe('{\n  "user": "alice",\n  "role": "admin"\n}')
    expect(r.meta!.stop).toBe('stable')
  })

  it('handles base64url without padding, and hex before Base64', async () => {
    expect((await run(b64url('subject?=ok>>'))).output).toBe('subject?=ok>>')
    const h = await run(hex('Hello, example.com'))
    expect(kinds(h)).toEqual(['hex'])
    expect(h.output).toBe('Hello, example.com')
  })

  it('decompresses Base64 gzip and zlib', async () => {
    const text = 'compressed hello from example.com '.repeat(5)
    const gz = await run(await compress(text, 'gzip'))
    expect(kinds(gz)).toEqual(['gzip'])
    expect(gz.output).toBe(text)

    const z = await run(await compress('{"a":1}', 'deflate'))
    expect(kinds(z)).toEqual(['zlib', 'json'])
    expect(z.output).toBe('{\n  "a": 1\n}')
  })

  it('decodes a JWT header and payload and stops', async () => {
    const token = [b64url('{"alg":"HS256","typ":"JWT"}'), b64url('{"sub":"demo","name":"Test User"}'), 'ZGVtbw'].join('.')
    const r = await run('Bearer ' + token)
    expect(kinds(r)).toEqual(['jwt'])
    expect(r.output).toBe(
      '{\n  "header": {\n    "alg": "HS256",\n    "typ": "JWT"\n  },\n  "payload": {\n    "sub": "demo",\n    "name": "Test User"\n  }\n}',
    )
    expect(r.meta!.notes.join(' ')).toMatch(/signature was not checked/)
  })

  it('unquotes JSON strings and decodes HTML entities (all of them, like the browser)', async () => {
    const j = await run('"{\\"a\\":1,\\"b\\":[true]}"')
    expect(kinds(j)).toEqual(['json-string', 'json'])
    expect(j.output).toBe('{\n  "a": 1,\n  "b": [\n    true\n  ]\n}')

    const h = await run('&lt;b&gt;Tom &amp; Jerry&#39;s&lt;/b&gt; &hellip;')
    expect(kinds(h)).toEqual(['html'])
    expect(h.output).toBe("<b>Tom & Jerry's</b> …")
  })

  it('leaves plain text alone', async () => {
    for (const s of ['hello world', 'test', 'deadbeef', 'password', 'cafe']) {
      const r = await run(s)
      expect(r.meta!.layers, s).toEqual([])
      expect(r.output).toBe(s)
      expect(r.meta!.notes).toEqual(['No encoding layer was detected. The input is shown unchanged.'])
    }
  })

  it('stops at the layer cap, and peels one layer in "one" mode', async () => {
    let v = 'deep value'
    for (let i = 0; i < 12; i++) v = b64(v)
    const r = await run(v, 'auto')
    expect(r.meta!.layers).toHaveLength(10)
    expect(r.meta!.stop).toBe('max-layers')
    expect(r.output).toBe(b64(b64('deep value')))

    const one = await run(encodeURIComponent(b64('hello')), 'one')
    expect(kinds(one)).toEqual(['url'])
    expect(one.output).toBe(b64('hello'))
    expect(one.meta!.notes[0]).toBe('There is another layer (Base64). Use the result as input to peel it.')
  })

  it('stops on binary data with a known header and on broken gzip', async () => {
    const png = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13))
    const r = await run(png)
    expect(r.meta!.stop).toBe('binary')
    expect(r.meta!.notes[0]).toBe('Base64 decodes to a PNG image (12 bytes), not text. Stopped here.')
    expect(r.output).toBe(png)

    const bad = await run(btoa(String.fromCharCode(0x1f, 0x8b, 1, 2, 3, 4)))
    expect(bad.meta!.stop).toBe('error')
    expect(bad.meta!.notes[0]).toBe('Could not decompress: the data is not a valid gzip stream, or it is corrupt or truncated.')
  })

  it('keeps a stray percent sign and decodes valid escapes', async () => {
    expect((await run('100% sure: a%20b')).output).toBe('100% sure: a b')
  })

  it('reports blank input like the website', async () => {
    expect(await run('   ')).toEqual({ output: '', error: 'Nothing to decode.' })
  })
})

describe('multi-layer-decoder helpers', () => {
  it('parses Base64 variants and hex', () => {
    expect(parseBase64('YQ==')?.bytes).toEqual(new Uint8Array([0x61]))
    expect(parseBase64('ab+c_d')).toBeNull()
    expect(parseBase64('abcde')).toBeNull()
    expect(parseHex('0x48:65 6c-6c')).toEqual(new Uint8Array([0x48, 0x65, 0x6c, 0x6c]))
    expect(parseHex('abc')).toBeNull()
  })

  it('recognises zlib headers and decodes the fallback entities', () => {
    expect(isZlib(new Uint8Array([0x78, 0x9c]))).toBe(true)
    expect(isZlib(new Uint8Array([0x78, 0x9d]))).toBe(false)
    expect(decodeHtmlEntities('&#x1F600; &#65; &nbsp; &bogus;')).toBe('😀 A \u00a0 &bogus;')
  })

  it('decompressBase64 reports bad input with the website wording', async () => {
    expect(await decompressBase64('ab$c')).toEqual({
      success: false,
      output: '',
      error: 'Invalid Base64: unexpected character "$" at position 3.',
    })
    expect(await decompressBase64('  ')).toEqual({ success: true, output: '' })
  })
})
