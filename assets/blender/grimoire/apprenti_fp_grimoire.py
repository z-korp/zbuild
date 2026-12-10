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
  Grimoire_CoverR    back cover + right page block + Grimoire_PageR + strap root + ribbon
  Grimoire_Spine     middle of the spine (keyed at half the opening so the closed spine stays round)
  Grimoire_Flip1/2/3 the page being turned: a chain of three hinges across the page width with blended
                     weights, so the page bends in a smooth curve; hidden (scale 0) outside fp_book_flip
  Grimoire_Clasp1/2  the leather strap and its brass clasp, folded over the front cover when closed
  Grimoire_RibbonTail the tail of the ribbon bookmark hanging out of the bottom of the book (it sways)
The rest pose puts the book out of frame below the camera.

Meshes (separate objects so each part can be recoloured; all children of Apprenti_FP):
  Grimoire                leather boards, rounded spine and the raised border on both covers
  Grimoire_Corners        four brass corner caps with a rivet each
  Grimoire_Emblem         brass star setting on the front cover
  Grimoire_Gem            the glowing gem in the setting (emissive material)
  Grimoire_Clasp          leather strap and brass clasp plate
  Grimoire_PageBlock      the two page blocks, stacked in slabs so the page edges read
  Grimoire_Ribbon         ribbon bookmark lying in the gutter of the right page
  Grimoire_PageL/R        the two open pages: plain quads, UVs over the full 0-1 square
  Grimoire_PageFlip/Back  front and back of the page being turned (same 0-1 UVs)
