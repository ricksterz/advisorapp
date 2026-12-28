/** Copy for archival firm pages. Keep in sync with etl/firm_prerender.py. */

export const ARCHIVE_BANNER_TITLE = 'No longer SEC-registered'
export const ARCHIVE_BANNER_BODY =
  'This firm is not in the current SEC registered-adviser snapshot. It may have closed, merged, or transitioned to state registration.'

export function archivedCrdSet(payload) {
  const set = new Set()
  for (const firm of payload?.firms ?? []) {
    if (firm?.crd != null) set.add(Number(firm.crd))
  }
  return set
}

export function findArchivedFirm(payload, crd) {
  if (crd == null) return null
  return (payload?.firms ?? []).find((firm) => Number(firm.crd) === Number(crd)) ?? null
}

export function resolveFirm(activeFirms, archivedPayload, crd) {
  const active = (activeFirms ?? []).find((firm) => Number(firm.crd) === Number(crd))
  if (active) return { firm: active, archived: false }
  const archived = findArchivedFirm(archivedPayload, crd)
  if (archived) return { firm: archived, archived: true }
  return { firm: undefined, archived: false }
}
