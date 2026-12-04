"""First-person (POV) arm animations for Apprenti_FP.

Run inside Blender (Text editor or exec) with apprenti.blend open. The armature
Apprenti_FP is built in "camera space": origin at the eye, +Y forward, +Z up,
+X to the right. Hands are driven by the IK_Hand_L/R and Pole_L/R control
bones (not exported); this script rebuilds every fp_* action and NLA track.
"""
import bpy
import math
from bpy_extras import anim_utils
from mathutils import Matrix, Quaternion, Vector

FPS = 30
fp = bpy.data.objects['Apprenti_FP']
PB = fp.pose.bones
FINGERS = ('Index', 'Middle', 'Ring', 'Pinky')
# The FP arms are the apprentice's arms scaled x1.5, with the shoulders 29 cm in front of the eye
# and 50 cm below it (out of frame): the forearms rise from below so the big cuffs stay under the
# hands in the picture. Hand positions below are authored relative to an older rig; POS_OFFSET maps them.
POS_OFFSET = Vector((0, 0.11, 0.01))
REST_PALM = Vector((0, 0, -1))  # T-pose: palms face down


def _frame(f, n):
    f = f.normalized()
    n = (n - f * n.dot(f)).normalized()
    return Matrix((f, n, f.cross(n))).transposed()


def hand_matrix(side, pos, fingers, palm):
    """Armature-space matrix for IK_Hand_<side>: position, finger direction, palm normal."""
    rest = fp.data.bones[f'IK_Hand_{side}'].matrix_local.to_3x3()
    f0 = rest.col[1]
    r = _frame(Vector(fingers), Vector(palm)) @ _frame(f0, REST_PALM).transposed()
    return Matrix.Translation(Vector(pos)) @ (r @ rest).to_4x4()


def _curl_axis(bone_name, palm_rest=REST_PALM):
    b = fp.data.bones[bone_name]
    y = b.matrix_local.to_3x3().col[1]
    axis = y.cross(palm_rest)
    if bone_name.startswith('Thumb'):
        # measured: turning about the palm normal folds the thumb over the palm (sign flips per side)
        axis = palm_rest * (1 if bone_name.endswith('_R') else -1)
    return (b.matrix_local.to_3x3().inverted() @ axis).normalized()

_LAST_Q = {}  # last IK_Hand key per side, reset for each clip


def key_hand(side, frame, pos, fingers, palm, curl=0.35, thumb=None, pole=None, shoulder=(0, 0, 0)):
    """Key one arm: IK hand target, pole, finger curl (0 open .. 1 fist) and a shoulder offset.

    `shoulder` (camera-space metres) lifts the shoulder for long reaches (punch, grab, throw):
    the short arms cannot reach far otherwise, and a straight arm hides the hand behind its cuff.
    """
    sh = PB[f'Shoulder_{side}']
    sh.location = fp.data.bones[sh.name].matrix_local.to_3x3().inverted() @ Vector(shoulder)
    sh.keyframe_insert('location', frame=frame)
    pb = PB[f'IK_Hand_{side}']
    pb.rotation_mode = 'QUATERNION'
    # relative to FP_Root (whose rest matrix is identity), so root sway moves both arms
    pos = Vector(pos) + POS_OFFSET
    pb.matrix_basis = pb.bone.matrix_local.inverted() @ hand_matrix(side, pos, fingers, palm)
    # keep each new key in the same quaternion hemisphere as the previous one: keys are interpolated
    # channel by channel, so a sign flip between two keys sends the wrist the long way round
    q = pb.rotation_quaternion.copy()
    last = _LAST_Q.get(side)
    if last is not None and last.dot(q) < 0:
        q.negate()
        pb.rotation_quaternion = q
    _LAST_Q[side] = q
    pb.keyframe_insert('location', frame=frame)
    pb.keyframe_insert('rotation_quaternion', frame=frame)
    sx = 1 if side == 'R' else -1
    # elbows out to the side and down
    pp = pole or (sx * 0.8, -0.1, -0.6)
    pl = PB[f'Pole_{side}']
    pl.location = Vector(pp) + POS_OFFSET - fp.data.bones[f'Pole_{side}'].head_local
    pl.keyframe_insert('location', frame=frame)
    thumb = curl * 0.6 if thumb is None else thumb
    angles = (70, 90, 65)  # short box-modelled fingers: a compact fist at curl 1
    for fn in FINGERS:
        for i, a in enumerate(angles, 1):
            b = PB[f'{fn}{i}_{side}']
            b.rotation_mode = 'QUATERNION'
            b.rotation_quaternion = Quaternion(_curl_axis(b.name), math.radians(a * curl))
            b.keyframe_insert('rotation_quaternion', frame=frame)
    for i, a in enumerate((30, 40, 40), 1):
        b = PB[f'Thumb{i}_{side}']
        b.rotation_mode = 'QUATERNION'
        b.rotation_quaternion = Quaternion(_curl_axis(b.name), math.radians(a * thumb))
        b.keyframe_insert('rotation_quaternion', frame=frame)


