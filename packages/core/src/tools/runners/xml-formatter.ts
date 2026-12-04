// Mirrors the website's XmlFormatterComponent.process() and XmlUtilityService.processXml().
import { XMLBuilder, XMLParser, XMLValidator } from 'fast-xml-parser'
import { defineRunner } from '../define'
import { spec } from '../specs/xml-formatter'

export type XmlMode = 'format' | 'minify' | 'xml-to-json' | 'json-to-xml'

const makeParser = () =>
  new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseAttributeValue: true,
    // Keep "007", "0x1F" and "1e3" as strings: converting them loses data.
    numberParseOptions: { leadingZeros: false, hex: false, eNotation: false },
  })

/**
 * Options for format/minify. Values are left as text, and sibling order, comments, CDATA and mixed
 * content are kept (the object-mode parser regroups same-named siblings, drops comments and
 * rewrites version="1.0" to "1").
 */
const losslessOptions = {
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  preserveOrder: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: false,
  commentPropName: '#comment',
  cdataPropName: '#cdata',
}

/** Remove whitespace-only text nodes (indentation) from a preserveOrder tree. */
function stripIndentation(nodes: unknown[]): unknown[] {
  return nodes
    .filter((n) => {
      const t = (n as Record<string, unknown>)['#text']
      return !(typeof t === 'string' && !t.trim())
    })
    .map((n) => {
      const node = n as Record<string, unknown>
      for (const k of Object.keys(node)) {
        if (k !== ':@' && Array.isArray(node[k])) node[k] = stripIndentation(node[k] as unknown[])
      }
      return node
    })
}

function rebuildXml(input: string, format: boolean): string {
  const tree = stripIndentation(new XMLParser(losslessOptions).parse(input) as unknown[])
  const builder = new XMLBuilder({ ...losslessOptions, format, indentBy: '  ', suppressEmptyNode: true })
  return (builder.build(tree) as string).trim()
}

function validationError(input: string, withPosition: boolean): string | null {
  const v = XMLValidator.validate(input)
  if (v === true) return null
  if (typeof v !== 'object') return 'Invalid XML: Parse error'
  return withPosition ? `Invalid XML: ${v.err.msg} (line ${v.err.line}, col ${v.err.col})` : `Invalid XML: ${v.err.msg}`
}

/** Runs one XML mode. Returns the output, or the website's error message. */
export function processXml(input: string, mode: XmlMode): { output: string; error?: string } {
  const trimmed = input.trim()
  if (!trimmed) return { output: '', error: 'Input is empty.' }

  if (mode === 'format' || mode === 'minify') {
    const err = validationError(trimmed, true)
    if (err) return { output: '', error: err }
    return { output: rebuildXml(trimmed, mode === 'format') }
  }

  if (mode === 'xml-to-json') {
    const err = validationError(trimmed, false)
    if (err) return { output: '', error: err }
    try {
      return { output: JSON.stringify(makeParser().parse(trimmed), null, 2) }
    } catch (e) {
      return { output: '', error: `Invalid XML: ${e instanceof Error ? e.message : String(e)}` }
    }
  }

  try {
    const obj = JSON.parse(trimmed)
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
      return { output: '', error: 'JSON root must be an object whose keys become element names, e.g. {"root": {...}}.' }
    }
    const builder = new XMLBuilder({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      format: true,
      indentBy: '  ',
      suppressEmptyNode: true,
    })
    return { output: builder.build(obj) as string }
  } catch (e) {
    return { output: '', error: `Invalid JSON: ${e instanceof Error ? e.message : String(e)}` }
  }
}

export const runner = defineRunner(spec, (input, { mode }) => {
  if (!input.trim()) return { output: '' }
  const r = processXml(input, mode as XmlMode)
  return r.error ? { output: '', error: r.error } : { output: r.output }
})

export default runner
