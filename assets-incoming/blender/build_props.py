"""The 8 objects of briefs/BRIEFS.md that had no CC0 asset, modelled from code in Blender.

Run inside Blender (any empty file): exec(open(path).read()) then build_all() and export_all().
Same look as the CC0 assets kept in ../glb: low poly, simple rounded shapes, flat facets, one matte
material per colour (roughness 1, metalness 0) taken from the palette of ../manifest.json, metres,
origin at the bottom centre (Blender Z up; the glTF export turns it into Y up, Blender -Y = front = +Z).
Each object is built in its own collection, then exported to <id>.glb next to this script.
"""
import math
import os
import random

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__)) if '__file__' in globals() else bpy.path.abspath('//')

PALETTE = {
    'wood_dark': '#6b4a3a', 'wood': '#9c6b4e', 'wood_light': '#c99a6e', 'stone_dark': '#5a5872',
    'stone': '#8a88a8', 'stone_light': '#b4b2cc', 'iron': '#3d3a4a', 'parchment': '#e8d6b0',
    'red': '#c8504a', 'orange': '#e8834a', 'yellow': '#f0c850', 'green': '#6fbf5a', 'green_dark': '#3f8a4e',
    'white': '#f2eee6', 'glass': '#dfe8ef',
}


def srgb(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c] + [1.0]


def mat(name):
    m = bpy.data.materials.get('M_' + name)
    if m:
        return m
    m = bpy.data.materials.new('M_' + name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = srgb(PALETTE[name])
    b.inputs['Roughness'].default_value = 1.0
    b.inputs['Metallic'].default_value = 0.0
    m.diffuse_color = srgb(PALETTE[name])
    return m


# --- tiny mesh kit: every part is a bmesh piece with one material, merged per object ----------------
class Kit:
    def __init__(self):
        self.bm = bmesh.new()
        self.mats = []

    def _mi(self, colour):
        if colour not in self.mats:
            self.mats.append(colour)
        return self.mats.index(colour)

    def add(self, colour, build, matrix=Matrix.Identity(4)):
        """build(bm) creates geometry in a scratch bmesh; it is transformed and merged with colour."""
        tmp = bmesh.new()
        build(tmp)
        bmesh.ops.transform(tmp, matrix=matrix, verts=tmp.verts)
        me = bpy.data.meshes.new('tmp')
        tmp.to_mesh(me)
        tmp.free()
        n0 = len(self.bm.faces)
        self.bm.from_mesh(me)
        bpy.data.meshes.remove(me)
        self.bm.faces.ensure_lookup_table()
        mi = self._mi(colour)
        for f in self.bm.faces[n0:]:
            f.material_index = mi
        return self

    def to_object(self, name, coll):
        me = bpy.data.meshes.new(name)
        self.bm.normal_update()
        self.bm.to_mesh(me)
        self.bm.free()
        for c in self.mats:
            me.materials.append(mat(c))
        for p in me.polygons:
            p.use_smooth = False
        ob = bpy.data.objects.new(name, me)
        coll.objects.link(ob)
        return ob


def ico(r=1.0, sub=1):
    return lambda bm: bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)


def uvs(r=1.0, seg=8, rings=6):
    return lambda bm: bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=r)


def cyl(r1, r2, h, seg=8):
    """Cone/cylinder from z=0 to z=h."""
    def b(bm):
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r1, radius2=r2, depth=h,
                              matrix=Matrix.Translation((0, 0, h / 2)))
    return b


def box(sx, sy, sz, bevel=0.0):
    """Box centred in x/y, from z=0 to z=sz, optional chamfer."""
    def b(bm):
        bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Diagonal((sx, sy, sz, 1)) @ Matrix.Translation((0, 0, 0.5)))
        if bevel:
            bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=1, affect='EDGES', clamp_overlap=True)
    return b


