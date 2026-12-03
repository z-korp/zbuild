"""Hand-built cartoon hands for Apprenti_FP (thumb + 3 fingers), run inside Blender.

A hand is made of simple rounded volumes placed on the FP rig's own bones: a rounded-box palm, a
wrist stub that slides into the forearm tube, and one capsule per finger segment chain (Skin
modifier, one edge loop per joint). The volumes are fused with a voxel remesh, smoothed, and
weighted to the nearest bones. Fingers use the Index, Middle and Ring bones (shortened and evenly
spread by fit_finger_bones()); the Pinky bones get no weight.
"""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

fp = bpy.data.objects['Apprenti_FP']
B = fp.data.bones
COLL = bpy.data.collections['Apprenti_FP']
FINGERS3 = ('Index', 'Middle', 'Ring')
WRIST = {'R': Vector((0.624, 0.293, -0.582)), 'L': Vector((-0.63, 0.285, -0.565))}

# Proposals (metres; the FP arms are at x1.5 scale)
VARIANTS = {
    'A_rondes': dict(palm=(0.125, 0.15, 0.09), finger=0.03, tip=0.029, thumb=0.034, voxel=0.0045, spacing=0.08),
    'B_moufles': dict(palm=(0.13, 0.16, 0.1), finger=0.037, tip=0.036, thumb=0.04, voxel=0.0045, spacing=0.075),
    'C_fines': dict(palm=(0.12, 0.14, 0.08), finger=0.024, tip=0.023, thumb=0.028, voxel=0.004, spacing=0.085),
}


def _h(n):
    return B[n].head_local.copy()


def _t(n):
    return B[n].tail_local.copy()


def fit_finger_bones(length=0.78, thumb_length=0.85, spacing=0.075):
    """Shorten the finger chains and spread Index / Middle / Ring evenly around Middle (edit mode)."""
    bpy.context.view_layer.objects.active = fp
    for o in bpy.context.selected_objects:
        o.select_set(False)
    fp.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    eb = fp.data.edit_bones
    for side in 'LR':
        mid = eb[f'Middle1_{side}'].head.copy()
        across = (eb[f'Index1_{side}'].head - eb[f'Ring1_{side}'].head)
        across = (across - across.project(eb[f'Hand_{side}'].vector)).normalized()
        for k, fn in enumerate(FINGERS3):
            base = mid + across * spacing * (1 - k)  # Index +1, Middle 0, Ring -1
            offset = base - eb[f'{fn}1_{side}'].head
            for i in (1, 2, 3, 4):
                b = eb[f'{fn}{i}_{side}']
                b.use_connect = False
            prev_tail = None
            for i in (1, 2, 3, 4):
                b = eb[f'{fn}{i}_{side}']
                vec = b.tail - b.head
                head = base if i == 1 else prev_tail
                b.head = head
                b.tail = head + vec * length
                prev_tail = b.tail
            for i in (2, 3, 4):
                eb[f'{fn}{i}_{side}'].use_connect = True
        prev_tail = None
        for i in (1, 2, 3, 4):
            b = eb[f'Thumb{i}_{side}']
            vec = b.tail - b.head
            if i > 1:
                b.head = prev_tail
            b.tail = b.head + vec * thumb_length
            prev_tail = b.tail
    bpy.ops.object.mode_set(mode='OBJECT')


def _capsule_chain(bm, points, radii):
    """Skin-modifier style chain built in a temporary object; returns world-free verts into bm."""
    me = bpy.data.meshes.new('_chain')
    tb = bmesh.new()
    vs = [tb.verts.new(p) for p in points]
    for a, b in zip(vs, vs[1:]):
        tb.edges.new((a, b))
    tb.to_mesh(me)
    tb.free()
    ob = bpy.data.objects.new('_chain', me)
    COLL.objects.link(ob)
    sk = ob.modifiers.new('Skin', 'SKIN')
    for i, sv in enumerate(me.skin_vertices[0].data):
        sv.radius = (radii[i], radii[i])
        sv.use_root = (i == 0)
    sub = ob.modifiers.new('Sub', 'SUBSURF')
    sub.levels = 2
    dg = bpy.context.evaluated_depsgraph_get()
    em = ob.evaluated_get(dg).to_mesh()
    bm.from_mesh(em)
    ob.evaluated_get(dg).to_mesh_clear()
    bpy.data.objects.remove(ob)
    bpy.data.meshes.remove(me)


