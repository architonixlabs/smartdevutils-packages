import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'ioc-defang-refang',
  slug: 'ioc-defang-refang',
  name: 'IOC Defang / Refang & Extractor',
  category: 'security-tools',
  toolType: 'single',
  modes: [
    { id: 'defang', label: 'Defang', inputLabel: 'Text', outputLabel: 'Defanged text' },
    { id: 'refang', label: 'Refang', inputLabel: 'Defanged text', outputLabel: 'Refanged text' },
    { id: 'extract', label: 'Extract IOCs', inputLabel: 'Text', outputLabel: 'Indicators' },
  ],
  defaultMode: 'defang',
  input: { kind: 'text' },
  options: [],
  output: 'text',
}
