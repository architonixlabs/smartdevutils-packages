/**
 * Timestamp formats: read a moment written in any common machine format (Unix s/ms/µs/ns, Excel serial, .NET ticks,
 * Windows FILETIME / LDAP, WebKit / Chrome, Apple Cocoa, or the time inside a Snowflake, ULID, UUID v1/v6/v7,
 * MongoDB ObjectId or KSUID) and write it in all of them. Used by the Timestamp Format Converter; the plain Unix-time
 * tool is epoch-converter. Pure functions; BigInt keeps 17-19 digit values exact.
 */

export type TimestampFormat =
  | 'unix-s' | 'unix-ms' | 'unix-us' | 'unix-ns'
  | 'excel' | 'dotnet-ticks' | 'filetime' | 'webkit' | 'cocoa'
  | 'snowflake-twitter' | 'snowflake-discord'
  | 'ulid' | 'uuid' | 'objectid' | 'ksuid' | 'date-string';

export const READ_AS_OPTIONS: readonly { id: TimestampFormat | 'auto'; label: string }[] = [
  { id: 'auto', label: 'Detect automatically' },
  { id: 'unix-s', label: 'Unix seconds' },
  { id: 'unix-ms', label: 'Unix milliseconds' },
  { id: 'unix-us', label: 'Unix microseconds' },
  { id: 'unix-ns', label: 'Unix nanoseconds' },
  { id: 'excel', label: 'Excel / Google Sheets serial' },
  { id: 'dotnet-ticks', label: '.NET ticks' },
  { id: 'filetime', label: 'Windows FILETIME / LDAP' },
  { id: 'webkit', label: 'WebKit / Chrome time' },
  { id: 'cocoa', label: 'Apple Cocoa / Core Data' },
  { id: 'snowflake-twitter', label: 'Snowflake ID (X / Twitter)' },
  { id: 'snowflake-discord', label: 'Snowflake ID (Discord)' },
  { id: 'ulid', label: 'ULID' },
  { id: 'uuid', label: 'UUID v1 / v6 / v7' },
  { id: 'objectid', label: 'MongoDB ObjectId' },
  { id: 'ksuid', label: 'KSUID' },
  { id: 'date-string', label: 'Date text (ISO 8601, RFC 2822...)' },
];

const LABEL: Record<TimestampFormat, string> = Object.fromEntries(
  READ_AS_OPTIONS.filter(o => o.id !== 'auto').map(o => [o.id, o.label]),
) as Record<TimestampFormat, string>;

// Offsets, in each format's own unit, from that format's epoch to 1970-01-01T00:00:00Z.
const DOTNET_UNIX_TICKS = 621355968000000000n;   // 100 ns since 0001-01-01
const FILETIME_UNIX = 116444736000000000n;       // 100 ns since 1601-01-01
const WEBKIT_UNIX_US = 11644473600000000n;       // µs since 1601-01-01
const UUID_V1_UNIX = 122192928000000000n;        // 100 ns since 1582-10-15
const COCOA_UNIX_S = 978307200;                  // s since 2001-01-01
const EXCEL_UNIX_DAYS = 25569;                   // days from 1899-12-30 to 1970-01-01
const KSUID_EPOCH_S = 1400000000;
const TWITTER_EPOCH_MS = 1288834974657n;
const DISCORD_EPOCH_MS = 1420070400000n;

/** A moment as Unix nanoseconds, so µs/ns inputs keep their precision. */
export interface Moment { ns: bigint; }

export interface Reading { format: TimestampFormat; moment: Moment; }

export interface FormatResult {
  readAs: TimestampFormat;
  moment: Moment;
  /** Other formats the same input could be, when their date is plausible (1970-2100). */
  alternatives: Reading[];
}

const NS_PER_MS = 1_000_000n;
const MIN_PLAUSIBLE = Date.UTC(1970, 0, 1);
const MAX_PLAUSIBLE = Date.UTC(2100, 0, 1);
const MAX_DATE_MS = 8.64e15; // JS Date range

