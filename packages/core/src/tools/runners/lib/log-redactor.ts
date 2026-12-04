// Ported from the website's LogRedactorService (SmartDevUtils.Client core/services/log-redactor.service.ts).
// Pure functions: no Angular, no DOM.

export type RedactionKind =
  | 'privateKey' | 'jwt' | 'bearer' | 'apiKey' | 'secretField' | 'urlSecret'
  | 'email' | 'card' | 'ipv4' | 'ipv6' | 'uuid' | 'phone';

export interface RedactOptions {
  kinds: RedactionKind[];
  /** 'mask' replaces every hit with [EMAIL]; 'pseudonymize' keeps correlation: same value → same [EMAIL_1]. */
  style: 'mask' | 'pseudonymize';
}

export const DEFAULT_REDACTIONS: RedactionKind[] = [
  'privateKey', 'jwt', 'bearer', 'apiKey', 'secretField', 'urlSecret', 'email', 'card', 'ipv4', 'ipv6', 'phone',
];

interface Rule {
  kind: RedactionKind;
  label: string;
  regex: RegExp;
  /** Index of the capture group holding the sensitive part; 0 = whole match. */
  group?: number;
  valid?: (value: string) => boolean;
}

const SECRET_NAMES = 'password|passwd|pwd|secret|client_secret|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|session[_-]?id|sessionid|private[_-]?key|connection[_-]?string';

