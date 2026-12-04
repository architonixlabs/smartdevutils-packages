// Port of the website's multi-layer-decoder.ts: detects and peels one encoding layer at a time
// (URL, Base64/base64url, hex, gzip/zlib, JWT, HTML entities, quoted JSON) until nothing changes,
// then pretty-prints JSON. Decompression and HTML-entity decoding are injectable; the defaults
// match the website's GzipCompressorService.decompress (DecompressionStream, Node 18+ and current
// browsers) and EncodingService.htmlDecode (see html-text-decode.ts).
import { decodeHtmlText } from './html-text-decode'

export const MAX_LAYERS = 10

export type LayerKind = 'url' | 'base64' | 'base64url' | 'hex' | 'gzip' | 'zlib' | 'jwt' | 'html' | 'json-string' | 'json'

export interface Layer {
  kind: LayerKind
  label: string
  /** The value after this layer was removed. */
  value: string
  note?: string
}

export interface DecompressResult {
  success: boolean
  output: string
  error?: string | null
}

export interface DecoderDeps {
  /** Base64 in, UTF-8 text out. */
  decompress?: (base64: string, format: 'gzip' | 'deflate') => Promise<DecompressResult>
  /** HTML entities in, text out. */
  htmlDecode?: (text: string) => { success: boolean; output: string }
}

export interface DecodeOptions {
  /** Stop after this many layers (1 for "one layer" mode). */
  maxLayers?: number
}

export type StopReason = 'stable' | 'max-layers' | 'binary' | 'error' | 'empty'

export interface DecodeResult {
  layers: Layer[]
  output: string
  stop: StopReason
  notes: string[]
}

// ── Decompression (the website's GzipCompressorService.decompress) ──────────

/** Zip-bomb guard: decompression stops once the output passes this size. */
export const MAX_DECOMPRESSED_BYTES = 20 * 1024 * 1024

type CompressionKind = 'gzip' | 'deflate' | 'deflate-raw'

const FORMAT_LABEL: Record<CompressionKind, string> = {
  gzip: 'gzip',
  deflate: 'deflate (zlib)',
  'deflate-raw': 'raw deflate',
}

class OutputTooLargeError extends Error {}

interface TransformLike {
  readable: ReadableStream<Uint8Array>
  writable: WritableStream<Uint8Array>
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

function formatHint(bytes: Uint8Array, chosen: CompressionKind): string {
  const gzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b
  // zlib header: CM = 8 in the low nibble and (CMF * 256 + FLG) divisible by 31.
  const zlib = bytes.length >= 2 && (bytes[0] & 0x0f) === 8 && ((bytes[0] << 8) | bytes[1]) % 31 === 0
  if (gzip && chosen !== 'gzip') return ' The data starts with the gzip signature (1f 8b): try the gzip format.'
  if (!gzip && zlib && chosen !== 'deflate') return ' The data starts with a zlib header: try the deflate format.'
  if (!gzip && !zlib && chosen !== 'deflate-raw') return ' It has no gzip or zlib header: if it is headerless deflate, try deflate-raw.'
  return ''
}

/** Feeds `input` through a decompression stream and collects the output, stopping once it exceeds `cap` bytes. */
async function pump(transform: TransformLike, input: Uint8Array, cap: number): Promise<Uint8Array> {
  const writer = transform.writable.getWriter()
  const reader = transform.readable.getReader()
  // Not awaited before reading: the stream applies backpressure, so writing and reading have to run together.
  const written = writer.write(input).then(() => writer.close())
  written.catch(() => undefined)

  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.length
      if (total > cap) throw new OutputTooLargeError()
      chunks.push(value)
    }
    await written
  } catch (e) {
    reader.cancel().catch(() => undefined)
    writer.abort().catch(() => undefined)
    throw e
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.length
  }
  return out
}

function decodeBase64Input(input: string): { bytes: Uint8Array } | { error: string } {
  const compact = input.replace(/\s+/g, '')
  const bad = /[^A-Za-z0-9+/_=-]/.exec(compact)
  if (bad) return { error: `Invalid Base64: unexpected character "${bad[0]}" at position ${input.indexOf(bad[0]) + 1}.` }
  const body = compact.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/')
  if (body.includes('=')) return { error: 'Invalid Base64: "=" padding is only allowed at the end.' }
  if (body.length % 4 === 1) return { error: 'Invalid Base64: the input looks truncated (its length cannot be 1 past a multiple of 4).' }
  try {
    const bin = atob(body + '='.repeat((4 - (body.length % 4)) % 4))
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return { bytes }
  } catch {
    return { error: 'Invalid Base64 input.' }
  }
}

