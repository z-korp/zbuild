"""Build the PSX first-person arms as a drop-in game viewmodel (src/viewmodel.js contract).

Run in background Blender on the raw CC0 pack (Drillimpact, PSX First Person Arms Free):

    blender -b preview/characters/3d/psx_arms_raw/arms_rig.blend \
        -P docs/blender-psx-arms-preview/build_psx_game_anims.py -- [apprenti.blend] [apprenti_fp.glb]

Outputs:
  preview/characters/3d/psx_arms_peak.blend   review file (POVCam, solo NLA track REVIEW_all, stand-in props)
  preview/characters/3d/psx_arms_peak.glb     game file: ArmsRig + ArmsMesh + Grimoire and its 4 pages,
                                              the 17 fp_* clips, sockets hand_R_socket and grip_R
  docs/blender-psx-arms-preview/sheet_loco_hold_actions.png, sheet_grimoire.png   labelled contact sheets

Placement: the pack keeps its native scale and framing. The rig is moved (never scaled) so the pack's own
camera bone lands on the game camera: eye at the origin looking +Y in Blender (-Z in glTF), +Z up, +X right,
75 deg vertical FOV as in src/viewmodel.js.

Animation: every clip is baked to plain FK keys on every frame, in camera space. Poses come from the pack's
own clips (relax, guard_idle, knife_idle, grab.R, jab.R / jab.L) evaluated through the pack's IK, with the
pack's camera-bone motion folded into the arms. fp_idle, fp_punch, fp_punch_left and fp_grab are the native
clips retimed to the game's key moments; the others are built from native poses (right hand placed by its
socket, left hand left on the native relax pose). The IK constraints are removed once everything is baked.
"""
import bpy
import math
import os
import re
import sys
import json
from mathutils import Matrix, Quaternion, Vector

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
APPRENTI = ARGS[0] if ARGS else r"C:\Users\picho\orca\workspaces\zfusion\alchimie-characters-claude\preview\characters\3d\apprenti.blend"
D3 = os.path.dirname(os.path.dirname(bpy.data.filepath))           # preview/characters/3d
BASE = os.path.dirname(os.path.dirname(os.path.dirname(D3)))
APPRENTI_GLB = ARGS[1] if len(ARGS) > 1 else os.path.join(BASE, 'public', 'models', 'apprenti_fp.glb')
BLEND = os.path.join(D3, 'psx_arms_peak.blend')
GLB = os.path.join(D3, 'psx_arms_peak.glb')
DOCS = os.path.join(BASE, 'docs', 'blender-psx-arms-preview')
TMP = os.path.join(os.environ.get('TEMP', '/tmp'), 'psx_game_frames')
os.makedirs(TMP, exist_ok=True)
os.makedirs(DOCS, exist_ok=True)

FPS = 30
sc = bpy.context.scene
sc.render.fps = FPS
rig = bpy.data.objects['ArmsRig']
mesh = bpy.data.objects['ArmsMesh']
cam = bpy.data.objects['Camera']
knife = bpy.data.objects['knife_dummy']
PB = rig.pose.bones
SIDES = ('L', 'R')
ad = rig.animation_data
for t in list(ad.nla_tracks):
    ad.nla_tracks.remove(t)
ad.action = None


def assign(act):
    ad.action = act
    if act is not None and hasattr(ad, 'action_slot') and act.slots:
        ad.action_slot = act.slots[0]


def finger_bones(s):
    return [b.name for b in rig.data.bones if b.name.endswith('.' + s) and b.name.startswith(('f_', 'thumb.', 'palm.'))]


# ---------------------------------------------------------------------------------------------
# 1. Placement: the pack's camera bone (+ the POVCam offset it carries) becomes the game camera
# ---------------------------------------------------------------------------------------------
assign(bpy.data.actions['relax'])
sc.frame_set(1)
bpy.context.view_layer.update()
CAMREL = (rig.matrix_world @ PB['camera'].matrix).inverted() @ cam.matrix_world
assign(None)
for pb in PB:
    pb.matrix_basis = Matrix.Identity(4)
bpy.context.view_layer.update()
D = Matrix.Rotation(math.pi / 2, 4, 'X')           # camera at the origin looking +Y, +Z up
pov_rest = rig.matrix_world @ rig.data.bones['camera'].matrix_local @ CAMREL
T = D @ pov_rest.inverted()
for c in list(knife.constraints):
    knife.constraints.remove(c)
for o in (rig, mesh):
    o.matrix_world = T @ o.matrix_world
bpy.ops.object.select_all(action='DESELECT')
for o in (rig, mesh):
    o.select_set(True)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
bpy.context.view_layer.update()
B = rig.data.bones
C_REST = B['camera'].matrix_local.copy()
CAM_FIX = C_REST.inverted() @ D                      # camera bone frame -> view frame (rest)

# ---------------------------------------------------------------------------------------------
# 2. Native pose sampling, camera-corrected
# ---------------------------------------------------------------------------------------------
_NATIVE = {}


def native_bases(action, f):
    """matrix_basis of every bone in native clip `action` at (fractional) frame f."""
    key = (action, round(f, 3))
    if key not in _NATIVE:
        assign(bpy.data.actions[action])
        fi = int(math.floor(f))
        sc.frame_set(fi, subframe=f - fi)
        _NATIVE[key] = {pb.name: pb.matrix_basis.copy() for pb in PB}
        assign(None)
    return _NATIVE[key]


def to_locals(vis):
    """Armature-space visual matrices -> FK matrix_basis per bone."""
    out = {}
    for b in B:
        v = vis[b.name]
        if b.parent:
            out[b.name] = b.matrix_local.inverted() @ b.parent.matrix_local @ vis[b.parent.name].inverted() @ v
        else:
            out[b.name] = b.matrix_local.inverted() @ v
    return out


def rot_only(m):
    r = m.to_3x3().normalized().to_4x4()
    return r


def native_ctrl(action, f, side):
    """Camera-space control of one hand in a native pose: wrist matrix, elbow pole, finger rotations."""
    bases = native_bases(action, f)
    for pb in PB:
        pb.matrix_basis = bases[pb.name]
    bpy.context.view_layer.update()
    cc_inv = C_REST @ PB['camera'].matrix.inverted()
    hand = cc_inv @ PB[f'hand.{side}'].matrix
    pole = cc_inv @ PB[f'elbowIK.{side}'].matrix
    return dict(H=Matrix.Translation(hand.translation) @ rot_only(hand), pole=pole.translation.copy(),
                fingers={n: bases[n].to_quaternion() for n in finger_bones(side)},
                shoulder=bases[f'shoulder.{side}'].copy())


