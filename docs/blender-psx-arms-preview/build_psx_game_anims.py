"""Build the PSX first-person arms as a drop-in game viewmodel (src/viewmodel.js contract).

Run in background Blender on the raw CC0 pack (Drillimpact, PSX First Person Arms Free):

    blender -b preview/characters/3d/psx_arms_raw/arms_rig.blend \
        -P docs/blender-psx-arms-preview/build_psx_game_anims.py -- <apprenti.blend>

It writes, next to the raw pack:
  preview/characters/3d/psx_arms_peak.blend   review file (POVCam, solo NLA track REVIEW_all, stand-in props)
  preview/characters/3d/psx_arms_peak.glb     game file: ArmsRig + ArmsMesh + Grimoire and its 4 pages,
                                              the 17 fp_* clips, sockets hand_R_socket and grip_R
  docs/blender-psx-arms-preview/sheet_loco_hold_actions.png, sheet_grimoire.png   labelled contact sheets

Camera space is the one of public/models/apprenti_fp.glb: eye at the origin, +Y forward, +Z up, +X right
in Blender (glTF: looking down -Z, +Y up). The clips are a port of apprenti_fp_anim.py (characters branch):
same hand targets, timings and key moments, driven through the pack's own IK bones (handIK / elbowIK),
with finger poses sampled from the pack's own clips (relax, guard_idle).
"""
import bpy
import math
import os
import sys
import json
from bpy_extras import anim_utils
from mathutils import Matrix, Quaternion, Vector

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
APPRENTI = ARGS[0] if ARGS else r"C:\Users\picho\orca\workspaces\zfusion\alchimie-characters-claude\preview\characters\3d\apprenti.blend"
APPRENTI_GLB = ARGS[1] if len(ARGS) > 1 else None
D3 = os.path.dirname(os.path.dirname(bpy.data.filepath))           # preview/characters/3d
BASE = os.path.dirname(os.path.dirname(os.path.dirname(D3)))
BLEND = os.path.join(D3, 'psx_arms_peak.blend')
GLB = os.path.join(D3, 'psx_arms_peak.glb')
DOCS = os.path.join(BASE, 'docs', 'blender-psx-arms-preview')
if APPRENTI_GLB is None:
    APPRENTI_GLB = os.path.join(BASE, 'public', 'models', 'apprenti_fp.glb')
TMP = os.path.join(os.environ.get('TEMP', '/tmp'), 'psx_game_frames')
os.makedirs(TMP, exist_ok=True)
os.makedirs(DOCS, exist_ok=True)

FPS = 30
sc = bpy.context.scene
sc.render.fps = FPS
rig = bpy.data.objects['ArmsRig']
mesh = bpy.data.objects['ArmsMesh']
PB = rig.pose.bones
SIDES = ('L', 'R')


def side_bones(s):
    return [b.name for b in rig.data.bones if b.name.endswith('.' + s) and b.name.startswith(('f_', 'thumb.', 'palm.'))]


# ---------------------------------------------------------------------------------------------
# 1. Finger poses from the pack's own clips (local rotations, independent of the rig placement)
# ---------------------------------------------------------------------------------------------
def sample_pose(action_name, frame):
    ad = rig.animation_data or rig.animation_data_create()
    act = bpy.data.actions[action_name]
    ad.action = act
    if hasattr(ad, 'action_slot') and act.slots and ad.action_slot is None:
        ad.action_slot = act.slots[0]
    sc.frame_set(frame)
    out = {}
    for s in SIDES:
        for n in side_bones(s):
            out[n] = PB[n].matrix_basis.to_quaternion()
    ad.action = None
    for pb in PB:
        pb.matrix_basis = Matrix.Identity(4)
    return out


RELAX = sample_pose('relax', 30)
FIST = sample_pose('guard_idle', 1)
FLAT = {n: Quaternion() for n in RELAX}


def finger_q(name, c):
    """c: 0 flat .. 0.35 the pack's relaxed hand .. 1 the pack's guard fist."""
    c = max(0.0, min(1.0, c))
    if c <= 0.35:
        return FLAT[name].slerp(RELAX[name], c / 0.35)
    return RELAX[name].slerp(FIST[name], (c - 0.35) / 0.65)


# ---------------------------------------------------------------------------------------------
# 2. Clean the pack: no knife, no reference rig, no widgets, no generic clips
# ---------------------------------------------------------------------------------------------
for o in list(bpy.data.objects):
    if o.name in ('knife_dummy', 'Cube', 'RIG-HandRig') or o.name.startswith(('Cube.', 'WGT-')):
        bpy.data.objects.remove(o, do_unlink=True)
for c in list(bpy.data.collections):
    if c.name in ('Ref', 'WGTS_ArmsRig'):
        bpy.data.collections.remove(c)
ad = rig.animation_data
for t in list(ad.nla_tracks):
    ad.nla_tracks.remove(t)
ad.action = None
for a in list(bpy.data.actions):
    bpy.data.actions.remove(a)
for pb in PB:
    pb.constraints  # keep IK / copy rotation
    if pb.custom_shape:
        pb.custom_shape = None

# ---------------------------------------------------------------------------------------------
# 3. The apprentice's FP rig, for the camera-space placement, sockets and grimoire bones
# ---------------------------------------------------------------------------------------------
GRIM = ['Grimoire', 'Grimoire_PageL', 'Grimoire_PageR', 'Grimoire_PageFlip', 'Grimoire_PageFlipBack']
PROPS = ['Prop_Ingredient', 'Prop_Fiole', 'Prop_Fiole_Liquide', 'Prop_Fiole_Bouchon', 'Prop_Louche', 'Prop_Chaudron']
with bpy.data.libraries.load(APPRENTI, link=False) as (src, dst):
    dst.objects = [n for n in src.objects if n in GRIM + PROPS + ['Apprenti_FP']]
app = bpy.data.objects['Apprenti_FP']
AB = app.data.bones


def length(b):
    return (b.tail_local - b.head_local).length


# Scale the pack arms to the apprentice's FP arm length and put the shoulder joint where the
# apprentice's is (29 cm in front of the eye, 50 cm below): the hand targets of the clips then land
# at the same places on screen.
EYE = rig.data.bones['camera'].head_local.copy()
L_app = length(AB['UpperArm_R'] if 'UpperArm_R' in AB else AB['Arm_R']) + length(AB['ForeArm_R'])
L_psx = length(rig.data.bones['upper_arm.R']) + length(rig.data.bones['forearm.R'])
S = L_app / L_psx
ROT = Matrix.Rotation(math.pi, 4, 'Z')        # the pack faces -Y; the game camera space faces +Y
app_joint = (AB['UpperArm_R'] if 'UpperArm_R' in AB else AB['Arm_R']).head_local
psx_joint = ROT @ (rig.data.bones['upper_arm.R'].head_local - EYE) * S
T = Matrix.Translation(app_joint - psx_joint) @ Matrix.Diagonal((S, S, S, 1)) @ ROT @ Matrix.Translation(-EYE)
for o in (rig, mesh):
    o.matrix_world = T @ o.matrix_world
bpy.ops.object.select_all(action='DESELECT')
for o in (rig, mesh):
    o.select_set(True)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

