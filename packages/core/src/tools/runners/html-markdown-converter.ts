// Mirrors the website's MarkdownUtilityService: htmlToMarkdown (turndown, ported DOM-free in lib/html-to-markdown)
// and markdownToHtml (marked). The HTML output is the parser's raw HTML, not sanitized, as on the website.
import { defineRunner } from '../define'
import { spec } from '../specs/html-markdown-converter'
import { htmlToMarkdown } from './lib/html-to-markdown'
import { markdownToHtml } from './lib/markdown-to-html'

export const runner = defineRunner(spec, (input, { mode }) => {
  if (!input.trim()) return { output: '', error: 'Input is empty.' }
  return { output: mode === 'md-to-html' ? markdownToHtml(input) : htmlToMarkdown(input) }
})

export default runner
