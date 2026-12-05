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


# --- shoulders and upper arms -----------------------------------------------------------------------
# First version: the shoulder joints sat 29 cm in front of the eye and the arm had no upper-arm skin, then
# a separate upper-arm tube overlapped the closed elbow end of the forearm, which showed as two nested
# pipes at 90 degrees (fp_stir) and a sharp kink (fp_drink).
#
# Now the upper arm is longer (UPPER_LEN) and, in the rest pose, continues the forearm almost in a straight
# line (set_shoulders()), so the arm is one straight tube at rest and the elbow helpers below have a clean
# hinge. In the animation the shoulder joint is moved back beside and under the eye, out of the picture
# (SHOULDER_POSE_R in apprenti_fp_anim.py, applied through the Shoulder bones' location): the upper
# arm comes forward from under the side of the camera to the elbow, the way a first-person arm reads,
# and the elbow stays open (about 100-150 degrees) instead of folded.
# weld_upper_arms() removes the forearm's closed elbow end and grows the upper arm out of the forearm's
# own edge ring: one continuous skin from the wrist to the shoulder, four edge loops round the elbow.
UPPER_LEN = 0.385
# (the posed shoulder joint, SHOULDER_POSE_R, lives in apprenti_fp_anim.py)
ARM_SEG = 16


def set_shoulders(length=UPPER_LEN, bend=8.0):
    fp = bpy.data.objects['Apprenti_FP']
    vl = bpy.context.view_layer
    hidden = fp.hide_get()
    fp.hide_set(False)
    for o in bpy.context.selected_objects:
        o.select_set(False)
    vl.objects.active = fp
    fp.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    eb = fp.data.edit_bones
    for side in 'RL':
        ua, sh, fa = eb[f'UpperArm_{side}'], eb[f'Shoulder_{side}'], eb[f'ForeArm_{side}']
        fax = (fa.tail - fa.head).normalized()
        # a perfectly straight chain gives the IK no bend to start from (the arm stayed locked straight):
        # tilt the upper arm `bend` degrees so the elbow already bends a little towards the poles (down, back)
        k = Vector((0, 0.3, 1.0))
        k = (k - fax * k.dot(fax)).normalized()
        d = (fax * math.cos(math.radians(bend)) - k * math.sin(math.radians(bend))).normalized()
        j = fa.head - d * length
        roll_ref = fa.matrix.to_3x3().col[2].copy()       # same roll as the forearm: a straight, untwisted chain
        ua.head = j
        ua.tail = fa.head
        ua.align_roll(roll_ref)
        sh.tail = j
    bpy.ops.object.mode_set(mode='OBJECT')
    fp.select_set(False)
    fp.hide_set(hidden)


def _smooth(t):
    t = min(max(t, 0.0), 1.0)
    return t * t * (3 - 2 * t)


def ramp_w(t, half=0.06):
    """ForeArm weight at t metres along the arm from the elbow (forearm side positive): 0.5 on the joint."""
    return _smooth((t + half) / (2 * half))


