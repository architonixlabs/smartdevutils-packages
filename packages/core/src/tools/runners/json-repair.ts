// Mirrors the website's JsonRepairComponent.process() and JsonRepairService.repair() (see lib/json-repair.ts).
import { defineRunner, opt } from '../define'
import { spec } from '../specs/json-repair'
import { repairJson } from './lib/json-repair'

export const runner = defineRunner(spec, (input, { options }) => {
  if (!input.trim()) return { output: '' }
  const indent = opt.oneOf(options.indent, ['2', '4', 'tab'], '2')
  const r = repairJson(input, indent === 'tab' ? 'tab' : indent === '4' ? 4 : 2)
  if (!r.success) return { output: '', error: r.error || 'Could not repair this input.' }
  return { output: r.output, meta: { repairs: r.metadata?.repairs ?? [], repairCount: Number(r.metadata?.repairCount ?? 0) } }
})

export default runner
