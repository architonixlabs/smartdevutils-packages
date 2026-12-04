// Mirrors the website's HtmlEncoderDecoderComponent.process() and EncodingService htmlEncode/htmlDecode.
// The "reference" mode is a table on the website; headless it lists the matching entities as text.
import { defineRunner, opt } from '../define'
import { spec } from '../specs/html-encoder-decoder'
import { decodeHtmlText } from './lib/html-text-decode'

export type EntityStyle = 'named' | 'decimal' | 'hex'
export type EncodeScope = 'unsafe' | 'all' | 'unicode'

export interface HtmlEntityInfo {
  symbol: string
  name: string
  decimal: string
  hex: string
  description: string
}

/** Encodes characters as HTML entities, exactly like the website. */
export function htmlEncode(text: string, style: EntityStyle = 'decimal', scope: EncodeScope = 'all', attributeSafe = false): string {
  const namedMap: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  const unsafeSet = new Set(['&', '<', '>', '"', "'"])

  const encodeChar = (ch: string): string => {
    // codePointAt keeps astral characters (emoji) as one entity.
    const code = ch.codePointAt(0) ?? 0
    const isUnsafe = unsafeSet.has(ch)
    const isHighUnicode = code > 127

    if (scope === 'unsafe' && !isUnsafe) return ch
    if (scope === 'all' && code < 128 && !isUnsafe && !(attributeSafe && ch === '"')) return ch
    if (scope === 'unicode' && !isHighUnicode && !isUnsafe) return ch

    if (attributeSafe && ch === '"') {
      if (style === 'named') return '&quot;'
      if (style === 'hex') return '&#x22;'
      return '&#34;'
    }
    if (style === 'named' && namedMap[ch]) return namedMap[ch]
    if (style === 'hex') return '&#x' + code.toString(16).toUpperCase() + ';'
    return '&#' + code + ';'
  }

  return text.replace(/[\s\S]/gu, encodeChar)
}

/** Decodes HTML entities the way a browser decodes a textarea's content. */
export const htmlDecode = decodeHtmlText

const E = (symbol: string, name: string, decimal: string, hex: string, description: string): HtmlEntityInfo => ({
  symbol, name, decimal, hex, description,
})

