"""Grimoire held by the POV hands (the player's notebook): model and bones.

Run inside Blender with apprenti.blend open, after apprenti_fp_anim.py (it uses `fp`). build() adds the
grimoire bones to the Apprenti_FP armature and the grimoire meshes as children of it (skinned with an
Armature modifier), so they export in apprenti_fp.glb with the arms and play in the same clips.

Book space (metres): u to the right, v up along the page height, w out of the pages towards the reader.
The origin is on the spine, at mid-height, in the plane of the pages. Each bone uses the same axes
(bone X = u, Y = v, Z = w), so every hinge is a rotation about the bone's local Y axis.

Bones (all deform, so they are exported):
  book_socket        parent FP_Root: carries the whole book (the clips animate it; the hands follow it)
  Grimoire_CoverL    front cover + left page block + Grimoire_PageL (hinge on the spine; 180 deg = closed)
  Grimoire_CoverR    back cover + right page block + Grimoire_PageR + strap
  Grimoire_Spine     middle of the spine (keyed at half the opening so the closed spine stays round)
  Grimoire_Flip1/2   the page being turned (two segments so it bends), hidden (scale 0) outside fp_book_flip
  Grimoire_Clasp1/2  the leather strap and its brass clasp, folded over the front cover when closed
The rest pose puts the book out of frame below the camera.
"""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

COVER_W, COVER_H, COVER_T = 0.18, 0.25, 0.004      # one cover: 18 x 25 cm, open book 36 cm
BLOCK_T = 0.012                                     # page block thickness on each side
PAGE_U0, PAGE_U1, PAGE_H = 0.008, 0.172, 0.234      # page area on each side (UV 0-1 over it)
FLIP_W = 0.0015                                     # the turning page floats 1.5 mm over the page
STRAP_W, STRAP_T = 0.04, 0.003
STRAP1 = 2 * (BLOCK_T + COVER_T)                    # first strap segment = closed book thickness
STRAP2 = 0.036
REST = Matrix.Translation((0, 0.30, -0.62)) @ Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
BOOK_BONES = ('book_socket', 'Grimoire_CoverL', 'Grimoire_CoverR', 'Grimoire_Spine', 'Grimoire_Flip1',
              'Grimoire_Flip2', 'Grimoire_Clasp1', 'Grimoire_Clasp2')
MESHES = ('Grimoire', 'Grimoire_PageL', 'Grimoire_PageR', 'Grimoire_PageFlip', 'Grimoire_PageFlipBack')
HERE = bpy.path.abspath('//')

# muted toon palette (base colours, exported as is; the toon ramp is rebuilt in three.js)
COLOURS = {
    'Cuir': (0.30, 0.11, 0.07, 1),       # oxblood leather
    'Laiton': (0.78, 0.52, 0.14, 1),     # dull brass
    'Tranche': (0.86, 0.78, 0.60, 1),    # page edges
    'Page': (0.94, 0.88, 0.72, 1),       # parchment
}


def B(u, v, w):
    """Book space -> armature space at the rest pose."""
    return REST @ Vector((u, v, w))


