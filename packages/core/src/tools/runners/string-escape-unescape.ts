// Mirrors the website's StringEscapeService (escape / unescape per language).
import { defineRunner } from '../define'
import { spec } from '../specs/string-escape-unescape'

const SIMPLE_ESCAPES: Record<string, string> = {
  n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0',
}

const hex4 = (code: number) => code.toString(16).toUpperCase().padStart(4, '0')

/** C-family escaping; control characters without a short form become \uXXXX so JSON stays valid. */
function escapeC(text: string, quote: '"' | "'"): string {
  let out = ''
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (ch === '\\') out += '\\\\'
    else if (ch === quote) out += '\\' + quote
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (ch === '\b') out += '\\b'
    else if (ch === '\f') out += '\\f'
    else if (code < 0x20 || code === 0x7f || code === 0x2028 || code === 0x2029) out += '\\u' + hex4(code)
    else out += ch
  }
  return out
}

/** A single left-to-right pass, so an escaped path such as `C:\\new` does not gain a newline. */
function unescapeC(text: string): string {
  return text.replace(
    /\\(u\{([0-9a-fA-F]{1,6})\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|U([0-9a-fA-F]{8})|[\s\S])/g,
    (whole: string, seq: string, cp?: string, u4?: string, x2?: string, u8?: string) => {
      const hex = cp ?? u8
      if (hex !== undefined) {
        const n = parseInt(hex, 16)
        if (n > 0x10ffff) throw new Error(`Invalid code point escape: ${whole}`)
        return String.fromCodePoint(n)
      }
      if (u4 !== undefined) return String.fromCharCode(parseInt(u4, 16))
      if (x2 !== undefined) return String.fromCharCode(parseInt(x2, 16))
      return SIMPLE_ESCAPES[seq] ?? seq
    },
  )
}

export function escapeString(text: string, lang: string): string {
  switch (lang) {
    case 'sql':
      return text.replace(/'/g, "''")
    case 'regex':
      return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
    case 'python':
      return escapeC(text, "'")
    default:
      return escapeC(text, '"')
  }
}

/** Throws on an invalid code point escape such as `\u{110000}`. */
export function unescapeString(text: string, lang: string): string {
  switch (lang) {
    case 'sql':
      return text.replace(/''/g, "'")
    case 'regex':
      return text.replace(/\\([.*+?^${}()|[\]\\/-])/g, '$1')
    default:
      return unescapeC(text)
  }
}

export const runner = defineRunner(spec, (input, { mode, options }) => {
  if (!input) return { output: '' }
  const lang = typeof options.lang === 'string' && options.lang ? options.lang : 'json'
  if (mode === 'unescape') {
    try {
      return { output: unescapeString(input, lang) }
    } catch (e) {
      return { output: '', error: e instanceof Error ? e.message : String(e) }
    }
  }
  return { output: escapeString(input, lang) }
})

export default runner
