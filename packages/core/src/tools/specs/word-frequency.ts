import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'word-frequency',
  slug: 'word-frequency',
  name: 'Word Frequency Counter',
  category: 'text-tools',
  toolType: 'analyzer',
  modes: [],
  input: { kind: 'text' },
  options: [{ key: 'stopWords', label: 'Ignore common words', type: 'boolean', default: true }],
  output: 'report',
}
