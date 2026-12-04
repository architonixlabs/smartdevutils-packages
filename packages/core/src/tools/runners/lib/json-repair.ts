// Ported from the website's JsonRepairService (core/services/json-repair.service.ts) (same logic, Angular removed).
/** The website's ToolResult shape. */
export interface SiteToolResult {
  success: boolean
  output: string
  error?: string | null
  metadata?: Record<string, unknown>
}

/**
 * Parsed value. Strings and numbers keep their source text (`raw`, always a valid JSON token) so that valid input
 * is reproduced exactly: 12345678901234567890 and "é" are never re-encoded through a JS number or string.
 */
type Node =
  | { t: 'obj'; entries: [string, Node][] }   // key is a valid JSON string token
  | { t: 'arr'; items: Node[] }
  | { t: 'tok'; raw: string; bare?: boolean };

interface Repair { label: string; count: number; line: number }

class RepairError extends Error {
  constructor(message: string, readonly pos: number) { super(message); }
}

const MAX_DEPTH = 1000;
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const OPEN_QUOTES: Record<string, string> = { '"': '"', "'": "'", '`': '`', '“': '”', '”': '”', '‘': '’', '’': '’' };
const LITERALS: Record<string, [string, string | null]> = {
  true: ['true', null], false: ['false', null], null: ['null', null],
  True: ['true', 'Converted Python literal True/False/None'], False: ['false', 'Converted Python literal True/False/None'],
  None: ['null', 'Converted Python literal True/False/None'],
  TRUE: ['true', 'Fixed the case of a literal'], FALSE: ['false', 'Fixed the case of a literal'], NULL: ['null', 'Fixed the case of a literal'],
  Null: ['null', 'Fixed the case of a literal'],
  undefined: ['null', 'Replaced undefined with null'],
  NaN: ['null', 'Replaced NaN/Infinity with null'], Infinity: ['null', 'Replaced NaN/Infinity with null'],
  '-Infinity': ['null', 'Replaced NaN/Infinity with null'], '+Infinity': ['null', 'Replaced NaN/Infinity with null'],
};

class Parser {
  pos = 0;
  end: number;
  readonly repairs = new Map<string, Repair>();
  private depth = 0;

  constructor(readonly src: string) { this.end = src.length; }

  note(label: string, at = this.pos): void {
    const r = this.repairs.get(label);
    if (r) r.count++; else this.repairs.set(label, { label, count: 1, line: lineCol(this.src, at).line });
  }

  parseDocument(): Node {
    if (this.src.charCodeAt(0) === 0xfeff) { this.pos = 1; this.note('Removed a byte order mark', 0); }
    this.stripFence();
    this.skipWs();
    if (this.pos >= this.end) throw new RepairError('There is no JSON here: the input is empty or only comments.', this.pos);

    const jsonp = this.openJsonp();
    const values: Node[] = [];
    for (;;) {
      this.skipWs();
      if (this.pos >= this.end) break;
      const c = this.src[this.pos];
      if (jsonp && c === ')') break;
      if (values.length && (c === ',' || c === ';')) { this.pos++; continue; }
      if (values.length && (c === '}' || c === ']')) { this.note('Removed an extra closing bracket'); this.pos++; continue; }
      values.push(this.parseValue());
    }
    if (jsonp) {
      this.skipWs();
      if (this.src[this.pos] === ')') this.pos++;
      this.skipWs();
      if (this.src[this.pos] === ';') this.pos++;
      this.skipWs();
      if (this.pos < this.end) throw new RepairError('Unexpected text after the JSONP call.', this.pos);
      this.note('Removed a JSONP wrapper', 0);
    }
    if (!values.length) throw new RepairError('There is no JSON value here.', this.pos);
    const isBare = (v: Node) => v.t === 'tok' && v.bare === true;
    let kept = values;
    if (values.some(isBare)) {
      // Prose around a JSON value ("Here is the result: {...} Hope this helps"): keep only the objects and arrays.
      kept = values.filter(v => v.t !== 'tok');
      if (!kept.length) throw new RepairError('This is plain text, not JSON: expected {, [, a string, a number, true, false or null.', this.firstContent);
      this.note('Dropped text outside the JSON value', this.firstContent);
    }
    if (kept.length === 1) return kept[0];
    this.note(`Wrapped ${kept.length} concatenated values in an array`, this.firstContent);
    return { t: 'arr', items: kept };
  }

