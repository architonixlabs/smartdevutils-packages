// Ported from the website's DockerRunToComposeService (SmartDevUtils.Client core/services/docker-run-to-compose.service.ts).
// Plain class, no Angular; YAML goes through core's yaml.ts, which matches the website's wrapper.
import { loadYaml, dumpYaml as writeYaml } from '../../../yaml';

/** The website's ToolResult shape. */
export interface ToolResult {
  success: boolean;
  output: string;
  error?: string | null;
  metadata?: Record<string, unknown>;
}

type Obj = Record<string, unknown>;

/** docker run value flags that map to one Compose scalar. */
const SCALAR: Record<string, string> = {
  restart: 'restart', workdir: 'working_dir', user: 'user', hostname: 'hostname', platform: 'platform',
  pull: 'pull_policy', domainname: 'domainname', 'mac-address': 'mac_address', ipc: 'ipc', pid: 'pid', uts: 'uts',
  'stop-signal': 'stop_signal', runtime: 'runtime', 'cgroup-parent': 'cgroup_parent', cgroupns: 'cgroup',
  userns: 'userns_mode', 'shm-size': 'shm_size', isolation: 'isolation', 'cpuset-cpus': 'cpuset',
  'memory-swap': 'memswap_limit',
};
const NUMERIC: Record<string, string> = {
  'pids-limit': 'pids_limit', 'oom-score-adj': 'oom_score_adj', 'cpu-shares': 'cpu_shares',
  'memory-swappiness': 'mem_swappiness', 'cpu-period': 'cpu_period', 'cpu-quota': 'cpu_quota',
};
const LIST: Record<string, string> = {
  publish: 'ports', volume: 'volumes', env: 'environment', 'env-file': 'env_file', 'add-host': 'extra_hosts',
  'cap-add': 'cap_add', 'cap-drop': 'cap_drop', label: 'labels', dns: 'dns', 'dns-search': 'dns_search',
  'dns-option': 'dns_opt', expose: 'expose', tmpfs: 'tmpfs', sysctl: 'sysctls', 'security-opt': 'security_opt',
  device: 'devices', 'device-cgroup-rule': 'device_cgroup_rules', 'group-add': 'group_add',
  'volumes-from': 'volumes_from', link: 'links', annotation: 'annotations',
};
const BOOL: Record<string, string> = {
  privileged: 'privileged', init: 'init', 'read-only': 'read_only', interactive: 'stdin_open', tty: 'tty',
  'oom-kill-disable': 'oom_kill_disable',
};
const CUSTOM_VALUE = new Set([
  'name', 'network', 'network-alias', 'ip', 'ip6', 'memory', 'cpus', 'memory-reservation', 'entrypoint',
  'health-cmd', 'health-interval', 'health-timeout', 'health-retries', 'health-start-period', 'health-start-interval',
  'log-driver', 'log-opt', 'ulimit', 'gpus', 'mount', 'stop-timeout',
]);
const CUSTOM_BOOL = new Set(['rm', 'detach', 'no-healthcheck']);
/** Real docker run flags that this tool does not convert. Listed so their values are consumed correctly. */
const UNSUPPORTED_VALUE = new Set([
  'attach', 'blkio-weight', 'blkio-weight-device', 'cidfile', 'cpu-rt-period', 'cpu-rt-runtime', 'cpuset-mems',
  'detach-keys', 'device-read-bps', 'device-read-iops', 'device-write-bps', 'device-write-iops', 'kernel-memory',
  'label-file', 'link-local-ip', 'storage-opt', 'volume-driver',
]);
const UNSUPPORTED_BOOL = new Set(['disable-content-trust', 'help', 'publish-all', 'quiet', 'sig-proxy', 'use-api-socket']);
const ALIAS: Record<string, string> = { net: 'network', 'net-alias': 'network-alias' };
const SHORT: Record<string, string> = {
  p: 'publish', v: 'volume', e: 'env', d: 'detach', i: 'interactive', t: 'tty', w: 'workdir', u: 'user',
  h: 'hostname', l: 'label', m: 'memory', c: 'cpu-shares', P: 'publish-all', q: 'quiet', a: 'attach',
};
const HEALTH: Record<string, string> = {
  'health-interval': 'interval', 'health-timeout': 'timeout', 'health-start-period': 'start_period',
  'health-start-interval': 'start_interval',
};
const KEY_ORDER = [
  'image', 'container_name', 'platform', 'pull_policy', 'hostname', 'domainname', 'restart', 'init', 'privileged',
  'read_only', 'stdin_open', 'tty', 'user', 'working_dir', 'entrypoint', 'command', 'ports', 'expose', 'environment',
  'env_file', 'volumes', 'tmpfs', 'network_mode', 'networks', 'extra_hosts', 'dns', 'dns_search', 'dns_opt',
  'cap_add', 'cap_drop', 'security_opt', 'devices', 'labels', 'healthcheck', 'logging', 'ulimits', 'deploy',
];
const BUILTIN_NETWORKS = /^(host|none|bridge|default|container:.+)$/;

