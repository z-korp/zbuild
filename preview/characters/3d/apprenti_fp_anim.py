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

# Shoulder joint in the animation, camera space (right, forward, up): beside and under the eye, out of the
# picture. In the rest pose the upper arm continues the forearm in a straight line (apprenti_fp_hands.
# set_shoulders); key_hand() moves the Shoulder bone from there to this point on every key, plus the
# clip's own `shoulder` offset.
SHOULDER_POSE_R = Vector((0.22, 0.0, -0.40))

_LAST_Q = {}  # last IK_Hand key per side, reset for each clip


def key_hand(side, frame, pos, fingers, palm, curl=0.35, thumb=None, pole=None, shoulder=(0, 0, 0)):
    """Key one arm: IK hand target, pole, finger curl (0 open .. 1 fist) and a shoulder offset.

    `shoulder` (camera-space metres) lifts the shoulder for long reaches (punch, grab, throw):
    the short arms cannot reach far otherwise, and a straight arm hides the hand behind its cuff.
    """
    sh = PB[f'Shoulder_{side}']
    sx = 1 if side == 'R' else -1
    base = (Vector((sx * SHOULDER_POSE_R.x, SHOULDER_POSE_R.y, SHOULDER_POSE_R.z))
            - fp.data.bones[f'UpperArm_{side}'].head_local)      # rest joint -> posed joint (out of the picture)
    sh.location = fp.data.bones[sh.name].matrix_local.to_3x3().inverted() @ (base + Vector(shoulder))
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


def _vial_frame(axis, fingers=(-1, 0.2, 0)):
    """(fingers, palm) for a fist whose vial axis (hand_R_socket X = fingers x palm) is `axis`."""
    x = Vector(axis).normalized()
    y = Vector(fingers)
    y = (y - y.project(x)).normalized()
    return tuple(y), tuple(x.cross(y))


def clip_drink():
    """Vial to the mouth, kept to the right and low so the centre of the screen stays clear.

    The vial's top tips towards the mouth (towards the eye and the middle of the face, about 45
    degrees off vertical at the peak, frames 18-30) instead of away from it as in the first version
    (31 degrees, top leaning forward and right)."""
    n = 48
    L = rest('L')
    hp = HOLD_POTION
    seq = [
        (0, hp['pos'], hp['fingers'], hp['palm']),
        (10, (0.23, 0.30, -0.19)) + _vial_frame((-0.05, -0.3, 0.95)),
        (18, (0.205, 0.275, -0.18)) + _vial_frame((-0.38, -0.62, 0.69)),
        (30, (0.20, 0.27, -0.175)) + _vial_frame((-0.4, -0.65, 0.66)),
        (38, (0.22, 0.31, -0.19)) + _vial_frame((-0.05, -0.2, 0.98)),
        (48, hp['pos'], hp['fingers'], hp['palm']),
    ]
    for f, p, fi, pa in seq:
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=0.8, thumb=0.35)
        key_hand('L', f, pos=add(L['pos'], (0, 0, -0.02 if 10 <= f <= 30 else 0)), fingers=L['fingers'], palm=L['palm'])
        tilt = 8 if 18 <= f <= 30 else (3 if f in (10, 38) else 0)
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
# The fist sits 8 cm closer to the eye than in the first version (y 0.60 -> 0.52) so the hand reads
# bigger in the picture. Since the shoulders moved back under the eye (apprenti_fp_hands.set_shoulders),
# the circle sits a little lower (z -0.12), the ladle leans a little more towards the player (bowl 42 cm
# further than the fist), the shoulder only comes 3 cm forward, and the elbow pole points out, back
# and down: the elbow stays open (96-159 degrees) and below the picture on all but 2 of 23 sampled
# frames, and the forearm meets the handle at 92-109 degrees (hammer grip, ulnar side down) over the turn.
# grip_R / grip_L were also moved 2 cm towards the wrist and 1 cm into the palm (grip_R in Hand_R space:
# y 0.099 -> 0.080, z 0.056 -> 0.046; grip_L the same offsets mirrored: y 0.093 -> 0.074,
# z -0.069 -> -0.058), so the handle lies in the palm-finger crease with the fingers wrapped over it.
STIR_CENTRE = Vector((0.08, 0.52, -0.12))          # fist centre in camera space (middle of the picture, a bit low)
STIR_BOWL = STIR_CENTRE + Vector((-0.07, 0.42, -0.30))   # ladle bowl / pivot, below and further
STIR_RADIUS = 0.07
STIR_KNUCKLES = Vector((-0.5, 0.8, 0.0))           # wrist -> knuckles hint, made perpendicular to the handle
STIR_SHOULDER = (0, 0.03, 0.06)
STIR_POLE = (0.9, -0.3, -0.45)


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
        y = STIR_KNUCKLES.copy()                       # wrist -> knuckles: the forearm comes in from the right
        y = (y - y.project(x)).normalized()
        z = x.cross(y)                                 # palm faces the player's left
        rot = hand_matrix('R', (0, 0, 0), y, z).to_3x3() @ hand_rest.inverted()
        wrist = grip - rot @ grip_off
        key_hand('R', f, pos=wrist - POS_OFFSET, fingers=y, palm=z, curl=1.0, thumb=0.9,
                 shoulder=STIR_SHOULDER, pole=STIR_POLE)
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

