import { describe, expect, it } from 'vitest';
import { repairJson } from './lib/json-repair';
import { runner } from './json-repair';

// Vectors and expectations copied from the website's json-repair.vitest.ts (parity check).
const svc = { repair: repairJson };
/** Repaired output parsed back: it must always be valid JSON. */
const fix = (s: string): unknown => {
  const r = svc.repair(s);
  expect(r.success, r.error ?? '').toBe(true);
  return JSON.parse(r.output);
};
const repairs = (s: string) => (svc.repair(s).metadata?.['repairs'] as string[]).join(' | ');

describe('JsonRepairService: valid JSON passes through', () => {
  const valid = [
    '{"a":1,"b":[true,false,null],"c":{"d":"e"}}',
    '[]', '{}', '"just a string"', '42', '-0.5e-10', 'true', 'null',
    '{"esc":"line\\nbreak \\"quoted\\" \\u00e9 \\\\ \\/ tab\\t"}',
    '{"unicode":"héllo 🌍 日本","empty":"","nested":[[[]]],"neg":-1,"exp":1E+5}',
    '  \r\n{\r\n\t"crlf" : [ 1 , 2 ]\r\n}\r\n',
    '{"url":"https://example.com/a?b=1#c","comment":"// not a comment /* really */ # no","quote":"it\'s"}',
    '{"a":"x","a":"y"}',
  ];

  it.each(valid)('makes no repairs: %s', text => {
    const r = svc.repair(text);
    expect(r.success).toBe(true);
    expect(r.metadata?.['repairs']).toEqual([]);
    expect(r.metadata?.['repairCount']).toBe(0);
    expect(JSON.parse(r.output)).toEqual(JSON.parse(text));
  });

  it('keeps big integers, long decimals and string escapes exactly as written', () => {
    const r = svc.repair('{"id":12345678901234567890,"pi":3.14159265358979323846264338327950288,"big":1e400,"s":"\\u00e9\\ud83c\\udf0d"}');
    expect(r.output).toBe('{\n  "id": 12345678901234567890,\n  "pi": 3.14159265358979323846264338327950288,\n  "big": 1e400,\n  "s": "\\u00e9\\ud83c\\udf0d"\n}');
    expect(r.metadata?.['repairs']).toEqual([]);
  });

  it('keeps duplicate keys and key order', () => {
    expect(svc.repair('{"b":1,"a":2,"b":3}').output).toBe('{\n  "b": 1,\n  "a": 2,\n  "b": 3\n}');
  });

  it('pretty-prints with the chosen indent', () => {
    expect(svc.repair('{"a":[1,{}],"b":[]}', 4).output).toBe('{\n    "a": [\n        1,\n        {}\n    ],\n    "b": []\n}');
    expect(svc.repair('[1]', 'tab').output).toBe('[\n\t1\n]');
  });

  it('agrees with JSON.parse on a large generated document without changing it', () => {
    const doc = { rows: Array.from({ length: 20000 }, (_, i) => ({ id: i, name: `user "${i}"\n`, tags: ['a', 'b'], score: i / 7, ok: i % 2 === 0, none: null })) };
    const text = JSON.stringify(doc);
    expect(text.length).toBeGreaterThan(1_000_000);
    const t = performance.now();
    const r = svc.repair(text);
    // Generous: a quadratic pass over 1 MB would take minutes; coverage on a CI runner makes the linear one ~4 s.
    expect(performance.now() - t).toBeLessThan(15000);
    expect(r.metadata?.['repairs']).toEqual([]);
    expect(JSON.parse(r.output)).toEqual(doc);
  }, 30000);
});

