// Mirrors the website's JsonToTypescriptComponent.process() and JsonToTypescriptService.generate().
import { defineRunner, opt } from '../define'
import { spec } from '../specs/json-to-typescript'
import type { ToolRunResult } from '../types'

type Mode = 'interface' | 'type'

export function jsonToTypescript(jsonInput: string, mode: Mode, rootName = 'Root'): ToolRunResult {
  try {
    const parsed = JSON.parse(jsonInput)
    const collector = new TypeCollector(mode)
    collector.processRoot(parsed, rootName)
    return { output: collector.render() }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { output: '', error: `Invalid JSON: ${message}` }
  }
}

interface TypeBlock {
  name: string
  /** Lines of fields, already indented. */
  body: string
  /** Names of other blocks that must appear before this one. */
  deps: string[]
}

class TypeCollector {
  private readonly blocks: TypeBlock[] = []
  private readonly usedNames = new Set<string>()

  constructor(private readonly mode: Mode) {}

  processRoot(value: unknown, rootName: string): void {
    if (Array.isArray(value)) {
      // Top-level array of objects: merge all keys, mark missing as optional.
      if (value.length > 0 && value.every((item) => this.isPlainObject(item))) {
        const merged = this.mergeObjectArray(value as Record<string, unknown>[])
        this.generateBlock(merged.mergedObj, merged.optionalKeys, rootName, merged.nullableKeys)
      } else {
        // Array of primitives or mixed: a type wrapping the array.
        const elemType = this.inferPrimitiveArray(value)
        this.addRawBlock(rootName, `  items: ${elemType};`, [])
      }
    } else if (this.isPlainObject(value)) {
      this.generateBlock(value as Record<string, unknown>, new Set(), rootName)
    } else {
      this.addRawBlock(rootName, `  value: ${this.scalarType(value)};`, [])
    }
  }

  render(): string {
    const parts: string[] = []
    for (const block of this.topoSort()) {
      if (this.mode === 'interface') parts.push(`interface ${block.name} {\n${block.body}\n}`)
      else parts.push(`type ${block.name} = {\n${block.body}\n};`)
    }
    return parts.join('\n\n')
  }

  private generateBlock(
    obj: Record<string, unknown>,
    optionalKeys: Set<string>,
    name: string,
    nullableKeys: Set<string> = new Set(),
  ): string {
    const resolvedName = this.resolveName(this.toTypeName(name))
    const fieldLines: string[] = []
    const deps: string[] = []

    if (Object.keys(obj).length === 0) fieldLines.push('  [key: string]: unknown;')

    for (const [key, val] of Object.entries(obj)) {
      const optional = optionalKeys.has(key)
      const inferred = this.inferField(val, key)
      const { depName } = inferred
      const typeStr = nullableKeys.has(key) && val !== null ? `${inferred.typeStr} | null` : inferred.typeStr
      if (depName) deps.push(depName)
      const optMark = optional ? '?' : ''
      // Keys like "first-name" or "1x" are not identifiers and must be quoted.
      const prop = /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key)
      fieldLines.push(`  ${prop}${optMark}: ${typeStr};`)
    }

