// Kubernetes manifest validator, the same code as the website's core/services/k8s-manifest-validator.ts (Kubernetes
// YAML Validator page). Pure functions. Every document is parsed, so a comment such as "# resources:" never
// satisfies a check. Security checks on pod specs come from ./pod-security (the Pod Security Standards checker) and
// are mapped to errors and warnings here; seccomp and Restricted volume types are left to that checker. This file
// adds the manifest checks: required fields, field types, selectors, probes, requests, hostPath sockets, service
// account tokens and Service ports.

import { loadAllYaml } from '../yaml';
import { buildYamlLineIndex, formatPath, type PathSegment } from './yaml-path-lines';
import { POD_SPEC_PATH, checkPodSecurity, type PssFinding } from './pod-security';

export type K8sSeverity = 'error' | 'warning';

export interface K8sManifestFinding {
  severity: K8sSeverity;
  ruleId: string;
  /** 1-based index of the YAML document. */
  document: number;
  /** Kind/name, or "" when the document has no kind. */
  resource: string;
  /** Path inside the document, e.g. spec.template.spec.containers[0].securityContext.privileged; "" for the whole document. */
  path: string;
  line?: number;
  message: string;
}

export interface K8sManifestResult {
  ok: boolean;
  /** Set when the text is empty or is not valid YAML. */
  error?: string;
  /** Number of non-empty documents. */
  documents: number;
  findings: K8sManifestFinding[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

function get(o: unknown, path: PathSegment[]): unknown {
  let cur: unknown = o;
  for (const s of path) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string | number, unknown>)[s];
  }
  return cur;
}

