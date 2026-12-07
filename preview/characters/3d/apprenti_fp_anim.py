"""First-person (POV) arm animations for Apprenti_FP.

Run inside Blender (Text editor or exec) with apprenti.blend open. The armature
Apprenti_FP is built in "camera space": origin at the eye, +Y forward, +Z up,
+X to the right. Hands are driven by the IK_Hand_L/R and Pole_L/R control
bones (not exported); this script rebuilds every fp_* action and NLA track.
"""
import bpy
import math
import os
import sys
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
    """Calm, living idle breathing (60-frame seamless loop): hands low in the bottom corners with
    soft asymmetric rise, lagged wrist follow-through and gentle finger breathing."""
    n = 60
    r = REST_R
    for f in range(0, n + 1, 2):
        b = S(f, n)
        b_lag = S(f, n, -0.10)
        b2 = S(f, n, 0.12)
        b2_lag = S(f, n, 0.02)
        r_fi = (r['fingers'][0], r['fingers'][1], r['fingers'][2] + 0.045 * b_lag)
        l_fi = (-r['fingers'][0], r['fingers'][1], r['fingers'][2] + 0.045 * b2_lag)
        key_hand('R', f, pos=add(r['pos'], (0.002 * b_lag, 0.004 * b, 0.009 * b)),
                 fingers=r_fi, palm=r['palm'], curl=0.30 + 0.05 * b, thumb=0.22 + 0.03 * b)
        key_hand('L', f, pos=add(mirror(r['pos']), (-0.002 * b2_lag, 0.004 * b2, 0.009 * b2)),
                 fingers=l_fi, palm=mirror(r['palm']), curl=0.30 + 0.05 * b2, thumb=0.22 + 0.03 * b2)
        key_root(f, (0.0015 * S(f, n, 0.25), 0.0, 0.0045 * b), (1.3 * b, 0.45 * S(f, n, 0.25), 0.0))
    return n


def clip_walk():
    """Natural, fluid Peak-style walk (32-frame seamless loop, baked per frame for hitch-free wrap):
    relaxed alternating pendulum swing in the bottom corners with lagged wrist follow-through and
    subtle figure-8 stride sway."""
    n = 32
    r = REST_R
    for f in range(n + 1):
        bob = S(f, n / 2, 0.25)
        sway = S(f, n)
        for s in 'LR':
            sx = 1 if s == 'R' else -1
            ph = f / n + (0.0 if s == 'R' else 0.5)
            sv = math.sin(2 * math.pi * ph)
            cv = math.cos(2 * math.pi * ph)
            sv_lag = math.sin(2 * math.pi * (ph - 0.07))
            pos = (
                sx * (r['pos'][0] - 0.014 * sv - 0.004 * cv),
                r['pos'][1] + 0.044 * sv,
                r['pos'][2] + 0.017 * sv - 0.009 * cv + 0.010 * bob,
            )
            fi = (
                sx * (r['fingers'][0] - 0.08 * sv_lag),
                r['fingers'][1] - 0.05 * sv_lag,
                r['fingers'][2] + 0.12 * sv_lag,
            )
            pa = (
                sx * (r['palm'][0] + 0.04 * sv_lag),
                r['palm'][1] - 0.08 * sv_lag,
                r['palm'][2] - 0.05 * sv_lag,
            )
            key_hand(s, f, pos=pos, fingers=fi, palm=pa,
                     curl=0.34 + 0.07 * sv, thumb=0.24 + 0.05 * sv,
                     shoulder=(0.0, 0.006 * sv, 0.006 * sv))
        key_root(f, (-0.004 * sway, 0.0, 0.007 * bob), (0.8 * bob, 1.6 * sway, -1.1 * sway))
    return n


def clip_run():
    """Athletic Peak-style FPS sprint (20-frame seamless loop, baked per frame so frame 0 == frame 20
    with C-infinity cyclic velocity): strong opposing diagonal forearm pump in the lower corners,
    loose punchy runner's fists that pitch and turn inward on the forward drive, rhythmic shoulder
    drive and torso counter-twist, keeping the centre of the screen completely clear."""
    n = 20
    for f in range(n + 1):
        bob = S(f, n / 2, 0.25)
        sway = S(f, n)
        for s in 'LR':
            sx = 1 if s == 'R' else -1
            ph = f / n + (0.0 if s == 'R' else 0.5)
            sv = math.sin(2 * math.pi * ph)
            cv = math.cos(2 * math.pi * ph)
            sv_lag = math.sin(2 * math.pi * (ph - 0.06))
            # Curved diagonal pendulum pump: forward-inward-up on drive, back-out-low on recovery
            x = sx * (0.242 - 0.052 * sv - 0.010 * cv)
            y = 0.315 + 0.085 * sv
            z = -0.205 + 0.068 * sv - 0.018 * cv + 0.015 * bob
            u = 0.5 + 0.5 * sv_lag
            fi = (sx * (-0.22 - 0.36 * u), 0.90 - 0.26 * u, 0.26 + 0.40 * u)
            pa = (sx * (-0.95 + 0.12 * u), 0.16 - 0.42 * u, -0.22 - 0.22 * u)
            key_hand(s, f, pos=(x, y, z), fingers=fi, palm=pa,
                     curl=0.72 + 0.10 * sv, thumb=0.58 + 0.08 * sv,
                     pole=(sx * 0.78, -0.10 + 0.08 * sv, -0.62),
                     shoulder=(0.0, 0.018 * sv, 0.025 * sv))
        key_root(f, (-0.008 * sway, 0.004 * bob, 0.014 * bob),
                 (-1.5 + 2.4 * bob, 2.6 * sway, -2.4 * sway))
    return n


