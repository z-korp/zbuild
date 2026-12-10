"""Build the stone portal quest assets for zfusion (Night Forest).

Kitbashes the CC0 pack in assets/cc0/portal-quest/ (Kenney, KayKit, Quaternius;
see its LICENSES.md) into:
  portal (frame, 3 sockets, decorations, hidden activated surface),
  stone_1..3 (carryable, emissive rune), and the three challenge set pieces
  acid_island, high_ledge, narrow_tunnel.

Run (background):
  blender -b --factory-startup --python build_portal_quest.py -- [--export] [--render]

Writes portal-quest.blend next to this script; --export writes GLBs to
public/models/portal-quest/, --render writes the preview PNGs next to them.
"""
import bpy, bmesh, math, os, sys, json
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
KIT = os.path.join(REPO, 'assets', 'cc0', 'portal-quest')
OUT = os.path.join(REPO, 'public', 'models', 'portal-quest')
BLEND = os.path.join(HERE, 'portal-quest.blend')
ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []

# ---------------------------------------------------------------- scale notes
# Player (shared/physics.js BASE): 1.6 m tall, radius 0.3, running jump clears
# ~3.0 m horizontally and ~1.07 m vertically. The set pieces are sized from
# those numbers only: acid gap 4.7 m, ledge 1.6 m, tunnel opening 1.12 m high.
ACID_SHORE_R = 6.0
ISLAND_R = 1.3
LEDGE_H = 1.6
TUNNEL_SX, TUNNEL_SZ = 1.6, 1.6  # scale of the Kenney arch facade profile


# ---------------------------------------------------------------- helpers
def hexcol(h):
    h = h.lstrip('#')
    srgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]
    return (*lin, 1.0)


MATS = {}


def mat(name, color, emit=None, strength=1.0, rough=0.9):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = hexcol(color)
    p.inputs['Metallic'].default_value = 0.0
    p.inputs['Roughness'].default_value = rough
    if emit:
        p.inputs['Emission Color'].default_value = hexcol(emit)
        p.inputs['Emission Strength'].default_value = strength
    MATS[name] = m
    return m


def palette():
    # Night Forest stone palette (src/forest.js granite / stoneDark / mossy).
    mat('pq_stone', '8c9db6')
    mat('pq_stone_dark', '4c5e7c')
    mat('pq_rock', '6f7f96')
    mat('pq_moss', '3c825a')
    mat('pq_socket_hollow', '161b28')
    mat('pq_marker', 'a9b8cc')
    mat('pq_acid', '2fa01e', emit='4dff2e', strength=1.3, rough=0.35)
    mat('pq_portal_active', '3a1f9e', emit='7b4dff', strength=2.2, rough=0.5)
    mat('pq_stone_1', '3fb6e0', emit='3fb6e0', strength=0.35, rough=0.5)
    mat('pq_stone_1_rune', 'c8f8ff', emit='c8f8ff', strength=3.0)
    mat('pq_stone_2', '8fd13a', emit='8fd13a', strength=0.35, rough=0.5)
    mat('pq_stone_2_rune', 'f2ffb0', emit='f2ffb0', strength=3.0)
    mat('pq_stone_3', 'd8327a', emit='d8327a', strength=0.35, rough=0.5)
    mat('pq_stone_3_rune', 'ffc2e4', emit='ffc2e4', strength=3.0)


KIT_REMAP = {'stone': 'pq_stone', 'stoneDark': 'pq_stone_dark', 'dirt': 'pq_rock',
             'grass': 'pq_moss', '_defaultMat': 'pq_stone_dark', 'colormap': 'pq_rock'}


def coll(name):
    c = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    if c.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(c)
    return c


def link(o, c):
    for uc in list(o.users_collection):
        uc.objects.unlink(o)
    c.objects.link(o)


def apply_xf(o, loc=False):
    mw = o.matrix_basis.copy()
    if loc:
        o.data.transform(mw)
        o.matrix_world = Matrix.Identity(4)
    else:
        t = mw.to_translation()
        o.data.transform(Matrix.Translation(-t) @ mw)
        o.matrix_world = Matrix.Translation(t)


_PIX = {}


def tex_image(m):
    if not m.use_nodes:
        return None
    for n in m.node_tree.nodes:
        if n.type == 'TEX_IMAGE' and n.image:
            img = n.image
            if img.name not in _PIX:
                _PIX[img.name] = (img.size[0], img.size[1], list(img.pixels[:]))
            return img.name
    return None


def sample(img, me, poly):
    w, h, px = _PIX[img]
    uv = me.uv_layers.active.data
    u = sum(uv[li].uv.x for li in poly.loop_indices) / poly.loop_total
    v = sum(uv[li].uv.y for li in poly.loop_indices) / poly.loop_total
    x = min(w - 1, max(0, int((u % 1.0) * w)))
    y = min(h - 1, max(0, int((v % 1.0) * h)))
    i = (y * w + x) * 4
    return px[i:i + 3]


