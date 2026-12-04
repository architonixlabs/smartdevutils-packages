import type { ToolSpec } from '../types'

export const spec: ToolSpec = {
  id: 'timestamp-converter',
  slug: 'timestamp-converter',
  name: 'Timestamp Format Converter',
  category: 'date-time-tools',
  toolType: 'bidirectional',
  modes: [
    { id: 'todate', label: 'Timestamp or ID', inputLabel: 'Timestamp or ID', outputLabel: 'All formats' },
    { id: 'totimestamp', label: 'Date to formats', inputLabel: 'Date (ISO 8601, RFC 2822 or now)', outputLabel: 'All formats' },
  ],
  defaultMode: 'todate',
  input: { kind: 'text' },
  options: [
    {
      key: 'readAs',
      label: 'Read input as',
      type: 'select',
      default: 'auto',
      modes: ['todate'],
      choices: [
        { value: 'auto', label: 'Detect automatically' },
        { value: 'unix-s', label: 'Unix seconds' },
        { value: 'unix-ms', label: 'Unix milliseconds' },
        { value: 'unix-us', label: 'Unix microseconds' },
        { value: 'unix-ns', label: 'Unix nanoseconds' },
        { value: 'excel', label: 'Excel / Google Sheets serial' },
        { value: 'dotnet-ticks', label: '.NET ticks' },
        { value: 'filetime', label: 'Windows FILETIME / LDAP' },
        { value: 'webkit', label: 'WebKit / Chrome time' },
        { value: 'cocoa', label: 'Apple Cocoa / Core Data' },
        { value: 'snowflake-twitter', label: 'Snowflake ID (X / Twitter)' },
        { value: 'snowflake-discord', label: 'Snowflake ID (Discord)' },
        { value: 'ulid', label: 'ULID' },
        { value: 'uuid', label: 'UUID v1 / v6 / v7' },
        { value: 'objectid', label: 'MongoDB ObjectId' },
        { value: 'ksuid', label: 'KSUID' },
      ],
    },
    {
      key: 'timeZone',
      label: 'Time zone for the local time line',
      type: 'text',
      default: 'UTC',
      description:
        'An IANA zone such as Europe/Berlin. Defaults to UTC so headless runs are reproducible; the website uses the browser zone.',
    },
    {
      key: 'now',
      label: 'Current time',
      type: 'text',
      default: '',
      description:
        'The moment "now" and the Relative line are measured from: Unix milliseconds or an ISO date. Blank uses the clock.',
    },
  ],
  output: 'report',
}
