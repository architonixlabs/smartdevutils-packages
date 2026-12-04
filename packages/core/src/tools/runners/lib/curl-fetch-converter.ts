// Ported from the website's CurlFetchConverter (SmartDevUtils.Client core/services/curl-fetch-converter.ts), Angular removed.
import { CurlBuilderService, type ToolResult } from './curl-builder';
import { toRequestModel } from './curl-request-model';
import { CurlTarget, EmitOptions, emitCode } from './curl-code-emitters';

/** Modes of the curl-fetch-converter tool that turn cURL into code, and the language each produces. */
export const CURL_TARGET_MODES: Record<string, CurlTarget> = {
  'curl-to-fetch': 'fetch',
  'curl-to-python': 'python',
  'curl-to-go': 'go',
  'curl-to-axios': 'axios',
  'curl-to-csharp': 'csharp',
  'curl-to-php': 'php',
};

export class CurlFetchConverter {
  // Tests can pass their own service.
  constructor(private readonly curl: CurlBuilderService = new CurlBuilderService()) {}

  curlToFetch(input: string, useAsyncAwait = true): ToolResult {
    return this.curlToCode(input, 'fetch', { asyncAwait: useAsyncAwait });
  }

  /** Convert a cURL command to code for `target` (fetch, Python requests, Go net/http, axios, C# HttpClient, PHP curl). */
  curlToCode(input: string, target: CurlTarget, options: EmitOptions = {}): ToolResult {
    if (this.looksLikeFetch(input)) {
      return { success: false, output: '', error: 'This looks like a fetch() call. Switch to the Fetch → cURL mode to convert it.' };
    }
    if (/^\s*(?:\$session\s*=|Invoke-(?:WebRequest|RestMethod)\b|iwr\s|irm\s)/i.test(input)) {
      return { success: false, output: '', error: 'This looks like PowerShell (Invoke-WebRequest), not cURL. In DevTools use "Copy as cURL (bash)" or "Copy as cURL (cmd)" instead.' };
    }
    const parsed = this.curl.parse(input);
    if (!parsed.success || !parsed.parsed) {
      return { success: false, output: '', error: parsed.error || 'Could not parse the cURL command.' };
    }
    if (!parsed.parsed.url) {
      return { success: false, output: '', error: 'The cURL command does not contain a URL.' };
    }
    return { success: true, output: emitCode(toRequestModel(parsed.parsed), target, options) };
  }