# finger sets sampled from the pack
def finger_set(action, f):
    b = native_bases(action, f)
    return {n: b[n].to_quaternion() for s in SIDES for n in finger_bones(s)}


FLAT = {n: Quaternion() for s in SIDES for n in finger_bones(s)}
RELAX = finger_set('relax', 30)
FIST = finger_set('guard_idle', 1)
KNIFE = finger_set('knife_idle', 1)


def find_peak(action, side, lo, hi):
    """Frame of a native clip where the hand is furthest in front of the camera."""
    best = None
    for f in range(lo, hi + 1):
        c = native_ctrl(action, f, side)
        y = c['H'].translation.y
        if best is None or y > best[1]:
            best = (f, y)
    return best[0]


JAB_R = find_peak('jab.R', 'R', 1, 30)
JAB_L = find_peak('jab.L', 'L', 1, 30)
GRAB_F = find_peak('grab.R', 'R', 1, 22)
GRAB = finger_set('grab.R', min(GRAB_F + 2, 22))


def fingers_blend(a, b, t):
    return {n: a[n].slerp(b[n], t) for n in a}


# ---------------------------------------------------------------------------------------------
# 3. Grip from the pack's knife (hammer grip of knife_idle): +Y towards the blade = thumb side
# ---------------------------------------------------------------------------------------------
nb = native_bases('knife_idle', 1)
for pb in PB:
    pb.matrix_basis = nb[pb.name]
bpy.context.view_layer.update()
km = knife.matrix_world.copy()
kax = km.to_3x3().col[1].normalized()
kc = km.translation.copy()
hv = PB['hand.R'].matrix.copy()
palm_c = sum((PB[f'palm.0{i}.R'].head + PB[f'palm.0{i}.R'].tail for i in (1, 2, 3, 4)), Vector()) / 8
fist_c = (palm_c + PB['f_middle.02.R'].head) / 2
gp = kc + kax * (fist_c - kc).dot(kax)
half = max((Vector(v) - Vector()).length for v in knife.bound_box) and (Vector(knife.bound_box[6]) - Vector(knife.bound_box[0])).y / 2
ends = [kc + kax * half * km.to_scale().y, kc - kax * half * km.to_scale().y]
blade = max(ends, key=lambda e: (e - gp).length)
gy = (blade - gp).normalized()
gz = (PB['f_middle.02.R'].head - palm_c)
gz = (gz - gy * gz.dot(gy)).normalized()
G = Matrix((gy.cross(gz), gy, gz)).transposed().to_4x4()
G.translation = gp
GRIP_REL = hv.inverted() @ G                      # grip in the hand's frame
for pb in PB:
    pb.matrix_basis = Matrix.Identity(4)
bpy.context.view_layer.update()

# rest palm normal of each hand: where its fingertips go in a fist
REST_PALM = {}
for s in SIDES:
    tip = f'f_middle.03.{s}'
    rest_tip = B[tip].tail_local.copy()
    for n in finger_bones(s):
        PB[n].matrix_basis = FIST[n].to_matrix().to_4x4()
    bpy.context.view_layer.update()
    d = PB[tip].tail - rest_tip
    f0 = B[f'hand.{s}'].matrix_local.to_3x3().col[1]
    REST_PALM[s] = (d - f0 * d.dot(f0)).normalized()
    for n in finger_bones(s):
        PB[n].matrix_basis = Matrix.Identity(4)
bpy.context.view_layer.update()

# ---------------------------------------------------------------------------------------------
# 4. Clean the pack (no knife, reference rig, widgets)
# ---------------------------------------------------------------------------------------------
for o in list(bpy.data.objects):
    if o.name in ('knife_dummy', 'Cube', 'RIG-HandRig') or o.name.startswith(('Cube.', 'WGT-')):
        bpy.data.objects.remove(o, do_unlink=True)
for c in list(bpy.data.collections):
    if c.name in ('Ref', 'WGTS_ArmsRig'):
        bpy.data.collections.remove(c)
for pb in PB:
    pb.custom_shape = None

# ---------------------------------------------------------------------------------------------
# 5. Bones: sockets (palm hollow), grip_R (knife grip), grimoire bones copied from the apprentice
# ---------------------------------------------------------------------------------------------
GRIM = ['Grimoire', 'Grimoire_PageL', 'Grimoire_PageR', 'Grimoire_PageFlip', 'Grimoire_PageFlipBack']
PROPS = ['Prop_Ingredient', 'Prop_Fiole', 'Prop_Fiole_Liquide', 'Prop_Fiole_Bouchon', 'Prop_Chaudron']
with bpy.data.libraries.load(APPRENTI, link=False) as (src, dst):
    dst.objects = [n for n in src.objects if n in GRIM + PROPS + ['Apprenti_FP']]
app = bpy.data.objects['Apprenti_FP']
AB = app.data.bones
BOOK_BONES = ['book_socket', 'Grimoire_CoverL', 'Grimoire_CoverR', 'Grimoire_Spine', 'Grimoire_Flip1',
              'Grimoire_Flip2', 'Grimoire_Clasp1', 'Grimoire_Clasp2']


def socket_matrix(s):
    hb = B[f'hand.{s}']
    c = sum((B[f'palm.0{i}.{s}'].head_local + B[f'palm.0{i}.{s}'].tail_local for i in (1, 2, 3, 4)), Vector()) / 8
    y = hb.matrix_local.to_3x3().col[1].normalized()
    z = (REST_PALM[s] - y * REST_PALM[s].dot(y)).normalized()
    m = Matrix((y.cross(z), y, z)).transposed().to_4x4()
    m.translation = c + z * 0.025
    return m


bpy.ops.object.mode_set(mode='EDIT')
EB = rig.data.edit_bones
for name, m, par, deform in [('hand_R_socket', socket_matrix('R'), 'hand.R', True),
                             ('hand_L_socket', socket_matrix('L'), 'hand.L', True),
                             ('grip_R', B['hand.R'].matrix_local @ GRIP_REL, 'hand.R', False)]:
    eb = EB.new(name)
    eb.length = 0.03
    eb.matrix = m
    eb.length = 0.03
    eb.parent = EB[par]
    eb.use_deform = deform
for n in BOOK_BONES:
    ab = AB[n]
    eb = EB.new(n)
    L = (ab.tail_local - ab.head_local).length
    eb.length = L
    eb.matrix = ab.matrix_local
    eb.length = L
