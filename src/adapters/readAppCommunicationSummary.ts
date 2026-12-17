/**
 * Application Communication Section → duration-bar overlay (DATA-67).
 *
 * `app_communication_summary.jsonl` (legacy `app_summary.jsonl`) feeds the
 * existing 整体耗时 bar: communication + overlap. Compute Duration is the
 * fusion-track envelope and is **not** the 计算 segment — that stays the
 * remainder of the displayed task duration so the three bar parts sum to the
 * card total. There is no 头开销 field here.
 */

export const APP_COMMUNICATION_SUMMARY_NAMES = [
  'app_communication_summary.jsonl',
  'app_summary.jsonl',
] as const;

export interface AppCommunicationDurations {
  /** `Communication Duration(us)` — overlay 通信. */
  communicationUs?: number;
  /** `Overlap Duration(us)` — overlay 通算重叠 (tooltip). */
  overlapUs?: number;
}

interface ParsedRow extends AppCommunicationDurations {
  category: string;
  computeUs?: number;
}

function normalizeFieldKey(key: string): string {
  return key
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[\s.-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

function field(obj: Record<string, unknown>, ...names: string[]): unknown {
  const want = new Set(names.map(normalizeFieldKey));
  for (const [key, value] of Object.entries(obj)) {
    if (want.has(normalizeFieldKey(key))) return value;
  }
  return undefined;
}

/** Number, including 0. `null` / `""` / `"NA"` / non-numeric stay absent. */
function durationUs(obj: Record<string, unknown>, ...names: string[]): number | undefined {
  const raw = field(obj, ...names);
  if (raw == null || raw === '') return undefined;
  if (typeof raw === 'string' && raw.trim().toUpperCase() === 'NA') return undefined;
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function parseLine(line: string): ParsedRow | undefined {
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const category = typeof obj.category === 'string' ? obj.category : '';
  if (category !== 'DeviceCommunicationSummary' && category !== 'AppCommunicationSummary') {
    return undefined;
  }
  return {
    category,
    communicationUs: durationUs(obj, 'Communication Duration(us)'),
    overlapUs: durationUs(obj, 'Overlap Duration(us)'),
    computeUs: durationUs(obj, 'Compute Duration(us)'),
  };
}

function hasSignal(row: ParsedRow): boolean {
  return (
    (row.communicationUs != null && row.communicationUs !== 0) ||
    (row.overlapUs != null && row.overlapUs !== 0) ||
    (row.computeUs != null && row.computeUs !== 0)
  );
}

/**
 * Reports have no Device Id. Prefer the All Devices row unless it is all-zero
 * while a Device row carries a collected duration; else the first Device row.
 */
function pickRow(rows: ParsedRow[]): ParsedRow | undefined {
  const app = rows.find((r) => r.category === 'AppCommunicationSummary');
  const devices = rows.filter((r) => r.category === 'DeviceCommunicationSummary');
  if (app && (hasSignal(app) || !devices.some(hasSignal))) return app;
  return devices.find(hasSignal) ?? devices[0] ?? app;
}

export function readAppCommunicationSummary(
  bytes?: Uint8Array,
): AppCommunicationDurations | undefined {
  if (!bytes?.byteLength) return undefined;
  const rows: ParsedRow[] = [];
  for (const line of new TextDecoder().decode(bytes).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const row = parseLine(trimmed);
    if (row) rows.push(row);
  }
  const picked = pickRow(rows);
  if (!picked) return undefined;
  if (picked.communicationUs == null && picked.overlapUs == null) return undefined;
  return {
    ...(picked.communicationUs != null ? { communicationUs: picked.communicationUs } : {}),
    ...(picked.overlapUs != null ? { overlapUs: picked.overlapUs } : {}),
  };
}
