// Mirrors the website's NdjsonFormatterComponent.process() and NdjsonFormatterService.
import { defineRunner } from '../define'
import { spec } from '../specs/ndjson-formatter'
import type { ToolRunResult } from '../types'

/** Non-blank lines with their 1-based line number in the original input (blank lines are skipped). */
function numberedLines(input: string): { line: string; num: number }[] {
  return input
    .replace(/^\uFEFF/, '')
    .split('\n')
    .map((l, i) => ({ line: l.trim(), num: i + 1 }))
    .filter((l) => l.line.length > 0)
}

const NO_INPUT: ToolRunResult = { output: '', error: 'No input provided.' }

/** On invalid lines `output` lists them (the website shows them in the output panel) and `error` summarises. */
export function validateNdjson(input: string): ToolRunResult {
  const lines = numberedLines(input)
  if (!lines.length) return NO_INPUT
  const errors: string[] = []
  let validCount = 0
  for (const { line, num } of lines) {
    try {
      JSON.parse(line)
      validCount++
    } catch (e) {
      errors.push(`Line ${num}: ${(e as Error).message}`)
    }
  }
  if (errors.length) {
    return { output: errors.join('\n'), error: `${errors.length} invalid line(s) found.\n\n${errors.join('\n')}` }
  }
  return { output: `✓ All ${validCount} lines are valid JSON.\n\nStats:\n  Lines: ${lines.length}\n  Total chars: ${input.length}` }
}

export function formatNdjson(input: string): ToolRunResult {
  const lines = numberedLines(input)
  if (!lines.length) return NO_INPUT
  const out: string[] = []
  for (const { line, num } of lines) {
    try {
      out.push(JSON.stringify(JSON.parse(line)))
    } catch (e) {
      return { output: '', error: `Line ${num}: ${(e as Error).message}` }
    }
  }
  return { output: out.join('\n') }
}

export function ndjsonToArray(input: string): ToolRunResult {
  const lines = numberedLines(input)
  if (!lines.length) return NO_INPUT
  const parsed: unknown[] = []
  for (const { line, num } of lines) {
    try {
      parsed.push(JSON.parse(line))
    } catch (e) {
      return { output: '', error: `Line ${num}: ${(e as Error).message}` }
    }
  }
  return { output: JSON.stringify(parsed, null, 2) }
}

export function arrayToNdjson(input: string): ToolRunResult {
  try {
    const arr = JSON.parse(input)
    if (!Array.isArray(arr)) return { output: '', error: 'Input must be a JSON array.' }
    return { output: arr.map((item) => JSON.stringify(item)).join('\n') }
  } catch (e) {
    return { output: '', error: (e as Error).message }
  }
}

export const runner = defineRunner(spec, (input, { mode }) => {
  if (!input.trim()) return { output: '' }
  if (mode === 'format') return formatNdjson(input)
  if (mode === 'to-array') return ndjsonToArray(input)
  if (mode === 'from-array') return arrayToNdjson(input)
  return validateNdjson(input)
})

export default runner