for n in BOOK_BONES:
    p = AB[n].parent.name
    EB[n].parent = None if p == 'FP_Root' else EB[p]
    EB[n].use_deform = True
bpy.ops.object.mode_set(mode='OBJECT')
B = rig.data.bones
PB = rig.pose.bones
_NATIVE.clear()
for pb in PB:
    pb.matrix_basis = Matrix.Identity(4)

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
    o.parent = None
    o.matrix_parent_inverse = Matrix.Identity(4)
    o.matrix_basis = Matrix.Identity(4)
bpy.data.objects.remove(app, do_unlink=True)

# book extent in book space (for the corner grips)
BOOK_REST = Matrix.Translation((0, 0.30, -0.62)) @ Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


def extent(name):
    o = bpy.data.objects[name]
    inv = BOOK_REST.inverted()
    pts = [inv @ v.co for v in o.data.vertices]
    return [min(p[i] for p in pts) for i in range(3)], [max(p[i] for p in pts) for i in range(3)]


BOOK_MIN, BOOK_MAX = extent('Grimoire')
FLIP_MIN, FLIP_MAX = extent('Grimoire_PageFlip')

# ---------------------------------------------------------------------------------------------
# 6. Materials: plain Principled base colours (viewmodel.js reads material.color)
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

GLB_COLS = {}
pre = set(bpy.data.materials.keys())
pre_objs = set(bpy.data.objects.keys())
pre_acts = set(bpy.data.actions.keys())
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
    if d is not None and d.users == 0:
        if isinstance(d, bpy.types.Mesh):
            bpy.data.meshes.remove(d)
        elif isinstance(d, bpy.types.Armature):
            bpy.data.armatures.remove(d)
for m in list(bpy.data.materials):
    if m.name not in pre:
        bpy.data.materials.remove(m)
for a in list(bpy.data.actions):
    if a.name not in pre_acts:
        bpy.data.actions.remove(a)
EXPORT_MATS = {}
for n in GRIM:
    o = bpy.data.objects[n]
    for i, slot in enumerate(o.material_slots):
        srcm = slot.material.name
        if n == 'Grimoire':
            base = srcm.replace('_Toon', '')
            col = GLB_COLS.get(base, list(slot.material.diffuse_color))
            EXPORT_MATS[(n, i)] = plain(base, col, 0.75, metal=0.4 if 'Laiton' in base else 0.0)
        else:
            col = GLB_COLS.get('Mat_Grimoire_Page', [0.85, 0.75, 0.55, 1])
            EXPORT_MATS[(n, i)] = plain('Mat_' + n, col, 0.9)
for m in EXPORT_MATS.values():
    m.use_fake_user = True

# ---------------------------------------------------------------------------------------------
# 7. Pose evaluation: native base pose + camera-space overrides -> FK bases (camera space)
# ---------------------------------------------------------------------------------------------
SOCK_REL = {s: B[f'hand.{s}'].matrix_local.inverted() @ B[f'hand_{s}_socket'].matrix_local for s in SIDES}
GRIP_REL_R = B['hand.R'].matrix_local.inverted() @ B['grip_R'].matrix_local


def _frame(f, n):
    f = Vector(f).normalized()
    n = Vector(n)
    n = (n - f * n.dot(f)).normalized()
    return Matrix((f, n, f.cross(n))).transposed()


def hand_rot(side, fingers, palm):
    rest = B[f'hand.{side}'].matrix_local.to_3x3()
    return (_frame(fingers, palm) @ _frame(rest.col[1], REST_PALM[side]).transposed() @ rest).normalized()


def H_from(side, pos, fingers, palm):
    """Wrist matrix from wrist position, finger direction and palm normal (camera space)."""
    return Matrix.Translation(Vector(pos)) @ hand_rot(side, fingers, palm).to_4x4()


def H_from_socket(side, pos, fingers, palm):
    """Wrist matrix that puts hand_<side>_socket at `pos` with the given finger / palm directions."""
    r = hand_rot(side, fingers, palm).to_4x4()
    sock = r @ SOCK_REL[side]
    return Matrix.Translation(Vector(pos) - sock.translation) @ r


def socket_world(side, H):
    return H @ SOCK_REL[side]


def ctrl_blend(a, b, t):
    if t <= 0:
        return a
    if t >= 1:
        return b
    ha, hb = a['H'], b['H']
    q = ha.to_quaternion().slerp(hb.to_quaternion(), t)
    H = Matrix.Translation(ha.translation.lerp(hb.translation, t)) @ q.to_matrix().to_4x4()
    sh = a['shoulder'].lerp(b['shoulder'], t) if hasattr(a['shoulder'], 'lerp') else a['shoulder']
    return dict(H=H, pole=a['pole'].lerp(b['pole'], t), fingers=fingers_blend(a['fingers'], b['fingers'], t),
                shoulder=Matrix.Translation(a['shoulder'].translation.lerp(b['shoulder'].translation, t)))


def ctrl(base, H=None, fingers=None, pole=None, dpos=(0, 0, 0), drot=None):
    """New control from `base`: optional wrist matrix / fingers / pole, plus a camera-space offset and a
    rotation about the wrist."""
    c = dict(base)
    if H is not None:
        c['H'] = H
    if fingers is not None:
        c['fingers'] = {n: fingers[n] for n in base['fingers']}
    if pole is not None:
        c['pole'] = Vector(pole)
    h = c['H']
    r = rot_only(h)
    if drot is not None:
        r = drot.to_matrix().to_4x4() @ r
    c['H'] = Matrix.Translation(h.translation + Vector(dpos)) @ r
    c['pole'] = c['pole'] + Vector(dpos)
    return c


def eval_pose(base_action, base_f, L=None, R=None, book=None):
    bases = native_bases(base_action, base_f)
    for pb in PB:
        pb.matrix_basis = bases.get(pb.name, Matrix.Identity(4))
    bpy.context.view_layer.update()
    cc = PB['camera'].matrix @ C_REST.inverted()
    for side, c in (('L', L), ('R', R)):
        if c is None:
            continue
        ik = PB[f'handIK.{side}']
        ik.matrix_basis = B[ik.name].matrix_local.inverted() @ (cc @ c['H'])
        el = PB[f'elbowIK.{side}']
        rest = B[el.name].matrix_local
        el.matrix_basis = rest.inverted() @ Matrix.Translation(cc @ c['pole']) @ rot_only(cc @ rest)
        for n, q in c['fingers'].items():
            PB[n].matrix_basis = q.to_matrix().to_4x4()
        PB[f'shoulder.{side}'].matrix_basis = c['shoulder']
    if book is not None:
        for n, m in book.items():
            PB[n].matrix_basis = (B[n].matrix_local.inverted() @ cc @ B[n].matrix_local @ m) if n == 'book_socket' else m
    bpy.context.view_layer.update()
    cinv = cc.inverted()
    vis = {pb.name: cinv @ pb.matrix for pb in PB}
    return to_locals(vis)