def key_root(frame, loc=(0, 0, 0), rot=(0, 0, 0)):
    r = PB['FP_Root']
    r.rotation_mode = 'XYZ'
    r.location = loc
    r.rotation_euler = [math.radians(a) for a in rot]
    r.keyframe_insert('location', frame=frame)
    r.keyframe_insert('rotation_euler', frame=frame)


def mirror(v):
    return (-v[0], v[1], v[2])

# Default hand poses (camera space, metres)
REST_R = dict(pos=(0.17, 0.34, -0.15), fingers=(-0.25, 1, 0.35), palm=(-1, 0, -0.4))


def rest(side, **over):
    d = dict(REST_R)
    if side == 'L':
        d = dict(pos=mirror(d['pos']), fingers=mirror(d['fingers']), palm=mirror(d['palm']))
    d.update(over)
    return d

# wrists bent up so the hands rise out of the bell sleeves; fingers point forward and up
REST_R.update(pos=(0.26, 0.36, -0.20), fingers=(-0.3, 0.8, 0.6), palm=(-0.9, 0.1, -0.4))
LOOPS = {'fp_idle', 'fp_walk', 'fp_run', 'fp_hold', 'fp_hold_potion', 'fp_stir'}


def add(a, b, k=1.0):
    return tuple(x + y * k for x, y in zip(a, b))


def both(frame, dr=(0, 0, 0), dl=None, root=((0, 0, 0), (0, 0, 0)), **kw):
    """Key both hands at rest, offset by dr / dl (dl defaults to dr mirrored)."""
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


def S(t, n, phase=0.0):
    return math.sin(2 * math.pi * (t / n + phase))

# --- clips ---------------------------------------------------------------
def clip_idle():
    n = 60
    for f in range(0, n + 1, 6):
        b = S(f, n)
        b2 = S(f, n, 0.1)
        both(f, dr=(0, 0.004 * b, 0.008 * b), dl=(0, 0.004 * b2, 0.008 * b2),
             root=((0, 0, 0.004 * b), (1.2 * b, 0, 0)), curl=0.32 + 0.04 * b)
    return n


def clip_walk():
    n = 32
    for f in range(0, n + 1, 4):
        s = S(f, n)
        bob = S(f, n / 2, 0.25)
        both(f, dr=(0.005 * s, 0.035 * s, 0.012 * bob - 0.01 * abs(s)),
             dl=(0.005 * s, -0.035 * s, 0.012 * bob - 0.01 * abs(s)),
             root=((0, 0, 0.006 * bob), (0, 1.5 * s, 0)), curl=0.38)
    return n


def clip_run():
    n = 20
    for f in range(0, n + 1, 2):
        s = S(f, n)
        bob = S(f, n / 2, 0.25)
        both(f, dr=(-0.03 + 0.01 * s, 0.065 * s - 0.02, 0.03 + 0.025 * bob + 0.02 * s),
             dl=(0.03 + 0.01 * s, -0.065 * s - 0.02, 0.03 + 0.025 * bob - 0.02 * s),
             root=((0, 0, 0.012 * bob), (2.5 * bob, 3 * s, 0)), curl=0.85, thumb=0.7)
    return n


def clip_jump():
    """Crouch, arms lift a little up and out (hands rising in the bottom corners, fingers open and
    relaxed, palms down), a soft float with a slow drift, then the hands drop on landing with a
    small soft bounce. The hands never leave their corners."""
    n = 32
    r = REST_R
    open_ = dict(fingers=(0.0, 0.85, 0.5), palm=(-0.45, 0.1, -0.9))   # right hand; mirrored for the left
    ks = [  # frame, offset (right hand; x mirrored for the left), hand pose, curl, root loc, root pitch
        (0, (0, 0, 0), r, 0.35, (0, 0, 0), 0),
        (4, (0.0, -0.01, -0.02), r, 0.42, (0, 0, -0.012), -2),
        (9, (0.045, 0.01, 0.035), open_, 0.12, (0, 0, 0.015), 3),
        (14, (0.055, 0.015, 0.045), open_, 0.08, (0, 0, 0.012), 2),
        (19, (0.05, 0.012, 0.04), open_, 0.1, (0, 0, 0.008), 1),
        (23, (0.02, -0.005, -0.03), r, 0.42, (0, 0, -0.018), -3),
        (27, (0.01, 0.0, 0.008), r, 0.33, (0, 0, 0.004), 1),
        (32, (0, 0, 0), r, 0.35, (0, 0, 0), 0),
    ]
    for f, d, pose, c, rl, pitch in ks:
        key_hand('R', f, pos=add(r['pos'], d), fingers=pose['fingers'], palm=pose['palm'], curl=c)
        key_hand('L', f, pos=add(mirror(r['pos']), mirror(d)), fingers=mirror(pose['fingers']),
                 palm=mirror(pose['palm']), curl=c)
        key_root(f, rl, (pitch, 0, 0))
    return n

