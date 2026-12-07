# /// script
# requires-python = ">=3.10"
# dependencies = ["opencv-python-headless>=4.9", "numpy>=1.26", "scipy>=1.11"]
# ///
"""Colour-ID video -> POV arm animation on the compact 5173 rig (Apprenti_FP).

A Seedance (or any other) video generated from
docs/blender-polish-previews/bras_pov_reference_couleurs.png shows the two POV arms with
every part painted a flat colour. This tool tracks the 12 coloured parts frame by frame,
turns them into a 3D pose of the Apprenti_FP rig and writes a looping action into a
dedicated .blend, plus a side-by-side board (video vs Blender render).

Usage (from the repository root; uv installs OpenCV/NumPy/SciPy on the fly):

    uv run tools/video_color_to_blender.py --video <clip.mp4> --action fp_seedance_test
    uv run tools/video_color_to_blender.py --video <clip.mp4> --action fp_run_video --open

Pipeline
  1. track   (CPython + OpenCV)  CIELAB nearest-prototype classification calibrated on the
     reference image and refined on frame 0, morphological clean-up, one connected
     component per part (fingers gated next to their own palm), short gaps (<= 3 frames)
     interpolated, longer finger gaps treated as "hidden in the fist".
  2. solve   (CPython)  per hand: palm ray, relative depth sqrt(area_ref / area),
     image-plane hand angle, pitch from foreshortening, pronation from the thumb offset and
     the apparent palm width, per-finger curl; Savitzky-Golay + light Gaussian smoothing,
     24 -> 30 fps resampling and a loop seam blend.
  3. apply   (Blender, background)  palm rays de-projected through the reference camera
     (POVCam pulled back 40 cm, the camera that rendered the reference image), IK_Hand keys,
     finger curls, the rig's own forearm-roll bake and 40 degree wrist clamp, NLA track,
     game POVCam (75 degrees vertical), board renders, .blend saved.
  4. board   (CPython)  6 key frames: video with tracked centroids / Blender from the
     reference camera / Blender from the game POVCam.

The same file runs inside Blender (`blender -b ... --python tools/video_color_to_blender.py
-- --stage apply ...`); OpenCV is only imported outside Blender.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys
import tempfile
from pathlib import Path

try:
    import bpy  # noqa: F401
    IN_BLENDER = True
except ImportError:
    IN_BLENDER = False

REPO = Path(__file__).resolve().parent.parent
REF_IMAGE = REPO / 'docs/blender-polish-previews/bras_pov_reference_couleurs.png'
SOURCE_BLEND = REPO / 'preview/characters/3d/apprenti.blend'
ANIM_SCRIPT = REPO / 'preview/characters/3d/apprenti_fp_anim.py'
BLEND_OUT = REPO / 'preview/characters/3d/apprenti_fp_video_mocap.blend'
BOARD_OUT = REPO / 'docs/blender-video-mocap/comparison_seedance_vs_blender.png'
METRICS_OUT = REPO / 'docs/blender-video-mocap/tracking_metrics.json'
BLENDER_DEFAULT = r'C:\Program Files\Blender Foundation\Blender 5.1\blender.exe'

REF_PULLBACK = 0.40      # metres: the reference image camera sits 40 cm behind the game POVCam
GAME_VFOV = 75.0         # degrees, src/viewmodel.js viewmodelFov() at 16:9
SCENE_FPS = 30           # the fp_* clips are authored at 30 fps
N_BOARD = 6
ELBOW_TILT = 35.0      # degrees: forearm tilted towards the camera, out of the image plane
GAME_BOX = ((-0.88, 0.88), (-0.92, 0.55))  # palm limits in the game view (normalised device coords)
# hand orientation of bras_pov_reference_couleurs.png (armature space): yaw/pitch are measured against it
REF_POSE = dict(fingers=(0.0, 0.3, 1.0), palm=(0.0, 1.0, -0.3))
SHOULDER_MAX = 0.50    # metres: how far a shoulder may slide to put the elbow on the sleeve axis

# name, side, kind, nominal sRGB in the reference image (seed only: the real prototypes are measured)
PARTS = [
    ('forearm_L', 'L', 'forearm', (245, 21, 6)),     # red
    ('palm_L', 'L', 'palm', (247, 128, 17)),         # orange
    ('thumb_L', 'L', 'thumb', (245, 255, 0)),        # yellow
    ('index_L', 'L', 'index', (0, 61, 253)),         # blue
    ('middle_L', 'L', 'middle', (0, 253, 7)),        # green
    ('pinky_L', 'L', 'pinky', (243, 26, 253)),       # magenta
    ('forearm_R', 'R', 'forearm', (0, 96, 85)),      # teal
    ('palm_R', 'R', 'palm', (246, 253, 255)),        # white
    ('thumb_R', 'R', 'thumb', (0, 251, 250)),        # cyan
    ('index_R', 'R', 'index', (247, 54, 142)),       # pink
    ('middle_R', 'R', 'middle', (141, 251, 33)),     # lime
    ('pinky_R', 'R', 'pinky', (0, 15, 142)),         # dark violet
]
BACKGROUND = (61, 61, 61)
FINGERS = ('thumb', 'index', 'middle', 'pinky')
L_WEIGHT = 0.5      # lightness counts half: shading and H.264 change L far more than the chroma
REJECT = 30.0       # CIELAB distance above which a pixel is "no part"
MIN_AREA = {'forearm': 120, 'palm': 60, 'thumb': 5, 'index': 4, 'middle': 4, 'pinky': 4}
MAX_GAP = 3         # frames interpolated when a part disappears briefly


# =====================================================================================
# 1. tracking (CPython)
# =====================================================================================

def _lab(img_bgr):
    import cv2
    import numpy as np
    return cv2.cvtColor(img_bgr.astype(np.float32) / 255.0, cv2.COLOR_BGR2LAB)


def _rgb_lab(rgb):
    import numpy as np
    return _lab(np.array([[rgb[::-1]]], dtype=np.uint8))[0, 0]


def _dist(lab, proto):
    import numpy as np
    d = lab - proto
    return np.sqrt((L_WEIGHT * d[..., 0]) ** 2 + d[..., 1] ** 2 + d[..., 2] ** 2)


def calibrate(ref_bgr, frame0_bgr):
    """Prototype CIELAB colour per part (+ background): measured on the reference image, then
    pulled half way towards frame 0 of the video (codec and generator colour shifts)."""
    import numpy as np
    ref = _lab(ref_bgr)
    f0 = _lab(frame0_bgr)
    names = [p[0] for p in PARTS] + ['background']
    seeds = [p[3] for p in PARTS] + [BACKGROUND]
    protos = []
    for name, seed in zip(names, seeds):
        p = _rgb_lab(seed)
        m = _dist(ref, p) < 20
        if m.sum() > 50:
            p = ref[m].mean(axis=0)
        m0 = _dist(f0, p) < 25
        if m0.sum() > 15:
            p = 0.5 * p + 0.5 * np.median(f0[m0], axis=0)
        protos.append(p)
    return names, np.array(protos, dtype=np.float32)


def classify(img_bgr, protos):
    import cv2
    import numpy as np
    lab = _lab(cv2.medianBlur(img_bgr, 3))
    d = np.stack([_dist(lab, p) for p in protos])
    label = d.argmin(axis=0)
    label[d.min(axis=0) > REJECT] = -1
    return label


def _component(mask, kind, near=None, near_scale=1.0):
    """Largest clean component of `mask`; fingers/forearm must sit next to their palm."""
    import cv2
    import numpy as np
    k = np.ones((3, 3), np.uint8)
    m = mask.astype(np.uint8)
    if kind in ('forearm', 'palm'):
        m = cv2.morphologyEx(m, cv2.MORPH_OPEN, k)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, k)
    n, lab, stats, cent = cv2.connectedComponentsWithStats(m, connectivity=8)
    best, best_score = None, 0.0
    for i in range(1, n):
        area = stats[i, cv2.CC_STAT_AREA]
        if area < MIN_AREA[kind]:
            continue
        score = float(area)
        if near is not None:
            cx, cy = cent[i]
            dd = near[min(int(cy), near.shape[0] - 1), min(int(cx), near.shape[1] - 1)]
            limit = (2.5 if kind == 'forearm' else 1.3) * near_scale
            if dd > limit:
                continue
            score = area / (1.0 + dd / max(near_scale, 1.0))
        if score > best_score:
            best, best_score = i, score
    if best is None:
        return None
    return lab == best


def _blob(mask):
    import numpy as np
    ys, xs = np.nonzero(mask)
    cx, cy = xs.mean(), ys.mean()
    return dict(cx=float(cx), cy=float(cy), area=float(len(xs)), xs=xs, ys=ys)


def _extent(b, ang):
    """Length along / width across the unit direction `ang` (math angle, y up)."""
    import numpy as np
    ax, ay = math.cos(ang), -math.sin(ang)        # back to image coordinates (y down)
    x, y = b['xs'] - b['cx'], b['ys'] - b['cy']
    along = x * ax + y * ay
    across = -x * ay + y * ax
    p = lambda v: float(np.percentile(v, 95) - np.percentile(v, 5)) if len(v) > 3 else 1.0
    return p(along), p(across)


def _pca_angle(b):
    import numpy as np
    x, y = b['xs'] - b['cx'], -(b['ys'] - b['cy'])
    c = np.cov(np.stack([x, y])) if len(x) > 3 else np.eye(2)
    w, v = np.linalg.eigh(c)
    return math.atan2(v[1, 1], v[0, 1])


def _circ_mean(angles, weights):
    s = sum(w * math.sin(a) for a, w in zip(angles, weights))
    c = sum(w * math.cos(a) for a, w in zip(angles, weights))
    return math.atan2(s, c)


def measure_frame(img_bgr, protos):
    """Parts + per-hand measures of one image (reference image or video frame)."""
    import cv2
    import numpy as np
    H, W = img_bgr.shape[:2]
    label = classify(img_bgr, protos)
    parts, hands = {}, {}
    for side in 'LR':
        idx = {p[2]: i for i, p in enumerate(PARTS) if p[1] == side}
        palm_m = _component(label == idx['palm'], 'palm')
        if palm_m is None:
            continue
        palm = _blob(palm_m)
        size = math.sqrt(palm['area'])
        not_palm = cv2.distanceTransform((~palm_m).astype(np.uint8), cv2.DIST_L2, 3)
        parts[f'palm_{side}'] = palm
        for kind in ('forearm',) + FINGERS:
            m = _component(label == idx[kind], kind, near=not_palm, near_scale=size)
            if m is not None:
                parts[f'{kind}_{side}'] = _blob(m)
        fa = parts.get(f'forearm_{side}')
        th = parts.get(f'thumb_{side}')
        angs, wts = [], []
        if fa is not None:
            a_c = math.atan2(-(palm['cy'] - fa['cy']), palm['cx'] - fa['cx'])
            a_p = _pca_angle(fa)
            if math.cos(a_p - a_c) < 0:
                a_p += math.pi
            angs += [a_c, a_p]
            wts += [0.5, 0.3]
        pk, ix = parts.get(f'pinky_{side}'), parts.get(f'index_{side}')
        if pk is not None and ix is not None:
            a_k = math.atan2(-(ix['cy'] - pk['cy']), ix['cx'] - pk['cx'])
            a_k += math.pi / 2 if side == 'L' else -math.pi / 2   # knuckle line -> hand axis
            angs.append(a_k)
            wts.append(0.2)
        if not angs:
            continue
        theta = _circ_mean(angs, wts)
        length, width = _extent(palm, theta)
        h = dict(u=palm['cx'], v=palm['cy'], area_n=palm['area'] / W ** 2,
                 len_n=length / W, wid_n=width / W, theta=theta)
        if fa is not None:
            # sleeve axis: PCA of the sleeve blended with the sleeve-centroid -> palm vector (the PCA alone
            # drifts when the frame border clips the sleeve)
            h['theta_fa'] = _circ_mean([a_p, a_c], [0.4, 0.6])
        ax, ay = math.cos(theta), math.sin(theta)
        if th is not None:
            dx, dy = th['cx'] - palm['cx'], -(th['cy'] - palm['cy'])
            h['s_perp'] = (ax * dy - ay * dx) / size
            h['s_dy'] = dy / size
        for kind in FINGERS:
            f = parts.get(f'{kind}_{side}')
            if f is not None:
                d = not_palm[min(int(f['cy']), H - 1), min(int(f['cx']), W - 1)]
                h[f'd_{kind}'] = float(d) / size
                h[f'a_{kind}'] = f['area'] / palm['area']
        hands[side] = h
    return parts, hands


def track(video):
    import cv2
    cap = cv2.VideoCapture(str(video))
    fps = cap.get(cv2.CAP_PROP_FPS) or 24.0
    frames = []
    while True:
        ok, fr = cap.read()
        if not ok:
            break
        frames.append(fr)
    cap.release()
    if not frames:
        raise SystemExit(f'no frame read from {video}')
    ref = cv2.imread(str(REF_IMAGE))
    names, protos = calibrate(ref, frames[0])
    _, ref_hands = measure_frame(ref, protos)
    for side in 'LR':
        if side not in ref_hands:
            raise SystemExit(f'reference image: hand {side} not found')
    raw_parts, raw_hands = [], []
    for fr in frames:
        p, h = measure_frame(fr, protos)
        raw_parts.append({k: (v['cx'], v['cy'], v['area']) for k, v in p.items()})
        raw_hands.append(h)
    H, W = frames[0].shape[:2]
    return dict(fps=fps, n=len(frames), width=W, height=H, ref_width=ref.shape[1],
                ref_height=ref.shape[0], protos={n: [float(x) for x in p] for n, p in zip(names, protos)},
                ref_hands=ref_hands, parts=raw_parts, hands=raw_hands), frames


# =====================================================================================
# 2. solve: 2D measures -> pose channels (CPython)
# =====================================================================================

def _fill(values, max_gap=MAX_GAP):
    """NaN gaps: <= max_gap frames interpolated linearly, longer gaps left NaN (mask returned)."""
    import numpy as np
    v = np.array(values, dtype=float)
    ok = ~np.isnan(v)
    out = v.copy()
    long_gap = np.zeros(len(v), bool)
    if ok.sum() == 0:
        return out, ~ok
    i = 0
    n = len(v)
    while i < n:
        if ok[i]:
            i += 1
            continue
        j = i
        while j < n and not ok[j]:
            j += 1
        if i > 0 and j < n and (j - i) <= max_gap:
            out[i:j] = np.interp(np.arange(i, j), [i - 1, j], [v[i - 1], v[j]])
        else:
            long_gap[i:j] = True
        i = j
    return out, long_gap


def _hold(v):
    """Fill the remaining NaN with linear interpolation / nearest values at the ends."""
    import numpy as np
    v = np.array(v, dtype=float)
    ok = ~np.isnan(v)
    if ok.sum() == 0:
        return np.zeros_like(v)
    idx = np.arange(len(v))
    return np.interp(idx, idx[ok], v[ok])


def _smooth(v, heavy=False):
    import numpy as np
    from scipy.ndimage import gaussian_filter1d
    from scipy.signal import savgol_filter
    v = np.asarray(v, float)
    if heavy:
        v = gaussian_filter1d(v, 3.0, mode='nearest')
    # the arm swing of a sprint lasts ~12 frames: a 7-frame cubic Savitzky-Golay plus a light
    # Gaussian removes the codec noise and keeps ~90 % of the swing amplitude
    if len(v) >= 7:
        v = savgol_filter(v, 7, 3, mode="interp")
    return gaussian_filter1d(v, 1.0, mode="nearest")


def solve(tr):
    """Per-hand pose channels at the video rate, then resampled to SCENE_FPS with a loop seam."""
    import numpy as np
    n, W, H = tr['n'], tr['width'], tr['height']
    out = dict(channels={}, quality={})
    for side in 'LR':
        ref = tr['ref_hands'][side]
        get = lambda key: [h.get(side, {}).get(key, np.nan) for h in tr['hands']]
        ch, q = {}, {}
        u, gap_u = _fill(get('u'))
        v, _ = _fill(get('v'))
        u, v = _hold(u), _hold(v)
        # tangent-plane coordinates (horizontal sensor fit, square pixels): x right, y up
        us, vs = _smooth(u), _smooth(v)
        ch['X'] = (us - W / 2) / (W / 2)
        ch['Y'] = -(vs - H / 2) / (W / 2)
        area = _hold(_fill(get('area_n'))[0])
        zr = np.sqrt(ref['area_n'] / np.maximum(area, 1e-9))
        z0 = zr[0]
        zr = np.clip(zr, 0.70 * z0, 1.45 * z0)
        ch['zr'] = _smooth(zr, heavy=True)
        theta = _hold(_fill(get('theta'))[0])
        theta = np.unwrap(theta)
        ch['theta'] = _smooth(theta)
        # forearm axis (PCA of the sleeve, pointing at the palm): places the elbow
        ch['theta_fa'] = _smooth(np.unwrap(_hold(_fill(get('theta_fa'))[0])))
        # pitch: apparent palm length, corrected for depth, against the reference (flat open hand)
        ln = _hold(_fill(get('len_n'))[0])
        r = np.clip(ln * ch['zr'] / ref['len_n'], 0.35, 1.3)
        ch['pitch'] = _smooth(np.clip(55.0 * (1.0 - r), -40, 40))
        # pronation / supination: thumb offset across the palm axis + apparent palm width ratio
        wid = _hold(_fill(get('wid_n'))[0])
        wr = np.clip((wid / np.maximum(ln, 1e-6)) / (ref['wid_n'] / ref['len_n']), 0, 1)
        yaw_w = np.degrees(np.arccos(wr))
        s_perp, gap_t = _fill(get('s_perp'))
        s_dy, _ = _fill(get('s_dy'))
        s_perp, s_dy = _hold(s_perp), _hold(s_dy)
        sp_ref = ref.get('s_perp', 0.6)
        yaw_t = np.clip((abs(sp_ref) - np.abs(s_perp)) / max(abs(sp_ref), 0.2), -1, 1) * 70
        sign = np.sign(_smooth(s_dy - ref.get('s_dy', 0.0)))
        sign[sign == 0] = 1
        ch['yaw'] = _smooth(np.clip(sign * 0.5 * (np.abs(yaw_t) + yaw_w), -70, 70))
        # curls: distance from the palm edge and visible area, both against the open reference hand
        for kind in FINGERS:
            d, gd = _fill(get(f'd_{kind}'))
            a, _ = _fill(get(f'a_{kind}'))
            dr = ref.get(f'd_{kind}', 0.3) or 0.3
            ar = ref.get(f'a_{kind}', 0.2) or 0.2
            c = 1.0 - 0.5 * np.clip(d / dr, 0, 1.2) - 0.5 * np.clip(a / ar, 0, 1.2)
            c = np.where(gd, 1.0, c)            # hidden for > 3 frames: folded into the fist
            ch[f'curl_{kind}'] = np.clip(_smooth(_hold(c)), 0, 1)
            q[f'{kind}_hidden_frames'] = int(gd.sum())
        q['palm_long_gaps'] = int(gap_u.sum())
        q['thumb_long_gaps'] = int(gap_t.sum())
        q['amplitude_px'] = [float(np.ptp(u)), float(np.ptp(v))]
        q['depth_ratio_range'] = [float(ch['zr'].min() / z0), float(ch['zr'].max() / z0)]
        q['theta_range_deg'] = float(np.degrees(np.ptp(ch['theta'])))
        q['pitch_range_deg'] = [float(ch['pitch'].min()), float(ch['pitch'].max())]
        q['yaw_range_deg'] = [float(ch['yaw'].min()), float(ch['yaw'].max())]
        # residual high-frequency noise removed by the smoothing (raw - smoothed centroid), px
        q['noise_removed_px'] = float(np.mean(np.hypot(u - us, v - vs)))
        out['channels'][side] = ch
        out['quality'][side] = q
    # detection rate of the 12 parts (raw, before gap filling)
    det = {p[0]: sum(1 for fr in tr['parts'] if p[0] in fr) / n for p in PARTS}
    out['detection'] = det
    # 24 -> 30 fps, then blend the last 0.5 s towards frame 0 so the loop has no seam
    t_src = np.arange(n) / tr['fps']
    n_out = int(round((n - 1) / tr['fps'] * SCENE_FPS))
    t_dst = np.arange(n_out + 1) / SCENE_FPS
    blend = min(15, n_out // 4)
    w = np.zeros(n_out + 1)
    k = np.linspace(0, 1, blend + 1)
    w[-(blend + 1):] = k * k * (3 - 2 * k)
    res = {}
    for side, ch in out['channels'].items():
        res[side] = {}
        for key, val in ch.items():
            y = np.interp(t_dst, t_src, val)
            y = y + (y[0] - y[-1]) * w
            res[side][key] = [float(x) for x in y]
    out['scene_frames'] = n_out
    out['resampled'] = res
    del out['channels']
    return out


# =====================================================================================
# 3. apply in Blender (runs inside blender -b)
# =====================================================================================

def blender_apply(cfg):
    import importlib.util
    import bpy
    from mathutils import Matrix, Quaternion, Vector

    data = json.loads(Path(cfg['mocap']).read_text())
    action_name = cfg['action']
    sys.dont_write_bytecode = True   # no stray .pyc next to the rig script
    spec = importlib.util.spec_from_file_location('apprenti_fp_anim', ANIM_SCRIPT)
    anim = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(anim)
    fp, PB = anim.fp, anim.PB
    sc = bpy.context.scene

    # --- a static, clean POV scene: no third-person body, no props, nothing else animated
    rig = bpy.data.objects.get('Apprenti_Rig')
    if rig and rig.animation_data:
        rig.animation_data.action = None
        for t in rig.animation_data.nla_tracks:
            t.mute = True
    if rig:
        for pb in rig.pose.bones:
            pb.matrix_basis = Matrix()
    keep = {'Apprenti_FP', 'Apprenti_FP_Mains', 'POVCam', 'KeySun'}
    for name in ('Apprenti_FP', 'Apprenti_FP_Mains'):
        bpy.data.objects[name].hide_set(False)        # hidden in the source view layer
    for o in bpy.data.objects:
        if o.type in {'MESH', 'CURVE'} and o.name not in keep:
            o.hide_render = True
            o.hide_viewport = True
    ad = fp.animation_data or fp.animation_data_create()
    ad.action = None
    for t in ad.nla_tracks:
        t.is_solo = False
        t.mute = True
    for pb in PB:
        pb.matrix_basis = Matrix()
    bpy.context.view_layer.update()

    # --- reference camera: POVCam pulled back 40 cm along its view axis, same lens
    pov = bpy.data.objects['POVCam']
    C = pov.matrix_world.normalized()
    fwd = C.to_3x3() @ Vector((0, 0, -1))
    C_ref = Matrix.Translation(-REF_PULLBACK * fwd) @ C
    cam = pov.data
    if cam.sensor_fit == 'VERTICAL':
        raise SystemExit('POVCam is expected with a horizontal sensor fit in apprenti.blend')
    tan_h = (cam.sensor_width / 2) / cam.lens
    ref_cam = bpy.data.objects.get('POVCam_Ref40')
    if ref_cam is None:
        ref_cam = bpy.data.objects.new('POVCam_Ref40', cam.copy())
        sc.collection.objects.link(ref_cam)
    # child of POVCam (which rides the head bone, like Apprenti_FP): stays rigidly 40 cm behind it
    ref_cam.parent = pov
    ref_cam.matrix_parent_inverse = Matrix()
    ref_cam.matrix_basis = Matrix.Translation((0, 0, REF_PULLBACK))

    # --- palm size and palm centre on the rig (rest pose, armature space)
    mesh = bpy.data.objects['Apprenti_FP_Mains']
    fpw_inv = fp.matrix_world.inverted()
    palm_w, palm_off = {}, {}
    for s in 'LR':
        gi = mesh.vertex_groups[f'Hand_{s}'].index
        finger_g = {mesh.vertex_groups[g].index for g in mesh.vertex_groups.keys()
                    if g.endswith(f'_{s}') and g[:-2].rstrip('0123456789') in ('Index', 'Middle', 'Ring', 'Thumb')}
        pts = []
        for vtx in mesh.data.vertices:
            w = {g.group: g.weight for g in vtx.groups}
            if w.get(gi, 0) >= 0.5 and sum(w.get(g, 0) for g in finger_g) < 0.3:
                pts.append(fpw_inv @ (mesh.matrix_world @ vtx.co))
        bone = fp.data.bones[f'IK_Hand_{s}']
        Bm = bone.matrix_local
        c = sum(pts, Vector()) / len(pts)
        palm_off[s] = Bm.inverted() @ c
        bx, bz = Bm.to_3x3().col[0].normalized(), Bm.to_3x3().col[2].normalized()
        ext = lambda ax: (sorted(p.dot(ax) for p in pts)[int(0.95 * len(pts))]
                          - sorted(p.dot(ax) for p in pts)[int(0.05 * len(pts))])
        palm_w[s] = max(ext(bx), ext(bz)) * fp.matrix_world.to_scale()[0]

    ref_h = data['track']['ref_hands']
    depth_ref = {s: palm_w[s] / (2 * tan_h * ref_h[s]['wid_n']) for s in 'LR'}
    # sanity: depth of the rest-pose palm seen from the reference camera
    rest_depth = {}
    for s in 'LR':
        r = anim.rest(s)
        p_w = fp.matrix_world @ (Vector(r['pos']) + anim.POS_OFFSET)
        rest_depth[s] = (C_ref.inverted() @ p_w).z * -1


    def proj(p_fp):
        pc = C_ref.inverted() @ (fp.matrix_world @ p_fp)
        return Vector((pc.x / -pc.z, pc.y / -pc.z))

    thumb_side = {}
    for s in 'LR':
        B = fp.data.bones
        thumb_side[s] = B[f'Thumb1_{s}'].head_local - B[f'Hand_{s}'].head_local

    def hand_rotation(s, ch, i, pos):
        # base = the reference image pose: fingers up (slightly forward), back of the hand to the camera
        R = anim.hand_matrix(s, (0, 0, 0), REF_POSE['fingers'], REF_POSE['palm']).to_3x3()
        rest = fp.data.bones[f'IK_Hand_{s}'].matrix_local.to_3x3()
        rel = R @ rest.inverted()                    # rest bone frame -> wanted frame
        fingers = R.col[1].normalized()
        thumb = (rel @ thumb_side[s])
        thumb = (thumb - fingers * thumb.dot(fingers)).normalized()
        # yaw (pronation/supination) about the finger axis, positive = thumb up
        q = Quaternion(fingers, math.radians(ch['yaw'][i]))
        if (q @ thumb).z < thumb.z and ch['yaw'][i] > 0 or (q @ thumb).z > thumb.z and ch['yaw'][i] < 0:
            q = Quaternion(fingers, -math.radians(ch['yaw'][i]))
        R = q.to_matrix() @ R
        # pitch about the hand's lateral axis, positive = fingers further from the camera
        fingers = R.col[1].normalized()
        ray = (pos - (fpw_inv @ C_ref.translation)).normalized()
        lat = fingers.cross(ray).normalized()
        q = Quaternion(lat, math.radians(ch['pitch'][i]))
        if (q @ fingers).dot(ray) < fingers.dot(ray) and ch['pitch'][i] > 0:
            q = Quaternion(lat, -math.radians(ch['pitch'][i]))
        R = q.to_matrix() @ R
        # roll: turn about the view ray until the projected finger axis has the tracked angle
        target = ch['theta'][i]
        for _ in range(4):
            f = R.col[1].normalized()
            a, b = proj(pos), proj(pos + 0.05 * f)
            phi = math.atan2(b.y - a.y, b.x - a.x)
            err = (target - phi + math.pi) % (2 * math.pi) - math.pi
            if abs(err) < 1e-4:
                break
            q = Quaternion(ray, err)
            f2 = q @ f
            b2 = proj(pos + 0.05 * f2)
            phi2 = math.atan2(b2.y - a.y, b2.x - a.x)
            if abs((target - phi2 + math.pi) % (2 * math.pi) - math.pi) > abs(err):
                q = Quaternion(ray, -err)
            R = q.to_matrix() @ R
        return R

    # --- keys
    res = data['solve']['resampled']
    n = data['solve']['scene_frames']
    B0 = fp.data.bones
    arm = {s: dict(s0=B0[f'UpperArm_{s}'].head_local.copy(),
                   upper=(B0[f'ForeArm_{s}'].head_local - B0[f'UpperArm_{s}'].head_local).length,
                   fore=(B0[f'Hand_{s}'].head_local - B0[f'ForeArm_{s}'].head_local).length) for s in 'LR'}
    ref_fp = fpw_inv @ C_ref          # reference camera frame, in armature space
    ref_inv = ref_fp.inverted()
    finger_bones = {'index': ('Index',), 'middle': ('Middle',), 'pinky': ('Ring', 'Pinky')}
    phal = (65, 75, 60)        # degrees at curl 1 (about 67 on average), spread on 3 phalanges

    # exact palm positions: tracked ray through the reference camera at the estimated depth
    palms = {s: [] for s in 'LR'}
    for f in range(n + 1):
        for s in 'LR':
            ch = res[s]
            Z = depth_ref[s] * ch['zr'][f]
            palms[s].append(fpw_inv @ (C_ref @ Vector((ch['X'][f] * Z, ch['Y'][f] * Z, -Z))))

    # game framing: the game eye is 40 cm closer and wider (75 deg V) than the reference camera, so
    # a hand in a bottom corner of the video ends up half out of the game view. The game clip keeps
    # the tracked motion but squeezes/shifts each palm path (in the game image plane, same depth)
    # into GAME_BOX; the exact clip (<action>_exact) is kept for the reference-camera comparison.
    G = fpw_inv @ C                                   # game camera in armature space
    Gi = G.inverted()
    tv = math.tan(math.radians(GAME_VFOV) / 2)
    th = tv * 16 / 9
    game_fit = {}
    fitted = {}
    for s in 'LR':
        pcs = [Gi @ p for p in palms[s]]
        nx = [pc.x / (-pc.z * th) for pc in pcs]
        ny = [pc.y / (-pc.z * tv) for pc in pcs]
        fit = []
        for vals, (lo, hi) in ((nx, GAME_BOX[0]), (ny, GAME_BOX[1])):
            v0, v1 = min(vals), max(vals)
            k = min(1.0, (hi - lo) / max(v1 - v0, 1e-6))
            c = (v0 + v1) / 2
            c2 = min(max(c, lo + k * (v1 - v0) / 2), hi - k * (v1 - v0) / 2)
            fit.append((c, c2, k))
        game_fit[s] = dict(x_center=[round(fit[0][0], 3), round(fit[0][1], 3)], x_scale=round(fit[0][2], 3),
                           y_center=[round(fit[1][0], 3), round(fit[1][1], 3)], y_scale=round(fit[1][2], 3))
        out = []
        for pc, x, y in zip(pcs, nx, ny):
            x2 = fit[0][1] + fit[0][2] * (x - fit[0][0])
            y2 = fit[1][1] + fit[1][2] * (y - fit[1][0])
            out.append(G @ Vector((x2 * th * -pc.z, y2 * tv * -pc.z, pc.z)))
        fitted[s] = out

    def build_clip(name, palm_paths):
        if name in ad.nla_tracks:
            ad.nla_tracks.remove(ad.nla_tracks[name])
        if name in bpy.data.actions:
            bpy.data.actions.remove(bpy.data.actions[name])
        act = bpy.data.actions.new(name)
        act.use_fake_user = True
        ad.action = act
        anim._LAST_Q.clear()
        for f in range(n + 1):
            anim.key_root(f)
            for s in 'LR':
                ch = res[s]
                # orientation solved at the exact palm (tracked angles are those of the reference view)
                R = hand_rotation(s, ch, f, palms[s][f])
                palm_fp = palm_paths[s][f]
                pos = palm_fp - R @ palm_off[s]          # palm_off is in the IK_Hand bone frame
                M = Matrix.Translation(pos) @ R.to_4x4()
                # elbow on the tracked sleeve axis: its projection in the reference view lies on the
                # sleeve line through the wrist (direction theta_fa), ELBOW_TILT * forearm nearer the camera
                beta = ch['theta_fa'][f] + math.pi
                wc = ref_inv @ pos
                zw = -wc.z
                ze = zw - arm[s]['fore'] * math.sin(math.radians(ELBOW_TILT))
                x0, y0 = wc.x / zw, wc.y / zw
                lo, hi = 0.0, 2.0
                for _ in range(40):
                    mid = (lo + hi) / 2
                    e = Vector(((x0 + mid * math.cos(beta)) * ze, (y0 + mid * math.sin(beta)) * ze, -ze))
                    if (e - wc).length < arm[s]['fore']:
                        lo = mid
                    else:
                        hi = mid
                elbow = ref_fp @ e
                # shoulder slid (bounded) so the upper arm reaches that elbow, nearly straight
                S0 = arm[s]['s0']
                S = elbow + (S0 - elbow).normalized() * arm[s]['upper'] * 0.97
                off = S - S0
                if off.length > SHOULDER_MAX:
                    off = off.normalized() * SHOULDER_MAX
                sh = PB[f'Shoulder_{s}']
                sh.location = fp.data.bones[sh.name].matrix_local.to_3x3().inverted() @ off
                sh.keyframe_insert('location', frame=f)
                pole_pt = elbow + (elbow - (S0 + off + pos) / 2).normalized() * 0.4
                pb = PB[f'IK_Hand_{s}']
                pb.rotation_mode = 'QUATERNION'
                pb.matrix_basis = pb.bone.matrix_local.inverted() @ M
                qq = pb.rotation_quaternion.copy()
                last = anim._LAST_Q.get(s)
                if last is not None and last.dot(qq) < 0:
                    qq.negate()
                    pb.rotation_quaternion = qq
                anim._LAST_Q[s] = qq
                pb.keyframe_insert('location', frame=f)
                pb.keyframe_insert('rotation_quaternion', frame=f)
                pl = PB[f'Pole_{s}']
                pl.location = pole_pt - fp.data.bones[f'Pole_{s}'].head_local
                pl.keyframe_insert('location', frame=f)
                for kind, bones in finger_bones.items():
                    c = ch[f'curl_{kind}'][f]
                    for fn in bones:
                        for j, a in enumerate(phal, 1):
                            b = PB[f'{fn}{j}_{s}']
                            b.rotation_mode = 'QUATERNION'
                            b.rotation_quaternion = Quaternion(anim._curl_axis(b.name), math.radians(a * c))
                            b.keyframe_insert('rotation_quaternion', frame=f)
                c = ch['curl_thumb'][f]
                for j, a in enumerate((30, 40, 40), 1):
                    b = PB[f'Thumb{j}_{s}']
                    b.rotation_mode = 'QUATERNION'
                    b.rotation_quaternion = Quaternion(anim._curl_axis(b.name), math.radians(a * c))
                    b.keyframe_insert('rotation_quaternion', frame=f)
        ad.action = None
        tr = ad.nla_tracks.new()
        tr.name = name
        st = tr.strips.new(name, 0, act)
        st.frame_end = n
        # the rig's own clean-up passes: forearm roll bake + 40 degree wrist clamp (no wrung wrists)
        anim.CLIPS.append((name, None))
        anim.LOOPS.add(name)
        for t in ad.nla_tracks:
            t.mute = t.name != name
        for _ in range(3):
            anim.bake_forearm_roll({name})
            anim.clamp_wrists({name})
        anim.bake_forearm_roll({name})

    exact_name = f'{action_name}_exact'
    build_clip(exact_name, palms)
    build_clip(action_name, fitted)

    def show(name):
        for t in ad.nla_tracks:
            t.mute = t.name != name
        anim.solo(name)

    show(action_name)
    sc.render.fps = SCENE_FPS
    sc.frame_start, sc.frame_end = 0, n - 1

    # --- game POVCam: 75 degrees vertical (src/viewmodel.js)
    cam.sensor_fit = 'VERTICAL'
    cam.angle_y = math.radians(GAME_VFOV)

    # --- quality: wrist bend, frame-to-frame jumps, framing in the game view
    B = fp.data.bones
    max_bend, max_jump, out_of_frame, max_reach = 0.0, 0.0, 0, 0.0
    prev = {}
    ndc_range = {'L': [9, -9, 9, -9], 'R': [9, -9, 9, -9]}
    from bpy_extras.object_utils import world_to_camera_view as w2c
    sc.render.resolution_x, sc.render.resolution_y = 1920, 1080
    for f in range(n):
        sc.frame_set(f)
        for s in 'LR':
            rest_rel = (B[f'ForeArm_{s}'].matrix_local.inverted() @ B[f'Hand_{s}'].matrix_local).to_quaternion()
            F = PB[f'ForeArm_{s}'].matrix.to_quaternion()
            qh = PB[f'Hand_{s}'].matrix.to_quaternion()
            sw, _ = anim._swing_twist(rest_rel.inverted() @ F.inverted() @ qh)
            max_bend = max(max_bend, math.degrees(sw.angle))
            if s in prev:
                max_jump = max(max_jump, math.degrees(prev[s].rotation_difference(qh).angle))
            prev[s] = qh
            max_reach = max(max_reach, (PB[f'Hand_{s}'].head - PB[f'IK_Hand_{s}'].head).length)
            palm_w_pos = fp.matrix_world @ (PB[f'Hand_{s}'].matrix @ palm_off[s])
            ndc = w2c(sc, pov, palm_w_pos)
            x, y = 2 * ndc.x - 1, 2 * ndc.y - 1
            r = ndc_range[s]
            r[0], r[1], r[2], r[3] = min(r[0], x), max(r[1], x), min(r[2], y), max(r[3], y)
            if abs(x) > 1 or abs(y) > 1:
                out_of_frame += 1
    quality = dict(palm_width_m={s: round(palm_w[s], 4) for s in 'LR'},
                   depth_ref_m={s: round(depth_ref[s], 3) for s in 'LR'},
                   rest_pose_depth_from_ref_cam_m={s: round(rest_depth[s], 3) for s in 'LR'},
                   max_wrist_bend_deg=round(max_bend, 1), max_hand_rotation_per_frame_deg=round(max_jump, 1),
                   max_ik_miss_m=round(max_reach, 3), game_fit=game_fit,
                   palm_out_of_game_frame=out_of_frame,
                   palm_ndc_range_game_view={s: [round(x, 2) for x in v] for s, v in ndc_range.items()})

    # --- board renders: reference camera (same framing as the video) and game POVCam
    work = Path(cfg['work'])
    rx, ry = data['track']['width'], data['track']['height']
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = rx, ry, 100
    sc.render.image_settings.file_format = 'PNG'
    for tag, ob, clip in (('ref', ref_cam, exact_name), ('game', pov, action_name)):
        show(clip)
        sc.camera = ob
        for k, fr in enumerate(cfg['board_scene_frames']):
            sc.frame_set(fr)
            sc.render.filepath = str(work / f'render_{tag}_{k}.png')
            bpy.ops.render.render(write_still=True)
    show(action_name)
    sc.camera = pov
    sc.render.resolution_x, sc.render.resolution_y = 1920, 1080
    sc.frame_set(0)
    Path(cfg['quality_out']).write_text(json.dumps(quality, indent=1))
    bpy.context.preferences.filepaths.save_version = 0   # no .blend1 next to the output
    bpy.ops.wm.save_as_mainfile(filepath=str(cfg['blend_out']), relative_remap=True)
    print('VIDEO_MOCAP_OK', json.dumps(quality))


def blender_gui():
    """Inside a visible Blender: POVCam view, playback loop over the mocap clip."""
    import bpy

    def go():
        sc = bpy.context.scene
        sc.camera = bpy.data.objects['POVCam']
        for win in bpy.context.window_manager.windows:
            for area in win.screen.areas:
                if area.type != 'VIEW_3D':
                    continue
                area.spaces[0].region_3d.view_perspective = 'CAMERA'
                area.spaces[0].shading.type = 'MATERIAL'     # Peak materials, as in the game
                region = [r for r in area.regions if r.type == 'WINDOW'][0]
                with bpy.context.temp_override(window=win, area=area, region=region):
                    bpy.ops.view3d.view_center_camera()
                    if not bpy.context.screen.is_animation_playing:
                        bpy.ops.screen.animation_play()
                return None
        return 1.0

    def mcp_bridge():
        """Start the Blender MCP bridge on the first free port (9878-9886): another Blender
        instance usually holds the default one, so autostart fails silently in this one."""
        import importlib
        import socket
        mod = None
        for name in bpy.context.preferences.addons.keys():
            if name.endswith('.mcp'):
                try:
                    mod = importlib.import_module(name)
                except ImportError:
                    pass
        if mod is None:
            return None
        srv = mod.mcp_to_blender_server
        if srv.is_running():
            # autostart may share the default port with another Blender (Windows lets both bind it,
            # and the MCP client then reaches the other one): move this instance to a free port
            srv.stop()
        from importlib import import_module
        ex = import_module(mod.__name__ + '.execute_interactive')
        prefs = bpy.context.preferences.addons[mod.__name__].preferences
        srv.timer_internal_vars_calc(active=prefs.timer_interval_active, idle=prefs.timer_interval_idle,
                                     idle_delay=prefs.timer_interval_idle_delay)
        for port in range(9878, 9887):
            with socket.socket() as s:
                if s.connect_ex((prefs.host, port)) == 0:
                    continue                    # taken by another Blender
            try:
                srv.start(prefs.host, port)
            except Exception:                   # noqa: BLE001 - try the next port
                continue
            bpy.app.timers.register(ex.run, first_interval=srv.TIMER_INTERVAL_ACTIVE, persistent=True)
            print(f'MCP bridge started on {prefs.host}:{port}')
            break
        return None

    bpy.app.timers.register(go, first_interval=2.0)
    def mcp_bridge_safe():
        try:
            mcp_bridge()
        except Exception:                       # noqa: BLE001 - never break the viewer
            import traceback
            Path(tempfile.gettempdir(), 'video_mocap_gui_mcp.log').write_text(traceback.format_exc())
        return None

    bpy.app.timers.register(mcp_bridge_safe, first_interval=4.0)


# =====================================================================================
# 4. board (CPython)
# =====================================================================================

def _bgr(rgb):
    return (int(rgb[2]), int(rgb[1]), int(rgb[0]))


def make_board(frames, tr, board_idx, work, out, title):
    import cv2
    import numpy as np  # noqa: F811
    H, W = tr['height'], tr['width']
    rows = [[], [], []]
    for k, i in enumerate(board_idx):
        img = frames[i].copy()
        for name, side, kind, rgb in PARTS:
            p = tr['parts'][i].get(name)
            if p is None:
                continue
            c = (int(round(p[0])), int(round(p[1])))
            cv2.circle(img, c, 5, (20, 20, 20), -1, cv2.LINE_AA)
            cv2.circle(img, c, 3, _bgr(rgb), -1, cv2.LINE_AA)
        rows[0].append(img)
        rows[1].append(cv2.resize(cv2.imread(str(work / f'render_ref_{k}.png')), (W, H)))
        rows[2].append(cv2.resize(cv2.imread(str(work / f'render_game_{k}.png')), (W, H)))
    labels = ['Seedance video + tracked centroids', 'Blender, reference camera (POVCam -40 cm)',
              'Blender, game POVCam (75 deg V), Peak materials']
    pad, head, lab_h = 6, 48, 28
    tw = len(board_idx) * (W + pad) + pad
    sheet = np.full((head + 3 * (H + lab_h + pad) + pad, tw, 3), 245, np.uint8)
    cv2.putText(sheet, title, (pad + 4, 34), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (30, 30, 30), 2, cv2.LINE_AA)
    for r, row in enumerate(rows):
        y0 = head + r * (H + lab_h + pad)
        cv2.putText(sheet, labels[r], (pad + 4, y0 + 20), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (40, 40, 40), 1, cv2.LINE_AA)
        for k, img in enumerate(row):
            x0 = pad + k * (W + pad)
            sheet[y0 + lab_h:y0 + lab_h + H, x0:x0 + W] = img
            cv2.putText(sheet, f'video f{board_idx[k]}', (x0 + 8, y0 + lab_h + H - 10),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.55, (235, 235, 235), 1, cv2.LINE_AA)
    out.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out), sheet)


# =====================================================================================
# CLI
# =====================================================================================

def main_cpython(argv):
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('--video', required=True, type=Path)
    ap.add_argument('--action', default='fp_seedance_test')
    ap.add_argument('--blender', default=os.environ.get('BLENDER', BLENDER_DEFAULT))
    ap.add_argument('--source-blend', type=Path, default=SOURCE_BLEND)
    ap.add_argument('--blend-out', type=Path, default=BLEND_OUT)
    ap.add_argument('--board', type=Path, default=BOARD_OUT)
    ap.add_argument('--metrics', type=Path, default=METRICS_OUT)
    ap.add_argument('--work', type=Path, default=None, help='scratch folder (renders, json)')
    ap.add_argument('--open', action='store_true', help='open the result in a visible Blender afterwards')
    a = ap.parse_args(argv)
    import numpy as np
    work = a.work or Path(tempfile.gettempdir()) / f'video_mocap_{a.action}'
    work.mkdir(parents=True, exist_ok=True)

    print(f'[1/4] tracking {a.video}')
    tr, frames = track(a.video)
    print(f'      {tr["n"]} frames {tr["width"]}x{tr["height"]} @ {tr["fps"]:.2f} fps')
    print('[2/4] solving the pose channels')
    so = solve(tr)
    n = tr['n']
    # board frames: evenly spaced, on video frames that fall on whole scene frames, before the loop seam
    step = tr['fps'] / math.gcd(int(round(tr['fps'])), SCENE_FPS) if float(tr['fps']).is_integer() else 1
    last = max(0, n - 1 - int(0.7 * tr['fps']))
    board_idx = [int(round(x / step) * step) for x in np.linspace(0, last, N_BOARD)]
    board_scene = [int(round(i / tr['fps'] * SCENE_FPS)) for i in board_idx]
    mocap = work / 'mocap.json'
    mocap.write_text(json.dumps(dict(track={k: v for k, v in tr.items() if k not in ('parts', 'hands')}, solve=so)))
    quality_out = work / 'blender_quality.json'
    cfg = dict(mocap=str(mocap), action=a.action, work=str(work), blend_out=str(a.blend_out),
               board_scene_frames=board_scene, quality_out=str(quality_out))
    cfg_path = work / 'apply.json'
    cfg_path.write_text(json.dumps(cfg))
    print(f'[3/4] Blender apply -> {a.blend_out}')
    cmd = [a.blender, '-b', str(a.source_blend), '--python', str(Path(__file__).resolve()), '--',
           '--stage', 'apply', '--cfg', str(cfg_path)]
    p = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace')
    if 'VIDEO_MOCAP_OK' not in p.stdout:
        sys.stdout.write(p.stdout[-4000:])
        sys.stderr.write(p.stderr[-4000:])
        raise SystemExit('Blender stage failed')
    bq = json.loads(quality_out.read_text())
    print('[4/4] comparison board')
    make_board(frames, tr, board_idx, work, a.board,
               f'Seedance colour-ID video vs Blender rig compact 5173 - action {a.action}')
    metrics = dict(video=str(a.video), frames=n, fps=tr['fps'], resolution=[tr['width'], tr['height']],
                   duration_s=round(n / tr['fps'], 3), action=a.action, scene_frames=so['scene_frames'],
                   scene_fps=SCENE_FPS, board_video_frames=board_idx, board_scene_frames=board_scene,
                   detection_rate={k: round(v, 3) for k, v in so['detection'].items()},
                   tracking=so['quality'], blender=bq)
    a.metrics.parent.mkdir(parents=True, exist_ok=True)
    a.metrics.write_text(json.dumps(metrics, indent=1))
    print(json.dumps(metrics, indent=1))
    if a.open:
        subprocess.Popen([a.blender, str(a.blend_out), '--python', str(Path(__file__).resolve()), '--',
                          '--stage', 'gui'], creationflags=getattr(subprocess, 'DETACHED_PROCESS', 0))


def main_blender():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument('--stage', choices=('apply', 'gui'), required=True)
    ap.add_argument('--cfg')
    a = ap.parse_args(argv)
    if a.stage == 'apply':
        blender_apply(json.loads(Path(a.cfg).read_text()))
    else:
        blender_gui()


if __name__ == '__main__':
    if IN_BLENDER:
        main_blender()
    else:
        main_cpython(sys.argv[1:])
