/**
 * HTML to Markdown without a DOM: a small HTML tree builder plus a port of turndown 7.2.5 configured the way the
 * website's MarkdownUtilityService configures it (atx headings, fenced code, script/style/... removed, GFM pipe
 * tables from its own rules). Output matches the website for ordinary HTML; the tree builder does not implement
 * every HTML5 error-recovery rule (adoption agency for misnested formatting tags, foster parenting of content
 * placed directly in a <table>), so badly broken markup can come out differently.
 *
 * Turndown: MIT License, Copyright (c) 2017 Dom Christie.
 * collapseWhitespace: adapted from collapse-whitespace, MIT License, Copyright (c) 2014 Luc Thevenard.
 */
import he from 'he'

// ---------------------------------------------------------------------------------------------------------------
// Minimal DOM
// ---------------------------------------------------------------------------------------------------------------

export class MiniNode {
  nodeType: number
  nodeName: string
  data = ''
  attrs: Record<string, string> = {}
  parentNode: MiniNode | null = null
  childNodes: MiniNode[] = []
  // Set by turndown's Node():
  isBlock = false
  isCode = false
  isBlank = false
  flankingWhitespace = { leading: '', trailing: '' }

  constructor(nodeType: number, nodeName: string) {
    this.nodeType = nodeType
    this.nodeName = nodeName
  }

  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null
  }
  get nextSibling(): MiniNode | null {
    const p = this.parentNode
    if (!p) return null
    return p.childNodes[p.childNodes.indexOf(this) + 1] ?? null
  }
  get previousSibling(): MiniNode | null {
    const p = this.parentNode
    if (!p) return null
    const i = p.childNodes.indexOf(this)
    return i > 0 ? p.childNodes[i - 1] : null
  }
  get children(): MiniNode[] {
    return this.childNodes.filter((c) => c.nodeType === 1)
  }
  get lastElementChild(): MiniNode | null {
    const c = this.children
    return c[c.length - 1] ?? null
  }
  get nodeValue(): string | null {
    return this.nodeType === 1 ? null : this.data
  }
  get textContent(): string {
    if (this.nodeType === 3 || this.nodeType === 4) return this.data
    if (this.nodeType !== 1) return this.data
    let s = ''
    for (const c of this.childNodes) if (c.nodeType === 1 || c.nodeType === 3 || c.nodeType === 4) s += c.textContent
    return s
  }
  getAttribute(name: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null
  }
  removeChild(child: MiniNode): void {
    const i = this.childNodes.indexOf(child)
    if (i >= 0) this.childNodes.splice(i, 1)
    child.parentNode = null
  }
  appendChild(child: MiniNode): void {
    child.parentNode = this
    this.childNodes.push(child)
  }
  /** Any descendant element with one of these (upper-case) names. */
  hasDescendant(names: readonly string[]): boolean {
    for (const c of this.childNodes) {
      if (c.nodeType !== 1) continue
      if (names.includes(c.nodeName) || c.hasDescendant(names)) return true
    }
    return false
  }
  /** First descendant element, in tree order, with one of these names. */
  findDescendant(names: readonly string[]): MiniNode | null {
    for (const c of this.childNodes) {
      if (c.nodeType !== 1) continue
      if (names.includes(c.nodeName)) return c
      const d = c.findDescendant(names)
      if (d) return d
    }
    return null
  }
  countDescendants(names: readonly string[]): number {
    let n = 0
    for (const c of this.childNodes) {
      if (c.nodeType !== 1) continue
      if (names.includes(c.nodeName)) n++
      n += c.countDescendants(names)
    }
    return n
  }
  closest(name: string): MiniNode | null {
    let n: MiniNode | null = this
    while (n && n.nodeType === 1) {
      if (n.nodeName === name) return n
      n = n.parentNode
    }
    return null
  }
}

// ---------------------------------------------------------------------------------------------------------------
// HTML tree builder (the subset of HTML5 parsing that matters for ordinary markup)
// ---------------------------------------------------------------------------------------------------------------

