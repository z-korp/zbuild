"""Build the POV arms viewmodel from professional CC0 animations (KayKit Character Animations).

    blender -b --factory-startup --python tools/build_cc0_pro_viewmodel.py

Writes, from scratch and reproducibly:
  preview/characters/3d/apprenti_fp_cc0_pro.blend
  preview/characters/3d/apprenti_fp_cc0_pro.glb       drop-in for public/models/apprenti_fp.glb
  docs/blender-cc0-pro-anims/sheet_loco_actions.png
  docs/blender-cc0-pro-anims/sheet_grimoire.png
  docs/blender-cc0-pro-anims/build_report.json

Sources (CC0-1.0, downloaded on first run into the system temp folder, pinned commits):
  KayKit Character Animations by Kay Lousberg, as packaged in sketchpunklabs/kaykit_char
  (res/anim/Med_*.glb animations, res/models/mannequin_v2 mesh). See docs/blender-cc0-pro-anims/SOURCE.md.

What is (and is not) done to the animations:
  * the native KayKit skeleton and its keys are kept: no retargeting, no hand-written keys on the
    locomotion/action clips. Loops are the original actions; one-shot clips are re-timed only (the
    part before the key moment is stretched/compressed so it lands on viewmodel.js `at`, the rest
    plays at its original speed). fp_punch_left is the exact left/right mirror of the punch.
  * POV: the whole character is placed in camera space (a rigid transform, the animation is
    untouched): the eye sits above and just behind the head, looking down 58 degrees, so the professionally
    animated arms swing through the 75 degree vertical frame. Only the two arm meshes are kept
    (no head, body or legs to see the inside of).
  * Grimoire: the 5 meshes of public/models/apprenti_fp.glb and their bones are transplanted with
    their own animation; the KayKit arms reach the same grips as the shipped clips (IK, baked),
    body from the KayKit Idle_A.

Contract of src/viewmodel.js: 17 fp_* clips, bones hand_R_socket and grip_R (child of hand.r,
+Y thumb side up), meshes Grimoire, Grimoire_PageL/R, Grimoire_PageFlip/FlipBack; the glTF root
is camera space (eye at the origin, looking down -Z).
"""
import json
import math
import os
import tempfile
import urllib.request
from pathlib import Path

import bpy
import numpy as np
from bpy_extras import anim_utils
from mathutils import Euler, Matrix, Vector

REPO = Path(__file__).resolve().parent.parent
OUT_BLEND = REPO / 'preview/characters/3d/apprenti_fp_cc0_pro.blend'
OUT_GLB = REPO / 'preview/characters/3d/apprenti_fp_cc0_pro.glb'
DOCS = REPO / 'docs/blender-cc0-pro-anims'
SHIPPED_GLB = REPO / 'public/models/apprenti_fp.glb'      # grimoire meshes + book clips

KAYKIT_SHA = 'de0d7e8749bfbe2dd175d4184d77bc89d752cd51'
KAYKIT_RAW = f'https://raw.githubusercontent.com/sketchpunklabs/kaykit_char/{KAYKIT_SHA}/res'
KAYKIT_FILES = [f'anim/Med_{n}.glb' for n in ('MovementBasic', 'General', 'CombatMelee', 'Tools')] + [
    'models/mannequin_v2/manny_med_mod.gltf', 'models/mannequin_v2/manny_med_mod.bin',
    'models/mannequin_v2/mannequin_texture.png']
CACHE = Path(tempfile.gettempdir()) / f'kaykit_char_{KAYKIT_SHA[:8]}'

FPS = 30
SCALE = float(os.environ.get('CC0_SCALE', 0.62))                  # character scale: the KayKit mitten ends up the size of the old hand
EYE = Vector((0.0, *map(float, os.environ.get('CC0_EYE', '0.10,1.80').split(','))))   # KayKit character space (faces -Y): above, just behind the head
PITCH = float(os.environ.get('CC0_PITCH', 58.0))                  # degrees the eye looks down
GAME_VFOV = 75.0
BOOK_HAND_OUT = 0.05     # metres, camera space
BOOK_BODY_OFFSET = (0.0, -0.22, -0.08)   # root bone (armature Y up): down, back
ONESHOT_STIR_AT = 0.8     # viewmodel.js stir `at`

PEAK = {  # Principled Base Color only (three.js turns it into MeshToonNodeMaterial)
    'Mat_Peau': '#F0B995', 'Mat_Manches': '#D86A2E', 'Mat_Or': '#C9A23F', 'Mat_Sombre': '#3A2A22'}

# fp clip -> (KayKit action, kind, key moment detector, viewmodel.js `at` in seconds)
LOOPS = {'fp_idle': 'Idle_A', 'fp_walk': 'Walking_A', 'fp_run': 'Running_A',
         'fp_hold': 'Holding_A', 'fp_hold_potion': 'Holding_B', 'fp_stir': 'Working_A'}
