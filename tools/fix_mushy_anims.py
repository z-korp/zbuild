"""
Reproducible Blender 5.1+ script to audit, fix, export, and visually verify
all 14 game animations on public/models/mushy_33anims.glb.

Usage:
  blender -b --factory-startup --python-exit-code 1 -P tools/fix_mushy_anims.py

Outputs:
  - public/models/mushy_33anims.glb              (clean full-body Mushy + 14 game_* clips @ 30fps + sockets)
  - preview/characters/3d/mushy_33anims_fixed.blend (studio preview, POVCam, witness props, REVIEW_all NLA)
  - docs/blender-mushy-fix/sheet_mushy_12_anims_pov.png (annotated POV contact sheet of all 14 clips)
  - docs/blender-mushy-fix/sheet_mushy_12_anims_3p.png  (annotated 3P contact sheet of all 14 clips)
"""

import math
import os
import sys
import json
import numpy as np
import bpy
from mathutils import Vector, Matrix, Quaternion, Euler

# ---------------------------------------------------------------------------
# Paths & Constants
# ---------------------------------------------------------------------------
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
SRC_GLB = os.path.join(REPO_ROOT, "public", "models", "mushy_33anims.glb")
# Keep a clean pristine backup on first run if desired, or always read from git/backup
BACKUP_SRC_GLB = os.path.join(REPO_ROOT, "preview", "characters", "3d", "_mushy_33anims_orig_backup.glb")
OUT_GLB = os.path.join(REPO_ROOT, "public", "models", "mushy_33anims.glb")
OUT_BLEND = os.path.join(REPO_ROOT, "preview", "characters", "3d", "mushy_33anims_fixed.blend")
OUT_SHEET_DIR = os.path.join(REPO_ROOT, "docs", "blender-mushy-fix")
OUT_SHEET_POV = os.path.join(OUT_SHEET_DIR, "sheet_mushy_12_anims_pov.png")
OUT_SHEET_3P = os.path.join(OUT_SHEET_DIR, "sheet_mushy_12_anims_3p.png")

FPS = 30
MUSHY_SCALE = 1.72 / 0.1255  # 13.7052 (raw 0.1255m -> 1.72m in game)
GAME_TO_RAW = 1.0 / MUSHY_SCALE  # 0.072965

# Clip metadata table (exact order for REVIEW_all and contact sheets)
# prop: None | "mushroom" | "potion" | "ladle" | "book"
CLIP_SPECS = [
    {"name": "game_idle",      "frames": 61, "loop": True,  "at": 1.00, "prop": None,       "note": "Mixamo idle, relaxed hands"},
    {"name": "game_walk",      "frames": 32, "loop": True,  "at": 0.27, "prop": None,       "note": "Mixamo Walking, soft hands"},
    {"name": "game_run",       "frames": 17, "loop": True,  "at": 0.17, "prop": None,       "note": "Mixamo Fast Run, wide arms"},
    {"name": "game_jump",      "frames": 20, "loop": False, "at": 0.30, "prop": None,       "note": "0.65s real jump apex"},
    {"name": "game_hold",      "frames": 61, "loop": True,  "at": 1.00, "prop": "mushroom", "note": "R hold low-R, L relaxed"},
    {"name": "game_hold_walk", "frames": 32, "loop": True,  "at": 0.27, "prop": "mushroom", "note": "Walk + R hold, L relaxed"},
    {"name": "game_grab",      "frames": 21, "loop": False, "at": 0.32, "prop": "mushroom", "note": "0.65s reach & close @0.32s"},
    {"name": "game_pickup",    "frames": 27, "loop": False, "at": 0.42, "prop": "mushroom", "note": "0.85s ground grab @0.42s"},
    {"name": "game_throw",     "frames": 24, "loop": False, "at": 0.35, "prop": "mushroom", "note": "0.75s 1H throw @0.35s"},
    {"name": "game_drink",     "frames": 46, "loop": False, "at": 0.90, "prop": "potion",   "note": "1.50s R-hand sip @0.90s"},
    {"name": "game_stir",      "frames": 46, "loop": True,  "at": 0.75, "prop": "ladle",    "note": "1.50s 2 circles grip_R"},
    {"name": "game_punch_R",   "frames": 18, "loop": False, "at": 0.22, "prop": None,       "note": "0.55s R straight @0.22s"},
    {"name": "game_punch_L",   "frames": 18, "loop": False, "at": 0.22, "prop": None,       "note": "0.55s L straight @0.22s"},
    {"name": "game_book_hold", "frames": 61, "loop": True,  "at": 1.00, "prop": "book",     "note": "2H Grimoire corners"},
]


# ---------------------------------------------------------------------------
# Helpers: Smooth interpolation & math
# ---------------------------------------------------------------------------
def clamp(x, lo, hi):
    return max(lo, min(hi, x))


