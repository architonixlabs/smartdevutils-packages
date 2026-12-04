// Kubernetes Pod Security Standards checker, the same code as the website's
// core/services/k8s-pod-security-checker.ts (Kubernetes Pod Security Checker page). Pure functions: reads multi-document YAML, finds every pod
// spec (Pod, Deployment, StatefulSet, DaemonSet, ReplicaSet, Job, CronJob, and the same inside a List) and checks each
// container, init container and ephemeral container against the Baseline and Restricted profiles
// (https://kubernetes.io/docs/concepts/security/pod-security-standards/), plus a few non-PSS best practices.

import { loadAllYaml } from '../yaml';
import { buildYamlLineIndex, formatPath, type PathSegment } from './yaml-path-lines';

export type PssProfile = 'baseline' | 'restricted';
export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type FindingGroup = 'baseline' | 'restricted' | 'best-practice' | 'manifest';

export interface PssFinding {
  severity: Severity;
  group: FindingGroup;
  ruleId: string;
  resource: string;
  document: number;
  path: string;
  line?: number;
  message: string;
  fix: string;
}

export interface PssSummary {
  documents: number;
  podSpecs: number;
  containers: number;
  counts: Record<Severity, number>;
  baselinePass: boolean;
  restrictedPass: boolean;
  bestPracticeWarnings: number;
  manifestIssues: number;
}

export interface PssResult {
  ok: boolean;
  error?: string;
  profile: PssProfile;
  /** Findings for the chosen profile, best practices and manifest checks, sorted by severity then position. */
  findings: PssFinding[];
  summary?: PssSummary;
  skipped: string[];
  report: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low'];

/** Capabilities Baseline lets a container add. */
export const BASELINE_ALLOWED_CAPS = new Set([
  'AUDIT_WRITE', 'CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID', 'KILL', 'MKNOD', 'NET_BIND_SERVICE', 'SETFCAP',
  'SETGID', 'SETPCAP', 'SETUID', 'SYS_CHROOT',
]);

/** The safe sysctl set (Kubernetes 1.29+). */
export const SAFE_SYSCTLS = new Set([
  'kernel.shm_rmid_forced', 'net.ipv4.ip_local_port_range', 'net.ipv4.ip_unprivileged_port_start',
  'net.ipv4.tcp_syncookies', 'net.ipv4.ping_group_range', 'net.ipv4.ip_local_reserved_ports',
  'net.ipv4.tcp_keepalive_time', 'net.ipv4.tcp_fin_timeout', 'net.ipv4.tcp_keepalive_intvl',
  'net.ipv4.tcp_keepalive_probes',
]);

/** Volume types Restricted allows. */
export const RESTRICTED_VOLUME_TYPES = new Set([
  'configMap', 'csi', 'downwardAPI', 'emptyDir', 'ephemeral', 'persistentVolumeClaim', 'projected', 'secret',
]);

const SELINUX_TYPES = new Set(['', 'container_t', 'container_init_t', 'container_kvm_t', 'container_engine_t']);
const APPARMOR_ANNOTATION = 'container.apparmor.security.beta.kubernetes.io/';

/** Where the pod spec sits for each workload kind. */
export const POD_SPEC_PATH: Record<string, PathSegment[]> = {
  Pod: ['spec'],
  Deployment: ['spec', 'template', 'spec'],
  StatefulSet: ['spec', 'template', 'spec'],
  DaemonSet: ['spec', 'template', 'spec'],
  ReplicaSet: ['spec', 'template', 'spec'],
  ReplicationController: ['spec', 'template', 'spec'],
  Job: ['spec', 'template', 'spec'],
  CronJob: ['spec', 'jobTemplate', 'spec', 'template', 'spec'],
};

const CONTAINER_LISTS = ['initContainers', 'containers', 'ephemeralContainers'] as const;
const CONTAINER_WORD: Record<(typeof CONTAINER_LISTS)[number], string> = {
  initContainers: 'Init container',
  containers: 'Container',
  ephemeralContainers: 'Ephemeral container',
};

function get(o: unknown, path: PathSegment[]): unknown {
  let cur: unknown = o;
  for (const s of path) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string | number, unknown>)[s];
  }
  return cur;
}