def classify(rgb, recolor=None):
    """Map a kit texture colour onto the flat Night Forest palette."""
    r, g, b = rgb
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    rc = recolor or {}
    if g > r * 1.15 and g > b * 1.02:
        return rc.get('green', 'pq_moss')
    if lum < 0.06:
        return rc.get('dark', 'pq_stone_dark')
    return rc.get('light', rc.get('*', 'pq_stone'))


def kit(rel, name, c, recolor=None, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    """Import a kit GLB, join it into one mesh object, remap materials."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(KIT, rel))
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == 'MESH']
    for o in meshes:
        o.data = o.data.copy()
        o.data.transform(o.matrix_world)
        o.parent = None
        o.matrix_world = Matrix.Identity(4)
    base = meshes[0]
    if len(meshes) > 1:
        with bpy.context.temp_override(active_object=base, selected_editable_objects=meshes):
            bpy.ops.object.join()
    for o in new:
        if o != base and o.name in bpy.data.objects:
            bpy.data.objects.remove(o)
    base.name = name
    base.data.name = name
    me = base.data
    slots = list(me.materials)
    textured = {i: tex_image(m) for i, m in enumerate(slots) if m is not None}
    new_slots = {}
    face_tgt = []
    for p in me.polygons:
        m = slots[p.material_index] if slots else None
        key = m.name.split('.')[0] if m else ''
        tgt = (recolor or {}).get(key)
        if tgt is None and textured.get(p.material_index) is not None and me.uv_layers:
            tgt = classify(sample(textured[p.material_index], me, p), recolor)
        if tgt is None:
            tgt = KIT_REMAP.get(key, (recolor or {}).get('*', 'pq_stone'))
        face_tgt.append(tgt)
    me.materials.clear()
    for t in dict.fromkeys(face_tgt):
        new_slots[t] = len(me.materials)
        me.materials.append(MATS[t])
    for p, t in zip(me.polygons, face_tgt):
        p.material_index = new_slots[t]
    for uv in list(base.data.uv_layers):  # flat colours only
        base.data.uv_layers.remove(uv)
    bm = bmesh.new()  # kit meshes are split per face: weld so bevels work
    bm.from_mesh(base.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    bm.to_mesh(base.data)
    bm.free()
    base.data.transform(Matrix.Diagonal((*scale, 1)))
    base.data.transform(Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X'))
    base.location = loc
    link(base, c)
    return base


def bbox(o):
    mw = o.matrix_basis if o.parent is None else o.matrix_world  # basis is never stale
    pts = [mw @ v.co for v in o.data.vertices]
    mn = Vector([min(p[i] for p in pts) for i in range(3)])
    mx = Vector([max(p[i] for p in pts) for i in range(3)])
    return mn, mx


def fit(o, size=None, height=None):
    """Scale mesh data (in place) to a target size or height."""
    mn, mx = bbox(o)
    d = mx - mn
    if height:
        s = height / d.z
        o.data.transform(Matrix.Diagonal((s, s, s, 1)))
    if size:
        o.data.transform(Matrix.Diagonal((size[0] / d.x, size[1] / d.y, size[2] / d.z, 1)))


def origin_to(o, where='bottom'):
    mn, mx = bbox(o)
    c = (mn + mx) / 2
    if where == 'bottom':
        c.z = mn.z
    o.data.transform(Matrix.Translation(-(c - o.location)))
    o.location = c


def new_mesh(name, bm, c, materials):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in materials:
        me.materials.append(MATS[m])
    o = bpy.data.objects.new(name, me)
    c.objects.link(o)
    return o


def bevel(o, width, segs=2, angle=35):
    m = o.modifiers.new('bevel', 'BEVEL')
    m.width = width
    m.segments = segs
    m.limit_method = 'ANGLE'
    m.angle_limit = math.radians(angle)
    m.harden_normals = False
    return m


def apply_mods(o):
    with bpy.context.temp_override(object=o, active_object=o):
        for m in list(o.modifiers):
            bpy.ops.object.modifier_apply(modifier=m.name)


def shade_flat(o):
    for p in o.data.polygons:
        p.use_smooth = False


def empty(name, loc, c, props=None):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = 'SPHERE'
    e.empty_display_size = 0.15
    e.location = loc
    c.objects.link(e)
    for k, v in (props or {}).items():
        e[k] = v
    return e


def tris(o):
    dg = bpy.context.evaluated_depsgraph_get()
    me = o.evaluated_get(dg).to_mesh()
    n = sum(len(p.vertices) - 2 for p in me.polygons)
    o.evaluated_get(dg).to_mesh_clear()
    return n


# ---------------------------------------------------------------- runes
RUNES = {
    # 2D strokes (x, z) in a unit box centred on 0, drawn as flat bars.
    1: [((-0.5, -0.5), (0.0, 0.5)), ((0.0, 0.5), (0.5, -0.5)), ((-0.5, -0.5), (0.5, -0.5))],  # open triangle
    2: [((0.0, -0.55), (0.0, 0.55)), ((-0.45, 0.1), (0.0, 0.55)), ((0.45, 0.1), (0.0, 0.55))],  # arrow up
    3: [((-0.45, 0.5), (0.45, 0.5)), ((0.45, 0.5), (-0.45, -0.5)), ((-0.45, -0.5), (0.45, -0.5))],  # zig
}


def rune_bm(idx, size, width):
    bm = bmesh.new()
    for (a, b) in RUNES[idx]:
        a = Vector((a[0] * size, 0, a[1] * size))
        b = Vector((b[0] * size, 0, b[1] * size))
        d = (b - a)
        L = d.length
        d.normalize()
        n = Vector((-d.z, 0, d.x)) * (width / 2)
        ext = d * (width / 2)
        quad = [a - ext - n, b + ext - n, b + ext + n, a - ext + n]
        vs = [bm.verts.new(q) for q in quad]
        f = bm.faces.new(vs)
    # subdivide so shrinkwrap can follow curved stone surfaces
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=3, use_grid_fill=True)
    for f in bm.faces:  # normals towards -Y (viewer)
        if f.normal.y > 0:
            f.normal_flip()
    return bm


def add_rune(body, idx, c, size, width, side=-1, name=None):
    """Flat rune strokes projected onto the body surface, then thickened."""
    bm = rune_bm(idx, size, width)
    mn, mx = bbox(body)
    centre = (mn + mx) / 2
    if side > 0:
        bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi, 3, 'Z'))
    y = (mn.y - 0.2) if side < 0 else (mx.y + 0.2)
    bb = bmesh.new()
    bb.from_mesh(body.data)
    bb.transform(body.matrix_basis)
    tree = BVHTree.FromBMesh(bb)
    bb.free()
    ray = Vector((0, -side, 0))
    # put the rune where the body bulges most towards the viewer (flattest face)
    best = (None, centre.z)
    for z in sorted((mn.z + (mx.z - mn.z) * k / 20 for k in range(1, 20)), key=lambda z: abs(z - centre.z)):
        h = tree.ray_cast(Vector((centre.x, y, z)), ray)[0]
        if h is not None:
            d = -h.y if side < 0 else h.y
            if best[0] is None or d > best[0] + 1e-4:
                best = (d, z)
    zc = min(max(best[1], mn.z + size * 0.6), mx.z - size * 0.6)
    bmesh.ops.translate(bm, verts=bm.verts, vec=Vector((centre.x, y, zc)))
    # project every vertex along Y onto the body surface (just in front of it)
    hits = []
    for v in bm.verts:
        h = tree.ray_cast(v.co, ray)[0]
        hits.append(h)
    ys = [h.y for h in hits if h is not None]
    fallback = (min(ys) if side < 0 else max(ys)) if ys else centre.y
    for v, h in zip(bm.verts, hits):
        v.co.y = (h.y if h is not None else fallback) + side * 0.004
    o = new_mesh(name or f'{body.name}_rune', bm, c, [f'pq_{body.name}_rune'])
    so = o.modifiers.new('thick', 'SOLIDIFY')
    so.thickness = 0.012
    so.offset = 1.0
    apply_mods(o)
    return o


# ---------------------------------------------------------------- stones
# Three gems from the pack (Quaternius Pirate Kit): distinct silhouettes.
STONE_SPECS = {
    1: dict(kit='stones/runestone_sapphire_gem.glb', height=0.56, rune=0.16),   # hexagonal prism
    2: dict(kit='stones/runestone_emerald_gem.glb', height=0.42, rune=0.15),    # diamond cut
    3: dict(kit='stones/runestone_amethyst_gem.glb', height=0.54, rune=0.15),   # octahedron
}


def build_stone(i):
    c = coll(f'stone_{i}')
    spec = STONE_SPECS[i]
    o = kit(spec['kit'], f'stone_{i}', c, recolor={'*': f'pq_stone_{i}', 'Atlas': f'pq_stone_{i}'})
    fit(o, height=spec['height'])
    origin_to(o, 'center')
    o.location = (0, 0, 0)
    bevel(o, 0.012, segs=2, angle=30)
    apply_mods(o)
    shade_flat(o)
    r1 = add_rune(o, i, c, spec['rune'], 0.03, side=-1, name=f'stone_{i}_rune')
    r2 = add_rune(o, i, c, spec['rune'], 0.03, side=+1, name=f'stone_{i}_rune_back')
    bm = bmesh.new()
    bm.from_mesh(r1.data)
    bm.from_mesh(r2.data)
    bm.to_mesh(r1.data)
    bm.free()
    bpy.data.objects.remove(r2)
    r1.parent = o
    o['pq_kind'] = 'carry_stone'
    o['pq_socket'] = f'portal_socket_{i}'
    return o


# ---------------------------------------------------------------- forest kit
# Same models as the Night Forest itself (public/models/forest): Quaternius painted mossy
# rocks, Kenney stumps, logs and flat stones, Quaternius dead tree. Their materials and
# textures are kept as they are (material names 'Rocks', 'woodBark', ... like the forest).
FOREST = os.path.join(REPO, 'public', 'models', 'forest')
ROCKS = ['q_rock_1.glb', 'q_rock_2.glb', 'q_rock_3.glb']


def forest(file, name, c, rz=0.0, size=None, at=(0, 0, 0), clamp_top=None, keep_mats=True):
    """Import a forest kit model with its own materials, turn it, fit it to `size`
    (x, y, z metres, axis aligned after the turn) and set its feet at `at`."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(FOREST, file))
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == 'MESH']
    for o in meshes:
        o.data = o.data.copy()
        o.data.transform(o.matrix_world)
        o.parent = None
        o.matrix_world = Matrix.Identity(4)
    base = meshes[0]
    if len(meshes) > 1:
        with bpy.context.temp_override(active_object=base, selected_editable_objects=meshes):
            bpy.ops.object.join()
    for o in new:
        if o != base and o.name in bpy.data.objects:
            bpy.data.objects.remove(o)
    base.name = name
    base.data.name = name
    link(base, c)
    wb = bmesh.new()  # weld the per-face split vertices so booleans see a closed shell
    wb.from_mesh(base.data)
    bmesh.ops.remove_doubles(wb, verts=wb.verts, dist=0.0005)
    wb.to_mesh(base.data)
    wb.free()
    base.data.transform(Matrix.Rotation(rz, 4, 'Z'))
    if size:
        fit(base, size=size)
    mn, mx = bbox(base)
    base.data.transform(Matrix.Translation(Vector((at[0] - (mn.x + mx.x) / 2, at[1] - (mn.y + mx.y) / 2, at[2] - mn.z))))
    if clamp_top is not None:
        for v in base.data.vertices:
            v.co.z = min(v.co.z, clamp_top)
    for p in base.data.polygons:
        p.use_smooth = False
    # one shared material (and texture) per forest material name, like the game's cache
    for i, m in enumerate(base.data.materials):
        key = m.name.split('.')[0] if m else ''
        shared = SHARED.setdefault(key, m)
        if shared is not m:
            base.data.materials[i] = shared
    # Kenney accents: the colours src/forest.js gives them (KENNEY_ACCENT_PALETTE)
    for m in base.data.materials:
        key = m.name.split('.')[0] if m else ''
        if key in KENNEY_ACCENT and m.use_nodes:
            m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*hexcol(KENNEY_ACCENT[key])[:3], 1)
    return base


