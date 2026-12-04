// Mirrors the website's YamlFormatterComponent.process() and JsonUtilityService YAML methods
// (formatYaml, validateYaml, yamlToJson, jsonToYaml).
import { YAML_CORE_MERGE_SCHEMA, dumpYaml, loadYaml } from '../../yaml'
import { defineRunner } from '../define'
import { spec } from '../specs/yaml-formatter'
import type { ToolRunResult } from '../types'

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function formatYaml(input: string, indent = 2, lineWidth = 120): ToolRunResult {
  try {
    return { output: dumpYaml(loadYaml(input, { schema: YAML_CORE_MERGE_SCHEMA }), { indent, lineWidth }) }
  } catch (e) {
    return { output: '', error: `Invalid YAML: ${message(e)}` }
  }
}

export function validateYaml(input: string): ToolRunResult {
  try {
    loadYaml(input, { schema: YAML_CORE_MERGE_SCHEMA })
    return { output: 'Valid YAML' }
  } catch (e) {
    return { output: '', error: `Invalid YAML: ${message(e)}` }
  }
}

export function yamlToJson(input: string): ToolRunResult {
  try {
    return { output: JSON.stringify(loadYaml(input, { schema: YAML_CORE_MERGE_SCHEMA }), null, 2) }
  } catch (e) {
    return { output: '', error: `Invalid YAML: ${message(e)}` }
  }
}

export function jsonToYaml(input: string): ToolRunResult {
  try {
    return { output: dumpYaml(JSON.parse(input), { indent: 2, lineWidth: 120 }) }
  } catch (e) {
    return { output: '', error: `Invalid JSON: ${message(e)}` }
  }
}

export const runner = defineRunner(spec, (input, { mode }) => {
  if (!input.trim()) return { output: '' }
  if (mode === 'validate') return validateYaml(input)
  if (mode === 'yaml-to-json') return yamlToJson(input)
  if (mode === 'json-to-yaml') return jsonToYaml(input)
  return formatYaml(input)
})

export default runner