interface Ctx {
  doc: number;
  resource: string;
  out: PssFinding[];
  lineOf: (segs: PathSegment[]) => number | undefined;
}

function add(ctx: Ctx, severity: Severity, group: FindingGroup, ruleId: string, segs: PathSegment[], message: string, fix: string) {
  ctx.out.push({
    severity, group, ruleId, resource: ctx.resource, document: ctx.doc + 1,
    path: formatPath(segs), line: ctx.lineOf(segs), message, fix,
  });
}

const capName = (c: unknown) => String(c).toUpperCase().replace(/^CAP_/, '');

/** Checks one pod spec; `base` is the path to it inside the document, `meta` the pod (template) metadata. */
function checkPodSpec(ctx: Ctx, spec: Obj, base: PathSegment[], meta: Obj | undefined, metaBase: PathSegment[]): number {
  const P = (...s: PathSegment[]) => [...base, ...s];
  const psc = isObj(spec['securityContext']) ? spec['securityContext'] : {};
  const windows = get(spec, ['os', 'name']) === 'windows';

  // ---- Baseline, pod level
  if (get(psc, ['windowsOptions', 'hostProcess']) === true)
    add(ctx, 'critical', 'baseline', 'baseline.host-process', P('securityContext', 'windowsOptions', 'hostProcess'),
      'The pod runs as a Windows HostProcess container, with full access to the node.',
      'Remove windowsOptions.hostProcess or set it to false.');
  for (const ns of ['hostNetwork', 'hostPID', 'hostIPC'] as const) {
    if (spec[ns] === true)
      add(ctx, 'high', 'baseline', 'baseline.host-namespaces', P(ns),
        `${ns}: true shares the node's ${ns === 'hostNetwork' ? 'network' : ns === 'hostPID' ? 'process' : 'IPC'} namespace with the pod.`,
        `Remove ${ns} or set it to false.`);
  }
  arr(spec['volumes']).forEach((v, i) => {
    if (!isObj(v)) return;
    const name = typeof v['name'] === 'string' ? ` "${v['name']}"` : '';
    if ('hostPath' in v)
      add(ctx, 'high', 'baseline', 'baseline.host-path-volumes', P('volumes', i, 'hostPath'),
        `Volume${name} mounts a path from the node (hostPath).`,
        'Use a persistentVolumeClaim, configMap, secret or emptyDir volume instead.');
  });
  checkSeccomp(ctx, psc, P('securityContext'), 'The pod');
  checkSelinux(ctx, psc, P('securityContext'), 'The pod');
  checkAppArmorType(ctx, psc, P('securityContext'), 'The pod');
  arr(psc['sysctls']).forEach((s, i) => {
    const n = isObj(s) ? String(s['name'] ?? '') : '';
    if (n && !SAFE_SYSCTLS.has(n))
      add(ctx, 'high', 'baseline', 'baseline.sysctls', P('securityContext', 'sysctls', i, 'name'),
        `Sysctl ${n} is outside the safe set and can affect other pods on the node.`,
        'Remove it, or keep it only for a namespace that runs the Privileged profile.');
  });
  const ann = meta && isObj(meta['annotations']) ? meta['annotations'] : {};
  for (const [k, v] of Object.entries(ann)) {
    if (!k.startsWith(APPARMOR_ANNOTATION)) continue;
    const val = String(v);
    if (val !== 'runtime/default' && !val.startsWith('localhost/'))
      add(ctx, 'high', 'baseline', 'baseline.apparmor', [...metaBase, 'annotations', k],
        `AppArmor annotation for container "${k.slice(APPARMOR_ANNOTATION.length)}" is ${val}.`,
        'Use runtime/default or a localhost/ profile, or set securityContext.appArmorProfile.type: RuntimeDefault.');
  }

  // ---- Restricted, pod level
  arr(spec['volumes']).forEach((v, i) => {
    if (!isObj(v)) return;
    const type = Object.keys(v).find((k) => k !== 'name');
    if (type && type !== 'hostPath' && !RESTRICTED_VOLUME_TYPES.has(type))
      add(ctx, 'medium', 'restricted', 'restricted.volume-types', P('volumes', i, type),
        `Volume type ${type}${typeof v['name'] === 'string' ? ` ("${v['name']}")` : ''} is not allowed by Restricted.`,
        'Use configMap, csi, downwardAPI, emptyDir, ephemeral, persistentVolumeClaim, projected or secret.');
  });
  const podNonRoot = psc['runAsNonRoot'];
  const podSeccomp = get(psc, ['seccompProfile', 'type']);
  if (psc['runAsUser'] === 0)
    add(ctx, 'high', 'restricted', 'restricted.run-as-user', P('securityContext', 'runAsUser'),
      'runAsUser: 0 runs every container of the pod as root.', 'Set runAsUser to a non-zero UID, for example 10001.');
  if (podNonRoot === false)
    add(ctx, 'medium', 'restricted', 'restricted.run-as-non-root', P('securityContext', 'runAsNonRoot'),
      'runAsNonRoot is false at pod level.', 'Set securityContext.runAsNonRoot: true.');

  // ---- Containers
  let count = 0;
  const missingNonRoot: string[] = [];
  const missingSeccomp: string[] = [];
  for (const list of CONTAINER_LISTS) {
    arr(spec[list]).forEach((c, i) => {
      if (!isObj(c)) return;
      count++;
      const cb = P(list, i);
      const C = (...s: PathSegment[]) => [...cb, ...s];
      const who = `${CONTAINER_WORD[list]} "${String(c['name'] ?? i)}"`;
      const sc = isObj(c['securityContext']) ? c['securityContext'] : {};

      // Baseline
      if (get(sc, ['windowsOptions', 'hostProcess']) === true)
        add(ctx, 'critical', 'baseline', 'baseline.host-process', C('securityContext', 'windowsOptions', 'hostProcess'),
          `${who} runs as a Windows HostProcess container.`, 'Remove windowsOptions.hostProcess or set it to false.');
      if (sc['privileged'] === true)
        add(ctx, 'critical', 'baseline', 'baseline.privileged', C('securityContext', 'privileged'),
          `${who} runs privileged: it can reach every device on the node and escape the container.`,
          'Remove privileged: true. Add only the specific capability the process needs.');
      arr(get(sc, ['capabilities', 'add'])).forEach((cap, j) => {
        if (!BASELINE_ALLOWED_CAPS.has(capName(cap)))
          add(ctx, 'high', 'baseline', 'baseline.capabilities', C('securityContext', 'capabilities', 'add', j),
            `${who} adds capability ${String(cap)}, which Baseline does not allow.`,
            `Remove ${String(cap)} from capabilities.add.`);
      });
      arr(c['ports']).forEach((p, j) => {
        const hp = isObj(p) ? p['hostPort'] : undefined;
        if (hp !== undefined && hp !== null && hp !== 0)
          add(ctx, 'high', 'baseline', 'baseline.host-ports', C('ports', j, 'hostPort'),
            `${who} binds hostPort ${String(hp)} on the node.`, 'Remove hostPort and expose the port through a Service.');
      });
      checkSeccomp(ctx, sc, C('securityContext'), who);
      checkSelinux(ctx, sc, C('securityContext'), who);
      checkAppArmorType(ctx, sc, C('securityContext'), who);
      if (sc['procMount'] !== undefined && sc['procMount'] !== 'Default')
        add(ctx, 'high', 'baseline', 'baseline.proc-mount', C('securityContext', 'procMount'),
          `${who} sets procMount: ${String(sc['procMount'])}, which unmasks /proc.`, 'Remove procMount or set it to Default.');

      // Restricted
      if (!windows && sc['allowPrivilegeEscalation'] !== false)
        add(ctx, 'medium', 'restricted', 'restricted.privilege-escalation', C('securityContext', 'allowPrivilegeEscalation'),
          sc['allowPrivilegeEscalation'] === true
            ? `${who} sets allowPrivilegeEscalation: true.`
            : `${who} does not set allowPrivilegeEscalation: false (setuid binaries could gain privileges).`,
          'Set securityContext.allowPrivilegeEscalation: false.');
      if (sc['runAsNonRoot'] === false)
        add(ctx, 'medium', 'restricted', 'restricted.run-as-non-root', C('securityContext', 'runAsNonRoot'),
          `${who} sets runAsNonRoot: false.`, 'Set securityContext.runAsNonRoot: true.');
      else if (sc['runAsNonRoot'] !== true && podNonRoot !== true) missingNonRoot.push(who);
      if (sc['runAsUser'] === 0)
        add(ctx, 'high', 'restricted', 'restricted.run-as-user', C('securityContext', 'runAsUser'),
          `${who} sets runAsUser: 0 (root).`, 'Set runAsUser to a non-zero UID, for example 10001.');
      const cSeccomp = get(sc, ['seccompProfile', 'type']);
      if (!windows && cSeccomp === undefined && podSeccomp !== 'RuntimeDefault' && podSeccomp !== 'Localhost')
        missingSeccomp.push(who);
      if (!windows) {
        const drop = arr(get(sc, ['capabilities', 'drop'])).map(capName);
        if (!drop.includes('ALL'))
          add(ctx, 'medium', 'restricted', 'restricted.capabilities', C('securityContext', 'capabilities', 'drop'),
            `${who} does not drop ALL capabilities.`, 'Set securityContext.capabilities.drop: ["ALL"].');
        arr(get(sc, ['capabilities', 'add'])).forEach((cap, j) => {
          const n = capName(cap);
          if (n !== 'NET_BIND_SERVICE' && BASELINE_ALLOWED_CAPS.has(n))
            add(ctx, 'medium', 'restricted', 'restricted.capabilities', C('securityContext', 'capabilities', 'add', j),
              `${who} adds ${String(cap)}; Restricted allows only NET_BIND_SERVICE.`, `Remove ${String(cap)} from capabilities.add.`);
        });
      }

      // Best practices (not PSS)
      if (list !== 'ephemeralContainers') {
        const image = typeof c['image'] === 'string' ? c['image'] : '';
        if (image && !image.includes('@')) {
          const lastPart = image.slice(image.lastIndexOf('/') + 1);
          const tag = lastPart.includes(':') ? lastPart.slice(lastPart.indexOf(':') + 1) : '';
          if (!tag || tag === 'latest')
            add(ctx, 'low', 'best-practice', 'bp.image-tag', C('image'),
              `${who} uses image ${image} ${tag ? 'with the :latest tag' : 'without a tag'}, so the version can change on any restart.`,
              'Pin a version tag (nginx:1.27) or a digest (@sha256:...).');
        }
        const limits = get(c, ['resources', 'limits']);
        const missing = ['cpu', 'memory'].filter((k) => !isObj(limits) || limits[k] === undefined);
        if (missing.length)
          add(ctx, 'low', 'best-practice', 'bp.resource-limits', C('resources', 'limits'),
            `${who} has no ${missing.join(' or ')} limit.`, `Set resources.limits.${missing.join(' and resources.limits.')}.`);
        if (sc['readOnlyRootFilesystem'] !== true)
          add(ctx, 'low', 'best-practice', 'bp.read-only-root-fs', C('securityContext', 'readOnlyRootFilesystem'),
            `${who} can write to its root filesystem.`,
            'Set securityContext.readOnlyRootFilesystem: true and mount an emptyDir where it needs to write.');
      }
    });
  }
  if (missingNonRoot.length)
    add(ctx, 'medium', 'restricted', 'restricted.run-as-non-root', P('securityContext', 'runAsNonRoot'),
      `runAsNonRoot: true is not set on the pod or on ${missingNonRoot.join(', ')}, so the image's user (often root) is used.`,
      'Set spec.securityContext.runAsNonRoot: true (or on every container).');
  if (missingSeccomp.length)
    add(ctx, 'medium', 'restricted', 'restricted.seccomp', P('securityContext', 'seccompProfile', 'type'),
      `No seccomp profile for ${missingSeccomp.join(', ')}.`,
      'Set spec.securityContext.seccompProfile.type: RuntimeDefault.');
  return count;
}