ONESHOTS = {  # clip: (source, detector, at)
    'fp_jump': ('Jump_Full_Short', None, None),
    'fp_grab': ('Interact', 'reach', 0.43),
    'fp_pickup_ground': ('PickUp', 'lowest', 0.53),
    'fp_throw': ('Throw', 'fastest', 0.47),
    'fp_drink': ('Use_Item', 'mouth', 1.10),
    'fp_punch': ('Melee_Unarmed_Attack_Punch_A', 'reach', 0.20),
    'fp_punch_left': ('Melee_Unarmed_Attack_Punch_A', 'reach', 0.20),   # mirrored
}
BOOK = ['fp_book_open', 'fp_book_idle', 'fp_book_flip', 'fp_book_close']
GRIMOIRE = ['Grimoire', 'Grimoire_PageL', 'Grimoire_PageR', 'Grimoire_PageFlip', 'Grimoire_PageFlipBack']
BOOK_BONES = ['book_socket', 'Grimoire_CoverL', 'Grimoire_CoverR', 'Grimoire_Clasp1', 'Grimoire_Clasp2',
              'Grimoire_Spine', 'Grimoire_Flip1', 'Grimoire_Flip2']
ALL_CLIPS = ['fp_idle', 'fp_walk', 'fp_run', 'fp_jump', 'fp_hold', 'fp_hold_potion', 'fp_grab',
             'fp_pickup_ground', 'fp_throw', 'fp_drink', 'fp_stir', 'fp_punch', 'fp_punch_left'] + BOOK

sc = bpy.context.scene
report = {'mapping': {}, 'checks': {}}


# ----------------------------------------------------------------------------- helpers

def fetch():
    CACHE.mkdir(parents=True, exist_ok=True)
    for f in KAYKIT_FILES:
        dst = CACHE / f
        if not dst.exists():
            dst.parent.mkdir(parents=True, exist_ok=True)
            print('download', f)
            urllib.request.urlretrieve(f'{KAYKIT_RAW}/{f}', dst)
    return CACHE


def hex_rgba(h):
    def lin(c):
        c /= 255.0
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (lin(int(h[1:3], 16)), lin(int(h[3:5], 16)), lin(int(h[5:7], 16)), 1.0)


def peak_material(name):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = hex_rgba(PEAK[name])
    bsdf.inputs['Roughness'].default_value = 0.85
    m.diffuse_color = hex_rgba(PEAK[name])
    return m


def assign(rig, act):
    ad = rig.animation_data or rig.animation_data_create()
    ad.action = act
    if act is not None and act.slots and ad.action_slot is None:
        ad.action_slot = act.slots[0]


def set_frame(f):
    i = math.floor(f)
    sc.frame_set(i, subframe=f - i)


def write_action(rig, name, frames):
    """frames: list of {bone: (loc, quat, scale)} -> new action keyed on every frame (linear)."""
    if name in bpy.data.actions:
        bpy.data.actions.remove(bpy.data.actions[name])
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    slot = act.slots.new(id_type='OBJECT', name=rig.name)
    bag = anim_utils.action_ensure_channelbag_for_slot(act, slot)
    n = len(frames)
    xs = np.arange(n, dtype=np.float32)
    for bone in frames[0]:
        for prop, size, k in (('location', 3, 0), ('rotation_quaternion', 4, 1), ('scale', 3, 2)):
            vals = np.array([fr[bone][k] for fr in frames], dtype=np.float32)
            if k == 1:   # keep consecutive quaternions in the same hemisphere
                for i in range(1, n):
                    if np.dot(vals[i], vals[i - 1]) < 0:
                        vals[i] = -vals[i]
            for i in range(size):
                fc = bag.fcurves.new(f'pose.bones["{bone}"].{prop}', index=i, group_name=bone)
                fc.keyframe_points.add(n)
                co = np.empty(2 * n, dtype=np.float32)
                co[0::2] = xs
                co[1::2] = vals[:, i]
                fc.keyframe_points.foreach_set('co', co)
                fc.keyframe_points.foreach_set('interpolation', [1] * n)   # LINEAR
                fc.update()
    return act


def sample(rig, act, src_frames, bones):
    assign(rig, act)
    out = []
    for f in src_frames:
        set_frame(f)
        out.append({b: (tuple(rig.pose.bones[b].location), tuple(rig.pose.bones[b].rotation_quaternion),
                        tuple(rig.pose.bones[b].scale)) for b in bones})
    return out


def mirror_name(n):
    return n[:-2] + ('.r' if n.endswith('.l') else '.l') if n.endswith(('.l', '.r')) else n


def mirrored(frames):
    """Exact left/right mirror (Blender's flipped paste: x location, y/z rotation negated)."""
    out = []
    for fr in frames:
        m = {}
        for b, (loc, q, s) in fr.items():
            src = fr[mirror_name(b)]
            loc, q, s = src
            m[b] = ((-loc[0], loc[1], loc[2]), (q[0], q[1], -q[2], -q[3]), s)
        out.append(m)
    return out