def prism(points, depth, y0=0.0):
    """Polygon in the XZ plane (list of (x, z)), extruded along +Y from y0 to y0 + depth."""
    def b(bm):
        vs = [bm.verts.new((x, y0, z)) for x, z in points]
        f = bm.faces.new(vs)
        r = bmesh.ops.extrude_face_region(bm, geom=[f])
        nv = [e for e in r['geom'] if isinstance(e, bmesh.types.BMVert)]
        bmesh.ops.translate(bm, vec=(0, depth, 0), verts=nv)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    return b


def T(loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    return (Matrix.Translation(loc) @ Euler([math.radians(a) for a in rot]).to_matrix().to_4x4()
            @ Matrix.Diagonal((*scale, 1)))


def new_coll(name):
    c = bpy.data.collections.get(name)
    if c:
        for o in list(c.objects):
            bpy.data.objects.remove(o)
    else:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
    return c


def ground(ob, keep_z=False):
    """Origin at the bottom centre of the bounding box (or keep z = 0 as the ground)."""
    vs = [v.co for v in ob.data.vertices]
    cx = (min(v.x for v in vs) + max(v.x for v in vs)) / 2
    cy = (min(v.y for v in vs) + max(v.y for v in vs)) / 2
    z0 = 0.0 if keep_z else min(v.z for v in vs)
    ob.data.transform(Matrix.Translation((-cx, -cy, -z0)))
    return Vector((cx, cy, z0))


# --- the 8 objects ------------------------------------------------------------------------------------
def mandrake():
    c = new_coll('ing_mandrake')
    k = Kit()
    # body: a plump turnip, narrower at the bottom
    def body(bm):
        bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=6, radius=1)
        for v in bm.verts:
            if v.co.z < 0:
                v.co.x *= 1 + v.co.z * 0.45
                v.co.y *= 1 + v.co.z * 0.45
    k.add('wood_light', body, T((0, 0, 0.125), scale=(0.062, 0.058, 0.085)))
    # legs and arms: short root cones
    for s in (-1, 1):
        k.add('wood_light', cyl(0.022, 0.006, 0.075, 6), T((s * 0.026, 0, 0.07), (0, s * 160, 0)))
        k.add('wood_light', cyl(0.016, 0.005, 0.04, 6), T((s * 0.05, 0, 0.13), (0, s * 135, 0)))
    # face: two eye holes and an O mouth (dark)
    for s in (-1, 1):
        k.add('wood_dark', uvs(0.011, 6, 4), T((s * 0.022, -0.055, 0.165), scale=(1, 0.5, 1.2)))
    k.add('wood_dark', uvs(0.014, 8, 4), T((0, -0.057, 0.128), scale=(1, 0.5, 1.15)))
    # tuft of 4 wide leaves on the head
    k.add('green_dark', cyl(0.012, 0.009, 0.04, 6), T((0, 0, 0.195)))
    for i, (ang, tilt, col) in enumerate(((0, 28, 'green'), (90, 32, 'green_dark'), (180, 25, 'green'),
                                          (270, 30, 'green_dark'))):
        k.add(col, uvs(1, 8, 5), T((0, 0, 0.225), (0, 0, ang)) @ T((0.03, 0, 0.045), (0, tilt, 0), (0.024, 0.009, 0.055)))
    ob = k.to_object('ing_mandrake', c)
    ground(ob)
    return ob


def newt_eye():
    c = new_coll('ing_newt_eye')
    k = Kit()
    k.add('glass', cyl(0.06, 0.1, 0.035, 10))
    k.add('glass', cyl(0.1, 0.1, 0.012, 10), T((0, 0, 0.033)))
    k.add('white', ico(0.095, 2), T((0, 0, 0.125), scale=(1, 1, 0.9)))
    # wide yellow iris looking forward and a little up, with a vertical reptile slit
    look = T((0, 0, 0.125), (-12, 0, 0))
    k.add('yellow', cyl(0.056, 0.05, 0.012, 12), look @ T((0, -0.085, 0), (90, 0, 0)))
    k.add('iron', box(0.014, 0.006, 0.07), look @ T((0, -0.098, -0.035)))
    ob = k.to_object('ing_newt_eye', c)
    ground(ob)
    return ob


