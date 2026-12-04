import { afterEach, describe, expect, it, vi } from 'vitest'
import { bulkConvertTimestamps, convertEpoch, epochToMillis, runner } from './epoch-converter'

const run = (input: string, mode?: string, options?: Record<string, unknown>) =>
  runner.run(input, { mode, options }) as { output: string; error?: string }

// The Local column uses the runtime's locale (as the website uses the browser's), so build it the same way.
const local = (ms: number, timeZone = 'UTC') => new Date(ms).toLocaleString(undefined, { timeZone })
const JUN_1 = Date.UTC(2025, 5, 1, 16, 0, 0)

describe('epoch-converter runner', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('converts epoch seconds to dates', () => {
    expect(run('1748793600', 'to-date', { timeZone: 'UTC' }).output).toBe(
      [
        'UTC:   Sun, 01 Jun 2025 16:00:00 GMT',
        'ISO:   2025-06-01T16:00:00.000Z',
        `Local: ${local(JUN_1)}`,
        '',
        'Epoch (seconds):      1748793600',
        'Epoch (milliseconds): 1748793600000',
      ].join('\n'),
    )
  })

  it('detects milliseconds, microseconds and nanoseconds by size', () => {
    expect(epochToMillis(1748793600)).toBe(JUN_1)
    expect(epochToMillis(1748793600000)).toBe(JUN_1)
    expect(epochToMillis(1748793600000000)).toBe(JUN_1)
    expect(epochToMillis(1748793600000000000)).toBe(JUN_1)
    expect(epochToMillis(-86400)).toBe(-86400000)
    expect(run('1748793600123', 'to-date', { timeZone: 'UTC' }).output).toContain('ISO:   2025-06-01T16:00:00.123Z')
  })

  it('uses the time zone option for the local line', () => {
    expect(run('1748793600', 'to-date', { timeZone: 'Asia/Kolkata' }).output).toContain(`Local: ${local(JUN_1, 'Asia/Kolkata')}`)
    expect(run('1748793600', 'to-date', { timeZone: 'Mars/Base' })).toEqual({ output: '', error: 'Unknown time zone "Mars/Base".' })
  })

  it('converts dates to epoch', () => {
    expect(run('2025-06-01T16:00:00Z', 'to-epoch').output).toBe(
      [
        'Epoch (seconds):      1748793600',
        'Epoch (milliseconds): 1748793600000',
        'UTC:   Sun, 01 Jun 2025 16:00:00 GMT',
        'ISO:   2025-06-01T16:00:00.000Z',
      ].join('\n'),
    )
  })

  it('reads "now" from the clock', () => {
    vi.useFakeTimers()
    vi.setSystemTime(JUN_1)
    expect(run('now', 'to-epoch').output.split('\n')[0]).toBe('Epoch (seconds):      1748793600')
    expect(run('NOW', 'to-date', { timeZone: 'UTC' }).output).toContain('ISO:   2025-06-01T16:00:00.000Z')
    expect(convertEpoch('now', 'to-epoch', '', () => 0).output).toContain('ISO:   1970-01-01T00:00:00.000Z')
  })

  it('returns the website errors', () => {
    expect(run('abc')).toEqual({ output: '', error: '"abc" is not a valid epoch timestamp.' })
    expect(run('not a date', 'to-epoch')).toEqual({ output: '', error: '"not a date" is not a valid date string.' })
    expect(run('99999999999999999999999')).toEqual({ output: '', error: 'Could not parse timestamp.' })
  })

  it('bulk converts epochs with a UTC | local header', () => {
    const ms2 = Date.UTC(2026, 0, 1)
    expect(run('1748793600\n1767225600000', 'bulk', { timeZone: 'UTC' }).output).toBe(
      [
        `${'Input'.padEnd(30)} → UTC Date/Time                  | Local Date/Time`,
        '─'.repeat(90),
        `${'1748793600'.padEnd(30)} → ${'Sun, 01 Jun 2025 16:00:00 GMT'.padEnd(30)} | ${local(JUN_1)}`,
        `${'1767225600000'.padEnd(30)} → ${'Thu, 01 Jan 2026 00:00:00 GMT'.padEnd(30)} | ${local(ms2)}`,
        '─'.repeat(90),
        '2 converted, 0 errors, 2 total',
      ].join('\n'),
    )
  })

  it('bulk converts dates to Unix seconds and counts errors', () => {
    expect(run('2026-01-15T00:00:00Z\n\nnope\n', 'bulk').output).toBe(
      [
        `${'Input'.padEnd(30)} → Unix seconds                   | UTC Date/Time`,
        '─'.repeat(90),
        `${'2026-01-15T00:00:00Z'.padEnd(30)} → 1768435200 (Unix seconds) | Thu, 15 Jan 2026 00:00:00 GMT`,
        `${'nope'.padEnd(30)} → Invalid date`,
        '─'.repeat(90),
        '1 converted, 1 errors, 2 total',
      ].join('\n'),
    )
    // Website vectors: the header follows the direction.
    expect(bulkConvertTimestamps('1767225600\n2026-01-15').output.split('\n')[0]).toContain('date → Unix seconds | UTC')
  })

  it('caps bulk input at 500 entries', () => {
    const many = Array.from({ length: 501 }, (_, i) => String(i)).join('\n')
    expect(run(many, 'bulk')).toEqual({ output: '', error: 'Maximum 500 entries at a time.' })
  })

  it('returns nothing for blank input, as the tool page does', () => {
    expect(run('  ')).toEqual({ output: '' })
    expect(run('\n', 'bulk')).toEqual({ output: '' })
  })
})
