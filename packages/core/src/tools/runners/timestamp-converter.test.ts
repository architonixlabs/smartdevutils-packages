// The website's timestamp-formats vitest, run against the ported module, plus runner-level checks.
// `now` and `timeZone` are fixed so the Relative and Local lines are reproducible.
import { describe, expect, it } from 'vitest';
import { runner } from './timestamp-converter';
import { allFormats, detectFormat, formatReport, momentToMs, readAs, readTimestamp, relativeTime } from './lib/timestamp-formats';

const FIXED = { now: String(Date.UTC(2026, 4, 21, 12, 0, 0)), timeZone: 'UTC' };
const run = (input: string, mode?: string, options?: Record<string, unknown>) =>
  runner.run(input, { mode, options: { ...FIXED, ...options } }) as { output: string; error?: string; meta?: Record<string, unknown> };

describe('timestamp-converter runner', () => {
  it('writes the full report for a detected Unix time', () => {
    expect(run('1748793600').output).toBe(
      [
        'Read as: Unix seconds (detected; change it with "Read input as")',
        '',
        'ISO 8601 (UTC)               2025-06-01T16:00:00.000Z',
        'RFC 2822 / HTTP date         Sun, 01 Jun 2025 16:00:00 GMT',
        'Local (UTC)                  Sunday, 1 June 2025 at 16:00:00 UTC',
        'Unix seconds                 1748793600',
        'Unix milliseconds            1748793600000',
        'Unix microseconds            1748793600000000',
        'Unix nanoseconds             1748793600000000000',
        'Excel / Sheets serial (UTC)  45809.66666667',
        '.NET ticks                   638843904000000000',
        'Windows FILETIME / LDAP      133932672000000000',
        'WebKit / Chrome time         13393267200000000',
        'Apple Cocoa / Core Data      770486400',
        'Relative                     11 months ago',
        '',
        'The same number read as another format:',
        '  Unix milliseconds: 1970-01-21T05:46:33.600Z',
        '  Unix microseconds: 1970-01-01T00:29:08.793Z',
        '  Unix nanoseconds: 1970-01-01T00:00:01.748Z',
        '  Apple Cocoa / Core Data: 2056-06-01T16:00:00.000Z',
      ].join('\n'),
    );
  });

  it('reads the input as the chosen format', () => {
    const r = run('01ARZ3NDEKTSV4RRFFQ69G5FAV', 'todate', { readAs: 'ulid' });
    expect(r.output.split('\n')[0]).toBe('Read as: ULID');
    expect(r.output).toContain('Unix milliseconds            1469922850259');
    expect(r.output).toContain('Relative                     9 years ago');
    expect(r.meta).toMatchObject({ readAs: 'ulid', iso: '2016-07-30T23:54:10.259Z' });
    expect(run('638843904000000000', 'todate', { readAs: 'dotnet-ticks' }).meta?.iso).toBe('2025-06-01T16:00:00.000Z');
  });

  it('reads dates in totimestamp mode, in the chosen time zone', () => {
    const r = run('2025-06-01T16:00:00Z', 'totimestamp', { timeZone: 'Asia/Kolkata' });
    expect(r.output.split('\n')[0]).toBe('Read as: Date text (ISO 8601, RFC 2822...)');
    expect(r.output).toContain('Local (Asia/Kolkata)         Sunday, 1 June 2025 at 21:30:00 GMT+5:30');
    expect(r.output).not.toContain('another format');
    expect(run('now', 'totimestamp').meta?.iso).toBe('2026-05-21T12:00:00.000Z');
    expect(run('now', 'totimestamp', { now: '2026-01-02T03:04:05Z' }).meta?.iso).toBe('2026-01-02T03:04:05.000Z');
  });

  it('ignores readAs in totimestamp mode', () => {
    expect(run('1748793600', 'totimestamp', { readAs: 'unix-s' }).error).toMatch(/is not a date this tool can read/);
  });

  it('returns the website error messages', () => {
    expect(run('550e8400-e29b-41d4-a716-446655440000')).toEqual({
      output: '',
      error: 'This is a version 4 UUID. Only versions 1, 6 and 7 contain a time.',
    });
    expect(run('abc', 'todate', { readAs: 'unix-us' }).error).toBe('Unix microseconds must be a whole number.');
  });

  it('returns nothing for blank input', () => {
    expect(run('   ')).toEqual({ output: '' });
  });

  it('defaults the time zone to UTC', () => {
    const r = runner.run('1748793600', { options: { now: FIXED.now } }) as { output: string };
    expect(r.output).toContain('Local (UTC)');
  });
});


const iso = (text: string, f: Parameters<typeof readAs>[1]) => new Date(momentToMs(readAs(text, f))).toISOString();
const NOW = () => Date.UTC(2026, 4, 21, 12, 0, 0);

