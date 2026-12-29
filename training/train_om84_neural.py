#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
OM-84 Studio — Pipeline offline de calibración y entrenamiento neuronal (T3.4).

Usa exclusivamente Python estándar + numpy (sin PyTorch ni SciPy):
  - --calibrate-harmonics : lee .wav de training/samples/ (por prefijo o subcarpeta:
    chord, harp1, harp2, solo, bass), detecta la fundamental por FFT y mide los
    coeficientes armónicos normalizados para actualizar assets/models/om84-harmonics.json.
  - --train-neural        : entrena la micro-GRU residual de 8 unidades (BPTT truncado
    por ventanas + Adam + gradient clipping + proyección de radio espectral < 0.85)
    y exporta assets/models/om84-neural-weights.json (formato om84-gru-rtneural-v1).
  - --sync-defaults       : regenera js/models/defaultModels.js desde ambos .json.
  - --demo-self-test      : prueba rápida en memoria (3 épocas sobre audio sintético de
    0.5 s) que no escribe ni modifica ningún archivo del proyecto.

Sin argumentos de acción ejecuta --calibrate-harmonics --train-neural --sync-defaults.
"""

import argparse
import io
import json
import math
import re
import struct
import sys
from pathlib import Path

import numpy as np

# ---------------------------------------------------------------------------
# Rutas y constantes del contrato OM-84
# ---------------------------------------------------------------------------

ROOT = Path(__file__).resolve().parent.parent
ASSETS_DIR = ROOT / "assets" / "models"
HARMONICS_PATH = ASSETS_DIR / "om84-harmonics.json"
WEIGHTS_PATH = ASSETS_DIR / "om84-neural-weights.json"
DEFAULT_MODELS_PATH = ROOT / "js" / "models" / "defaultModels.js"
SAMPLES_DIR = ROOT / "training" / "samples"

HARMONIC_COUNT = 32  # índice 0 = DC (0), índices 1..31 = armónicos 1..31
TIMBRE_NAMES = ["chordOrgan", "harpVoice1", "harpVoice2", "soloKeyboard", "autoBass"]
VOICING_KEYS = [
    "chordFilterHz",
    "harpFilterMultStart",
    "harpFilterMultEnd",
    "harpFilterQ",
    "outputLowCutHz",
    "outputHighCutHz",
]

CATEGORY_TO_TIMBRE = {
    "chord": "chordOrgan",
    "harp1": "harpVoice1",
    "harp2": "harpVoice2",
    "solo": "soloKeyboard",
    "keyboard": "soloKeyboard",
    "kbd": "soloKeyboard",
    "bass": "autoBass",
}
CATEGORY_PREFIXES = ("harp1", "harp2", "chord", "solo", "keyboard", "kbd", "bass")
# Subcarpetas excluidas del entrenamiento/calibración (pistas sin cortar y percusión).
IGNORED_SAMPLE_FOLDERS = ("_raw", "drums", "rhythm")

NEURAL_WEIGHTS_FORMAT = "om84-gru-rtneural-v1"
NEURAL_HIDDEN_SIZE = 8
NEURAL_SAMPLE_RATE = 44100
NEURAL_STATE_CLAMP = 4.0  # INVARIANT: igual que neural-stage-worklet.js
SPECTRAL_RADIUS_MAX = 0.85  # INVARIANT: estabilidad absoluta de la GRU
TRAINING_SPECTRAL_LIMIT = 0.84  # margen de seguridad para el redondeo float32
MIX_LIMIT = 0.25  # INVARIANT: igual que MIX_SCALE_MAX en neural-stage-worklet.js

DRIVE_DEFAULT = 0.38  # igual que el AudioParam `drive` por defecto
PRE_GAIN_DEFAULT = 1.0
POST_GAIN_DEFAULT = 1.0
MIX_DEFAULT = 0.22

DEFAULT_EPOCHS = 15
DEFAULT_WINDOW = 256
DEFAULT_BATCH_SIZE = 32
DEFAULT_LR = 0.015
GRAD_CLIP_NORM = 1.0
WEIGHT_DECAY = 1e-4
ADAM_BETA1 = 0.9
ADAM_BETA2 = 0.999
ADAM_EPS = 1e-8


# ---------------------------------------------------------------------------
# Utilidades de validación de modelos
# ---------------------------------------------------------------------------

def _is_finite_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


HARMONIC_ZONE_NAMES = ("low", "mid", "high")
def _pad_harmonics(profile, target_len=HARMONIC_COUNT):
    real = [float(v) for v in profile.get("real", [])][:target_len]
    imag = [float(v) for v in profile.get("imag", [])][:target_len]
    real.extend([0.0] * max(0, target_len - len(real)))
    imag.extend([0.0] * max(0, target_len - len(imag)))
    real[0] = 0.0
    imag[0] = 0.0
    return {"real": real, "imag": imag}


BRIGHT_CHORD_ORGAN = {
    "real": [0.0] * HARMONIC_COUNT,
    # Onda cuadrada CMOS divide-down real (~50% duty cycle: impares 1/k, pares 0.035/k).
    "imag": [0.0] + [round((1.0 / k) if k % 2 == 1 else (0.035 / k), 6) for k in range(1, HARMONIC_COUNT)],
}
AUDIBLE_AUTO_BASS = {
    "real": [0.0] * HARMONIC_COUNT,
    "imag": [0.0, 1.0, 0.52, 0.34, 0.18, 0.10, 0.05, 0.025, 0.012, 0.006, 0.003, 0.001] + [0.0] * (HARMONIC_COUNT - 12),
}
BRIGHT_VOICING_DEFAULTS = {
    "chordFilterHz": 3200,
    "harpFilterMultStart": 14.0,
    "harpFilterMultEnd": 12.0,
    "harpFilterQ": 0.707,
    "outputLowCutHz": 25,
    "outputHighCutHz": 16000,
}


def validate_harmonics_model(model):
    if not isinstance(model, dict):
        raise ValueError("Modelo de armónicos inválido: se esperaba un objeto")
    for timbre_name in TIMBRE_NAMES:
        timbre = model.get(timbre_name)
        if not isinstance(timbre, dict):
            raise ValueError("Falta el timbre '%s'" % timbre_name)
        for part in ("real", "imag"):
            coeffs = timbre.get(part)
            if not isinstance(coeffs, list) or len(coeffs) != HARMONIC_COUNT:
                raise ValueError("%s.%s debe tener %d coeficientes" % (timbre_name, part, HARMONIC_COUNT))
            if not all(_is_finite_number(v) for v in coeffs):
                raise ValueError("%s.%s contiene coeficientes no finitos" % (timbre_name, part))
            if float(coeffs[0]) != 0.0:
                raise ValueError("%s.%s[0] (DC) debe ser 0" % (timbre_name, part))
    zones = model.get("harpVoice1Zones")
    if zones is not None:
        if not isinstance(zones, dict):
            raise ValueError("harpVoice1Zones debe ser un objeto")
        for zone_name in HARMONIC_ZONE_NAMES:
            zone = zones.get(zone_name)
            if not isinstance(zone, dict):
                raise ValueError("Falta harpVoice1Zones.%s" % zone_name)
            for part in ("real", "imag"):
                coeffs = zone.get(part)
                if not isinstance(coeffs, list) or len(coeffs) != HARMONIC_COUNT:
                    raise ValueError("harpVoice1Zones.%s.%s debe tener %d coeficientes" % (zone_name, part, HARMONIC_COUNT))
                if not all(_is_finite_number(v) for v in coeffs):
                    raise ValueError("harpVoice1Zones.%s.%s contiene coeficientes no finitos" % (zone_name, part))
                if float(coeffs[0]) != 0.0:
                    raise ValueError("harpVoice1Zones.%s.%s[0] (DC) debe ser 0" % (zone_name, part))
    voicing = model.get("voicing")
    if not isinstance(voicing, dict):
        raise ValueError("Falta el bloque 'voicing'")
    for key in VOICING_KEYS:
        value = voicing.get(key)
        if not _is_finite_number(value) or float(value) <= 0.0:
            raise ValueError("voicing.%s debe ser un número finito positivo" % key)
    return True


def _is_finite_matrix(matrix, rows, cols):
    if not isinstance(matrix, list) or len(matrix) != rows:
        return False
    for row in matrix:
        if not isinstance(row, list) or len(row) != cols:
            return False
        if not all(_is_finite_number(v) for v in row):
            return False
    return True


def _is_finite_vector(vector, length):
    if not isinstance(vector, list) or len(vector) != length:
        return False
    return all(_is_finite_number(v) for v in vector)


def validate_neural_weights(model):
    if not isinstance(model, dict):
        raise ValueError("Pesos neuronales inválidos: se esperaba un objeto")
    if model.get("format") != NEURAL_WEIGHTS_FORMAT:
        raise ValueError("format debe ser '%s'" % NEURAL_WEIGHTS_FORMAT)
    if model.get("hiddenSize") != NEURAL_HIDDEN_SIZE:
        raise ValueError("hiddenSize debe ser %d" % NEURAL_HIDDEN_SIZE)
    if model.get("residual") is not True:
        raise ValueError("residual debe ser true")
    for key in ("sampleRate", "preGain", "postGain"):
        value = model.get(key)
        if not _is_finite_number(value) or float(value) <= 0.0:
            raise ValueError("%s debe ser un número finito positivo" % key)
    if not _is_finite_number(model.get("mix")):
        raise ValueError("mix debe ser un número finito")

    h = NEURAL_HIDDEN_SIZE
    for key in ("W_z", "W_r", "W_h"):
        if not _is_finite_matrix(model.get(key), h, 1):
            raise ValueError("%s debe ser una matriz %dx1 finita" % (key, h))
    for key in ("U_z", "U_r", "U_h"):
        if not _is_finite_matrix(model.get(key), h, h):
            raise ValueError("%s debe ser una matriz %dx%d finita" % (key, h, h))
    for key in ("b_z", "b_r", "b_h"):
        if not _is_finite_vector(model.get(key), h):
            raise ValueError("%s debe ser un vector de %d valores finitos" % (key, h))
    if not _is_finite_matrix(model.get("W_d"), 1, h):
        raise ValueError("W_d debe ser una matriz 1x%d finita" % h)
    if not _is_finite_vector(model.get("b_d"), 1):
        raise ValueError("b_d debe ser un vector de 1 valor finito")
    return True


def spectral_radius(matrix):
    arr = np.asarray(matrix, dtype=np.float64)
    if arr.size == 0:
        return 0.0
    if not np.all(np.isfinite(arr)):
        return float("inf")
    return float(np.max(np.abs(np.linalg.eigvals(arr))))


def max_spectral_radius(weights_model):
    return max(
        spectral_radius(weights_model["U_z"]),
        spectral_radius(weights_model["U_r"]),
        spectral_radius(weights_model["U_h"]),
    )


# ---------------------------------------------------------------------------
# Lectura/escritura WAV PCM (8, 16, 24 y 32 bits) -> float32 mono [-1, 1]
# ---------------------------------------------------------------------------

def _parse_wav_chunks(blob):
    """Parsea chunks RIFF/WAVE para detectar formato real (PCM vs IEEE Float)."""
    if len(blob) < 12 or blob[:4] != b"RIFF" or blob[8:12] != b"WAVE":
        raise ValueError("Cabecera RIFF/WAVE inválida")
    idx = 12
    audio_format = None
    channels = 0
    sample_rate = 0
    bits_per_sample = 0
    data_raw = None

    while idx + 8 <= len(blob):
        chunk_id = blob[idx:idx + 4]
        chunk_size = struct.unpack("<I", blob[idx + 4:idx + 8])[0]
        payload_start = idx + 8
        payload_end = min(len(blob), payload_start + chunk_size)
        if chunk_id == b"fmt " and (payload_end - payload_start) >= 16:
            audio_format, channels, sample_rate, _, _, bits_per_sample = struct.unpack(
                "<HHIIHH", blob[payload_start:payload_start + 16]
            )
            # WAVE_FORMAT_EXTENSIBLE: leer subformat GUID (primeros 2 bytes).
            if audio_format == 65534 and (payload_end - payload_start) >= 26:
                audio_format = struct.unpack("<H", blob[payload_start + 24:payload_start + 26])[0]
        elif chunk_id == b"data":
            data_raw = blob[payload_start:payload_end]
        idx = payload_start + chunk_size + (chunk_size & 1)

    if audio_format is None or data_raw is None:
        raise ValueError("WAV sin chunk 'fmt ' o 'data'")
    return audio_format, channels, sample_rate, bits_per_sample, data_raw


def read_wav_float32(source):
    """Lee un WAV PCM o IEEE Float y devuelve (muestras_mono_float32, sample_rate).

    `source` puede ser una ruta (str/Path) o un archivo en memoria (io.BytesIO).
    Soporta PCM entero (8, 16, 24 y 32 bits) e IEEE 754 Float (32 y 64 bits).
    Mezcla multicanal a mono.
    """
    try:
        if isinstance(source, (str, Path)):
            blob = Path(source).read_bytes()
        elif hasattr(source, "getvalue"):
            blob = source.getvalue()
        else:
            pos = source.tell() if hasattr(source, "tell") else None
            blob = source.read()
            if pos is not None and hasattr(source, "seek"):
                source.seek(pos)
    except Exception as exc:
        raise ValueError("No se pudo abrir WAV: %s" % exc)

    audio_format, channels, sample_rate, bits_per_sample, raw = _parse_wav_chunks(blob)
    if channels < 1 or sample_rate < 1 or bits_per_sample < 8 or (bits_per_sample % 8) != 0:
        raise ValueError("Cabecera WAV inválida")

    sampwidth = bits_per_sample // 8
    n_frames = len(raw) // (channels * sampwidth)
    if n_frames == 0:
        return np.zeros(0, dtype=np.float32), int(sample_rate)

    if audio_format == 3:
        if sampwidth == 4:
            data = np.frombuffer(raw, dtype="<f4").astype(np.float64)
        elif sampwidth == 8:
            data = np.frombuffer(raw, dtype="<f8").astype(np.float64)
        else:
            raise ValueError("Profundidad IEEE Float no soportada: %d bits" % bits_per_sample)
    elif audio_format == 1:
        if sampwidth == 1:
            data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float64) - 128.0) / 128.0
        elif sampwidth == 2:
            data = np.frombuffer(raw, dtype="<i2").astype(np.float64) / 32768.0
        elif sampwidth == 3:
            bytes_arr = np.frombuffer(raw, dtype=np.uint8)
            usable = (len(bytes_arr) // 3) * 3
            if usable == 0:
                return np.zeros(0, dtype=np.float32), int(sample_rate)
            triples = bytes_arr[:usable].reshape(-1, 3).astype(np.int32)
            values = triples[:, 0] | (triples[:, 1] << 8) | (triples[:, 2] << 16)
            values = np.where(values & 0x800000, values - 0x1000000, values)
            data = values.astype(np.float64) / 8388608.0
        elif sampwidth == 4:
            data = np.frombuffer(raw, dtype="<i4").astype(np.float64) / 2147483648.0
        else:
            raise ValueError("Profundidad PCM no soportada: %d bits" % bits_per_sample)
    else:
        raise ValueError("Formato WAV no soportado: audioFormat=%d" % audio_format)

    frame_count = min(n_frames, data.size // channels)
    if frame_count <= 0:
        return np.zeros(0, dtype=np.float32), int(sample_rate)
    data = data[: frame_count * channels].reshape(frame_count, channels)
    mono = data.mean(axis=1) if channels > 1 else data[:, 0]
    if not np.all(np.isfinite(mono)):
        raise ValueError("El WAV contiene valores no finitos")
    mono = np.clip(mono, -1.0, 1.0).astype(np.float32)
    return mono, int(sample_rate)


def _encode_wav_pcm(samples, sample_rate=44100, sampwidth=2):
    """Codifica muestras mono en un WAV PCM (8/16/24/32 bits) dentro de memoria."""
    mono = np.asarray(samples, dtype=np.float64).reshape(-1)
    if sampwidth == 1:
        pcm = np.clip(np.round(mono * 127.0 + 128.0), 0, 255).astype(np.uint8).tobytes()
    elif sampwidth == 2:
        pcm = np.clip(np.round(mono * 32767.0), -32768, 32767).astype("<i2").tobytes()
    elif sampwidth == 3:
        values = np.clip(np.round(mono * 8388607.0), -8388608, 8388607).astype(np.int32)
        unsigned = values & 0xFFFFFF
        triples = np.stack(
            [unsigned & 0xFF, (unsigned >> 8) & 0xFF, (unsigned >> 16) & 0xFF], axis=1
        ).astype(np.uint8)
        pcm = triples.tobytes()
    elif sampwidth == 4:
        pcm = np.clip(np.round(mono * 2147483647.0), -2147483648, 2147483647).astype("<i4").tobytes()
    else:
        raise ValueError("sampwidth no soportado")

    data_size = len(pcm)
    channels = 1
    byte_rate = sample_rate * channels * sampwidth
    block_align = channels * sampwidth
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + data_size,
        b"WAVE",
        b"fmt ",
        16,
        1,
        channels,
        sample_rate,
        byte_rate,
        block_align,
        sampwidth * 8,
        b"data",
        data_size,
    )
    return header + pcm


def write_wav_float32(path, samples, sample_rate=44100, sampwidth=2):
    """Escritura auxiliar de WAV PCM (útil para pruebas locales y demos)."""
    payload = _encode_wav_pcm(samples, sample_rate=sample_rate, sampwidth=sampwidth)
    with open(path, "wb") as fh:
        fh.write(payload)


# ---------------------------------------------------------------------------
# Calibración espectral (FFT) de los 5 timbres OM-84
# ---------------------------------------------------------------------------

def _to_float64(samples):
    arr = np.asarray(samples, dtype=np.float64).reshape(-1)
    if arr.size == 0:
        return arr
    return arr - np.mean(arr)


def detect_fundamental(samples, sample_rate, fmin=35.0, fmax=2000.0):
    """Detecta la fundamental por FFT + suma armónica + interpolación parabólica."""
    x = _to_float64(samples)
    n = x.size
    if n < 32 or sample_rate <= 0:
        return 0.0
    rms = float(np.sqrt(np.mean(x * x)))
    if rms < 1e-7:
        return 0.0

    window = np.hanning(n)
    spectrum = np.abs(np.fft.rfft(x * window))
    if spectrum.size < 4:
        return 0.0
    freqs = np.fft.rfftfreq(n, d=1.0 / sample_rate)

    lo = int(np.searchsorted(freqs, fmin))
    hi = int(np.searchsorted(freqs, min(fmax, sample_rate * 0.45)))
    if hi <= lo + 1:
        return 0.0

    # Puntúa cada bin candidato por la energía de sus primeros 5 armónicos.
    bins = np.arange(spectrum.size, dtype=np.int64)
    harmonic_score = np.zeros(spectrum.size, dtype=np.float64)
    for k, weight in ((1, 1.0), (2, 0.5), (3, 0.33), (4, 0.25), (5, 0.2)):
        mapped = bins * k
        valid = mapped < spectrum.size
        if not np.any(valid):
            continue
        contribution = np.zeros(spectrum.size, dtype=np.float64)
        contribution[valid] = spectrum[mapped[valid]]
        harmonic_score += weight * contribution

    candidate = lo + int(np.argmax(harmonic_score[lo:hi]))
    # Interpolación parabólica sobre la magnitud logarítmica en torno al pico elegido.
    peak_bin = candidate
    if harmonic_score[candidate] <= 0.0:
        peak_bin = lo + int(np.argmax(spectrum[lo:hi]))
    elif candidate > 0 and candidate < spectrum.size - 1:
        # Afina usando el máximo local espectral cercano al candidato si existe.
        local_start = max(lo, candidate - 1)
        local_end = min(hi, candidate + 2)
        peak_bin = local_start + int(np.argmax(spectrum[local_start:local_end]))

    f0 = float(freqs[peak_bin])
    if 0 < peak_bin < spectrum.size - 1:
        a = math.log(float(spectrum[peak_bin - 1]) + 1e-20)
        b = math.log(float(spectrum[peak_bin]) + 1e-20)
        c = math.log(float(spectrum[peak_bin + 1]) + 1e-20)
        denom = a - 2.0 * b + c
        if abs(denom) > 1e-12:
            delta = 0.5 * (a - c) / denom
            delta = max(-0.5, min(0.5, delta))
            f0 = float((peak_bin + delta) * (sample_rate / float(n)))
    if not math.isfinite(f0) or f0 < fmin or f0 > fmax:
        f0 = float(freqs[peak_bin])
    return float(f0)


def measure_harmonics(samples, sample_rate, f0):
    """Mide los coeficientes relativos c_k / c_1 (k = 1..31) con DC = 0.

    Devuelve dict {"real": [32], "imag": [32]} normalizado tal que el armónico 1
    es exactamente 0 + 1j (convención de PeriodicWave en synthEngine.js).
    """
    x = _to_float64(samples)
    n = x.size
    if n < 32 or not math.isfinite(f0) or f0 <= 0.0:
        return None
    window = np.hanning(n)
    window_sum = float(np.sum(window))
    if window_sum <= 0.0:
        return None
    indices = np.arange(n, dtype=np.float64)

    def dft_at(freq_hz):
        if freq_hz >= sample_rate * 0.5:
            return 0.0 + 0.0j
        phase = np.exp(-1j * (2.0 * math.pi * freq_hz / float(sample_rate)) * indices)
        return complex((2.0 / window_sum) * np.sum(x * window * phase))

    c1 = dft_at(f0)
    if not np.isfinite(c1.real) or not np.isfinite(c1.imag) or abs(c1) < 1e-9:
        return None

    real = [0.0] * HARMONIC_COUNT
    imag = [0.0] * HARMONIC_COUNT
    # Índice 1 = fundamental normalizada exactamente a 0 + 1j.
    real[1] = 0.0
    imag[1] = 1.0
    for k in range(2, HARMONIC_COUNT):
        ck = dft_at(k * f0)
        rel = ck / c1
        if not np.isfinite(rel.real) or not np.isfinite(rel.imag):
            return None
        real[k] = float(np.clip(rel.real, -10.0, 10.0))
        imag[k] = float(np.clip(rel.imag, -10.0, 10.0))
    return {"real": real, "imag": imag}


OM27_CHORD_FOLDER_RE = re.compile(r"^[a-g]b?(?:m|7)?$")
OM27_HARP_STEM_RE = re.compile(r"^([a-g]b?(?:m|7)?)(\d{1,2})$")


def classify_sample(path, samples_dir=None):
    """Clasifica un archivo por prefijo (chord/harp1/harp2/solo/keyboard/kbd/bass) o estructura OM-27.

    Soporta la estructura OM-27 (<raíz>/<raíz>-chord.wav y <raíz>/<raíz><0..11>.wav),
    ignorando explícitamente las subcarpetas `_raw/`, `drums/` y `rhythm/`.
    """
    path = Path(path)
    try:
        if samples_dir is not None:
            path = path.relative_to(Path(samples_dir))
    except Exception:
        pass
    folders = [part.lower() for part in path.parts[:-1]]
    # Ignora pistas sin cortar, percusión y loops de ritmo en calibración/entrenamiento.
    if any(folder in IGNORED_SAMPLE_FOLDERS for folder in folders):
        return None
    stem = (path.stem if path.suffix else path.name).lower()
    names = folders + [stem]
    for token in names:
        for prefix in CATEGORY_PREFIXES:
            if token.startswith(prefix):
                return CATEGORY_TO_TIMBRE[prefix]

    # Estructura OM-27: carpeta de acorde (ej. c, cm, c7, ebm, bb7).
    parent_folder = folders[-1] if folders else ""
    if stem.endswith("-chord"):
        return "chordOrgan"
    harp_match = OM27_HARP_STEM_RE.match(stem)
    if harp_match and OM27_CHORD_FOLDER_RE.match(parent_folder):
        note_idx = int(harp_match.group(2))
        if harp_match.group(1) == parent_folder and 0 <= note_idx <= 11:
            return "harpVoice1"
    return None


def load_samples_by_category(samples_dir=SAMPLES_DIR):
    """Lee todos los .wav válidos de samples_dir agrupados por timbre."""
    grouped = {}
    root = Path(samples_dir)
    if not root.exists():
        return grouped
    for path in sorted(root.rglob("*.wav")):
        timbre = classify_sample(path, root)
        if timbre is None:
            print("[calibrate] Aviso: se ignora '%s' (prefijo/subcarpeta no reconocido)" % path.name)
            continue
        try:
            samples, sr = read_wav_float32(path)
        except Exception as exc:
            print("[calibrate] Aviso: no se pudo leer '%s': %s" % (path.name, exc))
            continue
        if samples.size < 256:
            print("[calibrate] Aviso: '%s' es demasiado corto" % path.name)
            continue
        grouped.setdefault(timbre, []).append((samples, sr))
    return grouped


def _average_harmonics(items):
    """Promedia MAGNITUDES armónicas |c_k / c_1| para evitar cancelación destructiva de fase."""
    acc_mag = np.zeros(HARMONIC_COUNT, dtype=np.float64)
    counts = np.zeros(HARMONIC_COUNT, dtype=np.float64)
    used = 0
    for samples, sr, f0 in items:
        measured = measure_harmonics(samples, sr, f0)
        if measured is None:
            continue
        m_real = np.asarray(measured["real"], dtype=np.float64)
        m_imag = np.asarray(measured["imag"], dtype=np.float64)
        mags = np.sqrt(m_real * m_real + m_imag * m_imag)
        # Filtrar falsas detecciones de sub-octava (cuando algún armónico supera a la fundamental).
        if np.any(mags[2:min(8, HARMONIC_COUNT)] > 1.15):
            continue
        for k in range(1, HARMONIC_COUNT):
            if k * f0 < sr * 0.46 and math.isfinite(float(mags[k])):
                acc_mag[k] += mags[k]
                counts[k] += 1.0
        used += 1
    if used == 0 or counts[1] <= 0.0:
        return None
    mean_mag = np.zeros(HARMONIC_COUNT, dtype=np.float64)
    valid = counts > 0.0
    mean_mag[valid] = acc_mag[valid] / counts[valid]
    if mean_mag[1] < 1e-9 or not math.isfinite(float(mean_mag[1])):
        return None
    mean_mag = mean_mag / mean_mag[1]
    real = [0.0] * HARMONIC_COUNT
    imag = [0.0] * HARMONIC_COUNT
    imag[1] = 1.0
    for k in range(2, HARMONIC_COUNT):
        val = float(mean_mag[k])
        imag[k] = float(round(min(val, 2.0), 6)) if math.isfinite(val) and val > 0.0 else 0.0
    return {"real": real, "imag": imag}


def calibrate_harmonics(grouped_samples, harmonics_model, preserve_polyphonic_chords=True):
    """Actualiza el modelo armónico in-place con las muestras agrupadas.

    Cuando preserve_polyphonic_chords=True evita corromper `chordOrgan` promediando
    una única fundamental sobre acordes polifónicos `*-chord.wav`, manteniendo un
    perfil divide-down brillante fiel al hardware OM-84.
    Para `harpVoice1` genera además calibración multi-zona (`low`/`mid`/`high`).
    """
    updated = []
    for timbre_name, items in grouped_samples.items():
        if timbre_name not in TIMBRE_NAMES:
            continue
        if timbre_name == "chordOrgan" and preserve_polyphonic_chords:
            harmonics_model["chordOrgan"] = {
                "real": list(BRIGHT_CHORD_ORGAN["real"]),
                "imag": list(BRIGHT_CHORD_ORGAN["imag"]),
            }
            updated.append("chordOrgan")
            continue
        measured_items = []
        for samples, sr in items:
            f0 = detect_fundamental(samples, sr)
            if f0 <= 0.0:
                continue
            measured_items.append((samples, sr, f0))
        if not measured_items:
            continue
        avg = _average_harmonics(measured_items)
        if avg is None:
            continue
        harmonics_model[timbre_name] = avg
        updated.append(timbre_name)

        if timbre_name == "harpVoice1":
            zones = {"low": [], "mid": [], "high": []}
            for samples, sr, f0 in measured_items:
                if f0 < 280.0:
                    zones["low"].append((samples, sr, f0))
                elif f0 < 620.0:
                    zones["mid"].append((samples, sr, f0))
                else:
                    zones["high"].append((samples, sr, f0))
            zone_profiles = {}
            for zname in HARMONIC_ZONE_NAMES:
                zavg = _average_harmonics(zones[zname]) if zones[zname] else None
                zone_profiles[zname] = zavg if zavg is not None else {
                    "real": list(avg["real"]),
                    "imag": list(avg["imag"]),
                }
            harmonics_model["harpVoice1Zones"] = zone_profiles
            updated.append("harpVoice1Zones(low/mid/high)")

    if "autoBass" not in updated and "autoBass" not in grouped_samples:
        harmonics_model["autoBass"] = {
            "real": list(AUDIBLE_AUTO_BASS["real"]),
            "imag": list(AUDIBLE_AUTO_BASS["imag"]),
        }
        updated.append("autoBass(audible-mid)")
    voicing = harmonics_model.setdefault("voicing", {})
    for key, val in BRIGHT_VOICING_DEFAULTS.items():
        voicing[key] = val
    return updated


def load_json(path):
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def write_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(data, fh, indent=2, ensure_ascii=False)
        fh.write("\n")


# ---------------------------------------------------------------------------
# Pares de entrenamiento (sintéticos o desde muestras reales)
# ---------------------------------------------------------------------------

def synthesize_training_pair(sample_rate=NEURAL_SAMPLE_RATE, seconds=0.5, seed=84):
    """Genera un par limpio -> OM-84 sintético (saturación asimétrica + compresión).

    La señal limpia es un acorde periódico bandlimited; el objetivo añade la
    coloración analógica asimétrica que la GRU residual debe aprender.
    """
    n = max(int(sample_rate * seconds), DEFAULT_WINDOW)
    t = np.arange(n, dtype=np.float64) / float(sample_rate)
    rng = np.random.default_rng(seed)
    f0 = 220.0 + float(rng.integers(-12, 13))
    envelope = 0.78 + 0.16 * np.sin(2.0 * math.pi * 0.9 * t + 0.3)
    clean = envelope * (
        0.55 * np.sin(2.0 * math.pi * f0 * t)
        + 0.22 * np.sin(2.0 * math.pi * 2.0 * f0 * t + 0.35)
        + 0.10 * np.sin(2.0 * math.pi * 3.0 * f0 * t + 0.7)
        + 0.05 * np.sin(2.0 * math.pi * 4.0 * f0 * t + 1.1)
    )
    peak = float(np.max(np.abs(clean)))
    if peak > 1e-9:
        clean = clean / peak * 0.72
    target = np.tanh(1.55 * clean + 0.42 * clean * clean - 0.12 * clean * clean * clean) * 0.94
    return clean.astype(np.float32), target.astype(np.float32)


def _resample_linear(samples, src_sr, dst_sr):
    if src_sr == dst_sr or samples.size == 0:
        return np.asarray(samples, dtype=np.float64)
    duration = samples.size / float(src_sr)
    dst_len = max(1, int(round(duration * dst_sr)))
    src_idx = np.arange(samples.size, dtype=np.float64)
    dst_idx = np.linspace(0.0, samples.size - 1.0, dst_len, dtype=np.float64)
    return np.interp(dst_idx, src_idx, np.asarray(samples, dtype=np.float64))


def build_pair_from_real_sample(samples, sample_rate, target_sr=NEURAL_SAMPLE_RATE, max_seconds=0.5):
    """Alinea una reconstrucción armónica lineal estacionaria (k = 1..31) con la muestra real.

    La excitatriz `clean` es la reconstrucción armónica estacionaria de la fundamental
    detectada (amplitud y fase alineadas al clip real), de modo que la GRU aprenda
    únicamente el micro-residuo no lineal real (saturación suave, micro-asimetría,
    calidez transitoria) sin intentar invertir la fundamental ni inventar armónicos.
    """
    x = _resample_linear(samples, sample_rate, target_sr)
    max_len = int(max_seconds * target_sr)
    if x.size > max_len:
        x = x[:max_len]
    if x.size < 64:
        return None
    x = x - np.mean(x)
    rms = float(np.sqrt(np.mean(x * x)))
    if rms < 1e-5:
        return None
    f0 = detect_fundamental(x, target_sr)
    if f0 <= 0.0 or f0 >= target_sr * 0.45:
        return None

    n = x.size
    window = np.hanning(n)
    window_sum = float(np.sum(window))
    if window_sum <= 0.0:
        return None
    indices = np.arange(n, dtype=np.float64)
    t = indices / float(target_sr)

    phase1 = np.exp(-1j * (2.0 * math.pi * f0 / float(target_sr)) * indices)
    c1 = (2.0 / window_sum) * np.sum(x * window * phase1)
    if not np.isfinite(c1.real) or not np.isfinite(c1.imag) or abs(c1) < 1e-9:
        return None

    clean = np.zeros(n, dtype=np.float64)
    used_harmonics = 0
    for k in range(1, HARMONIC_COUNT):
        fk = k * f0
        if fk >= target_sr * 0.48:
            break
        phase = np.exp(-1j * (2.0 * math.pi * fk / float(target_sr)) * indices)
        ck = (2.0 / window_sum) * np.sum(x * window * phase)
        if not (np.isfinite(ck.real) and np.isfinite(ck.imag)):
            return None
        if abs(ck) < 1e-12:
            continue
        theta = 2.0 * math.pi * fk * t
        clean += ck.real * np.cos(theta) - ck.imag * np.sin(theta)
        used_harmonics += 1
    if used_harmonics == 0:
        return None

    peak = float(np.max(np.abs(clean)))
    if not math.isfinite(peak) or peak < 1e-9:
        return None
    if peak > 1.0:
        clean = clean / peak

    target = np.clip(x, -1.0, 1.0)
    return clean.astype(np.float32), target.astype(np.float32)


def build_training_data(samples_dir=SAMPLES_DIR, seed=84, verbose=True, max_per_category=12):
    """Devuelve (clean, target) concatenadas; cae a pares sintéticos si no hay muestras."""
    grouped = load_samples_by_category(samples_dir)
    clean_parts = []
    target_parts = []
    for timbre_name in TIMBRE_NAMES:
        items = grouped.get(timbre_name, [])
        if not items:
            continue
        if max_per_category and len(items) > max_per_category:
            idxs = np.linspace(0, len(items) - 1, max_per_category, dtype=int)
            selected = [items[int(i)] for i in idxs]
        else:
            selected = items
        for samples, sr in selected:
            # Para entrenar la etapa global se usan muestras representativas de cada timbre.
            pair = build_pair_from_real_sample(samples, sr, NEURAL_SAMPLE_RATE, max_seconds=0.5)
            if pair is None:
                continue
            clean_parts.append(pair[0])
            target_parts.append(pair[1])

    if clean_parts:
        clean = np.concatenate(clean_parts).astype(np.float32)
        target = np.concatenate(target_parts).astype(np.float32)
        if verbose:
            print("[train] Pares desde muestras reales: %.2f s (%d clips)" % (clean.size / float(NEURAL_SAMPLE_RATE), len(clean_parts)))
    else:
        clean, target = synthesize_training_pair(NEURAL_SAMPLE_RATE, seconds=0.5, seed=seed)
        if verbose:
            print("[train] Sin muestras en training/samples/: usando par sintético de 0.5 s")
    return clean, target


# ---------------------------------------------------------------------------
# Micro-GRU residual de 8 unidades: forward, BPTT truncado, Adam y estabilidad
# ---------------------------------------------------------------------------

def weights_to_params(weights_model):
    validate_neural_weights(weights_model)
    return {
        "Wz": np.asarray(weights_model["W_z"], dtype=np.float64).reshape(NEURAL_HIDDEN_SIZE),
        "Uz": np.asarray(weights_model["U_z"], dtype=np.float64).copy(),
        "bz": np.asarray(weights_model["b_z"], dtype=np.float64).reshape(NEURAL_HIDDEN_SIZE),
        "Wr": np.asarray(weights_model["W_r"], dtype=np.float64).reshape(NEURAL_HIDDEN_SIZE),
        "Ur": np.asarray(weights_model["U_r"], dtype=np.float64).copy(),
        "br": np.asarray(weights_model["b_r"], dtype=np.float64).reshape(NEURAL_HIDDEN_SIZE),
        "Wh": np.asarray(weights_model["W_h"], dtype=np.float64).reshape(NEURAL_HIDDEN_SIZE),
        "Uh": np.asarray(weights_model["U_h"], dtype=np.float64).copy(),
        "bh": np.asarray(weights_model["b_h"], dtype=np.float64).reshape(NEURAL_HIDDEN_SIZE),
        "Wd": np.asarray(weights_model["W_d"], dtype=np.float64).reshape(NEURAL_HIDDEN_SIZE),
        "bd": np.asarray(weights_model["b_d"], dtype=np.float64).reshape(1),
        "mix": np.asarray([float(weights_model["mix"])], dtype=np.float64),
    }


def params_to_weights(params, template, sample_rate=NEURAL_SAMPLE_RATE):
    def f32_list(arr):
        return [float(np.float32(v)) for v in np.asarray(arr, dtype=np.float64).reshape(-1)]

    def f32_matrix(arr, rows, cols):
        arr = np.asarray(arr, dtype=np.float64).reshape(rows, cols)
        return [[float(np.float32(v)) for v in row] for row in arr]

    return {
        "format": NEURAL_WEIGHTS_FORMAT,
        "sampleRate": int(sample_rate),
        "hiddenSize": NEURAL_HIDDEN_SIZE,
        "residual": True,
        "preGain": float(np.float32(template.get("preGain", PRE_GAIN_DEFAULT))),
        # INVARIANT: postGain fijo en 1.0 y mix acotado a MIX_SCALE_MAX (0.25) del worklet.
        "postGain": 1.0,
        "mix": float(np.float32(float(np.clip(params["mix"][0], -MIX_LIMIT, MIX_LIMIT)))),
        "W_z": f32_matrix(params["Wz"], NEURAL_HIDDEN_SIZE, 1),
        "U_z": f32_matrix(params["Uz"], NEURAL_HIDDEN_SIZE, NEURAL_HIDDEN_SIZE),
        "b_z": f32_list(params["bz"]),
        "W_r": f32_matrix(params["Wr"], NEURAL_HIDDEN_SIZE, 1),
        "U_r": f32_matrix(params["Ur"], NEURAL_HIDDEN_SIZE, NEURAL_HIDDEN_SIZE),
        "b_r": f32_list(params["br"]),
        "W_h": f32_matrix(params["Wh"], NEURAL_HIDDEN_SIZE, 1),
        "U_h": f32_matrix(params["Uh"], NEURAL_HIDDEN_SIZE, NEURAL_HIDDEN_SIZE),
        "b_h": f32_list(params["bh"]),
        "W_d": f32_matrix(params["Wd"], 1, NEURAL_HIDDEN_SIZE),
        "b_d": f32_list(params["bd"]),
    }


def _sigmoid(x):
    # Forma numéricamente estable sin overflow.
    out = np.empty_like(x, dtype=np.float64)
    pos = x >= 0.0
    out[pos] = 1.0 / (1.0 + np.exp(-x[pos]))
    exp_x = np.exp(x[~pos])
    out[~pos] = exp_x / (1.0 + exp_x)
    return out


def _make_windows(clean, target, window=DEFAULT_WINDOW):
    clean = np.asarray(clean, dtype=np.float64).reshape(-1)
    target = np.asarray(target, dtype=np.float64).reshape(-1)
    length = min(clean.size, target.size)
    n_windows = length // int(window)
    if n_windows < 1:
        raise ValueError("La señal de entrenamiento es más corta que la ventana (%d muestras)" % window)
    trim = n_windows * int(window)
    x = clean[:trim].reshape(n_windows, int(window))
    y = target[:trim].reshape(n_windows, int(window))
    return x, y


def _forward_only(params, x, y, pre_gain, post_gain, drive):
    """MSE sobre un batch (B,T) sin construir grafo."""
    B, T = x.shape
    H = NEURAL_HIDDEN_SIZE
    Wz, Uz, bz = params["Wz"], params["Uz"], params["bz"]
    Wr, Ur, br = params["Wr"], params["Ur"], params["br"]
    Wh, Uh, bh = params["Wh"], params["Uh"], params["bh"]
    Wd, bd = params["Wd"], params["bd"]
    mix = float(params["mix"][0])
    pre_scale = pre_gain * (0.5 + 1.5 * drive)

    h = np.zeros((B, H), dtype=np.float64)
    squared_error = 0.0
    for t in range(T):
        xt = x[:, t]
        xin = (xt * pre_scale)[:, None]
        z = _sigmoid(xin * Wz[None, :] + h @ Uz.T + bz[None, :])
        r = _sigmoid(xin * Wr[None, :] + h @ Ur.T + br[None, :])
        hc = np.tanh(xin * Wh[None, :] + (r * h) @ Uh.T + bh[None, :])
        h = (1.0 - z) * h + z * hc
        correction = h @ Wd + bd[0]
        pred = (xt + drive * mix * correction) * post_gain
        err = pred - y[:, t]
        squared_error += float(np.sum(err * err))
    return squared_error / float(B * T)


def _forward_backward(params, x, y, pre_gain, post_gain, drive):
    """Un paso forward + BPTT truncado sobre un batch (B,T). Devuelve (loss, grads)."""
    B, T = x.shape
    H = NEURAL_HIDDEN_SIZE
    Wz, Uz, bz = params["Wz"], params["Uz"], params["bz"]
    Wr, Ur, br = params["Wr"], params["Ur"], params["br"]
    Wh, Uh, bh = params["Wh"], params["Uh"], params["bh"]
    Wd, bd = params["Wd"], params["bd"]
    mix = float(params["mix"][0])
    pre_scale = pre_gain * (0.5 + 1.5 * drive)

    hs = np.empty((T + 1, B, H), dtype=np.float64)
    zs = np.empty((T, B, H), dtype=np.float64)
    rs = np.empty((T, B, H), dtype=np.float64)
    hcs = np.empty((T, B, H), dtype=np.float64)
    pred = np.empty((B, T), dtype=np.float64)
    hs[0] = 0.0

    for t in range(T):
        h_prev = hs[t]
        xt = x[:, t]
        xin = xt * pre_scale
        xin_col = xin[:, None]
        z = _sigmoid(xin_col * Wz[None, :] + h_prev @ Uz.T + bz[None, :])
        r = _sigmoid(xin_col * Wr[None, :] + h_prev @ Ur.T + br[None, :])
        rh = r * h_prev
        hc = np.tanh(xin_col * Wh[None, :] + rh @ Uh.T + bh[None, :])
        h_new = (1.0 - z) * h_prev + z * hc
        hs[t + 1] = h_new
        zs[t] = z
        rs[t] = r
        hcs[t] = hc
        correction = h_new @ Wd + bd[0]
        pred[:, t] = (xt + drive * mix * correction) * post_gain

    err = pred - y
    loss = float(np.mean(err * err))
    dy = (2.0 / float(B * T)) * err  # (B,T)

    grads = {
        "Wz": np.zeros_like(Wz), "Uz": np.zeros_like(Uz), "bz": np.zeros_like(bz),
        "Wr": np.zeros_like(Wr), "Ur": np.zeros_like(Ur), "br": np.zeros_like(br),
        "Wh": np.zeros_like(Wh), "Uh": np.zeros_like(Uh), "bh": np.zeros_like(bh),
        "Wd": np.zeros_like(Wd), "bd": np.zeros_like(bd), "mix": np.zeros_like(params["mix"]),
    }

    corrections = np.einsum("tbh,h->bt", hs[1:], Wd) + bd[0]
    dc = dy * (post_gain * drive * mix)  # ∂L/∂correction
    grads["mix"][0] = float(np.sum(dy * (post_gain * drive * corrections)))
    grads["Wd"] += np.einsum("bt,tbh->h", dc, hs[1:])
    grads["bd"][0] += float(np.sum(dc))

    dh_next = np.zeros((B, H), dtype=np.float64)
    for t in range(T - 1, -1, -1):
        h_prev = hs[t]
        z = zs[t]
        r = rs[t]
        hc = hcs[t]
        xt = x[:, t]
        xin = xt * pre_scale

        dh = dc[:, t][:, None] * Wd[None, :] + dh_next
        dz = dh * (hc - h_prev)
        dhc = dh * z
        dh_prev = dh * (1.0 - z)
        dah = dhc * (1.0 - hc * hc)

        rh = r * h_prev
        grads["Wh"] += dah.T @ xin
        grads["bh"] += np.sum(dah, axis=0)
        grads["Uh"] += dah.T @ rh

        d_rh = dah @ Uh
        dr = d_rh * h_prev
        dar = dr * r * (1.0 - r)
        grads["Wr"] += dar.T @ xin
        grads["br"] += np.sum(dar, axis=0)
        grads["Ur"] += dar.T @ h_prev

        daz = dz * z * (1.0 - z)
        grads["Wz"] += daz.T @ xin
        grads["bz"] += np.sum(daz, axis=0)
        grads["Uz"] += daz.T @ h_prev

        dh_next = dh_prev + d_rh * r + daz @ Uz + dar @ Ur

    # Regularización L2 suave sobre matrices y capa densa.
    for key in ("Wz", "Uz", "Wr", "Ur", "Wh", "Uh", "Wd"):
        grads[key] += WEIGHT_DECAY * params[key]

    return loss, grads


def _clip_gradients(grads, max_norm):
    total_sq = 0.0
    for value in grads.values():
        arr = np.asarray(value, dtype=np.float64)
        if not np.all(np.isfinite(arr)):
            raise RuntimeError("Gradiente no finito durante el entrenamiento")
        total_sq += float(np.sum(arr * arr))
    norm = math.sqrt(total_sq)
    if norm > max_norm and norm > 0.0:
        scale = max_norm / norm
        for key in grads:
            grads[key] = grads[key] * scale
    return norm


def _project_stability(params, limit=TRAINING_SPECTRAL_LIMIT):
    for key in ("Uz", "Ur", "Uh"):
        U = params[key]
        if not np.all(np.isfinite(U)):
            raise RuntimeError("Peso no finito en %s" % key)
        radius = spectral_radius(U)
        if radius > limit and radius > 0.0:
            params[key] = U * (limit / radius)
    for key, value in params.items():
        if not np.all(np.isfinite(value)):
            raise RuntimeError("Parámetro no finito en %s" % key)
    # El mix residual se mantiene acotado a MIX_SCALE_MAX (0.25) del worklet
    # para preservar la fundamental (micro-color analógico sin caída audible).
    params["mix"] = np.clip(params["mix"], -MIX_LIMIT, MIX_LIMIT)


def create_fallback_initial_weights():
    """Pesos iniciales suaves deterministas si no existe om84-neural-weights.json."""
    h = NEURAL_HIDDEN_SIZE
    def diag_matrix(diag_value):
        return [[diag_value if i == j else 0.0 for j in range(h)] for i in range(h)]
    return {
        "format": NEURAL_WEIGHTS_FORMAT,
        "sampleRate": NEURAL_SAMPLE_RATE,
        "hiddenSize": h,
        "residual": True,
        "preGain": PRE_GAIN_DEFAULT,
        "postGain": POST_GAIN_DEFAULT,
        "mix": MIX_DEFAULT,
        "W_z": [[0.25] for _ in range(h)],
        "U_z": diag_matrix(0.18),
        "b_z": [-0.05 if i % 2 == 0 else 0.04 for i in range(h)],
        "W_r": [[0.20] for _ in range(h)],
        "U_r": diag_matrix(0.14),
        "b_r": [0.03 if i % 2 == 0 else -0.02 for i in range(h)],
        "W_h": [[0.22] for _ in range(h)],
        "U_h": diag_matrix(0.16),
        "b_h": [0.02 if i % 2 == 0 else -0.01 for i in range(h)],
        "W_d": [[0.08 if i % 2 == 0 else -0.06 for i in range(h)]],
        "b_d": [0.01],
    }


def train_neural(clean, target, initial_weights, epochs=DEFAULT_EPOCHS, window=DEFAULT_WINDOW,
                 batch_size=DEFAULT_BATCH_SIZE, learning_rate=DEFAULT_LR, seed=84, verbose=True):
    """Entrena la GRU residual con BPTT truncado + Adam + clipping + proyección espectral."""
    validate_neural_weights(initial_weights)
    params = weights_to_params(initial_weights)
    params["mix"] = np.clip(params["mix"], -MIX_LIMIT, MIX_LIMIT)
    pre_gain = float(initial_weights.get("preGain", PRE_GAIN_DEFAULT))
    post_gain = 1.0  # INVARIANT: postGain fijo en 1.0 al exportar/entrenar
    drive = DRIVE_DEFAULT

    x_windows, y_windows = _make_windows(clean, target, window)
    n_windows = x_windows.shape[0]
    batch_size = max(1, min(int(batch_size), n_windows))

    first_order = {key: np.zeros_like(value) for key, value in params.items()}
    second_order = {key: np.zeros_like(value) for key, value in params.items()}
    step_counter = 0
    rng = np.random.default_rng(seed)
    history = []

    initial_loss = _forward_only(params, x_windows, y_windows, pre_gain, post_gain, drive)
    history.append(initial_loss)
    if verbose:
        print("[train] loss inicial = %.8f" % initial_loss)

    for epoch in range(int(epochs)):
        permutation = rng.permutation(n_windows)
        for start in range(0, n_windows, batch_size):
            batch_indices = permutation[start:start + batch_size]
            x_batch = x_windows[batch_indices]
            y_batch = y_windows[batch_indices]
            loss, grads = _forward_backward(params, x_batch, y_batch, pre_gain, post_gain, drive)
            if not math.isfinite(loss):
                raise RuntimeError("Loss no finita en la época %d" % (epoch + 1))
            _clip_gradients(grads, GRAD_CLIP_NORM)

            step_counter += 1
            bias_correction1 = 1.0 - ADAM_BETA1 ** step_counter
            bias_correction2 = 1.0 - ADAM_BETA2 ** step_counter
            for key in params:
                grad = grads[key]
                first_order[key] = ADAM_BETA1 * first_order[key] + (1.0 - ADAM_BETA1) * grad
                second_order[key] = ADAM_BETA2 * second_order[key] + (1.0 - ADAM_BETA2) * (grad * grad)
                m_hat = first_order[key] / bias_correction1
                v_hat = second_order[key] / bias_correction2
                params[key] = params[key] - learning_rate * m_hat / (np.sqrt(v_hat) + ADAM_EPS)
            _project_stability(params)

        epoch_loss = _forward_only(params, x_windows, y_windows, pre_gain, post_gain, drive)
        if not math.isfinite(epoch_loss):
            raise RuntimeError("Loss no finita al final de la época %d" % (epoch + 1))
        history.append(epoch_loss)
        if verbose:
            print("[train] época %d/%d — loss = %.8f" % (epoch + 1, int(epochs), epoch_loss))

    exported = params_to_weights(params, initial_weights, int(initial_weights.get("sampleRate", NEURAL_SAMPLE_RATE)))
    validate_neural_weights(exported)
    if max_spectral_radius(exported) >= SPECTRAL_RADIUS_MAX:
        # Garantía adicional tras el redondeo a float32: reescala si hiciera falta.
        for key in ("U_z", "U_r", "U_h"):
            matrix = np.asarray(exported[key], dtype=np.float64)
            radius = float(np.max(np.abs(np.linalg.eigvals(matrix))))
            if radius >= SPECTRAL_RADIUS_MAX:
                matrix = matrix * (TRAINING_SPECTRAL_LIMIT / radius)
                exported[key] = [[float(np.float32(v)) for v in row] for row in matrix]
        validate_neural_weights(exported)
        if max_spectral_radius(exported) >= SPECTRAL_RADIUS_MAX:
            raise RuntimeError("No se pudo garantizar radio espectral < 0.85 tras exportar")
    return exported, history


def simulate_neural(weights_model, samples, drive=DRIVE_DEFAULT, enabled=True):
    """Simulación offline fiel a neural-stage-worklet.js (para autoverificación)."""
    x = np.asarray(samples, dtype=np.float64).reshape(-1)
    out = np.empty_like(x)
    if not enabled:
        return np.clip(x, -1.5, 1.5)
    Wz = np.asarray(weights_model["W_z"], dtype=np.float64).reshape(NEURAL_HIDDEN_SIZE)
    Uz = np.asarray(weights_model["U_z"], dtype=np.float64)
    bz = np.asarray(weights_model["b_z"], dtype=np.float64).reshape(NEURAL_HIDDEN_SIZE)
    Wr = np.asarray(weights_model["W_r"], dtype=np.float64).reshape(NEURAL_HIDDEN_SIZE)
    Ur = np.asarray(weights_model["U_r"], dtype=np.float64)
    br = np.asarray(weights_model["b_r"], dtype=np.float64).reshape(NEURAL_HIDDEN_SIZE)
    Wh = np.asarray(weights_model["W_h"], dtype=np.float64).reshape(NEURAL_HIDDEN_SIZE)
    Uh = np.asarray(weights_model["U_h"], dtype=np.float64)
    bh = np.asarray(weights_model["b_h"], dtype=np.float64).reshape(NEURAL_HIDDEN_SIZE)
    Wd = np.asarray(weights_model["W_d"], dtype=np.float64).reshape(NEURAL_HIDDEN_SIZE)
    bd = float(weights_model["b_d"][0])
    pre_gain = float(weights_model["preGain"])
    post_gain = float(weights_model["postGain"])
    mix = float(weights_model["mix"])
    drive_gain = 0.5 + 1.5 * drive
    h = np.zeros(NEURAL_HIDDEN_SIZE, dtype=np.float64)
    prev_x = 0.0
    prev_y = 0.0
    for i in range(x.size):
        sample = float(x[i])
        if not math.isfinite(sample):
            h[:] = 0.0
            prev_x = 0.0
            prev_y = 0.0
            out[i] = 0.0
            continue
        xin = sample * pre_gain * drive_gain
        z = _sigmoid(xin * Wz + Uz @ h + bz)
        r = _sigmoid(xin * Wr + Ur @ h + br)
        hc = np.tanh(xin * Wh + Uh @ (r * h) + bh)
        h = (1.0 - z) * h + z * hc
        if not np.all(np.isfinite(h)):
            h[:] = 0.0
            prev_x = 0.0
            prev_y = 0.0
            out[i] = max(-1.5, min(1.5, sample))
            continue
        h = np.clip(h, -NEURAL_STATE_CLAMP, NEURAL_STATE_CLAMP)
        correction = float(Wd @ h) + bd
        y = (sample + drive * mix * correction) * post_gain
        if not math.isfinite(y):
            h[:] = 0.0
            prev_x = 0.0
            prev_y = 0.0
            out[i] = max(-1.5, min(1.5, sample))
            continue
        dc_out = y - prev_x + 0.995 * prev_y
        if not math.isfinite(dc_out):
            h[:] = 0.0
            prev_x = 0.0
            prev_y = 0.0
            out[i] = max(-1.5, min(1.5, sample))
            continue
        prev_x = y
        prev_y = dc_out
        out[i] = max(-1.5, min(1.5, dc_out))
    return out


# ---------------------------------------------------------------------------
# Sincronización de js/models/defaultModels.js desde ambos JSON
# ---------------------------------------------------------------------------

_IDENTIFIER_RE = re.compile(r"^[A-Za-z_$][A-Za-z0-9_$]*$")


def _js_number(value):
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError("Valor numérico no finito al generar JS")
        return repr(float(value))
    raise ValueError("Valor no numérico en literal JS")


def _js_string(value):
    return json.dumps(str(value), ensure_ascii=False)


def _js_key(key):
    key = str(key)
    if _IDENTIFIER_RE.match(key):
        return key
    return _js_string(key)


def _js_literal(value, indent=0):
    prefix = "  " * indent
    if isinstance(value, bool) or value is None or isinstance(value, (int, float, str)):
        if value is None:
            return "null"
        if isinstance(value, str):
            return _js_string(value)
        return _js_number(value)
    if isinstance(value, list):
        if not value:
            return "[]"
        if all(isinstance(item, (int, float)) and not isinstance(item, bool) for item in value):
            return "[" + ", ".join(_js_number(item) for item in value) + "]"
        if all(isinstance(item, list) and all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in item) for item in value):
            rows = []
            for row in value:
                rows.append("  " * (indent + 1) + "[" + ", ".join(_js_number(x) for x in row) + "]")
            return "[\n" + ",\n".join(rows) + "\n" + prefix + "]"
        items = []
        for item in value:
            items.append("  " * (indent + 1) + _js_literal(item, indent + 1))
        return "[\n" + ",\n".join(items) + "\n" + prefix + "]"
    if isinstance(value, dict):
        if not value:
            return "{}"
        items = []
        for key, item in value.items():
            items.append("  " * (indent + 1) + _js_key(key) + ": " + _js_literal(item, indent + 1))
        return "{\n" + ",\n".join(items) + "\n" + prefix + "}"
    raise ValueError("Tipo no soportado en literal JS: %r" % type(value))


def _spectral_metrics(samples, sample_rate):
    x = _to_float64(samples)
    if x.size < 64 or sample_rate <= 0:
        return 0.0, 0.0
    window = np.hanning(x.size)
    mag = np.abs(np.fft.rfft(x * window))
    freqs = np.fft.rfftfreq(x.size, d=1.0 / sample_rate)
    mag_sum = float(np.sum(mag))
    if mag_sum <= 1e-12:
        return 0.0, 0.0
    centroid = float(np.sum(freqs * mag) / mag_sum)
    power = mag * mag
    total_power = float(np.sum(power)) + 1e-18
    band_mask = (freqs >= 2000.0) & (freqs <= 8000.0)
    band_pct = 100.0 * float(np.sum(power[band_mask])) / total_power
    return centroid, band_pct


def _synth_from_harmonics(profile, f0, sample_rate=44100, duration=0.5):
    t = np.arange(int(sample_rate * duration), dtype=np.float64) / float(sample_rate)
    sig = np.zeros_like(t)
    real = profile["real"]
    imag = profile["imag"]
    for k in range(1, len(real)):
        if k * f0 >= sample_rate * 0.48:
            break
        sig += real[k] * np.cos(2.0 * math.pi * k * f0 * t) + imag[k] * np.sin(2.0 * math.pi * k * f0 * t)
    peak = float(np.max(np.abs(sig)))
    if peak > 1e-9:
        sig = sig / peak * 0.8
    return sig


def action_compare_ab(samples_dir=SAMPLES_DIR, harmonics_path=HARMONICS_PATH):
    model = load_json(harmonics_path)
    validate_harmonics_model(model)
    grouped = load_samples_by_category(samples_dir)
    if not grouped:
        print("[compare-ab] No hay muestras en '%s'" % samples_dir)
        return False
    print("[compare-ab] === Comparación Espectral A/B (Muestras Reales vs Modelo Armónico) ===")
    voicing = model.get("voicing", {})
    print("[compare-ab] voicing: chordFilterHz=%s, harpMult=%s->%s, outputHighCutHz=%s" % (
        voicing.get("chordFilterHz"),
        voicing.get("harpFilterMultStart"),
        voicing.get("harpFilterMultEnd"),
        voicing.get("outputHighCutHz"),
    ))
    for timbre in ("harpVoice1", "chordOrgan"):
        items = grouped.get(timbre, [])
        if not items:
            continue
        sample_subset = items[:min(16, len(items))]
        real_centroids, real_bands = [], []
        synth_centroids, synth_bands = [], []
        for samples, sr in sample_subset:
            c_real, b_real = _spectral_metrics(samples, sr)
            real_centroids.append(c_real)
            real_bands.append(b_real)
            f0 = detect_fundamental(samples, sr)
            if f0 <= 0.0:
                continue
            profile = model[timbre]
            if timbre == "harpVoice1" and "harpVoice1Zones" in model:
                zkey = "low" if f0 < 280.0 else ("mid" if f0 < 620.0 else "high")
                profile = model["harpVoice1Zones"][zkey]
            synth_sig = _synth_from_harmonics(profile, f0, sr, 0.4)
            c_syn, b_syn = _spectral_metrics(synth_sig, sr)
            synth_centroids.append(c_syn)
            synth_bands.append(b_syn)
        if real_centroids and synth_centroids:
            print("[compare-ab] %-12s | REAL: centroide=%7.1f Hz, 2-8kHz=%5.2f%% | MODELO: centroide=%7.1f Hz, 2-8kHz=%5.2f%%" % (
                timbre,
                float(np.mean(real_centroids)),
                float(np.mean(real_bands)),
                float(np.mean(synth_centroids)),
                float(np.mean(synth_bands)),
            ))
    return True


def _harmonics_js_block(model):
    validate_harmonics_model(model)
    timbre_names = [name for name in TIMBRE_NAMES if name in model]
    voicing = model["voicing"]
    zones = model.get("harpVoice1Zones")
    lines = [
        "  // INVARIANT: debe permanecer idéntico en valores y estructura a om84-harmonics.json.",
        "  var DEFAULT_HARMONICS = (function () {",
        "    var timbres = freezeTimbres({",
    ]
    for name in timbre_names:
        timbre = model[name]
        lines.append("      %s: {" % _js_key(name))
        lines.append("        real: %s," % _js_literal(timbre["real"]))
        lines.append("        imag: %s," % _js_literal(timbre["imag"]))
        lines.append("      },")
    lines.append("    });")
    if isinstance(zones, dict):
        lines.append("    var harpVoice1Zones = freezeTimbres({")
        for zname in HARMONIC_ZONE_NAMES:
            z = zones[zname]
            lines.append("      %s: {" % _js_key(zname))
            lines.append("        real: %s," % _js_literal(z["real"]))
            lines.append("        imag: %s," % _js_literal(z["imag"]))
            lines.append("      },")
        lines.append("    });")
    lines.append("    return Object.freeze({")
    for name in timbre_names:
        lines.append("      %s: timbres.%s," % (_js_key(name), _js_key(name)))
    if isinstance(zones, dict):
        lines.append("      harpVoice1Zones: harpVoice1Zones,")
    lines.append("      voicing: Object.freeze({")
    for key in VOICING_KEYS:
        if key in voicing:
            lines.append("        %s: %s," % (_js_key(key), _js_number(voicing[key])))
    lines.append("      }),")
    lines.append("    });")
    lines.append("  })();")
    return "\n".join(lines)


def _neural_js_block(model):
    validate_neural_weights(model)
    lines = [
        "  // INVARIANT: debe permanecer idéntico en valores y estructura a om84-neural-weights.json.",
        "  // y = x + drive * mix * dense(h_t); GRU de 8 unidades con radio espectral < 0.85.",
        "  var DEFAULT_NEURAL_WEIGHTS = (function () {",
        "    var raw = " + _js_literal(model, 2) + ";",
        "    return deepFreeze(raw);",
        "  })();",
    ]
    return "\n".join(lines)


DEFAULT_MODELS_TEMPLATE = """/*!
 * OM-84 Studio — Modelos por defecto embebidos (T2.1 + T3.1)
 *
 * Respaldo automático para ejecución offline / file://:
 *   - DEFAULT_HARMONICS: copia exacta de assets/models/om84-harmonics.json
 *   - DEFAULT_NEURAL_WEIGHTS: copia exacta de assets/models/om84-neural-weights.json
 *   - loadHarmonicsModel(url): intenta fetch(url) y cae silenciosamente a DEFAULT_HARMONICS
 *   - loadNeuralWeights(url): intenta fetch(url) y cae silenciosamente a DEFAULT_NEURAL_WEIGHTS
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniDefaultModels = { ..., loadNeuralWeights }
 *   - Node.js:   module.exports = { ..., loadNeuralWeights }
 *
 * No usa import/export ES6 para funcionar también abriendo index.html por file://.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OmniDefaultModels = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var HARMONICS_URL = 'assets/models/om84-harmonics.json';
  var HARMONIC_COUNT = 32;
  var TIMBRE_NAMES = ['chordOrgan', 'harpVoice1', 'harpVoice2', 'soloKeyboard', 'autoBass'];
  var VOICING_KEYS = [
    'chordFilterHz',
    'harpFilterMultStart',
    'harpFilterMultEnd',
    'harpFilterQ',
    'outputLowCutHz',
    'outputHighCutHz',
  ];

  function freezeTimbres(timbres) {
    Object.keys(timbres).forEach(function (name) {
      Object.freeze(timbres[name].real);
      Object.freeze(timbres[name].imag);
      Object.freeze(timbres[name]);
    });
    return Object.freeze(timbres);
  }

__DEFAULT_HARMONICS_BLOCK__

  // === Pesos neuronales GRU residual (T3.1) ==================================

  var NEURAL_WEIGHTS_URL = 'assets/models/om84-neural-weights.json';
  var NEURAL_WEIGHTS_FORMAT = 'om84-gru-rtneural-v1';
  var NEURAL_HIDDEN_SIZE = 8;

__DEFAULT_NEURAL_WEIGHTS_BLOCK__

  function deepFreeze(value) {
    if (value && typeof value === 'object') {
      Object.keys(value).forEach(function (key) {
        deepFreeze(value[key]);
      });
      Object.freeze(value);
    }
    return value;
  }

  function isFiniteMatrix(matrix, rows, cols) {
    if (!Array.isArray(matrix) || matrix.length !== rows) return false;
    for (var r = 0; r < rows; r++) {
      var row = matrix[r];
      if (!Array.isArray(row) || row.length !== cols) return false;
      for (var c = 0; c < cols; c++) {
        if (typeof row[c] !== 'number' || !Number.isFinite(row[c])) return false;
      }
    }
    return true;
  }

  function isFiniteVector(vector, length) {
    if (!Array.isArray(vector) || vector.length !== length) return false;
    for (var i = 0; i < length; i++) {
      if (typeof vector[i] !== 'number' || !Number.isFinite(vector[i])) return false;
    }
    return true;
  }

  var NEURAL_INPUT_MATRIX_KEYS = ['W_z', 'W_r', 'W_h'];
  var NEURAL_HIDDEN_MATRIX_KEYS = ['U_z', 'U_r', 'U_h'];
  var NEURAL_HIDDEN_VECTOR_KEYS = ['b_z', 'b_r', 'b_h'];

  function isValidNeuralWeights(model) {
    if (!model || typeof model !== 'object' || Array.isArray(model)) return false;
    if (model.format !== NEURAL_WEIGHTS_FORMAT) return false;
    if (model.hiddenSize !== NEURAL_HIDDEN_SIZE) return false;
    if (model.residual !== true) return false;
    if (typeof model.sampleRate !== 'number' || !Number.isFinite(model.sampleRate) || model.sampleRate <= 0) return false;
    if (typeof model.preGain !== 'number' || !Number.isFinite(model.preGain) || model.preGain <= 0) return false;
    if (typeof model.postGain !== 'number' || !Number.isFinite(model.postGain) || model.postGain <= 0) return false;
    if (typeof model.mix !== 'number' || !Number.isFinite(model.mix)) return false;

    var h = NEURAL_HIDDEN_SIZE;
    for (var i = 0; i < NEURAL_INPUT_MATRIX_KEYS.length; i++) {
      if (!isFiniteMatrix(model[NEURAL_INPUT_MATRIX_KEYS[i]], h, 1)) return false;
    }
    for (var j = 0; j < NEURAL_HIDDEN_MATRIX_KEYS.length; j++) {
      if (!isFiniteMatrix(model[NEURAL_HIDDEN_MATRIX_KEYS[j]], h, h)) return false;
    }
    for (var k = 0; k < NEURAL_HIDDEN_VECTOR_KEYS.length; k++) {
      if (!isFiniteVector(model[NEURAL_HIDDEN_VECTOR_KEYS[k]], h)) return false;
    }
    if (!isFiniteMatrix(model.W_d, 1, h)) return false;
    if (!isFiniteVector(model.b_d, 1)) return false;
    return true;
  }

  function cloneNeuralWeights(model) {
    var copy = {};
    Object.keys(model).forEach(function (key) {
      var value = model[key];
      copy[key] = Array.isArray(value)
        ? value.map(function (item) { return Array.isArray(item) ? item.slice() : item; })
        : value;
    });
    return copy;
  }

  function defaultWeightsCopy() {
    return cloneNeuralWeights(DEFAULT_NEURAL_WEIGHTS);
  }

  /**
   * Carga los pesos neuronales GRU desde `url` mediante fetch().
   * En file://, sin red o con JSON inválido devuelve una copia de DEFAULT_NEURAL_WEIGHTS.
   *
   * @param {string} [url='assets/models/om84-neural-weights.json']
   * @returns {Promise<Object>} Pesos GRU válidos (nunca rechaza).
   */
  function loadNeuralWeights(url) {
    var targetUrl = typeof url === 'string' && url.length > 0 ? url : NEURAL_WEIGHTS_URL;
    var isFileContext = false;

    try {
      if (typeof location !== 'undefined' && location && location.protocol === 'file:') {
        isFileContext = true;
      }
      if (/^file:/i.test(targetUrl)) isFileContext = true;
    } catch (err) {
      isFileContext = true;
    }

    if (isFileContext || typeof fetch !== 'function') {
      return Promise.resolve(defaultWeightsCopy());
    }

    var request;
    try {
      request = fetch(targetUrl, { cache: 'no-store' });
    } catch (err) {
      return Promise.resolve(defaultWeightsCopy());
    }

    if (!request || typeof request.then !== 'function') {
      return Promise.resolve(defaultWeightsCopy());
    }

    return request
      .then(function (response) {
        if (!response || !response.ok) throw new Error('Respuesta HTTP no válida');
        return response.json();
      })
      .then(function (data) {
        if (!isValidNeuralWeights(data)) throw new Error('Pesos neuronales inválidos');
        return data;
      })
      .catch(function () {
        // Fallback silencioso (file://, sin red o JSON corrupto): no ensuciar consola.
        return defaultWeightsCopy();
      });
  }

  function cloneHarmonics(model) {
    var copy = {};
    TIMBRE_NAMES.forEach(function (name) {
      copy[name] = {
        real: model[name].real.slice(),
        imag: model[name].imag.slice(),
      };
    });
    copy.voicing = {};
    VOICING_KEYS.forEach(function (key) {
      copy.voicing[key] = model.voicing[key];
    });
    if (model.harpVoice1Zones && typeof model.harpVoice1Zones === 'object') {
      copy.harpVoice1Zones = {};
      ['low', 'mid', 'high'].forEach(function (z) {
        if (model.harpVoice1Zones[z]) {
          copy.harpVoice1Zones[z] = {
            real: model.harpVoice1Zones[z].real.slice(),
            imag: model.harpVoice1Zones[z].imag.slice(),
          };
        }
      });
    }
    return copy;
  }

  function isValidHarmonicsModel(model) {
    if (!model || typeof model !== 'object' || Array.isArray(model)) return false;

    for (var i = 0; i < TIMBRE_NAMES.length; i++) {
      var timbre = model[TIMBRE_NAMES[i]];
      if (!timbre || typeof timbre !== 'object') return false;
      var parts = ['real', 'imag'];
      for (var p = 0; p < parts.length; p++) {
        var coeffs = timbre[parts[p]];
        if (!Array.isArray(coeffs) || coeffs.length !== HARMONIC_COUNT) return false;
        for (var c = 0; c < coeffs.length; c++) {
          if (typeof coeffs[c] !== 'number' || !Number.isFinite(coeffs[c])) return false;
        }
        if (coeffs[0] !== 0) return false;
      }
    }

    if (!model.voicing || typeof model.voicing !== 'object') return false;
    for (var v = 0; v < VOICING_KEYS.length; v++) {
      var value = model.voicing[VOICING_KEYS[v]];
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return false;
    }
    return true;
  }

  function defaultCopy() {
    return cloneHarmonics(DEFAULT_HARMONICS);
  }

  /**
   * Carga los perfiles armónicos desde `url` mediante fetch().
   * Si no hay red, falla el fetch, el JSON es inválido o el contexto es file://,
   * devuelve silenciosamente una copia de DEFAULT_HARMONICS.
   *
   * @param {string} [url='assets/models/om84-harmonics.json']
   * @returns {Promise<Object>} Modelo armónico válido (nunca rechaza).
   */
  function loadHarmonicsModel(url) {
    var targetUrl = typeof url === 'string' && url.length > 0 ? url : HARMONICS_URL;
    var isFileContext = false;

    try {
      if (typeof location !== 'undefined' && location && location.protocol === 'file:') {
        isFileContext = true;
      }
      if (/^file:/i.test(targetUrl)) isFileContext = true;
    } catch (err) {
      isFileContext = true;
    }

    if (isFileContext || typeof fetch !== 'function') {
      return Promise.resolve(defaultCopy());
    }

    var request;
    try {
      request = fetch(targetUrl, { cache: 'no-store' });
    } catch (err) {
      return Promise.resolve(defaultCopy());
    }

    if (!request || typeof request.then !== 'function') {
      return Promise.resolve(defaultCopy());
    }

    return request
      .then(function (response) {
        if (!response || !response.ok) throw new Error('Respuesta HTTP no válida');
        return response.json();
      })
      .then(function (data) {
        if (!isValidHarmonicsModel(data)) throw new Error('Modelo armónico inválido');
        return data;
      })
      .catch(function () {
        // Fallback silencioso (file://, sin red o JSON corrupto): no ensuciar consola.
        return defaultCopy();
      });
  }

  return {
    HARMONICS_URL: HARMONICS_URL,
    HARMONIC_COUNT: HARMONIC_COUNT,
    DEFAULT_HARMONICS: DEFAULT_HARMONICS,
    isValidHarmonicsModel: isValidHarmonicsModel,
    loadHarmonicsModel: loadHarmonicsModel,
    NEURAL_WEIGHTS_URL: NEURAL_WEIGHTS_URL,
    NEURAL_WEIGHTS_FORMAT: NEURAL_WEIGHTS_FORMAT,
    NEURAL_HIDDEN_SIZE: NEURAL_HIDDEN_SIZE,
    DEFAULT_NEURAL_WEIGHTS: DEFAULT_NEURAL_WEIGHTS,
    isValidNeuralWeights: isValidNeuralWeights,
    loadNeuralWeights: loadNeuralWeights,
  };
});
"""


def render_default_models(harmonics_model, neural_weights):
    validate_harmonics_model(harmonics_model)
    validate_neural_weights(neural_weights)
    text = DEFAULT_MODELS_TEMPLATE.replace(
        "__DEFAULT_HARMONICS_BLOCK__", _harmonics_js_block(harmonics_model)
    ).replace(
        "__DEFAULT_NEURAL_WEIGHTS_BLOCK__", _neural_js_block(neural_weights)
    )
    if "__DEFAULT_" in text:
        raise RuntimeError("Placeholder sin reemplazar en defaultModels.js")
    return text


def sync_defaults(harmonics_path=HARMONICS_PATH, weights_path=WEIGHTS_PATH, out_path=DEFAULT_MODELS_PATH):
    harmonics_model = load_json(harmonics_path)
    neural_weights = load_json(weights_path)
    text = render_default_models(harmonics_model, neural_weights)
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)
    return out_path


# ---------------------------------------------------------------------------
# Acciones de alto nivel
# ---------------------------------------------------------------------------

def load_initial_weights():
    if WEIGHTS_PATH.exists():
        try:
            model = load_json(WEIGHTS_PATH)
            validate_neural_weights(model)
            if max_spectral_radius(model) < SPECTRAL_RADIUS_MAX:
                return model
            print("[train] Aviso: pesos iniciales con radio espectral >= 0.85; se proyectan")
            for key in ("U_z", "U_r", "U_h"):
                matrix = np.asarray(model[key], dtype=np.float64)
                radius = float(np.max(np.abs(np.linalg.eigvals(matrix))))
                if radius >= SPECTRAL_RADIUS_MAX:
                    matrix = matrix * (TRAINING_SPECTRAL_LIMIT / radius)
                    model[key] = [[float(np.float32(v)) for v in row] for row in matrix]
            return model
        except Exception as exc:
            print("[train] Aviso: no se pudieron leer los pesos previos (%s); usando base" % exc)
    return create_fallback_initial_weights()


def action_calibrate_harmonics(samples_dir=SAMPLES_DIR, harmonics_path=HARMONICS_PATH):
    try:
        model = load_json(harmonics_path)
        for tname in TIMBRE_NAMES:
            if tname in model:
                model[tname] = _pad_harmonics(model[tname], HARMONIC_COUNT)
        if isinstance(model.get("harpVoice1Zones"), dict):
            for zname in HARMONIC_ZONE_NAMES:
                if zname in model["harpVoice1Zones"]:
                    model["harpVoice1Zones"][zname] = _pad_harmonics(model["harpVoice1Zones"][zname], HARMONIC_COUNT)
        validate_harmonics_model(model)
    except Exception as exc:
        print("[calibrate] Error: no se pudo cargar '%s': %s" % (harmonics_path, exc))
        return False
    grouped = load_samples_by_category(samples_dir)
    if not grouped:
        print("[calibrate] No hay muestras utilizables en '%s'; se conserva om84-harmonics.json" % samples_dir)
        return False
    updated = calibrate_harmonics(grouped, model)
    if not updated:
        print("[calibrate] No se pudo calibrar ningún timbre; se conserva om84-harmonics.json")
        return False
    validate_harmonics_model(model)
    write_json(harmonics_path, model)
    print("[calibrate] Timbres recalibrados: %s" % ", ".join(updated))
    return True


def action_train_neural(samples_dir=SAMPLES_DIR, weights_path=WEIGHTS_PATH, epochs=DEFAULT_EPOCHS,
                        window=DEFAULT_WINDOW, batch_size=DEFAULT_BATCH_SIZE,
                        learning_rate=DEFAULT_LR, seed=84):
    initial_weights = load_initial_weights()
    clean, target = build_training_data(samples_dir, seed=seed, verbose=True)
    trained, history = train_neural(
        clean,
        target,
        initial_weights,
        epochs=epochs,
        window=window,
        batch_size=batch_size,
        learning_rate=learning_rate,
        seed=seed,
        verbose=True,
    )
    validate_neural_weights(trained)
    write_json(weights_path, trained)
    print(
        "[train] Pesos exportados a %s (loss %.8f -> %.8f, radio espectral max %.4f)"
        % (weights_path, history[0], history[-1], max_spectral_radius(trained))
    )
    return True


# ---------------------------------------------------------------------------
# Modo --demo-self-test (sin escribir archivos del proyecto)
# ---------------------------------------------------------------------------

def _make_wav_bytes(samples, sample_rate=44100, sampwidth=2):
    return io.BytesIO(_encode_wav_pcm(samples, sample_rate=sample_rate, sampwidth=sampwidth))


def demo_self_test():
    print("[demo] OM-84 neural pipeline self-test (sin modificar archivos reales)")
    rng = np.random.default_rng(7)

    # 1. Lectura WAV 16-bit y 24-bit en memoria.
    tone = rng.uniform(-0.8, 0.8, 4096)
    for width, tolerance in ((2, 1.0 / 32768.0 * 2.0), (3, 1.0 / 8388608.0 * 2.0)):
        wav_buffer = _make_wav_bytes(tone, 44100, width)
        decoded, sr = read_wav_float32(wav_buffer)
        assert sr == 44100, "sample rate WAV incorrecto"
        assert decoded.dtype == np.float32, "salida WAV debe ser float32"
        assert decoded.size == tone.size, "tamaño WAV incorrecto"
        max_err = float(np.max(np.abs(decoded.astype(np.float64) - tone)))
        assert max_err <= tolerance, "error de cuantización WAV %d-bit: %g" % (width * 8, max_err)
    print("[demo] WAV 16-bit/24-bit -> float32: OK")

    # 2. Clasificación por prefijo/subcarpeta.
    expected_classes = {
        "chord_C.wav": "chordOrgan",
        "harp1_A.wav": "harpVoice1",
        "harp2_A.wav": "harpVoice2",
        "solo_01.wav": "soloKeyboard",
        "bass_E.wav": "autoBass",
        "carpeta/chord/test.wav": "chordOrgan",
        "keyboard/kbd-C3.wav": "soloKeyboard",
        "kbd-G5.wav": "soloKeyboard",
        "drums/kicks/kick_01_solo.wav": None,
        "_raw/Om - C Mayor Chord.wav": None,
        "rhythm/loop_01.wav": None,
        "otro.wav": None,
    }
    for name, expected in expected_classes.items():
        got = classify_sample(Path("samples") / name, Path("samples"))
        assert got == expected, "clasificación incorrecta para %s: %r" % (name, got)
    print("[demo] Clasificación de muestras: OK")

    # 3. Detección de fundamental y extracción de 32 coeficientes armónicos.
    sr = NEURAL_SAMPLE_RATE
    n_test = sr // 2
    t = np.arange(n_test, dtype=np.float64) / float(sr)
    f0_true = 220.0
    test_signal = (
        0.6 * np.sin(2.0 * math.pi * f0_true * t)
        + 0.24 * np.sin(2.0 * math.pi * 2.0 * f0_true * t - 0.5)
        + 0.10 * np.sin(2.0 * math.pi * 3.0 * f0_true * t + 0.8)
        + 0.04 * np.sin(2.0 * math.pi * 4.0 * f0_true * t + 0.2)
    ).astype(np.float32)
    f0_est = detect_fundamental(test_signal, sr)
    assert abs(f0_est - f0_true) < 0.5, "fundamental estimada incorrecta: %.3f" % f0_est
    measured = measure_harmonics(test_signal, sr, f0_est)
    assert measured is not None, "measure_harmonics devolvió None"
    assert len(measured["real"]) == HARMONIC_COUNT and len(measured["imag"]) == HARMONIC_COUNT
    assert measured["real"][0] == 0.0 and measured["imag"][0] == 0.0
    assert measured["real"][1] == 0.0 and measured["imag"][1] == 1.0
    h2 = complex(measured["real"][2], measured["imag"][2])
    h3 = complex(measured["real"][3], measured["imag"][3])
    assert abs(abs(h2) - 0.4) < 0.03, "armónico 2 incorrecto: %r" % h2
    assert abs(abs(h3) - (0.10 / 0.6)) < 0.03, "armónico 3 incorrecto: %r" % h3
    print("[demo] Fundamental %.2f Hz y armónicos 32 coef.: OK" % f0_est)

    # 4. Calibración sobre modelo en memoria (sin tocar assets/models).
    try:
        harmonics_model = load_json(HARMONICS_PATH)
        validate_harmonics_model(harmonics_model)
    except Exception:
        harmonics_model = None
    if harmonics_model is not None:
        grouped = {"chordOrgan": [(test_signal, sr)]}
        updated = calibrate_harmonics(grouped, json.loads(json.dumps(harmonics_model)))
        assert "chordOrgan" in updated, "calibrate_harmonics no actualizó chordOrgan"
    print("[demo] Calibración de armónicos en memoria: OK")

    # 5. Entrenamiento de 3 épocas sobre audio sintético de 0.5 s (sin NaN, converge).
    initial_weights = load_initial_weights()
    clean, target = synthesize_training_pair(sr, seconds=0.5, seed=84)
    trained, history = train_neural(
        clean,
        target,
        initial_weights,
        epochs=3,
        window=256,
        batch_size=32,
        learning_rate=0.02,
        seed=84,
        verbose=True,
    )
    assert all(math.isfinite(v) for v in history), "historial de loss con NaN/Inf"
    assert history[-1] < history[0], (
        "el entrenamiento demo no redujo el loss (%.8f -> %.8f)" % (history[0], history[-1])
    )
    assert max_spectral_radius(trained) < SPECTRAL_RADIUS_MAX, "radio espectral >= 0.85"
    validate_neural_weights(trained)
    simulated = simulate_neural(trained, clean)
    assert np.all(np.isfinite(simulated)), "simulación con valores no finitos"
    assert float(np.max(np.abs(simulated))) <= 1.5, "simulación fuera de NEURAL_OUT_CLAMP"
    print("[demo] Entrenamiento 3 épocas y estabilidad: OK (%.8f -> %.8f)" % (history[0], history[-1]))

    # 6. Generación de defaultModels.js en memoria.
    if harmonics_model is not None:
        rendered = render_default_models(json.loads(json.dumps(harmonics_model)), trained)
    else:
        # Modelo armónico sintético mínimo válido si faltase el archivo real.
        synthetic = {}
        for name in TIMBRE_NAMES:
            synthetic[name] = {
                "real": [0.0] * HARMONIC_COUNT,
                "imag": [0.0] + [1.0] + [0.0] * (HARMONIC_COUNT - 2),
            }
        synthetic["voicing"] = {
            "chordFilterHz": 1800,
            "harpFilterMultStart": 7,
            "harpFilterMultEnd": 1.8,
            "harpFilterQ": 2.2,
            "outputLowCutHz": 20,
            "outputHighCutHz": 12000,
        }
        rendered = render_default_models(synthetic, trained)
    for marker in ("DEFAULT_HARMONICS", "DEFAULT_NEURAL_WEIGHTS", "loadNeuralWeights", "OmniDefaultModels"):
        assert marker in rendered, "defaultModels generado sin marcador %s" % marker
    assert "__DEFAULT_" not in rendered, "placeholder sin reemplazar en defaultModels"
    print("[demo] Sincronización defaultModels.js en memoria: OK")

    print("DEMO SELF-TEST: PASS")
    return True


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def parse_args(argv):
    parser = argparse.ArgumentParser(
        description="OM-84 Studio — Calibración FFT y entrenamiento GRU en numpy puro"
    )
    parser.add_argument("--calibrate-harmonics", action="store_true", help="Calibrar assets/models/om84-harmonics.json desde training/samples/")
    parser.add_argument("--train-neural", action="store_true", help="Entrenar y exportar assets/models/om84-neural-weights.json")
    parser.add_argument("--sync-defaults", action="store_true", help="Regenerar js/models/defaultModels.js desde ambos JSON")
    parser.add_argument("--compare-ab", action="store_true", help="Comparar centroide espectral y brillo 2–8 kHz vs muestras reales")
    parser.add_argument("--demo-self-test", action="store_true", help="Autoverificación en memoria sin escribir archivos")
    parser.add_argument("--samples-dir", default=str(SAMPLES_DIR), help="Directorio de muestras WAV (por defecto training/samples)")
    parser.add_argument("--epochs", type=int, default=DEFAULT_EPOCHS, help="Épocas de entrenamiento (por defecto %d)" % DEFAULT_EPOCHS)
    parser.add_argument("--window", type=int, default=DEFAULT_WINDOW, help="Longitud de ventana BPTT (por defecto %d)" % DEFAULT_WINDOW)
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE, help="Tamaño de batch (por defecto %d)" % DEFAULT_BATCH_SIZE)
    parser.add_argument("--lr", type=float, default=DEFAULT_LR, help="Learning rate de Adam (por defecto %s)" % DEFAULT_LR)
    parser.add_argument("--seed", type=int, default=84, help="Semilla determinista")
    args = parser.parse_args(argv)

    if args.epochs < 1:
        parser.error("--epochs debe ser >= 1")
    if args.window < 2:
        parser.error("--window debe ser >= 2")
    if args.batch_size < 1:
        parser.error("--batch-size debe ser >= 1")
    if not math.isfinite(args.lr) or args.lr <= 0.0:
        parser.error("--lr debe ser un número positivo")
    return args


def main(argv=None):
    args = parse_args(sys.argv[1:] if argv is None else argv)

    if args.demo_self_test:
        try:
            demo_self_test()
        except Exception as exc:
            print("DEMO SELF-TEST: FAIL — %s" % exc)
            return 1
        return 0

    calibrate = args.calibrate_harmonics
    train = args.train_neural
    sync = args.sync_defaults
    compare_ab = args.compare_ab
    if not (calibrate or train or sync or compare_ab):
        calibrate = train = sync = True

    try:
        if calibrate:
            action_calibrate_harmonics(Path(args.samples_dir), HARMONICS_PATH)
        if train:
            # Si --calibrate-harmonics no tocó el archivo (sin muestras), entrena con el actual.
            action_train_neural(
                samples_dir=Path(args.samples_dir),
                weights_path=WEIGHTS_PATH,
                epochs=args.epochs,
                window=args.window,
                batch_size=args.batch_size,
                learning_rate=args.lr,
                seed=args.seed,
            )
        if sync:
            path = sync_defaults(HARMONICS_PATH, WEIGHTS_PATH, DEFAULT_MODELS_PATH)
            print("[sync] js/models/defaultModels.js actualizado desde ambos JSON (%s)" % path)
        if compare_ab:
            action_compare_ab(Path(args.samples_dir), HARMONICS_PATH)
    except Exception as exc:
        print("Error: %s" % exc)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
