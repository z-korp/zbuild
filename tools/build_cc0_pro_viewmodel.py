"""POV arms viewmodel: professional CC0 KayKit motion on our smooth Peak arms (Apprenti_FP).

    blender -b --factory-startup --python tools/build_cc0_pro_viewmodel.py

Writes, from scratch and reproducibly:
  preview/characters/3d/apprenti_fp_cc0_pro.blend
  preview/characters/3d/apprenti_fp_cc0_pro.glb       drop-in for public/models/apprenti_fp.glb
  docs/blender-cc0-pro-anims/sheet_loco_actions.png
  docs/blender-cc0-pro-anims/sheet_grimoire.png
  docs/blender-cc0-pro-anims/build_report.json

Motion source (CC0-1.0, downloaded on first run into the system temp folder, pinned commit):
KayKit Character Animations by Kay Lousberg, as packaged in sketchpunklabs/kaykit_char
(res/anim/Med_*.glb, Rig_Medium skeleton). See docs/blender-cc0-pro-anims/SOURCE.md.
Only the motion is used: the KayKit mannequin mesh is not imported into the result.

Model: the Peak arms of public/models/apprenti_fp.glb (Apprenti_FP armature, Apprenti_FP_Mains:
round forearms and 4-finger hands, shoulders under and in front of the eye), given three Peak
materials (skin, terracotta sleeve, gold cuff), plus its 5 grimoire meshes and book bones.

Transfer (pure FK, no hand-written arm curves on the 13 KayKit clips):
  * every frame, the world rotation of KayKit upperarm / lowerarm / hand relative to the KayKit
    rest pose is applied to UpperArm / ForeArm / Hand relative to the Apprenti_FP rest pose
    (both rests are T-poses, palms down); the twist of the hand around the forearm goes to the
    forearm (a round tube), so the wrist never wrings;
  * the KayKit chest motion (bob, sway) moves the Apprenti_FP shoulders (60 %);
  * POV framing: POVCam looks straight ahead (0 degree pitch, 75 degrees vertical FOV). The
    arms of a third-person clip hang out of such a frame, so each clip gets one constant
    additive shoulder rotation (both arms raised forward by `alpha`, fitted per clip so the
    hands sit in the lower third in idle/walk and come up into the frame in the actions). The
    rhythm, swing and follow-through of the KayKit curves are untouched;
  * fingers: a curl per clip (relaxed, fist, grip, open-then-close on grab/pick-up,
    close-then-open on the throw release);
  * loops are the KayKit actions frame for frame; one-shots are only re-timed (the part before
    the key moment lands on viewmodel.js `at`, the rest plays at its original speed);
    fp_punch_left is the exact left/right mirror of the punch.
Grimoire: the shipped fp_book_* clips (Peak hands on the cover edges); in fp_book_flip the right
hand now follows the turning page (IK, baked) and comes back to the edge.

Contract of src/viewmodel.js: 17 fp_* clips, bones hand_R_socket and grip_R (+Y up, the ladle
hangs along -Y), meshes Grimoire, Grimoire_PageL/R, Grimoire_PageFlip/FlipBack; the glTF root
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
from mathutils import Euler, Matrix, Quaternion, Vector

REPO = Path(__file__).resolve().parent.parent
OUT_BLEND = REPO / 'preview/characters/3d/apprenti_fp_cc0_pro.blend'
OUT_GLB = REPO / 'preview/characters/3d/apprenti_fp_cc0_pro.glb'
DOCS = REPO / 'docs/blender-cc0-pro-anims'
SHIPPED_GLB = REPO / 'public/models/apprenti_fp.glb'      # Peak arms, grimoire, book clips

KAYKIT_SHA = 'de0d7e8749bfbe2dd175d4184d77bc89d752cd51'
KAYKIT_RAW = f'https://raw.githubusercontent.com/sketchpunklabs/kaykit_char/{KAYKIT_SHA}/res'
KAYKIT_FILES = [f'anim/Med_{n}.glb' for n in ('MovementBasic', 'General', 'CombatMelee', 'Tools')] + [
    'models/mannequin_v2/manny_med_mod.gltf', 'models/mannequin_v2/manny_med_mod.bin',
    'models/mannequin_v2/mannequin_texture.png']
CACHE = Path(tempfile.gettempdir()) / f'kaykit_char_{KAYKIT_SHA[:8]}'

FPS = 30
GAME_VFOV = 75.0
TAN_V = math.tan(math.radians(GAME_VFOV) / 2)
ASPECT = 16 / 9
# Apprenti_FP shoulders sit 50 cm under the eye (made for the hand-keyed clips, hands held high):
# KayKit arms hang from the shoulder, so the POV shoulders go up and back, like a real body
SHOULDER_OFFSET = Vector((0.0, -0.10, 0.24))   # camera space
BOB = 0.6                 # share of the KayKit chest motion given to the Peak shoulders
CUFF = 0.045              # forearm length (m) next to the wrist painted gold
STIR_AT = 0.8             # viewmodel.js stir `at`

PEAK = {  # Principled Base Color only (three.js turns it into MeshToonNodeMaterial)
    'Mat_Peau': '#F0B995', 'Mat_Manches': '#D86A2E', 'Mat_Or': '#C9A23F'}

LOOPS = {'fp_idle': 'Idle_A', 'fp_walk': 'Walking_A', 'fp_run': 'Running_A',
         'fp_hold': 'Holding_A', 'fp_hold_potion': 'Holding_B', 'fp_stir': 'Working_A'}
ONESHOTS = {  # clip: (source, key moment detector, viewmodel.js `at`)
    'fp_jump': (os.environ.get('CC0_JUMP', 'Jump_Full_Short'), None, None),
    'fp_grab': ('Interact', 'reach', 0.43),
    'fp_pickup_ground': ('PickUp', 'lowest', 0.53),
    'fp_throw': ('Throw', 'fastest', 0.47),
    'fp_drink': ('Use_Item', 'mouth', 1.10),
    'fp_punch': ('Melee_Unarmed_Attack_Punch_A', 'reach', 0.20),
    'fp_punch_left': ('Melee_Unarmed_Attack_Punch_A', 'reach', 0.20),   # mirrored
}
# where the higher hand should sit on screen on average (normalised device y, -1 = bottom edge)
FRAMING = {'fp_idle': -0.62, 'fp_walk': -0.60, 'fp_jump': -0.50, 'fp_run': -0.40,
           'fp_hold': -0.30, 'fp_hold_potion': -0.30, 'fp_grab': -0.25, 'fp_pickup_ground': -0.45,
           'fp_throw': -0.25, 'fp_drink': -0.20, 'fp_stir': -0.35, 'fp_punch': -0.20, 'fp_punch_left': -0.20}
BOOK = ['fp_book_open', 'fp_book_idle', 'fp_book_flip', 'fp_book_close']
GRIMOIRE = ['Grimoire', 'Grimoire_PageL', 'Grimoire_PageR', 'Grimoire_PageFlip', 'Grimoire_PageFlipBack']
ALL_CLIPS = ['fp_idle', 'fp_walk', 'fp_run', 'fp_jump', 'fp_hold', 'fp_hold_potion', 'fp_grab',
             'fp_pickup_ground', 'fp_throw', 'fp_drink', 'fp_stir', 'fp_punch', 'fp_punch_left'] + BOOK
ARM_MAP = {'upperarm': 'UpperArm', 'lowerarm': 'ForeArm', 'hand': 'Hand'}
FINGERS = ('Index', 'Middle', 'Ring', 'Pinky')
REST_PALM = Vector((0, 0, -1))   # Apprenti_FP T-pose: palms down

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
        for b in fr:
            loc, q, s = fr[mirror_name(b)]
            m[b] = ((-loc[0], loc[1], loc[2]), (q[0], q[1], -q[2], -q[3]), s)
        out.append(m)
    return out


def smoothstep(e0, e1, x):
    t = min(max((x - e0) / max(e1 - e0, 1e-6), 0.0), 1.0)
    return t * t * (3 - 2 * t)


def curls(clip, t, at):
    """(right fingers, right thumb, left fingers, left thumb) curl, 0 open .. 1 fist."""
    relaxed = (0.25, 0.2)
    if clip in ('fp_idle', 'fp_walk', 'fp_jump'):
        r = relaxed
        l_ = relaxed
    elif clip in ('fp_run', 'fp_punch', 'fp_punch_left'):
        r = l_ = (0.8, 0.65)
    elif clip in ('fp_hold', 'fp_hold_potion', 'fp_drink', 'fp_stir'):
        r, l_ = (0.72, 0.55), (0.3, 0.2)
    elif clip in ('fp_grab', 'fp_pickup_ground'):
        k = smoothstep(at - 0.15, at, t)
        r, l_ = (0.1 + 0.75 * k, 0.05 + 0.55 * k), (0.3, 0.2)
    elif clip == 'fp_throw':
        k = smoothstep(at, at + 0.08, t)
        r, l_ = (0.85 - 0.8 * k, 0.6 - 0.55 * k), (0.3, 0.2)
    else:
        r = l_ = relaxed
    return r[0], r[1], l_[0], l_[1]


# ----------------------------------------------------------------------------- build

def main():
    global sc
    src = fetch()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.fps = FPS

    # -- Peak arms + grimoire + book clips (the shipped viewmodel)
    bpy.ops.import_scene.gltf(filepath=str(SHIPPED_GLB))
    fp = bpy.data.objects['Apprenti_FP']
    mains = bpy.data.objects['Apprenti_FP_Mains']
    shipped = {a.name: a for a in bpy.data.actions if a.name.startswith('fp_')}
    for a in shipped.values():
        a.name = 'SHIPPED_' + a.name
    for o in list(bpy.data.objects):
        if o.name.startswith('Icosphere'):
            bpy.data.objects.remove(o)
    fad = fp.animation_data or fp.animation_data_create()
    for t in list(fad.nla_tracks):
        fad.nla_tracks.remove(t)
    fad.action = None
    for pb in fp.pose.bones:
        pb.rotation_mode = 'QUATERNION'
    FB = fp.data.bones

    # -- KayKit: motion only (the mannequin meshes are deleted on import)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(src / 'models/mannequin_v2/manny_med_mod.gltf'))
    kk = bpy.data.objects['Rig_Medium']
    for o in set(bpy.data.objects) - before:
        if o is not kk:
            bpy.data.objects.remove(o)
    before = set(bpy.data.objects)
    for f in KAYKIT_FILES:
        if f.endswith('.glb'):
            bpy.ops.import_scene.gltf(filepath=str(src / f))
    for o in set(bpy.data.objects) - before:
        bpy.data.objects.remove(o)
    kact = {a.name.split('|')[-1]: a for a in bpy.data.actions if '|' in a.name}
    for a in list(kact.values()) + list(shipped.values()):   # drop the glTF object-level channels
        for sl in a.slots:
            bag = anim_utils.action_get_channelbag_for_slot(a, sl)
            if bag:
                for fc in [fc for fc in bag.fcurves if not fc.data_path.startswith('pose.bones')]:
                    bag.fcurves.remove(fc)
    kk_bones = [b.name for b in kk.data.bones]
    # character faces the camera's forward (+Y): KayKit faces -Y in Blender, turn it 180 degrees
    kk.matrix_world = Matrix.Rotation(math.pi, 4, 'Z') @ kk.matrix_world
    for pb in kk.pose.bones:
        pb.rotation_mode = 'QUATERNION'
    kk_mw = kk.matrix_world.copy()

    # -- Peak materials: skin (hand, fingers), terracotta sleeve (forearm), gold cuff at the wrist
    me = mains.data
    me.materials.clear()
    for n in PEAK:
        me.materials.append(peak_material(n))
    vg = {g.index: g.name for g in mains.vertex_groups}
    for p in me.polygons:
        tot = {}
        for vi in p.vertices:
            for g in me.vertices[vi].groups:
                tot[vg[g.group]] = tot.get(vg[g.group], 0) + g.weight
        dom = max(tot, key=tot.get) if tot else ''
        if dom.startswith('ForeArm_'):
            side = dom[-1]
            wrist = FB[f'Hand_{side}'].head_local
            axis = FB[f'ForeArm_{side}'].matrix_local.to_3x3().col[1].normalized()
            c = mains.matrix_world @ p.center
            p.material_index = 2 if (wrist - c).dot(axis) < CUFF else 1
        else:
            p.material_index = 0

    # -- rest correspondence KayKit -> Apprenti_FP (world rotations, both T-pose palms down)
    for pb in kk.pose.bones:
        pb.matrix_basis = Matrix()
    bpy.context.view_layer.update()
    Cmap, P_rest = {}, {}
    for s_k, s_p in (('l', 'L'), ('r', 'R')):
        for k, p in ARM_MAP.items():
            wk = (kk_mw @ kk.data.bones[f'{k}.{s_k}'].matrix_local).to_quaternion()
            wp = (fp.matrix_world @ FB[f'{p}_{s_p}'].matrix_local).to_quaternion()
            Cmap[f'{p}_{s_p}'] = wk.inverted() @ wp
    for name in [b.name for b in FB]:
        P_rest[name] = FB[name].matrix_local.to_quaternion()
    sock = {'R': FB['Hand_R'].matrix_local.inverted() @ FB['hand_R_socket'].head_local,
            'L': FB['Hand_L'].matrix_local.inverted() @ FB['hand_L_socket'].head_local}

    def curl_axis(name):
        b = FB[name]
        if name.startswith('Thumb'):
            axis = REST_PALM * (1 if name.endswith('_R') else -1)
        else:
            axis = b.matrix_local.to_3x3().col[1].cross(REST_PALM)
        return (b.matrix_local.to_3x3().inverted() @ axis).normalized()
    CURL_AX = {b.name: curl_axis(b.name) for b in FB if b.name[:-2].rstrip('0123456789') in FINGERS + ('Thumb',)}

    # -- KayKit source frames per clip (original keys; one-shots re-timed; punch_left mirrored)
    src_frames = {}
    for clip, name in LOOPS.items():
        a = kact[name]
        f0, f1 = a.frame_range
        n = int(round(f1 - f0))
        src_frames[clip] = sample(kk, a, [f0 + i for i in range(n + 1)], kk_bones)
        report['mapping'][clip] = dict(source=f'KayKit {name}', frames=n + 1, retime='none (original keys, loop)')
    for clip, (name, det, at) in ONESHOTS.items():
        a = kact[name]
        f0, f1 = a.frame_range
        src_len = (f1 - f0) / FPS
        key_t = None
        if det:
            fr = [f0 + i * 0.5 for i in range(int((f1 - f0) * 2) + 1)]
            assign(kk, a)
            pos, head = [], []
            for f in fr:
                set_frame(f)
                pos.append(kk_mw @ kk.pose.bones['hand.r'].head)
                head.append(kk_mw @ kk.pose.bones['head'].head)
            if det == 'reach':
                k = max(range(len(fr)), key=lambda i: pos[i].y)
            elif det == 'lowest':
                k = min(range(len(fr)), key=lambda i: pos[i].z)
            elif det == 'fastest':
                sp = [0] + [(pos[i] - pos[i - 1]).length for i in range(1, len(fr))]
                k = max(range(len(fr)), key=lambda i: sp[i])
            else:   # mouth
                k = min(range(len(fr)), key=lambda i: (pos[i] - head[i]).length)
            key_t = (fr[k] - f0) / FPS
        if key_t:
            n = int(round((at + src_len - key_t) * FPS))

            def warp(t, key_t=key_t, at=at):
                return t * key_t / at if t <= at else key_t + (t - at)
        else:
            n = int(round(src_len * FPS))

            def warp(t):
                return t
        frames = sample(kk, a, [f0 + warp(i / FPS) * FPS for i in range(n + 1)], kk_bones)
        if clip == 'fp_punch_left':
            frames = mirrored(frames)
        src_frames[clip] = frames
        report['mapping'][clip] = dict(
            source=f'KayKit {name}' + (' (mirrored)' if clip == 'fp_punch_left' else ''), frames=n + 1,
            key_moment_src_s=round(key_t, 3) if key_t else None, at_s=at,
            retime=(f'{key_t:.2f}s -> {at:.2f}s before the key moment, original speed after' if key_t else 'none'))
    assign(kk, None)

    # -- world rotations of the KayKit arm bones and chest motion, per frame
    kk_world = {}
    for clip, frames in src_frames.items():
        rows = []
        for fr in frames:
            for b, (l, q, s) in fr.items():
                pb = kk.pose.bones[b]
                pb.location, pb.rotation_quaternion, pb.scale = l, q, s
            bpy.context.view_layer.update()
            row = {}
            for s_k, s_p in (('l', 'L'), ('r', 'R')):
                for k, p in ARM_MAP.items():
                    row[f'{p}_{s_p}'] = (kk_mw @ kk.pose.bones[f'{k}.{s_k}'].matrix).to_quaternion()
                row[f'chest_{s_p}'] = kk_mw @ kk.pose.bones[f'upperarm.{s_k}'].head
            rows.append(row)
        mean = {s: sum((r[f'chest_{s}'] for r in rows), Vector()) / len(rows) for s in 'LR'}
        for r in rows:
            for s in 'LR':
                r[f'bob_{s}'] = (r[f'chest_{s}'] - mean[s]) * BOB
        kk_world[clip] = rows
    for pb in kk.pose.bones:
        pb.matrix_basis = Matrix()

    # -- Peak pose from the KayKit rotations (+ the clip's shoulder raise alpha)
    def peak_targets(row, alpha):
        O = Quaternion(Vector((1, 0, 0)), math.radians(alpha))
        out = {}
        for s in 'LR':
            up = O @ row[f'UpperArm_{s}'] @ Cmap[f'UpperArm_{s}']
            fo = O @ row[f'ForeArm_{s}'] @ Cmap[f'ForeArm_{s}']
            ha = O @ row[f'Hand_{s}'] @ Cmap[f'Hand_{s}']
            rel = fo.inverted() @ ha                        # hand twist goes to the forearm tube
            tw = Quaternion((rel.w, 0, rel.y, 0))
            tw = tw.normalized() if tw.magnitude > 1e-6 else Quaternion()
            fo = fo @ tw
            out[s] = (up, fo, ha)
        return out

    def palm_and_elbow(row, alpha, shift=Vector()):
        t = peak_targets(row, alpha)
        res = {}
        for s in 'LR':
            up, fo, ha = t[s]
            uh = FB[f'UpperArm_{s}'].head_local + row[f'bob_{s}'] + SHOULDER_OFFSET + shift
            fh = uh + up.to_matrix() @ Vector((0, FB[f'UpperArm_{s}'].length, 0))
            hh = fh + fo.to_matrix() @ Vector((0, FB[f'ForeArm_{s}'].length, 0))
            res[s] = (hh + ha.to_matrix() @ sock[s], fh)
        return res

    def ndc(p):
        if p.y < 0.02:
            return (0.0, -3.0)
        return (p.x / (p.y * TAN_V * ASPECT), p.z / (p.y * TAN_V))

    alphas, backs = {}, {}
    for clip in src_frames:
        rows = kk_world[clip][::max(1, len(kk_world[clip]) // 10)]
        best = None
        grid = [(a * 2.5, Vector((0, -b * 0.06, -d * 0.08))) for a in range(0, 45) for b in range(3) for d in range(3)]
        for alpha, shift in grid:
            ys, elbow_in, out = [], 0, 0
            for r in rows:
                pe = palm_and_elbow(r, alpha, shift)
                hs = [ndc(pe[s][0]) for s in 'LR']
                ys.append(max(h[1] for h in hs))
                out += all(abs(h[0]) > 1 or abs(h[1]) > 1 for h in hs)
                elbow_in += sum(1 for s in 'LR' if abs(ndc(pe[s][1])[0]) < 1 and -1 < ndc(pe[s][1])[1] < 1)
            # the Peak mesh stops at the elbow: an elbow inside the frame shows the open sleeve end;
            # both hands out of the frame is the other failure; the shoulders move only when it pays
            cost = (abs(sum(ys) / len(ys) - FRAMING[clip]) + 3.0 * elbow_in / (2 * len(rows))
                    + 1.5 * out / len(rows) + 0.2 * shift.length)
            if best is None or cost < best[0]:
                best = (cost, alpha, shift)
        alphas[clip], backs[clip] = best[1], best[2]
        report['mapping'][clip]['shoulder_raise_deg'] = best[1]
        report['mapping'][clip]['shoulder_shift_m'] = [round(x, 2) for x in best[2]]

    def peak_frames(clip, at=None):
        out = []
        for i, row in enumerate(kk_world[clip]):
            t = peak_targets(row, alphas[clip])
            fr = {'FP_Root': ((0, 0, 0), (1, 0, 0, 0), (1, 1, 1))}
            cr = curls(clip, i / FPS, at or 0)
            for s in 'LR':
                up, fo, ha = t[s]
                sh_rest = P_rest[f'Shoulder_{s}']
                fr[f'Shoulder_{s}'] = (tuple(sh_rest.inverted() @ (row[f'bob_{s}'] + SHOULDER_OFFSET + backs[clip])), (1, 0, 0, 0), (1, 1, 1))
                chain = [(f'UpperArm_{s}', sh_rest, up), (f'ForeArm_{s}', up, fo), (f'Hand_{s}', fo, ha)]
                parent_rest = {f'UpperArm_{s}': f'Shoulder_{s}', f'ForeArm_{s}': f'UpperArm_{s}', f'Hand_{s}': f'ForeArm_{s}'}
                for name, parent_world, target in chain:
                    basis = P_rest[name].inverted() @ P_rest[parent_rest[name]] @ parent_world.inverted() @ target
                    fr[name] = ((0, 0, 0), tuple(basis), (1, 1, 1))
                fc, tc = (cr[0], cr[1]) if s == 'R' else (cr[2], cr[3])
                for fn in FINGERS:
                    for j, a in enumerate((70, 90, 65), 1):
                        b = f'{fn}{j}_{s}'
                        fr[b] = ((0, 0, 0), tuple(Quaternion(CURL_AX[b], math.radians(a * fc))), (1, 1, 1))
                for j, a in enumerate((30, 40, 40), 1):
                    b = f'Thumb{j}_{s}'
                    fr[b] = ((0, 0, 0), tuple(Quaternion(CURL_AX[b], math.radians(a * tc))), (1, 1, 1))
            out.append(fr)
        return out

    for clip in src_frames:
        at = ONESHOTS.get(clip, (None, None, None))[2]
        write_action(fp, clip, peak_frames(clip, at))

    # -- grip_R re-oriented from the stir pose: the ladle (along -Y) hangs straight down on screen
    row = kk_world['fp_stir'][int(round(STIR_AT * FPS)) % len(kk_world['fp_stir'])]
    ha = peak_targets(row, alphas['fp_stir'])['R'][2]
    along = ha.to_matrix().col[1]
    up = Vector((0, 0, 1))
    zax = (along - up * along.dot(up)).normalized()
    G = Matrix((zax.cross(up), up, zax)).transposed()
    grip_rest = FB['Hand_R'].matrix_local.to_3x3() @ ha.to_matrix().inverted() @ G
    bpy.context.view_layer.objects.active = fp
    bpy.ops.object.mode_set(mode='EDIT')
    g = fp.data.edit_bones['grip_R']
    ln = g.length
    g.tail = g.head + grip_rest.col[1] * ln
    g.align_roll(grip_rest.col[2])
    bpy.ops.object.mode_set(mode='OBJECT')

    # -- grimoire clips: shipped Peak hands; in fp_book_flip the right hand follows the turning page
    for clip in BOOK:
        a = shipped[clip]
        if clip != 'fp_book_flip':
            a.name = clip
            report['mapping'][clip] = dict(source='shipped Apprenti_FP grimoire clip (Peak hands on the cover edges)',
                                           frames=int(a.frame_range[1]) + 1, retime='none')
            continue
        f0, f1 = a.frame_range
        n = int(round(f1 - f0))
        bones = sorted({fc.data_path.split('"')[1] for fc in anim_utils.action_get_channelbag_for_slot(
            a, a.slots[0]).fcurves if fc.data_path.startswith('pose.bones')})
        base = sample(fp, a, [f0 + i for i in range(n + 1)], bones)
        Hw, Pw, ang = [], [], []
        for i in range(n + 1):
            set_frame(f0 + i)
            Hw.append(fp.matrix_world @ fp.pose.bones['Hand_R'].matrix)
            Pw.append(fp.matrix_world @ fp.pose.bones['Grimoire_Flip2'].tail)
            ang.append(math.degrees(fp.pose.bones['Grimoire_Flip1'].matrix_basis.to_quaternion().angle))
        a_max = max(ang)
        t0 = next(i for i, x in enumerate(ang) if x > 3)
        t1 = next(i for i, x in enumerate(ang) if x > 0.5 * a_max)
        t2 = next(i for i, x in enumerate(ang) if x > 0.97 * a_max)
        off = Hw[t0].translation - Pw[t0]
        tgt = bpy.data.objects.new('IK_flip_target', None)
        sc.collection.objects.link(tgt)
        pole = bpy.data.objects.new('IK_flip_pole', None)
        sc.collection.objects.link(pole)
        pole.location = fp.matrix_world @ Vector((0.8, 0.01, -0.59))
        ik = fp.pose.bones['ForeArm_R'].constraints.new('IK')
        ik.target, ik.chain_count, ik.pole_target, ik.pole_angle = tgt, 2, pole, math.radians(-50)
        cr = fp.pose.bones['Hand_R'].constraints.new('COPY_ROTATION')
        cr.target = tgt
        for i in range(n + 1):
            set_frame(f0 + i)
            w = smoothstep(t0, (t0 + t1) / 2, i) * (1 - smoothstep(t1, t2, i))
            p = Hw[i].translation.lerp(Pw[i] + off * 0.6, w * 0.85)
            tgt.matrix_world = Matrix.Translation(p) @ Hw[i].to_quaternion().to_matrix().to_4x4()
            bpy.context.view_layer.update()
            pm = {b: fp.pose.bones[b].matrix.copy() for b in ('UpperArm_R', 'ForeArm_R', 'Hand_R', 'Shoulder_R')}
            for b in ('UpperArm_R', 'ForeArm_R', 'Hand_R'):
                bone = FB[b]
                P = pm[bone.parent.name]
                local = (P @ bone.parent.matrix_local.inverted() @ bone.matrix_local).inverted() @ pm[b]
                loc, rot, _ = local.decompose()
                base[i][b] = (tuple(loc), tuple(rot), (1, 1, 1))
        fp.pose.bones['ForeArm_R'].constraints.remove(ik)
        fp.pose.bones['Hand_R'].constraints.remove(cr)
        bpy.data.objects.remove(tgt)
        bpy.data.objects.remove(pole)
        assign(fp, None)
        write_action(fp, clip, base)
        report['mapping'][clip] = dict(
            source='shipped Apprenti_FP grimoire clip; right hand follows the turning page (IK, baked)',
            frames=n + 1, retime='none', follow_frames=[t0, t1, t2])

    # -- clean-up: no KayKit rig, no source actions
    bpy.data.objects.remove(kk)
    for a in list(bpy.data.actions):
        if not a.name.startswith('fp_'):
            bpy.data.actions.remove(a)
    for arm in [d for d in bpy.data.armatures if d.users == 0]:
        bpy.data.armatures.remove(arm)

    # -- NLA: one track per clip + REVIEW_all
    ad = fp.animation_data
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

    # -- POVCam (blend only): origin, horizontal (looking +Y = glTF -Z), 75 degrees vertical
    cam = bpy.data.objects.new('POVCam', bpy.data.cameras.new('POVCam'))
    sc.collection.objects.link(cam)
    cam.rotation_euler = Euler((math.radians(90), 0, 0))
    cam.data.sensor_fit = 'VERTICAL'
    cam.data.angle_y = math.radians(GAME_VFOV)
    cam.data.clip_start = 0.01
    sc.camera = cam
    # preview light from behind the eye, soft: the turning page casts no hard shadow on the left page
    sun = bpy.data.objects.new('KeySun', bpy.data.lights.new('KeySun', 'SUN'))
    sc.collection.objects.link(sun)
    sun.rotation_euler = Euler((math.radians(40), 0, math.radians(15)))
    sun.data.energy = 3.0
    sun.data.angle = math.radians(25)
    sc.world = bpy.data.worlds.new('World')
    sc.world.color = (0.22, 0.22, 0.25)
    sc.render.engine = 'BLENDER_EEVEE'
    sc.view_settings.view_transform = 'Standard'

    export_and_check(fp, cam)


# ----------------------------------------------------------------------------- export / checks / sheets

def solo_clip(rig, clip):
    ad = rig.animation_data
    for t in ad.nla_tracks:
        t.is_solo = False
        t.mute = True
    ad.action = bpy.data.actions[clip]
    ad.action_slot = ad.action.slots[0]


def to_ndc(cam, p):
    from bpy_extras.object_utils import world_to_camera_view
    v = world_to_camera_view(sc, cam, p)
    return 2 * v.x - 1, 2 * v.y - 1, v.z


def export_and_check(rig, cam):
    sc.render.resolution_x, sc.render.resolution_y = 1920, 1080
    vis, elbows, low = {}, {}, {}
    for clip in ALL_CLIPS:
        solo_clip(rig, clip)
        n = int(bpy.data.actions[clip].frame_range[1])
        seen = el = 0
        ys = []
        for f in range(n + 1):
            sc.frame_set(f)
            hands = [to_ndc(cam, rig.matrix_world @ rig.pose.bones[b].matrix.translation) for b in ('Hand_L', 'Hand_R')]
            elb = [to_ndc(cam, rig.matrix_world @ rig.pose.bones[b].matrix.translation) for b in ('ForeArm_L', 'ForeArm_R')]
            if any(abs(x) <= 1 and abs(y) <= 1 and z > 0 for x, y, z in hands):
                seen += 1
            el += sum(1 for x, y, z in elb if abs(x) < 0.98 and abs(y) < 0.98 and z > 0)
            ys.append(max(y for _, y, _ in hands))
        vis[clip] = round(seen / (n + 1), 3)
        elbows[clip] = round(el / (2 * (n + 1)), 3)
        low[clip] = round(sum(ys) / len(ys), 2)
    report['checks']['hands_in_povcam_frame'] = vis
    report['checks']['elbows_inside_frame_share'] = elbows
    report['checks']['higher_hand_mean_ndc_y'] = low

    render_sheets(rig, cam)

    ad = rig.animation_data
    ad.action = None
    for t in ad.nla_tracks:
        t.mute = t.name != 'REVIEW_all'
    ad.nla_tracks['REVIEW_all'].is_solo = True
    sc.frame_set(0)
    for c in [c for c in bpy.data.collections if c.name.startswith('glTF_not_exported')]:
        bpy.data.collections.remove(c)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT_BLEND), compress=True)

    bpy.ops.object.select_all(action='DESELECT')
    rig.select_set(True)
    for o in rig.children:
        o.select_set(o.name in GRIMOIRE or o.name == 'Apprenti_FP_Mains')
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
    c = report['checks']
    c['fp_clips'] = len([a for a in anims if a.startswith('fp_')])
    c['all_17_present'] = sorted(ALL_CLIPS) == [a for a in anims if a.startswith('fp_')]
    c['other_animations'] = [a for a in anims if not a.startswith('fp_')]
    c['sockets'] = {k: k in nodes for k in ('hand_R_socket', 'grip_R')}
    c['grimoire_meshes_with_uv'] = {k: meshes_uv.get(k, False) for k in GRIMOIRE}
    c['meshes'] = sorted(mesh_nodes)
    c['no_mannequin_witness_or_camera'] = set(mesh_nodes) == set(GRIMOIRE) | {'Apprenti_FP_Mains'} \
        and not any('camera' in nd for nd in j['nodes']) and not any('Mannequin' in x or 'Rig_Medium' in x for x in nodes)
    arms = j['meshes'][mesh_nodes['Apprenti_FP_Mains']['mesh']]
    c['arm_materials'] = [
        (j['materials'][p['material']]['name'],
         [round(x, 3) for x in j['materials'][p['material']].get('pbrMetallicRoughness', {}).get('baseColorFactor', [])])
        for p in arms['primitives']]
    c['root'] = [(j['nodes'][i]['name'], j['nodes'][i].get('translation'), j['nodes'][i].get('rotation'))
                 for i in j['scenes'][0]['nodes']]
    c['glb_bytes'] = len(b)


def text_obj(cam, body, y):
    cu = bpy.data.curves.new('lbl', 'FONT')
    cu.body = body
    cu.size = 0.016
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
    """Render-only props: ingredient/potion on hand_R_socket, ladle on grip_R (never exported)."""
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
    ing = prim('ico_sphere', 'TEMOIN_ingredient', (0.55, 0.2, 0.6, 1), radius=0.03, subdivisions=2)
    pot = prim('cylinder', 'TEMOIN_fiole', (0.2, 0.6, 0.9, 1), radius=0.022, depth=0.08)
    lad = prim('cylinder', 'TEMOIN_louche', (0.55, 0.35, 0.23, 1), radius=0.012, depth=0.7)
    lad.data.transform(Matrix.Translation((0, 0, -0.22)))
    lad.data.transform(Matrix.Rotation(math.radians(-90), 4, 'X'))   # cylinder Z -> bone -Y
    for o, bone in ((ing, 'hand_R_socket'), (pot, 'hand_R_socket'), (lad, 'grip_R')):
        o.parent = rig
        o.parent_type = 'BONE'
        o.parent_bone = bone
        o.matrix_parent_inverse = Matrix()
        o.location = (0, -rig.data.bones[bone].length, 0)   # bone parenting starts at the tail
        o.hide_render = True
        out[o.name] = o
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
            'fp_stir': ['TEMOIN_louche']}
    tiles = []
    lbl = text_obj(cam, '', 0.125)
    for clip in ALL_CLIPS[:13]:
        solo_clip(rig, clip)
        a = bpy.data.actions[clip]
        f = int(round(times[clip] * FPS)) if clip in times else int(a.frame_range[1] * (0.15 if clip == 'fp_jump' else 0.4))
        for o in wit.values():
            o.hide_render = o.name not in show.get(clip, [])
        m = report['mapping'][clip]
        lbl.data.body = f'{clip}  f{f}  <- {m["source"].replace("KayKit ", "")}  (+{m["shoulder_raise_deg"]:g} deg)'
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
    for o in rig.children:
        if o.name in GRIMOIRE:
            o.hide_render = False
    tiles = []
    picks = {'fp_book_open': (20, 33), 'fp_book_idle': (0, 30), 'fp_book_flip': (8, 14, 20, 30), 'fp_book_close': (12, 24)}
    for clip in BOOK:
        solo_clip(rig, clip)
        n = int(bpy.data.actions[clip].frame_range[1])
        for f in picks[clip]:
            lbl.data.body = f'{clip}  f{f}/{n}'
            sc.frame_set(f)
            p = tmp / f'{clip}_{f}.png'
            render_tile(p)
            tiles.append(p)
    montage(tiles, 5, DOCS / 'sheet_grimoire.png')
    bpy.data.objects.remove(lbl)
    for o in wit.values():
        o.hide_viewport = True
    sc.render.resolution_x, sc.render.resolution_y = 1920, 1080


if __name__ == '__main__':
    main()