# --- grimoire (the player's notebook) ----------------------------------------------------------
# The book (apprenti_fp_grimoire.py) hangs on the book_socket bone; its covers, turning page and strap
# have hinge bones. Each book clip describes the book as a few keyed parameters (position, pitch / yaw /
# roll, hinge angles), eased between keys and baked on every frame; on every frame both hands are then
# placed on grips fixed to the book's bones, so they hold its edges whatever the book does: thumb over
# the page margin, palm and fingers behind the cover. Book space: u right, v up, w towards the reader.
BOOK_REST = Matrix.Translation((0, 0.30, -0.62)) @ Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
BOOK_KEYS = ('p', 'pitch', 'yaw', 'roll', 'L', 'R', 'C1', 'C2', 'F1', 'F2', 'FS')
# grips: (bone, contact point of hand_<side>_socket, finger direction, palm normal), in book space at rest
BOOK_GRIPS = {
    'edgeR': ('Grimoire_CoverR', (0.125, -0.035, -0.020), (-0.55, 0.85, 0.0), (0.1, 0.0, 1.0)),
    'edgeL': ('Grimoire_CoverL', (-0.125, -0.035, -0.020), (0.55, 0.85, 0.0), (-0.1, 0.0, 1.0)),
    'spineL': ('Grimoire_CoverR', (0.022, -0.035, -0.038), (0.55, 0.85, 0.0), (-0.1, 0.0, 1.0)),
}
# open book held in front of the eye: about 65 % of the picture, top tilted away a little,
# covers in a shallow V so each page turns towards the eye
BOOK_IDLE = dict(p=(0.0, 0.41, -0.012), pitch=14, yaw=0, roll=0, L=8, R=-8, C1=70, C2=10, F1=-8, F2=0, FS=0)
# closed book out of frame below the camera (start of fp_book_open, end of fp_book_close). It sits
# 50 cm forward and 55 cm down: at the first version's (0.30, -0.44) the wrists came within 7 cm of the
# shoulders, the arm IK hit its folded singularity and both elbows flipped 170-180 degrees out of frame
# (fp_book_open frames 2-4, fp_book_close frames 40-41); now no arm bone turns more than 24 degrees a frame.
BOOK_LOW = dict(BOOK_IDLE, p=(-0.06, 0.50, -0.55), pitch=55, roll=-8, L=180, R=0, C1=-90, C2=-90)
CLOSED_DX = -0.09  # a closed book is held centred: shift it left by half a cover


def _ease(t):
    return t * t * (3 - 2 * t)


def book_track(keys, f):
    """keys: [(frame, {param: value})], each key complete. Eased value of every parameter at frame f."""
    for (f0, a), (f1, b) in zip(keys, keys[1:]):
        if f0 <= f <= f1:
            t = _ease((f - f0) / (f1 - f0)) if f1 > f0 else 1.0
            out = {}
            for k in BOOK_KEYS:
                if k == 'p':
                    out[k] = Vector(a[k]).lerp(Vector(b[k]), t)
                else:
                    out[k] = a[k] + (b[k] - a[k]) * t
            return out
    return book_track(keys, keys[-1][0]) if f > keys[-1][0] else book_track(keys, keys[0][0])