function fromMs(ms: number | bigint): Moment {
  if (typeof ms === 'bigint') return { ns: ms * NS_PER_MS };
  const whole = Math.floor(ms);
  return { ns: BigInt(whole) * NS_PER_MS + BigInt(Math.round((ms - whole) * 1e6)) };
}

export function momentToMs(m: Moment): number {
  // Floor division for negative values.
  const q = m.ns / NS_PER_MS;
  const r = m.ns % NS_PER_MS;
  return Number(r < 0n ? q - 1n : q);
}

function floorDiv(a: bigint, b: bigint): bigint {
  const q = a / b;
  return (a % b !== 0n && (a < 0n) !== (b < 0n)) ? q - 1n : q;
}

const INT = /^[+-]?\d+$/;
const DEC = /^[+-]?(\d+\.\d*|\.\d+|\d+)$/;
const ULID_RE = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i;
const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const OBJECTID_RE = /^[0-9a-f]{24}$/i;
const KSUID_RE = /^[0-9A-Za-z]{27}$/;
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** Read `text` as `format`. Throws an Error with a plain message when it doesn't fit. */
export function readAs(text: string, format: TimestampFormat, now: () => number = Date.now): Moment {
  const t = text.trim();
  const needInt = () => { if (!INT.test(t)) throw new Error(`${LABEL[format]} must be a whole number.`); return BigInt(t); };
  switch (format) {
    case 'unix-s': {
      if (!DEC.test(t)) throw new Error('Unix seconds must be a number.');
      if (INT.test(t)) return { ns: BigInt(t) * 1_000_000_000n };
      return fromMs(Number(t) * 1000);
    }
    case 'unix-ms': {
      if (!DEC.test(t)) throw new Error('Unix milliseconds must be a number.');
      return INT.test(t) ? { ns: BigInt(t) * NS_PER_MS } : fromMs(Number(t));
    }
    case 'unix-us': return { ns: needInt() * 1000n };
    case 'unix-ns': return { ns: needInt() };
    case 'excel': {
      if (!DEC.test(t)) throw new Error('An Excel serial must be a number, such as 45809.5.');
      const days = Number(t);
      return fromMs((days - EXCEL_UNIX_DAYS) * 86_400_000);
    }
    case 'dotnet-ticks': return { ns: (needInt() - DOTNET_UNIX_TICKS) * 100n };
    case 'filetime': return { ns: (needInt() - FILETIME_UNIX) * 100n };
    case 'webkit': return { ns: (needInt() - WEBKIT_UNIX_US) * 1000n };
    case 'cocoa': {
      if (!DEC.test(t)) throw new Error('Apple Cocoa time must be a number of seconds.');
      return fromMs((Number(t) + COCOA_UNIX_S) * 1000);
    }
    case 'snowflake-twitter':
    case 'snowflake-discord': {
      const id = needInt();
      if (id < 0n) throw new Error('A Snowflake ID cannot be negative.');
      return fromMs((id >> 22n) + (format === 'snowflake-twitter' ? TWITTER_EPOCH_MS : DISCORD_EPOCH_MS));
    }
    case 'ulid': {
      if (!ULID_RE.test(t)) throw new Error('A ULID is 26 Crockford Base32 characters, such as 01ARZ3NDEKTSV4RRFFQ69G5FAV.');
      let ms = 0n;
      for (const c of t.slice(0, 10).toUpperCase()) ms = ms * 32n + BigInt(CROCKFORD.indexOf(c));
      return fromMs(ms);
    }
    case 'uuid': return readUuid(t);
    case 'objectid': {
      if (!OBJECTID_RE.test(t)) throw new Error('A MongoDB ObjectId is 24 hex characters.');
      return { ns: BigInt(Number.parseInt(t.slice(0, 8), 16)) * 1_000_000_000n };
    }
    case 'ksuid': {
      if (!KSUID_RE.test(t)) throw new Error('A KSUID is 27 Base62 characters.');
      let n = 0n;
      for (const c of t) n = n * 62n + BigInt(BASE62.indexOf(c));
      const secs = Number(n >> 128n) + KSUID_EPOCH_S;
      return { ns: BigInt(secs) * 1_000_000_000n };
    }
    case 'date-string': {
      if (/^now$/i.test(t)) return fromMs(now());
      const ms = Date.parse(t);
      if (Number.isNaN(ms)) throw new Error(`"${t}" is not a date this tool can read. Try ISO 8601 (2026-05-21T12:00:00Z) or RFC 2822 (Thu, 21 May 2026 12:00:00 GMT).`);
      return fromMs(ms);
    }
  }
}

