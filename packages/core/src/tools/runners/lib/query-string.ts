// Ported from the website's QueryStringConverterService (core/services/query-string-converter.service.ts) (same logic, Angular removed).
/** The website's ToolResult shape. */
export interface SiteToolResult {
  success: boolean
  output: string
  error?: string | null
  metadata?: Record<string, unknown>
}

export interface QueryParseOptions {
  /** Read a[b]=1 and c[]=2 as nested objects and arrays. Off: keys are kept exactly as written. */
  nested: boolean;
  /** Treat "+" as a space (application/x-www-form-urlencoded). */
  plusAsSpace: boolean;
}

export type QueryArrayStyle = 'repeat' | 'brackets' | 'comma';

export interface QueryBuildOptions {
  arrayStyle: QueryArrayStyle;
  /** Leave "[" and "]" in keys unencoded (readable, accepted by most servers, not strict RFC 3986). */
  rawBrackets: boolean;
  /** Encode spaces as "+" (form encoding) instead of "%20". */
  spaceAsPlus: boolean;
  /** Prefix the result with "?". */
  questionMark: boolean;
}

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_DEPTH = 20;

type Dict = Record<string, unknown>;
/** Marks an object built from bracket keys so it can become an array when its keys are 0..n-1. */
const dict = (): Dict => Object.create(null) as Dict;
const isDict = (v: unknown): v is Dict => typeof v === 'object' && v !== null && !Array.isArray(v);

export class QueryStringConverter {
  /** Query string, form body or full URL → JSON. Problems with single parameters are listed in metadata.warnings. */
  toJson(input: string, options: Partial<QueryParseOptions> = {}): SiteToolResult {
    const o: QueryParseOptions = { nested: true, plusAsSpace: true, ...options };
    const query = this.extractQuery(input);
    if (!query) return { success: true, output: input.trim() ? '{}' : '', metadata: { parameters: 0, warnings: [] } };

    const warnings: string[] = [];
    const root = dict();
    let count = 0;
    const parts = query.split('&');
    for (let n = 0; n < parts.length; n++) {
      const part = parts[n];
      if (!part) continue;
      count++;
      const eq = part.indexOf('=');
      const rawKey = eq === -1 ? part : part.slice(0, eq);
      const rawValue = eq === -1 ? '' : part.slice(eq + 1);
      const label = `Parameter ${count} ("${rawKey.length > 40 ? `${rawKey.slice(0, 40)}…` : rawKey}")`;
      const key = this.decode(rawKey, o.plusAsSpace);
      const value = this.decode(rawValue, o.plusAsSpace);
      if (!key.ok) warnings.push(`${label}: the name has invalid percent-encoding and was kept as written.`);
      if (!value.ok) warnings.push(`${label}: the value has invalid percent-encoding and was kept as written.`);

      const path = o.nested ? this.keyPath(key.text) : [key.text];
      if (o.nested && path.some(s => FORBIDDEN.has(s))) {
        warnings.push(`${label}: skipped, "${path.find(s => FORBIDDEN.has(s))}" is not allowed as a key.`);
        continue;
      }
      if (path.length > MAX_DEPTH) {
        warnings.push(`${label}: skipped, nested deeper than ${MAX_DEPTH} levels.`);
        continue;
      }
      if (!this.assign(root, path, value.text)) {
        warnings.push(`${label}: skipped, it conflicts with an earlier parameter that uses the same name with a different shape.`);
      }
    }
    let result = root;
    if (o.nested) {
      // The top level stays an object even for ?0=a&1=b; only nested containers become arrays.
      result = dict();
      for (const k of Object.keys(root)) result[k] = this.arrays(root[k]);
    }
    return { success: true, output: JSON.stringify(result, null, 2), metadata: { parameters: count, warnings } };
  }