describe('timestamp formats', () => {
  it('detects numbers by size', () => {
    expect(detectFormat('1748793600')).toBe('unix-s');
    expect(detectFormat('1748793600000')).toBe('unix-ms');
    expect(detectFormat('1748793600000000')).toBe('unix-us');
    expect(detectFormat('13392000000000000')).toBe('webkit');
    expect(detectFormat('133932672000000000')).toBe('filetime');
    expect(detectFormat('638843904000000000')).toBe('dotnet-ticks');
    expect(detectFormat('1748793600000000000')).toBe('unix-ns');
    expect(detectFormat('45809.5')).toBe('excel');
    expect(detectFormat('01ARZ3NDEKTSV4RRFFQ69G5FAV')).toBe('ulid');
    expect(detectFormat('507f1f77bcf86cd799439011')).toBe('objectid');
    expect(detectFormat('0190163d-8694-739b-aea5-966c26f8ad91')).toBe('uuid');
    expect(detectFormat('2026-05-21T12:00:00Z')).toBe('date-string');
  });

  it('reads each machine format to the same moment', () => {
    const want = '2025-06-01T16:00:00.000Z';
    expect(iso('1748793600', 'unix-s')).toBe(want);
    expect(iso('1748793600000', 'unix-ms')).toBe(want);
    expect(iso('1748793600000000', 'unix-us')).toBe(want);
    expect(iso('1748793600000000000', 'unix-ns')).toBe(want);
    expect(iso('638843904000000000', 'dotnet-ticks')).toBe(want);
    expect(iso('133932672000000000', 'filetime')).toBe(want);
    expect(iso('13393267200000000', 'webkit')).toBe(want);
    expect(iso('770486400', 'cocoa')).toBe(want);
    expect(iso('45809.6666666667', 'excel').slice(0, 19)).toBe(want.slice(0, 19));
  });

  it('reads the time inside IDs', () => {
    expect(iso('01ARZ3NDEKTSV4RRFFQ69G5FAV', 'ulid')).toBe('2016-07-30T23:54:10.259Z');
    expect(iso('507f1f77bcf86cd799439011', 'objectid')).toBe('2012-10-17T21:13:27.000Z');
    expect(iso('0190163d-8694-739b-aea5-966c26f8ad91', 'uuid')).toBe('2024-06-14T10:14:09.300Z');
    // UUID v1 from RFC 4122 test vector era: c232ab00-9414-11ec-b3c8-9e6bdeced846 → 2022-02-22T19:22:22Z
    expect(iso('c232ab00-9414-11ec-b3c8-9e6bdeced846', 'uuid')).toBe('2022-02-22T19:22:22.000Z');
    // Tweet 1212092628029698048 was created Tue Dec 31 19:26:16 +0000 2019
    expect(iso('1212092628029698048', 'snowflake-twitter')).toBe('2019-12-31T19:26:16.771Z');
    // Discord developer docs example: 175928847299117063 → 2016-04-30T11:18:25.796Z
    expect(iso('175928847299117063', 'snowflake-discord')).toBe('2016-04-30T11:18:25.796Z');
    // segmentio/ksuid README: 2017-10-09 21:00:47 -0700
    expect(iso('0ujtsYcgvSTl8PAuAdqWYSMnLOv', 'ksuid')).toBe('2017-10-10T04:00:47.000Z');
  });

  it('explains IDs without a time', () => {
    expect(() => readAs('550e8400-e29b-41d4-a716-446655440000', 'uuid')).toThrow(/version 4/);
    expect(() => readAs('abc', 'unix-us')).toThrow(/whole number/);
    expect(() => readTimestamp('not a date')).toThrow(/not a date/);
    expect(() => readTimestamp('   ')).toThrow(/Enter/);
  });

  it('keeps nanosecond precision', () => {
    const m = readAs('1748793600123456789', 'unix-ns');
    const rows = Object.fromEntries(allFormats(m).map(r => [r.label, r.value]));
    expect(rows['ISO 8601 (UTC)']).toBe('2025-06-01T16:00:00.123456789Z');
    expect(rows['Unix nanoseconds']).toBe('1748793600123456789');
    expect(rows['Unix microseconds']).toBe('1748793600123456');
    expect(rows['.NET ticks']).toBe('638843904001234567');
  });

  it('round-trips every format it writes', () => {
    const m = readAs('2025-06-01T16:00:00Z', 'date-string');
    const rows = Object.fromEntries(allFormats(m).map(r => [r.label, r.value]));
    expect(iso(rows['.NET ticks'], 'dotnet-ticks')).toBe('2025-06-01T16:00:00.000Z');
    expect(iso(rows['Windows FILETIME / LDAP'], 'filetime')).toBe('2025-06-01T16:00:00.000Z');
    expect(iso(rows['WebKit / Chrome time'], 'webkit')).toBe('2025-06-01T16:00:00.000Z');
    expect(iso(rows['Apple Cocoa / Core Data'], 'cocoa')).toBe('2025-06-01T16:00:00.000Z');
    expect(iso(rows['Excel / Sheets serial (UTC)'], 'excel')).toBe('2025-06-01T16:00:00.000Z');
  });

  it('lists other plausible readings of a number', () => {
    const r = readTimestamp('1748793600');
    expect(r.readAs).toBe('unix-s');
    expect(r.alternatives.map(a => a.format)).toContain('unix-ms');
    expect(r.alternatives.map(a => a.format)).not.toContain('snowflake-twitter');
    const big = readTimestamp('1748793600000000000');
    expect(big.alternatives.map(a => a.format)).toContain('snowflake-twitter');
  });

  it('writes a readable report', () => {
    const out = formatReport('1748793600', 'auto', { now: NOW, timeZone: 'UTC' });
    expect(out).toMatch(/^Read as: Unix seconds \(detected/);
    expect(out).toContain('2025-06-01T16:00:00.000Z');
    expect(out).toContain('Sun, 01 Jun 2025 16:00:00 GMT');
    expect(out).toContain('Local (UTC)');
    expect(out).toContain('11 months ago');
    expect(formatReport('now', 'date-string', { now: NOW, timeZone: 'UTC' })).toContain('2026-05-21T12:00:00.000Z');
  });

  it('says relative time both ways', () => {
    expect(relativeTime(0, 3_600_000)).toBe('1 hour ago');
    expect(relativeTime(172_800_000, 0)).toBe('in 2 days');
    expect(relativeTime(5, 5)).toBe('now');
  });
});
