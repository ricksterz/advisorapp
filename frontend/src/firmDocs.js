import { useEffect, useState } from 'react'

import { advPdfUrl, crsUrl, firmApiUrl } from './sources.js'

// crsType values for which IAPD's firm summary shows a Form CRS link.
// "ia" is an adviser relationship summary; "du" is a dual registrant.
// "bd" is a broker-dealer summary and is not shown on the adviser profile.
const ADVISER_CRS_TYPES = new Set(['ia', 'du'])

/**
 * Whether the IAPD firm record says this SEC-registered adviser has a Form CRS.
 *
 * The record is `basicInformation.crs` on the same firm-search response the
 * page already loads for brochures. IAPD shows the link only when crsType is
 * ia or du and the firm is SEC-registered (hasCrsReport in its firm summary).
 * The PDF at reports.adviserinfo.sec.gov/crs/crs_{crd}.pdf is not probed:
 * a CRD with no Form CRS answers 403 AccessDenied (S3, for a missing object),
 * which is the same status a block would return, so a probe cannot tell
 * "no Form CRS" from "the SEC refused". Firms that do have one — confirmed
 * for CRDs whose record carries crs — return 200 to that URL, with
 * Access-Control-Allow-Origin: *, from a browser and from curl.
 */
export function hasFormCrs(content) {
  const type = String(content?.basicInformation?.crs?.crsType || '').toLowerCase()
  if (!ADVISER_CRS_TYPES.has(type)) return false
  return content?.orgScopeStatusFlags?.isSECRegistered === 'Y'
}

/**
 * Brochure and Form CRS links, fetched on demand when a detail view opens —
 * these have no bulk-data equivalent, so they are never in firms.json.
 * Anything that can't be confirmed to exist is simply not rendered.
 */
export function useFirmDocs(crd) {
  const [docs, setDocs] = useState({ loading: true, brochures: [], crs: null, advPdf: null })

  useEffect(() => {
    let alive = true
    setDocs({ loading: true, brochures: [], crs: null, advPdf: null })

    fetch(firmApiUrl(crd))
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const source = json?.hits?.hits?.[0]?._source
        const content = source?.iacontent ? JSON.parse(source.iacontent) : null
        return {
          brochures: (content?.brochures?.brochuredetails ?? []).map((b) => ({
            id: b.brochureVersionID,
            name: b.brochureName,
            date: b.dateSubmitted,
          })),
          hasPdf: content?.basicInformation?.hasPdf === 'Y',
          hasCrs: hasFormCrs(content),
        }
      })
      .catch(() => ({ brochures: [], hasPdf: false, hasCrs: false }))
      .then((m) => {
        if (!alive) return
        setDocs({
          loading: false,
          brochures: m.brochures,
          crs: m.hasCrs ? crsUrl(crd) : null,
          advPdf: m.hasPdf ? advPdfUrl(crd) : null,
        })
      })

    return () => {
      alive = false
    }
  }, [crd])

  return docs
}
