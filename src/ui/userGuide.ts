import { resolveLocale } from '../i18n';

/** Default Chinese end-user guide URL. */
export const DEFAULT_USER_GUIDE_URL =
  'https://gitcode.com/cann/asc-vscode/blob/master/profiling-report.md' as const;

/** Default English end-user guide URL. */
export const DEFAULT_USER_GUIDE_URL_EN =
  'https://gitcode.com/cann/asc-vscode/blob/master/profiling-report.en.md' as const;

/** Locale-aware default guide URL. Hosts may still override `userGuideUrl`. */
export function defaultUserGuideUrl(locale?: string): string {
  return resolveLocale(locale) === 'en' ? DEFAULT_USER_GUIDE_URL_EN : DEFAULT_USER_GUIDE_URL;
}

/** Accept only non-empty http(s) URLs for externally opened links. */
export function safeExternalHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (raw === '') return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? raw : null;
  } catch {
    return null;
  }
}
