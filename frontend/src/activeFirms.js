import { firmPath } from './router.js'

/** CRDs present in the active firms.json snapshot. */
export function crdSet(firms) {
  const set = new Set()
  for (const firm of firms ?? []) {
    if (firm?.crd != null) set.add(Number(firm.crd))
  }
  return set
}

export function isListedCrd(crd, listed) {
  return crd != null && listed instanceof Set && listed.has(Number(crd))
}

/** Internal profile path, or null when the CRD is not in the active snapshot. */
export function listedFirmPath(crd, listed) {
  return isListedCrd(crd, listed) ? firmPath(crd) : null
}

/**
 * First employer CRD that still has a profile. Advisor search entries store
 * employers as entry[2]; older side data can name a firm that has since left
 * the SEC feed.
 */
export function listedEmployerCrd(entry, listed) {
  for (const raw of entry?.[2] ?? []) {
    const crd = Number(raw)
    if (isListedCrd(crd, listed)) return crd
  }
  return null
}

/** Advisor profile URL on a listed employer, or null when none remain listed. */
export function advisorPath(entry, listed) {
  const crd = listedEmployerCrd(entry, listed)
  return crd == null ? null : `${firmPath(crd)}?advisor=${entry[0]}`
}
