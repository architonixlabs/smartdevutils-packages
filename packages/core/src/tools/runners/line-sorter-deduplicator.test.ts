import { describe, expect, it } from 'vitest'
import { runner, sortLines } from './line-sorter-deduplicator'

const run = (input: string, mode?: string, options?: Record<string, unknown>) =>
  runner.run(input, { mode, options }) as { output: string; error?: string }

describe('line-sorter-deduplicator runner', () => {
  it('sorts A to Z by default (website vectors)', () => {
    expect(run('banana\napple\ncherry').output).toBe('apple\nbanana\ncherry')
    expect(run('apple\nbanana', 'alpha-desc').output).toBe('banana\napple')
    expect(run('cc\na\nbbb', 'length-asc').output).toBe('a\ncc\nbbb')
    expect(run('cc\na\nbbb', 'length-desc').output).toBe('bbb\ncc\na')
    expect(run('a\nb\na\nc', 'dedupe').output).toBe('a\nb\nc')
    expect(run('a\n\nb\n  \nc', 'remove-blanks').output).toBe('a\nb\nc')
    expect(run('a\nb\nc', 'reverse').output).toBe('c\nb\na')
  })

  it('accepts CRLF and CR line endings and outputs LF', () => {
    expect(run('b\r\na\rc', 'alpha-asc').output).toBe('a\nb\nc')
  })

  it('natural sort orders numbers by value', () => {
    expect(run('v1.10\nv1.2\nv1.9', 'natural').output).toBe('v1.2\nv1.9\nv1.10')
    expect(run('item10\nItem2\nitem1', 'natural').output).toBe('item1\nItem2\nitem10')
  })

  it('trim and case-insensitive options change the comparison key only', () => {
    expect(run('Apple\napple\nAPPLE\nbanana', 'dedupe', { caseInsensitive: true }).output).toBe('Apple\nbanana')
    expect(run('  b\na', 'alpha-asc').output).toBe('  b\na')
    expect(run('  b\na', 'alpha-asc', { trimBeforeSort: true }).output).toBe('a\n  b')
    expect(run('x \nx', 'dedupe', { trimBeforeSort: true }).output).toBe('x ')
  })

  it('seeded shuffle is repeatable and depends on the seed', () => {
    const lines = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n')
    const a = run(lines, 'seeded-shuffle').output
    expect(a).toBe(sortLines(lines, 'seeded-shuffle', { seed: 'default-seed' }))
    expect(run(lines, 'seeded-shuffle').output).toBe(a)
    expect(a.split('\n').sort()).toEqual(lines.split('\n').sort())
    expect(a).not.toBe(lines)
    expect(run(lines, 'seeded-shuffle', { seed: 'other' }).output).not.toBe(a)
    expect(run('a\nb\nc\nd', 'seeded-shuffle', { seed: 'demo' }).output).toBe(
      sortLines('a\nb\nc\nd', 'seeded-shuffle', { seed: 'demo' }),
    )
  })

  it('pins the seeded shuffle order to the website algorithm', () => {
    expect(sortLines('a\nb\nc\nd\ne', 'seeded-shuffle', { seed: 'demo' })).toBe(SEEDED_DEMO)
  })

  it('shuffle keeps every line', () => {
    const out = run('1\n2\n3\n4\n5', 'shuffle').output
    expect(out.split('\n').sort()).toEqual(['1', '2', '3', '4', '5'])
  })

  it('returns nothing for blank input', () => {
    expect(run('  \n ')).toEqual({ output: '' })
  })
})

// Computed by the website's TextUtilityService.sortLinesAdvanced('a\nb\nc\nd\ne', 'seeded-shuffle', { seed: 'demo' }).
const SEEDED_DEMO = 'c\ne\nb\na\nd'