def book_matrix(s):
    R = (Matrix.Rotation(math.radians(s['yaw']), 4, 'Z') @ Matrix.Rotation(math.radians(-s['pitch']), 4, 'X')
         @ Matrix.Rotation(math.radians(s['roll']), 4, 'Y'))
    return Matrix.Translation(Vector(s['p'])) @ R @ BOOK_REST.to_3x3().to_4x4()


def _hinge(a):
    return Quaternion((0, 1, 0), math.radians(a))


def book_bases(s):
    """Pose (matrix_basis) of every book bone for book state s."""
    sock = BOOK_REST.inverted() @ book_matrix(s)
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
    """Armature-space pose matrix of a book bone (FP_Root at rest, as in the book clips)."""
    cache = {} if cache is None else cache
    if name in cache:
        return cache[name]
    b = fp.data.bones[name]
    basis = bases.get(name, Matrix.Identity(4))
    if b.parent is None or b.parent.name == 'FP_Root':
        m = b.matrix_local @ basis
    else:
        m = (bone_pose_matrix(b.parent.name, bases, cache) @ b.parent.matrix_local.inverted()
             @ b.matrix_local @ basis)
    cache[name] = m
    return m


def grip_target(side, grip, bases):
    """(wrist position for key_hand, fingers, palm) holding the book with grip `grip`."""
    bone, p, fi, pa = BOOK_GRIPS[grip]
    m = bone_pose_matrix(bone, bases) @ fp.data.bones[bone].matrix_local.inverted() @ BOOK_REST
    r3 = m.to_3x3()
    fingers = (r3 @ Vector(fi)).normalized()
    palm = (r3 @ Vector(pa)).normalized()
    contact = m @ Vector(p)
    B_ = fp.data.bones
    rot = hand_matrix(side, (0, 0, 0), fingers, palm).to_3x3() @ B_[f'IK_Hand_{side}'].matrix_local.to_3x3().inverted()
    off = B_[f'hand_{side}_socket'].head_local - B_[f'Hand_{side}'].head_local
    return contact - rot @ off, fingers, palm


def _blend_grip(side, a, b, t, bases):
    pa, fa, na = grip_target(side, a, bases)
    if b is None or t <= 0:
        return pa, fa, na
    pb, fb, nb = grip_target(side, b, bases)
    t = _ease(min(t, 1.0))
    # blend the hand frame as a rotation so the fingers and palm stay perpendicular
    qa = _frame(fa, na).to_quaternion()
    qb = _frame(fb, nb).to_quaternion()
    m = qa.slerp(qb, t).to_matrix()   # columns: fingers, palm, fingers x palm (see _frame)
    return pa.lerp(pb, t), m.col[0], m.col[1]


