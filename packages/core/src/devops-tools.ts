import { dumpYaml } from './yaml';
import { formatK8sFinding, validateK8sManifests, type K8sManifestFinding } from './k8s/manifest-validator';

export { formatK8sFinding, validateK8sManifests };
export type { K8sManifestFinding, K8sManifestResult, K8sSeverity } from './k8s/manifest-validator';

export interface CicdConfig {
  language: 'node' | 'python' | 'go' | 'java' | 'dotnet' | 'rust';
  platform: 'github-actions' | 'gitlab-ci' | 'circleci' | 'azure-pipelines';
  steps: ('install' | 'test' | 'lint' | 'build' | 'docker' | 'deploy')[];
  /** Image name for the docker step (default "app"). */
  imageName?: string;
  /** Command run by the deploy step (default: an echo placeholder). */
  deployCommand?: string;
  /** Branch that triggers CI and gates deploy (default "main"). */
  branch?: string;
  /** GitHub Actions: reference actions by full commit SHA (version kept as a comment). Default false. */
  pinActions?: boolean;
}

export interface DockerImageResult {
  image: string;
  status: 'pinned' | 'versioned' | 'unpinned';
  suggestion: string;
}

export interface LogEntry {
  timestamp: string;
  level: string;
  source: string;
  message: string;
  raw: string;
}

export interface K8sValidationResult {
  errors: string[];
  warnings: string[];
  /** The same findings with severity, path and line. */
  findings: K8sManifestFinding[];
}

type CicdLanguage = CicdConfig['language'];
type CicdStep = CicdConfig['steps'][number];

const INSTALL_CMDS: Record<CicdLanguage, string> = {
  node: 'npm install', python: 'pip install -r requirements.txt',
  go: 'go mod download', java: 'mvn -B install -DskipTests',
  dotnet: 'dotnet restore', rust: 'cargo fetch',
};
const LINT_CMDS: Record<CicdLanguage, string> = {
  node: 'npm run lint', python: 'pip install ruff && ruff check .',
  go: 'go vet ./...', java: 'mvn -B checkstyle:check',
  dotnet: 'dotnet format --verify-no-changes',
  rust: 'rustup component add clippy rustfmt && cargo fmt --check && cargo clippy -- -D warnings',
};
const TEST_CMDS: Record<CicdLanguage, string> = {
  node: 'npm test', python: 'pytest', go: 'go test ./...',
  java: 'mvn -B test', dotnet: 'dotnet test', rust: 'cargo test',
};
const BUILD_CMDS: Record<CicdLanguage, string> = {
  node: 'npm run build', python: 'pip install build && python -m build', go: 'go build ./...',
  java: 'mvn -B package', dotnet: 'dotnet build --configuration Release', rust: 'cargo build --release',
};
const BUILD_STEP_DEFS: Record<'install' | 'lint' | 'test' | 'build', [string, Record<CicdLanguage, string>]> = {
  install: ['Install dependencies', INSTALL_CMDS],
  lint: ['Lint', LINT_CMDS],
  test: ['Test', TEST_CMDS],
  build: ['Build', BUILD_CMDS],
};

const GITHUB_SETUP: Record<CicdLanguage, Record<string, unknown>> = {
  node: { name: 'Set up Node.js', uses: 'actions/setup-node@v4', with: { 'node-version': '20' } },
  python: { name: 'Set up Python', uses: 'actions/setup-python@v5', with: { 'python-version': '3.12' } },
  go: { name: 'Set up Go', uses: 'actions/setup-go@v5', with: { 'go-version': 'stable' } },
  java: { name: 'Set up JDK', uses: 'actions/setup-java@v4', with: { distribution: 'temurin', 'java-version': '21' } },
  dotnet: { name: 'Set up .NET', uses: 'actions/setup-dotnet@v4', with: { 'dotnet-version': '8.0.x' } },
  rust: { name: 'Set up Rust', uses: 'dtolnay/rust-toolchain@stable' },
};
const GITLAB_IMAGES: Record<CicdLanguage, string> = {
  node: 'node:20', python: 'python:3.12', go: 'golang:1.22', java: 'maven:3.9-eclipse-temurin-21',
  dotnet: 'mcr.microsoft.com/dotnet/sdk:8.0', rust: 'rust:1',
};
const CIRCLE_IMAGES: Record<CicdLanguage, string> = {
  node: 'cimg/node:20.11', python: 'cimg/python:3.12', go: 'cimg/go:1.22', java: 'cimg/openjdk:21.0',
  dotnet: 'mcr.microsoft.com/dotnet/sdk:8.0', rust: 'cimg/rust:1.77',
};
const AZURE_SETUP: Record<CicdLanguage, Record<string, unknown>> = {
  node: { task: 'UseNode@1', inputs: { version: '20.x' }, displayName: 'Set up Node.js' },
  python: { task: 'UsePythonVersion@0', inputs: { versionSpec: '3.12' }, displayName: 'Set up Python' },
  go: { task: 'GoTool@0', inputs: { version: '1.22.5' }, displayName: 'Set up Go' },
  java: { task: 'JavaToolInstaller@0', inputs: { versionSpec: '21', jdkArchitectureOption: 'x64', jdkSourceOption: 'PreInstalled' }, displayName: 'Set up JDK' },
  dotnet: { task: 'UseDotNet@2', inputs: { packageType: 'sdk', version: '8.0.x' }, displayName: 'Set up .NET' },
  rust: { script: 'rustup default stable', displayName: 'Set up Rust' },
};