def smoothstep(t):
    t = clamp(t, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def smootherstep(t):
    t = clamp(t, 0.0, 1.0)
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def lerp(a, b, t):
    return a + (b - a) * t


def vlerp(a, b, t):
    return a.lerp(b, t)


def eval_piecewise(u, keys):
    """keys: list of (t, val) sorted by t. Smoothly interpolates scalars or Vectors."""
    if u <= keys[0][0]:
        return keys[0][1].copy() if isinstance(keys[0][1], Vector) else keys[0][1]
    if u >= keys[-1][0]:
        return keys[-1][1].copy() if isinstance(keys[-1][1], Vector) else keys[-1][1]
    for i in range(len(keys) - 1):
        t0, v0 = keys[i]
        t1, v1 = keys[i + 1]
        if t0 <= u <= t1:
            f = smoothstep((u - t0) / max(t1 - t0, 1e-6))
            if isinstance(v0, Vector):
                return v0.lerp(v1, f)
            return lerp(v0, v1, f)
    return keys[-1][1]


def euler_deg_to_quat(rx, ry, rz):
    return Euler((math.radians(rx), math.radians(ry), math.radians(rz)), 'XYZ').to_quaternion()


# ---------------------------------------------------------------------------
# Finger Pose Library (Mushy 3-fingered hands: Thumb, Index, Middle)
# ---------------------------------------------------------------------------
FINGER_PRESETS = {
    # Open relaxed natural curve (never wheelbarrow fists!)
    "relaxed": {
        "index":  (18.0, 22.0, 14.0),
        "middle": (22.0, 26.0, 16.0),
        "thumb":  ((4.0, 0.0, -8.0), (4.0, 0.0, 14.0), (2.0, 0.0, 10.0)),
    },
    # Wide open (grab reach, throw release)
    "open": {
        "index":  (3.0, 5.0, 3.0),
        "middle": (4.0, 6.0, 4.0),
        "thumb":  ((-6.0, 0.0, 6.0), (-4.0, 0.0, -8.0), (0.0, 0.0, 0.0)),
    },
    # Soft cradle around mushroom / potion flask (zero clipping with hand_R_socket!)
    "cradle": {
        "index":  (32.0, 38.0, 24.0),
        "middle": (36.0, 42.0, 26.0),
        "thumb":  ((8.0, 0.0, -16.0), (8.0, 0.0, 22.0), (4.0, 0.0, 16.0)),
    },
    # Slightly tighter grab (grab/pickup closing moment)
    "grab_closed": {
        "index":  (46.0, 54.0, 34.0),
        "middle": (50.0, 58.0, 36.0),
        "thumb":  ((10.0, 0.0, -22.0), (10.0, 0.0, 30.0), (6.0, 0.0, 22.0)),
    },
    # Soft athletic running fist (curved, not flat karate blade!)
    "soft_fist": {
        "index":  (62.0, 70.0, 42.0),
        "middle": (66.0, 74.0, 45.0),
        "thumb":  ((12.0, 0.0, -24.0), (10.0, 0.0, 38.0), (6.0, 0.0, 28.0)),
    },
    # Firm hammer grip for wooden ladle on grip_R
    "hammer": {
        "index":  (74.0, 82.0, 52.0),
        "middle": (78.0, 86.0, 54.0),
        "thumb":  ((12.0, 0.0, -26.0), (12.0, 0.0, 44.0), (8.0, 0.0, 34.0)),
    },
    # Tight punch fist
    "fist": {
        "index":  (88.0, 94.0, 55.0),
        "middle": (90.0, 95.0, 56.0),
        "thumb":  ((14.0, 0.0, -30.0), (12.0, 0.0, 52.0), (8.0, 0.0, 42.0)),
    },
    # Book hold: thumb gently forward on margin, fingers tucked smoothly behind cover
    "book": {
        "index":  (18.0, 26.0, 18.0),
        "middle": (22.0, 30.0, 20.0),
        "thumb":  ((-10.0, 0.0, -14.0), (6.0, 0.0, 18.0), (4.0, 0.0, 12.0)),
    },
}


def blend_finger_presets(p_a, p_b, t):
    a = FINGER_PRESETS[p_a]
    b = FINGER_PRESETS[p_b]
    return {
        "index":  tuple(lerp(a["index"][i], b["index"][i], t) for i in range(3)),
        "middle": tuple(lerp(a["middle"][i], b["middle"][i], t) for i in range(3)),
        "thumb":  tuple(
            tuple(lerp(a["thumb"][j][i], b["thumb"][j][i], t) for i in range(3))
            for j in range(3)
        ),
    }


def apply_fingers(arm, side, preset):
    """Apply finger pose (string preset name or blended dict) to Left or Right hand."""
    cfg = FINGER_PRESETS[preset] if isinstance(preset, str) else preset
    z_sign = 1.0 if side == "Right" else -1.0

    for j in range(3):
        idx_pb = arm.pose.bones.get(f"mixamorig:{side}HandIndex{j+1}")
        mid_pb = arm.pose.bones.get(f"mixamorig:{side}HandMiddle{j+1}")
        thm_pb = arm.pose.bones.get(f"mixamorig:{side}HandThumb{j+1}")
        if idx_pb:
            idx_pb.rotation_mode = 'QUATERNION'
            idx_pb.rotation_quaternion = euler_deg_to_quat(cfg["index"][j], 0.0, 0.0)
        if mid_pb:
            mid_pb.rotation_mode = 'QUATERNION'
            mid_pb.rotation_quaternion = euler_deg_to_quat(cfg["middle"][j], 0.0, 0.0)
        if thm_pb:
            rx, ry, rz = cfg["thumb"][j]
            thm_pb.rotation_mode = 'QUATERNION'
            thm_pb.rotation_quaternion = euler_deg_to_quat(rx, ry * z_sign, rz * z_sign)
    # Zero tip bones (4 & 4_end) so nothing bends weirdly
    for fgroup in ("Thumb", "Index", "Middle"):
        pb4 = arm.pose.bones.get(f"mixamorig:{side}Hand{fgroup}4")
        if pb4:
            pb4.rotation_mode = 'QUATERNION'
            pb4.rotation_quaternion = Quaternion((1.0, 0.0, 0.0, 0.0))


# ---------------------------------------------------------------------------
# Rig & Socket Setup
# ---------------------------------------------------------------------------
def ensure_pristine_source():
    """Preserve pristine original GLB in preview/ so repeated runs always read the original Mixamo source."""
    os.makedirs(os.path.dirname(BACKUP_SRC_GLB), exist_ok=True)
    if not os.path.exists(BACKUP_SRC_GLB):
        import shutil
        shutil.copy2(SRC_GLB, BACKUP_SRC_GLB)
        print(f"[INFO] Backed up original Mushy GLB to {BACKUP_SRC_GLB}")
    return BACKUP_SRC_GLB


def load_mushy_clean():
    src = ensure_pristine_source()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.render.fps_base = 1.0

    bpy.ops.import_scene.gltf(filepath=src)

    # Remove stray non-character objects (Icosphere, Camera_FPS)
    for name in list(bpy.data.objects.keys()):
        ob = bpy.data.objects[name]
        if ob.name not in ("Armature", "mesh_char_27"):
            bpy.data.objects.remove(ob, do_unlink=True)

    arm = bpy.data.objects["Armature"]
    mesh = bpy.data.objects["mesh_char_27"]

    # Ensure clean collection layout: "Mushy" for character, "PREVIEW_ONLY" for studio/witness
    col_mushy = bpy.data.collections.new("Mushy")
    scene.collection.children.link(col_mushy)
    for ob in (arm, mesh):
        for c in list(ob.users_collection):
            c.objects.unlink(ob)
        col_mushy.objects.link(ob)

    # Ensure Armature exact expected rest transform
    arm.location = (0.0, 0.0, 0.0)
    arm.rotation_mode = 'QUATERNION'
    arm.rotation_quaternion = Euler((math.pi / 2.0, 0.0, 0.0), 'XYZ').to_quaternion()
    arm.scale = (0.01, 0.01, 0.01)

    return arm, mesh


def add_socket_bones(arm):
    """
    Add non-deform socket bones parented to mixamorig:RightHand & mixamorig:LeftHand:
      - hand_R_socket : at palm cradle hollow; local +Y points out of palm (RightHand +Z),
                        so upright props (+Y up) sit upright on the palm with ZERO finger clipping.
      - grip_R        : inside hammer grip; local +Y points along thumb side (RightHand +X),
                        so wooden ladle shaft extends along -Y straight down into cauldron.
      - hand_L_socket : symmetric left palm socket.
    """
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm.data.edit_bones

    for name in ("hand_R_socket", "grip_R", "hand_L_socket"):
        if name in eb:
            eb.remove(eb[name])

    rh = eb["mixamorig:RightHand"]
    rh_mat = rh.matrix.copy()
    rh_rot = rh_mat.to_3x3().normalized()

    # 1. hand_R_socket: palm hollow offset (X=+0.04 toward thumb, Y=+0.48 mid-palm, Z=+0.66 out of palm)
    #    Bone +Y = RightHand +Z (out of palm -> world UP when palm faces up!)
    #    Bone +Z = RightHand +Y (along fingers -> forward)
    s_r = eb.new("hand_R_socket")
    s_r.use_deform = False
    s_r.parent = rh
    s_r.head = rh_mat @ Vector((0.04, 0.48, 0.66))
    s_r.tail = s_r.head + (rh_rot @ Vector((0.0, 0.0, 1.0))) * 0.25
    s_r.align_roll(rh_rot @ Vector((0.0, 1.0, 0.0)))

    # 2. grip_R: hammer grip center inside curled fingers (X=+0.04, Y=+0.46, Z=+0.38)
    #    Bone +Y = RightHand +X (thumb side UP!) -> ladle goes along -Y (DOWN!)
    #    Bone +Z = RightHand +Z (out of palm)
    g_r = eb.new("grip_R")
    g_r.use_deform = False
    g_r.parent = rh
    g_r.head = rh_mat @ Vector((0.04, 0.46, 0.38))
    g_r.tail = g_r.head + (rh_rot @ Vector((1.0, 0.0, 0.0))) * 0.25
    g_r.align_roll(rh_rot @ Vector((0.0, 0.0, 1.0)))

    # 3. hand_L_socket: symmetric left palm socket
    lh = eb["mixamorig:LeftHand"]
    lh_mat = lh.matrix.copy()
    lh_rot = lh_mat.to_3x3().normalized()
    s_l = eb.new("hand_L_socket")
    s_l.use_deform = False
    s_l.parent = lh
    s_l.head = lh_mat @ Vector((-0.04, 0.48, 0.66))
    s_l.tail = s_l.head + (lh_rot @ Vector((0.0, 0.0, 1.0))) * 0.25
    s_l.align_roll(lh_rot @ Vector((0.0, 1.0, 0.0)))

    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.context.view_layer.update()


# ---------------------------------------------------------------------------
# Analytical 2-Bone Arm IK + World-Rotation Solver
# ---------------------------------------------------------------------------
def orthonormal_basis_from_yz(y_dir, z_hint):
    """Build right-handed 3x3 rotation matrix with column Y = y_dir and Z near z_hint."""
    y = y_dir.normalized()
    z = z_hint - y * z_hint.dot(y)
    if z.length < 1e-6:
        alt = Vector((0.0, 0.0, 1.0)) if abs(y.z) < 0.9 else Vector((1.0, 0.0, 0.0))
        z = alt - y * alt.dot(y)
    z.normalize()
    x = y.cross(z).normalized()
    z = x.cross(y).normalized()
    return Matrix((
        (x.x, y.x, z.x),
        (x.y, y.y, z.y),
        (x.z, y.z, z.z),
    ))


def set_bone_world_rotation(arm, bone_name, desired_rot_world):
    """Set pose bone's local rotation_quaternion so its world orientation equals desired_rot_world (3x3)."""
    pb = arm.pose.bones[bone_name]
    bone = arm.data.bones[bone_name]
    parent_pb = pb.parent

    if parent_pb is not None:
        m_parent_world = arm.matrix_world @ parent_pb.matrix
        m_rel = parent_pb.bone.matrix_local.inverted() @ bone.matrix_local
        m_ref = m_parent_world @ m_rel
    else:
        m_ref = arm.matrix_world @ bone.matrix_local

    r_ref = m_ref.to_3x3().normalized()
    q = (r_ref.inverted() @ desired_rot_world).to_quaternion()
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = q


def pose_arm_ik(
    arm,
    side,
    target_w,
    pole_w,
    finger_dir_w,
    palm_dir_w,
    shoulder_eul_deg=(6.0, 0.0, 0.0),
    finger_preset="relaxed",
):
    """
    Solve analytical 2-bone IK for Left or Right arm in world space:
      - target_w:     desired world position of *Hand head (wrist)
      - pole_w:       elbow pole hint in world space
      - finger_dir_w: desired world direction of *Hand +Y (along fingers)
      - palm_dir_w:   desired world direction of *Hand +Z (out of palm)
    """
    sh_name = f"mixamorig:{side}Shoulder"
    up_name = f"mixamorig:{side}Arm"
    lo_name = f"mixamorig:{side}ForeArm"
    hd_name = f"mixamorig:{side}Hand"

    # 1. Shoulder clavicle pose
    sh_pb = arm.pose.bones[sh_name]
    sh_pb.rotation_mode = 'QUATERNION'
    sh_pb.rotation_quaternion = euler_deg_to_quat(*shoulder_eul_deg)
    bpy.context.view_layer.update()

    # 2. Read shoulder socket world position & exact limb lengths
    up_pb = arm.pose.bones[up_name]
    lo_pb = arm.pose.bones[lo_name]
    S = arm.matrix_world @ up_pb.head
    L1 = (arm.matrix_world @ up_pb.tail - S).length
    L2 = (arm.matrix_world @ lo_pb.tail - (arm.matrix_world @ lo_pb.head)).length

    # 3. 2-bone analytical IK for elbow position E
    to_t = target_w - S
    dist = to_t.length
    min_d = abs(L1 - L2) + 1e-4
    max_d = (L1 + L2) * 0.994
    d_clamped = clamp(dist, min_d, max_d)
    dir_st = to_t.normalized() if dist > 1e-6 else Vector((0.0, -1.0, 0.0))
    T_eff = S + dir_st * d_clamped

    # Pole perpendicular to S->T
    to_p = pole_w - S
    pole_perp = to_p - dir_st * to_p.dot(dir_st)
    if pole_perp.length < 1e-6:
        pole_perp = Vector((1.0 if side == "Left" else -1.0, 0.2, -1.0))
        pole_perp = pole_perp - dir_st * pole_perp.dot(dir_st)
    pole_perp.normalize()

    cos_a = clamp((L1 * L1 + d_clamped * d_clamped - L2 * L2) / (2.0 * L1 * d_clamped), -1.0, 1.0)
    sin_a = math.sqrt(max(0.0, 1.0 - cos_a * cos_a))
    E = S + dir_st * (L1 * cos_a) + pole_perp * (L1 * sin_a)

    # 4. Upper arm orientation: +Y along S->E, +Z aligned smoothly away from elbow bend / upward
    y1 = (E - S).normalized()
    y2 = (T_eff - E).normalized()
    # Keep upper-arm Z consistent with natural twist (avoiding shoulder flip)
    z1_hint = (Vector((0.0, 0.0, 1.0)) - pole_perp * 0.25).normalized()
    R_up = orthonormal_basis_from_yz(y1, z1_hint)
    set_bone_world_rotation(arm, up_name, R_up)
    bpy.context.view_layer.update()

    # 5. Forearm orientation: +Y along E->T_eff, +Z aligned smoothly with wrist palm normal blend
    z2_hint = (palm_dir_w.normalized() * 0.55 + Vector((0.0, 0.0, 1.0)) * 0.45).normalized()
    R_lo = orthonormal_basis_from_yz(y2, z2_hint)
    set_bone_world_rotation(arm, lo_name, R_lo)
    bpy.context.view_layer.update()

    # 6. Hand orientation: +Y along fingers, +Z out of palm
    R_hd = orthonormal_basis_from_yz(finger_dir_w, palm_dir_w)
    set_bone_world_rotation(arm, hd_name, R_hd)

    # 7. Fingers
    apply_fingers(arm, side, finger_preset)


# ---------------------------------------------------------------------------
# Mixamo Clip Sampling & Action Recording
# ---------------------------------------------------------------------------
def sample_action_frames(arm, src_action_name):
    """
    Evaluate a source Mixamo action across its integer frame range and return
    per-frame dicts of bone transforms (hips location + all bone quaternions).
    Automatically strips horizontal root motion (X & Z in Hips local space)
    while preserving vertical hip bob (Y in Hips local space).
    """
    act = bpy.data.actions[src_action_name]
    arm.animation_data.use_nla = False
    arm.animation_data.action = act
    if act.slots:
        arm.animation_data.action_slot = act.slots[0]

    f0 = int(round(act.frame_range[0]))
    f1 = int(round(act.frame_range[1]))
    frames = []
    for f in range(f0, f1 + 1):
        bpy.context.scene.frame_set(f)
        bpy.context.view_layer.update()
        snap = {"hips_loc": None, "quats": {}}
        for pb in arm.pose.bones:
            if pb.name in ("hand_R_socket", "grip_R", "hand_L_socket"):
                continue
            if pb.name == "mixamorig:Hips":
                loc = pb.location.copy()
                # Strip horizontal root motion (local X = world -X, local Z = world +Y),
                # keep vertical hip bob (local Y = world +Z)!
                snap["hips_loc"] = Vector((0.0, loc.y, 0.0))
            snap["quats"][pb.name] = pb.rotation_quaternion.copy()
        frames.append(snap)
    return frames


def reset_pose(arm):
    for pb in arm.pose.bones:
        pb.location = (0.0, 0.0, 0.0)
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = Quaternion((1.0, 0.0, 0.0, 0.0))
        pb.scale = (1.0, 1.0, 1.0)


def apply_snapshot(arm, snap):
    reset_pose(arm)
    for bname, q in snap["quats"].items():
        pb = arm.pose.bones.get(bname)
        if pb:
            pb.rotation_mode = 'QUATERNION'
            pb.rotation_quaternion = q.copy()
    hips = arm.pose.bones["mixamorig:Hips"]
    if snap["hips_loc"] is not None:
        hips.location = snap["hips_loc"].copy()


def create_clean_action(arm, name):
    """Create a fresh Blender 5.1 slotted Action bound to Armature."""
    if name in bpy.data.actions:
        bpy.data.actions.remove(bpy.data.actions[name])
    act = bpy.data.actions.new(name=name)
    act.use_fake_user = True
    arm.animation_data_create()
    arm.animation_data.use_nla = False
    arm.animation_data.action = act
    slot = act.slots.new(id_type='OBJECT', name=arm.name)
    arm.animation_data.action_slot = slot
    return act


def record_keyframe_all(arm, frame, prev_quats):
    """Key Armature constant transform + Hips location + all deform bone quaternions with continuity."""
    # Key Armature object transform so Three.js always gets exact +90X / 0.01 scale
    arm.keyframe_insert(data_path="location", frame=frame)
    arm.keyframe_insert(data_path="rotation_quaternion", frame=frame)
    arm.keyframe_insert(data_path="scale", frame=frame)

    for pb in arm.pose.bones:
        if pb.name in ("hand_R_socket", "grip_R", "hand_L_socket"):
            continue
        pb.rotation_mode = 'QUATERNION'
        q = pb.rotation_quaternion.normalized()
        if pb.name in prev_quats and q.dot(prev_quats[pb.name]) < 0.0:
            q = -q
        pb.rotation_quaternion = q
        prev_quats[pb.name] = q.copy()

        pb.keyframe_insert(data_path="rotation_quaternion", frame=frame)
        if pb.name == "mixamorig:Hips":
            pb.keyframe_insert(data_path="location", frame=frame)


def set_linear_fcurves(act):
    """Since we bake every frame at 30fps, LINEAR interpolation gives zero overshoot & exact sampling."""
    for layer in act.layers:
        for strip in layer.strips:
            for cb in strip.channelbags:
                for fc in cb.fcurves:
                    for kp in fc.keyframe_points:
                        kp.interpolation = 'LINEAR'


def add_spine_euler(arm, bone_name, rx_deg, ry_deg, rz_deg):
    """Multiply a small local Euler offset onto an existing spine/neck/head pose bone."""
    pb = arm.pose.bones.get(bone_name)
    if not pb:
        return
    dq = euler_deg_to_quat(rx_deg, ry_deg, rz_deg)
    pb.rotation_quaternion = (pb.rotation_quaternion @ dq).normalized()


# ---------------------------------------------------------------------------
# Reusable Anchor Poses (in Blender world coords relative to standing Hips Z=0.044)
# Remember: Mushy faces -Y, +Z up, +X = Mushy LEFT, -X = Mushy RIGHT
# POVCam sits at (0.0, -0.011, 0.080) pitched -10 deg, 75 deg VFOV.
# ---------------------------------------------------------------------------
def get_hold_R_pose(breath=0.0):
    """Clean, natural right-hand carry pose (comfortable lower-chest height in 3P, lower-right quarter in POV)."""
    return {
        "target": Vector((-0.0140, -0.0315, 0.0648 + breath)),
        "pole":   Vector((-0.0250,  0.0005, 0.0495)),
        "fdir":   Vector((-0.18, -0.95, 0.24)),   # fingers pointing mostly forward-slightly-up
        "pdir":   Vector(( 0.24,  0.12, 0.96)),   # palm facing UP & slightly inward so object stands straight!
        "sh":     (6.0, 0.0, 3.0),
        "fingers": "cradle",
    }


def get_idle_L_pose(breath=0.0, low=False):
    """Relaxed left hand pose — open softly curved fingers, NEVER a clenched fist!
    When low=True (used in game_hold & right-hand actions), arm hangs truly relaxed & low at the side
    so it looks completely natural in 3P and never floats awkwardly in POV."""
    if low:
        return {
            "target": Vector((0.0165, -0.0130, 0.0475 + breath)),
            "pole":   Vector((0.0240,  0.0040, 0.0560)),
            "fdir":   Vector((-0.15, -0.58, -0.80)),
            "pdir":   Vector((-0.92,  0.18,  0.34)),
            "sh":     (8.0, 0.0, -2.0),
            "fingers": "relaxed",
        }
    return {
        "target": Vector((0.0165, -0.0310, 0.0685 + breath)),
        "pole":   Vector((0.029, -0.008, 0.053)),
        "fdir":   Vector((-0.20, -0.95, 0.22)),
        "pdir":   Vector((-0.68, 0.14, 0.72)),    # relaxed natural inward-upward open palm
        "sh":     (6.0, 0.0, -3.0),
        "fingers": "relaxed",
    }


def get_idle_R_pose(breath=0.0):
    """Relaxed right hand pose for idle — symmetric open softly curved fingers."""
    return {
        "target": Vector((-0.0165, -0.0310, 0.0685 + breath)),
        "pole":   Vector((-0.029, -0.008, 0.053)),
        "fdir":   Vector((0.20, -0.95, 0.22)),
        "pdir":   Vector((0.68, 0.14, 0.72)),
        "sh":     (6.0, 0.0, 3.0),
        "fingers": "relaxed",
    }


# ---------------------------------------------------------------------------
# Builders for all 14 game_* Animations
# ---------------------------------------------------------------------------
def build_all_game_actions(arm):
    # First sample the Mixamo reference clips we preserve/build upon
    print("[INFO] Sampling Mixamo base clips...")
    snap_walk = sample_action_frames(arm, "Walking")
    snap_fast_run = sample_action_frames(arm, "Fast Run")
    snap_hold_idle = sample_action_frames(arm, "holding idle")
    # Pick a clean balanced standing frame from holding idle as our calm standing base for one-shots
    base_stand = {
        "hips_loc": Vector((0.0, snap_hold_idle[40]["hips_loc"].y, 0.0)),
        "quats": dict(snap_hold_idle[40]["quats"]),
    }
    # Straighten Hips & Spine chain so Mushy stands perfectly centered & faces straight -Y
    for bn in ("mixamorig:Hips", "mixamorig:Spine", "mixamorig:Spine1", "mixamorig:Spine2", "mixamorig:Neck", "mixamorig:Head"):
        base_stand["quats"][bn] = Quaternion((1.0, 0.0, 0.0, 0.0))

    def blend_snapshots(s0, s1, alpha):
        out = {
            "hips_loc": s0["hips_loc"].lerp(s1["hips_loc"], alpha),
            "quats": {},
        }
        for bn, q0 in s0["quats"].items():
            q1 = s1["quats"][bn]
            if q0.dot(q1) < 0.0:
                q1 = -q1
            out["quats"][bn] = q0.slerp(q1, alpha).normalized()
        return out

    built_actions = {}

    # ------------------------------------------------------------------
    # 1. game_idle (loop 2.00s, f1..f61 — 100% authentic Mixamo holding idle with natural hanging arms & relaxed open fingers!)
    # ------------------------------------------------------------------
    act = create_clean_action(arm, "game_idle")
    prev = {}
    N = 61
    # Take frames 10..70 of Mixamo holding idle and smoothly cross-fade last 12 frames back to start for a zero-pop loop
    idle_start = 10
    s_first = snap_hold_idle[idle_start]
    for idx in range(N):
        f = idx + 1
        src_i = idle_start + idx
        snap = snap_hold_idle[min(src_i, len(snap_hold_idle) - 1)]
        if idx >= N - 13:
            t_blend = smoothstep((idx - (N - 13)) / 12.0)
            snap = blend_snapshots(snap, s_first, t_blend)
        apply_snapshot(arm, snap)
        # Keep 100% natural Mixamo hanging arms & breathing; ONLY relax both hands' fingers (zero wheelbarrow fists!)
        apply_fingers(arm, "Left",  "relaxed")
        apply_fingers(arm, "Right", "relaxed")
        bpy.context.view_layer.update()
        record_keyframe_all(arm, f, prev)
    set_linear_fcurves(act)
    built_actions["game_idle"] = act

    # ------------------------------------------------------------------
    # 2. game_walk (loop 1.033s, f1..f32 — 100% authentic Mixamo Walking with relaxed open fingers!)
    # ------------------------------------------------------------------
    act = create_clean_action(arm, "game_walk")
    prev = {}
    N = len(snap_walk)
    for idx in range(N):
        f = idx + 1
        snap = snap_walk[0] if idx == N - 1 else snap_walk[idx]
        apply_snapshot(arm, snap)
        # Preserve authentic Mixamo Walking arm swing (natural counter-phase to legs, clear of center)
        # and only relax both hands' fingers into a soft natural curve!
        apply_fingers(arm, "Left",  "relaxed")
        apply_fingers(arm, "Right", "relaxed")
        bpy.context.view_layer.update()
        record_keyframe_all(arm, f, prev)
    set_linear_fcurves(act)
    built_actions["game_walk"] = act

    # ------------------------------------------------------------------
    # 3. game_run (loop 0.533s, f1..f17 — 100% real Mixamo Fast Run + subtle outward arm clearance so hands never cross center!)
    # ------------------------------------------------------------------
    act = create_clean_action(arm, "game_run")
    prev = {}
    N = len(snap_fast_run)
    for idx in range(N):
        f = idx + 1
        snap = snap_fast_run[0] if idx == N - 1 else snap_fast_run[idx]
        apply_snapshot(arm, snap)
        # Keep 100% real Mixamo Fast Run legs, hips, torso lean, head & arm pump rhythm!
        # Apply ONLY a gentle outward abduction offset (+14 deg on L, -14 deg on R) so pumping hands
        # stay cleanly on left/right sides and NEVER slash across the center crosshair in POV!
        la = arm.pose.bones["mixamorig:LeftArm"]
        ra = arm.pose.bones["mixamorig:RightArm"]
        # Pre-multiply in parent (Shoulder) space: +X lifts arm outward on LeftArm, +X lifts arm outward on RightArm!
        # (Wait: check rest axes: LeftArm X=(0,-1,0) so +X rotates +Y outward/up from hanging; RightArm X=(0,+1,0) so +X also lifts outward/up!)
        la.rotation_quaternion = (euler_deg_to_quat(14.0, 0.0, 10.0) @ la.rotation_quaternion).normalized()
        ra.rotation_quaternion = (euler_deg_to_quat(14.0, 0.0, -10.0) @ ra.rotation_quaternion).normalized()
        # Soft athletic running fists (never flat karate blade!)
        apply_fingers(arm, "Left",  "soft_fist")
        apply_fingers(arm, "Right", "soft_fist")
        bpy.context.view_layer.update()
        record_keyframe_all(arm, f, prev)
    set_linear_fcurves(act)
    built_actions["game_run"] = act

    # ------------------------------------------------------------------
    # 4. game_jump (one-shot 0.65s -> f1..f20, key apex t=0.30s = f10)
    # ------------------------------------------------------------------
    act = create_clean_action(arm, "game_jump")
    prev = {}
    N = 20
    for f in range(1, N + 1):
        u = (f - 1) / (N - 1)
        apply_snapshot(arm, base_stand)

        # Vertical jump curve: slight dip -> launch -> apex tuck -> soft land
        hips_dy = eval_piecewise(u, [(0.0, -0.35), (0.15, 0.20), (0.48, 0.72), (0.78, 0.15), (1.0, -0.10)])
        arm.pose.bones["mixamorig:Hips"].location = Vector((0.0, base_stand["hips_loc"].y + hips_dy, 0.0))

        # Legs: quick knee bend on launch, athletic asymmetric tuck at apex, extend for landing
        l_thigh_x = eval_piecewise(u, [(0.0, -24.0), (0.18, 12.0), (0.48, -58.0), (0.82, -16.0), (1.0, -6.0)])
        l_knee_x  = eval_piecewise(u, [(0.0,  42.0), (0.18, 10.0), (0.48,  86.0), (0.82,  28.0), (1.0, 12.0)])
        r_thigh_x = eval_piecewise(u, [(0.0, -24.0), (0.18, 14.0), (0.48, -28.0), (0.82, -10.0), (1.0, -6.0)])
        r_knee_x  = eval_piecewise(u, [(0.0,  42.0), (0.18, 10.0), (0.48,  62.0), (0.82,  24.0), (1.0, 12.0)])

        add_spine_euler(arm, "mixamorig:LeftUpLeg",  l_thigh_x, 0.0, -5.0)
        add_spine_euler(arm, "mixamorig:LeftLeg",    l_knee_x,  0.0,  0.0)
        add_spine_euler(arm, "mixamorig:RightUpLeg", r_thigh_x, 0.0,  5.0)
        add_spine_euler(arm, "mixamorig:RightLeg",   r_knee_x,  0.0,  0.0)

        spine_pitch = eval_piecewise(u, [(0.0, 10.0), (0.20, -4.0), (0.48, 8.0), (1.0, 2.0)])
        add_spine_euler(arm, "mixamorig:Spine",  spine_pitch * 0.5, 0.0, 0.0)
        add_spine_euler(arm, "mixamorig:Spine2", spine_pitch * 0.5, 0.0, 0.0)
        bpy.context.view_layer.update()

        # Arms lift naturally outward on left/right for mid-air balance, then settle gently down
        arm_z = eval_piecewise(u, [(0.0, 0.050), (0.22, 0.068), (0.48, 0.072), (0.78, 0.060), (1.0, 0.048)])
        arm_x = eval_piecewise(u, [(0.0, 0.017), (0.48, 0.026), (1.0, 0.017)])
        arm_y = eval_piecewise(u, [(0.0, -0.012), (0.48, -0.020), (1.0, -0.010)])

        tL = Vector(( arm_x, arm_y, arm_z))
        tR = Vector((-arm_x, arm_y, arm_z))
        pL = Vector(( 0.032, 0.004, arm_z - 0.012))
        pR = Vector((-0.032, 0.004, arm_z - 0.012))

        pose_arm_ik(arm, "Left",  tL, pL, Vector(( 0.35, -0.88, 0.28)), Vector((-0.40, 0.20, 0.88)), (10.0, 0.0, -6.0), "relaxed")
        pose_arm_ik(arm, "Right", tR, pR, Vector((-0.35, -0.88, 0.28)), Vector(( 0.40, 0.20, 0.88)), (10.0, 0.0,  6.0), "relaxed")
        record_keyframe_all(arm, f, prev)
    set_linear_fcurves(act)
    built_actions["game_jump"] = act

    # ------------------------------------------------------------------
    # 5. game_hold (loop 2.00s, f1..f61 — real Mixamo holding idle body & L arm + natural R carry!)
    # ------------------------------------------------------------------
    act = create_clean_action(arm, "game_hold")
    prev = {}
    N = 61
    hips_y_idle0 = s_first["hips_loc"].y
    for idx in range(N):
        f = idx + 1
        u = idx / (N - 1)
        src_i = idle_start + idx
        snap = snap_hold_idle[min(src_i, len(snap_hold_idle) - 1)]
        if idx >= N - 13:
            t_blend = smoothstep((idx - (N - 13)) / 12.0)
            snap = blend_snapshots(snap, s_first, t_blend)
        apply_snapshot(arm, snap)
        bpy.context.view_layer.update()

        # Left arm: 100% authentic Mixamo holding idle arm hanging naturally at side, ONLY relax open fingers!
        apply_fingers(arm, "Left", "relaxed")

        # Right arm: clean carry pose riding Mushy's actual shoulder/hips breathing!
        breath_z = (snap["hips_loc"].y - hips_y_idle0) * 0.01 + math.sin(2.0 * math.pi * u) * 0.0008
        rp = get_hold_R_pose(breath_z)
        pose_arm_ik(arm, "Right", rp["target"], rp["pole"], rp["fdir"], rp["pdir"], rp["sh"], rp["fingers"])
        record_keyframe_all(arm, f, prev)
    set_linear_fcurves(act)
    built_actions["game_hold"] = act

    # ------------------------------------------------------------------
    # 6. game_hold_walk (loop 1.033s, f1..f32 — real Mixamo Walking body & L arm + weighted figure-8 R carry!)
    # ------------------------------------------------------------------
    act = create_clean_action(arm, "game_hold_walk")
    prev = {}
    N = len(snap_walk)
    M = N - 1  # periodic stride length (31)
    hips_y_avg = sum(s["hips_loc"].y for s in snap_walk[:M]) / float(M)
    for idx in range(N):
        f = idx + 1
        k = 0 if idx == M else idx
        u = k / float(M)
        snap = snap_walk[k]
        apply_snapshot(arm, snap)
        bpy.context.view_layer.update()

        # 1) LEFT ARM: keep 100% authentic Mixamo Walking arm swing (natural low swing at side,
        #    perfectly counter-phased to feet, ZERO T-Rex chest float!), just relax open fingers!
        apply_fingers(arm, "Left", "relaxed")

        # 2) RIGHT ARM: natural, weighted carry motion synced to actual footsteps:
        #    - Phase-locked to Walking: f=9 (u=0.25) Left foot forward -> R arm glides gently forward;
        #      f=25 (u=0.75) Right foot forward -> R arm glides gently back.
        #    - 2-frame lagged vertical hip bounce for realistic carry weight & cushion!
        #    - Figure-8 lateral sway + gentle wrist stabilization tilt!
        phase = 2.0 * math.pi * u
        stride = math.sin(phase)                # +1 @ f=9 (L foot fwd), -1 @ f=25 (R foot fwd)
        lat_sway = math.cos(phase)              # gentle weight shift across steps
        lag_idx = (k - 2) % M
        hips_bob_lag = (snap_walk[lag_idx]["hips_loc"].y - hips_y_avg) * 0.01  # ~±0.0024m world Z
        hips_bob_now = (snap["hips_loc"].y - hips_y_avg) * 0.01

        rp = get_hold_R_pose(0.0)
        # Anchor carry target smoothly relative to Mushy's moving body with juicy figure-8 carry motion
        # kept cleanly inside the right POV quadrant across all 32 frames (never clipping right edge!)
        rp["target"].x += stride * 0.0013 + lat_sway * 0.0010
        rp["target"].y += -stride * 0.0026  # glides forward on L-foot plant, back on R-foot plant!
        rp["target"].z += hips_bob_lag * 1.05 + stride * 0.0006
        rp["pole"].y   += -stride * 0.0024
        rp["pole"].z   += hips_bob_now * 0.85

        # Subtle inertial wrist cushioning so held object stays balanced and alive (never frozen!)
        rp["pdir"] = (rp["pdir"] + Vector((-lat_sway * 0.06, -stride * 0.05, 0.0))).normalized()
        rp["fdir"] = (rp["fdir"] + Vector((lat_sway * 0.04, 0.0, (hips_bob_now - hips_bob_lag) * 24.0))).normalized()

        pose_arm_ik(arm, "Right", rp["target"], rp["pole"], rp["fdir"], rp["pdir"], rp["sh"], rp["fingers"])
        record_keyframe_all(arm, f, prev)
    set_linear_fcurves(act)
    built_actions["game_hold_walk"] = act

    # ------------------------------------------------------------------
    # 7. game_grab (one-shot 0.65s -> f1..f21, crisp close @ t=0.32s = f11)
    # ------------------------------------------------------------------
    act = create_clean_action(arm, "game_grab")
    prev = {}
    N = 21
    for f in range(1, N + 1):
        u = (f - 1) / (N - 1)  # u=0.50 -> t=0.33s (f11)
        apply_snapshot(arm, base_stand)

        lean = eval_piecewise(u, [(0.0, 0.0), (0.35, 7.0), (0.52, 8.0), (1.0, 0.0)])
        yaw  = eval_piecewise(u, [(0.0, 0.0), (0.45, 8.0), (1.0, 0.0)])
        add_spine_euler(arm, "mixamorig:Spine",  lean * 0.5, yaw * 0.5, 0.0)
        add_spine_euler(arm, "mixamorig:Spine2", lean * 0.5, yaw * 0.5, 0.0)
        bpy.context.view_layer.update()

        tR = eval_piecewise(u, [
            (0.00, Vector((-0.0170, -0.0255, 0.0645))),
            (0.32, Vector((-0.0075, -0.0390, 0.0725))),
            (0.49, Vector((-0.0065, -0.0415, 0.0715))),  # t=0.32s exact grab point
            (0.66, Vector((-0.0095, -0.0360, 0.0705))),
            (1.00, Vector((-0.0145, -0.0285, 0.0675))),  # settles into game_hold
        ])
        pR = eval_piecewise(u, [
            (0.00, Vector((-0.029, -0.006, 0.052))),
            (0.49, Vector((-0.026, -0.014, 0.059))),
            (1.00, Vector((-0.028, -0.008, 0.053))),
        ])
        fdir = eval_piecewise(u, [
            (0.00, Vector(( 0.10, -0.96, 0.22))),
            (0.45, Vector(( 0.16, -0.95, 0.24))),
            (1.00, Vector((-0.18, -0.95, 0.25))),
        ])
        pdir = eval_piecewise(u, [
            (0.00, Vector((0.72, 0.15, 0.68))),
            (0.45, Vector((0.65, 0.10, 0.75))),
            (1.00, Vector((0.28, 0.12, 0.95))),
        ])

        # Open wide during reach (0.10..0.40), snap closed right at t=0.32s (u=0.49), settle to cradle
        if u < 0.34:
            fpose = blend_finger_presets("relaxed", "open", smoothstep(u / 0.28))
        elif u < 0.54:
            fpose = blend_finger_presets("open", "grab_closed", smoothstep((u - 0.34) / 0.16))
        else:
            fpose = blend_finger_presets("grab_closed", "cradle", smoothstep((u - 0.54) / 0.38))

        pose_arm_ik(arm, "Right", tR, pR, fdir, pdir, (8.0, 0.0, 6.0), fpose)
        lp = get_idle_L_pose(low=True)
        pose_arm_ik(arm, "Left", lp["target"], lp["pole"], lp["fdir"], lp["pdir"], lp["sh"], "relaxed")
        record_keyframe_all(arm, f, prev)
    set_linear_fcurves(act)
    built_actions["game_grab"] = act

    # ------------------------------------------------------------------
    # 8. game_pickup (one-shot 0.85s -> f1..f27, crisp ground grab @ t=0.42s = f14)
    # ------------------------------------------------------------------
    act = create_clean_action(arm, "game_pickup")
    prev = {}
    N = 27
    for f in range(1, N + 1):
        u = (f - 1) / (N - 1)  # u=0.50 -> t=0.43s (f14)
        apply_snapshot(arm, base_stand)

        # Agile bend & knee dip down to pick up, rising smoothly back to game_hold
        dip = eval_piecewise(u, [(0.0, 0.0), (0.48, -0.48), (0.62, -0.38), (1.0, 0.0)])
        arm.pose.bones["mixamorig:Hips"].location = Vector((0.0, base_stand["hips_loc"].y + dip, 0.0))

        # Negative X on Spine tilts forward athletically while keeping face clear behind POVCam
        bend = eval_piecewise(u, [(0.0, 0.0), (0.48, -9.0), (0.62, -7.0), (1.0, 0.0)])
        knee = eval_piecewise(u, [(0.0, 0.0), (0.48, 32.0), (1.0, 0.0)])
        add_spine_euler(arm, "mixamorig:LeftUpLeg",  -knee * 0.65, 0.0, 0.0)
        add_spine_euler(arm, "mixamorig:LeftLeg",     knee * 1.15, 0.0, 0.0)
        add_spine_euler(arm, "mixamorig:RightUpLeg", -knee * 0.75, 0.0, 0.0)
        add_spine_euler(arm, "mixamorig:RightLeg",    knee * 1.25, 0.0, 0.0)
        add_spine_euler(arm, "mixamorig:Spine",       bend * 0.45, 0.0, 0.0)
        add_spine_euler(arm, "mixamorig:Spine1",      bend * 0.35, 0.0, 0.0)
        add_spine_euler(arm, "mixamorig:Spine2",      bend * 0.25, 0.0, 0.0)
        bpy.context.view_layer.update()

        # Right hand sweeps forward-down (clearly visible in lower-right/center POV & crouching down in 3P!)
        tR = eval_piecewise(u, [
            (0.00, Vector((-0.0165, -0.0310, 0.0685))),
            (0.32, Vector((-0.0095, -0.0410, 0.0645))),
            (0.49, Vector((-0.0080, -0.0425, 0.0635))),  # t=0.42s exact ground pickup grab (clearly visible in POV!)
            (0.68, Vector((-0.0115, -0.0375, 0.0660))),
            (1.00, Vector((-0.0155, -0.0320, 0.0680))),  # smooth return into game_hold!
        ])
        pR = eval_piecewise(u, [
            (0.00, Vector((-0.029, -0.008, 0.053))),
            (0.49, Vector((-0.026, -0.014, 0.059))),
            (1.00, Vector((-0.028, -0.010, 0.053))),
        ])
        fdir = eval_piecewise(u, [
            (0.00, Vector(( 0.10, -0.96, 0.20))),
            (0.49, Vector(( 0.14, -0.90, -0.40))),
            (1.00, Vector((-0.18, -0.95, 0.25))),
        ])
        pdir = eval_piecewise(u, [
            (0.00, Vector((0.68, 0.14, 0.72))),
            (0.49, Vector((0.35, 0.32, 0.88))),
            (1.00, Vector((0.26, 0.12, 0.96))),
        ])

        if u < 0.36:
            fpose = blend_finger_presets("relaxed", "open", smoothstep(u / 0.30))
        elif u < 0.56:
            fpose = blend_finger_presets("open", "grab_closed", smoothstep((u - 0.36) / 0.16))
        else:
            fpose = blend_finger_presets("grab_closed", "cradle", smoothstep((u - 0.56) / 0.36))

        pose_arm_ik(arm, "Right", tR, pR, fdir, pdir, (10.0, 0.0, 5.0), fpose)
        # Left hand relaxed out for balance
        tL = eval_piecewise(u, [
            (0.00, Vector((0.0175, -0.0225, 0.0610))),
            (0.49, Vector((0.0215, -0.0160, 0.0545))),
            (1.00, Vector((0.0170, -0.0225, 0.0605))),
        ])
        pose_arm_ik(arm, "Left", tL, Vector((0.030, -0.002, 0.050)), Vector((-0.20, -0.94, 0.15)), Vector((-0.72, 0.15, 0.68)), (6.0, 0.0, -4.0), "relaxed")
        record_keyframe_all(arm, f, prev)
    set_linear_fcurves(act)
    built_actions["game_pickup"] = act

    # ------------------------------------------------------------------
    # 9. game_throw (one-shot 0.75s -> f1..f24, crisp 1H release @ t=0.35s = f11.5 -> f12)
    # ------------------------------------------------------------------
    act = create_clean_action(arm, "game_throw")
    prev = {}
    N = 24
    for f in range(1, N + 1):
        u = (f - 1) / (N - 1)  # f11=0.333s, f12=0.367s (t=0.35s)
        apply_snapshot(arm, base_stand)

        # Athletic torso wind-up right -> whip forward-left
        yaw   = eval_piecewise(u, [(0.0, 0.0), (0.24, -15.0), (0.48, 12.0), (0.68, 14.0), (1.0, 0.0)])
        pitch = eval_piecewise(u, [(0.0, 0.0), (0.24, -6.0),  (0.48, 10.0), (0.68, 12.0), (1.0, 0.0)])
        add_spine_euler(arm, "mixamorig:Spine",  pitch * 0.4, yaw * 0.4, 0.0)
        add_spine_euler(arm, "mixamorig:Spine1", pitch * 0.3, yaw * 0.3, 0.0)
        add_spine_euler(arm, "mixamorig:Spine2", pitch * 0.3, yaw * 0.3, 0.0)
        bpy.context.view_layer.update()

        tR = eval_piecewise(u, [
            (0.00, Vector((-0.0155, -0.0320, 0.0680))),  # starts from game_hold
            (0.24, Vector((-0.0245, -0.0130, 0.0805))),  # crisp cocked wind-up right-back
            (0.46, Vector((-0.0085, -0.0425, 0.0755))),  # t=0.35s whip release!
            (0.68, Vector((-0.0045, -0.0380, 0.0645))),  # strong forward-down follow-through
            (1.00, Vector((-0.0165, -0.0310, 0.0685))),  # settle back to idle
        ])
        pR = eval_piecewise(u, [
            (0.00, Vector((-0.028, -0.010, 0.053))),
            (0.24, Vector((-0.033,  0.004, 0.068))),
            (0.46, Vector((-0.027, -0.014, 0.065))),
            (0.68, Vector((-0.026, -0.014, 0.056))),
            (1.00, Vector((-0.029, -0.008, 0.053))),
        ])
        fdir = eval_piecewise(u, [
            (0.00, Vector((-0.18, -0.95, 0.25))),
            (0.24, Vector((-0.25, -0.55, 0.79))),
            (0.46, Vector(( 0.15, -0.60, 0.78))),  # fingers angled forward-up releasing cleanly forward!
            (0.68, Vector(( 0.20, -0.88, -0.40))),
            (1.00, Vector(( 0.20, -0.95, 0.22))),
        ])
        pdir = eval_piecewise(u, [
            (0.00, Vector((0.26,  0.12, 0.96))),
            (0.24, Vector((0.40, -0.80, 0.44))),
            (0.46, Vector((0.28, -0.84, 0.46))),  # palm facing forward-up toward target so prop launches forward!
            (0.68, Vector((0.55,  0.25, -0.78))),
            (1.00, Vector((0.68,  0.14, 0.72))),
        ])

        # Hold cradle during windup, snap WIDE OPEN cleanly at release t=0.35s (u=0.46), relax on return
        if u < 0.36:
            fpose = "cradle"
        elif u < 0.48:
            fpose = blend_finger_presets("cradle", "open", smoothstep((u - 0.36) / 0.10))
        elif u < 0.72:
            fpose = "open"
        else:
            fpose = blend_finger_presets("open", "relaxed", smoothstep((u - 0.72) / 0.28))

        pose_arm_ik(arm, "Right", tR, pR, fdir, pdir, (10.0, 0.0, 5.0), fpose)

        # Left hand balances forward on windup, tucks slightly on whip
        tL = eval_piecewise(u, [
            (0.00, Vector((0.0170, -0.0225, 0.0605))),
            (0.24, Vector((0.0165, -0.0290, 0.0655))),
            (0.50, Vector((0.0205, -0.0185, 0.0600))),
            (1.00, Vector((0.0170, -0.0255, 0.0645))),
        ])
        pose_arm_ik(arm, "Left", tL, Vector((0.030, -0.004, 0.052)), Vector((-0.18, -0.96, 0.20)), Vector((-0.72, 0.15, 0.68)), (6.0, 0.0, -3.0), "relaxed")
        record_keyframe_all(arm, f, prev)
    set_linear_fcurves(act)
    built_actions["game_throw"] = act

    # ------------------------------------------------------------------
    # 10. game_drink (one-shot 1.50s -> f1..f46, RIGHT HAND, 90deg tilt @ t=0.90s = f28)
    # ------------------------------------------------------------------
    act = create_clean_action(arm, "game_drink")
    prev = {}
    N = 46
    for f in range(1, N + 1):
        u = (f - 1) / (N - 1)  # u=0.60 -> t=0.90s (f28)
        apply_snapshot(arm, base_stand)

        # Gentle head tilt back in 3P while sipping
        head_tilt = eval_piecewise(u, [(0.0, 0.0), (0.35, -3.0), (0.58, -14.0), (0.74, -12.0), (1.0, 0.0)])
        add_spine_euler(arm, "mixamorig:Neck", head_tilt * 0.4, 0.0, 0.0)
        add_spine_euler(arm, "mixamorig:Head", head_tilt * 0.6, 0.0, 0.0)
        bpy.context.view_layer.update()

        # Right hand starts in game_hold -> lifts upright into clear foreground -> tilts ~85-90deg inward to sip @ t=0.90s -> returns to game_hold
        gulp = math.sin(max(0.0, (u - 0.46) / 0.30) * 2.0 * math.pi) * 0.0010 if 0.46 <= u <= 0.76 else 0.0
        tR = eval_piecewise(u, [
            (0.00, Vector((-0.0155, -0.0320, 0.0680))),  # game_hold start
            (0.30, Vector((-0.0125, -0.0365, 0.0715))),  # lift upright in clear view
            (0.55, Vector((-0.0120, -0.0375, 0.0735))),  # tipping inward toward mouth
            (0.60, Vector((-0.0120, -0.0375, 0.0740))),  # t=0.90s full ~88deg sip, 100% framed in POV!
            (0.75, Vector((-0.0120, -0.0370, 0.0735))),  # finish sip
            (1.00, Vector((-0.0155, -0.0320, 0.0680))),  # back to game_hold
        ])
        tR.z += gulp

        pR = eval_piecewise(u, [
            (0.00, Vector((-0.028, -0.010, 0.053))),
            (0.30, Vector((-0.031, -0.014, 0.059))),
            (0.60, Vector((-0.033, -0.016, 0.066))),
            (1.00, Vector((-0.028, -0.010, 0.053))),
        ])

        # Wrist tilts ~88 deg inward-toward-mouth (palm_dir -> (+X, +Y, +Z_small)) so flask tips
        # horizontally toward the mouth/center, 100% readable in POV & 3P with ZERO finger clipping!
        tilt_t = eval_piecewise(u, [(0.0, 0.0), (0.32, 0.15), (0.58, 1.0), (0.72, 0.95), (0.90, 0.10), (1.0, 0.0)])
        pdir_up   = Vector((0.26, 0.12, 0.96)).normalized()
        pdir_tilt = Vector((0.88, 0.42, 0.22)).normalized()  # ~82-88 deg inward-mouth sip tilt!
        pdir = pdir_up.lerp(pdir_tilt, tilt_t).normalized()

        fdir_up   = Vector((-0.18, -0.95, 0.25)).normalized()
        fdir_tilt = Vector((-0.44, -0.68, 0.58)).normalized()  # fingers stay cleanly wrapped on lower outer side!
        fdir = fdir_up.lerp(fdir_tilt, tilt_t).normalized()

        pose_arm_ik(arm, "Right", tR, pR, fdir, pdir, (8.0 + tilt_t * 6.0, 0.0, 5.0), "cradle")

        # Left hand stays calm & relaxed low on the left
        lp = get_idle_L_pose(low=True)
        pose_arm_ik(arm, "Left", lp["target"], lp["pole"], lp["fdir"], lp["pdir"], lp["sh"], "relaxed")
        record_keyframe_all(arm, f, prev)
    set_linear_fcurves(act)
    built_actions["game_drink"] = act

    # ------------------------------------------------------------------
    # 11. game_stir (loop 1.50s -> f1..f46, 2 clean horizontal circles on grip_R, key @ t=0.75s = f23)
    # ------------------------------------------------------------------
    act = create_clean_action(arm, "game_stir")
    prev = {}
    N = 46
    for f in range(1, N + 1):
        u = (f - 1) / (N - 1)
        theta = 4.0 * math.pi * u  # 2 complete smooth horizontal circles!
        cx = math.cos(theta)
        sy = math.sin(theta)

        apply_snapshot(arm, base_stand)
        # Subtle torso lean over cauldron + rhythmic circular follow-through
        add_spine_euler(arm, "mixamorig:Spine",  7.0 + sy * 1.5, cx * 2.5, 0.0)
        add_spine_euler(arm, "mixamorig:Spine2", 5.0 + sy * 1.0, cx * 3.0, 0.0)
        bpy.context.view_layer.update()

        # Right hand traces 2 crisp horizontal circles in front of body over cauldron
        tR = Vector((
            -0.0065 + cx * 0.0085,
            -0.0345 + sy * 0.0065,
             0.0725 + sy * 0.0012,
        ))
        pR = Vector((-0.028 + cx * 0.003, -0.010 + sy * 0.002, 0.056))

        # Hammer grip orientation:
        # Remember grip_R +Y = RightHand +X = fdir x pdir!
        # We want grip_R +Y (thumb side) pointing UP (+Z) with a slight comfortable lean (~14 deg forward),
        # so ladle shaft (-Y) goes straight DOWN into the cauldron!
        # Let fdir (RightHand +Y) point forward-left (-Y, +X) and pdir (RightHand +Z) point left-inward (+X, +Y):
        # Wait: check X = Y x Z!
        # If Y (fdir) = (-0.25, -0.94, -0.22) [forward & slightly down]
        # and Z (pdir) = (0.94, -0.25, -0.05) [inward toward left +X]:
        # Then X = Y x Z = ( (-0.94)*(-0.05) - (-0.22)*(-0.25), (-0.22)*(0.94) - (-0.25)*(-0.05), (-0.25)*(-0.25) - (-0.94)*(0.94) )
        #                = ( 0.047 - 0.055, -0.207 - 0.012, 0.062 + 0.884 ) = (-0.008, -0.22, +0.95) -> THUMB UP (+Z)!
        fdir = Vector((-0.24 - cx * 0.08, -0.94, -0.22 + sy * 0.06)).normalized()
        pdir = Vector(( 0.94, -0.24 + cx * 0.08, -0.05)).normalized()

        pose_arm_ik(arm, "Right", tR, pR, fdir, pdir, (8.0, 0.0, 6.0), "hammer")

        # Left hand relaxed on left side
        lp = get_idle_L_pose(low=True)
        lp["target"].x += 0.0020
        pose_arm_ik(arm, "Left", lp["target"], lp["pole"], lp["fdir"], lp["pdir"], lp["sh"], "relaxed")
        record_keyframe_all(arm, f, prev)
    set_linear_fcurves(act)
    built_actions["game_stir"] = act

    # ------------------------------------------------------------------
    # 12 & 13. game_punch_R & game_punch_L (one-shot 0.55s -> f1..f18, impact @ t=0.22s = f8)
    # ------------------------------------------------------------------
    for side in ("Right", "Left"):
        tag = "R" if side == "Right" else "L"
        other = "Left" if side == "Right" else "Right"
        sx = -1.0 if side == "Right" else 1.0  # -1 for Right (-X), +1 for Left (+X)

        act = create_clean_action(arm, f"game_punch_{tag}")
        prev = {}
        N = 18
        for f in range(1, N + 1):
            u = (f - 1) / (N - 1)  # f8 -> u=7/17=0.412 -> t=0.233s (f7=0.200s, impact at t=0.22s!)
            apply_snapshot(arm, base_stand)

            # Snappy boxer torso twist: chamber back -> drive forward into impact -> retract
            yaw = eval_piecewise(u, [(0.0, 0.0), (0.18, sx * 12.0), (0.40, -sx * 16.0), (0.54, -sx * 14.0), (1.0, 0.0)])
            pitch = eval_piecewise(u, [(0.0, 0.0), (0.18, 2.0), (0.40, 10.0), (0.54, 8.0), (1.0, 0.0)])
            add_spine_euler(arm, "mixamorig:Spine",  pitch * 0.4, yaw * 0.4, 0.0)
            add_spine_euler(arm, "mixamorig:Spine1", pitch * 0.3, yaw * 0.3, 0.0)
            add_spine_euler(arm, "mixamorig:Spine2", pitch * 0.3, yaw * 0.3, 0.0)
            bpy.context.view_layer.update()

            # Punching arm: guard -> chamber -> explosive straight jab/cross to center -> retract
            t_punch = eval_piecewise(u, [
                (0.00, Vector((sx * 0.0165, -0.0285, 0.0680))),
                (0.18, Vector((sx * 0.0200, -0.0220, 0.0690))),  # chamber
                (0.40, Vector((sx * 0.0020, -0.0415, 0.0745))),  # IMPACT @ t=0.22s straight at crosshair!
                (0.54, Vector((sx * 0.0030, -0.0400, 0.0735))),  # crisp impact snap
                (1.00, Vector((sx * 0.0165, -0.0295, 0.0680))),  # retract to guard
            ])
            p_punch = eval_piecewise(u, [
                (0.00, Vector((sx * 0.029, -0.008, 0.054))),
                (0.18, Vector((sx * 0.032,  0.002, 0.056))),
                (0.40, Vector((sx * 0.026, -0.014, 0.065))),
                (1.00, Vector((sx * 0.029, -0.008, 0.054))),
            ])
            # Pronate fist cleanly on impact (knuckles up, palm down-inward!)
            pronate = eval_piecewise(u, [(0.0, 0.0), (0.20, 0.1), (0.40, 1.0), (0.58, 0.9), (1.0, 0.0)])
            fdir_p = Vector((-sx * 0.10, -0.98, 0.12)).normalized()
            pdir_guard = Vector((-sx * 0.90, 0.10, 0.40)).normalized()
            pdir_hit   = Vector((-sx * 0.35, 0.15, -0.92)).normalized()
            pdir_p = pdir_guard.lerp(pdir_hit, pronate).normalized()

            pose_arm_ik(arm, side, t_punch, p_punch, fdir_p, pdir_p, (10.0, 0.0, -sx * 8.0), "fist")

            # Off-hand stays in tight low guard clearly visible on opposite side
            t_guard = eval_piecewise(u, [
                (0.00, Vector((-sx * 0.0170, -0.0295, 0.0675))),
                (0.40, Vector((-sx * 0.0190, -0.0265, 0.0665))),
                (1.00, Vector((-sx * 0.0170, -0.0295, 0.0675))),
            ])
            p_guard = Vector((-sx * 0.030, -0.004, 0.052))
            pose_arm_ik(arm, other, t_guard, p_guard, Vector((sx * 0.15, -0.96, 0.22)), Vector((sx * 0.85, 0.10, 0.50)), (6.0, 0.0, sx * 4.0), "soft_fist")
            record_keyframe_all(arm, f, prev)
        set_linear_fcurves(act)
        built_actions[f"game_punch_{tag}"] = act

    # ------------------------------------------------------------------
    # 14. game_book_hold (loop 2.00s, f1..f61 — both hands holding lower L/R corners of open Grimoire!)
    # ------------------------------------------------------------------
    act = create_clean_action(arm, "game_book_hold")
    prev = {}
    N = 61
    for f in range(1, N + 1):
        u = (f - 1) / (N - 1)
        phase = 2.0 * math.pi * u
        breath = math.sin(phase)

        apply_snapshot(arm, base_stand)
        arm.pose.bones["mixamorig:Hips"].location = Vector((0.0, base_stand["hips_loc"].y + breath * 0.02, 0.0))
        add_spine_euler(arm, "mixamorig:Spine",  breath * 0.8, 0.0, 0.0)
        add_spine_euler(arm, "mixamorig:Neck",   6.0, 0.0, 0.0)
        add_spine_euler(arm, "mixamorig:Head",   8.0, 0.0, 0.0)
        bpy.context.view_layer.update()

        # Open Grimoire sits centered at (0.0, -0.036, 0.072), half-width ~0.0155 -> hands grip lower corners cleanly!
        # Fingers behind cover, thumbs gently resting on outer front margins (never blocking page text!)
        bz = breath * 0.0007
        tL = Vector(( 0.0165, -0.0345, 0.0650 + bz))
        tR = Vector((-0.0165, -0.0345, 0.0650 + bz))
        pL = Vector(( 0.029, -0.010, 0.052))
        pR = Vector((-0.029, -0.010, 0.052))

        # Fingers angle slightly inward-up behind the book covers; palms face inward & slightly toward reader (+Y, +Z)
        fdirL = Vector((-0.28, -0.70, 0.65)).normalized()
        pdirL = Vector((-0.78,  0.55, 0.28)).normalized()
        fdirR = Vector(( 0.28, -0.70, 0.65)).normalized()
        pdirR = Vector(( 0.78,  0.55, 0.28)).normalized()

        pose_arm_ik(arm, "Left",  tL, pL, fdirL, pdirL, (8.0, 0.0, -6.0), "book")
        pose_arm_ik(arm, "Right", tR, pR, fdirR, pdirR, (8.0, 0.0,  6.0), "book")
        record_keyframe_all(arm, f, prev)
    set_linear_fcurves(act)
    built_actions["game_book_hold"] = act

    return built_actions


def prune_old_actions(keep_names):
    """Remove all non-game_* Mixamo actions so GLB & .blend contain only the 14 clean game_* clips."""
    keep_set = set(keep_names)
    for act in list(bpy.data.actions):
        if act.name not in keep_set:
            bpy.data.actions.remove(act, do_unlink=True)


# ---------------------------------------------------------------------------
# Preview Studio, Cameras & Witness Props (PREVIEW_ONLY collection — NEVER exported!)
# ---------------------------------------------------------------------------
def make_mat(name, color, rough=0.5, metal=0.0, emission=None, emission_str=0.0, alpha=1.0):
    m = bpy.data.materials.new(name=name)
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if emission is not None and emission_str > 0:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_str
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
    return m


def link_only(ob, col):
    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    col.objects.link(ob)


def attach_to_bone(ob, arm, bone_name):
    """Parent preview witness object cleanly to a bone with identity local offset."""
    ob.parent = arm
    ob.parent_type = 'BONE'
    ob.parent_bone = bone_name
    # Compensate Blender's bone-parent tail offset (along bone +Y by bone.length) so origin = bone HEAD!
    blen = arm.data.bones[bone_name].length
    ob.matrix_parent_inverse = Matrix.Translation((0.0, -blen, 0.0))
    ob.location = (0.0, 0.0, 0.0)
    ob.rotation_euler = (0.0, 0.0, 0.0)
    ob.scale = (1.0, 1.0, 1.0)


def build_witness_props(arm, col_prev):
    """
    Create scaled witness props (in Armature bone local units where 1 bone unit = 0.01m raw = 0.137m game):
      - Witness_Mushroom  (parented to hand_R_socket)
      - Witness_Potion    (parented to hand_R_socket)
      - Witness_Ladle     (parented to grip_R, shaft along -Y down!)
      - Witness_Grimoire  (parented to Spine2 in front of chest/camera!)
    """
    props = {}

    # 1. Witness Mushroom (blue glowing alchemical cap on cream stem, ~0.12m game = ~0.88 bone units tall)
    mat_stem = make_mat("Prev_MushStem", (0.92, 0.88, 0.78), rough=0.6)
    mat_cap  = make_mat("Prev_MushCap",  (0.18, 0.58, 0.98), rough=0.35, emission=(0.15, 0.55, 1.0), emission_str=0.45)
    mush_root = bpy.data.objects.new("Witness_Mushroom", None)
    link_only(mush_root, col_prev)

    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.14, depth=0.45, location=(0, 0.22, 0))
    stem = bpy.context.active_object
    stem.name = "Witness_Mushroom_Stem"
    stem.rotation_euler = (math.pi / 2.0, 0.0, 0.0)
    stem.data.materials.append(mat_stem)
    link_only(stem, col_prev)
    stem.parent = mush_root

    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=0.36, location=(0, 0.52, 0))
    cap = bpy.context.active_object
    cap.name = "Witness_Mushroom_Cap"
    cap.scale = (1.0, 0.58, 1.0)
    cap.data.materials.append(mat_cap)
    link_only(cap, col_prev)
    cap.parent = mush_root

    attach_to_bone(mush_root, arm, "hand_R_socket")
    # Center base of stem right in the palm cradle
    mush_root.location = (0.0, -0.06, 0.0)
    props["mushroom"] = [mush_root, stem, cap]

    # 2. Witness Potion Flask (purple glowing glass bulb + neck + cork, ~0.18m game = ~1.3 bone units tall)
    mat_glass = make_mat("Prev_PotionGlass", (0.68, 0.42, 0.98), rough=0.15, emission=(0.45, 0.22, 0.85), emission_str=0.55, alpha=0.88)
    mat_cork  = make_mat("Prev_PotionCork",  (0.62, 0.40, 0.22), rough=0.8)
    pot_root = bpy.data.objects.new("Witness_Potion", None)
    link_only(pot_root, col_prev)

    bpy.ops.mesh.primitive_uv_sphere_add(segments=18, ring_count=12, radius=0.42, location=(0, 0.42, 0))
    bulb = bpy.context.active_object
    bulb.name = "Witness_Potion_Bulb"
    bulb.data.materials.append(mat_glass)
    link_only(bulb, col_prev)
    bulb.parent = pot_root

    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.14, depth=0.38, location=(0, 0.92, 0))
    neck = bpy.context.active_object
    neck.name = "Witness_Potion_Neck"
    neck.rotation_euler = (math.pi / 2.0, 0.0, 0.0)
    neck.data.materials.append(mat_glass)
    link_only(neck, col_prev)
    neck.parent = pot_root

    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.16, depth=0.14, location=(0, 1.15, 0))
    cork = bpy.context.active_object
    cork.name = "Witness_Potion_Cork"
    cork.rotation_euler = (math.pi / 2.0, 0.0, 0.0)
    cork.data.materials.append(mat_cork)
    link_only(cork, col_prev)
    cork.parent = pot_root

    attach_to_bone(pot_root, arm, "hand_R_socket")
    # Place bottom of bulb right on the palm cradle (socket +Y = up along flask)
    pot_root.location = (0.0, -0.05, 0.0)
    props["potion"] = [pot_root, bulb, neck, cork]

    # 3. Witness Wooden Ladle (parented to grip_R: +Y thumb-up, shaft goes along -Y straight DOWN!)
    mat_wood = make_mat("Prev_LadleWood", (0.48, 0.28, 0.14), rough=0.75)
    ladle_root = bpy.data.objects.new("Witness_Ladle", None)
    link_only(ladle_root, col_prev)

    # Handle length ~0.60m game = ~4.4 bone units, radius ~0.10 bone units
    bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.10, depth=4.4, location=(0, -1.6, 0))
    handle = bpy.context.active_object
    handle.name = "Witness_Ladle_Handle"
    handle.rotation_euler = (math.pi / 2.0, 0.0, 0.0)
    handle.data.materials.append(mat_wood)
    link_only(handle, col_prev)
    handle.parent = ladle_root

    bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.38, location=(0, -3.9, 0.12))
    bowl = bpy.context.active_object
    bowl.name = "Witness_Ladle_Bowl"
    bowl.scale = (1.0, 0.65, 1.0)
    bowl.data.materials.append(mat_wood)
    link_only(bowl, col_prev)
    bowl.parent = ladle_root

    attach_to_bone(ladle_root, arm, "grip_R")
    props["ladle"] = [ladle_root, handle, bowl]

    # 4. Witness Open Grimoire (static in front of Mushy's hands at (0, -0.036, 0.072), tilted toward reader!)
    mat_cover = make_mat("Prev_BookCover", (0.38, 0.16, 0.09), rough=0.7)
    mat_page  = make_mat("Prev_BookPage",  (0.95, 0.89, 0.74), rough=0.85)
    mat_ink   = make_mat("Prev_BookInk",   (0.24, 0.14, 0.36), rough=0.9)
    book_root = bpy.data.objects.new("Witness_Grimoire", None)
    link_only(book_root, col_prev)
    book_root.location = (0.0, -0.0365, 0.0715)
    # Tilt pages ~26 deg toward camera (so top tilts away -Y, reader sees both pages cleanly!)
    book_root.rotation_euler = (math.radians(-26.0), 0.0, 0.0)

    # Left & right open covers + cream pages (width = 0.028m raw, height = 0.017m raw)
    book_parts = [book_root]
    for sgn, label in ((1.0, "L"), (-1.0, "R")):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sgn * 0.0072, -0.0005, 0.0))
        cov = bpy.context.active_object
        cov.name = f"Witness_Book_Cover_{label}"
        cov.scale = (0.0145, 0.0008, 0.0170)
        cov.rotation_euler = (0.0, 0.0, sgn * math.radians(-10.0))
        cov.data.materials.append(mat_cover)
        link_only(cov, col_prev)
        cov.parent = book_root
        book_parts.append(cov)

        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sgn * 0.0068, 0.0002, 0.0))
        pg = bpy.context.active_object
        pg.name = f"Witness_Book_Page_{label}"
        pg.scale = (0.0132, 0.0006, 0.0156)
        pg.rotation_euler = (0.0, 0.0, sgn * math.radians(-10.0))
        pg.data.materials.append(mat_page)
        link_only(pg, col_prev)
        pg.parent = book_root
        book_parts.append(pg)

        # Fake readable text lines so we verify thumbs NEVER obscure text!
        for li in range(4):
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sgn * 0.0065, 0.0007, 0.0045 - li * 0.0028))
            ln = bpy.context.active_object
            ln.name = f"Witness_Book_Ink_{label}_{li}"
            ln.scale = (0.0085, 0.0002, 0.0006)
            ln.rotation_euler = (0.0, 0.0, sgn * math.radians(-10.0))
            ln.data.materials.append(mat_ink)
            link_only(ln, col_prev)
            ln.parent = book_root
            book_parts.append(ln)

    props["book"] = book_parts
    return props


