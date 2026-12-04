"""Third-person upper-body action clips (tp_*) for the full-body Apprenti_Rig.

Run inside Blender with apprenti.blend open: build() (all clips) or build({'tp_grab'}), then
build_review(). Other players and bots play the locomotion clips (idle, walk, run...) on the legs and
one of these clips on the upper body, so the tp_* actions only key the spine, neck, head, shoulders,
arms, hands and fingers (tp_pickup_ground also keys the hips and legs: it crouches).

How a clip is made: each hand is posed by a temporary IK set-up (control bones tp_IK_Hand_L/R and
tp_Pole_L/R, keyed with a position, a finger direction and a palm direction in the character's own
frame, like the POV clips), the spine and head get small FK bends, the fingers a curl; the arms are
then baked frame by frame into plain FK rotation keys on the Mixamo bones, the control keys are
dropped and the IK constraints are muted, so the glTF carries ordinary bone rotations that layer
over the locomotion clips. The sockets hand_R_socket, hand_L_socket, grip_R, grip_L and book_socket
match the POV rig (same axes: socket +Y along the fingers, +Z out of the palm; grip Y along a handle
held in a hammer grip; book_socket on the spine with X right, Y up the page, Z towards the reader).

Character frame used below (metres, origin between the feet): r to the character's right, f forward,
u up. Blender: the character faces -Y, its right is -X.
"""
import math

import bpy
from bpy_extras import anim_utils
from mathutils import Matrix, Quaternion, Vector

rig = bpy.data.objects['Apprenti_Rig']
PB = rig.pose.bones
BN = rig.data.bones
P = 'mixamorig:'
FPS = 30
SIDE = {'R': 'Right', 'L': 'Left'}
REST_PALM = Vector((0, 0, -1))           # T-pose: palms face down (armature and world)
FINGERS = ('Index', 'Middle', 'Ring', 'Pinky')
POLE = (0.45, -0.25, 0.55)            # elbow pole (right side; char frame): out to the side and back
SOCKETS = ('hand_R_socket', 'hand_L_socket', 'grip_R', 'grip_L', 'book_socket')
CONTROLS = ('tp_IK_Hand_L', 'tp_IK_Hand_R', 'tp_Pole_L', 'tp_Pole_R',
            'tp_IK_Foot_L', 'tp_IK_Foot_R', 'tp_Pole_Knee_L', 'tp_Pole_Knee_R')


def C(r, f, u):
    """Character frame -> world vector (Blender)."""
    return Vector((-r, -f, u))


def to_arm(v_world):
    return rig.matrix_world.inverted() @ Vector(v_world)


def mirror(v):
    return (-v[0], v[1], v[2])


def _frame(f, n):
    f = f.normalized()
    n = (n - f * n.dot(f)).normalized()
    return Matrix((f, n, f.cross(n))).transposed()


# --- rig set-up --------------------------------------------------------------------------------------
def setup():
    """Add (or rebuild) the sockets and the temporary IK controls and constraints. Idempotent."""
    bpy.context.view_layer.objects.active = rig
    rig.hide_set(False)
    bpy.ops.object.mode_set(mode='EDIT')
    eb = rig.data.edit_bones
    for n in SOCKETS + CONTROLS:
        if n in eb:
            eb.remove(eb[n])
    for s, side in SIDE.items():
        hand = eb[P + side + 'Hand']
        mid = eb[P + side + 'HandMiddle1']
        idx = eb[P + side + 'HandIndex1']
        pinky = eb[P + side + 'HandPinky1']
        y = (mid.head - hand.head).normalized()
        # palm normal: rest palms face down
        z = Vector((0, 0, -1))
        z = (z - z.project(y)).normalized()
        x = y.cross(z)
        palm_len = (mid.head - hand.head).length
        # socket: in the palm, a little out of its surface (as on the POV hands)
        b = eb.new(f'hand_{s}_socket')
        b.head = (0, 0, 0)
        b.tail = (0, 4, 0)
        b.matrix = Matrix.Translation(hand.head + y * palm_len * 0.6 + z * palm_len * 0.35) @ Matrix((x, y, z)).transposed().to_4x4()
        b.parent = hand
        b.use_deform = True
        # grip: crease between palm and fingers, Y across the palm (along a handle, thumb side first)
        across = (idx.head - pinky.head).normalized()
        g = eb.new(f'grip_{s}')
        g.head = (0, 0, 0)
        g.tail = (0, 4, 0)
        gy = (across - across.project(y)).normalized()
        g.matrix = Matrix.Translation(mid.head + z * palm_len * 0.35) @ Matrix((gy.cross(z), gy, z)).transposed().to_4x4()
        g.parent = hand
        g.use_deform = True
        # IK controls (not exported: deform off, export_glb keeps deformation bones only)
        ik = eb.new(f'tp_IK_Hand_{s}')
        ik.head, ik.tail, ik.roll = hand.head.copy(), hand.tail.copy(), hand.roll
        ik.use_deform = False
        pole = eb.new(f'tp_Pole_{s}')
        sx = 1 if s == 'L' else -1
        pole.head = to_arm(C(-sx * POLE[0], POLE[1], POLE[2]))
        pole.tail = pole.head + Vector((0, 0, 4))
        pole.use_deform = False
        foot = eb[P + side + 'Foot']
        fk = eb.new(f'tp_IK_Foot_{s}')
        fk.head, fk.tail, fk.roll = foot.head.copy(), foot.tail.copy(), foot.roll
        fk.use_deform = False
        kp = eb.new(f'tp_Pole_Knee_{s}')
        kp.head = foot.head + Vector((0, -40, 15))
        kp.tail = kp.head + Vector((0, 0, 4))
        kp.use_deform = False
    bk = eb.new('book_socket')
    bk.head = (0, 0, 0)
    bk.tail = (0, 4, 0)
    # X right of the reader (character's right = -X), Y up, Z towards the reader (backwards = +Y)
    bk.matrix = Matrix.Translation(to_arm(C(0, 0.22, 0.62))) @ Matrix(((-1, 0, 0), (0, 0, 1), (0, 1, 0))).transposed().to_4x4()
    bk.parent = eb[P + 'Spine2']
    bk.use_deform = True
    bpy.ops.object.mode_set(mode='POSE')
    for s, side in SIDE.items():
        fa = PB[P + side + 'ForeArm']
        for c in [c for c in fa.constraints if c.name == 'tp IK']:
            fa.constraints.remove(c)
        c = fa.constraints.new('IK')
        c.name = 'tp IK'
        c.target, c.subtarget = rig, f'tp_IK_Hand_{s}'
        c.pole_target, c.pole_subtarget = rig, f'tp_Pole_{s}'
        c.chain_count = 2
        h = PB[P + side + 'Hand']
        for c in [c for c in h.constraints if c.name == 'tp hand']:
            h.constraints.remove(c)
        c = h.constraints.new('COPY_ROTATION')
        c.name = 'tp hand'
        c.target, c.subtarget = rig, f'tp_IK_Hand_{s}'
        lg = PB[P + side + 'Leg']
        for c in [c for c in lg.constraints if c.name == 'tp IK']:
            lg.constraints.remove(c)
        c = lg.constraints.new('IK')
        c.name = 'tp IK'
        c.target, c.subtarget = rig, f'tp_IK_Foot_{s}'
        c.pole_target, c.pole_subtarget = rig, f'tp_Pole_Knee_{s}'
        c.chain_count = 2
        ft = PB[P + side + 'Foot']
        for c in [c for c in ft.constraints if c.name == 'tp foot']:
            ft.constraints.remove(c)
        c = ft.constraints.new('COPY_ROTATION')
        c.name = 'tp foot'
        c.target, c.subtarget = rig, f'tp_IK_Foot_{s}'
    for n in CONTROLS + ('book_socket',):
        PB[n].rotation_mode = 'QUATERNION'
    bpy.ops.object.mode_set(mode='OBJECT')
    calibrate_poles()
    constraints(False)


