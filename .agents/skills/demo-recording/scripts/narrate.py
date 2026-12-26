#!/usr/bin/env python3
"""Synthesize narration clips with edge-tts and mux them into the demo WebM."""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

SAMPLE_RATE = 48000
MAX_TEMPO = 1.6
MAX_SHIFT = 0.35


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


def main():
    default_out = os.environ.get("DEMO_OUT_DIR") or str(
        Path(tempfile.gettempdir()) / "profiling-report-demo"
    )
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", default=default_out)
    parser.add_argument("--edge-tts", default=os.environ.get("EDGE_TTS") or shutil.which("edge-tts") or "edge-tts")
    parser.add_argument("--ffmpeg", default=os.environ.get("FFMPEG") or shutil.which("ffmpeg") or "ffmpeg")
    parser.add_argument("--locale", choices=("zh", "en"), default="zh")
    parser.add_argument("--voice", default=None)
    parser.add_argument("--clips-dir")
    parser.add_argument("--narration")
    parser.add_argument("--video")
    parser.add_argument("--timing")
    parser.add_argument("--keep-clips", action="store_true")
    args = parser.parse_args()

    default_voices = {
        "zh": "zh-CN-XiaoxiaoNeural",
        "en": "en-US-AriaNeural",
    }
    args.voice = args.voice or os.environ.get("EDGE_VOICE") or default_voices[args.locale]

    out_dir = Path(args.out_dir)
    clips_dir_arg = args.clips_dir or str(out_dir / "clips")
    narration_arg = args.narration or str(out_dir / "narration.json")
    video_arg = args.video or str(out_dir / "demo.webm")
    timing_arg = args.timing or str(out_dir / "audio-timing.json")

    events = json.loads(Path(narration_arg).read_text())
    clips_dir = Path(clips_dir_arg)
    clips_dir.mkdir(parents=True, exist_ok=True)
    video_duration = probe_duration(args.ffmpeg, video_arg)

    clips = []
    for i, event in enumerate(events):
        mp3 = clips_dir / f"clip-{i:02d}.mp3"
        subprocess.run(
            [args.edge_tts, "--voice", args.voice, "--text", event["text"], "--write-media", str(mp3)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        clips.append({"index": i, "event_time": event["time"], "text": event["text"], "mp3": mp3,
                      "raw_duration": decode_pcm(args.ffmpeg, mp3)})

    prev_end = 0.0
    for i, clip in enumerate(clips):
        next_time = clips[i + 1]["event_time"] if i + 1 < len(clips) else video_duration
        start = clip["event_time"]
        gap = max(next_time - start, 0.01)
        tempo = 1.0
        if clip["raw_duration"] > gap:
            tempo = min(MAX_TEMPO, clip["raw_duration"] / gap)
        duration = clip["raw_duration"] / tempo
        # Shift later only for small overlap with the previous clip when it still fits the slot.
        shifted = 0.0
        if start < prev_end:
            overlap = prev_end - start
            candidate = start + min(MAX_SHIFT, overlap + 0.02)
            if candidate + duration <= next_time:
                shifted = candidate - start
                start = candidate
        end = start + duration
        clip.update({
            "start": round(start, 3),
            "tempo": round(tempo, 4),
            "duration": round(duration, 3),
            "end": round(end, 3),
            "shift": round(shifted, 3),
            "overlaps_next": end > next_time + 0.001,
        })
        prev_end = end

    inputs = []
    filters = []
    for i, clip in enumerate(clips):
        inputs += ["-i", str(clip["mp3"])]
        delay_ms = int(round(clip["start"] * 1000))
        filters.append(
            f"[{i}:a]atempo={clip['tempo']:.4f},adelay={delay_ms}:all=1[a{i}]"
        )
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

    tmp_video = clips_dir / "demo-narrated.webm"
    subprocess.run(
        [args.ffmpeg, "-y", "-v", "error", "-i", video_arg, "-i", str(wav),
         "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "libopus",
         "-b:a", "96k", "-ac", "2", "-ar", str(SAMPLE_RATE), str(tmp_video)],
        check=True,
    )
    shutil.copy2(tmp_video, video_arg)

    timing = {
        "voice": args.voice,
        "video_duration": round(video_duration, 3),
        "audio_duration": round(timeline_end, 3),
        "count": len(clips),
        "shifted_count": sum(1 for c in clips if c["shift"] > 0),
        "sped_count": sum(1 for c in clips if c["tempo"] > 1.0),
        "max_tempo": round(max(c["tempo"] for c in clips), 4),
        "overlap_count": sum(1 for c in clips if c["overlaps_next"]),
        "offenders": [c["index"] for c in clips if c["overlaps_next"]],
        "clips": [{k: (round(v, 3) if isinstance(v, float) else v)
                   for k, v in c.items() if k != "mp3"} for c in clips],
    }
    Path(timing_arg).write_text(json.dumps(timing, indent=2, ensure_ascii=False) + "\n")
    print(f"voice={args.voice} clips={len(clips)} shifted={timing['shifted_count']} "
          f"sped={timing['sped_count']} max_tempo={timing['max_tempo']} "
          f"overlaps={timing['overlap_count']} offenders={timing['offenders']} "
          f"video={video_duration:.2f}s audio={timeline_end:.2f}s")
    if not args.keep_clips:
        for clip in clips:
            clip["mp3"].unlink(missing_ok=True)
        wav.unlink(missing_ok=True)
        tmp_video.unlink(missing_ok=True)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as exc:
        print(f"command failed: {exc.cmd}", file=sys.stderr)
        sys.exit(exc.returncode)
