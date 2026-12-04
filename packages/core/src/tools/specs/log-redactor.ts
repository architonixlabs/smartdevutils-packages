import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'log-redactor',
  slug: 'log-redactor',
  name: 'Log & PII Redactor',
  category: 'security-tools',
  toolType: 'single',
  modes: [
    { id: 'mask', label: 'Mask', inputLabel: 'Text', outputLabel: 'Redacted' },
    { id: 'pseudonymize', label: 'Pseudonymize (keep correlation)', inputLabel: 'Text', outputLabel: 'Pseudonymized' },
  ],
  defaultMode: 'mask',
  input: { kind: 'log' },
  options: [],
  output: 'text',
}
