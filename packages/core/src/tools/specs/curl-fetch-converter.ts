import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'curl-fetch-converter',
  slug: 'curl-fetch-converter',
  name: 'cURL to Code Converter',
  category: 'developer-tools',
  toolType: 'bidirectional',
  modes: [
    { id: 'curl-to-fetch', label: 'cURL → Fetch', inputLabel: 'cURL command', outputLabel: 'JavaScript fetch()' },
    { id: 'curl-to-python', label: 'cURL → Python', inputLabel: 'cURL command', outputLabel: 'Python requests' },
    { id: 'curl-to-go', label: 'cURL → Go', inputLabel: 'cURL command', outputLabel: 'Go net/http' },
    { id: 'curl-to-axios', label: 'cURL → axios', inputLabel: 'cURL command', outputLabel: 'Node.js axios' },
    { id: 'curl-to-csharp', label: 'cURL → C#', inputLabel: 'cURL command', outputLabel: 'C# HttpClient' },
    { id: 'curl-to-php', label: 'cURL → PHP', inputLabel: 'cURL command', outputLabel: 'PHP curl' },
    { id: 'fetch-to-curl', label: 'Fetch → cURL', inputLabel: 'JavaScript fetch()', outputLabel: 'cURL command' },
  ],
  defaultMode: 'curl-to-fetch',
  input: { kind: 'text' },
  options: [{ key: 'asyncAwait', label: 'async / await', type: 'boolean', default: true, modes: ['curl-to-fetch'] }],
  output: 'text',
}
