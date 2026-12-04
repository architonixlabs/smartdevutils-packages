import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'secret-scanner',
  slug: 'secret-scanner',
  name: 'Secret & Credential Scanner',
  category: 'security-tools',
  toolType: 'analyzer',
  modes: [],
  input: { kind: 'text', label: 'Code, config, .env or log text' },
  options: [],
  output: 'report',
}
