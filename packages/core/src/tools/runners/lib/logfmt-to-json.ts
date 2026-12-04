/**
 * logfmt <-> JSON / CSV conversion. Pure functions, no Angular.
 *
 * logfmt is the `key=value key2="quoted value"` line format used by Heroku, Go's slog/logfmt,
 * Grafana Loki and many CLIs. There is no formal spec; this follows go-logfmt and kr/logfmt:
 * keys end at `=` or whitespace, values are bare (up to whitespace) or double-quoted with
 * backslash escapes, and a key without `=` is a flag (true).
 */

export type LogfmtValue = string | number | boolean | null;
export type LogfmtRecord = Record<string, LogfmtValue>;

export interface ParseOptions {
  /** Turn "42", "1.5", "true" and "false" into JSON numbers and booleans. */
  convertTypes?: boolean;
  /** Recognise a leading timestamp / level without a key (`2026-11-30T10:00:00Z INFO k=v`). */
  detectPrefix?: boolean;
}

export interface ParsedLine {
  lineNo: number;
  record: LogfmtRecord;
  notes: string[];
}

export interface ConvertResult {
  ok: boolean;
  output: string;
  error?: string;
  notes: string[];
  /** Parsed records (to-json, to-csv) or the input objects (from-json), for a preview table. */
  rows: LogfmtRecord[];
  columns: string[];
  lineCount: number;
}

export type LogfmtMode = 'to-json' | 'to-csv' | 'from-json';

export interface ConvertOptions extends ParseOptions {
  /** to-json: emit one JSON array instead of NDJSON. */
  asArray?: boolean;
}

export const MAX_NOTES = 25;
export const PREFIX_KEY = '_prefix';

const LEVELS = new Set([
  'TRACE', 'DEBUG', 'INFO', 'NOTICE', 'WARN', 'WARNING', 'ERROR', 'ERR', 'CRIT', 'CRITICAL',
  'FATAL', 'PANIC', 'ALERT', 'EMERG',
]);
const ISO_TS = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const TIME_ONLY = /^\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/;
const EPOCH = /^\d{10}(?:\.\d+)?$|^\d{13}$/;
const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

interface Token {
  key: string;
  /** null = bare token (no `=`). */
  value: string | null;
  /** The token was a quoted string with no key. */
  quotedBare?: boolean;
  unterminated?: boolean;
}

function isSpace(ch: string): boolean {
  return ch === ' ' || ch === '\t';
}

/** Read a double-quoted string starting at s[i] === '"'. Returns the value and the index after it. */
function readQuoted(s: string, i: number): { value: string; end: number; unterminated: boolean } {
  let out = '';
  let j = i + 1;
  while (j < s.length) {
    const ch = s[j];
    if (ch === '"') return { value: out, end: j + 1, unterminated: false };
    if (ch === '\\' && j + 1 < s.length) {
      const nx = s[j + 1];
      j += 2;
      switch (nx) {
        case 'n': out += '\n'; break;
        case 't': out += '\t'; break;
        case 'r': out += '\r'; break;
        case 'b': out += '\b'; break;
        case 'f': out += '\f'; break;
        case 'u': {
          const hex = s.slice(j, j + 4);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            out += String.fromCharCode(parseInt(hex, 16));
            j += 4;
          } else out += '\\u';
          break;
        }
        default: out += nx; // \" \\ \/ and unknown escapes keep the character
      }
      continue;
    }
    out += ch;
    j++;
  }
  return { value: out, end: s.length, unterminated: true };
}

export function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < line.length) {
    while (i < line.length && isSpace(line[i])) i++;
    if (i >= line.length) break;
    if (line[i] === '"') {
      const q = readQuoted(line, i);
      tokens.push({ key: q.value, value: null, quotedBare: true, unterminated: q.unterminated });
      i = q.end;
      continue;
    }
    let k = '';
    while (i < line.length && !isSpace(line[i]) && line[i] !== '=') k += line[i++];
    if (line[i] !== '=') {
      tokens.push({ key: k, value: null });
      continue;
    }
    i++; // skip '='
    if (line[i] === '"') {
      const q = readQuoted(line, i);
      tokens.push({ key: k, value: q.value, unterminated: q.unterminated });
      i = q.end;
    } else {
      let v = '';
      while (i < line.length && !isSpace(line[i])) v += line[i++];
      tokens.push({ key: k, value: v });
    }
  }
  return tokens;
}

