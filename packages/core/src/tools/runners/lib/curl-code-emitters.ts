import {
  HttpHeader, HttpRequest, JsonNode, MultipartPart, hasDuplicateKeys, mergeHeaders, splitCookies,
} from './curl-request-model';

export type CurlTarget = 'fetch' | 'python' | 'go' | 'axios' | 'csharp' | 'php';

export interface EmitOptions {
  /** fetch only: async/await instead of a .then() chain. */
  asyncAwait?: boolean;
}

export function emitCode(req: HttpRequest, target: CurlTarget, options: EmitOptions = {}): string {
  switch (target) {
    case 'python': return emitPython(req);
    case 'go': return emitGo(req);
    case 'axios': return emitAxios(req);
    case 'csharp': return emitCsharp(req);
    case 'php': return emitPhp(req);
    default: return emitFetch(req, options.asyncAwait ?? true);
  }
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const isMultipart = (req: HttpRequest) => req.body.kind === 'multipart';
const lower = (s: string) => s.toLowerCase();
const hasHeader = (headers: readonly HttpHeader[], key: string) => headers.some(h => lower(h.key) === key);

/** Comment lines for what the target can't express, so nothing is dropped silently. */
function noteLines(req: HttpRequest, comment: string, lib: string, handled: readonly string[]): string[] {
  const lines: string[] = [];
  const left = req.unsupported.filter(f => !handled.includes(f));
  if (left.length) lines.push(`${comment} Note: ignored ${left.join(', ')} (not converted to ${lib})`);
  if (isMultipart(req) && req.contentType !== undefined) {
    lines.push(`${comment} Note: dropped the Content-Type header; ${lib} sets multipart/form-data with its boundary.`);
  }
  for (const note of req.notes) lines.push(`${comment} Note: ${note}`);
  return lines;
}

const HANDLED_TLS_TIMEOUT = ['-k', '--insecure', '-m', '--max-time'];
const HANDLED_ALL = [...HANDLED_TLS_TIMEOUT, '--connect-timeout'];

/** Headers to send as written: Content-Type left out for multipart (the library adds it with the boundary). */
function plainHeaders(req: HttpRequest): HttpHeader[] {
  return req.headers.filter(h => !(isMultipart(req) && lower(h.key) === 'content-type'));
}

/**
 * Content-Type the code must set itself when none was given: JSON bodies are sent as JSON, other -d bodies as
 * application/x-www-form-urlencoded, which is what curl sends.
 */
function defaultContentType(req: HttpRequest): string | undefined {
  if (req.contentType !== undefined) return undefined;
  if (req.body.kind === 'json') return 'application/json';
  if (req.body.kind === 'raw' || req.body.kind === 'form') return 'application/x-www-form-urlencoded';
  return undefined;
}

const hex = (c: string, width: number) => c.codePointAt(0)!.toString(16).padStart(width, '0');
/** C0 controls, DEL, C1 controls and the Unicode line/paragraph separators. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const CONTROL_G = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

function cStyleEscape(s: string, quote: string, other: (c: string) => string): string {
  return s.replace(/\\/g, '\\\\').split(quote).join(`\\${quote}`)
    .replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')
    .replace(CONTROL_G, other);
}

/** Python str literal. */
export function pyStr(s: string): string {
  return `"${cStyleEscape(s, '"', c => (c.charCodeAt(0) < 0x100 ? `\\x${hex(c, 2)}` : `\\u${hex(c, 4)}`))}"`;
}

/** Go interpreted string literal (\x is a raw byte in Go, so anything past ASCII uses \u). */
export function goStr(s: string): string {
  return `"${cStyleEscape(s, '"', c => (c.charCodeAt(0) < 0x80 ? `\\x${hex(c, 2)}` : `\\u${hex(c, 4)}`))}"`;
}

/** Go raw string when it reads better and is safe (no backtick, no control characters but newline/tab). */
function goBodyStr(s: string): string {
  return !s.includes('`') && !/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/.test(s) && /["\\]/.test(s)
    ? `\`${s}\`` : goStr(s);
}

/** C# regular string literal (\x is variable-length in C#, so controls use \u). */
export function csStr(s: string): string {
  return `"${cStyleEscape(s, '"', c => `\\u${hex(c, 4)}`)}"`;
}

/** PHP literal: single-quoted unless it holds control characters, then double-quoted with escapes. */
export function phpStr(s: string): string {
  if (!CONTROL.test(s)) return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const body = s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$')
    .replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')
    .replace(CONTROL_G, c => (c.charCodeAt(0) < 0x80 ? `\\x${hex(c, 2)}` : `\\u{${hex(c, 1)}}`));
  return `"${body}"`;
}

const jsStr = (s: string) => JSON.stringify(s);

/** Python literal for a JSON value, 4-space indented, numbers kept as written. */
function pyJson(node: JsonNode, indent = ''): string {
  const inner = `${indent}    `;
  switch (node.type) {
    case 'object':
      if (!node.entries.length) return '{}';
      return `{\n${node.entries.map(([k, v]) => `${inner}${pyStr(k)}: ${pyJson(v, inner)}`).join(',\n')},\n${indent}}`;
    case 'array':
      if (!node.items.length) return '[]';
      return `[\n${node.items.map(v => `${inner}${pyJson(v, inner)}`).join(',\n')},\n${indent}]`;
    case 'string': return pyStr(node.value);
    case 'number': return node.raw;
    case 'boolean': return node.value ? 'True' : 'False';
    default: return 'None';
  }
}

const seconds = (n: number) => String(n);
const millis = (n: number) => String(Math.round(n * 1000));

// ---------------------------------------------------------------------------
// JavaScript fetch()
// ---------------------------------------------------------------------------

function emitFetch(req: HttpRequest, asyncAwait: boolean): string {
  const options = fetchOptions(req);
  const call = `fetch(${JSON.stringify(req.url)}${options ? `, ${options}` : ''})`;
  const preamble = [...fetchNotes(req), ...fetchFormLines(req)].join('\n');
  const code = asyncAwait
    ? `const response = await ${call};\n\nif (!response.ok) {\n  throw new Error(\`HTTP \${response.status}: \${response.statusText}\`);\n}\n\nconst data = await response.json();\nconsole.log(data);`
    : `${call}\n  .then((response) => {\n    if (!response.ok) throw new Error(\`HTTP \${response.status}\`);\n    return response.json();\n  })\n  .then((data) => console.log(data));`;
  return preamble ? `${preamble}\n\n${code}` : code;
}

function fetchNotes(req: HttpRequest): string[] {
  const lines: string[] = [];
  if (req.unsupported.length) {
    lines.push(`// Note: ignored ${req.unsupported.join(', ')} (no fetch() equivalent; the browser controls TLS, proxies, certificates and timeouts)`);
  }
  if (isMultipart(req) && hasHeader(req.headers, 'content-type')) {
    lines.push('// Note: dropped the Content-Type header; the browser sets multipart/form-data with its boundary.');
  }
  for (const note of req.notes) lines.push(`// Note: ${note}`);
  return lines;
}

/** `const form = new FormData(); ...` for -F parts; files come from an <input type="file">. */
function fetchFormLines(req: HttpRequest): string[] {
  if (req.body.kind !== 'multipart') return [];
  const lines = ['const form = new FormData();'];
  for (const f of req.body.parts) {
    lines.push(f.file === undefined
      ? `form.append(${JSON.stringify(f.name)}, ${JSON.stringify(f.value)});`
      : `form.append(${JSON.stringify(f.name)}, fileInput.files[0] /* ${f.file.split('*/').join('* /')} */);`);
  }
  if (req.body.parts.some(f => f.file !== undefined)) {
    lines.unshift('// fileInput: an <input type="file"> element holding the file to upload');
  }
  return lines;
}

function fetchOptions(req: HttpRequest): string {
  const headers = plainHeaders(req);
  if (req.auth?.type === 'bearer') headers.push({ key: 'Authorization', value: `Bearer ${req.auth.token}` });
  if (req.auth?.type === 'basic') {
    headers.push({ key: 'Authorization', value: `Basic ${base64Utf8(`${req.auth.user}:${req.auth.password}`)}` });
  }

  // curl sends -d data as POST unless -X overrides it, and fetch() rejects a GET/HEAD with a body.
  const hasBody = req.body.kind !== 'none';
  const method = hasBody && (req.method === 'GET' || req.method === 'HEAD') ? 'POST' : req.method;
  const lines: string[] = [];
  if (method !== 'GET') lines.push(`method: ${JSON.stringify(method)}`);
  if (headers.length) {
    const rendered = headers.map(h => `    ${JSON.stringify(h.key)}: ${JSON.stringify(h.value)}`).join(',\n');
    lines.push(`headers: {\n${rendered}\n  }`);
  }
  if (req.body.kind === 'multipart') {
    lines.push('body: form');
  } else if (req.body.kind !== 'none') {
    const text = req.body.text;
    const trimmed = text.trim();
    let renderedBody = JSON.stringify(text);
    try {
      JSON.parse(trimmed);
      renderedBody = `JSON.stringify(${trimmed})`;
    } catch {
      // Keep non-JSON bodies as a string literal.
    }
    lines.push(`body: ${renderedBody}`);
  }
  if (!lines.length) return '';
  return `{\n  ${lines.join(',\n  ')}\n}`;
}

export function base64Utf8(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

// ---------------------------------------------------------------------------
// Python requests
// ---------------------------------------------------------------------------

function pyPairs(pairs: readonly [string, string][], indent = ''): string {
  if (hasDuplicateKeys(pairs)) {
    return `[\n${pairs.map(([k, v]) => `${indent}    (${pyStr(k)}, ${pyStr(v)}),`).join('\n')}\n${indent}]`;
  }
  return `{\n${pairs.map(([k, v]) => `${indent}    ${pyStr(k)}: ${pyStr(v)},`).join('\n')}\n${indent}}`;
}

function emitPython(req: HttpRequest): string {
  const out: string[] = [...noteLines(req, '#', 'Python requests', HANDLED_ALL)];
  if (out.length) out.push('');
  out.push('import requests', '');
  const args: string[] = [];

  const useParams = !!req.query?.length;
  out.push(`url = ${pyStr(useParams ? req.baseUrl : req.url)}`);
  if (useParams) {
    out.push(`params = ${pyPairs(req.query!)}`);
    args.push('params=params');
  }

  const cookiePairs = req.cookies !== undefined ? splitCookies(req.cookies) : null;
  const headers = mergeHeaders(plainHeaders(req)).filter(h => !(cookiePairs && lower(h.key) === 'cookie'));
  const ct = defaultContentType(req);
  // requests sets these itself for json= and data=dict.
  if (ct && req.body.kind === 'raw') headers.push({ key: 'Content-Type', value: ct });
  if (req.auth?.type === 'bearer') headers.push({ key: 'Authorization', value: `Bearer ${req.auth.token}` });
  if (headers.length) {
    out.push(`headers = ${pyPairs(headers.map(h => [h.key, h.value]))}`);
    args.push('headers=headers');
  }
  if (cookiePairs) {
    out.push(`cookies = ${pyPairs(cookiePairs)}`);
    args.push('cookies=cookies');
  }

  const body = req.body;
  if (body.kind === 'json') {
    out.push(`json_data = ${pyJson(body.value)}`);
    args.push('json=json_data');
  } else if (body.kind === 'form') {
    out.push(`data = ${pyPairs(body.fields)}`);
    args.push('data=data');
  } else if (body.kind === 'raw') {
    // .encode(): requests would send a str body as Latin-1.
    out.push(`data = ${pyStr(body.text)}.encode()`);
    args.push('data=data');
  } else if (body.kind === 'multipart') {
    const fields = body.parts.filter(p => p.file === undefined);
    const files = body.parts.filter(p => p.file !== undefined);
    if (files.length && fields.length) {
      out.push(`data = ${pyPairs(fields.map(p => [p.name, p.value]))}`);
      args.push('data=data');
    }
    // With no file parts, (None, value) tuples in files= still make requests send multipart/form-data.
    const parts = files.length ? files : fields;
    const entry = (p: MultipartPart) => (p.file === undefined
      ? `(None, ${pyStr(p.value)})`
      : `(${pyStr(p.filename!)}, open(${pyStr(p.file)}, "rb")${p.contentType ? `, ${pyStr(p.contentType)}` : ''})`);
    const dup = new Set(parts.map(p => p.name)).size !== parts.length;
    out.push(dup
      ? `files = [\n${parts.map(p => `    (${pyStr(p.name)}, ${entry(p)}),`).join('\n')}\n]`
      : `files = {\n${parts.map(p => `    ${pyStr(p.name)}: ${entry(p)},`).join('\n')}\n}`);
    args.push('files=files');
  }

  if (req.auth?.type === 'basic') args.push(`auth=(${pyStr(req.auth.user)}, ${pyStr(req.auth.password)})`);
  if (req.insecure) args.push('verify=False');
  if (req.connectTimeoutSeconds !== undefined) {
    const read = req.timeoutSeconds !== undefined ? seconds(req.timeoutSeconds) : 'None';
    args.push(`timeout=(${seconds(req.connectTimeoutSeconds)}, ${read})`);
  } else if (req.timeoutSeconds !== undefined) {
    args.push(`timeout=${seconds(req.timeoutSeconds)}`);
  }
  if (req.followRedirects && req.method === 'HEAD') args.push('allow_redirects=True');

  const simple = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(req.method);
  const fn = simple ? `requests.${lower(req.method)}` : 'requests.request';
  const callArgs = [...(simple ? [] : [pyStr(req.method)]), 'url', ...args];
  out.push('');
  out.push(args.length
    ? `response = ${fn}(\n${callArgs.map(a => `    ${a},`).join('\n')}\n)`
    : `response = ${fn}(${callArgs.join(', ')})`);
  out.push('response.raise_for_status()', 'print(response.text)');
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// Go net/http
// ---------------------------------------------------------------------------

const GO_METHODS: Record<string, string> = {
  GET: 'http.MethodGet', POST: 'http.MethodPost', PUT: 'http.MethodPut', PATCH: 'http.MethodPatch',
  DELETE: 'http.MethodDelete', HEAD: 'http.MethodHead', OPTIONS: 'http.MethodOptions',
};

function goDuration(s: number): string {
  return Number.isInteger(s) ? `${s} * time.Second` : `${millis(s)} * time.Millisecond`;
}

function emitGo(req: HttpRequest): string {
  const imports = new Set(['fmt', 'io', 'log', 'net/http']);
  const body: string[] = [];
  const fatal = (indent = '\t') => [`${indent}if err != nil {`, `${indent}\tlog.Fatal(err)`, `${indent}}`];
  let bodyVar = 'nil';
  const b = req.body;
  const hasFiles = b.kind === 'multipart' && b.parts.some(p => p.file !== undefined);

  if (b.kind === 'json' || b.kind === 'raw' || b.kind === 'form') {
    imports.add('strings');
    body.push(`\tbody := strings.NewReader(${goBodyStr(b.text)})`);
    bodyVar = 'body';
  } else if (b.kind === 'multipart') {
    imports.add('bytes').add('mime/multipart');
    body.push('\tbody := &bytes.Buffer{}', '\twriter := multipart.NewWriter(body)');
    for (const p of b.parts) {
      const call = p.file === undefined
        ? `writer.WriteField(${goStr(p.name)}, ${goStr(p.value)})`
        : `addFile(writer, ${goStr(p.name)}, ${goStr(p.file)}, ${goStr(p.filename!)}, ${goStr(p.contentType ?? 'application/octet-stream')})`;
      body.push(`\tif err := ${call}; err != nil {`, '\t\tlog.Fatal(err)', '\t}');
    }
    body.push('\tif err := writer.Close(); err != nil {', '\t\tlog.Fatal(err)', '\t}');
    bodyVar = 'body';
  }
  if (body.length) body.push('');

  const method = GO_METHODS[req.method] ?? goStr(req.method);
  body.push(`\treq, err := http.NewRequest(${method}, ${goStr(req.url)}, ${bodyVar})`, ...fatal());

  const seen = new Set<string>();
  for (const h of plainHeaders(req)) {
    const fn = seen.has(lower(h.key)) ? 'Add' : 'Set';
    seen.add(lower(h.key));
    body.push(`\treq.Header.${fn}(${goStr(h.key)}, ${goStr(h.value)})`);
  }
  const ct = defaultContentType(req);
  if (ct) body.push(`\treq.Header.Set("Content-Type", ${goStr(ct)})`);
  if (b.kind === 'multipart') body.push('\treq.Header.Set("Content-Type", writer.FormDataContentType())');
  if (req.auth?.type === 'basic') body.push(`\treq.SetBasicAuth(${goStr(req.auth.user)}, ${goStr(req.auth.password)})`);
  if (req.auth?.type === 'bearer') body.push(`\treq.Header.Set("Authorization", ${goStr(`Bearer ${req.auth.token}`)})`);

  const client: string[] = [];
  if (req.timeoutSeconds !== undefined) {
    imports.add('time');
    client.push(`\t\tTimeout: ${goDuration(req.timeoutSeconds)},`);
  }
  if (req.insecure) {
    imports.add('crypto/tls');
    client.push('\t\tTransport: &http.Transport{', '\t\t\tTLSClientConfig: &tls.Config{InsecureSkipVerify: true},', '\t\t},');
  }
  body.push('', client.length ? `\tclient := &http.Client{\n${client.join('\n')}\n\t}` : '\tclient := &http.Client{}');
  body.push(
    '\tresp, err := client.Do(req)', ...fatal(), '\tdefer resp.Body.Close()', '',
    '\tdata, err := io.ReadAll(resp.Body)', ...fatal(),
    '\tfmt.Println(resp.Status)', '\tfmt.Println(string(data))',
  );

  const helpers: string[] = [];
  if (hasFiles) {
    imports.add('os').add('net/textproto').add('strings');
    helpers.push(
      '',
      '// addFile adds a file part with its own file name and content type.',
      'func addFile(w *multipart.Writer, field, path, filename, contentType string) error {',
      '\tf, err := os.Open(path)',
      '\tif err != nil {',
      '\t\treturn err',
      '\t}',
      '\tdefer f.Close()',
      '\th := make(textproto.MIMEHeader)',
      '\th.Set("Content-Disposition", fmt.Sprintf(`form-data; name="%s"; filename="%s"`, quoteEscaper.Replace(field), quoteEscaper.Replace(filename)))',
      '\th.Set("Content-Type", contentType)',
      '\tpart, err := w.CreatePart(h)',
      '\tif err != nil {',
      '\t\treturn err',
      '\t}',
      '\t_, err = io.Copy(part, f)',
      '\treturn err',
      '}',
      '',
      'var quoteEscaper = strings.NewReplacer("\\\\", "\\\\\\\\", `"`, "\\\\\\"")',
    );
  }

  const notes = noteLines(req, '//', 'Go net/http', HANDLED_TLS_TIMEOUT);
  return [
    ...notes, ...(notes.length ? [''] : []),
    'package main', '',
    'import (', ...[...imports].sort().map(i => `\t"${i}"`), ')', '',
    'func main() {', ...body, '}', ...helpers,
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Node axios
// ---------------------------------------------------------------------------

function jsObject(pairs: readonly [string, string][], indent: string): string {
  return `{\n${pairs.map(([k, v]) => `${indent}  ${jsStr(k)}: ${jsStr(v)},`).join('\n')}\n${indent}}`;
}

function emitAxios(req: HttpRequest): string {
  const imports = ["import axios from 'axios';"];
  const pre: string[] = [];
  const opts: string[] = [`method: ${jsStr(lower(req.method))}`];

  const useParams = !!req.query?.length && !hasDuplicateKeys(req.query!);
  opts.push(`url: ${jsStr(useParams ? req.baseUrl : req.url)}`);
  if (useParams) opts.push(`params: ${jsObject(req.query!, '  ')}`);

  const headers = mergeHeaders(plainHeaders(req));
  const ct = defaultContentType(req);
  if (ct && req.body.kind === 'raw') headers.push({ key: 'Content-Type', value: ct });
  if (req.auth?.type === 'bearer') headers.push({ key: 'Authorization', value: `Bearer ${req.auth.token}` });
  if (headers.length) opts.push(`headers: ${jsObject(headers.map(h => [h.key, h.value]), '  ')}`);
  if (req.auth?.type === 'basic') {
    opts.push(`auth: { username: ${jsStr(req.auth.user)}, password: ${jsStr(req.auth.password)} }`);
  }

  const b = req.body;
  if (b.kind === 'json') {
    opts.push(`data: ${b.text}`);
  } else if (b.kind === 'form') {
    opts.push(hasDuplicateKeys(b.fields)
      ? `data: new URLSearchParams([\n${b.fields.map(([k, v]) => `    [${jsStr(k)}, ${jsStr(v)}],`).join('\n')}\n  ])`
      : `data: new URLSearchParams(${jsObject(b.fields, '  ')})`);
  } else if (b.kind === 'raw') {
    opts.push(`data: ${jsStr(b.text)}`);
  } else if (b.kind === 'multipart') {
    if (b.parts.some(p => p.file !== undefined)) imports.push("import fs from 'node:fs';");
    imports.push("import FormData from 'form-data';");
    pre.push('const form = new FormData();');
    for (const p of b.parts) {
      if (p.file === undefined) {
        pre.push(`form.append(${jsStr(p.name)}, ${jsStr(p.value)});`);
      } else {
        const meta = [`filename: ${jsStr(p.filename!)}`, ...(p.contentType ? [`contentType: ${jsStr(p.contentType)}`] : [])];
        pre.push(`form.append(${jsStr(p.name)}, fs.createReadStream(${jsStr(p.file)}), { ${meta.join(', ')} });`);
      }
    }
    opts.push('data: form');
  }

  if (req.timeoutSeconds !== undefined) opts.push(`timeout: ${millis(req.timeoutSeconds)}`);
  if (req.insecure) {
    imports.push("import https from 'node:https';");
    opts.push('httpsAgent: new https.Agent({ rejectUnauthorized: false })');
  }

  const notes = noteLines(req, '//', 'axios', HANDLED_TLS_TIMEOUT);
  return [
    ...notes, ...(notes.length ? [''] : []),
    ...imports, '',
    ...pre, ...(pre.length ? [''] : []),
    `const response = await axios({\n  ${opts.join(',\n  ')},\n});`,
    '',
    'console.log(response.status);',
    'console.log(response.data);',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// C# HttpClient (.NET 8, top-level statements)
// ---------------------------------------------------------------------------

const CS_METHODS: Record<string, string> = {
  GET: 'HttpMethod.Get', POST: 'HttpMethod.Post', PUT: 'HttpMethod.Put', PATCH: 'HttpMethod.Patch',
  DELETE: 'HttpMethod.Delete', HEAD: 'HttpMethod.Head', OPTIONS: 'HttpMethod.Options',
};

/** Headers .NET only accepts on HttpContent, not on the request. */
const CS_CONTENT_HEADERS = new Set([
  'allow', 'content-disposition', 'content-encoding', 'content-language', 'content-location', 'content-md5',
  'content-range', 'expires', 'last-modified',
]);

function emitCsharp(req: HttpRequest): string {
  const usings = new Set<string>();
  const out: string[] = [];
  const notes = noteLines(req, '//', 'HttpClient', HANDLED_TLS_TIMEOUT);

  const handler: string[] = [];
  if (req.insecure) {
    handler.push('    ServerCertificateCustomValidationCallback = HttpClientHandler.DangerousAcceptAnyServerCertificateValidator,');
  }
  if (req.compressed) {
    usings.add('System.Net');
    handler.push('    AutomaticDecompression = DecompressionMethods.All,');
  }
  // With UseCookies on, the handler's cookie container replaces a hand-written Cookie header.
  if (req.cookies !== undefined) handler.push('    UseCookies = false,');
  if (handler.length) {
    out.push('var handler = new HttpClientHandler', '{', ...handler, '};', 'using var client = new HttpClient(handler);');
  } else {
    out.push('using var client = new HttpClient();');
  }
  if (req.timeoutSeconds !== undefined) out.push(`client.Timeout = TimeSpan.FromSeconds(${seconds(req.timeoutSeconds)});`);
  out.push('');

  const method = CS_METHODS[req.method] ?? `new HttpMethod(${csStr(req.method)})`;
  out.push(`using var request = new HttpRequestMessage(${method}, ${csStr(req.url)});`);

  const contentHeaders: HttpHeader[] = [];
  for (const h of plainHeaders(req)) {
    const k = lower(h.key);
    if (k === 'content-type' || k === 'content-length') continue;
    if (CS_CONTENT_HEADERS.has(k)) contentHeaders.push(h);
    else out.push(`request.Headers.TryAddWithoutValidation(${csStr(h.key)}, ${csStr(h.value)});`);
  }
  if (req.auth) {
    usings.add('System.Net.Http.Headers');
    if (req.auth.type === 'bearer') {
      out.push(`request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", ${csStr(req.auth.token)});`);
    } else {
      usings.add('System.Text');
      out.push(`var credentials = Convert.ToBase64String(Encoding.UTF8.GetBytes(${csStr(`${req.auth.user}:${req.auth.password}`)}));`);
      out.push('request.Headers.Authorization = new AuthenticationHeaderValue("Basic", credentials);');
    }
  }

  const b = req.body;
  const contentType = req.contentType ?? defaultContentType(req);
  if (b.kind === 'json' || b.kind === 'raw') {
    usings.add('System.Text').add('System.Net.Http.Headers');
    out.push(`request.Content = new StringContent(${csStr(b.text)}, Encoding.UTF8);`);
    out.push(`request.Content.Headers.ContentType = MediaTypeHeaderValue.Parse(${csStr(contentType!)});`);
  } else if (b.kind === 'form') {
    out.push('request.Content = new FormUrlEncodedContent(new KeyValuePair<string, string>[]', '{');
    for (const [k, v] of b.fields) out.push(`    new(${csStr(k)}, ${csStr(v)}),`);
    out.push('});');
    if (req.contentType !== undefined) {
      usings.add('System.Net.Http.Headers');
      out.push(`request.Content.Headers.ContentType = MediaTypeHeaderValue.Parse(${csStr(req.contentType)});`);
    }
  } else if (b.kind === 'multipart') {
    out.push('var form = new MultipartFormDataContent();');
    let n = 0;
    for (const p of b.parts) {
      if (p.file === undefined) {
        out.push(`form.Add(new StringContent(${csStr(p.value)}), ${csStr(p.name)});`);
        continue;
      }
      const v = `file${++n}`;
      out.push(`var ${v} = new StreamContent(File.OpenRead(${csStr(p.file)}));`);
      if (p.contentType) {
        usings.add('System.Net.Http.Headers');
        out.push(`${v}.Headers.ContentType = MediaTypeHeaderValue.Parse(${csStr(p.contentType)});`);
      }
      out.push(`form.Add(${v}, ${csStr(p.name)}, ${csStr(p.filename!)});`);
    }
    out.push('request.Content = form;');
  }
  if (contentHeaders.length) {
    if (b.kind === 'none') {
      notes.push(`// Note: dropped ${contentHeaders.map(h => h.key).join(', ')}; .NET only sends content headers with a body.`);
    } else {
      for (const h of contentHeaders) out.push(`request.Content.Headers.TryAddWithoutValidation(${csStr(h.key)}, ${csStr(h.value)});`);
    }
  }

  out.push(
    '',
    'using var response = await client.SendAsync(request);',
    'var body = await response.Content.ReadAsStringAsync();',
    'Console.WriteLine((int)response.StatusCode);',
    'Console.WriteLine(body);',
  );
  return [
    ...notes, ...(notes.length ? [''] : []),
    ...[...usings].sort().map(u => `using ${u};`), ...(usings.size ? [''] : []),
    ...out,
  ].join('\n');
}

// ---------------------------------------------------------------------------
// PHP curl extension
// ---------------------------------------------------------------------------

function phpArray(pairs: readonly [string, string][], indent: string): string {
  return `[\n${pairs.map(([k, v]) => `${indent}    ${phpStr(k)} => ${phpStr(v)},`).join('\n')}\n${indent}]`;
}

function emitPhp(req: HttpRequest): string {
  const notes = noteLines(req, '//', 'the PHP curl extension', HANDLED_ALL);
  const opts: string[] = ['CURLOPT_RETURNTRANSFER => true'];
  const b = req.body;
  const hasBody = b.kind !== 'none';

  // CURLOPT_POSTFIELDS makes the request a POST; other methods need CURLOPT_CUSTOMREQUEST.
  if (!hasBody && req.method === 'HEAD') opts.push('CURLOPT_NOBODY => true');
  else if (req.method !== (hasBody ? 'POST' : 'GET')) opts.push(`CURLOPT_CUSTOMREQUEST => ${phpStr(req.method)}`);

  const headers = plainHeaders(req).map(h => `${h.key}: ${h.value}`);
  // libcurl itself sends application/x-www-form-urlencoded for string bodies, as the curl tool does.
  if (b.kind === 'json' && req.contentType === undefined) headers.push('Content-Type: application/json');
  if (req.auth?.type === 'bearer') headers.push(`Authorization: Bearer ${req.auth.token}`);
  if (headers.length) opts.push(`CURLOPT_HTTPHEADER => [\n${headers.map(h => `        ${phpStr(h)},`).join('\n')}\n    ]`);

  if (b.kind === 'json' || b.kind === 'raw') {
    opts.push(`CURLOPT_POSTFIELDS => ${phpStr(b.text)}`);
  } else if (b.kind === 'form') {
    opts.push(hasDuplicateKeys(b.fields)
      ? `CURLOPT_POSTFIELDS => ${phpStr(b.text)}`
      : `CURLOPT_POSTFIELDS => http_build_query(${phpArray(b.fields, '    ')})`);
  } else if (b.kind === 'multipart') {
    const names = b.parts.map(p => p.name);
    const dups = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
    if (dups.length) notes.push(`// Note: a PHP array can't repeat a key, so only the last ${dups.join(', ')} part is sent.`);
    const entry = (p: MultipartPart) => {
      if (p.file === undefined) return phpStr(p.value);
      const sameName = p.filename === p.file.split(/[\\/]/).pop();
      if (!p.contentType && sameName) return `new CURLFile(${phpStr(p.file)})`;
      return `new CURLFile(${phpStr(p.file)}, ${p.contentType ? phpStr(p.contentType) : 'null'}, ${phpStr(p.filename!)})`;
    };
    opts.push(`CURLOPT_POSTFIELDS => [\n${b.parts.map(p => `        ${phpStr(p.name)} => ${entry(p)},`).join('\n')}\n    ]`);
  }

  if (req.auth?.type === 'basic') opts.push(`CURLOPT_USERPWD => ${phpStr(`${req.auth.user}:${req.auth.password}`)}`);
  if (req.insecure) opts.push('CURLOPT_SSL_VERIFYPEER => false', 'CURLOPT_SSL_VERIFYHOST => 0');
  if (req.followRedirects) opts.push('CURLOPT_FOLLOWLOCATION => true');
  if (req.compressed) opts.push("CURLOPT_ENCODING => ''");
  if (req.timeoutSeconds !== undefined) opts.push(`CURLOPT_TIMEOUT_MS => ${millis(req.timeoutSeconds)}`);
  if (req.connectTimeoutSeconds !== undefined) opts.push(`CURLOPT_CONNECTTIMEOUT_MS => ${millis(req.connectTimeoutSeconds)}`);

  return [
    '<?php',
    '',
    ...notes, ...(notes.length ? [''] : []),
    `$ch = curl_init(${phpStr(req.url)});`,
    `curl_setopt_array($ch, [\n${opts.map(o => `    ${o},`).join('\n')}\n]);`,
    '',
    '$response = curl_exec($ch);',
    'if ($response === false) {',
    '    throw new RuntimeException(curl_error($ch));',
    '}',
    '$status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);',
    '',
    'echo $status, PHP_EOL;',
    'echo $response, PHP_EOL;',
  ].join('\n');
}