function readUuid(t: string): Moment {
  if (!UUID_RE.test(t)) throw new Error('A UUID is 32 hex digits, usually as 8-4-4-4-12.');
  const hex = t.replace(/-/g, '').toLowerCase();
  const version = Number.parseInt(hex[12], 16);
  if (version === 7) return fromMs(BigInt('0x' + hex.slice(0, 12)));
  if (version === 1) {
    const ts = (BigInt('0x' + hex.slice(13, 16)) << 48n) | (BigInt('0x' + hex.slice(8, 12)) << 32n) | BigInt('0x' + hex.slice(0, 8));
    return { ns: (ts - UUID_V1_UNIX) * 100n };
  }
  if (version === 6) {
    const ts = (BigInt('0x' + hex.slice(0, 12)) << 12n) | BigInt('0x' + hex.slice(13, 16));
    return { ns: (ts - UUID_V1_UNIX) * 100n };
  }
  throw new Error(`This is a version ${version} UUID. Only versions 1, 6 and 7 contain a time.`);
}

/** The format an unlabelled value most likely is. */
export function detectFormat(text: string): TimestampFormat {
  const t = text.trim();
  if (INT.test(t)) {
    const a = BigInt(t) < 0n ? -BigInt(t) : BigInt(t);
    if (a < 100_000_000_000n) return 'unix-s';               // up to year 5138
    if (a < 100_000_000_000_000n) return 'unix-ms';
    if (a < 10_000_000_000_000_000n) return 'unix-us';       // up to year 2286
    if (a < 100_000_000_000_000_000n) return 'webkit';       // µs since 1601
    if (a < 300_000_000_000_000_000n) return 'filetime';     // 100 ns since 1601
    if (a < 1_000_000_000_000_000_000n) return 'dotnet-ticks';
    return 'unix-ns';
  }
  if (DEC.test(t)) return Math.abs(Number(t)) < 100_000 ? 'excel' : 'unix-s';
  if (UUID_RE.test(t) && t.includes('-')) return 'uuid';
  if (ULID_RE.test(t)) return 'ulid';
  if (OBJECTID_RE.test(t)) return 'objectid';
  if (UUID_RE.test(t)) return 'uuid';
  if (KSUID_RE.test(t) && /[a-z]/.test(t) && /[A-Z]/.test(t)) return 'ksuid';
  return 'date-string';
}

const NUMERIC_FORMATS: TimestampFormat[] = [
  'unix-s', 'unix-ms', 'unix-us', 'unix-ns', 'excel', 'dotnet-ticks', 'filetime', 'webkit', 'cocoa',
  'snowflake-twitter', 'snowflake-discord',
];

function plausible(m: Moment): boolean {
  const ms = momentToMs(m);
  return ms >= MIN_PLAUSIBLE && ms < MAX_PLAUSIBLE;
}

/** Read the input as `format` (or detect it) and list other plausible readings of a number. */
export function readTimestamp(text: string, format: TimestampFormat | 'auto' = 'auto', now: () => number = Date.now): FormatResult {
  const t = text.trim();
  if (!t) throw new Error('Enter a timestamp, an ID or a date.');
  const chosen = format === 'auto' ? detectFormat(t) : format;
  const moment = readAs(t, chosen, now);
  if (Math.abs(momentToMs(moment)) > MAX_DATE_MS) throw new Error(`Read as ${LABEL[chosen]}, this is outside the dates a computer clock can show.`);
  const alternatives: Reading[] = [];
  if (DEC.test(t)) {
    for (const f of NUMERIC_FORMATS) {
      if (f === chosen) continue;
      // Short numbers decode to a Snowflake's epoch day; only real IDs (15+ digits) are worth suggesting.
      if (f.startsWith('snowflake') && t.replace(/^[+-]/, '').length < 15) continue;
      try {
        const m = readAs(t, f, now);
        if (plausible(m)) alternatives.push({ format: f, moment: m });
      } catch { /* not this format */ }
    }
  }
  return { readAs: chosen, moment, alternatives };
}

