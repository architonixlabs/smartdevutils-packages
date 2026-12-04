// Vectors and expected outputs from the website's own tests (curl-fetch-converter, curl-code-emitters and
// curl-builder vitests), run against the ported modules, plus runner-level checks for every mode.
import { describe, expect, it } from 'vitest'
import { runner } from './curl-fetch-converter'
import { CurlBuilderService } from './lib/curl-builder'
import { CURL_TARGET_MODES, CurlFetchConverter, jsLiteralToJson } from './lib/curl-fetch-converter'
import { CurlTarget, csStr, goStr, phpStr, pyStr } from './lib/curl-code-emitters'
import { parseJson, toRequestModel } from './lib/curl-request-model'

const run = (input: string, mode?: string, options?: Record<string, unknown>) =>
  runner.run(input, { mode, options }) as { output: string; error?: string }

describe('curl-fetch-converter runner', () => {
  const BASIC_CMD = `curl -u 'ada:s3cret' https://api.example.com/me`

  it('defaults to cURL to fetch with async/await', () => {
    expect(runner.spec.defaultMode).toBe('curl-to-fetch')
    expect(runner.spec.modes.map((m) => m.id)).toEqual([...Object.keys(CURL_TARGET_MODES), 'fetch-to-curl'])
    const r = run(BASIC_CMD)
    expect(r.error).toBeUndefined()
    expect(r.output).toContain('await fetch(')
  })

  it('switches fetch to a .then() chain with asyncAwait: false', () => {
    expect(run(BASIC_CMD, 'curl-to-fetch', { asyncAwait: false }).output).toContain('.then(')
  })

  it('converts to each language', () => {
    expect(run(BASIC_CMD, 'curl-to-python').output).toContain('auth=("ada", "s3cret")')
    expect(run(BASIC_CMD, 'curl-to-go').output).toContain('req.SetBasicAuth("ada", "s3cret")')
    expect(run(BASIC_CMD, 'curl-to-axios').output).toContain('auth: { username: "ada", password: "s3cret" }')
    expect(run(BASIC_CMD, 'curl-to-csharp').output).toContain('AuthenticationHeaderValue("Basic", credentials)')
    expect(run(BASIC_CMD, 'curl-to-php').output).toContain('CURLOPT_USERPWD')
  })

  it('gives the exact fetch() code the website shows', () => {
    expect(run('curl https://api.example.com/items -H "Accept: application/json"').output).toBe(
      new CurlFetchConverter().curlToCode('curl https://api.example.com/items -H "Accept: application/json"', 'fetch').output,
    )
  })

  it('converts fetch back to cURL exactly', () => {
    expect(run(`fetch("https://api.example.com/users", { method: "POST", headers: { "Accept": "application/json" }, body: JSON.stringify({ name: "Ada" }) })`, 'fetch-to-curl').output).toBe(
      [
        'curl',
        '-X POST',
        "-H 'Accept: application/json'",
        "-H 'Content-Type: application/json'",
        `-d '{"name":"Ada"}'`,
        'https://api.example.com/users',
      ].join(' \\\n  '),
    )
    expect(run('fetch("https://example.com")', 'fetch-to-curl').output).toBe('curl https://example.com')
  })

  it('returns the website errors', () => {
    expect(run('fetch("https://x.example")')).toEqual({
      output: '',
      error: 'This looks like a fetch() call. Switch to the Fetch → cURL mode to convert it.',
    })
    expect(run('curl -s', 'curl-to-go')).toEqual({ output: '', error: 'The cURL command does not contain a URL.' })
    expect(run('fetch(apiUrl)', 'fetch-to-curl')).toEqual({ output: '', error: 'Could not find a literal URL in fetch(...).' })
    expect(run('', 'curl-to-python').error).toBe('The cURL command does not contain a URL.')
    expect(run('x', 'nope').error).toMatch(/Unknown mode/)
  })
})

const converter = new CurlFetchConverter(new CurlBuilderService());
const svc = new CurlBuilderService();

