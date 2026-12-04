import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'multi-layer-decoder',
  slug: 'multi-layer-decoder',
  name: 'Multi-Layer Decoder',
  category: 'encoder-decoder',
  toolType: 'single',
  modes: [
    { id: 'auto', label: 'All layers', inputLabel: 'Encoded value', outputLabel: 'Decoded value' },
    { id: 'one', label: 'One layer', inputLabel: 'Encoded value', outputLabel: 'Decoded value' },
  ],
  defaultMode: 'auto',
  input: { kind: 'text', label: 'Encoded value' },
  options: [],
  output: 'text',
}
