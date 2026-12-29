#!/usr/bin/env python3
"""OM-84 Studio — Organizador y cortador de samples OM-84 (Dehli Musikk).

Lee los 14 WAV originales (48 kHz, 24-bit PCM, dual-mono) en
`training/samples/Omnichord om-84/`, mueve los originales a `_raw/` (sin
borrarlos), corta y exporta los 55 clips individuales limpios en 24-bit Mono
48 kHz (o estéreo con `--stereo`) y genera `manifest.json` con metadatos
acústicos exactos (nota real + etiqueta original + duración + picos + Hz).

100% Python 3 + NumPy puro (cero dependencias externas).

Uso:
    python -B training/slice_om84_dehli_samples.py --dry-run
    python -B training/slice_om84_dehli_samples.py
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import struct
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np


DEFAULT_SAMPLES_DIR = Path(__file__).resolve().parent / "samples" / "Omnichord om-84"

RAW_FILES = [
    "Om - C Mayor Chord.wav",
    "Om - G Mayor Chord.wav",
    "Om - C2 Bass.wav",
    "Om - C3 Bass.wav",
    "Om - F3 Bass.wav",
    "Om - Keyboard (C4, C5, C6, G6).wav",
    "Om - SonicStrings Voice 1 100% sustain (C2, C3, C4, C5, C6, F6).wav",
    "Om - SonicStrings Voice 1 50% sustain (C2, C3, C4, C5, C6, F6).wav",
    "Om - SonicStrings Voice 2 100% sustain (C2, C3, C4, C5, C6, F6).wav",
    "Om - SonicStrings Voice 2 50% sustain (C2, C3, C4, C5, C6, F6).wav",
    "Om - Kicks.wav",
    "Om - Snares.wav",
    "Om - Hihats.wav",
    "Om - Clave.wav",
]

# Rejilla DAW exacta de 2.769 s verificada en los 4 archivos de SonicStrings.
SONICSTRINGS_WINDOWS: List[Tuple[float, Optional[float], str, str, int]] = [
    (0.15, 2.95, "C4", "C2", 60),
    (2.95, 5.72, "C5", "C3", 72),
    (5.72, 8.48, "C6", "C4", 84),
    (8.48, 11.25, "C7", "C5", 96),
    (11.25, 14.02, "C8", "C6", 108),
    (14.02, None, "F8", "F6", 113),
]

SONICSTRINGS_SPECS = [
    ("Om - SonicStrings Voice 1 100% sustain (C2, C3, C4, C5, C6, F6).wav", "sonicstrings/voice1-100", "harp1-s100"),
    ("Om - SonicStrings Voice 1 50% sustain (C2, C3, C4, C5, C6, F6).wav", "sonicstrings/voice1-50", "harp1-s50"),
    ("Om - SonicStrings Voice 2 100% sustain (C2, C3, C4, C5, C6, F6).wav", "sonicstrings/voice2-100", "harp2-s100"),
    ("Om - SonicStrings Voice 2 50% sustain (C2, C3, C4, C5, C6, F6).wav", "sonicstrings/voice2-50", "harp2-s50"),
]

KEYBOARD_NOTES: List[Tuple[str, str, int]] = [
    ("C3", "C4", 48),
    ("C4", "C5", 60),
    ("C5", "C6", 72),
    ("G5", "G6", 79),
]

DRUM_SPECS: List[Tuple[str, str, List[Tuple[str, bool, str]]]] = [
    (
        "Om - Kicks.wav",
        "drums/kicks",
        [
            ("kick_01_solo.wav", False, "kick solo"),
            ("kick_02_solo.wav", False, "kick solo"),
            ("kick_03_solo.wav", False, "kick solo"),
            ("kick_04_mix_hat.wav", True, "kick + hi-hat"),
            ("kick_05_mix_hat.wav", True, "kick + hi-hat"),
            ("kick_06_mix_hat.wav", True, "kick + hi-hat"),
            ("kick_07_mix_hat.wav", True, "kick + hi-hat"),
        ],
    ),
    (
        "Om - Snares.wav",
        "drums/snares",
        [
            ("snare_01_solo.wav", False, "snare solo"),
            ("snare_02_mix.wav", True, "snare + hi-hat"),
            ("snare_03_mix.wav", True, "snare + hi-hat"),
            ("snare_04_mix.wav", True, "snare + hi-hat"),
            ("snare_05_mix_cym.wav", True, "snare + cymbal/open-hat"),
            ("snare_06_mix_cym.wav", True, "snare + cymbal/open-hat"),
        ],
    ),
    (
        "Om - Hihats.wav",
        "drums/hihats",
        [
            ("hh_01_closed_solo.wav", False, "hi-hat closed solo"),
            ("hh_02_closed.wav", False, "hi-hat closed"),
            ("hh_03_closed.wav", False, "hi-hat closed"),
            ("hh_04_mid.wav", False, "hi-hat mid/accent"),
            ("hh_05_open.wav", False, "hi-hat open/cymbal"),
            ("hh_06_open.wav", False, "hi-hat open/cymbal"),
        ],
    ),
    (
        "Om - Clave.wav",
        "drums/clave",
        [
            ("clave_01_solo.wav", False, "clave solo"),
            ("clave_02_solo.wav", False, "clave solo"),
            ("clave_03_mix_low.wav", True, "low hit (90 Hz) in clave track"),
        ],
    ),
]


def midi_to_hz(midi: int) -> float:
    return 440.0 * (2.0 ** ((midi - 69) / 12.0))


def read_wav_pcm(path: Path) -> Tuple[int, int, int, np.ndarray]:
    """Lee WAV PCM (16/24/32-bit o float32) y devuelve (sr, channels, bits, mono_float64)."""
    blob = path.read_bytes()
    if len(blob) < 12 or blob[:4] != b"RIFF" or blob[8:12] != b"WAVE":
        raise ValueError(f"Cabecera RIFF/WAVE inválida: {path}")

    pos = 12
    fmt = channels = sr = bits = 0
    raw = b""
    while pos + 8 <= len(blob):
        cid, csz = struct.unpack_from("<4sI", blob, pos)
        pos += 8
        chunk = blob[pos:pos + csz]
        pos += csz + (csz & 1)
        if cid == b"fmt " and len(chunk) >= 16:
            fmt, channels, sr, _, _, bits = struct.unpack_from("<HHIIHH", chunk, 0)
        elif cid == b"data":
            raw = chunk

    if not raw or sr <= 0 or channels <= 0:
        raise ValueError(f"WAV incompleto o vacío: {path}")

    if fmt == 3 and bits == 32:
        data = np.frombuffer(raw, dtype="<f4").astype(np.float64)
    elif fmt == 1 and bits == 16:
        data = np.frombuffer(raw, dtype="<i2").astype(np.float64) / 32768.0
    elif fmt == 1 and bits == 24:
        b = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
        s = (
            b[:, 0].astype(np.int32)
            | (b[:, 1].astype(np.int32) << 8)
            | (b[:, 2].astype(np.int32) << 16)
        )
        s = np.where(s >= 0x800000, s - 0x1000000, s)
        data = s.astype(np.float64) / 8388608.0
    elif fmt == 1 and bits == 32:
        data = np.frombuffer(raw, dtype="<i4").astype(np.float64) / 2147483648.0
    else:
        raise ValueError(f"Formato WAV no soportado (fmt={fmt}, bits={bits}): {path}")

    if channels > 1:
        frames = data.reshape(-1, channels)
        mono = frames.mean(axis=1)
    else:
        mono = data
    return sr, channels, bits, mono


def write_wav_24bit(path: Path, samples: np.ndarray, sr: int, stereo: bool = False) -> None:
    """Escribe WAV PCM 24-bit sin normalización destructiva."""
    path.parent.mkdir(parents=True, exist_ok=True)
    x = np.asarray(samples, dtype=np.float64)
    x = np.where(np.isfinite(x), x, 0.0)
    x = np.clip(x, -1.0, 1.0 - (1.0 / 8388608.0))
    scaled = np.rint(x * 8388608.0).astype(np.int32)
    scaled = np.clip(scaled, -8388608, 8388607)

    if stereo:
        interleaved = np.column_stack((scaled, scaled)).reshape(-1)
        channels = 2
    else:
        interleaved = scaled
        channels = 1

    u = interleaved.astype(np.uint32)
    out_bytes = np.empty((u.size, 3), dtype=np.uint8)
    out_bytes[:, 0] = u & 0xFF
    out_bytes[:, 1] = (u >> 8) & 0xFF
    out_bytes[:, 2] = (u >> 16) & 0xFF
    pcm = out_bytes.tobytes()

    sampwidth = 3
    byte_rate = sr * channels * sampwidth
    block_align = channels * sampwidth
    data_size = len(pcm)
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + data_size,
        b"WAVE",
        b"fmt ",
        16,
        1,
        channels,
        sr,
        byte_rate,
        block_align,
        24,
        b"data",
        data_size,
    )
    path.write_bytes(header + pcm)


def apply_micro_fades(seg: np.ndarray, sr: int, fade_in_ms: float = 0.5, fade_out_ms: float = 5.0) -> np.ndarray:
    out = np.array(seg, dtype=np.float64, copy=True)
    n = out.size
    if n == 0:
        return out
    fi = min(int(sr * fade_in_ms / 1000.0), n // 4)
    fo = min(int(sr * fade_out_ms / 1000.0), n // 3)
    if fi > 1:
        out[:fi] *= np.linspace(0.0, 1.0, fi)
    if fo > 1:
        out[-fo:] *= np.linspace(1.0, 0.0, fo)
    return out


def trim_single_event(
    x: np.ndarray,
    sr: int,
    onset_rel_db: float = -60.0,
    tail_rel_db: float = -72.0,
    preroll_ms: float = 2.0,
    postroll_ms: float = 10.0,
) -> Tuple[int, int]:
    """Recorta silencio inicial y final preservando ataque y cola natural."""
    n = x.size
    if n == 0:
        return 0, 0
    peak = float(np.max(np.abs(x)))
    if peak <= 1e-12:
        return 0, n

    onset_thr = peak * (10.0 ** (onset_rel_db / 20.0))
    tail_thr = peak * (10.0 ** (tail_rel_db / 20.0))

    above_onset = np.flatnonzero(np.abs(x) >= onset_thr)
    start = int(above_onset[0]) if above_onset.size > 0 else 0

    win = max(1, int(sr * 0.005))
    hop = max(1, int(sr * 0.002))
    n_frames = max(1, (n - win) // hop)
    rms = np.array([math.sqrt(float(np.mean(x[i * hop:i * hop + win] ** 2)) + 1e-24) for i in range(n_frames)])
    above_tail = np.flatnonzero(rms >= tail_thr)
    end = min(n, int(above_tail[-1]) * hop + win) if above_tail.size > 0 else n

    pre = int(sr * preroll_ms / 1000.0)
    post = int(sr * postroll_ms / 1000.0)
    start = max(0, start - pre)
    end = min(n, max(start + 1, end + post))
    return start, end


def detect_multi_events(
    x: np.ndarray,
    sr: int,
    thresh_abs_db: float = -55.0,
    tail_abs_db: float = -72.0,
    min_sil_ms: float = 80.0,
    min_seg_ms: float = 12.0,
    preroll_ms: float = 2.0,
) -> List[Tuple[int, int]]:
    """Detecta múltiples golpes/notas separados por silencio y conserva su cola completa."""
    win = max(1, int(sr * 0.004))
    hop = max(1, int(sr * 0.002))
    n_frames = max(1, (x.size - win) // hop)
    rms = np.array([math.sqrt(float(np.mean(x[i * hop:i * hop + win] ** 2)) + 1e-24) for i in range(n_frames)])
    db = 20.0 * np.log10(rms + 1e-12)

    active = db > thresh_abs_db
    min_sil = int(min_sil_ms / 2.0)
    min_seg = int(min_seg_ms / 2.0)

    raw_segs: List[Tuple[int, int]] = []
    in_seg = False
    start_f = 0
    sil_count = 0
    for i, a in enumerate(active):
        if a:
            if not in_seg:
                in_seg = True
                start_f = i
            sil_count = 0
        elif in_seg:
            sil_count += 1
            if sil_count >= min_sil:
                end_f = i - sil_count + 1
                if end_f - start_f >= min_seg:
                    raw_segs.append((start_f * hop, end_f * hop + win))
                in_seg = False
    if in_seg and (len(active) - start_f) >= min_seg:
        raw_segs.append((start_f * hop, min(x.size, len(active) * hop + win)))

    # Refinar cada segmento: retroceder pre-roll y extender cola hasta tail_abs_db sin invadir el siguiente golpe.
    refined: List[Tuple[int, int]] = []
    pre = int(sr * preroll_ms / 1000.0)
    guard_next = int(sr * 0.010)
    for idx, (s, e) in enumerate(raw_segs):
        prev_end = refined[-1][1] if refined else 0
        next_start = raw_segs[idx + 1][0] - guard_next if (idx + 1) < len(raw_segs) else x.size

        # Buscar primer sample exacto que cruza -60 dB relativo al pico del segmento.
        sub = x[max(prev_end, s - pre):min(x.size, e)]
        sub_pk = float(np.max(np.abs(sub))) if sub.size else 0.0
        if sub_pk > 1e-12:
            rel_thr = sub_pk * (10.0 ** (-55.0 / 20.0))
            hits = np.flatnonzero(np.abs(sub) >= rel_thr)
            exact_s = max(prev_end, s - pre) + (int(hits[0]) if hits.size else 0)
        else:
            exact_s = s
        s_out = max(prev_end, exact_s - pre)

        # Extender la cola hasta que el RMS caiga bajo tail_abs_db o llegue a next_start.
        tail_limit_f = min(n_frames, max(0, next_start // hop))
        e_frame = min(n_frames - 1, e // hop)
        while e_frame + 1 < tail_limit_f and db[e_frame + 1] > tail_abs_db:
            e_frame += 1
        e_out = min(next_start, e_frame * hop + win + int(sr * 0.008))
        e_out = max(s_out + 1, e_out)
        refined.append((s_out, e_out))
    return refined


def dominant_freq_hz(seg: np.ndarray, sr: int, fmin: float = 35.0) -> float:
    n = min(seg.size, 65536)
    if n < 64:
        return 0.0
    sl = seg[:n] - float(np.mean(seg[:n]))
    spec = np.abs(np.fft.rfft(sl * np.hanning(n)))
    freqs = np.fft.rfftfreq(n, 1.0 / sr)
    mask = freqs >= fmin
    if not np.any(mask):
        return 0.0
    idx_local = int(np.argmax(spec[mask]))
    idx = int(np.flatnonzero(mask)[idx_local])
    if 0 < idx < spec.size - 1:
        a = math.log(float(spec[idx - 1]) + 1e-20)
        b = math.log(float(spec[idx]) + 1e-20)
        c = math.log(float(spec[idx + 1]) + 1e-20)
        denom = a - 2.0 * b + c
        if abs(denom) > 1e-12:
            delta = max(-0.5, min(0.5, 0.5 * (a - c) / denom))
            return float((idx + delta) * (sr / float(n)))
    return float(freqs[idx])


def resolve_source_path(base_dir: Path, raw_dir: Path, filename: str) -> Path:
    in_raw = raw_dir / filename
    if in_raw.exists():
        return in_raw
    in_root = base_dir / filename
    if in_root.exists():
        return in_root
    raise FileNotFoundError(f"No se encontró el archivo original: {filename}")


def build_plan_and_execute(base_dir: Path, dry_run: bool = False, stereo: bool = False) -> Dict[str, Any]:
    raw_dir = base_dir / "_raw"
    entries: List[Dict[str, Any]] = []

    def emit_clip(
        src_name: str,
        rel_out: str,
        category: str,
        seg: np.ndarray,
        sr: int,
        start_sample: int,
        end_sample: int,
        fade_out_ms: float = 5.0,
        acoustic_note: Optional[str] = None,
        source_label: Optional[str] = None,
        expected_midi: Optional[int] = None,
        layered: Optional[bool] = None,
        description: Optional[str] = None,
    ) -> None:
        clean = apply_micro_fades(seg, sr, fade_in_ms=0.5, fade_out_ms=fade_out_ms)
        pk = float(np.max(np.abs(clean))) if clean.size else 0.0
        pk_db = 20.0 * math.log10(pk + 1e-12)
        dom_hz = dominant_freq_hz(clean, sr)
        cents_err = None
        if expected_midi is not None and dom_hz > 0:
            exp_hz = midi_to_hz(expected_midi)
            cents_err = round(1200.0 * math.log2(dom_hz / exp_hz), 2)

        out_path = base_dir / rel_out
        if not dry_run:
            write_wav_24bit(out_path, clean, sr, stereo=stereo)

        entry: Dict[str, Any] = {
            "path": rel_out.replace("\\", "/"),
            "source_file": src_name,
            "category": category,
            "sample_rate": sr,
            "channels": 2 if stereo else 1,
            "bit_depth": 24,
            "start_sec": round(start_sample / sr, 4),
            "end_sec": round(end_sample / sr, 4),
            "duration_sec": round(clean.size / sr, 4),
            "peak_db": round(pk_db, 2),
            "dominant_hz": round(dom_hz, 2),
        }
        if acoustic_note is not None:
            entry["acoustic_note"] = acoustic_note
        if source_label is not None:
            entry["source_label"] = source_label
        if expected_midi is not None:
            entry["midi"] = expected_midi
            entry["cents_from_12tet"] = cents_err
        if layered is not None:
            entry["layered"] = layered
        if description is not None:
            entry["description"] = description
        entries.append(entry)

    # 1. Chords (estructura tipo OM-27: c/c-chord.wav, g/g-chord.wav)
    for src_name, rel_out, note in [
        ("Om - C Mayor Chord.wav", "c/c-chord.wav", "C major"),
        ("Om - G Mayor Chord.wav", "g/g-chord.wav", "G major"),
    ]:
        sr, _, _, x = read_wav_pcm(resolve_source_path(base_dir, raw_dir, src_name))
        s, e = trim_single_event(x, sr)
        emit_clip(src_name, rel_out, "chord", x[s:e], sr, s, e, fade_out_ms=6.0, acoustic_note=note, source_label=note)

    # 2. Bass
    for src_name, rel_out, note, midi in [
        ("Om - C2 Bass.wav", "bass/bass-C2.wav", "C2", 36),
        ("Om - C3 Bass.wav", "bass/bass-C3.wav", "C3", 48),
        ("Om - F3 Bass.wav", "bass/bass-F3.wav", "F3", 53),
    ]:
        sr, _, _, x = read_wav_pcm(resolve_source_path(base_dir, raw_dir, src_name))
        s, e = trim_single_event(x, sr)
        emit_clip(
            src_name, rel_out, "bass", x[s:e], sr, s, e, fade_out_ms=5.0,
            acoustic_note=note, source_label=note, expected_midi=midi,
        )

    # 3. Keyboard (4 notas)
    kbd_src = "Om - Keyboard (C4, C5, C6, G6).wav"
    sr, _, _, x = read_wav_pcm(resolve_source_path(base_dir, raw_dir, kbd_src))
    kbd_segs = detect_multi_events(x, sr, thresh_abs_db=-52.0, tail_abs_db=-70.0, min_sil_ms=250.0, min_seg_ms=500.0)
    if len(kbd_segs) != len(KEYBOARD_NOTES):
        raise RuntimeError(f"Keyboard esperaba {len(KEYBOARD_NOTES)} notas, detectadas {len(kbd_segs)}")
    for (s, e), (ac_note, src_lbl, midi) in zip(kbd_segs, KEYBOARD_NOTES):
        emit_clip(
            kbd_src, f"keyboard/kbd-{ac_note}.wav", "keyboard", x[s:e], sr, s, e, fade_out_ms=5.0,
            acoustic_note=ac_note, source_label=src_lbl, expected_midi=midi,
        )

    # 4. SonicStrings (4 archivos × 6 notas en rejilla exacta)
    for src_name, folder, prefix in SONICSTRINGS_SPECS:
        sr, _, _, x = read_wav_pcm(resolve_source_path(base_dir, raw_dir, src_name))
        for t0, t1, ac_note, src_lbl, midi in SONICSTRINGS_WINDOWS:
            w0 = int(t0 * sr)
            w1 = int(t1 * sr) if t1 is not None else x.size
            win_x = x[w0:w1]
            ls, le = trim_single_event(win_x, sr, onset_rel_db=-55.0, tail_rel_db=-72.0, preroll_ms=2.0, postroll_ms=8.0)
            s = w0 + ls
            e = w0 + le
            emit_clip(
                src_name, f"{folder}/{prefix}-{ac_note}.wav", "sonicstrings", x[s:e], sr, s, e, fade_out_ms=5.0,
                acoustic_note=ac_note, source_label=src_lbl, expected_midi=midi,
            )

    # 5. Drums (22 golpes en total)
    for src_name, folder, hit_specs in DRUM_SPECS:
        sr, _, _, x = read_wav_pcm(resolve_source_path(base_dir, raw_dir, src_name))
        segs = detect_multi_events(x, sr, thresh_abs_db=-55.0, tail_abs_db=-72.0, min_sil_ms=80.0, min_seg_ms=12.0)
        if len(segs) != len(hit_specs):
            raise RuntimeError(f"{src_name} esperaba {len(hit_specs)} golpes, detectados {len(segs)}")
        for (s, e), (out_name, is_layered, desc) in zip(segs, hit_specs):
            emit_clip(
                src_name, f"{folder}/{out_name}", "drum", x[s:e], sr, s, e, fade_out_ms=2.5,
                layered=is_layered, description=desc,
            )

    # Mover los 14 originales a _raw/ (solo si no es --dry-run y aún están en la raíz).
    moved_raw: List[str] = []
    if not dry_run:
        raw_dir.mkdir(parents=True, exist_ok=True)
        for src_name in RAW_FILES:
            in_root = base_dir / src_name
            in_raw = raw_dir / src_name
            if in_root.exists() and not in_raw.exists():
                shutil.move(str(in_root), str(in_raw))
                moved_raw.append(src_name)

    manifest = {
        "source": "Suzuki Omnichord OM-84 (Dehli Musikk)",
        "format": f"48000 Hz, 24-bit PCM, {'Stereo' if stereo else 'Mono'}",
        "total_clips": len(entries),
        "raw_backup_dir": "_raw",
        "clips": entries,
    }
    if not dry_run:
        (base_dir / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    return {"manifest": manifest, "moved_raw": moved_raw}


def main() -> int:
    parser = argparse.ArgumentParser(description="Corta y organiza los samples OM-84 (Dehli Musikk).")
    parser.add_argument("--samples-dir", type=Path, default=DEFAULT_SAMPLES_DIR)
    parser.add_argument("--dry-run", action="store_true", help="Muestra el plan de cortes sin escribir ni mover archivos.")
    parser.add_argument("--stereo", action="store_true", help="Exporta en estéreo 24-bit en lugar de mono 24-bit.")
    args = parser.parse_args()

    result = build_plan_and_execute(args.samples_dir, dry_run=args.dry_run, stereo=args.stereo)
    manifest = result["manifest"]
    mode = "DRY-RUN" if args.dry_run else "EJECUTADO"
    print(f"[{mode}] {manifest['total_clips']} clips | formato: {manifest['format']}")
    for c in manifest["clips"]:
        extra = ""
        if "acoustic_note" in c:
            extra += f" | note={c['acoustic_note']}"
            if c.get("source_label") and c["source_label"] != c["acoustic_note"]:
                extra += f" (orig:{c['source_label']})"
        if c.get("cents_from_12tet") is not None:
            extra += f" ({c['cents_from_12tet']:+.1f}c)"
        if "layered" in c:
            extra += f" | {'MIX' if c['layered'] else 'SOLO'}"
        print(f"  {c['path']:46s} | {c['duration_sec']:5.3f}s | pk {c['peak_db']:6.1f}dB | {c['dominant_hz']:7.1f}Hz{extra}")
    if result["moved_raw"]:
        print(f"Movidos {len(result['moved_raw'])} originales a _raw/")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
