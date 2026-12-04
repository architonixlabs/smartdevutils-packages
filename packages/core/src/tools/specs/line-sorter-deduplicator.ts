import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'line-sorter-deduplicator',
  slug: 'line-sorter-deduplicator',
  name: 'Line Sorter Deduplicator',
  category: 'text-tools',
  toolType: 'bidirectional',
  modes: [
    { id: 'alpha-asc', label: 'A → Z', inputLabel: 'Lines', outputLabel: 'Sorted Lines' },
    { id: 'alpha-desc', label: 'Z → A', inputLabel: 'Lines', outputLabel: 'Sorted Lines' },
    { id: 'length-asc', label: 'Shortest First', inputLabel: 'Lines', outputLabel: 'Sorted Lines' },
    { id: 'length-desc', label: 'Longest First', inputLabel: 'Lines', outputLabel: 'Sorted Lines' },
    { id: 'reverse', label: 'Reverse', inputLabel: 'Lines', outputLabel: 'Reversed Lines' },
    { id: 'dedupe', label: 'Deduplicate', inputLabel: 'Lines', outputLabel: 'Unique Lines' },
    { id: 'remove-blanks', label: 'Remove Blanks', inputLabel: 'Lines', outputLabel: 'Cleaned Lines' },
    { id: 'shuffle', label: 'Shuffle', inputLabel: 'Lines', outputLabel: 'Shuffled Lines' },
    { id: 'natural', label: 'Natural (1.2 < 1.10)', inputLabel: 'Lines', outputLabel: 'Sorted Lines' },
    { id: 'seeded-shuffle', label: 'Seeded Shuffle', inputLabel: 'Lines', outputLabel: 'Shuffled Lines' },
  ],
  defaultMode: 'alpha-asc',
  input: { kind: 'text' },
  options: [
    {
      key: 'trimBeforeSort',
      label: 'Trim lines',
      type: 'boolean',
      default: false,
      description: 'Compare lines without their leading and trailing whitespace (the lines themselves are kept as they are).',
    },
    { key: 'caseInsensitive', label: 'Case insensitive', type: 'boolean', default: false },
    { key: 'seed', label: 'Seed', type: 'text', default: 'default-seed', modes: ['seeded-shuffle'] },
  ],
  output: 'text',
}
