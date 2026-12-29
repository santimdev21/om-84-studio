"""
OM-84 Studio — Procedural 3D Suzuki Omnichord OM-84 Builder for Blender 5.3.1 (bpy).

Builds a high-detail, museum-accurate 3D Suzuki OM-84 System Two directly from om84_spec.py:
  - Smooth organic ABS clamshell (465 x 247.5 x 48 mm) with 8.5 mm rolled top lip & parting seam
  - 4K UV-mapped silkscreen graphics (zero AI distortion, 0.0 mm offset)
  - Real 3D speaker grille cutout with 26 beveled ABS louvers over a 70 mm 3D speaker cone
  - Continuous recessed rhythm trough + individual beveled button wells & dark cutouts
  - 36 beveled chord buttons with raised tactile molded symbols (↓ ↑ ◎ [ △ ×)
  - 12 left-panel pushbuttons (including iconic stadium pill playback/enter)
  - 6 physical knob assemblies (4 single + 2 dual-concentric = 8 independently rotatable meshes)
  - Brushed metallic SonicStrings touchplate (78 conductive ribs + 6-bar MUTE pad)
  - 2 physical ruby LED lenses
  - Strict naming convention (BTN_*, KNOB_*, LED_*, STRUM_*) & exact local pivots
  - Cycles studio lighting + Shadow Catcher + 90-deg orthographic & 3/4 inspection cameras

Run inside Blender 5.3+:
  blender --background --factory-startup --python blender/build_om84_scene.py
"""

import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)
import om84_spec as spec
import numpy as np


# ==============================================================================
# SCENE & COLLECTION HELPERS
# ==============================================================================

def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = 'METRIC'
    scene.unit_settings.scale_length = 1.0
    return scene


def get_or_create_collection(name, parent=None):
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        if parent is None:
            bpy.context.scene.collection.children.link(col)
        else:
            parent.children.link(col)
    return col


def link_object(obj, collection):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    collection.objects.link(obj)


def set_smooth(obj, flat_top=False):
    mesh = obj.data
    if not isinstance(mesh, bpy.types.Mesh):
        return
    if flat_top:
        # Keep flat top/bottom faces & raised tactile symbols crisp; smooth beveled edges only!
        for p in mesh.polygons:
            p.use_smooth = (abs(p.normal.z) < 0.90)
    else:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()


# ==============================================================================
# PBR MATERIALS (Cycles Physically Plausible ABS, Satin Plastic, Brushed Metal)
# ==============================================================================