def build_hand(side, v, name):
    hand_y = (_t(f'Hand_{side}') - _h(f'Hand_{side}')).normalized()
    palm_n = Vector((0, 0, -1))
    across = hand_y.cross(palm_n).normalized()
    wrist = WRIST[side]
    k_mid = _h(f'Middle1_{side}')
    palm_c = wrist.lerp(k_mid, 0.55) + palm_n * 0.004
    bm = bmesh.new()
    # palm: rounded box
    L, W, T = v['palm']
    rot = Matrix((hand_y, across, -palm_n)).transposed().to_4x4()
    cube = bmesh.new()
    bmesh.ops.create_cube(cube, size=1.0)
    # subdivision shrinks a cube to about 2/3 of its size: scale up so the palm ends at the knuckles
    bmesh.ops.scale(cube, vec=(L * 1.45, W * 1.4, T * 1.4), verts=cube.verts)
    me_c = bpy.data.meshes.new('_palm')
    cube.to_mesh(me_c)
    cube.free()
    ob_c = bpy.data.objects.new('_palm', me_c)
    COLL.objects.link(ob_c)
    ob_c.modifiers.new('Sub', 'SUBSURF').levels = 3
    dg = bpy.context.evaluated_depsgraph_get()
    em = ob_c.evaluated_get(dg).to_mesh()
    tmp = bmesh.new()
    tmp.from_mesh(em)
    ob_c.evaluated_get(dg).to_mesh_clear()
    bpy.data.objects.remove(ob_c)
    bpy.data.meshes.remove(me_c)
    bmesh.ops.transform(tmp, matrix=Matrix.Translation(palm_c) @ rot, verts=tmp.verts)
    tmp_me = bpy.data.meshes.new('_t')
    tmp.to_mesh(tmp_me)
    tmp.free()
    bm.from_mesh(tmp_me)
    bpy.data.meshes.remove(tmp_me)
    # wrist stub into the forearm tube
    _capsule_chain(bm, [wrist - hand_y * 0.02, palm_c - hand_y * 0.01], [0.06, 0.062])
    # fingers
    for fn in FINGERS3:
        pts = [_h(f'{fn}1_{side}') - hand_y * 0.035, _h(f'{fn}2_{side}'), _h(f'{fn}3_{side}'),
               _t(f'{fn}3_{side}') + (_t(f'{fn}3_{side}') - _h(f'{fn}3_{side}')).normalized() * 0.004]
        _capsule_chain(bm, pts, [v['finger'] * 1.1, v['finger'], v['finger'] * 0.97, v['tip']])
    # thumb
    t1 = _h(f'Thumb1_{side}')
    pts = [palm_c.lerp(t1, 0.4), t1, _h(f'Thumb2_{side}'), _h(f'Thumb3_{side}'), _t(f'Thumb3_{side}')]
    _capsule_chain(bm, pts, [v['thumb'] * 1.35, v['thumb'] * 1.15, v['thumb'], v['thumb'] * 0.95, v['thumb'] * 0.9])
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    COLL.objects.link(ob)
    # fuse into one clean surface and smooth it
    rm = ob.modifiers.new('Remesh', 'REMESH')
    rm.mode = 'VOXEL'
    rm.voxel_size = v['voxel']
    rm.adaptivity = 0.0
    sm = ob.modifiers.new('Smooth', 'CORRECTIVE_SMOOTH')
    sm.iterations = 6
    sm.smooth_type = 'SIMPLE'
    sm.use_only_smooth = True
    bpy.context.view_layer.objects.active = ob
    for o in bpy.context.selected_objects:
        o.select_set(False)
    ob.select_set(True)
    bpy.ops.object.modifier_apply(modifier='Remesh')
    bpy.ops.object.modifier_apply(modifier='Smooth')
    for p in ob.data.polygons:
        p.use_smooth = True
    ob.data.materials.append(bpy.data.materials['Mat_Peau'])
    return ob


def _seg_dist(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / ab.length_squared))
    return (p - (a + ab * t)).length


def skin_to_rig(objs):
    """Parent to Apprenti_FP and weight each vertex to its nearest bones (inverse distance, top 3)."""
    for o in objs:
        side = o.name[-1]
        bones = ([f'ForeArm_{side}', f'Hand_{side}'] + [f'Thumb{i}_{side}' for i in (1, 2, 3)]
                 + [f'{fn}{i}_{side}' for fn in FINGERS3 for i in (1, 2, 3)])
        segs = {n: (_h(n), _t(n)) for n in bones}
        for n in bones:  # the last finger bone also covers the rounded tip
            if n[-3] == '3':
                a, b = segs[n]
                segs[n] = (a, b + (b - a).normalized() * 0.03)
        a, b = segs[f'Hand_{side}']  # the palm bone runs from the wrist to the knuckles
        segs[f'Hand_{side}'] = (a, _h(f'Middle1_{side}'))
        groups = {n: o.vertex_groups.new(name=n) for n in bones}
        for vtx in o.data.vertices:
            d = sorted((max(_seg_dist(vtx.co, *segs[n]), 1e-4), n) for n in bones)[:3]
            w = [(1.0 / (dist ** 4), n) for dist, n in d]
            s = sum(x for x, _ in w)
            for x, n in w:
                if x / s > 0.02:
                    groups[n].add([vtx.index], x / s, 'REPLACE')
        o.parent = fp
        o.matrix_parent_inverse = Matrix.Identity(4)
        o.matrix_basis = Matrix.Identity(4)
        m = o.modifiers.new('Armature', 'ARMATURE')
        m.object = fp


def build_variant(key):
    v = VARIANTS[key]
    objs = []
    for side in 'LR':
        n = f'FPHand_{key}_{side}'
        if n in bpy.data.objects:
            old = bpy.data.objects[n]
            m = old.data
            bpy.data.objects.remove(old)
            bpy.data.meshes.remove(m)
        objs.append(build_hand(side, v, n))
    skin_to_rig(objs)
    return objs