describe('CurlFetchConverter', () => {
  it('converts a cURL JSON request to fetch', () => {
    const result = converter.curlToFetch(`curl -X POST https://api.example.com/users -H "Content-Type: application/json" -d '{"name":"Ada"}'`);
    expect(result.success).toBe(true);
    expect(result.output).toContain('await fetch("https://api.example.com/users"');
    expect(result.output).toContain('method: "POST"');
    expect(result.output).toContain('JSON.stringify({"name":"Ada"})');
  });

  it('converts a simple fetch call to cURL', () => {
    const result = converter.fetchToCurl(`fetch("https://api.example.com/users", { method: "POST", headers: { "Accept": "application/json" } })`);
    expect(result.success).toBe(true);
    expect(result.output).toContain('curl');
    expect(result.output).toContain('-X POST');
    expect(result.output).toContain('Accept: application/json');
  });

  it('rejects dynamic fetch URLs', () => {
    expect(converter.fetchToCurl('fetch(apiUrl)').success).toBe(false);
  });

  it('emits the Authorization header once when cURL already sets it', () => {
    const result = converter.curlToFetch(`curl -X POST https://api.example.com/v1/orders -H 'Content-Type: application/json' -H 'Authorization: Bearer <token>' -d '{"sku":"A-42","qty":2}'`);
    expect(result.output.match(/"Authorization"/gi)).toHaveLength(1);
  });

  it('turns -u into a Basic Authorization header', () => {
    const result = converter.curlToFetch('curl -u user:pass https://x.example');
    expect(result.output).toContain(`"Authorization": "Basic ${btoa('user:pass')}"`);
  });

  it('uses POST when -d is given without -X, as curl does', () => {
    const result = converter.curlToFetch('curl https://x.example -d "a=1&b=2"');
    expect(result.output).toContain('method: "POST"');
  });

  it('explains when a fetch() call is pasted into cURL mode', () => {
    const result = converter.curlToFetch('fetch("https://x.example")');
    expect(result.success).toBe(false);
    expect(result.error).toContain('Fetch');
  });

  it('keeps a JSON.stringify(object literal) body', () => {
    const result = converter.fetchToCurl(`fetch('https://api.example.com/v1/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sku: 'A-42', qty: 2, tags: ['x',], }) })`);
    expect(result.output).toContain(`-d '{"sku":"A-42","qty":2,"tags":["x"]}'`);
    expect(result.output).toContain('-X POST');
  });

  it('keeps escaped quotes in string bodies', () => {
    const result = converter.fetchToCurl('fetch("https://x.example", { method: "POST", body: "{\\"name\\":\\"Ada\\"}" })');
    expect(result.output).toContain(`-d '{"name":"Ada"}'`);
  });

  it('reads headers past nested braces and brace characters in values', () => {
    const result = converter.fetchToCurl(`fetch('https://x.example', { headers: { 'X-A': '{x}', 'X-B': 'b' }, method: 'PUT' })`);
    expect(result.output).toContain('X-A: {x}');
    expect(result.output).toContain('X-B: b');
    expect(result.output).toContain('-X PUT');
  });

  it('passes a non-literal body through as written', () => {
    const result = converter.fetchToCurl(`fetch('https://x.example', { method: 'POST', body: JSON.stringify(payload) })`);
    expect(result.output).toContain("-d 'payload'");
  });
});

describe('jsLiteralToJson', () => {
  it('converts object literals without evaluating them', () => {
    expect(jsLiteralToJson("{ a: 'x', 'b': [1, true, null,], }")).toBe('{ "a": "x", "b": [1, true, null] }');
    expect(jsLiteralToJson('{ a: someVar }')).toBeNull();
    expect(jsLiteralToJson('`hi ${x}`')).toBeNull();
  });
});

