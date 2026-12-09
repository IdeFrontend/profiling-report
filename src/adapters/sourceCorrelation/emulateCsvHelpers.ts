/**
 * Shared CSV / payload helpers for emulate source-correlation readers.
 */
import { parseCsv } from '../parseCsv';

export function payloadByName(
  payloads: Record<string, Uint8Array>,
  names: readonly string[],
): Uint8Array | undefined {
  for (const name of names) {
    if (payloads[name]) return payloads[name];
  }
  const lower = Object.fromEntries(
    Object.entries(payloads).map(([k, v]) => [k.toLowerCase(), v]),
  );
  for (const name of names) {
    const hit = lower[name.toLowerCase()];
    if (hit) return hit;
  }
  return undefined;
}

export function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export function csvRows(
  payloads: Record<string, Uint8Array>,
  names: readonly string[],
  options?: { trim?: boolean },
): Record<string, string>[] {
  const bytes = payloadByName(payloads, names);
  if (!bytes || bytes.byteLength === 0) return [];
  return parseCsv(decodeUtf8(bytes), options).rows;
}

export function cell(row: Record<string, string>, ...keys: string[]): string {
  for (const key of keys) {
    const v = row[key];
    if (v != null && v !== '') return v.trim();
  }
  // Case-insensitive header fallback (producer exports vary).
  const lower = Object.fromEntries(
    Object.entries(row).map(([k, v]) => [k.toLowerCase(), v]),
  );
  for (const key of keys) {
    const v = lower[key.toLowerCase()];
    if (v != null && v !== '') return v.trim();
  }
  return '';
}
