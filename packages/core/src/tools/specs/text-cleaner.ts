import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'text-cleaner',
  slug: 'text-cleaner',
  name: 'Text Cleaner',
  category: 'text-tools',
  toolType: 'bidirectional',
  modes: [{ id: 'clean', label: 'Clean Text', inputLabel: 'Original Text', outputLabel: 'Cleaned Text' }],
  defaultMode: 'clean',
  input: { kind: 'text' },
  options: [],
  output: 'text',
}
