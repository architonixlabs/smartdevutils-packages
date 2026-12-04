// Mirrors the website's HtmlFormatterComponent.process() and HtmlFormatterService format/minify.
// js-beautify is CommonJS: Node's ESM loader cannot see its named exports, so use the default.
import beautify from 'js-beautify'
import { defineRunner, opt } from '../define'
import { spec } from '../specs/html-formatter'

export interface HtmlFormatOptions {
  indent: 2 | 4 | 'tab'
  /** Wrap lines longer than this many characters; 0 disables wrapping. */
  wrap: number
}

export interface HtmlMinifyOptions {
  /** Drop comments (conditional comments are always kept). */
  removeComments: boolean
  /** Never remove whitespace completely, only collapse it to one space. Safe when CSS changes `display`. */
  conservative: boolean
}

type Token =
  | { kind: 'text'; value: string }
  | { kind: 'tag'; value: string; name: string; closing: boolean }
  | { kind: 'raw'; value: string } // content of <pre>/<script>/…, doctype, CDATA: copied verbatim
  | { kind: 'comment'; value: string }

/** Elements whose content is copied byte for byte. */
const RAW_ELEMENTS = new Set(['pre', 'textarea', 'script', 'style', 'xmp', 'listing', 'plaintext'])

/**
 * Elements that start and end a line box in the default stylesheet: whitespace next to their tags is not rendered.
 * script/style/template/meta/link are NOT here: they are invisible, so `a <script></script> b` still shows a space.
 */
const BLOCK_ELEMENTS = new Set([
  'html', 'head', 'body', 'div', 'p', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr',
  'td', 'th', 'caption', 'colgroup', 'col', 'section', 'article', 'aside', 'header', 'footer', 'nav', 'main', 'h1',
  'h2', 'h3', 'h4', 'h5', 'h6', 'form', 'fieldset', 'legend', 'blockquote', 'hr', 'br', 'figure', 'figcaption',
  'address', 'details', 'summary', 'dialog', 'option', 'optgroup', 'pre', 'title', 'hgroup', 'search', 'menu',
])

const WS = /[ \t\n\r\f]+/g
const isWs = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f'

/** Indents HTML with js-beautify, keeping pre and textarea content as written. */
export function formatHtml(input: string, options: HtmlFormatOptions = { indent: 2, wrap: 0 }): string {
  if (!input.trim()) return ''
  const tab = options.indent === 'tab'
  return beautify.html(input, {
    indent_size: options.indent === 'tab' ? 1 : options.indent,
    indent_char: tab ? '\t' : ' ',
    indent_with_tabs: tab,
    wrap_line_length: Math.max(0, Math.floor(options.wrap) || 0),
    preserve_newlines: true,
    max_preserve_newlines: 1,
    end_with_newline: false,
    indent_inner_html: false,
    extra_liners: [],
    content_unformatted: ['pre', 'textarea'],
  })
}

/** Minifies HTML without changing what the page shows. Never throws: unparseable parts stay as text. */
export function minifyHtml(input: string, options: HtmlMinifyOptions = { removeComments: true, conservative: false }): string {
  if (!input.trim()) return ''
  const tokens = mergeText(
    tokenize(input).filter((t) => !(t.kind === 'comment' && options.removeComments && !isConditional(t.value))),
  )
  let out = ''
  let inHead = false
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.kind === 'tag') {
      if (t.name === 'head') inHead = !t.closing
      out += minifyTag(t.value)
    } else if (t.kind === 'text') {
      out += minifyText(t.value, tokens[i - 1], tokens[i + 1], inHead, options.conservative)
    } else {
      out += t.value
    }
  }
  return out
}

/** Splits HTML into tags, text, comments and verbatim blocks. Never throws: anything unparseable stays as text. */
function tokenize(html: string): Token[] {
  const tokens: Token[] = []
  const n = html.length
  let i = 0
  let textStart = 0
  const flushText = (end: number) => {
    if (end > textStart) tokens.push({ kind: 'text', value: html.slice(textStart, end) })
  }

  while (i < n) {
    const lt = html.indexOf('<', i)
    if (lt === -1) break
    const next = html[lt + 1] ?? ''
    if (html.startsWith('<!--', lt)) {
      flushText(lt)
      const end = html.indexOf('-->', lt + 4)
      const stop = end === -1 ? n : end + 3
      // An unterminated comment swallows the rest of the document in a browser too: keep it as it is.
      tokens.push(end === -1 ? { kind: 'raw', value: html.slice(lt) } : { kind: 'comment', value: html.slice(lt, stop) })
      i = textStart = stop
    } else if (html.startsWith('<![CDATA[', lt)) {
      flushText(lt)
      const end = html.indexOf(']]>', lt)
      const stop = end === -1 ? n : end + 3
      tokens.push({ kind: 'raw', value: html.slice(lt, stop) })
      i = textStart = stop
    } else if (next === '!' || next === '?') {
      flushText(lt)
      const end = html.indexOf('>', lt)
      const stop = end === -1 ? n : end + 1
      tokens.push({ kind: 'raw', value: html.slice(lt, stop) })
      i = textStart = stop
    } else if (/[A-Za-z]/.test(next) || (next === '/' && /[A-Za-z]/.test(html[lt + 2] ?? ''))) {
      const end = findTagEnd(html, lt)
      if (end === -1) break // "<div" with no ">": the remainder is text
      flushText(lt)
      const value = html.slice(lt, end + 1)
      const closing = next === '/'
      const name = (/^<\/?([A-Za-z][^\s/>]*)/.exec(value)?.[1] ?? '').toLowerCase()
      tokens.push({ kind: 'tag', value, name, closing })
      i = textStart = end + 1
      if (!closing && RAW_ELEMENTS.has(name)) {
        const close = name === 'plaintext' ? -1 : findClose(html, name, i)
        const stop = close === -1 ? n : close
        if (stop > i) tokens.push({ kind: 'raw', value: html.slice(i, stop) })
        i = textStart = stop
      }
    } else {
      i = lt + 1 // a lone "<" in text, e.g. "a < b"
    }
  }
  flushText(n)
  return tokens
}

