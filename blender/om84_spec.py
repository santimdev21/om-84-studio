"""
OM-84 Studio — Single Source of Truth (SSOT) 3D Specification in Millimeters.

Exact Suzuki Omnichord System Two (OM-84, 1984) geometry measured directly from:
  - docs/references/om84-silhouette-cutout.png (orthographic top-down silhouette)
  - docs/references/om84-macros/09..14-studiorepair-*.jpg (macro studio shots)

Coordinate system (2D Panel Space):
  - X: 0 .. SHELL_WIDTH_MM (465.0 mm, left to right)
  - Y: 0 .. SHELL_HEIGHT_MM (247.48 mm, top to bottom in 2D image/silkscreen space)
  - In Blender 3D (Z-up during modeling; easily exportable Y-up glTF):
      bx = (x_mm - SHELL_WIDTH_MM / 2.0) * 0.001   (meters, +X right)
      by = (SHELL_HEIGHT_MM / 2.0 - y_mm) * 0.001  (meters, +Y up on screen)
      bz = z_mm * 0.001                            (meters, +Z toward top camera)

Naming convention matches glTF/Web/JUCE automation contracts:
  BTN_CHORD_<ROOT>_<ROW>, BTN_POWER, BTN_RHYTHM_BANK, BTN_RHYTHM_01..05,
  BTN_AUTOBASS, BTN_MEM_POWER, BTN_MEM_REC, BTN_MEM_DEL, BTN_MEM_ENTER,
  KNOB_MASTER_VOL, KNOB_HARP_VOL, KNOB_VOICE_BLEND, KNOB_SUSTAIN,
  KNOB_SOLO_VOL, KNOB_CHORD_VOL, KNOB_TEMPO, KNOB_RHYTHM_VOL,
  LED_POWER, LED_MEMORY, STRUM_ZONE_01..12, STRUM_MUTE.
"""

import math
import os
import numpy as np

# Project paths
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
REF_SILHOUETTE = os.path.join(PROJECT_ROOT, "docs", "references", "om84-silhouette-cutout.png")
LOGO_OMNICHORD = os.path.join(PROJECT_ROOT, "docs", "references", "logos", "omnichord-logo-hd.jpg")
LOGO_SUZUKI = os.path.join(PROJECT_ROOT, "docs", "references", "logos", "suzuki-logo-hd.png")
OUT_DIR = os.path.join(SCRIPT_DIR, "out")
ASSETS_UI_DIR = os.path.join(PROJECT_ROOT, "assets", "ui")

# Physical dimensions (mm) — real aspect 948/505 = 1.8772 from om84-silhouette-cutout.png
SHELL_WIDTH_MM = 465.0
SHELL_HEIGHT_MM = 247.48
SHELL_THICKNESS_MM = 46.0
SHELL_TOP_Z_MM = 46.0
SHELL_EDGE_BEVEL_MM = 8.5

# Mechanical parameters
BUTTON_TRAVEL_MM = 2.4
KNOB_SWEEP_DEG = 270.0   # -135 deg to +135 deg (7 o'clock to 5 o'clock)
KNOB_MIN_DEG = -135.0
KNOB_MAX_DEG = 135.0
SPEAKER_DIAMETER_MM = 70.0
SPEAKER_CENTER_MM = (380.5, 84.5)

# Primary Hero 3D Studio Camera (18 deg eye-level desk angle, 85 mm telephoto for authentic 3D depth)
CAMERA_TILT_DEG = 18.0
CAMERA_LENS_MM = 85.0

# Silkscreen resolution (4K horizontal, exact aspect of shell bbox + margin)
SILK_PAD_MM = 8.0
SILK_W = 4096
SILK_H = int(round(SILK_W * (SHELL_HEIGHT_MM + 2 * SILK_PAD_MM) / (SHELL_WIDTH_MM + 2 * SILK_PAD_MM)))