HOLD_POTION = dict(pos=(0.25, 0.36, -0.18), fingers=(-1, 0.25, 0.35), palm=(-0.2, -1, 0), curl=0.8, thumb=0.35)
HOLD = dict(pos=(0.20, 0.37, -0.16), fingers=(-0.3, 1, 0.35), palm=(-0.4, 0.1, 1), curl=0.45, thumb=0.3)

# Physical-arm feel (soft, a little late, elastic): the hand goes TO the target with the arm stretched,
# palm facing the object on the approach, fingers close on contact, then an elastic return that
# overshoots the hold pose and settles. Rest hands stay in the bottom corners.
MID = dict(fingers=(-0.3, 1, 0.35), palm=(-1, -0.1, 0.15))  # palm to the centre, halfway through the turn


def clip_grab():
    """Arm stretches to the front centre, palm towards the object, closes on it, springs back palm up (fp_hold pose)."""
    n = 30
    L = rest('L')
    r = REST_R
    h = HOLD
    toward = dict(fingers=(-0.2, 0.85, 0.5), palm=(-0.3, 0.5, -0.8))  # palm faces the object ahead
    seq = [  # frame, pos, fingers, palm, curl, shoulder lift, reaching
        (0, r['pos'], r['fingers'], r['palm'], 0.35, (0, 0, 0), False),
        (3, add(r['pos'], (0.01, -0.02, -0.01)), r['fingers'], r['palm'], 0.3, (0, 0, 0), False),  # small wind-up
        (9, (0.06, 0.50, -0.10), toward['fingers'], toward['palm'], 0.0, (0, 0.05, 0.10), True),
        (11, (0.05, 0.515, -0.105), toward['fingers'], toward['palm'], 0.0, (0, 0.06, 0.10), True),  # overshoot
        (13, (0.055, 0.505, -0.105), toward['fingers'], toward['palm'], 0.9, (0, 0.05, 0.10), True),  # contact
        (17, (0.13, 0.44, -0.14), MID['fingers'], MID['palm'], 0.6, (0, 0.02, 0.04), False),
        (22, (0.22, 0.355, -0.18), h['fingers'], h['palm'], 0.5, (0, 0, 0), False),  # springs past the hold pose
        (26, (0.19, 0.38, -0.15), h['fingers'], h['palm'], 0.45, (0, 0, 0), False),
        (30, h['pos'], h['fingers'], h['palm'], 0.45, (0, 0, 0), False),
    ]
    for f, p, fi, pa, c, sh, reach in seq:
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=c, thumb=c * 0.7, shoulder=sh,
                 pole=(0.9, 0.35, -0.15) if reach else None)
        # the left hand follows a few frames late, as if the body leaned in
        lean = 9 <= f <= 17
        key_hand('L', f + (2 if 0 < f < n else 0), pos=add(L['pos'], (0.01 if lean else 0, 0.01 if lean else 0, -0.01 if lean else 0)),
                 fingers=L['fingers'], palm=L['palm'])
        key_root(f, (0, 0.012 if reach else 0, 0), (-2.5 if reach else 0, 0, 1.5 if reach else 0))
    return n


def _hold_loop(pose):
    n = 60
    L = rest('L')
    for f in range(0, n + 1, 6):
        b = S(f, n)
        d = dict(pose)
        d['pos'] = add(d['pos'], (0.002 * b, 0.004 * b, 0.007 * b))
        key_hand('R', f, **d)
        key_hand('L', f, pos=add(L['pos'], (0, 0, 0.007 * S(f, n, 0.1))), fingers=L['fingers'], palm=L['palm'])
        key_root(f, (0, 0, 0.003 * b), (1.0 * b, 0, 0))
    return n


def clip_hold_potion():
    return _hold_loop(HOLD_POTION)


def clip_hold():
    return _hold_loop(HOLD)


def clip_drink():
    """Vial to the mouth, kept to the right and low so the centre of the screen stays clear."""
    n = 48
    L = rest('L')
    hp = HOLD_POTION
    seq = [
        (0, hp['pos'], hp['fingers'], hp['palm']),
        (10, (0.24, 0.31, -0.19), (-1, 0.1, 0.4), (-0.1, -1, 0.3)),
        (16, (0.24, 0.30, -0.20), (-0.9, -0.1, 0.6), (-0.1, -0.8, 0.6)),
        (30, (0.24, 0.295, -0.195), (-0.85, -0.15, 0.7), (-0.1, -0.75, 0.65)),
        (38, (0.22, 0.32, -0.19), (-1, 0.2, 0.35), (-0.15, -1, 0.1)),
        (48, hp['pos'], hp['fingers'], hp['palm']),
    ]
    for f, p, fi, pa in seq:
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=0.8, thumb=0.35)
        key_hand('L', f, pos=add(L['pos'], (0, 0, -0.02 if 10 <= f <= 30 else 0)), fingers=L['fingers'], palm=L['palm'])
        tilt = 6 if 16 <= f <= 30 else (2 if f in (10, 38) else 0)
        key_root(f, (0, 0, 0), (tilt, 0, 0))
    return n