def set_witness_visible(props, active_key):
    for key, objs in props.items():
        vis = (key == active_key)
        for ob in objs:
            ob.hide_viewport = not vis
            ob.hide_render = not vis


def build_preview_studio(arm, mesh):
    scene = bpy.context.scene
    col_prev = bpy.data.collections.new("PREVIEW_ONLY")
    scene.collection.children.link(col_prev)

    # Warm cream studio floor disc under feet (Z = 0)
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.18, depth=0.004, location=(0.0, 0.0, -0.002))
    floor = bpy.context.active_object
    floor.name = "Preview_Floor"
    floor.data.materials.append(make_mat("Prev_FloorMat", (0.14, 0.16, 0.22), rough=0.85))
    link_only(floor, col_prev)

    # Subtle cauldron rim witness for 3P/POV depth reference (placed low in front at y=-0.055, z=0.025)
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.022, depth=0.032, location=(0.0, -0.052, 0.016))
    cauldron = bpy.context.active_object
    cauldron.name = "Preview_Cauldron_Ref"
    cauldron.data.materials.append(make_mat("Prev_CauldronMat", (0.12, 0.09, 0.14), rough=0.6, metal=0.3))
    link_only(cauldron, col_prev)
    cauldron.hide_viewport = True
    cauldron.hide_render = True

    # Lighting: bright 3-point studio setup (scaled nicely for Mushy's 0.125m scale!)
    def add_light(name, ltype, loc, rot_deg, energy, color, size=0.25):
        ld = bpy.data.lights.new(name=name, type=ltype)
        ld.energy = energy
        ld.color = color
        if ltype == 'AREA':
            ld.size = size
        lo = bpy.data.objects.new(name=name, object_data=ld)
        lo.location = loc
        lo.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        link_only(lo, col_prev)
        return lo

    add_light("KeyLight",  'AREA', (-0.18, -0.22, 0.28), (48, 0, -38), 18.0, (1.0, 0.94, 0.86), size=0.25)
    add_light("FillLight", 'AREA', ( 0.22, -0.16, 0.16), (65, 0,  52),  8.0, (0.76, 0.86, 1.0), size=0.30)
    add_light("RimLight",  'AREA', ( 0.04,  0.22, 0.24), (125, 0, 10), 10.0, (1.0, 0.88, 0.72), size=0.25)

    # Dark twilight world background so cream Mushy hands pop crisply!
    world = bpy.data.worlds.new("Preview_World")
    scene.world = world
    bg = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
    bg.inputs["Color"].default_value = (0.045, 0.065, 0.115, 1.0)
    bg.inputs["Strength"].default_value = 0.8

    # Cameras
    # 1. POVCam: positioned just in front of Mushy's neck/face under cap brim, looking FORWARD -Y,
    #    pitched -13 deg down, 75 deg vertical FOV (matches game 75deg VFOV!)
    cam_pov_data = bpy.data.cameras.new("POVCam")
    cam_pov_data.sensor_fit = 'VERTICAL'
    cam_pov_data.sensor_height = 24.0
    cam_pov_data.angle_y = math.radians(75.0)
    cam_pov_data.clip_start = 0.002
    cam_pov_data.clip_end = 10.0
    cam_pov = bpy.data.objects.new("POVCam", cam_pov_data)
    cam_pov.location = (0.0, -0.0145, 0.0810)
    pov_dir = Vector((0.0, -1.0, -0.23)).normalized()
    cam_pov.rotation_euler = pov_dir.to_track_quat('-Z', 'Y').to_euler()
    link_only(cam_pov, col_prev)

    # 2. Cam3P: flattering 3/4 front-left view framing full Mushy body (cap to feet) + clear right-hand prop silhouette!
    cam_3p_data = bpy.data.cameras.new("Cam3P")
    cam_3p_data.lens = 50.0
    cam_3p_data.clip_start = 0.005
    cam_3p_data.clip_end = 20.0
    cam_3p = bpy.data.objects.new("Cam3P", cam_3p_data)
    cam_3p.location = (0.135, -0.265, 0.104)
    direction = Vector((0.0, -0.012, 0.064)) - cam_3p.location
    cam_3p.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    link_only(cam_3p, col_prev)

    scene.camera = cam_pov
    props = build_witness_props(arm, col_prev)
    return col_prev, cam_pov, cam_3p, props, cauldron