def clip_jump():
    """Peak-style expressive jump (32 frames): crisp anticipation crouch, buoyant upward-outward lift
    with spread fingers in the bottom corners, weightless asymmetric float, heavy cushioned landing
    absorption and elastic rebound back to rest."""
    n = 32
    r = REST_R
    open_ = dict(fingers=(0.02, 0.85, 0.52), palm=(-0.45, 0.10, -0.90))
    float_ = dict(fingers=(0.06, 0.82, 0.45), palm=(-0.40, 0.12, -0.92))
    land_ = dict(fingers=(-0.28, 0.86, 0.46), palm=(-0.82, 0.12, -0.55))
    ks = [  # frame, right offset, hand pose, curl, thumb, root loc, root rot
        (0, (0.0, 0.0, 0.0), r, 0.32, 0.22, (0.0, 0.0, 0.0), (0.0, 0.0, 0.0)),
        (4, (-0.008, -0.016, -0.026), r, 0.48, 0.34, (0.0, 0.0, -0.016), (-2.6, 0.0, 0.0)),
        (9, (0.052, 0.022, 0.048), open_, 0.08, 0.10, (0.0, 0.004, 0.020), (3.8, 0.0, 0.0)),
        (14, (0.062, 0.026, 0.058), float_, 0.06, 0.08, (0.0, 0.004, 0.015), (2.2, 0.8, 0.0)),
        (19, (0.054, 0.018, 0.042), float_, 0.12, 0.12, (0.0, 0.0, 0.007), (0.8, -0.6, 0.0)),
        (23, (0.016, -0.012, -0.038), land_, 0.50, 0.36, (0.0, -0.004, -0.022), (-3.6, 0.0, 0.0)),
        (27, (0.008, 0.004, 0.010), r, 0.30, 0.20, (0.0, 0.0, 0.005), (1.1, 0.0, 0.0)),
        (32, (0.0, 0.0, 0.0), r, 0.32, 0.22, (0.0, 0.0, 0.0), (0.0, 0.0, 0.0)),
    ]
    for f, d, pose, c, th, rl, rr in ks:
        sh = (0.0, 0.010, 0.020) if 9 <= f <= 19 else (0.0, 0.0, 0.0)
        key_hand('R', f, pos=add(r['pos'], d), fingers=pose['fingers'], palm=pose['palm'],
                 curl=c, thumb=th, shoulder=sh)
        # subtle 1-frame organic offset on left hand mid-air so the float feels alive, not mirrored-robotic
        fl = f + (1 if f in (14, 19) else 0)
        dl = mirror(d)
        if f in (14, 19):
            dl = add(dl, (0.0, -0.006, -0.008))
        key_hand('L', fl, pos=add(mirror(r['pos']), dl), fingers=mirror(pose['fingers']),
                 palm=mirror(pose['palm']), curl=c, thumb=th, shoulder=sh)
        key_root(f, rl, rr)
    return n

HOLD_POTION = dict(pos=(0.25, 0.36, -0.18), fingers=(-1, 0.25, 0.35), palm=(-0.2, -1, 0), curl=0.8, thumb=0.35)
HOLD = dict(pos=(0.20, 0.37, -0.16), fingers=(-0.3, 1, 0.35), palm=(-0.4, 0.1, 1), curl=0.45, thumb=0.3)

# Physical-arm feel (soft, a little late, elastic): the hand goes TO the target with the arm stretched,
# palm facing the object on the approach, fingers close on contact, then an elastic return that
# overshoots the hold pose and settles. Rest hands stay in the bottom corners.
MID = dict(fingers=(-0.3, 1, 0.35), palm=(-1, -0.1, 0.15))  # palm to the centre, halfway through the turn


def clip_grab():
    """Arm stretches to the front centre, palm towards the object, closes on it (frame 13), springs back
    palm up (fp_hold pose) with crisp Peak anticipation and elastic settle."""
    n = 30
    L = rest('L')
    r = REST_R
    h = HOLD
    toward = dict(fingers=(-0.2, 0.85, 0.5), palm=(-0.3, 0.5, -0.8))  # palm faces the object ahead
    seq = [  # frame, pos, fingers, palm, curl, shoulder lift, reaching
        (0, r['pos'], r['fingers'], r['palm'], 0.32, (0, 0, 0), False),
        (3, add(r['pos'], (0.015, -0.026, -0.014)), r['fingers'], r['palm'], 0.24, (0, 0, 0), False),  # crisp coil
        (9, (0.055, 0.505, -0.098), toward['fingers'], toward['palm'], 0.0, (0, 0.05, 0.10), True),
        (11, (0.048, 0.520, -0.104), toward['fingers'], toward['palm'], 0.0, (0, 0.06, 0.10), True),  # overshoot
        (13, (0.055, 0.505, -0.105), toward['fingers'], toward['palm'], 0.92, (0, 0.05, 0.10), True),  # contact (0.43 s)
        (17, (0.130, 0.440, -0.138), MID['fingers'], MID['palm'], 0.62, (0, 0.02, 0.04), False),
        (22, (0.224, 0.350, -0.184), h['fingers'], h['palm'], 0.50, (0, 0, 0), False),  # elastic overshoot
        (26, (0.190, 0.382, -0.150), h['fingers'], h['palm'], 0.44, (0, 0, 0), False),
        (30, h['pos'], h['fingers'], h['palm'], 0.45, (0, 0, 0), False),
    ]
    for f, p, fi, pa, c, sh, reach in seq:
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=c, thumb=c * 0.7, shoulder=sh,
                 pole=(0.9, 0.35, -0.15) if reach else None)
        # left hand counter-balances a couple frames late
        lean = 9 <= f <= 17
        key_hand('L', f + (2 if 0 < f < n else 0),
                 pos=add(L['pos'], (-0.015 if lean else 0, 0.012 if lean else 0, -0.012 if lean else 0)),
                 fingers=L['fingers'], palm=L['palm'])
        key_root(f, (0, 0.014 if reach else 0, 0), (-2.8 if reach else 0, 0, 1.8 if reach else 0))
    return n


def _hold_loop(pose):
    """Alive holding loop (60 frames): frame 0 matches exact `pose` for Three.js socket calibration."""
    n = 60
    L = rest('L')
    for f in range(0, n + 1, 4):
        b = S(f, n)
        b_lag = S(f, n, -0.08)
        b2 = S(f, n, 0.12)
        d = dict(pose)
        d['pos'] = add(d['pos'], (0.002 * b, 0.004 * b, 0.0075 * b))
        d['fingers'] = (pose['fingers'][0], pose['fingers'][1], pose['fingers'][2] + 0.03 * b_lag)
        key_hand('R', f, **d)
        key_hand('L', f, pos=add(L['pos'], (0.0, 0.003 * b2, 0.008 * b2)),
                 fingers=L['fingers'], palm=L['palm'], curl=0.32 + 0.04 * b2)
        key_root(f, (0.0, 0.0, 0.0035 * b), (1.1 * b, 0.35 * S(f, n, 0.25), 0.0))
    return n


def clip_hold_potion():
    return _hold_loop(HOLD_POTION)


def clip_hold():
    return _hold_loop(HOLD)


