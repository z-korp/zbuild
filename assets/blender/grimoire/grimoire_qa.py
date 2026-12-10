"""Clipping check for the POV grimoire clips (run inside Blender with apprenti.blend open).

check(clips) evaluates the hands mesh (Apprenti_FP_Mains) on every frame of each fp_book_* clip and counts
the hand vertices inside the closed volume (and how deep the deepest one is, in mm) of either cover (board + page block + page), measured in each
cover bone's own frame (bone X = u across the page, Y = v up from the bottom edge, Z = w to the reader).
"""
import bpy
from mathutils import Vector

fp = bpy.data.objects['Apprenti_FP']
COVER_W, COVER_H = 0.18, 0.25
W_BACK, W_FRONT = -0.0235, 0.0015          # outer face of the board (with border) .. page surface


def _solo(clip):
    ad = fp.animation_data
    ad.action = None
    for t in ad.nla_tracks:
        t.is_solo = False
        t.mute = t.name != clip
    ad.nla_tracks[clip].is_solo = True
    return ad.nla_tracks[clip].strips[0]


def check(clips=('fp_book_open', 'fp_book_idle', 'fp_book_flip', 'fp_book_close'), margin=0.0):
    sc = bpy.context.scene
    hands = bpy.data.objects['Apprenti_FP_Mains']
    out = {}
    for clip in clips:
        st = _solo(clip)
        bad = {}
        for f in range(int(st.frame_start), int(st.frame_end) + 1):
            sc.frame_set(f)
            dg = bpy.context.evaluated_depsgraph_get()
            ev = hands.evaluated_get(dg)
            me = ev.to_mesh()
            mw = ev.matrix_world
            inv_fp = fp.matrix_world.inverted()
            covers = []
            for name, s in (('Grimoire_CoverL', -1), ('Grimoire_CoverR', 1)):
                covers.append((s, fp.pose.bones[name].matrix.inverted()))
            n = 0
            worst = 0.0
            for v in me.vertices:
                p = inv_fp @ (mw @ v.co)
                for s, inv in covers:
                    q = inv @ p
                    u = q.x * s
                    if (0.011 - margin < u < COVER_W + margin and -margin < q.y < COVER_H + margin
                            and W_BACK - margin < q.z < W_FRONT + margin):
                        n += 1
                        # depth = distance to the nearest face of the cover volume
                        worst = max(worst, min(q.z - W_BACK, W_FRONT - q.z, COVER_W - u, u - 0.011, q.y, COVER_H - q.y))
            ev.to_mesh_clear()
            if n:
                bad[f - int(st.frame_start)] = (n, round(worst * 1000, 1))
        out[clip] = bad
    for t in fp.animation_data.nla_tracks:
        t.is_solo = False
        t.mute = False
    return out