describe('CurlFetchConverter: curl option coverage', () => {
  it('turns -F parts into FormData with no Content-Type header', () => {
    const out = converter.curlToFetch('curl https://x.example/upload -H "Content-Type: multipart/form-data" -F "file=@report.pdf;type=application/pdf" -F "name=Q4"').output;
    expect(out).toContain('const form = new FormData();');
    expect(out).toContain('form.append("file", fileInput.files[0] /* report.pdf */);');
    expect(out).toContain('form.append("name", "Q4");');
    expect(out).toContain('body: form');
    expect(out).toContain('method: "POST"');
    expect(out).not.toContain('"Content-Type"');
    expect(out).not.toContain('file=@report.pdf');
  });

  it('keeps --form-string values literal', () => {
    const out = converter.curlToFetch(`curl https://x.example --form-string 'note=@not-a-file'`).output;
    expect(out).toContain('form.append("note", "@not-a-file");');
  });

  it('percent-encodes --data-urlencode and moves it to the query with -G', () => {
    const out = converter.curlToFetch('curl -G https://x.example/search --data-urlencode "q=a b&c" -d limit=10').output;
    expect(out).toContain('fetch("https://x.example/search?q=a%20b%26c&limit=10")');
    expect(out).not.toContain('method:');
  });

  it('follows curl --data-urlencode forms (=content, content, name@file)', () => {
    expect(converter.curlToFetch(`curl https://x.example --data-urlencode '=a&b'`).output).toContain('body: "a%26b"');
    expect(converter.curlToFetch(`curl https://x.example --data-urlencode "it's (ok)"`).output).toContain('body: "it%27s%20%28ok%29"');
    const file = converter.curlToFetch('curl https://x.example --data-urlencode "msg@body.txt"').output;
    expect(file).toContain('// Note: --data-urlencode reads body.txt');
    expect(file).toContain('body: "msg=FILE_CONTENTS"');
  });

  it("decodes bash $'...' strings from Chrome's Copy as cURL (bash)", () => {
    const out = converter.curlToFetch(String.raw`curl 'https://x.example/api' -H 'content-type: application/json' --data-raw $'{"note":"it\'s ok","path":"C:\\\\tmp","t":"\u00e9\x41\xc3\xa9"}'`).output;
    expect(out).toContain(String.raw`JSON.stringify({"note":"it's ok","path":"C:\\tmp","t":"` + '\u00e9A\u00e9"})');
    const text = converter.curlToFetch(String.raw`curl https://x.example --data-raw $'a\tb\nc \"q\"'`).output;
    expect(text).toContain(String.raw`body: "a\tb\nc \"q\""`);
  });

  it("unescapes Chrome's Copy as cURL (cmd) quoting", () => {
    const cmd = [
      'curl ^"https://x.example/api?a=1^&b=50^%^" ^',
      '  -H ^"accept: */*^" ^',
      '  -H ^"content-type: application/json^" ^',
      String.raw`  --data-raw ^"^{^\^"note^\^":^\^"it's ^^ ok^\^"^}^"`,
    ].join('\r\n');
    const out = converter.curlToFetch(cmd).output;
    expect(out).toContain('fetch("https://x.example/api?a=1&b=50%"');
    expect(out).toContain('"accept": "*/*"');
    expect(out).toContain(`JSON.stringify({"note":"it's ^ ok"})`);
  });

  it('handles plain double-quoted cmd commands with ^ continuations', () => {
    const out = converter.curlToFetch('curl.exe "https://x.example" ^\n  -H "X-A: b"').output;
    expect(out).toContain('fetch("https://x.example"');
    expect(out).toContain('"X-A": "b"');
  });

  it('explains when PowerShell is pasted', () => {
    const r = converter.curlToFetch('$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession\nInvoke-WebRequest -Uri "https://x.example"');
    expect(r.success).toBe(false);
    expect(r.error).toContain('PowerShell');
  });

  it('reports options fetch() cannot express instead of dropping them', () => {
    const out = converter.curlToFetch('curl -sSk --cert client.pem --proxy http://proxy.local:8080 -L https://x.example').output;
    expect(out.startsWith('// Note: ignored -k, --cert, --proxy')).toBe(true);
    expect(out).not.toContain('-s,');
    expect(out).not.toContain('-L');
    expect(converter.curlToFetch('curl -sL https://x.example').output.startsWith('const response')).toBe(true);
  });
});


const code = (cmd: string, target: CurlTarget) => {
  const r = converter.curlToCode(cmd, target);
  expect(r.success, r.error ?? undefined).toBe(true);
  return r.output;
};
const model = (cmd: string) => toRequestModel(svc.parse(cmd).parsed!);