# --- bones ---------------------------------------------------------------------------------------
def build_bones():
    bpy.context.view_layer.objects.active = fp
    for o in bpy.context.selected_objects:
        o.select_set(False)
    fp.hide_set(False)
    fp.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    eb = fp.data.edit_bones
    for n in BOOK_BONES:
        if n in eb:
            eb.remove(eb[n])
    rot = REST.to_3x3()

    def bone(name, parent, head, length):
        b = eb.new(name)
        b.head = (0, 0, 0)
        b.tail = (0, length, 0)
        b.matrix = Matrix.Translation(B(*head)) @ rot.to_4x4()
        b.parent = eb[parent]
        b.use_deform = True
        return b

    h = COVER_H / 2
    bone('book_socket', 'FP_Root', (0, 0, 0), 0.06)
    bone('Grimoire_CoverL', 'book_socket', (0, -h, 0), COVER_H)
    bone('Grimoire_CoverR', 'book_socket', (0, -h, 0), COVER_H)
    bone('Grimoire_Spine', 'book_socket', (0, -h, 0), COVER_H)
    bone('Grimoire_Flip1', 'book_socket', (0, -PAGE_H / 2, FLIP_W), PAGE_H)
    bone('Grimoire_Flip2', 'Grimoire_Flip1', ((PAGE_U0 + PAGE_U1) / 2, -PAGE_H / 2, FLIP_W), PAGE_H)
    sw = -BLOCK_T - COVER_T + STRAP_T / 2
    bone('Grimoire_Clasp1', 'Grimoire_CoverR', (COVER_W, -STRAP_W / 2, sw), STRAP_W)
    bone('Grimoire_Clasp2', 'Grimoire_Clasp1', (COVER_W + STRAP1, -STRAP_W / 2, sw), STRAP_W)
    bpy.ops.object.mode_set(mode='OBJECT')
    for n in BOOK_BONES:
        pb = fp.pose.bones[n]
        pb.rotation_mode = 'QUATERNION'


# --- materials -------------------------------------------------------------------------------------
def toon(name, colour, image=None):
    """Same flat 3-step toon set-up as Mat_Peau_Toon, with an optional image (the review text pages)."""
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    if image:
        col = nt.nodes.new('ShaderNodeTexImage')
        col.image = image
        col.interpolation = 'Cubic'
    else:
        col = nt.nodes.new('ShaderNodeRGB')
        col.outputs[0].default_value = colour
    dif = nt.nodes.new('ShaderNodeBsdfDiffuse')
    s2r = nt.nodes.new('ShaderNodeShaderToRGB')
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.interpolation = 'CONSTANT'
    els = ramp.color_ramp.elements
    lo, mid = (0.80, 0.92) if image else (0.62, 0.82)   # pages stay bright so the text reads
    els[0].position, els[0].color = 0.0, (lo, lo, lo, 1)
    els[1].position, els[1].color = 0.6, (mid, mid, mid, 1)
    els.new(1.05).color = (1, 1, 1, 1)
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
    m.diffuse_color = colour
    return m


def plain(name, colour):
    """Matte material exported in the glb (base colour only)."""
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = colour
    bsdf.inputs['Roughness'].default_value = 1.0
    bsdf.inputs['Metallic'].default_value = 0.0
    m.diffuse_color = colour
    return m


def materials():
    """{exported material: viewport toon material}; export_glb swaps the toon ones back to the plain ones."""
    swap = {}
    for key, c in COLOURS.items():
        swap[f'Mat_Grimoire_{key}'] = f'Mat_Grimoire_{key}_Toon'
        plain(f'Mat_Grimoire_{key}', c)
        toon(f'Mat_Grimoire_{key}_Toon', c)
    # review pages with placeholder text (grimoire/page_test_*.png); the game draws its own texture
    for side in 'LR':
        path = HERE + f'grimoire/page_test_{side}.png'
        img = bpy.data.images.get(f'page_test_{side}.png') or bpy.data.images.load(path)
        toon(f'Mat_Grimoire_Page{side}_Test', COLOURS['Page'], img)
    return swap


# --- meshes ----------------------------------------------------------------------------------------
def _box(bm, groups, u0, u1, v0, v1, w0, w1, group, mat, dl=None):
    verts = [bm.verts.new(B(u, v, w)) for u in (u0, u1) for v in (v0, v1) for w in (w0, w1)]
    bm.verts.ensure_lookup_table()
    faces = ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3))
    for f in faces:
        face = bm.faces.new([verts[i] for i in f])
        face.material_index = mat
    for v in verts:
        groups.append((v, group))
    return verts