# ---------------------------------------------------------------------------------------------
# 8. Book helpers (from apprenti_fp_anim.py), grips on the lower corners so thumbs show
# ---------------------------------------------------------------------------------------------
BOOK_KEYS = ('p', 'pitch', 'yaw', 'roll', 'L', 'R', 'C1', 'C2', 'F1', 'F2', 'FS')
U, V0 = BOOK_MAX[0], BOOK_MIN[1]
BOOK_GRIPS = {   # bone, socket contact (book space), finger direction, palm normal
    'edgeR': ('Grimoire_CoverR', (U * 0.86, V0 * 0.82, -0.012), (-0.5, 0.86, 0.0), (0.15, 0.0, 1.0)),
    'edgeL': ('Grimoire_CoverL', (-U * 0.86, V0 * 0.82, -0.012), (0.5, 0.86, 0.0), (-0.15, 0.0, 1.0)),
    'spineL': ('Grimoire_CoverR', (0.03, V0 * 0.82, -0.012), (0.5, 0.86, 0.0), (-0.15, 0.0, 1.0)),
}
BOOK_IDLE = dict(p=(0.0, 0.38, -0.03), pitch=14, yaw=0, roll=0, L=8, R=-8, C1=70, C2=10, F1=-8, F2=0, FS=0)
BOOK_LOW = dict(BOOK_IDLE, p=(-0.06, 0.28, -0.46), pitch=55, roll=-8, L=180, R=0, C1=-90, C2=-90)
CLOSED_DX = -0.09


def _ease(t):
    return t * t * (3 - 2 * t)


def book_track(keys, f):
    if f <= keys[0][0]:
        f = keys[0][0]
    if f >= keys[-1][0]:
        f = keys[-1][0]
    for (f0, a), (f1, b) in zip(keys, keys[1:]):
        if f0 <= f <= f1:
            t = _ease((f - f0) / (f1 - f0)) if f1 > f0 else 1.0
            return {k: (Vector(a[k]).lerp(Vector(b[k]), t) if k == 'p' else a[k] + (b[k] - a[k]) * t) for k in BOOK_KEYS}


def book_matrix(s):
    R = (Matrix.Rotation(math.radians(s['yaw']), 4, 'Z') @ Matrix.Rotation(math.radians(-s['pitch']), 4, 'X')
         @ Matrix.Rotation(math.radians(s['roll']), 4, 'Y'))
    return Matrix.Translation(Vector(s['p'])) @ R @ BOOK_REST.to_3x3().to_4x4()


def _hinge(a):
    return Quaternion((0, 1, 0), math.radians(a)).to_matrix().to_4x4()


def book_bases(s):
    fs = max(s['FS'], 1e-4)
    return {
        'book_socket': B['book_socket'].matrix_local.inverted() @ book_matrix(s),
        'Grimoire_CoverL': _hinge(s['L']),
        'Grimoire_CoverR': _hinge(s['R']),
        'Grimoire_Spine': _hinge((s['L'] + s['R']) / 2),
        'Grimoire_Flip1': _hinge(s['F1']) @ Matrix.Diagonal((fs, fs, fs, 1)),
        'Grimoire_Flip2': _hinge(s['F2']),
        'Grimoire_Clasp1': _hinge(s['C1']),
        'Grimoire_Clasp2': _hinge(s['C2']),
    }


def bone_pose_matrix(name, bases, cache=None):
    cache = {} if cache is None else cache
    if name in cache:
        return cache[name]
    b = B[name]
    basis = bases.get(name, Matrix.Identity(4))
    if b.parent is None:
        m = b.matrix_local @ basis
    else:
        m = bone_pose_matrix(b.parent.name, bases, cache) @ b.parent.matrix_local.inverted() @ b.matrix_local @ basis
    cache[name] = m
    return m


def book_space(bone, bases):
    return bone_pose_matrix(bone, bases) @ B[bone].matrix_local.inverted() @ BOOK_REST


def grip_ctrl(side, grip, bases, base_ctrl, curl, thumb, off=(0, 0, 0)):
    bone, p, fi, pa = BOOK_GRIPS[grip]
    m = book_space(bone, bases)
    r3 = m.to_3x3()
    H = H_from_socket(side, m @ Vector(p) + Vector(off), r3 @ Vector(fi), r3 @ Vector(pa))
    fingers = {n: (finger_blend_q(n, thumb) if n.startswith('thumb') else finger_blend_q(n, curl)) for n in base_ctrl['fingers']}
    return ctrl(base_ctrl, H=H, fingers=fingers)


def finger_blend_q(n, c):
    """0 flat .. 0.35 relax .. 1 fist."""
    c = max(0.0, min(1.0, c))
    if c <= 0.35:
        return FLAT[n].slerp(RELAX[n], c / 0.35)
    return RELAX[n].slerp(FIST[n], (c - 0.35) / 0.65)


def _bk(base, **over):
    d = dict(base)
    d.update(over)
    return d


def _ramp(f, f0, f1):
    return min(max((f - f0) / (f1 - f0), 0.0), 1.0)


def S_(t, n, phase=0.0):
    return math.sin(2 * math.pi * (t / n + phase))


def smooth_keys(keys, f):
    """keys [(frame, value)], value Vector-able or float: eased between keys."""
    if f <= keys[0][0]:
        return keys[0][1]
    for (f0, a), (f1, b) in zip(keys, keys[1:]):
        if f0 <= f <= f1:
            t = _ease((f - f0) / (f1 - f0))
            if isinstance(a, dict):
                return ctrl_blend(a, b, t)
            if isinstance(a, (int, float)):
                return a + (b - a) * t
            return Vector(a).lerp(Vector(b), t)
    return keys[-1][1]


HOLD_CURL, HOLD_THUMB = 0.3, 0.85   # fingers behind the cover, thumb over the front corner
CLOSED_IN_VIEW = _bk(BOOK_IDLE, p=(CLOSED_DX, 0.40, -0.04), pitch=16, L=180, R=0, C1=-90, C2=-90)

# ---------------------------------------------------------------------------------------------
# 9. Clips. Each returns (n, pose_fn(f) -> FK bases). Camera space: x right, y forward, z up.
# ---------------------------------------------------------------------------------------------
RELAX_N = 59     # relax: frames 1..60, a seamless loop