def constraints(on, legs=False):
    for side in SIDE.values():
        PB[P + side + 'ForeArm'].constraints['tp IK'].mute = not on
        PB[P + side + 'Hand'].constraints['tp hand'].mute = not on
        PB[P + side + 'Leg'].constraints['tp IK'].mute = not (on and legs)
        PB[P + side + 'Foot'].constraints['tp foot'].mute = not (on and legs)


def _clear_pose():
    for pb in PB:
        pb.matrix_basis = Matrix.Identity(4)


def calibrate_poles():
    """Pick each IK pole angle so the elbow (knee) points at its pole bone."""
    ad = rig.animation_data
    use = ad.use_nla
    act = ad.action
    ad.action = None
    ad.use_nla = False
    _clear_pose()
    for chain, ctrl, poles in (('Arm', 'Hand', 'Pole'), ('Leg', 'Foot', 'Pole_Knee')):
        for s, side in SIDE.items():
            upper = P + side + ('Arm' if chain == 'Arm' else 'UpLeg')
            lower = P + side + ('ForeArm' if chain == 'Arm' else 'Leg')
            c = PB[lower].constraints['tp IK']
            c.mute = False
            ik = PB[f'tp_IK_{ctrl}_{s}']
            # bend the limb: bring the target 30 % closer to the root
            root = BN[upper].head_local
            tgt = BN[f'tp_IK_{ctrl}_{s}'].head_local
            ik.matrix_basis = Matrix.Translation(BN[f'tp_IK_{ctrl}_{s}'].matrix_local.inverted().to_3x3() @ ((root - tgt) * 0.3))
            best = None
            for a in range(-180, 180, 5):
                c.pole_angle = math.radians(a)
                bpy.context.view_layer.update()
                mid = PB[lower].head
                base = (PB[upper].head + PB[lower].tail) / 2
                axis = (PB[lower].tail - PB[upper].head).normalized()
                bend = mid - base
                bend -= bend.project(axis)
                pole = PB[f'tp_{poles}_{s}'].head - base
                pole -= pole.project(axis)
                err = bend.angle(pole) if bend.length > 1e-6 and pole.length > 1e-6 else 9
                if best is None or err < best[0]:
                    best = (err, a)
            c.pole_angle = math.radians(best[1])
            ik.matrix_basis = Matrix.Identity(4)
            c.mute = True
    ad.use_nla = use
    ad.action = act


# --- keying helpers -------------------------------------------------------------------------------
def hand_target(s, pos, fingers, palm):
    """Armature-space matrix of tp_IK_Hand_<s> from char-frame position, finger direction and palm normal."""
    name = f'tp_IK_Hand_{s}'
    rest = BN[name].matrix_local.to_3x3()
    f0 = rest.col[1]
    fw = (rig.matrix_world.to_3x3().inverted() @ C(*fingers)).normalized()
    nw = (rig.matrix_world.to_3x3().inverted() @ C(*palm)).normalized()
    r = _frame(fw, nw) @ _frame(f0, REST_PALM).transposed()
    return Matrix.Translation(to_arm(C(*pos))) @ (r @ rest).to_4x4()


def _curl_axis(bone_name, thumb_sign):
    b = BN[bone_name]
    y = b.matrix_local.to_3x3().col[1]
    axis = y.cross(REST_PALM)
    if 'Thumb' in bone_name:
        axis = REST_PALM * thumb_sign
    return (b.matrix_local.to_3x3().inverted() @ axis).normalized()


_LAST = {}


def _key_quat(pb, q, frame):
    last = _LAST.get(pb.name)
    if last is not None and last.dot(q) < 0:
        q = -q
    _LAST[pb.name] = q
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = q
    pb.keyframe_insert('rotation_quaternion', frame=frame)


def key_hand(s, frame, pos, fingers, palm, curl=0.3, thumb=None):
    ik = PB[f'tp_IK_Hand_{s}']
    m = BN[ik.name].matrix_local.inverted() @ hand_target(s, pos, fingers, palm)
    ik.location = m.to_translation()
    ik.keyframe_insert('location', frame=frame)
    _key_quat(ik, m.to_quaternion(), frame)
    side = SIDE[s]
    thumb = curl * 0.6 if thumb is None else thumb
    for fn in FINGERS:
        for i, a in enumerate((60, 80, 60), 1):
            b = PB[f'{P}{side}Hand{fn}{i}']
            _key_quat(b, Quaternion(_curl_axis(b.name, 0), math.radians(a * curl)), frame)
    ts = 1 if s == 'R' else -1
    for i, a in enumerate((20, 35, 35), 1):
        b = PB[f'{P}{side}HandThumb{i}']
        _key_quat(b, Quaternion(_curl_axis(b.name, ts), math.radians(a * thumb)), frame)