function checkSeccomp(ctx: Ctx, sc: Obj, at: PathSegment[], who: string) {
  if (get(sc, ['seccompProfile', 'type']) === 'Unconfined')
    add(ctx, 'high', 'baseline', 'baseline.seccomp', [...at, 'seccompProfile', 'type'],
      `${who} turns seccomp off (Unconfined).`, 'Use seccompProfile.type: RuntimeDefault or Localhost.');
}

function checkSelinux(ctx: Ctx, sc: Obj, at: PathSegment[], who: string) {
  const se = sc['seLinuxOptions'];
  if (!isObj(se)) return;
  if (se['type'] !== undefined && !SELINUX_TYPES.has(String(se['type'])))
    add(ctx, 'high', 'baseline', 'baseline.selinux', [...at, 'seLinuxOptions', 'type'],
      `${who} sets SELinux type ${String(se['type'])}.`, 'Remove seLinuxOptions.type or use container_t, container_init_t or container_kvm_t.');
  for (const k of ['user', 'role'] as const) {
    if (se[k] !== undefined && se[k] !== '')
      add(ctx, 'high', 'baseline', 'baseline.selinux', [...at, 'seLinuxOptions', k],
        `${who} sets a custom SELinux ${k}.`, `Remove seLinuxOptions.${k}.`);
  }
}

