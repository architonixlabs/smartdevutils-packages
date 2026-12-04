// Mirrors the website's workflow adapter for logfmt-to-json (convert() in core/services/logfmt-to-json.ts).
import { defineRunner } from '../define'
import { spec } from '../specs/logfmt-to-json'
import { convert, type LogfmtMode } from './lib/logfmt-to-json'

export const runner = defineRunner(spec, (input, { mode, options }) => {
  const r = convert(input, (mode || 'to-json') as LogfmtMode, {
    asArray: options.asArray === true,
    convertTypes: options.convertTypes === true,
    detectPrefix: options.detectPrefix !== false,
  })
  const meta = { notes: r.notes, columns: r.columns, lineCount: r.lineCount }
  if (r.ok) return { output: r.output, meta }
  return { output: r.output, error: r.error ?? 'Could not convert this input.', meta }
})

export default runner