"""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

COVER_W, COVER_H, COVER_T = 0.18, 0.25, 0.007      # one cover: 18 x 25 cm, open book 36 cm, 7 mm boards
BLOCK_T = 0.014                                     # page block thickness on each side
PAGE_U0, PAGE_U1, PAGE_H = 0.008, 0.172, 0.234      # page area on each side (UV 0-1 over it)
FLIP_W = 0.0015                                     # the turning page floats 1.5 mm over the page
FLIP_J = (PAGE_U0 + (PAGE_U1 - PAGE_U0) / 3, PAGE_U0 + 2 * (PAGE_U1 - PAGE_U0) / 3)  # flip chain joints
FLIP_BLEND = 0.022                                  # weight blend half-width around each joint
STRAP_W, STRAP_T = 0.034, 0.0035
STRAP_GAP = 0.0018                                  # strap clearance off the outer face of the boards
STRAP_SW = -BLOCK_T - COVER_T - STRAP_GAP - STRAP_T / 2   # strap centre plane (w) on the back cover
STRAP_PIVOT = COVER_W + STRAP_T / 2 + 0.001         # first fold, just outside the fore edge of the board
STRAP1 = -2 * STRAP_SW                              # first strap segment = closed book thickness + clearance
STRAP2 = 0.040
RIBBON_U, RIBBON_W, RIBBON_TAIL = 0.0042, 0.0072, 0.075   # the ribbon lies in the gutter
REST = Matrix.Translation((0, 0.30, -0.62)) @ Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
BOOK_BONES = ('book_socket', 'Grimoire_CoverL', 'Grimoire_CoverR', 'Grimoire_Spine', 'Grimoire_Flip1',
              'Grimoire_Flip2', 'Grimoire_Flip3', 'Grimoire_Clasp1', 'Grimoire_Clasp2', 'Grimoire_RibbonTail')
MESHES = ('Grimoire', 'Grimoire_Corners', 'Grimoire_Emblem', 'Grimoire_Gem', 'Grimoire_Clasp',
          'Grimoire_PageBlock', 'Grimoire_Ribbon', 'Grimoire_PageL', 'Grimoire_PageR', 'Grimoire_PageFlip',
          'Grimoire_PageFlipBack')
HERE = bpy.path.abspath('//')
CW0, CW1 = -BLOCK_T - COVER_T, -BLOCK_T             # outer / inner face of a cover board (open book)

# matte stylized palette (base colours, exported as is; the toon ramp is rebuilt in three.js)
COLOURS = {
    'Cuir': (0.34, 0.12, 0.08, 1),       # oxblood leather boards
    'CuirFonce': (0.17, 0.065, 0.05, 1),  # dark leather: spine, raised border, strap
    'Laiton': (0.80, 0.55, 0.18, 1),     # dull brass
    'Tranche': (0.88, 0.80, 0.62, 1),    # page edges
    'TrancheOmbre': (0.62, 0.52, 0.38, 1),  # the grooves between the stacked page slabs
    'Page': (0.94, 0.88, 0.72, 1),       # parchment
    'Ruban': (0.60, 0.11, 0.17, 1),      # wine-red ribbon
    'Gemme': (0.10, 0.85, 0.72, 1),      # glowing teal gem
}
GEM_GLOW = 2.5                           # emission strength of the gem (glTF KHR_materials_emissive_strength)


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
    bone('Grimoire_Flip2', 'Grimoire_Flip1', (FLIP_J[0], -PAGE_H / 2, FLIP_W), PAGE_H)
    bone('Grimoire_Flip3', 'Grimoire_Flip2', (FLIP_J[1], -PAGE_H / 2, FLIP_W), PAGE_H)
    bone('Grimoire_Clasp1', 'Grimoire_CoverR', (STRAP_PIVOT, -STRAP_W / 2, STRAP_SW), STRAP_W)
    bone('Grimoire_Clasp2', 'Grimoire_Clasp1', (STRAP_PIVOT + STRAP1, -STRAP_W / 2, STRAP_SW), STRAP_W)
    bone('Grimoire_RibbonTail', 'Grimoire_CoverR', (RIBBON_U, -PAGE_H / 2 - 0.004, 0.0007), 0.04)
    bpy.ops.object.mode_set(mode='OBJECT')
    for n in BOOK_BONES:
        pb = fp.pose.bones[n]
        pb.rotation_mode = 'QUATERNION'


# --- materials -------------------------------------------------------------------------------------
def toon(name, colour, image=None, glow=0.0):
    """Same flat 3-step toon set-up as Mat_Peau_Toon, with an optional image (the review text pages)."""
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    if glow:
        emi = nt.nodes.new('ShaderNodeEmission')
        emi.inputs['Color'].default_value = colour
        emi.inputs['Strength'].default_value = 1.0 + glow * 0.15
        nt.links.new(emi.outputs[0], out.inputs['Surface'])
        m.diffuse_color = colour
        return m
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


def plain(name, colour, glow=0.0):
    """Matte material exported in the glb (base colour, metallic 0, roughness 1; emission for the gem)."""
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = colour
    bsdf.inputs['Roughness'].default_value = 1.0
    bsdf.inputs['Metallic'].default_value = 0.0
    bsdf.inputs['Emission Color'].default_value = colour if glow else (0, 0, 0, 1)
    bsdf.inputs['Emission Strength'].default_value = glow
    m.diffuse_color = colour
    return m


def materials():
    """{exported material: viewport toon material}; export_glb swaps the toon ones back to the plain ones."""
    swap = {}
    for key, c in COLOURS.items():
        glow = GEM_GLOW if key == 'Gemme' else 0.0
        swap[f'Mat_Grimoire_{key}'] = f'Mat_Grimoire_{key}_Toon'
        plain(f'Mat_Grimoire_{key}', c, glow)
        toon(f'Mat_Grimoire_{key}_Toon', c, glow=glow)
    # review pages with placeholder text (grimoire/page_test_*.png); the game draws its own texture
    for side in 'LR':
        path = HERE + f'grimoire/page_test_{side}.png'
        img = bpy.data.images.get(f'page_test_{side}.png') or bpy.data.images.load(path, check_existing=True)
        toon(f'Mat_Grimoire_Page{side}_Test', COLOURS['Page'], img)
    return swap


# --- mesh helpers (geometry built in book space, moved to the rest pose at the end) ---------------
def _merge(dst, src):
    """Append bmesh `src` into `dst` (keeps material indices and smooth flags)."""
    me = bpy.data.meshes.new('_tmp_grimoire')
    src.to_mesh(me)
    src.free()
    dst.from_mesh(me)
    bpy.data.meshes.remove(me)


def _bevel(bm, width, segs=2, edges=None):
    edges = list(bm.edges) if edges is None else edges
    res = bmesh.ops.bevel(bm, geom=edges, offset=width, offset_type='OFFSET', segments=segs, profile=0.5,
                          affect='EDGES', clamp_overlap=True)
    for f in res['faces']:
        f.smooth = True


def rbox(u0, u1, v0, v1, w0, w1, mat, bevel=0.0, segs=2):
    """Box (optionally rounded) in its own bmesh."""
    bm = bmesh.new()
    vs = [bm.verts.new((u, v, w)) for u in (u0, u1) for v in (v0, v1) for w in (w0, w1)]
    for f in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)):
        bm.faces.new([vs[i] for i in f]).material_index = mat
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel:
        _bevel(bm, bevel, segs)
    return bm


def prism(pts, w0, w1, mat, bevel=0.0, segs=2):
    """Prism of the (u, v) polygon `pts` between w0 and w1."""
    bm = bmesh.new()
    a = [bm.verts.new((u, v, w0)) for u, v in pts]
    b = [bm.verts.new((u, v, w1)) for u, v in pts]
    bm.faces.new(a).material_index = mat
    bm.faces.new(list(reversed(b))).material_index = mat
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], a[j], b[j], b[i])).material_index = mat
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel:
        _bevel(bm, bevel, segs)
    return bm


def disc(cu, cv, w_base, w_top, r_base, r_top, n, mat, rot=0.0, smooth=True):
    """Low cylinder / cone frustum on a cover face, axis along w (w_top on the outer side)."""
    bm = bmesh.new()
    ring_b, ring_t = [], []
    for i in range(n):
        a = 2 * math.pi * i / n + rot
        ring_b.append(bm.verts.new((cu + r_base * math.cos(a), cv + r_base * math.sin(a), w_base)))
        ring_t.append(bm.verts.new((cu + r_top * math.cos(a), cv + r_top * math.sin(a), w_top)))
    bm.faces.new(ring_t).material_index = mat
    bm.faces.new(list(reversed(ring_b))).material_index = mat
    for i in range(n):
        j = (i + 1) % n
        f = bm.faces.new((ring_b[i], ring_b[j], ring_t[j], ring_t[i]))
        f.material_index = mat
        f.smooth = smooth
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def _new_object(name, bm, weight_fn, mats, flip_normals_to=None):
    """Mesh object from a book-space bmesh: weights from weight_fn(u, v, w), verts moved to the rest pose."""
    me = bpy.data.meshes.get(name)
    if me:
        me.name = name + '_old'
    ob = bpy.data.objects.get(name)
    if ob:
        bpy.data.objects.remove(ob)
    if me:
        bpy.data.meshes.remove(me)
    me = bpy.data.meshes.new(name)
    weights = []
    for v in bm.verts:
        g = weight_fn(*v.co)
        weights.append(((g, 1.0),) if isinstance(g, str) else tuple(g))
        v.co = REST @ v.co
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(bpy.data.materials[m])
    ob = bpy.data.objects.new(name, me)
    bpy.data.collections['Apprenti_FP'].objects.link(ob)
    ob.parent = fp
    ob.matrix_parent_inverse = Matrix.Identity(4)
    ob.matrix_basis = Matrix.Identity(4)
    groups = {}
    for i, ws in enumerate(weights):
        for gn, w in ws:
            if w <= 1e-4:
                continue
            vg = groups.get(gn) or ob.vertex_groups.get(gn) or ob.vertex_groups.new(name=gn)
            groups[gn] = vg
            vg.add([i], w, 'REPLACE')
    mod = ob.modifiers.new('Armature', 'ARMATURE')
    mod.object = fp
    return ob


def side_group(u, v, w):
    return 'Grimoire_CoverL' if u < 0 else 'Grimoire_CoverR'


# --- covers ----------------------------------------------------------------------------------------
SPINE_U = (-0.014, -0.009, -0.0045, 0.0, 0.0045, 0.009, 0.014)


def spine_weights(u, v, w):
    """Spine columns blend the cover hinges into Grimoire_Spine (keyed at half the opening)."""
    a = abs(u)
    side = 'Grimoire_CoverL' if u < 0 else 'Grimoire_CoverR'
    if a >= 0.009:
        return side
    t = a / 0.009
    return ((side, t), ('Grimoire_Spine', 1 - t))


def build_covers():
    """Leather boards with rounded edges, a rounded spine and a raised dark border on each outer face."""
    CUIR, FONCE = 0, 1
    bm = bmesh.new()
    h = COVER_H / 2
    for s in (-1, 1):
        u0, u1 = sorted((s * 0.011, s * COVER_W))
        _merge(bm, rbox(u0, u1, -h, h, CW0, CW1, CUIR, bevel=0.0026, segs=2))
        # raised border on the outer face, 11 mm in from the edges
        i0, i1 = 0.022, COVER_W - 0.011
        bw, wt = 0.0045, CW0 - 0.0014
        for (a0, a1, b0, b1) in ((i0, i1, -h + 0.011, -h + 0.011 + bw), (i0, i1, h - 0.011 - bw, h - 0.011),
                                 (i0, i0 + bw, -h + 0.011, h - 0.011), (i1 - bw, i1, -h + 0.011, h - 0.011)):
            uu0, uu1 = sorted((s * a0, s * a1))
            _merge(bm, rbox(uu0, uu1, b0, b1, wt, CW0 + 0.001, FONCE, bevel=0.0012, segs=1))
    # rounded spine: columns across the hinge, bulging outwards (-w) in the middle
    sp = bmesh.new()
    cols = []
    hh = h + 0.0015                                  # head caps stand a little proud of the boards
    for u in SPINE_U:
        bulge = 0.0035 * math.cos(math.pi * u / (2 * 0.016))
        cols.append([sp.verts.new((u, v, w)) for v in (-hh, hh) for w in (CW0 - bulge, CW1)])
    for a, b in zip(cols, cols[1:]):
        for i, j in ((0, 1), (1, 3), (3, 2), (2, 0)):
            f = sp.faces.new((a[i], b[i], b[j], a[j]))
            f.material_index = FONCE
            f.smooth = (i, j) == (2, 0)          # the rounded outer face
    for col in (cols[0], cols[-1]):
        sp.faces.new((col[0], col[1], col[3], col[2])).material_index = FONCE
    bmesh.ops.recalc_face_normals(sp, faces=sp.faces)
    # raised bands across the spine (the sewing cords), visible on the closed book
    for vb in (-0.07, 0.0, 0.07):
        band = bmesh.new()
        ring = []
        for u in SPINE_U:
            bulge = 0.0035 * math.cos(math.pi * u / (2 * 0.016)) + 0.0018
            ring.append([band.verts.new((u, vb + dv, CW0 - bulge)) for dv in (-0.004, 0.004)]
                        + [band.verts.new((u, vb + dv, CW0 + 0.002)) for dv in (-0.004, 0.004)])
        for a, b in zip(ring, ring[1:]):
            for i, j in ((0, 1), (1, 3), (3, 2), (2, 0)):
                f = band.faces.new((a[i], b[i], b[j], a[j]))
                f.material_index = FONCE
                f.smooth = True
        bmesh.ops.recalc_face_normals(band, faces=band.faces)
        _merge(sp, band)
    _merge(bm, sp)

    def weights(u, v, w):
        return spine_weights(u, v, w) if abs(u) < 0.0145 else side_group(u, v, w)
    return _new_object('Grimoire', bm, weights, ['Mat_Grimoire_Cuir_Toon', 'Mat_Grimoire_CuirFonce_Toon'])


def build_corners():
    """Brass caps wrapping the four free corners (both faces of the board) with a rivet on each face."""
    bm = bmesh.new()
    h = COVER_H / 2
    L = 0.036
    for s in (-1, 1):
        for t in (-1, 1):
            cu, cv = s * (COVER_W + 0.0018), t * (h + 0.0018)
            pts = [(cu, cv), (cu - s * L, cv), (cu, cv - t * L)]
            if s * t < 0:
                pts.reverse()
            _merge(bm, prism(pts, CW0 - 0.0022, CW1 + 0.0022, 0, bevel=0.0014, segs=2))
            ru, rv = cu - s * 0.010, cv - t * 0.010
            _merge(bm, disc(ru, rv, CW0 - 0.002, CW0 - 0.0042, 0.0032, 0.0018, 8, 0))
    return _new_object('Grimoire_Corners', bm, side_group, ['Mat_Grimoire_Laiton_Toon'])


def build_emblem():
    """Brass star setting on the front cover (outer face of CoverL) and the gem in it."""
    cu, cv = -(0.011 + COVER_W) / 2 - 0.0015, 0.008
    wt = CW0 - 0.0014                     # top of the raised border
    bm = bmesh.new()
    # eight-point star plate
    pts = []
    for i in range(16):
        a = 2 * math.pi * i / 16 + math.pi / 2
        r = 0.040 if i % 2 == 0 else 0.017
        pts.append((cu + r * math.cos(a) * 0.82, cv + r * math.sin(a)))
    _merge(bm, prism(pts, CW0 + 0.0006, wt - 0.0010, 0, bevel=0.0008, segs=1))
    # round bezel holding the gem
    _merge(bm, disc(cu, cv, wt - 0.0008, wt - 0.0062, 0.0165, 0.0130, 16, 0))
    # four small claws
    for i in range(4):
        a = math.pi / 4 + i * math.pi / 2
        _merge(bm, disc(cu + 0.0128 * math.cos(a), cv + 0.0128 * math.sin(a), wt - 0.005, wt - 0.0082,
                        0.0026, 0.0014, 6, 0))
    _new_object('Grimoire_Emblem', bm, lambda u, v, w: 'Grimoire_CoverL', ['Mat_Grimoire_Laiton_Toon'])

    # gem: a faceted cabochon (girdle, crown, table) sitting in the bezel
    g = bmesh.new()
    n = 10
    base = wt - 0.0055
    rings = ((0.0118, base), (0.0118, base - 0.0022), (0.0082, base - 0.0058), (0.0040, base - 0.0072))
    vr = []
    for k, (r, w) in enumerate(rings):
        vr.append([g.verts.new((cu + r * math.cos(2 * math.pi * i / n + (k % 2) * math.pi / n),
                                cv + r * math.sin(2 * math.pi * i / n + (k % 2) * math.pi / n), w))
                   for i in range(n)])
    for a, b in zip(vr, vr[1:]):
        for i in range(n):
            j = (i + 1) % n
            g.faces.new((a[i], a[j], b[j], b[i]))
    g.faces.new(vr[-1])
    g.faces.new(list(reversed(vr[0])))
    bmesh.ops.recalc_face_normals(g, faces=g.faces)
    _new_object('Grimoire_Gem', g, lambda u, v, w: 'Grimoire_CoverL', ['Mat_Grimoire_Gemme_Toon'])


def build_clasp():
    """Leather strap (two hinged segments) riveted on the back cover and a brass clasp plate on its end."""
    FONCE, LAITON = 0, 1
    bm = bmesh.new()
    sw0 = STRAP_SW + STRAP_T / 2                 # inner face of the strap (towards the board)
    p1, p2 = STRAP_PIVOT, STRAP_PIVOT + STRAP1
    # strap: root riveted on the back cover's outer face (-w side), then the segment across the fore edge,
    # then the one that folds over the front cover (three pieces so each fold has its own vertices)
    for a0, a1, inset in ((COVER_W - 0.030, p1 - 0.0004, 0.0), (p1 + 0.0004, p2 - 0.0004, 0.0),
                          (p2 + 0.0004, p2 + STRAP2, 0.002)):
        _merge(bm, rbox(a0, a1, -STRAP_W / 2 + inset, STRAP_W / 2 - inset, sw0 - STRAP_T, sw0, FONCE,
                        bevel=0.0011, segs=1))
    # brass plate on the strap end, rounded tip, with a stud in its middle
    pu0, pu1 = p2 + 0.006, p2 + STRAP2 + 0.006
    half = STRAP_W / 2 + 0.005
    pts = [(pu0, -half), (pu1 - 0.012, -half)]
    for i in range(1, 6):
        a = -math.pi / 2 + math.pi * i / 6
        pts.append((pu1 - 0.012 + 0.012 * math.cos(a) * 1.0, half * math.sin(a)))
    pts += [(pu1 - 0.012, half), (pu0, half)]
    _merge(bm, prism(pts, sw0 - STRAP_T - 0.0022, sw0 + 0.0008, LAITON, bevel=0.0009, segs=1))
    _merge(bm, disc((pu0 + pu1) / 2 - 0.002, 0.0, sw0 - STRAP_T - 0.002, sw0 - STRAP_T - 0.0062, 0.0058, 0.0036,
                    10, LAITON))
    # rivets holding the strap root on the back cover
    for dv in (-0.009, 0.009):
        _merge(bm, disc(COVER_W - 0.020, dv, sw0 - STRAP_T + 0.0004, sw0 - STRAP_T - 0.0022, 0.0030, 0.0018, 8,
                        LAITON))

    def weights(u, v, w):
        if u <= p1:
            return 'Grimoire_CoverR'
        if u <= p2:
            return 'Grimoire_Clasp1'
        return 'Grimoire_Clasp2'
    return _new_object('Grimoire_Clasp', bm, weights, ['Mat_Grimoire_CuirFonce_Toon', 'Mat_Grimoire_Laiton_Toon'])


# --- page block --------------------------------------------------------------------------------------
SLABS = 5


def _slab(s, w0, w1, a0, a1, vb):
    """One slab ("signature") of a page block: rounded fore edge, head and tail, so stacked slabs read
    as page edges. Profile per ring: T0 (gutter top), T1 (fore top), M (fore bulge), B1, B0."""
    bm = bmesh.new()
    t = w1 - w0
    rings = []
    r = 0.0016
    # profile: T0 gutter top, T1 fore top (set back: groove), Mt / Mb the bulging fore edge, B1, B0
    for v, inset in ((-vb, 1), (-vb + r, 0), (vb - r, 0), (vb, 1)):
        k = 0.30 * t * inset
        g = 0.0012 + 0.0008 * inset                 # how far the groove is set back from the bulge
        prof = ((a0, w1 - k), (a1 - g, w1 - k), (a1 - 0.0008 * inset, w1 - 0.3 * t),
                (a1 - 0.0008 * inset, w0 + 0.3 * t), (a1 - g, w0 + k), (a0, w0 + k))
        rings.append([bm.verts.new((s * a, v, w)) for a, w in prof])
    n = 6
    for ra, rb in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            f = bm.faces.new((ra[i], rb[i], rb[j], ra[j]))
            f.material_index = 1 if i in (1, 3) else 0   # groove bevels in the darker edge colour
    caps = (bm.faces.new(rings[0]), bm.faces.new(list(reversed(rings[-1]))))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # the bands next to the caps are the head / tail grooves
    for ra, rb in ((rings[0], rings[1]), (rings[2], rings[3])):
        for f in bm.faces:
            if f in caps:
                continue
            if all(v in ra or v in rb for v in f.verts) and all(v.co.y * f.verts[0].co.y > 0 for v in f.verts):
                if abs(abs(f.calc_center_median().y) - vb) < r:
                    f.material_index = 1
    return bm


def build_page_block():
    bm = bmesh.new()
    vb = PAGE_H / 2 + 0.0035
    a0, a1 = 0.0035, PAGE_U1 + 0.0035
    tops = [-BLOCK_T + (BLOCK_T - 0.0004) * (k + 1) / SLABS for k in range(SLABS)]
    bots = [-BLOCK_T] + tops[:-1]
    for s in (-1, 1):
        for w0, w1 in zip(bots, tops):
            _merge(bm, _slab(s, w0, w1, a0, a1, vb))
    return _new_object('Grimoire_PageBlock', bm, side_group,
                       ['Mat_Grimoire_Tranche_Toon', 'Mat_Grimoire_TrancheOmbre_Toon'])


# --- ribbon ----------------------------------------------------------------------------------------
def build_ribbon():
    """Ribbon bookmark: lies in the gutter of the right page (head tucked under the block's head), then
    hangs out of the bottom of the book; the tail is skinned to Grimoire_RibbonTail so it can sway."""
    bm = bmesh.new()
    hw = RIBBON_W / 2
    th = 0.0006
    ph = PAGE_H / 2
    path = []                                   # (u, v, w) along the ribbon centre line
    for i in range(5):
        path.append((RIBBON_U, ph + 0.004 - (2 * ph + 0.004) * i / 4, 0.0007))
    for i in range(1, 8):
        s = i / 7
        path.append((RIBBON_U + 0.004 * s * s, -ph - 0.004 - RIBBON_TAIL * s,
                     0.0007 + 0.010 * s * s - 0.004 * s))
    rows = []
    for k, (u, v, w) in enumerate(path):
        notch = 0.010 if k == len(path) - 1 else 0.0
        row = []
        for du, dv in ((-hw, 0.0), (0.0, notch), (hw, 0.0)):
            row.append([bm.verts.new((u + du, v + dv, w + dw)) for dw in (th / 2, -th / 2)])
        rows.append(row)
    for ra, rb in zip(rows, rows[1:]):
        for c in range(2):
            bm.faces.new((ra[c][0], ra[c + 1][0], rb[c + 1][0], rb[c][0]))
            bm.faces.new((rb[c][1], rb[c + 1][1], ra[c + 1][1], ra[c][1]))
        for c in (0, 2):
            bm.faces.new((ra[c][0], rb[c][0], rb[c][1], ra[c][1]))
    for row in (rows[0], rows[-1]):
        for c in range(2):
            bm.faces.new((row[c][0], row[c][1], row[c + 1][1], row[c + 1][0]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = True

    def weights(u, v, w):
        d = -ph - 0.004 - v                     # distance below the bottom edge of the page
        if d <= 0:
            return 'Grimoire_CoverR'
        t = min(d / 0.018, 1.0)
        return (('Grimoire_CoverR', 1 - t), ('Grimoire_RibbonTail', t))
    return _new_object('Grimoire_Ribbon', bm, weights, ['Mat_Grimoire_Ruban_Toon'])


# --- pages -----------------------------------------------------------------------------------------
def _page(name, u0, u1, w, weight_fn, mat, flip_back=False, segs=1):
    """Flat page with UVs over the full 0-1 square (u = left to right as read, v = bottom to top)."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new('UVMap')
    ph = PAGE_H / 2
    us = [u0 + (u1 - u0) * i / segs for i in range(segs + 1)]
    rows = []
    st = {}
    for i, u in enumerate(us):
        row = []
        for j, v in enumerate((-ph, ph)):
            vv = bm.verts.new((u, v, w))
            # the back of the turning page is read from the other side once turned over: mirrored in s
            st[vv] = ((1 - i / segs) if flip_back else i / segs, j)
            row.append(vv)
        rows.append(row)
    for i in range(segs):
        a, b = rows[i], rows[i + 1]
        f = bm.faces.new((a[0], b[0], b[1], a[1]))
        f.smooth = True
        for lp in f.loops:
            lp[uv].uv = st[lp.vert]
    # normals towards the reader (+w), or away from him for the back of the turning page
    want = -1 if flip_back else 1
    for f in bm.faces:
        f.normal_update()
        if f.normal.z * want < 0:
            f.normal_flip()
    ob = _new_object(name, bm, weight_fn, [mat])
    return ob


def flip_weights(u, v, w):
    """Chain Flip1 -> Flip2 -> Flip3 across the page width, blended over FLIP_BLEND around each joint."""
    t1 = min(max((u - (FLIP_J[0] - FLIP_BLEND)) / (2 * FLIP_BLEND), 0.0), 1.0)
    t2 = min(max((u - (FLIP_J[1] - FLIP_BLEND)) / (2 * FLIP_BLEND), 0.0), 1.0)
    return (('Grimoire_Flip1', 1 - t1), ('Grimoire_Flip2', t1 * (1 - t2)), ('Grimoire_Flip3', t2))


def build_pages():
    obs = [
        _page('Grimoire_PageL', -PAGE_U1, -PAGE_U0, 0.0, lambda u, v, w: 'Grimoire_CoverL', 'Mat_Grimoire_PageL_Test'),
        _page('Grimoire_PageR', PAGE_U0, PAGE_U1, 0.0, lambda u, v, w: 'Grimoire_CoverR', 'Mat_Grimoire_PageR_Test'),
        _page('Grimoire_PageFlip', PAGE_U0, PAGE_U1, FLIP_W, flip_weights, 'Mat_Grimoire_PageR_Test', segs=16),
        _page('Grimoire_PageFlipBack', PAGE_U0, PAGE_U1, FLIP_W - 0.0003, flip_weights, 'Mat_Grimoire_PageL_Test',
              flip_back=True, segs=16),
    ]
    return obs


def build_book():
    build_covers()
    build_corners()
    build_emblem()
    build_clasp()
    build_page_block()
    build_ribbon()


def build():
    build_bones()
    swap = materials()
    build_book()
    build_pages()
    return swap
