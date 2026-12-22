import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const PACK_REP = resolve(ROOT, 'data/scripts/pack_rep.py');

const BUILD_AND_CHECK_SCRIPT = `
import csv
import hashlib
import importlib.util
import json
import sys
import tempfile
from pathlib import Path

root = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location(
    "build_playground_packs", root / "data/build_playground_packs.py"
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

def build():
    with tempfile.TemporaryDirectory(prefix="packs-test-") as temp:
        work = Path(temp)
        emulate_dir = module.build_emulate(work)
        compute_dir = module.build_compute(work)
        missing_objdump_dir = module.build_source_missing_objdump(work)
        source_none_dir = module.build_source_none(work)
        mismatches = []
        for op_dir in sorted(path for path in compute_dir.iterdir() if path.is_dir()):
            with (op_dir / "PipeUtilization.csv").open(newline="", encoding="utf-8") as handle:
                rows = [row for row in csv.DictReader(handle) if any(row.values())]
            means = {}
            for _, _, column in module.PIPE_HIST_COLUMNS:
                if column not in means:
                    means[column] = sum(float(row[column]) for row in rows) / len(rows)
            expected = [
                (pipe, core, f"{means[column]:.6f}")
                for pipe, core, column in module.PIPE_HIST_COLUMNS
            ]
            with (op_dir / "PipeUtilizationHist.csv").open(newline="", encoding="utf-8") as handle:
                actual = [
                    (row["PipeName"], row["CoreName"], row["Utilization"])
                    for row in csv.DictReader(handle)
                ]
            if actual != expected:
                mismatches.append(op_dir.name)
        with (emulate_dir / "RooflinePoints.csv").open(newline="", encoding="utf-8") as handle:
            point = next(csv.DictReader(handle))
        with (emulate_dir / "RooflineMetadata.csv").open(newline="", encoding="utf-8") as handle:
            metadata = next(csv.DictReader(handle))
        return {
            "emulate": hashlib.sha256(module.pack(emulate_dir)).hexdigest(),
            "compute": hashlib.sha256(module.pack(compute_dir)).hexdigest(),
            "sourceMissingObjdump": hashlib.sha256(module.pack(missing_objdump_dir)).hexdigest(),
            "sourceNone": hashlib.sha256(module.pack(source_none_dir)).hexdigest(),
            "histogramMismatches": mismatches,
            "roofline": {
                "name": point["FunctionName"],
                "pc": int(point["FunctionPC"]),
                "mode": point["ExecutionMode"],
                "unit": point["Unit"],
                "activeCore": int(metadata["ActiveCoreCount"]),
                "activeAic": int(metadata["ActiveAicCount"]),
                "activeAiv": int(metadata["ActiveAivCount"]),
            },
        }

first = build()
second = build()
committed = {
    "emulate": hashlib.sha256((root / "data/emulate.npu-rep").read_bytes()).hexdigest(),
    "compute": hashlib.sha256((root / "data/compute.npu-rep").read_bytes()).hexdigest(),
    "sourceMissingObjdump": hashlib.sha256(
        (root / "data/source-missing-objdump.npu-rep").read_bytes()
    ).hexdigest(),
    "sourceNone": hashlib.sha256((root / "data/source-none.npu-rep").read_bytes()).hexdigest(),
}
print(json.dumps({"first": first, "second": second, "committed": committed}))
`;

function runConcurrentPack(source: string, destination: string): Promise<{
  code: number | null;
  stderr: string;
}> {
  return new Promise((resolveResult, reject) => {
    const child = spawn('python3', [PACK_REP, source, destination]);
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => resolveResult({ code, stderr }));
  });
}

describe('playground pack builders', () => {
  it('rebuilds deterministic bytes matching committed packs and per-operator histograms', () => {
    const output = execFileSync('python3', ['-c', BUILD_AND_CHECK_SCRIPT, ROOT], {
      encoding: 'utf8',
    });
    const result = JSON.parse(output) as {
      first: {
        emulate: string;
        compute: string;
        sourceMissingObjdump: string;
        sourceNone: string;
        histogramMismatches: string[];
        roofline: Record<string, string | number>;
      };
      second: {
        emulate: string;
        compute: string;
        sourceMissingObjdump: string;
        sourceNone: string;
        histogramMismatches: string[];
        roofline: Record<string, string | number>;
      };
      committed: {
        emulate: string;
        compute: string;
        sourceMissingObjdump: string;
        sourceNone: string;
      };
    };
    expect(result.first).toEqual(result.second);
    expect(result.first.histogramMismatches).toEqual([]);
    expect(result.first).toEqual({
      emulate: result.committed.emulate,
      compute: result.committed.compute,
      sourceMissingObjdump: result.committed.sourceMissingObjdump,
      sourceNone: result.committed.sourceNone,
      histogramMismatches: [],
      roofline: {
        name: 'gelu_kernel',
        pc: 0,
        mode: 'SIMD',
        unit: 'AIV',
        activeCore: 1,
        activeAic: 1,
        activeAiv: 2,
      },
    });
  }, 60_000);
});

describe('pack_rep atomic publication', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function fixture() {
    const root = mkdtempSync(join(tmpdir(), 'pack-rep-test-'));
    dirs.push(root);
    const source = join(root, 'collection');
    mkdirSync(source);
    writeFileSync(join(source, 'OpBasicInfo.csv'), 'a,b\n1,2\n');
    return { root, source };
  }

  it('rejects overwrite, leaves bytes unchanged, and cleans temp files', () => {
    const { root, source } = fixture();
    const destination = join(root, 'out.npu-rep');
    execFileSync('python3', [PACK_REP, source, destination]);
    const before = readFileSync(destination);

    const second = spawn('python3', [PACK_REP, source, destination]);
    let stderr = '';
    second.stderr.setEncoding('utf8');
    second.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    return new Promise<void>((resolveResult, reject) => {
      second.on('error', reject);
      second.on('close', (code) => {
        try {
          expect(code).toBe(1);
          expect(stderr).toContain('output REP already exists');
          expect(readFileSync(destination)).toEqual(before);
          expect(readdirSync(root).filter((name) => name.endsWith('.tmp'))).toEqual([]);
          resolveResult();
        } catch (error) {
          reject(error);
        }
      });
    });
  });

  it('publishes once under concurrent writers and leaves one winner', async () => {
    const { root, source } = fixture();
    const expected = join(root, 'expected.npu-rep');
    const destination = join(root, 'race.npu-rep');
    execFileSync('python3', [PACK_REP, source, expected]);
    const expectedBytes = readFileSync(expected);

    const results = await Promise.all([
      runConcurrentPack(source, destination),
      runConcurrentPack(source, destination),
    ]);
    expect(results.map((result) => result.code).sort()).toEqual([0, 1]);
    const loser = results.find((result) => result.code === 1)!;
    expect(loser.stderr).toContain('output REP already exists');
    expect(readFileSync(destination)).toEqual(expectedBytes);
    expect(readdirSync(root).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });
});