function checkAppArmorType(ctx: Ctx, sc: Obj, at: PathSegment[], who: string) {
  const t = get(sc, ['appArmorProfile', 'type']);
  if (t !== undefined && t !== 'RuntimeDefault' && t !== 'Localhost')
    add(ctx, 'high', 'baseline', 'baseline.apparmor', [...at, 'appArmorProfile', 'type'],
      `${who} sets AppArmor profile ${String(t)}.`, 'Use appArmorProfile.type: RuntimeDefault or Localhost.');
}

function checkWorkload(ctx: Ctx, kind: string, o: Obj, base: PathSegment[]) {
  const spec = isObj(o['spec']) ? o['spec'] : undefined;
  if (!spec) return;
  if (typeof spec['replicas'] === 'string')
    add(ctx, 'high', 'manifest', 'manifest.replicas-type', [...base, 'spec', 'replicas'],
      `replicas is the string "${spec['replicas']}"; the API server rejects it.`, 'Write replicas as a number without quotes.');
  if (!['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet'].includes(kind)) return;
  const match = get(spec, ['selector', 'matchLabels']);
  const labels = get(spec, ['template', 'metadata', 'labels']);
  const exprs = get(spec, ['selector', 'matchExpressions']);
  if (!isObj(match)) {
    if (!Array.isArray(exprs))
      add(ctx, 'high', 'manifest', 'manifest.selector-missing', [...base, 'spec', 'selector'],
        `${kind} has no spec.selector; apps/v1 requires one.`, 'Add spec.selector.matchLabels with the pod template labels.');
    return;
  }
  const tl = isObj(labels) ? labels : {};
  for (const [k, v] of Object.entries(match)) {
    if (String(tl[k]) !== String(v) || !(k in tl))
      add(ctx, 'high', 'manifest', 'manifest.selector-mismatch', [...base, 'spec', 'selector', 'matchLabels', k],
        `selector.matchLabels ${k}: ${String(v)} is not in the pod template labels${k in tl ? ` (template has ${k}: ${String(tl[k])})` : ''}; the API server rejects the ${kind}.`,
        `Make spec.template.metadata.labels.${k} equal ${String(v)}.`);
  }
}

