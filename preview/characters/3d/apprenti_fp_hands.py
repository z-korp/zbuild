"""Box-modelled cartoon hands for Apprenti_FP (thumb + 3 fingers + bare forearm), run inside Blender.

Clean polygonal modelling, no remesh: each hand starts from a low cage built vertex by vertex
(a rounded-box palm 1 : 1 : 0.43, fingers and thumb extruded from its faces with a loop at every
joint, the forearm extruded from the wrist face), the cage is weighted bone by bone, then one
Subdivision Surface level is applied (weights are interpolated). The finger and thumb bones of the
FP rig are moved onto the joints of the cage, so the 13 clips and the sockets keep working.

Proportions follow the review of the previous hands: palm flat and wide, fingers short and tapered
(middle 1.0, index 0.9, last 0.75, middle = 0.66 x palm length), thumb set low on the side of the
palm and turned 50 degrees into opposition, wrist 0.7 x the palm width, bare forearm to the elbow.
"""
import math

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

fp = bpy.data.objects['Apprenti_FP']
COLL = bpy.data.collections['Apprenti_FP']
FINGERS3 = ('Index', 'Middle', 'Ring')

W, L, T = 0.13, 0.12, 0.06          # palm width, length (wrist to knuckles), thickness
FINGER_LEN = {'Index': 0.9, 'Middle': 1.0, 'Ring': 0.75}
MIDDLE_LEN = 0.66 * L
SEG = (0.42, 0.33, 0.25)              # share of the finger length per phalanx
SPREAD = {'Index': 7.0, 'Middle': 0.0, 'Ring': -8.0}   # degrees around the palm normal
TAPER = 0.85


def _frame(side):
    """Rest-pose hand frame: origin at the wrist, u fingers, v towards the index (thumb side), n palm normal."""
    B = fp.data.bones
    o = B[f'Hand_{side}'].head_local.copy()
    u = (B[f'Middle1_{side}'].head_local - o)
    n = Vector((0, 0, -1))
    u = (u - u.project(n)).normalized()
    v = (B[f'Index1_{side}'].head_local - B[f'Ring1_{side}'].head_local)
    v = (v - v.project(u) - v.project(n)).normalized()
    return o, u, v, n


class Cage:
    def __init__(self):
        self.bm = bmesh.new()
        self.dl = self.bm.verts.layers.deform.verify()
        self.groups = []

    def g(self, name):
        if name not in self.groups:
            self.groups.append(name)
        return self.groups.index(name)

    def weight(self, verts, pairs):
        for vtx in verts:
            d = vtx[self.dl]
            d.clear()
            for name, w in pairs:
                d[self.g(name)] = w


def _extrude_ring(cage, face, center, scale_a, scale_b, axis_a, axis_b, weights):
    """Extrude one face and place the new ring at `center`, scaled along two axes from the old face centre."""
    bm = cage.bm
    old_c = face.calc_center_median()
    res = bmesh.ops.extrude_discrete_faces(bm, faces=[face])
    nf = res['faces'][0]
    for vtx in nf.verts:
        rel = vtx.co - old_c
        a = rel.dot(axis_a)
        b = rel.dot(axis_b)
        rest = rel - axis_a * a - axis_b * b
        vtx.co = center + axis_a * a * scale_a + axis_b * b * scale_b + rest * 0.0
    cage.weight(nf.verts, weights)
    return nf