def clip_drink():
    """Raise and tilt the vial cleanly towards the mouth (pouring angle ~65 deg towards -Y) with two
    rhythmic gulps, keeping the centre crosshair clear, then lower back to HOLD_POTION (48 frames)."""
    n = 48
    L = rest('L')
    hp = HOLD_POTION
    seq = [  # frame, pos, fingers, palm, shoulder, root pitch
        (0, hp['pos'], hp['fingers'], hp['palm'], (0.0, 0.0, 0.0), 0.0),
        (10, (0.18, 0.30, -0.13), (-0.95, 0.05, 0.45), (-0.20, -0.85, -0.45), (0.0, 0.02, 0.04), 3.0),
        (16, (0.14, 0.26, -0.10), (-0.88, -0.10, 0.50), (-0.25, -0.58, -0.78), (0.0, 0.02, 0.06), 7.0),
        (21, (0.135, 0.255, -0.095), (-0.84, -0.14, 0.54), (-0.27, -0.48, -0.84), (0.0, 0.02, 0.06), 8.2),  # gulp 1
        (26, (0.14, 0.26, -0.102), (-0.86, -0.12, 0.52), (-0.26, -0.54, -0.80), (0.0, 0.02, 0.06), 6.8),
        (32, (0.13, 0.25, -0.092), (-0.82, -0.15, 0.55), (-0.28, -0.45, -0.86), (0.0, 0.02, 0.06), 8.5),    # gulp 2 (1.1 s)
        (40, (0.21, 0.33, -0.16), (-0.98, 0.18, 0.38), (-0.20, -0.96, -0.20), (0.0, 0.01, 0.02), 2.0),
        (48, hp['pos'], hp['fingers'], hp['palm'], (0.0, 0.0, 0.0), 0.0),
    ]
    for f, p, fi, pa, sh, tilt in seq:
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=0.80, thumb=0.35, shoulder=sh)
        key_hand('L', f, pos=add(L['pos'], (-0.01 if 10 <= f <= 32 else 0.0, 0.0, -0.024 if 10 <= f <= 32 else 0.0)),
                 fingers=L['fingers'], palm=L['palm'], curl=0.35)
        key_root(f, (0.0, 0.0, 0.0), (tilt, 0.0, 0.0))
    return n


def clip_throw():
    """Punchy Peak-style throw (34 frames): crisp high-right wind-up with left-arm counterweight,
    explosive whip release at frame 14 (0.47 s), snapping follow-through and elastic settle to rest."""
    n = 34
    L = rest('L')
    hp = HOLD_POTION
    r = REST_R
    seq = [  # frame, pos, fingers, palm, curl, root rot
        (0, hp['pos'], hp['fingers'], hp['palm'], 0.80, (0.0, 0.0, 0.0)),
        (8, (0.21, 0.245, -0.085), (-0.28, 0.25, 1.0), (-1.0, -0.30, 0.0), 0.82, (2.8, 1.5, -7.5)),
        (10, (0.20, 0.260, -0.075), (-0.28, 0.30, 1.0), (-1.0, -0.30, 0.0), 0.82, (3.0, 2.0, -8.2)),
        (14, (0.10, 0.490, -0.068), (-0.10, 1.0, 0.22), (-0.20, 0.0, -1.0), 0.02, (-3.6, -1.5, 6.5)),  # release
        (18, (0.06, 0.435, -0.228), (0.0, 0.96, -0.35), (-0.30, -0.22, -1.0), 0.12, (-4.5, -1.2, 7.2)),
        (25, (0.24, 0.355, -0.215), r['fingers'], r['palm'], 0.30, (0.4, 0.0, 1.0)),
        (34, r['pos'], r['fingers'], r['palm'], 0.32, (0.0, 0.0, 0.0)),
    ]
    for f, p, fi, pa, c, rr in seq:
        sh = {8: (0, -0.01, 0.07), 10: (0, -0.01, 0.08), 14: (0, 0.045, 0.09), 18: (0, 0.03, 0.04)}.get(f, (0, 0, 0))
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=c, thumb=c * 0.72, shoulder=sh,
                 pole=(0.9, 0.35, -0.15) if 14 <= f <= 18 else None)
        if 8 <= f <= 10:
            lo = (-0.030, 0.050, 0.036)
        elif 14 <= f <= 18:
            lo = (0.028, -0.038, -0.024)
        else:
            lo = (0.0, 0.0, 0.0)
        key_hand('L', f, pos=add(L['pos'], lo), fingers=L['fingers'], palm=L['palm'],
                 curl=0.22 if 8 <= f <= 10 else 0.38)
        key_root(f, (0.0, 0.012 if 14 <= f <= 18 else 0.0, 0.0), rr)
    return n


# Stirring: a hammer grip on a tilted ladle whose bowl stays at the bottom of the cauldron and acts
# as the pivot, while the fist draws a true horizontal circle above it (one turn over 44 frames,
# sampled every 2 frames so the circular trajectory is smooth and hitch-free across the loop seam).
STIR_CENTRE = Vector((0.05, 0.60, -0.01))          # fist centre in camera space (middle of the picture)
STIR_BOWL = STIR_CENTRE + Vector((-0.07, 0.24, -0.32))   # ladle bowl / pivot, below and further: ~20 deg tilt
STIR_RADIUS = 0.07


def clip_stir():
    n = 44
    L = rest('L')
    B_ = fp.data.bones
    hand_rest = B_['IK_Hand_R'].matrix_local.to_3x3()
    grip_off = B_['grip_R'].head_local - B_['Hand_R'].head_local
    for f in range(0, n + 1, 2):
        ang = 2 * math.pi * f / n
        ca, sa = math.cos(ang), math.sin(ang)
        grip = STIR_CENTRE + Vector((ca, sa, 0)) * STIR_RADIUS
        x = (grip - STIR_BOWL).normalized()            # handle axis, bowl -> top
        y = Vector((-0.5, 0.8, 0.0))                   # wrist -> knuckles: the forearm comes in from the right
        y = (y - y.project(x)).normalized()
        z = x.cross(y)                                 # palm faces the player's left
        rot = hand_matrix('R', (0, 0, 0), y, z).to_3x3() @ hand_rest.inverted()
        wrist = grip - rot @ grip_off
        key_hand('R', f, pos=wrist - POS_OFFSET, fingers=y, palm=z, curl=1.0, thumb=0.9,
                 shoulder=(0, 0.10, 0.25), pole=(0.9, 0.2, -0.3))
        key_hand('L', f, pos=add(L['pos'], (-0.06 + 0.005 * ca, 0.004 * sa, 0.007 * sa)),
                 fingers=L['fingers'], palm=L['palm'], curl=0.35 + 0.03 * sa)
        key_root(f, (0.003 * ca, 0.002 * sa, 0.002 * sa), (0.5 * sa, 1.1 * ca, -0.6 * ca))
    return n