describe('JsonRepairService: repairs', () => {
  it('registry example: JS object literal', () => {
    const input = "{\n  // server settings\n  name: 'api',\n  port: 8080,\n  tags: ['a', 'b',],\n}";
    const r = svc.repair(input);
    expect(r.output).toBe('{\n  "name": "api",\n  "port": 8080,\n  "tags": [\n    "a",\n    "b"\n  ]\n}');
    expect(r.metadata?.['repairCount']).toBe(9);
    expect(repairs(input)).toContain('Removed a comment (line 2)');
    expect(repairs(input)).toContain('Quoted an unquoted key (3×, first on line 3)');
    expect(repairs(input)).toContain('Converted a single-quoted string to double quotes (3×, first on line 3)');
    expect(repairs(input)).toContain('Removed a trailing comma (2×, first on line 5)');
  });

  it('registry example: Python dict', () => {
    expect(fix("{'ok': True, 'error': None, 'ratio': NaN, 'items': [1, 2, 3,]}")).toEqual({ ok: true, error: null, ratio: null, items: [1, 2, 3] });
  });

  it('registry example: fenced, truncated model output keeps the big id', () => {
    const r = svc.repair('```json\n{"users": [{"id": 12345678901234567890, "name": "Ada"}, {"id": 2, "name": "Gra');
    expect(r.success).toBe(true);
    expect(r.output).toContain('"id": 12345678901234567890');
    expect(JSON.parse(r.output).users[1]).toEqual({ id: 2, name: 'Gra' });
    const list = (r.metadata?.['repairs'] as string[]).join(' | ');
    expect(list).toContain('Removed a markdown code fence');
    expect(list).toContain('Closed an unterminated string');
    expect(list).toContain('Closed an unclosed object or array (input looks truncated) (3×');
  });

  it('removes // /* */ and # comments but not comment-like text in strings', () => {
    expect(fix('/* head */ {"a": 1, // one\n "b": "x // y", /* mid */ "c": 3 # tail\n}')).toEqual({ a: 1, b: 'x // y', c: 3 });
    expect(fix('{"a": 1 /* never closed')).toEqual({ a: 1 });
  });

  it('removes trailing, leading and doubled commas', () => {
    expect(fix('[1, 2, 3,]')).toEqual([1, 2, 3]);
    expect(fix('{"a": 1,}')).toEqual({ a: 1 });
    expect(fix('[1,, 2]')).toEqual([1, 2]);
    expect(fix('[,1]')).toEqual([1]);
  });

  it('converts single, backtick and typographic quotes', () => {
    expect(fix("{'a': 'it\\'s \"quoted\"'}")).toEqual({ a: 'it\'s "quoted"' });
    expect(fix('{\u201Ca\u201D: \u201Csmart\u201D, \u2018b\u2019: `tick`}')).toEqual({ a: 'smart', b: 'tick' });
  });

  it('quotes unquoted keys, including ones with $ _ - and digits', () => {
    expect(fix('{a: 1, $b_2: 2, c-d: 3, 4: 5}')).toEqual({ a: 1, $b_2: 2, 'c-d': 3, 4: 5 });
  });

  it('converts Python and JS literals', () => {
    expect(fix('[True, False, None, undefined, NaN, Infinity, -Infinity, TRUE, Null]')).toEqual([true, false, null, null, null, null, null, true, null]);
  });

  it('adds missing commas between lines and between values', () => {
    expect(fix('{\n  "a": 1\n  "b": 2\n  "c": [1 2 3]\n}')).toEqual({ a: 1, b: 2, c: [1, 2, 3] });
    expect(fix('["a" "b"]')).toEqual(['a', 'b']);
    expect(fix('[{"a":1} {"a":2}]')).toEqual([{ a: 1 }, { a: 2 }]);
    expect(repairs('{"a": 1\n"b": 2}')).toBe('Added a missing comma (line 2)');
  });

  it('escapes raw line breaks, tabs and control characters inside strings', () => {
    expect(fix('{"a": "line one\nline two\ttabbed\r\nthree"}')).toEqual({ a: 'line one\nline two\ttabbed\r\nthree' });
    expect(fix('["a\u0001b"]')).toEqual(['a\u0001b']);
  });

  it('escapes unescaped double quotes inside a string', () => {
    expect(fix('{"a": "she said "hi" and left", "b": 1}')).toEqual({ a: 'she said "hi" and left', b: 1 });
  });

  it('keeps backslashes that do not start a valid escape (Windows paths)', () => {
    expect(fix('{"path": "C:\\Users\\ada"}')).toEqual({ path: 'C:\\Users\\ada' });
  });

  it('unwraps a markdown fence, with or without a language and surrounding prose', () => {
    expect(fix('```json\n{"a": 1}\n```')).toEqual({ a: 1 });
    expect(fix('```\n[1, 2]\n```\n')).toEqual([1, 2]);
    expect(fix('Here is the result:\n```json\n{"a": 1}\n```\nLet me know if you need more.')).toEqual({ a: 1 });
    expect(fix('{"md": "```js\\ncode\\n```"}')).toEqual({ md: '```js\ncode\n```' });
    expect(repairs('{"md": "```js\\ncode\\n```"}')).toBe('');
  });

  it('drops prose around a JSON value', () => {
    expect(fix('Sure! Here is the JSON: {"a": 1} Hope this helps.')).toEqual({ a: 1 });
  });

  it('closes truncated input', () => {
    expect(fix('{"a": [1, 2, {"b": "tex')).toEqual({ a: [1, 2, { b: 'tex' }] });
    expect(fix('{"a": 1, "b":')).toEqual({ a: 1, b: null });
    expect(fix('{"a": 1, "b"')).toEqual({ a: 1, b: null });
    expect(fix('{"a": 1,')).toEqual({ a: 1 });
    expect(fix('[1, 2, tru')).toEqual([1, 2, true]);
    expect(fix('[1, 2.')).toEqual([1, 2]);
    expect(fix('[1, 3e')).toEqual([1, 3]);
    expect(fix('["abc\\')).toEqual(['abc']);
    expect(fix('["abc\\u00')).toEqual(['abc']);
  });

  it('removes a JSONP wrapper', () => {
    expect(fix('callback({"a": 1});')).toEqual({ a: 1 });
    expect(fix('jQuery123.cb_1([1, 2])')).toEqual([1, 2]);
  });

  it('wraps concatenated values and NDJSON in an array', () => {
    expect(fix('{"a": 1}{"a": 2}\n{"a": 3}')).toEqual([{ a: 1 }, { a: 2 }, { a: 3 }]);
    expect(fix('{"a": 1},\n{"a": 2}')).toEqual([{ a: 1 }, { a: 2 }]);
    expect(repairs('{"a":1}\n{"a":2}')).toBe('Wrapped 2 concatenated values in an array (line 1)');
  });

  it('fixes number spellings without changing their value', () => {
    expect(svc.repair('[+1, .5, -.5, 5., 0x1F, 1_000_000, 007]').output.replace(/\s+/g, '')).toBe('[1,0.5,-0.5,5,31,1000000,"007"]');
    expect(svc.repair('[0xFFFFFFFFFFFFFFFFFF]').output.replace(/\s+/g, '')).toBe('[4722366482869645213695]');
  });

  it('quotes bare values and fills in missing ones', () => {
    expect(fix('{status: active, when: 2025-03-14, url: https://example.com/a}')).toEqual({ status: 'active', when: '2025-03-14', url: 'https://example.com/a' });
    expect(fix('{"a": , "b": }')).toEqual({ a: null, b: null });
    expect(fix('{"a" 1, "b" = 2, "c" => 3}')).toEqual({ a: 1, b: 2, c: 3 });
  });

  it('removes a byte order mark and non-standard whitespace', () => {
    expect(fix('\uFEFF{"a":\u00a01}')).toEqual({ a: 1 });
  });

  it('handles unicode, emoji and CRLF in broken input', () => {
    expect(fix("{\r\n  'ключ': 'значение 🌍',\r\n  emoji: '👩‍💻',\r\n}\r\n")).toEqual({ 'ключ': 'значение 🌍', emoji: '👩‍💻' });
  });

  it('never executes input', () => {
    const g = globalThis as Record<string, unknown>;
    delete g['__pwned'];
    svc.repair('{"a": (function(){ globalThis.__pwned = 1; return 1; })()}');
    svc.repair('globalThis.__pwned = 1');
    expect(g['__pwned']).toBeUndefined();
  });

  it('a "__proto__" key is only text', () => {
    const r = svc.repair('{__proto__: {polluted: true}}');
    expect(r.output).toContain('"__proto__"');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });
});

