import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'html-markdown-converter',
  slug: 'html-markdown-converter',
  name: 'HTML ↔ Markdown Converter',
  category: 'text-tools',
  toolType: 'bidirectional',
  modes: [
    { id: 'html-to-md', label: 'HTML → Markdown', inputLabel: 'HTML Input', outputLabel: 'Markdown Output' },
    { id: 'md-to-html', label: 'Markdown → HTML', inputLabel: 'Markdown Input', outputLabel: 'HTML Output' },
  ],
  defaultMode: 'html-to-md',
  input: { kind: 'text' },
  options: [],
  output: 'text',
}