def _bend_quat(bone, fwd=0.0, turn=0.0, lean=0.0):
    """Local rotation of `bone` for a bend expressed about the character's axes (degrees):
    fwd bends forward, turn turns towards the character's right, lean tilts to its right."""
    q = (Quaternion(Vector((0, 0, 1)), math.radians(-turn)) @ Quaternion(Vector((1, 0, 0)), math.radians(fwd))
         @ Quaternion(Vector((0, 1, 0)), math.radians(-lean)))
    rest = BN[bone].matrix_local.to_quaternion()
    return rest.inverted() @ q @ rest


def key_body(frame, spine=(0, 0, 0), head=(0, 0, 0), shoulders=(0, 0)):
    """spine / head: (fwd, turn, lean) degrees, spread over Spine/Spine1/Spine2 and Neck/Head.
    shoulders: (right, left) shrug in degrees (raises the shoulder)."""
    for b, k in (('Spine', 0.3), ('Spine1', 0.35), ('Spine2', 0.35)):
        _key_quat(PB[P + b], _bend_quat(P + b, *(x * k for x in spine)), frame)
    for b, k in (('Neck', 0.4), ('Head', 0.6)):
        _key_quat(PB[P + b], _bend_quat(P + b, *(x * k for x in head)), frame)
    for s, a in zip(('Right', 'Left'), shoulders):
        lean = a if s == 'Left' else -a
        _key_quat(PB[P + s + 'Shoulder'], _bend_quat(P + s + 'Shoulder', 0, 0, lean), frame)


def book_matrix(pos, pitch=0.0, yaw=0.0, roll=0.0):
    """book_socket from a char-frame position (spine of the book, mid-height, page plane) and tilt:
    pitch tilts the top away from the reader, yaw turns it to the character's right."""
    R = (Matrix.Rotation(math.radians(yaw), 3, 'Z') @ Matrix.Rotation(math.radians(-pitch), 3, 'X')
         @ Matrix.Rotation(math.radians(roll), 3, 'Y'))
    base = Matrix(((-1, 0, 0), (0, 0, 1), (0, 1, 0))).transposed()   # X right of reader, Y up, Z to reader
    return Matrix.Translation(to_arm(C(*pos))) @ (R @ base).to_4x4()


# --- poses (character frame; the POV clips' finger / palm vectors, re-placed around the body) --------
SH = 0.12                                   # shoulder half width
REST = dict(pos=(0.26, 0.09, 0.51), fingers=(0.35, 0.5, -0.8), palm=(-0.8, 0.3, -0.2))   # idle-like hands
HOLD = dict(pos=(0.12, 0.24, 0.58), fingers=(-0.3, 1, 0.3), palm=(-0.3, 0.1, 1), curl=0.25, thumb=0.2)
HOLD_POTION = dict(pos=(0.13, 0.22, 0.6), fingers=(-1, 0.3, 0.3), palm=(-0.2, -1, 0.1), curl=0.85, thumb=0.4)
GUARD = dict(pos=(0.12, 0.2, 0.66), fingers=(-0.5, 0.8, 0.6), palm=(-1, 0, -0.2), curl=1.0, thumb=0.9)
MID = dict(fingers=(-0.3, 1, 0.35), palm=(-1, -0.1, 0.15))


def rest(s, **over):
    d = dict(REST)
    if s == 'L':
        d = {k: mirror(v) if isinstance(v, tuple) else v for k, v in d.items()}
    d.update(over)
    return d


def M(d):
    return {k: mirror(v) if isinstance(v, tuple) and len(v) == 3 else v for k, v in d.items()}


def add(a, b, k=1.0):
    return tuple(x + y * k for x, y in zip(a, b))


def S(t, n, phase=0.0):
    return math.sin(2 * math.pi * (t / n + phase))


def both_rest(f, dr=(0, 0, 0), dl=None, **kw):
    dl = mirror(dr) if dl is None else dl
    r, l = rest('R'), rest('L')
    r['pos'] = add(r['pos'], dr)
    l['pos'] = add(l['pos'], dl)
    r.update(kw)
    l.update(kw)
    key_hand('R', f, **r)
    key_hand('L', f, **l)


# --- clips ----------------------------------------------------------------------------------------
def clip_grab():
    n = 30
    toward = dict(fingers=(-0.2, 0.85, 0.3), palm=(-0.3, 0.6, -0.7))
    h = HOLD
    r = REST
    seq = [  # frame, pos, fingers, palm, curl, spine fwd
        (0, r['pos'], r['fingers'], r['palm'], 0.3, 0),
        (3, add(r['pos'], (0.01, -0.02, 0.0)), r['fingers'], r['palm'], 0.25, -2),
        (9, (0.07, 0.30, 0.62), toward['fingers'], toward['palm'], 0.0, 10),
        (11, (0.065, 0.31, 0.615), toward['fingers'], toward['palm'], 0.0, 12),
        (13, (0.07, 0.30, 0.61), toward['fingers'], toward['palm'], 0.9, 11),
        (17, (0.11, 0.27, 0.58), MID['fingers'], MID['palm'], 0.6, 6),
        (22, (0.13, 0.22, 0.55), h['fingers'], h['palm'], 0.3, 0),
        (26, (0.115, 0.25, 0.57), h['fingers'], h['palm'], 0.25, 1),
        (30, h['pos'], h['fingers'], h['palm'], 0.25, 0),
    ]
    for f, p, fi, pa, c, sp in seq:
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=c, thumb=c * 0.7)
        lean = 9 <= f <= 17
        key_hand('L', f + (2 if 0 < f < n else 0), **rest('L', pos=add(rest('L')['pos'], (0, 0.02 if lean else 0, 0))))
        key_body(f, spine=(sp, -sp * 0.3, 0), head=(sp * 0.5, -3 if 9 <= f <= 17 else 0, 0),
                 shoulders=(6 if 9 <= f <= 13 else 0, 0))
    return n


