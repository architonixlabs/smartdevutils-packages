// Specs of every tool that has a runner. Pure data: importing this loads no tool logic.
import type { ToolSpec } from '../types'
import { spec as s0 } from './base64-encoder-decoder'
import { spec as s1 } from './boundary-value-analyzer'
import { spec as s2 } from './cicd-pipeline-builder'
import { spec as s3 } from './csv-markdown-table'
import { spec as s4 } from './curl-fetch-converter'
import { spec as s5 } from './ddl-diff'
import { spec as s6 } from './docker-run-to-compose'
import { spec as s7 } from './docker-tag-checker'
import { spec as s8 } from './epoch-converter'
import { spec as s9 } from './gantt-generator'
import { spec as s10 } from './hash-generator'
import { spec as s11 } from './html-encoder-decoder'
import { spec as s12 } from './html-formatter'
import { spec as s13 } from './html-markdown-converter'
import { spec as s14 } from './index-advisor'
import { spec as s15 } from './ioc-defang-refang'
import { spec as s16 } from './json-csv-converter'
import { spec as s17 } from './json-formatter'
import { spec as s18 } from './json-repair'
import { spec as s19 } from './json-to-typescript'
import { spec as s20 } from './jwt-decoder'
import { spec as s21 } from './k8s-secret-codec'
import { spec as s22 } from './k8s-yaml-validator'
import { spec as s23 } from './line-sorter-deduplicator'
import { spec as s24 } from './log-parser'
import { spec as s25 } from './log-redactor'
import { spec as s26 } from './logfmt-to-json'
import { spec as s27 } from './migration-generator'
import { spec as s28 } from './multi-layer-decoder'
import { spec as s29 } from './ndjson-formatter'
import { spec as s30 } from './performance-sla-checker'
import { spec as s31 } from './query-string-converter'
import { spec as s32 } from './secret-scanner'
import { spec as s33 } from './slow-query-detector'
import { spec as s34 } from './sprint-velocity'
import { spec as s35 } from './sql-create-table'
import { spec as s36 } from './sql-formatter'
import { spec as s37 } from './string-escape-unescape'
import { spec as s38 } from './system-prompt-analyzer'
import { spec as s39 } from './text-case-converter'
import { spec as s40 } from './text-cleaner'
import { spec as s41 } from './text-extractor'
import { spec as s42 } from './timestamp-converter'
import { spec as s43 } from './training-data-formatter'
import { spec as s44 } from './url-encoder-decoder'
import { spec as s45 } from './uuid-generator'
import { spec as s46 } from './word-frequency'
import { spec as s47 } from './xml-formatter'
import { spec as s48 } from './yaml-formatter'

export const TOOL_SPECS: readonly ToolSpec[] = [
  s0,
  s1,
  s2,
  s3,
  s4,
  s5,
  s6,
  s7,
  s8,
  s9,
  s10,
  s11,
  s12,
  s13,
  s14,
  s15,
  s16,
  s17,
  s18,
  s19,
  s20,
  s21,
  s22,
  s23,
  s24,
  s25,
  s26,
  s27,
  s28,
  s29,
  s30,
  s31,
  s32,
  s33,
  s34,
  s35,
  s36,
  s37,
  s38,
  s39,
  s40,
  s41,
  s42,
  s43,
  s44,
  s45,
  s46,
  s47,
  s48,
]
