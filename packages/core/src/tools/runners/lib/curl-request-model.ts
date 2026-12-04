import { ParsedCurl } from './curl-builder';

export interface HttpHeader {
  key: string;
  value: string;
}

/** One multipart part: a text field (`value`) or a file read from `file`. */
export interface MultipartPart {
  name: string;
  value: string;
  file?: string;
  /** Content type of a file part (`;type=`). */
  contentType?: string;
  /** File name sent to the server: `;filename=` or the base name of the path. */
  filename?: string;
}

export type RequestBody =
  | { kind: 'none' }
  | { kind: 'raw'; text: string }
  | { kind: 'json'; text: string; value: JsonNode }
  | { kind: 'form'; text: string; fields: [string, string][] }
  | { kind: 'multipart'; parts: MultipartPart[] };

export type RequestAuth =
  | { type: 'basic'; user: string; password: string }
  | { type: 'bearer'; token: string };

/**
 * A curl command as a language-neutral HTTP request. Every code emitter reads this, never the curl tokens.
 * `headers` keeps every header in the order given (Cookie, User-Agent and Authorization included); the
 * derived fields (cookies, userAgent, contentType) are there for emitters that have a native setting for them.
 */
export interface HttpRequest {
  method: string;
  /** The full URL as given, query included. */
  url: string;
  /** URL without the query string. */
  baseUrl: string;
  /** Decoded query pairs, or null when the query can't be split and re-encoded without changing it. */
  query: [string, string][] | null;
  headers: HttpHeader[];
  body: RequestBody;
  /** Auth from curl options (-u, --oauth2-bearer). Not set when an Authorization header is present. */
  auth?: RequestAuth;
  /** Cookie header value (-b name=value or -H "Cookie: ..."). */
  cookies?: string;
  userAgent?: string;
  /** Content-Type header value, if one was given. */
  contentType?: string;
  insecure: boolean;
  followRedirects: boolean;
  compressed: boolean;
  timeoutSeconds?: number;
  connectTimeoutSeconds?: number;
  /** curl options recognised but not translated by the parser (as listed in ParsedCurl.ignored). */
  unsupported: string[];
  /** Caveats from the parser, one sentence each. */
  notes: string[];
}

const findHeader = (headers: HttpHeader[], key: string) => headers.find(h => h.key.toLowerCase() === key)?.value;

export function toRequestModel(parsed: ParsedCurl): HttpRequest {
  const headers = parsed.headers.map(h => ({ ...h }));
  const contentType = findHeader(headers, 'content-type');
  const hasAuthHeader = findHeader(headers, 'authorization') !== undefined;
  let auth: RequestAuth | undefined;
  if (!hasAuthHeader && parsed.authType === 'basic' && (parsed.basicUser || parsed.basicPass)) {
    auth = { type: 'basic', user: parsed.basicUser ?? '', password: parsed.basicPass ?? '' };
  } else if (!hasAuthHeader && parsed.authType === 'bearer' && parsed.bearerToken) {
    auth = { type: 'bearer', token: parsed.bearerToken };
  }
  // The fragment is never sent, so it is left out of baseUrl/query.
  const noHash = parsed.url.split('#')[0];
  const q = noHash.indexOf('?');
  const cookies = findHeader(headers, 'cookie');
  const userAgent = findHeader(headers, 'user-agent');

  return {
    method: parsed.method,
    url: parsed.url,
    baseUrl: q === -1 ? noHash : noHash.slice(0, q),
    query: q === -1 ? [] : splitPairs(noHash.slice(q + 1)),
    headers,
    body: toBody(parsed, contentType),
    ...(auth && { auth }),
    ...(cookies !== undefined && { cookies }),
    ...(userAgent !== undefined && { userAgent }),
    ...(contentType !== undefined && { contentType }),
    insecure: !!parsed.insecure,
    followRedirects: !!parsed.followRedirects,
    compressed: !!parsed.compressed,
    ...(parsed.maxTime !== undefined && { timeoutSeconds: parsed.maxTime }),
    ...(parsed.connectTimeout !== undefined && { connectTimeoutSeconds: parsed.connectTimeout }),
    unsupported: [...(parsed.ignored ?? [])],
    notes: [...(parsed.notes ?? [])],
  };
}