def build_hand(side, name):
    o, u, v, n = _frame(side)
    B = fp.data.bones
    cage = Cage()
    bm = cage.bm
    # --- palm cage: 3 stations along u, 4 across v, back/palm faces ----------------------
    us = (0.0, L * 0.5, L)
    vs = (-W / 2, -W / 6, W / 6, W / 2)          # vs[3] is the index / thumb side
    P = {}
    for i, uu in enumerate(us):
        for j, vv in enumerate(vs):
            for k, ww in enumerate((-T / 2, T / 2)):  # k=0 back of the hand, k=1 palm side
                co = o + u * uu + v * vv + n * ww
                if k == 1 and i == 1 and j >= 2:
                    co += n * 0.008          # soft pad on the thumb side of the palm
                if k == 0:
                    co -= n * 0.002 * (1 if 0 < j < 3 else 0)  # back almost flat
                P[i, j, k] = bm.verts.new(co)
    F = {}

    def quad(a, b, c, d, key):
        F[key] = bm.faces.new((P[a], P[b], P[c], P[d]))

    for i in range(2):
        for j in range(3):
            quad((i, j, 0), (i, j + 1, 0), (i + 1, j + 1, 0), (i + 1, j, 0), ('back', i, j))
            quad((i, j, 1), (i + 1, j, 1), (i + 1, j + 1, 1), (i, j + 1, 1), ('palm', i, j))
    for i in range(2):
        quad((i, 0, 0), (i + 1, 0, 0), (i + 1, 0, 1), (i, 0, 1), ('side_out', i))
        quad((i, 3, 0), (i, 3, 1), (i + 1, 3, 1), (i + 1, 3, 0), ('side_thumb', i))
    for j in range(3):
        quad((2, j, 0), (2, j, 1), (2, j + 1, 1), (2, j + 1, 0), ('knuckle', j))
        quad((0, j, 0), (0, j + 1, 0), (0, j + 1, 1), (0, j, 1), ('wrist', j))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    cage.weight(bm.verts, [(f'Hand_{side}', 1.0)])

    joints = {}
    # --- fingers: column 2 = Index, 1 = Middle, 0 = Ring --------------------------------
    for col, fn in ((2, 'Index'), (1, 'Middle'), (0, 'Ring')):
        face = F['knuckle', col]
        base = face.calc_center_median()
        d = Quaternion(n, math.radians(SPREAD[fn])) @ u
        side_ax = d.cross(n).normalized()
        length = MIDDLE_LEN * FINGER_LEN[fn]
        b1, b2, b3 = (f'{fn}{i}_{side}' for i in (1, 2, 3))
        cage.weight(face.verts, [(f'Hand_{side}', 0.75), (b1, 0.25)])
        j2 = base + d * length * SEG[0]
        j3 = j2 + d * length * SEG[1]
        tip = j3 + d * length * SEG[2]
        sw = 1.05                               # finger width vs. its knuckle quad
        st = 0.8                                # finger thickness vs. the palm
        f1 = _extrude_ring(cage, face, base.lerp(j2, 0.5), sw, st, side_ax, n, [(b1, 1.0)])
        f2 = _extrude_ring(cage, f1, j2, sw * 0.97, st * 0.97, side_ax, n, [(b1, 0.5), (b2, 0.5)])
        f3 = _extrude_ring(cage, f2, j3, sw * 0.97 * TAPER ** 0.5, st * 0.97 * TAPER ** 0.5, side_ax, n,
                           [(b2, 0.5), (b3, 0.5)])
        f4 = _extrude_ring(cage, f3, tip - d * 0.006, sw * TAPER, st * TAPER, side_ax, n, [(b3, 1.0)])
        _extrude_ring(cage, f4, tip + d * 0.008, sw * TAPER * 0.55, st * TAPER * 0.55, side_ax, n, [(b3, 1.0)])
        joints[fn] = (base, j2, j3, tip + d * 0.008)
    # --- thumb: low on the thumb side of the palm, turned into opposition ------------------
    face = F['side_thumb', 0]
    base = face.calc_center_median()
    td = (v * 0.55 + u * 0.55 + n * 0.62).normalized()   # out, forward and towards the palm
    tside = td.cross(n).normalized()
    tn = tside.cross(td).normalized()
    tlen = MIDDLE_LEN * 0.8
    t1, t2, t3 = (f'Thumb{i}_{side}' for i in (1, 2, 3))
    cage.weight(face.verts, [(f'Hand_{side}', 0.7), (t1, 0.3)])
    m1 = base + td * 0.022
    j2 = m1 + td * tlen * 0.45
    j3 = j2 + td * tlen * 0.35
    ttip = j3 + td * tlen * 0.22
    g1 = _extrude_ring(cage, face, m1, 1.2 * 0.75, 1.2 * 0.62, u, n, [(t1, 1.0)])
    g2 = _extrude_ring(cage, g1, j2, 0.95, 0.95, tside, tn, [(t1, 0.5), (t2, 0.5)])
    g3 = _extrude_ring(cage, g2, j3, 0.93, 0.93, tside, tn, [(t2, 0.5), (t3, 0.5)])
    g4 = _extrude_ring(cage, g3, ttip - td * 0.006, TAPER, TAPER, tside, tn, [(t3, 1.0)])
    _extrude_ring(cage, g4, ttip + td * 0.008, 0.55, 0.55, tside, tn, [(t3, 1.0)])
    joints['Thumb'] = (base, m1, j2, j3, ttip + td * 0.008)
    # --- wrist and bare forearm to the elbow ----------------------------------------------
    wrist_faces = [F['wrist', j] for j in range(3)]
    elbow = B[f'ForeArm_{side}'].head_local.copy()
    fdir = (o - elbow).normalized()
    fside = fdir.cross(n).normalized()
    fn_ = fside.cross(fdir).normalized()
    ring_c = sum((f.calc_center_median() for f in wrist_faces), Vector()) / 3
    region = wrist_faces
    stations = [  # (distance from the wrist face towards the elbow, width scale, thickness scale, weights)
        (0.03, 0.7, 0.9, [(f'Hand_{side}', 0.5), (f'ForeArm_{side}', 0.5)]),
        (0.09, 0.7, 0.95, [(f'ForeArm_{side}', 1.0)]),
        (0.30, 0.78, 1.0, [(f'ForeArm_{side}', 1.0)]),
        ((elbow - ring_c).length - 0.01, 0.82, 1.02, [(f'ForeArm_{side}', 1.0)]),
        ((elbow - ring_c).length + 0.025, 0.5, 0.6, [(f'ForeArm_{side}', 1.0)]),
    ]
    prev_c = ring_c
    prev_sw, prev_st = 1.0, 1.0
    for dist, sw, st, wts in stations:
        res = bmesh.ops.extrude_face_region(bm, geom=region)
        new_faces = [e for e in res['geom'] if isinstance(e, bmesh.types.BMFace)]
        new_verts = [e for e in res['geom'] if isinstance(e, bmesh.types.BMVert)]
        bmesh.ops.delete(bm, geom=region, context='FACES')
        c = ring_c - fdir * dist
        for vtx in new_verts:
            rel = vtx.co - prev_c
            a = rel.dot(fside)
            b = rel.dot(fn_)
            vtx.co = c + fside * a * (sw / prev_sw) + fn_ * b * (st / prev_st)
        cage.weight(new_verts, wts)
        region = new_faces
        prev_c, prev_sw, prev_st = c, sw, st
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    COLL.objects.link(ob)
    for gname in cage.groups:
        ob.vertex_groups.new(name=gname)
    sub = ob.modifiers.new('Subdivision', 'SUBSURF')
    sub.levels = 1
    sub.render_levels = 1
    bpy.context.view_layer.objects.active = ob
    for x in bpy.context.selected_objects:
        x.select_set(False)
    ob.select_set(True)
    bpy.ops.object.modifier_apply(modifier='Subdivision')
    for p in ob.data.polygons:
        p.use_smooth = True
    ob.data.materials.append(toon_material())
    ob.select_set(False)
    return ob, joints, (o, u, v, n)


