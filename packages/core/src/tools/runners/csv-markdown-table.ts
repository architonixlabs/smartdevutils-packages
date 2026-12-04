// Mirrors the website's CsvMarkdownTableService (csvToMarkdown / markdownToCSV), as its workflow adapter calls it.
import { defineRunner } from '../define'
import { spec } from '../specs/csv-markdown-table'

function detectDelimiter(csv: string): string {
  const candidates: Record<string, number> = { ',': 0, '\t': 0, ';': 0 }
  const firstLine = csv.split('\n')[0] ?? ''
  for (const ch of firstLine) {
    if (ch in candidates) candidates[ch]++
  }
  return Object.entries(candidates).sort((a, b) => b[1] - a[1])[0][0]
}

function parseCsvRow(line: string, delimiter: string): string[] {
  const cells: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  cells.push(current)
  return cells
}

export function csvToMarkdown(csv: string): string {
  const rawLines = csv.split('\n').map((l) => l.trimEnd()).filter((l) => l.length > 0)
  if (rawLines.length === 0) return ''
  const delimiter = detectDelimiter(csv)
  // Escape pipes so a cell like "a|b" doesn't split into two Markdown columns.
  const rows = rawLines.map((line) => parseCsvRow(line, delimiter).map((c) => c.replace(/\|/g, '\\|')))
  const colCount = Math.max(...rows.map((r) => r.length))
  const normalised = rows.map((r) => {
    while (r.length < colCount) r.push('')
    return r
  })
  const headers = normalised[0]
  const dataRows = normalised.slice(1)
  const colWidths = headers.map((h, ci) => {
    const maxDataWidth = dataRows.reduce((max, row) => Math.max(max, (row[ci] ?? '').length), 0)
    return Math.max(h.length, maxDataWidth, 3)
  })
  const pad = (s: string, w: number) => s + ' '.repeat(Math.max(0, w - s.length))
  const headerRow = '| ' + headers.map((h, ci) => pad(h, colWidths[ci])).join(' | ') + ' |'
  const sepRow = '|' + colWidths.map((w) => '-'.repeat(w + 2)).join('|') + '|'
  const dataRowStrs = dataRows.map((row) => '| ' + headers.map((_, ci) => pad(row[ci] ?? '', colWidths[ci])).join(' | ') + ' |')
  return [headerRow, sepRow, ...dataRowStrs].join('\n')
}

export function markdownToCsv(md: string): string {
  const lines = md.split('\n').map((l) => l.trim()).filter((l) => l.length > 0)
  if (lines.length === 0) return ''
  const isSeparatorRow = (line: string) =>
    line.replace(/\|/g, '').trim().split('|').every((cell) => /^[-: ]+$/.test(cell))
  const parseMarkdownRow = (line: string): string[] => {
    const stripped = line.replace(/^\|/, '').replace(/(?<!\\)\|$/, '')
    // Split on unescaped pipes only, then turn "\|" back into "|".
    return stripped.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'))
  }
  const csvQuote = (cell: string): string =>
    cell.includes(',') || cell.includes('"') || cell.includes('\n') ? '"' + cell.replace(/"/g, '""') + '"' : cell
  const outputLines: string[] = []
  for (const line of lines) {
    if (isSeparatorRow(line)) continue
    outputLines.push(parseMarkdownRow(line).map(csvQuote).join(','))
  }
  return outputLines.join('\n')
}

export const runner = defineRunner(spec, (input, { mode }) => ({
  output: mode === 'md-to-csv' ? markdownToCsv(input) : csvToMarkdown(input),
}))

export default runner
