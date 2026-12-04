import { describe, expect, it } from 'vitest'
import { runner } from './word-frequency'

const run = (input: string, options?: Record<string, unknown>) =>
  runner.run(input, { options }) as { output: string; error?: string; meta?: Record<string, unknown> }

const HEADER = (total: number, unique: number) =>
  `Word Frequency Analysis\n=======================\nTotal words:  ${total}\nUnique words: ${unique}\nTop 20 words:\n`
const TABLE = '\nRank  Word         Count      %  Bar\n----  -----------  -----  -----  --------------------\n'

describe('word-frequency runner', () => {
  it('ranks words and ignores stop words by default', () => {
    const r = run('The API returns the user. The user calls the API, and the API logs it.')
    expect(r.output).toBe(
      HEADER(15, 5) +
        TABLE +
        [
          '   1  api              3  20.00%  ████████████████████',
          '   2  user             2  13.33%  █████████████',
          '   3  returns          1   6.67%  ███████',
          '   4  calls            1   6.67%  ███████',
          '   5  logs             1   6.67%  ███████',
        ].join('\n'),
    )
    expect(r.meta).toEqual({
      totalWords: 15,
      uniqueWords: 5,
      words: [
        { word: 'api', count: 3 },
        { word: 'user', count: 2 },
        { word: 'returns', count: 1 },
        { word: 'calls', count: 1 },
        { word: 'logs', count: 1 },
      ],
    })
  })

  it('counts stop words when asked', () => {
    const r = run('the cat and the hat', { stopWords: false })
    expect(r.output).toBe(
      HEADER(5, 4) +
        TABLE +
        [
          '   1  the              2  40.00%  ████████████████████',
          '   2  cat              1  20.00%  ██████████',
          '   3  and              1  20.00%  ██████████',
          '   4  hat              1  20.00%  ██████████',
        ].join('\n'),
    )
  })

  it('keeps accented words and apostrophes whole (website vector)', () => {
    const out = run("café café naïve 'quoted' don't", { stopWords: false }).output
    expect(out).toContain('Unique words: 4')
    expect(out).toContain('   1  café             2  40.00%')
    expect(out).toContain("don't")
    expect(out).toContain('   3  quoted ')
  })

  it('only the top 20 are listed', () => {
    const words = Array.from({ length: 25 }, (_, i) => `w${i}`).join(' ')
    const r = run(words)
    expect(r.output.split('\n').filter((l) => /^\s+\d+ {2}w/.test(l))).toHaveLength(20)
    expect(r.meta?.uniqueWords).toBe(25)
  })

  it('reports when every word was filtered', () => {
    expect(run('the and of')).toEqual({
      output: HEADER(3, 0) + '\n(No words found after filtering)',
      meta: { totalWords: 3, uniqueWords: 0, words: [] },
    })
  })

  it('returns nothing for blank input', () => {
    expect(run('  \n')).toEqual({ output: '' })
  })
})
