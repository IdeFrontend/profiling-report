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
COMPUTE_SOURCE = DATA / "sample.lite.rep"
SOURCE_SCENARIO_SOURCE = DATA / "gather_2d.npu-rep"
SOURCE_FILE_SUFFIXES = {".asc", ".c", ".cc", ".cpp", ".h", ".hpp"}
SOURCE_CORRELATION_NAMES = {"objdump.txt", "symbolizer.json", "summary.db"}

# Full-chip v100 reference ceilings; KernelInfo supplies the measured kernel metadata.
V100_COMPUTE_PEAKS = (
    ("AIV", "fp16", 54000.0),
    ("AIV", "bf16", 27000.0),
    ("AIV", "fp32", 13500.0),
    ("AIC", "fp16_bf16", 432000.0),
    ("AIC", "tf32_hf32", 216000.0),
    ("AIC", "fp32", 26000.0),
    ("AIC", "int8_fp8", 864000.0),
)
V100_BANDWIDTH_PEAKS = (
    ("AIV", "SIMD-UB", 50353.92),
    ("AIV", "SIMT-UB", 12588.8),
    ("AIV", "SIMT-OUT", 1638.4),
    ("AIC", "CUBE-L0", 50353.92),
    ("AIC", "CUBE-OUT", 1638.4),
)
ROOFLINE_COLUMNS = {
    "RooflineBandwidthPeaks": [
        ("Unit", "TEXT"),
        ("MemoryLevel", "TEXT"),
        ("PeakGBs", "REAL"),
    ],
    "RooflineComputePeaks": [
        ("Unit", "TEXT"),
        ("DataType", "TEXT"),
        ("PeakGFlops", "REAL"),
    ],
    "RooflineMetadata": [
        ("AnalysisId", "INTEGER"),
        ("Architecture", "TEXT"),
        ("FrequencyGHz", "REAL"),
        ("ReferenceFrequencyGHz", "REAL"),
        ("ActiveCoreCount", "INTEGER"),
        ("MaxCoreCount", "INTEGER"),
        ("ActiveAicCount", "INTEGER"),
        ("ActiveAivCount", "INTEGER"),
    ],
    "RooflinePoints": [
        ("FunctionPC", "INTEGER"),
        ("FunctionSize", "INTEGER"),
        ("FunctionName", "TEXT"),
        ("ExecutionMode", "TEXT"),
        ("Unit", "TEXT"),
        ("MemoryLevel", "TEXT"),
        ("ExecutionCount", "INTEGER"),
        ("DurationTicks", "INTEGER"),
        ("FpOperations", "INTEGER"),
        ("IntegerOperations", "INTEGER"),
        ("TotalOperations", "INTEGER"),
        ("ProcessedBytes", "INTEGER"),
        ("ArithmeticIntensity", "REAL"),
        ("ThroughputGBs", "REAL"),
        ("PerformanceGFlops", "REAL"),
    ],
}
COMPUTE_COPIED = ("MemoryHeatmapLayout.csv",)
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


def read_csv_file(path):
    with path.open("r", encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def read_kernel_info(path):
    with path.open("r", encoding="utf-8", newline="") as handle:
        return {
            row["KernelInfoAttr"]: row["KernelInfoVal"]
            for row in csv.DictReader(handle)
        }


def write_roofline(emulate_dir):
    kernel = read_kernel_info(emulate_dir / "KernelInfo.csv")
    asm = read_csv_file(emulate_dir / "AsmMetrics.csv")
    accesses = read_csv_file(emulate_dir / "MemoryRWAccesses.csv")
    occupancy = read_csv_file(emulate_dir / "AiCoreOccupancy.csv")

    exec_time_ns = float(kernel["exec_time_ns"])
    seconds = exec_time_ns * 1e-9
    total_operations = sum(int(float(row["ExecutionCount"] or 0)) for row in asm)
    fp_operations = sum(
        int(float(row["ExecutionCount"] or 0))
        for row in asm
        if row["Pipe"] == "SIMD"
        and row["InstrName"]
        in {"RV_VMUL", "RV_VMULS", "RV_VADDS", "RV_VSUB", "RV_VEXP", "RV_VDIV"}
    )
    integer_operations = total_operations - fp_operations
    processed_bytes = len(accesses) * 4
    # MemoryRWAccesses stores 4-byte words; AsmMetrics reports executed instructions per PC.
    arithmetic_intensity = total_operations / processed_bytes
    throughput_gbs = processed_bytes / (1024**3) / seconds
    performance_gflops = total_operations / seconds / 1e9
    pcs = [int(row["PC"]) for row in asm]
    function_pc = min(pcs)
    function_size = max(pcs) + 4 - function_pc
    duration_ticks = int(float(kernel.get("exec_time_ticks") or 0))
    frequency_ghz = float(kernel["frequency_ghz"])
    active_cores = len({row["CoreId"] for row in occupancy})
    active_aic = len({row["CoreId"] for row in occupancy if row["CoreTypeId"] == "1"})
    active_aiv = len(
        {
            (row["CoreId"], row["CoreTypeId"])
            for row in occupancy
            if row["CoreTypeId"] in {"2", "3"}
        }
    )

    tables = {
        "RooflineBandwidthPeaks.csv": [
            ["Unit", "MemoryLevel", "PeakGBs"],
            *[list(row) for row in V100_BANDWIDTH_PEAKS],
        ],
        "RooflineComputePeaks.csv": [
            ["Unit", "DataType", "PeakGFlops"],
            *[list(row) for row in V100_COMPUTE_PEAKS],
        ],
        "RooflineMetadata.csv": [
            [
                "AnalysisId",
                "Architecture",
                "FrequencyGHz",
                "ReferenceFrequencyGHz",
                "ActiveCoreCount",
                "MaxCoreCount",
                "ActiveAicCount",
                "ActiveAivCount",
            ],
            [
                1,
                kernel["arch"],
                frequency_ghz,
                1.65,
                active_cores,
                32,
                active_aic,
                active_aiv,
            ],
        ],
        "RooflinePoints.csv": [
            [
                "FunctionPC",
                "FunctionSize",
                "FunctionName",
                "ExecutionMode",
                "Unit",
                "MemoryLevel",
                "ExecutionCount",
                "DurationTicks",
                "FpOperations",
                "IntegerOperations",
                "TotalOperations",
                "ProcessedBytes",
                "ArithmeticIntensity",
                "ThroughputGBs",
                "PerformanceGFlops",
            ],
            [
                function_pc,
                function_size,
                kernel["name"],
                "SIMD",
                "AIV",
                "SIMD-UB",
                1,
                duration_ticks,
                fp_operations,
                integer_operations,
                total_operations,
                processed_bytes,
                arithmetic_intensity,
                throughput_gbs,
                performance_gflops,
            ],
        ],
    }
    for name, rows in tables.items():
        with (emulate_dir / name).open("w", encoding="utf-8", newline="") as handle:
            csv.writer(handle, lineterminator="\n").writerows(rows)

    manifest_path = emulate_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    objects = {obj["name"]: obj for obj in manifest["objects"]}
    objects["AnalysisState"]["row_count"] = csv_row_count(
        emulate_dir / "AnalysisState.csv"
    )
    for name, rows in tables.items():
        table_name = name.removesuffix(".csv")
        objects[table_name] = {
            "name": table_name,
            "type": "table",
            "row_count": len(rows) - 1,
            "columns": [
                {"name": col, "type": kind}
                for col, kind in ROOFLINE_COLUMNS[table_name]
            ],
            "file": name,
        }
    merged = sorted(objects.values(), key=lambda obj: obj["name"])
    manifest["objects"] = merged
    manifest["total_objects"] = len(merged)
    manifest["total_tables"] = sum(1 for obj in merged if obj["type"] == "table")
    manifest["total_views"] = sum(1 for obj in merged if obj["type"] == "view")
    manifest["total_rows"] = sum(obj.get("row_count", 0) for obj in merged)
    manifest_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )


