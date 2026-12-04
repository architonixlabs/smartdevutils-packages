// The website's logfmt-to-json vitest, run against the ported module, plus runner-level checks for every mode.
import { describe, expect, it } from 'vitest';
import { runner } from './logfmt-to-json';
import {
  EXAMPLE_JSON, EXAMPLE_LOGFMT, EXAMPLE_PREFIXED, PREFIX_KEY, convert, convertValue, formatValue, parseLine,
  parseLogfmt, readJsonObjects, toCsv, tokenize,
} from './lib/logfmt-to-json';

const run = (input: string, mode?: string, options?: Record<string, unknown>) =>
  runner.run(input, { mode, options }) as { output: string; error?: string; meta?: Record<string, unknown> };

describe('logfmt-to-json runner', () => {
  it('emits NDJSON by default', () => {
    expect(run('level=info msg="request served" status=200\nlevel=error status=504 retry').output).toBe(
      '{"level":"info","msg":"request served","status":"200"}\n{"level":"error","status":"504","retry":true}',
    );
  });

  it('emits a JSON array with converted types', () => {
    expect(run('a=1 ok=true id=007', 'to-json', { asArray: true, convertTypes: true }).output).toBe(
      '[\n  {\n    "a": 1,\n    "ok": true,\n    "id": "007"\n  }\n]',
    );
  });

  it('detects a leading time and level unless told not to', () => {
    expect(run('2026-11-30T10:00:00Z WARN a=1').output).toBe('{"time":"2026-11-30T10:00:00Z","level":"warn","a":"1"}');
    expect(run('2026-11-30T10:00:00Z WARN a=1', 'to-json', { detectPrefix: false }).output).toBe(
      '{"_prefix":"2026-11-30T10:00:00Z","WARN":true,"a":"1"}',
    );
  });

  it('writes CSV with the union of keys', () => {
    expect(run('a=1 b="x, y"\nb=2 c=3', 'to-csv').output).toBe('a,b,c\n1,"x, y",\n,2,3');
  });

  it('writes logfmt from JSON and reports notes in meta', () => {
    const r = run('{"a":[1,2],"n":null,"bad key":"v"}', 'from-json');
    expect(r.output).toBe('a=[1,2] n=null bad_key=v');
    expect(r.meta?.notes).toEqual(['object 1: key "bad key" written as "bad_key"']);
  });

  it('returns the website error for input that is not JSON', () => {
    expect(run('nope', 'from-json')).toMatchObject({ output: '', error: 'Could not read the input as JSON or NDJSON.' });
    expect(run('42', 'from-json').error).toBe('Expected a JSON object, an array of objects, or NDJSON (one object per line).');
  });

  it('returns nothing for blank input', () => {
    expect(run('  \n').output).toBe('');
    expect(run('  \n').error).toBeUndefined();
  });
});


const rec = (line: string, opts = {}) => parseLine(line, 1, opts)!.record;

describe('tokenize / parseLine', () => {
  it('parses the canonical example', () => {
    expect(rec('ts=2026-11-30T10:00:00Z level=error msg="upstream timed out" path=/v1/orders status=504 latency=1.2s')).toEqual({
      ts: '2026-11-30T10:00:00Z', level: 'error', msg: 'upstream timed out', path: '/v1/orders', status: '504', latency: '1.2s',
    });
  });

  it('handles escapes inside quoted values', () => {
    expect(rec('msg="say \\"hi\\"\\n\\tback\\\\slash \\u00e9" k=v')).toEqual({ msg: 'say "hi"\n\tback\\slash é', k: 'v' });
  });

  it('treats a key without = as a flag and an empty value as ""', () => {
    expect(rec('cached a= b=""')).toEqual({ cached: true, a: '', b: '' });
    expect(rec('a=1 debug')).toEqual({ a: '1', debug: true });
  });

  it('keeps = inside bare values after the first one', () => {
    expect(rec('q=a=b url=https://example.com/?x=1')).toEqual({ q: 'a=b', url: 'https://example.com/?x=1' });
  });

  it('reports duplicate keys and keeps the last value', () => {
    const p = parseLine('id=1 id=2', 3)!;
    expect(p.record).toEqual({ id: '2' });
    expect(p.notes).toEqual(['line 3: duplicate key "id" (last value kept)']);
  });

  it('reads an unterminated quote to the end of the line with a note', () => {
    const p = parseLine('msg="oops k=v', 1)!;
    expect(p.record).toEqual({ msg: 'oops k=v' });
    expect(p.notes[0]).toMatch(/unterminated quote/);
  });

  it('detects a leading timestamp and level without keys', () => {
    expect(rec('2026-11-30T10:00:00Z INFO key=val')).toEqual({ time: '2026-11-30T10:00:00Z', level: 'info', key: 'val' });
    expect(rec('2026-11-30 10:00:05 WARN a=1')).toEqual({ time: '2026-11-30T10:00:05', level: 'warn', a: '1' });
    expect(rec('[2026-11-30T10:00:09Z] [ERROR] worker: job=import')).toEqual({
      [PREFIX_KEY]: 'worker:', time: '2026-11-30T10:00:09Z', level: 'error', job: 'import',
    });
  });

  it('does not let a detected time or level replace an explicit key', () => {
    expect(rec('2026-11-30T10:00:00Z INFO level=debug x=1')).toEqual({
      [PREFIX_KEY]: 'info', time: '2026-11-30T10:00:00Z', level: 'debug', x: '1',
    });
  });

  it('puts free text in _prefix and can turn detection off', () => {
    expect(rec('Server started on port=8080')).toEqual({ Server: true, started: true, on: true, port: '8080' });
    expect(rec('"hello world" a=1')).toEqual({ [PREFIX_KEY]: 'hello world', a: '1' });
    expect(rec('2026-11-30T10:00:00Z INFO a=1', { detectPrefix: false })).toEqual({ [PREFIX_KEY]: '2026-11-30T10:00:00Z', INFO: true, a: '1' });
  });

  it('flags lines without pairs', () => {
    expect(parseLine('just some text here', 2)!.notes).toEqual([]);
    expect(parseLine('2026-11-30T10:00:00Z ERROR', 2)!.notes).toEqual(['line 2: no key=value pairs found']);
    expect(parseLine('   ', 1)).toBeNull();
  });

  it('tokenize reports quoted bare tokens', () => {
    expect(tokenize('"a b" c=d')[0]).toMatchObject({ key: 'a b', value: null, quotedBare: true });
  });
});