def fit_bones(side, joints, frame):
    """Move the finger, thumb and socket bones of one side onto the joints of the new hand."""
    o, u, v, n = frame
    bpy.context.view_layer.objects.active = fp
    for x in bpy.context.selected_objects:
        x.select_set(False)
    fp.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    eb = fp.data.edit_bones

    def chain(names, pts):
        for nm in names:
            eb[nm].use_connect = False
        for nm, a, b in zip(names, pts, pts[1:]):
            eb[nm].head = a
            eb[nm].tail = b
            eb[nm].align_roll(-n)
        end = eb[names[-1]]
        for nm in names[1:]:
            eb[nm].use_connect = True
        return end

    for fn in FINGERS3:
        base, j2, j3, tip = joints[fn]
        last = chain([f'{fn}{i}_{side}' for i in (1, 2, 3)], [base, j2, j3, tip])
        e4 = eb[f'{fn}4_{side}']
        e4.use_connect = False
        e4.head = tip
        e4.tail = tip + (tip - j3).normalized() * 0.015
    base, m1, j2, j3, tip = joints['Thumb']
    chain([f'Thumb{i}_{side}' for i in (1, 2, 3)], [m1 - (j2 - m1) * 0.4, j2, j3, tip])
    e4 = eb[f'Thumb4_{side}']
    e4.use_connect = False
    e4.head = tip
    e4.tail = tip + (tip - j3).normalized() * 0.015
    so = eb[f'hand_{side}_socket']
    c = o + u * (L * 0.55)
    so.head = c + n * (T / 2 + 0.012)
    so.tail = so.head + u * 0.05
    so.align_roll(n)
    bpy.ops.object.mode_set(mode='OBJECT')