def relax_f(f, n):
    return 1 + (f / n) * RELAX_N


def nc(action, f, side):
    return native_ctrl(action, f, side)


def hold_ctrl(f=0):
    base = nc('relax', 1, 'R')
    H = H_from_socket('R', (0.165, 0.30, -0.175), (-0.45, 0.80, 0.35), (-0.30, 0.05, 1.0))
    return ctrl(base, H=H, fingers=fingers_blend(RELAX, GRAB, 0.65))


def potion_ctrl():
    base = nc('relax', 1, 'R')
    H = H_from_socket('R', (0.17, 0.30, -0.15), (-1.0, 0.25, 0.25), (-0.15, -1.0, 0.1))
    return ctrl(base, H=H, fingers=fingers_blend(GRAB, KNIFE, 0.6))


def clip_idle():
    n = RELAX_N
    return n, lambda f: eval_pose('relax', 1 + f)


def clip_walk():
    n = 24

    def pose(f):
        s, bob = S_(f, n), S_(f, n / 2, 0.25)
        bf = relax_f(f, n)
        out = {}
        for side, sx in (('R', 1), ('L', -1)):
            ph = s * sx
            c = nc('relax', bf, side)
            out[side] = ctrl(c, dpos=(0.004 * ph, 0.03 * ph, 0.012 * bob - 0.008 * abs(s)),
                             drot=Quaternion((1, 0, 0), math.radians(-5 * ph)))
        return eval_pose('relax', bf, L=out['L'], R=out['R'])
    return n, pose


def clip_run():
    n = 16

    def pose(f):
        s, bob = S_(f, n), S_(f, n / 2, 0.25)
        bf = 1 + (f / n) * 64
        out = {}
        for side, sx in (('R', 1), ('L', -1)):
            ph = s * sx
            c = nc('guard_idle', bf, side)
            k = 1.0 if ph > 0 else 0.45   # the back swing stays in the frame
            out[side] = ctrl(c, dpos=(-0.012 * sx + 0.01 * ph * sx, 0.075 * ph * k, 0.05 * ph * k + 0.018 * bob - 0.01),
                             drot=Quaternion((1, 0, 0), math.radians(-14 * ph)))
        return eval_pose('guard_idle', bf, L=out['L'], R=out['R'])
    return n, pose


def clip_jump():
    n = 20
    lift = [(0, 0.0), (3, -0.02), (7, 0.05), (12, 0.045), (16, -0.025), (20, 0.0)]

    def pose(f):
        k = smooth_keys(lift, f)
        o = max(k, 0) / 0.05
        out = {}
        for side, sx in (('R', 1), ('L', -1)):
            c = nc('relax', 1 + f, side)
            out[side] = ctrl(c, dpos=(0.02 * o * sx, 0.01 * o, k), fingers=fingers_blend(c['fingers'], FLAT, 0.45 * o),
                             drot=Quaternion((0, 1, 0), math.radians(8 * o * sx)))
        return eval_pose('relax', 1 + f, L=out['L'], R=out['R'])
    return n, pose


def clip_hold():
    n = 48
    h = hold_ctrl()

    def pose(f):
        b = S_(f, n)
        return eval_pose('relax', relax_f(f, n), R=ctrl(h, dpos=(0.002 * b, 0.003 * b, 0.006 * b)))
    return n, pose


def clip_hold_potion():
    n = 48
    h = potion_ctrl()

    def pose(f):
        b = S_(f, n)
        return eval_pose('relax', relax_f(f, n), R=ctrl(h, dpos=(0.002 * b, 0.003 * b, 0.006 * b),
                                                       drot=Quaternion((1, 0, 0), math.radians(1.5 * b))))
    return n, pose


def _retime(f, key_dst, key_src, n_dst, src_lo, src_hi):
    if f <= key_dst:
        return src_lo + (key_src - src_lo) * f / key_dst
    return key_src + (src_hi - key_src) * (f - key_dst) / (n_dst - key_dst)


def clip_grab():
    """Native grab.R retimed so the hand closes at frame 13, then eased into the fp_hold pose."""
    n = 30
    h = hold_ctrl()

    def pose(f):
        sf = _retime(f, 13, GRAB_F, 22, 1, 22)
        r = nc('grab.R', min(sf, 22), 'R')
        r = ctrl_blend(r, h, _ease(_ramp(f, 18, 28)))
        return eval_pose('relax', relax_f(f, n), R=r)
    return n, pose


def clip_pickup_ground():
    n = 44
    h = hold_ctrl()
    r0 = nc('relax', 1, 'R')
    down_f, down_p = (-0.1, 0.55, -0.83), (-0.2, 0.3, -1)
    keys = [
        (0, r0),
        (4, ctrl(r0, dpos=(0.01, -0.01, 0.015))),
        (10, ctrl(r0, H=H_from('R', (0.10, 0.40, -0.25), down_f, down_p), fingers=fingers_blend(RELAX, FLAT, 0.6))),
        (13, ctrl(r0, H=H_from('R', (0.08, 0.43, -0.29), down_f, down_p), fingers=fingers_blend(RELAX, FLAT, 0.7))),
        (16, ctrl(r0, H=H_from('R', (0.08, 0.425, -0.28), down_f, down_p), fingers=GRAB)),
        (22, ctrl(r0, H=H_from('R', (0.13, 0.36, -0.23), (-0.3, 1, 0.2), (-1, -0.1, 0.15)), fingers=GRAB)),
        (30, ctrl(h, dpos=(0.01, -0.01, 0.01))),
        (44, h),
    ]
    return n, lambda f: eval_pose('relax', relax_f(f, n), R=smooth_keys(keys, f))


def clip_throw():
    n = 34
    h = hold_ctrl()
    r0 = nc('relax', 1, 'R')
    keys = [
        (0, h),
        (8, ctrl(h, H=H_from('R', (0.30, 0.21, -0.07), (-0.2, 0.3, 1), (-1, -0.3, 0)))),
        (11, ctrl(h, H=H_from('R', (0.31, 0.19, -0.05), (-0.2, 0.35, 1), (-1, -0.3, 0)))),
        (14, ctrl(h, H=H_from('R', (0.12, 0.50, -0.05), (-0.1, 1, 0.2), (-0.2, 0, -1)), fingers=FLAT)),
        (18, ctrl(h, H=H_from('R', (0.08, 0.46, -0.20), (0, 1, -0.3), (-0.3, -0.2, -1)), fingers=fingers_blend(FLAT, RELAX, 0.4))),
        (25, ctrl(r0, dpos=(-0.02, 0.03, 0.01))),
        (34, r0),
    ]
    return n, lambda f: eval_pose('relax', relax_f(f, n), R=smooth_keys(keys, f))