describe('JsonRepairService: errors', () => {
  it('empty input is not an error', () => {
    expect(svc.repair('  \n ')).toEqual({ success: true, output: '', metadata: { repairs: [], repairCount: 0 } });
  });

  it.each([
    ['[1, 2}', 'Line 1, column 6: Expected "]" to close the array opened on line 1 but found "}".', 1, 6],
    ['{\n  "a": 1,\n  "b": ]\n}', 'Line 3, column 8: Expected a value but found "]".', 3, 8],
    ['{"a": 1,\r\n "b": [1, 2}\r\n}', 'Line 2, column 12: Expected "]" to close the array opened on line 2 but found "}".', 2, 12],
    ['}', 'Line 1, column 1: Expected a value but found "}".', 1, 1],
    ['{[1]: 2}', 'Line 1, column 2: Expected a property name but found "[".', 1, 2],
    ['just some words', 'Line 1, column 1: This is plain text, not JSON: expected {, [, a string, a number, true, false or null.', 1, 1],
    ['// only a comment', 'Line 1, column 18: There is no JSON here: the input is empty or only comments.', 1, 18],
  ])('reports line and column for %j', (input, message, line, column) => {
    const r = svc.repair(input);
    expect(r.success).toBe(false);
    expect(r.output).toBe('');
    expect(r.error).toBe(message);
    expect(r.metadata).toEqual({ line, column });
  });

  it('refuses nesting deeper than 1000 levels instead of overflowing the stack', () => {
    const r = svc.repair('['.repeat(5000));
    expect(r.success).toBe(false);
    expect(r.error).toContain('deeper than 1000 levels');
    expect(svc.repair('['.repeat(900) + ']'.repeat(900)).success).toBe(true);
  });
});

