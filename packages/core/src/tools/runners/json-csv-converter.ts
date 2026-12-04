// Mirrors the website's JsonCsvConverterComponent.process() and DataUtilityService.jsonToCsv/csvToJson/parseCsvRows.
import { defineRunner, opt } from '../define'
import { spec } from '../specs/json-csv-converter'
import type { ToolRunResult } from '../types'

/** RFC 4180 CSV: quoted fields may contain the delimiter, doubled quotes and newlines. */
export function parseCsvRows(text: string, delimiter = ',', quoteChar = '"'): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === quoteChar) {
        if (src[i + 1] === quoteChar) {
          cell += quoteChar
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
    } else if (ch === quoteChar && cell === '') {
      inQuotes = true
    } else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      cell = ''
      rows.push(row)
      row = []
    } else {
      cell += ch
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

export interface JsonToCsvOptions {
  delimiter?: string
  quoteChar?: string
  noHeaders?: boolean
  flattenNested?: boolean
}

export function jsonToCsv(json: string, opts: JsonToCsvOptions = {}): ToolRunResult {
  const { delimiter = ',', quoteChar = '"', noHeaders = false, flattenNested = false } = opts
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch (e: unknown) {
    return { output: '', error: `Invalid JSON: ${e instanceof Error ? e.message : String(e)}` }
  }
  if (!Array.isArray(parsed)) return { output: '', error: 'Input must be a JSON array of objects.' }
  if (parsed.length === 0) return { output: '' }

  const bad = parsed.findIndex((r) => r === null || typeof r !== 'object' || Array.isArray(r))
  if (bad !== -1) {
    return { output: '', error: `Item ${bad} is not an object. Input must be a JSON array of objects, e.g. [{"id":1}].` }
  }
  const flattenObj = (obj: Record<string, unknown>, prefix = '', out: Record<string, unknown> = {}): Record<string, unknown> => {
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k
      if (flattenNested && v !== null && typeof v === 'object' && !Array.isArray(v)) flattenObj(v as Record<string, unknown>, key, out)
      else out[key] = v
    }
    return out
  }

  const rows = (parsed as Record<string, unknown>[]).map((r) => flattenObj(r))
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))]

  const escape = (v: unknown): string => {
    const s = v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v ?? '')
    const needsQuoting = s.includes(delimiter) || s.includes(quoteChar) || s.includes('\n') || s.includes('\r')
    if (!needsQuoting) return s
    return `${quoteChar}${s.split(quoteChar).join(quoteChar + quoteChar)}${quoteChar}`
  }

  const dataRows = rows.map((row) => headers.map((h) => escape(row[h])).join(delimiter))
  return { output: noHeaders ? dataRows.join('\n') : [headers.join(delimiter), ...dataRows].join('\n') }
}

export function csvToJson(csv: string, opts: { delimiter?: string; quoteChar?: string; noHeaders?: boolean } = {}): ToolRunResult {
  const { delimiter = ',', quoteChar = '"', noHeaders = false } = opts
  const trimmed = csv.trim()
  if (!trimmed) return { output: '', error: 'Input is empty.' }

  const table = parseCsvRows(trimmed, delimiter, quoteChar)
  if (!noHeaders && table.length < 2) {
    return { output: '', error: 'CSV must have at least a header row and one data row.' }
  }
  const toObjects = (headers: string[], body: string[][]) =>
    body.map((cells) => {
      const obj: Record<string, string> = {}
      headers.forEach((h, i) => {
        obj[h] = (cells[i] ?? '').trim()
      })
      return obj
    })

  if (noHeaders) {
    const maxCols = Math.max(...table.map((r) => r.length))
    const headers = Array.from({ length: maxCols }, (_, i) => `col${i}`)
    return { output: JSON.stringify(toObjects(headers, table), null, 2) }
  }
  const headers = table[0].map((h, i) => h.trim() || `col${i}`)
  return { output: JSON.stringify(toObjects(headers, table.slice(1)), null, 2) }
}

export const runner = defineRunner(spec, (input, { mode, options }) => {
  if (!input.trim()) return { output: '' }
  const delimiter = opt.str(options.delimiter) || ','
  const quoteChar = opt.str(options.quoteChar) || '"'
  if (mode === 'csv-to-json') return csvToJson(input, { delimiter, quoteChar })
  return jsonToCsv(input, {
    delimiter,
    quoteChar,
    noHeaders: opt.bool(options.noHeaders),
    flattenNested: opt.bool(options.flattenNested, true),
  })
})

export default runner