def clip_drink():
    n = 48
    hp = potion_ctrl()
    s0 = socket_world('R', hp['H'])

    def tilt(pos, deg):
        r = Quaternion((1, 0, 0), math.radians(deg)).to_matrix().to_4x4() @ rot_only(s0)
        sock = Matrix.Translation(Vector(pos)) @ r
        return ctrl(hp, H=sock @ SOCK_REL['R'].inverted())
    keys = [
        (0, hp),
        (10, tilt((0.08, 0.23, -0.11), 15)),
        (20, tilt((0.05, 0.21, -0.09), 55)),
        (33, tilt((0.045, 0.20, -0.085), 78)),
        (40, tilt((0.10, 0.25, -0.12), 20)),
        (48, hp),
    ]
    return n, lambda f: eval_pose('relax', relax_f(f, n), R=smooth_keys(keys, f))


STIR_C = Vector((0.15, 0.40, -0.14))
STIR_R = 0.065
STIR_BOWL = STIR_C + Vector((-0.05, 0.40, -0.40))   # 0.57 m along the ladle, tilted ~45 deg so the bowl and pot stay in frame


def clip_stir():
    n = 48
    k0 = nc('knife_idle', 1, 'R')
    r0 = rot_only(k0['H'])
    y0 = (r0 @ GRIP_REL_R).to_3x3().col[1]

    def pose(f):
        a = 2 * math.pi * f / n
        grip = STIR_C + Vector((math.cos(a), math.sin(a), 0)) * STIR_R
        y = (grip - STIR_BOWL).normalized()
        r = y0.rotation_difference(y).to_matrix().to_4x4() @ r0
        g = r @ GRIP_REL_R
        H = Matrix.Translation(grip - g.translation) @ r
        return eval_pose('relax', relax_f(f, n), R=ctrl(k0, H=H, fingers=KNIFE))
    return n, pose


def _punch(action, side, peak):
    n = 6 + (30 - peak)
    return n, lambda f: eval_pose(action, _retime(f, 6, peak, n, 1, 30))


def clip_punch():
    return _punch('jab.R', 'R', JAB_R)


def clip_punch_left():
    return _punch('jab.L', 'L', JAB_L)


def book_clip(n, keys, hands):
    def pose(f):
        s = book_track(keys, f)
        bases = book_bases(s)
        hs = hands(f, bases)
        return eval_pose('relax', 1, L=hs['L'], R=hs['R'], book=bases)
    return n, pose


def _base(side):
    return nc('relax', 1, side)


def clip_book_open():
    n = 46
    keys = [
        (0, BOOK_LOW),
        (12, _bk(CLOSED_IN_VIEW, p=(CLOSED_DX, 0.39, -0.05), pitch=20, roll=2)),
        (15, CLOSED_IN_VIEW),
        (18, _bk(CLOSED_IN_VIEW, C1=-20, C2=-40)),
        (21, _bk(CLOSED_IN_VIEW, C1=50, C2=10, L=172)),
        (33, _bk(BOOK_IDLE, p=(-0.005, 0.38, -0.032), L=2, R=-6, roll=-1)),
        (38, _bk(BOOK_IDLE, L=10, R=-9, pitch=15)),
        (46, BOOK_IDLE),
    ]

    def hands(f, bases):
        t = _ease(_ramp(f, 17, 28))
        lift = 0.035 * math.sin(math.pi * t)
        R = grip_ctrl('R', 'edgeR', bases, _base('R'), HOLD_CURL, HOLD_THUMB)
        La = grip_ctrl('L', 'spineL', bases, _base('L'), HOLD_CURL, HOLD_THUMB)
        Lb = grip_ctrl('L', 'edgeL', bases, _base('L'), HOLD_CURL, HOLD_THUMB)
        return {'R': R, 'L': ctrl(ctrl_blend(La, Lb, t), dpos=(0, lift, 0))}
    return book_clip(n, keys, hands)


def clip_book_idle():
    n = 60
    keys = []
    for f in range(0, n + 1, 5):
        b = S_(f, n)
        keys.append((f, _bk(BOOK_IDLE, p=tuple(Vector(BOOK_IDLE['p']) + Vector((0.0015 * S_(f, n, 0.3), 0.002 * b, 0.004 * b))),
                            pitch=BOOK_IDLE['pitch'] + 0.8 * S_(f, n, 0.15), roll=0.5 * S_(f, n, 0.4),
                            L=BOOK_IDLE['L'] + 0.8 * b, R=BOOK_IDLE['R'] - 0.8 * b)))

    def hands(f, bases):
        return {s: grip_ctrl(s, 'edge' + s, bases, _base(s), HOLD_CURL, HOLD_THUMB) for s in SIDES}
    return book_clip(n, keys, hands)


def clip_book_flip():
    """The right hand leaves the right edge, pinches the corner of the right page, carries it over to the
    left (page lands on frame 30) and goes back to the right edge."""
    n = 38
    I = BOOK_IDLE
    keys = [
        (0, I), (5, _bk(I, FS=1)),
        (8, _bk(I, FS=1, F1=-13, F2=-22)),
        (12, _bk(I, FS=1, F1=-45, F2=-18, yaw=-0.6)),
        (17, _bk(I, FS=1, F1=-105, F2=30, yaw=-1.0)),
        (22, _bk(I, FS=1, F1=-155, F2=22, yaw=-0.6, roll=0.5)),
        (26, _bk(I, FS=1, F1=-173, F2=-2, L=7)),
        (29, _bk(I, FS=1, F1=-172, F2=0)),
        (30, _bk(I, FS=0, F1=-172, F2=0)),
        (38, I),
    ]
    corner = Vector((FLIP_MAX[0] * 0.92, FLIP_MIN[1] * 0.8, 0.0))
    pinch_start = Quaternion()  # filled lazily

    def hands(f, bases):
        edge = grip_ctrl('R', 'edgeR', bases, _base('R'), HOLD_CURL, HOLD_THUMB)
        m = book_space('Grimoire_Flip2', bases)
        cpos = m @ corner + (m.to_3x3() @ Vector((0, 0, 0.02)))
        # pinch: palm towards the page, fingers up and in, turning over with the page
        turn = _ramp(f, 8, 29)
        r_start = hand_rot('R', (-0.5, 0.2, 0.84), (0.1, 1.0, 0.05)).to_quaternion()
        r_end = hand_rot('R', (-0.3, 0.3, 0.9), (0.6, 0.6, -0.3)).to_quaternion()
        r = r_start.slerp(r_end, _ease(turn)).to_matrix().to_4x4()
        H = Matrix.Translation(cpos - (r @ SOCK_REL['R']).translation) @ r
        pinch = ctrl(edge, H=H, fingers=fingers_blend(RELAX, GRAB, 0.55))
        w = _ease(_ramp(f, 0, 6)) * (1 - _ease(_ramp(f, 29, 37)))
        return {'R': ctrl_blend(edge, pinch, w),
                'L': grip_ctrl('L', 'edgeL', bases, _base('L'), HOLD_CURL, HOLD_THUMB)}
    return book_clip(n, keys, hands)