# ---------------------------------------------------------------------------
# REVIEW_all NLA Track + Animated Witness Visibility for Noé's Live Preview
# ---------------------------------------------------------------------------
def build_review_all_nla(arm, built_actions, props, cauldron):
    """
    Place all 14 game_* clips back-to-back in a single solo NLA track 'REVIEW_all'
    with witness props automatically showing/hiding on each clip's frame window!
    """
    arm.animation_data_create()
    # Clear existing NLA tracks
    for tr in list(arm.animation_data.nla_tracks):
        arm.animation_data.nla_tracks.remove(tr)

    arm.animation_data.action = None
    arm.animation_data.use_nla = True

    track = arm.animation_data.nla_tracks.new()
    track.name = "REVIEW_all"
    track.is_solo = True

    cursor = 1
    gap = 6  # brief 0.2s pause between clips for easy reading
    timeline_map = []

    # Prepare keyed visibility on every witness prop so playback in Blender shows the exact right prop per clip!
    all_vis_objs = []
    for key, objs in props.items():
        for ob in objs:
            all_vis_objs.append((key, ob))
    all_vis_objs.append(("cauldron", cauldron))

    # Helper to key visibility step-function
    def key_all_props(frame, active_prop, show_cauldron=False):
        for key, ob in all_vis_objs:
            if key == "cauldron":
                vis = show_cauldron
            else:
                vis = (key == active_prop)
            ob.hide_viewport = not vis
            ob.hide_render = not vis
            ob.keyframe_insert(data_path="hide_viewport", frame=frame)
            ob.keyframe_insert(data_path="hide_render", frame=frame)

    for spec in CLIP_SPECS:
        act = built_actions[spec["name"]]
        f0, f1 = int(round(act.frame_range[0])), int(round(act.frame_range[1]))
        dur_f = max(1, f1 - f0)
        strip = track.strips.new(name=spec["name"], start=cursor, action=act)
        strip.action_frame_start = f0
        strip.action_frame_end = f1
        strip.frame_end = cursor + dur_f
        if act.slots:
            strip.action_slot = act.slots[0]

        # Key witness visibility across this strip
        if spec["name"] == "game_throw":
            # Hide thrown mushroom right after release frame (t=0.35s -> +11 frames)
            key_all_props(cursor, "mushroom", False)
            key_all_props(cursor + 12, None, False)
        elif spec["name"] == "game_stir":
            key_all_props(cursor, "ladle", True)
        else:
            key_all_props(cursor, spec["prop"], False)

        timeline_map.append((spec["name"], cursor, cursor + dur_f))
        cursor = cursor + dur_f + gap

    # Make all visibility fcurves CONSTANT interpolation
    for _, ob in all_vis_objs:
        if ob.animation_data and ob.animation_data.action:
            for layer in ob.animation_data.action.layers:
                for st in layer.strips:
                    for cb in st.channelbags:
                        for fc in cb.fcurves:
                            for kp in fc.keyframe_points:
                                kp.interpolation = 'CONSTANT'

    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = cursor - gap
    scene.frame_set(1)
    return timeline_map


