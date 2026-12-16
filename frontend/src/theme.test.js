import { describe, expect, it } from 'vitest'

import { readTheme, writeTheme } from './theme.js'

const blocked = {
  getItem() {
    throw new DOMException('storage blocked', 'SecurityError')
  },
  setItem() {
    throw new DOMException('storage blocked', 'SecurityError')
  },
}

describe('theme storage', () => {
  it('falls back to dark when storage throws', () => {
    expect(readTheme(blocked)).toBe('dark')
    expect(() => writeTheme('light', blocked)).not.toThrow()
  })

  it('reads and writes a saved theme', () => {
    const store = new Map()
    const storage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
    }
    expect(readTheme(storage)).toBe('dark')
    writeTheme('light', storage)
    expect(readTheme(storage)).toBe('light')
  })
})