function stripBrackets(t: string): string {
  const m = /^[[(<](.*)[\])>]:?$/.exec(t);
  return m ? m[1] : t.replace(/:$/, '');
}

export function isTimestamp(t: string): boolean {
  const s = stripBrackets(t);
  return ISO_TS.test(s) || EPOCH.test(s);
}

export function isLevel(t: string): boolean {
  return LEVELS.has(stripBrackets(t).toUpperCase());
}

export function convertValue(v: string): LogfmtValue {
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (JSON_NUMBER.test(v)) {
    const n = Number(v);
    // Keep integers that lose precision (IDs, nanosecond timestamps) as strings.
    if (Number.isFinite(n) && (!/^-?\d+$/.test(v) || Number.isSafeInteger(n))) return n;
  }
  return v;
}

/** Parse one logfmt line. Returns null for blank lines. */
export function parseLine(line: string, lineNo: number, opts: ParseOptions = {}): ParsedLine | null {
  if (!line.trim()) return null;
  const detect = opts.detectPrefix !== false;
  const tokens = tokenize(line);
  const record: LogfmtRecord = {};
  const notes: string[] = [];
  const prefix: string[] = [];
  const firstPair = tokens.findIndex((t) => t.value !== null && t.key !== '');

  // Leading tokens before the first key=value pair: timestamp, level, logger name or free text.
  const leadEnd = firstPair === -1 ? tokens.length : firstPair;
  const lead = tokens.slice(0, leadEnd);
  let leadHasMeta = false;
  if (detect) {
    for (let i = 0; i < lead.length; i++) {
      const t = lead[i];
      if (t.quotedBare || t.value !== null) continue;
      if (isTimestamp(t.key) || isLevel(t.key)) leadHasMeta = true;
    }
  }
  const pending: [string, LogfmtValue][] = [];
  for (let i = 0; i < lead.length; i++) {
    const t = lead[i];
    if (t.value !== null) {
      // `=value` with an empty key
      prefix.push('=' + t.value);
      continue;
    }
    if (t.quotedBare) {
      prefix.push(t.key);
      continue;
    }
    if (detect && leadHasMeta) {
      const s = stripBrackets(t.key);
      if (isTimestamp(t.key) && !('time' in record) && !pending.some(([k]) => k === 'time')) {
        // `2026-11-30 10:00:00` comes as two tokens: join the date and the time.
        const nx = lead[i + 1];
        let ts = s;
        if (/^\d{4}-\d{2}-\d{2}$/.test(s) && nx && nx.value === null && !nx.quotedBare && TIME_ONLY.test(stripBrackets(nx.key))) {
          ts = s + 'T' + stripBrackets(nx.key);
          i++;
        }
        pending.push(['time', ts]);
        continue;
      }
      if (isLevel(t.key) && !pending.some(([k]) => k === 'level')) {
        pending.push(['level', s.toLowerCase()]);
        continue;
      }
      prefix.push(t.key);
      continue;
    }
    if (/^[A-Za-z_][\w.\-/:@]*$/.test(t.key)) pending.push([t.key, true]);
    else prefix.push(t.key);
  }
  // A detected time/level never replaces an explicit key of the same name: keep it in _prefix.
  const explicitKeys = new Set(tokens.slice(leadEnd).filter((t) => t.value !== null && t.key).map((t) => t.key));
  const detected: [string, LogfmtValue][] = [];
  for (const [k, v] of pending) {
    if (detect && leadHasMeta && (k === 'time' || k === 'level') && explicitKeys.has(k)) prefix.unshift(String(v));
    else detected.push([k, v]);
  }
  if (prefix.length) record[PREFIX_KEY] = prefix.join(' ');

  const seen = new Set<string>(Object.keys(record));
  const put = (k: string, v: LogfmtValue) => {
    if (seen.has(k)) notes.push(`line ${lineNo}: duplicate key "${k}" (last value kept)`);
    seen.add(k);
    record[k] = v;
  };
  for (const [k, v] of detected) put(k, v);

  for (const t of tokens.slice(leadEnd)) {
    if (t.unterminated) notes.push(`line ${lineNo}: unterminated quote${t.key ? ` in "${t.key}"` : ''} (read to end of line)`);
    if (t.quotedBare) {
      const cur = record[PREFIX_KEY];
      record[PREFIX_KEY] = cur ? `${cur} ${t.key}` : t.key;
      notes.push(`line ${lineNo}: quoted text without a key moved to ${PREFIX_KEY}`);
      continue;
    }
    if (t.key === '') {
      notes.push(`line ${lineNo}: value "=${t.value}" has no key (skipped)`);
      continue;
    }
    if (t.value === null) {
      put(t.key, true);
      continue;
    }
    put(t.key, opts.convertTypes ? convertValue(t.value) : t.value);
  }
  if (firstPair === -1 && !Object.keys(record).some((k) => k !== PREFIX_KEY && k !== 'time' && k !== 'level')) {
    notes.push(`line ${lineNo}: no key=value pairs found`);
  }
  return { lineNo, record, notes };
}