const VOID = new Set([
  'AREA', 'BASE', 'BASEFONT', 'BGSOUND', 'BR', 'COL', 'EMBED', 'FRAME', 'HR', 'IMG', 'INPUT', 'KEYGEN', 'LINK',
  'META', 'PARAM', 'SOURCE', 'TRACK', 'WBR',
])
const RAW_TEXT = new Set(['SCRIPT', 'STYLE', 'XMP', 'IFRAME', 'NOEMBED', 'NOFRAMES', 'NOSCRIPT'])
const RCDATA = new Set(['TEXTAREA', 'TITLE'])
// Start tags that close an open <p> (quirks mode: <table> does not, as in a DOMParser document without a doctype).
const CLOSES_P = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'CENTER', 'DETAILS', 'DIALOG', 'DIR', 'DIV', 'DL', 'FIELDSET',
  'FIGCAPTION', 'FIGURE', 'FOOTER', 'HEADER', 'HGROUP', 'MAIN', 'MENU', 'NAV', 'OL', 'P', 'SEARCH', 'SECTION',
  'SUMMARY', 'UL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'LISTING', 'FORM', 'HR', 'XMP', 'PLAINTEXT', 'LI', 'DD',
  'DT',
])
const HEADINGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6'])
const SCOPE_BOUNDARY = new Set(['TABLE', 'TD', 'TH', 'CAPTION', 'BUTTON', 'OBJECT', 'APPLET', 'MARQUEE', 'TEMPLATE', 'HTML'])
const TABLE_PARTS = new Set(['TR', 'TD', 'TH', 'THEAD', 'TBODY', 'TFOOT', 'CAPTION', 'COL', 'COLGROUP'])
const IGNORED_TAGS = new Set(['HTML', 'HEAD', 'BODY'])
// Special elements that stop the search for an open <li>/<dd>/<dt> (address, div and p do not).
const LIST_ITEM_STOP = new Set([
  'UL', 'OL', 'DL', 'TABLE', 'TD', 'TH', 'TR', 'BLOCKQUOTE', 'SECTION', 'ARTICLE', 'ASIDE', 'NAV', 'HEADER', 'FOOTER',
  'MAIN', 'FIGURE', 'FIELDSET', 'FORM', 'BUTTON', 'OBJECT', 'TEMPLATE', 'MENU', 'DETAILS', 'CENTER',
])