function isBoolFlag(name: string): boolean {
  return name in BOOL || CUSTOM_BOOL.has(name) || UNSUPPORTED_BOOL.has(name);
}
function isValueFlag(name: string): boolean {
  return name in SCALAR || name in NUMERIC || name in LIST || CUSTOM_VALUE.has(name) || UNSUPPORTED_VALUE.has(name);
}

/**
 * Shell-style split into commands. A `$` that the shell would not expand (single-quoted or escaped) becomes `$$`,
 * which is how Compose writes a literal dollar sign.
 */
export function splitShellCommands(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[\\`^][ \t]*\n/g, ' ');
  const cmds: string[][] = [];
  let cur: string[] = [];
  let tok = '';
  let has = false;
  const endTok = () => { if (has) cur.push(tok); tok = ''; has = false; };
  const endCmd = () => { endTok(); if (cur.length) cmds.push(cur); cur = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "'") {
      let end = text.indexOf("'", i + 1);
      if (end === -1) end = text.length;
      tok += text.slice(i + 1, end).replace(/\$/g, '$$$$');
      has = true; i = end;
    } else if (c === '"') {
      has = true; i++;
      for (; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === '\\' && i + 1 < text.length && '"\\$`'.includes(text[i + 1])) {
          i++;
          tok += text[i] === '$' ? '$$' : text[i];
        } else tok += text[i];
      }
    } else if (c === '\\') {
      has = true;
      // Only shell-special characters are unescaped, so Windows paths such as C:\data survive.
      if (next !== undefined && /[\s'"\\$&;|<>()#*`!]/.test(next)) { tok += next === '$' ? '$$' : next; i++; }
      else tok += c;
    } else if (c === '\n' || c === ';') endCmd();
    else if (c === ' ' || c === '\t') endTok();
    else if (c === '#' && !has) { while (i + 1 < text.length && text[i + 1] !== '\n') i++; }
    else if (c === '&' || c === '|') { endCmd(); if (next === c) i++; }
    else { tok += c; has = true; }
  }
  endCmd();
  return cmds;
}

/** Splits `src:dst[:mode]`, keeping a Windows drive letter with the source. */
function splitVolume(spec: string): string[] {
  const drive = /^[A-Za-z]:[\\/]/.test(spec) ? 2 : 0;
  const rest = spec.slice(drive).split(':');
  rest[0] = spec.slice(0, drive) + rest[0];
  return rest;
}
const isVolumeName = (s: string) => /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(s);