def clip_pickup_ground():
    """Arm stretches down to the lower centre of the frame, palm to the ground, closes (frame 16),
    springs back palm up (fp_hold pose) with lively Peak bounce.

    The hand stays in the lower centre of the picture: the game pitches the camera down (about 25 degrees)
    so that this point lands on the ground.
    """
    n = 44
    L = rest('L')
    r = REST_R
    h = HOLD
    down = dict(fingers=(-0.1, 0.6, -0.8), palm=(-0.2, 0.3, -1))  # palm faces the ground
    seq = [  # frame, pos, fingers, palm, curl, root loc, root rot, reaching
        (0, r['pos'], r['fingers'], r['palm'], 0.32, (0, 0, 0), (0, 0, 0), False),
        (4, add(r['pos'], (0.012, -0.014, 0.018)), r['fingers'], r['palm'], 0.26, (0, 0, 0.006), (1.2, 0, 0), False),
        (10, (0.095, 0.465, -0.162), down['fingers'], down['palm'], 0.0, (0, 0.022, -0.022), (-3.2, 0, 0), True),
        (13, (0.078, 0.485, -0.192), down['fingers'], down['palm'], 0.0, (0, 0.032, -0.032), (-4.2, 0, 0), True),  # overshoot
        (16, (0.080, 0.475, -0.180), down['fingers'], down['palm'], 0.92, (0, 0.030, -0.025), (-4.0, 0, 0), True),  # contact (0.53 s)
        (21, (0.120, 0.430, -0.196), MID['fingers'], MID['palm'], 0.62, (0, 0.015, -0.010), (-2.0, 0, 0), False),
        (28, (0.218, 0.352, -0.130), h['fingers'], h['palm'], 0.50, (0, 0, 0.008), (2.2, 0, 0), False),  # elastic overshoot
        (34, (0.190, 0.382, -0.156), h['fingers'], h['palm'], 0.44, (0, 0, 0), (0, 0, 0), False),
        (44, h['pos'], h['fingers'], h['palm'], 0.45, (0, 0, 0), (0, 0, 0), False),
    ]
    for f, p, fi, pa, c, rl, rr, reach in seq:
        key_hand('R', f, pos=p, fingers=fi, palm=pa, curl=c, thumb=c * 0.7,
                 shoulder=(0, 0.035, 0.0) if reach else (0, 0, 0))
        lo = (-0.045, 0.0, -0.018) if 10 <= f <= 21 else (0, 0, 0)  # left hand keeps out of the way
        key_hand('L', f + (2 if 0 < f < n else 0), pos=add(L['pos'], lo), fingers=L['fingers'], palm=L['palm'])
        key_root(f, rl, rr)
    return n

GUARD = dict(pos=(0.21, 0.33, -0.16), fingers=(-0.5, 0.8, 0.7), palm=(-1, 0, -0.2))


def _punch(side):
    """Snappy Peak-style jab (20 frames): tight anticipation coil, explosive impact at frames 6-8
    (0.2 s) with full fist pronation and crisp follow-through elastic guard snap."""
    n = 20
    other = 'L' if side == 'R' else 'R'

    def m(v):
        return tuple(v) if side == 'R' else mirror(v)
    g = GUARD
    seq = [  # frame, pos, fingers, palm, root rot (yaw mirrored for left punch)
        (0, g['pos'], g['fingers'], g['palm'], (0.0, 0.0, 0.0)),
        (2, (0.235, 0.275, -0.155), g['fingers'], g['palm'], (0.4, 0.0, -4.0)),
        (6, (0.085, 0.468, -0.038), (-0.30, 1.0, 0.42), (-0.25, 0.0, -1.0), (-1.4, -1.0, 6.5)),
        (8, (0.092, 0.456, -0.044), (-0.30, 1.0, 0.42), (-0.25, 0.0, -1.0), (-1.2, -0.8, 6.0)),
        (12, (0.226, 0.295, -0.174), g['fingers'], g['palm'], (0.6, 0.4, -2.0)),
        (15, (0.204, 0.342, -0.154), g['fingers'], g['palm'], (0.0, 0.0, 0.6)),
        (20, g['pos'], g['fingers'], g['palm'], (0.0, 0.0, 0.0)),
    ]
    for f, p, fi, pa, rr in seq:
        hit = 6 <= f <= 8
        sh = (0.0, 0.045, 0.125) if hit else (0.0, 0.0, 0.0)
        key_hand(side, f, pos=m(p), fingers=m(fi), palm=m(pa), curl=1.0, thumb=0.92, shoulder=sh,
                 pole=m((0.9, 0.3, -0.3)) if hit else None)
        og = (-0.012, -0.024, -0.008) if hit else (0.0, 0.0, 0.0)
        key_hand(other, f, pos=add(m(mirror(g['pos'])), m(og)), fingers=m(mirror(g['fingers'])),
                 palm=m(mirror(g['palm'])), curl=1.0, thumb=0.9)
        key_root(f, (0.0, 0.014 if hit else 0.0, 0.0),
                 (rr[0], rr[1] if side == 'R' else -rr[1], rr[2] if side == 'R' else -rr[2]))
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
    'spineL': ('Grimoire_CoverR', (0.018, -0.040, -0.036), (0.45, 0.88, 0.0), (-0.1, 0.0, 1.0)),
    'claspR': ('Grimoire_CoverR', (0.145, -0.022, -0.019), (-0.60, 0.80, 0.05), (0.08, 0.04, 0.99)),
    'flipR': ('Grimoire_CoverR', (0.125, 0.010, 0.014), (-0.68, 0.65, 0.34), (-0.20, -0.25, 0.95)),
}
# Gentle shoulder lift while holding the grimoire up in view so both elbows stay naturally bent
# (84-94 % IK reach instead of locked straight) and fp_book_flip can escort the upper page corner smoothly.
BOOK_SHOULDER = (0.0, 0.022, 0.055)
# open book held in front of the eye: about 65 % of the picture, top tilted away a little,
# covers in a shallow V so each page turns towards the eye
BOOK_IDLE = dict(p=(0.0, 0.41, -0.012), pitch=14, yaw=0, roll=0, L=8, R=-8, C1=70, C2=10, F1=-8, F2=0, FS=0)
# closed book out of frame below-left of the camera (start of fp_book_open, end of fp_book_close).
# L=140, R=-40 keeps L-R = 180 deg (sealed shut) with yaw=-18 so the front leather cover and brass
# diamond present in 3/4 view as the book arcs up; wrists stay far from the IK folded singularity
# (max forearm turn < 15 deg/frame across all four clips).
BOOK_LOW = dict(BOOK_IDLE, p=(-0.13, 0.56, -0.54), pitch=46, yaw=-18, roll=-10, L=140, R=-40, C1=-90, C2=-90)
BOOK_BONES = (
    'book_socket', 'Grimoire_CoverL', 'Grimoire_CoverR', 'Grimoire_Spine',
    'Grimoire_Flip1', 'Grimoire_Flip2', 'Grimoire_Clasp1', 'Grimoire_Clasp2',
)
BOOK_MESHES = ('Grimoire', 'Grimoire_PageL', 'Grimoire_PageR', 'Grimoire_PageFlip', 'Grimoire_PageFlipBack')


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

    hands(f) -> {side: (grip_a, grip_b, t, curl, thumb, (du, dv, dw) offset[, shoulder])}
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
        hmap = hands(f)
        for side, spec in hmap.items():
            ga, gb, t, curl, thumb, off = spec[:6]
            sh = spec[6] if len(spec) > 6 else (0, 0, 0)
            pos, fi, pa = _blend_grip(side, ga, gb, t, bases)
            key_hand(side, f, pos=pos + Vector(off) - POS_OFFSET, fingers=fi, palm=pa,
                     curl=curl, thumb=thumb, shoulder=sh)
        key_root(f)
        # thumbs over the page margin: needs the IK result of this frame, so evaluate it first
        bpy.context.view_layer.update()
        for side, spec in hmap.items():
            ga, gb, t, curl, thumb, off = spec[:6]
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
CLOSED_IN_VIEW = _bk(BOOK_IDLE, p=(-0.08, 0.45, -0.035), pitch=18, yaw=-18, roll=-4, L=140, R=-40, C1=-90, C2=-90)


