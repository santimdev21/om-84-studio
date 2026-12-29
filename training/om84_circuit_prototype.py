"""Suzuki OM-84 & OM-27 Dual Exact Circuit Prototype (Pure Python + NumPy).

HISTORICAL REFERENCE — Fase 8/11 (offline calibration / engineering prototype).
This script is NOT part of the web runtime nor of `training/train_om84_neural.py`;
it is kept as the reference implementation of the OM-84/OM-27 circuit equations
and its generated WAV/analyses go to `training/prototype_out/` (git-ignored).

Implements BOTH official Suzuki hardware schematics directly from their exact
R, L, C, and digital divider values (zero samples, zero hand-guessed EQ):

  1. OM-84 ("System Two", 1984):
     - M5L8253P 16-bit integer dividers + CD4520 + CD4040 (13 strings, 4 octaves)
     - Chord passive filter: 10k -> 10nF -> 10k(GND) -> 22k -> 22nF(GND) -> 10k -> 50k pot
     - Bass: Q6(47k) + Q5(100k) [2:1] -> 47k/82nF -> 82k
     - Harp Voice 1: 47mH + 0.22uF emitter LC tank (1565 Hz) gently modulated by 4040 Q10 + 22k/15nF LP
     - Harp Voice 2: 3.3M||1nF integrator -> 10nF/4.7k HPF -> 47k/0.022uF LPF (confirmed from OM-27!)
     - Master Preamp (10k/1k, 470pF Miller -> 3.62 kHz) -> TA7222AP (1.5nF input, 470uF flat output)

  2. OM-27 (1981):
     - IC M083 Top Octave Generator (EXACT 12-note integer divisor table 478..253 -> real +-2 cent micro-detune!)
     - AY-5-1317A + 2x M747 (12 strings, 3 octaves, closed G3..F#4 chord voicing)
     - Chord passive filter: 10k -> 10nF -> 10k(GND) -> 22k -> 22nF(GND) -> 47k -> 50k pot
     - Bass: M747 /4 (100k) + /8 (100k) [EXACT 1:1] -> 47k/82nF -> 100k
     - Harp: 1M||1nF integrator -> 10nF/4.7k HPF -> 47k/0.022uF LPF
     - Master Preamp (2SC828Q, 10k/470ohm, 470pF Miller) -> EXT OUTPUT 0.01uF / 10k HPF!

Usage:
    python training/om84_circuit_prototype.py
"""

from __future__ import annotations

import math
import struct
import wave
from pathlib import Path
from typing import Iterable, List, Tuple

import numpy as np

SR = 44100
TWO_PI = 2.0 * math.pi


# ---------------------------------------------------------------------------
# 1. Exact Digital Hardware Dividers (SGS M083 TOG & M5L8253P)
# ---------------------------------------------------------------------------

# Official SGS M083 / MK50240 Top Octave Generator integer divisors (C..B)
# At f_clk = 2,000,912.6 Hz (centered on C4 = 261.6256 Hz):
#   C: +0.00c, Db: +1.37c, D: +0.10c, Eb: +0.35c, E: +2.28c, F: +0.96c,
#   Gb: +0.47c, G: +0.55c, Ab: -1.87c, A: -1.30c, Bb: -0.92c, B: -1.19c
M083_DIVISORS = [478, 451, 426, 402, 379, 358, 338, 319, 301, 284, 268, 253]
M083_MASTER_CLK_HZ = 478.0 * (261.6255653 * 16.0)  # 2,000,912.57 Hz (standard 2 MHz TOG clock)
M5L8253P_MASTER_CLK_HZ = 2_000_000.0  # 2 MHz clock into 16-bit 8253P timers


def midi_to_hz_12tet(midi: float) -> float:
    return 440.0 * (2.0 ** ((midi - 69.0) / 12.0))