function visit(ctx: Ctx, o: unknown, base: PathSegment[], skipped: string[], stats: { pods: number; containers: number }) {
  if (!isObj(o)) return;
  const kind = typeof o['kind'] === 'string' ? o['kind'] : '';
  if (kind.endsWith('List') && Array.isArray(o['items'])) {
    o['items'].forEach((it, i) => visit(ctx, it, [...base, 'items', i], skipped, stats));
    return;
  }
  const name = String(get(o, ['metadata', 'name']) ?? '(unnamed)');
  const where = POD_SPEC_PATH[kind];
  if (!where) {
    skipped.push(`Document ${ctx.doc + 1}: ${kind || 'no kind'}${kind ? '/' + name : ''} has no pod spec, skipped.`);
    return;
  }
  const sub: Ctx = { ...ctx, resource: `${kind}/${name}` };
  checkWorkload(sub, kind, o, base);
  const specPath = [...base, ...where];
  const spec = get(o, where);
  if (!isObj(spec)) {
    skipped.push(`Document ${ctx.doc + 1}: ${kind}/${name} has no ${formatPath(where)}.`);
    return;
  }
  const metaRel = kind === 'Pod' ? ['metadata'] : where.slice(0, -1).concat('metadata');
  const meta = get(o, metaRel);
  stats.pods++;
  stats.containers += checkPodSpec(sub, spec, specPath, isObj(meta) ? meta : undefined, [...base, ...metaRel]);
}