def key_book_clip(n, keys, hands):
    """Bake a book clip: book bones from `keys`, then each hand on its grip.

    hands(f) -> {side: (grip_a, grip_b, t, curl, thumb, (du, dv, dw) offset in camera space)}
    """
    for f in range(n + 1):
        bpy.context.scene.frame_set(f)    # the thumb pass reads the evaluated pose of this frame
        s = book_track(keys, f)
        bases = book_bases(s)
        for name, m in bases.items():
            pb = PB[name]
            pb.rotation_mode = 'QUATERNION'
            pb.matrix_basis = m
            q = pb.rotation_quaternion.copy()
            last = _LAST_Q.get(name)
            if last is not None and last.dot(q) < 0:
                q.negate()
                pb.rotation_quaternion = q
            _LAST_Q[name] = q
            for path in ('location', 'rotation_quaternion', 'scale'):
                pb.keyframe_insert(path, frame=f)
        for side, (ga, gb, t, curl, thumb, off) in hands(f).items():
            pos, fi, pa = _blend_grip(side, ga, gb, t, bases)
            key_hand(side, f, pos=pos + Vector(off) - POS_OFFSET, fingers=fi, palm=pa, curl=curl, thumb=thumb)
        key_root(f)
        # thumbs over the page margin: needs the IK result of this frame, so evaluate it first
        bpy.context.view_layer.update()
        for side, (ga, gb, t, curl, thumb, off) in hands(f).items():
            k = min(max(thumb / HOLD_THUMB, 0.0), 1.0)
            ta, tb = BOOK_THUMB.get(ga), BOOK_THUMB.get(gb)
            te = _ease(min(t, 1.0))
            if gb is None or t <= 0:
                path, w = ta, 1.0
            elif ta is not None and tb is not None:
                path, w = [Vector(a).lerp(Vector(b), te) for a, b in zip(ta, tb)], 1.0
            else:                                   # one grip has no thumb path: fade the wrap out / in
                path, w = (ta, 1 - te) if ta is not None else (tb, te)
            if path is not None:
                bone = BOOK_GRIPS[ga if ta is not None else gb][0]
                key_book_thumb(side, f, bone, path, k * w, bases)
    return n


# Thumb wrap per grip (book space at rest, like BOOK_GRIPS): one way-point per thumb bone. The thumb
# root sits behind the cover (palm and fingers flat on its back), so Thumb1 goes round the cover edge
# (u = +-0.182), Thumb2 comes up past the page surface (w = 0.024 at the edge) and Thumb3 lays the tip
# on the margin, about 1 cm inside the page edge. The spine grip (closed book) has none: its thumb
# keeps the plain curl.
_THUMB_PATH = ((0.188, -0.02, -0.004), (0.172, -0.022, 0.042), (0.130, -0.026, 0.034))
BOOK_THUMB = {
    'edgeR': _THUMB_PATH,
    'edgeL': tuple((-u, v, w) for u, v, w in _THUMB_PATH),
}


def key_book_thumb(side, frame, bone, path, k, bases):
    """Aim Thumb1-3 in turn at their way-points on the book, so the thumb wraps round the page edge; k
    blends between key_hand's plain curl (0) and the full wrap (1), so a thumb that lets go unwraps."""
    if k <= 0:
        return
    m = bone_pose_matrix(bone, bases) @ fp.data.bones[bone].matrix_local.inverted() @ BOOK_REST
    for i, p in enumerate(path, 1):
        pb = PB[f'Thumb{i}_{side}']
        cur = (pb.tail - pb.head).normalized()
        want = (m @ Vector(p) - pb.head).normalized()
        d = Quaternion().slerp(cur.rotation_difference(want), k)
        # armature-space turn about the bone's head, moved into the bone's local frame (rotation only:
        # setting pb.matrix would also bake a scale into the thumb)
        m3 = pb.matrix.to_3x3().normalized()
        pb.rotation_quaternion = pb.rotation_quaternion @ (m3.inverted() @ d.to_matrix() @ m3).to_quaternion()
        # key before re-evaluating: an update replays the action and would drop the unkeyed change
        pb.keyframe_insert('rotation_quaternion', frame=frame)
        bpy.context.view_layer.update()


def _bk(base, **over):
    d = dict(base)
    d.update(over)
    return d


def _ramp(f, f0, f1):
    return min(max((f - f0) / (f1 - f0), 0.0), 1.0)


HOLD_CURL, HOLD_THUMB = 0.12, 0.85  # fingers flat behind the cover
CLOSED_IN_VIEW = _bk(BOOK_IDLE, p=(CLOSED_DX, 0.43, -0.02), pitch=16, L=180, R=0, C1=-90, C2=-90)


