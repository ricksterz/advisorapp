// The site's one public contact address. Mail to it is forwarded by the
// domain's email routing; the destination inbox is deliberately not named
// anywhere in this repository.
export const CONTACT_EMAIL = 'hello@open-disclosure.com'

/** A mailto: link to the contact address, with an optional subject line. */
export function contactHref(subject) {
  return subject
    ? `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}`
    : `mailto:${CONTACT_EMAIL}`
}