def clip_throw():
    """Wind-up kept inside the top right of the frame, throw, follow-through, back to rest."""
    n = 34
    L = rest('L')
    hp = HOLD_POTION
    r = REST_R
    seq = [  # frame, pos, fingers, palm, curl, root rot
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
        if 8 <= f <= 11:
            lo = (-0.02, 0.04, 0.03)
        elif 14 <= f <= 18:
            lo = (0.02, -0.03, -0.02)
        else:
            lo = (0, 0, 0)
        key_hand('L', f, pos=add(L['pos'], lo), fingers=L['fingers'], palm=L['palm'])
        key_root(f, (0, 0, 0), rr)
    return n


# Stirring: a hammer grip on a tilted ladle whose bowl stays at the bottom of the cauldron and acts
# as the pivot, while the fist draws a horizontal circle above it (one turn over 44 frames, keys at
# 0, 11, 22, 33, 44). The handle runs through the grip_R bone (crease between palm and curled
# fingers), thumb side up, palm facing the player's left; the hand does not turn around the handle.
STIR_CENTRE = Vector((0.05, 0.60, -0.01))          # fist centre in camera space (middle of the picture)
STIR_BOWL = STIR_CENTRE + Vector((-0.07, 0.24, -0.32))   # ladle bowl / pivot, below and further: ~20 deg tilt
STIR_RADIUS = 0.07


def clip_stir():
    n = 44
    L = rest('L')
    B_ = fp.data.bones
    hand_rest = B_['IK_Hand_R'].matrix_local.to_3x3()
    grip_off = B_['grip_R'].head_local - B_['Hand_R'].head_local
    for k in range(5):
        f = k * 11
        ang = 2 * math.pi * k / 4
        grip = STIR_CENTRE + Vector((math.cos(ang), math.sin(ang), 0)) * STIR_RADIUS
        x = (grip - STIR_BOWL).normalized()            # handle axis, bowl -> top
        y = Vector((-0.5, 0.8, 0.0))                   # wrist -> knuckles: the forearm comes in from the right
        y = (y - y.project(x)).normalized()
        z = x.cross(y)                                 # palm faces the player's left
        rot = hand_matrix('R', (0, 0, 0), y, z).to_3x3() @ hand_rest.inverted()
        wrist = grip - rot @ grip_off
        key_hand('R', f, pos=wrist - POS_OFFSET, fingers=y, palm=z, curl=1.0, thumb=0.9,
                 shoulder=(0, 0.10, 0.25), pole=(0.9, 0.2, -0.3))
        key_hand('L', f, pos=add(L['pos'], (-0.06, 0.0, 0.006 * math.sin(ang))), fingers=L['fingers'],
                 palm=L['palm'])
        key_root(f, (0, 0, 0), (0, 0, 0))
    return n


def clip_pickup_ground():
    """Arm stretches down to the lower centre of the frame, palm to the ground, closes, springs back palm up (fp_hold pose).

    The hand stays in the lower centre of the picture: the game pitches the camera down (about 25 degrees)
    so that this point lands on the ground.
    """
    n = 44
    L = rest('L')
    r = REST_R
    h = HOLD
    down = dict(fingers=(-0.1, 0.6, -0.8), palm=(-0.2, 0.3, -1))  # palm faces the ground
    seq = [  # frame, pos, fingers, palm, curl, root loc, root rot, reaching
        (0, r['pos'], r['fingers'], r['palm'], 0.35, (0, 0, 0), (0, 0, 0), False),
        (4, add(r['pos'], (0.01, -0.01, 0.015)), r['fingers'], r['palm'], 0.3, (0, 0, 0.005), (1, 0, 0), False),
        (10, (0.10, 0.46, -0.16), down['fingers'], down['palm'], 0.0, (0, 0.02, -0.02), (-3, 0, 0), True),
        (13, (0.08, 0.48, -0.19), down['fingers'], down['palm'], 0.0, (0, 0.03, -0.03), (-4, 0, 0), True),  # overshoot
        (16, (0.08, 0.475, -0.18), down['fingers'], down['palm'], 0.9, (0, 0.03, -0.025), (-4, 0, 0), True),  # contact
        (21, (0.12, 0.43, -0.20), MID['fingers'], MID['palm'], 0.6, (0, 0.015, -0.01), (-2, 0, 0), False),
        (28, (0.215, 0.355, -0.135), h['fingers'], h['palm'], 0.5, (0, 0, 0.006), (2, 0, 0), False),  # springs past
        (34, (0.19, 0.38, -0.155), h['fingers'], h['palm'], 0.45, (0, 0, 0), (0, 0, 0), False),
        (44, h['pos'], h['fingers'], h['palm'], 0.45, (0, 0, 0), (0, 0, 0), False),
    ]
    for f, p, fi, pa, c, rl, rr, reach in seq:
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=c, thumb=c * 0.7,
                 shoulder=(0, 0.03, 0.0) if reach else (0, 0, 0))
        lo = (-0.04, 0.0, -0.015) if 10 <= f <= 21 else (0, 0, 0)  # left hand keeps out of the way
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
    seq = [  # frame, pos, fingers, palm, root rot (yaw mirrored for the left punch)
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
        key_hand(side, f, pos=m(p), fingers=m(fi), palm=m(pa), curl=1.0, thumb=0.9, shoulder=sh,
                 pole=m((0.9, 0.3, -0.3)) if hit else None)
        og = (0, -0.015, 0) if 6 <= f <= 8 else (0, 0, 0)
        key_hand(other, f, pos=add(m(mirror(g['pos'])), og), fingers=m(mirror(g['fingers'])),
                 palm=m(mirror(g['palm'])), curl=1.0, thumb=0.9)
        key_root(f, (0, 0.01 if 6 <= f <= 8 else 0, 0), (rr[0], 0, rr[2] if side == 'R' else -rr[2]))
    return n


def clip_punch():
    return _punch('R')


def clip_punch_left():
    return _punch('L')

CLIPS = [
    ('fp_idle', clip_idle), ('fp_walk', clip_walk), ('fp_run', clip_run), ('fp_jump', clip_jump),
    ('fp_grab', clip_grab), ('fp_pickup_ground', clip_pickup_ground), ('fp_hold', clip_hold),
    ('fp_hold_potion', clip_hold_potion), ('fp_drink', clip_drink), ('fp_throw', clip_throw),
    ('fp_stir', clip_stir), ('fp_punch', clip_punch), ('fp_punch_left', clip_punch_left),
]


def build(only=None):
    """(Re)create every fp_* action and put each one in its own NLA track."""
    ad = fp.animation_data or fp.animation_data_create()
    ad.action = None
    # pole angles measured so each elbow points at its Pole bone (Mixamo rolls differ per side)
    PB['ForeArm_L'].constraints['IK'].pole_angle = math.radians(-130)
    PB['ForeArm_R'].constraints['IK'].pole_angle = math.radians(-50)
    for name, fn in CLIPS:
        if only and name not in only:
            continue
        if name in ad.nla_tracks:
            ad.nla_tracks.remove(ad.nla_tracks[name])
        if name in bpy.data.actions:
            bpy.data.actions.remove(bpy.data.actions[name])
        act = bpy.data.actions.new(name)
        act.use_fake_user = True
        ad.action = act
        _LAST_Q.clear()
        n = fn()
        ad.action = None
        tr = ad.nla_tracks.new()
        tr.name = name
        st = tr.strips.new(name, 0, act)
        st.frame_end = n
    # the roll changes how far the wrist bends, so alternate the two passes until both settle
    for _ in range(3):
        bake_forearm_roll(only)
        clamp_wrists(only)
    bake_forearm_roll(only)
    return [t.name for t in ad.nla_tracks]


def solo(name):
    """Solo one fp_* track and set the preview range to its length (loops drop the duplicate last frame)."""
    ad = fp.animation_data
    for t in ad.nla_tracks:
        t.is_solo = False
    ad.nla_tracks[name].is_solo = True  # set last: clearing a solo flag also clears the AnimData solo state
    st = ad.nla_tracks[name].strips[0]
    sc = bpy.context.scene
    sc.use_preview_range = True
    sc.frame_preview_start = 0
    sc.frame_preview_end = int(st.frame_end) - (1 if name in LOOPS else 0)

REVIEW = 'REVIEW_all'
REVIEW_GAP = 10  # frames of NLA transition between two clips


def build_review():
    """Review track: the 13 clips end to end with a 10-frame transition between each, one marker per clip.

    Solo it to watch every clip in one loop. It is not a game clip: export with export_glb(),
    which takes it out of the file for the export (a muted track would still be exported).
    """
    align_clip_continuity()
    ad = fp.animation_data
    sc = bpy.context.scene
    if REVIEW in ad.nla_tracks:
        ad.nla_tracks.remove(ad.nla_tracks[REVIEW])
    for m in [m for m in sc.timeline_markers if m.name in dict(CLIPS) or m.name[3:].split(' :')[0] in dict(CLIPS)]:
        sc.timeline_markers.remove(m)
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
    # transitions are only available as an operator: select the review strips and run it in an NLA editor
    for track in ad.nla_tracks:
        track.select = False
        for s in track.strips:
            s.select = track == tr
    win = bpy.context.window_manager.windows[0]
    area = next(a for a in win.screen.areas if a.type == 'NLA_EDITOR')
    region = next(r for r in area.regions if r.type == 'WINDOW')
    with bpy.context.temp_override(window=win, area=area, region=region):
        bpy.ops.nla.transition_add()
    clips = [s for s in tr.strips if s.type == 'CLIP']
    for i, s in enumerate(s for s in tr.strips if s.type == 'TRANSITION'):
        s.name = f'blend {clips[i].action.name} > {clips[i + 1].action.name}'
    for track in ad.nla_tracks:
        track.is_solo = False
    tr.is_solo = True
    sc.use_preview_range = True
    sc.frame_preview_start = 0
    sc.frame_preview_end = int(clips[-1].frame_end)
    key_review_props(spans)
    return tr

# Short French descriptions shown on the review markers ("07 fp_hold : tenir un ingrédient")
DESCRIPTIONS = {
    'fp_idle': 'repos, respiration',
    'fp_walk': 'marche, bras qui balancent',
    'fp_run': 'course, poings serrés',
    'fp_jump': 'saut : élan, envol, réception',
    'fp_grab': 'attraper un ingrédient devant soi',
    'fp_pickup_ground': 'ramasser un ingrédient au sol',
    'fp_hold': 'tenir un ingrédient',
    'fp_hold_potion': 'tenir une fiole',
    'fp_drink': 'boire la fiole',
    'fp_throw': 'lancer la fiole',
    'fp_stir': 'remuer le chaudron avec la louche',
    'fp_punch': 'coup de poing droit',
    'fp_punch_left': 'coup de poing gauche',
}

# Review-only stand-in objects (collection FP_Preview_Props, never exported): which props each clip
# shows, from which clip frame and until which clip frame (None = the whole clip).
INGREDIENT = ['Prop_Ingredient']
VIAL = ['Prop_Fiole', 'Prop_Fiole_Liquide', 'Prop_Fiole_Bouchon']
REVIEW_PROPS = {
    'fp_grab': (INGREDIENT, 13, None),           # in the hand once it closes
    'fp_pickup_ground': (INGREDIENT, 16, None),  # picked up when the hand closes on the ground
    'fp_hold': (INGREDIENT, 0, None),
    'fp_hold_potion': (VIAL, 0, None),
    'fp_drink': (VIAL, 0, None),
    'fp_throw': (VIAL, 0, 14),                   # released at frame 14
    'fp_stir': (['Prop_Louche', 'Prop_Chaudron'], 0, None),
}


def key_review_props(spans):
    """Key the stand-ins' viewport visibility on the REVIEW_all timeline so each shows only when its clip needs it."""
    props = {n for v in REVIEW_PROPS.values() for n in v[0]}
    for n in props:
        o = bpy.data.objects[n]
        o.animation_data_clear()
        o.hide_set(False)
        o.hide_viewport = True
        o.hide_render = True
        for path in ('hide_viewport', 'hide_render'):
            o.keyframe_insert(path, frame=-1)
    for clip, (names, on, off) in REVIEW_PROPS.items():
        start, end = spans[clip]
        for n in names:
            o = bpy.data.objects[n]
            for frame, hidden in ((start + on, False), (end if off is None else start + off, True)):
                o.hide_viewport = o.hide_render = hidden
                o.keyframe_insert('hide_viewport', frame=frame)
                o.keyframe_insert('hide_render', frame=frame)
    for n in props:
        o = bpy.data.objects[n]
        o.hide_viewport = o.hide_render = True


def export_glb(path):
    """Export Apprenti_FP to `path` with the 13 fp_* clips only, then restore the preview set-up."""
    ad = fp.animation_data
    had_review = REVIEW in ad.nla_tracks
    if had_review:
        ad.nla_tracks.remove(ad.nla_tracks[REVIEW])
    for t in ad.nla_tracks:
        t.is_solo = False
    ad.action = None
    parent, basis = fp.parent, fp.matrix_basis.copy()
    fp.parent = None
    fp.matrix_world = Matrix.Identity(4)
    bpy.context.view_layer.update()
    # the preview props are also children (on hand_R_socket) and must stay out of the file
    meshes = [o for o in fp.children if o.type == 'MESH' and not o.name.startswith('Prop_')]
    for o in bpy.context.selected_objects:
        o.select_set(False)
    for o in [fp] + meshes:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = fp
    # the toon node tree does not survive glTF: export the plain Mat_Peau (same base colour, per-player tint)
    # and rebuild the toon look in three.js with a MeshToonMaterial (see the README)
    swapped = []
    for o in meshes:
        for slot in o.material_slots:
            if slot.material and slot.material.name == 'Mat_Peau_Toon':
                slot.material = bpy.data.materials['Mat_Peau']
                swapped.append(slot)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_animations=True,
        export_animation_mode='NLA_TRACKS', export_def_bones=True, export_force_sampling=True)
    for slot in swapped:
        slot.material = bpy.data.materials['Mat_Peau_Toon']
    fp.parent = parent
    fp.matrix_parent_inverse = Matrix.Identity(4)
    bpy.context.view_layer.update()
    fp.matrix_basis = basis  # camera-relative; a world matrix would go stale if the head moved meanwhile
    for o in [fp] + meshes:
        o.select_set(False)
    if had_review:
        build_review()

