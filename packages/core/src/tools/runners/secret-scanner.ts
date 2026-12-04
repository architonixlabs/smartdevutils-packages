// Mirrors the website's workflow adapter for secret-scanner: SecretScannerService.scan(), a plain-text report.
// `meta.findings` lists the same findings as data (type, line, severity, recommendation and the redacted value;
// the raw secret is never returned).
import { defineRunner } from '../define'
import { spec } from '../specs/secret-scanner'
import { SecretScannerService } from './lib/secret-scanner'

export { SecretScannerService } from './lib/secret-scanner'
export type { ScanResult, SecretMatch } from './lib/secret-scanner'

const scanner = new SecretScannerService()

export const runner = defineRunner(spec, (input) => {
  const r = scanner.scan(input)
  if (!r.success) return { output: r.output ?? '', error: r.error || 'The tool could not process this input.' }
  const findings = r.findings ?? []
  return {
    output: r.output,
    meta: {
      findings,
      total: findings.length,
      critical: findings.filter((f) => f.severity === 'CRITICAL').length,
      high: findings.filter((f) => f.severity === 'HIGH').length,
      medium: findings.filter((f) => f.severity === 'MEDIUM').length,
    },
  }
})

export default runner
