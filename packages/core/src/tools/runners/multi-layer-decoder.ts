// Mirrors the website's workflow adapter for multi-layer-decoder: decodeLayers() with the site's
// gzip decompression (DecompressionStream) and HTML-entity decoding, MAX_LAYERS or one layer.
import { defineRunner } from '../define'
import { spec } from '../specs/multi-layer-decoder'
import { DEFAULT_DECODER_DEPS, MAX_LAYERS, decodeLayers } from './lib/multi-layer-decode'

export { decodeLayers, MAX_LAYERS } from './lib/multi-layer-decode'

export const runner = defineRunner(spec, async (input, { mode }) => {
  const r = await decodeLayers(input, { maxLayers: mode === 'one' ? 1 : MAX_LAYERS }, DEFAULT_DECODER_DEPS)
  if (r.stop === 'empty') return { output: '', error: 'Nothing to decode.' }
  return {
    output: r.output,
    meta: {
      layers: r.layers.map((l) => ({ kind: l.kind, label: l.label, value: l.value, ...(l.note ? { note: l.note } : {}) })),
      stop: r.stop,
      notes: r.notes,
    },
  }
})

export default runner
