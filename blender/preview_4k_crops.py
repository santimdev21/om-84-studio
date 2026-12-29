"""
Fast 4K (3840x2112) border-crop preview for Phase 16 Etapa A4:
Renders 3 razor-sharp 4K macro crops (Ivory, 48 samples, Blackman-Harris 1.0):
  1. 4k_preview_chords.png : Sculpted chord buttons with crisp top-edge separation
  2. 4k_preview_led_on.png : Real Cycles physical glowing LED_POWER
  3. 4k_preview_knobs.png  : 3 real 3D knobs with molded ivory pointer grooves
"""
import os
import sys
import bpy

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)
import om84_spec as spec
import build_om84_scene as builder


def main():
    scene, mats, cam_top, cam34, ground = builder.build_full_scene(
        theme_name="ivory", button_colorway="blue-red", save_blend=True
    )
    W, H = 3840, 2112
    scene.camera = cam_top
    ground.is_shadow_catcher = True
    scene.render.resolution_x = W
    scene.render.resolution_y = H
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.cycles.samples = 48
    scene.cycles.pixel_filter_type = 'BLACKMAN_HARRIS'
    scene.cycles.filter_width = 1.0
    scene.render.use_border = True
    scene.render.use_crop_to_border = True

    os.makedirs(spec.OUT_DIR, exist_ok=True)

    # 1. Chord buttons 4K macro (Eb..G rows)
    scene.render.border_min_x = 0.24
    scene.render.border_max_x = 0.56
    scene.render.border_min_y = 0.44
    scene.render.border_max_y = 0.66
    scene.render.filepath = os.path.join(spec.OUT_DIR, "4k_preview_chords.png")
    bpy.ops.render.render(write_still=True)

    # 2. 3 real 3D knobs with inlaid ivory grooves
    scene.render.border_min_x = 0.08
    scene.render.border_max_x = 0.23
    scene.render.border_min_y = 0.64
    scene.render.border_max_y = 0.77
    scene.render.filepath = os.path.join(spec.OUT_DIR, "4k_preview_knobs.png")
    bpy.ops.render.render(write_still=True)

    # 3. Real Cycles glowing LED_POWER
    led_obj = bpy.data.objects.get("LED_POWER")
    if led_obj and "led_on" in mats:
        led_obj.data.materials.clear()
        led_obj.data.materials.append(mats["led_on"])
    scene.render.border_min_x = 0.13
    scene.render.border_max_x = 0.19
    scene.render.border_min_y = 0.77
    scene.render.border_max_y = 0.87
    scene.render.filepath = os.path.join(spec.OUT_DIR, "4k_preview_led_on.png")
    bpy.ops.render.render(write_still=True)

    print("Saved all 3 Phase 16 4K mini-preview crops OK!")


if __name__ == "__main__":
    main()