SHARED = {}
KENNEY_ACCENT = {'woodBark': '89644b', 'woodBarkDark': '7e5b45', 'woodInner': 'b28b67', 'colorTan': 'bba484',
                 'stone': 'c6d4e4', 'stoneDark': '4c5e7c'}


def rock(k, name, c, size, at, rz=0.0, clamp_top=None):
    return forest(ROCKS[k - 1], name, c, rz=rz, size=size, at=at, clamp_top=clamp_top)


def join(objs, name):
    base = objs[0]
    if len(objs) > 1:
        with bpy.context.temp_override(active_object=base, selected_editable_objects=objs):
            bpy.ops.object.join()
    base.name = name
    base.data.name = name
    shade_flat(base)
    return base


def carve(target, cutter_mesh_obj, keep_cutter=False):
    """Boolean difference; falls back to the float solver if exact empties the mesh."""
    backup = target.data.copy()
    for solver in ('EXACT', 'FLOAT'):
        b = target.modifiers.new('carve', 'BOOLEAN')
        b.operation = 'DIFFERENCE'
        b.object = cutter_mesh_obj
        b.solver = solver
        if solver == 'EXACT':
            b.material_mode = 'TRANSFER'
        apply_mods(target)
        print('PQ_CARVE', target.name, solver, len(backup.polygons), '->', len(target.data.polygons))
        if len(target.data.polygons) > 0.8 * len(backup.polygons):
            break
        print('PQ_CARVE_RETRY', target.name, solver, len(target.data.polygons))
        target.data = backup.copy()
    bpy.data.meshes.remove(backup)
    if not keep_cutter:
        bpy.data.objects.remove(cutter_mesh_obj)