export function parseHtml(input: string): MiniNode {
  const html = input.replace(/\r\n?/g, '\n')
  const root = new MiniNode(1, 'X-TURNDOWN')
  const stack: MiniNode[] = [root]
  const current = () => stack[stack.length - 1]
  let foreign = 0 // depth inside <svg>/<math>, where "/>" closes an element
  let dropLeadingNewline = false

  const appendText = (text: string) => {
    if (!text) return
    if (dropLeadingNewline) {
      dropLeadingNewline = false
      if (text[0] === '\n') text = text.slice(1)
      if (!text) return
    }
    const cur = current()
    const last = cur.childNodes[cur.childNodes.length - 1]
    if (last && last.nodeType === 3) last.data += text
    else {
      const t = new MiniNode(3, '#text')
      t.data = text
      cur.appendChild(t)
    }
  }
  const popTo = (el: MiniNode) => {
    const i = stack.lastIndexOf(el)
    if (i > 0) {
      for (let j = stack.length - 1; j >= i; j--) if (/^(SVG|MATH)$/.test(stack[j].nodeName)) foreign = Math.max(0, foreign - 1)
      stack.length = i
    }
  }
  /** The nearest open element named `name`, searching down to a scope boundary. */
  const inScope = (name: string, boundaries: Set<string> = SCOPE_BOUNDARY): MiniNode | null => {
    for (let i = stack.length - 1; i > 0; i--) {
      const n = stack[i]
      if (n.nodeName === name) return n
      if (boundaries.has(n.nodeName)) return null
    }
    return null
  }
  const insert = (name: string, attrs: Record<string, string> = {}): MiniNode => {
    const el = new MiniNode(1, name)
    el.attrs = attrs
    current().appendChild(el)
    return el
  }
  const tableScope = new Set(['TABLE', 'TEMPLATE', 'HTML'])

  let i = 0
  let textStart = 0
  const flushText = (end: number) => {
    if (end > textStart) appendText(he.decode(html.slice(textStart, end)))
  }

  while (i < html.length) {
    const lt = html.indexOf('<', i)
    if (lt === -1) break
    const nextCh = html[lt + 1] ?? ''
    if (html.startsWith('<!--', lt)) {
      flushText(lt)
      const end = html.indexOf('-->', lt + 4)
      const stop = end === -1 ? html.length : end + 3
      const c = new MiniNode(8, '#comment')
      c.data = html.slice(lt + 4, end === -1 ? html.length : end)
      current().appendChild(c)
      dropLeadingNewline = false
      i = textStart = stop
      continue
    }
    if (nextCh === '!' || nextCh === '?') {
      flushText(lt)
      const end = html.indexOf('>', lt + 2)
      // DOCTYPE in the body is ignored; other bogus comments become comments, which turndown drops.
      i = textStart = end === -1 ? html.length : end + 1
      continue
    }
    const isEnd = nextCh === '/'
    const nameStart = lt + (isEnd ? 2 : 1)
    if (!/[A-Za-z]/.test(html[nameStart] ?? '')) {
      i = lt + 1 // a literal "<"
      continue
    }
    flushText(lt)
    // Tag name
    let j = nameStart
    while (j < html.length && !/[\s/>]/.test(html[j])) j++
    const name = html.slice(nameStart, j).toUpperCase()
    // Attributes
    const attrs: Record<string, string> = {}
    let selfClosing = false
    while (j < html.length && html[j] !== '>') {
      const ch = html[j]
      if (/\s/.test(ch)) {
        j++
        continue
      }
      if (ch === '/') {
        selfClosing = html[j + 1] === '>'
        j++
        continue
      }
      let k = j
      while (k < html.length && !/[\s/>=]/.test(html[k])) k++
      if (k === j) k++ // a stray "=": take it as part of a name
      const attrName = html.slice(j, k).toLowerCase()
      j = k
      while (j < html.length && /\s/.test(html[j])) j++
      let value = ''
      if (html[j] === '=') {
        j++
        while (j < html.length && /\s/.test(html[j])) j++
        const q = html[j]
        if (q === '"' || q === "'") {
          const close = html.indexOf(q, j + 1)
          const stop = close === -1 ? html.length : close
          value = html.slice(j + 1, stop)
          j = close === -1 ? html.length : close + 1
        } else {
          let m = j
          while (m < html.length && !/[\s>]/.test(html[m])) m++
          value = html.slice(j, m)
          j = m
        }
      }
      if (!isEnd && !(attrName in attrs)) attrs[attrName] = he.decode(value, { isAttributeValue: true })
    }
    i = textStart = Math.min(j + 1, html.length)
    dropLeadingNewline = false

    if (isEnd) {
      if (IGNORED_TAGS.has(name)) continue
      if (name === 'BR') {
        insert('BR')
        continue
      }
      if (name === 'P' && !inScope('P')) {
        insert('P')
        continue
      }
      if (name === 'LI' || name === 'DD' || name === 'DT') {
        const open = inScope(name, new Set([...SCOPE_BOUNDARY, 'UL', 'OL', 'DL']))
        if (open) popTo(open)
        continue
      }
      if (TABLE_PARTS.has(name) || name === 'TABLE') {
        const open = inScope(name, tableScope)
        if (open) popTo(open)
        continue
      }
      for (let s = stack.length - 1; s > 0; s--) {
        if (stack[s].nodeName === name) {
          popTo(stack[s])
          break
        }
      }
      continue
    }

    // Start tag
    if (IGNORED_TAGS.has(name)) continue
    const tag = name === 'IMAGE' ? 'IMG' : name
    if (foreign === 0) {
      if (TABLE_PARTS.has(tag)) {
        const table = inScope('TABLE', tableScope)
        if (!table) continue // table parts outside a table are ignored by the HTML parser
        if (tag === 'TD' || tag === 'TH') {
          const cell = inScope('TD', tableScope) || inScope('TH', tableScope)
          if (cell) popTo(cell)
          if (!['TR'].includes(current().nodeName)) {
            const tr = inScope('TR', tableScope)
            if (tr) popTo(tr), stack.push(tr)
            else {
              if (!['TBODY', 'THEAD', 'TFOOT'].includes(current().nodeName)) {
                popTo(table)
                stack.push(table)
                stack.push(insert('TBODY'))
              }
              stack.push(insert('TR'))
            }
          }
        } else if (tag === 'TR') {
          const open = inScope('TR', tableScope)
          if (open) popTo(open)
          const cell = inScope('TD', tableScope) || inScope('TH', tableScope)
          if (cell) popTo(cell)
          if (!['TBODY', 'THEAD', 'TFOOT'].includes(current().nodeName)) {
            const section = inScope('TBODY', tableScope) || inScope('THEAD', tableScope) || inScope('TFOOT', tableScope)
            if (section) {
              popTo(section)
              stack.push(section)
            } else {
              popTo(table)
              stack.push(table)
              stack.push(insert('TBODY'))
            }
          }
        } else if (tag === 'THEAD' || tag === 'TBODY' || tag === 'TFOOT' || tag === 'CAPTION' || tag === 'COLGROUP') {
          popTo(table)
          stack.push(table)
        }
      } else if (tag === 'TABLE') {
        // nothing: quirks mode keeps a table inside an open <p>
      } else if (tag === 'LI' || tag === 'DD' || tag === 'DT') {
        const names = tag === 'LI' ? ['LI'] : ['DD', 'DT']
        for (let s = stack.length - 1; s > 0; s--) {
          const n = stack[s]
          if (names.includes(n.nodeName)) {
            popTo(n)
            break
          }
          if (LIST_ITEM_STOP.has(n.nodeName)) break
        }
        const p = inScope('P')
        if (p) popTo(p)
      } else if (CLOSES_P.has(tag)) {
        const p = inScope('P')
        if (p) popTo(p)
        if (HEADINGS.has(tag) && HEADINGS.has(current().nodeName)) popTo(current())
      } else if (tag === 'A') {
        const a = inScope('A', new Set(['TABLE', 'TD', 'TH', 'CAPTION', 'TEMPLATE', 'HTML']))
        if (a) popTo(a)
      }
    }

    const el = insert(tag, attrs)
    if (VOID.has(tag) || (foreign > 0 && selfClosing)) continue
    if (tag === 'SVG' || tag === 'MATH') {
      if (selfClosing) continue
      foreign++
    }
    if (foreign === 0 && (RAW_TEXT.has(tag) || RCDATA.has(tag))) {
      const close = new RegExp(`</${tag}[\\s/>]`, 'i').exec(html.slice(i))
      const end = close ? i + close.index : html.length
      const raw = html.slice(i, end)
      if (raw) {
        const t = new MiniNode(3, '#text')
        t.data = RCDATA.has(tag) ? he.decode(raw) : raw
        if (tag === 'TEXTAREA' && t.data[0] === '\n') t.data = t.data.slice(1)
        if (t.data) el.appendChild(t)
      }
      if (close) {
        const gt = html.indexOf('>', end)
        i = textStart = gt === -1 ? html.length : gt + 1
      } else i = textStart = html.length
      continue
    }
    if (tag === 'TEMPLATE') {
      // A template's children live in its content fragment, not in childNodes.
      const close = /<\/template[\s/>]/i.exec(html.slice(i))
      const end = close ? i + close.index : html.length
      const gt = close ? html.indexOf('>', end) : -1
      i = textStart = gt === -1 ? html.length : gt + 1
      continue
    }
    stack.push(el)
    if (tag === 'PRE' || tag === 'LISTING') dropLeadingNewline = true
  }
  flushText(html.length)
  return root
}