  fetchToCurl(input: string): ToolResult {
    try {
      const url = this.capture(input, /fetch\s*\(\s*(['"`])([\s\S]*?)\1/)?.[2];
      if (!url) return { success: false, output: '', error: 'Could not find a literal URL in fetch(...).' };

      const methodStart = this.indexAfterKey(input, 'method');
      const method = methodStart === -1
        ? 'GET'
        : (/^['"`]([A-Za-z]+)['"`]/.exec(input.slice(methodStart))?.[1]?.toUpperCase() || 'GET');
      const body = this.extractBody(input);
      const headers = this.extractHeaders(input);

      return this.curl.build({ url, method, headers, body, authType: 'none' });
    } catch (error: unknown) {
      return { success: false, output: '', error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** True when the text looks like a fetch() call rather than a cURL command. */
  looksLikeFetch(input: string): boolean {
    return /^\s*(?:(?:const|let|var)\s+[\w$]+\s*=\s*)?(?:await\s+)?(?:window\.|globalThis\.)?fetch\s*\(/.test(input);
  }

  private extractHeaders(input: string): { key: string; value: string }[] {
    const start = this.indexAfterKey(input, 'headers');
    if (start === -1 || input[start] !== '{') return [];
    const block = balancedGroup(input, start);
    if (!block) return [];
    const json = jsLiteralToJson(block);
    if (json !== null) {
      const obj = JSON.parse(json) as Record<string, unknown>;
      return Object.entries(obj).map(([key, value]) => ({ key, value: typeof value === 'string' ? value : JSON.stringify(value) }));
    }
    // Headers with non-literal values (variables, template strings): keep the literal pairs.
    return [...block.matchAll(/['"]?([\w-]+)['"]?\s*:\s*(['"])((?:\\.|(?!\2).)*)\2/g)]
      .map(match => ({ key: match[1], value: unescapeJsString(match[3]) }));
  }

  private extractBody(input: string): string {
    const start = this.indexAfterKey(input, 'body');
    if (start === -1) return '';
    const rest = input.slice(start);
    const stringify = /^JSON\.stringify\s*\(/.exec(rest);
    if (stringify) {
      const group = balancedGroup(input, start + stringify[0].length - 1);
      if (!group) return '';
      const arg = group.slice(1, -1).trim();
      const json = jsLiteralToJson(arg);
      // JSON.stringify(value) sends the JSON text of the value (a string argument stays a quoted string).
      return json !== null ? JSON.stringify(JSON.parse(json)) : arg;
    }
    if (/^['"`]/.test(rest)) {
      const literal = readStringLiteral(rest);
      const json = literal ? jsLiteralToJson(literal) : null;
      if (json !== null) return JSON.parse(json) as string;
    }
    // Anything else (a variable, FormData, ...) is passed through as written.
    return /^[^,}\n]*/.exec(rest)?.[0].trim() ?? '';
  }

  /** Index just past `key:` in the options object, or -1. */
  private indexAfterKey(input: string, key: string): number {
    const match = new RegExp(`(?:^|[\\s{,])['"]?${key}['"]?\\s*:\\s*`).exec(input);
    return match ? match.index + match[0].length : -1;
  }

  private capture(input: string, pattern: RegExp): RegExpMatchArray | null {
    return input.match(pattern);
  }
}

/** Text of the bracket group that opens at `open`, ignoring brackets inside string literals. */
function balancedGroup(input: string, open: number): string | null {
  const closers: Record<string, string> = { '{': '}', '(': ')', '[': ']' };
  const stack: string[] = [];
  for (let i = open; i < input.length; i++) {
    const ch = input[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      const literal = readStringLiteral(input.slice(i));
      if (literal === null) return null;
      i += literal.length - 1;
    } else if (closers[ch]) {
      stack.push(closers[ch]);
    } else if (ch === stack[stack.length - 1]) {
      stack.pop();
      if (!stack.length) return input.slice(open, i + 1);
    }
  }
  return null;
}

/** The quoted JS string literal at the start of `text`, quotes included, or null if unterminated. */
function readStringLiteral(text: string): string | null {
  const quote = text[0];
  for (let i = 1; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === quote) return text.slice(0, i + 1);
  }
  return null;
}

function unescapeJsString(raw: string): string {
  const simple: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0' };
  return raw.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, esc: string) => {
    if (esc.startsWith('u{')) return String.fromCodePoint(parseInt(esc.slice(2, -1), 16));
    if (esc.length > 1) return String.fromCharCode(parseInt(esc.slice(1), 16));
    return simple[esc] ?? esc;
  });
}

/**
 * Convert a plain JS literal (object, array, string, number, boolean, null) to JSON text without
 * evaluating it: bare keys are quoted, single-quoted and backtick strings become double-quoted, and
 * trailing commas are dropped. Returns null if the text contains anything else (variables, calls, `${}`).
 */
export function jsLiteralToJson(source: string): string | null {
  const src = source.trim();
  let out = '';
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const rest = src.slice(i);
    if (ch === '"' || ch === "'" || ch === '`') {
      const literal = readStringLiteral(rest);
      if (literal === null) return null;
      const raw = literal.slice(1, -1);
      if (ch === '`' && raw.includes('${')) return null;
      out += JSON.stringify(unescapeJsString(raw));
      i += literal.length;
    } else if (/[A-Za-z_$]/.test(ch)) {
      const word = /^[A-Za-z_$][\w$]*/.exec(rest)![0];
      if (/^\s*:/.test(src.slice(i + word.length))) out += JSON.stringify(word);
      else if (word === 'true' || word === 'false' || word === 'null') out += word;
      else return null;
      i += word.length;
    } else if (ch === ',') {
      if (!/^,\s*[}\]]/.test(rest)) out += ch;
      i++;
    } else if (/[-+\d.]/.test(ch)) {
      const num = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(rest);
      if (!num) return null;
      out += String(Number(num[0]));
      i += num[0].length;
    } else if ('{}[]:'.includes(ch) || /\s/.test(ch)) {
      out += ch;
      i++;
    } else {
      return null;
    }
  }
  try {
    JSON.parse(out);
    return out;
  } catch {
    return null;
  }
}
