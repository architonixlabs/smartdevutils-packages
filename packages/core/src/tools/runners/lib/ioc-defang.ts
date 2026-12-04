// Ported from the website (SmartDevUtils.Client features/security-tools/ioc-defang.ts).
// Pure logic for the IOC defang / refang / extract / unwrap tool. Nothing here fetches, resolves or opens anything:
// URLs are parsed with the WHATWG URL parser (string work only) and every result is returned as plain text.
import { KNOWN_TLDS } from './ioc-tlds';

export type TldMode = 'strict' | 'loose';
export type DefangScope = 'iocs' | 'all';

export interface DefangOptions {
  /** 'iocs' changes only the URLs, emails, IPv4 addresses and domains found; 'all' changes every dot and @ inside a word. */
  scope?: DefangScope;
  /** Also write :// as [://]. */
  bracketScheme?: boolean;
  /** strict: a bare domain needs a TLD from the built-in list; loose: any 2–63 letter ending. */
  tld?: TldMode;
}

export interface RefangOptions {
  /** Also read "example dot com" as example.com (only when the last word is a known TLD). */
  spokenDots?: boolean;
}

// ---------------------------------------------------------------- patterns

const URL_RE = /\b(?:https?|ftp):\/\/[^\s<>"'`]+/gi;
// Label characters are Unicode letters, marks and digits, so an IDN or homograph domain (pаypal.com with a Cyrillic а)
// is found whole instead of from the middle of a word. Han, kana and Hangul are left out: those scripts are written
// without spaces, and treating them as label characters would glue the surrounding sentence onto an ASCII domain.
const CJK = '\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}';
const LC = `(?:(?![${CJK}])[\\p{L}\\p{M}\\p{N}])`;
const LETTER = `(?:(?![${CJK}])[\\p{L}\\p{M}])`;
const LABEL = `${LC}(?:(?:${LC}|-){0,61}${LC})?`;
const EMAIL_RE = new RegExp(
  `(?<!${LC}|[_.%+-])(?:${LC}|[._%+-])+@((?:${LABEL}\\.)+${LETTER}{2,63})(?!${LC}|[_-]|\\.${LC})`, 'gu');
const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4_RE = new RegExp(`(?<![\\w.])(?:${OCTET}\\.){3}${OCTET}(?!\\w|\\.\\d)`, 'g');
const DOMAIN_RE = new RegExp(
  `(?<!${LC}|[_.-])(?:${LABEL}\\.)+(?:xn--[a-z0-9-]{1,59}|${LETTER}{2,63})(?!${LC}|[_@-]|\\.(?:${LC}|-))`, 'giu');
const IPV6_CANDIDATE_RE = /(?<![\w:.])[0-9a-f:.]*:[0-9a-f:.]*(?![\w:])/gi;
const HEX_RE = /(?<![0-9a-z])[0-9a-f]{32,128}(?![0-9a-z])/gi;
const CVE_RE = /\bCVE-\d{4}-\d{4,7}\b/gi;

const HASH_KIND: Record<number, IocKind> = { 32: 'md5', 40: 'sha1', 64: 'sha256', 128: 'sha512' };

/** Strips sentence punctuation and unbalanced closing brackets from the end of a URL found in prose. */
const BRACKET_PAIRS: Record<string, string> = { ')': '(', ']': '[', '}': '{', '>': '<' };

export function trimUrl(url: string): string {
  // Bracket counts are taken once and decremented while trimming, so a long run of ) stays linear.
  const count: Record<string, number> = {};
  for (const ch of url) if (ch in BRACKET_PAIRS || '([{<'.includes(ch)) count[ch] = (count[ch] ?? 0) + 1;
  let end = url.length;
  while (end > 0) {
    const last = url[end - 1];
    if (/[.,;:!?'"]/.test(last)) { end--; continue; }
    const open = BRACKET_PAIRS[last];
    if (open && (count[last] ?? 0) > (count[open] ?? 0)) { count[last]--; end--; continue; }
    break;
  }
  return url.slice(0, end);
}

export function tldOf(domain: string): string {
  return domain.slice(domain.lastIndexOf('.') + 1).toLowerCase();
}

export function isKnownTld(tld: string): boolean {
  return KNOWN_TLDS.has(tld.toLowerCase());
}

function domainAllowed(domain: string, mode: TldMode): boolean {
  const tld = tldOf(domain);
  if (mode === 'loose') return /^[\p{L}\p{M}]{2,63}$|^xn--/u.test(tld);
  return KNOWN_TLDS.has(tld);
}

/** RFC 4291 text forms, including :: compression and a dotted IPv4 tail (::ffff:192.0.2.1). */
export function isIPv6(s: string): boolean {
  if (!/[0-9a-f]/i.test(s) || (s.match(/::/g) ?? []).length > 1) return false;
  const halves = s.split('::');
  const groups = (p: string) => (p === '' ? [] : p.split(':'));
  const all = [...groups(halves[0]), ...(halves.length === 2 ? groups(halves[1]) : [])];
  let count = 0;
  for (let i = 0; i < all.length; i++) {
    const g = all[i];
    if (i === all.length - 1 && g.includes('.')) {
      if (!new RegExp(`^(?:${OCTET}\\.){3}${OCTET}$`).test(g)) return false;
      count += 2;
    } else if (/^[0-9a-f]{1,4}$/i.test(g)) {
      count += 1;
    } else {
      return false;
    }
  }
  return halves.length === 2 ? count <= 7 : count === 8;
}

// ---------------------------------------------------------------- defang

const keepCase = (orig: string, lower: string) => (orig === orig.toUpperCase() ? lower.toUpperCase() : lower);

function defangScheme(text: string, bracketScheme: boolean): string {
  let out = text
    .replace(/\b(h)(tt)(ps?)(?=:\/\/)/gi, (_, h: string, tt: string, p: string) => h + keepCase(tt, 'xx') + p)
    .replace(/\b(f)(t)(p)(?=:\/\/)/gi, (_, f: string, t: string, p: string) => f + keepCase(t, 'x') + p);
  if (bracketScheme) out = out.replace(/(\b(?:hxxps?|fxp)):\/\//gi, '$1[://]');
  return out;
}

const dots = (s: string) => s.replace(/\./g, '[.]');

/** Defangs one value that is already known to be a URL, email, IPv4 address or domain. */
export function defangValue(value: string, bracketScheme = false): string {
  const scheme = /^((?:https?|ftp):\/\/)([^/?#]*)(.*)$/i.exec(value);
  if (scheme) {
    const authority = scheme[2].replace(/@/g, '[@]');
    return defangScheme(scheme[1], bracketScheme) + dots(authority) + scheme[3];
  }
  const at = value.lastIndexOf('@');
  if (at > 0) return value.slice(0, at) + '[@]' + dots(value.slice(at + 1));
  return dots(value);
}

interface Span { start: number; end: number; value: string }

/** Non-overlapping URL, email, IPv4 and domain spans, in text order; earlier kinds win an overlap. */
function defangSpans(text: string, tld: TldMode): Span[] {
  const spans: Span[] = [];
  // One byte per character marks text already claimed by a span, so each overlap check is O(span length).
  const covered = new Uint8Array(text.length);
  const add = (start: number, value: string) => {
    const end = start + value.length;
    if (!value) return;
    for (let i = start; i < end; i++) if (covered[i]) return;
    covered.fill(1, start, end);
    spans.push({ start, end, value });
  };
  for (const m of text.matchAll(URL_RE)) add(m.index!, trimUrl(m[0]));
  for (const m of text.matchAll(EMAIL_RE)) if (domainAllowed(m[1], tld)) add(m.index!, m[0]);
  for (const m of text.matchAll(IPV4_RE)) add(m.index!, m[0]);
  for (const m of text.matchAll(DOMAIN_RE)) if (domainAllowed(m[0], tld)) add(m.index!, m[0]);
  return spans.sort((a, b) => a.start - b.start);
}

export function defang(text: string, opts: DefangOptions = {}): string {
  const bracket = !!opts.bracketScheme;
  if (opts.scope === 'all') {
    return defangScheme(text, bracket)
      .replace(/(?<=\S)\.(?=[A-Za-z0-9])/g, '[.]')
      .replace(/(?<=\S)@(?=\S)/g, '[@]');
  }
  let out = '';
  let pos = 0;
  for (const s of defangSpans(text, opts.tld ?? 'strict')) {
    out += text.slice(pos, s.start) + defangValue(s.value, bracket);
    pos = s.end;
  }
  return out + text.slice(pos);
}

// ---------------------------------------------------------------- refang

const OPEN = '[\\[\\(\\{]';
const CLOSE = '[\\]\\)\\}]';

export function refang(text: string, opts: RefangOptions = {}): string {
  let out = text
    .replace(new RegExp(`${OPEN}:\\/\\/${CLOSE}`, 'g'), '://')
    .replace(new RegExp(`${OPEN}:${CLOSE}`, 'g'), ':')
    .replace(/\b(h)(xx|\*\*)(ps?)(?=:)/gi, (_, h: string, x: string, p: string) => h + (x === 'XX' ? 'TT' : 'tt') + p)
    .replace(/\b(f)(x)(p)(?=:\/\/)/gi, (_, f: string, x: string, p: string) => f + (x === 'X' ? 'T' : 't') + p)
    // Spaces inside the brackets are bounded. Spaces around a marker are only taken for square brackets ("evil [.] com"),
    // which are a deliberate defang; "(at)" and "(dot)" in prose such as "meet me (at) noon" keep their spaces.
    .replace(new RegExp(`[ \\t]{0,3}\\[[ \\t]{0,3}(?:\\.|dot)[ \\t]{0,3}\\][ \\t]{0,3}|[\\(\\{][ \\t]{0,3}(?:\\.|dot)[ \\t]{0,3}[\\)\\}]`, 'gi'), '.')
    .replace(new RegExp(`[ \\t]{0,3}\\[[ \\t]{0,3}(?:@|at)[ \\t]{0,3}\\][ \\t]{0,3}|[\\(\\{][ \\t]{0,3}(?:@|at)[ \\t]{0,3}[\\)\\}]`, 'gi'), '@');
  if (opts.spokenDots !== false) {
    out = out.replace(/\b[a-z0-9-]+(?:\s+dot\s+[a-z0-9-]+)+\b/gi, m => {
      const parts = m.split(/\s+dot\s+/i);
      return isKnownTld(parts[parts.length - 1]) ? parts.join('.') : m;
    });
  }
  return out;
}

// ---------------------------------------------------------------- extract

export type IocKind = 'url' | 'domain' | 'ipv4' | 'ipv6' | 'email' | 'md5' | 'sha1' | 'sha256' | 'sha512' | 'cve';

export const IOC_KINDS: { kind: IocKind; label: string; one: string; key: string }[] = [
  { kind: 'url', label: 'URLs', one: 'URL', key: 'urls' },
  { kind: 'domain', label: 'Domains', one: 'Domain', key: 'domains' },
  { kind: 'ipv4', label: 'IPv4 addresses', one: 'IPv4 address', key: 'ipv4' },
  { kind: 'ipv6', label: 'IPv6 addresses', one: 'IPv6 address', key: 'ipv6' },
  { kind: 'email', label: 'Email addresses', one: 'Email address', key: 'emails' },
  { kind: 'md5', label: 'MD5 hashes', one: 'MD5 hash', key: 'md5' },
  { kind: 'sha1', label: 'SHA-1 hashes', one: 'SHA-1 hash', key: 'sha1' },
  { kind: 'sha256', label: 'SHA-256 hashes', one: 'SHA-256 hash', key: 'sha256' },
  { kind: 'sha512', label: 'SHA-512 hashes', one: 'SHA-512 hash', key: 'sha512' },
  { kind: 'cve', label: 'CVE IDs', one: 'CVE ID', key: 'cves' },
];

export type IocGroups = Record<IocKind, string[]>;

export interface ExtractOptions {
  tld?: TldMode;
  /** Also read "example dot com" while refanging. Off by default: in prose it turns "the dot com era" into the.com. */
  spokenDots?: boolean;
}

/** Refangs, then lists unique IOCs by kind in the order they first appear. */
export function extractIocs(text: string, opts: ExtractOptions = {}): IocGroups {
  const tld = opts.tld ?? 'strict';
  const src = refang(text, { spokenDots: !!opts.spokenDots });
  const groups = Object.fromEntries(IOC_KINDS.map(k => [k.kind, [] as string[]])) as unknown as IocGroups;
  const seen = new Set<string>();
  const add = (kind: IocKind, value: string) => {
    const key = `${kind}:${kind === 'url' ? value : value.toLowerCase()}`;
    if (!value || seen.has(key)) return;
    seen.add(key);
    groups[kind].push(value);
  };
  for (const m of src.matchAll(URL_RE)) add('url', trimUrl(m[0]));
  for (const m of src.matchAll(DOMAIN_RE)) if (domainAllowed(m[0], tld)) add('domain', m[0].toLowerCase());
  for (const m of src.matchAll(IPV4_RE)) add('ipv4', m[0]);
  for (const m of src.matchAll(IPV6_CANDIDATE_RE)) {
    const v = m[0].replace(/\.+$/, '');
    if (isIPv6(v)) add('ipv6', v.toLowerCase());
  }
  for (const m of src.matchAll(EMAIL_RE)) if (domainAllowed(m[1], tld)) add('email', m[0]);
  for (const m of src.matchAll(HEX_RE)) {
    const kind = HASH_KIND[m[0].length];
    if (kind) add(kind, m[0].toLowerCase());
  }
  for (const m of src.matchAll(CVE_RE)) add('cve', m[0].toUpperCase());
  return groups;
}

export function iocTotal(groups: IocGroups): number {
  return IOC_KINDS.reduce((n, k) => n + groups[k.kind].length, 0);
}

const DEFANGABLE: ReadonlySet<IocKind> = new Set<IocKind>(['url', 'domain', 'ipv4', 'email']);

export function displayValue(kind: IocKind, value: string, defanged: boolean): string {
  return defanged && DEFANGABLE.has(kind) ? defangValue(value) : value;
}

export type ExtractFormat = 'list' | 'csv' | 'json';

function csvCell(v: string): string {
  // A leading = + - @ would run as a formula in a spreadsheet; the quote mark keeps it as text.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function formatIocs(groups: IocGroups, format: ExtractFormat, defanged = false): string {
  const present = IOC_KINDS.filter(k => groups[k.kind].length);
  const shown = (kind: IocKind) => groups[kind].map(v => displayValue(kind, v, defanged));
  if (format === 'json') {
    return JSON.stringify(Object.fromEntries(IOC_KINDS.map(k => [k.key, shown(k.kind)])), null, 2);
  }
  if (format === 'csv') {
    const rows = present.flatMap(k => shown(k.kind).map(v => `${k.kind},${csvCell(v)}`));
    return ['type,value', ...rows].join('\n');
  }
  return present.map(k => `${k.label} (${groups[k.kind].length})\n${shown(k.kind).join('\n')}`).join('\n\n');
}

// ---------------------------------------------------------------- unwrap

export const MAX_UNWRAP_LEVELS = 5;

export interface UnwrapStep { wrapper: string; url: string }
export interface UnwrapResult {
  original: string;
  final: string;
  steps: UnwrapStep[];
  /** Set when a wrapper was recognised but could not be decoded, or the level limit was reached. */
  note?: string;
}

type Once = { wrapper: string; url: string } | { wrapper: string; note: string } | null;

const RUN_VALUES = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function base64UrlToText(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, ch => ch.charCodeAt(0)));
}

/** Proofpoint URL Defense v3: __URL__;BASE64! where * and **X tokens in URL stand for characters stored in BASE64. */
export function decodeProofpointV3(wrapped: string): string | null {
  const m = /\/v3\/__(.+?)__;([^!]*)!/.exec(wrapped);
  if (!m) return null;
  // The published decoder percent-decodes the URL part (unquote) before filling the tokens.
  let url = m[1];
  try { url = decodeURIComponent(url); } catch { /* malformed escapes: keep the text as it is */ }
  let chars: string[];
  try { chars = Array.from(base64UrlToText(m[2])); } catch { return null; }
  let marker = 0;
  let ok = true;
  const out = url.replace(/\*(\*.)?/g, (_tok, run?: string) => {
    const len = run ? RUN_VALUES.indexOf(run[1]) + 2 : 1;
    if ((run && len < 2) || marker + len > chars.length) { ok = false; return ''; }
    const s = chars.slice(marker, marker + len).join('');
    marker += len;
    return s;
  });
  return ok ? out : null;
}

const isUrl = (s: string | null | undefined): s is string => !!s && /^(?:https?|ftp):\/\//i.test(s.trim());

const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/**
 * Query parameters as [name, value] pairs, percent-decoded without the form-encoding step that turns '+' into a space
 * (URLSearchParams does that), so a target such as https://e.com/a+b keeps its '+'.
 */
export function rawQueryParams(search: string): [string, string][] {
  const q = search.startsWith('?') ? search.slice(1) : search;
  if (!q) return [];
  return q.split('&').filter(Boolean).map(part => {
    const eq = part.indexOf('=');
    return eq < 0 ? [safeDecode(part), ''] : [safeDecode(part.slice(0, eq)), safeDecode(part.slice(eq + 1))];
  });
}

function unwrapOnce(raw: string): Once {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.toLowerCase();
  const path = u.pathname;
  const params = rawQueryParams(u.search);
  const param = (...names: string[]) => names.map(n => params.find(([k]) => k === n)?.[1]).find(v => v !== undefined) ?? null;
  const result = (wrapper: string, next: string | null): Once =>
    isUrl(next) ? { wrapper, url: next.trim() } : { wrapper, note: `${wrapper}: no target URL found in the link.` };

  if (host.endsWith('.safelinks.protection.outlook.com')) return result('Microsoft Defender SafeLinks', param('url'));
  if (host === 'urldefense.proofpoint.com' || host === 'urldefense.com') {
    if (path.startsWith('/v1/')) return result('Proofpoint URL Defense v1', param('u'));
    if (path.startsWith('/v2/')) {
      const v = param('u');
      let next: string | null = null;
      try { next = v === null ? null : decodeURIComponent(v.replace(/-/g, '%').replace(/_/g, '/')); } catch { next = null; }
      return result('Proofpoint URL Defense v2', next);
    }
    if (path.startsWith('/v3/')) return result('Proofpoint URL Defense v3', decodeProofpointV3(raw));
    return null;
  }
  if (/^(?:www\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(host) && path === '/url') return result('Google redirect', param('q', 'url'));
  if ((host === 'l.facebook.com' || host === 'lm.facebook.com') && path === '/l.php') return result('Facebook link shim', param('u'));
  if (host === 'mimecast.com' || host.endsWith('.mimecast.com')) {
    const target = params.map(([, v]) => v).find(v => isUrl(v));
    return target
      ? { wrapper: 'Mimecast', url: target.trim() }
      : { wrapper: 'Mimecast', note: 'Mimecast: the target is stored on Mimecast’s servers, so it cannot be decoded offline.' };
  }
  return null;
}

/** Unwraps nested security-gateway and redirect wrappers, at most MAX_UNWRAP_LEVELS deep. */
export function unwrapUrl(url: string): UnwrapResult {
  const original = url;
  let current = url.replace(/&amp;/g, '&');
  const steps: UnwrapStep[] = [];
  for (let level = 0; level <= MAX_UNWRAP_LEVELS; level++) {
    const once = unwrapOnce(current);
    if (!once) return { original, final: current, steps };
    if ('note' in once) return { original, final: current, steps, note: once.note };
    if (level === MAX_UNWRAP_LEVELS) {
      return { original, final: current, steps, note: `Stopped after ${MAX_UNWRAP_LEVELS} levels; the link is still wrapped.` };
    }
    steps.push({ wrapper: once.wrapper, url: once.url });
    current = once.url;
  }
  return { original, final: current, steps };
}

/** Refangs the text (spoken "dot" only when asked), then unwraps every URL in it (unique, in order). */
export function unwrapAll(text: string, opts: RefangOptions = {}): UnwrapResult[] {
  const seen = new Set<string>();
  const out: UnwrapResult[] = [];
  for (const m of refang(text, { spokenDots: !!opts.spokenDots }).matchAll(URL_RE)) {
    const url = trimUrl(m[0]);
    if (seen.has(url)) continue;
    seen.add(url);
    out.push(unwrapUrl(url));
  }
  return out;
}