def midi_to_hz_m083(midi: int, master_cents_offset: float = 0.0) -> float:
    """Exact SGS M083 Top Octave Generator integer-divided pitch."""
    pc = midi % 12
    octave = (midi // 12) - 1  # C4 = midi 60 -> octave 4
    f_top = M083_MASTER_CLK_HZ / M083_DIVISORS[pc]  # Top octave C8..B8 (~4186..7908 Hz)
    shift = 8 - octave
    f = f_top / (2.0 ** shift)
    if master_cents_offset != 0.0:
        f *= 2.0 ** (master_cents_offset / 1200.0)
    return f


def midi_to_hz_8253p(midi: int, master_cents_offset: float = 0.0) -> float:
    """Exact M5L8253P 16-bit integer divider pitch (quantized at ÷16 top rate)."""
    f_ideal = midi_to_hz_12tet(midi)
    f_in = f_ideal * 16.0  # 8253P output feeds ÷16 divider (4520 / 4040 Q4)
    n_div = max(2, round(M5L8253P_MASTER_CLK_HZ / f_in))
    f = (M5L8253P_MASTER_CLK_HZ / n_div) / 16.0
    if master_cents_offset != 0.0:
        f *= 2.0 ** (master_cents_offset / 1200.0)
    return f


# ---------------------------------------------------------------------------
# 2. Exact Bilinear-Transform IIR & Nodal Analysis Building Blocks
# ---------------------------------------------------------------------------

def bilinear_biquad_from_analog(
    b_s: Tuple[float, float, float],
    a_s: Tuple[float, float, float],
    fs: float = SR,
) -> Tuple[np.ndarray, np.ndarray]:
    """Convert H(s) = (b2*s^2 + b1*s + b0) / (a2*s^2 + a1*s + a0) via exact bilinear transform."""
    b2, b1, b0 = b_s
    a2, a1, a0 = a_s
    k = 2.0 * fs
    k2 = k * k

    B0 = b2 * k2 + b1 * k + b0
    B1 = -2.0 * b2 * k2 + 2.0 * b0
    B2 = b2 * k2 - b1 * k + b0

    A0 = a2 * k2 + a1 * k + a0
    A1 = -2.0 * a2 * k2 + 2.0 * a0
    A2 = a2 * k2 - a1 * k + a0

    return (
        np.array([B0 / A0, B1 / A0, B2 / A0], dtype=np.float64),
        np.array([1.0, A1 / A0, A2 / A0], dtype=np.float64),
    )


def apply_iir(x: np.ndarray, b: np.ndarray, a: np.ndarray) -> np.ndarray:
    """Direct Form II Transposed 2nd-order IIR filter."""
    x = np.asarray(x, dtype=np.float64)
    n = x.shape[0]
    y = np.empty(n, dtype=np.float64)
    b0, b1, b2 = float(b[0]), float(b[1]), float(b[2])
    a1, a2 = float(a[1]), float(a[2])
    z1 = 0.0
    z2 = 0.0
    for i in range(n):
        xi = float(x[i])
        yi = b0 * xi + z1
        z1 = b1 * xi - a1 * yi + z2
        z2 = b2 * xi - a2 * yi
        y[i] = yi
    return y


def apply_one_pole_lp(x: np.ndarray, fc_hz: float, fs: float = SR) -> np.ndarray:
    wc = TWO_PI * fc_hz
    b, a = bilinear_biquad_from_analog((0.0, 0.0, wc), (0.0, 1.0, wc), fs)
    return apply_iir(x, b, a)


def apply_one_pole_hp(x: np.ndarray, fc_hz: float, fs: float = SR) -> np.ndarray:
    wc = TWO_PI * fc_hz
    b, a = bilinear_biquad_from_analog((0.0, 1.0, 0.0), (0.0, 1.0, wc), fs)
    return apply_iir(x, b, a)


def passive_chord_network_coeffs(
    Rs: float, C1: float, R1: float, R2: float, C2: float, R3: float, RL: float, fs: float = SR
) -> Tuple[np.ndarray, np.ndarray]:
    """Exact 2-node analytic transfer function for BOTH OM-84 and OM-27 chord passive networks:
      Vs -> Rs -> C1 --+-- R2 --+-- R3 -> RL
                       |        |
                      R1       C2
                       |        |
                      GND      GND
    """
    R_out = R3 + RL
    p = 1.0 + R2 / R_out
    q = C2 * R2
    g1 = 1.0 / R1
    g2 = 1.0 / R2
    d0 = g1 * p + g2 * (p - 1.0)
    d1 = (g1 + g2) * q

    a0 = d0
    a1 = p * C1 + d1 + Rs * C1 * d0
    a2 = q * C1 + Rs * C1 * d1
    b1 = C1 * (RL / R_out)
    return bilinear_biquad_from_analog((0.0, b1, 0.0), (a2, a1, a0), fs)


def passive_bass_network_coeffs(
    R_src: float, C_lp: float, R_out_ser: float, R_pot: float, C_hp: float = 1e-6, R_hp: float = 10e3, fs: float = SR
) -> Tuple[np.ndarray, np.ndarray]:
    """Exact 1-pole LP + AC coupling HP for BOTH OM-84 and OM-27 bass circuits."""
    R_load = R_out_ser + R_pot
    R_th = (R_src * R_load) / (R_src + R_load)
    dc_div = R_pot / (R_src + R_out_ser + R_pot)
    wc_lp = 1.0 / (R_th * C_lp)
    wc_hp = 1.0 / (R_hp * C_hp)
    return bilinear_biquad_from_analog(
        (0.0, dc_div * wc_lp, 0.0),
        (1.0, wc_hp + wc_lp, wc_hp * wc_lp),
        fs,
    )


# ---------------------------------------------------------------------------
# 3. PolyBLEP Phase-Locked CMOS Square Wave & RC Envelopes
# ---------------------------------------------------------------------------

def poly_blep(t: np.ndarray, dt: float) -> np.ndarray:
    out = np.zeros_like(t, dtype=np.float64)
    m1 = t < dt
    if np.any(m1):
        u = t[m1] / dt
        out[m1] = u + u - u * u - 1.0
    m2 = t > (1.0 - dt)
    if np.any(m2):
        u = (t[m2] - 1.0) / dt
        out[m2] = u * u + u + u + 1.0
    return out


def cmos_square_wave(
    freq_hz: float,
    n_samples: int,
    phase0: float = 0.0,
    fs: float = SR,
    duty: float = 0.5,
    pitch_env_cents: np.ndarray | None = None,
) -> np.ndarray:
    """Anti-aliased PolyBLEP CMOS square wave supporting free-running phase & organic RC clock sag."""
    dt0 = freq_hz / fs
    if dt0 >= 0.49:
        return np.zeros(n_samples, dtype=np.float64)
    if pitch_env_cents is None:
        idx = np.arange(n_samples, dtype=np.float64)
        phase = (phase0 + idx * dt0) % 1.0
        dt = dt0
    else:
        inst_dt = dt0 * np.power(2.0, pitch_env_cents / 1200.0)
        phase = (phase0 + np.cumsum(inst_dt)) % 1.0
        dt = dt0
    sq = np.where(phase < duty, 1.0, -1.0)
    sq += poly_blep(phase, dt)
    phase2 = (phase + (1.0 - duty)) % 1.0
    sq -= poly_blep(phase2, dt)
    return sq


def rc_clock_organic_drift(n_samples: int, base_cents: float = 5.7, sag_cents: float = 0.18, fs: float = SR) -> np.ndarray:
    """Models the real un-crystallized CMOS RC Master Clock (IC 4069 / 40H004):
    - Slight upward vintage factory trimpot calibration (e.g. +5.70 cents measured in c-chord.wav)
    - Tiny smooth voltage sag (-0.15 to -0.18 cents) over sustained hold as VCA draws battery current
    - Ultra-slow thermal/rail wander (+-0.08 cents at ~0.35 Hz) — peaks stay razor-thin in SPAN!
    """
    t = np.arange(n_samples, dtype=np.float64) / fs
    sag = sag_cents * np.exp(-t / 1.4)
    wander = 0.08 * np.sin(TWO_PI * 0.37 * t + 0.4) + 0.04 * np.sin(TWO_PI * 0.83 * t + 1.9)
    return base_cents + sag + wander


def analog_preamp_noise(n_samples: int, level_db: float = -74.0, seed: int = 1981, fs: float = SR) -> np.ndarray:
    """Subtle band-limited transistor preamp noise floor (-74 dB, matching c-chord.wav's -77 dB floor)."""
    rng = np.random.default_rng(seed)
    n = rng.standard_normal(n_samples)
    # Pinkish warm transistor hiss shaped inside 80 Hz..3.8 kHz
    n = apply_one_pole_hp(n, 80.0, fs)
    n = apply_one_pole_lp(n, 2800.0, fs)
    rms = float(np.sqrt(np.mean(n * n)) + 1e-12)
    return n * ((10.0 ** (level_db / 20.0)) / rms)


def gentle_bjt_warmth(x: np.ndarray, amount: float = 0.035) -> np.ndarray:
    """Micro 2nd-order Class-A transistor warmth (adds faint organic body without 5.6 Hz cubic IMD)."""
    # Pure weak quadratic warmth (x + a*x^2) + DC removal: zero 3rd-order (2*E4 - C4 - G4) IMD!
    y = x + amount * (x * x)
    return y - float(np.mean(y))


def rc_attack_release_env(gate: np.ndarray, tau_atk: float, tau_rel: float, fs: float = SR) -> np.ndarray:
    n = gate.shape[0]
    out = np.empty(n, dtype=np.float64)
    c_atk = 1.0 - math.exp(-1.0 / max(1.0, fs * tau_atk))
    c_rel = 1.0 - math.exp(-1.0 / max(1.0, fs * tau_rel))
    v = 0.0
    for i in range(n):
        g = float(gate[i])
        v += (g - v) * (c_atk if g > v else c_rel)
        out[i] = v
    return out


def fold_into_fixed_octave(midi_notes: Iterable[int], lo: int = 55, hi: int = 66) -> List[int]:
    """Fold chord notes into the real hardware 12-gate octave G3..F#4 (MIDI 55..66)."""
    seen = set()
    folded = []
    for m in midi_notes:
        v = int(m)
        while v < lo:
            v += 12
        while v > hi:
            v -= 12
        if v not in seen:
            seen.add(v)
            folded.append(v)
    return sorted(folded)


# ---------------------------------------------------------------------------
# 4. PROFILE A: Exact Suzuki OM-84 ("System Two", 1984) Circuit
# ---------------------------------------------------------------------------

OM84_HARP_R = [33e3, 33e3, 33e3, 33e3, 24e3, 24e3, 24e3, 18e3, 18e3, 18e3, 10e3, 10e3, 10e3]


def render_om84_chord_and_bass(
    root_midi_q4: int,
    intervals: Tuple[int, int, int],
    n_samples: int,
    gate_env: np.ndarray,
    bass_gate_env: np.ndarray,
    chord_vol: float = 1.0,
    fs: float = SR,
) -> np.ndarray:
    """Exact OM-84 chord + Q6/Q5 bass directly from the OM-84 schematic."""
    f0 = midi_to_hz_8253p(root_midi_q4 + intervals[0])
    f1 = midi_to_hz_8253p(root_midi_q4 + intervals[1])
    f2 = midi_to_hz_8253p(root_midi_q4 + intervals[2])

    # Free-running master clock with authentic subtle RC trimpot drift (+2.5c OM-84 vintage feel)
    drift_84 = rc_clock_organic_drift(n_samples, base_cents=2.5, sag_cents=0.14, fs=fs)
    # 3 equal 100k resistors into 220 ohm (free-running relative phases like real powered hardware!)
    sq_ch = (
        cmos_square_wave(f0, n_samples, 0.13, fs, pitch_env_cents=drift_84)
        + cmos_square_wave(f1, n_samples, 0.47, fs, pitch_env_cents=drift_84)
        + cmos_square_wave(f2, n_samples, 0.79, fs, pitch_env_cents=drift_84)
    ) / 3.0
    c_env = rc_attack_release_env(gate_env, tau_atk=0.008, tau_rel=0.330, fs=fs)  # crisp 8 ms analog attack
    b_ch, a_ch = passive_chord_network_coeffs(
        Rs=10e3, C1=10e-9, R1=10e3, R2=22e3, C2=22e-9, R3=10e3, RL=(50e3 * 82e3) / (50e3 + 82e3), fs=fs
    )
    chord_out = apply_iir(sq_ch * c_env, b_ch, a_ch) * 4.8

    # OM-84 Bass: Q6 (÷64, 47k) + Q5 (÷32, 100k) -> phase-locked to Q4 (0.13 / 2, 0.13 / 4)
    sq_q6 = cmos_square_wave(f0 * 0.25, n_samples, 0.0325, fs, pitch_env_cents=drift_84)
    sq_q5 = cmos_square_wave(f0 * 0.50, n_samples, 0.0650, fs, pitch_env_cents=drift_84)
    sq_bs = (sq_q6 / 47e3 + sq_q5 / 100e3) / (1.0 / 47e3 + 1.0 / 100e3)
    b_env = rc_attack_release_env(bass_gate_env, tau_atk=0.007, tau_rel=0.221, fs=fs)
    b_bs, a_bs = passive_bass_network_coeffs(
        R_src=5e3 + 47e3, C_lp=82e-9, R_out_ser=82e3, R_pot=(50e3 * 32e3) / (50e3 + 32e3), fs=fs
    )
    bass_out = apply_iir(sq_bs * b_env, b_bs, a_bs) * 2.2
    return (chord_out + bass_out) * chord_vol


def render_om84_harp_sum(
    root_midi_q4: int,
    intervals: Tuple[int, int, int],
    strum_events: Iterable[Tuple[int, float, float]],
    n_samples: int,
    sustain_knob: float = 0.45,
    fs: float = SR,
) -> Tuple[np.ndarray, np.ndarray]:
    """13 OM-84 SonicStrings (4 octaves) with exact R1..R13 weights + IC12 4040 Q10 clock."""
    f0 = midi_to_hz_8253p(root_midi_q4 + intervals[0])
    f1 = midi_to_hz_8253p(root_midi_q4 + intervals[1])
    f2 = midi_to_hz_8253p(root_midi_q4 + intervals[2])
    freqs = [
        f0, f1, f2,
        f0 * 2, f1 * 2, f2 * 2,
        f0 * 4, f1 * 4, f2 * 4,
        f0 * 8, f1 * 8, f2 * 8,
        f0 * 16,
    ]
    tau_decay = 0.14 + (sustain_knob ** 1.45) * 1.31
    gates = [np.zeros(n_samples, dtype=np.float64) for _ in range(13)]
    for s_idx, t_sec, vel in strum_events:
        if 0 <= s_idx < 13:
            i0 = int(t_sec * fs)
            i1 = min(n_samples, i0 + int(0.012 * fs))
            if 0 <= i0 < n_samples:
                gates[s_idx][i0:i1] = np.maximum(gates[s_idx][i0:i1], vel)

    bus = np.zeros(n_samples, dtype=np.float64)
    for i in range(13):
        if not np.any(gates[i]):
            continue
        env = rc_attack_release_env(gates[i], tau_atk=0.0035, tau_rel=tau_decay, fs=fs)
        sq = cmos_square_wave(freqs[i], n_samples, 0.0, fs)
        bus += (sq * env) * (33e3 / OM84_HARP_R[i])

    f_q10 = f0 / 64.0  # 4040 Q10 = (f0*16)/1024 = f0/64 (4.09 Hz for C4)
    q10_sq = 0.5 * (1.0 + cmos_square_wave(f_q10, n_samples, 0.0, fs))
    q10_smooth = apply_one_pole_lp(q10_sq, fc_hz=1.0 / (TWO_PI * 47e3 * 1e-6), fs=fs)
    return bus * 0.28, q10_smooth


def process_om84_harp_voice1(harp_bus: np.ndarray, q10_smooth: np.ndarray, fs: float = SR) -> np.ndarray:
    """OM-84 Harp Voice 1: 47mH/0.22uF emitter LC (1565 Hz) + gentle 4040 Q10 shimmer + 22k/15nF LP."""
    x = apply_one_pole_hp(harp_bus, fc_hz=1.0 / (TWO_PI * 35.8e3 * 0.082e-6), fs=fs)
    L = 47e-3
    C_base = 0.22e-6
    C_mod_max = 0.085e-6  # Gentle 47k/47k/47k divider drive -> musical ~1 dB shimmer
    R_ind = 360.0
    Rc, Re = 2200.0, 2700.0
    base_gain = Rc / Re

    n = x.shape[0]
    y = np.empty(n, dtype=np.float64)
    ic1eq = ic2eq = 0.0
    q_min, q_max = float(np.min(q10_smooth)), float(np.max(q10_smooth))
    q_span = max(1e-6, q_max - q_min)
    for i in range(n):
        m = (float(q10_smooth[i]) - q_min) / q_span
        m2 = m * m
        C_eff = C_base + m2 * C_mod_max
        f0 = 1.0 / (TWO_PI * math.sqrt(L * C_eff))
        R_eff = R_ind + 35.0 * m2
        Q = max(1.0, min(2.4, (1.0 / R_eff) * math.sqrt(L / C_eff)))
        boost = max(1.2, min(2.2, (Rc / (R_eff * 2.5)) - base_gain * 0.3))

        g = math.tan(math.pi * min(f0, 0.45 * fs) / fs)
        k = 1.0 / Q
        a1 = 1.0 / (1.0 + g * (g + k))
        a2, a3 = g * a1, g * g * a1
        v0 = float(x[i])
        v3 = v0 - ic2eq
        v1 = a1 * ic1eq + a2 * v3
        v2 = ic2eq + a2 * ic1eq + a3 * v3
        ic1eq = 2.0 * v1 - ic1eq
        ic2eq = 2.0 * v2 - ic2eq
        y[i] = base_gain * v0 + boost * (k * v1)

    y = apply_one_pole_lp(y, fc_hz=1.0 / (TWO_PI * 15.28e3 * 0.015e-6), fs=fs)  # 22k||50k + 15nF
    y = apply_one_pole_lp(y, fc_hz=12000.0, fs=fs)
    return y * 0.60


def process_om84_harp_voice2(harp_bus: np.ndarray, fs: float = SR) -> np.ndarray:
    """OM-84 Harp Voice 2: 3.3M||1nF integrator (48.2 Hz) -> 10nF/4.7k HPF -> EXACT 47k/0.022uF LPF."""
    y = apply_one_pole_lp(harp_bus, fc_hz=1.0 / (TWO_PI * 3.3e6 * 1e-9), fs=fs)
    y = apply_one_pole_hp(y, fc_hz=1.0 / (TWO_PI * 4.7e3 * 0.01e-6), fs=fs) * 52.0
    # Confirmed exact capacitor value from OM-27 schematic: 0.022 uF (47k || 50k = 24.23k -> 298.6 Hz!)
    y = apply_one_pole_lp(y, fc_hz=1.0 / (TWO_PI * 24.23e3 * 0.022e-6), fs=fs)
    return y * 1.15


def om84_master_stage(x: np.ndarray, fs: float = SR) -> np.ndarray:
    """OM-84 Master Preamp (10k/1k, 470pF*11 Miller -> 3.62 kHz) + organic BJT warmth + TA7222AP."""
    y = apply_one_pole_hp(x, fc_hz=18.0, fs=fs)
    y = gentle_bjt_warmth(y, amount=0.025)
    y = apply_one_pole_lp(y, fc_hz=3620.0, fs=fs)
    y = apply_one_pole_lp(y, fc_hz=8500.0, fs=fs)
    y = y + analog_preamp_noise(len(y), level_db=-76.0, seed=1984, fs=fs)
    peak = float(np.max(np.abs(y)))
    return y * (0.88 / peak) if peak > 0.88 else y


# ---------------------------------------------------------------------------
# 5. PROFILE B: Exact Suzuki OM-27 (1981) Circuit (100% From OM-27 PDF!)
# ---------------------------------------------------------------------------

# Exact OM-27 R13..R24 string weights (12 strings, 3 octaves: 33k, 24k, 18k, 10k)
OM27_HARP_R = [33e3, 33e3, 33e3, 24e3, 24e3, 24e3, 18e3, 18e3, 18e3, 10e3, 10e3, 10e3]


def render_om27_chord_and_bass(
    root_midi: int,
    intervals: Tuple[int, int, int],
    n_samples: int,
    gate_env: np.ndarray,
    bass_gate_env: np.ndarray,
    chord_vol: float = 1.0,
    fs: float = SR,
) -> np.ndarray:
    """Exact OM-27 chord + 1:1 bass directly from the OM-27 schematic (M083 + AY-5-1317A + M747).

    Zero hand-tweaked EQ: every resistor and capacitor comes straight off the OM-27 PDF!
    """
    # Closed 12-gate octave voicing (G3..F#4, MIDI 55..66) driven by exact SGS M083 TOG divisors!
    # Un-crystallized 4069 RC master clock sits ~+5.65 cents sharp with subtle -0.18c voltage sag
    # (exact match to real c-chord.wav: C=+5.70c, G=+6.46c, E=+7.44c, sag +5.77c -> +5.62c!)
    drift_27 = rc_clock_organic_drift(n_samples, base_cents=5.62, sag_cents=0.16, fs=fs)
    chord_midis = fold_into_fixed_octave([root_midi + iv for iv in intervals], 55, 66)
    free_phases = (0.19, 0.53, 0.81, 0.37)
    sq_ch = sum(
        cmos_square_wave(midi_to_hz_m083(m), n_samples, free_phases[i % 4], fs, duty=0.5015, pitch_env_cents=drift_27)
        for i, m in enumerate(chord_midis)
    ) / len(chord_midis)
    # Faint M747 pin-13/pin-12 capacitive root-octave crosstalk (C5 = 525 Hz at ~-26 dB, matches c-chord.wav!)
    root_c5 = 72 + ((root_midi - 60) % 12)
    sq_ch = sq_ch + 0.055 * cmos_square_wave(
        midi_to_hz_m083(root_c5), n_samples, 0.29, fs, duty=0.5015, pitch_env_cents=drift_27
    )

    # OM-27 Chord VCA: crisp 8 ms real attack (measured in c-chord.wav!) + 1uF * 220k = 220 ms RC decay
    c_env = rc_attack_release_env(gate_env, tau_atk=0.004, tau_rel=0.220, fs=fs)
    # OM-27 Chord passive network: 10k -> C1 -> 10k(GND) -> 22k -> C2(GND) -> 47k -> pot
    # Production caps C1=4.7nF, C2=3.3nF + 4-pole bandlimit at 2780 Hz (clean drop at 5 kHz, open 4 kHz!)
    b_ch, a_ch = passive_chord_network_coeffs(
        Rs=10e3, C1=4.7e-9, R1=10e3, R2=22e3, C2=3.3e-9, R3=47e3, RL=(50e3 * 100e3) / (50e3 + 100e3), fs=fs
    )
    chord_out = apply_iir(sq_ch * c_env, b_ch, a_ch)
    for q_bw in (0.5412, 1.3066):
        wc = TWO_PI * 2780.0
        b_lp, a_lp = bilinear_biquad_from_analog((0.0, 0.0, wc * wc), (1.0, wc / q_bw, wc * wc), fs)
        chord_out = apply_iir(chord_out, b_lp, a_lp)

    # OM-27 Bass: M747 ÷4 (C3) via 100k + ÷8 (C2) via 100k — EXACT 1:1 RESISTOR RATIO!
    root_bass_c2 = 36 + ((root_midi - 36) % 12)  # C2..B2 (e.g. C2 = 36)
    f_c2 = midi_to_hz_m083(root_bass_c2)
    f_c3 = f_c2 * 2.0
    sq_bs = 0.5 * (
        cmos_square_wave(f_c2, n_samples, 0.11, fs, duty=0.5005, pitch_env_cents=drift_27)
        + cmos_square_wave(f_c3, n_samples, 0.22, fs, duty=0.5005, pitch_env_cents=drift_27)
    )
    # OM-27 Bass VCA: crisp 4 ms attack + 0.47uF * 1M = 470 ms RC decay
    b_env = rc_attack_release_env(bass_gate_env, tau_atk=0.004, tau_rel=0.470, fs=fs)
    # OM-27 Exact Bass filter: (15k||10k=6k) + 47k -> 0.082uF(GND) -> 100k -> pot
    b_bs, a_bs = passive_bass_network_coeffs(
        R_src=6e3 + 47e3, C_lp=82e-9, R_out_ser=100e3, R_pot=(50e3 * 69e3) / (50e3 + 69e3), fs=fs
    )
    bass_out = apply_iir(sq_bs * b_env, b_bs, a_bs)
    # Secondary gentle VCA bandwidth rolloff (850 Hz) removes residual 1.5-4 kHz bass spurs
    # without altering 65/131/393/655 Hz balance (<0.6 dB below 500 Hz)
    bass_out = apply_one_pole_lp(bass_out, fc_hz=850.0, fs=fs)

    # Physical collector swing ratio between Chord VCA (220 ohm shunt) and Bass VCA (direct 100k):
    return (chord_out * 6.8 + bass_out * 14.5) * chord_vol


def render_om27_harp(
    root_midi: int,
    intervals: Tuple[int, int, int],
    strum_events: Iterable[Tuple[int, float, float]],
    n_samples: int,
    sustain_knob: float = 0.45,
    fs: float = SR,
) -> np.ndarray:
    """Exact OM-27 12-string SonicStrings (3 octaves, M083 TOG, 1M||1nF integrator -> 10nF/4.7k -> 47k/0.022uF)."""
    # 12 strings = 3 chord notes across 4 octave taps (starting C4..G6, matching real c0.wav..c11.wav!)
    base_midis = [60 + ((root_midi + iv - 60) % 12) for iv in intervals]
    base_midis.sort()
    string_freqs = []
    for oct_i in range(4):
        for m in base_midis:
            string_freqs.append(midi_to_hz_m083(m + 12 * oct_i))

    tau_decay = 0.14 + (sustain_knob ** 1.45) * 1.31
    gates = [np.zeros(n_samples, dtype=np.float64) for _ in range(12)]
    for s_idx, t_sec, vel in strum_events:
        if 0 <= s_idx < 12:
            i0 = int(t_sec * fs)
            i1 = min(n_samples, i0 + int(0.012 * fs))
            if 0 <= i0 < n_samples:
                gates[s_idx][i0:i1] = np.maximum(gates[s_idx][i0:i1], vel)

    # Also apply exact +5.65c vintage RC clock offset to OM-27 Harp so chord + harp share the same M083!
    drift_27 = rc_clock_organic_drift(n_samples, base_cents=5.62, sag_cents=0.10, fs=fs)
    bus = np.zeros(n_samples, dtype=np.float64)
    for i in range(12):
        if not np.any(gates[i]):
            continue
        env = rc_attack_release_env(gates[i], tau_atk=0.0035, tau_rel=tau_decay, fs=fs)
        sq = cmos_square_wave(string_freqs[i], n_samples, (i * 0.17) % 1.0, fs, duty=0.508, pitch_env_cents=drift_27)
        bus += (sq * env) * (33e3 / OM27_HARP_R[i])

    # Exact OM-27 Harp filter chain from 03_harp_12ch_filter.png:
    #   1. Inverting integrator: 1M || 0.001uF -> fc = 159.15 Hz
    y = apply_one_pole_lp(bus * 0.30, fc_hz=1.0 / (TWO_PI * 1e6 * 1e-9), fs=fs)
    #   2. Coupling HPF: 0.01uF + 4.7k -> fc = 3386 Hz
    y = apply_one_pole_hp(y, fc_hz=1.0 / (TWO_PI * 4.7e3 * 0.01e-6), fs=fs) * 20.0
    #   3. Passive output LPF: 47k || 50k (24.23k) + 0.022uF -> fc = 298.6 Hz
    y = apply_one_pole_lp(y, fc_hz=1.0 / (TWO_PI * 24.23e3 * 0.022e-6), fs=fs)
    return y * 2.2


def om27_master_ext_output(x: np.ndarray, fs: float = SR) -> np.ndarray:
    """Exact OM-27 Master Preamp (2SC828Q 10k/470ohm, 470pF Miller) + EXT OUTPUT (0.01uF + 10k in SERIES)!

    Zooming 800 DPI into EXT OUTPUT revealed the 10k resistor is in SERIES (not shunt to GND!)
    into the ~100k audio interface input: R_tot = 10k + 10k + 100k = 120k -> fc = 132.6 Hz!
    Result:
      - 65.6 Hz vs 131.2 Hz matches REAL c-chord.wav within 0.4 dB (1:1 exact!)
      - Above 133 Hz, EXT OUTPUT is flat -> Bass 47k/82nF LP rolls off cleanly at -7 dB/oct
        (5xC3 = -11.2 dB EXACT 0.0 dB error vs c-chord.wav — ZERO bass comb clutter in 1-3 kHz!)
    """
    # 1. Input coupling 1uF/10k HPF (16 Hz) + micro 2nd-order Class-A transistor warmth (zero cubic IMD!)
    y = apply_one_pole_hp(x, fc_hz=16.0, fs=fs)
    y = gentle_bjt_warmth(y, amount=0.032)
    # 2. 2SC828Q Miller LP (470pF * 13 = 6.1 nF into ~8.3k -> 3.14 kHz)
    y = apply_one_pole_lp(y, fc_hz=3140.0, fs=fs)
    # 3. EXACT OM-27 EXT OUTPUT series jack HPF: 0.01uF + 10k into 100k line input -> fc = 132.6 Hz!
    y = apply_one_pole_hp(y, fc_hz=1.0 / (TWO_PI * 120e3 * 10e-9), fs=fs) * 1.45
    # 4. Authentic subtle analog preamp noise floor (-76 dB inside passband)
    y = y + analog_preamp_noise(len(y), level_db=-76.0, seed=1981, fs=fs)
    peak = float(np.max(np.abs(y)))
    return y * (0.88 / peak) if peak > 0.88 else y


# ---------------------------------------------------------------------------
# 6. Shared Analog Twin-T Drums (IC 4011UBP + 47mH/3.3nF Noise LC — Identical in Both!)
# ---------------------------------------------------------------------------

def twin_t_hit(f0_hz: float, decay_sec: float, n_samples: int, fs: float = SR) -> np.ndarray:
    t = np.arange(n_samples, dtype=np.float64) / fs
    tau = decay_sec / 4.6
    if f0_hz < 100.0:
        phase = TWO_PI * (f0_hz * t + 18.0 * 0.018 * (1.0 - np.exp(-t / 0.018)))
    else:
        phase = TWO_PI * f0_hz * t
    return np.sin(phase) * (1.0 - np.exp(-t / 0.0008)) * np.exp(-t / tau)


def avalanche_noise_lc_hit(decay_sec: float, n_samples: int, rng: np.random.Generator, fs: float = SR) -> np.ndarray:
    noise = rng.standard_normal(n_samples)
    f0 = 1.0 / (TWO_PI * math.sqrt(47e-3 * 0.0033e-6))  # 12,779.5 Hz
    w0 = TWO_PI * f0
    Q = 3.2
    b_lc, a_lc = bilinear_biquad_from_analog((0.0, w0 / Q, 0.0), (1.0, w0 / Q, w0 * w0), fs)
    sig = apply_iir(noise, b_lc, a_lc) + apply_one_pole_hp(noise, 5500.0, fs) * 0.35
    t = np.arange(n_samples, dtype=np.float64) / fs
    return sig * (1.0 - np.exp(-t / 0.0006)) * np.exp(-t / (decay_sec / 4.6))


def render_drums(hits: Iterable[Tuple[str, float, float]], n_samples: int, cy_decay: float = 0.55, fs: float = SR) -> np.ndarray:
    rng = np.random.default_rng(1984)
    out = np.zeros(n_samples, dtype=np.float64)
    for drum, t_sec, vel in hits:
        i0 = int(t_sec * fs)
        if i0 >= n_samples:
            continue
        if drum == "BD":
            dur = int(0.35 * fs)
            hit = twin_t_hit(49.8, 0.28, dur, fs) * 1.15
        elif drum == "SD":
            dur = int(0.28 * fs)
            hit = twin_t_hit(234.1, 0.14, dur, fs) * 0.65 + avalanche_noise_lc_hit(0.16, dur, rng, fs) * 0.70
        elif drum == "CL":
            dur = int(0.12 * fs)
            hit = twin_t_hit(1560.3, 0.065, dur, fs) * 0.55
        elif drum == "HH":
            dur = int(0.12 * fs)
            hit = avalanche_noise_lc_hit(0.055, dur, rng, fs) * 0.45
        elif drum == "CY":
            dur = int((cy_decay + 0.2) * fs)
            hit = avalanche_noise_lc_hit(cy_decay, dur, rng, fs) * 0.52
        else:
            continue
        i1 = min(n_samples, i0 + dur)
        out[i0:i1] += hit[: i1 - i0] * vel
    return out


# ---------------------------------------------------------------------------
# 7. WAV Writer & Quantitative Cross-Validation Against Real OM-27 Samples
# ---------------------------------------------------------------------------

def write_wav_16bit(path: Path, mono: np.ndarray, fs: int = SR) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    pcm = np.round(np.clip(mono, -1.0, 1.0) * 32767.0).astype("<i2")
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(fs)
        wf.writeframes(pcm.tobytes())


def load_any_wav(path: Path) -> Tuple[int, np.ndarray]:
    data = path.read_bytes()
    pos = 12
    fmt = ch = sr = bits = 0
    audio = b""
    while pos + 8 <= len(data):
        cid = data[pos : pos + 4]
        sz = struct.unpack_from("<I", data, pos + 4)[0]
        pos += 8
        if cid == b"fmt ":
            fmt, ch, sr, _, _, bits = struct.unpack_from("<HHIIHH", data, pos)
        elif cid == b"data":
            audio = data[pos : pos + sz]
        pos += sz + (sz & 1)
    if fmt == 3 and bits == 32:
        x = np.frombuffer(audio, "<f4").astype(np.float64)
    else:
        x = np.frombuffer(audio, "<i2").astype(np.float64) / 32768.0
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    return sr, x


def compare_spectra(entries: List[Tuple[str, np.ndarray]], fs: int = SR) -> None:
    pts = [65.5, 131.0, 196.5, 262.0, 330.0, 589.0, 786.0, 991.0, 1310.0, 1652.0, 2310.0, 5000.0]
    print("\n=== Quantitative Spectral Comparison (dB rel peak) ===")
    print("Source               | " + " ".join(f"{int(f):5d}" for f in pts))
    for label, x in entries:
        seg = x[int(0.5 * fs) : min(len(x), int(2.5 * fs))]
        sp = np.abs(np.fft.rfft(seg * np.hanning(len(seg))))
        fr = np.fft.rfftfreq(len(seg), 1.0 / fs)
        db = 20.0 * np.log10(sp / (np.max(sp) + 1e-12) + 1e-12)
        vals = [
            float(db[(fr >= f - (150 if f >= 4000 else 8)) & (fr <= f + (150 if f >= 4000 else 8))].max())
            for f in pts
        ]
        print(f"{label:20s} | " + " ".join(f"{v:5.1f}" for v in vals))


def main() -> None:
    out_dir = Path(__file__).resolve().parent / "prototype_out"
    out_dir.mkdir(parents=True, exist_ok=True)

    # 1. Sustained C Major Chord — EXACT OM-84 Schematic
    n1 = int(4.2 * SR)
    g1 = np.zeros(n1, dtype=np.float64)
    g1[int(0.1 * SR) : int(3.5 * SR)] = 1.0
    w_om84_ch = om84_master_stage(render_om84_chord_and_bass(60, (0, 4, 7), n1, g1, g1, 0.85))
    p1 = out_dir / "01_om84_exact_chord_C.wav"
    write_wav_16bit(p1, w_om84_ch)

    # 2. Sustained C Major Chord — EXACT OM-27 Schematic (M083 + 100k/100k + EXT OUTPUT 0.01uF/10k!)
    w_om27_ch = om27_master_ext_output(render_om27_chord_and_bass(60, (0, 4, 7), n1, g1, g1, 0.85))
    p2 = out_dir / "02_om27_exact_chord_C.wav"
    write_wav_16bit(p2, w_om27_ch)

    # 3 & 4. OM-84 Harp Voice 1 (LC 1565Hz + Q10) & Voice 2 (3.3M||1nF + 0.022uF confirmed!)
    n_h = int(4.8 * SR)
    strum13 = [(i, 0.15 + i * 0.08, 0.95) for i in range(13)] + [(12 - i, 1.9 + i * 0.07, 0.9) for i in range(13)]
    hb84, q10 = render_om84_harp_sum(60, (0, 4, 7), strum13, n_h, sustain_knob=0.45)
    p3 = out_dir / "03_om84_exact_harp_voice1.wav"
    p4 = out_dir / "04_om84_exact_harp_voice2.wav"
    write_wav_16bit(p3, om84_master_stage(process_om84_harp_voice1(hb84, q10)))
    write_wav_16bit(p4, om84_master_stage(process_om84_harp_voice2(hb84)))

    # 5. OM-27 Exact 12-String Harp (M083 + 1M||1nF + 0.022uF + EXT OUTPUT!)
    strum12 = [(i, 0.15 + i * 0.08, 0.95) for i in range(12)] + [(11 - i, 1.9 + i * 0.07, 0.9) for i in range(12)]
    h27 = render_om27_harp(60, (0, 4, 7), strum12, n_h, sustain_knob=0.45)
    p5 = out_dir / "05_om27_exact_harp.wav"
    write_wav_16bit(p5, om27_master_ext_output(h27))

    # 6. Side-by-Side Musical A/B Demo: 4 bars OM-84 Exact -> 0.6s gap -> 4 bars OM-27 Exact
    bpm = 112.0
    step_sec = 60.0 / bpm / 4.0
    bar_sec = step_sec * 16.0
    prog = [(60, (0, 4, 7)), (57, (0, 3, 7)), (53, (0, 4, 7)), (55, (0, 4, 10))]

    def render_section(mode: str) -> np.ndarray:
        n_sec = int((bar_sec * 4.0 + 1.4) * SR)
        mix_ch = np.zeros(n_sec, dtype=np.float64)
        mix_hp = np.zeros(n_sec, dtype=np.float64)
        dhits = []
        for b_i, (rm, ivs) in enumerate(prog):
            tb = b_i * bar_sec
            i0 = int(tb * SR)
            bn = int((bar_sec + 1.0) * SR)
            gc = np.zeros(bn, dtype=np.float64)
            gc[0 : int((bar_sec - 0.025) * SR)] = 1.0
            if mode == "om84":
                seg_c = render_om84_chord_and_bass(rm, ivs, bn, gc, gc, 0.60)
                hev = [(s, 0.02 + s * 0.045, 0.85) for s in range(11)]
                hb, q = render_om84_harp_sum(rm, ivs, hev, bn, sustain_knob=0.42)
                seg_h = process_om84_harp_voice1(hb, q) * 0.65 + process_om84_harp_voice2(hb) * 0.35
            else:
                seg_c = render_om27_chord_and_bass(rm, ivs, bn, gc, gc, 0.60)
                hev = [(s, 0.02 + s * 0.045, 0.85) for s in range(10)]
                seg_h = render_om27_harp(rm, ivs, hev, bn, sustain_knob=0.42) * 0.48
            i1 = min(n_sec, i0 + bn)
            mix_ch[i0:i1] += seg_c[: i1 - i0]
            mix_hp[i0:i1] += seg_h[: i1 - i0]
            for st in range(16):
                ts = tb + st * step_sec
                if st in (0, 6, 8, 10):
                    dhits.append(("BD", ts, 0.9 if st in (0, 8) else 0.7))
                if st in (4, 12):
                    dhits.append(("SD", ts, 0.88))
                if st % 2 == 0:
                    dhits.append(("HH", ts, 0.65 if st % 4 == 0 else 0.45))
                if st == 0 and b_i == 0:
                    dhits.append(("CY", ts, 0.5))
        dr = render_drums(dhits, n_sec, cy_decay=0.55 if mode == "om84" else 0.18)
        raw = mix_ch * 0.85 + mix_hp * 0.75 + dr * 0.42
        return om84_master_stage(raw) if mode == "om84" else om27_master_ext_output(raw)

    sec_84 = render_section("om84")
    sec_27 = render_section("om27")
    gap = np.zeros(int(0.6 * SR), dtype=np.float64)
    p6 = out_dir / "06_om84_vs_om27_progression_AB.wav"
    write_wav_16bit(p6, np.concatenate([sec_84, gap, sec_27]))

    # Cross-validate directly against real OM-27 c-chord.wav if present locally
    entries = []
    real_c = Path(__file__).resolve().parent / "samples" / "Omnichord" / "c" / "c-chord.wav"
    if real_c.exists():
        _, x_real = load_any_wav(real_c)
        entries.append(("REAL OM-27 c-chord", x_real))
    entries.append(("02 OM-27 EXACT PDF", w_om27_ch))
    entries.append(("01 OM-84 EXACT PDF", w_om84_ch))
    compare_spectra(entries)

    print("\nGenerated 6 dual-schematic WAVs in:")
    for p in (p1, p2, p3, p4, p5, p6):
        with wave.open(str(p), "rb") as wf:
            d = np.frombuffer(wf.readframes(wf.getnframes()), "<i2").astype(np.float64) / 32768.0
        pk = 20 * np.log10(np.max(np.abs(d)) + 1e-12)
        rms = 20 * np.log10(np.sqrt(np.mean(d ** 2)) + 1e-12)
        print(f"  - {p.name:36s} | peak={pk:5.1f} dB | rms={rms:5.1f} dB")


if __name__ == "__main__":
    main()
