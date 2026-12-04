import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'text-case-converter',
  slug: 'text-case-converter',
  name: 'Text Case Converter',
  category: 'text-tools',
  toolType: 'bidirectional',
  modes: [
    { id: 'uppercase', label: 'Uppercase', inputLabel: 'Text', outputLabel: 'Uppercase Text' },
    { id: 'lowercase', label: 'Lowercase', inputLabel: 'Text', outputLabel: 'Lowercase Text' },
    { id: 'titlecase', label: 'Title Case', inputLabel: 'Text', outputLabel: 'Title Case Text' },
    { id: 'camelcase', label: 'Camel Case', inputLabel: 'Text', outputLabel: 'Camel Case Text' },
    { id: 'pascalcase', label: 'Pascal Case', inputLabel: 'Text', outputLabel: 'Pascal Case Text' },
    { id: 'snakecase', label: 'Snake Case', inputLabel: 'Text', outputLabel: 'Snake Case Text' },
    { id: 'kebabcase', label: 'Kebab Case', inputLabel: 'Text', outputLabel: 'Kebab Case Text' },
  ],
  defaultMode: 'uppercase',
  input: { kind: 'text' },
  options: [],
  output: 'text',
}
