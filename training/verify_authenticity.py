#!/usr/bin/env python3
"""OM-84 Studio — Verificador de Autenticidad Sonora (T18.5 / T19.4).

Script Python 3 + NumPy puro, de solo lectura, que valida la calibración de
Fases 18–19 contra los coeficientes vivos de `js/audio/circuitModels.js` y
`js/audio/rhythmEngine.js` (extraídos con `node -e`) y, cuando existen samples
locales en `training/samples/`, contra las grabaciones reales OM-84 y OM-27.

Comprobaciones SIEMPRE activas (con o sin samples):
  1. Estabilidad IIR: todos los polos de todas las etapas quedan dentro del
     círculo unitario (a[0] normalizado, coeficientes finitos).
  2. `DRUM_SPECS`: BD in [80, 90] Hz, SD in [240, 280] Hz, CL in [1950, 2100] Hz,
     CY in [140, 220] ms, HH in [28, 55] ms en ambos perfiles.
  3. Bandas reales de hardware `C7 h2` (4186 Hz) por perfil/zona de diodo:
     OM-84 V1 [-33.0, -21.0] dB, OM-84 V2 [-25.0, -16.5] dB,
     OM-27 [-27.0, -18.5] dB.
  4. Contrato `Q10` anti-fase en V1 (`q10LowShelfDepthDb > 0`,
     `q10LcGainDepthDb < 0`, `q10FreqDepthHz = q10AmpDepth = 0`) con relación
     LowShelf/Peaking > +8 dB en 261 Hz, > +2 dB en 1046 Hz y < -3.5 dB en
     1650 Hz, y envolvente cóncava `V_cap - V_be` (cuerpo > -4.5 dB a 250 ms,
     cola -30..-18 dB a 1.5 s).
  5. Límites temporales A/B: ventanas en segundos (p. ej. 0.190 s) se
     convierten a fracción [0, 1] de la duración real del WAV (nunca se
     interpretan como fracción 0.190).

Comprobaciones A/B con samples reales (cuando existen):
  - OM-84 acorde C (80 Hz–18 kHz): MAE <= 3.0 dB.
  - OM-27 acorde C (40 Hz–5.12 kHz): MAE <= 2.5 dB.
  - OM-84 Keyboard SOLO (C3, C4, C5, G5, h2..h5): MAE <= 2.5 dB.
  - OM-84 Auto-Bass C2 (h3, h5, h7, h9): MAE <= 2.5 dB.
  - OM-27 SonicStrings (C4, C5, C6, C7 con zonas 0.92/0.68/0.44, h2..h4): MAE <= 2.5 dB.
  - OM-84 Voice 2 (C4 ventana limpia 0..190 ms + C5, C6, C7, h2..h5): MAE <= 2.5 dB.
  - OM-84 Voice 1 (C4, C5, C6, C7, respuesta media estado A/B, h2..h4): MAE <= 3.5 dB.

Uso:
    python -B -m py_compile training/verify_authenticity.py
    python -B training/verify_authenticity.py

Sale con código 0 solo si todas las comprobaciones activas pasan.
"""

from __future__ import annotations

import json
import math
import struct
import subprocess
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SAMPLES_DIR = ROOT / "training" / "samples"
OM84_DIR = SAMPLES_DIR / "Omnichord om-84"
OM27_DIR = SAMPLES_DIR / "Omnichord om-27"
HARMONICS_JSON = ROOT / "assets" / "models" / "om84-harmonics.json"

# Niveles y ganancias de mezcla de `js/audio/synthEngine.js` (solo afectan al
# balance relativo entre voces/buses; los coeficientes de filtro salen en vivo
# de circuitModels.js). Mantener sincronizados si cambian en T18.x.
SYNTH = {
    "chord_note_level": 0.62,       # CHORD_NOTE_LEVEL
    "chord_bass_level": 0.72,       # CHORD_BASS_LEVEL
    "om27_bleed_gain": 0.055,       # OM27_M747_BLEED_GAIN
    "solo_note_level": 0.18,        # SOLO_NOTE_LEVEL
    "bass_note_level": 0.65,        # BASS_NOTE_LEVEL
    "bus_chord": 0.65,              # DEFAULT_BUS_VOLUMES.chord
    "bus_harp": 0.78,               # DEFAULT_BUS_VOLUMES.harp
    "bus_solo": 0.78,               # DEFAULT_BUS_VOLUMES.solo
    "bus_bass": 0.80,               # DEFAULT_BUS_VOLUMES.bass
    "solo_makeup": 0.92,            # soloMakeup en constructor
    "chord_om27_mult": 1.05,        # _rebuildProfileChains sección 1
    "chord_bass_om84_mult": 1.02,   # _rebuildProfileChains sección 2
    "chord_bass_om27_mult": 0.82,   # _rebuildProfileChains sección 2
    "auto_bass_mult": 0.70,         # _rebuildProfileChains sección 2b
}

PROFILE_FS = {"om84": 48000, "om27": 44100}
PROFILE_DIRS = {"om84": OM84_DIR, "om27": OM27_DIR}

# Umbral dinámico del A/B armónico OM-27 SonicStrings: se comparan h2..h4
# mientras el modelo prediga un nivel audible >= -35 dB respecto a la fundamental
# (por debajo de ese piso el armónico queda fuera del rango calibrado de campana).
HARP27_MODEL_FLOOR_DB = -35.0
CHORD_BAND_FLOOR_DB = -45.0


# ---------------------------------------------------------------------------
# Extracción de datos vivos desde el JS
# ---------------------------------------------------------------------------