# ---------------------------------------------------------------------------------------------
# 4. Bones: root at the eye (as FP_Root), IK controls under it, sockets, grimoire bones
# ---------------------------------------------------------------------------------------------
B = rig.data.bones
# rest palm normal of each pack hand: where its fingertips go when it makes a fist
REST_PALM = {}
for s in SIDES:
    tip = f'f_middle.03.{s}'
    rest_tip = B[tip].tail_local.copy()
    for n in side_bones(s):
        PB[n].rotation_mode = 'QUATERNION'
        PB[n].rotation_quaternion = FIST[n]
    bpy.context.view_layer.update()
    d = PB[tip].tail - rest_tip
    f0 = B[f'handIK.{s}'].matrix_local.to_3x3().col[1]
    REST_PALM[s] = (d - f0 * d.dot(f0)).normalized()
    for n in side_bones(s):
        PB[n].rotation_quaternion = Quaternion()
bpy.context.view_layer.update()


def _frame(f, n):
    f = f.normalized()
    n = (n - f * n.dot(f)).normalized()
    return Matrix((f, n, f.cross(n))).transposed()


APP_PALM = Vector((0, 0, -1))
APP_HAND_LEN = length(AB['Hand_R']) + sum(length(AB[f'Middle{i}_R']) for i in (1, 2, 3))
PSX_HAND_LEN = length(B['hand.R']) + sum(length(B[f'f_middle.0{i}.R']) for i in (1, 2, 3))
K_HAND = PSX_HAND_LEN / APP_HAND_LEN


def hand_basis_app(s):
    return _frame(AB[f'IK_Hand_{s}'].matrix_local.to_3x3().col[1], APP_PALM)


def hand_basis_psx(s):
    return _frame(B[f'handIK.{s}'].matrix_local.to_3x3().col[1], REST_PALM[s])


bpy.ops.object.mode_set(mode='EDIT')
EB = rig.data.edit_bones
root = EB['root']
root.head = (0, 0, 0)
root.tail = (0, 0.1, 0)
root.roll = 0
for n in ('handIK.L', 'handIK.R', 'elbowIK.L', 'elbowIK.R'):
    EB[n].parent = root
    EB[n].use_connect = False
# sockets: same place and axes relative to the hand as on the apprentice's rig (hand-length scaled)
SOCKETS = [('hand_R_socket', 'R'), ('grip_R', 'R'), ('hand_L_socket', 'L')]
for name, s in SOCKETS:
    ab = AB[name]
    ah = AB[f'Hand_{s}']
    rel_rot = hand_basis_app(s).inverted() @ ab.matrix_local.to_3x3()
    rel_pos = hand_basis_app(s).inverted() @ (ab.head_local - ah.head_local)
    eb = EB.new(name)
    hb = hand_basis_psx(s)
    head = EB[f'hand.{s}'].head + hb @ (rel_pos * K_HAND)
    m = (hb @ rel_rot).to_4x4()
    m.translation = head
    eb.length = length(ab) * K_HAND
    eb.matrix = m
    eb.length = length(ab) * K_HAND
    eb.parent = EB[f'hand.{s}']
    eb.use_deform = name != 'grip_R'
# grimoire bones: copied as they are (same camera space as the apprentice's rig)
BOOK_BONES = ['book_socket', 'Grimoire_CoverL', 'Grimoire_CoverR', 'Grimoire_Spine', 'Grimoire_Flip1',
              'Grimoire_Flip2', 'Grimoire_Clasp1', 'Grimoire_Clasp2']
for n in BOOK_BONES:
    ab = AB[n]
    eb = EB.new(n)
    eb.length = length(ab)
    eb.matrix = ab.matrix_local
    eb.length = length(ab)
for n in BOOK_BONES:
    p = AB[n].parent.name
    EB[n].parent = EB['root'] if p == 'FP_Root' else EB[p]
    EB[n].use_deform = True
bpy.ops.object.mode_set(mode='OBJECT')
B = rig.data.bones
for pb in PB:
    pb.rotation_mode = 'QUATERNION'
    pb.matrix_basis = Matrix.Identity(4)
PB['root'].rotation_mode = 'XYZ'

# grimoire meshes and stand-in props move over to ArmsRig
for n in GRIM:
    o = bpy.data.objects[n]
    sc.collection.objects.link(o)
    o.parent = rig
    o.matrix_parent_inverse = Matrix.Identity(4)
    o.matrix_basis = Matrix.Identity(4)
    for md in o.modifiers:
        if md.type == 'ARMATURE':
            md.object = rig
props_col = bpy.data.collections.new('FP_Preview_Props')
sc.collection.children.link(props_col)
for n in PROPS:
    o = bpy.data.objects[n]
    props_col.objects.link(o)
    pb_name, ptype = o.parent_bone, o.parent_type
    basis, pinv = o.matrix_basis.copy(), o.matrix_parent_inverse.copy()
    o.parent = rig
    o.parent_type = ptype
    if ptype == 'BONE':
        o.parent_bone = pb_name
    o.matrix_parent_inverse = pinv
    o.matrix_basis = basis
bpy.data.objects.remove(app, do_unlink=True)

# ---------------------------------------------------------------------------------------------
# 5. Materials: plain Principled base colours (viewmodel.js reads material.color)
# ---------------------------------------------------------------------------------------------
def srgb(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c] + [1]


