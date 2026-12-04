// Mirrors the website's TextExtractorService.extract() and the workflow builder's adapter (unique and sort options;
// custom regex is not available outside the tool page).
import { defineRunner, opt } from '../define'
import { spec } from '../specs/text-extractor'

export type ExtractKind =
  | 'emails' | 'urls' | 'ipv4' | 'ipv6' | 'domains' | 'phones' | 'tags' | 'numbers' | 'uuids' | 'dates' | 'colors'

export interface ExtractOptions {
  unique: boolean
  sort: boolean
  /** One line per distinct item, followed by a tab and how often it occurs. */
  count: boolean
}

export const EXTRACT_KINDS: readonly ExtractKind[] = ['emails', 'urls', 'ipv4', 'ipv6', 'domains', 'phones', 'tags', 'numbers', 'uuids', 'dates', 'colors']

const DEFAULTS: ExtractOptions = { unique: false, sort: false, count: false }

/*
 * Every pattern below must run in linear time on any input. Rules that keep them that way:
 *  - a lookbehind stops the engine from retrying inside a long run of the same character class;
 *  - no quantifier contains another unbounded quantifier over an overlapping character class;
 *  - anything that needs counting or validation (octet ranges, IPv6 shape, phone length) is done in code afterwards.
 */
const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,24}/g
const URL_RE = /(?<![\w.])(?:(?:https?|ftp):\/\/|www\.)[^\s<>"'`]+/gi
const IPV4 = /(?<!\d|\d\.)\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(?!\d|\.\d)/g
const IPV6_CANDIDATE = /(?<![\w:.])[0-9A-Fa-f:.]{2,}/g
const DOMAIN = /(?<![\w.-])(?:[A-Za-z0-9-]{1,63}\.)+[A-Za-z]{2,24}(?![\w-])/g
const PHONE = /(?<![\w+.-])(?:\+\d{1,3}[ .-]?)?(?:\(\d{1,4}\)[ .-]?)?\d{2,5}(?:[ .-]?\d{2,5}){0,5}(?!\w)/g
const TAG = /(?<![\p{L}\p{N}_@#&/])[#@][\p{L}\p{N}_]+/gu
const NUMBER = /(?<![\w.])-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?!\.?\d)/g
const UUID = /(?<![0-9A-Fa-f])[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}(?![0-9A-Fa-f])/g
const DATE = /(?<!\d)\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?(?!\d)/g
const COLOR = /(?<![\w&])#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{3,4})(?!\w)/g

/** Last labels that are file extensions, not top-level domains: "index.html" is not a domain. */
const FILE_EXTENSIONS = new Set([
  'html', 'htm', 'js', 'ts', 'tsx', 'jsx', 'json', 'css', 'scss', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'txt', 'pdf',
  'xml', 'yml', 'yaml', 'csv', 'log', 'exe', 'dll', 'php', 'java', 'cpp', 'cfg', 'conf', 'ini', 'lock', 'bak', 'tmp',
  'sql', 'toml', 'woff', 'mp3', 'mp4', 'docx', 'xlsx', 'length', 'prototype',
])

const octetsOk = (ip: string) => ip.split('.').every((o) => Number(o) <= 255)

export function isIPv6(text: string): boolean {
  let s = text
  if (s.includes('.')) {
    const cut = s.lastIndexOf(':')
    const v4 = s.slice(cut + 1)
    if (cut === -1 || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(v4) || !octetsOk(v4)) return false
    s = `${s.slice(0, cut + 1)}0:0`
  }
  const halves = s.split('::')
  if (halves.length > 2) return false
  const groups = (part: string) => (part === '' ? [] : part.split(':'))
  const left = groups(halves[0])
  const right = halves.length === 2 ? groups(halves[1]) : []
  if (![...left, ...right].every((g) => /^[0-9A-Fa-f]{1,4}$/.test(g))) return false
  return halves.length === 2 ? left.length + right.length <= 7 : left.length === 8
}

const all = (s: string, re: RegExp): string[] => s.match(re) ?? []

function findIpv6(s: string): string[] {
  const out: string[] = []
  const re = new RegExp(IPV6_CANDIDATE.source, IPV6_CANDIDATE.flags)
  let m: RegExpExecArray | null
  while ((m = re.exec(s)) !== null) {
    let text = m[0]
    const after = s[m.index + text.length] ?? ''
    if (/\w/.test(after)) continue // part of a longer word such as "dead:beefy"
    text = text.replace(/\.+$/, '') // sentence full stop
    if (text.length > 2 && text.includes(':') && text.length <= 45 && isIPv6(text)) out.push(text)
  }
  return out
}

/** Drops sentence punctuation and an unmatched closing bracket from the end: "(see https://x.org/a)." */
function trimUrl(url: string): string {
  let u = url
  for (;;) {
    const last = u[u.length - 1]
    if (/[.,;:!?]/.test(last)) {
      u = u.slice(0, -1)
      continue
    }
    const open = last === ')' ? '(' : last === ']' ? '[' : last === '}' ? '{' : ''
    if (open && u.split(open).length < u.split(last).length) {
      u = u.slice(0, -1)
      continue
    }
    return u
  }
}

function isPhone(p: string): boolean {
  const digits = p.replace(/\D/g, '').length
  if (digits < 7 || digits > 15) return false
  if (/^\d{4}-\d{2}-\d{2}/.test(p)) return false // ISO date
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(p)) return false // IPv4
  if (/^\d+\.\d+$/.test(p)) return false // decimal number
  if (/^\d+$/.test(p)) return digits === 10 || digits === 11 // bare digit run: only national-number lengths
  return true
}

const finders: Record<ExtractKind, (s: string) => string[]> = {
  emails: (s) =>
    all(s, EMAIL).filter((e) => {
      const at = e.lastIndexOf('@')
      const local = e.slice(0, at)
      return (
        !local.includes('..') &&
        !local.startsWith('.') &&
        !local.endsWith('.') &&
        !e.slice(at + 1).split('.').some((l) => l.startsWith('-') || l.endsWith('-'))
      )
    }),
  urls: (s) => all(s, URL_RE).map(trimUrl).filter((u) => !/^(?:[a-z]+:\/\/|www\.)$/i.test(u)),
  ipv4: (s) => all(s, IPV4).filter(octetsOk),
  ipv6: findIpv6,
  domains: (s) =>
    all(s, DOMAIN).filter((d) => {
      const labels = d.split('.')
      return (
        !labels.some((l) => l.startsWith('-') || l.endsWith('-')) &&
        !FILE_EXTENSIONS.has(labels[labels.length - 1].toLowerCase())
      )
    }),
  phones: (s) => all(s, PHONE).filter(isPhone),
  tags: (s) => all(s, TAG).filter((t) => /\p{L}/u.test(t)),
  numbers: (s) => all(s, NUMBER),
  uuids: (s) => all(s, UUID),
  dates: (s) =>
    all(s, DATE).filter((d) => {
      const y = Number(d.slice(0, 4)),
        m = Number(d.slice(5, 7)),
        day = Number(d.slice(8, 10))
      return day <= new Date(Date.UTC(y, m, 0)).getUTCDate()
    }),
  colors: (s) => all(s, COLOR),
}

let collator: Intl.Collator | undefined
function compare(a: string, b: string): number {
  collator ??= new Intl.Collator('en', { numeric: true })
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)
}

