import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'epoch-converter',
  slug: 'epoch-converter',
  name: 'Epoch / Unix Timestamp Converter',
  category: 'date-time-tools',
  toolType: 'bidirectional',
  modes: [
    { id: 'to-date', label: 'Epoch to date' },
    { id: 'to-epoch', label: 'Date to epoch' },
    { id: 'bulk', label: 'Bulk convert' },
  ],
  defaultMode: 'to-date',
  input: { kind: 'text' },
  options: [
    {
      key: 'timeZone',
      label: 'Time zone for local dates',
      type: 'text',
      default: '',
      modes: ['to-date', 'bulk'],
      description: 'An IANA zone such as Asia/Kolkata. Blank uses the zone of the machine or browser, as the website does.',
    },
  ],
  output: 'text',
}