def plain(name, col, rough=0.7, metal=0.0, sss=0.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    out.location = (300, 0)
    nt.links.new(b.outputs[0], out.inputs[0])
    b.inputs['Base Color'].default_value = col
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if sss:
        b.inputs['Subsurface Weight'].default_value = sss
        b.inputs['Subsurface Radius'].default_value = (1.0, 0.45, 0.3)
        b.inputs['Subsurface Scale'].default_value = 0.02
    m.diffuse_color = col
    return m


SKIN = plain('Mat_Peau_Peak', srgb('#F0B995'), 0.68, sss=0.12)
SLEEVE = plain('Mat_Manchette_Peak', srgb('#D86A2E'), 0.8)
CUFF = plain('Mat_Bordure_Peak', srgb('#C9A23F'), 0.45, metal=0.35)
me = mesh.data
import re
gi = {g.index: g.name for g in mesh.vertex_groups}
handre = re.compile(r'^(hand|palm|f_|thumb)')
hs = []
for v in me.vertices:
    tot = sum(g.weight for g in v.groups) or 1
    hs.append(sum(g.weight for g in v.groups if handre.match(gi[g.group])) / tot)
me.materials.clear()
for x in (SKIN, SLEEVE, CUFF):
    me.materials.append(x)
for p in me.polygons:
    if sum(hs[i] for i in p.vertices) / len(p.vertices) > 0.5:
        p.material_index = 0
        continue
    best = None
    for s in SIDES:
        hd, tl = B[f'forearm.{s}'].head_local, B[f'forearm.{s}'].tail_local
        d = tl - hd
        t = (p.center - hd).dot(d) / d.length_squared
        dist = (hd + d * max(0, min(1, t)) - p.center).length
        if best is None or dist < best[0]:
            best = (dist, t)
    p.material_index = 2 if best[1] > 0.80 else 1
for m in list(bpy.data.materials):
    if m.users == 0:
        bpy.data.materials.remove(m)

# plain export materials of the grimoire, one per page (from the shipped apprenti_fp.glb colours)
GLB_COLS = {}
pre = set(bpy.data.materials.keys())
pre_objs = set(bpy.data.objects.keys())
bpy.ops.import_scene.gltf(filepath=APPRENTI_GLB)
for m in bpy.data.materials:
    if m.name not in pre and m.node_tree:
        b = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if b:
            GLB_COLS[m.name.split('.')[0]] = list(b.inputs['Base Color'].default_value)
for n in set(bpy.data.objects.keys()) - pre_objs:
    o = bpy.data.objects[n]
    d = o.data
    bpy.data.objects.remove(o, do_unlink=True)
    if d and d.users == 0:
        if isinstance(d, bpy.types.Mesh):
            bpy.data.meshes.remove(d)
        elif isinstance(d, bpy.types.Armature):
            bpy.data.armatures.remove(d)
for m in list(bpy.data.materials):
    if m.name not in pre:
        bpy.data.materials.remove(m)
for a in list(bpy.data.actions):
    bpy.data.actions.remove(a)
EXPORT_MATS = {}   # (object, slot index) -> plain export material
for n in GRIM:
    o = bpy.data.objects[n]
    for i, slot in enumerate(o.material_slots):
        src = slot.material.name
        if n == 'Grimoire':
            base = src.replace('_Toon', '')
            col = GLB_COLS.get(base, list(slot.material.diffuse_color))
            EXPORT_MATS[(n, i)] = plain(base, col, 0.75, metal=0.4 if 'Laiton' in base else 0.0)
        else:
            col = GLB_COLS.get('Mat_Grimoire_Page', [0.85, 0.75, 0.55, 1])
            EXPORT_MATS[(n, i)] = plain('Mat_' + n, col, 0.9)
for m in EXPORT_MATS.values():
    m.use_fake_user = True

# ---------------------------------------------------------------------------------------------
# 6. Clip toolkit (port of apprenti_fp_anim.py onto the pack's bones)
# ---------------------------------------------------------------------------------------------
POS_OFFSET = Vector((0, 0.11, 0.01))
IKH = {s: f'handIK.{s}' for s in SIDES}
POLE = {s: f'elbowIK.{s}' for s in SIDES}
SHO = {s: f'shoulder.{s}' for s in SIDES}
HAND = {s: f'hand.{s}' for s in SIDES}
_LAST_Q = {}


def hand_matrix(side, pos, fingers, palm):
    rest = B[IKH[side]].matrix_local.to_3x3()
    r = _frame(Vector(fingers), Vector(palm)) @ _frame(rest.col[1], REST_PALM[side]).transposed()
    return Matrix.Translation(Vector(pos)) @ (r @ rest).to_4x4()


def _key_q(pb, frame):
    q = pb.rotation_quaternion.copy()
    last = _LAST_Q.get(pb.name)
    if last is not None and last.dot(q) < 0:
        q.negate()
        pb.rotation_quaternion = q
    _LAST_Q[pb.name] = q
    pb.keyframe_insert('rotation_quaternion', frame=frame)


def key_hand(side, frame, pos, fingers, palm, curl=0.35, thumb=None, pole=None, shoulder=(0, 0, 0)):
    sh = PB[SHO[side]]
    sh.location = B[sh.name].matrix_local.to_3x3().inverted() @ Vector(shoulder)
    sh.keyframe_insert('location', frame=frame)
    pb = PB[IKH[side]]
    pos = Vector(pos) + POS_OFFSET
    pb.matrix_basis = B[pb.name].matrix_local.inverted() @ hand_matrix(side, pos, fingers, palm)
    pb.keyframe_insert('location', frame=frame)
    _key_q(pb, frame)
    sx = 1 if side == 'R' else -1
    pp = Vector(pole or (sx * 0.8, -0.1, -0.6)) + POS_OFFSET
    pl = PB[POLE[side]]
    rest = B[pl.name].matrix_local
    pl.matrix_basis = rest.inverted() @ Matrix.Translation(pp) @ rest.to_3x3().to_4x4()
    pl.keyframe_insert('location', frame=frame)
    thumb = curl * 0.6 if thumb is None else thumb
    for n in side_bones(side):
        b = PB[n]
        b.rotation_quaternion = finger_q(n, thumb if n.startswith('thumb') else curl)
        _key_q(b, frame)


def key_root(frame, loc=(0, 0, 0), rot=(0, 0, 0)):
    r = PB['root']
    r.location = loc
    r.rotation_euler = [math.radians(a) for a in rot]
    r.keyframe_insert('location', frame=frame)
    r.keyframe_insert('rotation_euler', frame=frame)


def mirror(v):
    return (-v[0], v[1], v[2])


REST_R = dict(pos=(0.26, 0.36, -0.20), fingers=(-0.3, 0.8, 0.6), palm=(-0.9, 0.1, -0.4))


def rest(side, **over):
    d = dict(REST_R)
    if side == 'L':
        d = dict(pos=mirror(d['pos']), fingers=mirror(d['fingers']), palm=mirror(d['palm']))
    d.update(over)
    return d


def add(a, b, k=1.0):
    return tuple(x + y * k for x, y in zip(a, b))


def both(frame, dr=(0, 0, 0), dl=None, root=((0, 0, 0), (0, 0, 0)), **kw):
    dl = mirror(dr) if dl is None else dl
    r = rest('R')
    r['pos'] = add(r['pos'], dr)
    l = rest('L')
    l['pos'] = add(l['pos'], dl)
    r.update(kw)
    l.update(kw)
    key_hand('R', frame, **r)
    key_hand('L', frame, **l)
    key_root(frame, *root)


def S_(t, n, phase=0.0):
    return math.sin(2 * math.pi * (t / n + phase))


# --- locomotion ---------------------------------------------------------------------------
def clip_idle():
    n = 60
    for f in range(0, n + 1, 6):
        b = S_(f, n)
        b2 = S_(f, n, 0.1)
        both(f, dr=(0, 0.004 * b, 0.008 * b), dl=(0, 0.004 * b2, 0.008 * b2),
             root=((0, 0, 0.004 * b), (1.2 * b, 0, 0)), curl=0.32 + 0.04 * b)
    return n


def clip_walk():
    n = 24
    for f in range(0, n + 1, 3):
        s = S_(f, n)
        bob = S_(f, n / 2, 0.25)
        both(f, dr=(0.005 * s, 0.035 * s, 0.012 * bob - 0.01 * abs(s)),
             dl=(0.005 * s, -0.035 * s, 0.012 * bob - 0.01 * abs(s)),
             root=((0, 0, 0.006 * bob), (0, 1.5 * s, 0)), curl=0.38)
    return n


def clip_run():
    """Athletic sprint: elbows bent, loose fists pumping up and forward in turn."""
    n = 16
    for f in range(0, n + 1, 2):
        s = S_(f, n)
        bob = S_(f, n / 2, 0.25)
        both(f, dr=(-0.03 + 0.012 * s, 0.085 * s - 0.01, 0.035 + 0.03 * bob + 0.035 * s),
             dl=(0.03 + 0.012 * s, -0.085 * s - 0.01, 0.035 + 0.03 * bob - 0.035 * s),
             root=((0, 0, 0.014 * bob), (3 * bob, 3.5 * s, 0)), curl=0.85, thumb=0.7,
             fingers=(-0.5, 0.6, 0.8), palm=(-1, 0, -0.2))
    return n


def clip_jump():
    n = 20
    r = REST_R
    open_ = dict(fingers=(0.0, 0.85, 0.5), palm=(-0.45, 0.1, -0.9))
    ks = [
        (0, (0, 0, 0), r, 0.35, (0, 0, 0), 0),
        (3, (0.0, -0.01, -0.02), r, 0.42, (0, 0, -0.012), -2),
        (6, (0.045, 0.01, 0.035), open_, 0.12, (0, 0, 0.015), 3),
        (9, (0.055, 0.015, 0.045), open_, 0.08, (0, 0, 0.012), 2),
        (12, (0.05, 0.012, 0.04), open_, 0.1, (0, 0, 0.008), 1),
        (15, (0.02, -0.005, -0.03), r, 0.42, (0, 0, -0.018), -3),
        (17, (0.01, 0.0, 0.008), r, 0.33, (0, 0, 0.004), 1),
        (20, (0, 0, 0), r, 0.35, (0, 0, 0), 0),
    ]
    for f, d, pose, c, rl, pitch in ks:
        key_hand('R', f, pos=add(r['pos'], d), fingers=pose['fingers'], palm=pose['palm'], curl=c)
        key_hand('L', f, pos=add(mirror(r['pos']), mirror(d)), fingers=mirror(pose['fingers']),
                 palm=mirror(pose['palm']), curl=c)
        key_root(f, rl, (pitch, 0, 0))
    return n


# --- holding and actions ------------------------------------------------------------------
HOLD_POTION = dict(pos=(0.25, 0.36, -0.18), fingers=(-1, 0.25, 0.35), palm=(-0.2, -1, 0), curl=0.8, thumb=0.35)
HOLD = dict(pos=(0.20, 0.37, -0.16), fingers=(-0.3, 1, 0.35), palm=(-0.4, 0.1, 1), curl=0.45, thumb=0.3)
MID = dict(fingers=(-0.3, 1, 0.35), palm=(-1, -0.1, 0.15))


def clip_grab():
    n = 30
    L = rest('L')
    r = REST_R
    h = HOLD
    toward = dict(fingers=(-0.2, 0.85, 0.5), palm=(-0.3, 0.5, -0.8))
    seq = [
        (0, r['pos'], r['fingers'], r['palm'], 0.35, (0, 0, 0), False),
        (3, add(r['pos'], (0.01, -0.02, -0.01)), r['fingers'], r['palm'], 0.3, (0, 0, 0), False),
        (9, (0.06, 0.50, -0.10), toward['fingers'], toward['palm'], 0.0, (0, 0.05, 0.10), True),
        (11, (0.05, 0.515, -0.105), toward['fingers'], toward['palm'], 0.0, (0, 0.06, 0.10), True),
        (13, (0.055, 0.505, -0.105), toward['fingers'], toward['palm'], 0.9, (0, 0.05, 0.10), True),
        (17, (0.13, 0.44, -0.14), MID['fingers'], MID['palm'], 0.6, (0, 0.02, 0.04), False),
        (22, (0.22, 0.355, -0.18), h['fingers'], h['palm'], 0.5, (0, 0, 0), False),
        (26, (0.19, 0.38, -0.15), h['fingers'], h['palm'], 0.45, (0, 0, 0), False),
        (30, h['pos'], h['fingers'], h['palm'], 0.45, (0, 0, 0), False),
    ]
    for f, p, fi, pa, c, sh, reach in seq:
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=c, thumb=c * 0.7, shoulder=sh,
                 pole=(0.9, 0.35, -0.15) if reach else None)
        lean = 9 <= f <= 17
        key_hand('L', f + (2 if 0 < f < n else 0), pos=add(L['pos'], (0.01 if lean else 0, 0.01 if lean else 0, -0.01 if lean else 0)),
                 fingers=L['fingers'], palm=L['palm'])
        key_root(f, (0, 0.012 if reach else 0, 0), (-2.5 if reach else 0, 0, 1.5 if reach else 0))
    return n