describe('type conversion', () => {
  it('converts numbers and booleans only when they are exact', () => {
    expect(convertValue('504')).toBe(504);
    expect(convertValue('-1.5e3')).toBe(-1500);
    expect(convertValue('true')).toBe(true);
    expect(convertValue('false')).toBe(false);
    expect(convertValue('007')).toBe('007');
    expect(convertValue('1.2s')).toBe('1.2s');
    expect(convertValue('12345678901234567890')).toBe('12345678901234567890');
    expect(convertValue('TRUE')).toBe('TRUE');
  });

  it('applies to parsed values', () => {
    expect(rec('status=504 ok=false id=007', { convertTypes: true })).toEqual({ status: 504, ok: false, id: '007' });
  });
});

describe('convert', () => {
  it('to-json emits NDJSON by default and an array on request', () => {
    const r = convert(EXAMPLE_LOGFMT, 'to-json');
    expect(r.lineCount).toBe(3);
    const lines = r.output.split('\n');
    expect(lines).toHaveLength(3);
    expect(JSON.parse(lines[2])).toMatchObject({ level: 'warn', cached: true, rows: '1200' });
    const a = convert(EXAMPLE_LOGFMT, 'to-json', { asArray: true, convertTypes: true });
    const arr = JSON.parse(a.output);
    expect(arr[1]).toMatchObject({ status: 504, retry: true, latency: '1.2s' });
  });

  it('to-csv uses the union of keys as columns', () => {
    const r = convert('a=1 b="x, y"\nb=2 c=3', 'to-csv');
    expect(r.output).toBe('a,b,c\n1,"x, y",\n,2,3');
    expect(r.columns).toEqual(['a', 'b', 'c']);
  });

  it('csv escapes quotes', () => {
    expect(toCsv([{ m: 'say "hi"' }])).toBe('m\n"say ""hi"""');
  });

  it('handles the prefixed example with notes', () => {
    const r = convert(EXAMPLE_PREFIXED, 'to-json');
    expect(r.rows[1]).toMatchObject({ time: '2026-11-30T10:00:05', msg: 'config "retries" missing, using 3' });
    expect(r.rows[2]).toMatchObject({ [PREFIX_KEY]: 'worker:', id: '43' });
    expect(r.notes).toEqual(['line 3: duplicate key "id" (last value kept)']);
  });

  it('from-json writes logfmt with quoting and flattening', () => {
    const r = convert(EXAMPLE_JSON, 'from-json');
    expect(r.output.split('\n')[0]).toBe(
      'time=2026-11-30T10:00:00Z level=info msg="user signed in" user.id=7 user.email=dev@example.com mfa=true',
    );
    expect(r.lineCount).toBe(2);
    expect(r.columns).toContain('user.email');
  });

  it('from-json accepts an array, a single object and reports non-objects', () => {
    expect(convert('[{"a":1},2,{"b":"x y"}]', 'from-json')).toMatchObject({ output: 'a=1\nb="x y"', notes: ['item 2: not an object (skipped)'] });
    expect(convert('{"_prefix":"2026-11-30T10:00:00Z INFO","k":""}', 'from-json').output).toBe('2026-11-30T10:00:00Z INFO k=""');
    expect(convert('{"a":[1,2],"n":null,"bad key":"v"}', 'from-json')).toMatchObject({
      output: 'a=[1,2] n=null bad_key=v',
      notes: ['object 1: key "bad key" written as "bad_key"'],
    });
    expect(convert('nope', 'from-json')).toMatchObject({ ok: false });
    expect(convert('42', 'from-json').ok).toBe(false);
  });

  it('round-trips logfmt -> JSON -> logfmt', () => {
    const src = 'msg="a \\"quoted\\" value\\nnext" path=/x empty="" n=5';
    const json = convert(src, 'to-json').output;
    expect(convert(json, 'from-json').output).toBe(src);
  });

  it('reads NDJSON with a bad line', () => {
    const r = readJsonObjects('{"a":1}\n{bad\n{"b":2}');
    expect(r.objects).toHaveLength(2);
    expect(r.notes[0]).toMatch(/^line 2: invalid JSON/);
  });

  it('formatValue quotes only when needed', () => {
    expect(formatValue('plain')).toBe('plain');
    expect(formatValue('')).toBe('""');
    expect(formatValue('a=b')).toBe('"a=b"');
    expect(formatValue('tab\there')).toBe('"tab\\there"');
    expect(formatValue('\u0001')).toBe('"\\u0001"');
    expect(formatValue(1.5)).toBe('1.5');
  });

  it('returns an empty result for blank input and caps notes', () => {
    expect(convert('  \n', 'to-json')).toMatchObject({ ok: true, output: '', lineCount: 0 });
    const many = Array.from({ length: 40 }, () => 'a=1 a=2').join('\n');
    const r = convert(many, 'to-json');
    expect(r.notes).toHaveLength(26);
    expect(r.notes[25]).toBe('…and 15 more');
    expect(parseLogfmt('a=1\r\nb=2')).toHaveLength(2);
  });
});
