"""
OM-84 Studio — Cycles Preview & Production Asset Renderer for Blender 5.3.1.

Modes:
  --preview     Renders fast visual approval shots (1600x900, 48 samples + OIDN):
                  - blender/out/preview_ivory_top.png   (transparent + contact shadow)
                  - blender/out/preview_grey_top.png    (transparent + contact shadow)
                  - blender/out/preview_ivory_34.png    (3/4 depth verification over dark studio)
  --production  Renders final 4K (3840x2112) WebP base plates (empty wells, fixed knob
                shadows), lighting-locked button/knob sprite sheets for BOTH finishes (IVORY,
                GREY) and BOTH button colorways (blue-red, red-blue), tileable walnut desk,
                and exact camera-projected layout JSON + UMD JS module (assets/ui/om84Layout.js).
  --export-layout-only  Exports raw_layout.json at 4K (3840x2112) preserving existing
                LED ON boxes and filmstrip metadata when present.

Usage:
  blender --background --factory-startup --python blender/render_assets.py -- --preview
  blender --background --factory-startup --python blender/render_assets.py -- --preview --from-blend
  blender --background --factory-startup --python blender/render_assets.py -- --production
  blender --background --factory-startup --python blender/render_assets.py -- --production --from-blend
"""

import json
import math
import os
import sys
import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector, Euler

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)
import om84_spec as spec
import build_om84_scene as builder


def _option_value(argv, flag):
    """Devuelve el valor de una opción CLI o None; falla con mensaje claro si falta."""
    if flag not in argv:
        return None
    idx = argv.index(flag)
    if idx + 1 >= len(argv) or argv[idx + 1].startswith("--"):
        print(f"Error: {flag} requiere un valor.", file=sys.stderr)
        raise SystemExit(2)
    return argv[idx + 1]


def parse_args():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1:]
    else:
        argv = []

    blend_path = os.path.join(spec.OUT_DIR, "om84_studio.blend")
    blend_override = _option_value(argv, "--blend-path")
    if blend_override is not None:
        blend_path = blend_override

    samples = None
    raw_samples = _option_value(argv, "--samples")
    if raw_samples is not None:
        try:
            samples = int(raw_samples)
        except ValueError:
            print(f"Error: --samples debe ser un entero positivo (recibido: {raw_samples!r}).", file=sys.stderr)
            raise SystemExit(2)
        if samples <= 0:
            print(f"Error: --samples debe ser mayor que 0 (recibido: {samples}).", file=sys.stderr)
            raise SystemExit(2)

    return {
        "preview": "--preview" in argv or ("--production" not in argv),
        "production": "--production" in argv,
        "from_blend": "--from-blend" in argv,
        "export_layout_only": "--export-layout-only" in argv,
        "two_only": "--two-only" in argv,
        "ivory_only": "--ivory-only" in argv,
        "blend_path": blend_path,
        "samples": samples,
    }


def apply_theme_to_scene(theme_name, button_colorway="blue-red"):
    """Swap materials in-place so IVORY and GREY share identical subpixel geometry."""
    mats = builder.build_materials(theme_name=theme_name, button_colorway=button_colorway)

    # Re-assign bank_accent and mem_accent to the two colorway-switchable buttons
    bank_obj = bpy.data.objects.get("BTN_RHYTHM_BANK")
    if bank_obj and bank_obj.data.materials:
        bank_obj.data.materials[0] = mats["bank_accent"]
    mem_obj = bpy.data.objects.get("BTN_MEM_POWER")
    if mem_obj and mem_obj.data.materials:
        mem_obj.data.materials[0] = mats["mem_accent"]
    return mats


def configure_render(scene, width, height, samples, transparent=True):
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = transparent
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA' if transparent else 'RGB'
    scene.render.image_settings.color_depth = '8'
    scene.cycles.samples = samples
    # Sharper anti-aliasing kernel keeps micro-text and silkscreen crisp at zoom
    scene.cycles.pixel_filter_type = 'BLACKMAN_HARRIS'
    scene.cycles.filter_width = 1.0


