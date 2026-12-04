import { describe, expect, it } from 'vitest';
import { type QueryBuildOptions, type QueryParseOptions, QueryStringConverter } from './lib/query-string';
import { runner } from './query-string-converter';

// Vectors and expectations copied from the website's query-string-converter.vitest.ts (parity check).
const svc = new QueryStringConverter();
const parse = (s: string, o: Partial<QueryParseOptions> = {}): unknown => JSON.parse(svc.toJson(s, o).output);
const warnings = (s: string, o: Partial<QueryParseOptions> = {}) => svc.toJson(s, o).metadata?.['warnings'] as string[];
const build = (v: unknown, o: Partial<QueryBuildOptions> = {}) => svc.toQuery(JSON.stringify(v), o).output;

describe('QueryStringConverterService.toJson', () => {
  it('registry example: search URL with repeated keys, nesting and a fragment', () => {
    const r = svc.toJson('https://shop.example.com/search?q=red+shoes&size=42&size=43&filter[price][max]=50&tags[]=sale&tags[]=new#results');
    expect(JSON.parse(r.output)).toEqual({ q: 'red shoes', size: ['42', '43'], filter: { price: { max: '50' } }, tags: ['sale', 'new'] });
    expect(r.metadata).toEqual({ parameters: 6, warnings: [] });
  });

  it('registry example: form body', () => {
    expect(parse('name=Ada+Lovelace&email=ada%40example.com&note=100%25+done')).toEqual({ name: 'Ada Lovelace', email: 'ada@example.com', note: '100% done' });
  });

  it('accepts a bare query, a leading ?, a path and a full URL', () => {
    const expected = { a: '1', b: '2' };
    expect(parse('a=1&b=2')).toEqual(expected);
    expect(parse('?a=1&b=2')).toEqual(expected);
    expect(parse('/path/to?a=1&b=2')).toEqual(expected);
    expect(parse('  https://user:pw@example.com:8443/p/a/t/h?a=1&b=2#frag?x=1  ')).toEqual(expected);
    expect(parse('a=1&b=2\r\n')).toEqual(expected);
  });

  it('keeps a ? and # that belong to a value of a bare query', () => {
    expect(parse('q=what?&color=#fff')).toEqual({ q: 'what?', color: '#fff' });
  });

  it('a URL without a query gives an empty object; empty input gives nothing', () => {
    expect(svc.toJson('https://example.com/path').output).toBe('{}');
    expect(svc.toJson('https://example.com/path?').output).toBe('{}');
    expect(svc.toJson('   ').output).toBe('');
  });

  it('handles keys without a value, empty values, empty parts and = inside values', () => {
    expect(parse('flag&empty=&&x=a=b=c&=nokey')).toEqual({ flag: '', empty: '', x: 'a=b=c', '': 'nokey' });
  });

  it('repeated keys become arrays in both modes', () => {
    expect(parse('a=1&a=2&a=3')).toEqual({ a: ['1', '2', '3'] });
    expect(parse('a=1&a=2', { nested: false })).toEqual({ a: ['1', '2'] });
  });

  it('bracket syntax builds nested objects and arrays', () => {
    expect(parse('a[b]=1&a[c][d]=2&e[]=3&e[]=4')).toEqual({ a: { b: '1', c: { d: '2' } }, e: ['3', '4'] });
    expect(parse('items[0][id]=1&items[0][n]=a&items[1][id]=2')).toEqual({ items: [{ id: '1', n: 'a' }, { id: '2' }] });
    expect(parse('m[1]=b&m[0]=a')).toEqual({ m: ['a', 'b'] });
    expect(parse('m[0]=a&m[2]=c')).toEqual({ m: { 0: 'a', 2: 'c' } });
    expect(parse('a[b]=1&a[b]=2')).toEqual({ a: { b: ['1', '2'] } });
    expect(parse('a%5Bb%5D=1&c%5B%5D=2')).toEqual({ a: { b: '1' }, c: ['2'] });
    expect(parse('list[][x]=1&list[][x]=2')).toEqual({ list: [{ x: '1' }, { x: '2' }] });
    expect(parse('0=a&1=b')).toEqual({ 0: 'a', 1: 'b' });
  });

  it('with nesting off, bracket keys are kept as written', () => {
    expect(parse('a[b]=1&c[]=2&c[]=3', { nested: false })).toEqual({ 'a[b]': '1', 'c[]': ['2', '3'] });
  });

  it('malformed brackets are a plain key', () => {
    expect(parse('a[b=1&c]=2&[x]=3&d[e]f=4')).toEqual({ 'a[b': '1', 'c]': '2', '[x]': '3', 'd[e]f': '4' });
  });

  it('+ is a space unless the option is off; %2B is always a plus', () => {
    expect(parse('q=a+b%2Bc')).toEqual({ q: 'a b+c' });
    expect(parse('q=a+b%2Bc', { plusAsSpace: false })).toEqual({ q: 'a+b+c' });
  });

  it('decodes UTF-8, emoji and reserved characters', () => {
    expect(parse('caf%C3%A9=%F0%9F%8C%8D&k=%26%3D%23%3F&raw=日本')).toEqual({ 'café': '🌍', k: '&=#?', raw: '日本' });
  });

  it('reports bad percent-encoding per parameter and keeps going', () => {
    const r = svc.toJson('ok=1&bad=%E0%A4%A&%zz=2&fine=%41');
    expect(r.success).toBe(true);
    expect(JSON.parse(r.output)).toEqual({ ok: '1', bad: '%E0%A4%A', '%zz': '2', fine: 'A' });
    expect(r.metadata?.['warnings']).toEqual([
      'Parameter 2 ("bad"): the value has invalid percent-encoding and was kept as written.',
      'Parameter 3 ("%zz"): the name has invalid percent-encoding and was kept as written.',
    ]);
  });

  it('rejects __proto__, constructor and prototype as nested keys', () => {
    const r = svc.toJson('a[__proto__][polluted]=1&__proto__[polluted]=1&b[constructor][prototype][x]=1&c[prototype]=1&ok=1&%5F%5Fproto%5F%5F[y]=1');
    expect(JSON.parse(r.output)).toEqual({ ok: '1' });
    expect((r.metadata?.['warnings'] as string[]).length).toBe(5);
    expect((r.metadata?.['warnings'] as string[])[0]).toBe('Parameter 1 ("a[__proto__][polluted]"): skipped, "__proto__" is not allowed as a key.');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(({} as Record<string, unknown>)['y']).toBeUndefined();
  });

  it('with nesting off a key named __proto__ is plain data and pollutes nothing', () => {
    const r = svc.toJson('__proto__=x&toString=y', { nested: false });
    expect(r.output).toBe('{\n  "__proto__": "x",\n  "toString": "y"\n}');
    expect(({} as Record<string, unknown>)['x']).toBeUndefined();
  });

  it('reports shape conflicts instead of overwriting', () => {
    expect(parse('a=1&a[b]=2')).toEqual({ a: '1' });
    expect(warnings('a=1&a[b]=2')).toEqual(['Parameter 2 ("a[b]"): skipped, it conflicts with an earlier parameter that uses the same name with a different shape.']);
    expect(parse('a[b]=1&a=2')).toEqual({ a: { b: '1' } });
    expect(parse('a[]=1&a[b]=2')).toEqual({ a: ['1'] });
  });

  it('skips keys nested deeper than 20 levels', () => {
    const deep = `a${'[x]'.repeat(25)}=1&b=2`;
    expect(parse(deep)).toEqual({ b: '2' });
    expect(warnings(deep)[0]).toContain('nested deeper than 20 levels');
  });

  it('parses 50 000 parameters quickly', () => {
    const q = Array.from({ length: 50_000 }, (_, i) => `k${i}=v%20${i}&list[]=${i}`).join('&');
    const t = performance.now();
    const r = svc.toJson(q);
    expect(performance.now() - t).toBeLessThan(8000); // loose: catches quadratic, not CI coverage overhead
    expect(r.metadata?.['parameters']).toBe(100_000);
    const out = JSON.parse(r.output) as Record<string, unknown>;
    expect(out['k49999']).toBe('v 49999');
    expect((out['list'] as string[]).length).toBe(50_000);
  }, 30000);
});