def clip_book_open():
    """Peak/Sea-of-Thieves style grimoire opening (46 frames, open at frame 33 = 1.1 s):
    the closed book sweeps up in a fluid arc from bottom-left held by the left hand, the right hand
    meets the brass clasp and flicks it open, both covers spread wide with a soft damped overshoot,
    and both thumbs wrap naturally onto the page margins (zero cover clipping, zero IK flips)."""
    n = 46
    keys = [
        (0, BOOK_LOW),
        (11, _bk(CLOSED_IN_VIEW, p=(-0.105, 0.46, -0.065), pitch=22, yaw=-20, roll=-6)),
        (15, CLOSED_IN_VIEW),
        (18, _bk(CLOSED_IN_VIEW, p=(-0.075, 0.445, -0.028), pitch=16, yaw=-16, roll=-3, C1=-15, C2=-35)),
        (21, _bk(CLOSED_IN_VIEW, p=(-0.062, 0.440, -0.024), pitch=16, yaw=-13, roll=-2, L=126, R=-36, C1=78, C2=14)),
        (27, _bk(BOOK_IDLE, p=(-0.022, 0.425, -0.020), pitch=15.5, yaw=-5, roll=-1, L=48, R=-22, C1=72, C2=10)),
        (33, _bk(BOOK_IDLE, p=(0.0, 0.406, -0.020), pitch=16.5, yaw=0, roll=0, L=1.0, R=-12.5, C1=68, C2=10)),
        (39, _bk(BOOK_IDLE, p=(0.0, 0.413, -0.008), pitch=12.6, yaw=0, roll=0, L=10.5, R=-6.5, C1=70, C2=10)),
        (46, BOOK_IDLE),
    ]

    def hands(f):
        sh_k = _ease(_ramp(f, 2, 16))
        sh = tuple(c * sh_k for c in BOOK_SHOULDER)
        # Left hand supports behind the spine while CoverL clears past 45 deg, then glides behind
        # the open cover onto edgeL and wraps its thumb onto the left parchment margin
        tL = _ramp(f, 28, 37)
        liftL = 0.055 * math.sin(math.pi * tL)
        # Right hand rises from low-right to meet claspR, flicks the brass clasp (f14-20), then
        # settles onto edgeR to pull CoverR wide open and wrap its thumb onto the right margin
        tR_in = _ease(_ramp(f, 0, 13))
        tR_edge = _ramp(f, 17, 25)
        entry_off = (0.10 * (1.0 - tR_in), 0.09 * (1.0 - tR_in), -0.01 * (1.0 - tR_in))
        flick = math.sin(math.pi * _ramp(f, 14, 20))
        offR = add(entry_off, (0.018 * flick, -0.012 * flick, 0.020 * flick))
        shR = add(sh, (0.0, 0.012 * flick, 0.025 * flick))
        thumbR = 0.25 + (HOLD_THUMB - 0.25) * _ease(_ramp(f, 8, 22)) - 0.25 * flick
        curlR = HOLD_CURL + 0.14 * flick
        return {
            'R': ('claspR', 'edgeR', tR_edge, curlR, max(thumbR, 0.10), offR, shR),
            'L': ('spineL', 'edgeL', tL, HOLD_CURL, HOLD_THUMB, (0.0, liftL, 0.0), sh),
        }
    return key_book_clip(n, keys, hands)


def clip_book_idle():
    """Open grimoire held alive in both hands (60-frame seamless loop): gentle organic breathing,
    subtle cradle rocking with lagged pitch, soft cover flex and warm micro-motion in both hands."""
    n = 60
    keys = []
    for f in range(0, n + 1, 3):
        b = S(f, n)
        sw = S(f, n, 0.25)
        keys.append((f, _bk(
            BOOK_IDLE,
            p=add(BOOK_IDLE['p'], (0.0024 * sw, 0.0026 * b, 0.0046 * b)),
            pitch=BOOK_IDLE['pitch'] + 1.1 * S(f, n, 0.15),
            yaw=0.55 * S(f, n, 0.35),
            roll=0.85 * S(f, n, 0.40),
            L=BOOK_IDLE['L'] + 1.1 * b,
            R=BOOK_IDLE['R'] - 1.1 * b,
        )))

    def hands(f):
        bR = S(f, n)
        bL = S(f, n, 0.12)
        return {
            'R': ('edgeR', None, 0, HOLD_CURL + 0.02 * bR, HOLD_THUMB,
                  (0.0, 0.0, 0.0012 * bR), BOOK_SHOULDER),
            'L': ('edgeL', None, 0, HOLD_CURL + 0.02 * bL, HOLD_THUMB,
                  (0.0, 0.0, 0.0012 * bL), BOOK_SHOULDER),
        }
    return key_book_clip(n, keys, hands)


