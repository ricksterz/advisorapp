// Title, description, summary and related-firm links for a firm profile.
// Mirrors etl/firm_prerender.py and etl/firm_links.py so the served HTML and
// the hydrated page agree after React removes #prerender.

import { fmtCompactUsd, fmtCount } from './pulse.js'
import { firmSegment, SEGMENT_BY_ID } from './segments.js'
import { fmtMultiple } from './trajectory.js'

export const STATE_NAMES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia',
  FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana',
  ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada',
  NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon',
  PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
  TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia',
  WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
  PR: 'Puerto Rico', GU: 'Guam', VI: 'U.S. Virgin Islands', AS: 'American Samoa',
  MP: 'Northern Mariana Islands',
}

const FUND_TYPE_LABELS = {
  hedge: 'Hedge funds',
  private_equity: 'Private equity',
  venture: 'Venture capital',
  real_estate: 'Real estate',
  securitized: 'Securitized credit',
  liquidity: 'Liquidity funds',
  other: 'Other private funds',
  mixed: 'Several fund types',
}

const SIMILAR_LIMIT = 6
const SIMILAR_AUM_LIMIT = 6
const STATE_LIMIT = 8

export function nameOf(firm) {
  return firm.business_name || firm.legal_name || `CRD ${firm.crd}`
}

export function locationPhrase(firm) {
  const city = (firm.city || '').trim() || null
  if (city && firm.state) return `${city}, ${firm.state}`
  if (city) return city
  return firm.state || firm.country || null
}

export function firmTitle(firm, archived = false) {
  const name = nameOf(firm)
  const loc = locationPhrase(firm)
  const ident = loc ? `CRD ${firm.crd}, ${loc}` : `CRD ${firm.crd}`
  if (archived) return `${name} (${ident}): archival AUM & disclosures | Open Disclosure`
  return `${name} (${ident}): AUM, Fees & Disclosures | Open Disclosure`
}

function clip(text, limit = 155) {
  if (text.length <= limit) return text
  const cut = text.slice(0, limit - 1).replace(/\s+\S*$/, '').replace(/[.,;:]+$/, '')
  return `${cut || text.slice(0, limit - 1)}…`
}

function feeLabels(firm) {
  return [
    firm.fee_pct_of_aum && '% of AUM fees',
    firm.fee_performance_based && 'performance fees',
    firm.fee_commissions && 'commissions',
  ].filter(Boolean)
}

export function firmDescription(firm, archived = false) {
  const name = nameOf(firm)
  const loc = locationPhrase(firm)
  const bits = []
  if (firm.aum_total != null) bits.push(`${fmtCompactUsd(firm.aum_total)} AUM`)
  if (firm.employees_total != null) bits.push(`${fmtCount(firm.employees_total)} employees`)
  else if (firm.employees_advisory != null) bits.push(`${fmtCount(firm.employees_advisory)} advisers`)
  if (firm.disciplinary_flag_count != null) bits.push(`${firm.disciplinary_flag_count} Item 11 yes`)
  const fees = feeLabels(firm)
  if (fees.length && !archived) bits.push(fees.length === 1 ? fees[0] : 'multiple fee types')
  const fact = bits.length ? bits.join(', ') : 'Form ADV profile'
  const where = loc ? ` ${loc}.` : ''
  const text = archived
    ? `Archival: ${name} (CRD ${firm.crd}): ${fact}.${where}${firm.last_seen ? ` Last listed ${firm.last_seen}.` : ''}`
    : `${name} (CRD ${firm.crd}): ${fact}.${where} Fees and disclosures from Form ADV.`
  return clip(text)
}

function aumChangeClause(multiple) {
  // Match GrowthCard.jsx: fell / was unchanged / grew.
  const formatted = fmtMultiple(multiple)
  if (formatted === 'unchanged') return 'was unchanged'
  if (formatted.startsWith('−')) return `fell ${formatted.slice(1)}`
  return `grew ${formatted}`
}

function growthSentence(firm, growth) {
  const entry = growth?.entry
  if (!entry) return null
  const seg = firmSegment(firm)
  for (const period of [10, 5, 3]) {
    const multiple = entry[`a${period}`]
    if (multiple == null) continue
    let text = `Over the last ${period} years, regulatory AUM ${aumChangeClause(multiple)}`
    const rank = entry[`r${period}`]
    // Rank is present only when starting AUM cleared the cohort floor.
    // Leave the comparison out when AUM fell or the firm is unranked.
    if (multiple > 1 && rank != null && seg) {
      const capped = Math.max(1, Math.min(99, rank))
      text += capped >= 50 ? `, faster than ${capped}% of peers` : `, slower than ${100 - capped}% of peers`
    }
    return `${text}.`
  }
  return null
}