def toon_material():
    """Flat toon skin: Diffuse -> Shader to RGB -> 3-step constant ramp, times the skin colour (one input)."""
    name = 'Mat_Peau_Toon'
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    col = nt.nodes.new('ShaderNodeRGB')
    col.label = 'Couleur peau'
    col.outputs[0].default_value = bpy.data.materials['Mat_Peau'].diffuse_color
    dif = nt.nodes.new('ShaderNodeBsdfDiffuse')
    dif.inputs['Color'].default_value = (1, 1, 1, 1)
    s2r = nt.nodes.new('ShaderNodeShaderToRGB')
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.interpolation = 'CONSTANT'
    els = ramp.color_ramp.elements
    els[0].position = 0.0
    els[0].color = (0.55, 0.55, 0.55, 1)
    els[1].position = 0.6
    els[1].color = (0.78, 0.78, 0.78, 1)
    e3 = els.new(1.05)
    e3.color = (1, 1, 1, 1)
    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.blend_type = 'MULTIPLY'
    mix.inputs['Factor'].default_value = 1.0
    emi = nt.nodes.new('ShaderNodeEmission')
    nt.links.new(dif.outputs[0], s2r.inputs[0])
    nt.links.new(s2r.outputs['Color'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], mix.inputs['A'])
    nt.links.new(col.outputs[0], mix.inputs['B'])
    nt.links.new(mix.outputs['Result'], emi.inputs['Color'])
    nt.links.new(emi.outputs[0], out.inputs['Surface'])
    for i, node in enumerate((dif, s2r, ramp, col, mix, emi, out)):
        node.location = (i * 220 - 600, 0)
    m.diffuse_color = bpy.data.materials['Mat_Peau'].diffuse_color
    return m


def attach(ob):
    ob.parent = fp
    ob.matrix_parent_inverse = Matrix.Identity(4)
    ob.matrix_basis = Matrix.Identity(4)
    mod = ob.modifiers.new('Armature', 'ARMATURE')
    mod.object = fp


def build(sides='LR', name='Apprenti_FP_Mains_v3'):
    """Build the given sides, fit the bones and return the (joined) hand object."""
    objs = []
    for side in sides:
        ob, joints, frame = build_hand(side, f'{name}_{side}')
        fit_bones(side, joints, frame)
        attach(ob)
        objs.append(ob)
    if len(objs) == 1:
        objs[0].name = name
        return objs[0]
    for x in bpy.context.selected_objects:
        x.select_set(False)
    for ob in objs:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    objs[0].name = name
    objs[0].data.name = name
    objs[0].select_set(False)
    return objs[0]


