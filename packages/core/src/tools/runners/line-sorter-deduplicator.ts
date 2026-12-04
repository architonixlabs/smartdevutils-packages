// Mirrors the website's TextUtilityService.sortLinesAdvanced(), which the tool page uses. With the default options
// it gives the same result as sortLines(), which the workflow builder's adapter calls.
import { defineRunner, opt } from '../define'
import { spec } from '../specs/line-sorter-deduplicator'

export interface SortLinesOptions {
  trimBeforeSort?: boolean
  caseInsensitive?: boolean
  seed?: string
}

const hashSeed = (seed: string): number => {
  let h = 0
  for (let i = 0; i < seed.length; i++) {
    h = (Math.imul(31, h) + seed.charCodeAt(i)) | 0
  }
  return Math.abs(h)
}

const seededRandom = (seed: number) => {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) & 0xffffffff
    return (s >>> 0) / 0xffffffff
  }
}

/** Sorts, reverses, deduplicates or shuffles lines. `shuffle` uses Math.random; `seeded-shuffle` is repeatable. */
export function sortLines(text: string, mode: string, opts: SortLinesOptions = {}): string {
  const lines = text.split(/\r\n|\r|\n/)

  const getKey = (line: string) => {
    let k = opts.trimBeforeSort ? line.trim() : line
    if (opts.caseInsensitive) k = k.toLowerCase()
    return k
  }

  let result: string[]
  switch (mode) {
    case 'natural': {
      const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
      result = [...lines].sort((a, b) => collator.compare(getKey(a), getKey(b)))
      break
    }
    case 'length-asc':
      result = [...lines].sort((a, b) => getKey(a).length - getKey(b).length)
      break
    case 'length-desc':
      result = [...lines].sort((a, b) => getKey(b).length - getKey(a).length)
      break
    case 'seeded-shuffle': {
      const rand = seededRandom(hashSeed(opts.seed ?? 'default'))
      result = [...lines]
      for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1))
        ;[result[i], result[j]] = [result[j], result[i]]
      }
      break
    }
    case 'alpha-asc':
      result = [...lines].sort((a, b) => getKey(a).localeCompare(getKey(b)))
      break
    case 'alpha-desc':
      result = [...lines].sort((a, b) => getKey(b).localeCompare(getKey(a)))
      break
    case 'reverse':
      result = [...lines].reverse()
      break
    case 'dedupe': {
      const seen = new Set<string>()
      result = lines.filter((l) => {
        const k = getKey(l)
        if (seen.has(k)) return false
        seen.add(k)
        return true
      })
      break
    }
    case 'remove-blanks':
      result = lines.filter((l) => l.trim() !== '')
      break
    case 'shuffle':
      result = [...lines]
      for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[result[i], result[j]] = [result[j], result[i]]
      }
      break
    default:
      result = lines
  }
  return result.join('\n')
}

export const runner = defineRunner(spec, (input, { mode, options }) => {
  if (!input.trim()) return { output: '' }
  return {
    output: sortLines(input, mode, {
      trimBeforeSort: opt.bool(options.trimBeforeSort),
      caseInsensitive: opt.bool(options.caseInsensitive),
      seed: opt.str(options.seed, 'default-seed'),
    }),
  }
})

export default runner
