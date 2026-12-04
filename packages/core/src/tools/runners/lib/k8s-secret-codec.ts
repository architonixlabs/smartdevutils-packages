// Ported from the website's K8sSecretCodecService (SmartDevUtils.Client core/services/k8s-secret-codec.service.ts):
// the decode (data -> stringData) and encode (stringData -> data) transforms the workflow builder runs.
import { loadAllYaml, dumpYaml, YAML_CORE_SCHEMA } from '../../../yaml';

export interface CodecResult {
  output: string;
  error?: string;
  metadata?: Record<string, unknown>;
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Returns the decoded text, or a reason why the value has to stay Base64. */
function base64ToText(value: string): { text: string } | { reason: string } {
  const b64 = value.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 !== 0) return { reason: 'not valid Base64' };
  let bin: string;
  try { bin = atob(b64); } catch { return { reason: 'not valid Base64' }; }
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return { reason: `binary (${bytes.length} bytes, not UTF-8)` }; }
  // TextDecoder drops a leading BOM and control bytes would not survive a YAML string: keep those as Base64.
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { reason: 'text with a UTF-8 byte order mark' };
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(text)) return { reason: `binary (${bytes.length} bytes with control characters)` };
  return { text };
}

function dump(doc: unknown): string {
  return dumpYaml(doc, { lineWidth: -1, noRefs: true });
}

function withNotes(body: string, notes: string[]): string {
  return notes.length ? `${body.trimEnd()}\n\n${notes.map(n => `# ${n}`).join('\n')}\n` : body;
}

function label(doc: Obj, index: number): string {
  const meta = isObj(doc['metadata']) ? doc['metadata'] : {};
  return typeof meta['name'] === 'string' ? `${String(doc['kind'] ?? 'object')}/${meta['name']}` : `document ${index + 1}`;
}

/** data (Base64) → stringData (readable). Other fields and documents are kept. */
export function decodeSecret(input: string): CodecResult {
  return transform(input, (doc, where, notes, stats) => {
    const out: Obj = {};
    const data = isObj(doc['data']) ? doc['data'] : {};
    const existing = isObj(doc['stringData']) ? doc['stringData'] : {};
    const text: Obj = {};
    const binary: Obj = {};
    for (const [k, v] of Object.entries(data)) {
      if (k in existing) continue; // stringData wins over data when the API server merges them
      const r = typeof v === 'string' ? base64ToText(v) : { reason: 'not a string' };
      if ('text' in r) { text[k] = r.text; stats.changed++; }
      else { binary[k] = v; stats.kept++; notes.push(`${where}: "${k}" is ${r.reason}; left under data as it was.`); }
    }
    Object.assign(text, existing);
    let placed = false;
    for (const [k, v] of Object.entries(doc)) {
      if (k !== 'data' && k !== 'stringData') { out[k] = v; continue; }
      if (placed) continue;
      placed = true;
      if (Object.keys(binary).length) out['data'] = binary;
      if (Object.keys(text).length || !Object.keys(binary).length) out['stringData'] = text;
    }
    return out;
  }, 'decoded');
}

/** stringData (readable) → data (Base64). */
export function encodeSecret(input: string): CodecResult {
  return transform(input, (doc, where, notes, stats) => {
    const out: Obj = {};
    const merged: Obj = { ...(isObj(doc['data']) ? doc['data'] : {}) };
    for (const [k, v] of Object.entries(isObj(doc['stringData']) ? doc['stringData'] : {})) {
      if (typeof v !== 'string') notes.push(`${where}: "${k}" was ${v === null ? 'null' : typeof v}, not a string; encoded as "${String(v ?? '')}". Quote it in stringData.`);
      merged[k] = utf8ToBase64(String(v ?? ''));
      stats.changed++;
    }
    let placed = false;
    for (const [k, v] of Object.entries(doc)) {
      if (k !== 'data' && k !== 'stringData') { out[k] = v; continue; }
      if (placed) continue;
      placed = true;
      out['data'] = merged;
    }
    return out;
  }, 'encoded');
}

function loadDocs(input: string): { docs: unknown[] } | { error: string } {
  try {
    // CORE_SCHEMA keeps timestamps such as creationTimestamp as strings.
    const docs = loadAllYaml(input.replace(/^\uFEFF/, ''), { schema: YAML_CORE_SCHEMA }).filter(d => d !== null && d !== undefined);
    return { docs };
  } catch (e) {
    return { error: `Invalid YAML: ${(e as Error).message}` };
  }
}

function transform(
  input: string,
  fn: (doc: Obj, where: string, notes: string[], stats: { changed: number; kept: number }) => Obj,
  verb: string,
): CodecResult {
  if (!input.trim()) return { output: '', error: 'Paste a Kubernetes Secret manifest.' };
  const loaded = loadDocs(input);
  if ('error' in loaded) return { output: '', error: loaded.error };
  const notes: string[] = [];
  const stats = { changed: 0, kept: 0 };
  let secrets = 0;
  const visit = (doc: unknown, i: number): unknown => {
    if (!isObj(doc)) return doc;
    if (doc['kind'] === 'List' && Array.isArray(doc['items'])) return { ...doc, items: doc['items'].map(visit) };
    const looksLikeSecret = doc['kind'] === 'Secret' || (doc['kind'] === undefined && (isObj(doc['data']) || isObj(doc['stringData'])));
    if (!looksLikeSecret) { notes.push(`${label(doc, i)} is not a Secret; left unchanged.`); return doc; }
    secrets++;
    return fn(doc, label(doc, i), notes, stats);
  };
  const docs = loaded.docs.map(visit);
  if (!secrets) return { output: '', error: 'No Secret found. Expected a manifest with "kind: Secret" and a data: or stringData: map.' };
  return {
    output: withNotes(docs.map(dump).join('---\n'), notes),
    metadata: { secrets, [verb]: stats.changed, keptAsBase64: stats.kept, notes },
  };
}
