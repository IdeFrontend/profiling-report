#!/usr/bin/env node
// Deterministic Sculta-Pipe generator for the gelu.npu-rep memory heatmap.
// Reads the packed MemoryHeatmapLayout/Cells/CoreTypes CSVs and reproduces the
// extraction in src/adapters/emulateMemoryHeatmap.ts: join keys are
// memoryType|coreTypeId|coreId, traffic is ReadAddresses + WriteAddresses summed
// per cell, intensity is traffic / viewMax (in-grid max only).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const inputPath = join(repoRoot, 'data', 'gelu.npu-rep');
const outputPath = join(here, 'heatmap.sculta');

const HEADER_SIZE = 36;
const ENTRY_SIZE = 160;

function unpackNpuRep(buf) {
  if (buf.subarray(0, 8).toString('utf8') !== 'npu-rep\0') {
    throw new Error('not an npu-rep file');
  }
  const version = buf.readUInt32LE(8);
  if (version !== 0x00010000) throw new Error(`unsupported npu-rep version 0x${version.toString(16)}`);
  const count = buf.readUInt32LE(16);
  const entries = new Map();
  for (let i = 0; i < count; i += 1) {
    const base = HEADER_SIZE + i * ENTRY_SIZE;
    if (buf.subarray(base, base + 8).toString('utf8') !== 'npu-rep\0') {
      throw new Error(`bad entry magic at index ${i}`);
    }
    const rawName = buf.subarray(base + 8, base + 136);
    const nul = rawName.indexOf(0);
    const name = rawName.subarray(0, nul >= 0 ? nul : rawName.length).toString('utf8');
    const length = Number(buf.readBigUInt64LE(base + 144));
    const offset = Number(buf.readBigUInt64LE(base + 152));
    if (offset + length > buf.length) throw new Error(`entry ${name} exceeds file size`);
    entries.set(name, buf.subarray(offset, offset + length).toString('utf8'));
  }
  return entries;
}

function splitCsvLine(line) {
  if (!line.includes('"')) return line.split(',');
  const fields = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"' && field === '') {
      inQuotes = true;
    } else if (c === ',') {
      fields.push(field);
      field = '';
    } else {
      field += c;
    }
  }
  fields.push(field);
  return fields;
}

function parseCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };
  const headers = splitCsvLine(lines[0]).map((h) => h.trim());
  const rows = lines.slice(1).map((line) => {
    const cols = splitCsvLine(line);
    const row = {};
    headers.forEach((h, i) => { row[h] = (cols[i] ?? '').trim(); });
    return row;
  });
  return { headers, rows };
}

function textFor(entries, file) {
  if (entries.has(file)) return entries.get(file);
  const key = [...entries.keys()].find((k) => k.toLowerCase() === file.toLowerCase());
  return key ? entries.get(key) : undefined;
}

function nonNegInt(raw) {
  if (raw == null) return undefined;
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
}

function viewKey(memoryType, coreTypeId, coreId) {
  return `${memoryType}|${coreTypeId}|${coreId}`;
}