  /** JSON object → query string with RFC 3986 percent-encoding. */
  toQuery(input: string, options: Partial<QueryBuildOptions> = {}): SiteToolResult {
    const o: QueryBuildOptions = { arrayStyle: 'repeat', rawBrackets: false, spaceAsPlus: false, questionMark: false, ...options };
    if (!input.trim()) return { success: true, output: '' };
    let data: unknown;
    try {
      data = JSON.parse(input);
    } catch (e) {
      return { success: false, output: '', error: `Invalid JSON: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (!isDict(data)) {
      return { success: false, output: '', error: 'The JSON must be an object such as { "page": 2, "tags": ["a", "b"] }: each key becomes a parameter.' };
    }
    const pairs: string[] = [];
    try {
      for (const k of Object.keys(data)) this.emit(this.encodeKey(k, o), data[k], o, pairs, 0);
    } catch (e) {
      return { success: false, output: '', error: e instanceof Error ? e.message : String(e) };
    }
    const query = pairs.join('&');
    return { success: true, output: (o.questionMark && query ? '?' : '') + query, metadata: { parameters: pairs.length } };
  }

  /** The part between "?" and "#" of a URL, or the input itself when it is a bare query. */
  private extractQuery(input: string): string {
    let text = input.trim();
    const q = text.indexOf('?');
    if (q !== -1) {
      const before = text.slice(0, q);
      // "?a=1", "/path?a=1", "https://x/y?a=1" — but not "q=what?&x=1", where the ? belongs to a value.
      if (!/[=&]/.test(before)) {
        text = text.slice(q + 1);
        const hash = text.indexOf('#');
        if (hash !== -1) text = text.slice(0, hash);
      }
    } else if (/^[a-z][a-z0-9+.-]*:\/\/[^=&]*$/i.test(text) || (/^\/[^=&]*$/.test(text))) {
      return ''; // a URL or path without a query
    }
    return text.replace(/\r?\n/g, '');
  }

  private decode(raw: string, plusAsSpace: boolean): { text: string; ok: boolean } {
    const s = plusAsSpace ? raw.replace(/\+/g, ' ') : raw;
    try {
      return { text: decodeURIComponent(s), ok: true };
    } catch {
      return { text: s, ok: false };
    }
  }

  /** "a[b][]" → ["a", "b", ""]. Keys without well-formed brackets are one segment. */
  private keyPath(key: string): string[] {
    const open = key.indexOf('[');
    if (open <= 0 || !key.endsWith(']')) return [key];
    const path = [key.slice(0, open)];
    const re = /\[([^[\]]*)\]/y;
    re.lastIndex = open;
    let m: RegExpExecArray | null;
    let last = open;
    while ((m = re.exec(key)) !== null) { path.push(m[1]); last = re.lastIndex; }
    return last === key.length ? path : [key];
  }

  /** Stores a value at a path. "" as a segment appends to an array. Returns false on a shape conflict. */
  private assign(root: Dict, path: string[], value: string): boolean {
    let cur: Dict | unknown[] = root;
    for (let i = 0; i < path.length - 1; i++) {
      const seg = path[i];
      const nextIsPush = path[i + 1] === '';
      let child: unknown;
      if (Array.isArray(cur)) {
        if (seg !== '') return false;
        child = nextIsPush ? [] : dict();
        cur.push(child);
      } else {
        child = cur[seg];
        if (child === undefined) {
          child = nextIsPush ? [] : dict();
          cur[seg] = child;
        }
      }
      if (nextIsPush ? !Array.isArray(child) : !isDict(child)) return false;
      cur = child as Dict | unknown[];
    }
    const lastSeg = path[path.length - 1];
    if (Array.isArray(cur)) {
      if (lastSeg !== '') return false;
      cur.push(value);
      return true;
    }
    const existing = cur[lastSeg];
    if (existing === undefined) cur[lastSeg] = value;
    else if (typeof existing === 'string') cur[lastSeg] = [existing, value];
    else if (Array.isArray(existing) && existing.every(v => typeof v === 'string')) existing.push(value);
    else return false;
    return true;
  }

  /** a[0]=x&a[1]=y builds {0: x, 1: y}; turn such objects into arrays. */
  private arrays(node: unknown): unknown {
    if (Array.isArray(node)) return node.map(v => this.arrays(v));
    if (!isDict(node)) return node;
    const keys = Object.keys(node);
    const indexed = keys.length > 0 && keys.every(k => /^(?:0|[1-9]\d*)$/.test(k));
    if (indexed) {
      const sorted = keys.map(Number).sort((a, b) => a - b);
      if (sorted.every((n, i) => n === i)) return sorted.map(n => this.arrays(node[String(n)]));
    }
    const out = dict();
    for (const k of keys) out[k] = this.arrays(node[k]);
    return out;
  }

  private emit(key: string, value: unknown, o: QueryBuildOptions, pairs: string[], depth: number): void {
    if (depth > MAX_DEPTH) throw new Error(`The JSON is nested deeper than ${MAX_DEPTH} levels.`);
    if (value === null || value === undefined) { pairs.push(`${key}=`); return; }
    if (Array.isArray(value)) {
      const flat = value.every(v => v === null || typeof v !== 'object');
      if (flat && o.arrayStyle === 'comma') {
        if (value.length) pairs.push(`${key}=${value.map(v => this.encode(v === null ? '' : String(v), o)).join(',')}`);
        return;
      }
      value.forEach((v, i) => {
        const scalar = v === null || typeof v !== 'object';
        const child = scalar && o.arrayStyle === 'repeat' ? key
          : scalar ? key + this.bracket('', o)
          : key + this.bracket(String(i), o); // objects and nested arrays need an index to stay grouped
        this.emit(child, v, o, pairs, depth + 1);
      });
      return;
    }
    if (isDict(value)) {
      for (const k of Object.keys(value)) this.emit(key + this.bracket(k, o), value[k], o, pairs, depth + 1);
      return;
    }
    pairs.push(`${key}=${this.encode(String(value), o)}`);
  }

  private bracket(inner: string, o: QueryBuildOptions): string {
    return o.rawBrackets ? `[${this.encode(inner, o)}]` : `%5B${this.encode(inner, o)}%5D`;
  }

  private encodeKey(key: string, o: QueryBuildOptions): string {
    // With readable brackets a key that already uses them (from a flat round trip) keeps them.
    return o.rawBrackets ? this.encode(key, o).replace(/%5B/g, '[').replace(/%5D/g, ']') : this.encode(key, o);
  }

  /** encodeURIComponent leaves ! ' ( ) * alone; RFC 3986 reserves them. */
  private encode(text: string, o: QueryBuildOptions): string {
    let out: string;
    try {
      out = encodeURIComponent(text);
    } catch {
      throw new Error('A value contains an unpaired surrogate (half of an emoji) and cannot be percent-encoded.');
    }
    out = out.replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    return o.spaceAsPlus ? out.replace(/%20/g, '+') : out;
  }
}
