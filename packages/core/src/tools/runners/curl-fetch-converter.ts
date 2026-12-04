// Mirrors the website's workflow adapter for curl-fetch-converter (CurlFetchConverter.curlToCode / fetchToCurl).
import { defineRunner, opt } from '../define'
import { spec } from '../specs/curl-fetch-converter'
import { CURL_TARGET_MODES, CurlFetchConverter } from './lib/curl-fetch-converter'

const converter = new CurlFetchConverter()

export const runner = defineRunner(spec, (input, { mode, options }) => {
  const r =
    mode === 'fetch-to-curl'
      ? converter.fetchToCurl(input)
      : converter.curlToCode(input, CURL_TARGET_MODES[mode] ?? 'fetch', { asyncAwait: opt.bool(options.asyncAwait, true) })
  if (r.success) return { output: r.output ?? '' }
  return { output: r.output ?? '', error: r.error || 'The tool could not process this input.' }
})

export default runner