function extractHeatmap(entries) {
  const layoutText = textFor(entries, 'MemoryHeatmapLayout.csv');
  const cellsText = textFor(entries, 'MemoryHeatmapCells.csv');
  const coreTypesText = textFor(entries, 'CoreTypes.csv');
  if (!layoutText?.trim() || !cellsText?.trim()) throw new Error('missing MemoryHeatmap Layout/Cells CSV');

  const coreNames = new Map();
  if (coreTypesText?.trim()) {
    for (const row of parseCsv(coreTypesText).rows) {
      const id = nonNegInt(row.CoreTypeId);
      const name = (row.CoreTypeName ?? '').trim();
      if (id != null && name) coreNames.set(id, name);
    }
  }

  const nameToId = { L0A: 'l0a', L0B: 'l0b', L0C: 'l0c', L1: 'l1', UB: 'ub' };
  const instances = [];
  for (const row of parseCsv(layoutText).rows) {
    const memoryName = (row.MemoryName ?? '').trim();
    const id = nameToId[memoryName] ?? nameToId[memoryName.toUpperCase()];
    if (!id) continue;
    const columns = nonNegInt(row.Width);
    const rows = nonNegInt(row.Height);
    const cellSize = nonNegInt(row.CellSize);
    const coreId = nonNegInt(row.CoreId) ?? 0;
    const coreTypeId = nonNegInt(row.CoreTypeId);
    const memoryType = nonNegInt(row.MemoryType);
    if (columns == null || rows == null || columns === 0 || rows === 0) continue;
    if (cellSize == null || coreTypeId == null || memoryType == null) continue;
    instances.push({ id, memoryName, coreId, coreTypeId, memoryType, columns, rows, cellSize });
  }
  if (instances.length === 0) throw new Error('no drawable layout rows');

  const traffic = new Map();
  for (const row of parseCsv(cellsText).rows) {
    const memoryType = nonNegInt(row.MemoryType);
    const coreTypeId = nonNegInt(row.CoreTypeId);
    const coreId = nonNegInt(row.CoreId) ?? 0;
    if (memoryType == null || coreTypeId == null) continue;
    const key = viewKey(memoryType, coreTypeId, coreId);
    const cellRow = nonNegInt(row.CellRow);
    const cellCol = nonNegInt(row.CellCol);
    if (cellRow == null || cellCol == null) continue;
    const value = (nonNegInt(row.ReadAddresses) ?? 0) + (nonNegInt(row.WriteAddresses) ?? 0);
    if (value <= 0) continue;
    const cellKey = `${key}|${cellRow}|${cellCol}`;
    traffic.set(cellKey, (traffic.get(cellKey) ?? 0) + value);
  }

  const trafficMaxByView = new Map();
  for (const inst of instances) {
    const key = viewKey(inst.memoryType, inst.coreTypeId, inst.coreId);
    let max = 0;
    for (let row = 0; row < inst.rows; row += 1) {
      for (let col = 0; col < inst.columns; col += 1) {
        max = Math.max(max, traffic.get(`${key}|${row}|${col}`) ?? 0);
      }
    }
    trafficMaxByView.set(key, max);
  }

  const views = instances.map((inst) => {
    const key = viewKey(inst.memoryType, inst.coreTypeId, inst.coreId);
    const viewMax = trafficMaxByView.get(key) ?? 0;
    const label = inst.id === 'ub' ? `UB ${coreNames.get(inst.coreTypeId) ?? `CORE${inst.coreId}`}` : inst.memoryName;
    const cells = [];
    for (let index = 0; index < inst.columns * inst.rows; index += 1) {
      const cellRow = Math.floor(index / inst.columns);
      const cellCol = index % inst.columns;
      const accessCount = traffic.get(`${key}|${cellRow}|${cellCol}`) ?? 0;
      const intensity = viewMax > 0 ? accessCount / viewMax : 0;
      cells.push({ row: cellRow, col: cellCol, accessCount, intensity });
    }
    return {
      id: inst.id,
      coreId: inst.coreId,
      coreTypeId: inst.coreTypeId,
      label,
      columns: inst.columns,
      rows: inst.rows,
      viewMax,
      cells,
    };
  });

  const order = ['L0A', 'L0B', 'L0C', 'L1', 'UB AIV0', 'UB AIV1'];
  views.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
  if (views.length !== 6 || views.some((v) => v.columns !== 32 || v.rows !== 64)) {
    throw new Error(`expected 6 views of 32x64, got ${views.map((v) => `${v.label}:${v.columns}x${v.rows}`).join(', ')}`);
  }
  return views;
}

const PITCH = 1;
const COLUMN_WIDTH = 0.82;
const BASE_THICKNESS = 0.6;
const MAX_HEIGHT = 6.0;
const LAYER_SPACING = 9.0;
const LABEL_HEIGHT = 2.2;
const LABEL_DEPTH = 0.2;
const BOARD_X = 32 * PITCH + 2;
const BOARD_Y = 64 * PITCH + 2;
const BOARD_COLORS = {
  'L0A': [0.24, 0.32, 0.44],
  'L0B': [0.24, 0.40, 0.36],
  'L0C': [0.42, 0.32, 0.24],
  'L1': [0.36, 0.28, 0.46],
  'UB AIV0': [0.22, 0.38, 0.48],
  'UB AIV1': [0.46, 0.28, 0.38],
};
const BINS = [
  { name: 'low', max: 0.25, color: [0.20, 0.45, 0.90] },
  { name: 'mid', max: 0.5, color: [0.16, 0.72, 0.55] },
  { name: 'high', max: 0.75, color: [0.95, 0.80, 0.20] },
  { name: 'peak', max: Infinity, color: [0.90, 0.20, 0.16] },
];

