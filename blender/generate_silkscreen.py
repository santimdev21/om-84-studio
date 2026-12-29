"""
OM-84 Studio — High-Resolution 4K Silkscreen Generator (Pillow 2x Supersampled AA).

Generates razor-sharp transparent PNG silkscreen graphics directly from om84_spec.py
coordinates for both official Suzuki OM-84 finishes:
  - blender/out/silkscreen_ivory_4k.png  (deep navy ink #22324A)
  - blender/out/silkscreen_grey_4k.png   (dark charcoal ink #1B2027)

Guaranteed 0.0 mm alignment with the 3D Blender mesh because both read om84_spec.py.
"""

import os
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import om84_spec as spec


def _font_search_dirs():
    """Directorios de fuentes multiplataforma (OM84_FONT_DIR tiene prioridad)."""
    dirs = []
    env_dir = os.environ.get("OM84_FONT_DIR")
    if env_dir:
        dirs.append(env_dir)
    if sys.platform.startswith("win"):
        win_dir = os.environ.get("WINDIR") or os.environ.get("SystemRoot") or r"C:\Windows"
        dirs.append(os.path.join(win_dir, "Fonts"))
        local_app = os.environ.get("LOCALAPPDATA")
        if local_app:
            dirs.append(os.path.join(local_app, "Microsoft", "Windows", "Fonts"))
    elif sys.platform == "darwin":
        dirs.extend([
            "/System/Library/Fonts",
            "/Library/Fonts",
            os.path.expanduser("~/Library/Fonts"),
        ])
    else:
        dirs.extend([
            "/usr/share/fonts",
            "/usr/local/share/fonts",
            os.path.expanduser("~/.fonts"),
            os.path.expanduser("~/.local/share/fonts"),
        ])
    seen = set()
    existing = []
    for d in dirs:
        if d and d not in seen and os.path.isdir(d):
            seen.add(d)
            existing.append(d)
    return existing


FONT_DIRS = _font_search_dirs()
_FONT_PATH_CACHE = {}
_FONT_FALLBACKS = [
    "DejaVuSans-Bold.ttf", "LiberationSans-Bold.ttf",
    "DejaVuSans.ttf", "LiberationSans-Regular.ttf",
]


def _find_font_path(name):
    if name in _FONT_PATH_CACHE:
        return _FONT_PATH_CACHE[name]
    found = None
    for d in FONT_DIRS:
        p = os.path.join(d, name)
        if os.path.isfile(p):
            found = p
            break
    if found is None:
        for d in FONT_DIRS:
            for root, _dirs, files in os.walk(d):
                if name in files:
                    found = os.path.join(root, name)
                    break
            if found is not None:
                break
    _FONT_PATH_CACHE[name] = found
    return found


def load_font(candidates, size_px):
    size = max(8, int(round(size_px)))
    for name in list(candidates) + _FONT_FALLBACKS:
        p = _find_font_path(name)
        if p:
            try:
                return ImageFont.truetype(p, size)
            except OSError:
                continue
    return ImageFont.load_default()


def hex_rgb(h):
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def draw_centered_text(draw, xy, text, font, fill, anchor="mm"):
    draw.text(xy, text, font=font, fill=fill, anchor=anchor)


def draw_latch_icon(draw, cx, cy, s, pressed, fill):
    """Draw the authentic Suzuki latching pushbutton silhouette icon (up vs down)."""
    # Base plate line
    draw.rectangle([cx - 2.3 * s, cy + 0.55 * s, cx + 2.3 * s, cy + 1.05 * s], fill=fill)
    if pressed:
        # Pressed-down low cap
        draw.rectangle([cx - 1.5 * s, cy - 0.15 * s, cx + 1.5 * s, cy + 0.65 * s], fill=fill)
    else:
        # Popped-up tall cap
        draw.rectangle([cx - 1.5 * s, cy - 1.45 * s, cx + 1.5 * s, cy + 0.65 * s], fill=fill)


def draw_concentric_icon(draw, cx, cy, r, fill, w):
    """Draw the Suzuki dual-concentric knob symbol (outer C-ring + inner dot/pointer)."""
    # Outer open ring
    bbox_o = [cx - r, cy - r, cx + r, cy + r]
    draw.arc(bbox_o, start=35, end=325, fill=fill, width=w)
    # Inner filled ring/dot
    ri = r * 0.45
    draw.ellipse([cx - ri, cy - ri, cx + ri, cy + ri], fill=fill)
    # Pointer line to right
    draw.line([(cx + ri * 0.6, cy), (cx + r * 1.15, cy)], fill=fill, width=max(1, w))