    this.addRawBlock(resolvedName, fieldLines.join('\n'), deps)
    return resolvedName
  }

  private addRawBlock(name: string, body: string, deps: string[]): void {
    this.blocks.push({ name, body, deps })
  }

  private inferField(value: unknown, fieldName: string): { typeStr: string; depName?: string } {
    if (value === null) return { typeStr: 'unknown | null' }
    if (Array.isArray(value)) return this.inferArrayField(value, fieldName)
    if (this.isPlainObject(value)) {
      const resolvedName = this.generateBlock(value as Record<string, unknown>, new Set(), this.capitalize(fieldName))
      return { typeStr: resolvedName, depName: resolvedName }
    }
    return { typeStr: this.scalarType(value) }
  }

  private inferArrayField(arr: unknown[], fieldName: string): { typeStr: string; depName?: string } {
    if (arr.length === 0) return { typeStr: 'unknown[]' }
    if (arr.every((item) => this.isPlainObject(item))) {
      const merged = this.mergeObjectArray(arr as Record<string, unknown>[])
      const nestedName = this.capitalize(this.singularize(fieldName))
      const resolvedName = this.generateBlock(merged.mergedObj, merged.optionalKeys, nestedName, merged.nullableKeys)
      return { typeStr: `${resolvedName}[]`, depName: resolvedName }
    }
    return { typeStr: this.inferPrimitiveArray(arr) }
  }

  private inferPrimitiveArray(arr: unknown[]): string {
    if (arr.length === 0) return 'unknown[]'
    const types = new Set<string>()
    for (const item of arr) {
      if (item === null) types.add('null')
      else if (this.isPlainObject(item)) types.add('object')
      else types.add(Array.isArray(item) ? this.inferPrimitiveArray(item) : typeof item)
    }
    if (types.size === 1) {
      const [t] = types
      return `${t}[]`
    }
    return `(${[...types].join(' | ')})[]`
  }

  private scalarType(value: unknown): string {
    if (value === null) return 'null'
    const t = typeof value
    if (t === 'string' || t === 'number' || t === 'boolean') return t
    return 'unknown'
  }

  private mergeObjectArray(items: Record<string, unknown>[]): {
    mergedObj: Record<string, unknown>
    optionalKeys: Set<string>
    nullableKeys: Set<string>
  } {
    const has = (item: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(item, key)
    const allKeys = new Set<string>()
    for (const item of items) for (const k of Object.keys(item)) allKeys.add(k)

    const optionalKeys = new Set<string>()
    for (const key of allKeys) if (!items.every((item) => has(item, key))) optionalKeys.add(key)

    // For each key, the first non-null value gives the best type inference.
    const mergedObj: Record<string, unknown> = {}
    for (const key of allKeys) {
      let chosen: unknown = null
      for (const item of items) {
        if (has(item, key) && item[key] !== null) {
          chosen = item[key]
          break
        }
      }
      mergedObj[key] = chosen
    }

    // A key that is null in some items and a value in others is nullable, not just its first type.
    const nullableKeys = new Set<string>()
    for (const key of allKeys) {
      if (items.some((item) => item[key] === null) && items.some((item) => item[key] !== null && item[key] !== undefined)) {
        nullableKeys.add(key)
      }
    }
    return { mergedObj, optionalKeys, nullableKeys }
  }

  private resolveName(desired: string): string {
    if (!this.usedNames.has(desired)) {
      this.usedNames.add(desired)
      return desired
    }
    let counter = 2
    while (this.usedNames.has(`${desired}${counter}`)) counter++
    const resolved = `${desired}${counter}`
    this.usedNames.add(resolved)
    return resolved
  }

  private capitalize(str: string): string {
    if (!str) return 'Unknown'
    return str.charAt(0).toUpperCase() + str.slice(1)
  }

  /** A JSON key as a valid PascalCase type name ("my key" → MyKey, "1st" → _1st). */
  private toTypeName(str: string): string {
    const parts = str.split(/[^\p{L}\p{N}_$]+/u).filter(Boolean)
    let name = parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('')
    if (!name) return 'Unknown'
    if (/^\p{N}/u.test(name)) name = '_' + name
    return name
  }

  /** Simple singularizer for field names like posts, users, categories, classes. */
  private singularize(name: string): string {
    if (name.endsWith('ies') && name.length > 3) return name.slice(0, -3) + 'y'
    if (name.endsWith('ses') || name.endsWith('xes') || name.endsWith('zes')) return name.slice(0, -2)
    if (name.endsWith('s') && name.length > 2) return name.slice(0, -1)
    return name
  }

  private isPlainObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
  }

  /** Dependencies first. */
  private topoSort(): TypeBlock[] {
    const nameToBlock = new Map<string, TypeBlock>()
    for (const b of this.blocks) nameToBlock.set(b.name, b)
    const visited = new Set<string>()
    const result: TypeBlock[] = []
    const visit = (name: string): void => {
      if (visited.has(name)) return
      visited.add(name)
      const block = nameToBlock.get(name)
      if (!block) return
      for (const dep of block.deps) visit(dep)
      result.push(block)
    }
    for (const block of this.blocks) visit(block.name)
    return result
  }
}

export const runner = defineRunner(spec, (input, { mode, options }) => {
  const json = input.trim()
  if (!json) return { output: '' }
  const rootName = opt.str(options.rootName).trim() || 'Root'
  return jsonToTypescript(json, mode === 'type' ? 'type' : 'interface', rootName)
})

export default runner
