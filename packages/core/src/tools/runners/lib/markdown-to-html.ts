/**
 * Markdown to HTML as the website renders it (marked.parse with default options). The website uses marked 18 and
 * this package marked 12. The renderer overrides below reproduce marked 18's output where the two differ for
 * ordinary Markdown: blank lines after a raw HTML block are dropped, and link / image URLs are HTML-escaped
 * (`&` becomes `&amp;`).
 */
import { Marked, type Tokens } from 'marked'

/** marked 18's trimTrailingBlankLines(): blank lines after an HTML block go when there is more than one newline. */
function trimTrailingBlankLines(text: string): string {
  const lines = text.split('\n')
  let last = lines.length - 1
  while (last >= 0 && /^[ \t]*$/.test(lines[last])) last--
  return lines.length - last <= 2 ? text : lines.slice(0, last + 1).join('\n')
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
/** marked 18's escape(html, encode). */
function escapeHtml(html: string, encode: boolean): string {
  const re = encode ? /[&<>"']/g : /[<>"']|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/g
  return html.replace(re, (ch) => ESCAPES[ch])
}

function cleanUrl(href: string): string | null {
  try {
    return encodeURI(href).replace(/%25/g, '%')
  } catch {
    return null
  }
}

// Autolinks (<https://...> and bare URLs) carry their final, already escaped href behind this marker.
const READY = '\u0000ready:'

const md = new Marked({
  walkTokens(token) {
    if (token.type !== 'link') return
    const link = token as Tokens.Link
    if (link.raw.startsWith('[')) return
    // marked 18: href = escape(cleanUrl(rawHref), true). marked 12 escaped <autolink> hrefs before cleanUrl.
    let raw = link.raw.startsWith('<') && link.raw.endsWith('>') ? link.raw.slice(1, -1) : link.raw
    if (link.href.startsWith('mailto:') && !raw.startsWith('mailto:')) raw = 'mailto:' + raw
    else if (link.href.startsWith('http://') && raw.startsWith('www.')) raw = 'http://' + raw
    const clean = cleanUrl(raw)
    if (clean !== null) link.href = READY + escapeHtml(clean, true)
  },
  renderer: {
    html(html: string, block?: boolean) {
      return block ? trimTrailingBlankLines(html) : html
    },
    link(href: string, title: string | null | undefined, text: string) {
      let url: string | null
      if (href.startsWith(READY)) url = href.slice(READY.length)
      else {
        const clean = cleanUrl(href)
        url = clean === null ? null : escapeHtml(clean, false)
      }
      if (url === null) return text
      return '<a href="' + url + '"' + (title ? ' title="' + title + '"' : '') + '>' + text + '</a>'
    },
    image(href: string, title: string | null, text: string) {
      const clean = cleanUrl(href)
      if (clean === null) return text
      return `<img src="${escapeHtml(clean, false)}" alt="${text}"` + (title ? ` title="${title}"` : '') + '>'
    },
  },
})

export function markdownToHtml(markdown: string): string {
  return md.parse(markdown, { async: false }) as string
}
