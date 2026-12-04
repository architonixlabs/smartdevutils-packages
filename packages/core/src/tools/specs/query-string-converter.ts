import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'query-string-converter',
  slug: 'query-string-converter',
  name: 'Query String ↔ JSON Converter',
  category: 'data-tools',
  toolType: 'bidirectional',
  modes: [
    { id: 'to-json', label: 'Query → JSON', inputLabel: 'URL, query string or form body', outputLabel: 'JSON' },
    { id: 'to-query', label: 'JSON → Query', inputLabel: 'JSON object', outputLabel: 'Query string' },
  ],
  defaultMode: 'to-json',
  input: { kind: 'text' },
  options: [
    { key: 'nested', label: 'Read a[b]=1 and c[]=2 as nested objects and arrays', type: 'boolean', default: true, modes: ['to-json'] },
    { key: 'plusAsSpace', label: 'Treat + as a space', type: 'boolean', default: true, modes: ['to-json'] },
    {
      key: 'arrayStyle',
      label: 'Arrays as',
      type: 'select',
      default: 'repeat',
      modes: ['to-query'],
      choices: [
        { value: 'repeat', label: 'Repeated key: tag=a&tag=b' },
        { value: 'brackets', label: 'Brackets: tag[]=a&tag[]=b' },
        { value: 'comma', label: 'Comma: tag=a,b' },
      ],
    },
    { key: 'rawBrackets', label: 'Keep [ ] readable in keys', type: 'boolean', default: false, modes: ['to-query'] },
    { key: 'spaceAsPlus', label: 'Space as +', type: 'boolean', default: false, modes: ['to-query'] },
    { key: 'questionMark', label: 'Start with ?', type: 'boolean', default: false, modes: ['to-query'] },
  ],
  output: 'text',
}
