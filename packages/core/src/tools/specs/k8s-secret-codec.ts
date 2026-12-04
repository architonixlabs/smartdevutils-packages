import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'k8s-secret-codec',
  slug: 'k8s-secret-codec',
  name: 'Kubernetes Secret Decoder / Encoder',
  category: 'devops-tools',
  toolType: 'bidirectional',
  modes: [
    { id: 'decode', label: 'Decode', inputLabel: 'Secret manifest (data: Base64)', outputLabel: 'Manifest with stringData' },
    { id: 'encode', label: 'Encode', inputLabel: 'Secret manifest (stringData:)', outputLabel: 'Manifest with data (Base64)' },
  ],
  defaultMode: 'decode',
  input: { kind: 'yaml' },
  options: [],
  output: 'text',
}