# ----------------------------------------------------------------------------- build

def main():
    src = fetch()
    global sc
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.fps = FPS

    # -- shipped grimoire + book clips (imported first, renamed out of the way)
    bpy.ops.import_scene.gltf(filepath=str(SHIPPED_GLB))
    old = bpy.data.objects['Apprenti_FP']
    old.name = 'OLD_FP'
    old_acts = {a.name: a for a in bpy.data.actions if a.name.startswith('fp_')}
    for a in old_acts.values():
        a.name = 'OLD_' + a.name
    for o in list(bpy.data.objects):
        if o.name.startswith('Icosphere') or o.name == 'Apprenti_FP_Mains':
            bpy.data.objects.remove(o)

    # -- KayKit mannequin + animation libraries
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(src / 'models/mannequin_v2/manny_med_mod.gltf'))
    rig = bpy.data.objects['Rig_Medium']
    keep_meshes = {'Mannequin_Medium_ArmLeft': 'Apprenti_FP_Bras_L', 'Mannequin_Medium_ArmRight': 'Apprenti_FP_Bras_R'}
    for o in set(bpy.data.objects) - before:
        if o.type == 'MESH' and o.name not in keep_meshes:
            bpy.data.objects.remove(o)
    before = set(bpy.data.objects)
    for f in KAYKIT_FILES:
        if f.endswith('.glb'):
            bpy.ops.import_scene.gltf(filepath=str(src / f))
    for o in set(bpy.data.objects) - before:
        bpy.data.objects.remove(o)
    kk = {a.name.split('|')[-1]: a for a in bpy.data.actions if '|' in a.name}
    # the glTF actions also key the armature object itself (the Y-up node): drop those channels,
    # the object transform is our camera-space placement
    for a in list(kk.values()) + list(old_acts.values()):
        for sl in a.slots:
            bag = anim_utils.action_get_channelbag_for_slot(a, sl)
            if bag:
                for fc in [fc for fc in bag.fcurves if not fc.data_path.startswith('pose.bones')]:
                    bag.fcurves.remove(fc)
    report['kaykit_actions'] = sorted(kk)
    rig.name = 'Apprenti_FP'
    rig.data.name = 'Apprenti_FP'
    arms = []
    for o in rig.children:
        if o.name in keep_meshes:
            o.name = keep_meshes[o.name]
            arms.append(o)
    kk_bones = [b.name for b in rig.data.bones]

    # -- Peak materials, chosen from the mannequin palette column under each face
    mats = [peak_material(n) for n in PEAK]
    for o in arms:
        me = o.data
        me.materials.clear()
        for m in mats:
            me.materials.append(m)
        uv = me.uv_layers.active.data
        side = 'l' if o.name.endswith('Left') else 'r'
        gh, gw = o.vertex_groups[f'hand.{side}'].index, o.vertex_groups[f'wrist.{side}'].index

        def w(vi, gidx):
            return next((g.weight for g in me.vertices[vi].groups if g.group == gidx), 0.0)
        for p in me.polygons:
            u = sum(uv[i].uv[0] for i in p.loop_indices) / p.loop_total
            v = sum(uv[i].uv[1] for i in p.loop_indices) / p.loop_total
            col = min(int(u * 8), 7) if v > 0.5 else 3
            wh = sum(w(vi, gh) for vi in p.vertices) / len(p.vertices)
            ww = sum(w(vi, gw) for vi in p.vertices) / len(p.vertices)
            if wh > 0.5:
                p.material_index = 0                      # skin: the mitten
            elif ww > 0.35:
                p.material_index = 2                      # gold cuff at the wrist
            else:
                p.material_index = 3 if col <= 2 else 1   # dark seams / terracotta sleeve

    # -- camera space: eye at the origin, +Y forward, +Z up (glTF: -Z forward)
    th = math.radians(PITCH)
    right, fwd, up = Vector((-1, 0, 0)), Vector((0, -math.cos(th), -math.sin(th))), Vector((0, -math.sin(th), math.cos(th)))
    F = Matrix((right, fwd, up)).transposed().to_4x4()
    F.translation = EYE
    T = Matrix.Diagonal((SCALE, SCALE, SCALE, 1)) @ F.inverted()
    orig = rig.matrix_world.copy()          # glTF Y-up armature -> Blender Z-up character space
    rig.matrix_world = T @ orig
    Ti = rig.matrix_world.inverted()         # camera space -> armature space
    Tc = T.inverted()                        # camera space -> character space
    char_to_arm = orig.inverted().to_3x3()

    # -- sockets: hand_R_socket in the palm, grip_R (+Y thumb side), children of hand.r
    arm_r = [o for o in arms if o.name.endswith('_R')][0]
    gi = arm_r.vertex_groups['hand.r'].index
    pts = [v.co for v in arm_r.data.vertices if any(g.group == gi and g.weight > 0.6 for g in v.groups)]
    ball = sum(pts, Vector()) / len(pts)          # rig space (mesh and rig share the origin)
    normal = (char_to_arm @ Vector((0, 0, -1))).normalized()   # T-pose: palm faces down
    radius = max((p - ball).dot(normal) for p in pts)
    palm = ball + normal * radius                 # on the palm surface of the mitten
    # grip_R: oriented from the stir pose so that the ladle (along -Y) hangs straight down on screen
    a = kk[LOOPS['fp_stir']]
    assign(rig, a)
    set_frame(a.frame_range[0] + ONESHOT_STIR_AT * FPS)
    Hp = rig.pose.bones['hand.r'].matrix.copy()
    Hr = rig.data.bones['hand.r'].matrix_local.copy()
    up_arm = (Ti.to_3x3() @ Vector((0, 0, 1))).normalized()          # screen up, armature space
    along = Hp.to_3x3().col[1].normalized()
    zax = (along - up_arm * along.dot(up_arm)).normalized()
    G = Matrix((zax.cross(up_arm), up_arm, zax)).transposed()        # columns X, Y (up), Z
    grip_rest = (Hr @ Hp.inverted()).to_3x3() @ G
    assign(rig, None)
    for pb in rig.pose.bones:
        pb.matrix_basis = Matrix()
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    eb = rig.data.edit_bones
    hb = eb['hand.r']
    axis = (hb.tail - hb.head).normalized()
    s = eb.new('hand_R_socket')
    s.head = palm
    s.tail = palm + axis * 0.05
    s.parent = hb
    g = eb.new('grip_R')
    g.head = ball
    g.tail = ball + grip_rest.col[1] * 0.05
    g.align_roll(grip_rest.col[2])
    g.parent = hb
    # book bones, rest = shipped rest expressed in this armature (normalised, no scale)
    for name in BOOK_BONES:
        ob = old.data.bones[name]
        W = old.matrix_world @ ob.matrix_local
        A = Ti @ W
        loc, rot, _ = A.decompose()
        b = eb.new(name)
        b.head = loc
        b.tail = loc + rot @ Vector((0, ob.length / SCALE, 0))
        b.align_roll(rot @ Vector((0, 0, 1)))
        if ob.parent and ob.parent.name in BOOK_BONES:
            b.parent = eb[ob.parent.name]
    bpy.ops.object.mode_set(mode='OBJECT')
    for pb in rig.pose.bones:
        pb.rotation_mode = 'QUATERNION'

    # -- grimoire meshes: same world placement, deformed by the transplanted bones
    for n in GRIMOIRE:
        o = bpy.data.objects[n]
        mw = o.matrix_world.copy()
        o.parent = rig
        o.matrix_world = mw
        for m in o.modifiers:
            if m.type == 'ARMATURE':
                m.object = rig
        for vg in list(o.vertex_groups):
            if vg.name not in BOOK_BONES:
                o.vertex_groups.remove(vg)

    ad = rig.animation_data or rig.animation_data_create()
    for t in list(ad.nla_tracks):
        ad.nla_tracks.remove(t)
    if old.animation_data:
        for t in list(old.animation_data.nla_tracks):
            old.animation_data.nla_tracks.remove(t)

    def hand_world(act, frames, bone='hand.r'):
        assign(rig, act)
        out = []
        for f in frames:
            set_frame(f)
            out.append(rig.matrix_world @ rig.pose.bones[bone].matrix)
        return out

    # -- loops: the original actions, renamed copies
    for clip, name in LOOPS.items():
        a = kk[name]
        f0, f1 = a.frame_range
        n = int(round(f1 - f0))
        frames = sample(rig, a, [f0 + i for i in range(n + 1)], kk_bones)
        write_action(rig, clip, frames)
        report['mapping'][clip] = dict(source=f'KayKit Med {name}', frames=n + 1, retime='none (original keys, loop)')

    # -- one-shots: re-timed so the key moment lands on `at`
    for clip, (name, det, at) in ONESHOTS.items():
        a = kk[name]
        f0, f1 = a.frame_range
        src_len = (f1 - f0) / FPS
        key_t = None
        if det:
            fr = [f0 + i * 0.5 for i in range(int((f1 - f0) * 2) + 1)]
            M = hand_world(a, fr)
            head = hand_world(a, fr, 'head')
            pos = [m.translation for m in M]
            fwd_cam = Vector((0, 1, 0))
            if det == 'reach':
                score = [p.dot(fwd_cam) for p in pos]
                k = max(range(len(fr)), key=lambda i: score[i])
            elif det == 'lowest':
                # lowest in character space
                cz = [(Tc @ p).z for p in pos]
                k = min(range(len(fr)), key=lambda i: cz[i])
            elif det == 'fastest':
                sp = [0] + [(pos[i] - pos[i - 1]).length for i in range(1, len(fr))]
                k = max(range(len(fr)), key=lambda i: sp[i])
            elif det == 'mouth':
                dd = [(pos[i] - head[i].translation).length for i in range(len(fr))]
                k = min(range(len(fr)), key=lambda i: dd[i])
            key_t = (fr[k] - f0) / FPS
        if key_t:
            out_len = at + (src_len - key_t)
            n = int(round(out_len * FPS))

            def warp(t):
                return t * key_t / at if t <= at else key_t + (t - at)
        else:
            n = int(round(src_len * FPS))

            def warp(t):
                return t
        frames = sample(rig, a, [f0 + warp(i / FPS) * FPS for i in range(n + 1)], kk_bones)
        if clip == 'fp_punch_left':
            frames = mirrored(frames)
        write_action(rig, clip, frames)
        report['mapping'][clip] = dict(
            source=f'KayKit Med {name}' + (' (mirrored)' if clip == 'fp_punch_left' else ''),
            frames=n + 1, key_moment_src_s=round(key_t, 3) if key_t else None, at_s=at,
            retime=(f'{key_t:.2f}s -> {at:.2f}s before the key moment, original speed after' if key_t else 'none'))

    # -- grimoire clips: shipped book animation + KayKit Idle_A body, arms reaching the shipped grips
    idle = kk['Idle_A']
    i0, i1 = idle.frame_range
    book_rows = {}
    for clip in BOOK:
        oa = old_acts[clip] if clip in old_acts else bpy.data.actions['OLD_' + clip]
        f0, f1 = oa.frame_range
        n = int(round(f1 - f0))
        assign(old, oa)
        rows = []
        for i in range(n + 1):
            set_frame(f0 + i)
            row = {}
            for b in BOOK_BONES + ['Hand_L', 'Hand_R']:
                row[b] = old.matrix_world @ old.pose.bones[b].matrix
            rows.append(row)
        book_rows[clip] = rows
    assign(old, None)

    # IK set-up on the KayKit arms
    tgt = {}
    for side, s_old in (('l', 'L'), ('r', 'R')):
        e = bpy.data.objects.new(f'IK_target_{side}', None)
        sc.collection.objects.link(e)
        tgt[side] = e
        pole = bpy.data.objects.new(f'IK_pole_{side}', None)
        sc.collection.objects.link(pole)
        pole.location = T @ Vector(((1.1 if side == 'l' else -1.1), -0.1, 0.1))   # elbows out and down
        c = rig.pose.bones[f'wrist.{side}'].constraints.new('IK')
        c.target = e
        c.chain_count = 3
        c.pole_target = pole
        c.pole_angle = math.radians(-90 if side == 'l' else -90)
        c.use_rotation = False
        cr = rig.pose.bones[f'hand.{side}'].constraints.new('COPY_ROTATION')
        cr.target = e
        rig.pose.bones[f'wrist.{side}'].lock_ik_x = rig.pose.bones[f'wrist.{side}'].lock_ik_y = \
            rig.pose.bones[f'wrist.{side}'].lock_ik_z = True
    # rest-pose correspondence old hand -> KayKit hand (both T-pose, palms down)
    C = {}
    for side, s_old in (('l', 'L'), ('r', 'R')):
        r_old = (old.matrix_world @ old.data.bones[f'Hand_{s_old}'].matrix_local).to_quaternion()
        r_new = (rig.matrix_world @ rig.data.bones[f'hand.{side}'].matrix_local).to_quaternion()
        C[side] = r_old.inverted() @ r_new
    hand_len = {side: (rig.data.bones[f'hand.{side}'].head_local - rig.data.bones[f'wrist.{side}'].head_local).length
                for side in 'lr'}

    def arm_space_pose(W):
        A = Ti @ W
        loc, rot, _ = A.decompose()
        return Matrix.Translation(loc) @ rot.to_matrix().to_4x4()

    for clip in BOOK:
        rows = book_rows[clip]
        frames = []
        assign(rig, idle)
        for i, row in enumerate(rows):
            set_frame(i0 + (i % int(i1 - i0)))
            # reading: the body sinks 22 cm and leans back 8 cm (character space) so the shoulders
            # leave the frame and the arms reach up to the book
            rig.pose.bones['root'].location = BOOK_BODY_OFFSET
            for side, s_old in (('l', 'L'), ('r', 'R')):
                W = row[f'Hand_{s_old}']
                q = W.to_quaternion() @ C[side]
                # KayKit wrist joint: the mitten centre sits where the shipped palm was
                palm_old = W @ Vector((0, 0.06, 0))
                # the KayKit ball hand is bigger than the shipped fingers: sit it on the cover edge,
                # outside the page text (camera space: outward and a little down)
                palm_old = palm_old + Vector(((-1 if side == 'l' else 1) * BOOK_HAND_OUT, 0, -0.02))
                wrist = palm_old - q.to_matrix() @ Vector((0, hand_len[side] * SCALE * 0.5, 0))
                tgt[side].matrix_world = Matrix.Translation(wrist) @ q.to_matrix().to_4x4()
            bpy.context.view_layer.update()
            pose = {b: rig.pose.bones[b].matrix.copy() for b in kk_bones}
            for b in BOOK_BONES:
                pose[b] = arm_space_pose(row[b])
            frames.append(pose)
        book_rows[clip] = frames
    for side in 'lr':
        for pb in (rig.pose.bones[f'wrist.{side}'], rig.pose.bones[f'hand.{side}']):
            for c in list(pb.constraints):
                pb.constraints.remove(c)
            pb.lock_ik_x = pb.lock_ik_y = pb.lock_ik_z = False
    for o in list(bpy.data.objects):
        if o.name.startswith('IK_'):
            bpy.data.objects.remove(o)
    B = rig.data.bones
    for clip in BOOK:
        out = []
        for pose in book_rows[clip]:
            fr = {}
            for name in kk_bones + BOOK_BONES:
                bone = B[name]
                if bone.parent:
                    P = pose[bone.parent.name]
                    local = (P @ bone.parent.matrix_local.inverted() @ bone.matrix_local).inverted() @ pose[name]
                else:
                    local = bone.matrix_local.inverted() @ pose[name]
                loc, rot, scl = local.decompose()
                fr[name] = (tuple(loc), tuple(rot), (1.0, 1.0, 1.0))
            out.append(fr)
        write_action(rig, clip, out)
        report['mapping'][clip] = dict(
            source='shipped grimoire animation (apprenti_fp.glb) + KayKit Med Idle_A body, arms IK to the shipped grips (baked)',
            frames=len(out), retime='none')

    # rest pose for the book bones in the non-book clips: closed book out of frame like the shipped clips
    # (the game hides the grimoire outside fp_book_*; the bones simply keep their rest)
    bpy.data.objects.remove(old)
    for a in list(bpy.data.actions):
        if not a.name.startswith('fp_'):
            bpy.data.actions.remove(a)

    # -- NLA: one track per clip + REVIEW_all
    ad = rig.animation_data
    ad.action = None
    x = 0
    rev = ad.nla_tracks.new()
    rev.name = 'REVIEW_all'
    for clip in ALL_CLIPS:
        a = bpy.data.actions[clip]
        t = ad.nla_tracks.new()
        t.name = clip
        st = t.strips.new(clip, 0, a)
        st.action_slot = a.slots[0]
        t.mute = True
        st2 = rev.strips.new(clip, x, a)
        st2.action_slot = a.slots[0]
        x = int(st2.frame_end) + 10
    rev.is_solo = True
    sc.frame_start, sc.frame_end = 0, x - 10

    # -- POVCam (blend only, not exported): origin, looking +Y = glTF -Z
    cam = bpy.data.objects.new('POVCam', bpy.data.cameras.new('POVCam'))
    sc.collection.objects.link(cam)
    cam.rotation_euler = Euler((math.radians(90), 0, 0))
    cam.data.sensor_fit = 'VERTICAL'
    cam.data.angle_y = math.radians(GAME_VFOV)
    cam.data.clip_start = 0.01
    sc.camera = cam
    sun = bpy.data.objects.new('KeySun', bpy.data.lights.new('KeySun', 'SUN'))
    sc.collection.objects.link(sun)
    sun.rotation_euler = Euler((math.radians(50), math.radians(10), math.radians(30)))
    sun.data.energy = 3.0
    sc.world = bpy.data.worlds.new('World')
    sc.world.color = (0.12, 0.12, 0.14)
    sc.render.engine = 'BLENDER_EEVEE'
    sc.view_settings.view_transform = 'Standard'

    export_and_check(rig, arms, cam)


