import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'json-to-typescript',
  slug: 'json-to-typescript',
  name: 'JSON → TypeScript Interface',
  category: 'developer-tools',
  toolType: 'generator',
  modes: [
    { id: 'interface', label: 'Interface', inputLabel: 'JSON Input', outputLabel: 'TypeScript Interface' },
    { id: 'type', label: 'Type Alias', inputLabel: 'JSON Input', outputLabel: 'TypeScript Type' },
  ],
  defaultMode: 'interface',
  input: { kind: 'json' },
  options: [{ key: 'rootName', label: 'Root type name', type: 'text', default: 'Root' }],
  output: 'text',
}