function shellQuote(v: string): string {
  if (v === '') return "''";
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(v)) return v;
  // A lone $ is a variable reference (Compose interpolation): keep it expandable in double quotes.
  if (/\$/.test(v.replace(/\$\$/g, ''))) return '"' + v.replace(/[\\"`]/g, '\\$&').replace(/\$\$/g, '\\$') + '"';
  return "'" + v.replace(/\$\$/g, '$').replace(/'/g, "'\\''") + "'";
}

function asList(v: unknown, sep = '='): string[] {
  if (v === null || v === undefined) return [];
  if (Array.isArray(v)) return v.map(x => (x !== null && typeof x === 'object' ? JSON.stringify(x) : String(x)));
  if (typeof v === 'object') return Object.entries(v as Obj).map(([k, x]) => (x === null || x === undefined ? k : `${k}${sep}${String(x)}`));
  return [String(v)];
}
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

function dumpYaml(doc: unknown): string {
  return writeYaml(doc, { lineWidth: -1, noRefs: true, quoteStyle: 'double' })
    // Quote host:container port pairs and similar digit-only scalars so no YAML parser reads them as numbers.
    .replace(/^(\s*- )(\d[\d.:-]*(?:\/\w+)?)$/gm, '$1"$2"');
}

function comments(notes: string[], warnings: string[]): string {
  const out: string[] = [];
  if (warnings.length) out.push('', '# Warnings (not converted):', ...warnings.map(w => `#   - ${w}`));
  if (notes.length) out.push('', '# Notes:', ...notes.map(n => `#   - ${n}`));
  return out.join('\n');
}

export class DockerRunToComposeService {
  runToCompose(input: string): ToolResult {
    if (!input.trim()) return { success: false, output: '', error: 'Paste a docker run command.' };
    const warnings: string[] = [];
    const notes: string[] = [];
    const services: Obj = {};
    const volumes: Obj = {};
    const networks: Obj = {};

    for (const tokens of splitShellCommands(input)) {
      const t = tokens.slice();
      while (t[0] === 'sudo') t.shift();
      if (!/^(docker|podman|nerdctl)(\.exe)?$/i.test(t[0] ?? '')) {
        warnings.push(`Ignored a line that is not a docker command: ${tokens.slice(0, 4).join(' ')}`);
        continue;
      }
      t.shift();
      if (t[0] === 'container') t.shift();
      if (t[0] !== 'run' && t[0] !== 'create') {
        warnings.push(`Ignored "docker ${t[0] ?? ''}": only docker run / docker create are converted`);
        continue;
      }
      t.shift();
      const parsed = this.parseRun(t, warnings, notes);
      if ('error' in parsed) return { success: false, output: '', error: parsed.error };
      let name = parsed.name;
      for (let n = 2; name in services; n++) name = `${parsed.name}-${n}`;
      services[name] = parsed.service;
      for (const v of parsed.volumes) volumes[v] = {};
      for (const n of parsed.networks) networks[n] = { external: true };
    }
    if (!Object.keys(services).length) {
      return { success: false, output: '', error: 'No docker run command found. The input should start with "docker run".' };
    }
    const doc: Obj = { services };
    if (Object.keys(volumes).length) doc['volumes'] = volumes;
    if (Object.keys(networks).length) {
      doc['networks'] = networks;
      notes.push('docker run needs its networks to exist already, so they are declared "external: true". Remove that line to let Compose create them.');
    }
    return {
      success: true,
      output: dumpYaml(doc).trimEnd() + comments([...new Set(notes)], warnings) + '\n',
      metadata: { services: Object.keys(services).length, warnings, notes: [...new Set(notes)] },
    };
  }

  private parseRun(t: string[], warnings: string[], notes: string[]):
    { name: string; service: Obj; volumes: string[]; networks: string[] } | { error: string } {
    const svc: Obj = {};
    const nets: string[] = [];
    const aliases: string[] = [];
    const namedVolumes: string[] = [];
    let ip = '', ip6 = '';
    const sub = (key: string): Obj => (svc[key] ??= {}) as Obj;
    const deployRes = (kind: 'limits' | 'reservations'): Obj => {
      const res = (sub('deploy')['resources'] ??= {}) as Obj;
      return (res[kind] ??= {}) as Obj;
    };
    const push = (key: string, v: unknown) => ((svc[key] ??= []) as unknown[]).push(v);

    const apply = (name: string, v: string): void => {
      if (name in SCALAR) { svc[SCALAR[name]] = v; return; }
      if (name in NUMERIC) { svc[NUMERIC[name]] = /^-?\d+$/.test(v) ? Number(v) : v; return; }
      if (name in LIST) {
        push(LIST[name], v);
        if (name === 'volume') {
          const parts = splitVolume(v);
          if (parts.length >= 2 && isVolumeName(parts[0])) namedVolumes.push(parts[0]);
        }
        return;
      }
      if (name in BOOL) { svc[BOOL[name]] = true; return; }
      if (name in HEALTH) { sub('healthcheck')[HEALTH[name]] = v; return; }
      switch (name) {
        case 'name': svc['container_name'] = v; break;
        case 'entrypoint': svc['entrypoint'] = v; break;
        case 'network': {
          if (BUILTIN_NETWORKS.test(v)) { svc['network_mode'] = v; break; }
          if (v.includes('=')) {
            // Advanced syntax: name=net,alias=web,ip=10.0.0.5
            for (const kv of v.split(',')) {
              const [k, val = ''] = kv.split(/=(.*)/s);
              if (k === 'name') nets.push(val);
              else if (k === 'alias') aliases.push(val);
              else if (k === 'ip') ip = val;
              else if (k === 'ip6') ip6 = val;
              else warnings.push(`--network option "${kv}"`);
            }
          } else nets.push(v);
          break;
        }
        case 'network-alias': aliases.push(v); break;
        case 'ip': ip = v; break;
        case 'ip6': ip6 = v; break;
        case 'memory': deployRes('limits')['memory'] = v; break;
        case 'cpus': deployRes('limits')['cpus'] = v; break;
        case 'memory-reservation': deployRes('reservations')['memory'] = v; break;
        case 'health-cmd': sub('healthcheck')['test'] = ['CMD-SHELL', v]; break;
        case 'health-retries': sub('healthcheck')['retries'] = /^\d+$/.test(v) ? Number(v) : v; break;
        case 'no-healthcheck': svc['healthcheck'] = { disable: true }; break;
        case 'log-driver': sub('logging')['driver'] = v; break;
        case 'log-opt': {
          const [k, val = ''] = v.split(/=(.*)/s);
          ((sub('logging')['options'] ??= {}) as Obj)[k] = val;
          break;
        }
        case 'ulimit': {
          const [k, val = ''] = v.split(/=(.*)/s);
          const [soft, hard] = val.split(':');
          const num = (s: string) => (/^-?\d+$/.test(s) ? Number(s) : s);
          sub('ulimits')[k] = hard === undefined ? num(soft) : { soft: num(soft), hard: num(hard) };
          break;
        }
        case 'gpus': {
          const g = v.replace(/^"|"$/g, '');
          const device: Obj = { driver: 'nvidia' };
          if (g === 'all') device['count'] = 'all';
          else if (/^\d+$/.test(g)) device['count'] = Number(g);
          else if (/^device=/.test(g)) device['device_ids'] = g.slice(7).split(',');
          else { warnings.push(`--gpus ${v}: only "all", a count or device=ids are converted`); break; }
          device['capabilities'] = ['gpu'];
          ((deployRes('reservations')['devices'] ??= []) as unknown[]).push(device);
          notes.push('--gpus became a device reservation with driver "nvidia"; the host needs the NVIDIA Container Toolkit.');
          break;
        }
        case 'mount': {
          const m = this.parseMount(v, warnings);
          push('volumes', m);
          if (m['type'] === 'volume' && typeof m['source'] === 'string' && isVolumeName(m['source'])) namedVolumes.push(m['source']);
          break;
        }
        case 'stop-timeout': svc['stop_grace_period'] = /^\d+$/.test(v) ? `${v}s` : v; break;
        case 'rm': notes.push('--rm is ignored: "docker compose down" removes the containers.'); break;
        case 'detach': break;
        default: warnings.push(`--${name}${v === '' ? '' : ' ' + v}: valid docker run flag without a Compose equivalent in this tool`);
      }
    };

    let i = 0;
    while (i < t.length) {
      const tok = t[i];
      if (tok === '--') { i++; break; }
      if (tok.startsWith('--')) {
        const eq = tok.indexOf('=');
        const raw = eq < 0 ? tok.slice(2) : tok.slice(2, eq);
        const name = ALIAS[raw] ?? raw;
        let val = eq < 0 ? undefined : tok.slice(eq + 1);
        i++;
        if (isBoolFlag(name)) {
          if (val === undefined || !/^(false|0)$/i.test(val)) apply(name, '');
        } else if (isValueFlag(name)) {
          if (val === undefined) {
            if (i >= t.length) { warnings.push(`--${raw}: value is missing`); continue; }
            val = t[i++];
          }
          apply(name, val);
        } else if (val !== undefined) {
          warnings.push(`Unknown flag ${tok}`);
        } else if (i < t.length - 1 && !t[i].startsWith('-')) {
          // Unknown flag followed by a word: it most likely takes that word as its value.
          warnings.push(`Unknown flag ${tok} (assumed to take the value "${t[i]}")`);
          i++;
        } else {
          warnings.push(`Unknown flag ${tok}`);
        }
        continue;
      }
      if (tok.startsWith('-') && tok.length > 1) {
        i++;
        for (let k = 1; k < tok.length; k++) {
          const name = SHORT[tok[k]];
          if (!name) { warnings.push(`Unknown flag -${tok[k]}${tok.length > 2 ? ` (in ${tok})` : ''}`); continue; }
          if (isBoolFlag(name)) { apply(name, ''); continue; }
          let val = tok.slice(k + 1).replace(/^=/, '');
          if (!val) {
            if (i >= t.length) { warnings.push(`-${tok[k]}: value is missing`); break; }
            val = t[i++];
          }
          apply(name, val);
          break;
        }
        continue;
      }
      break;
    }
    const image = t[i];
    if (!image) return { error: 'A docker run command has no image. Expected: docker run [options] IMAGE [command]' };
    svc['image'] = image;
    const args = t.slice(i + 1);
    if (args.length) svc['command'] = args;

    if (nets.length) {
      if (aliases.length || ip || ip6) {
        const map: Obj = {};
        nets.forEach((n, idx) => {
          const cfg: Obj = {};
          if (idx === 0) {
            if (aliases.length) cfg['aliases'] = aliases;
            if (ip) cfg['ipv4_address'] = ip;
            if (ip6) cfg['ipv6_address'] = ip6;
          }
          map[n] = cfg;
        });
        svc['networks'] = map;
      } else svc['networks'] = nets;
    } else {
      if (aliases.length) warnings.push(`--network-alias ${aliases.join(', ')}: needs a user-defined --network`);
      if (ip || ip6) warnings.push(`--ip ${ip || ip6}: needs a user-defined --network`);
    }

    const base = String(svc['container_name'] ?? image.split('@')[0].split('/').pop()!.split(':')[0]);
    const name = base.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|-+$/g, '') || 'app';
    const ordered: Obj = {};
    for (const k of KEY_ORDER) if (k in svc) ordered[k] = svc[k];
    for (const k of Object.keys(svc)) if (!(k in ordered)) ordered[k] = svc[k];
    return { name, service: ordered, volumes: namedVolumes, networks: nets };
  }

  private parseMount(spec: string, warnings: string[]): Obj {
    const m: Obj = { type: 'volume' };
    const extra: Record<string, Obj> = {};
    for (const part of spec.split(',')) {
      const [k, v = ''] = part.split(/=(.*)/s);
      const yes = v === '' || /^(true|1)$/i.test(v);
      switch (k.toLowerCase()) {
        case 'type': m['type'] = v; break;
        case 'source': case 'src': m['source'] = v; break;
        case 'target': case 'dst': case 'destination': m['target'] = v; break;
        case 'readonly': case 'ro': if (yes) m['read_only'] = true; break;
        case 'bind-propagation': (extra['bind'] ??= {})['propagation'] = v; break;
        case 'volume-nocopy': if (yes) (extra['volume'] ??= {})['nocopy'] = true; break;
        case 'tmpfs-size': (extra['tmpfs'] ??= {})['size'] = /^\d+$/.test(v) ? Number(v) : v; break;
        case 'tmpfs-mode': (extra['tmpfs'] ??= {})['mode'] = /^\d+$/.test(v) ? parseInt(v, 8) : v; break;
        default: warnings.push(`--mount option "${part}"`);
      }
    }
    return { ...m, ...extra };
  }

  composeToRun(input: string): ToolResult {
    if (!input.trim()) return { success: false, output: '', error: 'Paste a Compose file.' };
    let doc: unknown;
    try { doc = loadYaml(input.replace(/^\uFEFF/, '')); }
    catch (e) { return { success: false, output: '', error: `Invalid YAML: ${(e as Error).message}` }; }
    if (!isObj(doc) || !isObj(doc['services'])) {
      return { success: false, output: '', error: 'This is not a Compose file: the top-level "services:" map is missing.' };
    }
    const warnings: string[] = [];
    const notes: string[] = [];
    const topNets = isObj(doc['networks']) ? doc['networks'] : {};
    const topVols = isObj(doc['volumes']) ? doc['volumes'] : {};
    const realName = (top: Obj, key: string): string => {
      const cfg = top[key];
      return isObj(cfg) && typeof cfg['name'] === 'string' ? cfg['name'] : key;
    };
    const create = new Set<string>();
    const commands: string[] = [];
    const entries = Object.entries(doc['services']);
    let anyNetwork = false;

    for (const [svcName, raw] of entries) {
      if (!isObj(raw)) { warnings.push(`services.${svcName}: not a mapping`); continue; }
      const s = raw;
      if (typeof s['image'] !== 'string' || !s['image']) {
        warnings.push(`services.${svcName}: no image${'build' in s ? ' (it is built from a Dockerfile; run "docker build -t <tag>" and use that tag)' : ''}`);
        continue;
      }
      const used = new Set<string>(['image', 'container_name', 'command', 'entrypoint']);
      const parts: string[][] = [];
      const add = (...p: string[]) => parts.push(p);
      const warn = (m: string) => warnings.push(`services.${svcName}.${m}`);
      const take = (k: string): unknown => { used.add(k); return s[k]; };

      const it = (take('stdin_open') === true ? 'i' : '') + (take('tty') === true ? 't' : '');
      if (it) add(`-${it}`);
      add('--name', String(s['container_name'] ?? svcName));

      for (const [flag, key] of Object.entries({ ...SCALAR, ...NUMERIC })) {
        const v = take(key);
        if (v === undefined || v === null) continue;
        if (key === 'pull_policy' && !/^(always|missing|never)$/.test(String(v))) { warn(`pull_policy: ${String(v)}`); continue; }
        add(`--${flag}`, String(v));
      }
      for (const [flag, key] of Object.entries(BOOL)) {
        if (flag !== 'interactive' && flag !== 'tty' && take(key) === true) add(`--${flag}`);
      }
      for (const [flag, key] of Object.entries(LIST)) {
        const v = take(key);
        if (v === undefined || v === null) continue;
        if (key === 'ports') {
          for (const p of Array.isArray(v) ? v : [v]) add('-p', isObj(p) ? this.portString(p) : String(p));
        } else if (key === 'volumes') {
          for (const vol of Array.isArray(v) ? v : [v]) {
            if (isObj(vol)) add('--mount', this.mountString(vol, topVols, realName, warn));
            else {
              const segs = splitVolume(String(vol));
              if (segs.length >= 2 && segs[0] in topVols) segs[0] = realName(topVols, segs[0]);
              add('-v', segs.join(':'));
            }
          }
        } else if (key === 'env_file') {
          for (const f of Array.isArray(v) ? v : [v]) add('--env-file', isObj(f) ? String(f['path']) : String(f));
        } else {
          const short = { environment: '-e' }[key] ?? `--${flag}`;
          for (const item of asList(v, key === 'extra_hosts' ? ':' : '=')) add(short, item);
        }
      }

      const mode = take('network_mode');
      if (typeof mode === 'string') {
        if (mode.startsWith('service:')) { add('--network', `container:${mode.slice(8)}`); notes.push(`network_mode "${mode}" became container:${mode.slice(8)}; use that service's container name.`); }
        else add('--network', mode);
      }
      const nets = take('networks');
      const netMap: Obj = Array.isArray(nets) ? Object.fromEntries(nets.map(n => [String(n), null])) : isObj(nets) ? nets : {};
      for (const [n, cfg] of Object.entries(netMap)) {
        anyNetwork = true;
        const top = topNets[n];
        const name = realName(topNets, n);
        if (!(isObj(top) && top['external'])) create.add(name);
        add('--network', name);
        if (isObj(cfg)) {
          for (const a of asList(cfg['aliases'])) add('--network-alias', a);
          if (cfg['ipv4_address']) add('--ip', String(cfg['ipv4_address']));
          if (cfg['ipv6_address']) add('--ip6', String(cfg['ipv6_address']));
          for (const k of Object.keys(cfg)) if (!['aliases', 'ipv4_address', 'ipv6_address'].includes(k)) warn(`networks.${n}.${k}`);
        }
      }

      const deploy = take('deploy');
      let memory = take('mem_limit'), cpus = take('cpus'), memRes = take('mem_reservation');
      if (isObj(deploy)) {
        const res = isObj(deploy['resources']) ? deploy['resources'] : {};
        const limits = isObj(res['limits']) ? res['limits'] : {};
        const reserv = isObj(res['reservations']) ? res['reservations'] : {};
        memory = limits['memory'] ?? memory;
        cpus = limits['cpus'] ?? cpus;
        memRes = reserv['memory'] ?? memRes;
        for (const d of Array.isArray(reserv['devices']) ? reserv['devices'] : []) {
          if (isObj(d) && asList(d['capabilities']).includes('gpu')) {
            const ids = asList(d['device_ids']);
            add('--gpus', ids.length ? `device=${ids.join(',')}` : String(d['count'] ?? 'all'));
          } else warn('deploy.resources.reservations.devices');
        }
        for (const k of Object.keys(deploy)) if (k !== 'resources') warn(`deploy.${k}`);
        for (const k of Object.keys(limits)) if (k !== 'memory' && k !== 'cpus') warn(`deploy.resources.limits.${k}`);
        for (const k of Object.keys(reserv)) if (k !== 'memory' && k !== 'devices') warn(`deploy.resources.reservations.${k}`);
      }
      if (memory !== undefined && memory !== null) add('--memory', String(memory));
      if (cpus !== undefined && cpus !== null) add('--cpus', String(cpus));
      if (memRes !== undefined && memRes !== null) add('--memory-reservation', String(memRes));

      const hc = take('healthcheck');
      if (isObj(hc)) {
        const test = hc['test'];
        if (hc['disable'] === true || (Array.isArray(test) && test[0] === 'NONE')) add('--no-healthcheck');
        else {
          if (Array.isArray(test)) {
            const [kind, ...rest] = test.map(String);
            if (kind === 'CMD-SHELL') add('--health-cmd', rest.join(' '));
            else add('--health-cmd', (kind === 'CMD' ? rest : [kind, ...rest]).map(shellQuote).join(' '));
          } else if (typeof test === 'string') add('--health-cmd', test);
          for (const [flag, key] of Object.entries(HEALTH)) if (hc[key] !== undefined) add(`--${flag}`, String(hc[key]));
          if (hc['retries'] !== undefined) add('--health-retries', String(hc['retries']));
        }
      }
      const logging = take('logging');
      if (isObj(logging)) {
        if (logging['driver']) add('--log-driver', String(logging['driver']));
        for (const o of asList(logging['options'])) add('--log-opt', o);
      }
      const ulimits = take('ulimits');
      if (isObj(ulimits)) {
        for (const [k, v] of Object.entries(ulimits)) add('--ulimit', isObj(v) ? `${k}=${String(v['soft'])}:${String(v['hard'])}` : `${k}=${String(v)}`);
      }
      const grace = take('stop_grace_period');
      if (grace !== undefined) {
        const m = /^(\d+)s?$/.exec(String(grace));
        if (m) add('--stop-timeout', m[1]); else warn(`stop_grace_period: ${String(grace)} (docker run takes whole seconds)`);
      }

      // docker run --entrypoint takes one executable; further entrypoint words go in front of the command.
      const words = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? (splitShellCommands(v)[0] ?? []) : []);
      const entry = words(s['entrypoint']);
      if (entry.length) add('--entrypoint', entry[0]);
      const tail = [...entry.slice(1), ...words(s['command'])];

      for (const k of Object.keys(s)) if (!used.has(k)) warn(k);
      const lines = ['docker run -d', ...parts.map(p => p.map(shellQuote).join(' ')), [s['image'], ...tail].map(x => shellQuote(String(x))).join(' ')];
      commands.push(lines.join(' \\\n  '));
    }
    if (!commands.length) {
      return { success: false, output: '', error: `No service could be converted.\n${warnings.join('\n')}` };
    }
    if (entries.length > 1 && !anyNetwork) {
      notes.push('Compose puts all services on one project network. Create a network and add --network to each command if the containers must reach each other by name.');
    }
    const pre = [...create].map(n => `docker network create ${shellQuote(n)}`);
    const out = [...(pre.length ? [pre.join('\n')] : []), ...commands].join('\n\n');
    return {
      success: true,
      output: out + comments(notes, warnings) + '\n',
      metadata: { services: commands.length, warnings, notes },
    };
  }

  private portString(p: Obj): string {
    const target = String(p['target'] ?? '');
    const proto = p['protocol'] && p['protocol'] !== 'tcp' ? `/${String(p['protocol'])}` : '';
    const host = p['host_ip'] ? `${String(p['host_ip'])}:` : '';
    return p['published'] !== undefined ? `${host}${String(p['published'])}:${target}${proto}` : `${target}${proto}`;
  }

  private mountString(v: Obj, topVols: Obj, realName: (top: Obj, k: string) => string, warn: (m: string) => void): string {
    const type = String(v['type'] ?? 'volume');
    const out = [`type=${type}`];
    if (v['source'] !== undefined) {
      const src = String(v['source']);
      out.push(`source=${type === 'volume' && src in topVols ? realName(topVols, src) : src}`);
    }
    if (v['target'] !== undefined) out.push(`target=${String(v['target'])}`);
    if (v['read_only'] === true) out.push('readonly');
    const bind = v['bind'], vol = v['volume'], tmpfs = v['tmpfs'];
    if (isObj(bind) && bind['propagation']) out.push(`bind-propagation=${String(bind['propagation'])}`);
    if (isObj(vol) && vol['nocopy'] === true) out.push('volume-nocopy');
    if (isObj(tmpfs) && tmpfs['size'] !== undefined) out.push(`tmpfs-size=${String(tmpfs['size'])}`);
    if (isObj(tmpfs) && tmpfs['mode'] !== undefined) out.push(`tmpfs-mode=${typeof tmpfs['mode'] === 'number' ? tmpfs['mode'].toString(8) : String(tmpfs['mode'])}`);
    for (const k of Object.keys(v)) if (!['type', 'source', 'target', 'read_only', 'bind', 'volume', 'tmpfs'].includes(k)) warn(`volumes.${k}`);
    return out.join(',');
  }
}