export function parseLogfmt(text: string, opts: ParseOptions = {}): ParsedLine[] {
  const out: ParsedLine[] = [];
  text.replace(/\r\n?/g, '\n').split('\n').forEach((line, i) => {
    const p = parseLine(line, i + 1, opts);
    if (p) out.push(p);
  });
  return out;
}

export function unionKeys(rows: LogfmtRecord[]): string[] {
  const seen = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r)) seen.add(k);
  return [...seen];
}

function csvCell(v: LogfmtValue | undefined): string {
  if (v === undefined || v === null) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function toCsv(rows: LogfmtRecord[], columns = unionKeys(rows)): string {
  const lines = [columns.map((c) => csvCell(c)).join(',')];
  for (const r of rows) lines.push(columns.map((c) => csvCell(r[c])).join(','));
  return lines.join('\n');
}

/** Quote a logfmt value when it is empty or has spaces, `=`, quotes, backslashes or control characters. */
export function formatValue(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  if (s !== '' && !/[\s="\\\u0000-\u001f\u007f]/.test(s)) return s;
  const esc = s.replace(/[\\"\u0000-\u001f\u007f]/g, (ch) => {
    switch (ch) {
      case '\\': return '\\\\';
      case '"': return '\\"';
      case '\n': return '\\n';
      case '\r': return '\\r';
      case '\t': return '\\t';
      default: return '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0');
    }
  });
  return '"' + esc + '"';
}

function safeKey(k: string): string {
  const cleaned = k.replace(/[\s="\\\u0000-\u001f\u007f]+/g, '_');
  return cleaned === '' ? '_' : cleaned;
}

/** Flatten nested objects to dotted keys; arrays stay as JSON text. */
function flatten(obj: Record<string, unknown>, prefix = '', out: [string, unknown][] = []): [string, unknown][] {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length) {
      flatten(v as Record<string, unknown>, key, out);
    } else out.push([key, v]);
  }
  return out;
}

export function toLogfmtLine(obj: Record<string, unknown>, notes: string[] = [], lineNo = 0): string {
  const parts: string[] = [];
  const pre = obj[PREFIX_KEY];
  if (typeof pre === 'string' && pre) parts.push(pre);
  for (const [k, v] of flatten(obj)) {
    if (k === PREFIX_KEY) continue;
    const sk = safeKey(k);
    if (sk !== k) notes.push(`object ${lineNo}: key "${k}" written as "${sk}"`);
    parts.push(`${sk}=${formatValue(v)}`);
  }
  return parts.join(' ');
}

/** Read a JSON array of objects, one object, or NDJSON. */
export function readJsonObjects(text: string): { objects: Record<string, unknown>[]; notes: string[]; error?: string } {
  const notes: string[] = [];
  const t = text.trim();
  if (!t) return { objects: [], notes };
  const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  try {
    const v = JSON.parse(t);
    if (Array.isArray(v)) {
      const objects: Record<string, unknown>[] = [];
      v.forEach((item, i) => {
        if (isObj(item)) objects.push(item);
        else notes.push(`item ${i + 1}: not an object (skipped)`);
      });
      return { objects, notes };
    }
    if (isObj(v)) return { objects: [v], notes };
    return { objects: [], notes, error: 'Expected a JSON object, an array of objects, or NDJSON (one object per line).' };
  } catch {
    // fall through to NDJSON
  }
  const objects: Record<string, unknown>[] = [];
  const lines = t.replace(/\r\n?/g, '\n').split('\n');
  let bad = 0;
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    try {
      const v = JSON.parse(line);
      if (isObj(v)) objects.push(v);
      else notes.push(`line ${i + 1}: not an object (skipped)`);
    } catch (e) {
      bad++;
      notes.push(`line ${i + 1}: invalid JSON (${(e as Error).message})`);
    }
  });
  if (!objects.length && bad) return { objects, notes, error: 'Could not read the input as JSON or NDJSON.' };
  return { objects, notes };
}