def weld_upper_arms(name='Apprenti_FP_Mains', cut=-0.012, r_elbow=0.044, r_shoulder=0.056):
    import bmesh
    ob = bpy.data.objects[name]
    fp = bpy.data.objects['Apprenti_FP']
    to_arm = fp.matrix_world.inverted() @ ob.matrix_world
    to_mesh = to_arm.inverted()
    B = fp.data.bones
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    dl = bm.verts.layers.deform.verify()
    for side in 'LR':
        g_up = (ob.vertex_groups.get(f'UpperArm_{side}') or ob.vertex_groups.new(name=f'UpperArm_{side}')).index
        g_fa = ob.vertex_groups[f'ForeArm_{side}'].index
        g_hand = ob.vertex_groups[f'Hand_{side}'].index
        elbow = B[f'ForeArm_{side}'].head_local
        fax = (B[f'ForeArm_{side}'].tail_local - elbow).normalized()
        shoulder = B[f'UpperArm_{side}'].head_local
        uax = (elbow - shoulder).normalized()               # shoulder -> elbow
        L = (elbow - shoulder).length

        def along(v):
            return (to_arm @ v.co - elbow).dot(fax)

        def radial(v):
            p = to_arm @ v.co - elbow
            return (p - fax * p.dot(fax)).length
        # 1. drop the previous upper-arm tube and the forearm's closed elbow end
        old = [v for v in bm.verts if v[dl].get(g_up, 0) > 0.3 and v[dl].get(g_hand, 0) == 0]
        end = [v for v in bm.verts if v[dl].get(g_fa, 0) > 0.5 and v[dl].get(g_hand, 0) == 0
               and along(v) < cut and radial(v) < 0.08]
        bmesh.ops.delete(bm, geom=old + end, context='VERTS')
        # 2. the open edge ring left on the forearm
        edges = [e for e in bm.edges if e.is_boundary and all(abs(along(v)) < 0.05 and radial(v) < 0.08 for v in e.verts)]
        # 3. new rings: four round the elbow, then along the upper arm to the shoulder (capped there)
        side_v = uax.cross(Vector((0, 0, 1))).normalized()
        up_v = side_v.cross(uax).normalized()
        # (distance back from the elbow: metres for the four elbow loops, fraction of the bone after)
        stations = [0.03, 0.055, 0.085, 0.13, 0.30, 0.55, 0.8, 1.02]
        rings = []
        for i, s in enumerate(stations):
            dist = s if i < 4 else L * s
            w_up = 1 - ramp_w(-dist)
            c = elbow - uax * dist
            k = min(dist / L, 1.0)
            r = r_elbow + (r_shoulder - r_elbow) * k
            ring = []
            for j in range(ARM_SEG):
                a = 2 * math.pi * j / ARM_SEG
                v = bm.verts.new(to_mesh @ (c + (side_v * math.cos(a) + up_v * math.sin(a) * 0.92) * r))
                v[dl][g_up] = w_up
                if w_up < 1:
                    v[dl][g_fa] = 1 - w_up
                ring.append(v)
            rings.append(ring)
        made = []
        for r0, r1 in zip(rings, rings[1:]):
            for j in range(ARM_SEG):
                made.append(bm.faces.new((r0[j], r0[(j + 1) % ARM_SEG], r1[(j + 1) % ARM_SEG], r1[j])))
        made.append(bm.faces.new(list(reversed(rings[-1]))))
        # 4. bridge the forearm ring to the first elbow loop
        first = [e for e in bm.edges if all(v in rings[0] for v in e.verts)]
        br = bmesh.ops.bridge_loops(bm, edges=edges + first, use_pairs=False, use_cyclic=False)
        made += br['faces']
        # the forearm's inner end cap leaves a ring of bare edges once its faces are gone
        bmesh.ops.delete(bm, geom=[e for e in bm.edges if not e.link_faces], context='EDGES')
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_edges], context='VERTS')
        # 4a. the bare forearm had only one edge loop between the elbow and the wrist ring: add three, so
        # the forearm's twist helpers (at 1/3 and 2/3 of it) each get their own ring and the twist is spread
        # over 2-3 cm steps instead of one 5 cm band
        fa_faces = [f for f in bm.faces
                    if all(v[dl].get(g_fa, 0) > 0 or v[dl].get(g_up, 0) > 0 for v in f.verts)
                    and all(-0.02 < along(v) < 0.13 and radial(v) < 0.08 for v in f.verts)]
        for cut_t in (0.03, 0.055, 0.10):
            geom = set(fa_faces)
            for f in fa_faces:
                geom.update(f.edges)
                geom.update(f.verts)
            res = bmesh.ops.bisect_plane(bm, geom=list(geom), dist=1e-5,
                                         plane_co=to_mesh @ (elbow + fax * cut_t),
                                         plane_no=(to_mesh.to_3x3() @ fax).normalized())
            fa_faces = [f for f in bm.faces
                        if all(v[dl].get(g_fa, 0) > 0 or v[dl].get(g_up, 0) > 0 for v in f.verts)
                        and all(-0.02 < along(v) < 0.13 and radial(v) < 0.08 for v in f.verts)]
        # 4b. the forearm tube is a flat oval (3.0 x 4.7 cm radii) narrower in the middle than at the wrist
        # and the elbow: inflate it to a round section (5 cm at the elbow, 4.4 cm towards the wrist, never
        # thinner than it was) so the arm reads as one smooth cylinder from the wrist to the shoulder
        new_rings = {v for r in rings for v in r}
        fa_len = (B[f'ForeArm_{side}'].tail_local - elbow).length
        for v in bm.verts:
            # the wrist rings (ForeArm + Hand) too, or the forearm steps down where the inflation stops;
            # palm and fingers (any other group) stay as they are
            if v in new_rings or v[dl].get(g_fa, 0) <= 0 or set(v[dl].keys()) - {g_fa, g_up, g_hand}:
                continue
            t = along(v)
            p = to_arm @ v.co - elbow
            rv = p - fax * p.dot(fax)
            if not (-0.02 < t < fa_len) or rv.length > 0.08 or rv.length < 1e-4:
                continue
            k = 1 - _smooth((t - (fa_len - 0.06)) / 0.05)     # fades out just before the wrist
            target = max(rv.length, r_elbow + (0.044 - r_elbow) * _smooth(max(t, 0.0) / fa_len))
            rv2 = rv.normalized() * (rv.length + (target - rv.length) * k)
            v.co = to_mesh @ (elbow + fax * p.dot(fax) + rv2)
        # 5. the same weight ramp on the forearm side of the joint
        new = {v for r in rings for v in r}
        for v in bm.verts:
            if (v not in new and v[dl].get(g_fa, 0) > 0 and v[dl].get(g_hand, 0) == 0 and radial(v) < 0.08
                    and along(v) < 0.06):
                w_fa = ramp_w(along(v))
                v[dl][g_fa] = w_fa
                v[dl][g_up] = 1 - w_fa
        bmesh.ops.recalc_face_normals(bm, faces=made)
        for f in made:
            f.smooth = True
    bm.to_mesh(me)
    bm.free()
    me.update()
    return {s: sum(1 for v in me.vertices for x in v.groups
                   if ob.vertex_groups[x.group].name == f'UpperArm_{s}' and x.weight > 0.5) for s in 'LR'}

