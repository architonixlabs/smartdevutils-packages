import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'xml-formatter',
  slug: 'xml-formatter',
  name: 'XML Formatter / Converter',
  category: 'data-tools',
  toolType: 'formatter',
  modes: [
    { id: 'format', label: 'Format', inputLabel: 'XML Input', outputLabel: 'Formatted XML' },
    { id: 'minify', label: 'Minify', inputLabel: 'XML Input', outputLabel: 'Minified XML' },
    { id: 'xml-to-json', label: 'XML → JSON', inputLabel: 'XML Input', outputLabel: 'JSON Output' },
    { id: 'json-to-xml', label: 'JSON → XML', inputLabel: 'JSON Input', outputLabel: 'XML Output' },
  ],
  defaultMode: 'format',
  input: { kind: 'text' },
  options: [],
  output: 'text',
}