def clip_book_open():
    """Both hands bring the closed book up from below the frame, the clasp flicks open, the front
    cover swings open to the left and the left hand slides from the spine to catch its edge."""
    n = 46
    keys = [
        (0, BOOK_LOW),
        (12, _bk(CLOSED_IN_VIEW, p=(CLOSED_DX, 0.42, -0.03), pitch=20, roll=2)),
        (15, CLOSED_IN_VIEW),
        (18, _bk(CLOSED_IN_VIEW, C1=-20, C2=-40)),                       # clasp flicked open
        (21, _bk(CLOSED_IN_VIEW, C1=50, C2=10, L=172)),
        (33, _bk(BOOK_IDLE, p=(-0.005, 0.41, -0.014), L=2, R=-6, roll=-1)),   # cover lands, small overshoot
        (38, _bk(BOOK_IDLE, L=10, R=-9, pitch=15)),
        (46, BOOK_IDLE),
    ]

    def hands(f):
        # left hand: stays behind the spine while the front cover swings over (frames 18-31: it would
        # pass in front of the cover otherwise), then slides out behind the landed cover to its edge
        t = _ramp(f, 28, 37)
        lift = 0.05 * math.sin(math.pi * t)    # it passes behind the book
        return {
            'R': ('edgeR', None, 0, HOLD_CURL, HOLD_THUMB - (0.35 * math.sin(math.pi * _ramp(f, 14, 21))), (0, 0, 0)),
            'L': ('spineL', 'edgeL', t, HOLD_CURL, HOLD_THUMB, (0, lift, 0)),
        }
    return key_book_clip(n, keys, hands)


def clip_book_idle():
    """Open book held still, breathing (60-frame loop)."""
    n = 60
    keys = []
    for f in range(0, n + 1, 5):
        b = S(f, n)
        keys.append((f, _bk(BOOK_IDLE, p=add(BOOK_IDLE['p'], (0.0015 * S(f, n, 0.3), 0.002 * b, 0.004 * b)),
                            pitch=BOOK_IDLE['pitch'] + 0.8 * S(f, n, 0.15), roll=0.5 * S(f, n, 0.4),
                            L=BOOK_IDLE['L'] + 0.8 * b, R=BOOK_IDLE['R'] - 0.8 * b)))

    def hands(f):
        return {s: ('edge' + s, None, 0, HOLD_CURL, HOLD_THUMB, (0, 0, 0)) for s in 'LR'}
    return key_book_clip(n, keys, hands)


def clip_book_flip():
    """The right thumb lifts the corner of the right page and turns it over to the left (32 frames).

    Grimoire_PageFlip (front: the old right page) and Grimoire_PageFlipBack (back: the new left page)
    appear on frame 2 exactly over the right page and vanish on frame 30 exactly over the left page:
    the game swaps the page textures on those frames (see the README).
    """
    n = 32
    I = BOOK_IDLE
    keys = [
        (0, I), (1, I),
        (2, _bk(I, FS=1)),
        (5, _bk(I, FS=1, F1=-13, F2=-22)),                    # corner lifted by the thumb
        (9, _bk(I, FS=1, F1=-45, F2=-18, yaw=-0.6)),
        (15, _bk(I, FS=1, F1=-105, F2=30, yaw=-1.0)),         # the free half lags behind
        (21, _bk(I, FS=1, F1=-155, F2=22, yaw=-0.6, roll=0.5)),
        (25, _bk(I, FS=1, F1=-173, F2=-2, L=7)),
        (28, _bk(I, FS=1, F1=-172, F2=1)),
        (29, _bk(I, FS=1, F1=-172, F2=0)),
        (30, _bk(I, FS=0, F1=-172, F2=0)),
        (32, I),
    ]

    def hands(f):
        lift = math.sin(math.pi * _ramp(f, 1, 11))      # the right thumb lifts the corner, then rests again
        return {
            'R': ('edgeR', None, 0, HOLD_CURL, HOLD_THUMB - 0.45 * lift, (-0.008 * lift, -0.006 * lift, 0.006 * lift)),
            'L': ('edgeL', None, 0, HOLD_CURL, HOLD_THUMB, (0, 0, 0.003 * math.sin(math.pi * _ramp(f, 20, 30)))),
        }
    return key_book_clip(n, keys, hands)


