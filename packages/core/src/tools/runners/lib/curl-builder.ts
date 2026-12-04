// Ported from the website's CurlBuilderService (SmartDevUtils.Client core/services/curl-builder.service.ts), Angular removed.
/** The website's ToolResult shape, kept so the ported services read the same as on the site. */
export interface ToolResult {
  success: boolean;
  output: string;
  error?: string | null;
  metadata?: Record<string, unknown>;
}

export interface CurlBuildParams {
  url: string;
  method: string;
  headers: { key: string; value: string }[];
  body: string;
  authType: 'none' | 'bearer' | 'basic';
  bearerToken?: string;
  basicUser?: string;
  basicPass?: string;
  followRedirects?: boolean;
  verbose?: boolean;
}

/** One -F / --form / --form-string part. `file` is set for `name=@path` and `name=<path`. */
export interface CurlFormField {
  name: string;
  value: string;
  file?: string;
  /** `;type=` of a file part. */
  type?: string;
  /** `;filename=` of a file part (the name sent to the server, when it differs from the path). */
  filename?: string;
}

export interface ParsedCurl {
  url: string;
  method: string;
  headers: { key: string; value: string }[];
  body: string;
  authType: 'none' | 'bearer' | 'basic';
  bearerToken?: string;
  basicUser?: string;
  basicPass?: string;
  /** multipart/form-data parts (-F); `body` is empty when these are present. */
  form?: CurlFormField[];
  /** curl options that were recognised but have no fetch() equivalent (e.g. --insecure). */
  ignored?: string[];
  /** Other caveats about the conversion (file contents curl would read, ...). */
  notes?: string[];
  /** -k / --insecure: skip TLS certificate checks. */
  insecure?: boolean;
  /** -L / --location: follow redirects. */
  followRedirects?: boolean;
  /** --compressed: ask for a compressed response and decode it. */
  compressed?: boolean;
  /** -m / --max-time, in seconds. */
  maxTime?: number;
  /** --connect-timeout, in seconds. */
  connectTimeout?: number;
}

interface CurlParseState {
  method: string;
  headers: { key: string; value: string }[];
  data: string[];
  form: CurlFormField[];
  ignored: string[];
  notes: string[];
  url: string;
  forceGet: boolean;
  bearer?: string;
  /** Every flag seen, short clusters split ("-sSk" adds -s, -S, -k). */
  seen: Set<string>;
  /** Arguments of options that are not otherwise translated (-m 10, --connect-timeout 3). */
  args: Record<string, string>;
}

/** POSIX single-quote a shell word: nothing inside '...' is expanded. */
function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

const addHeader = (st: CurlParseState, raw: string) => {
  const colonIdx = raw.indexOf(':');
  if (colonIdx !== -1) st.headers.push({ key: raw.slice(0, colonIdx).trim(), value: raw.slice(colonIdx + 1).trim() });
};
const hasHeader = (st: CurlParseState, key: string) => st.headers.some(h => h.key.toLowerCase() === key);
const pushData = (st: CurlParseState, v: string) => { st.data.push(v); };
const addIgnored = (st: CurlParseState, flag: string) => { if (!st.ignored.includes(flag)) st.ignored.push(flag); };

