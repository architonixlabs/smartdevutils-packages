import { formatK8sFinding, validateK8sManifests, type K8sManifestFinding } from './manifest-validator';

export interface K8sValidationResult {
  errors: string[];
  warnings: string[];
  /** The same findings with severity, path and line. */
  findings: K8sManifestFinding[];
}

/**
 * Validates Kubernetes manifests (one or more YAML documents). Every document is parsed, so comments never satisfy
 * a check. Reports required fields, field types, selector/template label mismatches, privileged and host-namespace
 * pods, dangerous capabilities, hostPath and runtime-socket volumes, missing probes, requests and limits, and
 * Service port problems. Each message ends with "(path, line N)" and starts with "Document N: " when there are
 * several documents; `findings` has the same data as objects.
 */
export function validateK8sManifest(yamlText: string): K8sValidationResult {
  const r = validateK8sManifests(yamlText);
  if (r.error) return { errors: [r.error], warnings: [], findings: [] };
  const multi = r.documents > 1;
  const pick = (s: 'error' | 'warning') => r.findings.filter((f) => f.severity === s).map((f) => formatK8sFinding(f, multi));
  return { errors: pick('error'), warnings: pick('warning'), findings: r.findings };
}