def _new_object(name, bm, groups, mats, smooth=False):
    me = bpy.data.meshes.get(name)
    if me:
        bpy.data.meshes.remove(me)
    me = bpy.data.meshes.new(name)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    idx = {v: i for i, v in enumerate(bm.verts)}
    weights = [(idx[v], g) for v, g in groups]
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = smooth
    for m in mats:
        me.materials.append(bpy.data.materials[m])
    ob = bpy.data.objects.get(name)
    if ob:
        bpy.data.objects.remove(ob)
    ob = bpy.data.objects.new(name, me)
    bpy.data.collections['Apprenti_FP'].objects.link(ob)
    ob.parent = fp
    ob.matrix_parent_inverse = Matrix.Identity(4)
    ob.matrix_basis = Matrix.Identity(4)
    for i, g in weights:
        if isinstance(g, str):
            g = ((g, 1.0),)
        for gn, w in g:
            vg = ob.vertex_groups.get(gn) or ob.vertex_groups.new(name=gn)
            vg.add([i], w, 'REPLACE')
    mod = ob.modifiers.new('Armature', 'ARMATURE')
    mod.object = fp
    return ob


def build_book():
    """Covers, spine, page blocks, emblem, corners and the strap with its clasp, in one object."""
    bm = bmesh.new()
    g = []
    h = COVER_H / 2
    cw0, cw1 = -BLOCK_T - COVER_T, -BLOCK_T
    ph = PAGE_H / 2
    CUIR, TRANCHE, LAITON = 0, 1, 2
    for s, grp in ((-1, 'Grimoire_CoverL'), (1, 'Grimoire_CoverR')):
        u0, u1 = sorted((s * 0.004, s * COVER_W))
        _box(bm, g, u0, u1, -h, h, cw0, cw1, grp, CUIR)
        p0, p1 = sorted((s * PAGE_U0, s * (PAGE_U1 + 0.002)))
        _box(bm, g, p0, p1, -ph - 0.002, ph + 0.002, cw1, -0.0004, grp, TRANCHE)
        # brass corners on the outer face, at the free edge
        for v in (-h, h - 0.026):
            c0, c1 = sorted((s * (COVER_W - 0.026), s * (COVER_W + 0.0015)))
            _box(bm, g, c0, c1, v - (0.0015 if v < 0 else 0), v + 0.026 + (0.0015 if v > 0 else 0),
                 cw0 - 0.0015, cw0 + 0.001, grp, LAITON)
    # spine: three columns, the middle one on Grimoire_Spine (half the opening) so the closed spine is round
    cols = ((-0.006, 'Grimoire_CoverL'), (0.0, 'Grimoire_Spine'), (0.006, 'Grimoire_CoverR'))
    ring = []
    for u, grp in cols:
        col = []
        for v in (-h, h):
            for w in (cw0, cw1):
                vv = bm.verts.new(B(u, v, w))
                g.append((vv, grp))
                col.append(vv)
        ring.append(col)
    for a, b in zip(ring, ring[1:]):
        for i, j in ((0, 1), (1, 3), (3, 2), (2, 0)):
            f = bm.faces.new((a[i], b[i], b[j], a[j]))
            f.material_index = CUIR
    for col in (ring[0], ring[-1]):
        bm.faces.new((col[0], col[1], col[3], col[2])).material_index = CUIR
    # emblem on the front cover (outer face of the left cover): a brass diamond with a small round boss
    cu = -COVER_W / 2
    for k, (r, t) in enumerate(((0.045, 0.002), (0.016, 0.0045))):
        n = 4 if k == 0 else 10
        top, bot = [], []
        for i in range(n):
            a = 2 * math.pi * i / n + (0 if k == 0 else 0.3)
            for lst, w in ((top, cw0 - t), (bot, cw0 + 0.0005)):
                vv = bm.verts.new(B(cu + r * 0.75 * math.cos(a), r * math.sin(a), w))
                g.append((vv, 'Grimoire_CoverL'))
                lst.append(vv)
        bm.faces.new(top).material_index = LAITON
        bm.faces.new(list(reversed(bot))).material_index = LAITON
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((top[i], bot[i], bot[j], top[j])).material_index = LAITON
    # strap (leather, two segments) and the clasp plate on its end
    sw0, sw1 = cw0, cw0 + STRAP_T
    seg1 = _box(bm, g, COVER_W - 0.012, COVER_W + STRAP1, -STRAP_W / 2, STRAP_W / 2, sw0 - 0.0006, sw1 - 0.0006,
                'Grimoire_Clasp1', CUIR)
    for vv in seg1[:4]:  # the root of the strap stays on the cover
        g.append((vv, 'Grimoire_CoverR'))
    _box(bm, g, COVER_W + STRAP1, COVER_W + STRAP1 + STRAP2, -STRAP_W / 2, STRAP_W / 2, sw0 - 0.0006,
         sw1 - 0.0006, 'Grimoire_Clasp2', CUIR)
    _box(bm, g, COVER_W + STRAP1 + 0.008, COVER_W + STRAP1 + STRAP2 + 0.004, -STRAP_W / 2 - 0.006,
         STRAP_W / 2 + 0.006, sw0 - 0.002, sw1 + 0.0015, 'Grimoire_Clasp2', LAITON)
    # a vertex can only take its last group here: rebuild the list so each vertex keeps one group
    last = {}
    for vv, grp in g:
        last[vv] = grp
    g = list(last.items())
    ob = _new_object('Grimoire', bm, g, ['Mat_Grimoire_Cuir_Toon', 'Mat_Grimoire_Tranche_Toon', 'Mat_Grimoire_Laiton_Toon'])
    return ob