describe('QueryStringConverterService.toQuery', () => {
  it('registry example', () => {
    const r = svc.toQuery('{"q":"café & bar","page":2,"tags":["a","b"],"filter":{"min":10}}');
    expect(r.output).toBe('q=caf%C3%A9%20%26%20bar&page=2&tags=a&tags=b&filter%5Bmin%5D=10');
    expect(r.metadata?.['parameters']).toBe(5);
  });

  it('array styles: repeat, brackets, comma', () => {
    const v = { tag: ['a b', 'c,d'], n: [1, 2] };
    expect(build(v, { arrayStyle: 'repeat' })).toBe('tag=a%20b&tag=c%2Cd&n=1&n=2');
    expect(build(v, { arrayStyle: 'brackets' })).toBe('tag%5B%5D=a%20b&tag%5B%5D=c%2Cd&n%5B%5D=1&n%5B%5D=2');
    expect(build(v, { arrayStyle: 'brackets', rawBrackets: true })).toBe('tag[]=a%20b&tag[]=c%2Cd&n[]=1&n[]=2');
    expect(build(v, { arrayStyle: 'comma' })).toBe('tag=a%20b,c%2Cd&n=1,2');
  });

  it('RFC 3986: encodes everything except unreserved characters A-Z a-z 0-9 - . _ ~', () => {
    expect(build({ k: "AZaz09-._~!*'();:@&=+$,/?#[] %\"<>" })).toBe('k=AZaz09-._~%21%2A%27%28%29%3B%3A%40%26%3D%2B%24%2C%2F%3F%23%5B%5D%20%25%22%3C%3E');
    expect(build({ 'a b&c=d': 'x' })).toBe('a%20b%26c%3Dd=x');
  });

  it('encodes unicode and emoji as UTF-8', () => {
    expect(build({ 'ключ': '日本 🌍' })).toBe('%D0%BA%D0%BB%D1%8E%D1%87=%E6%97%A5%E6%9C%AC%20%F0%9F%8C%8D');
  });

  it('space as + and leading ?', () => {
    expect(build({ q: 'a b+c' }, { spaceAsPlus: true, questionMark: true })).toBe('?q=a+b%2Bc');
    expect(build({}, { questionMark: true })).toBe('');
  });

  it('writes booleans, numbers, null, empty strings, empty arrays and nested values', () => {
    expect(build({ t: true, f: false, n: 0, x: null, e: '', none: [], big: 1e21 })).toBe('t=true&f=false&n=0&x=&e=&big=1e%2B21');
    expect(build({ a: { b: { c: 1 }, d: [1, 2] } }, { rawBrackets: true })).toBe('a[b][c]=1&a[d]=1&a[d]=2');
    expect(build({ items: [{ id: 1 }, { id: 2 }] }, { rawBrackets: true })).toBe('items[0][id]=1&items[1][id]=2');
    expect(build({ m: [[1, 2], [3]] }, { rawBrackets: true, arrayStyle: 'brackets' })).toBe('m[0][]=1&m[0][]=2&m[1][]=3');
  });

  it.each([
    [{ q: 'red shoes', size: ['42', '43'], filter: { price: { max: '50' } } }, 'repeat'],
    [{ a: ['x y', 'c,d'], b: { c: ['1', '2'], 'k.1': '&=' }, 'é 🌍': '+%' }, 'brackets'],
    [{ items: [{ id: '1', tags: ['a', 'b'] }, { id: '2', tags: ['c', 'd'] }] }, 'brackets'],
  ] as const)('round-trips through toQuery and toJson: %j (%s)', (value, arrayStyle) => {
    for (const rawBrackets of [true, false]) {
      expect(parse(build(value, { arrayStyle, rawBrackets }))).toEqual(value);
    }
  });

  it('rejects JSON that is not an object, invalid JSON and deep nesting', () => {
    expect(svc.toQuery('[1,2]').error).toContain('must be an object');
    expect(svc.toQuery('"text"').error).toContain('must be an object');
    expect(svc.toQuery('null').success).toBe(false);
    expect(svc.toQuery('{"a":').error).toContain('Invalid JSON');
    expect(svc.toQuery(`{"a":${'{"b":'.repeat(30)}1${'}'.repeat(30)}}`).error).toContain('deeper than 20 levels');
    expect(svc.toQuery('  ')).toEqual({ success: true, output: '' });
  });

  it('reports an unpaired surrogate instead of throwing', () => {
    const r = svc.toQuery('{"a":"\\ud83c"}');
    expect(r.success).toBe(false);
    expect(r.error).toContain('unpaired surrogate');
  });
});