def clip_pickup_ground():
    """Crouch with the hips down, the right hand to the ground in front, back up palm up (fp_hold pose)."""
    n = 44
    h = HOLD
    r = REST
    down = dict(fingers=(-0.1, 0.5, -0.85), palm=(-0.2, 0.3, -1))
    seq = [  # frame, pos, fingers, palm, curl, crouch (0..1), spine fwd
        (0, r['pos'], r['fingers'], r['palm'], 0.3, 0.0, 0),
        (4, add(r['pos'], (0.01, -0.01, 0.01)), r['fingers'], r['palm'], 0.25, 0.1, -3),
        (12, (0.08, 0.28, 0.16), down['fingers'], down['palm'], 0.0, 0.9, 26),
        (15, (0.075, 0.29, 0.13), down['fingers'], down['palm'], 0.0, 1.0, 30),
        (18, (0.075, 0.285, 0.14), down['fingers'], down['palm'], 0.9, 1.0, 28),
        (25, (0.10, 0.27, 0.35), MID['fingers'], MID['palm'], 0.6, 0.6, 22),
        (32, (0.135, 0.22, 0.54), h['fingers'], h['palm'], 0.3, 0.05, 2),
        (37, (0.115, 0.25, 0.57), h['fingers'], h['palm'], 0.25, 0.0, -1),
        (44, h['pos'], h['fingers'], h['palm'], 0.25, 0.0, 0),
    ]
    hips = PB[P + 'Hips']
    hips_rest = BN[P + 'Hips'].matrix_local.to_3x3()
    for f, p, fi, pa, c, cr, sp in seq:
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=c, thumb=c * 0.7)
        key_hand('L', f + (2 if 0 < f < n else 0), **rest('L', pos=add(rest('L')['pos'], (-0.04 * cr, 0.06 * cr, 0.12 * cr))))
        key_body(f, spine=(sp, -6 * cr, 0), head=(-sp * 0.35, 0, 0))
        # hips down and back, pelvis tipped forward; feet stay planted (leg IK)
        drop = C(0, -0.06 * cr, -0.30 * cr)
        hips.location = hips_rest.inverted() @ (rig.matrix_world.to_3x3().inverted() @ drop)
        hips.keyframe_insert('location', frame=f)
        _key_quat(hips, _bend_quat(P + 'Hips', 14 * cr), f)
        for s in 'LR':
            fk = PB[f'tp_IK_Foot_{s}']
            fk.location = (0, 0, 0)
            fk.keyframe_insert('location', frame=f)
            _key_quat(fk, Quaternion(), f)
    return n


def _hold_loop(pose, n=60):
    for f in range(0, n + 1, 6):
        b = S(f, n)
        d = dict(pose)
        d['pos'] = add(d['pos'], (0.002 * b, 0.003 * b, 0.006 * b))
        key_hand('R', f, **d)
        key_hand('L', f, **rest('L', pos=add(rest('L')['pos'], (0, 0, 0.006 * S(f, n, 0.1)))))
        key_body(f, spine=(1.0 * b, 0, 0), head=(-0.8 * b + 4, 0, 0))
    return n


def clip_hold():
    return _hold_loop(HOLD)


def clip_hold_potion():
    return _hold_loop(HOLD_POTION)


def clip_drink():
    """Vial to the mouth, head tipped back, back to the hold_potion pose."""
    n = 48
    hp = HOLD_POTION
    seq = [
        (0, hp['pos'], hp['fingers'], hp['palm'], 0),
        (10, (0.07, 0.17, 0.80), (-1, 0.1, 0.4), (-0.1, -1, 0.3), 0.3),
        (16, (0.04, 0.14, 0.86), (-0.9, -0.1, 0.7), (-0.1, -0.8, 0.6), 1),
        (30, (0.04, 0.135, 0.865), (-0.85, -0.15, 0.75), (-0.1, -0.75, 0.65), 1),
        (38, (0.08, 0.18, 0.76), (-1, 0.2, 0.35), (-0.15, -1, 0.1), 0.3),
        (48, hp['pos'], hp['fingers'], hp['palm'], 0),
    ]
    for f, p, fi, pa, tip in seq:
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=0.85, thumb=0.4)
        key_hand('L', f, **rest('L'))
        key_body(f, spine=(-4 * tip, 0, 0), head=(-22 * tip, 0, 0), shoulders=(8 * tip, 0))
    return n


def clip_throw():
    """Wind-up above the right shoulder, throw forward, follow-through, back to rest (release frame 14)."""
    n = 34
    hp = HOLD_POTION
    r = REST
    seq = [  # frame, pos, fingers, palm, curl, spine (fwd, turn), shoulder shrug
        (0, hp['pos'], hp['fingers'], hp['palm'], 0.85, (0, 0), 0),
        (8, (0.18, -0.08, 0.92), (-0.2, 0.2, 1), (-1, -0.3, 0), 0.85, (-6, 25), 10),
        (11, (0.17, -0.10, 0.94), (-0.2, 0.15, 1), (-1, -0.3, 0), 0.85, (-7, 28), 12),
        (14, (0.08, 0.32, 0.78), (-0.1, 1, 0.1), (-0.2, 0, -1), 0.05, (10, -22), 4),
        (18, (0.02, 0.28, 0.58), (0, 1, -0.4), (-0.3, -0.2, -1), 0.1, (14, -28), 0),
        (25, (0.22, 0.12, 0.52), r['fingers'], r['palm'], 0.3, (3, -6), 0),
        (34, r['pos'], r['fingers'], r['palm'], 0.3, (0, 0), 0),
    ]
    for f, p, fi, pa, c, (fw, tu), sh in seq:
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=c, thumb=c * 0.75)
        lo = (-0.04, 0.10, 0.10) if 8 <= f <= 11 else ((0.02, -0.04, 0.0) if 14 <= f <= 18 else (0, 0, 0))
        key_hand('L', f, **rest('L', pos=add(rest('L')['pos'], lo)))
        key_body(f, spine=(fw, tu, 0), head=(-fw * 0.4, -tu * 0.6, 0), shoulders=(sh, 0))
    return n


STIR_CENTRE = (0.06, 0.30, 0.50)   # fist centre: in front of the belly, over a cauldron about 0.4 m high
STIR_RADIUS = 0.06


def clip_stir():
    """Hammer grip (thumb side up, palm facing left) drawing a horizontal circle; ladle on grip_R."""
    n = 44
    for k in range(5):
        f = k * 11
        a = 2 * math.pi * k / 4
        c = add(STIR_CENTRE, (STIR_RADIUS * math.cos(a), STIR_RADIUS * math.sin(a), 0))
        key_hand('R', f, pos=add(c, (0.02, -0.07, 0.0)), fingers=(-0.5, 0.8, -0.2), palm=(-0.85, -0.3, -0.4),
                 curl=1.0, thumb=0.9)
        key_hand('L', f, **rest('L', pos=add(rest('L')['pos'], (0.0, 0.02, 0.01 * math.sin(a)))))
        key_body(f, spine=(10 + 2 * math.sin(a), -6 * math.cos(a), 2 * math.sin(a)), head=(8, 0, 0),
                 shoulders=(3 + 2 * math.cos(a), 0))
    return n