describe('json-repair runner', () => {
  const run = (input: string, options?: Record<string, unknown>) =>
    runner.run(input, { options }) as { output: string; error?: string; meta?: Record<string, unknown> };

  it('repairs with 2-space indent by default and lists the repairs', () => {
    const r = run("{name: 'demo', tags: ['a', 'b',], active: True}");
    expect(r.output).toBe('{\n  "name": "demo",\n  "tags": [\n    "a",\n    "b"\n  ],\n  "active": true\n}');
    expect(r.meta).toEqual({
      repairs: [
        'Quoted an unquoted key (3×, first on line 1)',
        'Converted a single-quoted string to double quotes (3×, first on line 1)',
        'Removed a trailing comma (line 1)',
        'Converted Python literal True/False/None (line 1)',
      ],
      repairCount: 8,
    });
  });

  it('honours the indent option', () => {
    expect(run('{"a":[1]}', { indent: '4' }).output).toBe('{\n    "a": [\n        1\n    ]\n}');
    expect(run('{"a":1}', { indent: 'tab' }).output).toBe('{\n\t"a": 1\n}');
  });

  it('reports unrepairable input with line and column', () => {
    const r = run('{"a": 1]');
    expect(r.output).toBe('');
    expect(r.error).toBe('Line 1, column 8: Expected "}" to close the object opened on line 1 but found "]".');
  });

  it('returns nothing for blank input', () => {
    expect(run('  \n')).toEqual({ output: '' });
  });
});