const GET = `curl "https://api.example.com/items?page=1&tag=a%20b" -H "Accept: application/json" -H "X-Trace: 1"`;
const JSON_POST = `curl -X POST https://api.example.com/users -H "Content-Type: application/json" -d '{"name":"Ada","big":12345678901234567890,"ok":true,"none":null,"n":1.10}'`;
const FORM = 'curl https://api.example.com/login -d "user=ada&pass=p%40ss+word"';
const MULTIPART = 'curl https://api.example.com/upload -H "Content-Type: multipart/form-data" -F "file=@docs/report.pdf;type=application/pdf" -F "name=Q4"';
const BASIC = `curl -u 'ada:s3cret' https://api.example.com/me`;
const INSECURE = 'curl -k https://self-signed.local/health';
// Body: say "hi" \ back<newline>line2 é 中 😀 $x
const TRICKY = String.raw`curl -X PUT https://api.example.com/notes -H 'Content-Type: text/plain' --data-raw $'say "hi" \\ back\nline2 \u00e9 \u4e2d \U0001F600 $x'`;
const TRICKY_TEXT = 'say "hi" \\ back\nline2 \u00e9 \u4e2d \u{1F600} $x';

describe('request model', () => {
  it('turns a curl command into a neutral request', () => {
    const m = model(`curl -sSkL --compressed -m 2.5 --connect-timeout 3 -u ada:pw -b "sid=1" -A "Bot/1" "https://x.example/a?q=1#top" -d "a=1"`);
    expect(m).toMatchObject({
      method: 'POST', url: 'https://x.example/a?q=1#top', baseUrl: 'https://x.example/a', query: [['q', '1']],
      auth: { type: 'basic', user: 'ada', password: 'pw' }, cookies: 'sid=1', userAgent: 'Bot/1',
      insecure: true, followRedirects: true, compressed: true, timeoutSeconds: 2.5, connectTimeoutSeconds: 3,
      body: { kind: 'form', fields: [['a', '1']] },
    });
    expect(m.unsupported).toEqual(['-k', '-m', '--connect-timeout']);
  });

  it('classifies bodies', () => {
    expect(model(JSON_POST).body.kind).toBe('json');
    expect(model('curl https://x.example -d "{not json"').body.kind).toBe('raw');
    expect(model('curl https://x.example -H "Content-Type: text/csv" -d "a=1"').body.kind).toBe('raw');
    expect(model(MULTIPART).body).toEqual({
      kind: 'multipart',
      parts: [
        { name: 'file', value: '', file: 'docs/report.pdf', filename: 'report.pdf', contentType: 'application/pdf' },
        { name: 'name', value: 'Q4' },
      ],
    });
  });

  it('keeps a query it cannot re-encode exactly in the URL', () => {
    expect(model('curl "https://x.example/?a=50%&b"').query).toBeNull();
  });

  it('keeps --oauth2-bearer as bearer auth', () => {
    expect(model('curl --oauth2-bearer t0k https://x.example').auth).toEqual({ type: 'bearer', token: 't0k' });
    expect(code('curl --oauth2-bearer t0k https://x.example', 'fetch')).toContain('"Authorization": "Bearer t0k"');
  });

  it('keeps JSON number text as written', () => {
    expect(parseJson('{"a":[1.10,12345678901234567890,-2e3]}')).toEqual({
      type: 'object',
      entries: [['a', { type: 'array', items: [{ type: 'number', raw: '1.10' }, { type: 'number', raw: '12345678901234567890' }, { type: 'number', raw: '-2e3' }] }]],
    });
  });
});

describe('string literals', () => {
  it('escapes quotes, backslashes, newlines and controls; keeps unicode', () => {
    expect(pyStr(TRICKY_TEXT)).toBe(String.raw`"say \"hi\" \\ back\nline2 ` + '\u00e9 \u4e2d \u{1F600} $x"');
    expect(goStr('a"b\\c\n\u0001\u0085')).toBe(String.raw`"a\"b\\c\n\x01\u0085"`);
    expect(csStr('a"b\\c\n\u0001')).toBe(String.raw`"a\"b\\c\n\u0001"`);
    expect(phpStr(`it's C:\\x $y`)).toBe(String.raw`'it\'s C:\\x $y'`);
    expect(phpStr('a\n$b"')).toBe(String.raw`"a\n\$b\""`);
  });
});