/** Kinds whose pods are meant to keep running, so they need probes. */
const LONG_RUNNING = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'ReplicationController']);
/** Kinds whose spec.selector must match the pod template labels. */
const SELECTOR_KINDS = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job']);
/** Kinds that require spec.selector (apps/v1). */
const SELECTOR_REQUIRED = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet']);
const REPLICA_KINDS = new Set(['Deployment', 'StatefulSet', 'ReplicaSet', 'ReplicationController']);
const CONTAINER_LISTS = ['initContainers', 'containers'] as const;
const DNS_SUBDOMAIN = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/;
const PORT_NAME = /^(?=.*[a-z])[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;
const RUNTIME_SOCKET = /(docker|containerd|crio|cri-dockerd)\.sock$|^\/var\/run\/docker\/?$|^\/run\/containerd\/?$/;

interface Ctx {
  doc: number;
  resource: string;
  out: K8sManifestFinding[];
  lineOf: (segs: PathSegment[]) => number | undefined;
}

function add(ctx: Ctx, severity: K8sSeverity, ruleId: string, segs: PathSegment[], message: string) {
  ctx.out.push({
    severity, ruleId, document: ctx.doc + 1, resource: ctx.resource,
    path: formatPath(segs), line: segs.length ? ctx.lineOf(segs) : undefined, message,
  });
}

const show = (v: unknown) => (typeof v === 'string' ? `"${v}"` : JSON.stringify(v));

/** Label and annotation values must be strings; YAML turns 1.0, true and null into other types. */
function checkStringMap(ctx: Ctx, map: unknown, at: PathSegment[], what: string) {
  if (map === undefined) return;
  if (!isObj(map)) {
    add(ctx, 'error', 'type.map', at, `${formatPath(at)} must be a map of ${what}.`);
    return;
  }
  for (const [k, v] of Object.entries(map)) {
    if (typeof v !== 'string')
      add(ctx, 'error', 'type.label-value', [...at, k],
        `${what} value ${k}: ${show(v)} is not a string; quote it ("${String(v)}").`);
  }
}

function checkMetadata(ctx: Ctx, meta: unknown, at: PathSegment[], requireName: boolean) {
  if (!isObj(meta)) {
    if (requireName) add(ctx, 'error', 'required.metadata-name', [], 'Missing required field: metadata.name');
    return;
  }
  const name = meta['name'];
  if (name === undefined || name === null || name === '') {
    if (requireName && !meta['generateName']) add(ctx, 'error', 'required.metadata-name', [], 'Missing required field: metadata.name');
  } else if (typeof name !== 'string') {
    add(ctx, 'error', 'type.name', [...at, 'name'], `metadata.name ${show(name)} must be a string.`);
  } else if (name.length > 253 || !DNS_SUBDOMAIN.test(name)) {
    add(ctx, 'error', 'name.format', [...at, 'name'],
      `metadata.name "${name}" is not a valid name: use lower-case letters, digits, "-" and ".".`);
  }
  checkStringMap(ctx, meta['labels'], [...at, 'labels'], 'Label');
  checkStringMap(ctx, meta['annotations'], [...at, 'annotations'], 'Annotation');
}

function checkPort(ctx: Ctx, v: unknown, at: PathSegment[], field: string) {
  if (v === undefined) return;
  if (!isInt(v)) add(ctx, 'error', 'type.port', at, `${field} ${show(v)} must be a whole number without quotes.`);
  else if (v < 1 || v > 65535) add(ctx, 'error', 'range.port', at, `${field} ${v} is out of range (1-65535).`);
}

function checkPodSpec(ctx: Ctx, kind: string, spec: Obj, base: PathSegment[]) {
  const P = (...s: PathSegment[]) => [...base, ...s];
  if (spec['automountServiceAccountToken'] !== false)
    add(ctx, 'warning', 'pod.service-account-token', P('automountServiceAccountToken'),
      spec['automountServiceAccountToken'] === true
        ? 'automountServiceAccountToken: true mounts an API token into every container.'
        : 'The service account token is mounted into every container; set automountServiceAccountToken: false unless the app calls the Kubernetes API.');

  arr(spec['volumes']).forEach((v, i) => {
    if (!isObj(v) || !('hostPath' in v)) return;
    const name = typeof v['name'] === 'string' ? ` "${v['name']}"` : '';
    const p = String(get(v, ['hostPath', 'path']) ?? '');
    if (RUNTIME_SOCKET.test(p.replace(/\/+$/, '') || p))
      add(ctx, 'error', 'pod.runtime-socket', P('volumes', i, 'hostPath', 'path'),
        `Volume${name} mounts the container runtime socket ${p}: the pod can control every container on the node.`);
    else
      add(ctx, 'warning', 'pod.host-path', P('volumes', i, 'hostPath'),
        `Volume${name} mounts ${p || 'a path'} from the node (hostPath); use a PVC, configMap, secret or emptyDir.`);
  });

  if (!arr(spec['containers']).length)
    add(ctx, 'error', 'required.containers', P('containers'), 'The pod spec has no containers.');

  for (const list of CONTAINER_LISTS) {
    arr(spec[list]).forEach((c, i) => {
      const C = (...s: PathSegment[]) => P(list, i, ...s);
      if (!isObj(c)) {
        add(ctx, 'error', 'type.container', C(), `${list}[${i}] must be a mapping.`);
        return;
      }
      const who = `${list === 'containers' ? 'Container' : 'Init container'} "${String(c['name'] ?? i)}"`;
      if (typeof c['name'] !== 'string' || !c['name'])
        add(ctx, 'error', 'required.container-name', C('name'), `${list}[${i}] has no name.`);
      if (typeof c['image'] !== 'string' || !c['image'])
        add(ctx, 'error', 'required.image', C('image'), `${who} has no image.`);
      arr(c['ports']).forEach((p, j) => {
        if (!isObj(p)) return;
        checkPort(ctx, p['containerPort'], C('ports', j, 'containerPort'), 'containerPort');
        if (p['containerPort'] === undefined)
          add(ctx, 'error', 'required.container-port', C('ports', j), `${who} has a port without containerPort.`);
        if (p['hostPort'] !== undefined && p['hostPort'] !== 0) checkPort(ctx, p['hostPort'], C('ports', j, 'hostPort'), 'hostPort');
        if (p['name'] !== undefined && (typeof p['name'] !== 'string' || p['name'].length > 15 || !PORT_NAME.test(p['name'])))
          add(ctx, 'error', 'port.name', C('ports', j, 'name'),
            `Port name ${show(p['name'])} is invalid: up to 15 lower-case letters, digits and "-", with at least one letter.`);
      });
      const requests = get(c, ['resources', 'requests']);
      const missing = ['cpu', 'memory'].filter((k) => !isObj(requests) || requests[k] === undefined);
      if (missing.length)
        add(ctx, 'warning', 'container.requests', C('resources', 'requests'),
          `${who} has no ${missing.join(' or ')} request, so the scheduler cannot place it reliably.`);
      if (list === 'containers' && LONG_RUNNING.has(kind)) {
        const noProbe = ['readinessProbe', 'livenessProbe'].filter((k) => !isObj(c[k]));
        if (noProbe.length)
          add(ctx, 'warning', 'container.probes', C(noProbe[0]),
            `${who} has no ${noProbe.join(' or ')}.`);
      }
    });
  }
}

function checkWorkload(ctx: Ctx, kind: string, o: Obj, base: PathSegment[]) {
  const spec = o['spec'];
  if (!isObj(spec)) {
    add(ctx, 'error', 'required.spec', [...base, 'spec'], `${kind} has no spec.`);
    return;
  }
  const S = (...s: PathSegment[]) => [...base, 'spec', ...s];
  if (REPLICA_KINDS.has(kind) && spec['replicas'] !== undefined) {
    const r = spec['replicas'];
    if (!isInt(r)) add(ctx, 'error', 'type.replicas', S('replicas'), `spec.replicas ${show(r)} must be a whole number without quotes.`);
    else if (r < 0) add(ctx, 'error', 'range.replicas', S('replicas'), 'spec.replicas must be >= 0');
  }
  if (SELECTOR_KINDS.has(kind)) {
    const selector = spec['selector'];
    const match = get(selector, ['matchLabels']);
    if (selector === undefined) {
      if (SELECTOR_REQUIRED.has(kind))
        add(ctx, 'error', 'selector.missing', S('selector'), `${kind} has no spec.selector; apps/v1 requires one.`);
    } else if (isObj(match)) {
      checkStringMap(ctx, match, S('selector', 'matchLabels'), 'Label');
      const tl = get(spec, ['template', 'metadata', 'labels']);
      const labels = isObj(tl) ? tl : {};
      for (const [k, v] of Object.entries(match)) {
        if (!(k in labels) || String(labels[k]) !== String(v))
          add(ctx, 'error', 'selector.mismatch', S('selector', 'matchLabels', k),
            `selector.matchLabels ${k}: ${String(v)} does not match the pod template labels${k in labels ? ` (${k}: ${String(labels[k])})` : ''}; the API server rejects it.`);
      }
    } else if (!Array.isArray(get(selector, ['matchExpressions']))) {
      add(ctx, 'error', 'selector.empty', S('selector'), `${kind} spec.selector has no matchLabels or matchExpressions.`);
    }
  }
  const where = POD_SPEC_PATH[kind];
  const metaRel = kind === 'Pod' ? null : where.slice(0, -1).concat('metadata');
  if (metaRel) checkMetadata(ctx, get(o, metaRel), [...base, ...metaRel], false);
  const podSpec = get(o, where);
  if (!isObj(podSpec)) {
    if (kind !== 'Pod') add(ctx, 'error', 'required.pod-template', [...base, ...where], `${kind} has no ${formatPath(where)}.`);
    return;
  }
  checkPodSpec(ctx, kind, podSpec, [...base, ...where]);
}

interface ServiceRef { ctx: Ctx; o: Obj; base: PathSegment[] }
interface WorkloadRef { ns: string; labels: Obj; containers: Obj[] }

function checkService(ref: ServiceRef, workloads: WorkloadRef[]) {
  const { ctx, o, base } = ref;
  const spec = o['spec'];
  if (!isObj(spec)) {
    add(ctx, 'error', 'required.spec', [...base, 'spec'], 'Service has no spec.');
    return;
  }
  const S = (...s: PathSegment[]) => [...base, 'spec', ...s];
  const type = spec['type'] ?? 'ClusterIP';
  if (type === 'ExternalName') return;
  const ports = arr(spec['ports']);
  if (!ports.length) add(ctx, 'error', 'service.ports', S('ports'), 'Service has no ports.');
  const selector = spec['selector'];
  if (selector === undefined || (isObj(selector) && !Object.keys(selector).length))
    add(ctx, 'warning', 'service.selector', S('selector'),
      'Service has no selector, so it gets no endpoints unless you create EndpointSlices yourself.');
  else checkStringMap(ctx, selector, S('selector'), 'Selector');

  const ns = String(get(o, ['metadata', 'namespace']) ?? 'default');
  const matched = isObj(selector) && Object.keys(selector).length
    ? workloads.filter((w) => w.ns === ns && Object.entries(selector).every(([k, v]) => String(w.labels[k]) === String(v) && k in w.labels))
    : [];
  const cPorts = matched.flatMap((w) => w.containers.flatMap((c) => arr(c['ports']).filter(isObj)));

  ports.forEach((p, i) => {
    if (!isObj(p)) return;
    checkPort(ctx, p['port'], S('ports', i, 'port'), 'port');
    if (p['port'] === undefined) add(ctx, 'error', 'required.port', S('ports', i), `ports[${i}] has no port.`);
    if (ports.length > 1 && (typeof p['name'] !== 'string' || !p['name']))
      add(ctx, 'error', 'service.port-name', S('ports', i, 'name'), 'A Service with several ports needs a name on each port.');
    const tp = p['targetPort'] ?? p['port'];
    const tpPath = S('ports', i, p['targetPort'] !== undefined ? 'targetPort' : 'port');
    if (typeof tp === 'string') {
      if (/^\d+$/.test(tp)) {
        add(ctx, 'error', 'service.target-port', tpPath, `targetPort "${tp}" is a quoted number; write it without quotes.`);
        return;
      }
      if (!PORT_NAME.test(tp) || tp.length > 15) {
        add(ctx, 'error', 'service.target-port', tpPath, `targetPort "${tp}" is not a valid port name.`);
        return;
      }
      if (matched.length && !cPorts.some((c) => c['name'] === tp))
        add(ctx, 'warning', 'service.target-port', tpPath, `targetPort "${tp}" is not a named port of the pods this Service selects.`);
    } else if (p['targetPort'] !== undefined) {
      checkPort(ctx, tp, tpPath, 'targetPort');
      if (isInt(tp) && cPorts.length && !cPorts.some((c) => c['containerPort'] === tp))
        add(ctx, 'warning', 'service.target-port', tpPath, `targetPort ${tp} is not a containerPort of the pods this Service selects.`);
    }
  });
}

/** Maps a Pod Security checker finding to this tool's severity; null drops it (covered here, or left to that tool). */
function mapPss(f: PssFinding): K8sSeverity | null {
  switch (f.ruleId) {
    case 'baseline.host-process':
    case 'baseline.privileged':
    case 'baseline.host-namespaces':
    case 'baseline.capabilities':
    case 'baseline.seccomp':
    case 'baseline.selinux':
    case 'baseline.apparmor':
    case 'baseline.proc-mount':
      return 'error';
    case 'baseline.host-ports':
    case 'baseline.sysctls':
    case 'restricted.privilege-escalation':
    case 'restricted.run-as-non-root':
    case 'restricted.run-as-user':
    case 'bp.image-tag':
    case 'bp.resource-limits':
    case 'bp.read-only-root-fs':
      return 'warning';
    case 'restricted.capabilities':
      // Only "does not drop ALL"; adding Baseline capabilities is a Restricted-profile detail.
      return f.path.endsWith('.drop') ? 'warning' : null;
    default:
      // baseline.host-path-volumes (checked here with the socket case), restricted.seccomp,
      // restricted.volume-types (Pod Security checker page) and manifest.* (checked here).
      return null;
  }
}

export function validateK8sManifests(text: string): K8sManifestResult {
  if (!text.trim()) return { ok: false, error: 'Manifest is empty.', documents: 0, findings: [] };
  let docs: unknown[];
  try {
    docs = loadAllYaml(text);
  } catch (e) {
    return { ok: false, error: `YAML syntax error: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`, documents: 0, findings: [] };
  }
  const count = docs.filter((d) => d !== null && d !== undefined).length;
  if (!count) return { ok: false, error: 'Manifest is empty.', documents: 0, findings: [] };

  const index = buildYamlLineIndex(text);
  const out: K8sManifestFinding[] = [];
  const services: ServiceRef[] = [];
  const workloads: WorkloadRef[] = [];

  const visit = (ctx: Ctx, o: unknown, base: PathSegment[]) => {
    if (!isObj(o)) {
      add(ctx, 'error', 'type.document', base,
        `Expected a mapping with apiVersion/kind, got ${Array.isArray(o) ? 'a list' : typeof o}.`);
      return;
    }
    const kind = typeof o['kind'] === 'string' ? o['kind'] : '';
    const name = get(o, ['metadata', 'name']);
    const sub: Ctx = { ...ctx, resource: kind ? `${kind}/${typeof name === 'string' ? name : '(unnamed)'}` : '' };
    if (typeof o['apiVersion'] !== 'string' || !o['apiVersion'])
      add(sub, 'error', 'required.api-version', base.length ? [...base, 'apiVersion'] : [], 'Missing required field: apiVersion');
    if (!kind) add(sub, 'error', 'required.kind', base.length ? [...base, 'kind'] : [], 'Missing required field: kind');
    if (kind.endsWith('List') && Array.isArray(o['items'])) {
      o['items'].forEach((it, i) => visit(ctx, it, [...base, 'items', i]));
      return;
    }
    checkMetadata(sub, o['metadata'], [...base, 'metadata'], true);
    if (POD_SPEC_PATH[kind]) {
      checkWorkload(sub, kind, o, base);
      const ps = get(o, POD_SPEC_PATH[kind]);
      const labels = kind === 'Pod' ? get(o, ['metadata', 'labels']) : get(o, POD_SPEC_PATH[kind].slice(0, -1).concat('metadata', 'labels'));
      if (isObj(ps))
        workloads.push({
          ns: String(get(o, ['metadata', 'namespace']) ?? 'default'),
          labels: isObj(labels) ? labels : {},
          containers: arr(ps['containers']).filter(isObj),
        });
    } else if (kind === 'Service') {
      services.push({ ctx: sub, o, base });
    }
  };

  docs.forEach((d, doc) => {
    if (d === null || d === undefined) return;
    visit({ doc, resource: '', out, lineOf: (s) => index.lineOf(doc, s) }, d, []);
  });
  for (const s of services) checkService(s, workloads);

  const pss = checkPodSecurity(text, 'restricted');
  for (const f of pss.findings) {
    const severity = mapPss(f);
    if (severity)
      out.push({ severity, ruleId: f.ruleId, document: f.document, resource: f.resource, path: f.path, line: f.line, message: f.message });
  }

  out.sort((a, b) => a.document - b.document || (a.line ?? 0) - (b.line ?? 0));
  return { ok: true, documents: count, findings: out };
}

/** One finding as a line of text: "Document 2: message (path, line 14)". */
export function formatK8sFinding(f: K8sManifestFinding, multiDoc: boolean): string {
  const where = f.path ? ` (${f.path}${f.line ? `, line ${f.line}` : ''})` : '';
  return `${multiDoc ? `Document ${f.document}: ` : ''}${f.message}${where}`;
}
