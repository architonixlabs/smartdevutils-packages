// Mirrors the website's TimestampConverterComponent.process(): formatReport() from core/services/timestamp-formats.ts.
// The website writes the local time in the browser's zone and measures "Relative" from the clock; here both are
// options (timeZone defaults to UTC, now defaults to the clock) so a run can be repeated exactly.
import { defineRunner, opt } from '../define'
import { spec } from '../specs/timestamp-converter'
import { formatReport, momentToMs, readTimestamp, type TimestampFormat } from './lib/timestamp-formats'

const READ_AS = (spec.options.find((o) => o.key === 'readAs')?.choices ?? []).map((c) => c.value) as (TimestampFormat | 'auto')[]

/** `now` option: Unix milliseconds or a date string; blank or unreadable means the clock. */
function nowFrom(v: unknown): () => number {
  if (typeof v === 'number' && Number.isFinite(v)) return () => v
  const s = opt.str(v).trim()
  if (!s) return Date.now
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    const n = Number(s)
    return () => n
  }
  const ms = Date.parse(s)
  return Number.isNaN(ms) ? Date.now : () => ms
}

export const runner = defineRunner(spec, (input, { mode, options }) => {
  if (!input.trim()) return { output: '' }
  const format: TimestampFormat | 'auto' =
    mode === 'todate' ? opt.oneOf(options.readAs, READ_AS, 'auto') : 'date-string'
  const now = nowFrom(options.now)
  const timeZone = opt.str(options.timeZone).trim() || 'UTC'
  try {
    const output = formatReport(input, format, { now, timeZone })
    const r = readTimestamp(input, format, now)
    return {
      output,
      meta: {
        readAs: r.readAs,
        iso: new Date(momentToMs(r.moment)).toISOString(),
        unixNanoseconds: String(r.moment.ns),
        alternatives: r.alternatives.map((a) => ({ format: a.format, iso: new Date(momentToMs(a.moment)).toISOString() })),
      },
    }
  } catch (e) {
    return { output: '', error: e instanceof Error ? e.message : 'Conversion failed.' }
  }
})

export default runner