def phoenix_feather():
    c = new_coll('ing_phoenix_feather')
    k = Kit()
    n = 14
    L = 0.36

    def centre(t):  # light S curve, curled tip
        x = 0.022 * math.sin(math.pi * 1.6 * t) + (0.03 * ((t - 0.82) / 0.18) ** 2 if t > 0.82 else 0)
        return Vector((x, 0, 0.035 + L * t))

    def width(t):
        w = 0.06 * math.sin(math.pi * min(t * 1.15, 1.0)) ** 0.6
        return w * (0.78 + 0.22 * abs(math.sin(math.pi * 4.5 * t)))   # flame-like lobes on the edges

    bands = [('red', 0.0, 0.4), ('orange', 0.4, 0.72), ('yellow', 0.72, 1.0)]
    for colour, a, b in bands:
        def vane(bm, a=a, b=b):
            rings = []
            steps = max(2, round((b - a) * n))
            for i in range(steps + 1):
                t = a + (b - a) * i / steps
                p = centre(t)
                w = max(width(t), 0.004)
                th = 0.01 * (1 - 0.6 * t)
                rings.append([bm.verts.new(p + Vector(o)) for o in ((-w, 0, 0.012), (0, -th, 0), (w, 0, -0.012), (0, th, 0))])
            for r0, r1 in zip(rings, rings[1:]):
                for j in range(4):
                    bm.faces.new((r0[j], r0[(j + 1) % 4], r1[(j + 1) % 4], r1[j]))
            bm.faces.new(list(reversed(rings[0])))
            bm.faces.new(rings[-1])
        k.add(colour, vane)
    def shaft(bm):   # follows the curve of the vane, sticks out under it into the stand
        ts = [i / 12 for i in range(13)]
        rings = []
        for t in ts:
            p = centre(t * 0.95) - Vector((0, 0, 0.035 * (1 - t)))
            r = 0.006 * (1 - 0.6 * t)
            rings.append([bm.verts.new(p + Vector((r * math.cos(a), r * math.sin(a), 0)))
                          for a in [2 * math.pi * j / 5 for j in range(5)]])
        for r0, r1 in zip(rings, rings[1:]):
            for j in range(5):
                bm.faces.new((r0[j], r0[(j + 1) % 5], r1[(j + 1) % 5], r1[j]))
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    k.add('parchment', shaft)
    k.add('wood_dark', cyl(0.05, 0.045, 0.025, 8))                               # small stand
    ob = k.to_object('ing_phoenix_feather', c)
    ground(ob)
    return ob


def toad_slime():
    c = new_coll('ing_toad_slime')
    k = Kit()
    k.add('stone', cyl(0.085, 0.14, 0.025, 12))                         # saucer
    k.add('stone', cyl(0.14, 0.15, 0.012, 12), T((0, 0, 0.022)))
    k.add('green', ico(1, 2), T((0, 0, 0.075), scale=(0.095, 0.085, 0.055)))   # three lobes
    k.add('green', ico(1, 1), T((0.06, 0.035, 0.06), scale=(0.055, 0.05, 0.04)))
    k.add('green', ico(1, 1), T((-0.055, 0.045, 0.058), scale=(0.05, 0.045, 0.035)))
    k.add('green', ico(1, 1), T((0.135, -0.02, 0.03), (0, 30, 0), scale=(0.03, 0.026, 0.045)))   # drip over the rim
    k.add('green_dark', ico(1, 1), T((0.15, -0.02, 0.0), scale=(0.018, 0.016, 0.022)))
    for p, r in (((-0.02, -0.03, 0.115), 0.02), ((0.04, 0.0, 0.105), 0.015), ((-0.05, 0.03, 0.095), 0.012)):
        k.add('green_dark', ico(r, 1), T(p))                             # bubbles
    ob = k.to_object('ing_toad_slime', c)
    ground(ob)
    return ob