/** Decodes Base64 (standard or URL-safe), decompresses it and returns the result as UTF-8 text. */
export async function decompressBase64(
  base64: string,
  format: CompressionKind = 'gzip',
  maxBytes = MAX_DECOMPRESSED_BYTES,
): Promise<DecompressResult> {
  const fail = (error: string): DecompressResult => ({ success: false, output: '', error })
  if (!base64.trim()) return { success: true, output: '' }
  const Ctor = (globalThis as unknown as { DecompressionStream?: new (format: string) => TransformLike }).DecompressionStream
  if (typeof Ctor !== 'function') {
    return fail('This browser does not support DecompressionStream. Use a current version of Chrome, Edge, Firefox or Safari.')
  }
  const decoded = decodeBase64Input(base64)
  if ('error' in decoded) return fail(decoded.error)
  const compressed = decoded.bytes

  let stream: TransformLike
  try {
    stream = new Ctor(format)
  } catch {
    return fail(`This browser cannot read ${FORMAT_LABEL[format]} streams.`)
  }
  let original: Uint8Array
  try {
    original = await pump(stream, compressed, maxBytes)
  } catch (e) {
    if (e instanceof OutputTooLargeError) {
      return fail(`Stopped: the decompressed data is larger than ${formatBytes(maxBytes)}. Refusing to expand it further (possible zip bomb).`)
    }
    return fail(
      `Could not decompress: the data is not a valid ${FORMAT_LABEL[format]} stream, or it is corrupt or truncated.${formatHint(compressed, format)}`,
    )
  }

  try {
    return { success: true, output: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(original) }
  } catch {
    return fail(`Decompressed ${formatBytes(original.length)}, but the result is binary data, not UTF-8 text, so it cannot be shown here.`)
  }
}

// ── JWT (the website's jwt-inspector decodeJwtParts) ───────────────────────

type JsonObject = Record<string, unknown>

function stripTokenPrefix(raw: string): string {
  let s = raw.trim()
  s = s.replace(/^["'`]+|["'`,;]+$/g, '').trim()
  s = s.replace(/^["'`]?authorization["'`]?\s*[:=]\s*["'`]?/i, '')
  s = s.replace(/^bearer\s+/i, '')
  s = s.replace(/^["'`]+|["'`]+$/g, '')
  return s.replace(/\s+/g, '')
}

function decodeSegment(segment: string): string {
  if (!/^[A-Za-z0-9_-]*$/.test(segment)) throw new Error('segment contains characters outside base64url')
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
}

function parseObject(segment: string, part: 'header' | 'payload'): JsonObject {
  let value: unknown
  try {
    value = JSON.parse(decodeSegment(segment))
  } catch (e) {
    throw new Error(`The ${part} is not base64url-encoded JSON (${e instanceof Error ? e.message : String(e)}).`)
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`The ${part} must be a JSON object.`)
  return value as JsonObject
}

function decodeJwtParts(raw: string): { ok: true; header: JsonObject; payload: JsonObject } | { ok: false } {
  const parts = stripTokenPrefix(raw).split('.')
  if (parts.length !== 3) return { ok: false }
  try {
    return { ok: true, header: parseObject(parts[0], 'header'), payload: parseObject(parts[1], 'payload') }
  } catch {
    return { ok: false }
  }
}

// ── Byte helpers ────────────────────────────────────────────────────────────

const BINARY_SIGNATURES: [string, number[]][] = [
  ['PNG image', [0x89, 0x50, 0x4e, 0x47]],
  ['JPEG image', [0xff, 0xd8, 0xff]],
  ['GIF image', [0x47, 0x49, 0x46, 0x38]],
  ['PDF document', [0x25, 0x50, 0x44, 0x46]],
  ['ZIP archive', [0x50, 0x4b, 0x03, 0x04]],
  ['WebAssembly module', [0x00, 0x61, 0x73, 0x6d]],
]

function startsWith(bytes: Uint8Array, sig: number[]): boolean {
  return bytes.length >= sig.length && sig.every((b, i) => bytes[i] === b)
}

export function isGzip(bytes: Uint8Array): boolean {
  return startsWith(bytes, [0x1f, 0x8b])
}

/** zlib header: CM = 8 (deflate), CINFO ≤ 7 and CMF·256 + FLG divisible by 31. */
export function isZlib(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && (bytes[0] & 0x0f) === 8 && bytes[0] >> 4 <= 7 && ((bytes[0] << 8) | bytes[1]) % 31 === 0
}

function binaryKind(bytes: Uint8Array): string | null {
  for (const [name, sig] of BINARY_SIGNATURES) if (startsWith(bytes, sig)) return name
  return null
}

/** Strict UTF-8 that is readable text: no control characters other than tab, CR and LF. */
export function bytesToText(bytes: Uint8Array): string | null {
  if (!bytes.length) return null
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)
  } catch {
    return null
  }
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFD]/.test(text) ? null : text
}

function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

// ── Candidate checks ────────────────────────────────────────────────────────

interface Base64Candidate {
  kind: 'base64' | 'base64url'
  bytes: Uint8Array
  padded: string
}

/** Base64 or base64url, with or without padding and line breaks. */
export function parseBase64(value: string): Base64Candidate | null {
  const compact = value.replace(/\s+/g, '')
  if (compact.length < 4 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact)) return null
  const urlSafe = /[-_]/.test(compact)
  if (urlSafe && /[+/]/.test(compact)) return null
  const body = compact.replace(/=+$/, '')
  if (body.length % 4 === 1) return null
  const std = body.replace(/-/g, '+').replace(/_/g, '/')
  const padded = std + '='.repeat((4 - (std.length % 4)) % 4)
  const bytes = base64ToBytes(padded)
  return bytes && bytes.length ? { kind: urlSafe ? 'base64url' : 'base64', bytes, padded } : null
}