/** The website's entity reference table. */
export const HTML_ENTITY_REFERENCE: readonly HtmlEntityInfo[] = [
  E('&', '&amp;', '&#38;', '&#x26;', 'Ampersand'),
  E('<', '&lt;', '&#60;', '&#x3C;', 'Less-than sign'),
  E('>', '&gt;', '&#62;', '&#x3E;', 'Greater-than sign'),
  E('"', '&quot;', '&#34;', '&#x22;', 'Quotation mark'),
  E("'", '&apos;', '&#39;', '&#x27;', 'Apostrophe'),
  E(' ', '&nbsp;', '&#160;', '&#xA0;', 'Non-breaking space'),
  E('©', '&copy;', '&#169;', '&#xA9;', 'Copyright sign'),
  E('®', '&reg;', '&#174;', '&#xAE;', 'Registered sign'),
  E('™', '&trade;', '&#8482;', '&#x2122;', 'Trade mark sign'),
  E('€', '&euro;', '&#8364;', '&#x20AC;', 'Euro sign'),
  E('£', '&pound;', '&#163;', '&#xA3;', 'Pound sign'),
  E('¥', '&yen;', '&#165;', '&#xA5;', 'Yen sign'),
  E('¢', '&cent;', '&#162;', '&#xA2;', 'Cent sign'),
  E('§', '&sect;', '&#167;', '&#xA7;', 'Section sign'),
  E('¶', '&para;', '&#182;', '&#xB6;', 'Pilcrow (paragraph)'),
  E('•', '&bull;', '&#8226;', '&#x2022;', 'Bullet'),
  E('…', '&hellip;', '&#8230;', '&#x2026;', 'Horizontal ellipsis'),
  E('–', '&ndash;', '&#8211;', '&#x2013;', 'En dash'),
  E('—', '&mdash;', '&#8212;', '&#x2014;', 'Em dash'),
  E('←', '&larr;', '&#8592;', '&#x2190;', 'Leftwards arrow'),
  E('→', '&rarr;', '&#8594;', '&#x2192;', 'Rightwards arrow'),
  E('↑', '&uarr;', '&#8593;', '&#x2191;', 'Upwards arrow'),
  E('↓', '&darr;', '&#8595;', '&#x2193;', 'Downwards arrow'),
  E('↔', '&harr;', '&#8596;', '&#x2194;', 'Left right arrow'),
  E('∞', '&infin;', '&#8734;', '&#x221E;', 'Infinity'),
  E('±', '&plusmn;', '&#177;', '&#xB1;', 'Plus-minus sign'),
  E('×', '&times;', '&#215;', '&#xD7;', 'Multiplication sign'),
  E('÷', '&divide;', '&#247;', '&#xF7;', 'Division sign'),
  E('≠', '&ne;', '&#8800;', '&#x2260;', 'Not equal to'),
  E('≤', '&le;', '&#8804;', '&#x2264;', 'Less-than or equal to'),
  E('≥', '&ge;', '&#8805;', '&#x2265;', 'Greater-than or equal to'),
  E('½', '&frac12;', '&#189;', '&#xBD;', 'Vulgar fraction one half'),
  E('¼', '&frac14;', '&#188;', '&#xBC;', 'Vulgar fraction one quarter'),
  E('¾', '&frac34;', '&#190;', '&#xBE;', 'Vulgar fraction three quarters'),
  E('°', '&deg;', '&#176;', '&#xB0;', 'Degree sign'),
  E('α', '&alpha;', '&#945;', '&#x3B1;', 'Greek small letter alpha'),
  E('β', '&beta;', '&#946;', '&#x3B2;', 'Greek small letter beta'),
  E('γ', '&gamma;', '&#947;', '&#x3B3;', 'Greek small letter gamma'),
  E('π', '&pi;', '&#960;', '&#x3C0;', 'Greek small letter pi'),
  E('Ω', '&Omega;', '&#937;', '&#x3A9;', 'Greek capital letter omega'),
  E('★', '&starf;', '&#9733;', '&#x2605;', 'Black star'),
  E('☆', '&star;', '&#9734;', '&#x2606;', 'White star'),
  E('♠', '&spades;', '&#9824;', '&#x2660;', 'Black spade suit'),
  E('♣', '&clubs;', '&#9827;', '&#x2663;', 'Black club suit'),
  E('♥', '&hearts;', '&#9829;', '&#x2665;', 'Black heart suit'),
  E('♦', '&diams;', '&#9830;', '&#x2666;', 'Black diamond suit'),
  E('✓', '&check;', '&#10003;', '&#x2713;', 'Check mark'),
  E('✗', '&#10007;', '&#10007;', '&#x2717;', 'Ballot X'),
  E('⚠', '&#9888;', '&#9888;', '&#x26A0;', 'Warning sign'),
]

/** The website's entity search: symbol, name or description contains the query (case-insensitive). */
export function searchHtmlEntities(query: string): HtmlEntityInfo[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...HTML_ENTITY_REFERENCE]
  return HTML_ENTITY_REFERENCE.filter(
    (e) => e.symbol.toLowerCase().includes(q) || e.name.toLowerCase().includes(q) || e.description.toLowerCase().includes(q),
  )
}

export const runner = defineRunner(spec, (input, { mode, options }) => {
  if (mode === 'reference') {
    const entities = searchHtmlEntities(input)
    const rows = entities.map((e) => [e.symbol, e.name, e.decimal, e.hex, e.description].join('\t'))
    const output = entities.length ? ['Symbol\tNamed Entity\tDecimal\tHex\tDescription', ...rows].join('\n') : ''
    return { output, meta: { entities, count: entities.length } }
  }
  if (!input.trim()) return { output: '' }
  if (mode === 'decode') return { output: htmlDecode(input) }
  const style = opt.oneOf<EntityStyle>(options.entityStyle, ['named', 'decimal', 'hex'], 'named')
  const scope = opt.oneOf<EncodeScope>(options.scope, ['unsafe', 'all', 'unicode'], 'unsafe')
  try {
    return { output: htmlEncode(input, style, scope, opt.bool(options.attributeSafe)) }
  } catch (e) {
    return { output: '', error: 'HTML encode failed: ' + (e instanceof Error ? e.message : String(e)) }
  }
})

export default runner
