import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'csv-markdown-table',
  slug: 'csv-markdown-table',
  name: 'CSV ↔ Markdown Table Converter',
  category: 'text-tools',
  toolType: 'bidirectional',
  modes: [
    { id: 'csv-to-md', label: 'CSV → Markdown Table', inputLabel: 'CSV Input', outputLabel: 'Markdown Table' },
    { id: 'md-to-csv', label: 'Markdown Table → CSV', inputLabel: 'Markdown Table', outputLabel: 'CSV Output' },
  ],
  defaultMode: 'csv-to-md',
  input: { kind: 'csv' },
  options: [],
  output: 'text',
}
