import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { DATASETS } from './shard-data.mjs'
import { PUBLISHED_WHOLE, UNPUBLISHED, unpublishSourceDatasets } from './unpublish-source-datasets.mjs'

describe('unpublish-source-datasets', () => {
  it('drops every sharded monolith except the ones the app fetches whole', () => {
    expect(PUBLISHED_WHOLE).toEqual(['firm_growth.json'])
    expect(UNPUBLISHED).toEqual(DATASETS.filter((name) => name !== 'firm_growth').map((name) => `${name}.json`))
    expect(UNPUBLISHED).toEqual(
      expect.arrayContaining(['deal_flags.json', 'firm_owners.json', 'firm_private_funds.json']),
    )
  })

  it('removes those files from dist and leaves the published ones', () => {
    const dist = mkdtempSync(join(tmpdir(), 'od-dist-'))
    for (const file of [...UNPUBLISHED, ...PUBLISHED_WHOLE, 'firms.json', 'pulse_stats.json']) {
      writeFileSync(join(dist, file), '{}')
    }
    const removed = unpublishSourceDatasets(dist)
    expect(removed.sort()).toEqual([...UNPUBLISHED].sort())
    expect(PUBLISHED_WHOLE.every((file) => removed.includes(file))).toBe(false)
  })
})
