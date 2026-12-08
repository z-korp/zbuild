"""Build the Seedance 2.0 POV studio scene and render the three reference frames.

Run headless (no GUI, no crash risk while rendering):

    blender -b preview/characters/3d/apprenti.blend --python tools/build_seedance_refs.py

What it does, starting from the compact 5173 rig (`Apprenti_FP` + `Apprenti_FP_Mains`, thumb + 3 fingers):
  * strips the third-person character, grimoire and preview props, keeps the FP arms and one
    mushroom prop as the grab witness;
  * gives the hands lit Peak materials (peach skin, terracotta sleeve, brass cuff border) instead
    of the flat toon colour-ID shader;
  * builds a small studio: dark wood table in the foreground, slate floor and a soft gradient back
    wall, so the camera reads real 3D depth (horizon line, perspective of the table edges);
  * places a horizontal FPS camera `POVCam` (0 deg pitch, 75 deg vertical FOV, 1920x1080) and poses
    the forearms so they enter from the bottom-left / bottom-right corners;
  * keys three poses: frame 1 idle, frame 10 idle + witness on the table, frame 20 right hand
    raised holding the witness;
  * renders the three PNGs plus a contact sheet with Eevee and saves
    `preview/characters/3d/seedance_pov_studio.blend`.
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT_BLEND = os.path.join(ROOT, 'preview', 'characters', '3d', 'seedance_pov_studio.blend')
OUT_DIR = os.path.join(ROOT, 'docs', 'seedance-refs')
EXTRA_COPY = None
if '--' in sys.argv:
    args = sys.argv[sys.argv.index('--') + 1:]
    if args:
        EXTRA_COPY = args[0]          # optional folder that also receives the three PNGs

FRAMES = {1: 'seedance_ref_idle.png', 10: 'seedance_ref_grab_start.png', 20: 'seedance_ref_grab_end.png'}
EYE_Z = 1.25                       # camera height above the floor (m)
TABLE_Z = EYE_Z - 0.47             # table top, 47 cm below the eye


def srgb(hexstr, a=1.0):
    h = hexstr.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return (*lin, a)


# --------------------------------------------------------------------------------------------
# 1. Clean the file: keep the FP arms, the POV camera and one mushroom prop
# --------------------------------------------------------------------------------------------
scene = bpy.context.scene
scene.name = 'SeedancePOV'
fp = bpy.data.objects['Apprenti_FP']
mains = bpy.data.objects['Apprenti_FP_Mains']
cam = bpy.data.objects['POVCam']
witness_src = bpy.data.objects['Prop_Ingredient']
witness_src.parent = None
witness_src.matrix_parent_inverse = Matrix.Identity(4)
witness_src.location = (0, 0, 0)
witness_src.rotation_euler = (0, 0, 0)

mw = cam.matrix_world.copy()
cam.parent = None
cam.matrix_world = mw

keep = {fp, mains, cam, witness_src}
for ob in list(bpy.data.objects):
    if ob not in keep:
        bpy.data.objects.remove(ob, do_unlink=True)
for coll in list(bpy.data.collections):
    if coll.name != 'Apprenti_FP':
        bpy.data.collections.remove(coll)
for ob in (cam, witness_src):
    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    scene.collection.objects.link(ob)
for act in list(bpy.data.actions):
    bpy.data.actions.remove(act)
fp.animation_data_clear()
witness_src.animation_data_clear()
bpy.data.orphans_purge(do_recursive=True)

# Camera: horizontal, looking down -Y, eye at EYE_Z, 75 deg vertical FOV
cam.location = (0.0, 0.0, EYE_Z)
cam.rotation_mode = 'XYZ'
cam.rotation_euler = (math.radians(90), 0.0, math.radians(180))
cam.data.sensor_fit = 'VERTICAL'
cam.data.angle = math.radians(75)
cam.data.clip_start = 0.02
cam.data.clip_end = 60.0
scene.camera = cam
bpy.context.view_layer.update()
CAM_MW = cam.matrix_world.copy()


def cs(x, y, z):
    """Camera space to world: x right, y up, z distance in front of the eye."""
    return CAM_MW @ Vector((x, y, -z))


def cs_dir(x, y, z):
    return (CAM_MW.to_3x3() @ Vector((x, y, -z))).normalized()


# --------------------------------------------------------------------------------------------
# 2. Materials (Peak look: soft Principled, no toon flat shading)
# --------------------------------------------------------------------------------------------
def principled(name, hexcol, rough, sss=0.0, sheen=0.0, metal=0.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    b.location = (-300, 0)
    b.inputs['Base Color'].default_value = srgb(hexcol)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    b.inputs["Specular IOR Level"].default_value = 0.35
    if sss:
        b.inputs['Subsurface Weight'].default_value = sss
        b.inputs['Subsurface Radius'].default_value = (0.9, 0.45, 0.3)
        b.inputs['Subsurface Scale'].default_value = 0.01
    if sheen:
        b.inputs['Sheen Weight'].default_value = sheen
    nt.links.new(b.outputs[0], out.inputs[0])
    return m


mat_skin = principled('Mat_Peau_Peak', '#F0B995', 0.62, sss=0.0)
mat_sleeve = principled('Mat_Manchette_Peak', '#D86A2E', 0.72, sheen=0.3)
mat_border = principled('Mat_Bordure_Peak', '#C9A23F', 0.55, metal=0.25)

mains.data.materials.clear()
for m in (mat_skin, mat_sleeve, mat_border):
    mains.data.materials.append(m)

# Faces of the forearm: sleeve up to 70 % of the forearm towards the wrist, cuff border 70-80 %,
# bare skin from there on (wrist + hand).
bones = fp.data.bones
for poly in mains.data.polygons:
    centre = poly.center
    side = 'R' if centre.x > 0 else 'L'
    fa = bones[f'ForeArm_{side}']
    axis = (fa.tail_local - fa.head_local)
    t = (centre - fa.head_local).dot(axis) / axis.length_squared
    poly.material_index = 1 if t < 0.70 else (2 if t < 0.80 else 0)
    poly.use_smooth = True

# Witness: stylised mushroom, scaled up so it reads at 50 cm
witness_src.scale = (1.9, 1.9, 1.9)
mush = witness_src.data
for poly in mush.polygons:
    poly.use_smooth = True
mush_mat = mush.materials[0]
mb = mush_mat.node_tree.nodes.get("Principled BSDF")
if mb:
    mb.inputs["Base Color"].default_value = srgb("#B23A5E")
    mb.inputs["Roughness"].default_value = 0.5

# --------------------------------------------------------------------------------------------
# 3. Studio set: dark wood table, slate floor, gradient back wall
# --------------------------------------------------------------------------------------------
set_coll = bpy.data.collections.new('Studio_Set')
scene.collection.children.link(set_coll)


def add_box(name, size, loc, mat, bevel=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    ob = bpy.context.active_object
    ob.name = name
    ob.scale = size
    bpy.ops.object.transform_apply(scale=True)
    if bevel:
        md = ob.modifiers.new('Bevel', 'BEVEL')
        md.width = bevel
        md.segments = 3
    ob.data.materials.append(mat)
    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    set_coll.objects.link(ob)
    return ob


def wood_material():
    m = bpy.data.materials.new('Mat_Table_Bois_Sombre')
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    tex = nt.nodes.new('ShaderNodeTexWave')
    tex.wave_type = 'BANDS'
    tex.bands_direction = "X"
    tex.inputs['Scale'].default_value = 3.0
    tex.inputs["Distortion"].default_value = 2.5
    tex.inputs['Detail'].default_value = 3.0
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color = srgb('#140D09')
    ramp.color_ramp.elements[1].color = srgb('#24180F')
    nt.links.new(tex.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], b.inputs['Base Color'])
    b.inputs["Roughness"].default_value = 0.85
    return m


def gradient_material(name, top_hex, bottom_hex, axis='Z', lo=0.0, hi=1.0, rough=0.9):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    coord = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['From Min'].default_value = lo
    mr.inputs['From Max'].default_value = hi
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color = srgb(bottom_hex)
    ramp.color_ramp.elements[1].color = srgb(top_hex)
    nt.links.new(coord.outputs['Object'], sep.inputs[0])
    nt.links.new(sep.outputs[axis], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = rough
    return m


mat_wood = wood_material()
mat_leg = principled('Mat_Table_Pied', '#24170F', 0.8)
# Table: 1.6 m wide, from 25 cm behind the eye to 1.25 m in front of it
table_depth, table_y0 = 1.5, 0.25
table = add_box('Table_Studio', (1.6, table_depth, 0.05),
                (0.0, table_y0 - table_depth / 2, TABLE_Z - 0.025), mat_wood, bevel=0.008)
for i, (x, y) in enumerate(((-0.74, -1.17), (0.74, -1.17))):
    add_box(f'Table_Pied_{i}', (0.06, 0.06, TABLE_Z - 0.05), (x, y, (TABLE_Z - 0.05) / 2), mat_leg)

mat_floor = gradient_material('Mat_Sol_Ardoise', '#3A3F47', '#23262B', axis='Y', lo=-1.0, hi=1.0, rough=0.85)
bpy.ops.mesh.primitive_plane_add(size=1.0, location=(0, -12.0, 0))
floor = bpy.context.active_object
floor.name = 'Sol_Studio'
floor.scale = (40, 40, 1)
floor.data.materials.append(mat_floor)
for c in list(floor.users_collection):
    c.objects.unlink(floor)
set_coll.objects.link(floor)

mat_wall = gradient_material('Mat_Fond_Gradient', "#6B7382", "#454B56", axis='Y', lo=-0.5, hi=0.3, rough=0.95)
bpy.ops.mesh.primitive_plane_add(size=1.0, location=(0, -9.0, 6.0), rotation=(math.radians(90), 0, 0))
wall = bpy.context.active_object
wall.name = 'Fond_Studio'
wall.scale = (40, 12, 1)
wall.data.materials.append(mat_wall)
for c in list(wall.users_collection):
    c.objects.unlink(wall)
set_coll.objects.link(wall)

# --------------------------------------------------------------------------------------------
# 4. Lights: warm key front-top-right, cool fill left, rim from the far side
# --------------------------------------------------------------------------------------------
light_coll = bpy.data.collections.new('Studio_Lights')
scene.collection.children.link(light_coll)
HANDS_C = cs(0.0, -0.22, 0.42)


def area(name, pos, power, hexcol, size):
    ld = bpy.data.lights.new(name, 'AREA')
    ld.energy = power
    ld.color = srgb(hexcol)[:3]
    ld.shape = 'DISK'
    ld.size = size
    ob = bpy.data.objects.new(name, ld)
    light_coll.objects.link(ob)
    ob.location = pos
    d = (HANDS_C - Vector(pos)).normalized()
    ob.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    return ob


area("Key_Warm", cs(0.45, 1.5, 0.45), 34, '#FFD9B0', 1.2)
area("Fill_Cool", cs(-1.4, -0.2, 0.3), 14, "#B4C8F0", 1.8)
area("Rim_Back", cs(0.0, 0.9, 2.2), 55, '#FFF1E0', 0.6)
area("Back_Wall_Wash", (0, -4.0, 4.5), 700, "#C8D2E6", 8.0).rotation_euler = (math.radians(-20), 0, 0)

world = bpy.data.worlds.get('World') or bpy.data.worlds.new('World')
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get('Background')
bg.inputs['Color'].default_value = srgb('#3C4250')
bg.inputs["Strength"].default_value = 0.6

# --------------------------------------------------------------------------------------------
# 5. Rig: free the forearms from the IK chain so they can be placed in camera space
# --------------------------------------------------------------------------------------------
bpy.ops.object.select_all(action='DESELECT')
bpy.context.view_layer.objects.active = fp
fp.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
for side in 'LR':
    fp.data.edit_bones[f'ForeArm_{side}'].use_connect = False
bpy.ops.object.mode_set(mode='POSE')
for side in 'LR':
    for n in (f'ForeArm_{side}', f'Hand_{side}'):
        pb = fp.pose.bones[n]
        for c in list(pb.constraints):
            pb.constraints.remove(c)
for pb in fp.pose.bones:
    pb.rotation_mode = 'QUATERNION'
    pb.location = (0, 0, 0)
    pb.rotation_quaternion = (1, 0, 0, 0)
    pb.scale = (1, 1, 1)

ARM_INV = fp.matrix_world.inverted()
PALM_N_ARM = Vector((0, 0, -1))          # rest palm normal in armature space (palms down)


def frame_matrix(y_axis, n_axis):
    y = y_axis.normalized()
    n = (n_axis - n_axis.project(y)).normalized()
    x = y.cross(n)
    return Matrix((x, y, n)).transposed()


def place_bone(name, head_world, y_world, palm_world):
    """Pose `name` so its head sits at head_world, pointing along y_world, palm facing palm_world."""
    b = fp.data.bones[name]
    rest = b.matrix_local.to_3x3()
    y0 = rest.col[1]
    f0 = frame_matrix(y0, PALM_N_ARM)
    to_arm = ARM_INV.to_3x3()
    f1 = frame_matrix(to_arm @ y_world, to_arm @ palm_world)
    rot = f1 @ f0.transposed() @ rest
    m = rot.to_4x4()
    m.translation = ARM_INV @ head_world
    fp.pose.bones[name].matrix = m
    bpy.context.view_layer.update()


def curl_fingers(side, amounts):
    """amounts: {finger: (deg1, deg2, deg3)}, positive closes towards the palm."""
    for finger, degs in amounts.items():
        for i, deg in enumerate(degs, 1):
            n = f'{finger}{i}_{side}'
            b = fp.data.bones[n]
            rest = b.matrix_local.to_3x3()
            n_local = rest.inverted() @ PALM_N_ARM
            axis = Vector((0, 1, 0)).cross(n_local)
            if axis.length < 1e-4:
                continue
            q = Matrix.Rotation(math.radians(deg), 3, axis.normalized()).to_quaternion()
            fp.pose.bones[n].rotation_quaternion = q
    bpy.context.view_layer.update()


RELAXED = {"Index": (16, 22, 14), "Middle": (20, 26, 16), "Ring": (26, 30, 20), "Thumb": (8, 12, 10)}
GRIP = {"Index": (62, 70, 45), "Middle": (66, 72, 46), "Ring": (70, 74, 48), "Thumb": (20, 30, 25)}


def arm_pose(side, wrist_cs, forearm_dir_cs, hand_dir_cs, palm_cs, fingers):
    s = 1 if side == 'R' else -1
    fa_len = fp.data.bones[f'ForeArm_{side}'].length
    wrist = cs(s * wrist_cs[0], wrist_cs[1], wrist_cs[2])
    d = cs_dir(s * forearm_dir_cs[0], forearm_dir_cs[1], forearm_dir_cs[2])
    palm = cs_dir(s * palm_cs[0], palm_cs[1], palm_cs[2])
    elbow = wrist - d * fa_len
    place_bone(f'ForeArm_{side}', elbow, d, palm)
    hd = cs_dir(s * hand_dir_cs[0], hand_dir_cs[1], hand_dir_cs[2])
    place_bone(f'Hand_{side}', wrist, hd, palm)
    curl_fingers(side, fingers)


def pose_idle():
    for side in 'LR':
        # forearm rising from the bottom corner towards the centre, wrist tilted inwards,
        # palm facing down and slightly inwards
        arm_pose(side, wrist_cs=(0.20, -0.15, 0.34), forearm_dir_cs=(-0.30, 0.42, 0.86),
                 hand_dir_cs=(-0.22, 0.30, 0.93), palm_cs=(-0.88, -0.45, 0.10), fingers=RELAXED)


def pose_hold():
    arm_pose('L', wrist_cs=(0.20, -0.15, 0.34), forearm_dir_cs=(-0.30, 0.42, 0.86),
             hand_dir_cs=(-0.22, 0.30, 0.93), palm_cs=(-0.88, -0.45, 0.10), fingers=RELAXED)
    # right hand raised into the lower-right quarter, palm turned up/inwards, holding the witness
    arm_pose("R", wrist_cs=(0.17, -0.09, 0.36), forearm_dir_cs=(-0.25, 0.50, 0.83),
             hand_dir_cs=(-0.15, 0.10, 0.98), palm_cs=(-0.90, 0.0, -0.35), fingers=GRIP)


def key_pose(frame):
    for pb in fp.pose.bones:
        pb.keyframe_insert('location', frame=frame)
        pb.keyframe_insert('rotation_quaternion', frame=frame)


# --------------------------------------------------------------------------------------------
# 6. Witness objects: on the table (frames 1-19 hidden on 1), in the hand on frame 20
# --------------------------------------------------------------------------------------------
witness_table = witness_src
witness_table.name = 'Temoin_Champignon_Table'
witness_hand = witness_src.copy()
witness_hand.name = 'Temoin_Champignon_Main'
scene.collection.objects.link(witness_hand)

# rest it on the table just in front of the right hand
bpy.context.view_layer.update()
z_min = min((witness_table.matrix_world @ Vector(c)).z for c in witness_table.bound_box)
spot = cs(0.22, 0, 0.82)
witness_table.location = (spot.x, spot.y, witness_table.location.z + (TABLE_Z - z_min))
witness_table.rotation_euler = (0, 0, math.radians(20))


def key_visibility(ob, visible_frames):
    for f in (1, 10, 20):
        hidden = f not in visible_frames
        ob.hide_render = hidden
        ob.hide_viewport = hidden
        ob.keyframe_insert('hide_render', frame=f)
        ob.keyframe_insert('hide_viewport', frame=f)
    for fc in ob.animation_data.action.layers[0].strips[0].channelbags[0].fcurves:
        for kp in fc.keyframe_points:
            kp.interpolation = 'CONSTANT'


scene.frame_start, scene.frame_end = 1, 20
scene.use_preview_range = False
for ob in (fp, mains, witness_table):
    ob.hide_set(False)
    ob.hide_viewport = False if ob is not witness_table else ob.hide_viewport
scene.render.fps = 24

pose_idle()
key_pose(1)
key_pose(10)
pose_hold()
key_pose(20)
for fc in fp.animation_data.action.layers[0].strips[0].channelbags[0].fcurves:
    for kp in fc.keyframe_points:
        kp.interpolation = 'BEZIER'

# Witness in the hand: centred in the palm, parented to the hand bone
scene.frame_set(20)
hand_m = fp.matrix_world @ fp.pose.bones['Hand_R'].matrix
mid_m = fp.matrix_world @ fp.pose.bones['Middle1_R'].matrix
palm_dir = cs_dir(-0.90, 0.0, -0.35)
palm_dir = (palm_dir - palm_dir.project(hand_m.to_3x3().col[1])).normalized()
grip_c = hand_m.translation.lerp(mid_m.translation, 0.70) + palm_dir * 0.012
witness_hand.parent = fp
witness_hand.parent_type = 'BONE'
witness_hand.parent_bone = 'Hand_R'
bpy.context.view_layer.update()
up = Vector((0.0, 0.0, 1.0))                     # cap up, stem in the fist
rot = up.to_track_quat('Z', 'Y').to_matrix().to_4x4()
target = Matrix.Translation(grip_c) @ rot @ Matrix.Diagonal((1.9, 1.9, 1.9, 1))
bm = fp.matrix_world @ fp.pose.bones['Hand_R'].matrix @ Matrix.Translation((0, fp.data.bones['Hand_R'].length, 0))
# centre the bounding box on the grip point
c_local = Vector((0.0, 0.0, 0.002))                  # middle of the stem (mesh is Z-up)
target = Matrix.Translation(grip_c - target @ c_local) @ target
witness_hand.matrix_parent_inverse = bm.inverted()
witness_hand.matrix_basis = target

key_visibility(witness_table, {10})
key_visibility(witness_hand, {20})

# --------------------------------------------------------------------------------------------
# 7. Render settings (Eevee, soft shadows, AO) and renders
# --------------------------------------------------------------------------------------------
r = scene.render
r.engine = 'BLENDER_EEVEE'
r.resolution_x, r.resolution_y, r.resolution_percentage = 1920, 1080, 100
r.film_transparent = False
r.image_settings.file_format = 'PNG'
r.image_settings.color_mode = 'RGB'
ee = scene.eevee
for attr, val in (('taa_render_samples', 96), ('use_raytracing', True), ('use_shadows', True),
                  ('shadow_ray_count', 2), ('shadow_step_count', 8), ('use_gtao', True),
                  ('gtao_distance', 0.3), ('fast_gi_method', 'GLOBAL_ILLUMINATION')):
    try:
        setattr(ee, attr, val)
    except (AttributeError, TypeError):
        pass
scene.view_settings.view_transform = "Standard"
try:
    scene.view_settings.look = "Medium High Contrast"
except TypeError:
    pass
for ob in light_coll.objects:
    ob.data.use_shadow = True

os.makedirs(OUT_DIR, exist_ok=True)
bpy.ops.object.mode_set(mode='OBJECT')
outputs = []
for f, fname in FRAMES.items():
    scene.frame_set(f)
    path = os.path.join(OUT_DIR, fname)
    r.filepath = path
    bpy.ops.render.render(write_still=True)
    outputs.append(path)
    print('RENDERED', path)

# contact sheet: three thumbnails side by side
TW, TH, GAP = 640, 360, 8
sheet = np.ones((TH, TW * 3 + GAP * 4, 4), dtype=np.float32)
sheet[..., :3] = 0.08
for i, path in enumerate(outputs):
    img = bpy.data.images.load(path)
    img.scale(TW, TH)
    px = np.array(img.pixels[:], dtype=np.float32).reshape(TH, TW, 4)
    x0 = GAP + i * (TW + GAP)
    sheet[:, x0:x0 + TW] = px
    bpy.data.images.remove(img)
sh = bpy.data.images.new('sheet_3_refs', sheet.shape[1], sheet.shape[0])
sh.pixels = sheet.ravel()
sh.filepath_raw = os.path.join(OUT_DIR, 'sheet_3_refs.png')
sh.file_format = 'PNG'
sh.save()
bpy.data.images.remove(sh)
print('RENDERED', os.path.join(OUT_DIR, 'sheet_3_refs.png'))

if EXTRA_COPY:
    import shutil
    for path in outputs:
        shutil.copy2(path, os.path.join(EXTRA_COPY, os.path.basename(path)))
        print('COPIED', os.path.join(EXTRA_COPY, os.path.basename(path)))

scene.frame_set(1)
r.filepath = '//'
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND, compress=True)
print('SAVED', OUT_BLEND)