def _hold_loop(pose):
    n = 48
    L = rest('L')
    for f in range(0, n + 1, 6):
        b = S_(f, n)
        d = dict(pose)
        d['pos'] = add(d['pos'], (0.002 * b, 0.004 * b, 0.007 * b))
        key_hand('R', f, **d)
        key_hand('L', f, pos=add(L['pos'], (0, 0, 0.007 * S_(f, n, 0.1))), fingers=L['fingers'], palm=L['palm'])
        key_root(f, (0, 0, 0.003 * b), (1.0 * b, 0, 0))
    return n


def clip_hold():
    return _hold_loop(HOLD)


def clip_hold_potion():
    return _hold_loop(HOLD_POTION)


def clip_drink():
    n = 48
    L = rest('L')
    hp = HOLD_POTION
    seq = [
        (0, hp['pos'], hp['fingers'], hp['palm']),
        (10, (0.24, 0.31, -0.19), (-1, 0.1, 0.4), (-0.1, -1, 0.3)),
        (16, (0.24, 0.30, -0.20), (-0.9, -0.1, 0.6), (-0.1, -0.8, 0.6)),
        (33, (0.24, 0.295, -0.195), (-0.85, -0.15, 0.7), (-0.1, -0.75, 0.65)),
        (40, (0.22, 0.32, -0.19), (-1, 0.2, 0.35), (-0.15, -1, 0.1)),
        (48, hp['pos'], hp['fingers'], hp['palm']),
    ]
    for f, p, fi, pa in seq:
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=0.8, thumb=0.35)
        key_hand('L', f, pos=add(L['pos'], (0, 0, -0.02 if 10 <= f <= 33 else 0)), fingers=L['fingers'], palm=L['palm'])
        tilt = 6 if 16 <= f <= 33 else (2 if f in (10, 40) else 0)
        key_root(f, (0, 0, 0), (tilt, 0, 0))
    return n


def clip_throw():
    n = 34
    L = rest('L')
    hp = HOLD_POTION
    r = REST_R
    seq = [
        (0, hp['pos'], hp['fingers'], hp['palm'], 0.8, (0, 0, 0)),
        (8, (0.19, 0.27, -0.11), (-0.3, 0.3, 1), (-1, -0.3, 0), 0.8, (2, 0, -6)),
        (11, (0.18, 0.29, -0.10), (-0.3, 0.35, 1), (-1, -0.3, 0), 0.8, (2, 0, -7)),
        (14, (0.12, 0.48, -0.08), (-0.1, 1, 0.2), (-0.2, 0, -1), 0.05, (-3, 0, 5)),
        (18, (0.08, 0.44, -0.22), (0, 1, -0.3), (-0.3, -0.2, -1), 0.1, (-4, 0, 6)),
        (25, (0.24, 0.36, -0.21), r['fingers'], r['palm'], 0.3, (0, 0, 1)),
        (34, r['pos'], r['fingers'], r['palm'], 0.35, (0, 0, 0)),
    ]
    for f, p, fi, pa, c, rr in seq:
        sh = {8: (0, 0, 0.06), 11: (0, 0, 0.06), 14: (0, 0.04, 0.08), 18: (0, 0.03, 0.04)}.get(f, (0, 0, 0))
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=c, thumb=c * 0.75, shoulder=sh,
                 pole=(0.9, 0.35, -0.15) if 14 <= f <= 18 else None)
        lo = (-0.02, 0.04, 0.03) if 8 <= f <= 11 else ((0.02, -0.03, -0.02) if 14 <= f <= 18 else (0, 0, 0))
        key_hand('L', f, pos=add(L['pos'], lo), fingers=L['fingers'], palm=L['palm'])
        key_root(f, (0, 0, 0), rr)
    return n