export interface ExtractResult {
  output: string
  total: number
  unique: number
}

function finish(items: string[], o: ExtractOptions, caseless: boolean, numeric = false): ExtractResult {
  const order = numeric ? (a: string, b: string) => Number(a) - Number(b) || compare(a, b) : compare
  const counts = new Map<string, { text: string; n: number }>()
  for (const item of items) {
    const key = caseless ? item.toLowerCase() : item
    const hit = counts.get(key)
    if (hit) hit.n++
    else counts.set(key, { text: item, n: 1 })
  }
  let lines: string[]
  if (o.count) {
    const rows = [...counts.values()]
    if (o.sort) rows.sort((a, b) => b.n - a.n || order(a.text, b.text))
    lines = rows.map((r) => `${r.text}\t${r.n}`)
  } else {
    lines = o.unique ? [...counts.values()].map((r) => r.text) : items.slice()
    if (o.sort) lines.sort(order)
  }
  return { output: lines.join('\n'), total: items.length, unique: counts.size }
}

/** Built-in extractors. Synchronous and linear in the input length. Throws for an unknown kind. */
export function extractText(input: string, kind: ExtractKind, options: Partial<ExtractOptions> = {}): ExtractResult {
  if (!input) return { output: '', total: 0, unique: 0 }
  const find = finders[kind]
  if (!find) throw new Error(`Unknown extractor "${String(kind)}".`)
  const caseless = kind === 'emails' || kind === 'domains' || kind === 'uuids' || kind === 'colors' || kind === 'ipv6'
  return finish(find(input), { ...DEFAULTS, ...options }, caseless, kind === 'numbers')
}

export const runner = defineRunner(spec, (input, { mode, options }) => {
  if (mode === 'custom') return { output: '', error: 'Custom patterns are not available in workflows yet.' }
  const r = extractText(input, mode as ExtractKind, { unique: opt.bool(options.unique), sort: opt.bool(options.sort) })
  return { output: r.output, meta: { total: r.total, unique: r.unique } }
})

export default runner