# --- elbow and twist helpers -----------------------------------------------------------------------
# With plain two-bone skinning a bent elbow loses thickness on the joint, and the forearm carries the
# whole twist of the hand against the upper arm (IK roll plus the "Forearm roll" helper: 120 degrees at
# rest, up to 224 holding the vial), so blending it with the upper arm wrung the arm like a sweet wrapper.
# add_elbows() adds deforming helpers, all keyed by apprenti_fp_anim.bake_arm_twist():
#   UpperArmTwist1/2   children of UpperArm at 1/3 and 2/3 of it;
#   Elbow_L/R          child of UpperArm on the joint, swings half-way towards the forearm (Damped Track):
#                      the joint ring turns half-way, the bend stays round;
#   ForeArmBase_L/R    child of UpperArm on the joint, swings fully onto the forearm (Damped Track);
#   ForeArmTwist1/2    children of ForeArmBase at 1/3 and 2/3 of the forearm.
# The forearm's twist T (measured against the swing-only forearm frame) is spread over the whole arm by
# arc length, from 0 at the shoulder to T at the wrist (TWIST_SHARES in apprenti_fp_anim.py): with the
# skin weighted UpperArm -> UpperArmTwist1 -> UpperArmTwist2 -> Elbow -> ForeArmBase -> ForeArmTwist1 ->
# ForeArmTwist2 -> ForeArm, two neighbouring bones never differ by more than about 50 degrees, and a
# round tube twisted that gently keeps its section (the twist itself does not show on a round arm).
# The glTF export samples the evaluated pose, so the helpers' motion is baked into every clip like the
# IK result (three.js only sees the extra joints, no constraint).
ELBOW_HALF = 0.09      # metres on each side of the joint covered by the Elbow weight
TWISTS = ((1, 1 / 3), (2, 2 / 3))


def add_elbows():
    fp = bpy.data.objects['Apprenti_FP']
    vl = bpy.context.view_layer
    hidden = fp.hide_get()
    fp.hide_set(False)
    for o in bpy.context.selected_objects:
        o.select_set(False)
    vl.objects.active = fp
    fp.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    eb = fp.data.edit_bones
    for side in 'LR':
        fa, ua = eb[f'ForeArm_{side}'], eb[f'UpperArm_{side}']
        d = (fa.tail - fa.head).normalized()
        du = (ua.tail - ua.head).normalized()
        specs = [(f'Elbow_{side}', fa.head, d, 0.05, fa.roll, f'UpperArm_{side}'),
                 (f'ForeArmBase_{side}', fa.head, d, fa.length, fa.roll, f'UpperArm_{side}')]
        specs += [(f'ForeArmTwist{i}_{side}', fa.head + d * fa.length * f, d, 0.04, fa.roll, f'ForeArmBase_{side}')
                  for i, f in TWISTS]
        specs += [(f'UpperArmTwist{i}_{side}', ua.head + du * ua.length * f, du, 0.04, ua.roll, f'UpperArm_{side}')
                  for i, f in TWISTS]
        for name, head, axis, length, roll, parent in specs:
            b = eb.get(name) or eb.new(name)
            b.head = head
            b.tail = head + axis * length
            b.roll = roll
            b.parent = eb[parent]
            b.use_connect = False
            b.use_deform = True
    bpy.ops.object.mode_set(mode='OBJECT')
    for side in 'LR':
        for name, infl in ((f'Elbow_{side}', 0.5), (f'ForeArmBase_{side}', 1.0)):
            pb = fp.pose.bones[name]
            pb.rotation_mode = 'QUATERNION'
            for old in list(pb.constraints):
                pb.constraints.remove(old)
            # swing only, on top of the keyed twist (a Copy Rotation of the forearm's local rotation
            # flipped by 180 degrees whenever that rotation, bend plus roll, passed 180)
            c = pb.constraints.new('DAMPED_TRACK')
            c.name = 'Track forearm'
            c.target = fp
            c.subtarget = f'ForeArm_{side}'
            c.head_tail = 1.0
            c.track_axis = 'TRACK_Y'
            c.influence = infl
        for i, _ in TWISTS:
            for name in (f'ForeArmTwist{i}_{side}', f'UpperArmTwist{i}_{side}'):
                pb = fp.pose.bones[name]
                pb.rotation_mode = 'QUATERNION'
                for old in list(pb.constraints):
                    pb.constraints.remove(old)
    fp.select_set(False)
    fp.hide_set(hidden)


