// Mirrors the website's workflow adapter for k8s-secret-codec: K8sSecretCodecService.decode() and .encode().
// The tool page's ".env → manifest" and "kubectl command" modes are not part of the workflow adapter.
import { defineRunner } from '../define'
import { spec } from '../specs/k8s-secret-codec'
import { decodeSecret, encodeSecret } from './lib/k8s-secret-codec'

export { decodeSecret, encodeSecret } from './lib/k8s-secret-codec'

export const runner = defineRunner(spec, (input, { mode }) => {
  const r = mode === 'encode' ? encodeSecret(input) : decodeSecret(input)
  if (r.error) return { output: '', error: r.error }
  return { output: r.output, ...(r.metadata ? { meta: r.metadata } : {}) }
})

export default runner
