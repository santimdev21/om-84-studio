"""
OM-84 Studio — Production Sprite Sheet Packer, WebP Converter & UMD Layout Exporter.

Reads Blender's production PNG renders in blender/out/ + raw_layout.json (4K 3840x2112)
and produces the clean, 60-FPS, file://-compatible production asset bundle in assets/ui/:
  - assets/ui/om84-ivory-base.webp        (3840x2112 RGBA with real Cycles contact shadow)
  - assets/ui/om84-grey-base.webp         (3840x2112 RGBA with real Cycles contact shadow)
  - assets/ui/om84-ivory-sprites.webp     (packed sprite sheet: UP/DOWN buttons + knob caps)
  - assets/ui/om84-grey-sprites.webp      (packed sprite sheet: UP/DOWN buttons + knob caps)
  - assets/ui/om84-ivory-knobs.webp       (25-frame Cycles 3D knob filmstrips atlas)
  - assets/ui/om84-grey-knobs.webp        (25-frame Cycles 3D knob filmstrips atlas)
  - assets/ui/studio-desk-walnut.webp     (2.5K Cycles walnut studio desk backdrop)
  - assets/ui/om84-layout.json            (exact % boxes + sprite UV rects)
  - assets/ui/om84Layout.js               (UMD window.OmniBlenderLayout for file:// support)

Run with system Python (requires Pillow):
  python blender/pack_sprites.py
"""

import json
import os
import sys
import numpy as np
from PIL import Image

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)
import om84_spec as spec


def pct_box_to_px(box, W, H):
    x0 = int(round((box["x"] / 100.0) * W))
    y0 = int(round((box["y"] / 100.0) * H))
    w = max(4, int(round((box["w"] / 100.0) * W)))
    h = max(4, int(round((box["h"] / 100.0) * H)))
    x0 = max(0, min(W - w, x0))
    y0 = max(0, min(H - h, y0))
    return (x0, y0, x0 + w, y0 + h)