def tree_of(objs):
    bm = bmesh.new()
    for o in objs:
        tmp = bmesh.new()
        tmp.from_mesh(o.data)
        tmp.transform(o.matrix_basis)
        me = bpy.data.meshes.new('tmp')
        tmp.to_mesh(me)
        tmp.free()
        bm.from_mesh(me)
        bpy.data.meshes.remove(me)
    t = BVHTree.FromBMesh(bm)
    bm.free()
    return t


def noise(seed):
    """Smooth periodic noise on the circle, in [-1, 1]."""
    import random
    r = random.Random(seed)
    terms = [(k, r.uniform(0, 2 * math.pi), r.uniform(0.4, 1.0) / k) for k in (2, 3, 5, 7)]
    tot = sum(a for _, _, a in terms)
    return lambda t: sum(a * math.sin(k * t + ph) for k, ph, a in terms) / tot


# ---------------------------------------------------------------- portal
# The portal of the first delivery (KayKit arch, Kenney stone ring crown, rocks at its feet),
# without the three socket stones that stood around it: the three stone-shaped holes are now
# carved in the arch itself (left pillar, keystone, right pillar), facing the front.
LAYOUT = {'portal': 0, 'stone_1': 7.5, 'stone_2': 8.5, 'stone_3': 9.5, 'acid_island': 22, 'high_ledge': 38, 'narrow_tunnel': 49}
ARCH_SCALE = 1.7
HOLE_Z = 1.35  # height of the pillar holes (chest height)
STONE_GLOW = {1: '3fb6e0', 2: '8fd13a', 3: 'd8327a'}