function trimZeros(s: string): string { return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s; }

/** Every machine format for a moment. */
export function allFormats(m: Moment): { label: string; value: string }[] {
  const ms = momentToMs(m);
  const d = new Date(ms);
  const subMsNs = m.ns - BigInt(ms) * NS_PER_MS; // 0..999999
  const isoFrac = subMsNs === 0n ? '' : String(subMsNs).padStart(6, '0').replace(/0+$/, '');
  const iso = d.toISOString().replace('Z', `${isoFrac}Z`);
  const ticks100 = floorDiv(m.ns, 100n);
  const rows: { label: string; value: string }[] = [
    { label: 'ISO 8601 (UTC)', value: iso },
    { label: 'RFC 2822 / HTTP date', value: d.toUTCString() },
    { label: 'Unix seconds', value: String(floorDiv(m.ns, 1_000_000_000n)) },
    { label: 'Unix milliseconds', value: String(floorDiv(m.ns, NS_PER_MS)) },
    { label: 'Unix microseconds', value: String(floorDiv(m.ns, 1000n)) },
    { label: 'Unix nanoseconds', value: String(m.ns) },
    { label: 'Excel / Sheets serial (UTC)', value: trimZeros((ms / 86_400_000 + EXCEL_UNIX_DAYS).toFixed(8)) },
    { label: '.NET ticks', value: String(ticks100 + DOTNET_UNIX_TICKS) },
    { label: 'Windows FILETIME / LDAP', value: String(ticks100 + FILETIME_UNIX) },
    { label: 'WebKit / Chrome time', value: String(floorDiv(m.ns, 1000n) + WEBKIT_UNIX_US) },
    { label: 'Apple Cocoa / Core Data', value: trimZeros((ms / 1000 - COCOA_UNIX_S).toFixed(3)) },
  ];
  return rows;
}

/** "3 days ago" / "in 2 hours". */
export function relativeTime(ms: number, nowMs: number): string {
  const diff = ms - nowMs;
  const abs = Math.abs(diff) / 1000;
  const units: [number, string][] = [[31_557_600, 'year'], [2_629_800, 'month'], [86_400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']];
  for (const [secs, name] of units) {
    if (abs >= secs) {
      const n = Math.floor(abs / secs);
      const s = `${n} ${name}${n === 1 ? '' : 's'}`;
      return diff < 0 ? `${s} ago` : `in ${s}`;
    }
  }
  return 'now';
}

/** The text the tool shows: what the input was read as, every format, local time, and other readings. */
export function formatReport(text: string, format: TimestampFormat | 'auto' = 'auto', opts: { now?: () => number; timeZone?: string } = {}): string {
  const now = opts.now ?? Date.now;
  const r = readTimestamp(text, format, now);
  const ms = momentToMs(r.moment);
  const rows = allFormats(r.moment);
  const tz = opts.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  let local = '';
  try {
    local = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, dateStyle: 'full', timeStyle: 'long',
    }).format(new Date(ms));
  } catch { local = new Date(ms).toString(); }
  rows.splice(2, 0, { label: `Local (${tz})`, value: local });
  rows.push({ label: 'Relative', value: relativeTime(ms, now()) });
  const width = Math.max(...rows.map(x => x.label.length));
  const lines = [`Read as: ${LABEL[r.readAs]}${format === 'auto' ? ' (detected; change it with "Read input as")' : ''}`, ''];
  for (const row of rows) lines.push(`${row.label.padEnd(width)}  ${row.value}`);
  if (r.alternatives.length) {
    lines.push('', 'The same number read as another format:');
    for (const a of r.alternatives) lines.push(`  ${LABEL[a.format]}: ${new Date(momentToMs(a.moment)).toISOString()}`);
  }
  return lines.join('\n');
}