function clientClause(firm) {
  const mapping = [
    ['pct_clients_hnw_individuals', 'high-net-worth individuals'],
    ['pct_clients_individuals', 'individuals'],
    ['pct_clients_pooled_vehicles', 'pooled vehicles'],
    ['pct_clients_pension_plans', 'pension plans'],
    ['pct_clients_corporations', 'corporations'],
    ['pct_clients_other', 'other clients'],
  ]
  const reported = mapping
    .map(([key, label]) => [firm[key], label])
    .filter(([share]) => share)
    .sort((a, b) => b[0] - a[0])
    .slice(0, 2)
  if (!reported.length) return null
  const parts = reported.map(([share, label]) => `${Math.round(share)}% ${label}`)
  if (parts.length === 1) return `Reported clients are mainly ${parts[0]}.`
  return `Reported clients include ${parts[0]} and ${parts[1]}.`
}

function custodians(funds) {
  const names = []
  const seen = new Set()
  for (const fund of funds ?? []) {
    for (const provider of fund.providers ?? []) {
      if ((provider.role || '').toLowerCase() !== 'custodian') continue
      const name = (provider.name || '').trim()
      if (name && !seen.has(name)) {
        seen.add(name)
        names.push(name)
      }
    }
  }
  return names
}

export function firmSummary(firm, { archived = false, growth = null, funds = null, fundType = null } = {}) {
  const name = nameOf(firm)
  const loc = locationPhrase(firm)
  const seg = firmSegment(firm)
  const sentences = []

  if (archived) {
    let lead = `${name} (CRD ${firm.crd}) is not in the current SEC registered-adviser snapshot`
    if (loc) lead += `. The last-known filing placed the firm in ${loc}`
    sentences.push(`${lead}.`)
    if (firm.last_seen) sentences.push(`This page uses the last-known snapshot from ${firm.last_seen}.`)
  } else {
    const kind = seg ? `a ${SEGMENT_BY_ID[seg].label.toLowerCase()}` : 'an SEC-registered investment adviser'
    let lead = `${name} (CRD ${firm.crd}) is ${kind}`
    if (loc) lead += ` based in ${loc}`
    sentences.push(`${lead}.`)
  }

  if (firm.aum_total != null) {
    let aumText = `${archived ? 'Last-known r' : 'R'}egulatory AUM is ${fmtCompactUsd(firm.aum_total)}`
    if (firm.aum_total && firm.aum_discretionary != null) {
      const share = Math.round((firm.aum_discretionary / firm.aum_total) * 100)
      if (share === 100) aumText += ', all of it discretionary'
      else if (share === 0) aumText += ', none of it discretionary'
      else aumText += `, ${share}% discretionary`
    }
    sentences.push(`${aumText}.`)
  }

  const growthText = growthSentence(firm, growth)
  if (growthText) sentences.push(growthText)

  const staff = []
  if (firm.employees_total != null) staff.push(`${fmtCount(firm.employees_total)} employees`)
  if (firm.employees_advisory != null) staff.push(`${fmtCount(firm.employees_advisory)} advisory professionals`)
  if (firm.accounts_total != null) staff.push(`${fmtCount(firm.accounts_total)} accounts`)
  if (staff.length === 1) sentences.push(`The filing reports ${staff[0]}.`)
  else if (staff.length > 1) sentences.push(`The filing reports ${staff.slice(0, -1).join(', ')} and ${staff[staff.length - 1]}.`)

  const client = clientClause(firm)
  if (client) sentences.push(client)

  const fees = feeLabels(firm)
  if (fees.length === 1) sentences.push(`Compensation is reported as ${fees[0]}.`)
  else if (fees.length > 1) sentences.push(`Compensation is reported as ${fees.slice(0, -1).join(', ')} and ${fees[fees.length - 1]}.`)
  else if ([firm.fee_pct_of_aum, firm.fee_performance_based, firm.fee_commissions].some((v) => v === false)) {
    sentences.push('The filing does not report percentage-of-AUM, performance-based or commission compensation.')
  }

  if (funds?.length) {
    const n = funds.length
    let fundText = `Schedule D lists ${n} private fund${n === 1 ? '' : 's'}`
    const names = custodians(funds)
    if (names.length) {
      fundText += `, with ${names[0]}${names[1] ? ` and ${names[1]}` : ''} named as custodian`
      if (names.length > 2) fundText += ` among ${names.length} custodians`
    }
    sentences.push(`${fundText}.`)
  } else if (seg === 'private_funds' && FUND_TYPE_LABELS[fundType]) {
    sentences.push(`The firm's private-fund book is classified as ${FUND_TYPE_LABELS[fundType].toLowerCase()}.`)
  }

  if (firm.disciplinary_flag_count != null) {
    const n = firm.disciplinary_flag_count
    sentences.push(
      n === 0
        ? 'Form ADV Item 11 reports 0 yes answers.'
        : `Form ADV Item 11 reports ${n} yes answer${n === 1 ? '' : 's'}, which ${n === 1 ? 'counts' : 'count'} affirmative answers rather than events.`,
    )
  }

  return sentences.join(' ')
}

function segmentId(firm) {
  return firmSegment(firm) || 'unknown'
}