def place(rel, c, x, y, z, s, rz, recolor=None, sz=None):
    sc = (s, s, sz if sz else s)
    o = kit(rel, 'p', c, rot=(0, 0, rz), scale=sc, recolor=recolor)
    o.location = (x, y, z)
    apply_xf(o, loc=True)
    return o


def carve_hole(host, stone, i, c, x, z):
    """Carve stone i's outline into the front (-Y) of `host` at (x, z): a prism of the stone's
    convex outline swept 1.5 m out of the face, ending in the stone's own back half.
    Returns the anchor (stone centre once set)."""
    t = tree_of([host])
    mn, mx = bbox(stone)
    depth = mx.y - mn.y
    ys = []
    for dx in (-0.4, 0.0, 0.4):
        for dz in (-0.4, 0.0, 0.4):
            h = t.ray_cast(Vector((x + dx * (mx.x - mn.x), -5, z + dz * (mx.z - mn.z))), Vector((0, 1, 0)))[0]
            if h is not None:
                ys.append(h.y)
    face = sum(ys) / len(ys)
    seat = Vector((x, face + depth * 0.42, z))   # stone almost flush with the face
    cut = stone.copy()
    cut.data = stone.data.copy()
    pts = [v.co.copy() for v in cut.data.vertices]
    hb = bmesh.new()
    for p in pts:  # loose points only: the hull must not keep the gem's own faces
        hb.verts.new(p * 1.07)
        hb.verts.new(p * 1.07 + Vector((0, -1.5, 0)))
    bmesh.ops.convex_hull(hb, input=hb.verts[:])
    bmesh.ops.delete(hb, geom=[v for v in hb.verts if not v.link_faces], context='VERTS')
    bmesh.ops.recalc_face_normals(hb, faces=hb.faces[:])
    hb.to_mesh(cut.data)
    hb.free()
    cut.data.materials.clear()
    cut.data.materials.append(mat(f'pq_socket_{i}_hollow', '141a24', emit=STONE_GLOW[i], strength=0.6, rough=0.9))
    cut.location = seat
    c.objects.link(cut)
    bpy.context.view_layer.update()
    carve(host, cut)
    empty(f'portal_socket_{i}_anchor', seat, c, {'pq_accepts': f'stone_{i}', 'pq_normal': [0, 0, 1]})
    return seat


def build_portal(stones):
    c = coll('portal')
    k = ARCH_SCALE
    fr = kit('portal/portal_arch_halloween.glb', 'portal_frame', c,
             recolor={'light': 'pq_stone', 'dark': 'pq_stone_dark'}, scale=(k, k, k))
    bevel(fr, 0.03, segs=2)
    apply_mods(fr)
    shade_flat(fr)
    fr['pq_kind'] = 'portal_frame'
    # crown: Kenney stone ring on the keystone
    cr = kit('portal/portal_stone_ring.glb', 'portal_deco_crown', c)
    fit(cr, height=2.2)
    mn, mx = bbox(cr)
    top = bbox(fr)[1].z
    cr.location = (-(mn.x + mx.x) / 2, -(mn.y + mx.y) / 2, top - 0.3 - mn.z)
    apply_xf(cr, loc=True)
    bevel(cr, 0.03, segs=2)
    apply_mods(cr)
    shade_flat(cr)
    # rocks at the arch feet
    rocks = [place('setpieces/rock_tall_crag.glb', c, -3.75, 0.35, 0, 1.5, 0.4, sz=1.6),
             place('setpieces/rock_tall_crag.glb', c, 3.8, 0.3, 0, 1.3, 2.6, sz=1.3),
             place('setpieces/pool_shore_rock.glb', c, -3.3, -0.7, 0, 1.2, 1.2),
             place('setpieces/pool_shore_rock.glb', c, 3.4, -0.8, 0, 1.1, 2.4)]
    join(rocks, 'portal_deco_rocks')
    build_portal_active(c, fr, cr)   # before the holes, so the veil follows the untouched arch
    # where the holes go: the middle of each pillar at chest height, the middle of the keystone
    t = tree_of([fr])
    holes = {}
    for i, side in ((1, -1), (3, 1)):
        inner = t.ray_cast(Vector((0, 0, HOLE_Z)), Vector((side, 0, 0)))[0]
        outer = t.ray_cast(Vector((side * 8, 0, HOLE_Z)), Vector((-side, 0, 0)))[0]
        holes[i] = ((inner.x + outer.x) / 2, HOLE_Z)
    low = t.ray_cast(Vector((0, 0, 1.0)), Vector((0, 0, 1)))[0]
    high = t.ray_cast(Vector((0, 0, 20)), Vector((0, 0, -1)))[0]
    holes[2] = (0.0, (low.z + high.z) / 2)
    seats = {i: carve_hole(fr, stones[i], i, c, x, z) for i, (x, z) in holes.items()}
    print('PQ_SOCKETS', json.dumps({i: [round(s.x, 3), round(s.z, 3), round(-s.y, 3)] for i, s in seats.items()}))
    return c