# --- forearm roll ------------------------------------------------------------
# The IK gives each forearm the roll of its elbow plane, while the hand takes its own world rotation from
# IK_Hand: in most poses the two disagreed by 130-180 degrees around the forearm axis, which wrung the wrist
# like a sweet wrapper. bake_forearm_roll() measures that twist on every frame and keys it on the
# ForeArmRoll_L/R helper bones; a "Forearm roll" Copy Rotation (local Y, after the IK) passes it to the
# forearm, so the forearm (a round tube, where a roll does not show) takes the twist and the wrist stays straight.

def twist_deg(parent_name, child_name):
    """Twist of child relative to parent around the child's long (Y) axis, relative to the rest pose, degrees."""
    B = fp.data.bones
    rest_rel = (B[parent_name].matrix_local.inverted() @ B[child_name].matrix_local).to_quaternion()
    pose_rel = (PB[parent_name].matrix.inverted() @ PB[child_name].matrix).to_quaternion()
    q = rest_rel.inverted() @ pose_rel
    t = Quaternion((q.w, 0, q.y, 0))
    if t.magnitude < 1e-8:
        return 180.0
    t.normalize()
    return (2 * math.degrees(math.atan2(t.y, t.w)) + 180) % 360 - 180


def _solo_only(name):
    ad = fp.animation_data
    for t in ad.nla_tracks:
        t.is_solo = False
    ad.nla_tracks[name].is_solo = True


