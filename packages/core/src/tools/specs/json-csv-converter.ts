import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'json-csv-converter',
  slug: 'json-csv-converter',
  name: 'JSON ↔ CSV Converter',
  category: 'data-tools',
  toolType: 'bidirectional',
  modes: [
    { id: 'json-to-csv', label: 'JSON → CSV', inputLabel: 'JSON Array', outputLabel: 'CSV' },
    { id: 'csv-to-json', label: 'CSV → JSON', inputLabel: 'CSV', outputLabel: 'JSON Array' },
  ],
  defaultMode: 'json-to-csv',
  input: { kind: 'text' },
  options: [
    { key: 'flattenNested', label: 'Flatten nested objects', type: 'boolean', default: true, modes: ['json-to-csv'] },
    {
      key: 'delimiter',
      label: 'Delimiter',
      type: 'select',
      default: ',',
      choices: [
        { value: ',', label: 'Comma (,)' },
        { value: ';', label: 'Semicolon (;)' },
        { value: '\t', label: 'Tab' },
        { value: '|', label: 'Pipe (|)' },
      ],
    },
    {
      key: 'quoteChar',
      label: 'Quote Char',
      type: 'select',
      default: '"',
      choices: [
        { value: '"', label: 'Double quote (")' },
        { value: "'", label: "Single quote (')" },
      ],
    },
    { key: 'noHeaders', label: 'No headers', type: 'boolean', default: false, modes: ['json-to-csv'] },
  ],
  output: 'text',
}
