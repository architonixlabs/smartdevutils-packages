import { describe, expect, it } from 'vitest';
import { formatK8sFinding, validateK8sManifests, type K8sManifestFinding } from './manifest-validator';

const errors = (fs: K8sManifestFinding[]) => fs.filter((f) => f.severity === 'error');
const warnings = (fs: K8sManifestFinding[]) => fs.filter((f) => f.severity === 'warning');
const byRule = (fs: K8sManifestFinding[], id: string) => fs.filter((f) => f.ruleId === id);

const REPRO = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: "3"
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: api
    spec:
      containers:
        - name: web
          image: nginx:latest
          securityContext:
            privileged: true
`;

const HARDENED = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
  labels:
    app: api
spec:
  replicas: 2
  selector:
    matchLabels:
      app: api
  template:
    metadata:
      labels:
        app: api
    spec:
      automountServiceAccountToken: false
      securityContext:
        runAsNonRoot: true
        runAsUser: 10001
        seccompProfile:
          type: RuntimeDefault
      containers:
        - name: api
          image: registry.example.com/api:1.4.2
          ports:
            - name: http
              containerPort: 8080
          readinessProbe:
            httpGet:
              path: /ready
              port: http
          livenessProbe:
            httpGet:
              path: /healthz
              port: http
          resources:
            requests:
              cpu: 100m
              memory: 128Mi
            limits:
              cpu: 500m
              memory: 256Mi
          securityContext:
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
            capabilities:
              drop: ["ALL"]
---
apiVersion: v1
kind: Service
metadata:
  name: api
spec:
  selector:
    app: api
  ports:
    - port: 80
      targetPort: http
`;