def acid_pit():
    """Pit 10 m (X) x 4 m (Z in three.js), origin at ground level in the middle. The acid surface is a
    separate subdivided plane named Acid_Surface, 15 cm under the ground, for the game's TSL shader."""
    c = new_coll('obstacle_acid_pit')
    rnd = random.Random(7)
    k = Kit()
    X, Y, D = 5.0, 2.0, 0.6
    # inner walls and floor of the pit
    def walls(bm):
        bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Translation((0, 0, -D / 2)) @ Matrix.Diagonal((2 * X, 2 * Y, D, 1)))
        top = [f for f in bm.faces if f.normal.z > 0.5]
        bmesh.ops.delete(bm, geom=top, context='FACES')
        bmesh.ops.reverse_faces(bm, faces=bm.faces)        # seen from the inside
    k.add('stone_dark', walls)
    # rim of rounded pebbles, a little over the edge
    def ring_points(step):
        pts = []
        for x0, x1, y, side in ((-X, X, -Y, 'y'), (-X, X, Y, 'y')):
            m = int(2 * X / step)
            pts += [(x0 + (i + 0.5) * 2 * X / m, y, side) for i in range(m)]
        m = int(2 * Y / step)
        pts += [(x, -Y + (i + 0.5) * 2 * Y / m, 'x') for x in (-X, X) for i in range(m)]
        return pts
    for i, (x, y, side) in enumerate(ring_points(0.55)):
        s = rnd.uniform(0.85, 1.15)
        sc = (0.34 * s, 0.26 * s, 0.15) if side == 'y' else (0.26 * s, 0.34 * s, 0.15)
        col = 'stone' if i % 3 else 'stone_dark'
        k.add(col, ico(1, 1), T((x, y, 0.0), (0, 0, rnd.uniform(-15, 15)), sc))
    for x, y in ((-X, -Y), (X, -Y), (-X, Y), (X, Y)):          # bigger corner stones
        k.add('stone_dark', ico(1, 1), T((x, y, 0.0), (0, 0, 45), (0.38, 0.38, 0.15)))
    # bones sticking out of the acid
    for (x, y, rz, ry) in ((-2.6, 0.6, 30, 35), (1.8, -0.9, -50, 28), (3.4, 1.1, 75, 40)):
        def bone(bm):
            bmesh.ops.create_cone(bm, cap_ends=True, segments=6, radius1=0.04, radius2=0.04, depth=0.5)
            for z in (-0.25, 0.25):
                for dx in (-0.035, 0.035):
                    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.05, matrix=Matrix.Translation((dx, 0, z)))
        k.add('white', bone, T((x, y, -0.15), (0, ry, rz)))
    for x, y, r in ((-1.0, -0.6, 0.12), (0.6, 0.9, 0.09), (2.7, -0.2, 0.1), (-3.6, -1.0, 0.07)):
        k.add('green', ico(r, 1), T((x, y, -0.15), scale=(1, 1, 0.6)))     # bubbles
    ob = k.to_object('obstacle_acid_pit', c)
    # acid surface: 10 x 4 m plane, 40 x 16 quads, 15 cm under the ground
    me = bpy.data.meshes.new('Acid_Surface')
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=40, y_segments=16, size=1, matrix=Matrix.Translation((0, 0, -0.15))
                          @ Matrix.Diagonal((X, Y, 1, 1)))
    uv = bm.loops.layers.uv.new('UVMap')
    for f in bm.faces:
        for lp in f.loops:
            lp[uv].uv = ((lp.vert.co.x + X) / (2 * X), (lp.vert.co.y + Y) / (2 * Y))
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat('green'))
    acid = bpy.data.objects.new('Acid_Surface', me)
    c.objects.link(acid)
    acid.parent = ob
    return ob