# ----------------------------------------------------------------------------- export / checks / sheets

def solo_clip(rig, clip):
    ad = rig.animation_data
    for t in ad.nla_tracks:
        t.is_solo = False
        t.mute = True
    ad.action = bpy.data.actions[clip]
    ad.action_slot = ad.action.slots[0]


def in_frame(cam, p):
    from bpy_extras.object_utils import world_to_camera_view
    v = world_to_camera_view(sc, cam, p)
    return 0 <= v.x <= 1 and 0 <= v.y <= 1 and v.z > 0


def export_and_check(rig, arms, cam):
    sc.render.resolution_x, sc.render.resolution_y = 1920, 1080
    # visibility of the arms in the POVCam frame on every clip (palm / wrist samples)
    vis = {}
    for clip in ALL_CLIPS:
        solo_clip(rig, clip)
        a = bpy.data.actions[clip]
        n = int(a.frame_range[1])
        seen = 0
        for f in range(n + 1):
            sc.frame_set(f)
            pts = [rig.matrix_world @ rig.pose.bones[b].matrix.translation for b in
                   ('hand.l', 'hand.r', 'wrist.l', 'wrist.r', 'lowerarm.l', 'lowerarm.r')]
            if any(in_frame(cam, p) for p in pts):
                seen += 1
        vis[clip] = round(seen / (n + 1), 3)
    report['checks']['arms_in_povcam_frame'] = vis

    # sheets (POVCam, witnesses for held props / ladle, rendered only)
    render_sheets(rig, cam)

    # restore the review track and save
    ad = rig.animation_data
    ad.action = None
    for t in ad.nla_tracks:
        t.mute = t.name != 'REVIEW_all'
    ad.nla_tracks['REVIEW_all'].is_solo = True
    sc.frame_set(0)
    for c in [c for c in bpy.data.collections if c.name.startswith('glTF_not_exported')]:
        bpy.data.collections.remove(c)     # empty glTF-importer leftover
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT_BLEND), compress=True)

    # glTF: the rig, its arms and the grimoire only
    bpy.ops.object.select_all(action='DESELECT')
    rig.select_set(True)
    for o in rig.children:
        o.select_set(o.name in GRIMOIRE or o.name.startswith('Apprenti_FP_Bras'))
    bpy.ops.export_scene.gltf(filepath=str(OUT_GLB), export_format='GLB', use_selection=True,
                              export_animation_mode='ACTIONS', export_force_sampling=True,
                              export_cameras=False, export_lights=False, export_apply=False,
                              export_yup=True, export_skins=True, export_def_bones=False)
    verify_glb()
    DOCS.mkdir(parents=True, exist_ok=True)
    (DOCS / 'build_report.json').write_text(json.dumps(report, indent=1))
    print('CC0_BUILD_OK', json.dumps(report['checks']))


