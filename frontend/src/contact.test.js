import { describe, expect, it } from 'vitest'

import { CONTACT_EMAIL, contactHref } from './contact.js'

describe('contactHref', () => {
  it('links to the contact address', () => {
    expect(contactHref()).toBe(`mailto:${CONTACT_EMAIL}`)
  })

  it('encodes the subject', () => {
    expect(contactHref('Correction: A & B, LLC (CRD 1)')).toBe(
      `mailto:${CONTACT_EMAIL}?subject=Correction%3A%20A%20%26%20B%2C%20LLC%20(CRD%201)`,
    )
  })
})