# --- upper arms ----------------------------------------------------------------------------------
# The bare forearm tube stops 5-6 cm past the elbow, and UpperArm_L/R had no vertex, so on long
# reaches (stir, punch, throw, drink) the open end of the forearm showed as a cut stump. add_upper_arms()
# adds a skin tube per side along UpperArm, from the shoulder joint to 3 cm inside the forearm's elbow
# end (the overlap hides the joint when the elbow bends), weighted to UpperArm with a soft 2-ring blend
# into ForeArm at the elbow, capped at the shoulder end (out of frame).
UPPER_SEG = 12


def add_upper_arms(name='Apprenti_FP_Mains', r_elbow=0.046, r_shoulder=0.054):
    import bmesh
    ob = bpy.data.objects[name]
    fp = bpy.data.objects['Apprenti_FP']
    to_local = ob.matrix_world.inverted() @ fp.matrix_world      # armature space -> mesh space
    B = fp.data.bones
    me = ob.data
    for side in 'LR':
        gname = f'UpperArm_{side}'
        g_up = ob.vertex_groups.get(gname) or ob.vertex_groups.new(name=gname)
        g_fa = ob.vertex_groups[f'ForeArm_{side}']
        old = [v.index for v in me.vertices if any(x.group == g_up.index and x.weight > 0.5 for x in v.groups)]
        if old:                                   # rebuild: drop the previous tube
            bm = bmesh.new()
            bm.from_mesh(me)
            bm.verts.ensure_lookup_table()
            bmesh.ops.delete(bm, geom=[bm.verts[i] for i in old], context='VERTS')
            bm.to_mesh(me)
            bm.free()
        h, t = B[gname].head_local, B[gname].tail_local
        ax = (t - h).normalized()
        side_v = ax.cross(Vector((0, 0, 1))).normalized()
        up_v = side_v.cross(ax).normalized()
        L = (t - h).length
        # ring positions along the bone, 0 = shoulder; the last two sit inside the forearm tube
        rings = [(-0.01, 0.0), (0.2, 0.0), (0.45, 0.0), (0.7, 0.0), (0.88, 0.25), (1.0 + 0.03 / L, 0.6)]
        bm = bmesh.new()
        bm.from_mesh(me)
        dl = bm.verts.layers.deform.verify()
        loops = []
        for u, fa_w in rings:
            r = r_shoulder + (r_elbow - r_shoulder) * min(max(u, 0.0), 1.0)
            c = h + ax * (u * L)
            ring = []
            for j in range(UPPER_SEG):
                a = 2 * math.pi * j / UPPER_SEG
                p = c + (side_v * math.cos(a) + up_v * math.sin(a) * 0.9) * r
                v = bm.verts.new(to_local @ p)
                v[dl][g_up.index] = 1.0 - fa_w
                if fa_w:
                    v[dl][g_fa.index] = fa_w
                ring.append(v)
            loops.append(ring)
        for r0, r1 in zip(loops, loops[1:]):
            for j in range(UPPER_SEG):
                bm.faces.new((r0[j], r0[(j + 1) % UPPER_SEG], r1[(j + 1) % UPPER_SEG], r1[j]))
        cap = bm.faces.new(list(reversed(loops[0])))
        new_faces = [f for f in bm.faces if any(v in loops[0] or v in loops[-1] or any(v in r for r in loops) for v in f.verts)]
        bmesh.ops.recalc_face_normals(bm, faces=new_faces)
        for f in new_faces:
            f.smooth = True
        bm.to_mesh(me)
        bm.free()
    me.update()
    return {s: sum(1 for v in me.vertices for x in v.groups
                   if ob.vertex_groups[x.group].name == f'UpperArm_{s}' and x.weight > 0) for s in 'LR'}
