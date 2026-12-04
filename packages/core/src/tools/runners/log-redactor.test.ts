import { describe, expect, it } from 'vitest'
import { DEFAULT_REDACTIONS, redactLog, runner } from './log-redactor'

const run = (input: string, mode?: string) =>
  runner.run(input, { mode }) as { output: string; error?: string; meta?: Record<string, unknown> }
const mask = (s: string) => run(s).output

// Fake token shapes are assembled at run time so the source holds no secret-looking literals.
const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
const fakeJwt = `${b64u({ alg: 'HS256' })}.${b64u({ sub: 'demo-user' })}.demo-signature`
const fakeGhp = 'ghp_' + 'x'.repeat(36)

describe('log-redactor runner', () => {
  it('masks emails, IPs, secrets in key=value pairs and URL secrets', () => {
    const r = run(
      '2026-03-14T10:15:30Z INFO login user=jane.doe@example.com from 203.0.113.42 password=hunter2demo\n' +
        'GET https://api.example.com/cb?code=abc123&state=ok',
    )
    expect(r.output).toBe(
      '2026-03-14T10:15:30Z INFO login user=[EMAIL] from [IP] password=[SECRET]\n' +
        'GET https://api.example.com/cb?code=[SECRET]&state=ok',
    )
    expect(r.meta).toEqual({ counts: { SECRET: 2, EMAIL: 1, IP: 1 }, total: 4 })
  })

  it('labels a JWT inside a Bearer header once, and masks known API key shapes', () => {
    expect(mask(`Authorization: Bearer ${fakeJwt}`)).toBe('Authorization: Bearer [TOKEN]')
    expect(mask(`jwt ${fakeJwt} key ${fakeGhp}`)).toBe('jwt [JWT] key [API_KEY]')
  })

  it('masks Luhn-valid card numbers only', () => {
    expect(mask('card 4111 1111 1111 1111 ok')).toBe('card [CARD] ok')
    expect(mask('order 4111 1111 1111 1112')).toBe('order 4111 1111 1111 1112')
  })

  it('masks international and national phone numbers (website vectors)', () => {
    expect(mask('customer (phone +44 20 7946 0958) called')).toBe('customer (phone [PHONE]) called')
    expect(mask('call +1 (555) 010-1234.')).toBe('call [PHONE].')
    expect(mask('office 020 7946 0958, desk (555) 010-1234 or 555-010-1234')).toBe('office [PHONE], desk [PHONE] or [PHONE]')
    expect(mask('{"phone":"+44 20 7946 0958"}')).toBe('{"phone":"[PHONE]"}')
  })

  it('leaves timestamps, epochs, dates, ids and versions alone (website vectors)', () => {
    const text = [
      '2026-03-14T10:15:30Z INFO took 30 seconds',
      '2026-03-14 10:15:30 +01:00 build 1.2.3 port 8080-8443',
      'createdAt=1767225600 updatedAt=1767312000000 order 4821 id=550e8400-e29b-41d4-a716-446655440000',
      'error 502 after 30 seconds, total 1 000 000 items, offset +0100',
    ].join('\n')
    expect(mask(text)).toBe(text)
    expect(mask('from 203.0.113.42 and 198.51.100.7')).toBe('from [IP] and [IP]')
  })

  it('pseudonymizes with stable numbering per value', () => {
    const r = run('a@example.com -> b@example.com -> a@example.com from 10.0.0.1', 'pseudonymize')
    expect(r.output).toBe('[EMAIL_1] -> [EMAIL_2] -> [EMAIL_1] from [IP_1]')
    expect(r.meta).toEqual({ counts: { EMAIL: 3, IP: 1 }, total: 4 })
  })

  it('masks a private key block and skips null/boolean/masked values', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nZGVtbw==\n-----END PRIVATE KEY-----'
    expect(mask(`key:\n${pem}\ndone`)).toBe('key:\n[PRIVATE_KEY]\ndone')
    expect(mask('token=null enabled=true secret=***')).toBe('token=null enabled=true secret=***')
  })

  it('reports blank input with the website wording', () => {
    expect(run('  \n')).toEqual({ output: '', error: 'Paste some log lines, a stack trace or a payload to redact.' })
  })

  it('exposes the redactor with selectable kinds', () => {
    expect(DEFAULT_REDACTIONS).not.toContain('uuid')
    const id = '550e8400-e29b-41d4-a716-446655440000'
    expect(redactLog(`id ${id}`, { kinds: ['uuid'], style: 'mask' }).output).toBe('id [UUID]')
    expect(redactLog('phone +44 20 7946 0958', { kinds: DEFAULT_REDACTIONS.filter((k) => k !== 'phone'), style: 'mask' }).output).toBe(
      'phone +44 20 7946 0958',
    )
  })
})