def build_portal_active(c, frame, crown):
    tf = tree_of([frame])
    bm = bmesh.new()
    # gate opening: rows of horizontal probes from the centre line, up to the arch
    top = tf.ray_cast(Vector((0, 0, 0.5)), Vector((0, 0, 1)))[0].z + 0.05
    left, right = [], []
    n = 24
    for j in range(n + 1):
        z = 0.02 + (top - 0.02) * j / n
        zc = min(z, top - 0.08)
        hl = tf.ray_cast(Vector((0, 0, zc)), Vector((-1, 0, 0)))[0]
        hr = tf.ray_cast(Vector((0, 0, zc)), Vector((1, 0, 0)))[0]
        left.append(Vector(((hl.x - 0.05) if hl else -0.3, 0, z)))
        right.append(Vector(((hr.x + 0.05) if hr else 0.3, 0, z)))
    vs = [bm.verts.new(p) for p in right + left[::-1]]
    bm.faces.new(vs)
    # crown hole
    tc = tree_of([crown])
    mn, mx = bbox(crown)
    cc = Vector(((mn.x + mx.x) / 2, (mn.y + mx.y) / 2, mn.z + (mx.z - mn.z) * 0.58))
    dirs = [Vector((math.cos(a), 0, math.sin(a))) for a in [j * 2 * math.pi / 24 for j in range(24)]]
    pts = []
    for d in dirs:
        h = tc.ray_cast(cc, d)[0]
        pts.append(h if h else cc + d * 0.3)
    vs = [bm.verts.new(cc + (p - cc) * 1.04) for p in pts]
    bm.faces.new(vs)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    o = new_mesh('portal_active', bm, c, ['pq_portal_active'])
    so = o.modifiers.new('thick', 'SOLIDIFY')
    so.thickness = 0.06
    so.offset = 0
    apply_mods(o)
    o['pq_kind'] = 'portal_active'
    o['pq_hidden_by_default'] = True
    return o


# ---------------------------------------------------------------- set pieces
def spot_marker(name, at, c, diam=1.1):
    m = forest('stone_smallFlatA.glb', f'{name}_stone_spot', c, rz=0.4, size=(diam, diam * 0.9, 0.16), at=at)
    origin_to(m, 'bottom')
    m['pq_kind'] = 'stone_spot'
    top = bbox(m)[1].z
    empty(f'{name}_stone_anchor', (at[0], at[1], top + 0.32), c, {'pq_kind': 'stone_anchor'})
    return m


