import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'string-escape-unescape',
  slug: 'string-escape-unescape',
  name: 'String Escape Unescape',
  category: 'developer-tools',
  toolType: 'bidirectional',
  modes: [
    { id: 'escape', label: 'Escape', inputLabel: 'Raw String', outputLabel: 'Escaped String' },
    { id: 'unescape', label: 'Unescape', inputLabel: 'Escaped String', outputLabel: 'Raw String' },
  ],
  defaultMode: 'escape',
  input: { kind: 'text' },
  options: [
    {
      key: 'lang',
      label: 'Language',
      type: 'select',
      default: 'json',
      choices: [
        { value: 'json', label: 'JSON' },
        { value: 'js', label: 'JavaScript' },
        { value: 'python', label: 'Python' },
        { value: 'java', label: 'Java' },
        { value: 'csharp', label: 'C#' },
        { value: 'sql', label: 'SQL' },
        { value: 'regex', label: 'Regex' },
      ],
    },
  ],
  output: 'text',
}