// ---------------------------------------------------------------------------------------------------------------
// turndown 7.2.5
// ---------------------------------------------------------------------------------------------------------------

function repeat(character: string, count: number): string {
  return Array(count + 1).join(character)
}
function trimLeadingNewlines(string: string): string {
  return string.replace(/^\n*/, '')
}
function trimTrailingNewlines(string: string): string {
  let indexEnd = string.length
  while (indexEnd > 0 && string[indexEnd - 1] === '\n') indexEnd--
  return string.substring(0, indexEnd)
}
function trimNewlines(string: string): string {
  return trimTrailingNewlines(trimLeadingNewlines(string))
}

const blockElements = [
  'ADDRESS', 'ARTICLE', 'ASIDE', 'AUDIO', 'BLOCKQUOTE', 'BODY', 'CANVAS', 'CENTER', 'DD', 'DIR', 'DIV', 'DL', 'DT',
  'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'FRAMESET', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER',
  'HGROUP', 'HR', 'HTML', 'ISINDEX', 'LI', 'MAIN', 'MENU', 'NAV', 'NOFRAMES', 'NOSCRIPT', 'OL', 'OUTPUT', 'P', 'PRE',
  'SECTION', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
]
const voidElements = [
  'AREA', 'BASE', 'BR', 'COL', 'COMMAND', 'EMBED', 'HR', 'IMG', 'INPUT', 'KEYGEN', 'LINK', 'META', 'PARAM', 'SOURCE',
  'TRACK', 'WBR',
]
const meaningfulWhenBlankElements = ['A', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TH', 'TD', 'IFRAME', 'SCRIPT', 'AUDIO', 'VIDEO']

const isBlock = (node: MiniNode) => blockElements.includes(node.nodeName)
const isVoid = (node: MiniNode) => voidElements.includes(node.nodeName)
const hasVoid = (node: MiniNode) => node.nodeType === 1 && node.hasDescendant(voidElements)
const isMeaningfulWhenBlank = (node: MiniNode) => meaningfulWhenBlankElements.includes(node.nodeName)
const hasMeaningfulWhenBlank = (node: MiniNode) => node.nodeType === 1 && node.hasDescendant(meaningfulWhenBlankElements)

const markdownEscapes: [RegExp, string][] = [
  [/\\/g, '\\\\'], [/\*/g, '\\*'], [/^-/g, '\\-'], [/^\+ /g, '\\+ '], [/^(=+)/g, '\\$1'], [/^(#{1,6}) /g, '\\$1 '],
  [/`/g, '\\`'], [/^~~~/g, '\\~~~'], [/\[/g, '\\['], [/\]/g, '\\]'], [/^>/g, '\\>'], [/_/g, '\\_'], [/^(\d+)\. /g, '$1\\. '],
]
function escapeMarkdown(string: string): string {
  return markdownEscapes.reduce((acc, [re, rep]) => acc.replace(re, rep), string)
}

function cleanAttribute(attribute: string | null): string {
  return attribute ? attribute.replace(/(\n+\s*)+/g, '\n') : ''
}
function escapeLinkDestination(destination: string): string {
  const escaped = destination.replace(/([<>()])/g, '\\$1')
  return escaped.indexOf(' ') >= 0 ? '<' + escaped + '>' : escaped
}
function escapeLinkTitle(title: string): string {
  return title.replace(/"/g, '\\"')
}

interface Rule {
  filter: string | string[] | ((node: MiniNode) => boolean)
  replacement: (content: string, node: MiniNode) => string
}

const OPTIONS = { hr: '* * *', bulletListMarker: '*', fence: '```', emDelimiter: '_', strongDelimiter: '**', br: '  ' }

/** The website's table rules (MarkdownUtilityService.createTurndown). */
function tableCell(text: string): string {
  return text.replace(/\s+/g, ' ').split('|').join('\\|').trim()
}

const RULES: Rule[] = [
  // addRule() unshifts, so the website's table rules come first, in reverse order of adding.
  { filter: 'table', replacement: (content) => `\n\n${content.trim()}\n\n` },
  { filter: ['thead', 'tbody', 'tfoot'], replacement: (content) => content },
  {
    filter: 'tr',
    replacement: (content, node) => {
      const row = `|${content}\n`
      const table = node.closest('TABLE')
      const firstRow = table ? table.findDescendant(['TR']) : null
      if (firstRow !== node) return row
      const cells = node.countDescendants(['TH', 'TD'])
      return row + '|' + ' --- |'.repeat(cells) + '\n'
    },
  },
  { filter: ['th', 'td'], replacement: (content) => ` ${tableCell(content)} |` },
  // turndown's CommonMark rules
  { filter: 'p', replacement: (content) => '\n\n' + content + '\n\n' },
  { filter: 'br', replacement: () => OPTIONS.br + '\n' },
  {
    filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
    replacement: (content, node) => '\n\n' + repeat('#', Number(node.nodeName.charAt(1))) + ' ' + content + '\n\n',
  },
  {
    filter: 'blockquote',
    replacement: (content) => '\n\n' + trimNewlines(content).replace(/^/gm, '> ') + '\n\n',
  },
  {
    filter: ['ul', 'ol'],
    replacement: (content, node) => {
      const parent = node.parentNode!
      if (parent.nodeName === 'LI' && parent.lastElementChild === node) return '\n' + content
      return '\n\n' + content + '\n\n'
    },
  },
  {
    filter: 'li',
    replacement: (content, node) => {
      let prefix = OPTIONS.bulletListMarker + '   '
      const parent = node.parentNode!
      if (parent.nodeName === 'OL') {
        const start = parent.getAttribute('start')
        const index = parent.children.indexOf(node)
        prefix = (start ? Number(start) + index : index + 1) + '.  '
      }
      const isParagraph = /\n$/.test(content)
      content = trimNewlines(content) + (isParagraph ? '\n' : '')
      content = content.replace(/\n/gm, '\n' + ' '.repeat(prefix.length))
      return prefix + content + (node.nextSibling ? '\n' : '')
    },
  },
  {
    filter: (node) => node.nodeName === 'PRE' && !!node.firstChild && node.firstChild.nodeName === 'CODE',
    replacement: (_content, node) => {
      const codeEl = node.firstChild!
      const className = codeEl.getAttribute('class') || ''
      const language = (className.match(/language-(\S+)/) || [null, ''])[1]
      const code = codeEl.textContent
      const fenceChar = OPTIONS.fence.charAt(0)
      let fenceSize = 3
      const fenceInCodeRegex = new RegExp('^' + fenceChar + '{3,}', 'gm')
      let match: RegExpExecArray | null
      while ((match = fenceInCodeRegex.exec(code))) {
        if (match[0].length >= fenceSize) fenceSize = match[0].length + 1
      }
      const fence = repeat(fenceChar, fenceSize)
      return '\n\n' + fence + language + '\n' + code.replace(/\n$/, '') + '\n' + fence + '\n\n'
    },
  },
  { filter: 'hr', replacement: () => '\n\n' + OPTIONS.hr + '\n\n' },
  {
    filter: (node) => node.nodeName === 'A' && !!node.getAttribute('href'),
    replacement: (content, node) => {
      const href = escapeLinkDestination(node.getAttribute('href')!)
      const title = escapeLinkTitle(cleanAttribute(node.getAttribute('title')))
      const titlePart = title ? ' "' + title + '"' : ''
      return '[' + content + '](' + href + titlePart + ')'
    },
  },
  {
    filter: ['em', 'i'],
    replacement: (content) => (content.trim() ? OPTIONS.emDelimiter + content + OPTIONS.emDelimiter : ''),
  },
  {
    filter: ['strong', 'b'],
    replacement: (content) => (content.trim() ? OPTIONS.strongDelimiter + content + OPTIONS.strongDelimiter : ''),
  },
  {
    filter: (node) => {
      const hasSiblings = node.previousSibling || node.nextSibling
      const isCodeBlock = node.parentNode!.nodeName === 'PRE' && !hasSiblings
      return node.nodeName === 'CODE' && !isCodeBlock
    },
    replacement: (content) => {
      if (!content) return ''
      content = content.replace(/\r?\n|\r/g, ' ')
      const extraSpace = /^`|^ .*?[^ ].* $|`$/.test(content) ? ' ' : ''
      let delimiter = '`'
      const matches: string[] = content.match(/`+/gm) || []
      while (matches.indexOf(delimiter) !== -1) delimiter = delimiter + '`'
      return delimiter + extraSpace + content + extraSpace + delimiter
    },
  },
  {
    filter: 'img',
    replacement: (_content, node) => {
      const alt = escapeMarkdown(cleanAttribute(node.getAttribute('alt')))
      const src = escapeLinkDestination(node.getAttribute('src') || '')
      const title = cleanAttribute(node.getAttribute('title'))
      const titlePart = title ? ' "' + escapeLinkTitle(title) + '"' : ''
      return src ? '![' + alt + ']' + '(' + src + titlePart + ')' : ''
    },
  },
]

/** td.remove([...]) in the website's createTurndown(). */
const REMOVED = ['script', 'style', 'noscript', 'template', 'iframe', 'object', 'embed']

const blankRule: Rule = { filter: '', replacement: (_c, node) => (node.isBlock ? '\n\n' : '') }
const removeRule: Rule = { filter: REMOVED, replacement: () => '' }
const defaultRule: Rule = { filter: '', replacement: (content, node) => (node.isBlock ? '\n\n' + content + '\n\n' : content) }

function filterValue(rule: Rule, node: MiniNode): boolean {
  const f = rule.filter
  const name = node.nodeName.toLowerCase()
  if (typeof f === 'string') return f === name
  if (Array.isArray(f)) return f.includes(name)
  return f(node)
}

function ruleForNode(node: MiniNode): Rule {
  if (node.isBlank) return blankRule
  for (const r of RULES) if (filterValue(r, node)) return r
  if (filterValue(removeRule, node)) return removeRule
  return defaultRule
}

// collapseWhitespace (collapse-whitespace, MIT, Luc Thevenard)
function collapseWhitespace(element: MiniNode): void {
  const isPre = (node: MiniNode) => node.nodeName === 'PRE'
  if (!element.firstChild || isPre(element)) return
  let prevText: MiniNode | null = null
  let keepLeadingWs = false
  let prev: MiniNode | null = null
  let node: MiniNode = nextNode(prev, element, isPre)
  while (node !== element) {
    if (node.nodeType === 3 || node.nodeType === 4) {
      let text = node.data.replace(/[ \r\n\t]+/g, ' ')
      if ((!prevText || / $/.test(prevText.data)) && !keepLeadingWs && text[0] === ' ') text = text.substr(1)
      if (!text) {
        node = removeNode(node)
        continue
      }
      node.data = text
      prevText = node
    } else if (node.nodeType === 1) {
      if (isBlock(node) || node.nodeName === 'BR') {
        if (prevText) prevText.data = prevText.data.replace(/ $/, '')
        prevText = null
        keepLeadingWs = false
      } else if (isVoid(node) || isPre(node)) {
        prevText = null
        keepLeadingWs = true
      } else if (prevText) {
        keepLeadingWs = false
      }
    } else {
      node = removeNode(node)
      continue
    }
    const nx = nextNode(prev, node, isPre)
    prev = node
    node = nx
  }
  if (prevText) {
    const last: MiniNode = prevText
    last.data = last.data.replace(/ $/, '')
    if (!last.data) removeNode(last)
  }
}

function removeNode(node: MiniNode): MiniNode {
  const nx = (node.nextSibling || node.parentNode)!
  node.parentNode!.removeChild(node)
  return nx
}

function nextNode(prev: MiniNode | null, current: MiniNode, isPre: (n: MiniNode) => boolean): MiniNode {
  if ((prev && prev.parentNode === current) || isPre(current)) return (current.nextSibling || current.parentNode)!
  return (current.firstChild || current.nextSibling || current.parentNode)!
}

function prepareNode(node: MiniNode): MiniNode {
  node.isBlock = isBlock(node)
  node.isCode = node.nodeName === 'CODE' || !!node.parentNode?.isCode
  node.isBlank =
    !isVoid(node) && !isMeaningfulWhenBlank(node) && /^\s*$/i.test(node.textContent) && !hasVoid(node) && !hasMeaningfulWhenBlank(node)
  node.flankingWhitespace = flankingWhitespace(node)
  return node
}

function flankingWhitespace(node: MiniNode): { leading: string; trailing: string } {
  if (node.isBlock) return { leading: '', trailing: '' }
  const m = node.textContent.match(/^(([ \t\r\n]*)(\s*))(?:(?=\S)[\s\S]*\S)?((\s*?)([ \t\r\n]*))$/)!
  const edges = { leading: m[1], leadingAscii: m[2], leadingNonAscii: m[3], trailing: m[4], trailingNonAscii: m[5], trailingAscii: m[6] }
  if (edges.leadingAscii && isFlankedByWhitespace('left', node)) edges.leading = edges.leadingNonAscii
  if (edges.trailingAscii && isFlankedByWhitespace('right', node)) edges.trailing = edges.trailingNonAscii
  return { leading: edges.leading, trailing: edges.trailing }
}

function isFlankedByWhitespace(side: 'left' | 'right', node: MiniNode): boolean {
  const sibling = side === 'left' ? node.previousSibling : node.nextSibling
  const regExp = side === 'left' ? / $/ : /^ /
  if (!sibling) return false
  if (sibling.nodeType === 3) return regExp.test(sibling.nodeValue ?? '')
  if (sibling.nodeType === 1 && !isBlock(sibling)) return regExp.test(sibling.textContent)
  return false
}

function processNode(parentNode: MiniNode): string[] {
  const output: string[] = []
  for (const child of [...parentNode.childNodes]) {
    const node = prepareNode(child)
    let replacement = ''
    if (node.nodeType === 3) replacement = node.isCode ? node.data : escapeMarkdown(node.data)
    else if (node.nodeType === 1) replacement = replacementForNode(node)
    join(output, replacement)
  }
  return output
}

function replacementForNode(node: MiniNode): string {
  const rule = ruleForNode(node)
  let content = processNode(node).join('')
  const whitespace = node.flankingWhitespace
  if (whitespace.leading || whitespace.trailing) content = content.trim()
  return whitespace.leading + rule.replacement(content, node) + whitespace.trailing
}

function join(output: string[], replacement: string): void {
  const tail = output.pop() || ''
  const s1 = trimTrailingNewlines(tail)
  const s2 = trimLeadingNewlines(replacement)
  const nls = Math.max(tail.length - s1.length, replacement.length - s2.length)
  const separator = '\n\n'.substring(0, nls)
  if (s1) output.push(s1)
  if (separator) output.push(separator)
  if (s2) output.push(s2)
}

/** turndown(html) with the website's configuration. */
export function htmlToMarkdown(html: string): string {
  if (html === '') return ''
  const root = parseHtml(html)
  collapseWhitespace(root)
  const output = processNode(root)
  return output.join('').replace(/^[\t\r\n]+/, '').replace(/[\t\r\n\s]+$/, '')
}