STIR_CENTRE = Vector((0.05, 0.60, -0.01))
STIR_BOWL = STIR_CENTRE + Vector((-0.07, 0.24, -0.32))
STIR_RADIUS = 0.07


def clip_stir():
    """Hammer grip on grip_R, the fist draws a horizontal circle above the ladle bowl (one turn, 48 frames)."""
    n = 48
    L = rest('L')
    hand_rest = B[IKH['R']].matrix_local.to_3x3()
    grip_off = B['grip_R'].head_local - B[HAND['R']].head_local
    for k in range(9):
        f = k * 6
        ang = 2 * math.pi * k / 8
        grip = STIR_CENTRE + Vector((math.cos(ang), math.sin(ang), 0)) * STIR_RADIUS
        x = (grip - STIR_BOWL).normalized()
        y = Vector((-0.5, 0.8, 0.0))
        y = (y - y.project(x)).normalized()
        z = x.cross(y)
        rot = hand_matrix('R', (0, 0, 0), y, z).to_3x3() @ hand_rest.inverted()
        wrist = grip - rot @ grip_off
        key_hand('R', f, pos=wrist - POS_OFFSET, fingers=y, palm=z, curl=1.0, thumb=0.9,
                 shoulder=(0, 0.10, 0.25), pole=(0.9, 0.2, -0.3))
        key_hand('L', f, pos=add(L['pos'], (-0.06, 0.0, 0.006 * math.sin(ang))), fingers=L['fingers'], palm=L['palm'])
        key_root(f, (0, 0, 0), (0, 0, 0))
    return n


def clip_pickup_ground():
    n = 44
    L = rest('L')
    r = REST_R
    h = HOLD
    down = dict(fingers=(-0.1, 0.6, -0.8), palm=(-0.2, 0.3, -1))
    seq = [
        (0, r['pos'], r['fingers'], r['palm'], 0.35, (0, 0, 0), (0, 0, 0), False),
        (4, add(r['pos'], (0.01, -0.01, 0.015)), r['fingers'], r['palm'], 0.3, (0, 0, 0.005), (1, 0, 0), False),
        (10, (0.10, 0.46, -0.16), down['fingers'], down['palm'], 0.0, (0, 0.02, -0.02), (-3, 0, 0), True),
        (13, (0.08, 0.48, -0.19), down['fingers'], down['palm'], 0.0, (0, 0.03, -0.03), (-4, 0, 0), True),
        (16, (0.08, 0.475, -0.18), down['fingers'], down['palm'], 0.9, (0, 0.03, -0.025), (-4, 0, 0), True),
        (21, (0.12, 0.43, -0.20), MID['fingers'], MID['palm'], 0.6, (0, 0.015, -0.01), (-2, 0, 0), False),
        (28, (0.215, 0.355, -0.135), h['fingers'], h['palm'], 0.5, (0, 0, 0.006), (2, 0, 0), False),
        (34, (0.19, 0.38, -0.155), h['fingers'], h['palm'], 0.45, (0, 0, 0), (0, 0, 0), False),
        (44, h['pos'], h['fingers'], h['palm'], 0.45, (0, 0, 0), (0, 0, 0), False),
    ]
    for f, p, fi, pa, c, rl, rr, reach in seq:
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=c, thumb=c * 0.7, shoulder=(0, 0.03, 0.0) if reach else (0, 0, 0))
        lo = (-0.04, 0.0, -0.015) if 10 <= f <= 21 else (0, 0, 0)
        key_hand('L', f + (2 if 0 < f < n else 0), pos=add(L['pos'], lo), fingers=L['fingers'], palm=L['palm'])
        key_root(f, rl, rr)
    return n


GUARD = dict(pos=(0.21, 0.33, -0.16), fingers=(-0.5, 0.8, 0.7), palm=(-1, 0, -0.2))


def _punch(side):
    n = 20
    other = 'L' if side == 'R' else 'R'

    def m(v):
        return tuple(v) if side == 'R' else mirror(v)
    g = GUARD
    seq = [
        (0, g['pos'], g['fingers'], g['palm'], (0, 0, 0)),
        (3, (0.23, 0.29, -0.15), g['fingers'], g['palm'], (0, 0, -3)),
        (6, (0.10, 0.45, -0.04), (-0.3, 1, 0.45), (-0.3, 0, -1), (-1, 0, 5)),
        (8, (0.10, 0.445, -0.045), (-0.3, 1, 0.45), (-0.3, 0, -1), (-1, 0, 5)),
        (12, (0.22, 0.30, -0.17), g['fingers'], g['palm'], (0.5, 0, -1.5)),
        (15, (0.205, 0.34, -0.155), g['fingers'], g['palm'], (0, 0, 0.5)),
        (20, g['pos'], g['fingers'], g['palm'], (0, 0, 0)),
    ]
    for f, p, fi, pa, rr in seq:
        hit = 6 <= f <= 8
        sh = (0, 0.04, 0.12) if hit else (0, 0, 0)
        key_hand(side, f, pos=m(p), fingers=m(fi), palm=m(pa), curl=1.0, thumb=0.9, shoulder=m(sh) if side == 'R' else sh,
                 pole=m((0.9, 0.3, -0.3)) if hit else None)
        og = (0, -0.015, 0) if hit else (0, 0, 0)
        key_hand(other, f, pos=add(m(mirror(g['pos'])), og), fingers=m(mirror(g['fingers'])),
                 palm=m(mirror(g['palm'])), curl=1.0, thumb=0.9)
        key_root(f, (0, 0.01 if hit else 0, 0), (rr[0], 0, rr[2] if side == 'R' else -rr[2]))
    return n


def clip_punch():
    return _punch('R')


def clip_punch_left():
    return _punch('L')


# --- grimoire ---------------------------------------------------------------------------------
BOOK_REST = Matrix.Translation((0, 0.30, -0.62)) @ Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
BOOK_KEYS = ('p', 'pitch', 'yaw', 'roll', 'L', 'R', 'C1', 'C2', 'F1', 'F2', 'FS')
BOOK_GRIPS = {
    'edgeR': ('Grimoire_CoverR', (0.168, -0.035, -0.038), (-0.55, 0.85, 0.0), (0.1, 0.0, 1.0)),
    'edgeL': ('Grimoire_CoverL', (-0.168, -0.035, -0.038), (0.55, 0.85, 0.0), (-0.1, 0.0, 1.0)),
    'spineL': ('Grimoire_CoverR', (0.022, -0.035, -0.038), (0.55, 0.85, 0.0), (-0.1, 0.0, 1.0)),
}
BOOK_IDLE = dict(p=(0.0, 0.41, -0.012), pitch=14, yaw=0, roll=0, L=8, R=-8, C1=70, C2=10, F1=-8, F2=0, FS=0)
BOOK_LOW = dict(BOOK_IDLE, p=(-0.06, 0.30, -0.44), pitch=55, roll=-8, L=180, R=0, C1=-90, C2=-90)
CLOSED_DX = -0.09