def clip_book_close():
    """The left hand swings the front cover over, lets it fall shut, the clasp folds over and both
    hands lower the closed book out of the frame (44 frames, ends on the first frame of fp_book_open)."""
    n = 44
    I = BOOK_IDLE
    keys = [
        (0, I),
        (4, _bk(I, L=14, yaw=0.8)),
        (13, _bk(I, p=(-0.03, 0.415, -0.014), L=100, R=-4, yaw=1.5)),    # the left hand carries the cover over
        (19, _bk(CLOSED_IN_VIEW, L=182, C1=40, C2=0)),                   # falls shut, small bounce
        (21, _bk(CLOSED_IN_VIEW, L=177, C1=-10, C2=-30)),
        (24, _bk(CLOSED_IN_VIEW, C1=-92, C2=-88)),                       # strap folded over the front
        (27, CLOSED_IN_VIEW),
        (44, BOOK_LOW),
    ]

    def hands(f):
        t = _ramp(f, 3, 15)        # the left hand flicks the cover up, lets go and goes back behind the spine
        lift = 0.035 * math.sin(math.pi * t)
        return {
            'R': ('edgeR', None, 0, HOLD_CURL, HOLD_THUMB, (0, 0, 0)),
            'L': ('edgeL', 'spineL', t, HOLD_CURL, HOLD_THUMB, (0, lift, 0)),
        }
    return key_book_clip(n, keys, hands)


CLIPS = [
    ('fp_idle', clip_idle), ('fp_walk', clip_walk), ('fp_run', clip_run), ('fp_jump', clip_jump),
    ('fp_grab', clip_grab), ('fp_pickup_ground', clip_pickup_ground), ('fp_hold', clip_hold),
    ('fp_hold_potion', clip_hold_potion), ('fp_drink', clip_drink), ('fp_throw', clip_throw),
    ('fp_stir', clip_stir), ('fp_punch', clip_punch), ('fp_punch_left', clip_punch_left),
    ('fp_book_open', clip_book_open), ('fp_book_idle', clip_book_idle), ('fp_book_flip', clip_book_flip),
    ('fp_book_close', clip_book_close),
]
BOOK_CLIPS = ('fp_book_open', 'fp_book_idle', 'fp_book_flip', 'fp_book_close')
LOOPS.add('fp_book_idle')


def build(only=None):
    """(Re)create every fp_* action and put each one in its own NLA track."""
    ad = fp.animation_data or fp.animation_data_create()
    ad.action = None
    # pole angles measured so each elbow points at its Pole bone (re-measured after set_shoulders() changed the
    # UpperArm bones: new direction and roll, so new X axes)
    PB['ForeArm_L'].constraints['IK'].pole_angle = math.radians(-101)
    PB['ForeArm_R'].constraints['IK'].pole_angle = math.radians(133)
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
    bake_arm_twist(only)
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
    'fp_book_open': 'sortir le grimoire et l\'ouvrir',
    'fp_book_idle': 'grimoire ouvert, lecture',
    'fp_book_flip': 'tourner une page',
    'fp_book_close': 'fermer le grimoire et le ranger',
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
    # same for the grimoire (Mat_Grimoire_*_Toon -> Mat_Grimoire_*); its review pages with placeholder
    # text go out as the plain parchment Mat_Grimoire_Page, the game draws the page texture itself
    swapped = []
    for o in meshes:
        for slot in o.material_slots:
            m = slot.material
            if not m:
                continue
            if m.name.endswith('_Toon'):
                plain = m.name[:-len('_Toon')]
            elif m.name.startswith('Mat_Grimoire_Page') and m.name.endswith('_Test'):
                plain = 'Mat_Grimoire_Page'
            else:
                continue
            swapped.append((slot, m))
            slot.material = bpy.data.materials[plain]
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_animations=True,
        export_animation_mode='NLA_TRACKS', export_def_bones=True, export_force_sampling=True)
    for slot, m in swapped:
        slot.material = m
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

