// Mirrors the website's workflow adapter for epoch-converter: DateTimeUtilityService.convertEpoch / bulkConvertTimestamps.
// The "Local" values use the timeZone option (blank = the runtime's zone, like the website's browser zone).
import { defineRunner, opt } from '../define'
import { spec } from '../specs/epoch-converter'

/** Epoch of unknown unit to milliseconds by magnitude: < 1e10 s, < 1e14 ms, < 1e17 µs, otherwise ns. */
export function epochToMillis(n: number): number {
  const a = Math.abs(n)
  if (a < 1e10) return n * 1000
  if (a < 1e14) return n
  if (a < 1e17) return Math.trunc(n / 1e3)
  return Math.trunc(n / 1e6)
}

type Result = { success: boolean; output: string; error?: string }

function localString(d: Date, timeZone: string): string {
  return timeZone ? d.toLocaleString(undefined, { timeZone }) : d.toLocaleString()
}

export function convertEpoch(input: string, mode: 'to-date' | 'to-epoch', timeZone = '', now: () => number = Date.now): Result {
  const trimmed = input.trim().toLowerCase()

  if (mode === 'to-date') {
    const raw = trimmed === 'now' ? now() : Number(trimmed)
    if (isNaN(raw)) return { success: false, output: '', error: `"${input}" is not a valid epoch timestamp.` }
    const ms = epochToMillis(raw)
    const d = new Date(ms)
    if (isNaN(d.getTime())) return { success: false, output: '', error: 'Could not parse timestamp.' }
    return {
      success: true,
      output: [
        `UTC:   ${d.toUTCString()}`,
        `ISO:   ${d.toISOString()}`,
        `Local: ${localString(d, timeZone)}`,
        ``,
        `Epoch (seconds):      ${Math.floor(ms / 1000)}`,
        `Epoch (milliseconds): ${ms}`,
      ].join('\n'),
    }
  }

  const dateStr = trimmed === 'now' ? new Date(now()).toISOString() : input.trim()
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return { success: false, output: '', error: `"${input}" is not a valid date string.` }
  const ms = d.getTime()
  return {
    success: true,
    output: [
      `Epoch (seconds):      ${Math.floor(ms / 1000)}`,
      `Epoch (milliseconds): ${ms}`,
      `UTC:   ${d.toUTCString()}`,
      `ISO:   ${d.toISOString()}`,
    ].join('\n'),
  }
}

export function bulkConvertTimestamps(input: string, timeZone = ''): Result {
  const lines = input.split('\n').map((l) => l.trim()).filter((l) => l.length > 0)
  if (lines.length === 0) return { success: false, output: '', error: 'No input provided.' }
  if (lines.length > 500) return { success: false, output: '', error: 'Maximum 500 entries at a time.' }

  // The header follows the direction: epochs convert to UTC | local dates, dates to Unix seconds | UTC.
  const isEpoch = (l: string) => /^-?\d+$/.test(l)
  const epochs = lines.filter(isEpoch).length
  const columns =
    epochs === lines.length
      ? 'UTC Date/Time                  | Local Date/Time'
      : epochs === 0
        ? 'Unix seconds                   | UTC Date/Time'
        : 'Result (epoch → UTC | local; date → Unix seconds | UTC)'
  const results: string[] = [`${'Input'.padEnd(30)} → ${columns}`]
  results.push('─'.repeat(90))

  let successCount = 0
  let errorCount = 0

  for (const line of lines) {
    const num = Number(line)
    if (!isNaN(num) && /^-?\d+$/.test(line)) {
      const d = new Date(epochToMillis(num))
      if (isNaN(d.getTime())) {
        results.push(`${line.padEnd(30)} → Invalid timestamp`)
        errorCount++
      } else {
        results.push(`${line.padEnd(30)} → ${d.toUTCString().padEnd(30)} | ${localString(d, timeZone)}`)
        successCount++
      }
    } else {
      const d = new Date(line)
      if (isNaN(d.getTime())) {
        results.push(`${line.padEnd(30)} → Invalid date`)
        errorCount++
      } else {
        results.push(`${line.padEnd(30)} → ${Math.floor(d.getTime() / 1000)} (Unix seconds) | ${d.toUTCString()}`)
        successCount++
      }
    }
  }

  results.push('─'.repeat(90), `${successCount} converted, ${errorCount} errors, ${lines.length} total`)
  return { success: true, output: results.join('\n') }
}

function validZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export const runner = defineRunner(spec, (input, { mode, options }) => {
  // The tool page shows nothing for blank input.
  if (!input.trim()) return { output: '' }
  const timeZone = opt.str(options.timeZone).trim()
  if (timeZone && !validZone(timeZone)) return { output: '', error: `Unknown time zone "${timeZone}".` }
  const r =
    mode === 'bulk'
      ? bulkConvertTimestamps(input, timeZone)
      : convertEpoch(input.trim(), mode === 'to-epoch' ? 'to-epoch' : 'to-date', timeZone)
  if (r.success) return { output: r.output }
  return { output: r.output, error: r.error || 'The tool could not process this input.' }
})

export default runner
