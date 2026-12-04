import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'json-repair',
  slug: 'json-repair',
  name: 'JSON Repair',
  category: 'formatter-minifier',
  toolType: 'formatter',
  modes: [{ id: 'repair', label: 'Repair', inputLabel: 'Broken JSON', outputLabel: 'Valid JSON' }],
  defaultMode: 'repair',
  input: { kind: 'text' },
  options: [
    {
      key: 'indent',
      label: 'Indent',
      type: 'select',
      default: '2',
      choices: [
        { value: '2', label: '2 spaces' },
        { value: '4', label: '4 spaces' },
        { value: 'tab', label: 'Tab' },
      ],
    },
  ],
  output: 'text',
}