def clip_book_flip():
    """Tactile page turn (32 frames, FS=1 on frames 2..29, FS=0 at frame 30 = 1.0 s for viewmodel.js):
    the right hand cleanly detaches from the margin, pinches/lifts the upper-right page corner,
    escorts the bending paper arc leftward with wrist follow-through, then glides smoothly back
    onto the right margin while the left thumb stays anchored on the left margin."""
    n = 32
    I = BOOK_IDLE
    keys = [
        (0, I), (1, I),
        (2, _bk(I, FS=1)),
        (5, _bk(I, FS=1, F1=-18, F2=-28, yaw=-0.4, roll=0.3)),          # corner lifted & curled back
        (9, _bk(I, FS=1, F1=-52, F2=-18, yaw=-1.2, roll=0.7)),          # sweeping up off the stack
        (14, _bk(I, FS=1, F1=-102, F2=32, yaw=-1.6, roll=0.9)),         # mid-air whip, free half trails
        (19, _bk(I, FS=1, F1=-148, F2=30, yaw=-0.8, roll=0.3)),         # gliding down towards left page
        (24, _bk(I, FS=1, F1=-171, F2=8, L=6.5, yaw=-0.2, roll=-0.4)),  # soft landing cushion
        (28, _bk(I, FS=1, F1=-172, F2=-2, L=8.5, roll=-0.2)),
        (29, _bk(I, FS=1, F1=-172, F2=0)),
        (30, _bk(I, FS=0, F1=-172, F2=0)),                              # exact swap frame (1.0 s)
        (32, I),
    ]

    def hands(f):
        # Right hand detaches (f1-6), escorts the turning paper arc (f5-16), and returns smoothly (f16-28).
        # Linear w_flip avoids double-easing inside _blend_grip / thumb wrap fade.
        w_flip = _ramp(f, 1, 6) * (1.0 - _ramp(f, 16, 28))
        t_arc = _ease(_ramp(f, 5, 16))
        arc_env = math.sin(math.pi * _ramp(f, 2, 24))
        sweep_x = -0.075 * math.sin(math.pi * _ramp(f, 5, 22)) * (0.4 + 0.6 * t_arc)
        sweep_y = -0.036 * arc_env
        sweep_z = 0.032 * math.sin(math.pi * _ramp(f, 2, 23))
        shR = add(BOOK_SHOULDER, (0.0, 0.035 * arc_env, 0.085 * arc_env))
        # Subtle pinch while lifting the corner, opening into a light flick on release
        pinch = math.sin(math.pi * _ramp(f, 2, 16))
        curlR = HOLD_CURL + 0.24 * pinch
        thumbR = HOLD_THUMB - 0.30 * _ease(w_flip)
        land = math.sin(math.pi * _ramp(f, 21, 31))
        return {
            'R': ('edgeR', 'flipR', w_flip, curlR, thumbR, (sweep_x, sweep_y, sweep_z), shR),
            'L': ('edgeL', None, 0, HOLD_CURL, HOLD_THUMB, (0.0, 0.0, 0.004 * land), BOOK_SHOULDER),
        }
    return key_book_clip(n, keys, hands)