def stamp_exact_logo(canvas_img, logo_path, cx_mm, cy_mm, target_w_mm, to_px, sc, ink,
                     low_cut=0.22, high_cut=0.58, erase_frac_box=None,
                     rotate_deg=0.0, repair_wear=True):
    """
    Extract a crisp, halo-free, deskewed (0.0 deg parallel) alpha mask from a scanned
    Suzuki logo PNG, repair tiny wear gaps, upscale smoothly with bicubic + smoothstep,
    tint to the exact theme ink color, and composite onto the 8K supersampled silkscreen.
    Returns (x0_mm, y0_mm, w_mm, h_mm) on success, or None if missing.
    """
    if not os.path.exists(logo_path):
        return None

    src = Image.open(logo_path).convert("L")
    # Mild unsharp mask before thresholding preserves crisp 1-px thin strokes
    src = src.filter(ImageFilter.UnsharpMask(radius=1.0, percent=130, threshold=2))
    arr0 = np.asarray(src, dtype=np.float32)

    # Estimate uniform background brightness from outer border pixels (top/bottom/left/right 3 px)
    border = np.concatenate([
        arr0[:3, :].ravel(), arr0[-3:, :].ravel(),
        arr0[:, :3].ravel(), arr0[:, -3:].ravel(),
    ])
    bg = float(np.percentile(border, 55))

    # Deskew to exact 0.0 deg horizontal (fill corners with estimated background luminance)
    if abs(rotate_deg) > 1e-3:
        src = src.rotate(rotate_deg, resample=Image.Resampling.BICUBIC, expand=True, fillcolor=int(round(bg)))
    arr = np.asarray(src, dtype=np.float32)
    dark = float(np.percentile(arr, 3))
    denom = max(20.0, bg - dark)

    # Continuous ink strength in [0, 1]
    strength = np.clip((bg - arr) / denom, 0.0, 1.0)

    # Tight-crop to actual ink bounding box with 2 px margin
    mask_pts = np.where(strength > 0.18)
    if mask_pts[0].size == 0:
        return None
    y0 = max(0, int(mask_pts[0].min()) - 2)
    y1 = min(arr.shape[0], int(mask_pts[0].max()) + 3)
    x0 = max(0, int(mask_pts[1].min()) - 2)
    x1 = min(arr.shape[1], int(mask_pts[1].max()) + 3)
    crop = strength[y0:y1, x0:x1].copy()

    ch, cw = crop.shape
    if erase_frac_box is not None:
        ex0, ey0, ex1, ey1 = erase_frac_box
        crop[int(round(ey0 * ch)):int(round(ey1 * ch)),
             int(round(ex0 * cw)):int(round(ex1 * cw))] = 0.0

    target_h_mm = target_w_mm * (ch / float(cw))
    w_px = max(16, int(round(target_w_mm * sc)))
    h_px = max(8, int(round(target_h_mm * sc)))

    # Upscale ink strength cleanly using Lanczos/Bicubic
    mask_u8 = np.clip(crop * 255.0, 0, 255).astype(np.uint8)
    mask_up = Image.fromarray(mask_u8, mode="L").resize((w_px, h_px), Image.Resampling.BICUBIC)

    # Morphological closing on upscaled mask heals tiny vintage ink wear specks cleanly
    if repair_wear:
        mask_up = mask_up.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.MinFilter(3))
        mask_up = mask_up.filter(ImageFilter.GaussianBlur(radius=0.8))

    m = np.asarray(mask_up, dtype=np.float32) / 255.0

    # Smoothstep sharpening: removes faint background noise (< low_cut) & gives crisp vector-like edges
    t = np.clip((m - low_cut) / max(1e-4, high_cut - low_cut), 0.0, 1.0)
    alpha_f = t * t * (3.0 - 2.0 * t)
    alpha_u8 = np.clip(alpha_f * float(ink[3]), 0, 255).astype(np.uint8)

    rgba = np.zeros((h_px, w_px, 4), dtype=np.uint8)
    rgba[:, :, 0] = ink[0]
    rgba[:, :, 1] = ink[1]
    rgba[:, :, 2] = ink[2]
    rgba[:, :, 3] = alpha_u8
    logo_rgba = Image.fromarray(rgba, mode="RGBA")

    cx_p, cy_p = to_px(cx_mm, cy_mm)
    px0 = int(round(cx_p - w_px * 0.5))
    py0 = int(round(cy_p - h_px * 0.5))
    canvas_img.alpha_composite(logo_rgba, dest=(px0, py0))
    return (cx_mm - target_w_mm * 0.5, cy_mm - target_h_mm * 0.5, target_w_mm, target_h_mm)