def build_materials(theme_name="ivory", button_colorway="blue-red"):
    """Build or update all named materials for the requested finish and button colorway."""
    theme = spec.THEMES[theme_name]
    mats = {}

    def new_mat(name):
        m = bpy.data.materials.get(name)
        if m is None:
            m = bpy.data.materials.new(name=name)
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        out.location = (500, 0)
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.location = (180, 0)
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
        return m, nt, bsdf

    def add_micro_bump(nt, bsdf, scale=900.0, strength=0.008):
        tex_coord = nt.nodes.new("ShaderNodeTexCoord")
        tex_coord.location = (-600, -250)
        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.location = (-380, -250)
        noise.inputs["Scale"].default_value = scale
        noise.inputs["Detail"].default_value = 6.0
        noise.inputs["Roughness"].default_value = 0.65
        bump = nt.nodes.new("ShaderNodeBump")
        bump.location = (-120, -250)
        bump.inputs["Strength"].default_value = strength
        bump.inputs["Distance"].default_value = 0.0004
        nt.links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])
        nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    def add_roughness_variation(nt, bsdf, base_rough, delta=0.032, scale=22.0):
        """Subtle organic molded-ABS roughness variation to break uniform CG plastic sheen."""
        tc_r = nt.nodes.new("ShaderNodeTexCoord")
        tc_r.location = (-600, -450)
        ns_r = nt.nodes.new("ShaderNodeTexNoise")
        ns_r.location = (-380, -450)
        ns_r.inputs["Scale"].default_value = scale
        ns_r.inputs["Detail"].default_value = 6.0
        ns_r.inputs["Roughness"].default_value = 0.58
        mr_r = nt.nodes.new("ShaderNodeMapRange")
        mr_r.clamp = True
        mr_r.location = (-140, -450)
        mr_r.inputs["From Min"].default_value = 0.25
        mr_r.inputs["From Max"].default_value = 0.75
        mr_r.inputs["To Min"].default_value = max(0.05, base_rough - delta)
        mr_r.inputs["To Max"].default_value = min(0.95, base_rough + delta)
        nt.links.new(tc_r.outputs["Object"], ns_r.inputs["Vector"])
        nt.links.new(ns_r.outputs["Fac"], mr_r.inputs["Value"])
        nt.links.new(mr_r.outputs["Result"], bsdf.inputs["Roughness"])

    def apply_contact_ao(nt, color_socket, bsdf, distance=0.0055, strength=0.16):
        """Blend physical Cycles Ambient Occlusion into Base Color for crisp button/louver depth."""
        ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
        ao.samples = 8
        ao.inputs["Distance"].default_value = distance
        ao.location = (-60, 320)
        mix_ao = nt.nodes.new("ShaderNodeMix")
        mix_ao.data_type = 'RGBA'
        mix_ao.blend_type = 'MULTIPLY'
        mix_ao.inputs["Factor"].default_value = strength
        mix_ao.location = (60, 200)
        nt.links.new(color_socket, mix_ao.inputs["A"])
        nt.links.new(ao.outputs["Color"], mix_ao.inputs["B"])
        nt.links.new(mix_ao.outputs["Result"], bsdf.inputs["Base Color"])

    # 1. Plain ABS shell (sides, bevels, louvers) with razor-thin 0.2 mm shader hairline seam
    m_shell, nt, bsdf = new_mat("MAT_SHELL_ABS")
    shell_rgba = spec.hex_to_linear_rgba(theme["shell_hex"])
    seam_rgba = (shell_rgba[0] * 0.62, shell_rgba[1] * 0.62, shell_rgba[2] * 0.62, 1.0)
    bsdf.inputs["Metallic"].default_value = theme["shell_metallic"]
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = min(0.24, theme["shell_clearcoat"] + 0.05)
        bsdf.inputs["Coat Roughness"].default_value = 0.12

    # Subtle factory mold parting hairline (shader-only, ZERO normal distortion!)
    tc_seam = nt.nodes.new("ShaderNodeTexCoord")
    tc_seam.location = (-780, 140)
    sep_xyz = nt.nodes.new("ShaderNodeSeparateXYZ")
    sep_xyz.location = (-600, 140)
    sub_z = nt.nodes.new("ShaderNodeMath")
    sub_z.operation = 'SUBTRACT'
    sub_z.location = (-440, 140)
    sub_z.inputs[1].default_value = (spec.SHELL_THICKNESS_MM * 0.455) * 0.001
    abs_z = nt.nodes.new("ShaderNodeMath")
    abs_z.operation = 'ABSOLUTE'
    abs_z.location = (-280, 140)
    map_seam = nt.nodes.new("ShaderNodeMapRange")
    map_seam.clamp = True
    map_seam.location = (-120, 140)
    map_seam.inputs["From Min"].default_value = 0.00006
    map_seam.inputs["From Max"].default_value = 0.00024
    map_seam.inputs["To Min"].default_value = 0.0
    map_seam.inputs["To Max"].default_value = 1.0
    mix_seam = nt.nodes.new("ShaderNodeMix")
    mix_seam.data_type = 'RGBA'
    mix_seam.location = (40, 140)
    mix_seam.inputs["A"].default_value = seam_rgba
    mix_seam.inputs["B"].default_value = shell_rgba
    nt.links.new(tc_seam.outputs["Object"], sep_xyz.inputs["Vector"])
    nt.links.new(sep_xyz.outputs["Z"], sub_z.inputs[0])
    nt.links.new(sub_z.outputs["Value"], abs_z.inputs[0])
    nt.links.new(abs_z.outputs["Value"], map_seam.inputs["Value"])
    nt.links.new(map_seam.outputs["Result"], mix_seam.inputs["Factor"])
    apply_contact_ao(nt, mix_seam.outputs["Result"], bsdf, distance=0.006, strength=0.18)

    add_roughness_variation(nt, bsdf, theme["shell_roughness"], delta=0.032, scale=20.0)
    add_micro_bump(nt, bsdf, scale=1400.0, strength=0.006)
    mats["shell"] = m_shell

    # 2. Top Faceplate with 4K Silkscreen UV Mix + subtle Cycles contact AO
    m_face, nt, bsdf = new_mat("MAT_FACEPLATE_SILK")
    bsdf.inputs["Metallic"].default_value = theme["shell_metallic"]
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.02
        bsdf.inputs["Coat Roughness"].default_value = 0.28
    add_roughness_variation(nt, bsdf, max(0.36, theme["shell_roughness"] + 0.06), delta=0.028, scale=24.0)
    add_micro_bump(nt, bsdf, scale=1400.0, strength=0.004)

    silk_path = os.path.join(spec.OUT_DIR, f"silkscreen_{theme_name}_4k.png")
    img_node = nt.nodes.new("ShaderNodeTexImage")
    img_node.location = (-420, 140)
    if os.path.exists(silk_path):
        img_data = bpy.data.images.load(silk_path, check_existing=True)
        img_data.reload()
        img_data.colorspace_settings.name = 'sRGB'
        img_node.image = img_data
        img_node.extension = 'CLIP'

    mix_col = nt.nodes.new("ShaderNodeMix")
    mix_col.data_type = 'RGBA'
    mix_col.location = (-120, 140)
    mix_col.inputs["A"].default_value = spec.hex_to_linear_rgba(theme["shell_hex"])
    nt.links.new(img_node.outputs["Alpha"], mix_col.inputs["Factor"])
    nt.links.new(img_node.outputs["Color"], mix_col.inputs["B"])
    apply_contact_ao(nt, mix_col.outputs["Result"], bsdf, distance=0.005, strength=0.16)
    # Matte screen-printed ink mask: keeps satin ABS specular (0.44) & subtle molded sheen (Coat 0.14)
    # on bare shell while dropping ink specular (0.06) & coat (0.0) so silkscreen stays razor-sharp matte!
    if "Specular IOR Level" in bsdf.inputs:
        spec_map = nt.nodes.new("ShaderNodeMapRange")
        spec_map.clamp = True
        spec_map.location = (-120, -40)
        spec_map.inputs["From Min"].default_value = 0.0
        spec_map.inputs["From Max"].default_value = 1.0
        spec_map.inputs["To Min"].default_value = 0.44
        spec_map.inputs["To Max"].default_value = 0.06
        nt.links.new(img_node.outputs["Alpha"], spec_map.inputs["Value"])
        nt.links.new(spec_map.outputs["Result"], bsdf.inputs["Specular IOR Level"])
    if "Coat Weight" in bsdf.inputs:
        coat_map = nt.nodes.new("ShaderNodeMapRange")
        coat_map.clamp = True
        coat_map.location = (-120, -180)
        coat_map.inputs["From Min"].default_value = 0.0
        coat_map.inputs["From Max"].default_value = 1.0
        coat_map.inputs["To Min"].default_value = 0.14
        coat_map.inputs["To Max"].default_value = 0.0
        nt.links.new(img_node.outputs["Alpha"], coat_map.inputs["Value"])
        nt.links.new(coat_map.outputs["Result"], bsdf.inputs["Coat Weight"])
        bsdf.inputs["Coat Roughness"].default_value = 0.20
    mats["faceplate"] = m_face

    # 3. Dark inner cavity / button slot interior
    m_cav, nt, bsdf = new_mat("MAT_CAVITY_DARK")
    bsdf.inputs["Base Color"].default_value = (0.014, 0.015, 0.017, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.78
    mats["cavity"] = m_cav

    # 3b. Soft acoustic chamber backing under speaker louvers
    m_spk_bg, nt, bsdf = new_mat("MAT_SPEAKER_BACKING")
    bsdf.inputs["Base Color"].default_value = (0.20, 0.195, 0.185, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.88
    mats["speaker_backing"] = m_spk_bg

    # 3c. Translucent off-white / light-grey non-woven acoustic fleece (authentic OM-84 opened-shell sheet!)
    m_cloth, nt, bsdf = new_mat("MAT_SPEAKER_CLOTH")
    cloth_rgba = (0.58, 0.555, 0.51, 1.0) if theme_name == "ivory" else (0.44, 0.45, 0.465, 1.0)
    bsdf.inputs["Base Color"].default_value = cloth_rgba
    bsdf.inputs["Roughness"].default_value = 0.94
    if "Alpha" in bsdf.inputs:
        bsdf.inputs["Alpha"].default_value = 0.64
    add_micro_bump(nt, bsdf, scale=3400.0, strength=0.04)
    mats["speaker_cloth"] = m_cloth

    # 4. Speaker ribbed paper cone & satin gunmetal frame (softly diffused behind translucent fleece)
    m_cone, nt, bsdf = new_mat("MAT_SPEAKER_CONE")
    bsdf.inputs["Base Color"].default_value = (0.24, 0.23, 0.215, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.84
    add_micro_bump(nt, bsdf, scale=2200.0, strength=0.04)
    mats["speaker_cone"] = m_cone

    m_dust, nt, bsdf = new_mat("MAT_SPEAKER_CAP")
    bsdf.inputs["Base Color"].default_value = (0.11, 0.105, 0.10, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.58
    mats["speaker_cap"] = m_dust

    m_frame, nt, bsdf = new_mat("MAT_SPEAKER_FRAME")
    bsdf.inputs["Base Color"].default_value = (0.24, 0.23, 0.215, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.50
    bsdf.inputs["Roughness"].default_value = 0.38
    mats["speaker_frame"] = m_frame

    # 5. Button materials (sculpted satin molded ABS with crisp crown specular, gentle SSS & contact AO)
    def make_plastic(name, hex_c, rough=0.32, coat=0.14, bump_s=0.0045, ao_str=0.18, ao_dist=0.004, sss=0.0):
        m, nt_, b_ = new_mat(name)
        if ao_str > 0.0:
            rgb_node = nt_.nodes.new("ShaderNodeRGB")
            rgb_node.outputs[0].default_value = spec.hex_to_linear_rgba(hex_c)
            rgb_node.location = (-260, 200)
            apply_contact_ao(nt_, rgb_node.outputs[0], b_, distance=ao_dist, strength=ao_str)
        else:
            b_.inputs["Base Color"].default_value = spec.hex_to_linear_rgba(hex_c)
        add_roughness_variation(nt_, b_, rough, delta=0.028, scale=48.0)
        if "Coat Weight" in b_.inputs:
            b_.inputs["Coat Weight"].default_value = coat
            b_.inputs["Coat Roughness"].default_value = 0.16
        if sss > 0.0 and "Subsurface Weight" in b_.inputs:
            b_.inputs["Subsurface Weight"].default_value = sss
            if "Subsurface Scale" in b_.inputs:
                b_.inputs["Subsurface Scale"].default_value = 0.0018
        add_micro_bump(nt_, b_, scale=1800.0, strength=bump_s)
        return m

    # Lower keycap AO avoids dark specks around raised molded tactile symbols (△, ×, ⊏, ◎)
    mats["key_white"] = make_plastic("MAT_KEY_WHITE", theme["key_white_hex"], rough=0.27, coat=0.24, bump_s=0.0052, ao_str=0.08, ao_dist=0.0024, sss=0.035)
    mats["key_grey"] = make_plastic("MAT_KEY_GREY", theme["key_grey_hex"], rough=0.27, coat=0.24, bump_s=0.0052, ao_str=0.08, ao_dist=0.0024, sss=0.025)
    mats["accent_red"] = make_plastic("MAT_ACCENT_RED", theme["accent_red_hex"], rough=0.19, coat=0.42, ao_str=0.16, sss=0.045)
    mats["accent_blue"] = make_plastic("MAT_ACCENT_BLUE", theme["accent_blue_hex"], rough=0.19, coat=0.42, ao_str=0.16, sss=0.045)
    mats["accent_black"] = make_plastic("MAT_ACCENT_BLACK", theme["accent_black_hex"], rough=0.22, coat=0.34, ao_str=0.14)

    # Colorway mapping ("blue-red" = rhythm blue + memory red; "red-blue" = rhythm red + memory blue)
    if button_colorway == "red-blue":
        mats["bank_accent"] = mats["accent_red"]
        mats["mem_accent"] = mats["accent_blue"]
    else:
        mats["bank_accent"] = mats["accent_blue"]
        mats["mem_accent"] = mats["accent_red"]

    # 6. Knobs (authentic satin dove-grey molded ABS + inlaid ivory pointer mark as in real OM-84)
    mats["knob_outer"] = make_plastic("MAT_KNOB_OUTER", theme["knob_hex"], rough=0.27, coat=0.26, bump_s=0.0045, ao_str=0.14, ao_dist=0.0035)
    mats["knob_inner"] = make_plastic("MAT_KNOB_INNER", theme["knob_inner_hex"], rough=0.26, coat=0.28, bump_s=0.0045, ao_str=0.14, ao_dist=0.0035)
    mats["knob_mark"] = make_plastic("MAT_KNOB_MARK", "#F3EFE3", rough=0.26, coat=0.10, bump_s=0.002, ao_str=0.0)

    # 7. Brushed satin-silver SonicStrings plate & crisp metallic conductive ribs
    m_strum, nt, bsdf = new_mat("MAT_SONIC_PLATE")
    bsdf.inputs["Base Color"].default_value = spec.hex_to_linear_rgba(theme["strum_plate_hex"])
    bsdf.inputs["Metallic"].default_value = 0.62
    bsdf.inputs["Roughness"].default_value = 0.27
    if "Anisotropic" in bsdf.inputs:
        # Keep isotropic BSDF + fine linear horizontal brush bump (avoids radial CD-swirl tangent artifact)
        bsdf.inputs["Anisotropic"].default_value = 0.0
    # Fine horizontal brushed-metal grain
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (14.0, 560.0, 1.0)
    ns = nt.nodes.new("ShaderNodeTexNoise")
    ns.inputs["Scale"].default_value = 3.5
    ns.inputs["Detail"].default_value = 8.0
    bm = nt.nodes.new("ShaderNodeBump")
    bm.inputs["Strength"].default_value = 0.026
    bm.inputs["Distance"].default_value = 0.00025
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    nt.links.new(mp.outputs["Vector"], ns.inputs["Vector"])
    nt.links.new(ns.outputs["Fac"], bm.inputs["Height"])
    nt.links.new(bm.outputs["Normal"], bsdf.inputs["Normal"])
    mats["strum_plate"] = m_strum

    m_rib, nt, bsdf = new_mat("MAT_SONIC_RIB")
    rib_col = spec.hex_to_linear_rgba(theme["strum_rib_hex"])
    bsdf.inputs["Base Color"].default_value = (rib_col[0] * 0.74, rib_col[1] * 0.74, rib_col[2] * 0.74, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.72
    bsdf.inputs["Roughness"].default_value = 0.22
    mats["strum_rib"] = m_rib

    # 8. Ruby LEDs (off state = deep dark glossy oxblood glass dome; lit state = glowing ruby red)
    m_led_off, nt, bsdf = new_mat("MAT_LED_OFF")
    bsdf.inputs["Base Color"].default_value = (0.022, 0.002, 0.002, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.06
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.04
    mats["led_off"] = m_led_off

    m_led_on, nt, bsdf = new_mat("MAT_LED_ON")
    bsdf.inputs["Base Color"].default_value = (0.85, 0.015, 0.010, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.07
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.04
    if "Emission Color" in bsdf.inputs:
        # Calibrated for AgX: keeps deep crimson ruby core instead of blowing out to pale peach
        bsdf.inputs["Emission Color"].default_value = (1.0, 0.016, 0.008, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 5.2
    mats["led_on"] = m_led_on

    return mats


# ==============================================================================
# 3D GEOMETRY BUILDERS
# ==============================================================================

def create_curved_abs_shell(contour_mm, mats, col):
    """
    Create the authentic organic 48 mm Suzuki OM-84 single-body ABS housing with:
      - Smooth bottom bevel (z = 0..5.5 mm)
      - Continuous flush vertical sidewall (zero V-groove normal distortion; parting seam is shader-only)
      - 9-step cosine rolled top perimeter lip (inset 0 -> 7.6 mm across z = 37.5..48 mm)
      - Planar UV-mapped top faceplate deck at z = 48.0 mm
    """
    # Cross-section profile: list of (z_mm, inset_mm) from bottom to top deck (parametric in SHELL_TOP_Z_MM)
    top_z = spec.SHELL_TOP_Z_MM
    lip_h = 10.5
    lip_z0 = top_z - lip_h
    profile = [
        (0.0,  5.0),
        (1.0,  2.8),
        (2.8,  1.0),
        (5.5,  0.2),
        (8.0,  0.0),
        (top_z * 0.455, 0.0),
        (lip_z0 - 1.5, 0.0),
        (lip_z0, 0.15),
    ]
    # Add smooth 9-step quarter-ellipse rolled top lip (radius ~8.0 mm horiz, 10.5 mm vert)
    n_lip = 9
    for i in range(1, n_lip + 1):
        ang = (math.pi * 0.5) * (i / n_lip)
        z = lip_z0 + lip_h * math.sin(ang)
        ins = 0.15 + 7.45 * (1.0 - math.cos(ang))
        profile.append((z, ins))

    bm = bmesh.new()
    n_pts = len(contour_mm)
    rings = []

    for z_mm, ins_mm in profile:
        ring_pts = spec.offset_contour_inward(contour_mm, ins_mm) if ins_mm > 1e-4 else contour_mm
        ring_verts = []
        for x_mm, y_mm in ring_pts:
            bx, by, bz = spec.mm_to_blender(x_mm, y_mm, z_mm)
            ring_verts.append(bm.verts.new((bx, by, bz)))
        rings.append(ring_verts)

    # Connect rings with quad strips (mat_index = 0 -> shell ABS)
    for r in range(len(rings) - 1):
        r0 = rings[r]
        r1 = rings[r + 1]
        for i in range(n_pts):
            j = (i + 1) % n_pts
            f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            f.material_index = 0
            f.smooth = True

    # Bottom cap (reversed winding)
    f_bot = bm.faces.new(list(reversed(rings[0])))
    f_bot.material_index = 0
    f_bot.smooth = False

    # Top flat faceplate cap (mat_index = 1 -> faceplate silkscreen)
    # Note: in Blender, contour is CW in Y-down => CCW in Blender +Y-up, so rings[-1] faces +Z!
    f_top = bm.faces.new(rings[-1])
    f_top.material_index = 1
    f_top.smooth = False

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Assign planar UVs for the entire mesh so the silkscreen wraps smoothly across the faceplate
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        for loop in face.loops:
            v = loop.vert.co
            x_mm = v.x * 1000.0 + spec.SHELL_WIDTH_MM * 0.5
            y_mm = spec.SHELL_HEIGHT_MM * 0.5 - v.y * 1000.0
            u, vv = spec.mm_to_uv(x_mm, y_mm)
            loop[uv_layer].uv = (u, vv)

    mesh = bpy.data.meshes.new("OM84_Shell_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("CHASSIS_SHELL", mesh)
    obj.data.materials.append(mats["shell"])
    obj.data.materials.append(mats["faceplate"])
    link_object(obj, col)
    return obj


def create_speaker_grille_and_cone(shell_obj, contour_mm, mats, col):
    """
    Build the 100% factory-authentic Suzuki OM-84 two-stage molded speaker grille:
      1. Carve ONLY the circular 70 mm speaker chamber strictly below z = top_z - 2.20 mm so ALL
         area OUTSIDE the speaker circle stays solid molded ABS plastic.
      2. Cut ALL 27 shallow drafted outer decorative grooves (2.15 mm top -> 1.85 mm floor at
         z = top_z - 1.15 mm) adapting smoothly to the exact sloped/curved inner perimeter (9.5 mm)
         all the way to short slot #27 at the right nose curve.
      3. Cut NARROW through-slits (1.18 mm wide) centered in the groove floor ONLY inside the 70 mm
         speaker circle AND segmented by 3 monolithic horizontal ABS bridges (67.2, 84.5, 101.8 mm)
         at the groove-floor plane — forming authentic plastic shoulders + 4 neat slit bands!
      4. Place translucent off-white acoustic fleece (MAT_SPEAKER_CLOTH) + real 3D cone underneath.
    """
    sg = spec.SPEAKER_GRILLE
    inner_border = spec.offset_contour_inward(contour_mm, sg["inset_from_shell_mm"])
    top_z = spec.SHELL_TOP_Z_MM
    ceiling_t = sg["ceiling_mm"]        # 2.20 mm solid ABS ceiling over circular speaker chamber
    groove_d = sg["groove_depth_mm"]    # 1.15 mm shallow outer flute depth
    sx, sy = spec.SPEAKER_CENTER_MM
    r_open = spec.SPEAKER_DIAMETER_MM * 0.5 + 0.6  # 35.6 mm circular chamber radius

    # 1. Cut ONLY the circular 70 mm speaker chamber strictly BELOW z = top_z - ceiling_t
    bm = bmesh.new()
    segs_c = 64
    z_lo = top_z - 22.0
    z_hi = top_z - ceiling_t
    c_pts = [(sx + r_open * math.cos(2.0 * math.pi * k / segs_c),
              sy + r_open * math.sin(2.0 * math.pi * k / segs_c)) for k in range(segs_c)]
    v_lo = [bm.verts.new(spec.mm_to_blender(x, y, z_lo)) for x, y in c_pts]
    v_hi = [bm.verts.new(spec.mm_to_blender(x, y, z_hi)) for x, y in c_pts]
    for i in range(segs_c):
        j = (i + 1) % segs_c
        bm.faces.new((v_lo[i], v_lo[j], v_hi[j], v_hi[i]))
    bm.faces.new(list(reversed(v_lo)))
    bm.faces.new(v_hi)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    cut_mesh = bpy.data.meshes.new("Speaker_Chamber_Cutter_Mesh")
    bm.to_mesh(cut_mesh)
    bm.free()
    cutter = bpy.data.objects.new("TMP_Speaker_Chamber_Cutter", cut_mesh)
    link_object(cutter, col)

    mod = shell_obj.modifiers.new(name="CutSpeakerChamber", type='BOOLEAN')
    mod.operation = 'DIFFERENCE'
    mod.solver = 'EXACT'
    mod.object = cutter
    bpy.context.view_layer.objects.active = shell_obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cutter, do_unlink=True)
    if len(shell_obj.data.polygons) < 50:
        raise RuntimeError("CutSpeakerChamber Boolean destroyed CHASSIS_SHELL!")

    # 2. Cut ALL 27 shallow drafted outer flutes (idx = 0..26) with uniform groove & rib widths!
    # Slots 0..25 have vertical sides; slot 26 (#27) naturally forms the authentic curved crescent
    # ('D' shape) with uniform 2.15 mm center width & uniform 0.15 mm draft along the curved tip arc.
    pitch = sg["pitch_mm"]
    hw_top = sg["groove_top_w_mm"] * 0.5
    hw_bot = sg["groove_bot_w_mm"] * 0.5
    z_ext = top_z + 0.60
    z_bot = top_z - groove_d
    ext_scale = (groove_d + 0.60) / groove_d
    hw_ext = hw_bot + (hw_top - hw_bot) * ext_scale
    y_draft = 0.15  # subtle injection-mold draft around entire perimeter
    inner_border_bot = spec.offset_contour_inward(contour_mm, sg["inset_from_shell_mm"] + y_draft)
    x_max_top = max(p[0] for p in inner_border)
    num_slots = sg["num_slots"]
    bm_grooves = bmesh.new()

    def _sample_crescent_arc(border_pts, x_cut, n_samples=15):
        """Return n_samples ordered points from top-left (x_cut, y_top) around right arc to (x_cut, y_bot)."""
        yb = spec.contour_y_bounds_at_x(border_pts, x_cut)
        if not yb or (yb[1] - yb[0]) < 4.0:
            return None
        # Collect right-side arc points (x >= x_cut) sorted by angle around (x_cut, y_mid)
        ym = 0.5 * (yb[0] + yb[1])
        arc = [(x_cut, float(yb[0]))]
        right_pts = [(float(p[0]), float(p[1])) for p in border_pts if p[0] > x_cut + 0.02]
        # Sort top-to-bottom around right arc: atan2(y - ym, x - x_cut) goes from -pi/2 (top) to +pi/2 (bottom)
        right_pts.sort(key=lambda pt: math.atan2(pt[1] - ym, pt[0] - x_cut))
        arc.extend(right_pts)
        arc.append((x_cut, float(yb[1])))
        # Resample uniformly by arc length so top & bottom rings have exact 1-to-1 vertex correspondence
        dists = [0.0]
        for i in range(1, len(arc)):
            dists.append(dists[-1] + math.hypot(arc[i][0] - arc[i - 1][0], arc[i][1] - arc[i - 1][1]))
        total_len = dists[-1]
        if total_len < 4.0:
            return None
        out = []
        for s_i in range(n_samples):
            target_d = total_len * (s_i / (n_samples - 1))
            for seg_i in range(len(dists) - 1):
                if dists[seg_i] <= target_d <= dists[seg_i + 1] + 1e-9:
                    seg_l = max(1e-9, dists[seg_i + 1] - dists[seg_i])
                    u = (target_d - dists[seg_i]) / seg_l
                    px = arc[seg_i][0] + u * (arc[seg_i + 1][0] - arc[seg_i][0])
                    py = arc[seg_i][1] + u * (arc[seg_i + 1][1] - arc[seg_i][1])
                    out.append((px, py))
                    break
        return out

    for idx in range(num_slots):
        x_cur = sg["x0"] + idx * pitch
        if x_cur + hw_top >= x_max_top - 0.15:
            # Curved right-tip crescent slot (#27): straight left wall + curved inner_border right arc
            pts_top = _sample_crescent_arc(inner_border, x_cur - hw_top, n_samples=15)
            pts_bot = _sample_crescent_arc(inner_border_bot, x_cur - hw_bot, n_samples=15)
            if not pts_top or not pts_bot:
                continue
            pts_ext = [
                (pb[0] + (pt[0] - pb[0]) * ext_scale, pb[1] + (pt[1] - pb[1]) * ext_scale)
                for pt, pb in zip(pts_top, pts_bot)
            ]
        else:
            xs_top = np.linspace(x_cur - hw_top, x_cur + hw_top, 5)
            xs_bot = np.linspace(x_cur - hw_bot, x_cur + hw_bot, 5)
            xs_ext = np.linspace(x_cur - hw_ext, x_cur + hw_ext, 5)
            t_bot, b_bot = [], []
            t_ext, b_ext = [], []
            valid = True
            for k in range(5):
                yk = spec.contour_y_bounds_at_x(inner_border, float(xs_top[k]))
                if not yk or (yk[1] - yk[0]) < 6.0:
                    valid = False
                    break
                yt, yb = float(yk[0]), float(yk[1])
                yt_b, yb_b = yt + y_draft, yb - y_draft
                yt_e = yt_b + (yt - yt_b) * ext_scale
                yb_e = yb_b + (yb - yb_b) * ext_scale
                t_bot.append((float(xs_bot[k]), yt_b))
                b_bot.append((float(xs_bot[k]), yb_b))
                t_ext.append((float(xs_ext[k]), yt_e))
                b_ext.append((float(xs_ext[k]), yb_e))
            if not valid:
                continue
            pts_bot = t_bot + list(reversed(b_bot))
            pts_ext = t_ext + list(reversed(b_ext))

        sv_lo = [bm_grooves.verts.new(spec.mm_to_blender(px, py, z_bot)) for px, py in pts_bot]
        sv_hi = [bm_grooves.verts.new(spec.mm_to_blender(px, py, z_ext)) for px, py in pts_ext]
        sn = len(pts_bot)
        for i in range(sn):
            j = (i + 1) % sn
            bm_grooves.faces.new((sv_lo[i], sv_lo[j], sv_hi[j], sv_hi[i]))
        bm_grooves.faces.new(list(reversed(sv_lo)))
        bm_grooves.faces.new(sv_hi)

    bmesh.ops.recalc_face_normals(bm_grooves, faces=bm_grooves.faces)
    grooves_mesh = bpy.data.meshes.new("Speaker_Grooves_Cutter_Mesh")
    bm_grooves.to_mesh(grooves_mesh)
    bm_grooves.free()
    grooves_cutter = bpy.data.objects.new("TMP_Speaker_Grooves_Cutter", grooves_mesh)
    link_object(grooves_cutter, col)

    mod_g = shell_obj.modifiers.new(name="CutOuterGrooves", type='BOOLEAN')
    mod_g.operation = 'DIFFERENCE'
    mod_g.solver = 'EXACT'
    mod_g.use_self = True
    mod_g.object = grooves_cutter
    bpy.context.view_layer.objects.active = shell_obj
    bpy.ops.object.modifier_apply(modifier=mod_g.name)
    bpy.data.objects.remove(grooves_cutter, do_unlink=True)
    if len(shell_obj.data.polygons) < 50:
        raise RuntimeError("CutOuterGrooves Boolean destroyed CHASSIS_SHELL!")

    # 3. Cut NARROW inner through-slits (1.18 mm) ONLY inside the 70 mm speaker circle & OUTSIDE
    # the 3 horizontal bridge bands (leaves 3 monolithic horizontal ABS bridges + 0.34 mm shoulders!)
    slit_hw = sg["slit_w_mm"] * 0.5
    r_slit = spec.SPEAKER_DIAMETER_MM * 0.5 - 0.3  # 34.7 mm (stays cleanly inside r_open = 35.6 mm)
    rib_half = sg["cross_rib_w_mm"] * 0.5
    rib_ys = sorted(sg["cross_ribs_y_mm"])
    # 4 open vertical slit bands separated by the 3 horizontal bridges
    bands = [(-1e6, rib_ys[0] - rib_half)]
    for bi in range(len(rib_ys) - 1):
        bands.append((rib_ys[bi] + rib_half, rib_ys[bi + 1] - rib_half))
    bands.append((rib_ys[-1] + rib_half, 1e6))

    slit_z_lo = top_z - ceiling_t - 0.50
    slit_z_hi = top_z - groove_d + 0.35  # safely inside groove air, 0.80 mm below top faceplate!
    bm_slits = bmesh.new()

    for idx in range(num_slots):
        x_cur = sg["x0"] + idx * pitch
        dx = abs(x_cur - sx)
        if dx >= r_slit - 0.5:
            continue
        chord_half = math.sqrt(max(0.0, r_slit * r_slit - dx * dx))
        yc0, yc1 = sy - chord_half, sy + chord_half
        # Clamp strictly inside groove interior so slits never breach outer groove ends
        yk = spec.contour_y_bounds_at_x(inner_border, float(x_cur))
        if not yk:
            continue
        yc0 = max(yc0, float(yk[0]) + 0.8)
        yc1 = min(yc1, float(yk[1]) - 0.8)
        for by0, by1 in bands:
            sy0 = max(yc0, by0)
            sy1 = min(yc1, by1)
            if (sy1 - sy0) < 2.2:
                continue
            rect = [
                (x_cur - slit_hw, sy0),
                (x_cur + slit_hw, sy0),
                (x_cur + slit_hw, sy1),
                (x_cur - slit_hw, sy1),
            ]
            sv_lo = [bm_slits.verts.new(spec.mm_to_blender(px, py, slit_z_lo)) for px, py in rect]
            sv_hi = [bm_slits.verts.new(spec.mm_to_blender(px, py, slit_z_hi)) for px, py in rect]
            for i in range(4):
                j = (i + 1) % 4
                bm_slits.faces.new((sv_lo[i], sv_lo[j], sv_hi[j], sv_hi[i]))
            bm_slits.faces.new(list(reversed(sv_lo)))
            bm_slits.faces.new(sv_hi)

    bmesh.ops.recalc_face_normals(bm_slits, faces=bm_slits.faces)
    slits_mesh = bpy.data.meshes.new("Speaker_Slits_Cutter_Mesh")
    bm_slits.to_mesh(slits_mesh)
    bm_slits.free()
    slits_cutter = bpy.data.objects.new("TMP_Speaker_Slits_Cutter", slits_mesh)
    link_object(slits_cutter, col)

    mod_sl = shell_obj.modifiers.new(name="CutInnerSlits", type='BOOLEAN')
    mod_sl.operation = 'DIFFERENCE'
    mod_sl.solver = 'EXACT'
    mod_sl.use_self = True
    mod_sl.object = slits_cutter
    bpy.context.view_layer.objects.active = shell_obj
    bpy.ops.object.modifier_apply(modifier=mod_sl.name)
    bpy.data.objects.remove(slits_cutter, do_unlink=True)
    if len(shell_obj.data.polygons) < 50:
        raise RuntimeError("CutInnerSlits Boolean destroyed CHASSIS_SHELL!")

    # Interior groove walls, groove floors, slit walls & monolithic bridges use plain ABS (no stretched silkscreen!)
    for poly in shell_obj.data.polygons:
        cx_mm = poly.center.x * 1000.0 + spec.SHELL_WIDTH_MM * 0.5
        cz_mm = poly.center.z * 1000.0
        if cx_mm > 332.0 and cz_mm < top_z - 0.04:
            poly.material_index = 0

    # 3b. Translucent off-white non-woven acoustic fleece directly behind the circular speaker slits
    bm_cl = bmesh.new()
    cl_verts = [bm_cl.verts.new(spec.mm_to_blender(x, y, top_z - ceiling_t - 0.35)) for x, y in c_pts]
    bm_cl.faces.new(cl_verts)
    bmesh.ops.recalc_face_normals(bm_cl, faces=bm_cl.faces)
    cl_mesh = bpy.data.meshes.new("Speaker_Cloth_Mesh")
    bm_cl.to_mesh(cl_mesh)
    bm_cl.free()
    cl_obj = bpy.data.objects.new("SPEAKER_ACOUSTIC_CLOTH", cl_mesh)
    cl_obj.data.materials.append(mats["speaker_cloth"])
    link_object(cl_obj, col)

    # Dark acoustic backing floor inside the circular speaker chamber
    bm_fl = bmesh.new()
    fv = [bm_fl.verts.new(spec.mm_to_blender(x, y, top_z - 20.5)) for x, y in c_pts]
    bm_fl.faces.new(fv)
    bmesh.ops.recalc_face_normals(bm_fl, faces=bm_fl.faces)
    fl_mesh = bpy.data.meshes.new("Speaker_Chamber_Floor")
    bm_fl.to_mesh(fl_mesh)
    bm_fl.free()
    fl_obj = bpy.data.objects.new("SPEAKER_CHAMBER", fl_mesh)
    fl_obj.data.materials.append(mats["speaker_backing"])
    link_object(fl_obj, col)

    # 3. Build real 3D speaker cone + dust cap + steel mounting ring dynamically from SPEAKER_DIAMETER_MM
    sx, sy = spec.SPEAKER_CENTER_MM
    r_outer = spec.SPEAKER_DIAMETER_MM * 0.5  # e.g. 35.0 mm for 70 mm speaker
    bx, by, bz = spec.mm_to_blender(sx, sy, top_z - 5.5)

    # Ribbed paper cone (parametric depth below faceplate)
    bm_c = bmesh.new()
    segs = 64
    cone_rings = [
        (r_outer * 0.99, top_z - 5.4),
        (r_outer * 0.91, top_z - 6.0),
        (r_outer * 0.85, top_z - 5.5),  # corrugated surround roll
        (r_outer * 0.78, top_z - 6.6),
        (r_outer * 0.56, top_z - 11.2),
        (r_outer * 0.27, top_z - 16.0),
    ]
    c_verts = []
    for rad_mm, z_mm in cone_rings:
        rv = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            vx = bx + (rad_mm * 0.001) * math.cos(a)
            vy = by + (rad_mm * 0.001) * math.sin(a)
            vz = z_mm * 0.001
            rv.append(bm_c.verts.new((vx, vy, vz)))
        c_verts.append(rv)
    for r in range(len(c_verts) - 1):
        for s in range(segs):
            sn = (s + 1) % segs
            bm_c.faces.new((c_verts[r][s], c_verts[r][sn], c_verts[r + 1][sn], c_verts[r + 1][s]))
    bmesh.ops.recalc_face_normals(bm_c, faces=bm_c.faces)
    cone_mesh = bpy.data.meshes.new("Speaker_Cone_Mesh")
    bm_c.to_mesh(cone_mesh)
    bm_c.free()
    cone_obj = bpy.data.objects.new("SPEAKER_CONE", cone_mesh)
    cone_obj.data.materials.append(mats["speaker_cone"])
    set_smooth(cone_obj)
    link_object(cone_obj, col)

    # Convex dust cap (scaled proportionally: ~19.2 mm dia for 70 mm speaker)
    cap_radius_m = (r_outer * 0.275) * 0.001
    bm_cap = bmesh.new()
    bmesh.ops.create_uvsphere(bm_cap, u_segments=32, v_segments=16, radius=cap_radius_m)
    bmesh.ops.transform(bm_cap, matrix=Matrix.Translation((bx, by, (top_z - 16.0) * 0.001)) @ Matrix.Diagonal((1.0, 1.0, 0.35, 1.0)), verts=bm_cap.verts)
    cap_mesh = bpy.data.meshes.new("Speaker_Cap_Mesh")
    bm_cap.to_mesh(cap_mesh)
    bm_cap.free()
    cap_obj = bpy.data.objects.new("SPEAKER_DUST_CAP", cap_mesh)
    cap_obj.data.materials.append(mats["speaker_cap"])
    set_smooth(cap_obj)
    link_object(cap_obj, col)

    # Stamped steel rim flange visible softly at perimeter
    bm_fr = bmesh.new()
    bmesh.ops.create_cone(
        bm_fr, cap_ends=False, segments=48,
        radius1=(r_outer + 1.0) * 0.001,
        radius2=(r_outer - 0.8) * 0.001,
        depth=0.003,
    )
    bmesh.ops.transform(bm_fr, matrix=Matrix.Translation((bx, by, (top_z - 4.8) * 0.001)), verts=bm_fr.verts)
    fr_mesh = bpy.data.meshes.new("Speaker_Frame_Mesh")
    bm_fr.to_mesh(fr_mesh)
    bm_fr.free()
    fr_obj = bpy.data.objects.new("SPEAKER_FRAME", fr_mesh)
    fr_obj.data.materials.append(mats["speaker_frame"])
    set_smooth(fr_obj)
    link_object(fr_obj, col)


def _rounded_rect_pts_mm(x0, y0, x1, y1, radius_mm, corner_segs=8):
    """Return clockwise 2D rounded-rectangle perimeter points in panel mm space (Y-down)."""
    r = min(radius_mm, (x1 - x0) * 0.45, (y1 - y0) * 0.45)
    corners = [
        (x1 - r, y0 + r, -math.pi * 0.5, 0.0),          # top-right
        (x1 - r, y1 - r, 0.0, math.pi * 0.5),           # bottom-right
        (x0 + r, y1 - r, math.pi * 0.5, math.pi),       # bottom-left
        (x0 + r, y0 + r, math.pi, math.pi * 1.5),       # top-left
    ]
    pts = []
    for cx, cy, a0, a1 in corners:
        for i in range(corner_segs + 1):
            a = a0 + (a1 - a0) * (i / corner_segs)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def create_recess_wells_and_trough(shell_obj, mats, col):
    """
    Cut the real physical 3D shared recessed trough for the 6 RHYTHM buttons into CHASSIS_SHELL,
    build its smooth beveled molded ABS basin (RHYTHM_TROUGH_RECESS), and place all 48 dark
    mechanical button slots (with the 6 rhythm slots seated cleanly inside the sunken floor).
    """
    tr = spec.RHYTHM_TROUGH
    x0, x1 = tr["x0"], tr["x1"]
    y0, y1 = tr["y0"], tr["y1"]
    depth = tr.get("depth_mm", 1.8)
    rad = tr.get("radius_mm", 2.2)

    top_z = spec.SHELL_TOP_Z_MM
    top_z_m = top_z * 0.001
    trough_floor_z = top_z - depth
    trough_floor_m = trough_floor_z * 0.001

    # 1. Boolean Difference cutout in CHASSIS_SHELL so the shared rhythm basin is genuinely sunken!
    cut_pts = _rounded_rect_pts_mm(x0, y0, x1, y1, rad, corner_segs=8)
    bm_cut = bmesh.new()
    v_lo = [bm_cut.verts.new(spec.mm_to_blender(x, y, top_z - depth - 0.8)) for x, y in cut_pts]
    v_hi = [bm_cut.verts.new(spec.mm_to_blender(x, y, top_z + 3.0)) for x, y in cut_pts]
    n_c = len(cut_pts)
    for i in range(n_c):
        j = (i + 1) % n_c
        bm_cut.faces.new((v_lo[i], v_lo[j], v_hi[j], v_hi[i]))
    bm_cut.faces.new(list(reversed(v_lo)))
    bm_cut.faces.new(v_hi)
    bmesh.ops.recalc_face_normals(bm_cut, faces=bm_cut.faces)
    cut_mesh = bpy.data.meshes.new("Rhythm_Trough_Cutter_Mesh")
    bm_cut.to_mesh(cut_mesh)
    bm_cut.free()
    cutter = bpy.data.objects.new("TMP_Rhythm_Trough_Cutter", cut_mesh)
    link_object(cutter, col)

    mod = shell_obj.modifiers.new(name="CutRhythmTrough", type='BOOLEAN')
    mod.operation = 'DIFFERENCE'
    mod.solver = 'EXACT'
    mod.object = cutter
    bpy.context.view_layer.objects.active = shell_obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cutter, do_unlink=True)

    # 2. Smooth beveled molded ABS inner basin (angled concave walls + flat sunken floor)
    bm_t = bmesh.new()
    trough_profile = [
        (top_z + 0.02, 0.00),
        (top_z - 0.22, 0.25),
        (top_z - depth + 0.25, 1.00),
        (trough_floor_z, 1.30),
    ]
    rings = []
    for z_mm, ins_mm in trough_profile:
        r_pts = _rounded_rect_pts_mm(
            x0 + ins_mm, y0 + ins_mm, x1 - ins_mm, y1 - ins_mm,
            max(0.8, rad - ins_mm * 0.65), corner_segs=8
        )
        rings.append([bm_t.verts.new(spec.mm_to_blender(x, y, z_mm)) for x, y in r_pts])

    n_r = len(rings[0])
    for ri in range(len(rings) - 1):
        for i in range(n_r):
            j = (i + 1) % n_r
            f = bm_t.faces.new((rings[ri][i], rings[ri][j], rings[ri + 1][j], rings[ri + 1][i]))
            f.smooth = True
    f_floor = bm_t.faces.new(rings[-1])
    f_floor.smooth = False

    bmesh.ops.recalc_face_normals(bm_t, faces=bm_t.faces)
    t_mesh = bpy.data.meshes.new("Rhythm_Trough_Mesh")
    bm_t.to_mesh(t_mesh)
    bm_t.free()
    t_obj = bpy.data.objects.new("RHYTHM_TROUGH_RECESS", t_mesh)
    t_obj.data.materials.append(mats["shell"])
    set_smooth(t_obj, flat_top=True)
    link_object(t_obj, col)

    # 2b. Molded diagonal concave bevel wells for individual left buttons (POWER, AUTOBASS, MEM_*, ENTER)
    # + circular beveled recesses for all 6 knobs (gives authentic real OM-84 recessed seating!)
    bm_bevel_cut = bmesh.new()
    bm_bevel_rims = bmesh.new()

    def add_bevel_well_rect(cx, cy, w_in, h_in, lip_mm, depth_mm, rad_in, segs=6):
        # Outer cutout in shell
        ox0, ox1 = cx - w_in * 0.5 - lip_mm, cx + w_in * 0.5 + lip_mm
        oy0, oy1 = cy - h_in * 0.5 - lip_mm, cy + h_in * 0.5 + lip_mm
        ix0, ix1 = cx - w_in * 0.5, cx + w_in * 0.5
        iy0, iy1 = cy - h_in * 0.5, cy + h_in * 0.5
        outer_pts = _rounded_rect_pts_mm(ox0, oy0, ox1, oy1, rad_in + lip_mm * 0.65, corner_segs=segs)
        # Cutter cylinder in bm_bevel_cut
        cv_lo = [bm_bevel_cut.verts.new(spec.mm_to_blender(px, py, top_z - depth_mm - 0.8)) for px, py in outer_pts]
        cv_hi = [bm_bevel_cut.verts.new(spec.mm_to_blender(px, py, top_z + 2.5)) for px, py in outer_pts]
        cn = len(outer_pts)
        for i in range(cn):
            j = (i + 1) % cn
            bm_bevel_cut.faces.new((cv_lo[i], cv_lo[j], cv_hi[j], cv_hi[i]))
        bm_bevel_cut.faces.new(list(reversed(cv_lo)))
        bm_bevel_cut.faces.new(cv_hi)
        # Smooth slanted ABS basin walls in bm_bevel_rims
        prof = [
            (top_z + 0.015, 0.00),
            (top_z - depth_mm * 0.25, lip_mm * 0.28),
            (top_z - depth_mm * 0.82, lip_mm * 0.86),
            (top_z - depth_mm, lip_mm),
        ]
        wrings = []
        for z_m, ins in prof:
            rpts = _rounded_rect_pts_mm(
                ox0 + ins, oy0 + ins, ox1 - ins, oy1 - ins,
                max(0.35, rad_in + (lip_mm - ins) * 0.65), corner_segs=segs
            )
            wrings.append([bm_bevel_rims.verts.new(spec.mm_to_blender(px, py, z_m)) for px, py in rpts])
        nr = len(wrings[0])
        for ri in range(len(wrings) - 1):
            for i in range(nr):
                j = (i + 1) % nr
                f = bm_bevel_rims.faces.new((wrings[ri][i], wrings[ri][j], wrings[ri + 1][j], wrings[ri + 1][i]))
                f.smooth = True

    def add_bevel_well_circle(cx, cy, r_in, lip_mm, depth_mm, segs=36):
        r_out = r_in + lip_mm
        c_out = [(cx + r_out * math.cos(2.0 * math.pi * k / segs),
                  cy + r_out * math.sin(2.0 * math.pi * k / segs)) for k in range(segs)]
        cv_lo = [bm_bevel_cut.verts.new(spec.mm_to_blender(px, py, top_z - depth_mm - 0.8)) for px, py in c_out]
        cv_hi = [bm_bevel_cut.verts.new(spec.mm_to_blender(px, py, top_z + 2.5)) for px, py in c_out]
        for i in range(segs):
            j = (i + 1) % segs
            bm_bevel_cut.faces.new((cv_lo[i], cv_lo[j], cv_hi[j], cv_hi[i]))
        bm_bevel_cut.faces.new(list(reversed(cv_lo)))
        bm_bevel_cut.faces.new(cv_hi)
        prof = [
            (top_z + 0.015, r_out),
            (top_z - depth_mm * 0.30, r_out - lip_mm * 0.30),
            (top_z - depth_mm, r_in),
        ]
        wrings = []
        for z_m, rad_c in prof:
            wrings.append([
                bm_bevel_rims.verts.new(spec.mm_to_blender(
                    cx + rad_c * math.cos(2.0 * math.pi * k / segs),
                    cy + rad_c * math.sin(2.0 * math.pi * k / segs),
                    z_m,
                )) for k in range(segs)
            ])
        for ri in range(len(wrings) - 1):
            for i in range(segs):
                j = (i + 1) % segs
                f = bm_bevel_rims.faces.new((wrings[ri][i], wrings[ri][j], wrings[ri + 1][j], wrings[ri + 1][i]))
                f.smooth = True

    # Individual left buttons with visible diagonal molded bevel wells (Images 4, 5, 6, 7)
    # Clearances calibrated so adjacent buttons (MEM_POWER @ 51.1 vs MEM_REC @ 62.6 -> 2.7 mm gap) NEVER overlap!
    for b in spec.LEFT_BUTTONS:
        if not b.get("bevel_well"):
            continue
        pad = b.get("well_pad", 0.42)
        w_in = b["w"] + pad * 2.0
        h_in = b["h"] + pad * 2.0
        if b["shape"] == "pill":
            add_bevel_well_rect(b["x"], b["y"], w_in, h_in, lip_mm=1.35, depth_mm=1.00, rad_in=h_in * 0.48, segs=8)
        else:
            add_bevel_well_rect(b["x"], b["y"], w_in, h_in, lip_mm=0.78, depth_mm=0.88, rad_in=0.55, segs=5)

    # 6 knobs with subtle circular beveled seating recesses (0.88 mm per side < 1.05 mm half-gap -> ZERO overlap!)
    for k in spec.KNOBS:
        r_in = k["outer_dia"] * 0.5 + 0.45
        add_bevel_well_circle(k["x"], k["y"], r_in, lip_mm=0.42, depth_mm=0.60, segs=36)

    bmesh.ops.recalc_face_normals(bm_bevel_cut, faces=bm_bevel_cut.faces)
    bc_mesh = bpy.data.meshes.new("Bevel_Wells_Cutter_Mesh")
    bm_bevel_cut.to_mesh(bc_mesh)
    bm_bevel_cut.free()
    bc_obj = bpy.data.objects.new("TMP_Bevel_Wells_Cutter", bc_mesh)
    link_object(bc_obj, col)
    mod_bw = shell_obj.modifiers.new(name="CutBevelWells", type='BOOLEAN')
    mod_bw.operation = 'DIFFERENCE'
    mod_bw.solver = 'EXACT'
    mod_bw.use_self = True
    mod_bw.object = bc_obj
    bpy.context.view_layer.objects.active = shell_obj
    bpy.ops.object.modifier_apply(modifier=mod_bw.name)
    bpy.data.objects.remove(bc_obj, do_unlink=True)
    if len(shell_obj.data.polygons) < 50:
        raise RuntimeError(f"CutBevelWells Boolean failed: CHASSIS_SHELL has only {len(shell_obj.data.polygons)} polygons!")

    bmesh.ops.recalc_face_normals(bm_bevel_rims, faces=bm_bevel_rims.faces)
    br_mesh = bpy.data.meshes.new("Bevel_Wells_Rims_Mesh")
    bm_bevel_rims.to_mesh(br_mesh)
    bm_bevel_rims.free()
    br_obj = bpy.data.objects.new("BUTTON_BEVEL_WELLS", br_mesh)
    br_obj.data.materials.append(mats["shell"])
    set_smooth(br_obj, flat_top=False)
    link_object(br_obj, col)

    # 3. Dark mechanical button slots underneath ALL 48 buttons + 6 knob recesses
    bm_slots = bmesh.new()
    all_btns = spec.build_chord_buttons() + spec.LEFT_BUTTONS
    for b in all_btns:
        pad = b.get("well_pad", 0.46)
        sw = (b["w"] + pad * 2.0) * 0.001
        sh = (b["h"] + pad * 2.0) * 0.001
        in_trough = (b.get("trough") == "rhythm")
        in_bevel = bool(b.get("bevel_well"))
        if in_trough:
            slot_z_m = trough_floor_m
        elif in_bevel:
            slot_z_m = (top_z - (1.00 if b["shape"] == "pill" else 0.88)) * 0.001
        else:
            slot_z_m = top_z_m
        bx, by, _ = spec.mm_to_blender(b["x"], b["y"], top_z)

        if b["shape"] == "pill":
            r = sh * 0.5
            straight = max(0.0005, sw - sh)
            pts = []
            for i in range(17):
                a = -math.pi * 0.5 + math.pi * (i / 16.0)
                pts.append((bx + straight * 0.5 + r * math.cos(a), by + r * math.sin(a)))
            for i in range(17):
                a = math.pi * 0.5 + math.pi * (i / 16.0)
                pts.append((bx - straight * 0.5 + r * math.cos(a), by + r * math.sin(a)))
            vs_top = [bm_slots.verts.new((px, py, slot_z_m + 0.00004)) for px, py in pts]
            bm_slots.faces.new(vs_top)
        else:
            ret = bmesh.ops.create_cube(bm_slots, size=1.0)
            bmesh.ops.transform(
                bm_slots,
                matrix=Matrix.Translation((bx, by, slot_z_m + 0.00004)) @ Matrix.Diagonal((sw, sh, 0.00018, 1.0)),
                verts=ret["verts"],
            )

    # Dark circular recessed floors inside the 6 knob holes (gives authentic shadow gap around knob skirt!)
    for k in spec.KNOBS:
        kx, ky, kz = spec.mm_to_blender(k["x"], k["y"], top_z - 0.59)
        kr = (k["outer_dia"] * 0.5 + 0.46) * 0.001
        vs_k = [bm_slots.verts.new((kx + kr * math.cos(2.0 * math.pi * i / 36),
                                    ky + kr * math.sin(2.0 * math.pi * i / 36), kz)) for i in range(36)]
        bm_slots.faces.new(vs_k)

    bmesh.ops.recalc_face_normals(bm_slots, faces=bm_slots.faces)
    sl_mesh = bpy.data.meshes.new("Button_Slots_Mesh")
    bm_slots.to_mesh(sl_mesh)
    bm_slots.free()
    sl_obj = bpy.data.objects.new("BUTTON_WELL_SLOTS", sl_mesh)
    sl_obj.data.materials.append(mats["cavity"])
    link_object(sl_obj, col)


def _add_tactile_symbol(bm, symbol, top_z_m):
    """Add crisp 0.34 mm molded raised tactile symbols on chord keycaps so directional light catches them clearly!"""
    h = 0.00034
    z0 = top_z_m
    z1 = top_z_m + h

    def add_box(cx, cy, w, l, rot_deg=0.0, z_lift=0.0):
        ret = bmesh.ops.create_cube(bm, size=1.0)
        # Clean molded taper catches crisp highlight on lit face + clear shadow on opposite face
        tx = 0.94 if w >= l else 0.78
        ty = 0.94 if l > w else 0.78
        for v in ret["verts"]:
            if v.co.z > 0:
                v.co.x *= tx
                v.co.y *= ty
        m = (
            Matrix.Translation((cx, cy, (z0 + z1) * 0.5 + z_lift))
            @ Matrix.Rotation(math.radians(rot_deg), 4, 'Z')
            @ Matrix.Diagonal((w * 1.12, l * 1.12, h, 1.0))
        )
        bmesh.ops.transform(bm, matrix=m, verts=ret["verts"])

    def add_ring(r_out, r_in, segs=24):
        dr = (r_out - r_in) * 0.14
        v_bo, v_to, v_bi, v_ti = [], [], [], []
        for i in range(segs):
            a = 2.0 * math.pi * i / segs
            ca, sa = math.cos(a), math.sin(a)
            v_bo.append(bm.verts.new((r_out * ca, r_out * sa, z0)))
            v_to.append(bm.verts.new(((r_out - dr) * ca, (r_out - dr) * sa, z1)))
            v_bi.append(bm.verts.new((r_in * ca, r_in * sa, z0)))
            v_ti.append(bm.verts.new(((r_in + dr) * ca, (r_in + dr) * sa, z1)))
        for i in range(segs):
            j = (i + 1) % segs
            bm.faces.new((v_bo[i], v_bo[j], v_to[j], v_to[i]))
            bm.faces.new((v_ti[i], v_ti[j], v_bi[j], v_bi[i]))
            bm.faces.new((v_to[i], v_to[j], v_ti[j], v_ti[i]))

    if symbol == "arrow_down" or symbol == "arrow_up":
        sgn = 1.0 if symbol == "arrow_up" else -1.0
        add_box(0.0, -0.0005 * sgn, 0.00085, 0.0038, z_lift=0.0)
        # Arrowhead chevron (non-coplanar micro-lift prevents corner Z-fighting specks)
        add_box(-0.00085, 0.0012 * sgn, 0.00075, 0.0023, rot_deg=-42.0 * sgn, z_lift=0.000006)
        add_box(0.00085, 0.0012 * sgn, 0.00075, 0.0023, rot_deg=42.0 * sgn, z_lift=0.000012)
    elif symbol == "bullseye":
        add_ring(0.0023, 0.0016, segs=24)
        add_ring(0.0010, 0.00035, segs=18)
    elif symbol == "bracket_c":
        # Open-right square 'C' bracket symbol (A, E, B Minor)
        add_box(-0.0015, 0.0, 0.00075, 0.0038, z_lift=0.0)
        add_box(0.0001, 0.0016, 0.0036, 0.00075, z_lift=0.000006)
        add_box(0.0001, -0.0016, 0.0036, 0.00075, z_lift=0.000006)
    elif symbol == "triangle":
        # Hollow triangle (F, C, G 7th) — tiny non-coplanar lift prevents Cycles corner Z-fighting specks
        r = 0.0024
        pts = [(r * math.cos(math.radians(90 + k * 120)), r * math.sin(math.radians(90 + k * 120))) for k in range(3)]
        for k in range(3):
            p1, p2 = pts[k], pts[(k + 1) % 3]
            cx = (p1[0] + p2[0]) * 0.5
            cy = (p1[1] + p2[1]) * 0.5
            length = math.hypot(p2[0] - p1[0], p2[1] - p1[1])
            ang = math.degrees(math.atan2(p2[1] - p1[1], p2[0] - p1[0]))
            add_box(cx, cy, length + 0.0005, 0.0007, rot_deg=ang, z_lift=k * 0.000006)
    elif symbol == "cross":
        # Bold X cross (A, E, B 7th) — non-coplanar second bar prevents center Z-fighting pinprick
        add_box(0.0, 0.0, 0.00085, 0.0046, rot_deg=45.0, z_lift=0.0)
        add_box(0.0, 0.0, 0.00085, 0.0046, rot_deg=-45.0, z_lift=0.000012)


def create_button_mesh(name, w_mm, h_mm, height_mm, shape="rect", symbol=None):
    """
    Create a tapered, beveled 3D ABS pushbutton mesh with its ORIGIN strictly at the base (z=0)
    so local Z translation (-0.0025 m) produces exact mechanical key travel.
    """
    bm = bmesh.new()
    w = w_mm * 0.001
    l = h_mm * 0.001
    ht = height_mm * 0.001

    if shape == "pill":
        # Stadium/pill shape for BTN_MEM_ENTER (20.8 x 10.4 mm)
        r_bot = l * 0.5
        r_top = r_bot * 0.88
        straight = max(0.001, w - l)
        n_arc = 16

        def pill_ring(rad, z):
            verts = []
            for i in range(n_arc + 1):
                a = -math.pi * 0.5 + math.pi * (i / n_arc)
                verts.append(bm.verts.new((straight * 0.5 + rad * math.cos(a), rad * math.sin(a), z)))
            for i in range(n_arc + 1):
                a = math.pi * 0.5 + math.pi * (i / n_arc)
                verts.append(bm.verts.new((-straight * 0.5 + rad * math.cos(a), rad * math.sin(a), z)))
            return verts

        v0 = pill_ring(r_bot, -0.002)
        v1 = pill_ring(r_bot * 0.96, ht * 0.72)
        v2 = pill_ring(r_top, ht * 0.92)
        v3 = pill_ring(r_top * 0.86, ht)
        rings = [v0, v1, v2, v3]
        n = len(v0)
        for ri in range(len(rings) - 1):
            for i in range(n):
                j = (i + 1) % n
                bm.faces.new((rings[ri][i], rings[ri][j], rings[ri + 1][j], rings[ri + 1][i]))
        bm.faces.new(list(reversed(v0)))
        bm.faces.new(v3)
    else:
        # Authentic Suzuki OM-84 rectangular keycap with SUBTLE corner rounding (0.26 mm bevel, 2 segs, 0.96 taper)
        # matching Image 8 — seated naturally inside its dark slot, never harsh or floating!
        ret = bmesh.ops.create_cube(bm, size=1.0)
        verts = ret["verts"]
        z_bot = -0.0040
        for v in verts:
            if v.co.z > 0:
                v.co.x *= w * 0.96
                v.co.y *= l * 0.96
                v.co.z = ht
            else:
                v.co.x *= w
                v.co.y *= l
                v.co.z = z_bot
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=0.00034, segments=3, affect='EDGES', clamp_overlap=True)
        if symbol:
            _add_tactile_symbol(bm, symbol, ht)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    return mesh


def create_all_buttons(mats, col_chords, col_left):
    """Create all 36 chord buttons + 12 left-panel pushbuttons with exact names & pivots."""
    created = {}
    for b in spec.build_chord_buttons():
        mesh = create_button_mesh(b["name"], b["w"], b["h"], b["height_mm"], shape="rect", symbol=b["symbol"])
        obj = bpy.data.objects.new(b["name"], mesh)
        obj.location = spec.mm_to_blender(b["x"], b["y"], spec.SHELL_TOP_Z_MM)
        obj.data.materials.append(mats[b["color_role"]])
        set_smooth(obj, flat_top=True)
        link_object(obj, col_chords)
        created[b["name"]] = obj

    for b in spec.LEFT_BUTTONS:
        mesh = create_button_mesh(b["name"], b["w"], b["h"], b["height_mm"], shape=b["shape"])
        obj = bpy.data.objects.new(b["name"], mesh)
        obj.location = spec.mm_to_blender(b["x"], b["y"], spec.SHELL_TOP_Z_MM)
        obj.data.materials.append(mats[b["color_role"]])
        set_smooth(obj, flat_top=(b["shape"] == "rect"))
        link_object(obj, col_left)
        created[b["name"]] = obj

    return created


def create_knob_part(name, dia_mm, height_mm, inner_hole_mm, has_indicator, mats, mat_key, indicator_r0_mm=0.8):
    """
    Create a single tapered smooth cylindrical knob (or outer ring of a dual-concentric knob)
    with origin at center base (0, 0, 0) and a crisp inlaid white radial pointer groove.
    """
    bm = bmesh.new()
    r_bot = dia_mm * 0.5 * 0.001
    r_top = r_bot * 0.945
    h = height_mm * 0.001
    segs = 64

    # Crisp straight-edged cylindrical OM-84 knob profile (sharp top rim, tiny 0.14 mm edge break — NOT dome-rounded!)
    r_top = r_bot * 0.985
    profile = [
        (r_bot, -0.0015),
        (r_bot * 0.996, h * 0.08),
        (r_top, h - 0.00014),
        (r_top - 0.00014, h),
    ]
    rings = []
    for rad, z in profile:
        rv = []
        for i in range(segs):
            a = 2.0 * math.pi * i / segs
            rv.append(bm.verts.new((rad * math.cos(a), rad * math.sin(a), z)))
        rings.append(rv)

    for ri in range(len(rings) - 1):
        for i in range(segs):
            j = (i + 1) % segs
            f = bm.faces.new((rings[ri][i], rings[ri][j], rings[ri + 1][j], rings[ri + 1][i]))
            f.material_index = 0
            f.smooth = True

    # Top face (either flat cap or annular ring if inner_hole_mm > 0)
    if inner_hole_mm > 0:
        r_hole = inner_hole_mm * 0.5 * 0.001
        hole_top = [bm.verts.new((r_hole * math.cos(2.0 * math.pi * i / segs),
                                  r_hole * math.sin(2.0 * math.pi * i / segs), h)) for i in range(segs)]
        hole_bot = [bm.verts.new((r_hole * math.cos(2.0 * math.pi * i / segs),
                                  r_hole * math.sin(2.0 * math.pi * i / segs), h * 0.45)) for i in range(segs)]
        for i in range(segs):
            j = (i + 1) % segs
            f1 = bm.faces.new((rings[-1][i], rings[-1][j], hole_top[j], hole_top[i]))
            f1.material_index = 0
            f2 = bm.faces.new((hole_top[i], hole_top[j], hole_bot[j], hole_bot[i]))
            f2.material_index = 2  # dark ring gap!
    else:
        f_top = bm.faces.new(rings[-1])
        f_top.material_index = 0

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mats[mat_key])
    obj.data.materials.append(mats["knob_mark"])
    obj.data.materials.append(mats["cavity"])

    # Separate indicator bar object (*_MARK) so production cap render can hide it cleanly (ZERO ghost groove!)
    mark_obj = None
    if has_indicator:
        bm_m = bmesh.new()
        r0 = indicator_r0_mm * 0.001
        r1 = r_top * 0.97
        bar_w = 0.00105
        bar_len = max(0.0012, r1 - r0)
        ret = bmesh.ops.create_cube(bm_m, size=1.0)
        m = Matrix.Translation((0.0, (r0 + r1) * 0.5, h + 0.00008)) @ Matrix.Diagonal((bar_w, bar_len, 0.00024, 1.0))
        bmesh.ops.transform(bm_m, matrix=m, verts=ret["verts"])
        bmesh.ops.recalc_face_normals(bm_m, faces=bm_m.faces)
        m_mesh = bpy.data.meshes.new(name + "_Mark_Mesh")
        bm_m.to_mesh(m_mesh)
        bm_m.free()
        mark_obj = bpy.data.objects.new(name + "_MARK", m_mesh)
        mark_obj.data.materials.append(mats["knob_mark"])

    return obj, mark_obj


def create_all_knobs(mats, col_knobs):
    """Build all 6 physical knob positions (4 single + 2 dual-concentric = 8 rotatable controls)."""
    created = {}
    for k in spec.KNOBS:
        loc = spec.mm_to_blender(k["x"], k["y"], spec.SHELL_TOP_Z_MM)

        # Subtle concealed base seating ring strictly UNDER the knob skirt (ZERO cartoon black halo!)
        bm_c = bmesh.new()
        bmesh.ops.create_cone(
            bm_c, cap_ends=True, segments=48,
            radius1=(k["outer_dia"] * 0.495) * 0.001,
            radius2=(k["outer_dia"] * 0.490) * 0.001,
            depth=0.00018,
        )
        c_mesh = bpy.data.meshes.new(k["name"] + "_Collar_Mesh")
        bm_c.to_mesh(c_mesh)
        bm_c.free()
        c_obj = bpy.data.objects.new(k["name"] + "_COLLAR", c_mesh)
        c_obj.location = (loc[0], loc[1], loc[2] + 0.00008)
        c_obj.data.materials.append(mats["cavity"])
        link_object(c_obj, col_knobs)

        if k["kind"] == "single":
            obj, mark = create_knob_part(
                k["name"], k["outer_dia"], k["height_mm"], 0.0,
                has_indicator=True, mats=mats, mat_key="knob_outer", indicator_r0_mm=0.6
            )
            obj.location = loc
            obj.rotation_euler = Euler((0.0, 0.0, -math.radians(k["default_angle_deg"])), 'XYZ')
            link_object(obj, col_knobs)
            if mark:
                mark.location = loc
                mark.rotation_euler = obj.rotation_euler.copy()
                link_object(mark, col_knobs)
            created[k["name"]] = obj
        else:
            # Outer ring (e.g. HARP VOL / SOLO VOL)
            outer_obj, outer_mark = create_knob_part(
                k["outer_name"], k["outer_dia"], k["outer_height_mm"], k["inner_dia"] + 0.7,
                has_indicator=True, mats=mats, mat_key="knob_outer",
                indicator_r0_mm=k["inner_dia"] * 0.5 + 0.45
            )
            outer_obj.location = loc
            outer_obj.rotation_euler = Euler((0.0, 0.0, -math.radians(k["default_outer_deg"])), 'XYZ')
            link_object(outer_obj, col_knobs)
            if outer_mark:
                outer_mark.location = loc
                outer_mark.rotation_euler = outer_obj.rotation_euler.copy()
                link_object(outer_mark, col_knobs)
            created[k["outer_name"]] = outer_obj

            # Inner cap (e.g. VOICE 1/2 / CHORD VOL)
            inner_obj, inner_mark = create_knob_part(
                k["inner_name"], k["inner_dia"], k["inner_height_mm"], 0.0,
                has_indicator=True, mats=mats, mat_key="knob_inner", indicator_r0_mm=0.5
            )
            inner_obj.location = loc
            inner_obj.rotation_euler = Euler((0.0, 0.0, -math.radians(k["default_inner_deg"])), 'XYZ')
            link_object(inner_obj, col_knobs)
            if inner_mark:
                inner_mark.location = loc
                inner_mark.rotation_euler = inner_obj.rotation_euler.copy()
                link_object(inner_mark, col_knobs)
            created[k["inner_name"]] = inner_obj

    return created


def create_sonic_strings_and_leds(mats, col_strum, col_leds):
    """Build the brushed metallic SonicStrings touchplate, 78 ribs, 6-bar MUTE pad, and 2 ruby LEDs."""
    sp = spec.STRUMPLATE
    # Brushed silver backing plate (slightly proud +0.25 mm flush metallic insert)
    px = (sp["plate_x0"] + sp["plate_x1"]) * 0.5
    py = (sp["plate_y0"] + sp["plate_y1"]) * 0.5
    pw = sp["plate_x1"] - sp["plate_x0"]
    ph = sp["plate_y1"] - sp["plate_y0"]

    # Clip top and bottom edges of the metallic plate cleanly inside the outer silkscreen border (2.4 mm gap)
    contour = spec.extract_smooth_contour_mm(num_points=240, smooth_sigma=3.2)
    inset = spec.offset_contour_inward(contour, 10.2)
    yb_l = spec.contour_y_bounds_at_x(inset, sp["plate_x0"])
    yb_r = spec.contour_y_bounds_at_x(inset, sp["plate_x1"])

    bm_p = bmesh.new()
    quad_2d = [
        (sp["plate_x0"], yb_l[0]),
        (sp["plate_x1"], yb_r[0]),
        (sp["plate_x1"], yb_r[1]),
        (sp["plate_x0"], yb_l[1]),
    ]
    top_z = spec.SHELL_TOP_Z_MM
    v_lo = [bm_p.verts.new(spec.mm_to_blender(x, y, top_z - 0.15)) for x, y in quad_2d]
    v_hi = [bm_p.verts.new(spec.mm_to_blender(x, y, top_z + 0.22)) for x, y in quad_2d]
    for i in range(4):
        j = (i + 1) % 4
        bm_p.faces.new((v_lo[i], v_lo[j], v_hi[j], v_hi[i]))
    bm_p.faces.new(v_hi)
    bmesh.ops.recalc_face_normals(bm_p, faces=bm_p.faces)
    p_mesh = bpy.data.meshes.new("SonicStrings_Plate_Mesh")
    bm_p.to_mesh(p_mesh)
    bm_p.free()
    p_obj = bpy.data.objects.new("STRUM_PLATE_METAL", p_mesh)
    p_obj.data.materials.append(mats["strum_plate"])
    link_object(p_obj, col_strum)

    # 78 fine horizontal conductive ribs along the touch strip
    bm_r = bmesh.new()
    sx = (sp["strip_x0"] + sp["strip_x1"]) * 0.5
    sw = sp["strip_x1"] - sp["strip_x0"]
    n_ribs = sp["num_ribs"]
    y0, y1 = sp["strip_y0"], sp["strip_y1"]
    step_y = (y1 - y0) / n_ribs
    rib_h = step_y * 0.52

    for i in range(n_ribs):
        ry = y0 + (i + 0.5) * step_y
        bx, by, bz = spec.mm_to_blender(sx, ry, top_z + 0.30)
        ret = bmesh.ops.create_cube(bm_r, size=1.0)
        bmesh.ops.transform(
            bm_r,
            matrix=Matrix.Translation((bx, by, bz)) @ Matrix.Diagonal((sw * 0.001, rib_h * 0.001, 0.00018, 1.0)),
            verts=ret["verts"],
        )

    # 5 authentic octave-landmark dots along the left edge of the metallic SonicStrings plate
    for dy in sp["dots_y"]:
        bx, by, bz = spec.mm_to_blender(sp["dot_x"], dy, top_z + 0.30)
        ret = bmesh.ops.create_cone(
            bm_r, cap_ends=True, segments=20,
            radius1=0.00072, radius2=0.00072, depth=0.00018,
        )
        bmesh.ops.transform(bm_r, matrix=Matrix.Translation((bx, by, bz)), verts=ret["verts"])

    # 6-bar capacitive MUTE contact pad
    mp = sp["mute"]
    mx = (mp["x0"] + mp["x1"]) * 0.5
    mw = mp["x1"] - mp["x0"]
    m_step = (mp["y1"] - mp["y0"]) / mp["bars"]
    for i in range(mp["bars"]):
        my = mp["y0"] + (i + 0.5) * m_step
        bx, by, bz = spec.mm_to_blender(mx, my, top_z + 0.30)
        ret = bmesh.ops.create_cube(bm_r, size=1.0)
        bmesh.ops.transform(
            bm_r,
            matrix=Matrix.Translation((bx, by, bz)) @ Matrix.Diagonal((mw * 0.001, m_step * 0.55 * 0.001, 0.00018, 1.0)),
            verts=ret["verts"],
        )

    bmesh.ops.recalc_face_normals(bm_r, faces=bm_r.faces)
    r_mesh = bpy.data.meshes.new("SonicStrings_Ribs_Mesh")
    bm_r.to_mesh(r_mesh)
    bm_r.free()
    r_obj = bpy.data.objects.new("STRUM_CONDUCTIVE_RIBS", r_mesh)
    r_obj.data.materials.append(mats["strum_rib"])
    link_object(r_obj, col_strum)

    # 2 Physical ruby LED lenses + bezels
    for led in spec.LEDS:
        bx, by, bz = spec.mm_to_blender(led["x"], led["y"], spec.SHELL_TOP_Z_MM)
        r_m = led["dia"] * 0.5 * 0.001

        # Dark recessed collar
        bm_b = bmesh.new()
        bmesh.ops.create_cone(bm_b, cap_ends=True, segments=24, radius1=r_m * 1.25, radius2=r_m * 1.15, depth=0.0003)
        b_mesh = bpy.data.meshes.new(led["name"] + "_Bezel_Mesh")
        bm_b.to_mesh(b_mesh)
        bm_b.free()
        b_obj = bpy.data.objects.new(led["name"] + "_BEZEL", b_mesh)
        b_obj.location = (bx, by, bz + 0.0001)
        b_obj.data.materials.append(mats["cavity"])
        link_object(b_obj, col_leds)

        # Glossy ruby dome lens
        bm_l = bmesh.new()
        bmesh.ops.create_uvsphere(bm_l, u_segments=24, v_segments=12, radius=r_m)
        bmesh.ops.transform(bm_l, matrix=Matrix.Diagonal((1.0, 1.0, 0.45, 1.0)), verts=bm_l.verts)
        l_mesh = bpy.data.meshes.new(led["name"] + "_Mesh")
        bm_l.to_mesh(l_mesh)
        bm_l.free()
        l_obj = bpy.data.objects.new(led["name"], l_mesh)
        l_obj.location = (bx, by, bz + 0.00025)
        l_obj.data.materials.append(mats["led_off"])
        set_smooth(l_obj)
        link_object(l_obj, col_leds)


# ==============================================================================
# STUDIO LIGHTING, SHADOW CATCHER & CAMERAS
# ==============================================================================

def setup_studio_and_cameras(scene, col_studio):
    """Configure Cycles + OIDN denoiser, studio 3-point softbox lighting, Shadow Catcher & cameras."""
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 2
    scene.cycles.transparent_max_bounces = 4
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.015

    # Natural studio AgX color management — calibrated for physical product lighting
    scene.view_settings.view_transform = 'AgX'
    try:
        scene.view_settings.look = 'AgX - Punchy'
    except Exception:
        try:
            scene.view_settings.look = 'AgX - Medium High Contrast'
        except Exception:
            pass
    scene.view_settings.exposure = 0.66

    # Photographic overhead-left studio lighting (~10:30 clock position -> natural light-from-above depth):
    # casts soft sculpted shadows down-right (+X, -Y) onto the faceplate & front walnut desk,
    # shades the front walls of keys/knobs visible at 18 deg, and reads beveled wells 100% concave!
    world = bpy.data.worlds.new("Studio_World")
    scene.world = world
    world.use_nodes = True
    wnt = world.node_tree
    bg = wnt.nodes.get("Background")
    if bg:
        # Procedural studio dome gradient (warm overhead bounce -> cool charcoal studio walls)
        wnt = world.node_tree
        tc_w = wnt.nodes.new("ShaderNodeTexCoord")
        sep_w = wnt.nodes.new("ShaderNodeSeparateXYZ")
        ramp_w = wnt.nodes.new("ShaderNodeValToRGB")
        ramp_w.color_ramp.elements[0].position = 0.0
        ramp_w.color_ramp.elements[0].color = (0.22, 0.23, 0.25, 1.0)
        e_mid = ramp_w.color_ramp.elements.new(0.45)
        e_mid.color = (0.42, 0.41, 0.395, 1.0)
        ramp_w.color_ramp.elements[-1].position = 0.92
        ramp_w.color_ramp.elements[-1].color = (0.64, 0.62, 0.585, 1.0)
        wnt.links.new(tc_w.outputs["Generated"], sep_w.inputs["Vector"])
        wnt.links.new(sep_w.outputs["Z"], ramp_w.inputs["Fac"])
        wnt.links.new(ramp_w.outputs["Color"], bg.inputs["Color"])
        bg.inputs["Strength"].default_value = 0.19

    def add_area_light(name, loc, target, energy, size_x, size_y, color=(1.0, 0.99, 0.97)):
        ldata = bpy.data.lights.new(name=name, type='AREA')
        ldata.energy = energy
        ldata.shape = 'RECTANGLE'
        ldata.size = size_x
        ldata.size_y = size_y
        ldata.color = color
        lobj = bpy.data.objects.new(name=name, object_data=ldata)
        lobj.location = loc
        direction = Vector(target) - Vector(loc)
        lobj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        link_object(lobj, col_studio)
        return lobj

    # 1. Overhead-left main softbox (~44 deg elevation, medium-soft) -> crisp natural shadows down-right,
    #    12% shorter than before so labels below knobs (tempo/volume/on/record/delete) stay completely legible!
    add_area_light("LIGHT_KEY_SOFTBOX", (-0.44, 0.48, 0.63), (0.0, 0.0, 0.03), energy=15.6, size_x=0.40, size_y=0.28, color=(1.0, 0.980, 0.945))
    # 2. Gentle front-right cool fill -> keeps front walls of keys & shell legible without washing shadows
    add_area_light("LIGHT_FILL_RIGHT", (0.58, -0.44, 0.52), (0.0, 0.0, 0.03), energy=2.8, size_x=0.64, size_y=0.44, color=(0.94, 0.965, 1.0))
    # 3. Low rear specular strip -> silky highlight along curved top ABS shoulder, knobs & SonicStrings
    add_area_light("LIGHT_RIM_TOP", (-0.04, 0.58, 0.24), (0.0, 0.0, 0.03), energy=6.2, size_x=0.76, size_y=0.12, color=(1.0, 0.988, 0.965))

    # Ground plane — acts as Cycles Shadow Catcher for transparent alpha base plates
    bm_g = bmesh.new()
    bmesh.ops.create_grid(bm_g, x_segments=1, y_segments=1, size=0.8)
    g_mesh = bpy.data.meshes.new("Shadow_Catcher_Mesh")
    bm_g.to_mesh(g_mesh)
    bm_g.free()
    ground = bpy.data.objects.new("SHADOW_CATCHER_PLANE", g_mesh)
    ground.location = (0.0, 0.0, 0.0)
    ground.is_shadow_catcher = True
    link_object(ground, col_studio)

    # Camera 1: Primary Hero Tilted Studio Camera (18 deg desk eye-level angle, 85 mm tele lens)
    # Reveals genuine 3D front ABS wall, keycap heights, stepped dual knobs, beveled wells & desk shadow!
    tilt_rad = math.radians(spec.CAMERA_TILT_DEG)
    cam_hero_data = bpy.data.cameras.new("CAM_HERO_TILT")
    cam_hero_data.type = 'PERSP'
    cam_hero_data.lens = spec.CAMERA_LENS_MM
    cam_hero_data.sensor_width = 36.0
    cam_hero_data.clip_start = 0.05
    cam_hero_data.clip_end = 10.0
    cam_hero = bpy.data.objects.new("CAM_HERO_TILT", cam_hero_data)
    hero_dist = (0.514 * spec.CAMERA_LENS_MM) / 36.0
    target_y = -0.004
    target_z = 0.022
    cam_hero.location = (0.0, target_y - hero_dist * math.sin(tilt_rad), target_z + hero_dist * math.cos(tilt_rad))
    cam_hero.rotation_euler = Euler((tilt_rad, 0.0, 0.0), 'XYZ')
    link_object(cam_hero, col_studio)
    scene.camera = cam_hero

    # Camera 1b: Pure 90-degree Top-Down Orthographic Camera (preserved for technical verification)
    cam_data = bpy.data.cameras.new("CAM_ORTHO_TOP")
    cam_data.type = 'ORTHO'
    cam_data.ortho_scale = 0.502  # 502 mm width framing 465 mm chassis + 18.5 mm shadow margin per side
    cam_data.clip_start = 0.05
    cam_data.clip_end = 10.0
    cam_top = bpy.data.objects.new("CAM_ORTHO_TOP", cam_data)
    cam_top.location = (0.0, 0.0, 1.2)
    cam_top.rotation_euler = Euler((0.0, 0.0, 0.0), 'XYZ')
    link_object(cam_top, col_studio)

    # Camera 2: 3/4 Product Hero Camera framing the entire OM-84 cleanly
    cam34_data = bpy.data.cameras.new("CAM_ANGLE_34")
    cam34_data.type = 'PERSP'
    cam34_data.lens = 54.0
    cam34 = bpy.data.objects.new("CAM_ANGLE_34", cam34_data)
    cam34.location = (-0.30, -0.48, 0.42)
    direction = Vector((0.0, -0.01, 0.026)) - cam34.location
    cam34.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    link_object(cam34, col_studio)

    return cam_hero, cam34, ground


def build_full_scene(theme_name="ivory", button_colorway="blue-red", save_blend=True):
    scene = clear_scene()
    col_chassis = get_or_create_collection("01_CHASSIS")
    col_chords = get_or_create_collection("02_CHORD_BUTTONS")
    col_left = get_or_create_collection("03_LEFT_BUTTONS")
    col_knobs = get_or_create_collection("04_KNOBS")
    col_strum = get_or_create_collection("05_SONICSTRINGS")
    col_leds = get_or_create_collection("06_LEDS")
    col_studio = get_or_create_collection("07_STUDIO")

    contour_mm = spec.extract_smooth_contour_mm(num_points=240, smooth_sigma=3.2)
    mats = build_materials(theme_name=theme_name, button_colorway=button_colorway)

    shell_obj = create_curved_abs_shell(contour_mm, mats, col_chassis)
    create_speaker_grille_and_cone(shell_obj, contour_mm, mats, col_chassis)
    create_recess_wells_and_trough(shell_obj, mats, col_chassis)
    create_all_buttons(mats, col_chords, col_left)
    create_all_knobs(mats, col_knobs)
    create_sonic_strings_and_leds(mats, col_strum, col_leds)
    cam_top, cam34, ground = setup_studio_and_cameras(scene, col_studio)

    if save_blend:
        os.makedirs(spec.OUT_DIR, exist_ok=True)
        blend_path = os.path.join(spec.OUT_DIR, "om84_studio.blend")
        bpy.ops.wm.save_as_mainfile(filepath=blend_path)
        print("Saved Blender scene:", blend_path)

    return scene, mats, cam_top, cam34, ground


if __name__ == "__main__":
    build_full_scene(theme_name="ivory", button_colorway="blue-red", save_blend=True)