def _page(name, u0, u1, w, groups_of_u, mat, flip_back=False, segs=1):
    """Flat page with UVs over the full 0-1 square (u = left to right as read, v = bottom to top)."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new('UVMap')
    ph = PAGE_H / 2
    us = [u0 + (u1 - u0) * i / segs for i in range(segs + 1)]
    rows = []
    g = []
    st = {}
    for i, u in enumerate(us):
        row = []
        for j, v in enumerate((-ph, ph)):
            vv = bm.verts.new(B(u, v, w))
            g.append((vv, groups_of_u(u)))
            # the back of the turning page is read from the other side once turned over: mirrored in s
            st[vv] = ((1 - i / segs) if flip_back else i / segs, j)
            row.append(vv)
        rows.append(row)
    for i in range(segs):
        a, b = rows[i], rows[i + 1]
        f = bm.faces.new((a[0], b[0], b[1], a[1]))
        for lp in f.loops:
            lp[uv].uv = st[lp.vert]
    ob = _new_object(name, bm, g, [mat])
    # make the normals face the reader (or away from him for the back of the turning page)
    me = ob.data
    want = REST.to_3x3() @ Vector((0, 0, -1 if flip_back else 1))
    if me.polygons[0].normal.dot(want) < 0:
        me.flip_normals()
    return ob


def build_pages():
    obs = [
        _page('Grimoire_PageL', -PAGE_U1, -PAGE_U0, 0.0, lambda u: 'Grimoire_CoverL', 'Mat_Grimoire_PageL_Test'),
        _page('Grimoire_PageR', PAGE_U0, PAGE_U1, 0.0, lambda u: 'Grimoire_CoverR', 'Mat_Grimoire_PageR_Test'),
    ]
    mid = (PAGE_U0 + PAGE_U1) / 2

    def flip_groups(u):
        t = min(max((u - (mid - 0.03)) / 0.06, 0.0), 1.0)
        return (('Grimoire_Flip1', 1 - t), ('Grimoire_Flip2', t))
    obs.append(_page('Grimoire_PageFlip', PAGE_U0, PAGE_U1, FLIP_W, flip_groups, 'Mat_Grimoire_PageR_Test', segs=8))
    obs.append(_page('Grimoire_PageFlipBack', PAGE_U0, PAGE_U1, FLIP_W - 0.0003, flip_groups,
                     'Mat_Grimoire_PageL_Test', flip_back=True, segs=8))
    return obs


def build():
    build_bones()
    swap = materials()
    build_book()
    build_pages()
    return swap