describe('query-string-converter runner', () => {
  const run = (input: string, mode?: string, options?: Record<string, unknown>) =>
    runner.run(input, { mode, options }) as { output: string; error?: string; meta?: Record<string, unknown> };

  it('converts a URL to JSON by default', () => {
    const r = run('https://example.com/search?q=red+shoes&size=42&size=43&filter[price][max]=50#top');
    expect(r.output).toBe('{\n  "q": "red shoes",\n  "size": [\n    "42",\n    "43"\n  ],\n  "filter": {\n    "price": {\n      "max": "50"\n    }\n  }\n}');
    expect(r.meta).toEqual({ parameters: 4, warnings: [] });
  });

  it('to-json options: nested and plusAsSpace off', () => {
    expect(run('a[b]=1+2', 'to-json', { nested: false, plusAsSpace: false }).output).toBe('{\n  "a[b]": "1+2"\n}');
  });

  it('builds a query string with RFC 3986 encoding', () => {
    const r = run('{"q":"red shoes!","tag":["a","b"],"page":2}', 'to-query');
    expect(r.output).toBe('q=red%20shoes%21&tag=a&tag=b&page=2');
    expect(r.meta).toEqual({ parameters: 4, warnings: [] });
  });

  it('to-query options: brackets, readable brackets, + for spaces, leading ?', () => {
    const json = '{"q":"a b","tag":["x","y"],"f":{"min":1}}';
    expect(run(json, 'to-query', { arrayStyle: 'brackets' }).output).toBe('q=a%20b&tag%5B%5D=x&tag%5B%5D=y&f%5Bmin%5D=1');
    expect(run(json, 'to-query', { arrayStyle: 'comma', rawBrackets: true, spaceAsPlus: true, questionMark: true }).output).toBe(
      '?q=a+b&tag=x,y&f[min]=1',
    );
  });

  it('reports invalid JSON and non-object JSON', () => {
    expect(run('{bad', 'to-query').error).toMatch(/^Invalid JSON: /);
    expect(run('[1,2]', 'to-query').error).toBe(
      'The JSON must be an object such as { "page": 2, "tags": ["a", "b"] }: each key becomes a parameter.',
    );
  });

  it('returns nothing for blank input', () => {
    expect(run('   ', 'to-json')).toEqual({ output: '' });
  });
});
