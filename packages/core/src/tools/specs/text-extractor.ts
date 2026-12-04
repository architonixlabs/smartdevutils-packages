import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'text-extractor',
  slug: 'text-extractor',
  name: 'Text Extractor',
  category: 'text-tools',
  toolType: 'single',
  modes: [
    { id: 'emails', label: 'Emails', inputLabel: 'Text', outputLabel: 'Emails' },
    { id: 'urls', label: 'URLs', inputLabel: 'Text', outputLabel: 'URLs' },
    { id: 'ipv4', label: 'IPv4', inputLabel: 'Text', outputLabel: 'IPv4 addresses' },
    { id: 'ipv6', label: 'IPv6', inputLabel: 'Text', outputLabel: 'IPv6 addresses' },
    { id: 'domains', label: 'Domains', inputLabel: 'Text', outputLabel: 'Domains' },
    { id: 'phones', label: 'Phones', inputLabel: 'Text', outputLabel: 'Phone numbers' },
    { id: 'tags', label: '#tags @mentions', inputLabel: 'Text', outputLabel: 'Hashtags and mentions' },
    { id: 'numbers', label: 'Numbers', inputLabel: 'Text', outputLabel: 'Numbers' },
    { id: 'uuids', label: 'UUIDs', inputLabel: 'Text', outputLabel: 'UUIDs' },
    { id: 'dates', label: 'ISO dates', inputLabel: 'Text', outputLabel: 'Dates' },
    { id: 'colors', label: 'Hex colors', inputLabel: 'Text', outputLabel: 'Hex colors' },
    { id: 'custom', label: 'Custom regex', inputLabel: 'Text', outputLabel: 'Matches' },
  ],
  defaultMode: 'emails',
  input: { kind: 'text' },
  options: [
    { key: 'unique', label: 'Remove duplicates', type: 'boolean', default: false },
    { key: 'sort', label: 'Sort results', type: 'boolean', default: false },
  ],
  output: 'text',
}