function toBody(parsed: ParsedCurl, contentType: string | undefined): RequestBody {
  if (parsed.form?.length) {
    return {
      kind: 'multipart',
      parts: parsed.form.map(f => (f.file === undefined
        ? { name: f.name, value: f.value }
        : {
          name: f.name, value: '', file: f.file,
          filename: f.filename ?? baseName(f.file),
          ...(f.type && { contentType: f.type }),
        })),
    };
  }
  const text = parsed.body;
  if (!text) return { kind: 'none' };
  const ct = (contentType ?? '').toLowerCase();
  const trimmed = text.trim();
  if ((!ct || ct.includes('json')) && /^[[{]/.test(trimmed)) {
    const value = parseJson(trimmed);
    if (value) return { kind: 'json', text: trimmed, value };
  }
  if (!ct || ct.includes('application/x-www-form-urlencoded')) {
    const fields = splitPairs(text);
    if (fields?.length) return { kind: 'form', text, fields };
  }
  return { kind: 'raw', text };
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/**
 * Split "a=1&b=x%20y" into decoded pairs. Returns null when re-encoding the pairs could change what is sent:
 * a part without "=", an empty part, or a bad percent escape.
 */
export function splitPairs(text: string): [string, string][] | null {
  if (!text) return [];
  const pairs: [string, string][] = [];
  for (const part of text.split('&')) {
    const eq = part.indexOf('=');
    if (eq <= 0) return null;
    try {
      const decode = (s: string) => decodeURIComponent(s.replace(/\+/g, ' '));
      pairs.push([decode(part.slice(0, eq)), decode(part.slice(eq + 1))]);
    } catch {
      return null;
    }
  }
  return pairs;
}

/** True when a key occurs more than once, so the pairs can't become a map/dict/object. */
export function hasDuplicateKeys(pairs: readonly [string, string][]): boolean {
  return new Set(pairs.map(p => p[0])).size !== pairs.length;
}

/**
 * Headers with repeated names joined (", " in general, "; " for Cookie), for languages whose header
 * collection is a map. Names keep the spelling of their first occurrence.
 */
export function mergeHeaders(headers: readonly HttpHeader[]): HttpHeader[] {
  const out: HttpHeader[] = [];
  for (const h of headers) {
    const prev = out.find(o => o.key.toLowerCase() === h.key.toLowerCase());
    if (!prev) out.push({ ...h });
    else prev.value += h.key.toLowerCase() === 'cookie' ? `; ${h.value}` : `, ${h.value}`;
  }
  return out;
}

/** Split a Cookie header into pairs, or null if it isn't plain "a=b; c=d". */
export function splitCookies(value: string): [string, string][] | null {
  const pairs: [string, string][] = [];
  for (const part of value.split(';')) {
    const p = part.trim();
    if (!p) continue;
    const eq = p.indexOf('=');
    if (eq <= 0) return null;
    pairs.push([p.slice(0, eq).trim(), p.slice(eq + 1).trim()]);
  }
  return pairs.length ? pairs : null;
}

// ---------------------------------------------------------------------------
// JSON tree that keeps number text exactly as written (12345678901234567890, 1.10).
// ---------------------------------------------------------------------------

export type JsonNode =
  | { type: 'object'; entries: [string, JsonNode][] }
  | { type: 'array'; items: JsonNode[] }
  | { type: 'string'; value: string }
  | { type: 'number'; raw: string }
  | { type: 'boolean'; value: boolean }
  | { type: 'null' };

/** Parse JSON text into a JsonNode, or null if it isn't valid JSON. */
export function parseJson(text: string): JsonNode | null {
  try {
    JSON.parse(text);
  } catch {
    return null;
  }
  let i = 0;
  const ws = () => { while (/\s/.test(text[i] ?? '')) i++; };
  const str = (): string => {
    const m = /^"(?:[^"\\]|\\.)*"/.exec(text.slice(i))!;
    i += m[0].length;
    return JSON.parse(m[0]) as string;
  };
  const value = (): JsonNode => {
    ws();
    const ch = text[i];
    if (ch === '{') {
      i++;
      const entries: [string, JsonNode][] = [];
      ws();
      if (text[i] === '}') { i++; return { type: 'object', entries }; }
      for (;;) {
        ws();
        const key = str();
        ws();
        i++; // :
        entries.push([key, value()]);
        ws();
        if (text[i++] === '}') return { type: 'object', entries };
      }
    }
    if (ch === '[') {
      i++;
      const items: JsonNode[] = [];
      ws();
      if (text[i] === ']') { i++; return { type: 'array', items }; }
      for (;;) {
        items.push(value());
        ws();
        if (text[i++] === ']') return { type: 'array', items };
      }
    }
    if (ch === '"') return { type: 'string', value: str() };
    const word = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)/.exec(text.slice(i))![0];
    i += word.length;
    if (word === 'true' || word === 'false') return { type: 'boolean', value: word === 'true' };
    if (word === 'null') return { type: 'null' };
    return { type: 'number', raw: word };
  };
  return value();
}