def bake_forearm_roll(only=None, sign=1.0):
    sc = bpy.context.scene
    ad = fp.animation_data
    cons = [PB[f'ForeArm_{s}'].constraints['Forearm roll'] for s in 'LR']
    for name, _ in CLIPS:
        if only and name not in only:
            continue
        act = bpy.data.actions[name]
        st = ad.nla_tracks[name].strips[0]
        n = int(st.frame_end)
        _solo_only(name)
        for c in cons:
            c.influence = 0
        rolls = {'L': [], 'R': []}
        for f in range(0, n + 1):
            sc.frame_set(f)
            for s in 'LR':
                a = twist_deg(f'ForeArm_{s}', f'Hand_{s}')
                prev = rolls[s][-1] if rolls[s] else a
                while a - prev > 180:
                    a -= 360
                while a - prev < -180:
                    a += 360
                rolls[s].append(a)
        for c in cons:
            c.influence = 1
        for s in 'LR':
            path = f'pose.bones["ForeArmRoll_{s}"].rotation_euler'
            bag = anim_utils.action_ensure_channelbag_for_slot(act, st.action_slot)
            fc = bag.fcurves.find(path, index=1) or bag.fcurves.new(path, index=1, group_name=f'ForeArmRoll_{s}')
            fc.keyframe_points.clear()
            for f, a in enumerate(rolls[s]):
                fc.keyframe_points.insert(f, math.radians(a) * sign, options={'FAST'})
            fc.update()

