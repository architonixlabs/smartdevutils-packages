import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'logfmt-to-json',
  slug: 'logfmt-to-json',
  name: 'logfmt to JSON Converter',
  category: 'data-tools',
  toolType: 'bidirectional',
  modes: [
    { id: 'to-json', label: 'logfmt to JSON' },
    { id: 'to-csv', label: 'logfmt to CSV' },
    { id: 'from-json', label: 'JSON to logfmt' },
  ],
  defaultMode: 'to-json',
  input: { kind: 'log' },
  options: [
    { key: 'asArray', label: 'One JSON array instead of NDJSON', type: 'boolean', default: false, modes: ['to-json'] },
    { key: 'convertTypes', label: 'Convert numbers and booleans', type: 'boolean', default: false, modes: ['to-json', 'to-csv'] },
    { key: 'detectPrefix', label: 'Detect a leading time and level', type: 'boolean', default: true, modes: ['to-json', 'to-csv'] },
  ],
  output: 'text',
}
