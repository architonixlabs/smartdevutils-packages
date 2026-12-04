// Mirrors the website's TextUtilityService.cleanText(), which the workflow builder's adapter calls.
import { defineRunner } from '../define'
import { spec } from '../specs/text-cleaner'

/** Collapses runs of spaces and tabs, trims every line and collapses blank lines into one line break. */
export function cleanText(text: string): string {
  return text
    .replace(/[ \t]+/g, ' ')
    .replace(/^[ \t]+|[ \t]+$/gm, '')
    .replace(/(\n\s*){2,}/g, '\n')
}

export const runner = defineRunner(spec, (input) => {
  if (!input.trim()) return { output: '' }
  return { output: cleanText(input) }
})

export default runner