# --- wrist bend limit --------------------------------------------------------
# With the forearm stopping at a bare skin tube, a wrist bent past ~40 degrees opens a visible ring
# between forearm and hand. clamp_wrists() measures, on every frame, how far each hand bends away from
# its forearm (the swing part, twist excluded) and, past the limit, re-keys IK_Hand's rotation so the
# hand stays within it. The punch impact frames get a tighter limit so the fist lines up with the arm.
WRIST_LIMIT = 40.0
WRIST_TIGHT = {'fp_punch': ('R', 5, 10, 10.0), 'fp_punch_left': ('L', 5, 10, 10.0)}
# clips whose hand orientation is dictated by a held object (the ladle axis in fp_stir): no clamp
WRIST_FREE = {'fp_stir'}


def _swing_twist(q):
    t = Quaternion((q.w, 0, q.y, 0))
    if t.magnitude < 1e-8:
        t = Quaternion()
    t.normalize()
    return q @ t.inverted(), t


def clamp_wrists(only=None):
    sc = bpy.context.scene
    ad = fp.animation_data
    B = fp.data.bones
    for name, _ in CLIPS:
        if (only and name not in only) or name in WRIST_FREE:
            continue
        st = ad.nla_tracks[name].strips[0]
        n = int(st.frame_end)
        _solo_only(name)
        new = {'L': {}, 'R': {}}
        for f in range(0, n + 1):
            sc.frame_set(f)
            for s in 'LR':
                lim = WRIST_LIMIT
                tight = WRIST_TIGHT.get(name)
                if tight and tight[0] == s and tight[1] <= f <= tight[2]:
                    lim = tight[3]
                rest_rel = (B[f'ForeArm_{s}'].matrix_local.inverted() @ B[f'Hand_{s}'].matrix_local).to_quaternion()
                F = PB[f'ForeArm_{s}'].matrix.to_quaternion()
                q = rest_rel.inverted() @ F.inverted() @ PB[f'Hand_{s}'].matrix.to_quaternion()
                sw, tw = _swing_twist(q)
                ang = math.degrees(sw.angle)
                if ang <= lim:
                    continue
                sw = Quaternion().slerp(sw, lim / ang)
                hand_rot = F @ rest_rel @ sw @ tw  # wanted world (armature) rotation of the hand
                ik = PB[f'IK_Hand_{s}']
                root = PB['FP_Root'].matrix
                m = (ik.bone.matrix_local.inverted() @ root.inverted()
                     @ (Matrix.Translation(ik.matrix.translation) @ hand_rot.to_matrix().to_4x4()))
                new[s][f] = m.to_quaternion()
        act = st.action
        bag = anim_utils.action_ensure_channelbag_for_slot(act, st.action_slot)
        for s in 'LR':
            if not new[s]:
                continue
            path = f'pose.bones["IK_Hand_{s}"].rotation_quaternion'
            fcs = sorted([fc for fc in bag.fcurves if fc.data_path == path], key=lambda fc: fc.array_index)
            # key every frame of the clip so the clamped frames blend without overshoot
            vals = {f: Quaternion([fc.evaluate(f) for fc in fcs]) for f in range(0, n + 1)}
            vals.update(new[s])
            prev = None
            for f in range(0, n + 1):
                q = vals[f]
                if prev is not None and prev.dot(q) < 0:
                    q = -q
                prev = q
                for i, fc in enumerate(fcs):
                    fc.keyframe_points.insert(f, q[i], options={'REPLACE', 'FAST'})
            for fc in fcs:
                fc.update()