def verify_glb():
    import struct
    b = OUT_GLB.read_bytes()
    n = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + n])
    anims = sorted(a['name'] for a in j.get('animations', []))
    nodes = [nd['name'] for nd in j['nodes']]
    mesh_nodes = {nd['name']: nd for nd in j['nodes'] if 'mesh' in nd}
    meshes_uv = {name: 'TEXCOORD_0' in j['meshes'][nd['mesh']]['primitives'][0]['attributes']
                 for name, nd in mesh_nodes.items()}
    roots = [j['nodes'][i] for i in j['scenes'][0]['nodes']]
    c = report['checks']
    c['fp_clips'] = len([a for a in anims if a.startswith('fp_')])
    c['all_17_present'] = sorted(ALL_CLIPS) == [a for a in anims if a.startswith('fp_')]
    c['other_animations'] = [a for a in anims if not a.startswith('fp_')]
    c['sockets'] = {k: k in nodes for k in ('hand_R_socket', 'grip_R')}
    c['grimoire_meshes_with_uv'] = {k: meshes_uv.get(k, False) for k in GRIMOIRE}
    c['meshes'] = sorted(mesh_nodes)
    c['no_witness_or_camera'] = all(k in GRIMOIRE or k.startswith('Apprenti_FP_Bras') for k in mesh_nodes) \
        and not any('camera' in nd for nd in j['nodes'])
    c['root'] = [(r['name'], r.get('translation'), r.get('rotation'), r.get('scale')) for r in roots]
    c['glb_bytes'] = len(b)