def _punch(s):
    n = 20
    m = (lambda v: v) if s == 'R' else mirror
    other = 'L' if s == 'R' else 'R'
    g = GUARD
    seq = [  # frame, pos, fingers, palm, turn
        (0, g['pos'], g['fingers'], g['palm'], 0),
        (3, (0.15, 0.13, 0.67), g['fingers'], g['palm'], -8),
        (6, (0.04, 0.38, 0.72), (-0.2, 1, 0.1), (-0.3, 0, -1), 18),
        (8, (0.04, 0.375, 0.715), (-0.2, 1, 0.1), (-0.3, 0, -1), 18),
        (12, (0.14, 0.16, 0.64), g['fingers'], g['palm'], -4),
        (15, (0.125, 0.21, 0.665), g['fingers'], g['palm'], 2),
        (20, g['pos'], g['fingers'], g['palm'], 0),
    ]
    for f, p, fi, pa, tu in seq:
        key_hand(s, f, pos=m(p), fingers=m(fi), palm=m(pa), curl=1.0, thumb=0.9)
        og = (0, -0.03, 0) if 6 <= f <= 8 else (0, 0, 0)
        key_hand(other, f, pos=add(m(mirror(g['pos'])), og), fingers=m(mirror(g['fingers'])),
                 palm=m(mirror(g['palm'])), curl=1.0, thumb=0.9)
        t = tu if s == 'R' else -tu
        key_body(f, spine=(4 if 6 <= f <= 8 else 2, -t, 0), head=(0, t * 0.5, 0),
                 shoulders=((8 if 6 <= f <= 8 else 0, 0) if s == 'R' else (0, 8 if 6 <= f <= 8 else 0)))
    return n


def clip_punch():
    return _punch('R')


def clip_punch_left():
    return _punch('L')


# --- grimoire ---------------------------------------------------------------------------------------
# The book is held at chest height, read with the head bent down. Its position is keyed on
# book_socket (child of Spine2) and both hands hold its outer edges, thumbs over the pages.
BOOK_OPEN_W = 0.18                    # half width of the open book (36 cm)
BOOK_IDLE = dict(pos=(0.0, 0.17, 0.68), pitch=-35.0, yaw=0.0, roll=0.0, open=1.0)
BOOK_LOW = dict(pos=(0.12, 0.10, 0.45), pitch=-70.0, yaw=0.0, roll=-10.0, open=0.0)
BOOK_CLOSED = dict(pos=(-0.09, 0.17, 0.69), pitch=-30.0, yaw=0.0, roll=0.0, open=0.0)


def _book_hand(s, b, curl=0.15, thumb=0.85):
    """Hand on an outer edge of the book: palm and fingers behind the cover, thumb over the page.
    Open book: each hand on its own edge. Closed book (spine at u = 0, covers over u = 0..0.18):
    the right hand on the free edge, the left hand on the spine."""
    sx = 1 if s == 'R' else -1
    m = book_matrix(b['pos'], b['pitch'], b['yaw'], b['roll'])
    R = m.to_3x3()
    bx, by, bz = R.col[0].normalized(), R.col[1].normalized(), R.col[2].normalized()
    org = rig.matrix_world @ m.translation
    if b['open'] > 0.5:
        u = sx * (BOOK_OPEN_W - 0.02)
    else:
        u = 0.16 if s == 'R' else 0.02
    contact = org + bx * u - by * 0.03 - bz * 0.03
    fingers = (-sx * bx * 0.55 + by * 0.85).normalized()
    palm = (bz + sx * bx * 0.1).normalized()
    wrist = contact - fingers * 0.06 - palm * 0.035     # hand_<s>_socket sits 6 cm along, 3.5 cm off the palm

    def ch(v):
        return (-v.x, -v.y, v.z)
    return dict(pos=ch(wrist), fingers=ch(fingers), palm=ch(palm), curl=curl, thumb=thumb)


def _book_lerp(a, b, t):
    t = t * t * (3 - 2 * t)
    out = {}
    for k in a:
        if k == 'pos':
            out[k] = tuple(x + (y - x) * t for x, y in zip(a[k], b[k]))
        else:
            out[k] = a[k] + (b[k] - a[k]) * t
    return out


def _book_track(keys, f):
    for (f0, a), (f1, b) in zip(keys, keys[1:]):
        if f0 <= f <= f1:
            return _book_lerp(a, b, (f - f0) / (f1 - f0) if f1 > f0 else 1.0)
    return keys[-1][1] if f > keys[-1][0] else keys[0][1]


def _key_book_clip(n, keys, head_fwd=22):
    sock = PB['book_socket']
    for f in range(0, n + 1, 2):
        b = _book_track(keys, f)
        key_body(f, spine=(4 * b['open'] + 2, 0, 0), head=(head_fwd * (0.4 + 0.6 * b['open']), 0, 0))
        m = book_matrix(b['pos'], b['pitch'], b['yaw'], b['roll'])
        # book_socket is a child of Spine2: key it in its parent's posed frame (spine bend applied)
        bpy.context.view_layer.update()
        sp = PB[P + 'Spine2']
        local = (sp.matrix @ BN[P + 'Spine2'].matrix_local.inverted() @ BN['book_socket'].matrix_local).inverted() @ m
        sock.location = local.to_translation()
        sock.keyframe_insert('location', frame=f)
        _key_quat(sock, local.to_quaternion(), f)
        for s in 'RL':
            key_hand(s, f, **_book_hand(s, b))
    return n


def clip_book_open():
    n = 46
    keys = [(0, BOOK_LOW), (14, BOOK_CLOSED), (18, BOOK_CLOSED), (32, dict(BOOK_IDLE, pitch=-33)), (38, dict(BOOK_IDLE, pitch=-36)), (46, BOOK_IDLE)]
    return _key_book_clip(n, keys)


def clip_book_idle():
    n = 60
    keys = []
    for f in range(0, n + 1, 10):
        b = S(f, n)
        keys.append((f, dict(BOOK_IDLE, pos=add(BOOK_IDLE['pos'], (0, 0.002 * b, 0.004 * b)), pitch=BOOK_IDLE['pitch'] + 1.0 * b)))
    return _key_book_clip(n, keys)


def clip_book_close():
    n = 44
    keys = [(0, BOOK_IDLE), (6, dict(BOOK_IDLE, pitch=-33)), (20, BOOK_CLOSED), (26, BOOK_CLOSED), (44, BOOK_LOW)]
    return _key_book_clip(n, keys)


