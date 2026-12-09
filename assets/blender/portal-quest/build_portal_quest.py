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


# ---------------------------------------------------------------- portal
LAYOUT = {'portal': 0, 'stone_1': 7.5, 'stone_2': 8.5, 'stone_3': 9.5, 'acid_island': 21, 'high_ledge': 35, 'narrow_tunnel': 45}
ARCH_SCALE = 1.7
SHRINE_SCALE = 1.3
# shrine (KayKit standing stone with a front niche) placement: x, y, facing
SHRINES = {1: (-5.0, -1.2, math.radians(-18)), 2: (0.0, -5.2, 0.0), 3: (5.0, -1.2, math.radians(18))}
# niche of standing_stone_shrine at scale 1 (measured by ray probes)
NICHE = dict(w=0.36, z0=0.8, z1=1.45, front=-0.45, back=-0.27)


def build_socket(i, stone, c):
    """KayKit shrine stone + a cup in its niche with a cavity shaped like its stone."""
    k = SHRINE_SCALE
    x, y, rz = SHRINES[i]
    sh = kit('portal/standing_stone_shrine.glb', f'portal_socket_{i}', c,
             recolor={'light': 'pq_stone', 'dark': 'pq_stone_dark', 'green': 'pq_moss'}, scale=(k, k, k))
    # cup in the niche floor
    w = NICHE['w'] * k
    yb, yf = NICHE['back'] * k, NICHE['front'] * k - 0.03
    z0 = NICHE['z0'] * k
    hcup = 0.2
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector((w - 0.02, yb - yf, hcup)), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector((0, (yb + yf) / 2, z0 + hcup / 2)), verts=bm.verts)
    cup = new_mesh('cup', bm, c, ['pq_stone_dark'])
    mn, mx = bbox(stone)
    d = mx - mn
    sink = min(d.z * 0.4, hcup - 0.04)
    seat = Vector((0, (yb + yf) / 2 - 0.02, z0 + hcup - sink + d.z / 2))
    cut = stone.copy()
    cut.data = stone.data.copy()
    for s in range(len(cut.data.materials)):
        cut.data.materials[s] = MATS['pq_socket_hollow']
    cut.data.transform(Matrix.Diagonal((1.08, 1.08, 1.08, 1)))
    cut.location = seat
    c.objects.link(cut)
    b = cup.modifiers.new('cavity', 'BOOLEAN')
    b.operation = 'DIFFERENCE'
    b.object = cut
    b.solver = 'EXACT'
    b.material_mode = 'TRANSFER'
    apply_mods(cup)
    bpy.data.objects.remove(cut)
    # glyph above the niche, colour of the matching stone (a hint, not a secret)
    g = rune_bm(i, 0.16, 0.035)
    go = new_mesh('glyph', g, c, [f'pq_stone_{i}_rune'])
    so = go.modifiers.new('thick', 'SOLIDIFY')
    so.thickness = 0.02
    apply_mods(go)
    go.location = (0, NICHE['front'] * k - 0.012, NICHE['z1'] * k + 0.17)
    apply_xf(go, loc=True)
    sh = join([sh, cup, go], f'portal_socket_{i}')
    # place and turn towards the gate
    xf = Matrix.Translation((x, y, 0)) @ Matrix.Rotation(rz, 4, 'Z')
    sh.data.transform(xf)
    origin_to(sh, 'bottom')
    sh['pq_kind'] = 'socket'
    sh['pq_accepts'] = f'stone_{i}'
    empty(f'portal_socket_{i}_anchor', xf @ seat, c, {'pq_accepts': f'stone_{i}'})
    return sh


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
    for i in (1, 2, 3):
        build_socket(i, stones[i], c)
    build_portal_active(c, fr, cr)
    return c


