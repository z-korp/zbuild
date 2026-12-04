"""The 8 objects of briefs/BRIEFS.md that had no CC0 asset, modelled from code in Blender.

Run inside Blender (any empty file, interactive session: the UV pass uses the UV operators):
exec(open(path).read()) then build_all() and export_all().

Look (second pass, "Peak"-like stylised): chunky rounded shapes with readable silhouettes, smooth
shading split at 40 degrees so round forms read soft under a toon ramp while bevelled blocks keep crisp
edges, wide bevels on every block. One matte material per colour (roughness 1, metalness 0) from the
palette of ../manifest.json, material names unchanged (M_<colour>: the game swaps M_green and M_yellow).

Organisation: each object is an Empty named after its id (origin at the bottom centre on the ground,
z = 0) with one mesh child per colourable part (<Object>_<Part>, one material each), so the parts can be
recoloured or swapped one by one. Acid_Surface and Portal_Ring keep their names for the game's shaders.
Every part has a UV map packed in the 0-1 square (Acid_Surface and Portal_Ring: analytic UVs).
Metres, Blender Z up (the glTF export turns it into Y up, Blender -Y = front = +Z).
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
SMOOTH_ANGLE = math.radians(40)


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


# --- mesh kit: geometry is gathered per named part (one colour each), one mesh object per part ---------
class Kit:
    def __init__(self, prefix):
        self.prefix = prefix
        self.parts = {}      # part name -> (colour, bmesh)

    def add(self, part, colour, build, matrix=Matrix.Identity(4)):
        """build(bm) creates geometry in a scratch bmesh; it is transformed and merged into `part`."""
        if part not in self.parts:
            self.parts[part] = (colour, bmesh.new())
        assert self.parts[part][0] == colour, f'{part}: one colour per part'
        tmp = bmesh.new()
        build(tmp)
        bmesh.ops.transform(tmp, matrix=matrix, verts=tmp.verts)
        me = bpy.data.meshes.new('tmp')
        tmp.to_mesh(me)
        tmp.free()
        self.parts[part][1].from_mesh(me)
        bpy.data.meshes.remove(me)
        return self

    def to_objects(self, name, coll):
        """Empty `name` with one mesh child per part, origin on the ground at the bottom centre."""
        root = bpy.data.objects.new(name, None)
        root.empty_display_type = 'PLAIN_AXES'
        root.empty_display_size = 0.1
        coll.objects.link(root)
        for part, (colour, bm) in self.parts.items():
            obname = f'{self.prefix}_{part}'
            me = bpy.data.meshes.new(obname)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            bm.normal_update()
            bm.to_mesh(me)
            bm.free()
            me.materials.append(mat(colour))
            ob = bpy.data.objects.new(obname, me)
            coll.objects.link(ob)
            ob.parent = root
        return root


def parts_of(root):
    return [o for o in root.children_recursive if o.type == 'MESH']


def finish(root, keep_z=False, uv=True, centre=True):
    """Bottom centre to the origin, smooth shading split by angle, UVs packed per part."""
    if centre:
        ground(root, keep_z)
    for ob in parts_of(root):
        me = ob.data
        me.shade_smooth()
        me.set_sharp_from_angle(angle=SMOOTH_ANGLE)
        if uv and not me.uv_layers:
            smart_uv(ob)
    return root


def smart_uv(ob):
    vl = bpy.context.view_layer
    for o in bpy.context.selected_objects:
        o.select_set(False)
    vl.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.02, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    ob.select_set(False)


def ico(r=1.0, sub=2):
    return lambda bm: bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)


def uvs(r=1.0, seg=16, rings=10):
    return lambda bm: bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=r)


def cyl(r1, r2, h, seg=16, bevel=0.0):
    """Cone/cylinder from z=0 to z=h, optional rounded rim."""
    def b(bm):
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r1, radius2=r2, depth=h,
                              matrix=Matrix.Translation((0, 0, h / 2)))
        if bevel:
            rims = [e for e in bm.edges if not e.is_manifold or
                    abs(e.link_faces[0].normal.dot(e.link_faces[1].normal)) < 0.5]
            bmesh.ops.bevel(bm, geom=rims, offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
    return b


def box(sx, sy, sz, bevel=0.0, seg=2):
    """Box centred in x/y, from z=0 to z=sz, optional rounded chamfer."""
    def b(bm):
        bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Diagonal((sx, sy, sz, 1)) @ Matrix.Translation((0, 0, 0.5)))
        if bevel:
            bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=seg, affect='EDGES', clamp_overlap=True)
    return b


def prism(points, depth, y0=0.0, bevel=0.0):
    """Polygon in the XZ plane (list of (x, z)), extruded along +Y from y0 to y0 + depth."""
    def b(bm):
        vs = [bm.verts.new((x, y0, z)) for x, z in points]
        f = bm.faces.new(vs)
        r = bmesh.ops.extrude_face_region(bm, geom=[f])
        nv = [e for e in r['geom'] if isinstance(e, bmesh.types.BMVert)]
        bmesh.ops.translate(bm, vec=(0, depth, 0), verts=nv)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        if bevel:
            bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    return b


def T(loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    return (Matrix.Translation(loc) @ Euler([math.radians(a) for a in rot]).to_matrix().to_4x4()
            @ Matrix.Diagonal((*scale, 1)))


def new_coll(name):
    c = bpy.data.collections.get(name)
    if c:
        for o in list(c.objects):
            data = o.data
            bpy.data.objects.remove(o)
            if data is not None and data.users == 0:
                bpy.data.meshes.remove(data)
    else:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
    return c


def ground(root, keep_z=False):
    """Move every part so the root sits at the bottom centre of the whole object (or keep z = 0)."""
    vs = [o.matrix_parent_inverse @ o.matrix_basis @ v.co for o in parts_of(root) for v in o.data.vertices]
    cx = (min(v.x for v in vs) + max(v.x for v in vs)) / 2
    cy = (min(v.y for v in vs) + max(v.y for v in vs)) / 2
    z0 = 0.0 if keep_z else min(v.z for v in vs)
    for o in parts_of(root):
        o.data.transform(Matrix.Translation((-cx, -cy, -z0)))
    return Vector((cx, cy, z0))


# --- the 8 objects ------------------------------------------------------------------------------------
def mandrake():
    """Plump pear-shaped root with stubby limbs, a surprised face and a big two-tone leaf tuft."""
    c = new_coll('ing_mandrake')
    k = Kit('Mandrake')

    def body(bm):
        bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=12, radius=1)
        for v in bm.verts:
            if v.co.z < 0:       # narrower towards the tip of the root
                s = 1 + v.co.z * 0.42
                v.co.x *= s
                v.co.y *= s
            else:                # broad round shoulders
                v.co.x *= 1.04
                v.co.y *= 1.04
    k.add('Body', 'wood_light', body, T((0, 0, 0.125), scale=(0.066, 0.06, 0.088)))
    for s in (-1, 1):            # legs and arms: soft tapered roots
        k.add('Body', 'wood_light', cyl(0.024, 0.008, 0.075, 10), T((s * 0.028, 0, 0.072), (0, s * 160, 0)))
        k.add('Body', 'wood_light', uvs(0.009, 8, 6), T((s * 0.054, 0, 0.004)))
        k.add('Body', 'wood_light', cyl(0.018, 0.006, 0.045, 10), T((s * 0.054, 0, 0.135), (0, s * 128, 0)))
    for s in (-1, 1):            # face: two big oval eyes, open O mouth (dark), set into the front
        k.add('Face', 'wood_dark', uvs(0.012, 12, 8), T((s * 0.024, -0.056, 0.168), scale=(1, 0.45, 1.3)))
    k.add('Face', 'wood_dark', uvs(0.015, 12, 8), T((0, -0.059, 0.13), scale=(1, 0.45, 1.2)))
    k.add('Stem', 'green_dark', cyl(0.014, 0.01, 0.04, 10), T((0, 0, 0.196)))
    for ang, tilt, part, colour in ((0, 26, 'Leaves', 'green'), (90, 34, 'LeavesDark', 'green_dark'),
                                    (180, 24, 'Leaves', 'green'), (270, 32, 'LeavesDark', 'green_dark')):
        def leaf(bm):           # wide spoon leaf, thicker in the middle, curled tip
            bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=1)
            for v in bm.verts:
                v.co.x += 0.25 * (v.co.z + 1) ** 2 * 0.25
        k.add(part, colour, leaf, T((0, 0, 0.226), (0, 0, ang)) @ T((0.03, 0, 0.048), (0, tilt, 0), (0.027, 0.01, 0.058)))
    return finish(k.to_objects('ing_mandrake', c))


def newt_eye():
    """Big glossy eyeball on a glass dish, wide yellow iris with a reptile slit."""
    c = new_coll('ing_newt_eye')
    k = Kit('NewtEye')
    k.add('Dish', 'glass', cyl(0.062, 0.1, 0.035, 24, bevel=0.006))
    k.add('Dish', 'glass', cyl(0.1, 0.1, 0.012, 24, bevel=0.005), T((0, 0, 0.033)))
    k.add('Ball', 'white', ico(0.095, 3), T((0, 0, 0.125), scale=(1, 1, 0.92)))
    look = T((0, 0, 0.125), (-12, 0, 0))
    k.add('Iris', 'yellow', cyl(0.058, 0.052, 0.014, 24, bevel=0.004), look @ T((0, -0.084, 0), (90, 0, 0)))
    def slit(bm):
        bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=1)
    k.add('Pupil', 'iron', slit, look @ T((0, -0.099, 0), scale=(0.008, 0.005, 0.038)))
    k.add('Highlight', 'white', uvs(1, 10, 6), look @ T((0.022, -0.1, 0.024), scale=(0.011, 0.004, 0.011)))
    return finish(k.to_objects('ing_newt_eye', c))


def phoenix_feather():
    """Big S-curved flame feather in three colour bands, visible shaft, on a small round stand."""
    c = new_coll('ing_phoenix_feather')
    k = Kit('Feather')
    n = 28
    L = 0.36

    def centre(t):  # light S curve, curled tip
        x = 0.022 * math.sin(math.pi * 1.6 * t) + (0.03 * ((t - 0.82) / 0.18) ** 2 if t > 0.82 else 0)
        return Vector((x, 0, 0.035 + L * t))

    def width(t):
        w = 0.062 * math.sin(math.pi * min(t * 1.15, 1.0)) ** 0.6
        return w * (0.76 + 0.24 * abs(math.sin(math.pi * 4.5 * t)))   # flame-like lobes on the edges

    bands = [('VaneBase', 'red', 0.0, 0.4), ('VaneMid', 'orange', 0.4, 0.72), ('VaneTip', 'yellow', 0.72, 1.0)]
    ring_n = 8
    for part, colour, a, b in bands:
        def vane(bm, a=a, b=b):
            rings = []
            steps = max(3, round((b - a) * n))
            for i in range(steps + 1):
                t = a + (b - a) * i / steps
                p = centre(t)
                w = max(width(t), 0.004)
                th = 0.011 * (1 - 0.6 * t)
                # lens-shaped cross-section: thick in the middle, thin edges
                rings.append([bm.verts.new(p + Vector((w * math.cos(u), th * math.sin(u), -0.012 * math.cos(u))))
                              for u in [2 * math.pi * j / ring_n for j in range(ring_n)]])
            for r0, r1 in zip(rings, rings[1:]):
                for j in range(ring_n):
                    bm.faces.new((r0[j], r0[(j + 1) % ring_n], r1[(j + 1) % ring_n], r1[j]))
            bm.faces.new(list(reversed(rings[0])))
            bm.faces.new(rings[-1])
        k.add(part, colour, vane)

    def shaft(bm):   # follows the curve of the vane, sticks out under it into the stand
        rings = []
        for i in range(25):
            t = i / 24
            p = centre(t * 0.95) - Vector((0, 0, 0.035 * (1 - t)))
            r = 0.006 * (1 - 0.6 * t)
            rings.append([bm.verts.new(p + Vector((r * math.cos(a), r * math.sin(a), 0)))
                          for a in [2 * math.pi * j / 8 for j in range(8)]])
        for r0, r1 in zip(rings, rings[1:]):
            for j in range(8):
                bm.faces.new((r0[j], r0[(j + 1) % 8], r1[(j + 1) % 8], r1[j]))
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    k.add('Shaft', 'parchment', shaft)
    k.add('Stand', 'wood_dark', cyl(0.052, 0.046, 0.026, 20, bevel=0.007))
    return finish(k.to_objects('ing_phoenix_feather', c))


def toad_slime():
    """Thick three-lobed jelly on a saucer, a drip over the rim and three bubbles."""
    c = new_coll('ing_toad_slime')
    k = Kit('ToadSlime')
    k.add('Saucer', 'stone', cyl(0.085, 0.14, 0.025, 28, bevel=0.006))
    k.add('Saucer', 'stone', cyl(0.14, 0.15, 0.012, 28, bevel=0.005), T((0, 0, 0.022)))
    k.add('Jelly', 'green', ico(1, 3), T((0, 0, 0.075), scale=(0.097, 0.087, 0.057)))   # three soft lobes
    k.add('Jelly', 'green', ico(1, 2), T((0.062, 0.035, 0.06), scale=(0.057, 0.052, 0.042)))
    k.add('Jelly', 'green', ico(1, 2), T((-0.056, 0.045, 0.058), scale=(0.052, 0.047, 0.037)))
    k.add('Jelly', 'green', ico(1, 2), T((0.135, -0.02, 0.03), (0, 30, 0), scale=(0.031, 0.027, 0.046)))   # drip
    k.add('Drop', 'green_dark', ico(1, 2), T((0.15, -0.02, 0.0), scale=(0.019, 0.017, 0.023)))
    for p, r in (((-0.02, -0.03, 0.118), 0.021), ((0.04, 0.0, 0.108), 0.016), ((-0.05, 0.03, 0.097), 0.013)):
        k.add('Bubbles', 'green_dark', ico(r, 2), T(p))
    return finish(k.to_objects('ing_toad_slime', c))


def acid_pit():
    """Pit 10 m (X) x 4 m (Z in three.js), origin at ground level in the middle. The acid surface is a
    separate subdivided plane named Acid_Surface, 15 cm under the ground, for the game's TSL shader."""
    c = new_coll('obstacle_acid_pit')
    rnd = random.Random(7)
    k = Kit('AcidPit')
    X, Y, D = 5.0, 2.0, 0.6

    def walls(bm):       # inner walls and floor of the pit, seen from the inside
        bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Translation((0, 0, -D / 2)) @ Matrix.Diagonal((2 * X, 2 * Y, D, 1)))
        top = [f for f in bm.faces if f.normal.z > 0.5]
        bmesh.ops.delete(bm, geom=top, context='FACES')
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    k.add('Walls', 'stone_dark', walls)

    def ring_points(step):
        pts = []
        for y in (-Y, Y):
            m = int(2 * X / step)
            pts += [(-X + (i + 0.5) * 2 * X / m, y, 'y') for i in range(m)]
        m = int(2 * Y / step)
        pts += [(x, -Y + (i + 0.5) * 2 * Y / m, 'x') for x in (-X, X) for i in range(m)]
        return pts
    for i, (x, y, side) in enumerate(ring_points(0.55)):     # rim of puffy pebbles over the edge
        s = rnd.uniform(0.85, 1.15)
        sc = (0.34 * s, 0.27 * s, 0.145) if side == 'y' else (0.27 * s, 0.34 * s, 0.145)
        part, col = ('Rim', 'stone') if i % 3 else ('RimDark', 'stone_dark')
        k.add(part, col, ico(1, 2), T((x, y, 0.0), (0, 0, rnd.uniform(-15, 15)), sc))
    for x, y in ((-X, -Y), (X, -Y), (-X, Y), (X, Y)):          # bigger corner stones
        k.add('RimDark', 'stone_dark', ico(1, 2), T((x, y, 0.0), (0, 0, 45), (0.4, 0.4, 0.15)))
    for (x, y, rz, ry) in ((-2.6, 0.6, 30, 35), (1.8, -0.9, -50, 28), (3.4, 1.1, 75, 40)):
        def bone(bm):           # cartoon bones sticking out of the acid
            bmesh.ops.create_cone(bm, cap_ends=True, segments=10, radius1=0.045, radius2=0.045, depth=0.5)
            for z in (-0.25, 0.25):
                for dx in (-0.04, 0.04):
                    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=0.055, matrix=Matrix.Translation((dx, 0, z)))
        k.add('Bones', 'white', bone, T((x, y, -0.15), (0, ry, rz)))
    for x, y, r in ((-1.0, -0.6, 0.12), (0.6, 0.9, 0.09), (2.7, -0.2, 0.1), (-3.6, -1.0, 0.07)):
        k.add('Bubbles', 'green', ico(r, 2), T((x, y, -0.15), scale=(1, 1, 0.6)))
    root = k.to_objects('obstacle_acid_pit', c)
    finish(root, keep_z=True)
    # acid surface: 10 x 4 m plane, 40 x 16 quads, 15 cm under the ground, UVs over the whole plane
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
    acid.parent = root
    return root