/** Percent-encode like curl_easy_escape: everything except A-Z a-z 0-9 - . _ ~ */
function curlEscape(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** --data-urlencode: "content", "=content", "name=content", "@file", "name@file" (curl semantics). */
function pushUrlEncoded(st: CurlParseState, arg: string): void {
  const m = /[=@]/.exec(arg);
  if (m?.[0] === '@') {
    const name = arg.slice(0, m.index);
    const file = arg.slice(m.index + 1);
    st.notes.push(`--data-urlencode reads ${file} from disk; replace FILE_CONTENTS with its URL-encoded contents.`);
    st.data.push(name ? `${name}=FILE_CONTENTS` : 'FILE_CONTENTS');
    return;
  }
  if (!m) { st.data.push(curlEscape(arg)); return; }
  const name = arg.slice(0, m.index);
  const content = curlEscape(arg.slice(m.index + 1));
  st.data.push(name ? `${name}=${content}` : content);
}

/** -F name=value | name=@file[;type=...] | name=<file ; --form-string name=value (always literal). */
function pushForm(st: CurlParseState, arg: string, literal: boolean): void {
  const eq = arg.indexOf('=');
  const name = eq === -1 ? arg : arg.slice(0, eq);
  const value = eq === -1 ? '' : arg.slice(eq + 1);
  if (!literal && (value.startsWith('@') || value.startsWith('<'))) {
    const [path, ...params] = value.slice(1).split(';');
    const field: CurlFormField = { name, value: '', file: path.replace(/^"(.*)"$/, '$1') };
    for (const p of params) {
      const m = /^\s*(type|filename)=(.*)$/i.exec(p);
      if (m) field[m[1].toLowerCase() as 'type' | 'filename'] = m[2].replace(/^"(.*)"$/, '$1');
    }
    st.form.push(field);
  } else {
    st.form.push({ name, value });
  }
  st.method ||= 'POST';
}

/** Flags that take one argument, keyed by every spelling. */
const FLAG_HANDLERS: Record<string, (st: CurlParseState, arg: string) => void> = {};
const defineFlag = (names: string[], fn: (st: CurlParseState, arg: string) => void) => names.forEach(n => { FLAG_HANDLERS[n] = fn; });
defineFlag(['-X', '--request'], (st, a) => { st.method = a.toUpperCase(); });
defineFlag(['-H', '--header'], addHeader);
defineFlag(['-d', '--data', '--data-raw', '--data-binary', '--data-ascii'], pushData);
defineFlag(['--data-urlencode'], pushUrlEncoded);
defineFlag(['--json'], (st, a) => {
  pushData(st, a);
  if (!hasHeader(st, 'content-type')) st.headers.push({ key: 'Content-Type', value: 'application/json' });
  if (!hasHeader(st, 'accept')) st.headers.push({ key: 'Accept', value: 'application/json' });
});
defineFlag(['-F', '--form'], (st, a) => pushForm(st, a, false));
defineFlag(['--form-string'], (st, a) => pushForm(st, a, true));
// synthetic marker decoded later in detectAuth()
defineFlag(['-u', '--user'], (st, a) => { st.headers.push({ key: '__basic_auth__', value: a }); });
defineFlag(['-A', '--user-agent'], (st, a) => { st.headers.push({ key: 'User-Agent', value: a }); });
defineFlag(['-e', '--referer'], (st, a) => { st.headers.push({ key: 'Referer', value: a }); });
defineFlag(['-b', '--cookie'], (st, a) => {
  if (a.includes('=')) st.headers.push({ key: 'Cookie', value: a });
  else addIgnored(st, '--cookie <file>');
});
defineFlag(['--url'], (st, a) => { st.url ||= a; });
defineFlag(['--oauth2-bearer'], (st, a) => { st.bearer = a; });

const NO_ARG_HANDLERS: Record<string, (st: CurlParseState) => void> = {
  '-G': st => { st.forceGet = true; },
  '--get': st => { st.forceGet = true; },
  '-I': st => { st.method ||= 'HEAD'; },
  '--head': st => { st.method ||= 'HEAD'; },
};

/** Other curl options whose next token is an argument (so it must not be mistaken for the URL). */
const FLAGS_WITH_ARG = new Set([
  '-o', '--output', '-m', '--max-time', '--connect-timeout', '-w', '--write-out', '-x', '--proxy',
  '-U', '--proxy-user', '--cacert', '--capath', '-E', '--cert', '--key', '-c', '--cookie-jar',
  '-T', '--upload-file', '-r', '--range', '--retry', '--retry-delay', '--resolve', '--limit-rate',
  '-K', '--config', '--interface', '--max-redirs', '-y', '--speed-time', '-Y', '--speed-limit',
  '--aws-sigv4', '--cert-type', '--key-type', '--ciphers', '--dns-servers',
]);

/** Options that only affect curl's own output or that fetch() already does: dropped without a note. */
const HARMLESS_FLAGS = new Set([
  '-s', '--silent', '-S', '--show-error', '-v', '--verbose', '-L', '--location', '-i', '--include',
  '--compressed', '-f', '--fail', '--fail-with-body', '-g', '--globoff', '-N', '--no-buffer', '-#',
  '--progress-bar', '-q', '--disable', '-O', '--remote-name', '-o', '--output', '-w', '--write-out',
  '--http1.1', '--http2', '--http2-prior-knowledge', '--http3', '-c', '--cookie-jar', '--max-redirs',
]);
const HARMLESS_SHORT = new Set('sSviLfgN#qO'.split(''));

/** Split "-XPOST", "-H'X: y'", "--request=POST" into flag + argument tokens. */
function expandAttachedFlags(tokens: string[]): string[] {
  const out: string[] = [];
  for (const t of tokens) {
    const eq = /^(--[a-z0-9-]+)=([\s\S]*)$/i.exec(t);
    if (eq && (FLAG_HANDLERS[eq[1]] || FLAGS_WITH_ARG.has(eq[1]))) { out.push(eq[1], eq[2]); continue; }
    const short = /^(-[A-Za-z])([\s\S]+)$/.exec(t);
    if (short && (FLAG_HANDLERS[short[1]] || FLAGS_WITH_ARG.has(short[1]))) { out.push(short[1], short[2]); continue; }
    out.push(t);
  }
  return out;
}

export class CurlBuilderService {
  build(params: CurlBuildParams): ToolResult {
    try {
      if (!params.url || !params.url.trim()) {
        return { success: false, output: '', error: 'URL is required.' };
      }

      const flags: string[] = [];

      // Method flag — omit -X for plain GET with no body
      const method = (params.method || 'GET').toUpperCase();
      if (method !== 'GET' || params.body?.trim()) {
        flags.push(`-X ${method}`);
      }

      // Collect all headers so we can check for Content-Type before adding it
      const allHeaders: { key: string; value: string }[] = [...(params.headers ?? [])];

      // Auth headers/flags
      if (params.authType === 'bearer' && params.bearerToken) {
        allHeaders.push({ key: 'Authorization', value: `Bearer ${params.bearerToken}` });
      }

      // Auto-add Content-Type: application/json for JSON bodies
      const body = params.body?.trim() ?? '';
      const isJson = body.startsWith('{') || body.startsWith('[');
      if (isJson) {
        const hasContentType = allHeaders.some(
          h => h.key.toLowerCase() === 'content-type'
        );
        if (!hasContentType) {
          allHeaders.push({ key: 'Content-Type', value: 'application/json' });
        }
      }

      // Single-quote everything user-supplied: inside double quotes the shell would still expand
      // $VAR, $(cmd) and backticks from a header value or URL.
      for (const h of allHeaders) {
        flags.push(`-H ${shellQuote(`${h.key}: ${h.value}`)}`);
      }

      // Basic auth
      if (params.authType === 'basic' && (params.basicUser || params.basicPass)) {
        const user = params.basicUser ?? '';
        const pass = params.basicPass ?? '';
        flags.push(`--user ${shellQuote(`${user}:${pass}`)}`);
      }

      // Body
      if (body) {
        flags.push(`-d ${shellQuote(body)}`);
      }

      // Options
      if (params.followRedirects) {
        flags.push('-L');
      }
      if (params.verbose) {
        flags.push('-v');
      }

      // URL — quote unless it only has shell-safe characters
      const url = params.url.trim();
      const quotedUrl = /^[\w\-./:=@%+,~]+$/.test(url) ? url : shellQuote(url);

      // Build final command
      let output: string;
      if (flags.length === 0) {
        output = `curl ${quotedUrl}`;
      } else {
        const parts = ['curl', ...flags, quotedUrl];
        output = parts.join(' \\\n  ');
      }

      return { success: true, output };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { success: false, output: '', error: message };
    }
  }

  parse(curlCommand: string): ToolResult & { parsed?: ParsedCurl } {
    try {
      const tokens = this._tokenize(curlCommand.trim());
      const { method, headers, body, url, form, ignored, notes, bearer, seen, args } = this.parseTokens(tokens);

      const auth = this.detectAuth(headers);
      if (bearer !== undefined && !headers.some(h => h.key.toLowerCase() === 'authorization')) {
        auth.authType = 'bearer';
        auth.bearerToken = bearer;
      }
      const maxTime = seconds(args['-m'] ?? args['--max-time']);
      const connectTimeout = seconds(args['--connect-timeout']);

      const parsed: ParsedCurl = {
        url,
        method,
        headers,
        body,
        authType: auth.authType,
        ...(auth.bearerToken !== undefined && { bearerToken: auth.bearerToken }),
        ...(auth.basicUser !== undefined && { basicUser: auth.basicUser }),
        ...(auth.basicPass !== undefined && { basicPass: auth.basicPass }),
        ...(form.length > 0 && { form }),
        ...(ignored.length > 0 && { ignored }),
        ...(notes.length > 0 && { notes }),
        ...((seen.has('-k') || seen.has('--insecure')) && { insecure: true }),
        ...((seen.has('-L') || seen.has('--location')) && { followRedirects: true }),
        ...(seen.has('--compressed') && { compressed: true }),
        ...(maxTime !== undefined && { maxTime }),
        ...(connectTimeout !== undefined && { connectTimeout }),
      };

      return {
        success: true,
        output: this.buildParseOutput(parsed),
        parsed,
        metadata: { parsed },
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { success: false, output: '', error: message };
    }
  }

  /** Walk curl tokens into method / headers / body / url (basic-auth stored as a synthetic header). */
  private parseTokens(rawTokens: string[]): {
    method: string; headers: { key: string; value: string }[]; body: string; url: string;
    form: CurlFormField[]; ignored: string[]; notes: string[];
    bearer?: string; seen: Set<string>; args: Record<string, string>;
  } {
    const tokens = expandAttachedFlags(rawTokens);
    let i = /^curl(\.exe)?$/i.test(tokens[0] ?? '') ? 1 : 0;
    const st: CurlParseState = {
      method: '', headers: [], data: [], form: [], ignored: [], notes: [], url: '', forceGet: false, seen: new Set(), args: {},
    };

    while (i < tokens.length) {
      const tok = tokens[i];
      const handler = FLAG_HANDLERS[tok];
      if (handler) {
        handler(st, tokens[i + 1] ?? '');
        i++; // consumed the flag's argument
      } else if (NO_ARG_HANDLERS[tok]) {
        NO_ARG_HANDLERS[tok](st);
      } else if (FLAGS_WITH_ARG.has(tok)) {
        if (!HARMLESS_FLAGS.has(tok)) addIgnored(st, tok);
        st.args[tok] = tokens[i + 1] ?? '';
        i++; // e.g. "-o out.json": the argument is not the URL
      } else if (tok.startsWith('-') && tok.length > 1) {
        this.noteUnknownFlag(st, tok);
      } else if (!st.url) {
        st.url = tok;
      }
      i++;
    }

    let body = st.data.join('&');
    let url = st.url;
    if (st.forceGet && body) {
      url += (url.includes('?') ? '&' : '?') + body;
      body = '';
    }
    // curl sends POST when data is given without -X
    let method = st.method;
    if (!method) method = body ? 'POST' : 'GET';
    return {
      method, headers: st.headers, body, url, form: st.form, ignored: st.ignored, notes: st.notes,
      bearer: st.bearer, seen: st.seen, args: st.args,
    };
  }

  /** Record an option we don't translate, unless it is harmless ("-sSL" is split into letters). */
  private noteUnknownFlag(st: CurlParseState, tok: string): void {
    st.seen.add(tok);
    if (HARMLESS_FLAGS.has(tok)) return;
    if (/^-[A-Za-z#]{2,}$/.test(tok)) {
      for (const c of tok.slice(1)) {
        st.seen.add(`-${c}`);
        if (NO_ARG_HANDLERS[`-${c}`]) NO_ARG_HANDLERS[`-${c}`](st);
        else if (!HARMLESS_SHORT.has(c)) addIgnored(st, `-${c}`);
      }
      return;
    }
    addIgnored(st, tok);
  }

  /** Resolve auth from the synthetic basic-auth marker and/or an Authorization header. */
  private detectAuth(headers: { key: string; value: string }[]): { authType: 'none' | 'bearer' | 'basic'; bearerToken?: string; basicUser?: string; basicPass?: string } {
    let authType: 'none' | 'bearer' | 'basic' = 'none';
    let bearerToken: string | undefined;
    let basicUser: string | undefined;
    let basicPass: string | undefined;

    const basicIdx = headers.findIndex(h => h.key === '__basic_auth__');
    if (basicIdx !== -1) {
      const raw = headers[basicIdx].value;
      const colonIdx = raw.indexOf(':');
      basicUser = colonIdx !== -1 ? raw.slice(0, colonIdx) : raw;
      basicPass = colonIdx !== -1 ? raw.slice(colonIdx + 1) : '';
      headers.splice(basicIdx, 1);
      authType = 'basic';
    }

    const authHeader = headers.find(h => h.key.toLowerCase() === 'authorization');
    if (authHeader) {
      const val = authHeader.value;
      if (val.toLowerCase().startsWith('bearer ')) {
        bearerToken = val.slice(7).trim();
        authType = 'bearer';
      } else if (val.toLowerCase().startsWith('basic ')) {
        authType = 'basic';
        try {
          const decoded = atob(val.slice(6).trim());
          const colonIdx = decoded.indexOf(':');
          basicUser = colonIdx !== -1 ? decoded.slice(0, colonIdx) : decoded;
          basicPass = colonIdx !== -1 ? decoded.slice(colonIdx + 1) : '';
        } catch {
          // ignore decoding failure
        }
      }
    }
    return { authType, bearerToken, basicUser, basicPass };
  }

  /** Render the human-readable parse summary. */
  private buildParseOutput(parsed: ParsedCurl): string {
    const lines: string[] = [];
    lines.push(
      `URL:     ${parsed.url || '(none)'}`,
      `Method:  ${parsed.method}`,
    );

    if (parsed.authType === 'bearer') {
      lines.push(`Auth:    Bearer ${parsed.bearerToken ?? ''}`);
    } else if (parsed.authType === 'basic') {
      lines.push(`Auth:    Basic ${parsed.basicUser ?? ''}:${parsed.basicPass ?? ''}`);
    } else {
      lines.push(`Auth:    none`);
    }

    if (parsed.headers.length > 0) {
      lines.push(
        '',
        'Headers:',
      );
      for (const h of parsed.headers) {
        lines.push(`  ${h.key}: ${h.value}`);
      }
    }

    if (parsed.body) {
      lines.push(
        '',
        'Body:',
        `  ${parsed.body}`,
      );
    }

    if (parsed.form?.length) {
      lines.push('', 'Form (multipart/form-data):');
      for (const f of parsed.form) lines.push(`  ${f.name}: ${f.file !== undefined ? `<file ${f.file}>` : f.value}`);
    }
    if (parsed.ignored?.length) {
      lines.push('', `Ignored:  ${parsed.ignored.join(', ')}`);
    }
    for (const n of parsed.notes ?? []) lines.push(`Note:     ${n}`);
    return lines.join('\n');
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Split a shell command into words. Handles POSIX/bash quoting ('...', "...", $'...', \-escapes,
   * \ / ` line continuations) and Windows cmd.exe quoting as produced by Chrome's
   * "Copy as cURL (cmd)" (^-escapes, ^ line continuations, then MSVCRT argument splitting).
   */
  private _tokenize(input: string): string[] {
    return isCmdStyle(input) ? tokenizeCmd(input) : tokenizePosix(input);
  }
}

/** A non-negative number of seconds, or undefined. */
function seconds(arg: string | undefined): number | undefined {
  if (arg === undefined || !/^\d*\.?\d+$/.test(arg.trim())) return undefined;
  return Number(arg);
}

/** Chrome "Copy as cURL (cmd)" escapes quotes as ^" and continues lines with a trailing ^. */
function isCmdStyle(input: string): boolean {
  return /(?:^|\s)\^"/.test(input) || /\^\r?\n/.test(input);
}

function tokenizePosix(input: string): string[] {
  // Line continuations: bash \ and PowerShell `
  const s = input.replace(/(?:\\|`)\r?\n\s*/g, ' ');
  const tokens: string[] = [];
  let current = '';
  let inToken = false;
  let i = 0;

  while (i < s.length) {
    const ch = s[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      if (inToken) {
        tokens.push(current);
        current = '';
        inToken = false;
      }
      i++;
      continue;
    }
    inToken = true;

    if (ch === '\\' && i + 1 < s.length) {
      current += s[i + 1];
      i += 2;
    } else if (ch === '$' && s[i + 1] === "'") {
      const { value, end } = readAnsiC(s, i + 2);
      current += value;
      i = end;
    } else if (ch === '"') {
      // Inside "...", a backslash only escapes $ ` " \ (bash); otherwise it is literal.
      i++;
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && i + 1 < s.length && '$`"\\'.includes(s[i + 1])) i++;
        current += s[i];
        i++;
      }
      i++;
    } else if (ch === "'") {
      i++;
      while (i < s.length && s[i] !== "'") current += s[i++];
      i++;
    } else {
      current += ch;
      i++;
    }
  }
  if (inToken) tokens.push(current);
  return tokens;
}

const ANSI_C_SIMPLE: Record<string, string> = {
  a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v',
  '\\': '\\', "'": "'", '"': '"', '?': '?',
};

/** Read a bash $'...' string starting just after the opening quote; returns the text and the index after the closing quote. */
function readAnsiC(s: string, start: number): { value: string; end: number } {
  let value = '';
  let bytes: number[] = [];
  const flush = () => {
    if (bytes.length) value += new TextDecoder().decode(new Uint8Array(bytes));
    bytes = [];
  };
  let i = start;
  while (i < s.length && s[i] !== "'") {
    if (s[i] !== '\\' || i + 1 >= s.length) { flush(); value += s[i++]; continue; }
    const rest = s.slice(i + 1);
    const hex = /^x([0-9a-fA-F]{1,2})/.exec(rest);
    const oct = /^([0-7]{1,3})/.exec(rest);
    const uni = /^(?:u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8}))/.exec(rest);
    if (hex || oct) {
      // \xHH and \NNN are raw bytes: consecutive ones may form one UTF-8 character.
      bytes.push(hex ? parseInt(hex[1], 16) : parseInt(oct![1], 8) & 0xff);
      i += 1 + (hex ? hex[0].length : oct![0].length);
      continue;
    }
    flush();
    if (uni) {
      value += String.fromCodePoint(parseInt(uni[1] ?? uni[2], 16));
      i += 1 + uni[0].length;
    } else if (ANSI_C_SIMPLE[rest[0]] !== undefined) {
      value += ANSI_C_SIMPLE[rest[0]];
      i += 2;
    } else {
      value += '\\' + rest[0];
      i += 2;
    }
  }
  flush();
  return { value, end: i + 1 };
}

/** cmd.exe layer (^X -> X outside "...") followed by MSVCRT argv splitting (what curl.exe sees). */
function tokenizeCmd(input: string): string[] {
  const text = input.replace(/\^\r?\n\s*/g, ' ');
  let s = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { quoted = !quoted; s += c; }
    else if (c === '^' && !quoted && i + 1 < text.length) s += text[++i];
    else s += c;
  }

  const tokens: string[] = [];
  let cur = '';
  let inToken = false;
  let inQuotes = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (!inQuotes && /\s/.test(c)) {
      if (inToken) { tokens.push(cur); cur = ''; inToken = false; }
      continue;
    }
    inToken = true;
    if (c === '\\') {
      let n = 0;
      while (s[i + n] === '\\') n++;
      if (s[i + n] === '"') {
        cur += '\\'.repeat(n >> 1);
        if (n % 2) { cur += '"'; i += n; } else i += n - 1; // even: the quote is processed next
      } else {
        cur += '\\'.repeat(n);
        i += n - 1;
      }
    } else if (c === '"') {
      if (inQuotes && s[i + 1] === '"') { cur += '"'; i++; } else inQuotes = !inQuotes;
    } else {
      cur += c;
    }
  }
  if (inToken) tokens.push(cur);
  return tokens;
}