def build_portal_active(c, frame, crown):
    def tree(o):
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bm.transform(o.matrix_world)
        return BVHTree.FromBMesh(bm)
    tf = tree(frame)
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
    tc = tree(crown)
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
def spot_marker(name, loc, c, diam=1.4):
    m = kit('setpieces/island_stone_platform.glb', f'{name}_stone_spot', c,
            recolor={'stone': 'pq_marker', 'stoneDark': 'pq_stone_dark'})
    fit(m, size=(diam, diam * 0.86, 0.1))
    mn, mx = bbox(m)
    m.location = (loc[0] - (mn.x + mx.x) / 2, loc[1] - (mn.y + mx.y) / 2, loc[2] - mn.z)
    apply_xf(m, loc=True)
    origin_to(m, 'bottom')
    shade_flat(m)
    m['pq_kind'] = 'stone_spot'
    top = bbox(m)[1].z
    empty(f'{name}_stone_anchor', (loc[0], loc[1], top + 0.35), c, {'pq_kind': 'stone_anchor'})
    return m


def join(objs, name):
    base = objs[0]
    with bpy.context.temp_override(active_object=base, selected_editable_objects=objs):
        bpy.ops.object.join()
    base.name = name
    base.data.name = name
    shade_flat(base)
    return base


def place(rel, c, x, y, z, s, rz, recolor=None, sz=None):
    sc = (s, s, sz if sz else s)
    o = kit(rel, 'p', c, rot=(0, 0, rz), scale=sc, recolor=recolor)
    o.location = (x, y, z)
    apply_xf(o, loc=True)
    return o


ROCK = {'light': 'pq_rock', 'dark': 'pq_stone_dark', 'green': 'pq_moss', 'Atlas': 'pq_rock', '*': 'pq_rock'}


def build_acid_island():
    c = coll('acid_island')
    R = ACID_SHORE_R
    # basin: raised rim (walkable top at 0.5 m) around a shallow dish, sits on flat ground
    bm = bmesh.new()
    seg = 32
    rings = [(R + 2.1, 0.0), (R + 1.0, 0.5), (R + 0.05, 0.5), (R - 0.15, 0.12), (R * 0.5, 0.04), (0.0, 0.04)]
    grid = []
    for (r, z) in rings:
        grid.append([bm.verts.new((r * math.cos(2 * math.pi * j / seg), r * math.sin(2 * math.pi * j / seg), z)) for j in range(seg)])
    for a, b in zip(grid, grid[1:]):
        for j in range(seg):
            bm.faces.new([a[j], a[(j + 1) % seg], b[(j + 1) % seg], b[j]])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.001)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    basin = new_mesh('acid_island_basin', bm, c, ['pq_stone_dark'])
    for p in basin.data.polygons:  # rim top in lighter stone
        if p.center.z > 0.45:
            p.material_index = 1
    basin.data.materials.append(MATS['pq_stone'])
    shade_flat(basin)
    # acid surface
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, segments=seg, radius=R + 0.05)
    bmesh.ops.translate(bm, verts=bm.verts, vec=Vector((0, 0, 0.32)))
    acid = new_mesh('acid_island_acid_surface', bm, c, ['pq_acid'])
    acid['pq_kind'] = 'hazard_surface'
    acid['pq_hazard'] = 'acid'
    # island: Kenney platformer rocky island, top at 0.85 m
    isl = kit('setpieces/island_rocky_hex.glb', 'acid_island_rock', c, recolor=ROCK)
    fit(isl, size=(2 * ISLAND_R, 2 * ISLAND_R, 1.0))
    mn, mx = bbox(isl)
    isl.location = (-(mn.x + mx.x) / 2, -(mn.y + mx.y) / 2, 0.85 - mx.z)
    apply_xf(isl, loc=True)
    shade_flat(isl)
    spot_marker('acid_island', (0, 0, 0.85), c, diam=1.2)
    # shore rocks on the outer slope of the rim (never inside the gap)
    rim = []
    for j in range(9):
        a = math.radians(15 + j * 20)
        rr = R + 1.75
        rel = 'setpieces/pool_shore_rock.glb' if j % 3 else 'setpieces/rock_tall_crag.glb'
        s = 1.6 if j % 3 else 1.0
        rim.append(place(rel, c, rr * math.cos(a), rr * math.sin(a), 0.0, s, a * 1.7, recolor=ROCK,
                         sz=None if j % 3 else 1.4))
    join(rim, 'acid_island_shore_rocks')
    return c


