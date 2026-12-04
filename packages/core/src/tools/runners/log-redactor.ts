// Mirrors the website's workflow adapter for log-redactor: LogRedactorService.redact() with the default
// redaction kinds; "pseudonymize" keeps correlation (the same value always gets the same [EMAIL_1] tag).
import { defineRunner } from '../define'
import { spec } from '../specs/log-redactor'
import { DEFAULT_REDACTIONS, redactLog } from './lib/log-redactor'

export { DEFAULT_REDACTIONS, redactLog } from './lib/log-redactor'
export type { RedactionKind, RedactOptions, RedactResult } from './lib/log-redactor'

export const runner = defineRunner(spec, (input, { mode }) => {
  const r = redactLog(input, { kinds: [...DEFAULT_REDACTIONS], style: mode === 'pseudonymize' ? 'pseudonymize' : 'mask' })
  if (r.error) return { output: '', error: r.error }
  return { output: r.output, meta: { counts: r.counts, total: r.total } }
})

export default runner