describe('Python requests', () => {
  it('GET with headers and query params', () => {
    const out = code(GET, 'python');
    expect(out).toContain('import requests');
    expect(out).toContain('url = "https://api.example.com/items"');
    expect(out).toContain('params = {\n    "page": "1",\n    "tag": "a b",\n}');
    expect(out).toContain('    "Accept": "application/json",');
    expect(out).toContain('response = requests.get(\n    url,\n    params=params,\n    headers=headers,\n)');
    expect(out).toContain('response.raise_for_status()');
  });

  it('JSON POST as json= with Python literals', () => {
    const out = code(JSON_POST, 'python');
    expect(out).toContain('json_data = {\n    "name": "Ada",\n    "big": 12345678901234567890,\n    "ok": True,\n    "none": None,\n    "n": 1.10,\n}');
    expect(out).toContain('requests.post(');
    expect(out).toContain('    json=json_data,');
  });

  it('form-urlencoded as a data dict', () => {
    expect(code(FORM, 'python')).toContain('data = {\n    "user": "ada",\n    "pass": "p@ss word",\n}');
  });

  it('multipart with a file as files=', () => {
    const out = code(MULTIPART, 'python');
    expect(out).toContain('"file": ("report.pdf", open("docs/report.pdf", "rb"), "application/pdf"),');
    expect(out).toContain('data = {\n    "name": "Q4",\n}');
    expect(out).toContain('    files=files,');
    expect(out).toContain('# Note: dropped the Content-Type header');
    expect(out).not.toMatch(/"Content-Type": "multipart/);
  });

  it('multipart without files still sends multipart', () => {
    expect(code('curl https://x.example -F a=1', 'python')).toContain('"a": (None, "1"),');
  });

  it('basic auth, -k and timeouts', () => {
    expect(code(BASIC, 'python')).toContain('auth=("ada", "s3cret"),');
    const out = code(`${INSECURE} -m 10 --connect-timeout 2`, 'python');
    expect(out).toContain('verify=False,');
    expect(out).toContain('timeout=(2, 10),');
    expect(out).not.toContain('Note');
  });

  it('escapes a tricky body', () => {
    expect(code(TRICKY, 'python')).toContain(`data = ${pyStr(TRICKY_TEXT)}.encode()`);
    expect(code(TRICKY, 'python')).toContain('requests.put(');
  });

  it('uses requests.request for other methods and notes what it skips', () => {
    const out = code('curl -X PURGE --proxy http://p:1 https://x.example', 'python');
    expect(out).toContain('response = requests.request("PURGE", url)');
    expect(out.startsWith('# Note: ignored --proxy (not converted to Python requests)')).toBe(true);
  });
});

describe('Go net/http', () => {
  it('GET with headers', () => {
    const out = code(GET, 'go');
    expect(out).toContain('package main');
    expect(out).toContain('req, err := http.NewRequest(http.MethodGet, "https://api.example.com/items?page=1&tag=a%20b", nil)');
    expect(out).toContain('req.Header.Set("Accept", "application/json")');
    expect(out).toContain('\t"net/http"\n');
    expect(out).not.toContain('"strings"');
  });

  it('JSON POST', () => {
    const out = code(JSON_POST, 'go');
    expect(out).toContain('body := strings.NewReader(`{"name":"Ada","big":12345678901234567890,"ok":true,"none":null,"n":1.10}`)');
    expect(out).toContain('http.NewRequest(http.MethodPost, "https://api.example.com/users", body)');
    expect(out).toContain('\t"strings"\n');
  });

  it('form-urlencoded with the curl Content-Type', () => {
    const out = code(FORM, 'go');
    expect(out).toContain('strings.NewReader("user=ada&pass=p%40ss+word")');
    expect(out).toContain('req.Header.Set("Content-Type", "application/x-www-form-urlencoded")');
  });

  it('multipart with a file through multipart.Writer', () => {
    const out = code(MULTIPART, 'go');
    expect(out).toContain('writer := multipart.NewWriter(body)');
    expect(out).toContain('addFile(writer, "file", "docs/report.pdf", "report.pdf", "application/pdf")');
    expect(out).toContain('writer.WriteField("name", "Q4")');
    expect(out).toContain('req.Header.Set("Content-Type", writer.FormDataContentType())');
    expect(out).toContain('func addFile(w *multipart.Writer');
    for (const imp of ['bytes', 'mime/multipart', 'net/textproto', 'os', 'strings']) expect(out).toContain(`\t"${imp}"\n`);
    expect(out).not.toContain('"multipart/form-data"');
  });

  it('basic auth, -k and timeout', () => {
    expect(code(BASIC, 'go')).toContain('req.SetBasicAuth("ada", "s3cret")');
    const out = code(`${INSECURE} -m 2.5 --connect-timeout 1`, 'go');
    expect(out).toContain('TLSClientConfig: &tls.Config{InsecureSkipVerify: true},');
    expect(out).toContain('Timeout: 2500 * time.Millisecond,');
    expect(out).toContain('\t"crypto/tls"\n');
    expect(out.startsWith('// Note: ignored --connect-timeout (not converted to Go net/http)')).toBe(true);
  });

  it('escapes a tricky body', () => {
    // Backslash and quotes: a raw string keeps them as they are.
    expect(code(TRICKY, 'go')).toContain(`strings.NewReader(\`${TRICKY_TEXT}\`)`);
    expect(code(`curl https://x.example -d $'a\\rb\`c'`, 'go')).toContain(String.raw`strings.NewReader("a\rb` + '`' + 'c")');
  });
});

describe('Node axios', () => {
  it('GET with headers and params', () => {
    const out = code(GET, 'axios');
    expect(out).toContain("import axios from 'axios';");
    expect(out).toContain('method: "get"');
    expect(out).toContain('url: "https://api.example.com/items"');
    expect(out).toContain('params: {\n    "page": "1",\n    "tag": "a b",\n  }');
    expect(out).toContain('"Accept": "application/json",');
  });

  it('JSON POST keeps the JSON as an object literal', () => {
    expect(code(JSON_POST, 'axios')).toContain('data: {"name":"Ada","big":12345678901234567890,"ok":true,"none":null,"n":1.10}');
  });

  it('form-urlencoded as URLSearchParams', () => {
    expect(code(FORM, 'axios')).toContain('data: new URLSearchParams({\n    "user": "ada",\n    "pass": "p@ss word",\n  })');
  });

  it('multipart with FormData and a file stream', () => {
    const out = code(MULTIPART, 'axios');
    expect(out).toContain("import fs from 'node:fs';");
    expect(out).toContain("import FormData from 'form-data';");
    expect(out).toContain('form.append("file", fs.createReadStream("docs/report.pdf"), { filename: "report.pdf", contentType: "application/pdf" });');
    expect(out).toContain('form.append("name", "Q4");');
    expect(out).toContain('data: form');
  });

  it('basic auth, -k and timeout', () => {
    expect(code(BASIC, 'axios')).toContain('auth: { username: "ada", password: "s3cret" }');
    const out = code(`${INSECURE} -m 3`, 'axios');
    expect(out).toContain("import https from 'node:https';");
    expect(out).toContain('httpsAgent: new https.Agent({ rejectUnauthorized: false })');
    expect(out).toContain('timeout: 3000');
  });

  it('escapes a tricky body', () => {
    expect(code(TRICKY, 'axios')).toContain(`data: ${JSON.stringify(TRICKY_TEXT)}`);
  });
});

describe('C# HttpClient', () => {
  it('GET with headers', () => {
    const out = code(GET, 'csharp');
    expect(out).toContain('using var client = new HttpClient();');
    expect(out).toContain('using var request = new HttpRequestMessage(HttpMethod.Get, "https://api.example.com/items?page=1&tag=a%20b");');
    expect(out).toContain('request.Headers.TryAddWithoutValidation("Accept", "application/json");');
    expect(out).toContain('using var response = await client.SendAsync(request);');
  });

  it('JSON POST as StringContent', () => {
    const out = code(JSON_POST, 'csharp');
    expect(out).toContain(String.raw`request.Content = new StringContent("{\"name\":\"Ada\",\"big\":12345678901234567890,\"ok\":true,\"none\":null,\"n\":1.10}", Encoding.UTF8);`);
    expect(out).toContain('request.Content.Headers.ContentType = MediaTypeHeaderValue.Parse("application/json");');
    expect(out).toContain('using System.Text;');
    expect(out).not.toContain('TryAddWithoutValidation("Content-Type"');
  });

  it('form-urlencoded as FormUrlEncodedContent', () => {
    const out = code(FORM, 'csharp');
    expect(out).toContain('request.Content = new FormUrlEncodedContent(new KeyValuePair<string, string>[]');
    expect(out).toContain('    new("pass", "p@ss word"),');
  });

  it('multipart with a file as MultipartFormDataContent', () => {
    const out = code(MULTIPART, 'csharp');
    expect(out).toContain('var form = new MultipartFormDataContent();');
    expect(out).toContain('var file1 = new StreamContent(File.OpenRead("docs/report.pdf"));');
    expect(out).toContain('file1.Headers.ContentType = MediaTypeHeaderValue.Parse("application/pdf");');
    expect(out).toContain('form.Add(file1, "file", "report.pdf");');
    expect(out).toContain('form.Add(new StringContent("Q4"), "name");');
  });

  it('basic auth, -k, cookies and timeout', () => {
    expect(code(BASIC, 'csharp')).toContain('request.Headers.Authorization = new AuthenticationHeaderValue("Basic", credentials);');
    const out = code(`${INSECURE} -b "sid=1" -m 5`, 'csharp');
    expect(out).toContain('ServerCertificateCustomValidationCallback = HttpClientHandler.DangerousAcceptAnyServerCertificateValidator,');
    expect(out).toContain('UseCookies = false,');
    expect(out).toContain('client.Timeout = TimeSpan.FromSeconds(5);');
  });

  it('escapes a tricky body', () => {
    expect(code(TRICKY, 'csharp')).toContain(`new StringContent(${csStr(TRICKY_TEXT)}, Encoding.UTF8)`);
    expect(code(TRICKY, 'csharp')).toContain('HttpMethod.Put');
  });
});

describe('PHP curl extension', () => {
  it('GET with headers', () => {
    const out = code(GET, 'php');
    expect(out.startsWith('<?php\n')).toBe(true);
    expect(out).toContain("$ch = curl_init('https://api.example.com/items?page=1&tag=a%20b');");
    expect(out).toContain("        'Accept: application/json',");
    expect(out).not.toContain('CURLOPT_CUSTOMREQUEST');
  });

  it('JSON POST', () => {
    const out = code(JSON_POST, 'php');
    expect(out).toContain(`CURLOPT_POSTFIELDS => '{"name":"Ada","big":12345678901234567890,"ok":true,"none":null,"n":1.10}',`);
    expect(out).not.toContain('CURLOPT_CUSTOMREQUEST');
  });

  it('form-urlencoded with http_build_query', () => {
    expect(code(FORM, 'php')).toContain("CURLOPT_POSTFIELDS => http_build_query([\n        'user' => 'ada',\n        'pass' => 'p@ss word',\n    ]),");
  });

  it('multipart with CURLFile', () => {
    const out = code(MULTIPART, 'php');
    expect(out).toContain("'file' => new CURLFile('docs/report.pdf', 'application/pdf', 'report.pdf'),");
    expect(out).toContain("'name' => 'Q4',");
    expect(out).not.toContain("'Content-Type: multipart/form-data'");
  });

  it('basic auth, -k, redirects and timeouts', () => {
    expect(code(BASIC, 'php')).toContain("CURLOPT_USERPWD => 'ada:s3cret',");
    const out = code(`${INSECURE} -L --compressed -m 1.5 --connect-timeout 2`, 'php');
    for (const opt of ['CURLOPT_SSL_VERIFYPEER => false', 'CURLOPT_SSL_VERIFYHOST => 0', 'CURLOPT_FOLLOWLOCATION => true',
      "CURLOPT_ENCODING => ''", 'CURLOPT_TIMEOUT_MS => 1500', 'CURLOPT_CONNECTTIMEOUT_MS => 2000']) {
      expect(out).toContain(opt);
    }
    expect(out).not.toContain('Note');
  });

  it('escapes a tricky body', () => {
    const out = code(TRICKY, 'php');
    expect(out).toContain(`CURLOPT_POSTFIELDS => ${phpStr(TRICKY_TEXT)},`);
    expect(phpStr(TRICKY_TEXT)).toBe(String.raw`"say \"hi\" \\ back\nline2 ` + '\u00e9 \u4e2d \u{1F600} \\$x"');
    expect(out).toContain("CURLOPT_CUSTOMREQUEST => 'PUT',");
  });
});

describe('modes', () => {
  it('maps every registry cURL mode to a target', () => {
    expect(Object.keys(CURL_TARGET_MODES)).toEqual([
      'curl-to-fetch', 'curl-to-python', 'curl-to-go', 'curl-to-axios', 'curl-to-csharp', 'curl-to-php',
    ]);
  });

  it('rejects pasted fetch() and PowerShell for every target', () => {
    for (const t of Object.values(CURL_TARGET_MODES)) {
      expect(converter.curlToCode('fetch("https://x.example")', t).success).toBe(false);
      expect(converter.curlToCode('Invoke-WebRequest -Uri "https://x.example"', t).success).toBe(false);
    }
  });
});

describe('CurlBuilderService.parse (form, ignored options)', () => {
  const svc = new CurlBuilderService();
  it('lists -F parts and ignored options in the summary', () => {
    const r = svc.parse('curl -k https://x.example -F "file=@a.png" -F "n=1"');
    expect(r.parsed?.body).toBe('');
    expect(r.parsed?.method).toBe('POST');
    expect(r.parsed?.form).toEqual([{ name: 'file', value: '', file: 'a.png' }, { name: 'n', value: '1' }]);
    expect(r.output).toContain('file: <file a.png>');
    expect(r.output).toContain('Ignored:  -k');
  });
});

describe('CurlBuilderService.build', () => {
  it('builds a simple GET', () => {
    const r = svc.build({ url: 'https://api.example.com', method: 'GET', headers: [], body: '', authType: 'none' });
    expect(r.success).toBe(true);
    expect(r.output).toContain('https://api.example.com');
    expect(r.output).not.toContain('-X GET');
  });
  it('builds POST with bearer and JSON body', () => {
    const r = svc.build({ url: 'https://api.example.com/users', method: 'POST', headers: [], body: '{"name":"Alice"}', authType: 'bearer', bearerToken: 'tok123' });
    expect(r.success).toBe(true);
    expect(r.output).toContain('-X POST');
    expect(r.output).toContain('Bearer tok123');
    expect(r.output).toContain('Content-Type: application/json');
    expect(r.output).toContain('{"name":"Alice"}');
  });
  it('builds with basic auth', () => {
    const r = svc.build({ url: 'https://api.example.com', method: 'GET', headers: [], body: '', authType: 'basic', basicUser: 'admin', basicPass: 'secret' });
    expect(r.success).toBe(true);
    expect(r.output).toContain('admin:secret');
  });
});

describe('CurlBuilderService.parse', () => {
  it('parses a POST with bearer token', () => {
    const input = `curl -X POST https://api.example.com/users -H "Authorization: Bearer token123" -H "Content-Type: application/json" -d '{"name":"Alice"}'`;
    const r = svc.parse(input);
    expect(r.success).toBe(true);
    expect(r.output).toContain('POST');
    expect(r.output).toContain('token123');
    expect(r.output).toContain('Alice');
  });
  it('detects GET by default', () => {
    const r = svc.parse(`curl "https://api.example.com/items?page=1"`);
    expect(r.success).toBe(true);
    expect(r.output).toContain('GET');
  });
});
