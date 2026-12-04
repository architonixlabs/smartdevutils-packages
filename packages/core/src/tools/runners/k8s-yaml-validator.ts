// Mirrors the website's K8sYamlValidatorComponent.check(). The website shows error and warning lists
// (no output panel), so `output` is a plain-text version of them; `meta` adds the resource-map diagram.
import { validateK8sManifest } from '../../devops-tools'
import { k8sToMermaid } from '../../diagrams/k8s-resource-map'
import { defineRunner } from '../define'
import { spec } from '../specs/k8s-yaml-validator'

/**
 * Parses every document and runs the manifest and pod security checks (validateK8sManifest). Same rules and
 * messages as the website.
 */
export function checkK8sManifest(text: string): { errors: string[]; warnings: string[] } {
  const { errors, warnings } = validateK8sManifest(text)
  return { errors, warnings }
}

export function k8sReport(r: { errors: string[]; warnings: string[] }): string {
  if (!r.errors.length && !r.warnings.length) return 'Manifest looks valid — no errors or warnings found.'
  const parts: string[] = []
  if (r.errors.length) parts.push([`Errors (${r.errors.length})`, ...r.errors.map((e) => `- ${e}`)].join('\n'))
  if (r.warnings.length) parts.push([`Warnings (${r.warnings.length})`, ...r.warnings.map((w) => `- ${w}`)].join('\n'))
  return parts.join('\n\n')
}

export const runner = defineRunner(spec, (input) => {
  if (!input.trim()) return { output: '' }
  const result = checkK8sManifest(input)
  const map = k8sToMermaid(input)
  return {
    output: k8sReport(result),
    meta: {
      valid: result.errors.length === 0,
      errors: result.errors,
      warnings: result.warnings,
      ...(map.mermaid ? { mermaid: map.mermaid, resourceProblems: map.problems } : {}),
    },
  }
})

export default runner