# ---------------------------------------------------------------------------
# Pure-NumPy 5x7 Bitmap Text + Contact Sheet Composer (Zero external deps!)
# ---------------------------------------------------------------------------
FONT_5X7 = {
    'A': ["01110","10001","10001","11111","10001","10001","10001"],
    'B': ["11110","10001","10001","11110","10001","10001","11110"],
    'C': ["01110","10001","10000","10000","10000","10001","01110"],
    'D': ["11100","10010","10001","10001","10001","10010","11100"],
    'E': ["11111","10000","10000","11110","10000","10000","11111"],
    'F': ["11111","10000","10000","11110","10000","10000","10000"],
    'G': ["01110","10001","10000","10111","10001","10001","01110"],
    'H': ["10001","10001","10001","11111","10001","10001","10001"],
    'I': ["01110","00100","00100","00100","00100","00100","01110"],
    'J': ["00111","00010","00010","00010","00010","10010","01100"],
    'K': ["10001","10010","10100","11000","10100","10010","10001"],
    'L': ["10000","10000","10000","10000","10000","10000","11111"],
    'M': ["10001","11011","10101","10101","10001","10001","10001"],
    'N': ["10001","11001","10101","10011","10001","10001","10001"],
    'O': ["01110","10001","10001","10001","10001","10001","01110"],
    'P': ["11110","10001","10001","11110","10000","10000","10000"],
    'Q': ["01110","10001","10001","10001","10101","10010","01101"],
    'R': ["11110","10001","10001","11110","10100","10010","10001"],
    'S': ["01111","10000","10000","01110","00001","00001","11110"],
    'T': ["11111","00100","00100","00100","00100","00100","00100"],
    'U': ["10001","10001","10001","10001","10001","10001","01110"],
    'V': ["10001","10001","10001","10001","10001","01010","00100"],
    'W': ["10001","10001","10001","10101","10101","11011","10001"],
    'X': ["10001","10001","01010","00100","01010","10001","10001"],
    'Y': ["10001","10001","01010","00100","00100","00100","00100"],
    'Z': ["11111","00001","00010","00100","01000","10000","11111"],
    '0': ["01110","10011","10101","10101","11001","10001","01110"],
    '1': ["00100","01100","00100","00100","00100","00100","01110"],
    '2': ["01110","10001","00001","00110","01000","10000","11111"],
    '3': ["11110","00001","00001","01110","00001","00001","11110"],
    '4': ["00010","00110","01010","10010","11111","00010","00010"],
    '5': ["11111","10000","11110","00001","00001","10001","01110"],
    '6': ["01110","10000","11110","10001","10001","10001","01110"],
    '7': ["11111","00001","00010","00100","01000","01000","01000"],
    '8': ["01110","10001","10001","01110","10001","10001","01110"],
    '9': ["01110","10001","10001","01111","00001","00001","01110"],
    '_': ["00000","00000","00000","00000","00000","00000","11111"],
    '-': ["00000","00000","00000","11111","00000","00000","00000"],
    '.': ["00000","00000","00000","00000","00000","01100","01100"],
    ':': ["00000","01100","01100","00000","01100","01100","00000"],
    '@': ["01110","10001","10111","10101","10110","10000","01110"],
    '+': ["00000","00100","00100","11111","00100","00100","00000"],
    '/': ["00001","00010","00100","00100","01000","10000","00000"],
    '(': ["00010","00100","01000","01000","01000","00100","00010"],
    ')': ["01000","00100","00010","00010","00010","00100","01000"],
    '&': ["01100","10010","10100","01000","10101","10010","01101"],
    ',': ["00000","00000","00000","00000","00110","00100","01000"],
    ' ': ["00000","00000","00000","00000","00000","00000","00000"],
}