  private firstContent = 0;

  /** ```json … ``` → narrows [pos, end) to the fenced block. Text around the fence is dropped. */
  private stripFence(): void {
    const body = this.src.slice(this.pos);
    const open = /```[A-Za-z0-9_+-]*[ \t]*\r?\n?/.exec(body);
    if (!open) return;
    const before = body.slice(0, open.index).trim();
    // A fence that is not at the start counts only when the text before it is prose, not the start of JSON.
    if (before && /^[[{"]/.test(before)) return;
    const start = this.pos + open.index + open[0].length;
    const close = this.src.indexOf('```', start);
    this.pos = start;
    if (close !== -1) this.end = close;
    this.note(before || (close !== -1 && this.src.slice(close + 3).trim())
      ? 'Extracted JSON from a markdown code fence and dropped the text around it'
      : 'Removed a markdown code fence', start);
  }

  private openJsonp(): boolean {
    this.firstContent = this.pos;
    const m = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\(/.exec(this.src.slice(this.pos, Math.min(this.end, this.pos + 300)));
    if (!m) return false;
    this.pos += m[0].length;
    return true;
  }

  private skipWs(): void {
    const s = this.src;
    while (this.pos < this.end) {
      const c = s.charCodeAt(this.pos);
      if (c === 32 || c === 10 || c === 13 || c === 9) { this.pos++; continue; }
      if (c === 0xa0 || c === 0xfeff || c === 0x2028 || c === 0x2029 || c === 0x0b || c === 0x0c) {
        this.note('Removed a non-standard whitespace character'); this.pos++; continue;
      }
      if (c === 47 /* / */ && s.charCodeAt(this.pos + 1) === 47) {
        this.note('Removed a comment');
        const nl = s.indexOf('\n', this.pos);
        this.pos = nl === -1 || nl > this.end ? this.end : nl;
        continue;
      }
      if (c === 47 && s.charCodeAt(this.pos + 1) === 42 /* * */) {
        this.note('Removed a comment');
        const close = s.indexOf('*/', this.pos + 2);
        this.pos = close === -1 || close + 2 > this.end ? this.end : close + 2;
        continue;
      }
      if (c === 35 /* # */) {
        this.note('Removed a comment');
        const nl = s.indexOf('\n', this.pos);
        this.pos = nl === -1 || nl > this.end ? this.end : nl;
        continue;
      }
      break;
    }
  }

  private parseValue(): Node {
    this.skipWs();
    if (this.pos >= this.end) { this.note('Added null for a missing value'); return { t: 'tok', raw: 'null' }; }
    const c = this.src[this.pos];
    if (c === '{') return this.nested(() => this.parseObject());
    if (c === '[') return this.nested(() => this.parseArray());
    if (c in OPEN_QUOTES) return { t: 'tok', raw: this.parseString() };
    if (c === '}' || c === ']' || c === ',' || c === ':' || c === ')') throw new RepairError(`Expected a value but found "${c}".`, this.pos);
    return this.parseBare();
  }

  private nested(fn: () => Node): Node {
    if (++this.depth > MAX_DEPTH) throw new RepairError(`Nesting is deeper than ${MAX_DEPTH} levels.`, this.pos);
    const node = fn();
    this.depth--;
    return node;
  }

  private parseObject(): Node {
    const openAt = this.pos++;
    const entries: [string, Node][] = [];
    let needComma = false;
    for (;;) {
      this.skipWs();
      if (this.pos >= this.end) { this.note('Closed an unclosed object or array (input looks truncated)', openAt); return { t: 'obj', entries }; }
      const c = this.src[this.pos];
      if (c === '}') { this.pos++; return { t: 'obj', entries }; }
      if (c === ']' || c === ')') throw new RepairError(`Expected "}" to close the object opened on line ${lineCol(this.src, openAt).line} but found "${c}".`, this.pos);
      if (c === ',') {
        const at = this.pos++;
        this.skipWs();
        const after = this.src[this.pos];
        if (!needComma) this.note('Removed an extra comma', at);
        else if (this.pos >= this.end || after === '}') this.note('Removed a trailing comma', at);
        needComma = false;
        continue;
      }
      if (needComma) this.note('Added a missing comma');
      const key = this.parseKey();
      this.skipWs();
      if (this.src[this.pos] === ':' || this.src[this.pos] === '=') {
        if (this.src[this.pos] === '=') { this.note('Replaced = with :'); if (this.src[this.pos + 1] === '>') this.pos++; }
        this.pos++;
        this.skipWs();
        const v = this.src[this.pos];
        if (this.pos >= this.end || v === '}' || v === ',') {
          this.note('Added null for a missing value');
          entries.push([key, { t: 'tok', raw: 'null' }]);
        } else {
          entries.push([key, this.parseValue()]);
        }
      } else if (this.pos >= this.end || this.src[this.pos] === '}' || this.src[this.pos] === ',') {
        this.note('Added null for a missing value');
        entries.push([key, { t: 'tok', raw: 'null' }]);
      } else {
        this.note('Added a missing colon');
        entries.push([key, this.parseValue()]);
      }
      needComma = true;
    }
  }

  private parseKey(): string {
    const c = this.src[this.pos];
    if (c in OPEN_QUOTES) return this.parseString(true); // in a key the first quote always closes it
    const start = this.pos;
    while (this.pos < this.end && /[^\s:,{}[\]"'=]/.test(this.src[this.pos])) this.pos++;
    if (this.pos === start) throw new RepairError(`Expected a property name but found "${c}".`, this.pos);
    this.note('Quoted an unquoted key', start);
    return JSON.stringify(this.src.slice(start, this.pos));
  }

  private parseArray(): Node {
    const openAt = this.pos++;
    const items: Node[] = [];
    let needComma = false;
    for (;;) {
      this.skipWs();
      if (this.pos >= this.end) { this.note('Closed an unclosed object or array (input looks truncated)', openAt); return { t: 'arr', items }; }
      const c = this.src[this.pos];
      if (c === ']') { this.pos++; return { t: 'arr', items }; }
      if (c === '}' || c === ')') throw new RepairError(`Expected "]" to close the array opened on line ${lineCol(this.src, openAt).line} but found "${c}".`, this.pos);
      if (c === ',') {
        const at = this.pos++;
        this.skipWs();
        if (!needComma) this.note('Removed an extra comma', at);
        else if (this.pos >= this.end || this.src[this.pos] === ']') this.note('Removed a trailing comma', at);
        needComma = false;
        continue;
      }
      if (needComma) this.note('Added a missing comma');
      items.push(this.parseValue());
      needComma = true;
    }
  }

  /** Returns a valid JSON string token. A valid double-quoted string is returned as written. */
  private parseString(isKey = false): string {
    const s = this.src;
    const start = this.pos;
    const open = s[start];
    const close = OPEN_QUOTES[open];
    let changed = open !== '"';
    if (changed) this.note(open === "'" ? 'Converted a single-quoted string to double quotes' : 'Converted non-standard quotes to double quotes', start);
    let out = '';
    let chunk = start + 1;
    let i = start + 1;
    const flush = (to: number) => { out += s.slice(chunk, to); };

    for (;;) {
      if (i >= this.end) {
        flush(i);
        this.note('Closed an unterminated string (input looks truncated)', start);
        this.pos = this.end;
        return `"${out}"`;
      }
      const c = s[i];
      if (c === close || (open === '“' && c === '"') || (open === '‘' && c === "'")) {
        if (open === '"' && !isKey && !this.isClosingQuote(i)) {
          flush(i); out += '\\"'; chunk = ++i; changed = true;
          this.note('Escaped a double quote inside a string', i);
          continue;
        }
        flush(i);
        this.pos = i + 1;
        return changed ? `"${out}"` : s.slice(start, i + 1);
      }
      if (c === '\\') {
        const e = s[i + 1];
        if (i + 1 >= this.end) { flush(i); chunk = i = this.end; changed = true; continue; } // dangling backslash at the cut
        if (e === 'u') {
          const hex = s.slice(i + 2, i + 6);
          if (/^[0-9a-fA-F]{4}$/.test(hex) && i + 6 <= this.end) { i += 6; continue; }
          flush(i); changed = true;
          if (i + 6 > this.end) { chunk = i = this.end; continue; } // \u12 cut off by truncation
          out += '\\\\'; chunk = ++i; this.note('Escaped a backslash that did not start a valid escape', i);
          continue;
        }
        if (e === '"' || e === '\\' || e === '/' || e === 'b' || e === 'f' || e === 'n' || e === 'r' || e === 't') { i += 2; continue; }
        flush(i); changed = true;
        if (e === "'" || e === '`') { out += e; i += 2; chunk = i; if (open === '"') this.note('Removed an unnecessary escape', i); continue; }
        if (e === '\n' || e === '\r') { // JS line continuation
          i += e === '\r' && s[i + 2] === '\n' ? 3 : 2; chunk = i; this.note('Joined a line continuation inside a string', i); continue;
        }
        out += '\\\\'; chunk = ++i; this.note('Escaped a backslash that did not start a valid escape', i);
        continue;
      }
      if (c === '"') { flush(i); out += '\\"'; chunk = ++i; changed = true; continue; } // inside '…' or “…”
      const code = c.charCodeAt(0);
      if (code < 0x20) {
        flush(i);
        out += code === 10 ? '\\n' : code === 13 ? '\\r' : code === 9 ? '\\t' : `\\u${code.toString(16).padStart(4, '0')}`;
        chunk = ++i; changed = true;
        this.note(code === 10 || code === 13 ? 'Escaped a line break inside a string' : 'Escaped a control character inside a string', i);
        continue;
      }
      i++;
    }
  }

  /**
   * In valid JSON a closing quote is always followed by , } ] : or the end. A quote followed by anything else on the
   * same line (`"say "hi" now"`) is taken as a quote inside the string that was not escaped.
   */
  private isClosingQuote(i: number): boolean {
    const s = this.src;
    let j = i + 1;
    while (j < this.end && (s[j] === ' ' || s[j] === '\t')) j++;
    if (j >= this.end) return true;
    const c = s[j];
    return c === ',' || c === '}' || c === ']' || c === ':' || c === '\n' || c === '\r' || c === '"' || c === "'" || c === '/' || c === '#' || c === ')' || c === ';' || c === '=' || c === '`';
  }

  private parseBare(): Node {
    const s = this.src;
    const start = this.pos;
    let i = start;
    while (i < this.end && /[^\s,{}[\]:"']/.test(s[i])) i++;
    let word = s.slice(start, i);
    const atEnd = i >= this.end;

    if (NUMBER.test(word)) { this.pos = i; return { t: 'tok', raw: word }; }
    if (Object.prototype.hasOwnProperty.call(LITERALS, word)) {
      const [raw, label] = LITERALS[word];
      if (label) this.note(label, start);
      this.pos = i;
      return { t: 'tok', raw };
    }
    if (atEnd && word.length >= 1) {
      // Truncated literal or number at the very end: tru → true, 12. → 12, 1e → 1
      for (const lit of ['true', 'false', 'null']) {
        if (lit.startsWith(word)) { this.note('Completed a truncated literal', start); this.pos = i; return { t: 'tok', raw: lit }; }
      }
      const cut = /^(-?(?:0|[1-9]\d*)(?:\.\d+)?)(?:\.|[eE][+-]?|\.\d+[eE][+-]?)?$/.exec(word);
      if (cut) { this.note('Trimmed a truncated number', start); this.pos = i; return { t: 'tok', raw: cut[1] }; }
      if (word === '-') { this.note('Trimmed a truncated number', start); this.pos = i; return { t: 'tok', raw: '0' }; }
    }
    const fixed = this.fixNumber(word);
    if (fixed) { this.note(fixed[1], start); this.pos = i; return { t: 'tok', raw: fixed[0] }; }

    // Bare text such as {status: active}: take the rest of the line up to the next delimiter and quote it.
    while (i < this.end && /[^,{}[\]\n\r"]/.test(s[i])) i++;
    word = s.slice(start, i).trimEnd();
    if (!word) throw new RepairError(`Unexpected character "${s[start]}".`, start);
    this.pos = start + word.length;
    this.note('Quoted a bare value as a string', start);
    return { t: 'tok', raw: JSON.stringify(word), bare: true };
  }

  private fixNumber(word: string): [string, string] | null {
    if (/^\+\d/.test(word) && NUMBER.test(word.slice(1))) return [word.slice(1), 'Removed a leading + from a number'];
    if (/^-?\.\d/.test(word) && NUMBER.test(word.replace('.', '0.'))) return [word.replace('.', '0.'), 'Added a leading zero to a number'];
    if (/^-?\d+\.(?:[eE][+-]?\d+)?$/.test(word) && NUMBER.test(word.replace('.', ''))) return [word.replace('.', ''), 'Removed a trailing decimal point from a number'];
    if (/^-?0[xX][0-9a-fA-F]+$/.test(word)) {
      const neg = word.startsWith('-');
      const big = BigInt(neg ? word.slice(1) : word);
      return [(neg ? '-' : '') + big.toString(10), 'Converted a hexadecimal number to decimal'];
    }
    if (/^-?\d[\d_]*\d$/.test(word) && word.includes('_') && NUMBER.test(word.replace(/_/g, ''))) return [word.replace(/_/g, ''), 'Removed digit separators from a number'];
    // 007 could be an identifier with meaningful zeros: keep the digits by making it a string.
    if (/^-?0\d+(?:\.\d+)?$/.test(word)) return [JSON.stringify(word), 'Quoted a number with leading zeros as a string'];
    return null;
  }
}

function lineCol(src: string, pos: number): { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  const stop = Math.min(pos, src.length);
  for (let i = src.indexOf('\n'); i !== -1 && i < stop; i = src.indexOf('\n', i + 1)) { line++; lineStart = i + 1; }
  return { line, column: stop - lineStart + 1 };
}

function print(node: Node, indent: string, level: number): string {
  if (node.t === 'tok') return node.raw;
  const pad = indent.repeat(level + 1);
  const closePad = indent.repeat(level);
  if (node.t === 'arr') {
    if (!node.items.length) return '[]';
    return `[\n${node.items.map(n => pad + print(n, indent, level + 1)).join(',\n')}\n${closePad}]`;
  }
  if (!node.entries.length) return '{}';
  return `{\n${node.entries.map(([k, v]) => `${pad}${k}: ${print(v, indent, level + 1)}`).join(',\n')}\n${closePad}}`;
}

/** Repairs almost-JSON. `metadata.repairs` lists what was changed; it is empty for input that was already valid. */
export function repairJson(input: string, indent: 2 | 4 | 'tab' = 2): SiteToolResult {
  if (!input.trim()) return { success: true, output: '', metadata: { repairs: [], repairCount: 0 } };
  const parser = new Parser(input);
  try {
    const root = parser.parseDocument();
    const output = print(root, indent === 'tab' ? '\t' : ' '.repeat(indent), 0);
    const list = [...parser.repairs.values()];
    const repairs = list.map(r => `${r.label}${r.count > 1 ? ` (${r.count}×, first on line ${r.line})` : ` (line ${r.line})`}`);
    return { success: true, output, metadata: { repairs, repairCount: list.reduce((n, r) => n + r.count, 0) } };
  } catch (e) {
    if (e instanceof RepairError) {
      const { line, column } = lineCol(input, e.pos);
      return { success: false, output: '', error: `Line ${line}, column ${column}: ${e.message}`, metadata: { line, column } };
    }
    if (e instanceof RangeError) return { success: false, output: '', error: 'The input is nested too deeply to repair.' };
    return { success: false, output: '', error: `Could not repair this input: ${e instanceof Error ? e.message : String(e)}` };
  }
}
