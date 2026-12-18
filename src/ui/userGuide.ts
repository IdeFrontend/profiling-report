/** Default end-user guide URL. Chinese-only; English hosts should pass
 *  `userGuideUrl` until a locale-aware page exists. */
export const DEFAULT_USER_GUIDE_URL =
  'https://gitcode.com/opdevtools/plugin_release/blob/main/README.md#profiling-report-用户指南' as const;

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
