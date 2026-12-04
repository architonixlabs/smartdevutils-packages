import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'sql-formatter',
  slug: 'sql-formatter-minifier-beautifier',
  name: 'SQL Formatter Minifier Beautifier',
  category: 'formatter-minifier',
  toolType: 'bidirectional',
  modes: [
    { id: 'format', label: 'Format/Beautify', inputLabel: 'SQL Query', outputLabel: 'Formatted SQL' },
    { id: 'minify', label: 'Minify', inputLabel: 'SQL Query', outputLabel: 'Minified SQL' },
  ],
  defaultMode: 'format',
  input: { kind: 'sql' },
  options: [
    {
      key: 'dialect',
      label: 'Dialect',
      type: 'select',
      default: 'sql',
      modes: ['format'],
      choices: [
        { value: 'sql', label: 'Standard SQL' },
        { value: 'postgresql', label: 'PostgreSQL' },
        { value: 'mysql', label: 'MySQL' },
        { value: 'sqlite', label: 'SQLite' },
        { value: 'tsql', label: 'SQL Server' },
        { value: 'plsql', label: 'Oracle PL/SQL' },
      ],
    },
    {
      key: 'keywordCase',
      label: 'Keyword case',
      type: 'select',
      default: 'upper',
      modes: ['format'],
      choices: [
        { value: 'upper', label: 'UPPER' },
        { value: 'lower', label: 'lower' },
        { value: 'preserve', label: 'Keep' },
      ],
    },
    {
      key: 'commaPosition',
      label: 'Commas',
      type: 'select',
      default: 'after',
      modes: ['format'],
      choices: [
        { value: 'after', label: 'Trailing (a,)' },
        { value: 'before', label: 'Leading (, a)' },
      ],
    },
  ],
  output: 'text',
}
