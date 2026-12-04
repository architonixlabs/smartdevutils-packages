// Same code as the website's core/services/yaml-path-lines.ts.
// Maps YAML paths (spec.containers[0].image) to 1-based line numbers. js-yaml returns plain values without
// positions, so this scans the text by indentation. It understands block mappings, block sequences, quoted keys and
// block scalars (| and >), which covers Kubernetes manifests and GitHub workflows as people write them. Flow
// collections ({a: 1} or [a, b]) are not entered: a path inside one resolves to the line of its nearest parent.

export type PathSegment = string | number;

const PLAIN_KEY = /^[A-Za-z_$][\w$-]*$/;

/** Canonical text form of a path: `spec.containers[0].securityContext`, with odd keys as `metadata.annotations["a/b"]`. */
export function formatPath(segments: readonly PathSegment[]): string {
  let out = '';
  for (const s of segments) {
    if (typeof s === 'number') out += `[${s}]`;
    else if (PLAIN_KEY.test(s)) out += out ? `.${s}` : s;
    else out += `[${JSON.stringify(s)}]`;
  }
  return out;
}

export interface YamlLineIndex {
  /** Line of the exact path, or of its closest ancestor present in the text; undefined when nothing matches. */
  lineOf(doc: number, segments: readonly PathSegment[]): number | undefined;
  /** Number of documents found; matches js-yaml's loadAll for ordinary input. */
  readonly documents: number;
}

interface Frame {
  col: number;
  kind: 'key' | 'item';
  segs: PathSegment[];
  index: number;
}

const DOC_START = /^---(\s|$)/;
const DOC_END = /^\.\.\.\s*$/;
const KEY_RE = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#'"{[\]},&*!|>%@`-][^#]*?|-[^\s#][^#]*?)\s*:(?:\s|$)/;

function unquote(k: string): string {
  if (k.startsWith('"')) {
    try {
      return JSON.parse(k) as string;
    } catch {
      return k.slice(1, -1);
    }
  }
  if (k.startsWith("'")) return k.slice(1, -1).replace(/''/g, "'");
  return k.trim();
}

const isContent = (line: string) => {
  const t = line.trim();
  return t !== '' && !t.startsWith('#');
};

export function buildYamlLineIndex(text: string): YamlLineIndex {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const maps: Map<string, number>[] = [];

  // Split into documents the way js-yaml counts them.
  const docs: { start: number; end: number }[] = [];
  let segStart = 0;
  let explicit = false;
  const close = (end: number) => {
    const body = lines.slice(segStart, end);
    if (explicit || body.some(isContent)) docs.push({ start: segStart, end });
  };
  for (let i = 0; i < lines.length; i++) {
    if (DOC_START.test(lines[i])) {
      close(i);
      segStart = i + 1;
      explicit = true;
    } else if (DOC_END.test(lines[i])) {
      close(i);
      segStart = i + 1;
      explicit = false;
    }
  }
  close(lines.length);

  for (const d of docs) {
    const map = new Map<string, number>();
    maps.push(map);
    const stack: Frame[] = [];
    let blockIndent = -1; // inside a block scalar: skip lines indented deeper than this
    for (let i = d.start; i < d.end; i++) {
      const raw = lines[i];
      const indent = raw.length - raw.trimStart().length;
      if (blockIndent >= 0) {
        if (raw.trim() === '' || indent > blockIndent) continue;
        blockIndent = -1;
      }
      if (!isContent(raw)) continue;
      let col = indent;
      let rest = raw.slice(indent);
      const lineNo = i + 1;
      // Sequence items, possibly nested on one line: "- - a" or "- name: x".
      for (;;) {
        const m = /^-(\s+|$)/.exec(rest);
        if (!m) break;
        while (stack.length && stack[stack.length - 1].col > col) stack.pop();
        let index = 0;
        const top = stack[stack.length - 1];
        if (top && top.kind === 'item' && top.col === col) {
          index = top.index + 1;
          stack.pop();
        }
        const parent = stack[stack.length - 1];
        const segs = [...(parent ? parent.segs : []), index];
        stack.push({ col, kind: 'item', segs, index });
        const p = formatPath(segs);
        if (!map.has(p)) map.set(p, lineNo);
        col += m[0].length;
        rest = rest.slice(m[0].length);
        if (!rest) break;
      }
      if (!rest || rest.startsWith('#')) continue;
      const km = KEY_RE.exec(rest);
      if (!km) continue;
      while (stack.length && stack[stack.length - 1].col >= col) {
        const top = stack[stack.length - 1];
        // A key on the same column as the item that holds it ("- name: a" then "  image: b") is that item's child.
        if (top.kind === 'item' && top.col < col) break;
        stack.pop();
      }
      const parent = stack[stack.length - 1];
      const segs = [...(parent ? parent.segs : []), unquote(km[1])];
      stack.push({ col, kind: 'key', segs, index: 0 });
      const p = formatPath(segs);
      if (!map.has(p)) map.set(p, lineNo);
      const value = rest.slice(km[0].length).trim();
      if (/^[|>][0-9+-]*\s*(#.*)?$/.test(value)) blockIndent = indent;
      // A block scalar inside "- key: |" belongs to the key's column, not the dash's.
      if (blockIndent >= 0 && col > indent) blockIndent = col;
    }
  }

  return {
    documents: docs.length,
    lineOf(doc: number, segments: readonly PathSegment[]): number | undefined {
      const map = maps[doc];
      if (!map) return undefined;
      for (let n = segments.length; n > 0; n--) {
        const hit = map.get(formatPath(segments.slice(0, n)));
        if (hit !== undefined) return hit;
      }
      return undefined;
    },
  };
}
