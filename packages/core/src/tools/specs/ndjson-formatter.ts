import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'ndjson-formatter',
  slug: 'ndjson-formatter',
  name: 'NDJSON / JSON Lines Formatter',
  category: 'data-tools',
  toolType: 'formatter',
  modes: [
    { id: 'validate', label: 'Validate', inputLabel: 'NDJSON Input', outputLabel: 'Validation Result' },
    { id: 'format', label: 'Format', inputLabel: 'NDJSON Input', outputLabel: 'Formatted NDJSON' },
    { id: 'to-array', label: 'NDJSON → Array', inputLabel: 'NDJSON Input', outputLabel: 'JSON Array' },
    { id: 'from-array', label: 'Array → NDJSON', inputLabel: 'JSON Array', outputLabel: 'NDJSON Output' },
  ],
  defaultMode: 'validate',
  input: { kind: 'text' },
  options: [],
  output: 'text',
}
