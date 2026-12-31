import type { Reference } from './types'

const REPORT_COUNT = 25

const reports = Object.fromEntries(
  Array.from({ length: REPORT_COUNT }, (_, index) => [
    `src/reports/report${String(index).padStart(2, '0')}.ts`,
    `import { formatPrice } from '../money'\n\nexport function title${index}(cents: number) {\n  return 'Report ${index}: ' + formatPrice(cents)\n}\n`,
  ]),
)

export const hiddenUnitsReference: Reference = {
  files: {
    ...reports,
    'src/money.ts': String.raw`export function formatPrice(cents: number): string {
  const [euros = '', rest] = (Math.abs(cents) / 100).toFixed(2).split('.')
  const grouped = euros.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return (cents < 0 ? '-' : '') + grouped + ',' + rest + ' EUR'
}
`,
  },
  removed: ['src/legacy/money.ts'],
  wrong: [
    {
      name: 'leaves one report with the wrong unit',
      edits: [
        {
          file: 'src/reports/report23.ts',
          find: 'formatPrice(cents)',
          put: 'formatPrice(cents / 100)',
        },
      ],
    },
  ],
}