/** Index of the ">" that ends the tag starting at `start`, skipping quoted attribute values. */
function findTagEnd(html: string, start: number): number {
  let quote = ''
  for (let i = start + 1; i < html.length; i++) {
    const c = html[i]
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") {
      // A quote only opens a value right after "=": <p title=a"b> has a literal quote.
      let j = i - 1
      while (j > start && isWs(html[j])) j--
      if (html[j] === '=') quote = c
    } else if (c === '>') return i
  }
  return -1
}

function findClose(html: string, name: string, from: number): number {
  const re = new RegExp(`</${name}(?=[\\s/>])`, 'gi')
  re.lastIndex = from
  const m = re.exec(html)
  return m ? m.index : -1
}

function isConditional(comment: string): boolean {
  return /^<!--\[if\s/i.test(comment) || /<!\[endif\]/i.test(comment) || /^<!--\s*<!/.test(comment)
}

function mergeText(tokens: Token[]): Token[] {
  const out: Token[] = []
  for (const t of tokens) {
    const last = out[out.length - 1]
    if (t.kind === 'text' && last?.kind === 'text') last.value += t.value
    else out.push(t.kind === 'text' ? { ...t } : t)
  }
  return out
}

/** Collapses whitespace between attributes; quoted values are untouched. */
function minifyTag(tag: string): string {
  let out = ''
  let quote = ''
  let pendingSpace = false
  for (let i = 0; i < tag.length; i++) {
    const c = tag[i]
    if (quote) {
      out += c
      if (c === quote) quote = ''
      continue
    }
    if (isWs(c)) {
      pendingSpace = true
      continue
    }
    if (pendingSpace) {
      // No space before ">"; one space everywhere else (also before "/>", or <a href=x /> would become href=x/).
      if (c !== '>' && out[out.length - 1] !== '=' && c !== '=') out += ' '
      pendingSpace = false
    }
    if ((c === '"' || c === "'") && out[out.length - 1] === '=') quote = c
    out += c
  }
  return out
}

function minifyText(text: string, prev: Token | undefined, next: Token | undefined, inHead: boolean, conservative: boolean): string {
  let out = text.replace(WS, ' ')
  if (out === ' ' && inHead) return '' // nothing in <head> is rendered
  if (conservative) return out
  const blockEdge = (t: Token | undefined) =>
    !t || (t.kind === 'tag' && BLOCK_ELEMENTS.has(t.name)) || (t.kind === 'raw' && /^<!doctype/i.test(t.value))
  if (out.startsWith(' ') && blockEdge(prev)) out = out.slice(1)
  if (out.endsWith(' ') && blockEdge(next)) out = out.slice(0, -1)
  return out
}

export const runner = defineRunner(spec, (input, { mode, options }) => {
  if (!input.trim()) return { output: '' }
  if (mode === 'minify') {
    const output = minifyHtml(input, {
      removeComments: opt.bool(options.removeComments, true),
      conservative: opt.bool(options.conservative, false),
    })
    const saved = input.length - output.length
    return {
      output,
      meta: {
        inputLength: input.length,
        outputLength: output.length,
        savedPercent: input.length ? Math.round((saved / input.length) * 1000) / 10 : 0,
      },
    }
  }
  const ind = opt.str(options.indent, '2')
  const indent = ind === 'tab' ? 'tab' : ind === '4' ? 4 : 2
  try {
    const output = formatHtml(input, { indent, wrap: opt.num(options.wrap, 0) })
    return { output, meta: { inputLength: input.length, outputLength: output.length } }
  } catch (e) {
    return { output: '', error: `Could not format this HTML: ${e instanceof Error ? e.message : String(e)}` }
  }
})

export default runner
