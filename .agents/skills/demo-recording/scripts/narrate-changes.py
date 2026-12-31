#!/usr/bin/env python3
"""Add per-scene narration to a single-screen changes WebM.

Supports zh (default) and en narration locales. The default voice is
zh-CN-XiaoxiaoNeural for zh and en-US-AriaNeural for en; an explicit --voice wins.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

SAMPLE_RATE = 48000
MAX_TEMPO = 1.8
SCENE_LEAD = 0.3
TAIL_GUARD = 0.15


def decode_pcm(ffmpeg, path):
    raw = subprocess.run(
        [ffmpeg, "-v", "error", "-i", str(path), "-f", "s16le", "-ac", "1", "-ar", str(SAMPLE_RATE), "-"],
        check=True,
        capture_output=True,
    ).stdout
    return len(raw) / 2 / SAMPLE_RATE


def probe_duration(ffmpeg, path):
    out = subprocess.run(
        [ffmpeg, "-hide_banner", "-v", "error", "-i", str(path), "-map", "0:v:0",
         "-c", "copy", "-f", "null", "-progress", "pipe:1", "-"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    times = [int(line.split("=")[1]) for line in out.splitlines()
             if line.startswith("out_time_us=") and line.split("=")[1].isdigit()]
    if not times:
        raise RuntimeError(f"no video duration for {path}")
    return max(times) / 1_000_000


def load_scenes(manifest, video_duration):
    output = manifest.get("output") if isinstance(manifest.get("output"), dict) else {}
    raw_scenes = manifest.get("scenes") if isinstance(manifest.get("scenes"), list) else output.get("scenes")
    if not raw_scenes:
        raise ValueError("manifest has no output.scenes or scenes list")
    texts = []
    starts = []
    for item in raw_scenes:
        if isinstance(item, dict):
            text = item.get("narration") or item.get("text") or item.get("caption") or ""
            texts.append(str(text).strip())
            if "start" in item:
                starts.append(float(item["start"]))
            elif "time" in item:
                starts.append(float(item["time"]))
        else:
            texts.append(str(item).strip())
    if isinstance(output.get("narration"), list) and len(output["narration"]) == len(texts):
        texts = [str(text).strip() for text in output["narration"]]
    if len(starts) != len(texts):
        starts = None
    if not starts:
        candidate = (
            output.get("sceneStarts")
            or manifest.get("sceneStarts")
            or (manifest.get("after") or {}).get("sceneStarts")
            or (manifest.get("before") or {}).get("sceneStarts")
        )
        if candidate:
            starts = [float(value) for value in candidate]
    if not starts or len(starts) != len(texts):
        raise ValueError(f"scene timing count {len(starts or [])} does not match scene text count {len(texts)}")
    if any(not text for text in texts):
        raise ValueError("every scene needs non-empty narration text")
    for i in range(len(starts) - 1):
        if starts[i + 1] <= starts[i]:
            raise ValueError(f"scene starts must increase: {starts}")
    if starts[0] < 0 or starts[-1] >= video_duration:
        raise ValueError(f"scene starts exceed video duration {video_duration:.3f}s: {starts}")
    return texts, starts


def main():
    default_out = os.environ.get("DEMO_OUT_DIR") or str(
        Path(tempfile.gettempdir()) / "profiling-report-demo"
    )
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", default=default_out)
    parser.add_argument("--checks", help="changes-checks.json path (default: <out-dir>/changes-checks.json)")
    parser.add_argument("--video", help="input WebM path (default: <checks-dir>/demo-changes.webm)")
    parser.add_argument("--output", help="output WebM path (default: same as --video)")
    parser.add_argument("--timing", help="timing JSON path (default: <checks-dir>/changes-audio-timing.json)")
    parser.add_argument("--edge-tts", default=os.environ.get("EDGE_TTS") or shutil.which("edge-tts") or "edge-tts")
    parser.add_argument("--ffmpeg", default=os.environ.get("FFMPEG") or shutil.which("ffmpeg") or "ffmpeg")
    parser.add_argument("--locale", choices=("zh", "en"), default="zh")
    parser.add_argument("--voice", default=None)
    parser.add_argument("--clips-dir")
    parser.add_argument("--keep-clips", action="store_true")
    args = parser.parse_args()

    default_voices = {
        "zh": "zh-CN-XiaoxiaoNeural",
        "en": "en-US-AriaNeural",
    }
    args.voice = args.voice or os.environ.get("EDGE_VOICE") or default_voices[args.locale]

    out_dir = Path(args.out_dir)
    checks_path = Path(args.checks) if args.checks else out_dir / "changes-checks.json"
    video_path = Path(args.video) if args.video else checks_path.parent / "demo-changes.webm"
    output_path = Path(args.output) if args.output else video_path
    timing_path = Path(args.timing) if args.timing else checks_path.parent / "changes-audio-timing.json"
    clips_dir = Path(args.clips_dir) if args.clips_dir else Path(tempfile.mkdtemp(prefix="narrate-changes-"))
    created_tmp = not args.clips_dir
    clips_dir.mkdir(parents=True, exist_ok=True)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    manifest = json.loads(checks_path.read_text())
    video_duration = probe_duration(args.ffmpeg, video_path)
    texts, starts = load_scenes(manifest, video_duration)

    clips = []
    try:
        for i, (text, scene_start) in enumerate(zip(texts, starts)):
            mp3 = clips_dir / f"clip-{i:02d}.mp3"
            subprocess.run(
                [args.edge_tts, "--voice", args.voice, "--text", text, "--write-media", str(mp3)],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            raw = decode_pcm(args.ffmpeg, mp3)
            if raw <= 0:
                raise RuntimeError(f"empty narration clip for scene {i + 1}")
            next_start = starts[i + 1] if i + 1 < len(starts) else video_duration
            gap = next_start - scene_start
            lead = SCENE_LEAD if gap > SCENE_LEAD + 0.6 else 0.0
            start = scene_start + lead
            slot = next_start - start - TAIL_GUARD
            if slot <= 0.2:
                raise RuntimeError(f"scene {i + 1} has no room for narration: {gap:.3f}s")
            tempo = min(MAX_TEMPO, raw / slot) if raw > slot else 1.0
            natural = raw / tempo
            duration = min(natural, slot)
            end = start + duration
            clips.append({
                "index": i,
                "scene": i + 1,
                "text": text,
                "mp3": mp3,
                "scene_start": scene_start,
                "next_start": next_start,
                "raw_duration": raw,
                "start": start,
                "slot": slot,
                "tempo": tempo,
                "duration": duration,
                "end": end,
                "trimmed": natural > slot + 0.001,
            })

        overlap_count = 0
        for i, clip in enumerate(clips):
            if i > 0 and clip["start"] < clips[i - 1]["end"] - 0.001:
                overlap_count += 1
            if clip["end"] > clip["next_start"] + 0.001:
                overlap_count += 1
        if overlap_count:
            raise RuntimeError(f"narration overlaps detected: {overlap_count}")

        inputs = []
        filters = []
        for i, clip in enumerate(clips):
            inputs += ["-i", str(clip["mp3"])]
            chain = f"[{i}:a]"
            if clip["tempo"] > 1.0001:
                chain += f"atempo={clip['tempo']:.4f},"
            delay_ms = int(round(clip["start"] * 1000))
            chain += (
                f"atrim=0:{clip['duration']:.3f},asetpts=PTS-STARTPTS,"
                f"adelay={delay_ms}:all=1[a{i}]"
            )
            filters.append(chain)
        timeline_end = max(clip["end"] for clip in clips)
        mix = "".join(f"[a{i}]" for i in range(len(clips)))
        filters.append(
            f"{mix}amix=inputs={len(clips)}:normalize=0:dropout_transition=0:duration=longest[out]"
        )
        wav = clips_dir / "timeline.wav"
        subprocess.run(
            [args.ffmpeg, "-y", "-v", "error", *inputs, "-filter_complex", ";".join(filters),
             "-map", "[out]", "-ar", str(SAMPLE_RATE), "-ac", "2", "-c:a", "pcm_s16le",
             "-t", f"{timeline_end:.3f}", str(wav)],
            check=True,
        )

        tmp_video = clips_dir / "demo-changes-narrated.webm"
        subprocess.run(
            [args.ffmpeg, "-y", "-v", "error", "-i", str(video_path), "-i", str(wav),
             "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "libopus",
             "-b:a", "96k", "-ac", "2", "-ar", str(SAMPLE_RATE), str(tmp_video)],
            check=True,
        )
        shutil.copy2(tmp_video, output_path)

        timing = {
            "locale": args.locale,
            "voice": args.voice,
            "checks": str(checks_path),
            "video": str(video_path),
            "output": str(output_path),
            "video_duration": round(video_duration, 3),
            "audio_duration": round(timeline_end, 3),
            "count": len(clips),
            "sped_count": sum(1 for c in clips if c["tempo"] > 1.0),
            "max_tempo": round(max(c["tempo"] for c in clips), 4),
            "trimmed_count": sum(1 for c in clips if c["trimmed"]),
            "overlap_count": overlap_count,
            "clips": [
                {k: (round(v, 3) if isinstance(v, float) else v)
                 for k, v in clip.items() if k != "mp3"}
                for clip in clips
            ],
        }
        timing_path.parent.mkdir(parents=True, exist_ok=True)
        timing_path.write_text(json.dumps(timing, indent=2, ensure_ascii=False) + "\n")
        print(
            f"voice={args.voice} scenes={len(clips)} sped={timing['sped_count']} "
            f"max_tempo={timing['max_tempo']} trimmed={timing['trimmed_count']} "
            f"overlaps={overlap_count} video={video_duration:.2f}s audio={timeline_end:.2f}s "
            f"output={output_path} timing={timing_path}"
        )
    finally:
        if not args.keep_clips:
            for clip in clips:
                clip["mp3"].unlink(missing_ok=True)
            for name in ("timeline.wav", "demo-changes-narrated.webm"):
                (clips_dir / name).unlink(missing_ok=True)
            if created_tmp:
                shutil.rmtree(clips_dir, ignore_errors=True)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as exc:
        print(f"command failed: {exc.cmd}", file=sys.stderr)
        sys.exit(exc.returncode)
    except Exception as exc:
        print(f"narrate-changes failed: {exc}", file=sys.stderr)
        sys.exit(1)