const SEV_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export function checkPodSecurity(text: string, profile: PssProfile = 'restricted'): PssResult {
  const empty: PssResult = { ok: false, profile, findings: [], skipped: [], report: '' };
  if (!text.trim()) return { ...empty, error: 'Paste one or more Kubernetes manifests.' };
  let docs: unknown[];
  try {
    docs = loadAllYaml(text);
  } catch (e) {
    return { ...empty, error: `YAML syntax error: ${(e as Error).message.split('\n')[0]}` };
  }
  const index = buildYamlLineIndex(text);
  const all: PssFinding[] = [];
  const skipped: string[] = [];
  const stats = { pods: 0, containers: 0 };
  docs.forEach((d, doc) => {
    if (d === null || d === undefined) return;
    const ctx: Ctx = { doc, resource: '', out: all, lineOf: (s) => index.lineOf(doc, s) };
    if (!isObj(d)) {
      skipped.push(`Document ${doc + 1} is not a mapping, skipped.`);
      return;
    }
    visit(ctx, d, [], skipped, stats);
  });
  if (stats.pods === 0 && !all.length)
    return { ...empty, skipped, error: 'No pod spec found. Paste a Pod, Deployment, StatefulSet, DaemonSet, ReplicaSet, Job or CronJob.' };

  const order = (a: PssFinding, b: PssFinding) =>
    SEV_RANK[a.severity] - SEV_RANK[b.severity] || a.document - b.document || (a.line ?? 0) - (b.line ?? 0);
  const findings = all.filter((f) => profile === 'restricted' || f.group !== 'restricted').sort(order);
  const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of findings) counts[f.severity]++;
  const summary: PssSummary = {
    documents: docs.filter((d) => d !== null && d !== undefined).length,
    podSpecs: stats.pods,
    containers: stats.containers,
    counts,
    baselinePass: !all.some((f) => f.group === 'baseline'),
    restrictedPass: !all.some((f) => f.group === 'baseline' || f.group === 'restricted'),
    bestPracticeWarnings: all.filter((f) => f.group === 'best-practice').length,
    manifestIssues: all.filter((f) => f.group === 'manifest').length,
  };
  return { ok: true, profile, findings, summary, skipped, report: formatReport(findings, summary, profile, skipped, all) };
}

function block(f: PssFinding): string {
  return [
    `[${f.severity.toUpperCase()}] ${f.ruleId} - ${f.resource} (document ${f.document})`,
    `  Path: ${f.path}${f.line ? ` (line ${f.line})` : ''}`,
    `  ${f.message}`,
    `  Fix: ${f.fix}`,
  ].join('\n');
}

function formatReport(findings: PssFinding[], s: PssSummary, profile: PssProfile, skipped: string[], all: PssFinding[]): string {
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
  const pss = findings.filter((f) => f.group === 'baseline' || f.group === 'restricted');
  const bp = findings.filter((f) => f.group === 'best-practice');
  const man = findings.filter((f) => f.group === 'manifest');
  const restrictedCount = all.filter((f) => f.group === 'restricted').length;
  const lines = [
    `Kubernetes Pod Security check - profile: ${profile}`,
    `${n(s.podSpecs, 'pod spec')}, ${n(s.containers, 'container')} in ${n(s.documents, 'document')}.`,
    `Baseline: ${s.baselinePass ? 'PASS' : 'FAIL'}   Restricted: ${s.restrictedPass ? 'PASS' : 'FAIL'}${profile === 'baseline' && restrictedCount ? ` (${n(restrictedCount, 'Restricted finding')} hidden in Baseline mode)` : ''}`,
    `Critical ${s.counts.critical} | High ${s.counts.high} | Medium ${s.counts.medium} | Low ${s.counts.low}`,
    '',
    `== Pod Security Standards (${profile}) ==`,
    pss.length ? pss.map(block).join('\n\n') : 'No violations.',
  ];
  if (man.length) lines.push('', '== Manifest checks ==', man.map(block).join('\n\n'));
  lines.push('', '== Best practices (not part of the Pod Security Standards) ==', bp.length ? bp.map(block).join('\n\n') : 'None.');
  if (skipped.length) lines.push('', '== Skipped ==', ...skipped);
  return lines.join('\n') + '\n';
}