def draw_omnichord_logo(canvas_img, draw, to_px, sc, ink):
    """
    Place the official vector-sharp HD 'OMNICHORD' logo (1200x329, 0.0 deg horizontal)
    with crisp 4K vector rules and 'SYSTEM TWO' engraving directly underneath, matching
    the exact proportions of the StudioRepair 09 / macro 10 OM-84 reference photos.
    """
    box = stamp_exact_logo(
        canvas_img, spec.LOGO_OMNICHORD,
        cx_mm=186.6, cy_mm=50.6, target_w_mm=95.3,
        to_px=to_px, sc=sc, ink=ink,
        low_cut=0.18, high_cut=0.52,
        rotate_deg=0.0,
        repair_wear=False,
    )
    if box is not None:
        lx0, ly0, lw, lh = box
        # Crisp 0.0-deg horizontal vector rules + 'SYSTEM TWO' directly below MNICHORD
        sub_y = ly0 + lh * 0.905
        lw_rule = max(2, int(round(0.55 * sc)))
        draw.line([to_px(lx0 + lw * 0.215, sub_y), to_px(lx0 + lw * 0.560, sub_y)], fill=ink, width=lw_rule)
        draw.line([to_px(lx0 + lw * 0.875, sub_y), to_px(lx0 + lw * 0.968, sub_y)], fill=ink, width=lw_rule)
        f_sub = load_font(["arialbd.ttf", "arial.ttf", "segoeui.ttf"], 2.75 * sc)
        sub_cx = lx0 + lw * 0.718
        draw.text(to_px(sub_cx, sub_y), "S Y S T E M  T W O", font=f_sub, fill=ink, anchor="mm")
        return

    # Fallback procedural logo if reference PNG is absent
    ox, oy = 143.5, 53.5
    r_out = 9.0
    r_in = 5.4
    cx_p, cy_p = to_px(ox, oy)
    ro_p = r_out * sc
    ri_p = r_in * sc
    lw_thin = max(2, int(round(0.65 * sc)))
    draw.ellipse([cx_p - ro_p, cy_p - ro_p, cx_p + ro_p, cy_p + ro_p], outline=ink, width=lw_thin)
    rm_p = (r_out - 1.4) * sc
    draw.ellipse([cx_p - rm_p, cy_p - rm_p, cx_p + rm_p, cy_p + rm_p], fill=ink)
    draw.ellipse([cx_p - ri_p, cy_p - ri_p, cx_p + ri_p, cy_p + ri_p], fill=(0, 0, 0, 0))
    f_main = load_font(["ariblk.ttf", "arialbd.ttf", "segoeuib.ttf"], 11.4 * sc)
    draw.text(to_px(154.0, 51.8), "MNICHORD", font=f_main, fill=ink, anchor="lm")


def draw_suzuki_logo(canvas_img, draw, to_px, sc, ink):
    """
    Place the clean, deskewed (0.0 deg) HD 'S SUZUKI' emblem cropped from the Soundgas
    reference photo — preserving the exact boxed 'S', bold 'SUZUKI', and all 5 crisp lines.
    """
    box = stamp_exact_logo(
        canvas_img, spec.LOGO_SUZUKI,
        cx_mm=186.1, cy_mm=155.2, target_w_mm=79.0,
        to_px=to_px, sc=sc, ink=ink,
        low_cut=0.14, high_cut=0.44,
        rotate_deg=0.0,
        repair_wear=False,
    )
    if box is not None:
        return

    cy = 155.2
    f_suz = load_font(["ariblk.ttf", "arialbd.ttf"], 5.5 * sc)
    draw.text(to_px(186.1, cy), "S  S U Z U K I", font=f_suz, fill=ink, anchor="mm")