def _ease(t):
    return t * t * (3 - 2 * t)


def book_track(keys, f):
    for (f0, a), (f1, b) in zip(keys, keys[1:]):
        if f0 <= f <= f1:
            t = _ease((f - f0) / (f1 - f0)) if f1 > f0 else 1.0
            out = {}
            for k in BOOK_KEYS:
                out[k] = Vector(a[k]).lerp(Vector(b[k]), t) if k == 'p' else a[k] + (b[k] - a[k]) * t
            return out
    return book_track(keys, keys[-1][0]) if f > keys[-1][0] else book_track(keys, keys[0][0])


def book_matrix(s):
    R = (Matrix.Rotation(math.radians(s['yaw']), 4, 'Z') @ Matrix.Rotation(math.radians(-s['pitch']), 4, 'X')
         @ Matrix.Rotation(math.radians(s['roll']), 4, 'Y'))
    return Matrix.Translation(Vector(s['p'])) @ R @ BOOK_REST.to_3x3().to_4x4()


def _hinge(a):
    return Quaternion((0, 1, 0), math.radians(a))


def book_bases(s):
    sock = B['book_socket'].matrix_local.inverted() @ book_matrix(s)
    fs = max(s['FS'], 1e-4)
    return {
        'book_socket': sock,
        'Grimoire_CoverL': _hinge(s['L']).to_matrix().to_4x4(),
        'Grimoire_CoverR': _hinge(s['R']).to_matrix().to_4x4(),
        'Grimoire_Spine': _hinge((s['L'] + s['R']) / 2).to_matrix().to_4x4(),
        'Grimoire_Flip1': _hinge(s['F1']).to_matrix().to_4x4() @ Matrix.Diagonal((fs, fs, fs, 1)),
        'Grimoire_Flip2': _hinge(s['F2']).to_matrix().to_4x4(),
        'Grimoire_Clasp1': _hinge(s['C1']).to_matrix().to_4x4(),
        'Grimoire_Clasp2': _hinge(s['C2']).to_matrix().to_4x4(),
    }


def bone_pose_matrix(name, bases, cache=None):
    cache = {} if cache is None else cache
    if name in cache:
        return cache[name]
    b = B[name]
    basis = bases.get(name, Matrix.Identity(4))
    if b.parent is None or b.parent.name == 'root':
        m = b.matrix_local @ basis
    else:
        m = bone_pose_matrix(b.parent.name, bases, cache) @ b.parent.matrix_local.inverted() @ b.matrix_local @ basis
    cache[name] = m
    return m


def grip_target(side, grip, bases):
    bone, p, fi, pa = BOOK_GRIPS[grip]
    m = bone_pose_matrix(bone, bases) @ B[bone].matrix_local.inverted() @ BOOK_REST
    r3 = m.to_3x3()
    fingers = (r3 @ Vector(fi)).normalized()
    palm = (r3 @ Vector(pa)).normalized()
    contact = m @ Vector(p)
    rot = hand_matrix(side, (0, 0, 0), fingers, palm).to_3x3() @ B[IKH[side]].matrix_local.to_3x3().inverted()
    off = B[f'hand_{side}_socket'].head_local - B[HAND[side]].head_local
    return contact - rot @ off, fingers, palm


def _blend_grip(side, a, b, t, bases):
    pa, fa, na = grip_target(side, a, bases)
    if b is None or t <= 0:
        return pa, fa, na
    pb_, fb, nb = grip_target(side, b, bases)
    t = _ease(min(t, 1.0))
    qa = _frame(fa, na).to_quaternion()
    qb = _frame(fb, nb).to_quaternion()
    m = qa.slerp(qb, t).to_matrix()
    return pa.lerp(pb_, t), m.col[0], m.col[1]


def key_book_clip(n, keys, hands):
    for f in range(n + 1):
        s = book_track(keys, f)
        bases = book_bases(s)
        for name, m in bases.items():
            pb = PB[name]
            pb.matrix_basis = m
            pb.keyframe_insert('location', frame=f)
            pb.keyframe_insert('scale', frame=f)
            _key_q(pb, f)
        for side, (ga, gb, t, curl, thumb, off) in hands(f).items():
            pos, fi, pa = _blend_grip(side, ga, gb, t, bases)
            key_hand(side, f, pos=pos + Vector(off) - POS_OFFSET, fingers=fi, palm=pa, curl=curl, thumb=thumb)
        key_root(f)
    return n


def _bk(base, **over):
    d = dict(base)
    d.update(over)
    return d


def _ramp(f, f0, f1):
    return min(max((f - f0) / (f1 - f0), 0.0), 1.0)


HOLD_CURL, HOLD_THUMB = 0.12, 0.85
CLOSED_IN_VIEW = _bk(BOOK_IDLE, p=(CLOSED_DX, 0.43, -0.02), pitch=16, L=180, R=0, C1=-90, C2=-90)


def clip_book_open():
    n = 46
    keys = [
        (0, BOOK_LOW),
        (12, _bk(CLOSED_IN_VIEW, p=(CLOSED_DX, 0.42, -0.03), pitch=20, roll=2)),
        (15, CLOSED_IN_VIEW),
        (18, _bk(CLOSED_IN_VIEW, C1=-20, C2=-40)),
        (21, _bk(CLOSED_IN_VIEW, C1=50, C2=10, L=172)),
        (33, _bk(BOOK_IDLE, p=(-0.005, 0.41, -0.014), L=2, R=-6, roll=-1)),
        (38, _bk(BOOK_IDLE, L=10, R=-9, pitch=15)),
        (46, BOOK_IDLE),
    ]

    def hands(f):
        t = _ramp(f, 17, 28)
        lift = 0.035 * math.sin(math.pi * t)
        return {
            'R': ('edgeR', None, 0, HOLD_CURL, HOLD_THUMB - (0.35 * math.sin(math.pi * _ramp(f, 14, 21))), (0, 0, 0)),
            'L': ('spineL', 'edgeL', t, HOLD_CURL, HOLD_THUMB, (0, lift, 0)),
        }
    return key_book_clip(n, keys, hands)


def clip_book_idle():
    n = 60
    keys = []
    for f in range(0, n + 1, 5):
        b = S_(f, n)
        keys.append((f, _bk(BOOK_IDLE, p=add(BOOK_IDLE['p'], (0.0015 * S_(f, n, 0.3), 0.002 * b, 0.004 * b)),
                            pitch=BOOK_IDLE['pitch'] + 0.8 * S_(f, n, 0.15), roll=0.5 * S_(f, n, 0.4),
                            L=BOOK_IDLE['L'] + 0.8 * b, R=BOOK_IDLE['R'] - 0.8 * b)))

    def hands(f):
        return {s: ('edge' + s, None, 0, HOLD_CURL, HOLD_THUMB, (0, 0, 0)) for s in 'LR'}
    return key_book_clip(n, keys, hands)