def clip_book_close():
    n = 44
    I = BOOK_IDLE
    keys = [
        (0, I),
        (4, _bk(I, L=14, yaw=0.8)),
        (13, _bk(I, p=(-0.03, 0.385, -0.032), L=100, R=-4, yaw=1.5)),
        (19, _bk(CLOSED_IN_VIEW, L=182, C1=40, C2=0)),
        (21, _bk(CLOSED_IN_VIEW, L=177, C1=-10, C2=-30)),
        (24, _bk(CLOSED_IN_VIEW, C1=-92, C2=-88)),
        (27, CLOSED_IN_VIEW),
        (40, BOOK_LOW),
        (44, BOOK_LOW),
    ]

    def hands(f, bases):
        t = _ease(_ramp(f, 3, 15))
        lift = 0.035 * math.sin(math.pi * t)
        La = grip_ctrl('L', 'edgeL', bases, _base('L'), HOLD_CURL, HOLD_THUMB)
        Lb = grip_ctrl('L', 'spineL', bases, _base('L'), HOLD_CURL, HOLD_THUMB)
        return {'R': grip_ctrl('R', 'edgeR', bases, _base('R'), HOLD_CURL, HOLD_THUMB),
                'L': ctrl(ctrl_blend(La, Lb, t), dpos=(0, lift, 0))}
    return book_clip(n, keys, hands)


CLIPS = [
    ('fp_idle', clip_idle), ('fp_walk', clip_walk), ('fp_run', clip_run), ('fp_jump', clip_jump),
    ('fp_hold', clip_hold), ('fp_hold_potion', clip_hold_potion), ('fp_grab', clip_grab),
    ('fp_pickup_ground', clip_pickup_ground), ('fp_throw', clip_throw), ('fp_drink', clip_drink),
    ('fp_stir', clip_stir), ('fp_punch', clip_punch), ('fp_punch_left', clip_punch_left),
    ('fp_book_open', clip_book_open), ('fp_book_idle', clip_book_idle), ('fp_book_flip', clip_book_flip),
    ('fp_book_close', clip_book_close),
]
BOOK_CLIPS = {'fp_book_open', 'fp_book_idle', 'fp_book_flip', 'fp_book_close'}
CTRL_BONES = {'handIK.L', 'handIK.R', 'elbowIK.L', 'elbowIK.R', 'camera'}

# ---------------------------------------------------------------------------------------------
# 10. Bake every clip to FK keys (all bones, every frame); hidden closed book outside book clips
# ---------------------------------------------------------------------------------------------
HIDDEN_BOOK = book_bases(book_track([(0, BOOK_LOW), (1, BOOK_LOW)], 0))
CLIP_LEN = {}
baked = {}
for name, fn in CLIPS:
    n, pose = fn()
    frames = []
    for f in range(n + 1):
        if name in BOOK_CLIPS:
            loc = pose(f)
        else:
            loc = pose(f)
            # book bones closed below the frame (FK bases straight from book_bases)
            for bn, m in HIDDEN_BOOK.items():
                loc[bn] = m
        frames.append(loc)
    baked[name] = frames
    CLIP_LEN[name] = n
    print('baked', name, n)

# natives are no longer needed; constraints off: the clips are plain FK from here on
for a in list(bpy.data.actions):
    bpy.data.actions.remove(a)
for pb in PB:
    for c in list(pb.constraints):
        pb.constraints.remove(c)
    pb.rotation_mode = 'QUATERNION'
    pb.matrix_basis = Matrix.Identity(4)
for name, frames in baked.items():
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    assign(act)
    last = {}
    for f, loc in enumerate(frames):
        for pb in PB:
            if pb.name in CTRL_BONES:
                continue
            m = loc[pb.name]
            l, q, s = m.decompose()
            if pb.name in last and last[pb.name].dot(q) < 0:
                q.negate()
            last[pb.name] = q
            pb.location = l
            pb.rotation_quaternion = q
            pb.scale = s if pb.name == 'Grimoire_Flip1' else Vector((1, 1, 1))
            pb.keyframe_insert('location', frame=f)
            pb.keyframe_insert('rotation_quaternion', frame=f)
            pb.keyframe_insert('scale', frame=f)
    act.frame_range = (0, len(frames) - 1)
    assign(None)
for pb in PB:
    pb.matrix_basis = Matrix.Identity(4)

# ---------------------------------------------------------------------------------------------
# 11. POVCam, light
# ---------------------------------------------------------------------------------------------
cam.constraints.clear()
cam.parent = None
cam.name = 'POVCam'
cam.data.name = 'POVCam'
cam.matrix_world = D
cam.data.sensor_fit = 'VERTICAL'
cam.data.lens_unit = 'FOV'
cam.data.angle_y = math.radians(75)
cam.data.clip_start = 0.01
cam.data.clip_end = 10
sc.camera = cam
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
# 12. GLB
# ---------------------------------------------------------------------------------------------
def export_glb():
    for o in GRIM:
        bpy.data.objects[o].hide_viewport = False
        bpy.data.objects[o].hide_set(False)
    swapped = []
    for (n, i), m in EXPORT_MATS.items():
        slot = bpy.data.objects[n].material_slots[i]
        swapped.append((slot, slot.material))
        slot.material = m
    bpy.ops.object.select_all(action='DESELECT')
    for o in [rig, mesh] + [bpy.data.objects[n] for n in GRIM]:
        o.select_set(True)
    bpy.context.view_layer.objects.active = rig
    assign(None)
    bpy.ops.export_scene.gltf(filepath=GLB, export_format='GLB', use_selection=True, export_animations=True,
                              export_animation_mode='ACTIONS', export_def_bones=False, export_force_sampling=True,
                              export_skins=True, export_yup=True, export_apply=False,
                              export_frame_range=False, export_anim_single_armature=True)
    for slot, m in swapped:
        slot.material = m