def text_obj(cam, body, y):
    cu = bpy.data.curves.new('lbl', 'FONT')
    cu.body = body
    cu.size = 0.018
    cu.align_x = 'LEFT'
    o = bpy.data.objects.new('lbl', cu)
    sc.collection.objects.link(o)
    o.parent = cam
    o.location = (-0.262, y, -0.2)
    m = bpy.data.materials.new('lbl')
    m.use_nodes = True
    em = m.node_tree.nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = (1, 1, 1, 1)
    m.node_tree.links.new(em.outputs[0], m.node_tree.nodes['Material Output'].inputs[0])
    cu.materials.append(m)
    return o


def witnesses(rig):
    """Render-only props: ingredient/potion on hand_R_socket, ladle on grip_R."""
    def prim(kind, name, color, **kw):
        getattr(bpy.ops.mesh, f'primitive_{kind}_add')(**kw)
        o = bpy.context.active_object
        o.name = name
        m = bpy.data.materials.new(name)
        m.diffuse_color = color
        m.use_nodes = True
        m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = color
        o.data.materials.append(m)
        return o
    out = {}
    ing = prim('ico_sphere', 'TEMOIN_ingredient', (0.55, 0.2, 0.6, 1), radius=0.035, subdivisions=2)
    pot = prim('cylinder', 'TEMOIN_fiole', (0.2, 0.6, 0.9, 1), radius=0.025, depth=0.09)
    lad = prim('cylinder', 'TEMOIN_louche', (0.55, 0.35, 0.23, 1), radius=0.012, depth=0.7)
    lad.data.transform(Matrix.Translation((0, 0, -0.22)))
    lad.data.transform(Matrix.Rotation(math.radians(-90), 4, 'X'))   # cylinder Z -> bone -Y
    for o, bone in ((ing, 'hand_R_socket'), (pot, 'hand_R_socket'), (lad, 'grip_R')):
        o.parent = rig
        o.parent_type = 'BONE'
        o.parent_bone = bone
        o.matrix_parent_inverse = Matrix()
        o.hide_render = True
        out[o.name] = o
    # bone parenting puts the child at the bone tail: move it back to the head
    for o in out.values():
        o.location = (0, -rig.data.bones[o.parent_bone].length, 0)
        o.scale = (1 / SCALE,) * 3
    return out