def _chain_weights(u, keys):
    """Piecewise-linear weights over `keys` placed evenly on u in [0, 1]."""
    u = min(max(u, 0.0), 1.0) * (len(keys) - 1)
    i = min(int(u), len(keys) - 2)
    f = u - i
    return {keys[i]: 1 - f, keys[i + 1]: f}


def weight_elbows(name='Apprenti_FP_Mains', half=ELBOW_HALF):
    """Skin along each arm: UpperArm -> UpperArmTwist1/2 -> Elbow -> ForeArmBase -> ForeArmTwist1/2 -> ForeArm."""
    ob = bpy.data.objects[name]
    fp = bpy.data.objects['Apprenti_FP']
    to_arm = fp.matrix_world.inverted() @ ob.matrix_world
    B = fp.data.bones
    me = ob.data
    out = {}
    for side in 'LR':
        names = ('UpperArm', 'UpperArmTwist1', 'UpperArmTwist2', 'Elbow', 'ForeArmBase', 'ForeArmTwist1',
                 'ForeArmTwist2', 'ForeArm', 'Hand')
        g = {k: (ob.vertex_groups.get(f'{k}_{side}') or ob.vertex_groups.new(name=f'{k}_{side}')) for k in names}
        elbow = B[f'ForeArm_{side}'].head_local
        fa_len = B[f'ForeArm_{side}'].length
        ua_len = B[f'UpperArm_{side}'].length
        fax = (B[f'ForeArm_{side}'].tail_local - elbow).normalized()
        uax = (elbow - B[f'UpperArm_{side}'].head_local).normalized()
        arm = {g[k].index for k in names[:8]}
        n = 0
        for v in me.vertices:
            gs = {x.group: x.weight for x in v.groups if x.weight > 1e-4}
            if not (arm & set(gs)):
                continue
            # wrist rings share ForeArm with Hand: keep the Hand part, spread only the forearm part over the
            # twist chain (skipping them left all of the forearm's twist to one 5 cm band)
            keep = {}
            if g['Hand'].index in gs:
                if set(gs) - arm - {g['Hand'].index}:
                    continue                       # fingers / palm: untouched
                keep = {'Hand': gs[g['Hand'].index]}
            share = 1 - sum(keep.values())
            p = to_arm @ v.co - elbow
            if p.dot(fax) >= 0:
                t, ax = p.dot(fax), fax
            else:
                t, ax = p.dot(uax), uax
            if keep and t < 0.12:                  # Hand weight interpolated onto the new forearm loops
                keep, share = {}, 1.0
            if (p - ax * p.dot(ax)).length > 0.09:
                continue
            w_el = 1 - _smooth(abs(t) / half)
            rest = 1 - w_el
            w = {'Elbow': w_el}
            if t < 0:
                chain = _chain_weights(1 + t / ua_len, ('UpperArm', 'UpperArmTwist1', 'UpperArmTwist2', 'Elbow'))
            else:
                chain = _chain_weights(t / fa_len, ('ForeArmBase', 'ForeArmTwist1', 'ForeArmTwist2', 'ForeArm'))
            for k, x in chain.items():
                w[k] = w.get(k, 0) + rest * x
            w = {k: x * share for k, x in w.items()}
            w.update(keep)
            for k in names:
                g[k].remove([v.index])
            for k, x in w.items():
                if x > 1e-4:
                    g[k].add([v.index], x, 'REPLACE')
            n += 1
        out[side] = n
    return out
