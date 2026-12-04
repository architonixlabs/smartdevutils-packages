import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'docker-run-to-compose',
  slug: 'docker-run-to-compose',
  name: 'Docker Run to Compose Converter',
  category: 'devops-tools',
  toolType: 'bidirectional',
  modes: [
    { id: 'run-to-compose', label: 'docker run → Compose', inputLabel: 'docker run command(s)', outputLabel: 'compose.yaml' },
    { id: 'compose-to-run', label: 'Compose → docker run', inputLabel: 'Compose file (YAML)', outputLabel: 'docker run commands' },
  ],
  defaultMode: 'run-to-compose',
  input: { kind: 'text' },
  options: [],
  output: 'text',
}
