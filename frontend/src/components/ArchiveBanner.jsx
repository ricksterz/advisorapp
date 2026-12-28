import { ARCHIVE_BANNER_BODY, ARCHIVE_BANNER_TITLE } from '../archivedFirms.js'
import { iapdUrl } from '../sources.js'

export default function ArchiveBanner({ crd }) {
  return (
    <div className="archive-banner" role="status">
      <strong>{ARCHIVE_BANNER_TITLE}.</strong> {ARCHIVE_BANNER_BODY}{' '}
      <a href={iapdUrl(crd)} target="_blank" rel="noreferrer">
        Check the official record on SEC IAPD
      </a>
      .
    </div>
  )
}
