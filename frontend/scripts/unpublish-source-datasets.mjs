// Vite copies everything in public/ into dist, including the full per-firm
// JSON files this build just sharded. Firm pages and the firm list read the
// shards (and, for the leaderboard, firm_growth.json). Nothing in the app
// fetches the other monoliths, and they are not a documented API, so they
// are removed from dist after the build. The copies in public/ stay: shard
// generation and etl/gen_static_pages.py read them at build time.
//
// firm_growth.json is the exception inside DATASETS. It is sharded for the
// firm page and also fetched whole by the growth leaderboard.

import { existsSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { DATASETS } from './shard-data.mjs'

// Sharded datasets the browser loads whole, so they must stay in dist.
export const PUBLISHED_WHOLE = ['firm_growth.json']

export const UNPUBLISHED = DATASETS.map((name) => `${name}.json`).filter((file) => !PUBLISHED_WHOLE.includes(file))

/** Delete unpublished monoliths from a built dist directory. Returns the
 * names that were removed. Missing files are skipped (a fixture build may
 * not have every dataset). */
export function unpublishSourceDatasets(distDir) {
  const removed = []
  for (const file of UNPUBLISHED) {
    const path = join(distDir, file)
    if (!existsSync(path)) continue
    rmSync(path)
    removed.push(file)
  }
  return removed
}

function main() {
  const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
  if (!existsSync(dist)) {
    console.error(`unpublish-source-datasets: ${dist} does not exist (run after vite build)`)
    process.exit(1)
  }
  const removed = unpublishSourceDatasets(dist)
  console.log(`unpublish-source-datasets: removed ${removed.length} full datasets from dist/`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