function binOf(intensity) {
  return BINS.findIndex((b) => intensity > 0 && intensity <= b.max);
}

function fmt(n, digits = 4) {
  const rounded = Number(n.toFixed(digits));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function vec3(v, digits = 3) {
  return `(${v.map((x) => fmt(x, digits)).join(', ')})`;
}

function slug(label) {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

function generateScript(views) {
  const lines = [];
  lines.push('# Generated by prototypes/sculta-heatmap/generate.mjs from data/gelu.npu-rep.');
  lines.push('# Extraction matches src/adapters/emulateMemoryHeatmap.ts (Layout+Cells).');
  lines.push('# Row 0..63 maps to Y, column 0..31 maps to X; empty cells have no column.');
  lines.push('units("mm")');
  lines.push('');
  for (const bin of BINS) {
    lines.push(`_col_${bin.name} = box(${COLUMN_WIDTH}, ${COLUMN_WIDTH}, 1, z0=0) | mat("activity_${bin.name}", color=${vec3(bin.color)}, roughness=0.55)`);
  }
  lines.push('');

  views.forEach((view, layerIndex) => {
    const id = slug(view.label);
    const zBase = layerIndex * LAYER_SPACING;
    const boardColor = BOARD_COLORS[view.label] ?? [0.3, 0.3, 0.3];
    const zColumn = zBase + BASE_THICKNESS;
    lines.push(`# Layer ${layerIndex + 1}: ${view.label}, ${view.columns}x${view.rows} cells, viewMax=${view.viewMax}.`);
    lines.push(`${id}_board = box(${BOARD_X}, ${BOARD_Y}, ${BASE_THICKNESS}, z0=${fmt(zBase)}) | mat("board_${id}", color=${vec3(boardColor)}, roughness=0.8)`);
    lines.push(`${id}_label = text3d("${view.label}", height=${LABEL_HEIGHT}, depth=${LABEL_DEPTH}) | mat("label", color=(0.95, 0.95, 0.95), roughness=0.5) | move(0, ${fmt(-(BOARD_Y / 2 + 3.2))}, ${fmt(zBase + 0.05)})`);

    const grouped = BINS.map(() => []);
    for (const cell of view.cells) {
      if (cell.accessCount <= 0) continue;
      const bin = binOf(cell.intensity);
      if (bin < 0) throw new Error(`cell intensity ${cell.intensity} has no bin`);
      const x = cell.col - (view.columns - 1) / 2;
      const y = cell.row - (view.rows - 1) / 2;
      const height = (cell.accessCount / view.viewMax) * MAX_HEIGHT;
      grouped[bin].push({ x, y, height });
    }
    grouped.forEach((cells, binIndex) => {
      if (cells.length === 0) return;
      const bin = BINS[binIndex];
      const positions = cells.map((c) => vec3([c.x, c.y, zColumn], 2));
      const scales = cells.map((c) => `(1, 1, ${fmt(c.height, 4)})`);
      lines.push(
        `inst(_col_${bin.name}, at=[${positions.join(', ')}], scale=[${scales.join(', ')}], group="${id}/columns", name="${id}_col_${bin.name}")`,
      );
    });
    lines.push('');
  });

  return lines.join('\n');
}

const entries = unpackNpuRep(readFileSync(inputPath));
const views = extractHeatmap(entries);
const script = generateScript(views);
writeFileSync(outputPath, script, 'utf8');

const summary = views.map((view) => {
  const nonzero = view.cells.filter((c) => c.accessCount > 0).length;
  const bins = BINS.map((_, i) => view.cells.filter((c) => c.accessCount > 0 && binOf(c.intensity) === i).length);
  return `${view.label}: ${view.columns}x${view.rows}, nonzero=${nonzero}, viewMax=${view.viewMax}, bins=${bins.join('/')}`;
});
console.log(`Wrote ${outputPath} (${Buffer.byteLength(script)} bytes)`);
for (const line of summary) console.log(line);