// Order matters: wider, more specific patterns run first so a JWT inside a Bearer header is labelled once.
const RULES: Rule[] = [
  { kind: 'privateKey', label: 'PRIVATE_KEY', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { kind: 'bearer', label: 'TOKEN', regex: /\b(?:Bearer|Basic|Token)\s+([A-Za-z0-9\-._~+/]{8,}=*)/g, group: 1 },
  { kind: 'jwt', label: 'JWT', regex: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g },
  {
    kind: 'apiKey', label: 'API_KEY',
    regex: /\b(?:AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,}|gh[ousr]_[A-Za-z0-9]{36}|xox[abposr]-[0-9A-Za-z-]{10,}|(?:sk|rk|pk)_(?:live|test)_[0-9A-Za-z]{16,}|whsec_[0-9A-Za-z]{16,}|AIza[0-9A-Za-z_-]{35}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}|glpat-[A-Za-z0-9_-]{20})\b/g,
  },
  // key=value, key: value, "key": "value" — the value is replaced, the key is kept for readability.
  {
    kind: 'secretField', label: 'SECRET',
    // The name may carry a prefix (DB_PASSWORD, x-api-key) but must end right before the separator.
    regex: new RegExp(`(?:"|')?(?<![\\w.-])[\\w.-]{0,40}?(?:${SECRET_NAMES})(?:"|')?\\s*[:=]\\s*(?:"([^"\\r\\n]*)"|'([^'\\r\\n]*)'|([^\\s,;&}\\]]+))`, 'gi'),
  },
  { kind: 'urlSecret', label: 'SECRET', regex: new RegExp(`[?&](?:${SECRET_NAMES}|code|sig|signature|key)=([^&#\\s"']+)`, 'gi'), group: 1 },
  { kind: 'email', label: 'EMAIL', regex: /(?<![\w.%+-])[\w.%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}\b/g },
  { kind: 'card', label: 'CARD', regex: /\b(?:\d[ -]?){12,18}\d\b/g, valid: luhn },
  { kind: 'ipv4', label: 'IP', regex: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g },
  { kind: 'ipv6', label: 'IP', regex: /(?<![:\w])(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,5}(?::[0-9a-fA-F]{1,4}){1,2}|(?:[0-9a-fA-F]{1,4}:){1,4}(?::[0-9a-fA-F]{1,4}){1,3}|(?:[0-9a-fA-F]{1,4}:){1,3}(?::[0-9a-fA-F]{1,4}){1,4}|(?:[0-9a-fA-F]{1,4}:){1,2}(?::[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:(?::[0-9a-fA-F]{1,4}){1,6}|:(?::[0-9a-fA-F]{1,4}){1,7}|(?:[0-9a-fA-F]{1,4}:){1,7}:)(?![:\w])/g },
  { kind: 'uuid', label: 'UUID', regex: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
  // Phone numbers. Strict on purpose, because the rule is on by default: a bare digit run (an epoch, an order id) is
  // never a phone number, dates and times do not fit the groups, and IPs and cards are taken by the rules above.
  // International: a leading + and 8-15 digits in separated groups (+44 20 7946 0958, +1 (555) 010-1234).
  {
    kind: 'phone', label: 'PHONE', valid: v => phoneDigits(v, 8, 15),
    regex: /(?<![\w+.])\+\d{1,3}(?:[ .-]?(?:\(\d{1,4}\)|\d{1,4})){2,5}(?!\w|[.:/-]\d)/g,
  },
  // National: three separated groups with 10-11 digits (020 7946 0958, (555) 010-1234, 555-010-1234).
  {
    kind: 'phone', label: 'PHONE', valid: v => phoneDigits(v, 10, 11),
    regex: /(?<![\w.:/+-])(?:\(\d{2,5}\) ?|\d{2,5}[ .-])\d{3,4}[ .-]\d{3,4}(?!\w|[.:/-]\d)/g,
  },
];

function phoneDigits(raw: string, min: number, max: number): boolean {
  const n = raw.replace(/\D/g, '').length;
  return n >= min && n <= max;
}

function luhn(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 13 && digits.length <= 19 && luhnValid(digits);
}

/** Luhn (mod 10) check of an all-digit string, as the website's check-digits.ts does it. */
function luhnValid(digits: string): boolean {
  if (!/^[0-9]+$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

export interface RedactResult {
  output: string;
  error?: string;
  counts: Record<string, number>;
  total: number;
}

export function redactLog(input: string, options: RedactOptions = { kinds: DEFAULT_REDACTIONS, style: 'mask' }): RedactResult {
  if (!input.trim()) return { output: '', error: 'Paste some log lines, a stack trace or a payload to redact.', counts: {}, total: 0 };
  const enabled = new Set(options.kinds);
  const counts: Record<string, number> = {};
  const seen = new Map<string, string>();
  const perLabel: Record<string, number> = {};
  // Already-redacted placeholders are protected so later rules never re-match inside them.
  const placeholders: string[] = [];
  const protect = (label: string, value: string): string => {
    counts[label] = (counts[label] || 0) + 1;
    let tag = `[${label}]`;
    if (options.style === 'pseudonymize') {
      const key = `${label}\u0000${value}`;
      if (!seen.has(key)) { perLabel[label] = (perLabel[label] || 0) + 1; seen.set(key, `[${label}_${perLabel[label]}]`); }
      tag = seen.get(key)!;
    }
    placeholders.push(tag);
    return `\u0001${placeholders.length - 1}\u0002`;
  };

  let text = input;
  for (const rule of RULES) {
    if (!enabled.has(rule.kind)) continue;
    text = text.replace(rule.regex, (match: string, ...groups: unknown[]) => {
      if (match.includes('\u0001')) return match;
      if (rule.kind === 'secretField') {
        const value = (groups[0] ?? groups[1] ?? groups[2]) as string | undefined;
        if (!value || value.includes('\u0001') || /^(?:null|true|false|\*+|\[.*\])$/i.test(value)) return match;
        const at = match.lastIndexOf(value);
        return match.slice(0, at) + protect(rule.label, value) + match.slice(at + value.length);
      }
      const value = rule.group ? (groups[rule.group - 1] as string) : match;
      if (!value || (rule.valid && !rule.valid(value))) return match;
      if (!rule.group) return protect(rule.label, value);
      const at = match.lastIndexOf(value);
      return match.slice(0, at) + protect(rule.label, value) + match.slice(at + value.length);
    });
  }
  const output = text.replace(/\u0001(\d+)\u0002/g, (_, i: string) => placeholders[Number(i)]);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return { output, counts, total };
}

