// DOM-free stand-in for the website's EncodingService.htmlDecode(), which sets a <textarea>'s
// innerHTML and reads its value. A textarea's content is RCDATA: tags stay literal text, character
// references are decoded with the HTML5 rules (named references, legacy ones without ";", numeric
// references with the windows-1252 fix-ups), CR/CRLF become LF and NUL becomes U+FFFD.
// he.decode implements the same character-reference rules for text content.
import he from 'he'

export function decodeHtmlText(text: string): string {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/\u0000/g, '\uFFFD')
  return he.decode(normalized, { isAttributeValue: false })
}
