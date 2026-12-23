import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyIfChanged } from '../../scripts/sync-demo-fixtures.mjs';

describe('copyIfChanged', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('recopies when size matches but bytes differ, even if dest mtime is newer', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sync-demo-'));
    dirs.push(dir);
    const from = join(dir, 'from.bin');
    const to = join(dir, 'to.bin');
    writeFileSync(from, Buffer.from([1, 1, 1, 1]));
    writeFileSync(to, Buffer.from([2, 2, 2, 2]));
    const older = new Date('2020-01-01T00:00:00Z');
    const newer = new Date('2024-01-01T00:00:00Z');
    utimesSync(from, older, older);
    utimesSync(to, newer, newer);

    expect(copyIfChanged(from, to)).toBe(true);
    expect(readFileSync(to)).toEqual(Buffer.from([1, 1, 1, 1]));
    expect(copyIfChanged(from, to)).toBe(false);
  });
});