export_glb()

# ---------------------------------------------------------------------------------------------
# 13. Review: REVIEW_all, stand-in props placed like the game places them
# ---------------------------------------------------------------------------------------------
def pose_at(clip, f):
    assign(bpy.data.actions[clip])
    sc.frame_set(f)
    bpy.context.view_layer.update()


def bone_world(name):
    return rig.matrix_world @ PB[name].matrix


def bone_parent(o, bone, world):
    o.parent = rig
    o.parent_type = 'BONE'
    o.parent_bone = bone
    bpy.context.view_layer.update()
    o.matrix_world = world


def bbox_centre(o):
    return sum((Vector(c) for c in o.bound_box), Vector()) / 8


# ingredient: in the palm hollow, upright on screen in fp_hold (as viewmodel.js does)
pose_at('fp_hold', 0)
sw = bone_world('hand_R_socket')
ing = bpy.data.objects['Prop_Ingredient']
dims = ing.dimensions
pos = sw.translation + sw.to_3x3().col[2] * (min(dims) * 0.35)
bone_parent(ing, 'hand_R_socket', Matrix.Translation(pos) @ Matrix.Translation(-bbox_centre(ing)))
# vial: upright in fp_hold_potion, body in the fingers
pose_at('fp_hold_potion', 0)
sw = bone_world('hand_R_socket')
fiole = bpy.data.objects['Prop_Fiole']
c0 = bbox_centre(fiole)
pos = sw.translation + sw.to_3x3().col[2] * 0.012
for n in ('Prop_Fiole', 'Prop_Fiole_Liquide', 'Prop_Fiole_Bouchon'):
    bone_parent(bpy.data.objects[n], 'hand_R_socket', Matrix.Translation(pos) @ Matrix.Translation(-c0))
# ladle: the game's ladle (handle 0.7 m centred at y -0.22, bowl at y -0.57 along grip_R)
import bmesh
lm = bpy.data.meshes.new('Prop_Louche')
bm = bmesh.new()
bmesh.ops.create_cone(bm, cap_ends=True, segments=8, radius1=0.015, radius2=0.012, depth=0.7,
                      matrix=Matrix.Translation((0, -0.22, 0)) @ Matrix.Rotation(math.pi / 2, 4, 'X'))
bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=0.05, matrix=Matrix.Translation((0, -0.57, 0)))
bm.to_mesh(lm)
bm.free()
lm.materials.append(plain('PropMat_Bois_Louche', srgb('#8D5A3B'), 0.8))
lad = bpy.data.objects.new('Prop_Louche', lm)
props_col.objects.link(lad)
pose_at('fp_stir', 24)
bone_parent(lad, 'grip_R', bone_world('grip_R'))
bowl = bone_world('grip_R') @ Vector((0, -0.57, 0))
pot = bpy.data.objects['Prop_Chaudron']
pb_c = bbox_centre(pot)
pot.matrix_world = Matrix.Translation(bowl - pb_c + Vector((0, 0, pot.dimensions.z * 0.25)))
assign(None)

GAP = 8
tr = ad.nla_tracks.new()
tr.name = 'REVIEW_all'
t = 1
spans = {}
for i, (name, _) in enumerate(CLIPS, 1):
    st = tr.strips.new(f'{i:02d} {name}', t, bpy.data.actions[name])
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
sc.render.resolution_x, sc.render.resolution_y = 1280, 720
sc.frame_set(1)
bpy.ops.wm.save_as_mainfile(filepath=BLEND)

# ---------------------------------------------------------------------------------------------
# 14. Labelled contact sheets
# ---------------------------------------------------------------------------------------------
def label_obj():
    cu = bpy.data.curves.new('ClipLabel', 'FONT')
    cu.size = 0.012
    o = bpy.data.objects.new('ClipLabel', cu)
    sc.collection.objects.link(o)
    o.parent = cam
    o.location = (-0.128, 0.062, -0.1)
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
        src_px = list(im.pixels)
        cx, cy = idx % cols, rows - 1 - idx // cols
        for y in range(H):
            d = ((cy * H + y) * W * cols + cx * W) * 4
            px[d:d + W * 4] = src_px[y * W * 4:(y + 1) * W * 4]
        bpy.data.images.remove(im)
    out = bpy.data.images.new('sheet', W * cols, H * rows, alpha=True)
    out.pixels = px
    out.filepath_raw = path
    out.file_format = 'PNG'
    out.save()
    bpy.data.images.remove(out)


sheet([
    ('fp_idle', 20, 'fp_idle (relax natif)'), ('fp_walk', 6, 'fp_walk'), ('fp_run', 4, 'fp_run'), ('fp_jump', 8, 'fp_jump'),
    ('fp_hold', 10, 'fp_hold + ingredient'), ('fp_hold_potion', 10, 'fp_hold_potion + fiole'),
    ('fp_grab', 13, 'fp_grab @0.43s (grab.R natif)'), ('fp_pickup_ground', 16, 'fp_pickup_ground @0.53s'),
    ('fp_throw', 14, 'fp_throw lacher @0.47s'), ('fp_drink', 33, 'fp_drink @1.1s'),
    ('fp_stir', 24, 'fp_stir @0.8s + louche'), ('fp_punch', 6, 'fp_punch @0.2s (jab.R natif)'),
], 4, os.path.join(DOCS, 'sheet_loco_hold_actions.png'))
sheet([
    ('fp_book_open', 33, 'fp_book_open @1.1s'), ('fp_book_idle', 20, 'fp_book_idle'),
    ('fp_book_flip', 17, 'fp_book_flip (main droite tourne la page)'), ('fp_book_close', 22, 'fp_book_close'),
], 2, os.path.join(DOCS, 'sheet_grimoire.png'))
bpy.data.objects.remove(LABEL, do_unlink=True)
sc.render.resolution_x, sc.render.resolution_y = 1280, 720
sc.frame_set(1)
bpy.ops.wm.save_as_mainfile(filepath=BLEND)

info = dict(clips={n: dict(frames=CLIP_LEN[n], sec=round(CLIP_LEN[n] / FPS, 3)) for n, _ in CLIPS},
            peaks=dict(jab_R=JAB_R, jab_L=JAB_L, grab_R=GRAB_F),
            bones=len(rig.data.bones),
            sockets={n: [round(x, 3) for x in B[n].head_local] for n in ('hand_R_socket', 'grip_R', 'hand_L_socket')})
print('PSX_GAME_DONE', json.dumps(info))