def render_walnut_desk(scene, out_png, width=1920, height=1080, samples=48):
    """Render a warm procedural dark walnut studio desk surface in Cycles (Wave 23 aesthetic)."""
    # Hide all OM-84 objects temporarily
    hidden = []
    for col_name in ("01_CHASSIS", "02_CHORD_BUTTONS", "03_LEFT_BUTTONS", "04_KNOBS", "05_SONICSTRINGS", "06_LEDS"):
        col = bpy.data.collections.get(col_name)
        if col:
            col.hide_render = True
            hidden.append(col)

    ground = bpy.data.objects.get("SHADOW_CATCHER_PLANE")
    old_sc = ground.is_shadow_catcher if ground else True
    if ground:
        ground.is_shadow_catcher = False
        # Build photorealistic multi-plank oiled American walnut studio tabletop
        m = bpy.data.materials.get("MAT_WALNUT_DESK") or bpy.data.materials.new("MAT_WALNUT_DESK")
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = 0.26
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = 0.05
            bsdf.inputs["Coat Roughness"].default_value = 0.48

        tc = nt.nodes.new("ShaderNodeTexCoord")

        # 1. Long horizontal hardwood planks (subtle micro-seams + per-plank tonal/grain variation)
        brick = nt.nodes.new("ShaderNodeTexBrick")
        brick.offset = 0.42
        brick.inputs["Scale"].default_value = 2.6
        brick.inputs["Mortar Size"].default_value = 0.0035
        brick.inputs["Mortar Smooth"].default_value = 0.45
        brick.inputs["Bias"].default_value = 0.0
        brick.inputs["Brick Width"].default_value = 3.2
        brick.inputs["Row Height"].default_value = 0.26
        brick.inputs["Color1"].default_value = (0.42, 0.42, 0.42, 1.0)
        brick.inputs["Color2"].default_value = (0.62, 0.62, 0.62, 1.0)
        brick.inputs["Mortar"].default_value = (0.04, 0.04, 0.04, 1.0)

        # Shift grain coordinates per plank so wood fibers never align artificially across seams!
        plank_shift = nt.nodes.new("ShaderNodeVectorMath")
        plank_shift.operation = 'ADD'
        plank_scale = nt.nodes.new("ShaderNodeVectorMath")
        plank_scale.operation = 'SCALE'
        plank_scale.inputs["Scale"].default_value = 1.75

        # Stretched wood-fiber coordinate space (organic grain along X, compressed along Y)
        mp_grain = nt.nodes.new("ShaderNodeMapping")
        mp_grain.inputs["Scale"].default_value = (1.35, 9.5, 1.0)

        # Organic cathedral / warped wood grain (multi-octave stretched Noise + distorted Wave)
        noise_warp = nt.nodes.new("ShaderNodeTexNoise")
        noise_warp.inputs["Scale"].default_value = 2.8
        noise_warp.inputs["Detail"].default_value = 6.0
        noise_warp.inputs["Roughness"].default_value = 0.58

        wave = nt.nodes.new("ShaderNodeTexWave")
        wave.wave_type = 'BANDS'
        wave.bands_direction = 'Y'
        wave.wave_profile = 'SIN'
        wave.inputs["Scale"].default_value = 3.4
        wave.inputs["Distortion"].default_value = 9.5
        wave.inputs["Detail"].default_value = 10.0
        wave.inputs["Detail Scale"].default_value = 2.2
        wave.inputs["Detail Roughness"].default_value = 0.64

        noise_fiber = nt.nodes.new("ShaderNodeTexNoise")
        noise_fiber.inputs["Scale"].default_value = 18.0
        noise_fiber.inputs["Detail"].default_value = 12.0
        noise_fiber.inputs["Roughness"].default_value = 0.68

        # Fine elongated wood pores for specular breakup & tactile micro-bump
        mp_pore = nt.nodes.new("ShaderNodeMapping")
        mp_pore.inputs["Scale"].default_value = (12.0, 140.0, 1.0)
        noise_pore = nt.nodes.new("ShaderNodeTexNoise")
        noise_pore.inputs["Scale"].default_value = 5.5
        noise_pore.inputs["Detail"].default_value = 8.0
        noise_pore.inputs["Roughness"].default_value = 0.65

        # Blend organic rings + longitudinal fibers + subtle plank-to-plank shade
        mix_g1 = nt.nodes.new("ShaderNodeMix")
        mix_g1.data_type = 'FLOAT'
        mix_g1.inputs["Factor"].default_value = 0.42

        mix_g2 = nt.nodes.new("ShaderNodeMix")
        mix_g2.data_type = 'FLOAT'
        mix_g2.inputs["Factor"].default_value = 0.24

        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].position = 0.12
        ramp.color_ramp.elements[0].color = (0.032, 0.015, 0.008, 1.0)
        e1 = ramp.color_ramp.elements.new(0.42)
        e1.color = (0.068, 0.033, 0.016, 1.0)
        e2 = ramp.color_ramp.elements.new(0.70)
        e2.color = (0.106, 0.054, 0.026, 1.0)
        ramp.color_ramp.elements[-1].position = 0.92
        ramp.color_ramp.elements[-1].color = (0.142, 0.076, 0.038, 1.0)

        # Darken recessed plank seam grooves cleanly
        mix_seam_col = nt.nodes.new("ShaderNodeMix")
        mix_seam_col.data_type = 'RGBA'
        mix_seam_col.inputs["B"].default_value = (0.016, 0.008, 0.004, 1.0)

        # Roughness follows wood grain + open pores (hand-rubbed matte-satin oil: 0.46..0.68, zero top-left glare!)
        rough_map = nt.nodes.new("ShaderNodeMapRange")
        rough_map.clamp = True
        rough_map.inputs["From Min"].default_value = 0.22
        rough_map.inputs["From Max"].default_value = 0.78
        rough_map.inputs["To Min"].default_value = 0.46
        rough_map.inputs["To Max"].default_value = 0.68

        # Combine fine wood pores + subtle recessed plank seam into bump
        mix_bump = nt.nodes.new("ShaderNodeMix")
        mix_bump.data_type = 'FLOAT'
        mix_bump.inputs["B"].default_value = 0.0
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.045
        bump.inputs["Distance"].default_value = 0.0008

        nt.links.new(tc.outputs["Object"], brick.inputs["Vector"])
        nt.links.new(brick.outputs["Color"], plank_scale.inputs[0])
        nt.links.new(tc.outputs["Object"], plank_shift.inputs[0])
        nt.links.new(plank_scale.outputs["Vector"], plank_shift.inputs[1])
        nt.links.new(plank_shift.outputs["Vector"], mp_grain.inputs["Vector"])
        nt.links.new(plank_shift.outputs["Vector"], mp_pore.inputs["Vector"])
        nt.links.new(mp_grain.outputs["Vector"], noise_warp.inputs["Vector"])
        nt.links.new(mp_grain.outputs["Vector"], wave.inputs["Vector"])
        nt.links.new(mp_grain.outputs["Vector"], noise_fiber.inputs["Vector"])
        nt.links.new(mp_pore.outputs["Vector"], noise_pore.inputs["Vector"])

        nt.links.new(wave.outputs["Fac"], mix_g1.inputs["A"])
        nt.links.new(noise_fiber.outputs["Fac"], mix_g1.inputs["B"])
        nt.links.new(mix_g1.outputs["Result"], mix_g2.inputs["A"])
        nt.links.new(brick.outputs["Color"], mix_g2.inputs["B"])
        nt.links.new(mix_g2.outputs["Result"], ramp.inputs["Fac"])

        nt.links.new(brick.outputs["Fac"], mix_seam_col.inputs["Factor"])
        nt.links.new(ramp.outputs["Color"], mix_seam_col.inputs["A"])
        nt.links.new(mix_seam_col.outputs["Result"], bsdf.inputs["Base Color"])

        nt.links.new(noise_pore.outputs["Fac"], rough_map.inputs["Value"])
        nt.links.new(rough_map.outputs["Result"], bsdf.inputs["Roughness"])

        nt.links.new(brick.outputs["Fac"], mix_bump.inputs["Factor"])
        nt.links.new(noise_pore.outputs["Fac"], mix_bump.inputs["A"])
        nt.links.new(mix_bump.outputs["Result"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

        ground.data.materials.clear()
        ground.data.materials.append(m)

    cam_top = bpy.data.objects.get("CAM_HERO_TILT") or bpy.data.objects.get("CAM_ORTHO_TOP")
    scene.camera = cam_top
    configure_render(scene, width, height, samples, transparent=False)
    scene.render.filepath = out_png
    bpy.ops.render.render(write_still=True)

    # Restore visibility and Shadow Catcher
    if ground:
        ground.is_shadow_catcher = old_sc
        ground.data.materials.clear()
    for col in hidden:
        col.hide_render = False


def render_previews(scene, cam_top, cam34, ground, samples=24, two_only=False, ivory_only=False):
    os.makedirs(spec.OUT_DIR, exist_ok=True)
    W, H = 1280, 704

    # 1. Hero tilted IVORY (blue-red colorway)
    apply_theme_to_scene("ivory", "blue-red")
    scene.camera = cam_top
    ground.is_shadow_catcher = True
    configure_render(scene, W, H, samples, transparent=True)
    p1 = os.path.join(spec.OUT_DIR, "preview_ivory_top.png")
    scene.render.filepath = p1
    bpy.ops.render.render(write_still=True)
    print("Rendered:", p1)

    if ivory_only:
        p4 = os.path.join(spec.OUT_DIR, "preview_desk_walnut.png")
        render_walnut_desk(scene, p4, width=W, height=H, samples=24)
        print("Rendered:", p4)
        return

    # 2. Hero tilted GREY (red-blue colorway so user sees BOTH finishes & BOTH button combos!)
    apply_theme_to_scene("grey", "red-blue")
    p2 = os.path.join(spec.OUT_DIR, "preview_grey_top.png")
    scene.render.filepath = p2
    bpy.ops.render.render(write_still=True)
    print("Rendered:", p2)

    if two_only:
        return

    # 3. 3/4 Depth Hero Shot (IVORY over rich dark walnut studio surface)
    apply_theme_to_scene("ivory", "blue-red")
    scene.camera = cam34
    ground.is_shadow_catcher = False
    m_bg = bpy.data.materials.get("MAT_STUDIO_DARK") or bpy.data.materials.new("MAT_STUDIO_DARK")
    bsdf = m_bg.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.022, 0.024, 0.028, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.65
    ground.data.materials.clear()
    ground.data.materials.append(m_bg)
    configure_render(scene, 1280, 800, samples, transparent=False)
    p3 = os.path.join(spec.OUT_DIR, "preview_ivory_34.png")
    scene.render.filepath = p3
    bpy.ops.render.render(write_still=True)
    print("Rendered:", p3)

    # Restore top camera & shadow catcher
    scene.camera = cam_top
    ground.is_shadow_catcher = True
    ground.data.materials.clear()

    # 4. Procedural walnut studio desk sample for preview composite
    p4 = os.path.join(spec.OUT_DIR, "preview_desk_walnut.png")
    render_walnut_desk(scene, p4, width=W, height=H, samples=max(16, samples))
    print("Rendered:", p4)


def project_box_pct(cam_obj, render_w, render_h, x_mm, y_mm, w_mm, h_mm, z_lo_mm=None, z_hi_mm=None):
    """
    Project a 3D mm box cleanly into 0..100% coordinates of the rendered image.
    Supports BOTH perspective tilted cameras (CAM_HERO_TILT) and orthographic cameras!
    """
    scene = bpy.context.scene
    z0 = spec.SHELL_TOP_Z_MM if z_lo_mm is None else z_lo_mm
    z1 = spec.SHELL_TOP_Z_MM if z_hi_mm is None else z_hi_mm
    hx = w_mm * 0.5
    hy = h_mm * 0.5
    us = []
    vs = []
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            for sz in (z0, z1):
                co = Vector(spec.mm_to_blender(x_mm + sx * hx, y_mm + sy * hy, sz))
                ndc = world_to_camera_view(scene, cam_obj, co)
                us.append(ndc.x)
                vs.append(1.0 - ndc.y)
    u0, u1 = min(us), max(us)
    v0, v1 = min(vs), max(vs)
    return {
        "x": round(u0 * 100.0, 4),
        "y": round(v0 * 100.0, 4),
        "w": round((u1 - u0) * 100.0, 4),
        "h": round((v1 - v0) * 100.0, 4),
    }


def project_point_pct(cam_obj, x_mm, y_mm, z_mm):
    """Project a single 3D mm point into (u_pct, v_pct) image coordinates."""
    ndc = world_to_camera_view(bpy.context.scene, cam_obj, Vector(spec.mm_to_blender(x_mm, y_mm, z_mm)))
    return (ndc.x * 100.0, (1.0 - ndc.y) * 100.0)


def project_quad_pct(cam_obj, pts_mm, z_mm):
    """Project an ordered list of 2D panel mm points (TL, TR, BR, BL) at z_mm into % coords."""
    scene = bpy.context.scene
    quad = []
    for px, py in pts_mm:
        ndc = world_to_camera_view(scene, cam_obj, Vector(spec.mm_to_blender(px, py, z_mm)))
        quad.append([round(ndc.x * 100.0, 4), round((1.0 - ndc.y) * 100.0, 4)])
    return quad


def project_circle_pct(cam_obj, render_w, render_h, cx_mm, cy_mm, r_mm, z_mm, samples=48):
    """
    Project a horizontal 3D circle into exact viewport ellipse coordinates (cx, cy, rx, ry in %,
    plus aspectY = ry_px / rx_px so CSS aspect-ratio:1/1 + scaleY(aspectY) matches pixel-for-pixel).
    """
    scene = bpy.context.scene
    us = []
    vs = []
    for i in range(samples):
        a = (2.0 * math.pi * i) / samples
        co = Vector(spec.mm_to_blender(cx_mm + r_mm * math.cos(a), cy_mm + r_mm * math.sin(a), z_mm))
        ndc = world_to_camera_view(scene, cam_obj, co)
        us.append(ndc.x * 100.0)
        vs.append((1.0 - ndc.y) * 100.0)
    u0, u1 = min(us), max(us)
    v0, v1 = min(vs), max(vs)
    rx_pct = (u1 - u0) * 0.5
    ry_pct = (v1 - v0) * 0.5
    rx_px = (rx_pct / 100.0) * render_w
    ry_px = (ry_pct / 100.0) * render_h
    return {
        "cx": round((u0 + u1) * 0.5, 4),
        "cy": round((v0 + v1) * 0.5, 4),
        "rx": round(rx_pct, 4),
        "ry": round(ry_pct, 4),
        "aspectY": round(ry_px / max(0.001, rx_px), 4),
    }


def export_layout_json(scene, cam_top, W=3840, H=2112):
    """Export camera-projected raw_layout.json guaranteed to match 4K render resolution W x H."""
    # INVARIANT: Always restore target render resolution BEFORE world_to_camera_view!
    # Otherwise a prior backdrop render (e.g. 1920x1080) distorts vertical aspect projection.
    scene.render.resolution_x = W
    scene.render.resolution_y = H
    scene.render.resolution_percentage = 100
    scene.camera = cam_top
    bpy.context.view_layer.update()

    is_persp = (cam_top.data.type == 'PERSP')
    tilt_deg = spec.CAMERA_TILT_DEG if is_persp else 0.0
    sx0, sx1 = spec.STRUMPLATE["strip_x0"], spec.STRUMPLATE["strip_x1"]
    sy0, sy1 = spec.STRUMPLATE["strip_y0"], spec.STRUMPLATE["strip_y1"]
    sz_top = spec.SHELL_TOP_Z_MM + 0.35
    strip_quad = project_quad_pct(cam_top, [(sx0, sy0), (sx1, sy0), (sx1, sy1), (sx0, sy1)], sz_top)
    mp = spec.STRUMPLATE["mute"]
    mute_quad = project_quad_pct(
        cam_top,
        [(mp["x0"], mp["y0"]), (mp["x1"], mp["y0"]), (mp["x1"], mp["y1"]), (mp["x0"], mp["y1"])],
        sz_top,
    )

    layout = {
        "renderWidth": W,
        "renderHeight": H,
        "aspectRatio": round(W / H, 6),
        "cameraTiltDeg": tilt_deg,
        "knobAspectY": round(math.cos(math.radians(tilt_deg)), 4),
        "shellMm": {"w": spec.SHELL_WIDTH_MM, "h": spec.SHELL_HEIGHT_MM, "d": spec.SHELL_THICKNESS_MM},
        "chordButtons": [],
        "leftButtons": [],
        "knobs": [],
        "leds": [],
        "strumplate": {
            "strip": project_box_pct(
                cam_top, W, H,
                (sx0 + sx1) * 0.5, (sy0 + sy1) * 0.5,
                sx1 - sx0, sy1 - sy0,
                z_lo_mm=spec.SHELL_TOP_Z_MM, z_hi_mm=spec.SHELL_TOP_Z_MM + 0.4,
            ),
            "stripQuad": strip_quad,
            "mute": project_box_pct(
                cam_top, W, H,
                (mp["x0"] + mp["x1"]) * 0.5, (mp["y0"] + mp["y1"]) * 0.5,
                mp["x1"] - mp["x0"], mp["y1"] - mp["y0"],
                z_lo_mm=spec.SHELL_TOP_Z_MM, z_hi_mm=spec.SHELL_TOP_Z_MM + 0.4,
            ),
            "muteQuad": mute_quad,
            "zones": [],
        },
    }

    # Chord buttons (box encloses raised cap + base shadow; capBox hugs exact top face for hover!)
    for b in spec.build_chord_buttons():
        layout["chordButtons"].append({
            "name": b["name"],
            "index": b["index"],
            "row": b["row"],
            "col": b["col"],
            "rowKey": b["row_key"],
            "root": b["root"],
            "label": b["label"],
            "colorRole": b["color_role"],
            "symbol": b["symbol"],
            "archetype": b["archetype"],
            "box": project_box_pct(
                cam_top, W, H, b["x"], b["y"], b["w"] + 2.4, b["h"] + 2.4,
                z_lo_mm=spec.SHELL_TOP_Z_MM - 0.3, z_hi_mm=spec.SHELL_TOP_Z_MM + b["height_mm"],
            ),
            "capBox": project_box_pct(
                cam_top, W, H, b["x"], b["y"], b["w"], b["h"],
                z_lo_mm=spec.SHELL_TOP_Z_MM + b["height_mm"], z_hi_mm=spec.SHELL_TOP_Z_MM + b["height_mm"],
            ),
        })

    for b in spec.LEFT_BUTTONS:
        entry = {
            "name": b["name"],
            "shape": b["shape"],
            "colorRole": b["color_role"],
            "box": project_box_pct(
                cam_top, W, H, b["x"], b["y"], b["w"] + 2.8, b["h"] + 2.8,
                z_lo_mm=spec.SHELL_TOP_Z_MM - 0.3, z_hi_mm=spec.SHELL_TOP_Z_MM + b["height_mm"],
            ),
            "capBox": project_box_pct(
                cam_top, W, H, b["x"], b["y"], b["w"], b["h"],
                z_lo_mm=spec.SHELL_TOP_Z_MM + b["height_mm"], z_hi_mm=spec.SHELL_TOP_Z_MM + b["height_mm"],
            ),
        }
        for key in ("param", "action", "styles", "top_label", "bot_label"):
            if key in b:
                entry[key] = list(b[key]) if isinstance(b[key], tuple) else b[key]
        layout["leftButtons"].append(entry)

    for k in spec.KNOBS:
        k_top_z = spec.SHELL_TOP_Z_MM + (k["height_mm"] if k["kind"] == "single" else k["inner_height_mm"])
        k_box = project_box_pct(
            cam_top, W, H, k["x"], k["y"], k["outer_dia"] + 3.2, k["outer_dia"] + 3.2,
            z_lo_mm=spec.SHELL_TOP_Z_MM, z_hi_mm=k_top_z,
        )
        # Exact vertical offset from full knob bbox center to top-cap circle center in perspective
        _, top_cy_pct = project_point_pct(cam_top, k["x"], k["y"], k_top_z)
        bbox_cy_pct = k_box["y"] + k_box["h"] * 0.5
        offset_y_pct = round(((top_cy_pct - bbox_cy_pct) / max(0.001, k_box["h"])) * 100.0, 2)
        k_entry = {
            "name": k["name"],
            "kind": k["kind"],
            "box": k_box,
            "topCenterOffsetY": offset_y_pct,
            "minDeg": spec.KNOB_MIN_DEG,
            "maxDeg": spec.KNOB_MAX_DEG,
        }
        if k["kind"] == "single":
            r_top_mm = k["outer_dia"] * 0.5 * 0.985 - 0.14
            k_entry["param"] = k["param"]
            k_entry["topCircle"] = project_circle_pct(cam_top, W, H, k["x"], k["y"], r_top_mm, k_top_z)
        else:
            r_outer_top_mm = k["outer_dia"] * 0.5 * 0.985 - 0.14
            r_inner_top_mm = k["inner_dia"] * 0.5 * 0.985 - 0.14
            z_outer_mm = spec.SHELL_TOP_Z_MM + k["outer_height_mm"]
            z_inner_mm = spec.SHELL_TOP_Z_MM + k["inner_height_mm"]
            k_entry["outerName"] = k["outer_name"]
            k_entry["outerParam"] = k["outer_param"]
            k_entry["innerName"] = k["inner_name"]
            k_entry["innerParam"] = k["inner_param"]
            k_entry["innerRatio"] = round(k["inner_dia"] / k["outer_dia"], 4)
            k_entry["outerCircle"] = project_circle_pct(cam_top, W, H, k["x"], k["y"], r_outer_top_mm, z_outer_mm)
            k_entry["innerCircle"] = project_circle_pct(cam_top, W, H, k["x"], k["y"], r_inner_top_mm, z_inner_mm)
        layout["knobs"].append(k_entry)

    for led in spec.LEDS:
        dome_z = spec.SHELL_TOP_Z_MM + 0.45
        dome_r = led["dia"] * 0.5
        dome = project_circle_pct(cam_top, W, H, led["x"], led["y"], dome_r, dome_z)
        layout["leds"].append({
            "name": led["name"],
            "param": led["param"],
            "domeCircle": dome,
            "box": {
                "x": round(dome["cx"] - dome["rx"], 4),
                "y": round(dome["cy"] - dome["ry"], 4),
                "w": round(dome["rx"] * 2.0, 4),
                "h": round(dome["ry"] * 2.0, 4),
            },
        })

    # 12 logical strum zones (index 0 at bottom -> index 11 at top) with exact perspective trapezoid quad!
    zone_h = (sy1 - sy0) / 12.0
    sx_c = (sx0 + sx1) * 0.5
    sw_m = sx1 - sx0
    for z_idx in range(12):
        zy_bot = sy1 - z_idx * zone_h
        zy_top = zy_bot - zone_h
        zy_c = (zy_bot + zy_top) * 0.5
        z_quad = project_quad_pct(cam_top, [(sx0, zy_top), (sx1, zy_top), (sx1, zy_bot), (sx0, zy_bot)], sz_top)
        layout["strumplate"]["zones"].append({
            "name": f"STRUM_ZONE_{z_idx + 1:02d}",
            "index": z_idx,
            "box": project_box_pct(cam_top, W, H, sx_c, zy_c, sw_m, zone_h, z_lo_mm=sz_top, z_hi_mm=sz_top),
            "quad": z_quad,
        })

    os.makedirs(spec.OUT_DIR, exist_ok=True)
    raw_json = os.path.join(spec.OUT_DIR, "raw_layout.json")
    # Preservar metadatos de render ya existentes (LED ON boxes y filmstrips) al
    # re-exportar solo la geometría con --export-layout-only.
    if os.path.exists(raw_json):
        try:
            with open(raw_json, "r", encoding="utf-8") as f:
                previous = json.load(f)
        except (OSError, ValueError):
            previous = None
        if isinstance(previous, dict):
            prev_leds = {}
            for prev_led in previous.get("leds", []):
                if isinstance(prev_led, dict) and prev_led.get("name"):
                    prev_leds[prev_led["name"]] = prev_led
            for led in layout["leds"]:
                prev_led = prev_leds.get(led.get("name"))
                if not prev_led:
                    continue
                for extra_key in ("onPixelBox", "onBox"):
                    if extra_key in prev_led:
                        led[extra_key] = prev_led[extra_key]
            for meta_key in ("filmstripFrames", "filmstripMeta"):
                if meta_key in previous:
                    layout[meta_key] = previous[meta_key]
    with open(raw_json, "w", encoding="utf-8") as f:
        json.dump(layout, f, indent=2)
    print("Exported camera-projected layout:", raw_json)


def _set_pixel_border(scene, W, H, x0, y0, x1, y1, crop=True):
    """Set Blender render border from top-down integer pixel box [x0, y0, x1, y1]."""
    x0 = max(0, min(W - 4, int(x0)))
    y0 = max(0, min(H - 4, int(y0)))
    x1 = max(x0 + 4, min(W, int(x1)))
    y1 = max(y0 + 4, min(H, int(y1)))
    scene.render.use_border = True
    scene.render.use_crop_to_border = crop
    scene.render.border_min_x = x0 / float(W)
    scene.render.border_max_x = x1 / float(W)
    scene.render.border_min_y = 1.0 - (y1 / float(H))
    scene.render.border_max_y = 1.0 - (y0 / float(H))
    return (x0, y0, x1, y1)


def _pixel_box_from_pct_list(boxes, W, H, pad_px=12):
    u0 = min(b["x"] for b in boxes)
    v0 = min(b["y"] for b in boxes)
    u1 = max(b["x"] + b["w"] for b in boxes)
    v1 = max(b["y"] + b["h"] for b in boxes)
    return (
        max(0, int(math.floor(u0 / 100.0 * W)) - pad_px),
        max(0, int(math.floor(v0 / 100.0 * H)) - pad_px),
        min(W, int(math.ceil(u1 / 100.0 * W)) + pad_px),
        min(H, int(math.ceil(v1 / 100.0 * H)) + pad_px),
    )


def render_production(scene, cam_top, ground, samples=64):
    """
    Etapa B — Production 4K (3840x2112) border-crop optimized pipeline:
      For each theme (ivory, grey):
        1. Full 4K seamless base plate (prod_{t}_up_bluered.png, knobs clean without *_MARK)
        2. 4K border-crop chord buttons DOWN (only ~9% of frame!)
        3. 4K border-crop left buttons DOWN (red-blue), UP (red-blue), DOWN (blue-red) (~13% of frame!)
        4. 4K border-crop REAL Cycles glowing LED_POWER_ON & LED_MEMORY_ON
        5. 25-frame REAL Cycles 3D filmstrips for all 8 rotating knob controls (persistent data!)
      Plus 2560x1440 walnut studio desk backdrop & exact 4K camera-projected raw_layout.json!
    """
    os.makedirs(spec.OUT_DIR, exist_ok=True)
    W, H = 3840, 2112
    FILMSTRIP_FRAMES = 25
    FILMSTRIP_SAMPLES = 24
    LED_SAMPLES = 48

    # First export exact 4K layout geometry so every border-crop aligns to exact integer pixels!
    export_layout_json(scene, cam_top, W=W, H=H)
    raw_json_path = os.path.join(spec.OUT_DIR, "raw_layout.json")
    with open(raw_json_path, "r", encoding="utf-8") as f:
        layout = json.load(f)

    scene.camera = cam_top
    ground.is_shadow_catcher = True
    scene.render.use_persistent_data = True
    configure_render(scene, W, H, samples, transparent=True)

    col_chords = bpy.data.collections.get("02_CHORD_BUTTONS")
    col_left = bpy.data.collections.get("03_LEFT_BUTTONS")
    col_knobs = bpy.data.collections.get("04_KNOBS")

    all_btn_objs = []
    if col_chords:
        all_btn_objs.extend(col_chords.objects)
    if col_left:
        all_btn_objs.extend(col_left.objects)
    base_z = {o.name: o.location.z for o in all_btn_objs}

    chord_crop = _pixel_box_from_pct_list([b["box"] for b in layout["chordButtons"]], W, H, pad_px=24)
    left_crop = _pixel_box_from_pct_list([b["box"] for b in layout["leftButtons"]], W, H, pad_px=24)

    # Precompute integer pixel boxes for LED_ON sprites
    led_crops = {}
    for led in layout["leds"]:
        dc = led["domeCircle"]
        cx_px = dc["cx"] / 100.0 * W
        cy_px = dc["cy"] / 100.0 * H
        pad_led = 38
        led_crops[led["name"]] = (
            max(0, int(math.floor(cx_px - pad_led))),
            max(0, int(math.floor(cy_px - pad_led))),
            min(W, int(math.ceil(cx_px + pad_led))),
            min(H, int(math.ceil(cy_px + pad_led))),
        )

    # Precompute integer pixel boxes for all 8 knob filmstrip controls
    knob_ctrl_meta = {}
    for k in layout["knobs"]:
        if k["kind"] == "single":
            tc = k["topCircle"]
            cx_px = tc["cx"] / 100.0 * W
            cy_px = tc["cy"] / 100.0 * H
            rx_px = tc["rx"] / 100.0 * W + 6
            ry_px = tc["ry"] / 100.0 * H + 6
            x0, y0 = int(math.floor(cx_px - rx_px)), int(math.floor(cy_px - ry_px))
            x1, y1 = int(math.ceil(cx_px + rx_px)), int(math.ceil(cy_px + ry_px))
            knob_ctrl_meta[k["name"]] = {
                "kind": "single", "obj": k["name"], "circle": tc,
                "pixelBox": [x0, y0, x1 - x0, y1 - y0],
                "box": {"x": round(x0 / W * 100, 4), "y": round(y0 / H * 100, 4),
                        "w": round((x1 - x0) / W * 100, 4), "h": round((y1 - y0) / H * 100, 4)},
            }
        else:
            oc, ic = k["outerCircle"], k["innerCircle"]
            cx_px, cy_px = oc["cx"] / 100.0 * W, oc["cy"] / 100.0 * H
            rx_px, ry_px = oc["rx"] / 100.0 * W + 6, oc["ry"] / 100.0 * H + 6
            ox0, oy0 = int(math.floor(cx_px - rx_px)), int(math.floor(cy_px - ry_px))
            ox1, oy1 = int(math.ceil(cx_px + rx_px)), int(math.ceil(cy_px + ry_px))
            knob_ctrl_meta[k["outerName"]] = {
                "kind": "dual_outer", "obj": k["outerName"], "hideMark": k["innerName"] + "_MARK",
                "circle": oc, "innerCircle": ic,
                "pixelBox": [ox0, oy0, ox1 - ox0, oy1 - oy0],
                "box": {"x": round(ox0 / W * 100, 4), "y": round(oy0 / H * 100, 4),
                        "w": round((ox1 - ox0) / W * 100, 4), "h": round((oy1 - oy0) / H * 100, 4)},
            }
            icx_px, icy_px = ic["cx"] / 100.0 * W, ic["cy"] / 100.0 * H
            irx_px, iry_px = ic["rx"] / 100.0 * W + 6, ic["ry"] / 100.0 * H + 6
            ix0, iy0 = int(math.floor(icx_px - irx_px)), int(math.floor(icy_px - iry_px))
            ix1, iy1 = int(math.ceil(icx_px + irx_px)), int(math.ceil(icy_px + iry_px))
            knob_ctrl_meta[k["innerName"]] = {
                "kind": "dual_inner", "obj": k["innerName"], "hideMark": k["outerName"] + "_MARK",
                "circle": ic,
                "pixelBox": [ix0, iy0, ix1 - ix0, iy1 - iy0],
                "box": {"x": round(ix0 / W * 100, 4), "y": round(iy0 / H * 100, 4),
                        "w": round((ix1 - ix0) / W * 100, 4), "h": round((iy1 - iy0) / H * 100, 4)},
            }

    for theme_name in ("ivory", "grey"):
        print(f"=== Stage B 4K [{theme_name.upper()}] ===")
        scene.cycles.samples = samples
        scene.render.use_border = False
        scene.render.use_crop_to_border = False

        # Ensure LEDs start OFF
        mats = apply_theme_to_scene(theme_name, "blue-red")
        for led in layout["leds"]:
            lo = bpy.data.objects.get(led["name"])
            if lo:
                lo.data.materials.clear()
                lo.data.materials.append(mats["led_off"])

        # 1. Full 4K seamless base plate (UP, blue-red, ALL knob *_MARK hidden for clean filmstrip backing)
        for o in all_btn_objs:
            o.location.z = base_z[o.name]
        for o in (col_knobs.objects if col_knobs else []):
            o.hide_render = o.name.endswith("_MARK")

        up_png = os.path.join(spec.OUT_DIR, f"prod_{theme_name}_up_bluered.png")
        scene.render.filepath = up_png
        bpy.ops.render.render(write_still=True)
        print("Rendered 4K base (UP blue-red):", up_png)

        # 2. 4K border-crop chord matrix DOWN (no waste rendering empty desk!)
        for o in all_btn_objs:
            o.location.z = base_z[o.name] - (spec.BUTTON_TRAVEL_MM * 0.001)
        _set_pixel_border(scene, W, H, *chord_crop, crop=False)
        dn_chords_png = os.path.join(spec.OUT_DIR, f"prod_{theme_name}_down_chords.png")
        scene.render.filepath = dn_chords_png
        bpy.ops.render.render(write_still=True)
        print("Rendered 4K chord DOWN crop:", dn_chords_png)

        # 3. 4K border-crop left panel: DOWN red-blue, UP red-blue, DOWN blue-red
        _set_pixel_border(scene, W, H, *left_crop, crop=False)
        apply_theme_to_scene(theme_name, "red-blue")
        dn_left_rb = os.path.join(spec.OUT_DIR, f"prod_{theme_name}_down_left_rb.png")
        scene.render.filepath = dn_left_rb
        bpy.ops.render.render(write_still=True)

        for o in all_btn_objs:
            o.location.z = base_z[o.name]
        up_left_rb = os.path.join(spec.OUT_DIR, f"prod_{theme_name}_up_left_rb.png")
        scene.render.filepath = up_left_rb
        bpy.ops.render.render(write_still=True)

        for o in all_btn_objs:
            o.location.z = base_z[o.name] - (spec.BUTTON_TRAVEL_MM * 0.001)
        mats = apply_theme_to_scene(theme_name, "blue-red")
        dn_left_br = os.path.join(spec.OUT_DIR, f"prod_{theme_name}_down_left_br.png")
        scene.render.filepath = dn_left_br
        bpy.ops.render.render(write_still=True)

        for o in all_btn_objs:
            o.location.z = base_z[o.name]

        # 4. Real Cycles glowing LED_ON border-crops
        scene.cycles.samples = LED_SAMPLES
        for led in layout["leds"]:
            lname = led["name"]
            lo = bpy.data.objects.get(lname)
            if not lo:
                continue
            lo.data.materials.clear()
            lo.data.materials.append(mats["led_on"])
            _set_pixel_border(scene, W, H, *led_crops[lname], crop=True)
            led_png = os.path.join(spec.OUT_DIR, f"prod_{theme_name}_{lname.lower()}_on.png")
            scene.render.filepath = led_png
            bpy.ops.render.render(write_still=True)
            lo.data.materials.clear()
            lo.data.materials.append(mats["led_off"])
            print("Rendered 4K LED ON:", led_png)

        # 5. Real Cycles 25-frame 3D knob filmstrips (8 controls x 25 angles = 200 tiny crops!)
        scene.cycles.samples = FILMSTRIP_SAMPLES
        fs_dir = os.path.join(spec.OUT_DIR, "filmstrips", theme_name)
        os.makedirs(fs_dir, exist_ok=True)
        orig_rot = {o.name: o.rotation_euler.copy() for o in (col_knobs.objects if col_knobs else [])}

        for ctrl_name, meta in knob_ctrl_meta.items():
            k_obj = bpy.data.objects.get(meta["obj"])
            m_obj = bpy.data.objects.get(meta["obj"] + "_MARK")
            if not k_obj or not m_obj:
                continue
            # Hide all marks except the ONE rotating mark being filmed
            for o in (col_knobs.objects if col_knobs else []):
                if o.name.endswith("_MARK"):
                    o.hide_render = (o.name != m_obj.name)

            px0, py0, pw, ph = meta["pixelBox"]
            _set_pixel_border(scene, W, H, px0, py0, px0 + pw, py0 + ph, crop=True)
            for fi in range(FILMSTRIP_FRAMES):
                deg = spec.KNOB_MIN_DEG + (spec.KNOB_MAX_DEG - spec.KNOB_MIN_DEG) * (fi / (FILMSTRIP_FRAMES - 1))
                euler = Euler((0.0, 0.0, -math.radians(deg)), 'XYZ')
                k_obj.rotation_euler = euler
                m_obj.rotation_euler = euler
                scene.render.filepath = os.path.join(fs_dir, f"{ctrl_name}_{fi:02d}.png")
                bpy.ops.render.render(write_still=True)

            # Restore original rotation
            k_obj.rotation_euler = orig_rot[k_obj.name].copy()
            m_obj.rotation_euler = orig_rot[m_obj.name].copy()
            print(f"Rendered 25-frame filmstrip: {theme_name}/{ctrl_name}")

        scene.render.use_border = False
        scene.render.use_crop_to_border = False
        for o in (col_knobs.objects if col_knobs else []):
            o.hide_render = o.name.endswith("_MARK")

    # 6. Render 2560x1440 matte-satin walnut desk backdrop (if missing or < 2560 wide)
    walnut_png = os.path.join(spec.OUT_DIR, "prod_desk_walnut.png")
    scene.render.use_persistent_data = False
    render_walnut_desk(scene, walnut_png, width=2560, height=1440, samples=48)
    print("Rendered 2.5K desk:", walnut_png)

    # 7. Store exact border crop boxes for LEDs & knob filmstrips and re-save raw_layout.json
    scene.render.resolution_x = W
    scene.render.resolution_y = H
    for led in layout["leds"]:
        lx0, ly0, lx1, ly1 = led_crops[led["name"]]
        led["onPixelBox"] = [lx0, ly0, lx1 - lx0, ly1 - ly0]
        led["onBox"] = {
            "x": round(lx0 / W * 100, 4), "y": round(ly0 / H * 100, 4),
            "w": round((lx1 - lx0) / W * 100, 4), "h": round((ly1 - ly0) / H * 100, 4),
        }
    layout["filmstripFrames"] = FILMSTRIP_FRAMES
    layout["filmstripMeta"] = knob_ctrl_meta
    with open(raw_json_path, "w", encoding="utf-8") as f:
        json.dump(layout, f, indent=2)
    print("Updated 4K raw_layout.json with LED ON boxes & 8 knob filmstrips!")


def load_existing_blend(blend_path):
    """Open an existing user-edited .blend scene without regenerating or overwriting it."""
    if not os.path.exists(blend_path):
        raise FileNotFoundError(f"--from-blend requested but file not found: {blend_path}")
    bpy.ops.wm.open_mainfile(filepath=blend_path)
    scene = bpy.context.scene
    cam_top = bpy.data.objects.get("CAM_HERO_TILT") or bpy.data.objects.get("CAM_ORTHO_TOP")
    cam34 = bpy.data.objects.get("CAM_ANGLE_34")
    ground = bpy.data.objects.get("SHADOW_CATCHER_PLANE")
    if not cam_top or not ground:
        raise RuntimeError("Opened .blend is missing CAM_HERO_TILT/CAM_ORTHO_TOP or SHADOW_CATCHER_PLANE.")
    print("Loaded existing Blender scene (--from-blend):", blend_path)
    return scene, cam_top, cam34, ground


def main():
    args = parse_args()
    if args["from_blend"]:
        scene, cam_top, cam34, ground = load_existing_blend(args["blend_path"])
    else:
        scene, mats, cam_top, cam34, ground = builder.build_full_scene(
            theme_name="ivory", button_colorway="blue-red", save_blend=True
        )
    if args["export_layout_only"]:
        export_layout_json(scene, cam_top, W=3840, H=2112)
    elif args["production"]:
        render_production(scene, cam_top, ground, samples=args["samples"] or 64)
    else:
        render_previews(
            scene, cam_top, cam34, ground,
            samples=args["samples"] or 40,
            two_only=args["two_only"],
            ivory_only=args["ivory_only"],
        )


if __name__ == "__main__":
    main()