def pack_rects(items, max_width=1024, pad=4):
    """Simple deterministic shelf packer for RGBA sprites -> (sheet_img, sprite_map)."""
    # Sort tallest first for tight packing
    ordered = sorted(items, key=lambda it: (-it[1].height, -it[1].width, it[0]))
    placements = {}
    cur_x = pad
    cur_y = pad
    row_h = 0
    sheet_w = max_width

    for key, img in ordered:
        w, h = img.size
        if cur_x + w + pad > sheet_w:
            cur_x = pad
            cur_y += row_h + pad
            row_h = 0
        placements[key] = (cur_x, cur_y, w, h, img)
        cur_x += w + pad
        if h > row_h:
            row_h = h

    sheet_h = cur_y + row_h + pad
    # Round height up to multiple of 4 for GPU texture friendliness
    sheet_h = ((sheet_h + 3) // 4) * 4
    sheet = Image.new("RGBA", (sheet_w, sheet_h), (0, 0, 0, 0))
    sprite_map = {}

    for key, (x, y, w, h, img) in placements.items():
        sheet.paste(img, (x, y))
        sprite_map[key] = {"x": x, "y": y, "w": w, "h": h}

    return sheet, sprite_map


def feather_sprite_edges(img, margin=6):
    """Apply a soft outer alpha feather so DOWN/colorway sprites blend seamlessly into base.webp."""
    rgba = np.array(img.convert("RGBA"), dtype=np.float32)
    h, w, _ = rgba.shape
    m = max(1, min(margin, w // 6, h // 6))
    xs = np.minimum(np.arange(w, dtype=np.float32), (w - 1 - np.arange(w, dtype=np.float32)))
    ys = np.minimum(np.arange(h, dtype=np.float32), (h - 1 - np.arange(h, dtype=np.float32)))
    ramp_x = np.clip((xs + 0.5) / m, 0.0, 1.0)
    ramp_y = np.clip((ys + 0.5) / m, 0.0, 1.0)
    # Smoothstep for invisible linear blend
    ramp_x = ramp_x * ramp_x * (3.0 - 2.0 * ramp_x)
    ramp_y = ramp_y * ramp_y * (3.0 - 2.0 * ramp_y)
    mask = np.outer(ramp_y, ramp_x)
    rgba[:, :, 3] = np.clip(rgba[:, :, 3] * mask, 0.0, 255.0)
    return Image.fromarray(rgba.astype(np.uint8), "RGBA")


def feather_radial_mask(img, margin=12):
    """Apply smooth radial elliptical alpha fade for glowing Cycles LED_ON sprites."""
    rgba = np.array(img.convert("RGBA"), dtype=np.float32)
    h, w, _ = rgba.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    cx, cy = (w - 1) * 0.5, (h - 1) * 0.5
    rx, ry = max(1.0, w * 0.5), max(1.0, h * 0.5)
    d = np.hypot((xx - cx) / rx, (yy - cy) / ry)
    inner = max(0.2, 1.0 - (margin / max(rx, ry)))
    t = np.clip((1.0 - d) / max(1e-4, 1.0 - inner), 0.0, 1.0)
    mask = t * t * (3.0 - 2.0 * t)
    rgba[:, :, 3] = np.clip(rgba[:, :, 3] * mask, 0.0, 255.0)
    return Image.fromarray(rgba.astype(np.uint8), "RGBA")


def build_knob_mask(pw, ph, meta, W, H):
    """Build smooth elliptical (or annular for dual outer rings) alpha mask strictly matching 3D rims."""
    x0, y0, _, _ = meta["pixelBox"]
    yy, xx = np.mgrid[0:ph, 0:pw].astype(np.float32)
    c = meta["circle"]
    cx = (c["cx"] / 100.0 * W) - x0
    cy = (c["cy"] / 100.0 * H) - y0
    rx = (c["rx"] / 100.0 * W) + 2.5
    ry = (c["ry"] / 100.0 * H) + 2.5
    d_out = np.hypot((xx - cx) / max(1.0, rx), (yy - cy) / max(1.0, ry))
    # Soft 2 px edge feather right outside physical beveled top rim
    feather = 2.2 / max(rx, ry)
    t_out = np.clip((1.0 - d_out) / max(1e-4, feather), 0.0, 1.0)
    mask = t_out * t_out * (3.0 - 2.0 * t_out)

    if meta["kind"] == "dual_outer" and "innerCircle" in meta:
        ic = meta["innerCircle"]
        icx = (ic["cx"] / 100.0 * W) - x0
        icy = (ic["cy"] / 100.0 * H) - y0
        irx = (ic["rx"] / 100.0 * W) + 0.5
        iry = (ic["ry"] / 100.0 * H) + 0.5
        d_in = np.hypot((xx - icx) / max(1.0, irx), (yy - icy) / max(1.0, iry))
        f_in = 1.8 / max(irx, iry)
        t_in = np.clip((d_in - 1.0) / max(1e-4, f_in), 0.0, 1.0)
        mask *= (t_in * t_in * (3.0 - 2.0 * t_in))

    return mask


def build_theme_filmstrips(theme_name, layout):
    """Pack 8 controls x 25 angles of REAL Cycles 3D knob frames into one compact WebP atlas."""
    meta_map = layout.get("filmstripMeta")
    n_frames = int(layout.get("filmstripFrames", 0))
    if not meta_map or n_frames <= 0:
        return None
    fs_dir = os.path.join(spec.OUT_DIR, "filmstrips", theme_name)
    if not os.path.isdir(fs_dir):
        return None

    W, H = layout["renderWidth"], layout["renderHeight"]
    pad = 2
    rows = []
    max_row_w = 0
    total_h = pad

    for ctrl_name, meta in meta_map.items():
        px0, py0, pw, ph = meta["pixelBox"]
        mask = build_knob_mask(pw, ph, meta, W, H)
        row_w = n_frames * (pw + pad) + pad
        max_row_w = max(max_row_w, row_w)
        rows.append((ctrl_name, meta, pw, ph, mask, total_h))
        total_h += ph + pad

    sheet_w = ((max_row_w + 3) // 4) * 4
    sheet_h = ((total_h + 3) // 4) * 4
    sheet = Image.new("RGBA", (sheet_w, sheet_h), (0, 0, 0, 0))
    info = {}

    for ctrl_name, meta, pw, ph, mask, y_off in rows:
        for fi in range(n_frames):
            fp = os.path.join(fs_dir, f"{ctrl_name}_{fi:02d}.png")
            if not os.path.exists(fp):
                continue
            fr = Image.open(fp).convert("RGBA")
            if fr.size != (pw, ph):
                fr = fr.resize((pw, ph), Image.Resampling.LANCZOS)
            arr = np.array(fr, dtype=np.float32)
            arr[:, :, 3] = np.clip(arr[:, :, 3] * mask, 0.0, 255.0)
            sheet.paste(Image.fromarray(arr.astype(np.uint8), "RGBA"), (pad + fi * (pw + pad), y_off))

        info[ctrl_name] = {
            "kind": meta["kind"],
            "box": meta["box"],
            "frames": n_frames,
            "frameW": pw,
            "frameH": ph,
            "rowY": y_off,
            "pad": pad,
        }

    out_webp = os.path.join(spec.ASSETS_UI_DIR, f"om84-{theme_name}-knobs.webp")
    sheet.save(out_webp, "WEBP", quality=92, method=6)
    print(f"Packed knob filmstrips -> {out_webp} ({sheet_w}x{sheet_h}, {os.path.getsize(out_webp)//1024} KB)")
    return {"sheetWidth": sheet_w, "sheetHeight": sheet_h, "frames": n_frames, "controls": info}


def build_theme_sprites(theme_name, layout):
    W = layout["renderWidth"]
    H = layout["renderHeight"]

    img_up_br = Image.open(os.path.join(spec.OUT_DIR, f"prod_{theme_name}_up_bluered.png")).convert("RGBA")
    # Support BOTH new 4K border-cropped files AND legacy full-frame files seamlessly
    p_dn_chords = os.path.join(spec.OUT_DIR, f"prod_{theme_name}_down_chords.png")
    p_dn_left_rb = os.path.join(spec.OUT_DIR, f"prod_{theme_name}_down_left_rb.png")
    p_up_left_rb = os.path.join(spec.OUT_DIR, f"prod_{theme_name}_up_left_rb.png")
    p_dn_left_br = os.path.join(spec.OUT_DIR, f"prod_{theme_name}_down_left_br.png")

    if os.path.exists(p_dn_chords):
        img_dn_chords = Image.open(p_dn_chords).convert("RGBA")
        img_dn_rb = Image.open(p_dn_left_rb).convert("RGBA")
        img_up_rb = Image.open(p_up_left_rb).convert("RGBA")
        img_dn_br = Image.open(p_dn_left_br).convert("RGBA")
    else:
        img_dn_chords = Image.open(os.path.join(spec.OUT_DIR, f"prod_{theme_name}_down_redblue.png")).convert("RGBA")
        img_dn_rb = img_dn_chords
        img_up_rb = Image.open(os.path.join(spec.OUT_DIR, f"prod_{theme_name}_up_redblue_left.png")).convert("RGBA")
        img_dn_br = Image.open(os.path.join(spec.OUT_DIR, f"prod_{theme_name}_down_bluered_left.png")).convert("RGBA")

    sprites = []

    # 1. Chord buttons: feathered edge blend eliminates hard crop rectangles against continuous base!
    for b in layout["chordButtons"]:
        rect = pct_box_to_px(b["box"], W, H)
        sprites.append((f"{b['name']}_UP", feather_sprite_edges(img_up_br.crop(rect), margin=7)))
        sprites.append((f"{b['name']}_DOWN", feather_sprite_edges(img_dn_chords.crop(rect), margin=7)))

    # 2. Left buttons: feathered UP & DOWN; for the 2 colorway buttons slice BOTH blue-red & red-blue!
    for b in layout["leftButtons"]:
        rect = pct_box_to_px(b["box"], W, H)
        name = b["name"]
        if name in ("BTN_RHYTHM_BANK", "BTN_MEM_POWER"):
            sprites.append((f"{name}_BR_UP", feather_sprite_edges(img_up_br.crop(rect), margin=8)))
            sprites.append((f"{name}_BR_DOWN", feather_sprite_edges(img_dn_br.crop(rect), margin=8)))
            sprites.append((f"{name}_RB_UP", feather_sprite_edges(img_up_rb.crop(rect), margin=8)))
            sprites.append((f"{name}_RB_DOWN", feather_sprite_edges(img_dn_rb.crop(rect), margin=8)))
        else:
            sprites.append((f"{name}_UP", feather_sprite_edges(img_up_br.crop(rect), margin=8)))
            sprites.append((f"{name}_DOWN", feather_sprite_edges(img_dn_rb.crop(rect), margin=8)))

    # 3. Knob caps (preserved in atlas for 106-sprite contract; live UI uses filmstrips or base!)
    for k in layout["knobs"]:
        rect = pct_box_to_px(k["box"], W, H)
        sprites.append((f"{k['name']}_CAP", feather_sprite_edges(img_up_br.crop(rect), margin=8)))

    # 4. Real Cycles glowing LED_ON sprites (radial feather preserves physical red bounce on ABS)
    for led in layout.get("leds", []):
        led_png = os.path.join(spec.OUT_DIR, f"prod_{theme_name}_{led['name'].lower()}_on.png")
        if os.path.exists(led_png):
            led_img = Image.open(led_png).convert("RGBA")
            sprites.append((f"{led['name']}_ON", feather_radial_mask(led_img, margin=14)))

    sheet, sprite_map = pack_rects(sprites, max_width=2048, pad=4)
    out_webp = os.path.join(spec.ASSETS_UI_DIR, f"om84-{theme_name}-sprites.webp")
    sheet.save(out_webp, "WEBP", quality=94, method=6)
    print(f"Packed {len(sprites)} sprites -> {out_webp} ({sheet.size[0]}x{sheet.size[1]}, {os.path.getsize(out_webp)//1024} KB)")
    return {"sheetWidth": sheet.size[0], "sheetHeight": sheet.size[1], "sprites": sprite_map}


def main():
    os.makedirs(spec.ASSETS_UI_DIR, exist_ok=True)
    raw_json_path = os.path.join(spec.OUT_DIR, "raw_layout.json")
    with open(raw_json_path, "r", encoding="utf-8") as f:
        layout = json.load(f)

    # Convert continuous 4K UP blue-red plates as seamless crisp WebPs (quality=95 preserves micro-text!)
    for theme_name in ("ivory", "grey"):
        base_png = os.path.join(spec.OUT_DIR, f"prod_{theme_name}_up_bluered.png")
        base_webp = os.path.join(spec.ASSETS_UI_DIR, f"om84-{theme_name}-base.webp")
        img = Image.open(base_png).convert("RGBA")
        img.save(base_webp, "WEBP", quality=95, method=6)
        print(f"Converted seamless base -> {base_webp} ({img.size[0]}x{img.size[1]}, {os.path.getsize(base_webp)//1024} KB)")

    desk_png = os.path.join(spec.OUT_DIR, "prod_desk_walnut.png")
    desk_webp = os.path.join(spec.ASSETS_UI_DIR, "studio-desk-walnut.webp")
    if os.path.exists(desk_png):
        Image.open(desk_png).convert("RGB").save(desk_webp, "WEBP", quality=90, method=6)
        print(f"Converted desk -> {desk_webp} ({os.path.getsize(desk_webp)//1024} KB)")

    # Pack sprite sheets (identical rects across ivory & grey since geometry is subpixel-identical!)
    ivory_sheet = build_theme_sprites("ivory", layout)
    grey_sheet = build_theme_sprites("grey", layout)
    assert ivory_sheet["sheetWidth"] == grey_sheet["sheetWidth"], "ivory/grey sprite sheet width mismatch"
    assert ivory_sheet["sheetHeight"] == grey_sheet["sheetHeight"], "ivory/grey sprite sheet height mismatch"
    assert ivory_sheet["sprites"].keys() == grey_sheet["sprites"].keys(), "ivory/grey sprite keys mismatch"
    for key in ivory_sheet["sprites"]:
        assert ivory_sheet["sprites"][key] == grey_sheet["sprites"][key], (
            f"ivory/grey sprite geometry mismatch for {key}: "
            f"{ivory_sheet['sprites'][key]} != {grey_sheet['sprites'][key]}"
        )

    # Pack optional real Cycles 3D knob filmstrips
    ivory_fs = build_theme_filmstrips("ivory", layout)
    grey_fs = build_theme_filmstrips("grey", layout)
    if ivory_fs and grey_fs:
        assert ivory_fs["sheetWidth"] == grey_fs["sheetWidth"], "ivory/grey knob atlas width mismatch"
        assert ivory_fs["sheetHeight"] == grey_fs["sheetHeight"], "ivory/grey knob atlas height mismatch"
        assert ivory_fs["controls"].keys() == grey_fs["controls"].keys(), "ivory/grey knob metadata mismatch"
        for key in ivory_fs["controls"]:
            assert ivory_fs["controls"][key] == grey_fs["controls"][key], (
                f"ivory/grey knob geometry mismatch for {key}"
            )

    layout["assets"] = {
        "ivory": {
            "base": "assets/ui/om84-ivory-base.webp",
            "sprites": "assets/ui/om84-ivory-sprites.webp",
            "sheetWidth": ivory_sheet["sheetWidth"],
            "sheetHeight": ivory_sheet["sheetHeight"],
        },
        "grey": {
            "base": "assets/ui/om84-grey-base.webp",
            "sprites": "assets/ui/om84-grey-sprites.webp",
            "sheetWidth": grey_sheet["sheetWidth"],
            "sheetHeight": grey_sheet["sheetHeight"],
        },
        "deskWalnut": "assets/ui/studio-desk-walnut.webp",
    }
    if ivory_fs and grey_fs:
        layout["assets"]["ivory"]["knobs"] = "assets/ui/om84-ivory-knobs.webp"
        layout["assets"]["ivory"]["knobsWidth"] = ivory_fs["sheetWidth"]
        layout["assets"]["ivory"]["knobsHeight"] = ivory_fs["sheetHeight"]
        layout["assets"]["grey"]["knobs"] = "assets/ui/om84-grey-knobs.webp"
        layout["assets"]["grey"]["knobsWidth"] = grey_fs["sheetWidth"]
        layout["assets"]["grey"]["knobsHeight"] = grey_fs["sheetHeight"]
        layout["knobFilmstrips"] = ivory_fs["controls"]

    layout["spriteRects"] = ivory_sheet["sprites"]

    # Write JSON
    out_json = os.path.join(spec.ASSETS_UI_DIR, "om84-layout.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(layout, f, indent=2)
    print(f"Saved layout JSON -> {out_json}")

    # Write UMD JS module for zero-CORS file:// compatibility!
    out_js = os.path.join(spec.ASSETS_UI_DIR, "om84Layout.js")
    umd = (
        "/*!\n"
        " * OM-84 Studio — Camera-Projected Blender 3D Layout & Sprite Atlas (UMD)\n"
        " * Auto-generated by blender/pack_sprites.py. Compatible with localhost & file://.\n"
        " */\n"
        "(function (root, factory) {\n"
        "  'use strict';\n"
        "  if (typeof module === 'object' && module.exports) {\n"
        "    module.exports = factory();\n"
        "  } else {\n"
        "    root.OmniBlenderLayout = factory();\n"
        "  }\n"
        "})(typeof globalThis !== 'undefined' ? globalThis : this, function () {\n"
        "  'use strict';\n"
        "  return " + json.dumps(layout, separators=(",", ":")) + ";\n"
        "});\n"
    )
    with open(out_js, "w", encoding="utf-8") as f:
        f.write(umd)
    print(f"Saved UMD layout JS -> {out_js} ({os.path.getsize(out_js)//1024} KB)")


if __name__ == "__main__":
    main()
