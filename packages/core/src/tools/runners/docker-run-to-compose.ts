// Mirrors the website's workflow adapter for docker-run-to-compose: DockerRunToComposeService.runToCompose()
// and .composeToRun(). Flags that cannot be converted are listed as "# Warnings" comments in the output.
import { defineRunner } from '../define'
import { spec } from '../specs/docker-run-to-compose'
import { DockerRunToComposeService } from './lib/docker-run-to-compose'

export { DockerRunToComposeService, splitShellCommands } from './lib/docker-run-to-compose'

const converter = new DockerRunToComposeService()

export const runner = defineRunner(spec, (input, { mode }) => {
  const r = mode === 'compose-to-run' ? converter.composeToRun(input) : converter.runToCompose(input)
  if (!r.success) return { output: r.output ?? '', error: r.error || 'The tool could not process this input.' }
  return { output: r.output, ...(r.metadata ? { meta: r.metadata } : {}) }
})

export default runner
