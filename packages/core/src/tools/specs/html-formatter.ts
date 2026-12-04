import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'html-formatter',
  slug: 'html-formatter',
  name: 'HTML Formatter & Minifier',
  category: 'formatter-minifier',
  toolType: 'formatter',
  modes: [
    { id: 'format', label: 'Format', inputLabel: 'HTML', outputLabel: 'Formatted HTML' },
    { id: 'minify', label: 'Minify', inputLabel: 'HTML', outputLabel: 'Minified HTML' },
  ],
  defaultMode: 'format',
  input: { kind: 'text', label: 'HTML' },
  options: [
    {
      key: 'indent',
      label: 'Indent',
      type: 'select',
      default: '2',
      modes: ['format'],
      choices: [
        { value: '2', label: '2 spaces' },
        { value: '4', label: '4 spaces' },
        { value: 'tab', label: 'Tab' },
      ],
    },
    {
      key: 'wrap',
      label: 'Wrap width',
      type: 'number',
      default: 0,
      min: 0,
      modes: ['format'],
      description: 'Wrap lines longer than this many characters; 0 disables wrapping.',
    },
    {
      key: 'removeComments',
      label: 'Remove comments',
      type: 'boolean',
      default: true,
      modes: ['minify'],
      description: 'Conditional comments are always kept.',
    },
    {
      key: 'conservative',
      label: 'Conservative whitespace',
      type: 'boolean',
      default: false,
      modes: ['minify'],
      description: 'Never remove whitespace completely, only collapse it to one space.',
    },
  ],
  output: 'text',
}
