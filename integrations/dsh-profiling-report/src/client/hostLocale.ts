/** Locale service surface exposed by the DSH host and legacy mocks. */
export interface HostLocaleSource {
  /** DSH 0.2.2 LocaleRuntime snapshot accessor (`{ active, ... }`). */
  getLocale?: () => unknown
  /** LocaleFace snapshot accessor used by slot renderers. */
  getSnapshot?: () => unknown
  subscribe?: (listener: () => void) => () => void
  /** Legacy active-locale field or getter. */
  locale?: string | (() => string)
}

function readLocaleValue(value: unknown): string | undefined {
  if (typeof value === 'function') return readLocaleValue(value())
  if (typeof value === 'string') return value.trim() || undefined
  if (value && typeof value === 'object' && 'active' in value) {
    return readLocaleValue((value as { active?: unknown }).active)
  }
  return undefined
}

export function hostLocaleOf(locale: HostLocaleSource | undefined): string | undefined {
  if (!locale) return undefined
  const current = typeof locale.getLocale === 'function'
    ? readLocaleValue(locale.getLocale())
    : undefined
  if (current) return current
  const snapshot = typeof locale.getSnapshot === 'function'
    ? readLocaleValue(locale.getSnapshot())
    : undefined
  if (snapshot) return snapshot
  return readLocaleValue(locale.locale)
}

export function subscribeHostLocale(
  locale: HostLocaleSource | undefined,
  onChange: (locale: string | undefined) => void,
): () => void {
  onChange(hostLocaleOf(locale))
  if (!locale || typeof locale.subscribe !== 'function') return () => {}
  return locale.subscribe(() => onChange(hostLocaleOf(locale)))
}
