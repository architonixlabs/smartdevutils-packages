// Mirrors the website's TextUtilityService.convertCase() (the workflow builder's adapter and the tool page).
import { defineRunner } from '../define'
import { spec } from '../specs/text-case-converter'

/**
 * Splits an identifier or phrase into words: handles spaces, -, _, ., camelCase,
 * acronyms (XMLHttpRequest -> XML Http Request), SCREAMING_SNAKE and non-ASCII letters.
 */
export function splitWords(text: string): string[] {
  return text
    .replace(/['’]/g, '')
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
}

/** Applies an identifier-case conversion to each line separately so multi-line input stays multi-line. */
function perLine(text: string, fn: (words: string[]) => string): string {
  return text
    .split(/(\r\n|\r|\n)/)
    .map((seg) => (/^(\r\n|\r|\n)$/.test(seg) ? seg : fn(splitWords(seg))))
    .join('')
}

export function convertCase(text: string, mode: string): string {
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
  switch (mode) {
    case 'uppercase':
      return text.toUpperCase()
    case 'lowercase':
      return text.toLowerCase()
    case 'titlecase':
      return text.replace(
        /(^|\s)(\p{L})([\p{L}\p{M}'’]*)/gu,
        (_: string, pre: string, first: string, rest: string) => pre + first.toUpperCase() + rest.toLowerCase(),
      )
    case 'camelcase':
      return perLine(text, (ws) => ws.map((w, i) => (i === 0 ? w.toLowerCase() : cap(w))).join(''))
    case 'pascalcase':
      return perLine(text, (ws) => ws.map(cap).join(''))
    case 'snakecase':
      return perLine(text, (ws) => ws.map((w) => w.toLowerCase()).join('_'))
    case 'kebabcase':
      return perLine(text, (ws) => ws.map((w) => w.toLowerCase()).join('-'))
    default:
      return text
  }
}

export const runner = defineRunner(spec, (input, { mode }) => {
  if (!input.trim()) return { output: '' }
  return { output: convertCase(input, mode) }
})

export default runner