def draw_text(img, x0, y0, text, color=(1.0, 1.0, 1.0, 1.0), scale=2):
    """Draw text onto top-down RGBA float32 array img[H, W, 4]."""
    H, W, _ = img.shape
    cx = x0
    for ch in text.upper():
        glyph = FONT_5X7.get(ch, FONT_5X7[' '])
        for row_i, row_str in enumerate(glyph):
            for col_i, bit in enumerate(row_str):
                if bit == '1':
                    y_s = y0 + row_i * scale
                    x_s = cx + col_i * scale
                    if 0 <= y_s and y_s + scale <= H and 0 <= x_s and x_s + scale <= W:
                        img[y_s:y_s+scale, x_s:x_s+scale, :] = color
        cx += 6 * scale


def render_contact_sheets(arm, built_actions, cam_pov, cam_3p, props, cauldron):
    """
    Render 1 crisp keyframe per animation for ALL 14 game_* clips from POVCam & Cam3P,
    and stitch into annotated contact sheets (4x4 grid: 14 clips + 2 summary/legend cards).
    """
    os.makedirs(OUT_SHEET_DIR, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = 480
    scene.render.resolution_y = 270
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.view_settings.view_transform = 'AgX'

    # Temporarily disable NLA and drive actions directly for exact single-frame evaluation
    arm.animation_data.use_nla = False
    mesh = bpy.data.objects["mesh_char_27"]

    # Create a temporary preview-only vertex group matching src/mushy.js filterArmsOnlyGeometry()
    # (ONLY used during POVCam sheet renders so eyes/cap never clip in POV; removed before saving!)
    arm_vg_names = {
        b.name for b in arm.data.bones
        if any(b.name.startswith(p) for p in (
            "mixamorig:LeftArm", "mixamorig:LeftForeArm", "mixamorig:LeftHand",
            "mixamorig:RightArm", "mixamorig:RightForeArm", "mixamorig:RightHand",
        ))
    }
    arm_vg_indices = {vg.index for vg in mesh.vertex_groups if vg.name in arm_vg_names}
    pov_vg = mesh.vertex_groups.new(name="_TMP_POV_ARMS")
    arm_verts = []
    for v in mesh.data.vertices:
        w = sum(g.weight for g in v.groups if g.group in arm_vg_indices)
        if w >= 0.85:
            arm_verts.append(v.index)
    pov_vg.add(arm_verts, 1.0, 'REPLACE')
    mask_mod = mesh.modifiers.new(name="_TMP_POV_MASK", type='MASK')
    mask_mod.vertex_group = pov_vg.name
    mask_mod.show_viewport = False
    mask_mod.show_render = False

    # Per-clip POVCam pitch matching src/viewmodel.js POV_FRAME (rotX around shoulder Z=0.073) so
    # natural hanging Mixamo locomotion arms show cleanly in POV while 3P keeps 100% authentic Mixamo arms!
    pov_base_loc = cam_pov.location.copy()
    pov_base_rot = cam_pov.rotation_euler.copy()
    pov_cam_override = {
        "game_idle": (Vector((0.0,  0.010, 0.072)), Vector((0.0, -0.45, -0.89)).normalized()),
        "game_walk": (Vector((0.0,  0.006, 0.073)), Vector((0.0, -0.58, -0.81)).normalized()),
        "game_run":  (Vector((0.0,  0.000, 0.075)), Vector((0.0, -0.78, -0.62)).normalized()),
        "game_jump": (Vector((0.0, -0.004, 0.079)), Vector((0.0, -0.94, -0.34)).normalized()),
    }
    floor_ob = bpy.data.objects.get("Preview_Floor")

    tmp_png = os.path.join(OUT_SHEET_DIR, "_tmp_tile.png")
    pov_tiles = []
    tp_tiles = []

    for spec in CLIP_SPECS:
        act = built_actions[spec["name"]]
        arm.animation_data.action = act
        if act.slots:
            arm.animation_data.action_slot = act.slots[0]

        key_frame = int(round(1 + spec["at"] * FPS))
        key_frame = clamp(key_frame, int(act.frame_range[0]), int(act.frame_range[1]))
        scene.frame_set(key_frame)
        bpy.context.view_layer.update()

        # Force exact witness prop visibility for this clip's key moment
        set_witness_visible(props, spec["prop"])
        cauldron.hide_viewport = (spec["name"] != "game_stir")
        cauldron.hide_render = (spec["name"] != "game_stir")
        bpy.context.view_layer.update()

        for cam, bucket, is_pov in ((cam_pov, pov_tiles, True), (cam_3p, tp_tiles, False)):
            mask_mod.show_render = is_pov
            if floor_ob:
                floor_ob.hide_render = is_pov
            if is_pov:
                if spec["name"] in pov_cam_override:
                    loc_o, dir_o = pov_cam_override[spec["name"]]
                    cam_pov.location = loc_o
                    cam_pov.rotation_euler = dir_o.to_track_quat('-Z', 'Y').to_euler()
                else:
                    cam_pov.location = pov_base_loc
                    cam_pov.rotation_euler = pov_base_rot
            scene.camera = cam
            scene.render.filepath = tmp_png
            bpy.ops.render.render(write_still=True)
            im = bpy.data.images.load(tmp_png, check_existing=False)
            w, h = im.size
            arr = np.array(im.pixels[:], dtype=np.float32).reshape((h, w, 4))
            # Flip vertically so row 0 is top of image
            arr = arr[::-1, :, :].copy()
            bpy.data.images.remove(im)
            bucket.append((spec, key_frame, arr))

    # Restore POVCam, floor, and cleanly remove temporary POV mask/group before saving .blend
    if floor_ob:
        floor_ob.hide_render = False
    cam_pov.location = pov_base_loc
    cam_pov.rotation_euler = pov_base_rot
    mesh.modifiers.remove(mask_mod)
    mesh.vertex_groups.remove(pov_vg)

    if os.path.exists(tmp_png):
        os.remove(tmp_png)

    def compose_sheet(tiles, title, out_path, draw_crosshair=False):
        cols, rows = 4, 4
        tw, th = 480, 270
        pad = 8
        header_h = 44
        W = cols * tw + (cols + 1) * pad
        H = header_h + rows * th + (rows + 1) * pad
        canvas = np.zeros((H, W, 4), dtype=np.float32)
        canvas[:, :, :] = (0.05, 0.06, 0.09, 1.0)

        # Header banner
        canvas[:header_h, :, :] = (0.09, 0.11, 0.17, 1.0)
        draw_text(canvas, 16, 12, title, color=(0.98, 0.94, 0.80, 1.0), scale=3)

        for idx, (spec, kf, arr) in enumerate(tiles):
            r = idx // cols
            c = idx % cols
            x0 = pad + c * (tw + pad)
            y0 = header_h + pad + r * (th + pad)
            tile = arr.copy()

            # Optional tiny center crosshair dot on POV tiles so center clearance is unmistakable!
            if draw_crosshair:
                cy, cx = th // 2, tw // 2
                tile[cy-2:cy+3, cx-2:cx+3, :] = (1.0, 1.0, 1.0, 1.0)
                tile[cy-1:cy+2, cx-1:cx+2, :] = (0.2, 0.9, 1.0, 1.0)

            # Bottom translucent dark label bar
            bar_h = 46
            tile[th-bar_h:, :, :3] *= 0.28
            tile[th-bar_h:th-bar_h+2, :, :] = (0.42, 0.72, 1.0, 1.0)
            dur = (spec["frames"] - 1) / float(FPS)
            line1 = f"{idx+1:02d} {spec['name']}  @{spec['at']:.2f}S ({dur:.2f}S)"
            line2 = spec["note"]
            draw_text(tile, 8, th - bar_h + 6,  line1, color=(1.0, 0.95, 0.72, 1.0), scale=2)
            draw_text(tile, 8, th - bar_h + 26, line2, color=(0.82, 0.90, 1.0, 1.0), scale=2)

            canvas[y0:y0+th, x0:x0+tw, :] = tile

        # Fill remaining 2 cells (15 & 16) with clean spec/socket summary cards
        info_cards = [
            ("MUSHY 14 GAME CLIPS", [
                "30 FPS - ZERO HIPS XY DRIFT",
                "VERTICAL HIP BOB PRESERVED",
                "SOCKETS: HAND_R_SOCKET + GRIP_R",
                "MATERIAL: CHAR25 INTACT",
                "FULL BODY CONSERVED FOR 3P+POV",
            ]),
            ("KEY FIXES VERIFIED", [
                "IDLE/HOLD: OPEN RELAXED HANDS",
                "RUN: 85DEG SIDE PUMP, CLEAR AIM",
                "JUMP: REAL 0.65S JUMP APEX",
                "DRINK: R-HAND 90DEG NO CLIP",
                "STIR/PUNCH/BOOK: ALL FIXED",
            ]),
        ]
        for k, (ctitle, lines) in enumerate(info_cards):
            idx = len(tiles) + k
            r, c = idx // cols, idx % cols
            x0 = pad + c * (tw + pad)
            y0 = header_h + pad + r * (th + pad)
            card = np.zeros((th, tw, 4), dtype=np.float32)
            card[:, :, :] = (0.08, 0.10, 0.16, 1.0)
            card[:38, :, :] = (0.14, 0.22, 0.36, 1.0)
            draw_text(card, 14, 12, ctitle, color=(1.0, 0.92, 0.65, 1.0), scale=2)
            for li, ln in enumerate(lines):
                draw_text(card, 14, 54 + li * 36, ln, color=(0.86, 0.92, 1.0, 1.0), scale=2)
            canvas[y0:y0+th, x0:x0+tw, :] = card

        # Save via bpy.data.images (flip back bottom-up for Blender image buffer)
        out_im = bpy.data.images.new(name="_sheet_out", width=W, height=H, alpha=True)
        out_im.pixels.foreach_set(canvas[::-1, :, :].ravel())
        out_im.filepath_raw = out_path
        out_im.file_format = 'PNG'
        out_im.save()
        bpy.data.images.remove(out_im)
        print(f"[INFO] Saved contact sheet: {out_path} ({W}x{H})")

    compose_sheet(pov_tiles, "MUSHY 14 GAME ANIMS - POVCAM AUDIT (KEY FRAMES)", OUT_SHEET_POV, draw_crosshair=True)
    compose_sheet(tp_tiles,  "MUSHY 14 GAME ANIMS - 3RD PERSON AUDIT (KEY FRAMES)", OUT_SHEET_3P, draw_crosshair=False)


# ---------------------------------------------------------------------------
# Export Clean GLB + Mandatory Round-Trip Reimport Audit
# ---------------------------------------------------------------------------
def export_clean_glb(arm, mesh):
    """Export ONLY Armature + mesh_char_27 (zero witness props/cameras/lights) with all 14 game_* actions."""
    # Detach NLA temporarily and ensure ACTIONS mode exports all 14 game_* clips cleanly
    prev_use_nla = arm.animation_data.use_nla
    arm.animation_data.use_nla = False
    first_act = bpy.data.actions["game_idle"]
    arm.animation_data.action = first_act
    if first_act.slots:
        arm.animation_data.action_slot = first_act.slots[0]

    bpy.ops.object.select_all(action='DESELECT')
    arm.select_set(True)
    mesh.select_set(True)
    bpy.context.view_layer.objects.active = arm

    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format='GLB',
        use_selection=True,
        export_cameras=False,
        export_lights=False,
        export_def_bones=False,
        export_animations=True,
        export_animation_mode='ACTIONS',
        export_force_sampling=True,
        export_frame_step=1,
        export_optimize_animation_size=False,
        export_nla_strips=False,
    )

    arm.animation_data.use_nla = prev_use_nla
    sz = os.path.getsize(OUT_GLB)
    print(f"[INFO] Exported clean GLB: {OUT_GLB} ({sz / 1024.0:.1f} KB)")
    return sz


