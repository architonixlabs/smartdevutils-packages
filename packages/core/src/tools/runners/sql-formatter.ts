// Mirrors the website's SqlFormatterComponent.process() and CodeFormatterService formatSql/minifySql.
import { format as sqlFormat } from 'sql-formatter'
import { defineRunner, opt } from '../define'
import { spec } from '../specs/sql-formatter'

export type SqlDialect = 'sql' | 'mysql' | 'postgresql' | 'sqlite' | 'tsql' | 'plsql'
export type SqlKeywordCase = 'upper' | 'lower' | 'preserve'
export type SqlCommaPosition = 'after' | 'before'

const DIALECTS: readonly SqlDialect[] = ['sql', 'postgresql', 'mysql', 'sqlite', 'tsql', 'plsql']

/** sql-formatter appends a multi-kilobyte grammar dump after "Instead, I was expecting"; keep the useful head. */
const shortSqlError = (msg: string): string => {
  const cut = msg.indexOf('Instead, I was expecting')
  const head = cut >= 0 ? msg.slice(0, cut) : msg
  return head.split('\n')[0].trim()
}

/** Move trailing commas to the start of the following line (leading-comma style). */
export function toLeadingCommas(sql: string): string {
  const lines = sql.split('\n')
  for (let i = 0; i < lines.length - 1; i++) {
    if (/,\s*$/.test(lines[i]) && !/^\s*(--|\/\*)/.test(lines[i])) {
      lines[i] = lines[i].replace(/,\s*$/, '')
      const indent = /^\s*/.exec(lines[i + 1])![0]
      lines[i + 1] = indent + ', ' + lines[i + 1].trimStart()
    }
  }
  return lines.join('\n')
}

/** Formats SQL like the website. Throws with the website's message when the SQL cannot be parsed. */
export function formatSql(
  sql: string,
  dialect: SqlDialect = 'sql',
  keywordCase: SqlKeywordCase = 'upper',
  commaPosition: SqlCommaPosition = 'after',
): string {
  let formatted: string
  try {
    formatted = sqlFormat(sql, { language: dialect, tabWidth: 2, keywordCase })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    throw new Error('SQL Formatting failed: ' + shortSqlError(msg))
  }
  // sql-formatter v15 has no commaPosition option; apply it as a post-pass.
  return commaPosition === 'before' ? toLeadingCommas(formatted) : formatted
}

/** One-line SQL: comments dropped, whitespace collapsed, strings and quoted identifiers kept as written. */
export function minifySql(sql: string): string {
  const tokens: string[] = []
  const placeholder = String.fromCharCode(0) // NUL sentinel (cannot appear in source text)
  // Protect string literals and quoted identifiers ("..", `..`, [..]) and drop
  // comments: a '--' comment left on the joined line would comment out the rest.
  const withPlaceholders = sql.replace(
    /'(?:[^'\\]|\\.)*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]\n]*\]|--[^\n]*|\/\*[\s\S]*?\*\//g,
    (m) => {
      if (m.startsWith('--') || m.startsWith('/*')) return ' '
      tokens.push(m)
      return placeholder
    },
  )
  return withPlaceholders
    .replace(/\s+/g, ' ')
    .trim()
    .replace(new RegExp(placeholder, 'g'), () => tokens.shift()!)
}

export const runner = defineRunner(spec, (input, { mode, options }) => {
  if (!input.trim()) return { output: '' }
  if (mode === 'minify') {
    try {
      return { output: minifySql(input) }
    } catch (e) {
      return { output: '', error: 'SQL Minification failed: ' + (e instanceof Error ? e.message : String(e)) }
    }
  }
  const dialect = opt.oneOf<SqlDialect>(options.dialect, DIALECTS, 'sql')
  const keywordCase = opt.oneOf<SqlKeywordCase>(options.keywordCase, ['upper', 'lower', 'preserve'], 'upper')
  const commaPosition = opt.oneOf<SqlCommaPosition>(options.commaPosition, ['after', 'before'], 'after')
  try {
    return { output: formatSql(input, dialect, keywordCase, commaPosition) }
  } catch (e) {
    return { output: '', error: e instanceof Error ? e.message : String(e) }
  }
})

export default runner