def ledge():
    """2 m module of a 1.7 m climbable stone face, 0.4 m deep; origin at the bottom centre of the front face."""
    c = new_coll('obstacle_ledge')
    rnd = random.Random(3)
    k = Kit()
    W, H, Dp = 2.0, 1.7, 0.4
    k.add('stone_dark', box(W, Dp - 0.03, H - 0.12), T((0, Dp / 2 + 0.015, 0)))     # joints behind the blocks
    rows = [(0.0, 0.42), (0.42, 0.40), (0.82, 0.38), (1.2, 0.36)]
    for r, (z0, h) in enumerate(rows):
        x = -W / 2 + (0.0 if r % 2 == 0 else -0.25)
        while x < W / 2 - 0.05:
            w = rnd.uniform(0.45, 0.75)
            x1 = min(x + w, W / 2)
            x0 = max(x, -W / 2)
            if x1 - x0 > 0.12:
                col = 'stone' if rnd.random() < 0.6 else 'stone_light'
                inset = rnd.uniform(0.0, 0.015)
                k.add(col, box(x1 - x0 - 0.025, Dp - inset, h - 0.025, bevel=0.03),
                      T(((x0 + x1) / 2, Dp / 2 + inset, z0 + 0.0125)))
            x += w
    # rounded cornice on top, slightly overhanging the face
    def cornice(bm):
        bmesh.ops.create_cone(bm, cap_ends=True, segments=8, radius1=0.08, radius2=0.08, depth=W,
                              matrix=Matrix.Rotation(math.radians(90), 4, 'Y'))
    k.add('stone_light', box(W, Dp + 0.04, 0.06, bevel=0.015), T((0, Dp / 2 - 0.02, 1.56)))
    k.add('stone_light', cornice, T((0, 0.03, H - 0.08)))
    k.add('stone_light', box(W, Dp - 0.06, 0.08), T((0, Dp / 2 + 0.03, H - 0.08)))
    # three protruding holds
    for x, z in ((-0.55, 0.5), (0.35, 0.92), (-0.15, 1.3)):
        k.add('stone_light', box(0.22, 0.14, 0.1, bevel=0.03), T((x, -0.05, z)))
    # moss on the top edge and a patch on the face
    for x, s in ((-0.7, 0.16), (-0.45, 0.11), (0.55, 0.14), (0.8, 0.1)):
        k.add('green', ico(1, 1), T((x, -0.02, H - 0.05), scale=(s, 0.07, 0.05)))
    k.add('green_dark', ico(1, 1), T((0.65, -0.01, 0.55), scale=(0.12, 0.03, 0.09)))
    ob = k.to_object('obstacle_ledge', c)
    # origin: bottom centre of the front face (front = -Y)
    vs = [v.co for v in ob.data.vertices]
    ob.data.transform(Matrix.Translation((0, 0, -min(v.z for v in vs))))
    top = max(v.co.z for v in ob.data.vertices)
    ob.data.transform(Matrix.Diagonal((1, 1, H / top, 1)))   # exactly 1.7 m (the moss is kept inside)
    return ob