def build_acid_island():
    c = coll('acid_island')
    R = ACID_SHORE_R
    seg = 72
    n1, n2, n3, n4, n5 = noise(11), noise(23), noise(37), noise(41), noise(53)
    # waterline: an irregular pond edge between about 5.45 and 6.05 m from the centre
    wl = lambda t: R - 0.02 + 0.1 * n1(t) + 0.05 * n5(3 * t)   # stays on the 6 m rim of shared/level.js
    # bank: an uneven mossy mound around the pond, walkable top about 0.5 m high
    rings = []
    for j in range(seg):
        t = 2 * math.pi * j / seg
        r0 = wl(t)
        rings.append([
            (r0 - 0.45, 0.03),
            (r0 + 0.05, 0.42 + 0.07 * n2(t)),
            (r0 + 0.45 + 0.2 * n2(t), 0.53 + 0.08 * n3(2 * t)),
            (r0 + 1.05 + 0.4 * n3(t), 0.48 + 0.1 * n4(2 * t)),
            (r0 + 1.7 + 0.6 * n4(t), 0.24 + 0.08 * n5(t)),
            (r0 + 2.4 + 0.8 * n5(t), 0.0),
        ])
    bm = bmesh.new()
    grid = [[bm.verts.new((r * math.cos(2 * math.pi * j / seg), r * math.sin(2 * math.pi * j / seg), z)) for (r, z) in rings[j]] for j in range(seg)]
    for j in range(seg):
        a, b = grid[j], grid[(j + 1) % seg]
        for k in range(len(a) - 1):
            bm.faces.new([a[k], b[k], b[k + 1], a[k + 1]])
    bm.faces.new([grid[j][0] for j in range(seg)])  # pond floor
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bank = new_mesh('acid_island_basin', bm, c, ['pq_bank_moss', 'pq_bank_dirt'])
    for p in bank.data.polygons:
        p.material_index = 0 if p.normal.z > 0.75 else 1
    shade_flat(bank)
    # acid surface, tucked under the bank all round
    bm = bmesh.new()
    vs = []
    for j in range(seg):
        t = 2 * math.pi * j / seg
        r = wl(t) + 0.15
        vs.append(bm.verts.new((r * math.cos(t), r * math.sin(t), 0.32)))
    bm.faces.new(vs)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    acid = new_mesh('acid_island_acid_surface', bm, c, ['pq_acid'])
    acid['pq_kind'] = 'hazard_surface'
    acid['pq_hazard'] = 'acid'
    # island: mossy boulders, flat top at 0.85 m, radius about 1.3 m
    isl = [rock(2, 'acid_island_rock', c, (2.6, 2.45, 1.5), (0, 0, -0.55), rz=0.5, clamp_top=0.85),
           rock(3, 'i2', c, (1.1, 0.95, 0.75), (0.95, 0.75, 0.1), rz=2.0),
           rock(1, 'i3', c, (0.8, 0.7, 0.55), (-0.9, -0.85, 0.1), rz=4.0),
           forest('mushroom_tanGroup.glb', 'i4', c, rz=1.0, size=(0.45, 0.45, 0.3), at=(0.75, -0.55, 0.78))]
    join(isl, 'acid_island_rock')
    spot_marker('acid_island', (0, 0, 0.85), c, diam=1.0)
    # bank dressing. Waterline stones sit on the edge (never out in the acid, so they are no
    # stepping stones); bigger boulders, stumps, a log and mushrooms on the outer slope.
    # The front (towards -Y, facing the clearing) keeps only low stones.
    import random
    rnd = random.Random(5)
    shore = []
    for k in range(12):
        ang = k * 30 + rnd.uniform(-8, 8)
        a = math.radians(ang)
        rad = wl(a) - rnd.uniform(0.05, 0.3)
        s = rnd.uniform(0.8, 1.5)
        shore.append(rock((2, 2, 1, 3)[k % 4], f'w{k}', c, (s, s * 0.85, s * 0.5), (rad * math.cos(a), rad * math.sin(a), 0.15), rz=rnd.uniform(0, 6.3)))
    for k in range(8):
        ang = 10 + k * 23 + rnd.uniform(-5, 5)   # back half only (0..180 degrees)
        a = math.radians(ang)
        rad = wl(a) + rnd.uniform(1.9, 2.8)
        s = rnd.uniform(1.4, 2.6)
        shore.append(rock((1, 2, 3, 2)[k % 4], f'b{k}', c, (s, s * 0.85, s * rnd.uniform(0.55, 0.85)), (rad * math.cos(a), rad * math.sin(a), -0.1), rz=rnd.uniform(0, 6.3)))
    for k, (ang, dr, file, size, rz) in enumerate([
            (40, 1.6, 'stump_oldTall.glb', (0.7, 0.7, 1.0), 0.3),
            (118, 1.7, 'stump_roundDetailed.glb', (0.9, 0.9, 0.6), 1.2),
            (158, 1.5, 'log_large.glb', (2.4, 0.8, 0.55), 2.0),
            (250, 1.9, 'log_large.glb', (2.0, 0.7, 0.45), 0.6),
            (95, 1.2, 'mushroom_tanGroup.glb', (0.6, 0.6, 0.4), 0.0),
            (300, 1.4, 'mushroom_tanGroup.glb', (0.5, 0.5, 0.35), 2.0)]):
        a = math.radians(ang)
        rad = wl(a) + dr
        shore.append(forest(file, f'd{k}', c, rz=rz + a, size=size, at=(rad * math.cos(a), rad * math.sin(a), 0.2)))
    join(shore, 'acid_island_shore_rocks')
    return c


def build_high_ledge():
    c = coll('high_ledge')
    H = LEDGE_H
    # the ledge: one huge mossy boulder whose top is shaved into a 1.6 m shelf
    ledge = rock(1, 'high_ledge_rock', c, (4.6, 4.4, 2.3), (0, 0.6, -0.25), rz=0.3, clamp_top=H)
    # cliff behind it: tall crags, clearly higher, nothing to climb from
    back = [rock(3, 'b1', c, (3.0, 2.4, 4.4), (-1.1, 3.2, -0.1), rz=1.4),
            rock(2, 'b2', c, (2.8, 2.3, 3.6), (1.4, 3.4, -0.1), rz=2.6),
            rock(1, 'b3', c, (2.2, 2.0, 2.8), (3.0, 2.3, -0.1), rz=0.9),
            rock(3, 'b4', c, (2.0, 1.8, 2.5), (-3.0, 2.2, -0.1), rz=3.3),
            forest('q_dead_tree.glb', 'b5', c, rz=0.7, size=(2.6, 2.6, 4.6), at=(-2.4, 4.2, 0))]
    join(back, 'high_ledge_cliff_back')
    # pebbles and a fallen log at the foot: all under step height, never a stair
    foot = [rock(2, 'f1', c, (0.6, 0.5, 0.3), (-1.9, -2.2, 0), rz=0.4),
            rock(3, 'f2', c, (0.5, 0.45, 0.25), (1.6, -2.3, 0), rz=1.9),
            forest('log_large.glb', 'f3', c, rz=0.25, size=(2.3, 0.7, 0.4), at=(3.6, -1.6, 0))]
    join(foot, 'high_ledge_pebbles')
    spot_marker('high_ledge', (0, 0.5, H - 0.03), c, diam=1.0)
    return c


