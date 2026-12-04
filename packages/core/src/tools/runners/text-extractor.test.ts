import { describe, expect, it } from 'vitest'
import { EXTRACT_KINDS, extractText, isIPv6, runner, type ExtractKind, type ExtractOptions } from './text-extractor'

const run = (input: string, mode?: string, options?: Record<string, unknown>) =>
  runner.run(input, { mode, options }) as { output: string; error?: string; meta?: Record<string, unknown> }
const get = (text: string, kind: ExtractKind, o: Partial<ExtractOptions> = {}) => {
  const out = extractText(text, kind, o).output
  return out ? out.split('\n') : []
}

// Vectors from the website's text-extractor.vitest.ts.
describe('text-extractor runner', () => {
  it('extracts emails by default, with counts in meta', () => {
    const text =
      'From: Ada <ada@example.com>\nTo: bob.smith@mail.example.org, carol+news@example.co.uk\nCc: ada@example.com\nSee https://example.com/a?b=1 for details.'
    const r = run(text)
    expect(r.output).toBe('ada@example.com\nbob.smith@mail.example.org\ncarol+news@example.co.uk\nada@example.com')
    expect(r.meta).toEqual({ total: 4, unique: 3 })
    expect(run(text, 'emails', { unique: true, sort: true }).output).toBe(
      'ada@example.com\nbob.smith@mail.example.org\ncarol+news@example.co.uk',
    )
  })

  it('ipv4 in a log', () => {
    const text =
      '10.0.0.5 - - [12/Mar/2025] "GET / HTTP/1.1" 200\n192.168.1.20 - - "POST /login" 401\n10.0.0.5 - - "GET /health" 200 (v1.2.3.4567 build)'
    expect(run(text, 'ipv4').output).toBe('10.0.0.5\n192.168.1.20\n10.0.0.5')
    expect(get(text, 'ipv4', { count: true, sort: true })).toEqual(['10.0.0.5\t2', '192.168.1.20\t1'])
    expect(get('256.1.1.1 1.2.3 1.2.3.4.5 1234.1.1.1 1.1.1.1234 version 12.0.1', 'ipv4')).toEqual([])
  })

  it('emails: accepts usual forms, rejects broken ones', () => {
    expect(get('a@b.co, first.last+tag@sub.domain.example, USER_1%x@host-name.io; <x@y.org>.', 'emails')).toEqual([
      'a@b.co', 'first.last+tag@sub.domain.example', 'USER_1%x@host-name.io', 'x@y.org',
    ])
    expect(get('no@tld, @nouser.com, a..b@x.com, .a@x.com, a@-x.com, a@b.c, plain text', 'emails')).toEqual([])
    expect(get('Ada@Example.com ada@example.com', 'emails', { unique: true })).toEqual(['Ada@Example.com'])
  })

  it('urls: trims sentence punctuation and unmatched brackets', () => {
    const text =
      'See https://example.com/a?b=1&c=2#top, (http://x.org/path) and https://en.wikipedia.org/wiki/Foo_(bar). Also www.site.net/x! ftp://files.example.com/a.zip "https://q.io/a"'
    expect(run(text, 'urls').output.split('\n')).toEqual([
      'https://example.com/a?b=1&c=2#top', 'http://x.org/path', 'https://en.wikipedia.org/wiki/Foo_(bar)',
      'www.site.net/x', 'ftp://files.example.com/a.zip', 'https://q.io/a',
    ])
    expect(get('http:// and https://. and mailto:a@b.co', 'urls')).toEqual([])
  })

  it('ipv6: full, compressed, embedded IPv4; rejects times and MACs', () => {
    expect(
      run('2001:0db8:85a3:0000:0000:8a2e:0370:7334 ::1 fe80::1 [2001:db8::1]:443 ::ffff:192.0.2.1 2001:db8::. FF02::2', 'ipv6').output.split('\n'),
    ).toEqual(['2001:0db8:85a3:0000:0000:8a2e:0370:7334', '::1', 'fe80::1', '2001:db8::1', '::ffff:192.0.2.1', '2001:db8::', 'FF02::2'])
    expect(get('12:30:45 aa:bb:cc:dd:ee:ff std::string a::b::c 1:2:3:4:5:6:7:8:9 :: 12345::1 ::ffff:999.1.1.1 dead:beefy', 'ipv6')).toEqual([])
    expect(isIPv6('1:2:3:4:5:6:7::')).toBe(true)
    expect(isIPv6('1::2:3:4:5:6:7:8')).toBe(false)
  })

  it('domains: hosts of URLs and emails; not file names', () => {
    expect(run('Visit example.com, https://sub.example.co.uk/path, mail ada@mail.example.org or xn--bcher-kva.example.', 'domains').output).toBe(
      'example.com\nsub.example.co.uk\nmail.example.org\nxn--bcher-kva.example',
    )
    expect(get('index.html app.config.json -bad.com bad-.com no_underscore.com e.g 1.2.3 a.b', 'domains')).toEqual([])
  })

  it('phones', () => {
    expect(
      run('Call +1 (555) 123-4567, 020 7946 0958, +44 20 7946 0958, 555.123.4567, (030) 1234567 or 5551234567.', 'phones').output.split('\n'),
    ).toEqual(['+1 (555) 123-4567', '020 7946 0958', '+44 20 7946 0958', '555.123.4567', '(030) 1234567', '5551234567'])
    expect(get('2025-03-14 192.168.100.200 3.14159265 12345 id 123456789012345678 abc1234567890', 'phones')).toEqual([])
  })

  it('tags', () => {
    expect(run('Loving #Angular21 and #日本語 with @ada_l and @bob! mail a@b.co issue #123 a#b &#x27; path/#frag', 'tags').output).toBe(
      '#Angular21\n#日本語\n@ada_l\n@bob',
    )
  })

  it('numbers, with numeric sort', () => {
    expect(run('Total 42 items, -3.5 degrees, 1e6 ops, 6.02E+23, width 10px, 5-3, 3.14. v1.2.3 10.0.0.1 abc123 x=7', 'numbers').output).toBe(
      '42\n-3.5\n1e6\n6.02E+23\n10\n5\n3\n3.14\n7',
    )
    expect(run('10 9 -2 1e3 2.5', 'numbers', { sort: true }).output).toBe('-2\n2.5\n9\n10\n1e3')
  })

  it('uuids, dates and colors', () => {
    expect(
      run('id=123e4567-e89b-12d3-a456-426614174000 {F47AC10B-58CC-4372-A567-0E02B2C3D479} 123e4567-e89b-12d3-a456-4266141740000', 'uuids').output,
    ).toBe('123e4567-e89b-12d3-a456-426614174000\nF47AC10B-58CC-4372-A567-0E02B2C3D479')
    expect(run('2025-03-14, 2024-02-29T23:59:59Z, 2025-01-01 08:30, 2025-02-30 2023-02-29 14/03/2025', 'dates').output).toBe(
      '2025-03-14\n2024-02-29T23:59:59Z\n2025-01-01 08:30',
    )
    expect(run('color: #fff; background:#1A2B3C; #abcd #11223344 #ggg #12345 #1234567 &#123; url(#abc)', 'colors').output).toBe(
      '#fff\n#1A2B3C\n#abcd\n#11223344\n#abc',
    )
    expect(run('#FFF #fff #Fff', 'colors', { unique: true }).output).toBe('#FFF')
  })

  it('unique keeps first-seen order, sort is natural', () => {
    const text = 'b10@x.com a@x.com b2@x.com a@x.com b10@x.com a@x.com'
    expect(run(text, 'emails', { unique: true }).output).toBe('b10@x.com\na@x.com\nb2@x.com')
    expect(run(text, 'emails', { sort: true }).output).toBe('a@x.com\na@x.com\na@x.com\nb2@x.com\nb10@x.com\nb10@x.com')
    expect(run(text, 'emails', { unique: true, sort: true }).output).toBe('a@x.com\nb2@x.com\nb10@x.com')
  })

  it('handles CRLF, unicode and emoji around items', () => {
    expect(run('почта: ada@example.com\r\n🌍bob@example.org🌍\r\n', 'emails').output).toBe('ada@example.com\nbob@example.org')
  })

  it('stays linear on a hostile input', () => {
    const text = 'a.'.repeat(200_000)
    for (const kind of EXTRACT_KINDS) {
      const t = performance.now()
      extractText(text, kind)
      expect(performance.now() - t, kind).toBeLessThan(4000) // loose: catches backtracking, not CI coverage overhead
    }
  }, 60000)

  it('empty input, nothing found, custom mode', () => {
    expect(run('')).toEqual({ output: '', meta: { total: 0, unique: 0 } })
    expect(run('nothing here', 'uuids')).toEqual({ output: '', meta: { total: 0, unique: 0 } })
    expect(run('PROJ-1', 'custom')).toEqual({ output: '', error: 'Custom patterns are not available in workflows yet.' })
    expect(() => extractText('x', 'nope' as ExtractKind)).toThrow('Unknown extractor "nope".')
  })
})