# --- arm twist helpers --------------------------------------------------------------------------------
# The arm skin is spread over UpperArm, UpperArmTwist1/2, Elbow, ForeArmBase, ForeArmTwist1/2 and ForeArm
# (apprenti_fp_hands.add_elbows / weight_elbows). bake_arm_twist() measures on every frame the forearm's
# twist T against its swing-only frame (the upper arm's frame swung onto the forearm) and spreads it over
# the whole arm by arc length, 0 at the shoulder and T at the wrist, keying the helpers' own twist (the
# Damped Track of Elbow / ForeArmBase adds the swing on top). Spread over the forearm alone, a 224-degree
# twist (holding the vial) left 75 degrees between neighbouring bones and the skin narrowed to 0.82 of
# its width mid-forearm; over the whole arm neighbours differ by at most about 50 degrees.
# T runs past 180 degrees in some clips (120 at rest, up to 224), so it is read on a fixed branch per
# side, [0, 360) on the right and (-360, 0] on the left, the same in every clip.


def _arm_twist(side):
    B_ = fp.data.bones
    ua = PB[f'UpperArm_{side}']
    r0 = (ua.matrix @ B_[f'UpperArm_{side}'].matrix_local.inverted()
          @ B_[f'ForeArmBase_{side}'].matrix_local).to_3x3().normalized()
    fa = PB[f'ForeArm_{side}']
    swing = r0.col[1].rotation_difference((fa.tail - fa.head).normalized())
    base = swing.to_matrix() @ r0
    _, tw = (base.inverted() @ fa.matrix.to_3x3().normalized()).to_quaternion().to_swing_twist('Y')
    t = math.degrees(tw)
    if side == 'R':
        return t % 360
    return -((-t) % 360)


def twist_shares(side):
    """(bone, share of T relative to its parent) for every twist helper of one arm."""
    B_ = fp.data.bones
    ua, fa = B_[f'UpperArm_{side}'].length, B_[f'ForeArm_{side}'].length
    e = ua / (ua + fa)                       # the elbow's share of the twist
    return [(f'UpperArmTwist1_{side}', e / 3), (f'UpperArmTwist2_{side}', 2 * e / 3),
            (f'Elbow_{side}', e), (f'ForeArmBase_{side}', e),
            (f'ForeArmTwist1_{side}', (1 - e) / 3), (f'ForeArmTwist2_{side}', 2 * (1 - e) / 3)]


def bake_arm_twist(only=None):
    sc = bpy.context.scene
    ad = fp.animation_data
    for name, _ in CLIPS:
        if only and name not in only:
            continue
        act = bpy.data.actions[name]
        st = ad.nla_tracks[name].strips[0]
        n = int(st.frame_end)
        _solo_only(name)
        tw = {'L': [], 'R': []}
        for f in range(0, n + 1):
            sc.frame_set(f)
            for s in 'LR':
                tw[s].append(_arm_twist(s))
        bag = anim_utils.action_ensure_channelbag_for_slot(act, st.action_slot)
        for s in 'LR':
            for bone, share in twist_shares(s):
                PB[bone].rotation_mode = 'QUATERNION'
                path = f'pose.bones["{bone}"].rotation_quaternion'
                curves = []
                for k in range(4):
                    fc = bag.fcurves.find(path, index=k) or bag.fcurves.new(path, index=k, group_name=bone)
                    fc.keyframe_points.clear()
                    curves.append(fc)
                for f, a in enumerate(tw[s]):
                    q = Quaternion((0, 1, 0), math.radians(a * share))
                    for k in range(4):
                        curves[k].keyframe_points.insert(f, q[k], options={'FAST'})
                for fc in curves:
                    fc.update()

# --- wrist bend limit --------------------------------------------------------
# With the forearm stopping at a bare skin tube, a wrist bent past ~40 degrees opens a visible ring
# between forearm and hand. clamp_wrists() measures, on every frame, how far each hand bends away from
# its forearm (the swing part, twist excluded) and, past the limit, re-keys IK_Hand's rotation so the
# hand stays within it. The punch impact frames get a tighter limit so the fist lines up with the arm.
WRIST_LIMIT = 40.0
WRIST_TIGHT = {'fp_punch': ('R', 5, 10, 10.0), 'fp_punch_left': ('L', 5, 10, 10.0)}
# clips whose hand orientation is dictated by a held object (the ladle axis in fp_stir): no clamp
WRIST_FREE = {'fp_stir', 'fp_book_open', 'fp_book_idle', 'fp_book_flip', 'fp_book_close'}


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
