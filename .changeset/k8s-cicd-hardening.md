---
"@smartdevutils/core": minor
---

- `validateK8sManifest` parses every YAML document instead of searching the text, so a comment such as `# resources:` no longer satisfies a check. It now reports privileged containers, host namespaces, dangerous capabilities, runtime-socket and hostPath volumes, root users, missing probes, requests and limits, string or negative replicas, non-string label values, selector/template label mismatches and Service port problems. Messages end with `(path, line N)`, and the result gains `findings` (severity, path, line). `validateK8sManifests` and `formatK8sFinding` are exported too. The `k8s-yaml-validator` runner uses it.
- `generateCicdPipeline` hardens its output. GitHub Actions: `permissions: contents: read`, a `concurrency` group that cancels superseded pull request runs, checkout with `persist-credentials: false`, and `environment: production` on the deploy job. GitLab CI: `environment: production` and `resource_group: production` on the deploy job. The new `pinActions` option (also on the `cicd-pipeline-builder` runner) references the actions by full commit SHA with the version as a comment (`PINNED_ACTIONS`, `pinGithubActions`).
