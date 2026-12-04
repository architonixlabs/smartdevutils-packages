// Mirrors the website's workflow adapter for ioc-defang-refang: defang() and refang() with their defaults
// (IOCs only, strict TLD list, spoken "dot" read back), and extract as "# <kind>" sections of unique values.
// The tool page's "Unwrap links" mode is not part of the workflow adapter; unwrapAll() is exported for direct use.
import { defineRunner } from '../define'
import { spec } from '../specs/ioc-defang-refang'
import { IOC_KINDS, defang, extractIocs, refang } from './lib/ioc-defang'

export {
  IOC_KINDS, defang, defangValue, extractIocs, formatIocs, iocTotal, isIPv6, refang, unwrapAll, unwrapUrl,
} from './lib/ioc-defang'
export type { DefangOptions, ExtractOptions, IocGroups, IocKind, RefangOptions, UnwrapResult } from './lib/ioc-defang'

export const runner = defineRunner(spec, (input, { mode }) => {
  if (mode === 'refang') return { output: refang(input) }
  if (mode === 'extract') {
    const g = extractIocs(input)
    const output = IOC_KINDS.filter((k) => g[k.kind].length)
      .map((k) => `# ${k.label}\n${g[k.kind].join('\n')}`)
      .join('\n\n')
    const counts = Object.fromEntries(IOC_KINDS.map((k) => [k.key, g[k.kind].length]))
    return { output, meta: { iocs: g, counts } }
  }
  return { output: defang(input) }
})

export default runner