def build_narrow_tunnel():
    c = coll('narrow_tunnel')
    L = 4.0
    # the ridge: two big boulders and a roof boulder leaning on them
    left = rock(1, 'nl', c, (3.6, 4.4, 3.3), (-2.35, 0.0, -0.1), rz=0.0)
    right = rock(3, 'nr', c, (3.6, 4.4, 3.2), (2.35, 0.0, -0.1), rz=3.14)
    roof = rock(2, 'nf', c, (3.8, 4.2, 2.5), (0.0, 0.0, 1.0), rz=1.57)
    ends = [rock(2, 'ne1', c, (2.4, 3.0, 2.6), (-4.4, 0.3, -0.1), rz=2.2),
            rock(1, 'ne2', c, (2.4, 3.0, 2.4), (4.4, -0.2, -0.1), rz=5.0)]
    # bore: the low arch (1.15 m wide at the floor, 1.06 m high) through every rock
    prof = [(-0.575, -0.05), (0.575, -0.05), (0.55, 0.45), (0.4, 0.8), (0.2, 1.0), (-0.2, 1.0), (-0.4, 0.8), (-0.55, 0.45)]
    def loft(rings):
        """Closed tube through (y, scale) rings of the arch profile."""
        bm = bmesh.new()
        loops = [[bm.verts.new((x * s, y, (z + 0.05) * s - 0.05)) for x, z in prof] for y, s in rings]
        n = len(prof)
        for a, b in zip(loops, loops[1:]):
            for k in range(n):
                bm.faces.new([a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]])
        bm.faces.new(loops[0])
        bm.faces.new(loops[-1][::-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        return new_mesh('bore', bm, c, ['pq_cave_dark'])
    # the bore, with a flared cave mouth at both ends that narrows to the real 1.06 m tunnel
    rings = [(-L - 0.5, 1.75), (-2.9, 1.6), (-1.5, 1.0), (1.5, 1.0), (2.9, 1.6), (L + 0.5, 1.75)]
    for host in (left, right, roof):
        carve(host, loft(rings))
    join([left, right, roof] + ends, 'narrow_tunnel_rock')
    # stumps and a log by the mouth
    side = [forest('stump_oldTall.glb', 'k1', c, rz=0.6, size=(0.65, 0.65, 0.95), at=(-2.2, -3.0, 0)),
            forest('log_large.glb', 'k2', c, rz=0.5, size=(2.2, 0.7, 0.45), at=(2.4, -3.0, 0)),
            rock(3, 'k3', c, (0.7, 0.6, 0.4), (3.0, -2.9, 0), rz=1.0)]
    join(side, 'narrow_tunnel_side_rocks')
    # closed chamber behind: a ring of boulders against the back of the ridge
    ch = []
    for j, ang in enumerate((178, 222, 270, 318, 362)):
        a = math.radians(ang)
        rr = 2.55
        ch.append(rock(1 + j % 3, f'c{j}', c, (2.8, 2.5, 2.9 + 0.25 * (j % 2)),
                       (rr * math.cos(a), L / 2 + 1.5 - rr * math.sin(a), -0.1), rz=a * 2.3))
    join(ch, 'narrow_tunnel_chamber_rocks')
    spot_marker('narrow_tunnel', (0, L / 2 + 1.7, 0), c, diam=1.0)
    return c


# ---------------------------------------------------------------- export
def export(c, path):
    bpy.ops.object.select_all(action='DESELECT')
    for o in c.all_objects:
        o.hide_set(False)
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=True,
                              export_yup=True, export_extras=True, export_texcoords=True,
                              export_cameras=False, export_lights=False, export_materials='EXPORT',
                              export_image_format='JPEG', export_image_quality=85)


def stats(colls):
    rep = {}
    for n, c in colls.items():
        rep[n] = {o.name: tris(o) for o in c.all_objects if o.type == 'MESH'}
        rep[n]['_total'] = sum(rep[n].values())
    return rep


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = 'METRIC'
    palette()
    mat('pq_bank_moss', '2f4a36', rough=0.95)
    mat('pq_bank_dirt', '2b3229', rough=0.95)
    mat('pq_cave_dark', '1b2026', rough=0.95)
    stones = {i: build_stone(i) for i in (1, 2, 3)}
    colls = {}
    colls['portal'] = build_portal(stones)
    for i in (1, 2, 3):
        colls[f'stone_{i}'] = bpy.data.collections[f'stone_{i}']
    colls['acid_island'] = build_acid_island()
    colls['high_ledge'] = build_high_ledge()
    colls['narrow_tunnel'] = build_narrow_tunnel()
    print('PQ_STATS', json.dumps(stats(colls)))
    os.makedirs(OUT, exist_ok=True)
    if '--export' in ARGS:
        for n, c in colls.items():
            export(c, os.path.join(OUT, f'{n}.glb'))
    bpy.data.objects['portal_active'].hide_set(True)
    bpy.data.objects['portal_active'].hide_render = True
    # spread the collections in the .blend so the window shows them side by side
    for n, x in LAYOUT.items():
        for o in colls[n].all_objects:
            if o.parent is None:
                o.location.x += x
                o['pq_layout_offset_x'] = x
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)


main()