def _run_node_json(script: str):
    result = subprocess.run(
        ["node", "-e", script],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    if result.returncode != 0:
        raise RuntimeError("node -e falló: " + (result.stderr or result.stdout).strip())
    return json.loads(result.stdout.strip())


def extract_live_coeffs():
    script = """
const cm = require('./js/audio/circuitModels.js');
function prof(p, fs) {
  return {
    chord: cm.computePassiveChordCoeffs(p, fs),
    bass: cm.computePassiveBassCoeffs(p, fs),
    solo: cm.computeSoloKeyboardCoeffs(p, fs),
    harp1: cm.computeHarpVoice1Coeffs(fs),
    harp2: cm.computeHarpVoice2Coeffs(p, fs),
    master: cm.computeMasterStageCoeffs(p, fs),
  };
}
console.log(JSON.stringify({
  om84: prof('om84', 48000),
  om27: prof('om27', 44100),
  diodeEnvOm84: cm.computeDiodeEnvelopePoints(0.78, 0.16, 0.07),
  diodeEnvOm27: cm.computeDiodeEnvelopePoints(1.42, 0.15, 0.06),
  electricSpecs: cm.HARP_ELECTRIC_SPECS,
}));
"""
    return _run_node_json(script)


def extract_drum_specs():
    script = "const r = require('./js/audio/rhythmEngine.js'); console.log(JSON.stringify(r.DRUM_SPECS));"
    return _run_node_json(script)


def load_voicing():
    try:
        data = json.loads(HARMONICS_JSON.read_text(encoding="utf-8"))
        voicing = data.get("voicing", {}) if isinstance(data, dict) else {}
    except Exception:
        voicing = {}
    return {
        "outputLowCutHz": float(voicing.get("outputLowCutHz", 25.0)),
        "outputHighCutHz": float(voicing.get("outputHighCutHz", 16000.0)),
    }


# ---------------------------------------------------------------------------
# Utilidades DSP
# ---------------------------------------------------------------------------

def chain_response(spec, freqs, fs, makeup=None):
    """Respuesta compleja H(f) de una cadena de etapas IIR + makeup."""
    z = np.exp(-2j * np.pi * np.asarray(freqs, dtype=np.float64) / float(fs))
    h = np.ones_like(z, dtype=np.complex128)
    for stage in spec["stages"]:
        b = np.asarray(stage["b"], dtype=np.float64)
        a = np.asarray(stage["a"], dtype=np.float64)
        num = np.zeros_like(z)
        den = np.zeros_like(z)
        for i, coeff in enumerate(b):
            num += coeff * (z ** i)
        for i, coeff in enumerate(a):
            den += coeff * (z ** i)
        h *= num / den
    gain = spec.get("makeupGain", 1.0) if makeup is None else makeup
    return h * float(gain)


def chain_mag(spec, freq, fs, makeup=None):
    return float(abs(chain_response(spec, [freq], fs, makeup)[0]))


def biquad_mag(b, a, freq, fs):
    """Magnitud de un biquad RBJ/Web Audio en `freq` Hz."""
    w = 2.0 * math.pi * float(freq) / float(fs)
    z = complex(math.cos(w), -math.sin(w))
    num = b[0] + b[1] * z + b[2] * z * z
    den = a[0] + a[1] * z + a[2] * z * z
    return float(abs(num / (den + 1e-30)))


def peaking_mag(freq, center_hz, q, gain_db, fs):
    """Respuesta de un peaking EQ RBJ (misma convención que Web Audio)."""
    A = 10.0 ** (float(gain_db) / 40.0)
    w0 = 2.0 * math.pi * float(center_hz) / float(fs)
    alpha = math.sin(w0) / (2.0 * max(float(q), 1e-6))
    c = math.cos(w0)
    b = [1.0 + alpha * A, -2.0 * c, 1.0 - alpha * A]
    a = [1.0 + alpha / A, -2.0 * c, 1.0 - alpha / A]
    return biquad_mag(b, a, freq, fs)


def lowshelf_mag(freq, center_hz, gain_db, fs, q=0.70710678):
    """Respuesta de un low-shelf RBJ (misma convención que Web Audio)."""
    A = 10.0 ** (float(gain_db) / 40.0)
    w0 = 2.0 * math.pi * float(center_hz) / float(fs)
    alpha = math.sin(w0) / (2.0 * max(float(q), 1e-6))
    c = math.cos(w0)
    s = 2.0 * math.sqrt(A) * alpha
    b = [
        A * ((A + 1.0) - (A - 1.0) * c + s),
        2.0 * A * ((A - 1.0) - (A + 1.0) * c),
        A * ((A + 1.0) - (A - 1.0) * c - s),
    ]
    a = [
        (A + 1.0) + (A - 1.0) * c + s,
        -2.0 * ((A - 1.0) + (A + 1.0) * c),
        (A + 1.0) + (A - 1.0) * c - s,
    ]
    return biquad_mag(b, a, freq, fs)


def envelope_gain_at(envelope, time_sec):
    """Interpola linealmente los 9 puntos de `computeDiodeEnvelopePoints`."""
    points = envelope.get("points", []) if isinstance(envelope, dict) else []
    if not points:
        return 0.0
    if time_sec <= points[0]["timeSec"]:
        return float(points[0]["gain"])
    prev_t = float(points[0]["timeSec"])
    prev_g = float(points[0]["gain"])
    for point in points[1:]:
        t = float(point["timeSec"])
        g = float(point["gain"])
        if time_sec <= t:
            span = t - prev_t
            if span <= 1e-12:
                return g
            ratio = (time_sec - prev_t) / span
            return prev_g + ratio * (g - prev_g)
        prev_t = t
        prev_g = g
    return prev_g


def stage_is_stable(stage):
    a = np.asarray(stage.get("a", []), dtype=np.float64)
    b = np.asarray(stage.get("b", []), dtype=np.float64)
    if a.size < 1 or b.size < 1:
        return False
    if not (np.all(np.isfinite(a)) and np.all(np.isfinite(b))):
        return False
    if abs(a[0]) < 1e-12:
        return False
    poles = np.roots(a)
    if poles.size == 0 or not np.all(np.isfinite(poles)):
        return False
    return bool(np.max(np.abs(poles)) < 1.0 - 1e-9)


def one_pole(fc_hz, fs, kind):
    wc = 2.0 * fs * math.tan(math.pi * min(fc_hz, fs * 0.48) / fs)
    k = 2.0 * fs
    a0 = k + wc
    if kind == "lp":
        b = [wc / a0, wc / a0]
    else:
        b = [k / a0, -k / a0]
    return {"b": b, "a": [1.0, (wc - k) / a0]}


def cmos_partials(midi, duty, fs, weight, harmonics=64):
    f0 = 440.0 * (2.0 ** ((midi - 69.0) / 12.0))
    out = []
    for k in range(1, harmonics):
        amp = abs(math.sin(math.pi * k * duty)) / k
        if amp < 1e-9:
            continue
        freq = f0 * k
        if freq > fs * 0.45:
            break
        out.append((freq, amp * weight, (k * 0.37 + midi * 0.11) % (2.0 * math.pi)))
    return out


def synth_partials(partials, n_samples, fs):
    t = np.arange(n_samples, dtype=np.float64) / float(fs)
    x = np.zeros(n_samples, dtype=np.float64)
    for freq, amp, phase in partials:
        if freq >= fs * 0.47:
            continue
        x += amp * np.sin(2.0 * math.pi * freq * t + phase)
    return x


def load_wav(path):
    """Lee WAV PCM 16/24/32-bit o IEEE float 32/64-bit; mezcla a mono."""
    data = Path(path).read_bytes()
    pos = 12
    fmt = channels = sample_rate = bits = 0
    audio = b""
    while pos + 8 <= len(data):
        cid = data[pos:pos + 4]
        size = struct.unpack_from("<I", data, pos + 4)[0]
        pos += 8
        if cid == b"fmt ":
            fmt, channels, sample_rate, _, _, bits = struct.unpack_from("<HHIIHH", data, pos)
        elif cid == b"data":
            audio = data[pos:pos + size]
        pos += size + (size & 1)
    if fmt == 3 and bits == 32:
        x = np.frombuffer(audio, "<f4").astype(np.float64)
    elif fmt == 3 and bits == 64:
        x = np.frombuffer(audio, "<f8").astype(np.float64)
    elif bits == 16:
        x = np.frombuffer(audio, "<i2").astype(np.float64) / 32768.0
    elif bits == 24:
        raw = np.frombuffer(audio, dtype=np.uint8).reshape(-1, 3)
        v = (raw[:, 0].astype(np.int32)
             | (raw[:, 1].astype(np.int32) << 8)
             | (raw[:, 2].astype(np.int32) << 16))
        v = np.where(v & 0x800000, v - 0x1000000, v)
        x = v.astype(np.float64) / 8388608.0
    elif bits == 32:
        x = np.frombuffer(audio, "<i4").astype(np.float64) / 2147483648.0
    else:
        raise ValueError("Formato WAV no soportado: fmt=%s bits=%s" % (fmt, bits))
    if channels > 1:
        x = x.reshape(-1, channels).mean(axis=1)
    return sample_rate, x


def end_fraction_for_seconds(x_or_len, sr, seconds):
    """Convierte un límite en segundos a fracción [0, 1] de la duración del WAV."""
    n = x_or_len if isinstance(x_or_len, int) else len(x_or_len)
    if n <= 0 or sr <= 0:
        return 0.0
    if seconds <= 0:
        return 0.0
    duration = float(n) / float(sr)
    return max(0.0, min(1.0, float(seconds) / duration))


def check_temporal_windows():
    """Prueba de límites temporales: 0.190 s no puede tratarse como fracción 0.190."""
    sr = 48000
    n = 2 * sr
    frac = end_fraction_for_seconds(n, sr, 0.190)
    expected = 0.190 * sr / n
    problems = []
    if abs(frac - expected) > 1e-12:
        problems.append("190 ms devolvió %.9f (esperado %.9f)" % (frac, expected))
    if not (0.0 < frac < 0.12):
        problems.append("190 ms sobre 2.0 s dio fracción %.4f fuera de rango" % frac)
    if abs(end_fraction_for_seconds(n, sr, 0.0)) > 1e-12:
        problems.append("0 s debe dar fracción 0")
    if abs(end_fraction_for_seconds(n, sr, 5.0) - 1.0) > 1e-12:
        problems.append("más allá de la duración debe clampear a 1.0")
    detail = "190 ms / 2.0 s => fracción %.4f (esperado %.4f), clamp [0, 1] OK" % (frac, expected)
    if problems:
        return False, "; ".join(problems)
    return True, detail


def harmonic_levels_db(x, sr, f0, orders, a=0.0, b=1.0, tol_rel=0.02):
    """Niveles en dB de los armónicos `orders` (relativos a h1) por pico FFT."""
    i0 = int(len(x) * a)
    i1 = max(i0 + 16, int(len(x) * b))
    seg = x[i0:i1]
    window = np.hanning(len(seg))
    sp = np.abs(np.fft.rfft(seg * window))
    freqs = np.fft.rfftfreq(len(seg), 1.0 / float(sr))
    vals = []
    for k in orders:
        center = f0 * k
        mask = (freqs >= center * (1.0 - tol_rel)) & (freqs <= center * (1.0 + tol_rel))
        vals.append(float(sp[mask].max()) if np.any(mask) else 1e-15)
    vals = np.asarray(vals, dtype=np.float64)
    return 20.0 * np.log10(vals / (vals[0] + 1e-15) + 1e-15)


def band_levels(sp, freqs, edges):
    out = []
    for i in range(len(edges) - 1):
        mask = (freqs >= edges[i]) & (freqs < edges[i + 1])
        out.append(float(np.sqrt(np.sum(sp[mask] ** 2))) if np.any(mask) else 0.0)
    return np.asarray(out, dtype=np.float64)


# ---------------------------------------------------------------------------
# Comprobaciones siempre activas
# ---------------------------------------------------------------------------

def check_stability(coeffs):
    chains = 0
    stages = 0
    unstable = []
    for profile in ("om84", "om27"):
        for name, spec in coeffs[profile].items():
            chains += 1
            for idx, stage in enumerate(spec.get("stages", [])):
                stages += 1
                if not stage_is_stable(stage):
                    unstable.append("%s.%s[%d]" % (profile, name, idx))
    if unstable:
        return False, "polos fuera del círculo unitario: " + ", ".join(unstable)
    return True, "%d cadenas / %d etapas IIR estables (|polo| < 1)" % (chains, stages)


def check_drum_specs(drums):
    rules = [
        ("BD", "kickEndHz", 80.0, 90.0, "Hz"),
        ("SD", "snareEndHz", 240.0, 280.0, "Hz"),
        ("CL", "claveEndHz", 1950.0, 2100.0, "Hz"),
        ("CY", "hatOpenDecaySec", 0.140, 0.220, "s"),
        ("HH", "hatClosedDecaySec", 0.028, 0.055, "s"),
    ]
    problems = []
    summary = []
    for profile in ("om84", "om27"):
        spec = drums.get(profile)
        if not isinstance(spec, dict):
            problems.append("%s: perfil ausente" % profile)
            continue
        parts = []
        for label, key, lo, hi, unit in rules:
            value = spec.get(key)
            if not isinstance(value, (int, float)) or not math.isfinite(value):
                problems.append("%s.%s no es numérico" % (profile, key))
                continue
            if not (lo <= value <= hi):
                problems.append("%s.%s=%s fuera de [%s, %s]" % (profile, key, value, lo, hi))
            shown = value * 1000.0 if unit == "s" else value
            parts.append("%s=%s" % (label, ("%.1f" % shown).rstrip("0").rstrip(".")))
        summary.append("%s(%s)" % (profile, ", ".join(parts)))
    if problems:
        return False, "; ".join(problems)
    return True, " ".join(summary) + " [BD Hz, SD Hz, CL Hz, CY ms, HH ms]"


def bell_h2_c7_db(spec, fs, f0=2093.0, even_ratio=0.82, include_lc=False):
    # Fuente: h1 = 1, h2 = even_ratio / 2.
    h2_over_h1 = chain_mag(spec, 2.0 * f0, fs) / (chain_mag(spec, f0, fs) + 1e-30)
    if include_lc:
        center = spec.get("lcCenterHz", 1650.0)
        q = spec.get("lcQ", 1.7)
        gain_db = spec.get("lcGainDb", 0.0)
        h2_over_h1 *= peaking_mag(2.0 * f0, center, q, gain_db, fs) / (
            peaking_mag(f0, center, q, gain_db, fs) + 1e-30)
    return 20.0 * math.log10((even_ratio / 2.0) * h2_over_h1 + 1e-30)


def check_harp_bell_bands(coeffs):
    """Bandas reales de hardware C7 h2 (4186 Hz) por perfil/zona de diodo."""
    v1 = coeffs["om84"]["harp1"]
    v2 = coeffs["om84"]["harp2"]
    om27 = coeffs["om27"]["harp2"]
    om27_zones = om27.get("evenRatioZones") or {}
    targets = [
        ("OM-84 V1", v1, PROFILE_FS["om84"], float(v1.get("evenRatio", 0.78)), True, -33.0, -21.0),
        ("OM-84 V2", v2, PROFILE_FS["om84"], float(v2.get("evenRatio", 0.80)), False, -25.0, -16.5),
        ("OM-27", om27, PROFILE_FS["om27"], float(om27_zones.get("high", 0.44)), False, -27.0, -18.5),
    ]
    parts = []
    failed = False
    for label, spec, fs, even_ratio, include_lc, lo, hi in targets:
        value = bell_h2_c7_db(spec, fs, 2093.0, even_ratio, include_lc)
        parts.append("%s=%.2f dB [%.1f, %.1f]" % (label, value, lo, hi))
        if not (lo <= value <= hi):
            failed = True
    return (not failed), "h2(C7) vs f0: " + ", ".join(parts)


def check_v1_antiphase_q10(coeffs):
    """Contrato Q10 anti-fase 0°/180° en V1 y envolvente cóncava soft-knee."""
    v1 = coeffs["om84"]["harp1"]
    fs = PROFILE_FS["om84"]
    problems = []
    low_shelf_depth = float(v1.get("q10LowShelfDepthDb", 0.0))
    lc_gain_depth = float(v1.get("q10LcGainDepthDb", 0.0))
    q10_freq = float(v1.get("q10FreqDepthHz", 0.0))
    q10_amp = float(v1.get("q10AmpDepth", 0.0))
    if not (low_shelf_depth > 0.0):
        problems.append("q10LowShelfDepthDb=%s debe ser > 0" % low_shelf_depth)
    if not (lc_gain_depth < 0.0):
        problems.append("q10LcGainDepthDb=%s debe ser < 0 (antifase)" % lc_gain_depth)
    if abs(q10_freq) > 1e-9:
        problems.append("q10FreqDepthHz=%s debe ser 0 (sin wah de frecuencia)" % q10_freq)
    if abs(q10_amp) > 1e-9:
        problems.append("q10AmpDepth=%s debe ser 0 (sin AM bombeante)" % q10_amp)

    low_shelf_hz = float(v1.get("lowShelfHz", 1050.0))
    lc_center = float(v1.get("lcCenterHz", 1650.0))
    lc_q = float(v1.get("lcQ", 1.7))
    lc_base = float(v1.get("lcGainDb", 8.6))

    def state_ratio_db(freq):
        a = (lowshelf_mag(freq, low_shelf_hz, low_shelf_depth, fs)
             * peaking_mag(freq, lc_center, lc_q, lc_base + lc_gain_depth, fs))
        b = (lowshelf_mag(freq, low_shelf_hz, -low_shelf_depth, fs)
             * peaking_mag(freq, lc_center, lc_q, lc_base - lc_gain_depth, fs))
        return 20.0 * math.log10((a + 1e-30) / (b + 1e-30))

    diff_261 = state_ratio_db(261.0)
    diff_1046 = state_ratio_db(1046.5)
    diff_1650 = state_ratio_db(1650.0)
    if not (diff_261 > 8.0):
        problems.append("A-B(261 Hz)=%.2f dB debe ser > +8.0" % diff_261)
    if not (diff_1046 > 2.0):
        problems.append("A-B(1046 Hz)=%.2f dB debe ser > +2.0" % diff_1046)
    if not (diff_1650 < -3.5):
        problems.append("A-B(1650 Hz)=%.2f dB debe ser < -3.5" % diff_1650)

    env = coeffs.get("diodeEnvOm84") or {}
    env_points = env.get("points", [])
    if len(env_points) != 9:
        problems.append("envolvente OM-84 con %d puntos (esperado 9)" % len(env_points))
    body_gain = envelope_gain_at(env, 0.25)
    tail_gain = envelope_gain_at(env, 1.5)
    body_db = 20.0 * math.log10(body_gain + 1e-30)
    tail_db = 20.0 * math.log10(tail_gain + 1e-30)
    if not (body_db > -4.5):
        problems.append("cuerpo a 250 ms=%.2f dB debe ser > -4.5" % body_db)
    if not (-30.0 <= tail_db <= -18.0):
        problems.append("cola a 1.5 s=%.2f dB debe estar en [-30, -18]" % tail_db)

    detail = (
        "A-B(261/1046/1650)=%+.2f/%+.2f/%+.2f dB; envolvente 250ms=%.2f dB, 1.5s=%.2f dB"
        % (diff_261, diff_1046, diff_1650, body_db, tail_db))
    if problems:
        return False, detail + " | " + "; ".join(problems)
    return True, detail


# ---------------------------------------------------------------------------
# Comprobaciones A/B con samples reales
# ---------------------------------------------------------------------------

def _chord_model_mae(coeffs, profile, fs, real_path, fmin, fmax, voicing, root_midi=48, upper=(55, 60, 64)):
    n_fft = 131072
    freqs = np.fft.rfftfreq(n_fft, 1.0 / float(fs))
    prof_coeffs = coeffs[profile]
    bus = SYNTH["bus_chord"]
    note_level = SYNTH["chord_note_level"] * bus
    bass_level = SYNTH["chord_bass_level"] * bus

    if profile == "om84":
        upper_parts = []
        for midi in upper:
            upper_parts.extend(cmos_partials(midi, 0.500, fs, 1.0 / len(upper)))
        components = [
            (note_level, prof_coeffs["chord"], prof_coeffs["chord"]["makeupGain"], upper_parts),
            (bass_level, prof_coeffs["bass"], prof_coeffs["bass"]["makeupGain"] * SYNTH["chord_bass_om84_mult"],
             cmos_partials(root_midi, 0.500, fs, 1.0)),
        ]
    else:
        upper_parts = []
        for midi in upper:
            upper_parts.extend(cmos_partials(midi, 0.5015, fs, 1.0 / len(upper)))
        bleed_midi = 72 + (((root_midi - 60) % 12) + 12) % 12
        upper_parts.extend(cmos_partials(bleed_midi, 0.5015, fs, SYNTH["om27_bleed_gain"]))
        bass_parts = (cmos_partials(root_midi - 12, 0.5015, fs, 0.5)
                      + cmos_partials(root_midi, 0.5015, fs, 0.5))
        components = [
            (note_level, prof_coeffs["chord"], prof_coeffs["chord"]["makeupGain"] * SYNTH["chord_om27_mult"], upper_parts),
            (bass_level, prof_coeffs["bass"], prof_coeffs["bass"]["makeupGain"] * SYNTH["chord_bass_om27_mult"],
             bass_parts),
        ]

    acc = np.zeros(n_fft, dtype=np.float64)
    for gain, spec, makeup, partials in components:
        x = synth_partials(partials, n_fft, fs)
        spectrum = np.fft.rfft(x) * chain_response(spec, freqs, fs, makeup) * gain
        acc += np.fft.irfft(spectrum, n_fft)

    master = prof_coeffs["master"]
    spectrum = np.fft.rfft(acc) * chain_response(master, freqs, fs, master["makeupGain"])
    output_stage = {
        "stages": [
            one_pole(voicing["outputLowCutHz"], fs, "hp"),
            one_pole(voicing["outputHighCutHz"], fs, "lp"),
        ],
        "makeupGain": 1.0,
    }
    spectrum *= chain_response(output_stage, freqs, fs)
    model_signal = np.fft.irfft(spectrum, n_fft)

    sr, real = load_wav(real_path)
    seg = real[int(len(real) * 0.10):int(len(real) * 0.72)]
    sp_model = np.abs(np.fft.rfft(model_signal * np.hanning(len(model_signal))))
    sp_real = np.abs(np.fft.rfft(seg * np.hanning(len(seg))))
    fr_real = np.fft.rfftfreq(len(seg), 1.0 / float(sr))

    n_bands = int(math.log2(fmax / fmin) * 3.0)
    edges = fmin * (2.0 ** (np.arange(0, n_bands + 1) / 3.0))
    model_bands = band_levels(sp_model, freqs, edges)
    real_bands = band_levels(sp_real, fr_real, edges)
    model_db = 20.0 * np.log10(model_bands / (model_bands.max() + 1e-15) + 1e-15)
    real_db = 20.0 * np.log10(real_bands / (real_bands.max() + 1e-15) + 1e-15)

    mask = model_db >= CHORD_BAND_FLOOR_DB
    errors = np.abs(model_db[mask] - real_db[mask])
    return float(np.mean(errors)), int(mask.sum())


def check_chord(coeffs, profile, real_path, fmin, fmax, threshold, voicing, root_midi=48, upper=(55, 60, 64)):
    if not real_path.exists():
        return None, "muestra ausente: %s" % real_path.relative_to(ROOT)
    mae, bands = _chord_model_mae(
        coeffs, profile, PROFILE_FS[profile], real_path, fmin, fmax, voicing,
        root_midi=root_midi, upper=upper)
    ok = mae <= threshold
    return ok, "MAE=%.2f dB (<= %.1f) en %d bandas 1/3-oct [%.0f-%.0f Hz]" % (
        mae, threshold, bands, fmin, fmax)


def _solo_model_amps(coeffs, midi, orders, sr):
    prof = coeffs["om84"]
    f0 = 440.0 * (2.0 ** ((midi - 69.0) / 12.0))
    ref_chain = chain_mag(prof["solo"], f0, sr, prof["solo"]["makeupGain"])
    ref_master = chain_mag(prof["master"], f0, sr, prof["master"]["makeupGain"])
    out = []
    for k in orders:
        source = (1.0 / k) if (k % 2 == 1) else (prof["solo"]["evenRatio"] / k)
        chain = chain_mag(prof["solo"], f0 * k, sr, prof["solo"]["makeupGain"])
        master = chain_mag(prof["master"], f0 * k, sr, prof["master"]["makeupGain"])
        out.append(20.0 * math.log10(source * chain * master / (ref_chain * ref_master) + 1e-30))
    return out


def check_solo(coeffs, sr=48000):
    base = OM84_DIR / "keyboard"
    cases = [("C3", 48, "kbd-C3.wav"), ("C4", 60, "kbd-C4.wav"),
             ("C5", 72, "kbd-C5.wav"), ("G5", 79, "kbd-G5.wav")]
    errors = []
    detail = []
    missing = []
    for name, midi, filename in cases:
        path = base / filename
        if not path.exists():
            missing.append(filename)
            continue
        real_sr, x = load_wav(path)
        f0 = 440.0 * (2.0 ** ((midi - 69.0) / 12.0))
        real = harmonic_levels_db(x, real_sr, f0, [1, 2, 3, 4, 5], 0.35, 0.65, 0.02)
        model = np.asarray(_solo_model_amps(coeffs, midi, [2, 3, 4, 5], real_sr))
        err = np.abs(real[1:] - model)
        errors.extend(err.tolist())
        detail.append("%s=%.2f" % (name, float(np.mean(err))))
    if not errors:
        return None, "muestras ausentes: " + ", ".join(missing)
    mae = float(np.mean(errors))
    ok = mae <= 2.5
    return ok, "MAE=%.2f dB (<= 2.5) h2..h5 [%s]" % (mae, ", ".join(detail))


def check_auto_bass(coeffs):
    path = OM84_DIR / "bass" / "bass-C2.wav"
    if not path.exists():
        return None, "muestra ausente: %s" % path.relative_to(ROOT)
    sr, x = load_wav(path)
    prof = coeffs["om84"]
    f0 = 440.0 * (2.0 ** ((36 - 69.0) / 12.0))
    real = harmonic_levels_db(x, sr, f0, [1, 3, 5, 7, 9], 0.0, 1.0, 0.025)
    ref_chain = chain_mag(prof["bass"], f0, sr, prof["bass"]["makeupGain"])
    ref_master = chain_mag(prof["master"], f0, sr, prof["master"]["makeupGain"])
    model = []
    for k in (3, 5, 7, 9):
        source = abs(math.sin(math.pi * k * 0.512)) / k
        chain = chain_mag(prof["bass"], f0 * k, sr, prof["bass"]["makeupGain"])
        master = chain_mag(prof["master"], f0 * k, sr, prof["master"]["makeupGain"])
        model.append(20.0 * math.log10(source * chain * master / (ref_chain * ref_master) + 1e-30))
    err = np.abs(real[1:] - np.asarray(model))
    mae = float(np.mean(err))
    ok = mae <= 2.5
    return ok, "MAE=%.2f dB (<= 2.5) h3,5,7,9" % mae


def _harp_model_levels(spec, master, fs, midi, orders, even_ratio, voicing, state_avg=False):
    """Niveles armónicos relativos a f0 del modelo de arpa (T19.4)."""
    f0 = 440.0 * (2.0 ** ((midi - 69.0) / 12.0))
    out_stage = {
        "stages": [
            one_pole(voicing["outputLowCutHz"], fs, "hp"),
            one_pole(voicing["outputHighCutHz"], fs, "lp"),
        ],
        "makeupGain": 1.0,
    }
    master_makeup = master["makeupGain"]

    if state_avg:
        ls_hz = float(spec.get("lowShelfHz", 1050.0))
        ls_depth = float(spec.get("q10LowShelfDepthDb", 5.8))
        lc_center = float(spec.get("lcCenterHz", 1650.0))
        lc_q = float(spec.get("lcQ", 1.7))
        lc_base = float(spec.get("lcGainDb", 8.6))
        lc_depth = float(spec.get("q10LcGainDepthDb", -3.6))

        def mag_at(freq):
            base = (chain_mag(spec, freq, fs, spec["makeupGain"])
                    * chain_mag(master, freq, fs, master_makeup)
                    * chain_mag(out_stage, freq, fs, 1.0))
            state_a = (base * lowshelf_mag(freq, ls_hz, ls_depth, fs)
                       * peaking_mag(freq, lc_center, lc_q, lc_base + lc_depth, fs))
            state_b = (base * lowshelf_mag(freq, ls_hz, -ls_depth, fs)
                       * peaking_mag(freq, lc_center, lc_q, lc_base - lc_depth, fs))
            return 0.5 * (state_a + state_b)
    else:
        def mag_at(freq):
            return (chain_mag(spec, freq, fs, spec["makeupGain"])
                    * chain_mag(master, freq, fs, master_makeup)
                    * chain_mag(out_stage, freq, fs, 1.0))

    ref = mag_at(f0)
    model = []
    for k in orders:
        source = (1.0 / k) if (k % 2 == 1) else (even_ratio / k)
        model.append(20.0 * math.log10(source * mag_at(f0 * k) / (ref + 1e-30) + 1e-30))
    return np.asarray(model, dtype=np.float64)


def _om27_even_ratio(spec, midi):
    zones = spec.get("evenRatioZones")
    if isinstance(zones, dict):
        if midi < 70:
            return float(zones.get("low", spec.get("evenRatio", 0.92)))
        if midi < 82:
            return float(zones.get("mid", spec.get("evenRatio", 0.68)))
        return float(zones.get("high", spec.get("evenRatio", 0.44)))
    return 0.92 if midi < 70 else (0.68 if midi < 82 else 0.44)


def check_harp_om27(coeffs, voicing):
    base = OM27_DIR / "c"
    cases = [("C4", 60, "c0.wav"), ("C5", 72, "c3.wav"),
             ("C6", 84, "c6.wav"), ("C7", 96, "c9.wav")]
    errors = []
    detail = []
    missing = []
    prof = coeffs["om27"]
    fs_model = PROFILE_FS["om27"]
    for name, midi, filename in cases:
        path = base / filename
        if not path.exists():
            missing.append(filename)
            continue
        sr, x = load_wav(path)
        f0 = 440.0 * (2.0 ** ((midi - 69.0) / 12.0))
        real = harmonic_levels_db(x, sr, f0, [1, 2, 3, 4], 0.15, 0.55, 0.02)
        even_ratio = _om27_even_ratio(prof["harp2"], midi)
        model = _harp_model_levels(
            prof["harp2"], prof["master"], fs_model, midi, (2, 3, 4), even_ratio, voicing)
        keep = model >= HARP27_MODEL_FLOOR_DB
        if np.any(keep):
            err = np.abs(real[1:][keep] - model[keep])
            errors.extend(err.tolist())
            detail.append("%s=%.2f(ev=%.2f)" % (name, float(np.mean(err)), even_ratio))
    if not errors:
        return None, "muestras ausentes: " + ", ".join(missing)
    mae = float(np.mean(errors))
    ok = mae <= 2.5
    return ok, "MAE=%.2f dB (<= 2.5) h2..h4 zonas 0.92/0.68/0.44 (modelo >= %.0f dB) [%s]" % (
        mae, HARP27_MODEL_FLOOR_DB, ", ".join(detail))


def check_harp_om84_v2(coeffs, voicing):
    base = OM84_DIR / "sonicstrings" / "voice2-100"
    cases = [("C4", 60, "harp2-s100-C4.wav"), ("C5", 72, "harp2-s100-C5.wav"),
             ("C6", 84, "harp2-s100-C6.wav"), ("C7", 96, "harp2-s100-C7.wav")]
    errors = []
    detail = []
    missing = []
    prof = coeffs["om84"]
    spec = prof["harp2"]
    even_ratio = float(spec.get("evenRatio", 0.80))
    fs_model = PROFILE_FS["om84"]
    for name, midi, filename in cases:
        path = base / filename
        if not path.exists():
            missing.append(filename)
            continue
        sr, x = load_wav(path)
        f0 = 440.0 * (2.0 ** ((midi - 69.0) / 12.0))
        # Ventana limpia previa al empalme interno del sampler (0..190 ms reales).
        win_end = end_fraction_for_seconds(x, sr, 0.190)
        real = harmonic_levels_db(x, sr, f0, [1, 2, 3, 4, 5], 0.0, win_end, 0.02)
        model = _harp_model_levels(
            spec, prof["master"], fs_model, midi, (2, 3, 4, 5), even_ratio, voicing)
        err = np.abs(real[1:] - model)
        errors.extend(err.tolist())
        detail.append("%s=%.2f" % (name, float(np.mean(err))))
    if not errors:
        return None, "muestras ausentes: " + ", ".join(missing)
    mae = float(np.mean(errors))
    ok = mae <= 2.5
    return ok, "MAE=%.2f dB (<= 2.5) h2..h5 0..190ms [%s]" % (mae, ", ".join(detail))


def check_harp_om84_v1(coeffs, voicing):
    base = OM84_DIR / "sonicstrings" / "voice1-100"
    cases = [
        ("C4", 60, "harp1-s100-C4.wav", 0.190),
        ("C5", 72, "harp1-s100-C5.wav", 0.400),
        ("C6", 84, "harp1-s100-C6.wav", 0.400),
        ("C7", 96, "harp1-s100-C7.wav", 0.400),
    ]
    errors = []
    detail = []
    missing = []
    prof = coeffs["om84"]
    spec = prof["harp1"]
    even_ratio = float(spec.get("evenRatio", 0.78))
    fs_model = PROFILE_FS["om84"]
    for name, midi, filename, win_sec in cases:
        path = base / filename
        if not path.exists():
            missing.append(filename)
            continue
        sr, x = load_wav(path)
        f0 = 440.0 * (2.0 ** ((midi - 69.0) / 12.0))
        win_end = end_fraction_for_seconds(x, sr, win_sec)
        real = harmonic_levels_db(x, sr, f0, [1, 2, 3, 4], 0.0, win_end, 0.02)
        model = _harp_model_levels(
            spec, prof["master"], fs_model, midi, (2, 3, 4), even_ratio, voicing,
            state_avg=True)
        err = np.abs(real[1:] - model)
        errors.extend(err.tolist())
        detail.append("%s=%.2f" % (name, float(np.mean(err))))
    if not errors:
        return None, "muestras ausentes: " + ", ".join(missing)
    mae = float(np.mean(errors))
    ok = mae <= 3.5
    return ok, "MAE=%.2f dB (<= 3.5) media A/B h2..h4 pre-empalme [%s]" % (mae, ", ".join(detail))


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    results = []

    def add(name, outcome, detail, required=True):
        # outcome: True=PASS, False=FAIL, None=SKIP
        label = "PASS" if outcome is True else ("FAIL" if outcome is False else "SKIP")
        results.append((label, name, detail, bool(outcome is False and required)))

    try:
        coeffs = extract_live_coeffs()
        drums = extract_drum_specs()
        voicing = load_voicing()
    except Exception as exc:
        print("[FAIL] Extracción de coeficientes vivos JS: %s" % exc)
        return 1

    ok, detail = check_stability(coeffs)
    add("Estabilidad IIR", ok, detail)

    ok, detail = check_drum_specs(drums)
    add("DRUM_SPECS", ok, detail)

    ok, detail = check_harp_bell_bands(coeffs)
    add("Bandas reales C7 h2", ok, detail)

    ok, detail = check_v1_antiphase_q10(coeffs)
    add("Q10 antifase + envolvente", ok, detail)

    ok, detail = check_temporal_windows()
    add("Límites temporales A/B", ok, detail)

    om84_present = OM84_DIR.is_dir()
    om27_present = OM27_DIR.is_dir()

    if om84_present or om27_present:
        outcome, detail = check_chord(
            coeffs, "om84", OM84_DIR / "c" / "c-chord.wav", 80.0, 18000.0, 3.0, voicing)
        add("A/B OM-84 acorde C", outcome, detail)
        outcome, detail = check_chord(
            coeffs, "om84", OM84_DIR / "g" / "g-chord.wav", 80.0, 18000.0, 2.5, voicing,
            root_midi=43, upper=(55, 59, 62))
        add("A/B OM-84 acorde G", outcome, detail)
        outcome, detail = check_chord(
            coeffs, "om27", OM27_DIR / "c" / "c-chord.wav", 40.0, 5120.0, 2.5, voicing)
        add("A/B OM-27 acorde C", outcome, detail)
        outcome, detail = check_solo(coeffs)
        add("A/B OM-84 Keyboard SOLO", outcome, detail)
        outcome, detail = check_auto_bass(coeffs)
        add("A/B OM-84 Auto-Bass C2", outcome, detail)
        outcome, detail = check_harp_om27(coeffs, voicing)
        add("A/B OM-27 SonicStrings", outcome, detail)
        outcome, detail = check_harp_om84_v2(coeffs, voicing)
        add("A/B OM-84 Voice 2", outcome, detail)
        outcome, detail = check_harp_om84_v1(coeffs, voicing)
        add("A/B OM-84 Voice 1", outcome, detail)
    else:
        add("A/B con samples reales", None, "training/samples/ ausente (modo solo contratos)")

    print("\n=== OM-84 Studio — verify_authenticity (T19.4) ===")
    for label, name, detail, is_fail in results:
        print("[%s] %-26s | %s" % (label, name, detail))

    failed = sum(1 for _, _, _, is_fail in results if is_fail)
    if failed:
        print("\nRESULTADO: FAIL (%d comprobación%s)" % (failed, "" if failed == 1 else "es"))
        return 1
    print("\nRESULTADO: PASS (%d comprobaciones activas)" % sum(1 for r in results if r[0] != "SKIP"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