def build_high_ledge():
    c = coll('high_ledge')
    H = LEDGE_H
    # ledge block: Kenney platformer cliff block (grass overhang top)
    ledge = kit('setpieces/cliff_tall_ledge.glb', 'high_ledge_rock', c, recolor=ROCK)
    fit(ledge, size=(4.2, 4.2, H))
    mn, mx = bbox(ledge)
    ledge.location = (-(mn.x + mx.x) / 2, 0.6 - (mn.y + mx.y) / 2, -mn.z)
    apply_xf(ledge, loc=True)
    shade_flat(ledge)
    # back cliff, clearly taller, so the ledge reads as a shelf of a cliff
    back = [place('setpieces/rock_tall_crag.glb', c, -1.0, 3.1, 0, 3.6, 0.2, recolor=ROCK, sz=4.4),
            place('setpieces/rock_tall_crag.glb', c, 1.4, 3.2, 0, 3.2, 2.9, recolor=ROCK, sz=3.6)]
    bo = kit('setpieces/rock_boulder_large.glb', 'b', c, recolor=ROCK, rot=(0, 0, 1.0))
    fit(bo, size=(2.6, 2.4, 2.6))
    mn, mx = bbox(bo)
    bo.location = (2.4 - (mn.x + mx.x) / 2, 2.2 - (mn.y + mx.y) / 2, -mn.z - 0.1)
    apply_xf(bo, loc=True)
    join(back + [bo], 'high_ledge_cliff_back')
    spot_marker('high_ledge', (0, 0.5, bbox(ledge)[1].z - 0.01), c, diam=1.2)
    return c