const DEFAULT_DEPLOY_CMD = 'echo "Placeholder: replace with your deploy command (CicdConfig.deployCommand)"';

/**
 * Commit SHAs of the actions the GitHub Actions output uses, checked with
 * `gh api repos/actions/<name>/git/ref/tags/<tag>` on 2026-12-04; `version` is the release that SHA is.
 * dtolnay/rust-toolchain@stable is a branch, not a release, so it is never pinned.
 */
export const PINNED_ACTIONS: Record<string, { sha: string; version: string }> = {
  'actions/checkout@v4': { sha: '11d5960a326750d5838078e36cf38b85af677262', version: 'v4.4.0' },
  'actions/setup-node@v4': { sha: '49933ea5288caeca8642d1e84afbd3f7d6820020', version: 'v4.4.0' },
  'actions/setup-python@v5': { sha: 'a26af69be951a213d495a4c3e4e4022e16d87065', version: 'v5.6.0' },
  'actions/setup-go@v5': { sha: '40f1582b2485089dde7abd97c1529aa768e1baff', version: 'v5.6.0' },
  'actions/setup-java@v4': { sha: 'cf277c60eb25467037889841efdb72551f06f6c3', version: 'v4.9.1' },
  'actions/setup-dotnet@v4': { sha: '67a3573c9a986a3f9c594539f4ab511d57bb3ce9', version: 'v4.3.1' },
};

/** Replaces `uses: owner/repo@tag` lines for the actions in PINNED_ACTIONS with `uses: owner/repo@<sha> # <version>`. */
export function pinGithubActions(yaml: string): string {
  return yaml.replace(/^(\s*(?:-\s+)?uses:\s+)(\S+)\s*$/gm, (line, head: string, ref: string) => {
    const pin = PINNED_ACTIONS[ref];
    return pin ? `${head}${ref.slice(0, ref.indexOf('@'))}@${pin.sha} # ${pin.version}` : line;
  });
}

const CHECKOUT = { uses: 'actions/checkout@v4', with: { 'persist-credentials': false } };

/**
 * Generates a CI pipeline as YAML (serialised with js-yaml, so the output always parses).
 * install/lint/test/build run in canonical order in one build job; docker builds an image tagged
 * with the commit SHA; deploy runs as a separate job/step gated on `branch` (default "main").
 * GitHub Actions output is hardened: a read-only token (`permissions: contents: read`), a concurrency group that
 * cancels superseded pull request runs, checkout without persisted credentials, and `environment: production` on
 * the deploy job; `pinActions` references actions by commit SHA. GitLab CI's deploy job gets
 * `environment: production` and `resource_group: production`.
 */
