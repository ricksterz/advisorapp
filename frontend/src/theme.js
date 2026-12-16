// Theme preference. Storage can throw (blocked cookies, locked-down
// browsers); the page still renders, on the default dark theme.

export function readTheme(storage) {
  try {
    const store = storage ?? globalThis.localStorage
    return store?.getItem('theme') || 'dark'
  } catch {
    return 'dark'
  }
}

export function writeTheme(theme, storage) {
  try {
    const store = storage ?? globalThis.localStorage
    store?.setItem('theme', theme)
  } catch {
    // In-memory theme still applies for this visit.
  }
}