def render_tile(path):
    sc.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


def montage(paths, cols, out, tile=(480, 270)):
    rows = (len(paths) + cols - 1) // cols
    W, H = tile
    sheet = np.full((rows * (H + 4) + 4, cols * (W + 4) + 4, 4), 0.95, np.float32)
    for k, p in enumerate(paths):
        im = bpy.data.images.load(str(p))
        px = np.array(im.pixels[:], np.float32).reshape(im.size[1], im.size[0], 4)
        r, c = divmod(k, cols)
        y0 = sheet.shape[0] - (r + 1) * (H + 4)
        sheet[y0:y0 + H, 4 + c * (W + 4):4 + c * (W + 4) + W] = px
        bpy.data.images.remove(im)
    img = bpy.data.images.new('sheet', sheet.shape[1], sheet.shape[0], alpha=True)
    img.pixels = sheet.ravel()
    img.filepath_raw = str(out)
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)


def render_sheets(rig, cam):
    DOCS.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.gettempdir()) / 'cc0_pro_tiles'
    tmp.mkdir(exist_ok=True)
    sc.render.resolution_x, sc.render.resolution_y = 480, 270
    wit = witnesses(rig)
    for o in rig.children:
        if o.name in GRIMOIRE:
            o.hide_render = True
    times = {'fp_grab': 0.43, 'fp_pickup_ground': 0.53, 'fp_throw': 0.47, 'fp_drink': 1.1, 'fp_stir': 0.8,
             'fp_punch': 0.2, 'fp_punch_left': 0.2}
    show = {'fp_hold': ['TEMOIN_ingredient'], 'fp_hold_potion': ['TEMOIN_fiole'], 'fp_drink': ['TEMOIN_fiole'],
            'fp_grab': ['TEMOIN_ingredient'], 'fp_stir': ['TEMOIN_louche']}
    tiles = []
    lbl = text_obj(cam, '', 0.12)
    for clip in ALL_CLIPS[:13]:
        solo_clip(rig, clip)
        a = bpy.data.actions[clip]
        f = int(round(times[clip] * FPS)) if clip in times else int(a.frame_range[1] * 0.4)
        for o in wit.values():
            o.hide_render = o.name not in show.get(clip, [])
        lbl.data.body = f'{clip}  f{f}  <- {report["mapping"][clip]["source"].replace("KayKit Med ", "")}'
        sc.frame_set(f)
        p = tmp / f'{clip}.png'
        render_tile(p)
        tiles.append(p)
    for o in wit.values():
        o.hide_render = True
    solo_clip(rig, 'fp_run')
    n = int(bpy.data.actions['fp_run'].frame_range[1])
    for k in range(4):
        f = int(round(k * n / 4))
        lbl.data.body = f'fp_run  f{f}/{n}  (sprint strip {k + 1}/4)'
        sc.frame_set(f)
        p = tmp / f'run_{k}.png'
        render_tile(p)
        tiles.append(p)
    montage(tiles, 4, DOCS / 'sheet_loco_actions.png')
    # grimoire sheet: 2 frames per clip
    for o in rig.children:
        if o.name in GRIMOIRE:
            o.hide_render = False
    tiles = []
    for clip in BOOK:
        solo_clip(rig, clip)
        n = int(bpy.data.actions[clip].frame_range[1])
        at = {'fp_book_open': 1.1, 'fp_book_flip': 0.5, 'fp_book_close': 0.4, 'fp_book_idle': 1.0}[clip]
        for f in (int(round(at * FPS)), min(n, int(round(at * FPS)) + 8) if clip != 'fp_book_idle' else 0):
            lbl.data.body = f'{clip}  f{f}/{n}'
            sc.frame_set(f)
            p = tmp / f'{clip}_{f}.png'
            render_tile(p)
            tiles.append(p)
    montage(tiles, 4, DOCS / 'sheet_grimoire.png')
    bpy.data.objects.remove(lbl)
    for o in wit.values():
        o.hide_viewport = True
    sc.render.resolution_x, sc.render.resolution_y = 1920, 1080


if __name__ == '__main__':
    main()
