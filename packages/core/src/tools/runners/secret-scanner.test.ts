import { describe, expect, it } from 'vitest'
import { runner, SecretScannerService } from './secret-scanner'

const run = (input: string) => runner.run(input) as { output: string; error?: string; meta?: Record<string, unknown> }

// Every credential-shaped value is assembled at run time from obviously fake parts, so the source file
// contains nothing a secret scanner (or a reviewer) could mistake for a real key.
const fakeAwsKeyId = 'AKIA' + 'EXAMPLEDEMO00000'
const fakeSlack = ['xoxb', '000000000000', 'demo', 'token', 'value'].join('-')
const fakeJwt = [{ alg: 'none' }, { sub: 'demo' }].map((o) => Buffer.from(JSON.stringify(o)).toString('base64url')).join('.') + '.demo'

describe('secret-scanner runner', () => {
  it('has no modes and reports findings sorted by severity', () => {
    expect(runner.spec.modes).toEqual([])
    const r = run([`aws_key = ${fakeAwsKeyId}`, 'password=demo-password-123', 'db_host: 10.0.0.5'].join('\n'))
    expect(r.output).toBe(
      [
        'Secret & Credential Scan Report',
        '================================',
        '',
        'Total matches : 3',
        '  CRITICAL    : 1',
        '  HIGH        : 1',
        '  MEDIUM      : 1',
        '',
        'Findings:',
        '---------',
        '',
        '[CRITICAL] AWS Access Key ID',
        '  Line        : 1',
        '  Value       : AKIA****00',
        '  Recommended : Revoke this AWS access key immediately in the IAM console and rotate credentials.',
        '',
        '[HIGH] Generic Password',
        '  Line        : 2',
        '  Value       : demo****23',
        '  Recommended : Remove hardcoded passwords and use environment variables or a secrets manager.',
        '',
        '[MEDIUM] IP Address in Config Context',
        '  Line        : 3',
        '  Value       : 10****',
        '  Recommended : Avoid hardcoding IP addresses. Use configuration files or environment variables.',
        '',
        '---',
        'Action required: Rotate all flagged credentials immediately.',
        'Use .gitignore and pre-commit hooks (e.g. git-secrets, truffleHog) to prevent future leaks.',
      ].join('\n'),
    )
    expect(r.meta).toMatchObject({ total: 3, critical: 1, high: 1, medium: 1 })
    expect((r.meta?.findings as { type: string }[]).map((f) => f.type)).toEqual([
      'AWS Access Key ID', 'Generic Password', 'IP Address in Config Context',
    ])
  })

  it('reports a value hit by a specific and a generic pattern once', () => {
    const r = run(`SLACK_TOKEN=${fakeSlack}`)
    expect(r.output).toContain('Total matches : 1')
    expect(r.output).toContain('[CRITICAL] Slack Token')
    expect(r.output).not.toContain('Generic Token')
  })

  it('finds JWTs, connection strings and private key headers', () => {
    const r = run([`auth: ${fakeJwt}`, 'url = postgres://app:demo-pw@db.example.com:5432/app', '-----BEGIN PRIVATE KEY-----'].join('\n'))
    expect(r.output).toContain('[HIGH] JWT Token')
    expect(r.output).toContain('[CRITICAL] Credentials in URL')
    expect(r.output).toContain('[CRITICAL] Private Key Block')
  })

  it('does not report placeholders or references (website vectors)', () => {
    const redacted = [
      'WARN retry token=[SECRET] [TOKEN] password=[SECRET]',
      'db password: ******** api_key=<redacted>',
      'pwd=[REDACTED_VALUE] secret=<REDACTED>',
      'DB_PASSWORD=${DB_PASSWORD}',
    ].join('\n')
    expect(run(redacted).output).toBe(
      [
        'Secret & Credential Scan Report',
        '================================',
        '',
        'Total matches : 0',
        '  CRITICAL    : 0',
        '  HIGH        : 0',
        '  MEDIUM      : 0',
        '',
        'No secrets or credentials detected.',
        '',
        'Note: Automated scanning cannot guarantee 100% detection.',
        'Always review your code manually before committing.',
      ].join('\n'),
    )
    const r = run('password=[SECRET]\npassword=demo-password-123')
    expect(r.output).toContain('Total matches : 1')
    expect(r.output).toContain('Line        : 2')
  })

  it('recognises placeholder shapes only', () => {
    expect(SecretScannerService.isPlaceholder('[SECRET]')).toBe(true)
    expect(SecretScannerService.isPlaceholder('*****')).toBe(true)
    expect(SecretScannerService.isPlaceholder('<redacted>')).toBe(true)
    expect(SecretScannerService.isPlaceholder('[secret]x')).toBe(false)
    expect(SecretScannerService.isReference('process.env.API_KEY')).toBe(true)
  })

  it('reports blank input with the website wording', () => {
    expect(run('   ')).toEqual({ output: '', error: 'No text provided to scan.' })
  })
})
