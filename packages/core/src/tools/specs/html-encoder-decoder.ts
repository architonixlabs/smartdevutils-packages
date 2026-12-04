import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'html-encoder-decoder',
  slug: 'html-encoder-decoder',
  name: 'HTML Encoder Decoder',
  category: 'encoder-decoder',
  toolType: 'bidirectional',
  modes: [
    { id: 'encode', label: 'Encode', inputLabel: 'Text', outputLabel: 'HTML Entities' },
    { id: 'decode', label: 'Decode', inputLabel: 'HTML Entities', outputLabel: 'Text' },
    { id: 'reference', label: 'Entity Reference', inputLabel: 'Search entities', outputLabel: 'HTML Entities' },
  ],
  defaultMode: 'encode',
  input: { kind: 'text' },
  options: [
    {
      key: 'entityStyle',
      label: 'Entity style',
      type: 'select',
      default: 'named',
      modes: ['encode'],
      choices: [
        { value: 'named', label: 'Named (&amp;)' },
        { value: 'decimal', label: 'Decimal (&#38;)' },
        { value: 'hex', label: 'Hex (&#x26;)' },
      ],
    },
    {
      key: 'scope',
      label: 'Scope',
      type: 'select',
      default: 'unsafe',
      modes: ['encode'],
      choices: [
        { value: 'unsafe', label: 'Unsafe only' },
        { value: 'all', label: 'All chars' },
        { value: 'unicode', label: 'Full Unicode' },
      ],
    },
    {
      key: 'attributeSafe',
      label: 'Attribute-safe (extra-escape quotes)',
      type: 'boolean',
      default: false,
      modes: ['encode'],
    },
  ],
  output: 'text',
}