def clip_book_flip():
    n = 32
    I = BOOK_IDLE
    keys = [
        (0, I), (1, I),
        (2, _bk(I, FS=1)),
        (5, _bk(I, FS=1, F1=-13, F2=-22)),
        (9, _bk(I, FS=1, F1=-45, F2=-18, yaw=-0.6)),
        (15, _bk(I, FS=1, F1=-105, F2=30, yaw=-1.0)),
        (21, _bk(I, FS=1, F1=-155, F2=22, yaw=-0.6, roll=0.5)),
        (25, _bk(I, FS=1, F1=-173, F2=-2, L=7)),
        (28, _bk(I, FS=1, F1=-172, F2=1)),
        (29, _bk(I, FS=1, F1=-172, F2=0)),
        (30, _bk(I, FS=0, F1=-172, F2=0)),
        (32, I),
    ]

    def hands(f):
        lift = math.sin(math.pi * _ramp(f, 1, 11))
        return {
            'R': ('edgeR', None, 0, HOLD_CURL, HOLD_THUMB - 0.45 * lift, (-0.008 * lift, -0.006 * lift, 0.006 * lift)),
            'L': ('edgeL', None, 0, HOLD_CURL, HOLD_THUMB, (0, 0, 0.003 * math.sin(math.pi * _ramp(f, 20, 30)))),
        }
    return key_book_clip(n, keys, hands)


def clip_book_close():
    n = 44
    I = BOOK_IDLE
    keys = [
        (0, I),
        (4, _bk(I, L=14, yaw=0.8)),
        (13, _bk(I, p=(-0.03, 0.415, -0.014), L=100, R=-4, yaw=1.5)),
        (19, _bk(CLOSED_IN_VIEW, L=182, C1=40, C2=0)),
        (21, _bk(CLOSED_IN_VIEW, L=177, C1=-10, C2=-30)),
        (24, _bk(CLOSED_IN_VIEW, C1=-92, C2=-88)),
        (27, CLOSED_IN_VIEW),
        (40, BOOK_LOW),
        (44, BOOK_LOW),
    ]

    def hands(f):
        t = _ramp(f, 3, 15)
        lift = 0.035 * math.sin(math.pi * t)
        return {
            'R': ('edgeR', None, 0, HOLD_CURL, HOLD_THUMB, (0, 0, 0)),
            'L': ('edgeL', 'spineL', t, HOLD_CURL, HOLD_THUMB, (0, lift, 0)),
        }
    return key_book_clip(n, keys, hands)


CLIPS = [
    ('fp_idle', clip_idle), ('fp_walk', clip_walk), ('fp_run', clip_run), ('fp_jump', clip_jump),
    ('fp_hold', clip_hold), ('fp_hold_potion', clip_hold_potion), ('fp_grab', clip_grab),
    ('fp_pickup_ground', clip_pickup_ground), ('fp_throw', clip_throw), ('fp_drink', clip_drink),
    ('fp_stir', clip_stir), ('fp_punch', clip_punch), ('fp_punch_left', clip_punch_left),
    ('fp_book_open', clip_book_open), ('fp_book_idle', clip_book_idle), ('fp_book_flip', clip_book_flip),
    ('fp_book_close', clip_book_close),
]
BOOK_CLIPS = {'fp_book_open', 'fp_book_idle', 'fp_book_flip', 'fp_book_close'}
BOOK_POSE_BONES = [n for n in BOOK_BONES]

# ---------------------------------------------------------------------------------------------
# 7. Build the clips. Every clip keys every animated bone (book bones at rest outside book clips),
#    so blending in three.js never leaves a bone stuck in another clip's pose.
# ---------------------------------------------------------------------------------------------
BOOK_HIDDEN = BOOK_LOW   # closed and out of frame below the camera
CLIP_LEN = {}
ad = rig.animation_data
for name, fn in CLIPS:
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    ad.action = act
    _LAST_Q.clear()
    for pb in PB:
        pb.matrix_basis = Matrix.Identity(4)
    n = fn()
    if name not in BOOK_CLIPS:
        bases = book_bases(book_track([(0, BOOK_HIDDEN), (1, BOOK_HIDDEN)], 0))
        for f in (0, n):
            for bn, m in bases.items():
                pb = PB[bn]
                pb.matrix_basis = m
                pb.keyframe_insert('location', frame=f)
                pb.keyframe_insert('scale', frame=f)
                _key_q(pb, f)
    CLIP_LEN[name] = n
    act.frame_range = (0, n)
    if hasattr(act, 'use_frame_range'):
        act.use_frame_range = True
    ad.action = None
for pb in PB:
    pb.matrix_basis = Matrix.Identity(4)

# ---------------------------------------------------------------------------------------------
# 8. POVCam in the game camera space: eye at the origin, looking +Y, 75 deg vertical at 16:9
# ---------------------------------------------------------------------------------------------
cam = bpy.data.objects.get('Camera') or bpy.data.objects.get('POVCam')
cam.name = 'POVCam'
cam.data.name = 'POVCam'
cam.constraints.clear()
cam.parent = None
cam.matrix_world = Matrix.Translation((0, 0, 0)) @ Matrix.Rotation(math.pi / 2, 4, 'X')
cam.data.sensor_fit = 'VERTICAL'
cam.data.lens_unit = 'FOV'
cam.data.angle_y = math.radians(75)
cam.data.clip_start = 0.01
cam.data.clip_end = 10
sc.camera = cam
sc.render.resolution_x, sc.render.resolution_y = 1280, 720

w = sc.world or bpy.data.worlds.new('World')
sc.world = w
w.use_nodes = True
bg = w.node_tree.nodes.get('Background')
bg.inputs[0].default_value = (0.32, 0.36, 0.42, 1)
bg.inputs[1].default_value = 1.0
sun = bpy.data.objects.get('KeySun')
if not sun:
    l = bpy.data.lights.new('KeySun', 'SUN')
    l.energy = 3.0
    l.color = (1, 0.95, 0.88)
    sun = bpy.data.objects.new('KeySun', l)
    sc.collection.objects.link(sun)
sun.rotation_euler = (math.radians(50), math.radians(10), math.radians(200))
sc.render.engine = 'BLENDER_EEVEE'
sc.view_settings.view_transform = 'Standard'

# ---------------------------------------------------------------------------------------------
# 9. GLB: ArmsRig, ArmsMesh, Grimoire + pages, the 17 fp_* clips, plain materials
# ---------------------------------------------------------------------------------------------
def export_glb():
    for o in GRIM:
        bpy.data.objects[o].hide_set(False)
        bpy.data.objects[o].hide_viewport = False
    swapped = []
    for (n, i), m in EXPORT_MATS.items():
        slot = bpy.data.objects[n].material_slots[i]
        swapped.append((slot, slot.material))
        slot.material = m
    bpy.ops.object.select_all(action='DESELECT')
    for o in [rig, mesh] + [bpy.data.objects[n] for n in GRIM]:
        o.select_set(True)
    bpy.context.view_layer.objects.active = rig
    rig.animation_data.action = None
    bpy.ops.export_scene.gltf(filepath=GLB, export_format='GLB', use_selection=True, export_animations=True,
                              export_animation_mode='ACTIONS', export_def_bones=False, export_force_sampling=True,
                              export_skins=True, export_yup=True, export_apply=False,
                              export_frame_range=False, export_anim_single_armature=True)
    for slot, m in swapped:
        slot.material = m