def ledge():
    """2 m module of a 1.7 m climbable stone face, 0.4 m deep; origin at the bottom centre of the front face."""
    c = new_coll('obstacle_ledge')
    rnd = random.Random(3)
    k = Kit('Ledge')
    W, H, Dp = 2.0, 1.7, 0.4
    k.add('Mortar', 'stone_dark', box(W, Dp - 0.03, H - 0.12), T((0, Dp / 2 + 0.015, 0)))
    rows = [(0.0, 0.42), (0.42, 0.40), (0.82, 0.38), (1.2, 0.36)]
    for r, (z0, h) in enumerate(rows):
        x = -W / 2 + (0.0 if r % 2 == 0 else -0.25)
        while x < W / 2 - 0.05:
            w = rnd.uniform(0.45, 0.75)
            x1 = min(x + w, W / 2)
            x0 = max(x, -W / 2)
            if x1 - x0 > 0.12:
                part, col = ('Blocks', 'stone') if rnd.random() < 0.6 else ('BlocksLight', 'stone_light')
                inset = rnd.uniform(0.0, 0.02)
                k.add(part, col, box(x1 - x0 - 0.03, Dp - inset, h - 0.03, bevel=0.045),
                      T(((x0 + x1) / 2, Dp / 2 + inset, z0 + 0.015)))
            x += w

    def cornice(bm):
        bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=0.085, radius2=0.085, depth=W,
                              matrix=Matrix.Rotation(math.radians(90), 4, 'Y'))
    k.add('Cornice', 'stone_light', box(W, Dp + 0.04, 0.06, bevel=0.02), T((0, Dp / 2 - 0.02, 1.56)))
    k.add('Cornice', 'stone_light', cornice, T((0, 0.03, H - 0.085)))
    k.add('Cornice', 'stone_light', box(W, Dp - 0.06, 0.085), T((0, Dp / 2 + 0.03, H - 0.085)))
    for x, z in ((-0.55, 0.5), (0.35, 0.92), (-0.15, 1.3)):          # three protruding holds
        k.add('Holds', 'stone_light', box(0.24, 0.15, 0.11, bevel=0.04), T((x, -0.055, z)))
    for x, s in ((-0.7, 0.16), (-0.45, 0.11), (0.55, 0.14), (0.8, 0.1)):   # moss on the top edge
        k.add('Moss', 'green', ico(1, 2), T((x, -0.02, H - 0.055), scale=(s, 0.07, 0.05)))
    k.add('MossDark', 'green_dark', ico(1, 2), T((0.65, -0.01, 0.55), scale=(0.12, 0.03, 0.09)))
    root = k.to_objects('obstacle_ledge', c)
    # origin: bottom centre of the front face (front = -Y), exactly 1.7 m high (the moss stays inside)
    ps = parts_of(root)
    z0 = min(v.co.z for o in ps for v in o.data.vertices)
    top = max(v.co.z for o in ps for v in o.data.vertices) - z0
    for o in ps:
        o.data.transform(Matrix.Diagonal((1, 1, H / top, 1)) @ Matrix.Translation((0, 0, -z0)))
    return finish(root, centre=False)