function nearest(sorted, crd, limit, exclude) {
  const index = sorted.findIndex((firm) => Number(firm.crd) === Number(crd))
  if (index < 0) return []
  const out = []
  let left = index - 1
  let right = index + 1
  const aum = sorted[index].aum_total ?? 0
  while (out.length < limit && (left >= 0 || right < sorted.length)) {
    const takeLeft = left >= 0
    const takeRight = right < sorted.length
    let pickLeft = takeLeft
    if (takeLeft && takeRight) {
      const leftGap = Math.abs((sorted[left].aum_total ?? 0) - aum)
      const rightGap = Math.abs((sorted[right].aum_total ?? 0) - aum)
      pickLeft = leftGap <= rightGap
    }
    const candidate = pickLeft ? sorted[left--] : sorted[right++]
    if (Number(candidate.crd) === Number(crd) || exclude.has(Number(candidate.crd))) continue
    out.push(candidate)
  }
  return out
}

function nearestToAum(sorted, aum, crd, limit, exclude) {
  if (aum == null) return []
  return sorted
    .filter((firm) => Number(firm.crd) !== Number(crd) && !exclude.has(Number(firm.crd)))
    .sort((a, b) => Math.abs((a.aum_total ?? 0) - aum) - Math.abs((b.aum_total ?? 0) - aum) || a.crd - b.crd)
    .slice(0, limit)
}

function byAum(firms) {
  return [...firms].sort((a, b) => (a.aum_total ?? 0) - (b.aum_total ?? 0) || a.crd - b.crd)
}

export function relatedFirms(firm, allFirms) {
  const active = allFirms ?? []
  const crd = Number(firm.crd)
  const exclude = new Set([crd])
  const inActive = active.some((item) => Number(item.crd) === crd)
  const sameSegment = byAum(active.filter((item) => segmentId(item) === segmentId(firm)))
  const withAum = byAum(active.filter((item) => item.aum_total != null))
  const sameLocation = byAum(
    active.filter((item) => (firm.state ? item.state === firm.state : firm.country && !item.state && item.country === firm.country)),
  )
  const sameCityPool = firm.city
    ? byAum(active.filter((item) => item.city === firm.city && item.state === firm.state))
    : []

  const similar = inActive
    ? nearest(sameSegment, crd, SIMILAR_LIMIT, exclude)
    : nearestToAum(sameSegment, firm.aum_total, crd, SIMILAR_LIMIT, exclude)
  similar.forEach((item) => exclude.add(Number(item.crd)))

  const similarAum = inActive
    ? nearest(withAum, crd, SIMILAR_AUM_LIMIT, exclude)
    : nearestToAum(withAum, firm.aum_total, crd, SIMILAR_AUM_LIMIT, exclude)
  similarAum.forEach((item) => exclude.add(Number(item.crd)))

  const sameCity = firm.city
    ? (inActive
      ? nearest(sameCityPool, crd, 6, exclude)
      : nearestToAum(sameCityPool, firm.aum_total, crd, 6, exclude))
    : []
  sameCity.forEach((item) => exclude.add(Number(item.crd)))

  let same = inActive
    ? nearest(sameLocation, crd, STATE_LIMIT, exclude)
    : nearestToAum(sameLocation, firm.aum_total, crd, STATE_LIMIT, exclude)
  if (!same.length && !inActive) {
    same = sameLocation.filter((item) => !exclude.has(Number(item.crd))).slice(0, STATE_LIMIT)
  }

  const slug = firm.state ? firm.state.toLowerCase() : firm.country ? 'other' : null
  const cityCount = sameCityPool.length
  const cityHubSlug = firm.city && cityCount >= 10
    ? `city/${`${firm.city}-${firm.state || 'xx'}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`
    : null
  const aum = firm.aum_total
  const bands = [
    ['under-250m', 'under $250M', 0, 2.5e8],
    ['250m-1b', '$250M–$1B', 2.5e8, 1e9],
    ['1b-5b', '$1B–$5B', 1e9, 5e9],
    ['5b-25b', '$5B–$25B', 5e9, 2.5e10],
    ['25b-plus', '$25B+', 2.5e10, Infinity],
  ]
  const band = aum == null ? null : bands.find(([, , low, high]) => aum >= low && aum < high)
  return {
    similar,
    similarAum,
    sameCity,
    sameLocation: same,
    hub: slug
      ? {
          slug,
          path: `advisers/${slug}`,
          label: firm.state ? `Advisers in ${STATE_NAMES[firm.state] || firm.state}` : 'Advisers outside the United States',
        }
      : null,
    cityHub: cityHubSlug
      ? { slug: cityHubSlug, path: `advisers/${cityHubSlug}`, label: `Advisers in ${firm.city}` }
      : null,
    aumHub: band
      ? { slug: `aum/${band[0]}`, path: `advisers/aum/${band[0]}`, label: `Advisers with ${band[1]} AUM` }
      : null,
  }
}

export function hubSlugForFirm(firm) {
  if (firm?.state) return firm.state.toLowerCase()
  if (firm?.country) return 'other'
  return null
}