def clip_book_close():
    """Snappy Peak-style grimoire close (44 frames, out of frame by frame 40 = 1.33 s, ends on exact
    frame 0 of fp_book_open): brief anticipation breath, right hand vigorously folds the right cover
    onto the left with a crisp clap and impact recoil bounce, the brass clasp snaps shut, and both
    hands lower the sealed book smoothly out of view."""
    n = 44
    I = BOOK_IDLE
    SNAP = _bk(I, p=(-0.055, 0.445, -0.028), pitch=18, yaw=-14, roll=-3, L=122, R=-58, C1=45, C2=5)
    keys = [
        (0, I),
        (4, _bk(I, p=(0.0, 0.408, -0.005), pitch=12, L=5, R=-5)),                                # anticipation
        (11, _bk(I, p=(-0.025, 0.430, -0.014), pitch=15, yaw=-6, roll=-1, L=62, R=-44, C1=65, C2=10)),
        (17, SNAP),                                                                              # crisp clap shut
        (19, _bk(SNAP, p=(-0.060, 0.448, -0.039), pitch=20.5, yaw=-15, roll=-3.5, L=119, R=-55, C1=-15, C2=-35)),
        (23, _bk(CLOSED_IN_VIEW, p=(-0.072, 0.450, -0.040), pitch=19, yaw=-17, roll=-4, L=134, R=-46, C1=-92, C2=-90)),
        (27, CLOSED_IN_VIEW),                                                                    # clasp latched
        (40, _bk(BOOK_LOW, p=(-0.125, 0.550, -0.505), pitch=44, yaw=-18, roll=-9.5, L=140, R=-40)),  # out of frame (1.33 s)
        (44, BOOK_LOW),                                                                          # matches fp_book_open f0
    ]

    def hands(f):
        sh_k = 1.0 - _ease(_ramp(f, 27, 42))
        sh = tuple(c * sh_k for c in BOOK_SHOULDER)
        # Left hand gives CoverL an initial push then tucks behind spineL before the cover closes towards the eye
        tL = _ramp(f, 4, 14)
        liftL = 0.050 * math.sin(math.pi * tL)
        # Right hand actively drives CoverR shut, presses the clasp closed, then relaxes down-right to match open f0
        tRc = _ramp(f, 18, 25)
        tR_rel = _ease(_ramp(f, 29, 44))
        offR = (0.10 * tR_rel, 0.09 * tR_rel, -0.01 * tR_rel)
        thumbR = HOLD_THUMB - (HOLD_THUMB - 0.25) * _ease(_ramp(f, 24, 44))
        return {
            'R': ('edgeR', 'claspR', tRc, HOLD_CURL, thumbR, offR, sh),
            'L': ('edgeL', 'spineL', tL, HOLD_CURL, HOLD_THUMB, (0.0, liftL, 0.0), sh),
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
    area = next((a for a in win.screen.areas if a.type == 'NLA_EDITOR'), None)
    prev_type = None
    if area is None:
        area = win.screen.areas[0]
        prev_type = area.type
        area.type = 'NLA_EDITOR'
    try:
        region = next(r for r in area.regions if r.type == 'WINDOW')
        with bpy.context.temp_override(window=win, area=area, region=region):
            bpy.ops.nla.transition_add()
    finally:
        if prev_type is not None:
            area.type = prev_type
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
    # Keep grimoire bone quaternion hemispheres aligned across consecutive fp_book_* clips in REVIEW_all
    for prev, cur in zip(BOOK_CLIPS, BOOK_CLIPS[1:]):
        for bn in BOOK_BONES:
            qa, na = curves(prev, f'pose.bones["{bn}"].rotation_quaternion')
            qb, _ = curves(cur, f'pose.bones["{bn}"].rotation_quaternion')
            if len(qa) != 4 or len(qb) != 4:
                continue
            q_end = Quaternion([f.evaluate(na) for f in qa])
            q_start = Quaternion([f.evaluate(0) for f in qb])
            if q_end.dot(q_start) < 0:
                for f in qb:
                    for kp in f.keyframe_points:
                        kp.co.y = -kp.co.y
                        kp.handle_left.y = -kp.handle_left.y
                        kp.handle_right.y = -kp.handle_right.y
                    f.update()


# --- POV viewport setup & lightweight Fable review renderer -----------------------------------
# One clean 960x540 POV render per key animation moment (token-light visual review for Fable).
REVIEW_SHOTS = [
    ('01_fp_run_right_apex.png', 'fp_run', 5, False, ()),
    ('02_fp_run_left_apex.png', 'fp_run', 15, False, ()),
    ('03_fp_walk_stride.png', 'fp_walk', 8, False, ()),
    ('04_fp_jump_apex.png', 'fp_jump', 13, False, ()),
    ('05_fp_book_open_unlatch.png', 'fp_book_open', 16, True, ()),
    ('06_fp_book_open_mid.png', 'fp_book_open', 27, True, ()),
    ('07_fp_book_idle.png', 'fp_book_idle', 15, True, ()),
    ('08_fp_book_flip_mid.png', 'fp_book_flip', 13, True, ()),
    ('09_fp_book_close_mid.png', 'fp_book_close', 12, True, ()),
    ('10_fp_drink_pour.png', 'fp_drink', 22, False, tuple(VIAL)),
]


def _find_layer_collection(lc, name):
    if lc.collection.name == name:
        return lc
    for child in lc.children:
        found = _find_layer_collection(child, name)
        if found is not None:
            return found
    return None


def _set_collection_visible(name, visible):
    col = bpy.data.collections.get(name)
    if col is not None:
        col.hide_viewport = not visible
        col.hide_render = not visible
    lc = _find_layer_collection(bpy.context.view_layer.layer_collection, name)
    if lc is not None:
        if visible:
            lc.exclude = False
        lc.hide_viewport = not visible


def prepare_pov_viewport():
    """Set apprenti.blend ready for live POV review: Apprenti_Rig in Rest Position, POVCam active,
    Apprenti_FP + FP_Preview_Props visible, REVIEW_all soloed across all 17 clips."""
    sc = bpy.context.scene
    rig = bpy.data.objects.get('Apprenti_Rig')
    if rig is not None:
        rig.data.pose_position = 'REST'
    pov = bpy.data.objects.get('POVCam')
    if pov is not None:
        sc.camera = pov
    _set_collection_visible('Apprenti_FP', True)
    _set_collection_visible('FP_Preview_Props', True)
    fp.hide_set(False)
    fp.hide_viewport = False
    for o in fp.children:
        if not o.name.startswith('Prop_'):
            o.hide_set(False)
            o.hide_viewport = False
            o.hide_render = False
    if REVIEW in fp.animation_data.nla_tracks:
        tr = fp.animation_data.nla_tracks[REVIEW]
        for t in fp.animation_data.nla_tracks:
            t.is_solo = False
        tr.is_solo = True
        clips = [s for s in tr.strips if s.type == 'CLIP']
        if clips:
            sc.use_preview_range = True
            sc.frame_preview_start = 0
            sc.frame_preview_end = int(clips[-1].frame_end)
    for win in bpy.context.window_manager.windows:
        for area in win.screen.areas:
            if area.type == 'VIEW_3D':
                for space in area.spaces:
                    if space.type == 'VIEW_3D' and space.region_3d is not None:
                        space.region_3d.view_perspective = 'CAMERA'


def _default_review_dir():
    blend_dir = os.path.dirname(os.path.abspath(bpy.path.abspath('//apprenti.blend')))
    return os.path.normpath(os.path.join(blend_dir, '..', '..', '..', 'docs', 'blender-pov-anims-review'))


def render_review(out_dir=None, width=960, height=540, make_sheet=True):
    """Render 1 clean POV image per key animation in `out_dir` (default docs/blender-pov-anims-review/)
    through POVCam (78 deg HFOV, 16:9, BLENDER_EEVEE) for Fable review, then restore scene state."""
    out_dir = os.path.abspath(out_dir or _default_review_dir())
    os.makedirs(out_dir, exist_ok=True)
    sc = bpy.context.scene
    ad = fp.animation_data
    pov = bpy.data.objects['POVCam']
    rig = bpy.data.objects.get('Apprenti_Rig')

    # Snapshot scene, NLA, rig, collections, prop actions and object visibility
    prev_cam = sc.camera
    prev_frame = sc.frame_current
    prev_engine = sc.render.engine
    prev_res = (sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage)
    prev_fmt = sc.render.image_settings.file_format
    prev_fp = sc.render.filepath
    prev_pose = rig.data.pose_position if rig is not None else None
    prev_solos = {t.name: t.is_solo for t in ad.nla_tracks}
    prev_cols = {}
    for cname in ('Apprenti_FP', 'FP_Preview_Props'):
        col = bpy.data.collections.get(cname)
        lc = _find_layer_collection(bpy.context.view_layer.layer_collection, cname)
        prev_cols[cname] = (
            (col.hide_viewport, col.hide_render) if col is not None else None,
            (lc.exclude, lc.hide_viewport) if lc is not None else None,
        )
    prop_names = {n for v in REVIEW_PROPS.values() for n in v[0]}
    prop_objs = [bpy.data.objects[n] for n in prop_names if n in bpy.data.objects]
    prev_prop_actions = {
        o: (o.animation_data.action, o.animation_data.action_slot) if o.animation_data else None
        for o in prop_objs
    }
    body_objs = [o for o in bpy.data.objects if rig is not None and (o == rig or o.parent == rig)]
    tracked = set(body_objs) | set(prop_objs)
    for n in BOOK_MESHES:
        o = bpy.data.objects.get(n)
        if o is not None:
            tracked.add(o)
    for o in fp.children:
        if not o.name.startswith('Prop_'):
            tracked.add(o)
    prev_vis = {o: (o.hide_viewport, o.hide_render, o.hide_get()) for o in tracked}

    rendered = []
    try:
        if rig is not None:
            rig.data.pose_position = 'REST'
        _set_collection_visible('Apprenti_FP', True)
        _set_collection_visible('FP_Preview_Props', True)
        # Detach REVIEW_all prop visibility actions temporarily so per-shot show_props isn't overwritten
        for po in prop_objs:
            if po.animation_data is not None:
                po.animation_data.action = None
        sc.camera = pov
        sc.render.engine = 'BLENDER_EEVEE'
        sc.render.resolution_x = width
        sc.render.resolution_y = height
        sc.render.resolution_percentage = 100
        sc.render.image_settings.file_format = 'PNG'
        # Hide third-person body so it never occludes POVCam
        for o in body_objs:
            o.hide_viewport = True
            o.hide_render = True
        for o in fp.children:
            if o.type == 'MESH' and not o.name.startswith('Prop_') and o.name not in BOOK_MESHES:
                o.hide_set(False)
                o.hide_viewport = False
                o.hide_render = False
        for fname, track_name, frame, show_book, show_props in REVIEW_SHOTS:
            _solo_only(track_name)
            sc.frame_set(frame)
            for bn in BOOK_MESHES:
                bo = bpy.data.objects.get(bn)
                if bo is not None:
                    bo.hide_set(not show_book)
                    bo.hide_viewport = not show_book
                    bo.hide_render = not show_book
            for po in prop_objs:
                vis = po.name in show_props
                po.hide_set(not vis)
                po.hide_viewport = not vis
                po.hide_render = not vis
            bpy.context.view_layer.update()
            dst = os.path.join(out_dir, fname)
            sc.render.filepath = dst
            bpy.ops.render.render(write_still=True)
            rendered.append(dst)
        if make_sheet and rendered:
            try:
                from PIL import Image
                cols = 2
                rows = (len(rendered) + cols - 1) // cols
                tw, th = width // 2, height // 2
                sheet = Image.new('RGB', (cols * tw, rows * th), (30, 30, 34))
                for idx, p in enumerate(rendered):
                    im = Image.open(p).convert('RGB').resize((tw, th))
                    sheet.paste(im, ((idx % cols) * tw, (idx // cols) * th))
                sheet_path = os.path.join(out_dir, 'pov_review_sheet.jpg')
                sheet.save(sheet_path, quality=88)
                rendered.append(sheet_path)
            except ImportError:
                pass
    finally:
        for po, act_info in prev_prop_actions.items():
            if act_info is not None and po.animation_data is not None:
                po.animation_data.action, po.animation_data.action_slot = act_info
        for o, (hv, hr, hg) in prev_vis.items():
            o.hide_viewport = hv
            o.hide_render = hr
            o.hide_set(hg)
        for cname, (col_st, lc_st) in prev_cols.items():
            col = bpy.data.collections.get(cname)
            if col is not None and col_st is not None:
                col.hide_viewport, col.hide_render = col_st
            lc = _find_layer_collection(bpy.context.view_layer.layer_collection, cname)
            if lc is not None and lc_st is not None:
                lc.exclude, lc.hide_viewport = lc_st
        if rig is not None and prev_pose is not None:
            rig.data.pose_position = prev_pose
        for t in ad.nla_tracks:
            t.is_solo = False
        for name, is_solo in prev_solos.items():
            if is_solo and name in ad.nla_tracks:
                ad.nla_tracks[name].is_solo = True
                break
        sc.camera = prev_cam
        sc.render.engine = prev_engine
        sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = prev_res
        sc.render.image_settings.file_format = prev_fmt
        sc.render.filepath = prev_fp
        sc.frame_set(prev_frame)
        bpy.context.view_layer.update()
    return rendered


def _parse_cli(argv):
    if '--' not in argv:
        return None
    args = argv[argv.index('--') + 1:]
    flags = {'rebuild': False, 'export_glb': None, 'render_review': None, 'save': False}
    i = 0
    recognized = False
    while i < len(args):
        a = args[i]
        if a == '--rebuild':
            flags['rebuild'] = True
            recognized = True
        elif a == '--save':
            flags['save'] = True
            recognized = True
        elif a == '--export-glb':
            recognized = True
            if i + 1 < len(args) and not args[i + 1].startswith('--'):
                flags['export_glb'] = args[i + 1]
                i += 1
            else:
                flags['export_glb'] = bpy.path.abspath('//apprenti_fp.glb')
        elif a == '--render-review':
            recognized = True
            if i + 1 < len(args) and not args[i + 1].startswith('--'):
                flags['render_review'] = args[i + 1]
                i += 1
            else:
                flags['render_review'] = _default_review_dir()
        i += 1
    return flags if recognized else None


if __name__ == '__main__':
    _cli = _parse_cli(sys.argv)
    if _cli is not None:
        if _cli['rebuild']:
            tracks = build()
            build_review()
            print(f'[apprenti_fp_anim] Rebuilt {len(CLIPS)} clips + {REVIEW} ({len(tracks)} tracks)')
        if _cli['export_glb']:
            export_glb(_cli['export_glb'])
            print(f'[apprenti_fp_anim] Exported GLB -> {_cli["export_glb"]}')
        if _cli['rebuild']:
            prepare_pov_viewport()
        if _cli['render_review']:
            files = render_review(_cli['render_review'])
            print(f'[apprenti_fp_anim] Rendered {len(files)} review images -> {_cli["render_review"]}')
        if _cli['save']:
            bpy.ops.wm.save_mainfile()
            print(f'[apprenti_fp_anim] Saved {bpy.data.filepath}')