def build_narrow_tunnel():
    c = coll('narrow_tunnel')
    L = 4.0  # tunnel length
    # rock mass: Kenney platformer cliff block stretched into a thick ridge
    wall = kit('setpieces/cliff_tall_ledge.glb', 'wall', c, recolor=ROCK)
    fit(wall, size=(7.0, L, 3.4))
    mn, mx = bbox(wall)
    wall.location = (-(mn.x + mx.x) / 2, -(mn.y + mx.y) / 2, -mn.z)
    apply_xf(wall, loc=True)
    # entrance facades: Kenney cave arch tile at both ends
    fa = kit('setpieces/tunnel_cave_entrance.glb', 'fa', c, scale=(TUNNEL_SX, 1.4, TUNNEL_SZ))
    fa.location = (0, -L / 2 - 0.12, 0)
    apply_xf(fa, loc=True)
    fb = kit('setpieces/tunnel_cave_entrance.glb', 'fb', c, rot=(0, 0, math.pi), scale=(TUNNEL_SX, 1.4, TUNNEL_SZ))
    fb.location = (0, L / 2 + 0.12, 0)
    apply_xf(fb, loc=True)
    # bore the tunnel with the arch profile (slightly inside the facade opening)
    prof = [(-0.36, 0), (0.36, 0), (0.34, 0.3), (0.24, 0.5), (0.12, 0.68), (-0.12, 0.68), (-0.24, 0.5), (-0.34, 0.3)]
    bm = bmesh.new()
    vs = [bm.verts.new((x * TUNNEL_SX, -L, (z - 0.02) * TUNNEL_SZ)) for x, z in prof]
    f = bm.faces.new(vs)
    ext = bmesh.ops.extrude_face_region(bm, geom=[f])
    bmesh.ops.translate(bm, verts=[v for v in ext['geom'] if isinstance(v, bmesh.types.BMVert)], vec=Vector((0, 2 * L, 0)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    cutter = new_mesh('cut', bm, c, ['pq_rock'])
    b = wall.modifiers.new('bore', 'BOOLEAN')
    b.operation = 'DIFFERENCE'
    b.object = cutter
    b.solver = 'EXACT'
    b.material_mode = 'TRANSFER'
    apply_mods(wall)
    bpy.data.objects.remove(cutter)
    # cliff wall tiles over the flat faces, either side of the arch
    tiles = []
    for (y, rz) in ((-L / 2 - 0.1, 0), (L / 2 + 0.1, math.pi)):
        for x in (-2.65, -1.45, 1.45, 2.65):
            t = kit('setpieces/cliff_rock_wall.glb', 't', c, rot=(0, 0, rz), scale=(1.3, 1.0, 3.0))
            t.location = (x, y, 0)
            apply_xf(t, loc=True)
            tiles.append(t)
    join([wall, fa, fb] + tiles, 'narrow_tunnel_rock')
    # boulders at both ends of the ridge so it reads as rock, not a box
    side = []
    for (x, y, s, rz) in ((-4.2, -0.3, 3.0, 0.5), (4.3, 0.4, 3.2, 2.3)):
        bo = kit('setpieces/rock_boulder_large.glb', 'b', c, recolor=ROCK, rot=(0, 0, rz))
        fit(bo, size=(s, s * 1.2, 3.6))
        mn, mx = bbox(bo)
        bo.location = (x - (mn.x + mx.x) / 2, y - (mn.y + mx.y) / 2, -mn.z - 0.1)
        apply_xf(bo, loc=True)
        side.append(bo)
    join(side, 'narrow_tunnel_side_rocks')
    # chamber behind: a horseshoe of chunky boulders, closed against the ridge so the
    # only way in is the tunnel
    ch = []
    for j, a in enumerate((178, 222, 270, 318, 362)):
        a = math.radians(a)
        rr = 2.55
        bo = kit('setpieces/rock_boulder_large.glb', 'b', c, recolor=ROCK, rot=(0, 0, a * 2.3))
        fit(bo, size=(2.8, 2.6, 3.0 + 0.3 * (j % 2)))
        mn, mx = bbox(bo)
        bo.location = (rr * math.cos(a) - (mn.x + mx.x) / 2, L / 2 + 1.5 - rr * math.sin(a) - (mn.y + mx.y) / 2, -mn.z - 0.1)
        apply_xf(bo, loc=True)
        ch.append(bo)
    join(ch, 'narrow_tunnel_chamber_rocks')
    spot_marker('narrow_tunnel', (0, L / 2 + 1.7, 0), c, diam=1.2)
    return c


# ---------------------------------------------------------------- export & render
def export(c, path):
    bpy.ops.object.select_all(action='DESELECT')
    for o in c.all_objects:
        o.hide_set(False)
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=True,
                              export_yup=True, export_extras=True, export_texcoords=False,
                              export_cameras=False, export_lights=False, export_materials='EXPORT')


def render_setup():
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.resolution_x, sc.render.resolution_y = 1024, 768
    sc.render.film_transparent = False
    sc.render.dither_intensity = 0.0
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGB'
    sc.render.image_settings.color_depth = '8'
    sc.render.image_settings.compression = 100
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    w = bpy.data.worlds.get('pq_night') or bpy.data.worlds.new('pq_night')
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = hexcol('1a2440')
    w.node_tree.nodes['Background'].inputs[1].default_value = 1.3
    sc.world = w
    rc = coll('_render')
    for n in list(rc.objects):
        bpy.data.objects.remove(n)
    def light(name, kind, rot, energy, color, loc=(0, 0, 10)):
        l = bpy.data.lights.new(name, kind)
        l.energy = energy
        l.color = hexcol(color)[:3]
        if kind == 'SUN':
            l.angle = math.radians(8)
        o = bpy.data.objects.new(name, l)
        o.rotation_euler = [math.radians(a) for a in rot]
        o.location = loc
        rc.objects.link(o)
    light('moon', 'SUN', (50, 0, -35), 4.5, 'c8d8ff')
    light('warm_rim', 'SUN', (65, 0, 150), 1.6, 'ffb070')
    light('fill', 'SUN', (120, 0, 30), 0.6, '7090ff')
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, segments=48, radius=60)
    g = new_mesh('_ground', bm, rc, [])
    gm = mat('_ground_mat', '1e2a26')
    g.data.materials.append(gm)
    g.location.z = -0.001
    return rc


