import { describe, expect, it } from 'vitest'
import { defang, refang, runner, unwrapUrl } from './ioc-defang-refang'

const run = (input: string, mode?: string) =>
  runner.run(input, { mode }) as { output: string; error?: string; meta?: Record<string, unknown> }

const SHA256_EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
const MD5_EMPTY = 'd41d8cd98f00b204e9800998ecf8427e'

describe('ioc-defang-refang runner', () => {
  it('defangs only the IOCs by default (website vector)', () => {
    expect(runner.spec.defaultMode).toBe('defang')
    expect(run('Visit https://evil.example.com/path or 192.168.1.10 and mail a@b.io.').output).toBe(
      'Visit hxxps://evil[.]example[.]com/path or 192[.]168[.]1[.]10 and mail a[@]b[.]io.',
    )
  })

  it('leaves filenames and version numbers alone, and is idempotent', () => {
    expect(run('Beacon to cdn.badsite.net, see report.pdf for v2.0.1 and 1.2.3.').output).toBe(
      'Beacon to cdn[.]badsite[.]net, see report.pdf for v2.0.1 and 1.2.3.',
    )
    const once = run('evil.com and http://x.org').output
    expect(once).toBe('evil[.]com and hxxp://x[.]org')
    expect(run(once).output).toBe(once)
    expect(run('ftp://files.example.org/a.zip').output).toBe('fxp://files[.]example[.]org/a.zip')
  })

  it('refangs the common forms (website vectors)', () => {
    expect(run('hxxp://bad[.]site(.)com and 10[.]0[.]0[.]1', 'refang').output).toBe('http://bad.site.com and 10.0.0.1')
    expect(run('h**ps[://]a{.}b[dot]c(dot)io', 'refang').output).toBe('https://a.b.c.io')
    expect(run('HXXPS[:]//EVIL[.]COM', 'refang').output).toBe('HTTPS://EVIL.COM')
    expect(run('ops[at]corp[.]com, x[@]y[.]io', 'refang').output).toBe('ops@corp.com, x@y.io')
    expect(run('mail example dot com today', 'refang').output).toBe('mail example.com today')
    expect(run('join the dot points', 'refang').output).toBe('join the dot points')
  })

  it('extracts IOCs grouped by kind, unique and in order', () => {
    const text = [
      'C2 hxxps://evil[.]example[.]com/gate and 203.0.113.7, again 203.0.113.7',
      `drop ${SHA256_EMPTY} and ${MD5_EMPTY.toUpperCase()} via ops@corp.example.co.uk`,
      'exploits cve-2021-44228; v6 2001:db8::1',
    ].join('\n')
    const r = run(text, 'extract')
    expect(r.output).toBe(
      [
        '# URLs\nhttps://evil.example.com/gate',
        '# Domains\nevil.example.com\ncorp.example.co.uk',
        '# IPv4 addresses\n203.0.113.7',
        '# IPv6 addresses\n2001:db8::1',
        '# Email addresses\nops@corp.example.co.uk',
        `# MD5 hashes\n${MD5_EMPTY}`,
        `# SHA-256 hashes\n${SHA256_EMPTY}`,
        '# CVE IDs\nCVE-2021-44228',
      ].join('\n\n'),
    )
    expect((r.meta?.counts as Record<string, number>).ipv4).toBe(1)
  })

  it('gives empty output for text with nothing to change', () => {
    expect(run('Plain prose with full stops. No IOCs here.', 'extract').output).toBe('')
    expect(run('')).toEqual({ output: '' })
  })

  it('exports the helpers with options', () => {
    expect(defang('HTTP://X.COM', { bracketScheme: true })).toBe('HXXP[://]X[.]COM')
    expect(defang('see report.pdf', { tld: 'loose' })).toBe('see report[.]pdf')
    expect(refang('example dot com', { spokenDots: false })).toBe('example dot com')
    const u = unwrapUrl('https://www.google.com/url?q=https://example.com/a&sa=D')
    expect(u.final).toBe('https://example.com/a')
  })
})