/** Hex pairs, optionally separated by spaces, colons or dashes, with an optional 0x prefix. */
export function parseHex(value: string): Uint8Array | null {
  const compact = value.trim().replace(/^0x/i, '').replace(/[\s:-]/g, '')
  if (compact.length < 4 || compact.length % 2 || !/^[0-9a-fA-F]+$/.test(compact)) return null
  const out = new Uint8Array(compact.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(compact.slice(i * 2, i * 2 + 2), 16)
  return out
}

function parseJsonContainer(value: string): unknown {
  const t = value.trim()
  if (!/^[[{]/.test(t)) return undefined
  try {
    const v = JSON.parse(t)
    return typeof v === 'object' && v !== null ? v : undefined
  } catch {
    return undefined
  }
}

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }

/** Numeric entities and the common named ones (the fallback when no htmlDecode is given). */
export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#\d{1,7}|#x[0-9a-fA-F]{1,6}|[a-zA-Z]{2,8});/g, (m, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? m
  })
}

const HTML_ENTITY = /&(#\d{1,7}|#x[0-9a-fA-F]{1,6}|[a-zA-Z]{2,8});/
const PERCENT = /%[0-9a-fA-F]{2}/
const JWT = /^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/

function decodePercent(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    // A stray "%" or a lone byte: decode the runs of escapes that are valid UTF-8 and keep the rest.
    const out = value.replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => {
      try {
        return decodeURIComponent(run)
      } catch {
        return run
      }
    })
    return out === value ? null : out
  }
}

// ── The peeling loop ────────────────────────────────────────────────────────

type Step = { layer: Layer } | { stop: StopReason; note: string } | null

async function peelOne(value: string, deps: DecoderDeps): Promise<Step> {
  const trimmed = value.trim()

  // JSON object/array: the end of the line, pretty-printed.
  const json = parseJsonContainer(trimmed)
  if (json !== undefined) {
    const pretty = JSON.stringify(json, null, 2)
    return pretty === value ? null : { layer: { kind: 'json', label: 'JSON (pretty-printed)', value: pretty } }
  }

  // A JSON string literal: "{\"a\":1}" → {"a":1}
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const s = JSON.parse(trimmed)
      if (typeof s === 'string') return { layer: { kind: 'json-string', label: 'Quoted JSON string', value: s } }
    } catch {
      /* not a JSON string */
    }
  }

  const compact = trimmed.replace(/^bearer\s+/i, '')
  if (JWT.test(compact)) {
    const r = decodeJwtParts(compact)
    if (r.ok) {
      const decoded = JSON.stringify({ header: r.header, payload: r.payload }, null, 2)
      return {
        layer: {
          kind: 'jwt',
          label: 'JWT (header and payload)',
          value: decoded,
          note: 'The signature was not checked. Use the JWT Decoder to verify it.',
        },
      }
    }
  }

  if (PERCENT.test(trimmed)) {
    const out = decodePercent(trimmed)
    if (out !== null && out !== trimmed) return { layer: { kind: 'url', label: 'URL percent-encoding', value: out } }
  }

  if (HTML_ENTITY.test(trimmed)) {
    const decoded = deps.htmlDecode?.(trimmed)
    const out = decoded?.success ? decoded.output : decodeHtmlEntities(trimmed)
    if (out !== trimmed) return { layer: { kind: 'html', label: 'HTML entities', value: out } }
  }

  // Hex before Base64: "48656c6c6f" is valid in both alphabets, but only hex gives text.
  const hex = parseHex(trimmed)
  if (hex) {
    const step = await fromBytes(hex, 'hex', 'Hex', deps)
    if (step) return step
  }

  const b64 = parseBase64(trimmed)
  if (b64) {
    const label = b64.kind === 'base64url' ? 'Base64url' : 'Base64'
    const step = await fromBytes(b64.bytes, b64.kind, label, deps)
    if (step) return step
  }

  return null
}

