import { describe, expect, it } from 'vitest'

import { matchRoute } from './router.js'

describe('matchRoute', () => {
  it('treats the root and index.html as the homepage', () => {
    expect(matchRoute('/', '')).toMatchObject({ notFound: false, firmCrd: null, page: null, pulse: null })
    expect(matchRoute('/index.html', '').notFound).toBe(false)
  })

  it('knows real tool, pulse and firm routes', () => {
    expect(matchRoute('/fees/', '?c=abc')).toMatchObject({ page: 'fees', notFound: false })
    expect(matchRoute('/pulse', '')).toMatchObject({ pulse: '', notFound: false })
    expect(matchRoute('/pulse/growth/', '')).toMatchObject({ pulse: 'growth', notFound: false })
    expect(matchRoute('/firm/105958', '?view=report')).toMatchObject({
      firmCrd: 105958,
      firmView: 'report',
      notFound: false,
    })
    expect(matchRoute('/legal', '')).toMatchObject({ legal: true, notFound: false })
    expect(matchRoute('/advisers', '')).toMatchObject({ advisers: '', notFound: false })
    expect(matchRoute('/advisers/ny', '')).toMatchObject({ advisers: 'ny', notFound: false })
    expect(matchRoute('/advisers/other', '')).toMatchObject({ advisers: 'other', notFound: false })
    expect(matchRoute('/advisers/ny/page/2', '')).toMatchObject({ advisers: 'ny', advisersPage: 2, notFound: false })
    expect(matchRoute('/advisers/city/new-york-ny', '')).toMatchObject({ advisers: 'city/new-york-ny', notFound: false })
    expect(matchRoute('/advisers/aum/25b-plus', '')).toMatchObject({ advisers: 'aum/25b-plus', notFound: false })
  })

  it('marks unknown paths and unknown pulse sections as not found', () => {
    expect(matchRoute('/nonexistent-page', '').notFound).toBe(true)
    expect(matchRoute('/firm/abc', '').notFound).toBe(true)
    expect(matchRoute('/firm/105958/extra', '').notFound).toBe(true)
    expect(matchRoute('/pulse/nope', '').notFound).toBe(true)
    expect(matchRoute('/advisers/new-york', '').notFound).toBe(true)
  })

  it('keeps an unknown CRD on the firm route so the page can say the firm is missing', () => {
    expect(matchRoute('/firm/2993', '')).toMatchObject({ firmCrd: 2993, notFound: false })
  })
})
