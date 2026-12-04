// Mirrors the website's WordFrequencyService.analyse(): the same text report, plus the counts as meta.
import { defineRunner, opt } from '../define'
import { spec } from '../specs/word-frequency'

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from',
  'is', 'was', 'are', 'were', 'be', 'been', 'has', 'have', 'had', 'will', 'would', 'could', 'should',
  'may', 'might', 'do', 'does', 'did', 'not', 'no', 'it', 'its', 'this', 'that', 'these', 'those',
  'he', 'she', 'they', 'we', 'you', 'i', 'me', 'my', 'our', 'your', 'his', 'her', 'their',
])

export interface WordFrequencyResult {
  report: string
  totalWords: number
  uniqueWords: number
  /** Every counted word, most frequent first (ties keep first-seen order). */
  words: { word: string; count: number }[]
}

export function analyseWordFrequency(text: string, filterStopWords: boolean): WordFrequencyResult {
  if (!text.trim()) return { report: '', totalWords: 0, uniqueWords: 0, words: [] }

  // Unicode-aware: keep letters, combining marks and digits so "café" / "naïve" stay whole words.
  const cleaned = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s']/gu, ' ')
  const allWords = cleaned.split(/\s+/).filter((w) => w.length > 0)
  const totalWords = allWords.length

  const freq = new Map<string, number>()
  for (const word of allWords) {
    const w = word.replace(/^'+|'+$/g, '')
    if (!w) continue
    if (filterStopWords && STOP_WORDS.has(w)) continue
    freq.set(w, (freq.get(w) ?? 0) + 1)
  }

  const sorted = [...freq.entries()].sort((a, b) => b[1] - a[1])
  const uniqueWords = sorted.length
  const words = sorted.map(([word, count]) => ({ word, count }))
  const top20 = sorted.slice(0, 20)
  const topCount = top20[0]?.[1] ?? 1
  const maxBar = 20

  const header = `Word Frequency Analysis\n=======================\nTotal words:  ${totalWords}\nUnique words: ${uniqueWords}\nTop 20 words:\n`

  if (top20.length === 0) {
    return { report: header + '\n(No words found after filtering)', totalWords, uniqueWords, words }
  }

  const colHeader = `\n${'Rank'.padStart(4)}  ${'Word'.padEnd(11)}  ${'Count'.padStart(5)}  ${'%'.padStart(5)}  Bar`
  const separator = `----  -----------  -----  -----  --------------------`

  const rows = top20.map(([word, count], i) => {
    const pct = totalWords > 0 ? ((count / totalWords) * 100).toFixed(2) : '0.00'
    const barLen = Math.round((count / topCount) * maxBar)
    const bar = '█'.repeat(barLen)
    return `${String(i + 1).padStart(4)}  ${word.padEnd(11)}  ${String(count).padStart(5)}  ${(pct + '%').padStart(6)}  ${bar}`
  })

  return { report: header + colHeader + '\n' + separator + '\n' + rows.join('\n'), totalWords, uniqueWords, words }
}

export const runner = defineRunner(spec, (input, { options }) => {
  const r = analyseWordFrequency(input, opt.bool(options.stopWords, true))
  if (!r.report) return { output: '' }
  return { output: r.report, meta: { totalWords: r.totalWords, uniqueWords: r.uniqueWords, words: r.words } }
})

export default runner