/** Turns decoded bytes into the next layer, or rejects them when they are not text. */
async function fromBytes(bytes: Uint8Array, kind: 'hex' | 'base64' | 'base64url', label: string, deps: DecoderDeps): Promise<Step> {
  const compressed = isGzip(bytes) ? 'gzip' : isZlib(bytes) ? 'deflate' : null
  if (compressed) {
    if (!deps.decompress) return { stop: 'error', note: `${label} decodes to ${compressed} data, but decompression is not available here.` }
    const r = await deps.decompress(bytesToBase64(bytes), compressed)
    if (r.success) {
      return {
        layer: {
          kind: compressed === 'gzip' ? 'gzip' : 'zlib',
          label: `${label} → ${compressed === 'gzip' ? 'gzip' : 'zlib (deflate)'}`,
          value: r.output,
        },
      }
    }
    // zlib's 2-byte header is easy to hit by chance: only report a failure for gzip's signature.
    if (compressed === 'gzip') return { stop: 'error', note: r.error ?? `${label} decodes to gzip data that could not be decompressed.` }
  }
  const text = bytesToText(bytes)
  if (text !== null) return { layer: { kind, label, value: text } }
  const binary = binaryKind(bytes)
  if (binary) return { stop: 'binary', note: `${label} decodes to a ${binary} (${bytes.length} bytes), not text. Stopped here.` }
  return null
}

/** The website's adapter dependencies: DecompressionStream-based gzip/zlib and textarea-equivalent HTML decoding. */
export const DEFAULT_DECODER_DEPS: DecoderDeps = {
  decompress: (b64, format) => decompressBase64(b64, format),
  htmlDecode: (text) => ({ success: true, output: decodeHtmlText(text) }),
}

/**
 * Peels layers until nothing changes, a value repeats, or `maxLayers` is reached.
 * The output is the last value; every intermediate value is in `layers`.
 */
export async function decodeLayers(input: string, opts: DecodeOptions = {}, deps: DecoderDeps = {}): Promise<DecodeResult> {
  const maxLayers = Math.max(1, Math.min(opts.maxLayers ?? MAX_LAYERS, MAX_LAYERS))
  const layers: Layer[] = []
  const notes: string[] = []
  if (!input.trim()) return { layers, output: '', stop: 'empty', notes }

  let current = input
  const seen = new Set<string>([input.trim()])
  let stop: StopReason = 'stable'

  for (;;) {
    if (layers.length >= maxLayers) {
      const more = await peelOne(current, deps)
      if (more && 'layer' in more) {
        stop = 'max-layers'
        notes.push(
          maxLayers === 1
            ? `There is another layer (${more.layer.label}). Use the result as input to peel it.`
            : `Stopped after ${maxLayers} layers; there may be more.`,
        )
      }
      break
    }
    const step = await peelOne(current, deps)
    if (!step) break
    if ('stop' in step) {
      stop = step.stop
      notes.push(step.note)
      break
    }
    const key = step.layer.value.trim()
    if (seen.has(key)) break
    seen.add(key)
    layers.push(step.layer)
    if (step.layer.note) notes.push(step.layer.note)
    current = step.layer.value
    if (step.layer.kind === 'json' || step.layer.kind === 'jwt') break
  }

  if (!layers.length && stop === 'stable') notes.push('No encoding layer was detected. The input is shown unchanged.')
  return { layers, output: layers.length ? current : input, stop, notes }
}
