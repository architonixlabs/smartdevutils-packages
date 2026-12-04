import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'jwt-decoder',
  slug: 'jwt-decoder',
  name: 'JWT Decoder',
  category: 'security-tools',
  toolType: 'analyzer',
  modes: [
    { id: 'payload', label: 'Payload JSON', inputLabel: 'JWT', outputLabel: 'Payload JSON' },
    { id: 'full', label: 'Header and payload', inputLabel: 'JWT', outputLabel: 'Decoded token' },
  ],
  defaultMode: 'payload',
  input: { kind: 'text', label: 'JWT (a leading "Bearer " is ignored)' },
  options: [],
  output: 'text',
}
