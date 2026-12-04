import { describe, expect, it } from 'vitest'
import { decodeJwtReport, runner } from './jwt-decoder'

const run = (input: string, mode?: string) => runner.run(input, { mode }) as { output: string; error?: string }

// Tokens are built at test time from small JSON; the signature part is an obvious placeholder.
const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
const token = (header: unknown, payload: unknown, sig = 'demo-signature') => `${b64u(header)}.${b64u(payload)}.${sig}`

describe('jwt-decoder runner', () => {
  const t = token({ alg: 'HS256', typ: 'JWT' }, { sub: '42', name: 'José', iat: 1700000000 })

  it('defaults to the payload as pretty JSON', () => {
    expect(runner.spec.defaultMode).toBe('payload')
    expect(run(t).output).toBe('{\n  "sub": "42",\n  "name": "José",\n  "iat": 1700000000\n}')
  })

  it('ignores a leading Bearer prefix and surrounding whitespace', () => {
    expect(JSON.parse(run(`  Bearer ${t}\n`).output)).toEqual({ sub: '42', name: 'José', iat: 1700000000 })
  })

  it('decodes UTF-8 claims correctly', () => {
    const out = run(token({ alg: 'none' }, { name: 'José 😀' }, ''), 'full').output
    expect(out).toContain('"name": "José 😀"')
  })

  it('prints the full report like the website', () => {
    const full = token(
      { alg: 'HS256', typ: 'JWT' },
      { iss: 'https://auth.example.com', sub: 'user-1', aud: ['api', 'web'], iat: 1700000000, nbf: 1700000000, exp: 4102444800 },
    )
    expect(decodeJwtReport(full, 1800000000).output).toBe(
      [
        '── HEADER ──────────────────────────────────────',
        '{\n  "alg": "HS256",\n  "typ": "JWT"\n}',
        '',
        '── PAYLOAD ─────────────────────────────────────',
        '{\n  "iss": "https://auth.example.com",\n  "sub": "user-1",\n  "aud": [\n    "api",\n    "web"\n  ],\n  "iat": 1700000000,\n  "nbf": 1700000000,\n  "exp": 4102444800\n}',
        '',
        '── CLAIMS ──────────────────────────────────────',
        'Issuer (iss):      https://auth.example.com',
        'Subject (sub):     user-1',
        'Audience (aud):    api, web',
        'Issued at (iat):   Tue, 14 Nov 2023 22:13:20 GMT',
        'Not before (nbf):  Tue, 14 Nov 2023 22:13:20 GMT',
        'Expires (exp):     Fri, 01 Jan 2100 00:00:00 GMT  Valid',
        '',
        '── SIGNATURE ───────────────────────────────────',
        'demo-signature',
        '(Signature is NOT verified — this is decode-only)',
      ].join('\n'),
    )
  })

  it('marks expired and not-yet-valid tokens', () => {
    expect(run(token({ alg: 'none' }, { exp: 0 }, ''), 'full').output).toContain('Thu, 01 Jan 1970 00:00:00 GMT  EXPIRED!')
    expect(decodeJwtReport(token({ alg: 'none' }, { nbf: 2000 }, ''), 1000).output).toContain(
      'Not before (nbf):  Thu, 01 Jan 1970 00:33:20 GMT  Not yet valid!',
    )
  })

  it('rejects tokens without three parts', () => {
    const msg = 'Invalid JWT: must have exactly 3 parts separated by dots (header.payload.signature).'
    expect(run('abc')).toEqual({ output: '', error: msg })
    expect(run('header.payload', 'full')).toEqual({ output: '', error: msg })
    expect(run('not.a.jwt.at.all', 'full').error).toBe(msg)
    expect(run('').error).toBe(msg)
  })

  it('reports a payload that is not JSON', () => {
    expect(run('aGVsbG8.aGVsbG8.x').error).toMatch(/^Failed to decode JWT payload: /)
    expect(run('aGVsbG8.aGVsbG8.x', 'full').error).toMatch(/^Failed to decode JWT: /)
  })
})