def tunnel():
    """10 m wall, 3 m thick and 3 m high, with a 1.2 x 0.95 m round-topped opening; origin bottom centre.
    Both faces carry courses of bevelled bricks in relief (same rhythm as the ledge blocks)."""
    c = new_coll('obstacle_tunnel')
    rnd = random.Random(11)
    k = Kit('Tunnel')
    W, Th, H = 10.0, 3.0, 3.0
    hw, sh = 0.6, 0.35            # half width of the opening, height of its straight sides (0.35 + 0.6 = 0.95)
    arc = [(hw * math.cos(a), sh + hw * math.sin(a)) for a in [math.pi * i / 16 for i in range(17)]]
    outline = [(-W / 2, 0), (-hw, 0)] + [arc[i] for i in range(16, -1, -1)] + [(hw, 0), (W / 2, 0), (W / 2, H), (-W / 2, H)]
    k.add('Wall', 'stone_dark', prism(outline, Th, -Th / 2))
    lining = [(-hw + 0.01, 0)] + [((hw - 0.01) * math.cos(a), sh + (hw - 0.01) * math.sin(a))
                                  for a in [math.pi * i / 16 for i in range(16, -1, -1)]] + [(hw - 0.01, 0)]

    def tube(bm):                 # dark inside of the passage
        bot = [bm.verts.new((x, -Th / 2 + 0.01, z)) for x, z in lining]
        top = [bm.verts.new((x, Th / 2 - 0.01, z)) for x, z in lining]
        for i in range(len(lining) - 1):
            bm.faces.new((bot[i], top[i], top[i + 1], bot[i + 1]))
    k.add('Passage', 'iron', tube)
    clear = hw + 0.42             # bricks keep clear of the arch stones
    for yface, sgn in ((-Th / 2, -1), (Th / 2, 1)):
        n = 7                     # voussoirs, keystone bigger
        for i in range(n):
            a0 = math.pi * i / n
            a1 = math.pi * (i + 1) / n
            r0, r1 = hw, hw + (0.38 if i == n // 2 else 0.3)
            pts = [(r0 * math.cos(a0), sh + r0 * math.sin(a0)), (r1 * math.cos(a0), sh + r1 * math.sin(a0)),
                   (r1 * math.cos(a1), sh + r1 * math.sin(a1)), (r0 * math.cos(a1), sh + r0 * math.sin(a1))]
            cx = sum(p[0] for p in pts) / 4
            cz = sum(p[1] for p in pts) / 4
            pts = list(reversed([(cx + (x - cx) * 0.93, cz + (z - cz) * 0.93) for x, z in pts]))
            y0 = yface - 0.09 if sgn < 0 else yface
            k.add('Arch', 'stone_light', prism(pts, 0.09, y0, bevel=0.02))
        for s in (-1, 1):
            for z0, z1 in ((0.0, 0.17), (0.18, 0.34)):
                x0, x1 = sorted((s * hw, s * (hw + 0.3)))
                y0 = yface - 0.09 if sgn < 0 else yface
                k.add('Arch', 'stone_light', prism([(x0, z0), (x1, z0), (x1, z1), (x0, z1)], 0.09, y0, bevel=0.02))
        # brick courses in relief, staggered, with a few missing bricks (dark holes)
        rows = int(H / 0.4)
        for r in range(rows):
            z0 = r * H / rows
            h = H / rows
            x = -W / 2 + (0.0 if r % 2 == 0 else -0.3)
            while x < W / 2 - 0.05:
                w = rnd.uniform(0.5, 0.8)
                x0, x1 = max(x, -W / 2), min(x + w, W / 2)
                x += w
                if x1 - x0 < 0.15:
                    continue
                cxb = (x0 + x1) / 2
                if abs(cxb) - (x1 - x0) / 2 < clear and z0 < sh + clear:
                    continue      # around the arch
                roll = rnd.random()
                if roll < 0.06:
                    k.add('Holes', 'iron', box(x1 - x0 - 0.05, 0.02, h - 0.05), T((cxb, yface - sgn * 0.005, z0 + 0.025)))
                    continue
                part, col = ('Bricks', 'stone') if roll < 0.7 else ('BricksLight', 'stone_light')
                out = rnd.uniform(0.03, 0.05)       # stays within 5 cm of the 3 m collider
                k.add(part, col, box(x1 - x0 - 0.035, out * 2, h - 0.035, bevel=0.03, seg=1),
                      T((cxb, yface, z0 + 0.0175)))
    return finish(k.to_objects('obstacle_tunnel', c))


def exit_portal():
    """Runic stone ring on a round two-step slab; the inner ring Portal_Ring is separate for the glow shader."""
    c = new_coll('exit_portal')
    k = Kit('Portal')
    k.add('Slab', 'stone_light', cyl(2.0, 2.0, 0.15, 40, bevel=0.035))
    k.add('Slab', 'stone_light', cyl(1.75, 1.75, 0.15, 40, bevel=0.035), T((0, 0, 0.15)))
    R_in, R_out, depth, zc = 1.6, 1.8, 0.4, 2.0      # inner diameter 3.2 m, top at 3.8 m
    n = 14
    for i in range(n):                                # chunky voussoirs with small gaps, bevelled
        a0 = 2 * math.pi * i / n + 0.012
        a1 = 2 * math.pi * (i + 1) / n - 0.012
        am = (a0 + a1) / 2
        pts = [(R_in * math.cos(a0), zc + R_in * math.sin(a0)), (R_out * math.cos(a0), zc + R_out * math.sin(a0)),
               (R_out * math.cos(am), zc + R_out * math.sin(am)),
               (R_out * math.cos(a1), zc + R_out * math.sin(a1)), (R_in * math.cos(a1), zc + R_in * math.sin(a1)),
               (R_in * math.cos(am), zc + R_in * math.sin(am))]
        k.add('Stones', 'stone', prism(list(reversed(pts)), depth, -depth / 2, bevel=0.03))
    k.add('Stones', 'stone', box(1.0, 0.6, 0.26, bevel=0.06), T((0, 0, 0.2)))      # foot where the ring meets the slab
    for i in range(10):                               # runes in relief on both faces
        a = 2 * math.pi * (i + 0.5) / 10 + math.pi / 2
        r = (R_in + R_out) / 2
        for y in (-depth / 2, depth / 2):
            k.add('Runes', 'yellow', box(0.05, 0.035, 0.12, bevel=0.012),
                  T((r * math.cos(a), y, zc + r * math.sin(a) - 0.06), (0, -math.degrees(a), 0)))
    for a in (40, 140, 220, 320):                     # 4 crystals set in the ring
        ar = math.radians(a)
        r = R_out + 0.02

        def crystal(bm):
            bmesh.ops.create_cone(bm, cap_ends=True, segments=6, radius1=0.16, radius2=0.0, depth=0.34,
                                  matrix=Matrix.Translation((0, 0, 0.17)))
            bmesh.ops.create_cone(bm, cap_ends=True, segments=6, radius1=0.16, radius2=0.0, depth=0.16,
                                  matrix=Matrix.Rotation(math.pi, 4, 'X') @ Matrix.Translation((0, 0, 0.08)))
        k.add('Crystals', 'yellow', crystal, T((r * math.cos(ar) * 0.97, 0, zc + r * math.sin(ar) * 0.97), (0, 90 - a, 0)))
    root = k.to_objects('exit_portal', c)
    # inner glowing ring, separate object for the game's shader: a torus just inside the stone ring
    # (major radius 1.54 m, tube 0.07 m), axis along the walk-through direction; UVs: u along the ring
    # (0-1 once round), v round the tube (0-1)
    me = bpy.data.meshes.new('Portal_Ring')
    bm = bmesh.new()
    nu, nv, Rm, rt = 48, 8, R_in - 0.06, 0.07
    vs = [[bm.verts.new(((Rm + rt * math.cos(b)) * math.cos(a), (Rm + rt * math.cos(b)) * math.sin(a), rt * math.sin(b)))
           for b in [2 * math.pi * j / nv for j in range(nv)]] for a in [2 * math.pi * i / nu for i in range(nu)]]
    uv = bm.loops.layers.uv.new('UVMap')
    for i in range(nu):
        for j in range(nv):
            f = bm.faces.new((vs[i][j], vs[(i + 1) % nu][j], vs[(i + 1) % nu][(j + 1) % nv], vs[i][(j + 1) % nv]))
            for lp, (di, dj) in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
                lp[uv].uv = ((i + di) / nu, (j + dj) / nv)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    me.transform(Matrix.Translation((0, 0, zc)) @ Matrix.Rotation(math.radians(90), 4, 'X'))
    me.materials.append(mat('yellow'))
    me.shade_smooth()
    ring = bpy.data.objects.new('Portal_Ring', me)
    c.objects.link(ring)
    ring.parent = root
    return finish(root)     # Portal_Ring is a part too: grounded with the rest, keeps its own UVs


BUILDERS = [('ing_mandrake', mandrake), ('ing_newt_eye', newt_eye), ('ing_phoenix_feather', phoenix_feather),
            ('ing_toad_slime', toad_slime), ('obstacle_acid_pit', acid_pit), ('obstacle_ledge', ledge),
            ('obstacle_tunnel', tunnel), ('exit_portal', exit_portal)]


def build_all():
    # objects of the first pass (one merged mesh per object) are replaced
    for name, _ in BUILDERS:
        old = bpy.data.objects.get(name)
        if old is not None and old.type == 'MESH':
            for ch in list(old.children):
                bpy.data.objects.remove(ch)
            bpy.data.objects.remove(old)
    return {name: fn().name for name, fn in BUILDERS}


def export_all(out=HERE):
    files = {}
    for name, _ in BUILDERS:
        ob = bpy.data.objects[name]
        for o in bpy.context.view_layer.objects:
            o.select_set(False)
        ob.select_set(True)
        for ch in ob.children_recursive:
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
