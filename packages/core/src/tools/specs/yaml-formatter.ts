import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'yaml-formatter',
  slug: 'yaml-formatter',
  name: 'YAML Formatter & Validator',
  category: 'data-tools',
  toolType: 'formatter',
  modes: [
    { id: 'format', label: 'Format', inputLabel: 'YAML Input', outputLabel: 'Formatted YAML' },
    { id: 'validate', label: 'Validate', inputLabel: 'YAML Input', outputLabel: 'Validation Result' },
    { id: 'yaml-to-json', label: 'YAML → JSON', inputLabel: 'YAML', outputLabel: 'JSON' },
    { id: 'json-to-yaml', label: 'JSON → YAML', inputLabel: 'JSON', outputLabel: 'YAML' },
  ],
  defaultMode: 'format',
  input: { kind: 'yaml' },
  options: [],
  output: 'text',
}