CLIPS = [
    ('tp_grab', clip_grab), ('tp_pickup_ground', clip_pickup_ground), ('tp_hold', clip_hold),
    ('tp_hold_potion', clip_hold_potion), ('tp_drink', clip_drink), ('tp_throw', clip_throw),
    ('tp_stir', clip_stir), ('tp_punch', clip_punch), ('tp_punch_left', clip_punch_left),
    ('tp_book_open', clip_book_open), ('tp_book_idle', clip_book_idle), ('tp_book_close', clip_book_close),
]
LOOPS = {'tp_hold', 'tp_hold_potion', 'tp_stir', 'tp_book_idle'}
LEG_CLIPS = {'tp_pickup_ground'}
ARM_BONES = [P + s + b for s in ('Right', 'Left') for b in ('Shoulder', 'Arm', 'ForeArm', 'Hand')]
LEG_BONES = [P + s + b for s in ('Right', 'Left') for b in ('UpLeg', 'Leg', 'Foot')]


# --- bake ---------------------------------------------------------------------------------------------
def _bake(act, n, legs):
    """Record the constrained pose of the arm (and leg) chains on every frame, then key it as FK."""
    sc = bpy.context.scene
    constraints(True, legs)
    chain = ARM_BONES + (LEG_BONES + [P + 'Hips'] if legs else [])
    rec = []
    for f in range(n + 1):
        sc.frame_set(f)
        rec.append({b: PB[b].matrix.copy() for b in chain + [P + 'Spine2']})
    constraints(False)
    bag = anim_utils.action_ensure_channelbag_for_slot(act, rig.animation_data.action_slot)
    keyed = [b for b in chain if b not in (P + 'RightShoulder', P + 'LeftShoulder', P + 'Hips')]
    for b in keyed:
        for fc in [fc for fc in bag.fcurves if fc.data_path.startswith(f'pose.bones["{b}"]')]:
            bag.fcurves.remove(fc)
    for f, mats in enumerate(rec):
        for b in keyed:
            bone = BN[b]
            parent = bone.parent
            pm = mats[parent.name] if parent.name in mats else None
            if pm is None:
                continue
            local = (pm @ parent.matrix_local.inverted() @ bone.matrix_local).inverted() @ mats[b]
            _key_quat(PB[b], local.to_quaternion().normalized(), f)
    # drop the control keys
    for fc in [fc for fc in bag.fcurves if '"tp_' in fc.data_path]:
        bag.fcurves.remove(fc)


def _swing_twist(q):
    t = Quaternion((q.w, 0, q.y, 0))
    if t.magnitude < 1e-8:
        t = Quaternion()
    t.normalize()
    return q @ t.inverted(), t


def spread_wrist_twist(act, share=0.5):
    """Move half of the forearm-to-hand twist onto the forearm (the hand keeps its world rotation)."""
    bag = anim_utils.action_ensure_channelbag_for_slot(act, rig.animation_data.action_slot)
    worst = 0.0
    for side in SIDE.values():
        fa, hd = P + side + 'ForeArm', P + side + 'Hand'
        R = (BN[fa].matrix_local.inverted() @ BN[hd].matrix_local).to_quaternion()

        def curves(b):
            return sorted([fc for fc in bag.fcurves if fc.data_path == f'pose.bones["{b}"].rotation_quaternion'],
                          key=lambda c: c.array_index)
        cf, ch = curves(fa), curves(hd)
        if len(cf) != 4 or len(ch) != 4:
            continue
        frames = sorted({int(k.co.x) for k in ch[0].keyframe_points})
        new_f, new_h = {}, {}
        for f in frames:
            qf = Quaternion([c.evaluate(f) for c in cf])
            qh = Quaternion([c.evaluate(f) for c in ch])
            _, tw = _swing_twist(R @ qh @ R.inverted())
            ang = 2 * math.degrees(math.atan2(tw.y, tw.w))
            ang = (ang + 180) % 360 - 180
            worst = max(worst, abs(ang * (1 - share)))
            t = Quaternion(Vector((0, 1, 0)), math.radians(ang * share))
            new_f[f] = qf @ t
            new_h[f] = R.inverted() @ t.inverted() @ R @ qh
        for crv, vals in ((cf, new_f), (ch, new_h)):
            prev = None
            for f in frames:
                q = vals[f]
                if prev is not None and prev.dot(q) < 0:
                    q = -q
                prev = q
                for i, c in enumerate(crv):
                    c.keyframe_points.insert(f, q[i], options={'REPLACE', 'FAST'})
            for c in crv:
                c.update()
    return worst


def build(only=None):
    ad = rig.animation_data or rig.animation_data_create()
    ad.use_nla = False
    rig.data.pose_position = 'POSE'
    out = {}
    for name, fn in CLIPS:
        if only and name not in only:
            continue
        if name in ad.nla_tracks:
            ad.nla_tracks.remove(ad.nla_tracks[name])
        if name in bpy.data.actions:
            bpy.data.actions.remove(bpy.data.actions[name])
        _clear_pose()
        act = bpy.data.actions.new(name)
        act.use_fake_user = True
        ad.action = act
        _LAST.clear()
        n = fn()
        _bake(act, n, name in LEG_CLIPS)
        out[name] = round(spread_wrist_twist(act), 1)
        ad.action = None
        tr = ad.nla_tracks.new()
        tr.name = name
        st = tr.strips.new(name, 0, act)
        st.frame_end = n
    _clear_pose()
    ad.use_nla = True
    return out