function capNotes(notes: string[]): string[] {
  if (notes.length <= MAX_NOTES) return notes;
  return [...notes.slice(0, MAX_NOTES), `…and ${notes.length - MAX_NOTES} more`];
}

function previewRow(o: Record<string, unknown>): LogfmtRecord {
  const r: LogfmtRecord = {};
  for (const [k, v] of flatten(o)) {
    r[k] = v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : JSON.stringify(v);
  }
  return r;
}

export function convert(input: string, mode: LogfmtMode, opts: ConvertOptions = {}): ConvertResult {
  const empty: ConvertResult = { ok: true, output: '', notes: [], rows: [], columns: [], lineCount: 0 };
  if (!input.trim()) return empty;

  if (mode === 'from-json') {
    const r = readJsonObjects(input);
    if (r.error) return { ...empty, ok: false, error: r.error, notes: capNotes(r.notes) };
    const notes = [...r.notes];
    const lines = r.objects.map((o, i) => toLogfmtLine(o, notes, i + 1));
    const rows = r.objects.map(previewRow);
    return { ok: true, output: lines.join('\n'), notes: capNotes(notes), rows, columns: unionKeys(rows), lineCount: lines.length };
  }

  const parsed = parseLogfmt(input, opts);
  const rows = parsed.map((p) => p.record);
  const notes = capNotes(parsed.flatMap((p) => p.notes));
  const columns = unionKeys(rows);
  let output: string;
  if (mode === 'to-csv') output = toCsv(rows, columns);
  else if (opts.asArray) output = JSON.stringify(rows, null, 2);
  else output = rows.map((r) => JSON.stringify(r)).join('\n');
  return { ok: true, output, notes, rows, columns, lineCount: rows.length };
}

export const EXAMPLE_LOGFMT = [
  'ts=2026-11-30T10:00:00Z level=info msg="request served" method=GET path=/v1/orders status=200 latency=0.042s',
  'ts=2026-11-30T10:00:01Z level=error msg="upstream timed out" path=/v1/orders status=504 latency=1.2s retry=true',
  'ts=2026-11-30T10:00:02Z level=warn msg="slow query" db=orders rows=1200 duration_ms=870 cached',
].join('\n');

export const EXAMPLE_PREFIXED = [
  '2026-11-30T10:00:00Z INFO service=api msg="started" port=8080',
  '2026-11-30 10:00:05 WARN service=api msg="config \\"retries\\" missing, using 3" retries=3',
  '[2026-11-30T10:00:09Z] ERROR worker: job=import id=42 err="file not found: /data/in.csv" id=43',
].join('\n');

export const EXAMPLE_JSON = [
  '{"time":"2026-11-30T10:00:00Z","level":"info","msg":"user signed in","user":{"id":7,"email":"dev@example.com"},"mfa":true}',
  '{"time":"2026-11-30T10:00:03Z","level":"error","msg":"payment failed","order_id":"ord-1001","amount":19.99,"reason":"card declined"}',
].join('\n');