# Official Suzuki OM-84 roots in Circle of Fifths order (matches js/music/theory.js!)
OM84_ROOTS = ("Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#")
OM84_ROOT_IDS = ("Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "Gb")

# Piano-landmark off-white keys in MINOR row: cols 0 (Db), 3 (Bb), 7 (D), 10 (B)
MINOR_LIGHT_COLS = frozenset({0, 3, 7, 10})

# Molded tactile raised symbols on the 36 chord keycaps (verified from 10-studiorepair-chord-buttons.jpg)
# Key: (row_idx, col_idx) -> symbol_id
CHORD_SYMBOLS = {
    (0, 2): "arrow_down",   # Eb MAJ
    (0, 3): "arrow_up",     # Bb MAJ
    (0, 8): "bullseye",     # A MAJ
    (0, 9): "bullseye",     # E MAJ
    (0, 10): "bullseye",    # B MAJ
    (1, 8): "bracket_c",    # A MIN
    (1, 9): "bracket_c",    # E MIN
    (1, 10): "bracket_c",   # B MIN
    (2, 4): "triangle",     # F 7th
    (2, 5): "triangle",     # C 7th
    (2, 6): "triangle",     # G 7th
    (2, 8): "cross",        # A 7th
    (2, 9): "cross",        # E 7th
    (2, 10): "cross",       # B 7th
}

# Exact structural divider coordinates (mm) — calibrated 90° ortho to 09-studiorepair-top-view.jpg (max residual 0.17 mm)
DIVIDER_LEFT_TOP = (94.66, 8.5)
DIVIDER_LEFT_BOT = (89.18, 237.5)
DIVIDER_GAP_MM = 2.35

LEFT_H_DIVIDERS_Y = (61.14, 102.50, 157.74)  # Below MASTER, LEVEL/MODE, RHYTHM
LEFT_H_DIVIDER_GAP_MM = 1.80
DIVIDER_STRUM_L_X = 278.9
DIVIDER_STRUM_R_X = 330.8

# Chord matrix geometry (mm) — calibrated 90° ortho to 09-studiorepair-top-view.jpg
MATRIX_COL0_X = 111.9
MATRIX_COL_DX = 13.0
MATRIX_ROW0_Y = 103.4
MATRIX_ROW_DY = 18.0
MATRIX_SLANT_DX = 5.95  # horizontal shift per row (~18.3 deg)
MATRIX_KEY_W = 8.6
MATRIX_KEY_H = 10.6
MATRIX_KEY_TOP_Z = 3.0  # height above faceplate when UP

# Grid header/footer Y coordinates
MATRIX_GRID_TOP_Y = 87.9
MATRIX_GRID_BOT_Y = 149.2


def build_chord_buttons():
    """Return list of dicts for all 36 chord matrix pushbuttons."""
    row_names = ("MAJ", "MIN", "7TH")
    row_keys = ("maj", "min", "seventh")
    buttons = []
    for r in range(3):
        for c in range(12):
            cx = MATRIX_COL0_X + c * MATRIX_COL_DX + r * MATRIX_SLANT_DX
            cy = MATRIX_ROW0_Y + r * MATRIX_ROW_DY
            is_light = (r == 0) or (r == 1 and c in MINOR_LIGHT_COLS)
            symbol = CHORD_SYMBOLS.get((r, c), None)
            archetype = ("white" if is_light else "grey") + ("_" + symbol if symbol else "")
            buttons.append({
                "name": f"BTN_CHORD_{OM84_ROOT_IDS[c]}_{row_names[r]}",
                "index": r * 12 + c,
                "row": r,
                "col": c,
                "row_key": row_keys[r],
                "root": OM84_ROOT_IDS[c],
                "label": OM84_ROOTS[c],
                "x": round(cx, 3),
                "y": round(cy, 3),
                "w": MATRIX_KEY_W,
                "h": MATRIX_KEY_H,
                "height_mm": MATRIX_KEY_TOP_Z,
                "color_role": "key_white" if is_light else "key_grey",
                "symbol": symbol,
                "archetype": archetype,
                "shape": "rect",
                "well_pad": 0.46,
            })
    return buttons


# Left-dome pushbuttons (12 physical buttons) — calibrated 90° ortho ±0.3 mm to 09-studiorepair-top-view.jpg
LEFT_BUTTONS = [
    # MASTER CONTROL
    {
        "name": "BTN_POWER",
        "param": "power",
        "x": 55.1, "y": 48.5, "w": 8.8, "h": 10.6, "height_mm": 3.2,
        "color_role": "accent_red", "shape": "rect", "well_pad": 0.48, "bevel_well": True, "trough": None,
    },
    # RHYTHM — 6 buttons inside one continuous 3D recessed trough (pitch 13.22 mm)
    {
        "name": "BTN_RHYTHM_BANK",
        "param": "rhythmBank",
        "x": 16.2, "y": 116.7, "w": 8.4, "h": 10.6, "height_mm": 3.2,
        "color_role": "bank_accent", "shape": "rect", "well_pad": 0.42, "trough": "rhythm",
    },
    {
        "name": "BTN_RHYTHM_01", "top_label": "rock 1", "bot_label": "march",
        "styles": ("rock1", "march"),
        "x": 29.4, "y": 116.7, "w": 8.4, "h": 10.6, "height_mm": 3.2,
        "color_role": "key_grey", "shape": "rect", "well_pad": 0.42, "trough": "rhythm",
    },
    {
        "name": "BTN_RHYTHM_02", "top_label": "rock 2", "bot_label": "tango",
        "styles": ("rock2", "tango"),
        "x": 42.6, "y": 116.7, "w": 8.4, "h": 10.6, "height_mm": 3.2,
        "color_role": "key_grey", "shape": "rect", "well_pad": 0.42, "trough": "rhythm",
    },
    {
        "name": "BTN_RHYTHM_03", "top_label": "disco", "bot_label": "blues",
        "styles": ("disco", "blues"),
        "x": 55.9, "y": 116.7, "w": 8.4, "h": 10.6, "height_mm": 3.2,
        "color_role": "key_grey", "shape": "rect", "well_pad": 0.42, "trough": "rhythm",
    },
    {
        "name": "BTN_RHYTHM_04", "top_label": "latin", "bot_label": "swing",
        "styles": ("latin", "swing"),
        "x": 69.1, "y": 116.7, "w": 8.4, "h": 10.6, "height_mm": 3.2,
        "color_role": "key_grey", "shape": "rect", "well_pad": 0.42, "trough": "rhythm",
    },
    {
        "name": "BTN_RHYTHM_05", "top_label": "country", "bot_label": "waltz",
        "styles": ("country", "waltz"),
        "x": 82.3, "y": 116.7, "w": 8.4, "h": 10.6, "height_mm": 3.2,
        "color_role": "key_grey", "shape": "rect", "well_pad": 0.42, "trough": "rhythm",
    },
    # RHYTHM — chord only / auto bass sync (black)
    {
        "name": "BTN_AUTOBASS",
        "param": "autoBass",
        "x": 33.7, "y": 137.6, "w": 8.8, "h": 10.6, "height_mm": 3.2,
        "color_role": "accent_black", "shape": "rect", "well_pad": 0.48, "bevel_well": True, "trough": None,
    },
    # CHORD MEMORY INTERFACE
    {
        "name": "BTN_MEM_POWER",
        "param": "memory",
        "x": 51.1, "y": 179.7, "w": 8.8, "h": 10.6, "height_mm": 3.2,
        "color_role": "mem_accent", "shape": "rect", "well_pad": 0.42, "bevel_well": True, "trough": None,
    },
    {
        "name": "BTN_MEM_REC",
        "action": "chord-memory-rec",
        "x": 62.6, "y": 179.7, "w": 8.8, "h": 10.6, "height_mm": 3.2,
        "color_role": "key_grey", "shape": "rect", "well_pad": 0.42, "bevel_well": True, "trough": None,
    },
    {
        "name": "BTN_MEM_DEL",
        "action": "chord-memory-clear",
        "x": 75.2, "y": 179.7, "w": 8.8, "h": 10.6, "height_mm": 3.2,
        "color_role": "key_grey", "shape": "rect", "well_pad": 0.42, "bevel_well": True, "trough": None,
    },
    {
        "name": "BTN_MEM_ENTER",
        "action": "chord-memory-play",
        "x": 70.6, "y": 204.7, "w": 21.0, "h": 10.6, "height_mm": 3.4,
        "color_role": "accent_black", "shape": "pill", "well_pad": 0.56, "bevel_well": True, "trough": None,
    },
]

# Continuous physical 3D recessed trough for the 6 rhythm buttons
RHYTHM_TROUGH = {
    "x0": 10.6, "x1": 87.9, "y0": 110.1, "y1": 123.3, "depth_mm": 1.8, "radius_mm": 2.2,
}

# 6 physical knob assemblies (4 single + 2 dual-concentric = 8 interactive parameters)
# Single knobs and dual inner knobs match at 4.8 mm; dual outer rings sit lower at 3.2 mm (faithful to Soundgas ref).
KNOBS = [
    {
        "name": "KNOB_MASTER_VOL",
        "kind": "single",
        "param": "masterVolume",
        "x": 77.2, "y": 45.8,
        "outer_dia": 18.2, "height_mm": 4.8,
        "default_angle_deg": 25.0,
    },
    {
        "name": "KNOB_SONIC_DUAL",
        "kind": "dual",
        "outer_name": "KNOB_HARP_VOL", "outer_param": "harpVolume",
        "inner_name": "KNOB_VOICE_BLEND", "inner_param": "voiceBlend",
        "x": 36.6, "y": 76.6,
        "outer_dia": 17.6, "outer_height_mm": 3.2,
        "inner_dia": 11.6, "inner_height_mm": 4.8,
        "default_outer_deg": 35.0, "default_inner_deg": -30.0,
    },
    {
        "name": "KNOB_SUSTAIN",
        "kind": "single",
        "param": "harpSustain",
        "x": 56.5, "y": 76.6,
        "outer_dia": 17.8, "height_mm": 4.8,
        "default_angle_deg": 65.0,
    },
    {
        "name": "KNOB_CHORD_DUAL",
        "kind": "dual",
        "outer_name": "KNOB_SOLO_VOL", "outer_param": "soloVolume",
        "inner_name": "KNOB_CHORD_VOL", "inner_param": "chordVolume",
        "x": 76.4, "y": 76.6,
        "outer_dia": 17.6, "outer_height_mm": 3.2,
        "inner_dia": 11.6, "inner_height_mm": 4.8,
        "default_outer_deg": -25.0, "default_inner_deg": 40.0,
    },
    {
        "name": "KNOB_TEMPO",
        "kind": "single",
        "param": "tempo",
        "x": 54.7, "y": 138.9,
        "outer_dia": 18.2, "height_mm": 4.8,
        "default_angle_deg": -45.0,
    },
    {
        "name": "KNOB_RHYTHM_VOL",
        "kind": "single",
        "param": "rhythmVolume",
        "x": 74.7, "y": 138.9,
        "outer_dia": 18.2, "height_mm": 4.8,
        "default_angle_deg": -35.0,
    },
]

# 2 physical ruby LED lenses on the faceplate
LEDS = [
    {"name": "LED_POWER", "param": "power", "x": 55.1, "y": 38.3, "dia": 3.2},
    {"name": "LED_MEMORY", "param": "memory", "x": 35.4, "y": 163.5, "dia": 3.2},
]

# SonicStrings capacitive plate & MUTE pad
STRUMPLATE = {
    "plate_x0": 282.8, "plate_x1": 326.8,
    "plate_y0": 29.0,  "plate_y1": 166.0,
    "strip_x0": 286.8, "strip_x1": 304.8,
    "strip_y0": 36.2,  "strip_y1": 159.4,
    "num_ribs": 78,
    "num_zones": 12,
    "dot_x": 284.4,
    "dots_y": (38.0, 68.5, 99.0, 129.5, 158.0),
    "mute": {"name": "STRUM_MUTE", "x0": 313.8, "x1": 322.6, "y0": 54.0, "y1": 60.4, "bars": 6},
}

# Speaker grille vertical louvers — authentic Suzuki OM-84 two-stage molded design:
#   1) 27 shallow drafted outer flutes (2.15 -> 1.85 mm, 1.15 mm deep) across full contour
#   2) Narrow 1.18 mm through-slits ONLY inside the 70 mm speaker circle & segmented by
#      3 monolithic horizontal bridges at the groove-floor plane (z = top_z - 1.15 mm).
SPEAKER_GRILLE = {
    "x0": 334.800,
    "x1": 454.357,
    "num_slots": 27,
    "pitch_mm": 4.5983,
    "groove_top_w_mm": 2.2992,
    "groove_bot_w_mm": 2.00,
    "groove_depth_mm": 1.10,
    "slit_w_mm": 1.15,
    "ceiling_mm": 2.20,
    "inset_from_shell_mm": 9.5,
    "cross_ribs_y_mm": (67.2, 84.5, 101.8),
    "cross_rib_w_mm": 2.1,
}

# Material color palettes (linear-calibrated sRGB hex references matched to StudioRepair & Official Grey)
THEMES = {
    "ivory": {
        "shell_hex": "#E9DFCB",
        "shell_metallic": 0.0,
        "shell_roughness": 0.34,
        "shell_clearcoat": 0.14,
        "ink_hex": "#101B2E",
        "key_white_hex": "#F8F6F0",
        "key_grey_hex": "#8D9297",
        "knob_hex": "#80868C",
        "knob_inner_hex": "#787E84",
        "accent_red_hex": "#CE231C",
        "accent_blue_hex": "#2672BA",
        "accent_black_hex": "#43474D",
        "strum_plate_hex": "#E7E8E3",
        "strum_rib_hex": "#3B4046",
    },
    "grey": {
        # Official OM-84 metallic sage-pewter finish (verified from om84-grey-official.jpg)
        "shell_hex": "#B4B8B0",
        "shell_metallic": 0.20,
        "shell_roughness": 0.30,
        "shell_clearcoat": 0.14,
        "ink_hex": "#0D1117",
        "key_white_hex": "#CFD1CA",
        "key_grey_hex": "#72777C",
        "knob_hex": "#6E747A",
        "knob_inner_hex": "#666C72",
        "accent_red_hex": "#C4211A",
        "accent_blue_hex": "#2564A4",
        "accent_black_hex": "#383C42",
        "strum_plate_hex": "#BFC3BB",
        "strum_rib_hex": "#2D3136",
    },
}


def hex_to_linear_rgba(hex_str, alpha=1.0):
    """Convert sRGB #RRGGBB hex string to Blender linear RGBA tuple."""
    h = hex_str.lstrip("#")
    srgb = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    lin = [((c + 0.055) / 1.055) ** 2.4 if c > 0.04045 else c / 12.92 for c in srgb]
    return (lin[0], lin[1], lin[2], alpha)


def mm_to_blender(x_mm, y_mm, z_mm=0.0):
    """Map 2D panel mm (origin top-left) to Blender meters (centered, +Z up)."""
    bx = (x_mm - SHELL_WIDTH_MM * 0.5) * 0.001
    by = (SHELL_HEIGHT_MM * 0.5 - y_mm) * 0.001
    bz = z_mm * 0.001
    return (bx, by, bz)


def mm_to_silk_px(x_mm, y_mm):
    """Map 2D panel mm to 4K silkscreen pixel coordinates."""
    u = (x_mm + SILK_PAD_MM) / (SHELL_WIDTH_MM + 2.0 * SILK_PAD_MM)
    v = (y_mm + SILK_PAD_MM) / (SHELL_HEIGHT_MM + 2.0 * SILK_PAD_MM)
    return (u * SILK_W, v * SILK_H)


def mm_to_uv(x_mm, y_mm):
    """Map 2D panel mm to Blender UV coordinates (0..1, V=0 at bottom)."""
    u = (x_mm + SILK_PAD_MM) / (SHELL_WIDTH_MM + 2.0 * SILK_PAD_MM)
    v = 1.0 - (y_mm + SILK_PAD_MM) / (SHELL_HEIGHT_MM + 2.0 * SILK_PAD_MM)
    return (u, v)


def _extract_raw_alpha_contour(png_path):
    """Read alpha mask from om84-silhouette-cutout.png without requiring PIL inside Blender."""
    try:
        from PIL import Image
        img = Image.open(png_path).convert("RGBA")
        arr = np.asarray(img)
        alpha = arr[:, :, 3] > 128
    except ImportError:
        import bpy
        img = bpy.data.images.load(png_path, check_existing=True)
        w, h = img.size[0], img.size[1]
        pix = np.array(img.pixels[:], dtype=np.float32).reshape((h, w, 4))
        # Blender image pixels are bottom-to-top; flip vertically to top-down
        pix = pix[::-1, :, :]
        alpha = pix[:, :, 3] > 0.5

    ys, xs = np.where(alpha)
    x0, x1 = int(xs.min()), int(xs.max())
    y0, y1 = int(ys.min()), int(ys.max())
    bw = float(x1 - x0)
    bh = float(y1 - y0)

    # Trace closed outer boundary cleanly using column top/bottom + end caps
    top_pts = []
    bot_pts = []
    for px in range(x0, x1 + 1):
        col = np.where(alpha[:, px])[0]
        if col.size == 0:
            continue
        mx = ((px - x0) / bw) * SHELL_WIDTH_MM
        top_pts.append((mx, ((col[0] - y0) / bh) * SHELL_HEIGHT_MM))
        bot_pts.append((mx, ((col[-1] - y0) / bh) * SHELL_HEIGHT_MM))

    # Left rounded nose cap (rows around left extreme)
    left_cap = []
    for py in range(int(bot_pts[0][1] / SHELL_HEIGHT_MM * bh + y0), int(top_pts[0][1] / SHELL_HEIGHT_MM * bh + y0), -1):
        row = np.where(alpha[py, :])[0]
        if row.size > 0 and row[0] < x0 + 25:
            left_cap.append((((row[0] - x0) / bw) * SHELL_WIDTH_MM, ((py - y0) / bh) * SHELL_HEIGHT_MM))

    # Right rounded tail cap
    right_cap = []
    for py in range(int(top_pts[-1][1] / SHELL_HEIGHT_MM * bh + y0), int(bot_pts[-1][1] / SHELL_HEIGHT_MM * bh + y0)):
        row = np.where(alpha[py, :])[0]
        if row.size > 0 and row[-1] > x1 - 25:
            right_cap.append((((row[-1] - x0) / bw) * SHELL_WIDTH_MM, ((py - y0) / bh) * SHELL_HEIGHT_MM))

    raw = top_pts + right_cap + list(reversed(bot_pts)) + left_cap
    return np.array(raw, dtype=np.float64)


def extract_smooth_contour_mm(num_points=220, smooth_sigma=3.2):
    """
    Extract a C2-smooth, uniformly-spaced closed 2D polygon (clockwise in 2D mm space)
    directly from om84-silhouette-cutout.png.
    """
    raw = _extract_raw_alpha_contour(REF_SILHOUETTE)
    # Remove consecutive duplicate points
    diffs = np.diff(raw, axis=0, prepend=raw[-1:])
    seg_len = np.hypot(diffs[:, 0], diffs[:, 1])
    keep = seg_len > 1e-4
    pts = raw[keep]

    # Arc-length uniform resampling
    diffs = np.diff(np.vstack([pts, pts[0:1]]), axis=0)
    lens = np.hypot(diffs[:, 0], diffs[:, 1])
    cum = np.concatenate([[0.0], np.cumsum(lens)])
    total = cum[-1]
    targets = np.linspace(0.0, total, num_points, endpoint=False)
    xs = np.interp(targets, cum, np.append(pts[:, 0], pts[0, 0]))
    ys = np.interp(targets, cum, np.append(pts[:, 1], pts[0, 1]))

    # Periodic Gaussian smoothing to eliminate pixel stair-stepping while keeping exact silhouette
    k_rad = int(math.ceil(smooth_sigma * 3.5))
    kx = np.arange(-k_rad, k_rad + 1, dtype=np.float64)
    kernel = np.exp(-0.5 * (kx / smooth_sigma) ** 2)
    kernel /= kernel.sum()

    def smooth_periodic(arr):
        pad = np.concatenate([arr[-k_rad:], arr, arr[:k_rad]])
        return np.convolve(pad, kernel, mode="valid")

    xs = smooth_periodic(xs)
    ys = smooth_periodic(ys)

    # Re-normalize exact outer bounds to [0, SHELL_WIDTH_MM] x [0, SHELL_HEIGHT_MM]
    xs = (xs - xs.min()) / (xs.max() - xs.min()) * SHELL_WIDTH_MM
    ys = (ys - ys.min()) / (ys.max() - ys.min()) * SHELL_HEIGHT_MM
    return np.column_stack([xs, ys])


def offset_contour_inward(contour_mm, inset_mm):
    """Compute smooth inward normal offset of a closed clockwise 2D contour (Y-down)."""
    pts = np.asarray(contour_mm, dtype=np.float64)
    n = len(pts)
    # Check signed area in Y-down coordinates: positive = clockwise
    area = 0.5 * np.sum(pts[:, 0] * np.roll(pts[:, 1], -1) - np.roll(pts[:, 0], -1) * pts[:, 1])
    sign = 1.0 if area > 0 else -1.0

    prev_pts = np.roll(pts, 1, axis=0)
    next_pts = np.roll(pts, -1, axis=0)
    tangents = next_pts - prev_pts
    t_len = np.hypot(tangents[:, 0], tangents[:, 1])
    t_len = np.where(t_len < 1e-9, 1.0, t_len)
    tx = tangents[:, 0] / t_len
    ty = tangents[:, 1] / t_len
    # In Y-down clockwise polygon, inward normal is (-ty, tx)
    nx = -ty * sign
    ny = tx * sign
    out = np.column_stack([pts[:, 0] + nx * inset_mm, pts[:, 1] + ny * inset_mm])
    return out


def contour_y_bounds_at_x(contour_mm, x_mm):
    """Return (y_top, y_bot) of closed 2D contour at given x_mm."""
    pts = np.asarray(contour_mm, dtype=np.float64)
    n = len(pts)
    hits = []
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        if (x1 <= x_mm < x2) or (x2 <= x_mm < x1):
            t = (x_mm - x1) / (x2 - x1)
            hits.append(y1 + t * (y2 - y1))
    if len(hits) < 2:
        return None
    return (min(hits), max(hits))


def contour_x_bounds_at_y(contour_mm, y_mm):
    """Return (x_left, x_right) of closed 2D contour at given y_mm."""
    pts = np.asarray(contour_mm, dtype=np.float64)
    n = len(pts)
    hits = []
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        if (y1 <= y_mm < y2) or (y2 <= y_mm < y1):
            t = (y_mm - y1) / (y2 - y1)
            hits.append(x1 + t * (x2 - x1))
    if len(hits) < 2:
        return None
    return (min(hits), max(hits))


def left_divider_x_at_y(y_mm):
    """X coordinate of the left-dome vertical divider centerline at y_mm."""
    x0, y0 = DIVIDER_LEFT_TOP
    x1, y1 = DIVIDER_LEFT_BOT
    t = (y_mm - y0) / (y1 - y0)
    return x0 + t * (x1 - x0)


if __name__ == "__main__":
    contour = extract_smooth_contour_mm()
    print(f"OM-84 spec OK: {SHELL_WIDTH_MM}x{SHELL_HEIGHT_MM}x{SHELL_THICKNESS_MM} mm, "
          f"contour={len(contour)} pts, chord_btns={len(build_chord_buttons())}, "
          f"left_btns={len(LEFT_BUTTONS)}, knobs={len(KNOBS)}")