# --- review track ---------------------------------------------------------------------------------
REVIEW = 'REVIEW_tp'
REVIEW_GAP = 10
DESCRIPTIONS = {
    'tp_grab': 'attraper devant soi', 'tp_pickup_ground': 'ramasser au sol (accroupi)',
    'tp_hold': 'tenir un ingrédient', 'tp_hold_potion': 'tenir une fiole', 'tp_drink': 'boire la fiole',
    'tp_throw': 'lancer la fiole', 'tp_stir': 'remuer le chaudron', 'tp_punch': 'coup de poing droit',
    'tp_punch_left': 'coup de poing gauche', 'tp_book_open': 'sortir et ouvrir le grimoire',
    'tp_book_idle': 'lire le grimoire', 'tp_book_close': 'fermer et ranger le grimoire',
}
INGREDIENT = ['TP_Prop_Ingredient']
VIAL = ['TP_Prop_Fiole', 'TP_Prop_Fiole_Liquide', 'TP_Prop_Fiole_Bouchon']
REVIEW_PROPS = [  # clip, stand-ins, shown from clip frame, hidden at clip frame (None = end of clip)
    ('tp_grab', INGREDIENT, 13, None), ('tp_pickup_ground', INGREDIENT, 18, None), ('tp_hold', INGREDIENT, 0, None),
    ('tp_hold_potion', VIAL, 0, None), ('tp_drink', VIAL, 0, None), ('tp_throw', VIAL, 0, 14),
    ('tp_stir', ['TP_Prop_Louche', 'TP_Prop_Chaudron'], 0, None),
    ('tp_book_open', ['TP_Prop_Grimoire_Ferme'], 0, 24), ('tp_book_open', ['TP_Prop_Grimoire'], 24, None),
    ('tp_book_idle', ['TP_Prop_Grimoire'], 0, None),
    ('tp_book_close', ['TP_Prop_Grimoire'], 0, 16), ('tp_book_close', ['TP_Prop_Grimoire_Ferme'], 16, None),
]


def build_review():
    ad = rig.animation_data
    sc = bpy.context.scene
    if REVIEW in ad.nla_tracks:
        ad.nla_tracks.remove(ad.nla_tracks[REVIEW])
    for m in [m for m in sc.timeline_markers if m.name[3:].split(' :')[0] in DESCRIPTIONS]:
        sc.timeline_markers.remove(m)
    align_continuity()
    tr = ad.nla_tracks.new()
    tr.name = REVIEW
    t = 0
    spans = {}
    for i, (name, _) in enumerate(CLIPS, 1):
        src = ad.nla_tracks[name].strips[0]
        length = int(src.frame_end - src.frame_start)
        st = tr.strips.new(name, t, src.action)
        st.name = f'{i:02d} {name}'
        st.frame_end = t + length
        st.action_slot = src.action_slot
        sc.timeline_markers.new(f'{i:02d} {name} : {DESCRIPTIONS[name]}', frame=t)
        spans[name] = (t, t + length)
        t += length + REVIEW_GAP
    for track in ad.nla_tracks:
        track.select = False
        for s in track.strips:
            s.select = track == tr
    win = bpy.context.window_manager.windows[0]
    area = next((a for a in win.screen.areas if a.type == 'NLA_EDITOR'), None)
    if area:
        region = next(r for r in area.regions if r.type == 'WINDOW')
        with bpy.context.temp_override(window=win, area=area, region=region):
            bpy.ops.nla.transition_add()
    for track in ad.nla_tracks:
        track.is_solo = False
    tr.is_solo = True
    clips = [s for s in tr.strips if s.type == 'CLIP']
    sc.use_preview_range = True
    sc.frame_preview_start = 0
    sc.frame_preview_end = int(clips[-1].frame_end)
    key_review_props(spans)
    return spans


def key_review_props(spans):
    props = {n for v in REVIEW_PROPS for n in v[1]}
    for n in props:
        o = bpy.data.objects[n]
        o.animation_data_clear()
        o.hide_set(False)
        o.hide_viewport = o.hide_render = True
        for path in ('hide_viewport', 'hide_render'):
            o.keyframe_insert(path, frame=-1)
    for clip, names, on, off in REVIEW_PROPS:
        start, end = spans[clip]
        for n in names:
            o = bpy.data.objects[n]
            for frame, hidden in ((start + on, False), (end if off is None else start + off, True)):
                o.hide_viewport = o.hide_render = hidden
                o.keyframe_insert('hide_viewport', frame=frame)
                o.keyframe_insert('hide_render', frame=frame)


def align_continuity():
    """Flip each clip's quaternion keys into the hemisphere of the previous clip's last key (per bone)."""
    ad = rig.animation_data
    names = [n for n, _ in CLIPS]

    def quats(name):
        st = ad.nla_tracks[name].strips[0]
        bag = anim_utils.action_get_channelbag_for_slot(st.action, st.action_slot)
        out = {}
        for fc in bag.fcurves:
            if fc.data_path.endswith('rotation_quaternion'):
                out.setdefault(fc.data_path, [None] * 4)[fc.array_index] = fc
        return out, int(st.frame_end)
    flips = 0
    for prev, cur in zip(names, names[1:]):
        qa, na = quats(prev)
        qb, _ = quats(cur)
        for path, cb in qb.items():
            ca = qa.get(path)
            if not ca or None in ca or None in cb:
                continue
            e = Quaternion([c.evaluate(na) for c in ca])
            s = Quaternion([c.evaluate(0) for c in cb])
            if e.dot(s) < 0:
                flips += 1
                for c in cb:
                    for kp in c.keyframe_points:
                        kp.co.y, kp.handle_left.y, kp.handle_right.y = -kp.co.y, -kp.handle_left.y, -kp.handle_right.y
                    c.update()
    return flips


# --- review stand-ins (collection TP_Preview_Props, never exported) ------------------------------------
def _book_mesh(name, closed):
    import bmesh
    me = bpy.data.meshes.get(name) or bpy.data.meshes.new(name)
    bm = bmesh.new()

    def box(u0, u1, v0, v1, w0, w1, mi):
        n0 = len(bm.faces)
        bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Translation(((u0 + u1) / 2, (v0 + v1) / 2, (w0 + w1) / 2))
                              @ Matrix.Diagonal((u1 - u0, v1 - v0, w1 - w0, 1)))
        bm.faces.ensure_lookup_table()
        for f in bm.faces[n0:]:
            f.material_index = mi
    if closed:
        box(0, 0.18, -0.125, 0.125, -0.016, 0.016, 0)
        box(0.004, 0.176, -0.118, 0.118, -0.012, 0.012, 1)
    else:
        box(-0.18, 0.18, -0.125, 0.125, -0.016, -0.012, 0)
        box(-0.172, 0.172, -0.117, 0.117, -0.012, 0.0, 1)
    bm.to_mesh(me)
    bm.free()
    me.materials.clear()
    for m in ('Mat_Grimoire_Cuir_Toon', 'Mat_Grimoire_PageL_Test'):
        me.materials.append(bpy.data.materials.get(m))
    return me


