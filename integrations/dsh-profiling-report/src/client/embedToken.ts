/**
 * Lazily mint the iframe embed token.
 *
 * `useRef(mintRequestId())` evaluates the mint on every render and throws the
 * result away. Pass a ref with no value yet so the token is created on the
 * first render and reused afterwards.
 */
export function ensureEmbedToken(
  ref: { current: string | undefined },
  mint: () => string,
): string {
  const existing = ref.current
  if (existing !== undefined) return existing
  const minted = mint()
  ref.current = minted
  return minted
}
