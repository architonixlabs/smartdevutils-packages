// Mirrors the website's QueryStringConverterComponent.process() and QueryStringConverterService
// (see lib/query-string.ts).
import { defineRunner, opt } from '../define'
import { spec } from '../specs/query-string-converter'
import { QueryStringConverter, type QueryArrayStyle } from './lib/query-string'

const converter = new QueryStringConverter()

export const runner = defineRunner(spec, (input, { mode, options }) => {
  if (!input.trim()) return { output: '' }
  const r =
    mode === 'to-query'
      ? converter.toQuery(input, {
          arrayStyle: opt.oneOf<QueryArrayStyle>(options.arrayStyle, ['repeat', 'brackets', 'comma'], 'repeat'),
          rawBrackets: opt.bool(options.rawBrackets),
          spaceAsPlus: opt.bool(options.spaceAsPlus),
          questionMark: opt.bool(options.questionMark),
        })
      : converter.toJson(input, {
          nested: opt.bool(options.nested, true),
          plusAsSpace: opt.bool(options.plusAsSpace, true),
        })
  if (!r.success) return { output: '', error: r.error || 'Could not convert this input.' }
  return {
    output: r.output,
    meta: { parameters: Number(r.metadata?.parameters ?? 0), warnings: (r.metadata?.warnings as string[] | undefined) ?? [] },
  }
})

export default runner