def frame_camera(objs, out, lens=50, yaw=-35, pitch=22, pad=1.15, hide_ground=False):
    bpy.context.view_layer.update()
    sc = bpy.context.scene
    pts = []
    for o in objs:
        if o.type == 'MESH':
            pts += [o.matrix_world @ Vector(cc) for cc in o.bound_box]
    mn = Vector([min(p[i] for p in pts) for i in range(3)])
    mx = Vector([max(p[i] for p in pts) for i in range(3)])
    ctr = (mn + mx) / 2
    rad = (mx - mn).length / 2 * pad
    cam = bpy.data.objects.get('_cam')
    if not cam:
        cam = bpy.data.objects.new('_cam', bpy.data.cameras.new('_cam'))
        coll('_render').objects.link(cam)
    cam.data.lens = lens
    fov = cam.data.angle_y if sc.render.resolution_y < sc.render.resolution_x else cam.data.angle_x
    dist = rad / math.sin(fov / 2)
    y, p = math.radians(yaw), math.radians(pitch)
    d = Vector((math.sin(y) * math.cos(p), -math.cos(y) * math.cos(p), math.sin(p)))
    cam.location = ctr + d * dist
    cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    cam.data.clip_end = dist * 4
    sc.camera = cam
    bpy.data.objects['_ground'].hide_render = hide_ground
    sc.render.filepath = out
    bpy.ops.render.render(write_still=True)


def render_all(colls):
    rc = render_setup()
    names = list(colls.keys())
    for n in names:
        for m in names:
            colls[m].hide_render = (m != n)
        objs = list(colls[n].all_objects)
        pitch = 30 if n.startswith('stone') else 24
        lift = 0.4 if n.startswith("stone") else 0.0
        for o in objs:
            if o.parent is None:
                o.location.z += lift
        frame_camera(objs, os.path.join(OUT, f"{n}.png"), pitch=pitch, yaw=-22 if lift else -35)
        for o in objs:
            if o.parent is None:
                o.location.z -= lift
    # portal with the activated surface visible
    for m in names:
        colls[m].hide_render = (m != 'portal')
    frame_camera(list(colls['portal'].all_objects), os.path.join(OUT, 'portal_active.png'))
    bpy.data.objects['portal_active'].hide_render = True
    frame_camera(list(colls['portal'].all_objects), os.path.join(OUT, 'portal.png'))
    # lineup: everything side by side with a 1.6 m capsule
    offs = LAYOUT
    saved = {}
    for n, x in offs.items():
        colls[n].hide_render = False
        for o in colls[n].all_objects:
            if o.parent is None:
                saved[o.name] = o.location.copy()
                o.location.x += x
                if n.startswith('stone'):
                    o.location.z += 0.25
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=8, radius=0.3)
    for v in bm.verts:
        v.co.z += 0.5 if v.co.z > 0 else -0.5
        v.co.z += 0.8
    cap = new_mesh('_capsule', bm, rc, [])
    cap.data.materials.append(mat('_capsule_mat', 'f2c14e'))
    cap.location = (6.6, -0.6, 0)
    frame_camera([o for n in offs for o in colls[n].all_objects] + [cap], os.path.join(OUT, 'lineup.png'),
                 yaw=-12, pitch=18, lens=35, pad=0.72)
    for n, loc in saved.items():
        bpy.data.objects[n].location = loc
    bpy.data.objects.remove(cap)
    bpy.data.objects['portal_active'].hide_render = False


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
    stones = {i: build_stone(i) for i in (1, 2, 3)}
    colls = {}
    colls['portal'] = build_portal(stones)
    for i in (1, 2, 3):
        colls[f'stone_{i}'] = bpy.data.collections[f'stone_{i}']
    colls['acid_island'] = build_acid_island()
    colls['high_ledge'] = build_high_ledge()
    colls['narrow_tunnel'] = build_narrow_tunnel()
    # lay assets out side by side in the .blend for editing (exports are re-centred)
    print('PQ_STATS', json.dumps(stats(colls)))
    os.makedirs(OUT, exist_ok=True)
    if '--export' in ARGS:
        for n, c in colls.items():
            export(c, os.path.join(OUT, f'{n}.glb'))
    if '--render' in ARGS:
        render_all(colls)
    bpy.data.objects['portal_active'].hide_set(True)
    bpy.data.objects['portal_active'].hide_render = True
    # spread the collections in the .blend so the window shows them side by side
    offs = LAYOUT
    for n, x in offs.items():
        for o in colls[n].all_objects:
            if o.parent is None:
                o.location.x += x
                o['pq_layout_offset_x'] = x
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)


main()