# --- continuity between clips -----------------------------------------------------------
# NLA transitions blend the channels of two clips linearly. q and -q are the same rotation, but
# blending from q to -q spins the hand all the way round, and the forearm roll helper can end one
# clip at +244 degrees and start the next at -116 (the same roll): both made the wrist spin in the
# REVIEW_all transitions (fp_pickup_ground -> fp_hold, fp_throw -> fp_stir). In CLIPS order, each
# clip's IK_Hand quaternion keys are flipped into the hemisphere of the previous clip's last key,
# and its roll keys are shifted by whole turns to meet the previous clip's last roll. The poses
# do not change (and the exported glb is the same, three.js slerps the shortest way anyway).

def align_clip_continuity():
    ad = fp.animation_data

    def curves(name, path):
        st = ad.nla_tracks[name].strips[0]
        bag = anim_utils.action_get_channelbag_for_slot(st.action, st.action_slot)
        return sorted([fc for fc in bag.fcurves if fc.data_path == path], key=lambda f: f.array_index), int(st.frame_end)

    names = [n for n, _ in CLIPS]
    for prev, cur in zip(names, names[1:]):
        for s in 'LR':
            qa, na = curves(prev, f'pose.bones["IK_Hand_{s}"].rotation_quaternion')
            qb, _ = curves(cur, f'pose.bones["IK_Hand_{s}"].rotation_quaternion')
            q_end = Quaternion([f.evaluate(na) for f in qa])
            q_start = Quaternion([f.evaluate(0) for f in qb])
            if q_end.dot(q_start) < 0:
                for f in qb:
                    for kp in f.keyframe_points:
                        kp.co.y = -kp.co.y
                        kp.handle_left.y = -kp.handle_left.y
                        kp.handle_right.y = -kp.handle_right.y
                    f.update()
            ra, _ = curves(prev, f'pose.bones["ForeArmRoll_{s}"].rotation_euler')
            rb, _ = curves(cur, f'pose.bones["ForeArmRoll_{s}"].rotation_euler')
            ra = [f for f in ra if f.array_index == 1][0]
            rb = [f for f in rb if f.array_index == 1][0]
            turns = round((ra.evaluate(na) - rb.evaluate(0)) / (2 * math.pi))
            if turns:
                for kp in rb.keyframe_points:
                    kp.co.y += turns * 2 * math.pi
                    kp.handle_left.y += turns * 2 * math.pi
                    kp.handle_right.y += turns * 2 * math.pi
                rb.update()