def make_props():
    """Copies of the POV stand-ins on the body sockets, plus a cauldron on the floor and a grimoire."""
    coll = bpy.data.collections.get('TP_Preview_Props') or bpy.data.collections.new('TP_Preview_Props')
    if coll.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(coll)
    for o in list(coll.objects):
        bpy.data.objects.remove(o)
    fp = bpy.data.objects['Apprenti_FP']
    bpy.context.view_layer.update()
    made = []

    def attach(src_name, bone, name, scale=1.0):
        src = bpy.data.objects[src_name]
        o = bpy.data.objects.new(name, src.data)
        coll.objects.link(o)
        # same placement relative to the socket as on the POV rig, from the parenting data (the POV rig
        # is hidden, so its evaluated matrices may be stale): bone tail offset, parent inverse, basis
        flen = fp.data.bones[src.parent_bone].length
        rel = Matrix.Translation((0, flen, 0)) @ src.matrix_parent_inverse @ src.matrix_basis
        rl, rr, rs = rel.decompose()
        rel = Matrix.LocRotScale(rl * scale, rr, rs * scale)
        o.parent = rig
        o.parent_type = 'BONE'
        o.parent_bone = bone
        bpy.context.view_layer.update()
        tsock = rig.matrix_world @ PB[bone].matrix
        loc, rot, _ = tsock.decompose()
        o.matrix_world = Matrix.LocRotScale(loc, rot, None) @ rel
        made.append(o.name)
    for src, name in (('Prop_Ingredient', 'TP_Prop_Ingredient'), ('Prop_Fiole', 'TP_Prop_Fiole'),
                      ('Prop_Fiole_Liquide', 'TP_Prop_Fiole_Liquide'), ('Prop_Fiole_Bouchon', 'TP_Prop_Fiole_Bouchon')):
        attach(src, 'hand_R_socket', name, 0.8)
    attach('Prop_Louche', 'grip_R', 'TP_Prop_Louche', 1.0)
    ch = bpy.data.objects.new('TP_Prop_Chaudron', bpy.data.objects['Prop_Chaudron'].data)
    coll.objects.link(ch)
    # the POV cauldron mesh is authored off-centre: put its bottom centre on the floor in front, x1.3
    vs = [v.co for v in ch.data.vertices]
    lo = Vector([min(v[i] for v in vs) for i in range(3)])
    hi = Vector([max(v[i] for v in vs) for i in range(3)])
    ch.scale = (1.3, 1.3, 1.3)
    ch.location = C(0.0, 0.42, 0.0) - Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z)) * 1.3
    made.append(ch.name)
    for name, closed in (('TP_Prop_Grimoire', False), ('TP_Prop_Grimoire_Ferme', True)):
        o = bpy.data.objects.new(name, _book_mesh(name, closed))
        coll.objects.link(o)
        o.parent = rig
        o.parent_type = 'BONE'
        o.parent_bone = 'book_socket'
        bpy.context.view_layer.update()
        loc, rot, _ = (rig.matrix_world @ PB['book_socket'].matrix).decompose()
        o.matrix_world = Matrix.LocRotScale(loc, rot, None)
        made.append(name)
    return made



BODY_MESHES = ('Apprenti_Peau', 'Apprenti_Chapeau', 'Apprenti_Bottes', 'Apprenti_Cape', 'Apprenti_Accessoires',
               'Apprenti_Manches', 'Apprenti_Tunique', 'Apprenti_Broche', 'Apprenti_Ceinture', 'Apprenti_Sac')


def export_glb(path):
    """Export the full body with its 12 locomotion + 12 tp_* clips (REVIEW_tp left out), deformation
    bones only (keeps the sockets, drops the tp_IK / tp_Pole controls), and only the bones each action keys, so an
    upper-body clip carries no leg tracks and layers over the locomotion."""
    ad = rig.animation_data
    had_review = REVIEW in ad.nla_tracks
    if had_review:
        ad.nla_tracks.remove(ad.nla_tracks[REVIEW])
    for t in ad.nla_tracks:
        t.is_solo = False
    ad.action = None
    constraints(False)
    pose_position = rig.data.pose_position
    rig.data.pose_position = 'POSE'
    for o in bpy.context.selected_objects:
        o.select_set(False)
    objs = [rig] + [bpy.data.objects[n] for n in BODY_MESHES]
    hidden = {o.name: o.hide_get() for o in objs}
    for o in objs:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_animations=True,
        export_animation_mode='NLA_TRACKS', export_def_bones=True, export_force_sampling=True,
        export_optimize_animation_size=True, export_optimize_animation_keep_anim_armature=True)
    strip_unkeyed_channels(path)
    for o in objs:
        o.select_set(False)
        o.hide_set(hidden[o.name])
    rig.data.pose_position = pose_position
    if had_review:
        build_review()


def strip_unkeyed_channels(path):
    """The exporter writes every bone in every clip (a bone the action does not key is written at its
    rest pose, which would freeze the legs when a tp_* clip is layered over walk). Rewrite the glb so
    each tp_* animation keeps only the channels of the bones its Blender action keys."""
    import json
    import struct
    data = open(path, 'rb').read()
    jlen = struct.unpack('<I', data[12:16])[0]
    gl = json.loads(data[20:20 + jlen])
    rest = data[20 + jlen:]
    keyed = {}
    for name, _ in CLIPS:
        act = bpy.data.actions[name]
        st = rig.animation_data.nla_tracks[name].strips[0] if name in rig.animation_data.nla_tracks else None
        bag = anim_utils.action_get_channelbag_for_slot(act, st.action_slot if st else act.slots[0])
        keyed[name] = {fc.data_path.split('"')[1] for fc in bag.fcurves if fc.data_path.startswith('pose.bones')}
    kept = {}
    for anim in gl['animations']:
        if anim['name'] not in keyed:
            continue
        ch = [c for c in anim['channels'] if gl['nodes'][c['target']['node']]['name'] in keyed[anim['name']]]
        used = sorted({c['sampler'] for c in ch})
        remap = {old: new for new, old in enumerate(used)}
        anim['samplers'] = [anim['samplers'][i] for i in used]
        for c in ch:
            c['sampler'] = remap[c['sampler']]
        anim['channels'] = ch
        kept[anim['name']] = len(ch)
    js = json.dumps(gl, separators=(',', ':')).encode('utf8')
    js += b' ' * ((4 - len(js) % 4) % 4)
    total = 12 + 8 + len(js) + len(rest)
    out = data[:8] + struct.pack('<I', total) + struct.pack('<I', len(js)) + b'JSON' + js + rest
    open(path, 'wb').write(out)
    return kept