export function generateCicdPipeline(config: CicdConfig): string {
  const lang = config.language;
  const branch = config.branch ?? 'main';
  const image = config.imageName ?? 'app';
  const deployCmd = config.deployCommand ?? DEFAULT_DEPLOY_CMD;
  const wanted = new Set<CicdStep>(config.steps);
  const buildSteps = (['install', 'lint', 'test', 'build'] as const)
    .filter(s => wanted.has(s))
    .map(s => ({ name: BUILD_STEP_DEFS[s][0], cmd: BUILD_STEP_DEFS[s][1][lang] }));
  const docker = wanted.has('docker');
  const deploy = wanted.has('deploy');
  const dump = (doc: unknown) => dumpYaml(doc, { lineWidth: -1, noRefs: true });

  if (config.platform === 'github-actions') {
    const steps: Record<string, unknown>[] = [
      CHECKOUT,
      GITHUB_SETUP[lang],
      ...buildSteps.map(s => ({ name: s.name, run: s.cmd })),
    ];
    if (docker) steps.push({ name: 'Build Docker image', run: `docker build -t ${image}:\${{ github.sha }} .` });
    const jobs: Record<string, unknown> = { build: { 'runs-on': 'ubuntu-latest', steps } };
    if (deploy) {
      jobs['deploy'] = {
        needs: 'build',
        if: `github.event_name == 'push' && github.ref == 'refs/heads/${branch}'`,
        environment: 'production',
        'runs-on': 'ubuntu-latest',
        steps: [CHECKOUT, { name: 'Deploy', run: deployCmd }],
      };
    }
    const out = dump({
      name: 'CI',
      on: { push: { branches: [branch] }, pull_request: { branches: [branch] } },
      permissions: { contents: 'read' },
      concurrency: {
        group: '${{ github.workflow }}-${{ github.ref }}',
        'cancel-in-progress': "${{ github.event_name == 'pull_request' }}",
      },
      jobs,
    });
    return config.pinActions ? pinGithubActions(out) : out;
  }

  if (config.platform === 'gitlab-ci') {
    const jobs: Record<string, unknown> = {};
    const stages: string[] = [];
    if (buildSteps.length) {
      stages.push('build');
      jobs['build'] = { stage: 'build', image: GITLAB_IMAGES[lang], script: buildSteps.map(s => s.cmd) };
    }
    if (docker) {
      stages.push('docker');
      jobs['docker'] = {
        stage: 'docker', image: 'docker:27', services: ['docker:27-dind'],
        variables: { DOCKER_TLS_CERTDIR: '/certs' },
        script: [`docker build -t ${image}:$CI_COMMIT_SHORT_SHA .`],
      };
    }
    if (deploy) {
      stages.push('deploy');
      const rule = config.branch ? `$CI_COMMIT_BRANCH == "${branch}"` : '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH';
      jobs['deploy'] = {
        stage: 'deploy', environment: 'production', resource_group: 'production',
        image: GITLAB_IMAGES[lang], script: [deployCmd], rules: [{ if: rule }],
      };
    }
    return dump({ stages, ...jobs });
  }

  if (config.platform === 'circleci') {
    const steps: unknown[] = ['checkout', ...buildSteps.map(s => ({ run: { name: s.name, command: s.cmd } }))];
    if (docker) {
      steps.push('setup_remote_docker');
      steps.push({ run: { name: 'Build Docker image', command: `docker build -t ${image}:$CIRCLE_SHA1 .` } });
    }
    const jobs: Record<string, unknown> = { build: { docker: [{ image: CIRCLE_IMAGES[lang] }], steps } };
    const workflowJobs: unknown[] = ['build'];
    if (deploy) {
      jobs['deploy'] = { docker: [{ image: CIRCLE_IMAGES[lang] }], steps: ['checkout', { run: { name: 'Deploy', command: deployCmd } }] };
      workflowJobs.push({ deploy: { requires: ['build'], filters: { branches: { only: branch } } } });
    }
    return dump({ version: 2.1, jobs, workflows: { ci: { jobs: workflowJobs } } });
  }

  // azure-pipelines
  const steps: Record<string, unknown>[] = [AZURE_SETUP[lang], ...buildSteps.map(s => ({ script: s.cmd, displayName: s.name }))];
  if (docker) steps.push({ script: `docker build -t ${image}:$(Build.SourceVersion) .`, displayName: 'Build Docker image' });
  if (deploy) {
    steps.push({
      script: deployCmd, displayName: 'Deploy',
      condition: `and(succeeded(), eq(variables['Build.SourceBranch'], 'refs/heads/${branch}'))`,
    });
  }
  return dump({ trigger: [branch], pr: [branch], pool: { vmImage: 'ubuntu-latest' }, steps });
}

export function detectUnpinnedDockerImages(text: string): DockerImageResult[] {
  const lines = text.split('\n');
  const results: DockerImageResult[] = [];
  for (const line of lines) {
    const fromMatch = line.match(/^\s*FROM\s+(\S+)/i);
    const imageMatch = line.match(/^\s*image:\s*(\S+)/i);
    const image = fromMatch?.[1] ?? imageMatch?.[1];
    if (!image || image === 'scratch') { continue; }
    let status: 'pinned' | 'versioned' | 'unpinned';
    let suggestion: string;
    if (image.includes('@sha256:')) {
      status = 'pinned'; suggestion = 'Good — image is pinned with a digest.';
    } else if (image.endsWith(':latest') || !image.includes(':')) {
      status = 'unpinned'; suggestion = `Pin the image: ${image.split(':')[0]}:VERSION@sha256:DIGEST`;
    } else {
      status = 'versioned'; suggestion = 'Consider pinning with a SHA digest for full reproducibility.';
    }
    results.push({ image, status, suggestion });
  }
  return results;
}

export function parseLogLines(text: string): LogEntry[] {
  return text.split('\n').filter(l => l.trim()).map(raw => {
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      return {
        timestamp: String(obj['timestamp'] ?? obj['time'] ?? obj['ts'] ?? ''),
        level: String(obj['level'] ?? obj['severity'] ?? obj['lvl'] ?? '').toUpperCase(),
        source: String(obj['source'] ?? obj['logger'] ?? obj['service'] ?? ''),
        message: String(obj['message'] ?? obj['msg'] ?? ''),
        raw,
      };
    } catch {
      const syslog = raw.match(/^(\w{3}\s+\d+\s+\S+)\s+(\S+)\s+(\S+):\s+(.*)/);
      if (syslog) {
        return { timestamp: syslog[1], level: '', source: syslog[3], message: syslog[4], raw };
      }
      return { timestamp: '', level: '', source: '', message: raw, raw };
    }
  });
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