def build_emulate(work):
    emulate_dir = work / "emulate"
    unpack(EMULATE_SOURCE, emulate_dir)
    ensure_analysis_state(emulate_dir / "AnalysisState.csv")
    write_roofline(emulate_dir)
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


def write_scaled_heatmap_cells(source, destination, factor):
    with source.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        fieldnames = reader.fieldnames
        rows = list(reader)
    if not fieldnames:
        raise ValueError(f"{source} is missing a header")
    for row in rows:
        for column in ("ReadAddresses", "WriteAddresses"):
            value = int(float(row[column] or 0))
            row[column] = str(max(1, int(round(value * factor))) if value else 0)
    with destination.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def build_compute(work):
    sample_dir = work / "sample"
    source_dir = work / "compute-donor"
    unpack(COMPUTE_SOURCE, sample_dir)
    unpack(EMULATE_SOURCE, source_dir)
    heatmap_cells = source_dir / "MemoryHeatmapCells.csv"
    for op_dir in sorted(path for path in sample_dir.iterdir() if path.is_dir()):
        for name in COMPUTE_COPIED:
            shutil.copyfile(source_dir / name, op_dir / name)
        digits = "".join(ch for ch in op_dir.name if ch.isdigit())
        factor = int(digits) if digits else 1
        write_scaled_heatmap_cells(
            heatmap_cells, op_dir / "MemoryHeatmapCells.csv", factor
        )
        write_pipe_histogram(op_dir)
    return sample_dir


def strip_source_payloads(directory, correlation_names=frozenset()):
    for path in sorted(directory.rglob("*")):
        if not path.is_file():
            continue
        if path.suffix in SOURCE_FILE_SUFFIXES or path.name in correlation_names:
            path.unlink()


def build_source_missing_objdump(work):
    pack_dir = work / "source-missing-objdump"
    unpack(SOURCE_SCENARIO_SOURCE, pack_dir)
    strip_source_payloads(pack_dir)
    return pack_dir


def build_source_none(work):
    pack_dir = work / "source-none"
    unpack(SOURCE_SCENARIO_SOURCE, pack_dir)
    strip_source_payloads(pack_dir, SOURCE_CORRELATION_NAMES)
    return pack_dir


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
        missing_objdump_dir = build_source_missing_objdump(work)
        source_none_dir = build_source_none(work)
        outputs = [
            (DATA / "emulate.npu-rep", pack(emulate_dir)),
            (DATA / "compute.npu-rep", pack(compute_dir)),
            (
                DATA / "source-missing-objdump.npu-rep",
                pack(missing_objdump_dir),
            ),
            (DATA / "source-none.npu-rep", pack(source_none_dir)),
        ]
    write_packs(outputs)
    print(f"[OK] wrote {DATA / 'emulate.npu-rep'}")
    print(f"[OK] wrote {DATA / 'compute.npu-rep'}")
    print(f"[OK] wrote {DATA / 'source-missing-objdump.npu-rep'}")
    print(f"[OK] wrote {DATA / 'source-none.npu-rep'}")


if __name__ == "__main__":
    main()