def tunnel():
    """10 m wall, 3 m thick and 3 m high, with a 1.2 x 0.95 m round-topped opening; origin bottom centre."""
    c = new_coll('obstacle_tunnel')
    rnd = random.Random(11)
    k = Kit()
    W, Th, H = 10.0, 3.0, 3.0
    hw, sh = 0.6, 0.35            # half width of the opening, height of its straight sides (0.35 + 0.6 = 0.95)
    arc = [(hw * math.cos(a), sh + hw * math.sin(a)) for a in [math.pi * i / 12 for i in range(13)]]
    # outline of the front face: left foot, up the left jamb, over the arch (arc[12] is the left end,
    # arc[0] the right end), down the right jamb, then round the wall
    outline = [(-W / 2, 0), (-hw, 0)] + [arc[i] for i in range(12, -1, -1)] + [(hw, 0), (W / 2, 0), (W / 2, H), (-W / 2, H)]
    k.add('stone', prism(outline, Th, -Th / 2))
    # dark inside of the passage (a lining just inside the opening)
    lining = [(-hw + 0.01, 0)] + [((hw - 0.01) * math.cos(a), sh + (hw - 0.01) * math.sin(a))
                                  for a in [math.pi * i / 12 for i in range(12, -1, -1)]] + [(hw - 0.01, 0)]
    def tube(bm):
        bot = [bm.verts.new((x, -Th / 2 + 0.01, z)) for x, z in lining]
        top = [bm.verts.new((x, Th / 2 - 0.01, z)) for x, z in lining]
        for i in range(len(lining) - 1):
            bm.faces.new((bot[i], top[i], top[i + 1], bot[i + 1]))
    k.add('iron', tube)
    # voussoirs round the arch and jamb stones, on both faces, keystone bigger
    for yface, sgn in ((-Th / 2, -1), (Th / 2, 1)):
        n = 7
        for i in range(n):
            a0 = math.pi * i / n
            a1 = math.pi * (i + 1) / n
            r0, r1 = hw, hw + (0.36 if i == n // 2 else 0.28)
            pts = [(r0 * math.cos(a0), sh + r0 * math.sin(a0)), (r1 * math.cos(a0), sh + r1 * math.sin(a0)),
                   (r1 * math.cos(a1), sh + r1 * math.sin(a1)), (r0 * math.cos(a1), sh + r0 * math.sin(a1))]
            # small gap between stones
            cx = sum(p[0] for p in pts) / 4
            cz = sum(p[1] for p in pts) / 4
            pts = [(cx + (x - cx) * 0.93, cz + (z - cz) * 0.93) for x, z in pts]
            pts = list(reversed(pts))
            y0 = yface - 0.07 if sgn < 0 else yface
            k.add('stone_light', prism(pts, 0.07, y0))
        for s in (-1, 1):
            for z0, z1 in ((0.0, 0.17), (0.18, 0.34)):
                x0, x1 = sorted((s * hw, s * (hw + 0.3)))
                pts = [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]
                y0 = yface - 0.07 if sgn < 0 else yface
                k.add('stone_light', prism(pts, 0.07, y0))
    # loose bricks on the front face, and a few dark holes where bricks are missing
    for i in range(14):
        x = rnd.choice([-1, 1]) * rnd.uniform(1.3, 4.6)
        z = rnd.uniform(0.3, 2.7)
        col = 'iron' if i % 4 == 0 else 'stone_light'
        out = 0.01 if col == 'iron' else 0.05
        for yface, sgn in ((-Th / 2, -1), (Th / 2, 1)):
            k.add(col, box(0.42, out * 2, 0.2), T((x, yface, z)))
    ob = k.to_object('obstacle_tunnel', c)
    ground(ob)
    return ob


def exit_portal():
    """Runic stone ring on a round two-step slab; the inner ring Portal_Ring is separate for the glow shader."""
    c = new_coll('exit_portal')
    k = Kit()
    k.add('stone_light', cyl(2.0, 2.0, 0.15, 16))
    k.add('stone_light', cyl(1.75, 1.75, 0.15, 16), T((0, 0, 0.15)))
    R_in, R_out, depth, zc = 1.6, 1.8, 0.4, 2.0      # inner diameter 3.2 m, top at 3.8 m
    n = 14
    for i in range(n):                                # blocky ring of voussoirs with small gaps
        a0 = 2 * math.pi * i / n + 0.012
        a1 = 2 * math.pi * (i + 1) / n - 0.012
        pts = [(R_in * math.cos(a0), zc + R_in * math.sin(a0)), (R_out * math.cos(a0), zc + R_out * math.sin(a0)),
               (R_out * math.cos(a1), zc + R_out * math.sin(a1)), (R_in * math.cos(a1), zc + R_in * math.sin(a1))]
        k.add('stone', prism(list(reversed(pts)), depth, -depth / 2))
    k.add('stone', box(1.0, 0.6, 0.25, bevel=0.05), T((0, 0, 0.2)))          # foot where the ring meets the slab
    # runes in relief on both faces, and 4 crystals set in the ring
    for i in range(10):
        a = 2 * math.pi * (i + 0.5) / 10 + math.pi / 2
        r = (R_in + R_out) / 2
        for y, s in ((-depth / 2, -1), (depth / 2, 1)):
            k.add('yellow', box(0.05, 0.03, 0.12), T((r * math.cos(a), y, zc + r * math.sin(a) - 0.06), (0, -math.degrees(a), 0)))
    for a in (40, 140, 220, 320):
        ar = math.radians(a)
        r = R_out + 0.02
        def crystal(bm):
            bmesh.ops.create_cone(bm, cap_ends=True, segments=4, radius1=0.16, radius2=0.0, depth=0.34,
                                  matrix=Matrix.Translation((0, 0, 0.17)))
            bmesh.ops.create_cone(bm, cap_ends=True, segments=4, radius1=0.16, radius2=0.0, depth=0.16,
                                  matrix=Matrix.Rotation(math.pi, 4, 'X') @ Matrix.Translation((0, 0, 0.08)))
        k.add('yellow', crystal, T((r * math.cos(ar) * 0.97, 0, zc + r * math.sin(ar) * 0.97), (0, 90 - a, 0)))
    ob = k.to_object('exit_portal', c)
    # inner glowing ring, separate object for the game's shader
    me = bpy.data.meshes.new('Portal_Ring')
    bm = bmesh.new()
    # a torus just inside the stone ring (major radius 1.54 m, tube 0.07 m), axis along the walk-through direction
    nu, nv, Rm, rt = 32, 6, R_in - 0.06, 0.07
    vs = [[bm.verts.new(((Rm + rt * math.cos(b)) * math.cos(a), (Rm + rt * math.cos(b)) * math.sin(a), rt * math.sin(b)))
           for b in [2 * math.pi * j / nv for j in range(nv)]] for a in [2 * math.pi * i / nu for i in range(nu)]]
    for i in range(nu):
        for j in range(nv):
            bm.faces.new((vs[i][j], vs[(i + 1) % nu][j], vs[(i + 1) % nu][(j + 1) % nv], vs[i][(j + 1) % nv]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    me.transform(Matrix.Translation((0, 0, zc)) @ Matrix.Rotation(math.radians(90), 4, 'X'))
    me.materials.append(mat('yellow'))
    ring = bpy.data.objects.new('Portal_Ring', me)
    c.objects.link(ring)
    off = ground(ob)
    ring.data.transform(Matrix.Translation(-off))
    ring.parent = ob
    return ob


BUILDERS = [('ing_mandrake', mandrake), ('ing_newt_eye', newt_eye), ('ing_phoenix_feather', phoenix_feather),
            ('ing_toad_slime', toad_slime), ('obstacle_acid_pit', acid_pit), ('obstacle_ledge', ledge),
            ('obstacle_tunnel', tunnel), ('exit_portal', exit_portal)]


def build_all():
    return {name: fn().name for name, fn in BUILDERS}


def export_all(out=HERE):
    files = {}
    for name, _ in BUILDERS:
        ob = bpy.data.objects[name]
        for o in bpy.context.view_layer.objects:
            o.select_set(False)
        ob.select_set(True)
        for ch in ob.children:
            ch.select_set(True)
        bpy.context.view_layer.objects.active = ob
        loc = ob.location.copy()
        ob.location = (0, 0, 0)
        path = os.path.join(out, name + '.glb')
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_yup=True,
                                  export_apply=True, export_animations=False, export_materials='EXPORT')
        ob.location = loc
        files[name] = path
    return files