describe('validateK8sManifests', () => {
  it('rejects the privileged Deployment with a string replica count and a mismatched selector', () => {
    const r = validateK8sManifests(REPRO);
    expect(r.ok).toBe(true);
    const errs = errors(r.findings);
    expect(byRule(errs, 'baseline.privileged')[0]).toMatchObject({
      path: 'spec.template.spec.containers[0].securityContext.privileged',
      line: 19,
    });
    expect(byRule(errs, 'type.replicas')[0]).toMatchObject({ path: 'spec.replicas', line: 6 });
    expect(byRule(errs, 'selector.mismatch')[0]).toMatchObject({ path: 'spec.selector.matchLabels.app', line: 9 });
    expect(byRule(errs, 'selector.mismatch')[0].message).toContain('(app: api)');
    const warn = warnings(r.findings).map((f) => f.ruleId);
    for (const id of ['bp.image-tag', 'bp.resource-limits', 'container.requests', 'container.probes',
      'restricted.privilege-escalation', 'restricted.run-as-non-root', 'restricted.capabilities', 'bp.read-only-root-fs',
      'pod.service-account-token'])
      expect(warn).toContain(id);
  });

  it('passes a hardened Deployment and Service with no findings', () => {
    const r = validateK8sManifests(HARDENED);
    expect(r.findings).toEqual([]);
    expect(r.documents).toBe(2);
  });

  it('does not let comments satisfy a check', () => {
    const text = `apiVersion: v1
kind: Pod
metadata:
  name: tricky
spec:
  # automountServiceAccountToken: false
  containers:
    - name: app
      image: nginx:1.27
      # resources:
      #   limits: { cpu: 1, memory: 1Gi }
      # securityContext:
      #   allowPrivilegeEscalation: false
      #   readOnlyRootFilesystem: true
      #   runAsNonRoot: true
      #   capabilities: { drop: [ALL] }
`;
    const ids = validateK8sManifests(text).findings.map((f) => f.ruleId);
    for (const id of ['bp.resource-limits', 'container.requests', 'restricted.privilege-escalation',
      'bp.read-only-root-fs', 'restricted.run-as-non-root', 'restricted.capabilities', 'pod.service-account-token'])
      expect(ids).toContain(id);
  });

  it('checks every document and flags host access, sockets and capabilities', () => {
    const text = `apiVersion: v1
kind: ConfigMap
metadata:
  name: cfg
data:
  A: "1"
---
apiVersion: apps/v1
kind: DaemonSet
metadata:
  name: agent
  labels:
    version: 1.0
spec:
  selector:
    matchLabels:
      app: agent
  template:
    metadata:
      labels:
        app: agent
    spec:
      hostNetwork: true
      hostPID: true
      initContainers:
        - name: setup
          image: busybox:1.36
          securityContext:
            runAsUser: 0
            capabilities:
              add: ["NET_ADMIN"]
      containers:
        - name: agent
          image: agent:2.0
          ports:
            - containerPort: "9100"
          securityContext:
            capabilities:
              add: ["SYS_ADMIN", "ALL"]
      volumes:
        - name: sock
          hostPath:
            path: /var/run/docker.sock
        - name: logs
          hostPath:
            path: /var/log
---
kind: Service
metadata:
  name: agent
spec:
  selector:
    app: agent
  ports:
    - name: metrics
      port: 9100
      targetPort: "9100"
    - port: 80
`;
    const r = validateK8sManifests(text);
    expect(r.documents).toBe(3);
    expect(r.findings.filter((f) => f.document === 1)).toEqual([]);
    const e = errors(r.findings);
    expect(byRule(e, 'baseline.host-namespaces').map((f) => f.path)).toEqual([
      'spec.template.spec.hostNetwork',
      'spec.template.spec.hostPID',
    ]);
    expect(byRule(e, 'baseline.capabilities').map((f) => f.message.match(/capability (\w+)/)?.[1])).toEqual([
      'NET_ADMIN', 'SYS_ADMIN', 'ALL',
    ]);
    expect(byRule(e, 'pod.runtime-socket')[0]).toMatchObject({ document: 2, path: 'spec.template.spec.volumes[0].hostPath.path' });
    expect(byRule(warnings(r.findings), 'pod.host-path')[0].path).toBe('spec.template.spec.volumes[1].hostPath');
    expect(byRule(e, 'type.label-value')[0]).toMatchObject({ path: 'metadata.labels.version', line: 13 });
    expect(byRule(e, 'type.port')[0].path).toBe('spec.template.spec.containers[0].ports[0].containerPort');
    expect(byRule(warnings(r.findings), 'restricted.run-as-user')[0].path).toBe(
      'spec.template.spec.initContainers[0].securityContext.runAsUser',
    );
    // Service (document 3)
    const svc = r.findings.filter((f) => f.document === 3);
    expect(svc.map((f) => f.ruleId)).toEqual(
      expect.arrayContaining(['required.api-version', 'service.target-port', 'service.port-name']),
    );
    expect(formatK8sFinding(byRule(svc, 'required.api-version')[0], true)).toBe(
      'Document 3: Missing required field: apiVersion',
    );
  });

  it('checks Service targetPort against the selected pods', () => {
    const text = HARDENED.replace('targetPort: http', 'targetPort: 9090');
    const f = validateK8sManifests(text).findings;
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ ruleId: 'service.target-port', severity: 'warning', path: 'spec.ports[0].targetPort' });
  });

  it('checks the Job selector when one is set', () => {
    const text = `apiVersion: batch/v1
kind: Job
metadata:
  name: once
spec:
  manualSelector: true
  selector:
    matchLabels:
      job: once
  template:
    metadata:
      labels:
        job: other
    spec:
      restartPolicy: Never
      containers:
        - name: run
          image: busybox:1.36
`;
    const f = validateK8sManifests(text).findings;
    expect(byRule(f, 'selector.mismatch')).toHaveLength(1);
    expect(byRule(f, 'container.probes')).toHaveLength(0); // Jobs end; no probes needed
  });

  it('reports empty input and YAML syntax errors', () => {
    expect(validateK8sManifests('  ').error).toBe('Manifest is empty.');
    expect(validateK8sManifests('# only a comment\n').error).toBe('Manifest is empty.');
    expect(validateK8sManifests('apiVersion: v1\nkind: Pod\n  bad: [').error).toMatch(/YAML syntax error/);
  });

  it('accepts replicas: 0 and rejects negative or fractional replicas', () => {
    const base = HARDENED.split('---')[0];
    expect(byRule(validateK8sManifests(base.replace('replicas: 2', 'replicas: 0')).findings, 'range.replicas')).toEqual([]);
    expect(byRule(validateK8sManifests(base.replace('replicas: 2', 'replicas: -1')).findings, 'range.replicas')).toHaveLength(1);
    expect(byRule(validateK8sManifests(base.replace('replicas: 2', 'replicas: 1.5')).findings, 'type.replicas')).toHaveLength(1);
  });
});
