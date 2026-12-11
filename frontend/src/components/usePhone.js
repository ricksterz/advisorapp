import { useEffect, useState } from 'react'

// The phone breakpoint the stylesheet uses (index.css: max-width 640px).
export const PHONE_QUERY = '(max-width: 640px)'

/** Whether the viewport is phone-sized right now. False where matchMedia is missing. */
export function isPhone() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(PHONE_QUERY).matches
    : false
}

/** isPhone(), kept current as the window resizes or the device rotates. */
export function usePhone() {
  const [phone, setPhone] = useState(isPhone)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const mq = window.matchMedia(PHONE_QUERY)
    const onChange = () => setPhone(mq.matches)
    onChange()
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])
  return phone
}
