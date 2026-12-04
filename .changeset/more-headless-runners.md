---
"@smartdevutils/core": minor
---

29 more tool runners in `@smartdevutils/core/tools` (49 in all), ported from the website so they give the website's output for the same input, mode and options:

- Data: `yaml-formatter`, `json-to-typescript`, `json-csv-converter`, `json-repair`, `ndjson-formatter`, `query-string-converter`.
- Text: `text-case-converter`, `line-sorter-deduplicator`, `text-cleaner`, `text-extractor`, `word-frequency`, `string-escape-unescape`.
- Security and DevOps: `jwt-decoder`, `secret-scanner`, `log-redactor`, `ioc-defang-refang`, `k8s-secret-codec`, `docker-run-to-compose`.
- Formats and time: `epoch-converter`, `timestamp-converter` (.NET ticks, FILETIME, WebKit, Cocoa, Excel, snowflakes, ULID, UUID v1/v6/v7, ObjectId, KSUID), `csv-markdown-table`, `logfmt-to-json`, `html-markdown-converter`, `curl-fetch-converter` (cURL to fetch, Python, Go, axios, C#, PHP and back).
- Formatters and decoders: `sql-formatter`, `html-formatter`, `xml-formatter`, `html-encoder-decoder`, `multi-layer-decoder`.

None needs a DOM: HTML-to-Markdown and HTML entity decoding have DOM-free implementations, and gzip layers use `DecompressionStream` (Node 18+ and browsers). The tool catalog is regenerated from the website (216 tools). `@smartdevutils/recipes` can now run more of the built-in recipes headless.