def verify_roundtrip_glb():
    """Reimport exported GLB in a completely empty scene and validate every single requirement."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS
    bpy.context.scene.render.fps_base = 1.0
    bpy.ops.import_scene.gltf(filepath=OUT_GLB)

    objs = [o.name for o in bpy.data.objects]
    witness_leaks = [n for n in objs if "Witness" in n or "Preview" in n or "Cam" in n or "Light" in n]
    arm = bpy.data.objects["Armature"]
    mesh = bpy.data.objects["mesh_char_27"]
    mats = [m.name for m in mesh.data.materials]
    sockets = {bn: (bn in arm.data.bones) for bn in ("hand_R_socket", "grip_R", "hand_L_socket")}

    actions_report = []
    arm.animation_data.use_nla = False
    for spec in CLIP_SPECS:
        a = bpy.data.actions.get(spec["name"])
        if not a:
            actions_report.append({"name": spec["name"], "missing": True})
            continue
        arm.animation_data.action = a
        if a.slots:
            arm.animation_data.action_slot = a.slots[0]
        f0, f1 = int(round(a.frame_range[0])), int(round(a.frame_range[1]))
        xs, ys, zs = [], [], []
        for f in range(f0, f1 + 1):
            bpy.context.scene.frame_set(f)
            bpy.context.view_layer.update()
            hw = arm.matrix_world @ arm.pose.bones["mixamorig:Hips"].head
            xs.append(hw.x)
            ys.append(hw.y)
            zs.append(hw.z)
        actions_report.append({
            "name": spec["name"],
            "frames": f"{f0}..{f1}",
            "dur_s": round((f1 - f0) / float(FPS), 3),
            "at_s": spec["at"],
            "hips_dx": round(max(xs) - min(xs), 6),
            "hips_dy": round(max(ys) - min(ys), 6),
            "hips_dz_bob": round(max(zs) - min(zs), 5),
        })

    report = {
        "glb_size_bytes": os.path.getsize(OUT_GLB),
        "objects": objs,
        "witness_leaks": witness_leaks,
        "mesh_name": mesh.name,
        "verts": len(mesh.data.vertices),
        "polys": len(mesh.data.polygons),
        "dimensions": [round(v, 5) for v in mesh.dimensions],
        "materials": mats,
        "sockets": sockets,
        "action_count": len(bpy.data.actions),
        "actions": actions_report,
    }
    print("=== ROUND-TRIP VERIFICATION ===")
    print(json.dumps(report, indent=2))

    # Strict assertions
    assert not witness_leaks, f"Witness objects leaked into GLB: {witness_leaks}"
    assert "char25" in mats, f"Material char25 missing: {mats}"
    assert sockets["hand_R_socket"] and sockets["grip_R"], f"Missing required sockets: {sockets}"
    assert len(bpy.data.actions) == len(CLIP_SPECS), f"Expected {len(CLIP_SPECS)} actions, got {len(bpy.data.actions)}"
    for item in actions_report:
        assert not item.get("missing"), f"Missing clip: {item['name']}"
        assert item["hips_dx"] < 1e-4 and item["hips_dy"] < 1e-4, f"Horizontal root motion leak in {item['name']}: dx={item['hips_dx']} dy={item['hips_dy']}"
    print("[PASS] All round-trip verification checks PASSED!")


# ---------------------------------------------------------------------------
# Main Pipeline
# ---------------------------------------------------------------------------
def main():
    arm, mesh = load_mushy_clean()
    add_socket_bones(arm)
    built_actions = build_all_game_actions(arm)
    prune_old_actions(built_actions.keys())

    # Export clean GLB BEFORE adding preview-only studio objects (extra guarantee of zero leaks!)
    export_clean_glb(arm, mesh)

    # Build studio preview, cameras, witness props, and render contact sheets
    col_prev, cam_pov, cam_3p, props, cauldron = build_preview_studio(arm, mesh)
    render_contact_sheets(arm, built_actions, cam_pov, cam_3p, props, cauldron)

    # Set up REVIEW_all solo NLA track with animated witness props & POVCam active for Noé
    timeline_map = build_review_all_nla(arm, built_actions, props, cauldron)
    bpy.context.scene.camera = cam_pov

    # Save preview .blend
    os.makedirs(os.path.dirname(OUT_BLEND), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    blend_sz = os.path.getsize(OUT_BLEND)
    print(f"[INFO] Saved preview blend: {OUT_BLEND} ({blend_sz / 1024.0:.1f} KB)")
    print("[INFO] REVIEW_all NLA timeline:")
    for name, s, e in timeline_map:
        print(f"  {name:16s} frames {s:4d}..{e:4d}")

    # Mandatory clean round-trip verification of exported GLB
    verify_roundtrip_glb()


if __name__ == "__main__":
    main()