def render_silkscreen(theme_name, out_path):
    """Render 4K supersampled transparent PNG silkscreen for the given theme."""
    # Supersample 2x for ultra-clean antialiasing
    SS = 2
    W = spec.SILK_W * SS
    H = spec.SILK_H * SS
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    ink_rgb = hex_rgb(spec.THEMES[theme_name]["ink_hex"])
    ink = (ink_rgb[0], ink_rgb[1], ink_rgb[2], 245)

    # Scale: pixels per mm in supersampled space
    sc = W / (spec.SHELL_WIDTH_MM + 2.0 * spec.SILK_PAD_MM)

    def to_px(x_mm, y_mm):
        return ((x_mm + spec.SILK_PAD_MM) * sc, (y_mm + spec.SILK_PAD_MM) * sc)

    lw_border = max(2, int(round(1.50 * sc)))
    lw_rule = max(2, int(round(0.75 * sc)))
    lw_thin = max(1, int(round(0.55 * sc)))

    # 1. Outer perimeter silkscreen contour (inset 7.6 mm inside physical outer shell edge)
    contour = spec.extract_smooth_contour_mm(num_points=240, smooth_sigma=3.2)
    outer_border = spec.offset_contour_inward(contour, 7.8)
    border_px = [to_px(p[0], p[1]) for p in outer_border]
    border_px.append(border_px[0])
    draw.line(border_px, fill=ink, width=lw_border, joint="curve")

    # 2. Main structural divider double hairlines (flush into outer_border, then corridors opened cleanly!)
    def draw_clipped_vline(x_top, y_top, x_bot, y_bot):
        draw.line([to_px(x_top, y_top), to_px(x_bot, y_bot)], fill=ink, width=lw_rule)

    # Left dome vertical separator (double line cleanly joining outer_border)
    half_g = spec.DIVIDER_GAP_MM * 0.5
    for dx in (-half_g, half_g):
        yb_t = spec.contour_y_bounds_at_x(outer_border, spec.left_divider_x_at_y(16.0) + dx)
        yb_b = spec.contour_y_bounds_at_x(outer_border, spec.left_divider_x_at_y(230.0) + dx)
        if yb_t and yb_b:
            y0 = yb_t[0]
            y1 = yb_b[1]
            draw_clipped_vline(spec.left_divider_x_at_y(y0) + dx, y0,
                               spec.left_divider_x_at_y(y1) + dx, y1)

    # Horizontal dividers inside left dome (double line matched to 09: 1.80 mm gap)
    h_half_g = spec.LEFT_H_DIVIDER_GAP_MM * 0.5
    for hy in spec.LEFT_H_DIVIDERS_Y:
        for dy in (-h_half_g, h_half_g):
            y = hy + dy
            xb = spec.contour_x_bounds_at_y(outer_border, y)
            if xb:
                x_left = xb[0]
                x_right = spec.left_divider_x_at_y(y) - half_g
                draw.line([to_px(x_left, y), to_px(x_right, y)], fill=ink, width=lw_rule)

    # Strumplate left & right vertical double dividers
    for sx in (spec.DIVIDER_STRUM_L_X, spec.DIVIDER_STRUM_R_X):
        for dx in (-half_g, half_g):
            x = sx + dx
            yb = spec.contour_y_bounds_at_x(outer_border, x)
            if yb:
                draw.line([to_px(x, yb[0]), to_px(x, yb[1])], fill=ink, width=lw_rule)

    # 2b. Authentic OM-84 closed section boxes: erase the clean interior corridor inside every
    # double-line divider so outer_border and inner walls break cleanly at each gap (like real OM-84)!
    erase_v_half = max(0.35, half_g - 0.52)
    erase_h_half = max(0.30, h_half_g - 0.48)

    # Corridor 1: slanted left vertical divider (opens outer_border at top & bottom)
    x_lt_c = spec.left_divider_x_at_y(0.0)
    x_lb_c = spec.left_divider_x_at_y(spec.SHELL_HEIGHT_MM)
    draw.polygon([
        to_px(x_lt_c - erase_v_half, -2.0),
        to_px(x_lt_c + erase_v_half, -2.0),
        to_px(x_lb_c + erase_v_half, spec.SHELL_HEIGHT_MM + 2.0),
        to_px(x_lb_c - erase_v_half, spec.SHELL_HEIGHT_MM + 2.0),
    ], fill=(0, 0, 0, 0))

    # Corridors 2 & 3: SonicStrings left & right vertical dividers
    for sx in (spec.DIVIDER_STRUM_L_X, spec.DIVIDER_STRUM_R_X):
        draw.rectangle([
            to_px(sx - erase_v_half, -2.0),
            to_px(sx + erase_v_half, spec.SHELL_HEIGHT_MM + 2.0),
        ], fill=(0, 0, 0, 0))

    # Corridors 4, 5, 6: Left-dome horizontal dividers (opens curved outer left border & right divider wall)
    for hy in spec.LEFT_H_DIVIDERS_Y:
        x_end_top = spec.left_divider_x_at_y(hy - erase_h_half) - half_g + 0.42
        x_end_bot = spec.left_divider_x_at_y(hy + erase_h_half) - half_g + 0.42
        draw.polygon([
            to_px(-2.0, hy - erase_h_half),
            to_px(x_end_top, hy - erase_h_half),
            to_px(x_end_bot, hy + erase_h_half),
            to_px(-2.0, hy + erase_h_half),
        ], fill=(0, 0, 0, 0))

    # 3. Fonts — calibrated to authentic 1984 Suzuki OM-84 silkscreen
    f_sec = load_font(["arialbd.ttf", "segoeuib.ttf"], 2.95 * sc)
    f_lbl = load_font(["arial.ttf", "segoeui.ttf"], 2.85 * sc)
    f_lbl_sm = load_font(["arial.ttf", "segoeui.ttf"], 2.55 * sc)
    f_root = load_font(["arial.ttf", "segoeui.ttf"], 3.00 * sc)
    f_row = load_font(["arial.ttf", "segoeui.ttf"], 2.35 * sc)

    def draw_section_header(text, cx, cy, pad_x=0.5):
        draw.text(to_px(cx, cy), text, font=f_sec, fill=ink, anchor="mm")
        bbox = draw.textbbox(to_px(cx, cy), text, font=f_sec, anchor="mm")
        x0, y0, x1, y1 = bbox
        # Classic Suzuki overline + underline
        draw.line([(x0 - pad_x * sc, y0 - 0.75 * sc), (x1 + pad_x * sc, y0 - 0.75 * sc)], fill=ink, width=lw_thin)
        draw.line([(x0 - pad_x * sc, y1 + 0.75 * sc), (x1 + pad_x * sc, y1 + 0.75 * sc)], fill=ink, width=lw_thin)

    def draw_split_level_mode_header(cy):
        """Draw the authentic Suzuki 'LEVEL / MODE SELECTION' with tall diagonal slash splitting two framed halves."""
        left_txt = "LEVEL"
        right_txt = "MODE SELECTION"
        # Centered cleanly above H-divider 2 (x = 47.0 .. 89.2 mm, clear of left divider ~91.5 mm)
        lx_c = 52.8
        rx_c = 74.4
        draw_section_header(left_txt, lx_c, cy, pad_x=0.35)
        draw_section_header(right_txt, rx_c, cy, pad_x=0.35)
        # Tall bold diagonal slash '/' extending slightly above overline and below underline
        sx_bot, sy_bot = to_px(58.2, cy + 2.35)
        sx_top, sy_top = to_px(60.4, cy - 2.35)
        draw.line([(sx_bot, sy_bot), (sx_top, sy_top)], fill=ink, width=max(2, int(round(0.65 * sc))))

    # === SECTION 1: MASTER CONTROL (09 90° ortho: H-div1 @ y = 61.14 mm) ===
    draw_section_header("MASTER CONTROL", 75.8, 32.8)
    # power & volume share the EXACT same horizontal baseline (y = 56.8, clean clear above H-div1)
    draw_centered_text(draw, to_px(55.1, 56.8), "power", f_lbl_sm, ink)
    draw_centered_text(draw, to_px(77.2, 56.8), "volume", f_lbl_sm, ink)

    # === SECTION 2: LEVEL / MODE SELECTION (y = 62.04 .. 101.60 mm) ===
    # SonicStrings bracket spanning knobs 1 & 2 with vertical legs dropping toward both rims
    draw_centered_text(draw, to_px(46.6, 65.0), "SonicStrings", f_lbl_sm, ink)
    draw.line([to_px(30.4, 65.0), to_px(37.6, 65.0)], fill=ink, width=lw_thin)
    draw.line([to_px(30.4, 65.0), to_px(30.4, 69.0)], fill=ink, width=lw_thin)
    draw.line([to_px(55.6, 65.0), to_px(63.4, 65.0)], fill=ink, width=lw_thin)
    draw.line([to_px(63.4, 65.0), to_px(63.4, 69.0)], fill=ink, width=lw_thin)

    # Knob 3 top labels: ◎ keyboard / chords
    draw_concentric_icon(draw, *to_px(68.8, 64.6), 1.40 * sc, ink, lw_thin)
    draw.text(to_px(71.6, 63.4), "keyboard", font=f_lbl_sm, fill=ink, anchor="lm")
    draw.text(to_px(71.6, 65.8), "chords", font=f_lbl_sm, fill=ink, anchor="lm")

    # Bottom row under the 3 knobs — voice, sustain, volume share the EXACT same horizontal baseline (y = 88.2)
    draw_centered_text(draw, to_px(36.6, 88.2), "voice", f_lbl_sm, ink)
    draw_centered_text(draw, to_px(32.1, 91.5), "1", f_lbl_sm, ink)
    draw_concentric_icon(draw, *to_px(36.6, 91.5), 1.40 * sc, ink, lw_thin)
    draw_centered_text(draw, to_px(41.1, 91.5), "2", f_lbl_sm, ink)
    draw_centered_text(draw, to_px(36.6, 95.0), "volume", f_lbl_sm, ink)

    draw_centered_text(draw, to_px(56.5, 88.2), "sustain", f_lbl_sm, ink)
    draw_centered_text(draw, to_px(76.4, 88.2), "volume", f_lbl_sm, ink)

    # Authentic split LEVEL / MODE SELECTION header aligned horizontally with Knob 1's 'volume' (y = 95.0)
    draw_split_level_mode_header(95.0)

    # === SECTION 3: RHYTHM (y = 103.40 .. 156.84 mm) ===
    # Bank switch icons above & below BTN_RHYTHM_BANK (exact vertical centerline x = 16.2)
    draw_latch_icon(draw, *to_px(16.2, 107.0), 1.15 * sc, pressed=False, fill=ink)
    draw_latch_icon(draw, *to_px(16.2, 125.9), 1.15 * sc, pressed=True, fill=ink)

    # 5 rhythm button top & bottom labels aligned on exact baselines (107.0 & 125.9)
    for b in spec.LEFT_BUTTONS:
        if "top_label" in b:
            draw_centered_text(draw, to_px(b["x"], 107.0), b["top_label"], f_lbl_sm, ink)
            draw_centered_text(draw, to_px(b["x"], 125.9), b["bot_label"], f_lbl_sm, ink)

    # RHYTHM header on left (aligned vertically with BTN_AUTOBASS @ y = 137.6)
    draw_section_header("RHYTHM", 18.5, 137.6)

    # chord only / auto bass sync — EXACT vertical plumb-line alignment (ΔX = 0.00 mm icons & text!)
    rhythm_icon_x = 25.0
    rhythm_text_x = 28.4
    draw_latch_icon(draw, *to_px(rhythm_icon_x, 129.4), 1.05 * sc, pressed=False, fill=ink)
    draw.text(to_px(rhythm_text_x, 129.4), "chord only", font=f_lbl_sm, fill=ink, anchor="lm")
    draw_latch_icon(draw, *to_px(rhythm_icon_x, 150.2), 1.05 * sc, pressed=True, fill=ink)
    draw.text(to_px(rhythm_text_x, 148.0), "auto", font=f_lbl_sm, fill=ink, anchor="lm")
    draw.text(to_px(rhythm_text_x, 150.8), "bass sync", font=f_lbl_sm, fill=ink, anchor="lm")

    # tempo & volume knob labels snugly below knobs on exact same baseline as 'bass sync' (y = 150.8)
    draw_centered_text(draw, to_px(54.7, 150.8), "tempo", f_lbl_sm, ink)
    draw_centered_text(draw, to_px(74.7, 150.8), "volume", f_lbl_sm, ink)

    # === SECTION 4: CHORD MEMORY INTERFACE (y = 158.64 .. bottom) ===
    # Aligned horizontally with LED_MEMORY (y = 163.5)
    draw_section_header("CHORD MEMORY INTERFACE", 62.6, 163.5)

    # off / on + latch icons — EXACT vertical plumb-line alignment (ΔX = 0.00 mm!)
    mem_icon_x = 42.2
    draw_latch_icon(draw, *to_px(mem_icon_x, 170.4), 1.05 * sc, pressed=False, fill=ink)
    draw_centered_text(draw, to_px(51.1, 170.4), "off", f_lbl_sm, ink)
    draw_latch_icon(draw, *to_px(mem_icon_x, 189.0), 1.05 * sc, pressed=True, fill=ink)
    draw_centered_text(draw, to_px(51.1, 189.0), "on", f_lbl_sm, ink)

    # playback / repeat (top bracket) & record / delete (bottom bracket)
    draw.line([to_px(56.2, 171.6), to_px(56.2, 167.8), to_px(81.6, 167.8), to_px(81.6, 171.6)], fill=ink, width=lw_thin)
    draw_centered_text(draw, to_px(62.6, 170.4), "playback", f_lbl_sm, ink)
    draw_centered_text(draw, to_px(75.2, 170.4), "repeat", f_lbl_sm, ink)

    draw.line([to_px(56.2, 188.0), to_px(56.2, 191.8), to_px(81.6, 191.8), to_px(81.6, 188.0)], fill=ink, width=lw_thin)
    draw_centered_text(draw, to_px(62.6, 189.0), "record", f_lbl_sm, ink)
    draw_centered_text(draw, to_px(75.2, 189.0), "delete", f_lbl_sm, ink)

    # playback / enter around oval button (x = 70.6)
    draw_centered_text(draw, to_px(70.6, 196.2), "playback", f_lbl_sm, ink)
    draw_centered_text(draw, to_px(70.6, 214.0), "enter", f_lbl_sm, ink)

    # === CENTER: OMNICHORD LOGO + 36-KEY DIAGONAL MATRIX GRID + SUZUKI LOGO ===
    draw_omnichord_logo(img, draw, to_px, sc, ink)
    draw_suzuki_logo(img, draw, to_px, sc, ink)

    # Top and bottom horizontal boundary lines of chord matrix area
    grid_x_left_top = spec.left_divider_x_at_y(spec.MATRIX_GRID_TOP_Y) + half_g
    grid_x_left_bot = spec.left_divider_x_at_y(spec.MATRIX_GRID_BOT_Y) + half_g
    grid_x_right = spec.DIVIDER_STRUM_L_X - half_g

    # Slanted parallelogram column channels (12 columns Db..F#)
    slope_dx_per_y = spec.MATRIX_SLANT_DX / spec.MATRIX_ROW_DY
    y_top = spec.MATRIX_GRID_TOP_Y
    y_bot = spec.MATRIX_GRID_BOT_Y
    y_ref = spec.MATRIX_ROW0_Y
    col_half_w = 5.55  # 11.1 mm channel inside 13.0 mm pitch (clean breathing room around wing & keys)
    wing_gap = 1.50    # horizontal clearance between left wing diagonal and Db channel

    # Horizontal frame extensions left & right of the parallelogram block
    first_left_top_x = spec.MATRIX_COL0_X - col_half_w + (y_top - y_ref) * slope_dx_per_y
    first_left_bot_x = spec.MATRIX_COL0_X - col_half_w + (y_bot - y_ref) * slope_dx_per_y
    last_right_top_x = spec.MATRIX_COL0_X + 11 * spec.MATRIX_COL_DX + col_half_w + (y_top - y_ref) * slope_dx_per_y
    last_right_bot_x = spec.MATRIX_COL0_X + 11 * spec.MATRIX_COL_DX + col_half_w + (y_bot - y_ref) * slope_dx_per_y

    # Row labels on left side of slanted grid: MAJOR centered inside its snug slot; MINOR & 7th right-aligned
    for row_idx, row_txt in enumerate(("MAJOR", "MINOR", "7th")):
        ry = spec.MATRIX_ROW0_Y + row_idx * spec.MATRIX_ROW_DY
        left_edge = spec.left_divider_x_at_y(ry) + half_g
        wing_x = (spec.MATRIX_COL0_X - col_half_w + (ry - y_ref) * slope_dx_per_y) - wing_gap
        if row_txt == "MAJOR":
            draw_centered_text(draw, to_px(0.5 * (left_edge + wing_x), ry), row_txt, f_row, ink, anchor="mm")
        else:
            draw.text(to_px(wing_x - 1.80, ry), row_txt, font=f_row, fill=ink, anchor="rm")

    # Left wing top/bottom lines framing MAJOR/MINOR/7th
    draw.line([to_px(grid_x_left_top, y_top), to_px(first_left_top_x - wing_gap, y_top)], fill=ink, width=lw_thin)
    draw.line([to_px(grid_x_left_bot, y_bot), to_px(first_left_bot_x - wing_gap, y_bot)], fill=ink, width=lw_thin)
    # Diagonal left wing line parallel to columns
    draw.line([to_px(first_left_top_x - wing_gap, y_top), to_px(first_left_bot_x - wing_gap, y_bot)], fill=ink, width=lw_thin)

    # Right wing (next to F#): top horizontal line + parallel diagonal closing crisp triangle into SonicStrings divider!
    right_wing_top_x = last_right_top_x + wing_gap
    draw.line([to_px(right_wing_top_x, y_top), to_px(grid_x_right, y_top)], fill=ink, width=lw_thin)
    if slope_dx_per_y > 1e-6:
        y_hit = y_top + (grid_x_right - right_wing_top_x) / slope_dx_per_y
    else:
        y_hit = y_bot
    y_diag_end = min(y_bot, y_hit)
    x_diag_end = right_wing_top_x + (y_diag_end - y_top) * slope_dx_per_y
    draw.line([to_px(right_wing_top_x, y_top), to_px(x_diag_end, y_diag_end)], fill=ink, width=lw_thin)
    if y_hit > y_bot and (last_right_bot_x + wing_gap) < grid_x_right:
        draw.line([to_px(last_right_bot_x + wing_gap, y_bot), to_px(grid_x_right, y_bot)], fill=ink, width=lw_thin)

    for c in range(12):
        cx_ref = spec.MATRIX_COL0_X + c * spec.MATRIX_COL_DX
        x_lt = cx_ref - col_half_w + (y_top - y_ref) * slope_dx_per_y
        x_rt = cx_ref + col_half_w + (y_top - y_ref) * slope_dx_per_y
        x_lb = cx_ref - col_half_w + (y_bot - y_ref) * slope_dx_per_y
        x_rb = cx_ref + col_half_w + (y_bot - y_ref) * slope_dx_per_y

        poly = [to_px(x_lt, y_top), to_px(x_rt, y_top), to_px(x_rb, y_bot), to_px(x_lb, y_bot), to_px(x_lt, y_top)]
        draw.line(poly, fill=ink, width=lw_thin, joint="miter")

        # Root header label centered inside the top trapezoid of each column
        lbl_y = y_top + 4.3
        lbl_x = cx_ref + (lbl_y - y_ref) * slope_dx_per_y
        draw_centered_text(draw, to_px(lbl_x, lbl_y), spec.OM84_ROOTS[c], f_root, ink)

    # === SONICSTRINGS OCTAVE DOTS ===
    for dy in spec.STRUMPLATE["dots_y"]:
        dx_p, dy_p = to_px(spec.STRUMPLATE["dot_x"], dy)
        r_dot = 0.65 * sc
        draw.ellipse([dx_p - r_dot, dy_p - r_dot, dx_p + r_dot, dy_p + r_dot], fill=ink)

    # Downsample 2x with Lanczos for razor-sharp antialiasing
    final = img.resize((spec.SILK_W, spec.SILK_H), Image.Resampling.LANCZOS)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    final.save(out_path, optimize=True)
    print(f"Saved 4K silkscreen ({theme_name}): {out_path} ({final.size[0]}x{final.size[1]})")


def main():
    for theme in ("ivory", "grey"):
        out_path = os.path.join(spec.OUT_DIR, f"silkscreen_{theme}_4k.png")
        render_silkscreen(theme, out_path)


if __name__ == "__main__":
    main()
