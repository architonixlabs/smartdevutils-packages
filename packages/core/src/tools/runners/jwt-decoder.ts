// Mirrors the website's workflow adapter for jwt-decoder: DataUtilityService.decodeJwtPayload() ("payload")
// and DataUtilityService.decodeJwt() ("full"). Decode only: the signature is never verified.
import { defineRunner } from '../define'
import { spec } from '../specs/jwt-decoder'

const PARTS_ERROR = 'Invalid JWT: must have exactly 3 parts separated by dots (header.payload.signature).'

/** base64url to UTF-8 text (claims are UTF-8 JSON; atob alone gives Latin-1 mojibake). */
function decodeBase64Url(str: string): string {
  const base64 = str.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  const bin = atob(padded)
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
}

/** Just the payload as pretty JSON, so it can be piped into JSON tools. */
export function decodeJwtPayload(token: string): { output: string; error?: string } {
  const parts = token.trim().split('.')
  if (parts.length !== 3) return { output: '', error: PARTS_ERROR }
  try {
    return { output: JSON.stringify(JSON.parse(decodeBase64Url(parts[1])), null, 2) }
  } catch (e) {
    return { output: '', error: `Failed to decode JWT payload: ${e instanceof Error ? e.message : String(e)}` }
  }
}

/**
 * Header, payload, claims summary and signature, as the website prints them.
 * `nowSeconds` (Unix seconds) decides the EXPIRED / Not yet valid markers; the runner passes the current time.
 */
export function decodeJwtReport(
  token: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): { output: string; error?: string } {
  const parts = token.trim().split('.')
  if (parts.length !== 3) return { output: '', error: PARTS_ERROR }
  try {
    const header = JSON.parse(decodeBase64Url(parts[0]))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const payload = JSON.parse(decodeBase64Url(parts[1])) as any
    const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
    const expired = isTime(payload.exp) && payload.exp < nowSeconds
    const notYetValid = isTime(payload.nbf) && payload.nbf > nowSeconds

    const lines = [
      '── HEADER ──────────────────────────────────────',
      JSON.stringify(header, null, 2),
      '',
      '── PAYLOAD ─────────────────────────────────────',
      JSON.stringify(payload, null, 2),
      '',
      '── CLAIMS ──────────────────────────────────────',
    ]
    if (payload.iss) lines.push(`Issuer (iss):      ${payload.iss}`)
    if (payload.sub) lines.push(`Subject (sub):     ${payload.sub}`)
    if (payload.aud) lines.push(`Audience (aud):    ${Array.isArray(payload.aud) ? payload.aud.join(', ') : payload.aud}`)
    if (isTime(payload.iat)) lines.push(`Issued at (iat):   ${new Date(payload.iat * 1000).toUTCString()}`)
    if (isTime(payload.nbf)) {
      lines.push(`Not before (nbf):  ${new Date(payload.nbf * 1000).toUTCString()}${notYetValid ? '  Not yet valid!' : ''}`)
    }
    if (isTime(payload.exp)) {
      lines.push(`Expires (exp):     ${new Date(payload.exp * 1000).toUTCString()}${expired ? '  EXPIRED!' : '  Valid'}`)
    }
    lines.push(
      '',
      '── SIGNATURE ───────────────────────────────────',
      `${parts[2]}`,
      '(Signature is NOT verified — this is decode-only)',
    )
    return { output: lines.join('\n') }
  } catch (e) {
    return { output: '', error: `Failed to decode JWT: ${e instanceof Error ? e.message : String(e)}` }
  }
}

export const runner = defineRunner(spec, (input, { mode }) => {
  const token = input.trim().replace(/^Bearer\s+/i, '')
  return mode === 'full' ? decodeJwtReport(token) : decodeJwtPayload(token)
})

export default runner
