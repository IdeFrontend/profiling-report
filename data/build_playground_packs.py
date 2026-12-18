#!/usr/bin/env python3
"""Build deterministic complete compute/emulate playground fixture packs."""

import csv
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

DATA = Path(__file__).resolve().parent
ROOT = DATA.parent
sys.path.insert(0, str(DATA / "scripts"))

from pack_rep import collect_entries, encode_rep  # noqa: E402
from unpack_rep import decode_rep, validate_tree, write_tree  # noqa: E402

EMULATE_SOURCE = DATA / "gelu.npu-rep"
ROOFLINE_SOURCE = DATA / "simt_gather_1d_roofline.npu-rep"
BANK_SOURCE = DATA / "simd_bank_conflicts.npu-rep"
COMPUTE_SOURCE = DATA / "sample.lite.rep"

ROOFLINE_TABLES = (
    "RooflinePoints.csv",
    "RooflineComputePeaks.csv",
    "RooflineBandwidthPeaks.csv",
    "RooflineMetadata.csv",
)
COMPUTE_COPIED = (
    "MemoryHeatmapLayout.csv",
    "MemoryHeatmapCells.csv",
)
PIPE_HIST_COLUMNS = (
    ("CUBE", "AIC", "aic_cube_ratio"),
    ("FIXP", "AIC", "aic_fixpipe_ratio"),
    ("MTE1", "AIC", "aic_mte1_ratio"),
    ("MTE2", "AIC", "aic_mte2_ratio"),
    ("MTE3", "AIC", "aic_mte3_ratio"),
    ("SCALAR", "AIC", "aic_scalar_ratio"),
    ("SIMD", "AIV0", "aiv_vec_ratio"),
    ("SIMD", "AIV1", "aiv_vec_ratio"),
    ("MTE2", "AIV0", "aiv_mte2_ratio"),
    ("MTE2", "AIV1", "aiv_mte2_ratio"),
    ("MTE3", "AIV0", "aiv_mte3_ratio"),
    ("MTE3", "AIV1", "aiv_mte3_ratio"),
    ("SCALAR", "AIV0", "aiv_scalar_ratio"),
    ("SCALAR", "AIV1", "aiv_scalar_ratio"),
)


def unpack(rep_path, destination):
    header, entries = decode_rep(rep_path.read_bytes(), str(rep_path))
    validate_tree(entries, str(rep_path))
    destination.mkdir(parents=True)
    write_tree(entries, destination)


def pack(directory):
    return encode_rep(collect_entries(directory))


def csv_row_count(path):
    with path.open("r", encoding="utf-8", newline="") as handle:
        rows = [row for row in csv.reader(handle) if row]
    return max(0, len(rows) - 1)


def ensure_analysis_state(path):
    with path.open("r", encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle))
    kept = [
        row for row in rows if row["AnalysisName"] not in {"roofline", "speed_of_light"}
    ]
    kept.append({"AnalysisName": "roofline", "AnalysisPassed": "1"})
    kept.append({"AnalysisName": "speed_of_light", "AnalysisPassed": "1"})
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=["AnalysisName", "AnalysisPassed"],
            lineterminator="\n",
        )
        writer.writeheader()
        writer.writerows(kept)


def merge_manifest(emulate_dir, roofline_dir):
    manifest_path = emulate_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    source_manifest = json.loads(
        (roofline_dir / "manifest.json").read_text(encoding="utf-8")
    )
    objects = {obj["name"]: obj for obj in manifest["objects"]}
    objects["AnalysisState"]["row_count"] = csv_row_count(
        emulate_dir / "AnalysisState.csv"
    )
    for obj in source_manifest["objects"]:
        if obj["name"].startswith("Roofline"):
            objects[obj["name"]] = obj
    merged = sorted(objects.values(), key=lambda obj: obj["name"])
    manifest["objects"] = merged
    manifest["total_objects"] = len(merged)
    manifest["total_tables"] = sum(1 for obj in merged if obj["type"] == "table")
    manifest["total_views"] = sum(1 for obj in merged if obj["type"] == "view")
    manifest["total_rows"] = sum(obj.get("row_count", 0) for obj in merged)
    manifest_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )


def inject_trace(emulate_dir, bank_dir):
    trace_path = emulate_dir / "core_0_tracing_report_0.json"
    trace = json.loads(trace_path.read_text(encoding="utf-8"))
    bank_trace = json.loads(
        (bank_dir / "core_0_tracing_report_0.json").read_text(encoding="utf-8")
    )
    bank_args = {}
    for event in bank_trace["traceEvents"]:
        args = event.get("args")
        if event.get("ph") != "X" or not isinstance(args, dict):
            continue
        if "instr_id" in args and "conflict_count" in args:
            bank_args[args["instr_id"]] = {
                "conflict_count": args["conflict_count"],
                "conflict_instructions": args["conflict_instructions"],
            }

    matched = []
    for event in trace["traceEvents"]:
        args = event.get("args")
        if event.get("ph") != "X" or not isinstance(args, dict):
            continue
        payload = bank_args.get(args.get("instr_id"))
        if payload is None:
            continue
        args["conflict_count"] = payload["conflict_count"]
        args["conflict_instructions"] = list(payload["conflict_instructions"])
        args["event_id"] = f"simd-bank-conflict-{args['instr_id']}"
        matched.append((event["ts"], args["instr_id"], args))
    matched.sort(key=lambda item: (item[0], item[1]))
    if len(matched) != len(bank_args):
        raise RuntimeError(
            f"matched {len(matched)} bank-conflict events, expected {len(bank_args)}"
        )
    for index in range(len(matched) - 1):
        matched[index][2]["dependencies"] = [matched[index + 1][2]["event_id"]]
    trace_path.write_text(
        json.dumps(trace, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )


def build_emulate(work):
    emulate_dir = work / "emulate"
    roofline_dir = work / "roofline"
    bank_dir = work / "bank"
    unpack(EMULATE_SOURCE, emulate_dir)
    unpack(ROOFLINE_SOURCE, roofline_dir)
    unpack(BANK_SOURCE, bank_dir)

    ensure_analysis_state(emulate_dir / "AnalysisState.csv")
    for name in ROOFLINE_TABLES:
        shutil.copyfile(roofline_dir / name, emulate_dir / name)
    merge_manifest(emulate_dir, roofline_dir)
    inject_trace(emulate_dir, bank_dir)
    return emulate_dir


def write_pipe_histogram(op_dir):
    source_path = op_dir / "PipeUtilization.csv"
    with source_path.open("r", encoding="utf-8", newline="") as handle:
        rows = [row for row in csv.DictReader(handle) if any(row.values())]
    means = {}
    for _, _, column in PIPE_HIST_COLUMNS:
        if column not in means:
            means[column] = sum(float(row[column]) for row in rows) / len(rows)
    with (op_dir / "PipeUtilizationHist.csv").open(
        "w", encoding="utf-8", newline=""
    ) as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(["PipeName", "CoreName", "Utilization"])
        for pipe, core, column in PIPE_HIST_COLUMNS:
            writer.writerow([pipe, core, f"{means[column]:.6f}"])


def build_compute(work):
    sample_dir = work / "sample"
    source_dir = work / "compute-donor"
    unpack(COMPUTE_SOURCE, sample_dir)
    unpack(EMULATE_SOURCE, source_dir)
    for op_dir in sorted(path for path in sample_dir.iterdir() if path.is_dir()):
        for name in COMPUTE_COPIED:
            shutil.copyfile(source_dir / name, op_dir / name)
        write_pipe_histogram(op_dir)
    return sample_dir


def write_packs(outputs):
    staged = []
    backups = []
    replaced = []
    committed = False
    try:
        for target, payload in outputs:
            fd, temp_name = tempfile.mkstemp(
                dir=target.parent, prefix=f".{target.name}.", suffix=".tmp"
            )
            temp_path = Path(temp_name)
            staged.append((temp_path, target))
            try:
                with os.fdopen(fd, "wb") as output:
                    output.write(payload)
            except BaseException:
                try:
                    os.close(fd)
                except OSError:
                    pass
                raise
            os.chmod(temp_path, 0o644)
        for temp_path, target in staged:
            backup = None
            if target.exists() or target.is_symlink():
                fd, backup_name = tempfile.mkstemp(
                    dir=target.parent, prefix=f".{target.name}.", suffix=".bak"
                )
                os.close(fd)
                backup = Path(backup_name)
                try:
                    os.replace(target, backup)
                except BaseException:
                    backup.unlink(missing_ok=True)
                    raise
            backups.append((backup, target))
            os.replace(temp_path, target)
            replaced.append(target)
        committed = True
    finally:
        if not committed:
            for backup, target in reversed(backups):
                if backup is not None and backup.exists():
                    os.replace(backup, target)
                elif target in replaced and target.exists():
                    target.unlink()
        for backup, _ in backups:
            if backup is not None and backup.exists():
                backup.unlink()
        for temp_path, _ in staged:
            if temp_path.exists():
                temp_path.unlink()


def main():
    with tempfile.TemporaryDirectory(prefix="playground-packs-") as temp:
        work = Path(temp)
        emulate_dir = build_emulate(work)
        compute_dir = build_compute(work)
        outputs = [
            (DATA / "emulate.npu-rep", pack(emulate_dir)),
            (DATA / "compute.npu-rep", pack(compute_dir)),
        ]
    write_packs(outputs)
    print(f"[OK] wrote {DATA / 'emulate.npu-rep'}")
    print(f"[OK] wrote {DATA / 'compute.npu-rep'}")


if __name__ == "__main__":
    main()