export_glb()

# ---------------------------------------------------------------------------------------------
# 10. Review set-up: REVIEW_all solo track, stand-in props and grimoire visible only when needed
# ---------------------------------------------------------------------------------------------
GAP = 8
tr = ad.nla_tracks.new()
tr.name = 'REVIEW_all'
t = 1
spans = {}
for i, (name, _) in enumerate(CLIPS, 1):
    a = bpy.data.actions[name]
    st = tr.strips.new(f'{i:02d} {name}', t, a)
    st.extrapolation = 'HOLD_FORWARD'
    spans[name] = (int(st.frame_start), int(st.frame_end))
    sc.timeline_markers.new(f'{i:02d} {name}', frame=int(st.frame_start))
    t = int(st.frame_end) + GAP
tr.strips[0].extrapolation = 'HOLD'
tr.is_solo = True
sc.frame_start = 1
sc.frame_end = int(tr.strips[-1].frame_end)

INGREDIENT = ['Prop_Ingredient']
VIAL = ['Prop_Fiole', 'Prop_Fiole_Liquide', 'Prop_Fiole_Bouchon']
REVIEW_PROPS = {
    'fp_hold': (INGREDIENT, 0, None),
    'fp_grab': (INGREDIENT, 13, None),
    'fp_pickup_ground': (INGREDIENT, 16, None),
    'fp_throw': (INGREDIENT, 0, 14),
    'fp_hold_potion': (VIAL, 0, None),
    'fp_drink': (VIAL, 0, None),
    'fp_stir': (['Prop_Louche', 'Prop_Chaudron'], 0, None),
}
for name, (objs, on, off) in list(REVIEW_PROPS.items()) + [(c, (GRIM, 0, None)) for c in BOOK_CLIPS]:
    pass
vis = {}
for name, (objs, on, off) in REVIEW_PROPS.items():
    for o in objs:
        vis.setdefault(o, []).append((spans[name][0] + on, spans[name][1] if off is None else spans[name][0] + off))
for o in GRIM:
    vis[o] = [spans[c] for c in BOOK_CLIPS]
for o, ranges in vis.items():
    ob = bpy.data.objects[o]
    ob.animation_data_clear()
    keys = [(0, True)]
    for a, b in sorted(ranges):
        keys += [(a, False), (b + 1, True)]
    for f, hidden in keys:
        ob.hide_viewport = ob.hide_render = hidden
        ob.keyframe_insert('hide_viewport', frame=f)
        ob.keyframe_insert('hide_render', frame=f)

sc.frame_set(1)
bpy.ops.wm.save_as_mainfile(filepath=BLEND)

# ---------------------------------------------------------------------------------------------
# 11. Labelled contact sheets from POVCam
# ---------------------------------------------------------------------------------------------
def label_obj():
    cu = bpy.data.curves.new('ClipLabel', 'FONT')
    cu.size = 0.012
    cu.align_x = 'LEFT'
    o = bpy.data.objects.new('ClipLabel', cu)
    sc.collection.objects.link(o)
    o.parent = cam
    o.location = (-0.115, 0.054, -0.1)   # top-left corner of the frame, 10 cm in front of the eye
    m = bpy.data.materials.new('LabelMat')
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    em = nt.nodes.new('ShaderNodeEmission')
    em.inputs[0].default_value = (1, 1, 1, 1)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    nt.links.new(em.outputs[0], out.inputs[0])
    cu.materials.append(m)
    return o


LABEL = label_obj()
W, H = 640, 360


def sheet(entries, cols, path):
    sc.render.resolution_x, sc.render.resolution_y = W, H
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    tiles = []
    for clip, cf, text in entries:
        LABEL.data.body = text
        sc.frame_set(spans[clip][0] + cf)
        p = os.path.join(TMP, f'{clip}_{cf}.png')
        sc.render.filepath = p
        bpy.ops.render.render(write_still=True)
        tiles.append(p)
    rows = (len(tiles) + cols - 1) // cols
    px = [0.12] * (W * cols * H * rows * 4)
    for idx, p in enumerate(tiles):
        im = bpy.data.images.load(p)
        src = list(im.pixels)
        cx, cy = idx % cols, rows - 1 - idx // cols
        for y in range(H):
            d = ((cy * H + y) * W * cols + cx * W) * 4
            px[d:d + W * 4] = src[y * W * 4:(y + 1) * W * 4]
        bpy.data.images.remove(im)
    out = bpy.data.images.new('sheet', W * cols, H * rows, alpha=True)
    out.pixels = px
    out.filepath_raw = path
    out.file_format = 'PNG'
    out.save()
    bpy.data.images.remove(out)


sheet([
    ('fp_idle', 20, 'fp_idle'), ('fp_walk', 6, 'fp_walk'), ('fp_run', 4, 'fp_run'), ('fp_jump', 9, 'fp_jump'),
    ('fp_hold', 10, 'fp_hold + ingredient'), ('fp_hold_potion', 10, 'fp_hold_potion + fiole'),
    ('fp_grab', 13, 'fp_grab @0.43s'), ('fp_pickup_ground', 16, 'fp_pickup_ground @0.53s'),
    ('fp_throw', 11, 'fp_throw (arme)'), ('fp_drink', 33, 'fp_drink @1.1s'),
    ('fp_stir', 24, 'fp_stir @0.8s + louche'), ('fp_punch', 6, 'fp_punch @0.2s'),
], 4, os.path.join(DOCS, 'sheet_loco_hold_actions.png'))
sheet([
    ('fp_book_open', 33, 'fp_book_open @1.1s'), ('fp_book_idle', 20, 'fp_book_idle'),
    ('fp_book_flip', 15, 'fp_book_flip (mi-page)'), ('fp_book_close', 22, 'fp_book_close'),
], 2, os.path.join(DOCS, 'sheet_grimoire.png'))
bpy.data.objects.remove(LABEL, do_unlink=True)
sc.render.resolution_x, sc.render.resolution_y = 1280, 720
sc.frame_set(1)
bpy.ops.wm.save_as_mainfile(filepath=BLEND)

info = dict(scale=S, clips={n: dict(frames=CLIP_LEN[n], sec=round(CLIP_LEN[n] / FPS, 3)) for n, _ in CLIPS},
            bones=len(rig.data.bones), deform=sum(b.use_deform for b in rig.data.bones),
            sockets={n: [round(x, 3) for x in B[n].head_local] for n in ('hand_R_socket', 'grip_R', 'hand_L_socket')},
            rest_palm={s: [round(x, 3) for x in REST_PALM[s]] for s in SIDES})
with open(os.path.join(TMP, 'info.json'), 'w') as fh:
    json.dump(info, fh, indent=1)
print('PSX_GAME_DONE', json.dumps(info))
