"""Build the zfusion dungeon hall in Blender from shared/level.js.

Run:  blender -b --factory-startup -P assets-incoming/blender/build_dungeon_hall.py -- [--render]

Writes assets-incoming/blender/dungeon_hall.blend and public/models/lab/dungeon_hall.glb, and with
--render the captures in docs/blender-dungeon-captures/.

Coordinates: gameplay data (shared/level.js) is three.js, Y up, walking towards -Z. Blender is
Z up, so a three.js point (x, y, z) sits at Blender (x, -z, y); the glTF exporter's +Y-up
conversion maps it straight back. Every walkable floor top is exactly at three y = 0 (lab,
landing) or y = 1.7 (ledge deck); the acid pit is sunk 1.4 m with its acid at y = -0.7.
"""

import bpy, bmesh, math, os, random, sys
from mathutils import Vector, Matrix

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
LAB = os.path.join(ROOT, "public", "models", "lab")
BLEND_OUT = os.path.join(ROOT, "assets-incoming", "blender", "dungeon_hall.blend")
GLB_OUT = os.path.join(LAB, "dungeon_hall.glb")
CAPS = os.path.join(ROOT, "docs", "blender-dungeon-captures")
RENDER = "--render" in sys.argv

# --- shared/level.js ----------------------------------------------------------------------
WALL_H = 9.0
CAULDRON = (0.0, 0.0, 5.5)
PEDESTALS = [(-4.1, 2), (-4.1, 4.5), (-4.1, 7), (-4.1, 9.5), (4.1, 2), (4.1, 4.5), (4.1, 7), (4.1, 9.5)]
PIT = dict(minX=-5, maxX=5, minZ=-4, maxZ=0)
PIT_DEPTH = 1.4
ACID_Y = -0.7
LEDGE_Y, LEDGE_MINZ, LEDGE_MAXZ = 1.7, -22.0, -9.0
TUN = dict(minX=-0.6, maxX=0.6, minZ=-16.0, maxZ=-13.0, clearance=0.95)
EXIT_Z = -20.0
SPAWN_Z = 10.0

random.seed(7)


def P(x, y, z):
    """three.js point -> Blender point."""
    return Vector((x, -z, y))


# --- scene reset --------------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"


def collection(name, parent=None):
    c = bpy.data.collections.new(name)
    (parent or scene.collection).children.link(c)
    return c


COL_ARCH = collection("Dungeon_Architecture")
COL_PLAY = collection("Dungeon_Gameplay")
COL_RENDER = collection("Render_Only")

# --- materials ----------------------------------------------------------------------------
MATS = {}


def hexrgb(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [((v + 0.055) / 1.055) ** 2.4 if v > 0.04045 else v / 12.92 for v in c] + [1.0]


def mat(name, color, rough=0.82, emit=None, strength=0.0, metal=0.0):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = hexrgb(color)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = hexrgb(emit)
        b.inputs["Emission Strength"].default_value = strength
    m.diffuse_color = hexrgb(color)
    MATS[name] = m
    return m


M = dict(
    floorA=mat("M_Floor_Flagstone", "#d9c3a0"),
    floorB=mat("M_Floor_FlagstoneWarm", "#e3c79a"),
    floorC=mat("M_Floor_FlagstoneCool", "#c9b9a2"),
    grout=mat("M_Floor_Grout", "#7a6656"),
    plaster=mat("M_Wall_Plaster", "#eed3aa"),
    wallstone=mat("M_Wall_Stone", "#b99a78"),
    wallstone2=mat("M_Wall_StoneLight", "#d4b48c"),
    pillar=mat("M_Pillar_Sandstone", "#e1c193"),
    pillarDark=mat("M_Pillar_Trim", "#b88f62"),
    arch=mat("M_Arch_Stone", "#d3ad7e"),
    archKey=mat("M_Arch_Keystone", "#f2c46a", rough=0.6),
    wood=mat("M_Beam_Timber", "#8b5a35"),
    woodDark=mat("M_Beam_TimberDark", "#6a4128"),
    frame=mat("M_Window_Frame", "#c9a679"),
    glass=mat("M_Window_Glow", "#ffe2a0", rough=0.3, emit="#ffd27a", strength=2.2),
    glassBlue=mat("M_Window_GlowBlue", "#a9d8ff", rough=0.3, emit="#8cc8ff", strength=1.8),
    carpet=mat("M_Carpet_Red", "#b5302b"),
    carpetGold=mat("M_Carpet_Gold", "#eab14a"),
    bannerRed=mat("M_Banner_Red", "#c23a33"),
    bannerBlue=mat("M_Banner_Blue", "#2f5fae"),
    bannerGold=mat("M_Banner_Gold", "#f2c14e", rough=0.55, metal=0.3),
    rod=mat("M_Banner_Rod", "#5a3a24"),
    pitWall=mat("M_Pit_Stone", "#6c6070"),
    pitRim=mat("M_Pit_Rim", "#cdb48e"),
    pitFloor=mat("M_Pit_Floor", "#3e4a3a"),
    rock=mat("M_Pit_Rock", "#7d7385"),
    acid=mat("M_Acid", "#6ef03a", rough=0.15, emit="#5fe830", strength=1.6),
    ledge=mat("M_Ledge_Stone", "#bfa17c"),
    ledgeLight=mat("M_Ledge_StoneLight", "#dbc097"),
    moss=mat("M_Moss", "#7fae3c"),
    tunnel=mat("M_Tunnel_Wall", "#c8a983"),
    brick=mat("M_Tunnel_Brick", "#b8694a"),
    brickLight=mat("M_Tunnel_BrickLight", "#d48a5e"),
    tunnelInner=mat("M_Tunnel_Inner", "#5b4740"),
    panel=mat("M_Tunnel_Panel", "#4f86a8"),
    runes=mat("M_Rune_Glow", "#ffd45a", rough=0.4, emit="#ffc23a", strength=2.5),
)


# --- mesh builder -------------------------------------------------------------------------
class Builder:
    """Collects beveled blocks (in three.js coords) into one bmesh with material slots."""

    def __init__(self, name, mats):
        self.name = name
        self.mats = mats
        self.bm = bmesh.new()

    def _finish_part(self, verts, mi, bevel, seg):
        faces = list({f for v in verts for f in v.link_faces})
        for f in faces:
            f.material_index = mi
        if bevel > 0:
            edges = list({e for v in verts for e in v.link_edges})
            bmesh.ops.bevel(self.bm, geom=edges + verts, offset=bevel, segments=seg, profile=0.5,
                            affect="EDGES", clamp_overlap=True)

    def hexa(self, corners, mi=0, bevel=0.03, seg=1):
        """corners(sx, sy, sz) -> three.js point for sx, sy, sz in {-1, 1}."""
        r = bmesh.ops.create_cube(self.bm, size=2.0)
        verts = r["verts"]
        for v in verts:
            s = [1 if c > 0 else -1 for c in v.co]
            v.co = P(*corners(*s))
        bmesh.ops.recalc_face_normals(self.bm, faces=list({f for v in verts for f in v.link_faces}))
        self._finish_part(verts, mi, bevel, seg)

    def box(self, mn, mx, mi=0, bevel=0.03, seg=1):
        if min(mx[i] - mn[i] for i in range(3)) <= 1e-4:
            return
        bevel = min(bevel, 0.45 * min(mx[i] - mn[i] for i in range(3)))
        self.hexa(lambda sx, sy, sz: (mn[0] if sx < 0 else mx[0], mn[1] if sy < 0 else mx[1],
                                      mn[2] if sz < 0 else mx[2]), mi, bevel, seg)

    def cyl(self, c, r, h, mi=0, sides=12, bevel=0.03, r_top=None):
        """Upright cylinder, base centre c (three.js)."""
        rt = r if r_top is None else r_top
        res = bmesh.ops.create_cone(self.bm, cap_ends=True, cap_tris=False, segments=sides,
                                    radius1=r, radius2=rt, depth=h)
        verts = res["verts"]
        for v in verts:
            v.co = v.co + P(c[0], c[1], c[2]) + Vector((0, 0, h / 2))
        self._finish_part(verts, mi, bevel, 1)

    def arch_ring(self, center, u, v, w, r_in, r_out, a0, a1, d0, d1, n, mi, gap=0.025, bevel=0.025,
                  key=None):
        """Voussoir ring: point = center + u*r*cos(a) + v*r*sin(a) + w*t (all three.js vectors)."""
        C, U, V, W = map(Vector, (center, u, v, w))
        step = (a1 - a0) / n
        for i in range(n):
            lo = a0 + i * step + (gap / max(r_in, 0.1)) * 0.5
            hi = a0 + (i + 1) * step - (gap / max(r_in, 0.1)) * 0.5
            mid = n // 2
            mi_i = key if (key is not None and n % 2 == 1 and i == mid) else mi
            ro = r_out + (0.12 if mi_i == key and key is not None else 0)

            def corner(sx, sy, sz, lo=lo, hi=hi, ro=ro):
                a = lo if sx < 0 else hi
                rr = r_in if sy < 0 else ro
                t = d0 if sz < 0 else d1
                p = C + U * (rr * math.cos(a)) + V * (rr * math.sin(a)) + W * t
                return (p.x, p.y, p.z)

            self.hexa(corner, mi_i, bevel)

    def build(self, coll, smooth_angle=40, uv=True):
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=1e-5)
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in self.mats:
            me.materials.append(m)
        ob = bpy.data.objects.new(self.name, me)
        coll.objects.link(ob)
        for p in me.polygons:
            p.use_smooth = True
        try:
            me.set_sharp_from_angle(angle=math.radians(smooth_angle))
        except Exception:
            pass
        if uv:
            uv_project(ob)
        return ob


def uv_project(ob):
    """Box-project UVs (1 UV unit = 2 m), then normalize the whole layout into 0..1."""
    me = ob.data
    if not me.uv_layers:
        me.uv_layers.new(name="UVMap")
    bm = bmesh.new()
    bm.from_mesh(me)
    lay = bm.loops.layers.uv.active
    for f in bm.faces:
        n = f.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        for l in f.loops:
            co = l.vert.co
            a, b = [(co.y, co.z), (co.x, co.z), (co.x, co.y)][ax]
            l[lay].uv = (a * 0.5, b * 0.5)
    us = [l[lay].uv.copy() for f in bm.faces for l in f.loops]
    if us:
        minu = min(u.x for u in us); minv = min(u.y for u in us)
        span = max(max(u.x for u in us) - minu, max(u.y for u in us) - minv, 1e-6)
        for f in bm.faces:
            for l in f.loops:
                uv = l[lay].uv
                l[lay].uv = ((uv.x - minu) / span, (uv.y - minv) / span)
    bm.to_mesh(me)
    bm.free()


def empty(name, three_pos, coll, size=0.4):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = "PLAIN_AXES"
    e.empty_display_size = size
    e.location = P(*three_pos)
    coll.objects.link(e)
    return e


# --- floor --------------------------------------------------------------------------------
def floor_rows(b, x0, x1, z0, z1, top, skip=None):
    """Flagstone rows between z0 > z1 (walking towards -Z), tiles with random widths."""
    z = z0
    depths = [1.0, 1.2, 0.9]
    row = 0
    while z > z1 + 1e-3:
        d = min(depths[row % 3], z - z1)
        x = x0
        while x < x1 - 1e-3:
            w = min(random.choice([0.9, 1.1, 1.3, 0.8, 1.5]), x1 - x)
            if x1 - (x + w) < 0.35:
                w = x1 - x
            cx, cz = x + w / 2, z - d / 2
            if not (skip and skip(cx, cz)):
                tilt = random.uniform(-0.012, 0.0)  # tiles never rise above the walk height
                b.box((x + 0.03, top - 0.14, z - d + 0.03), (x + w - 0.03, top + tilt, z - 0.03),
                      mi=random.choice([0, 0, 1, 2]), bevel=0.035)
            x += w
        z -= d
        row += 1


floor = Builder("Dungeon_Floor", [M["floorA"], M["floorB"], M["floorC"], M["grout"]])
floor_rows(floor, -5, 5, 12, 0.45, 0.0)                       # lab
floor_rows(floor, -5, 5, -4.45, -9, 0.0)                      # landing before the ledge
in_tunnel_wall = lambda x, z: TUN["minZ"] - 0.05 < z < TUN["maxZ"] + 0.05
floor_rows(floor, -5, 5, LEDGE_MAXZ - 0.42, TUN["maxZ"], LEDGE_Y)       # deck, front of tunnel
floor_rows(floor, -0.6, 0.6, TUN["maxZ"], TUN["minZ"], LEDGE_Y)         # tunnel passage floor
floor_rows(floor, -5, 5, TUN["minZ"], LEDGE_MINZ, LEDGE_Y)              # exit deck
# grout beds just under the tiles so the gaps read dark, never see-through
floor.box((-5, -0.16, 0.45), (5, -0.12, 12), mi=3, bevel=0)
floor.box((-5, -0.16, -9), (5, -0.12, -4.45), mi=3, bevel=0)
floor.box((-5, LEDGE_Y - 0.16, TUN["maxZ"]), (5, LEDGE_Y - 0.12, LEDGE_MAXZ - 0.42), mi=3, bevel=0)
floor.box((-5, LEDGE_Y - 0.16, LEDGE_MINZ), (5, LEDGE_Y - 0.12, TUN["minZ"]), mi=3, bevel=0)
floor.box((-0.6, LEDGE_Y - 0.16, TUN["minZ"]), (0.6, LEDGE_Y - 0.12, TUN["maxZ"]), mi=3, bevel=0)
floor.build(COL_ARCH)

# --- walls --------------------------------------------------------------------------------
walls = Builder("Dungeon_Walls", [M["plaster"]])
walls.box((-6, -1.6, -23), (-5, WALL_H, 13), bevel=0.04)          # west (BLOCKS[0])
walls.box((5, -1.6, -23), (6, WALL_H, 13), bevel=0.04)            # east
walls.box((-6, -1.6, 12), (6, WALL_H, 13), bevel=0.04)            # behind the lab
walls.box((-6, -1.6, -23), (6, WALL_H, -22), bevel=0.04)          # behind the exit
walls.build(COL_ARCH)

# Stone wainscot, string course and crowning cornice: chunky blocks on the plaster
ws = Builder("Dungeon_WallStones", [M["wallstone"], M["wallstone2"]])


def wainscot_x(side, z0, z1, base):
    x_in = side * 5.0
    z = z0
    while z > z1 + 1e-3:
        w = min(random.choice([0.9, 1.2, 1.5]), z - z1)
        for k, (y0, y1) in enumerate(((base, base + 0.5), (base + 0.5, base + 0.95))):
            off = 0.0 if k == 0 else random.choice([0.3, -0.3])
            za, zb = max(z1, z - w + off), min(z0, z + off)
            if zb - za < 0.2:
                continue
            depth = random.uniform(0.07, 0.1)
            x0, x1 = (x_in - depth, x_in + 0.05) if side > 0 else (x_in - 0.05, x_in + depth)
            ws.box((x0, y0 + 0.02, za + 0.02), (x1, y1 - 0.02, zb - 0.02), mi=random.choice([0, 0, 1]), bevel=0.035)
        z -= w


def wainscot_z(zf, facing, x0, x1, base):
    x = x0
    while x < x1 - 1e-3:
        w = min(random.choice([0.9, 1.2, 1.5]), x1 - x)
        depth = random.uniform(0.07, 0.1)
        za, zb = (zf, zf + depth) if facing > 0 else (zf - depth, zf)
        ws.box((x + 0.02, base + 0.02, za), (x + w - 0.02, base + 0.95, zb), mi=random.choice([0, 1]), bevel=0.035)
        x += w


for side in (-1, 1):
    wainscot_x(side, 12, 0.45, 0.0)
    wainscot_x(side, -4.45, -9.0, 0.0)
    wainscot_x(side, -9.0, -22, LEDGE_Y)
    # string course and cornice, full length
    for y0, y1, d in ((6.05, 6.3, 0.14), (8.55, 9.0, 0.22)):
        x0, x1 = (5 - d, 5.02) if side > 0 else (-5.02, -5 + d)
        ws.box((x0, y0, -22), (x1, y1, 12), mi=1, bevel=0.05)
for y0, y1, d in ((6.05, 6.3, 0.14), (8.55, 9.0, 0.22)):
    ws.box((-5, y0, 12 - d), (5, y1, 12.02), mi=1, bevel=0.05)
    ws.box((-5, y0, -22.02), (5, y1, -22 + d), mi=1, bevel=0.05)
wainscot_z(12.0, -1, -5, -2.1, 0)
wainscot_z(12.0, -1, 2.1, 5, 0)
wainscot_z(-22.0, 1, -5, 5, LEDGE_Y)
ws.build(COL_ARCH)

# --- pillars ------------------------------------------------------------------------------
PILLAR_Z = [11.5, 8.25, 3.25, 0.75, -6.6, -12.5, -16.5, -21.5]
pil = Builder("Dungeon_Pillars", [M["pillar"], M["pillarDark"]])
for z in PILLAR_Z:
    base = LEDGE_Y if z < LEDGE_MAXZ else 0.0
    for side in (-1, 1):
        x = side * 5.0
        pil.box((x - 0.45, base, z - 0.45), (x + 0.45, base + 0.45, z + 0.45), mi=1, bevel=0.06)
        pil.cyl((side * 4.98, base + 0.45, z), 0.36, 0.12, mi=1, sides=12, bevel=0.02)
        pil.cyl((side * 4.98, base + 0.57, z), 0.3, 6.0 - (base + 0.57), mi=0, sides=12, bevel=0.0, r_top=0.27)
        pil.cyl((side * 4.98, 5.9, z), 0.33, 0.14, mi=1, sides=12, bevel=0.02)
        pil.box((x - 0.44, 6.04, z - 0.44), (x + 0.44, 6.36, z + 0.44), mi=1, bevel=0.06)
pil.build(COL_ARCH)

# --- arches -------------------------------------------------------------------------------
ARCH_Z = [8.25, 3.25, -6.6, -12.5, -16.5]
arches = Builder("Dungeon_Arches", [M["arch"], M["archKey"]])
span, rise, spring = 9.0, 2.25, 6.36
R = (span * span / 4 + rise * rise) / (2 * rise)
half = math.asin(span / 2 / R)
for z in ARCH_Z:
    arches.arch_ring((0, spring + rise - R, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), R, R + 0.55,
                     math.pi / 2 - half, math.pi / 2 + half, z - 0.3, z + 0.3, 13, mi=0, key=1)
# Portal arch on the exit wall and a matching one over the lab door
arches.arch_ring((0, 4.9, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), 2.9, 3.45, 0, math.pi, -22.0, -21.62, 11, 0, key=1)
arches.arch_ring((0, 4.3, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), 2.3, 2.8, 0, math.pi, 11.62, 12.0, 9, 0, key=1)
for x in (-3.17, 3.17):
    arches.box((x - 0.3, LEDGE_Y, -22.0), (x + 0.3, 4.9, -21.62), mi=0, bevel=0.05)
    arches.box((x - 0.38, LEDGE_Y, -22.0), (x + 0.38, LEDGE_Y + 0.4, -21.55), mi=1, bevel=0.05)
for x in (-2.55, 2.55):
    arches.box((x - 0.25, 0, 11.62), (x + 0.25, 4.3, 12.0), mi=0, bevel=0.05)
arches.build(COL_ARCH)

# --- open timber roof ---------------------------------------------------------------------
beams = Builder("Dungeon_Beams", [M["wood"], M["woodDark"]])
for z in ARCH_Z + [11.5, -21.5, 0.75]:
    beams.box((-5.2, 8.75, z - 0.17), (5.2, 9.15, z + 0.17), mi=0, bevel=0.04)
    beams.box((-0.15, 9.15, z - 0.15), (0.15, 10.3, z + 0.15), mi=1, bevel=0.03)
    for side in (-1, 1):
        a = math.atan2(1.3, 5.2)
        def rafter(sx, sy, sz, side=side, z=z):
            t = 0.0 if sx < 0 else 1.0
            x = side * (5.3 - 5.3 * t)
            y = 9.1 + 1.35 * t + (0.0 if sy < 0 else 0.3)
            return (x, y, z + 0.14 * sz)
        beams.hexa(rafter, 0, 0.03)
# ridge + purlins along the hall
beams.box((-0.18, 10.25, -22.2), (0.18, 10.6, 12.2), mi=1, bevel=0.04)
for side in (-1, 1):
    beams.box((side * 2.6 - 0.14, 9.72, -22.2), (side * 2.6 + 0.14, 9.98, 12.2), mi=1, bevel=0.03)
beams.build(COL_ARCH)

# --- windows ------------------------------------------------------------------------------
WIN_Z = [9.9, 5.75, 2.0, -2.0, -9.6, -19.0]
win = Builder("Dungeon_Windows", [M["frame"], M["glass"], M["glassBlue"]])
for z in WIN_Z:
    sill = 3.3 if z > LEDGE_MAXZ else 3.8
    for side in (-1, 1):
        xin = side * 5.0
        xs = sorted((xin, xin - side * 0.12))
        # glowing pane set 2 cm into the plaster, flush frame around it
        win.box((xin - side * 0.02 - 0.01, sill, z - 0.62), (xin - side * 0.02 + 0.01, sill + 1.55, z + 0.62),
                mi=1, bevel=0)
        win.arch_ring((side * 4.99, sill + 1.55, z), (0, 0, 1), (0, 1, 0), (1, 0, 0), 0.0, 0.62,
                      0, math.pi, -0.01, 0.01, 1, 1, gap=0, bevel=0)
        win.box((xs[0], sill - 0.18, z - 0.85), (xs[1], sill, z + 0.85), mi=0, bevel=0.03)
        for zz in (z - 0.75, z + 0.75):
            win.box((xs[0], sill, zz - 0.12), (xs[1], sill + 1.55, zz + 0.12), mi=0, bevel=0.0)
        win.box((xs[0], sill, z - 0.04), (xs[1], sill + 2.1, z + 0.04), mi=0, bevel=0.01)  # mullion
        win.box((xs[0], sill + 1.0, z - 0.62), (xs[1], sill + 1.06, z + 0.62), mi=0, bevel=0.01)
        a, b = (xin, xin - side * 0.14) if side < 0 else (xin - side * 0.14, xin)
        win.arch_ring((side * 5.0, sill + 1.55, z), (0, 0, 1), (0, 1, 0), (-side, 0, 0), 0.62, 0.87,
                      0, math.pi, 0.0, 0.14, 7, 0, bevel=0.0)
# Rose windows over the portal and the lab door
for zc, y, r, facing in ((-22.0, 7.3, 1.05, 1), (12.0, 7.0, 0.95, -1)):
    win.arch_ring((0, y, zc), (1, 0, 0), (0, 1, 0), (0, 0, 1), 0.0, r, 0, 2 * math.pi,
                  facing * 0.02 - 0.01, facing * 0.02 + 0.01, 1, 2, gap=0, bevel=0)
    win.arch_ring((0, y, zc), (1, 0, 0), (0, 1, 0), (0, 0, 1), r, r + 0.28, 0, 2 * math.pi,
                  min(0, facing * 0.16), max(0, facing * 0.16), 12, 0, bevel=0.02)
    for k in range(4):
        a = k * math.pi / 4
        c, s = math.cos(a), math.sin(a)
        win.hexa(lambda sx, sy, sz, c=c, s=s: (sx * r * c - sy * 0.04 * s, y + sx * r * s + sy * 0.04 * c,
                                               zc + facing * (0.03 if sz < 0 else 0.1)), 0, 0.01)
win.build(COL_ARCH)

# --- carpets ------------------------------------------------------------------------------
car = Builder("Dungeon_Carpet", [M["carpet"], M["carpetGold"]])
for z0, z1 in ((6.7, 9.0), (0.75, 4.55)):
    car.box((-0.85, 0.0, z0), (0.85, 0.014, z1), mi=1, bevel=0.004)
    car.box((-0.72, 0.014, z0 + 0.1), (0.72, 0.02, z1 - 0.1), mi=0, bevel=0.003)
    for x in (-0.5, 0.5):
        car.box((x - 0.03, 0.02, z0 + 0.25), (x + 0.03, 0.023, z1 - 0.25), mi=1, bevel=0)
car.build(COL_ARCH)

# --- banners ------------------------------------------------------------------------------
ban = Builder("Dungeon_Banners", [M["bannerRed"], M["bannerBlue"], M["bannerGold"], M["rod"]])
for i, z in enumerate([8.25, 3.25, -6.6, -12.5, -16.5]):
    for side in (-1, 1):
        base = LEDGE_Y if z < LEDGE_MAXZ else 0.0
        xc = side * 4.6                      # hangs just off the pillar shaft (r 0.3 at x = +-4.98)
        top, bottom, w = 5.75, 3.2 + base * 0.5, 0.46
        cloth = 0 if (i + (side > 0)) % 2 == 0 else 1
        # gold-capped rod tied back to the pillar
        ban.box((xc - 0.04, top - 0.08, z - 0.58), (xc + 0.04, top, z + 0.58), mi=3, bevel=0.02)
        for zz in (z - 0.62, z + 0.62):
            ban.cyl((xc, top - 0.11, zz), 0.06, 0.14, mi=2, sides=8, bevel=0.01)
        # cloth strip + swallow tail
        def strip(sx, sy, sz, xc=xc, top=top, bottom=bottom):
            return (xc + sx * 0.012, bottom + 0.35 if sy < 0 else top - 0.05, z + sz * w)
        ban.hexa(strip, cloth, 0.004)
        for tz in (-1, 1):
            def tail(sx, sy, sz, xc=xc, tz=tz, bottom=bottom):
                if sy > 0:
                    return (xc + sx * 0.012, bottom + 0.35, z + (tz * w if sz * tz > 0 else 0.0))
                return (xc + sx * 0.012, bottom, z + tz * (w if sz * tz > 0 else w - 0.1))
            ban.hexa(tail, cloth, 0.0)
        # gold diamond emblem and a gold hem under the rod
        def diamond(sx, sy, sz, xc=xc, side=side):
            u, v = (sy - sz) * 0.5, (sy + sz) * 0.5
            return (xc - side * (0.014 if sx < 0 else 0.03), 4.55 + u * 0.26, z + v * 0.26)
        ban.hexa(diamond, 2, 0.0)
        hx = xc - side * 0.02
        ban.box((min(xc, hx) - 0.005, top - 0.22, z - w), (max(xc, hx) + 0.005, top - 0.14, z + w), mi=2, bevel=0)
ban.build(COL_ARCH)

# --- acid pit -----------------------------------------------------------------------------
pit = Builder("Acid_Pit_Walls", [M["pitWall"], M["pitFloor"], M["rock"]])
x0, x1, zN, zS = PIT["minX"], PIT["maxX"], PIT["minZ"], PIT["maxZ"]
pit.box((x0, -PIT_DEPTH - 0.1, zN - 0.45), (x1, -PIT_DEPTH, zS + 0.45), mi=1, bevel=0)
# masonry courses on the two long faces and the two short faces
for course, (y0, y1) in enumerate(((-1.4, -0.95), (-0.95, -0.5), (-0.5, -0.12))):
    off = 0.35 * (course % 2)
    x = x0 - off
    while x < x1:
        w = random.choice([0.9, 1.1, 1.3])
        a, b = max(x, x0), min(x + w, x1)
        if b - a > 0.15:
            d = random.uniform(0.0, 0.04)
            pit.box((a + 0.02, y0 + 0.02, zS - 0.04 - d), (b - 0.02, y1 - 0.02, zS + 0.45), mi=0, bevel=0.04)
            pit.box((a + 0.02, y0 + 0.02, zN - 0.45), (b - 0.02, y1 - 0.02, zN + 0.04 + d), mi=0, bevel=0.04)
        x += w
    for side in (-1, 1):
        z = zN
        while z < zS:
            w = random.choice([0.9, 1.2])
            a, b = z, min(z + w, zS)
            xi = side * 5.0
            xs = sorted((xi, xi - side * 0.06))
            pit.box((xs[0], y0 + 0.02, a + 0.02), (xs[1] + (0.4 if side > 0 else 0) - (0.4 if side < 0 else 0) * 0 ,
                                                  y1 - 0.02, b - 0.02), mi=0, bevel=0.04)
            z += w
# rounded rocks poking out of the acid
for (rx, rz, rs) in ((-3.2, -1.3, 0.45), (2.6, -2.7, 0.55), (0.4, -0.9, 0.3), (4.1, -1.2, 0.35)):
    r = bmesh.ops.create_icosphere(pit.bm, subdivisions=1, radius=rs)
    for v in r["verts"]:
        v.co = Vector((v.co.x * 1.25, v.co.y, v.co.z * 0.85)) + P(rx, ACID_Y + rs * 0.15, rz)
        for f in v.link_faces:
            f.material_index = 2
pit.build(COL_PLAY, smooth_angle=60)

rim = Builder("Acid_Pit_Rim", [M["pitRim"], M["moss"]])
for zr0, zr1, inner in ((zS, zS + 0.45, zS), (zN - 0.45, zN, zN)):
    x = x0
    while x < x1 - 1e-3:
        w = min(random.choice([0.8, 1.0, 1.2]), x1 - x)
        if x1 - (x + w) < 0.3:
            w = x1 - x
        rim.box((x + 0.025, -0.3, zr0 + 0.02), (x + w - 0.025, 0.0, zr1 - 0.02), mi=0, bevel=0.06, seg=2)
        x += w
    for mx_ in (-3.6, 1.4, 3.9):
        mz = (zr0 + zr1) / 2
        r = bmesh.ops.create_icosphere(rim.bm, subdivisions=1, radius=0.16)
        for v in r["verts"]:
            v.co = Vector((v.co.x * 1.8, v.co.y * 0.9, v.co.z * 0.35)) + P(mx_ + random.uniform(-0.3, 0.3), -0.05, mz)
            for f in v.link_faces:
                f.material_index = 1
rim.build(COL_PLAY, smooth_angle=50)

acid_me = bpy.data.meshes.new("Acid_Surface")
abm = bmesh.new()
bmesh.ops.create_grid(abm, x_segments=20, y_segments=8, size=0.5)
for v in abm.verts:
    v.co = Vector((v.co.x * (x1 - x0 - 0.02), v.co.y * (zS - zN - 0.02), 0))
abm.to_mesh(acid_me)
abm.free()
acid_me.materials.append(M["acid"])
acid = bpy.data.objects.new("Acid_Surface", acid_me)
acid.location = P(0, ACID_Y, (zN + zS) / 2)
COL_PLAY.objects.link(acid)
uv_project(acid)

# --- high ledge ---------------------------------------------------------------------------
led = Builder("Obstacle_Ledge", [M["ledge"], M["ledgeLight"], M["moss"]])
led.box((-5, -0.16, LEDGE_MINZ), (5, LEDGE_Y - 0.16, LEDGE_MAXZ - 0.2), mi=0, bevel=0)  # hidden core
for course, (y0, y1) in enumerate(((0.0, 0.62), (0.62, 1.2))):
    x = -5 - 0.45 * (course % 2)
    while x < 5:
        w = random.choice([1.0, 1.3, 1.6])
        a, b = max(x, -5), min(x + w, 5)
        if b - a > 0.2:
            front = LEDGE_MAXZ + random.uniform(-0.03, 0.0)
            led.box((a + 0.025, y0 + 0.025, LEDGE_MAXZ - 0.35), (b - 0.025, y1 - 0.025, front),
                    mi=random.choice([0, 0, 1]), bevel=0.06, seg=2)
        x += w
# coping slabs: the edge of the deck, flush with the deck tiles
x = -5
while x < 5 - 1e-3:
    w = min(random.choice([1.2, 1.5]), 5 - x)
    if 5 - (x + w) < 0.4:
        w = 5 - x
    led.box((x + 0.02, 1.2 + 0.02, LEDGE_MAXZ - 0.42), (x + w - 0.02, LEDGE_Y, LEDGE_MAXZ + 0.06), mi=1, bevel=0.06, seg=2)
    x += w
# hand holds (purely visual, they read as "climb here")
for hx, hy in ((-2.6, 0.75), (-1.1, 1.0), (0.6, 0.55), (2.2, 0.9), (3.6, 0.6)):
    led.box((hx - 0.2, hy, LEDGE_MAXZ - 0.05), (hx + 0.2, hy + 0.12, LEDGE_MAXZ + 0.08), mi=1, bevel=0.04)
for mx_ in (-4.1, -0.3, 2.9):
    r = bmesh.ops.create_icosphere(led.bm, subdivisions=1, radius=0.2)
    for v in r["verts"]:
        v.co = Vector((v.co.x * 1.8, v.co.y * 0.6, v.co.z * 0.4)) + P(mx_, 1.2, LEDGE_MAXZ + 0.02)
        for f in v.link_faces:
            f.material_index = 2
led.build(COL_PLAY, smooth_angle=45)

# --- low tunnel wall ----------------------------------------------------------------------
tw = Builder("Obstacle_Tunnel", [M["tunnel"], M["tunnelInner"]])
tw.box((-5, LEDGE_Y, TUN["minZ"]), (5, WALL_H, TUN["maxZ"]), mi=0, bevel=0.04)
tunnel = tw.build(COL_PLAY)
# cut the passage: straight jambs to 0.75 m, segmental vault crowning at exactly the clearance
jamb, crown, hw = 0.75, TUN["clearance"], TUN["maxX"]
Rv = (hw * hw + (crown - jamb) ** 2) / (2 * (crown - jamb))
cy = crown - Rv
prof = [(-hw, 0.0)]
for i in range(13):
    a = math.pi / 2 + math.asin(hw / Rv) * (1 - 2 * i / 12)
    prof.append((Rv * math.cos(a), cy + Rv * math.sin(a)))
prof[1] = (-hw, jamb)
prof[-1] = (hw, jamb)
prof.append((hw, 0.0))
cbm = bmesh.new()
f0 = [cbm.verts.new(P(x, LEDGE_Y + y - (0.05 if y == 0 else 0), TUN["maxZ"] + 0.5)) for x, y in prof]
f1 = [cbm.verts.new(P(x, LEDGE_Y + y - (0.05 if y == 0 else 0), TUN["minZ"] - 0.5)) for x, y in prof]
n = len(prof)
cbm.faces.new(f0)
cbm.faces.new(list(reversed(f1)))
for i in range(n):
    j = (i + 1) % n
    cbm.faces.new((f0[i], f0[j], f1[j], f1[i]))
bmesh.ops.recalc_face_normals(cbm, faces=cbm.faces)
cme = bpy.data.meshes.new("cutter")
cbm.to_mesh(cme)
cbm.free()
cme.materials.append(M["tunnelInner"])
cutter = bpy.data.objects.new("cutter", cme)
scene.collection.objects.link(cutter)
mod = tunnel.modifiers.new("cut", "BOOLEAN")
mod.operation = "DIFFERENCE"
mod.object = cutter
mod.solver = "EXACT"
try:
    mod.material_mode = "TRANSFER"
except Exception:
    pass
bpy.context.view_layer.objects.active = tunnel
bpy.ops.object.modifier_apply(modifier="cut")
bpy.data.objects.remove(cutter)
uv_project(tunnel)

# brick dressing on both faces + the vault lining
brk = Builder("Obstacle_Tunnel_Bricks", [M["brick"], M["brickLight"], M["panel"], M["arch"], M["archKey"], M["runes"]])
for zf, facing in ((TUN["maxZ"], 1), (TUN["minZ"], -1)):
    d0, d1 = (0.0, 0.12) if facing > 0 else (-0.12, 0.0)
    # brick ring around the passage
    brk.arch_ring((0, LEDGE_Y + cy, zf), (1, 0, 0), (0, 1, 0), (0, 0, 1), Rv + 0.02, Rv + 0.3,
                  math.pi / 2 - math.asin(hw / Rv) - 0.08, math.pi / 2 + math.asin(hw / Rv) + 0.08,
                  d0, d1, 7, 1, gap=0.02, bevel=0.02, key=4)
    for side in (-1, 1):
        for k in range(3):
            y0 = LEDGE_Y + k * 0.25
            xa = side * (hw + 0.02)
            xb = side * (hw + (0.32 if k % 2 == 0 else 0.22))
            brk.box((min(xa, xb), y0 + 0.01, zf + d0 * 1.0), (max(xa, xb), y0 + 0.24, zf + d1), mi=k % 2, bevel=0.02)
    # big blind arch framing the wall: columns + voussoir ring + recessed tinted panel
    for side in (-1, 1):
        brk.box((side * 2.55 - 0.25, LEDGE_Y, zf + d0), (side * 2.55 + 0.25, LEDGE_Y + 3.0, zf + d1), mi=3, bevel=0.04)
        brk.box((side * 2.55 - 0.33, LEDGE_Y, zf + d0 * 1.4), (side * 2.55 + 0.33, LEDGE_Y + 0.35, zf + d1 * 1.4), mi=3, bevel=0.04)
    brk.arch_ring((0, LEDGE_Y + 3.0, zf), (1, 0, 0), (0, 1, 0), (0, 0, 1), 2.3, 2.8, 0, math.pi, d0, d1, 11, 3, key=4)
    pz = (zf + 0.005, zf + 0.02) if facing > 0 else (zf - 0.02, zf - 0.005)
    brk.box((-2.3, LEDGE_Y + 1.25, pz[0]), (2.3, LEDGE_Y + 3.0, pz[1]), mi=2, bevel=0)
    brk.arch_ring((0, LEDGE_Y + 3.0, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), 0.0, 2.3, 0, math.pi, pz[0], pz[1], 1, 2,
                  gap=0, bevel=0)
    # rune medallion over the passage
    brk.arch_ring((0, LEDGE_Y + 3.4, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), 0.42, 0.55, 0, 2 * math.pi,
                  pz[0] + facing * 0.01, pz[1] + facing * 0.03, 10, 5, gap=0.05, bevel=0.01)
    # brick courses at the foot of the wall
    for course in range(2):
        x = -5 + 0.3 * course
        while x < 5:
            w = random.choice([0.5, 0.6, 0.7])
            a, b = max(x, -5), min(x + w, 5)
            if b - a > 0.15 and not (-hw - 0.35 < (a + b) / 2 < hw + 0.35) and not (abs(abs((a + b) / 2) - 2.55) < 0.45):
                y0 = LEDGE_Y + course * 0.22
                brk.box((a + 0.015, y0 + 0.015, zf + d0 * 0.6), (b - 0.015, y0 + 0.215, zf + d1 * 0.6),
                        mi=random.choice([0, 1]), bevel=0.02)
            x += w
brk.build(COL_PLAY)

# --- imported CC0 / Blender models --------------------------------------------------------
def import_glb(fname, coll):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(LAB, fname))
    new = [o for o in bpy.data.objects if o not in before]
    for o in new:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        coll.objects.link(o)
    return new


def roots(objs):
    return [o for o in objs if o.parent is None]


def place(objs, name, three_pos, yaw=0.0, scale=1.0, coll=COL_PLAY):
    """Parent the imported objects under a named empty (the pivot) at three_pos."""
    for o in objs:
        if o.name == name:
            o.name = name + "_Mesh"
    # flatten the source glTF's wrapper empties (RootNode, file-named nodes): meshes sit right
    # under the pivot, keeping the transform they had in their own file
    bpy.context.view_layer.update()
    meshes = [o for o in objs if o.type == "MESH"]
    mws = {o: o.matrix_world.copy() for o in meshes}
    for o in meshes:
        o.parent = None
    for o in [o for o in objs if o.type != "MESH"]:
        bpy.data.objects.remove(o)
    objs[:] = meshes
    piv = empty(name, three_pos, coll)
    piv.rotation_euler = (0, 0, yaw)
    piv.scale = (scale, scale, scale)
    for o in meshes:
        o.parent = piv
        o.matrix_parent_inverse.identity()
        o.matrix_basis = mws[o]
    return piv


# Cauldron + its hearth, pivots at floor level under the cauldron's centre
cobjs = import_glb("cauldron.glb", COL_PLAY)
cauldron = place(cobjs, "Cauldron", (CAULDRON[0], -0.05, CAULDRON[2]), scale=0.82)
empty("Cauldron_Anchor", (CAULDRON[0], 1.24 * 0.82, CAULDRON[2]), COL_PLAY, 0.3)
fobjs = import_glb("fire_pit.glb", COL_PLAY)
place(fobjs, "FirePit", (CAULDRON[0], 0, CAULDRON[2]))
# hearth ring: a low stone kerb around cauldron + fire, flush below the collider top
hearth = Builder("Hearth_Ring", [M["pitRim"], M["runes"]])
for i in range(16):
    a0, a1 = i * math.tau / 16 + 0.02, (i + 1) * math.tau / 16 - 0.02
    def seg(sx, sy, sz, a0=a0, a1=a1):
        a = a0 if sx < 0 else a1
        r = 1.0 if sz < 0 else 1.3
        return (CAULDRON[0] + r * math.cos(a), 0.0 if sy < 0 else 0.05, CAULDRON[2] + r * math.sin(a))
    hearth.hexa(seg, 0, 0.03)
hearth.arch_ring((CAULDRON[0], 0.0, CAULDRON[2]), (1, 0, 0), (0, 0, 1), (0, 1, 0), 1.42, 1.5, 0, math.tau,
                 0.0, 0.006, 24, 1, gap=0.06, bevel=0)
hearth.build(COL_PLAY, smooth_angle=50)

# Ingredient pedestals 0..7 (index-aligned with shared/level.js PEDESTALS), pivots at their feet
for i, (x, z) in enumerate(PEDESTALS):
    pobjs = import_glb("pedestal.glb", COL_PLAY)
    for o in pobjs:
        if o.type == "MESH":
            o.name = f"Pedestal_{i}_Mesh"
    place(pobjs, f"Pedestal_{i}", (x, 0, z))
# warm sandstone instead of the CC0 model's cold marble, to match the hall
for m in bpy.data.materials:
    if m.name.startswith("Marble") and m.use_nodes:
        m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = hexrgb("#e6cfa6")

# Exit portal on the deck, rune ring kept as Portal_Ring for the game's shader
eobjs = import_glb("exit_portal.glb", COL_PLAY)
place(eobjs, "Exit_Portal", (0, LEDGE_Y, EXIT_Z))
# Swirl disc filling the rune ring (the game may swap in its animated vortex shader)
bpy.context.view_layer.update()
ring = next(o for o in eobjs if o.name.startswith("Portal_Ring"))
pts = [ring.matrix_world @ Vector(c) for c in ring.bound_box]
rc = sum(pts, Vector()) / 8
rr = (max(p.z for p in pts) - min(p.z for p in pts)) / 2
vbm = bmesh.new()
bmesh.ops.create_circle(vbm, cap_ends=True, cap_tris=True, segments=40, radius=rr * 0.9)
for v in vbm.verts:
    v.co = Vector((v.co.x, 0.0, v.co.y))
vme = bpy.data.meshes.new("Portal_Vortex")
vbm.to_mesh(vme)
vbm.free()
vme.materials.append(mat("M_Portal_Vortex", "#ff9f1c", rough=0.3, emit="#ff8a12", strength=0.9))
vortex = bpy.data.objects.new("Portal_Vortex", vme)
vortex.location = rc
COL_PLAY.objects.link(vortex)
uv_project(vortex)
for o in eobjs:
    for ms in o.material_slots:
        if ms.material and ms.material.name.startswith("M_stone_light"):
            ms.material.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = hexrgb("#c8a57a")
        elif ms.material and ms.material.name == "M_stone":
            ms.material.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = hexrgb("#b99a78")

# Lab door in the back wall
dobjs = import_glb("door_arch.glb", COL_ARCH)
door = place(dobjs, "Dungeon_Door", (0, 0, 11.42), yaw=math.pi, coll=COL_ARCH)
for o in dobjs:
    if o.type == "MESH":
        o.name = "Dungeon_Door_" + o.name

# Entry rug at the spawn
robjs = import_glb("decor_rug.glb", COL_ARCH)
place(robjs, "Dungeon_Carpet_Round", (0, 0.024, SPAWN_Z + 0.1), coll=COL_ARCH)

empty("Spawn_Point", (0, 0, SPAWN_Z), COL_PLAY)
empty("Pit_Respawn", (0, 0, 1.2), COL_PLAY)

# Make the imported meshes single-user, UV'd and smooth-by-angle like the rest
for o in bpy.data.objects:
    if o.type == "MESH" and o.data.users > 1:
        o.data = o.data.copy()

# --- stats --------------------------------------------------------------------------------
dg = bpy.context.evaluated_depsgraph_get()
stats = {}
total = 0
for o in bpy.data.objects:
    if o.type != "MESH" or COL_RENDER in o.users_collection:
        continue
    t = sum(len(p.vertices) - 2 for p in o.data.polygons)
    stats[o.name] = t
    total += t
print("@@TRIS", total)
for k, v in sorted(stats.items(), key=lambda kv: -kv[1]):
    print("@@", k, v)

# --- export + save ------------------------------------------------------------------------
for o in bpy.data.objects:
    o.select_set(COL_RENDER not in o.users_collection)
bpy.ops.export_scene.gltf(filepath=GLB_OUT, export_format="GLB", use_selection=True, export_apply=True,
                          export_yup=True, export_lights=False, export_cameras=False,
                          export_extras=False, export_texcoords=True, export_normals=True)
print("@@GLB", os.path.getsize(GLB_OUT))

# --- render setup -------------------------------------------------------------------------
world = bpy.data.worlds.new("Sky")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs[0].default_value = (0.42, 0.66, 1.0, 1.0)
bg.inputs[1].default_value = 0.9


def add_light(name, kind, three_pos, energy, color, size=0.5, rot=None):
    ld = bpy.data.lights.new(name, kind)
    ld.energy = energy
    ld.color = color
    if kind == "SUN":
        ld.angle = math.radians(3)
    elif kind in ("POINT", "SPOT"):
        ld.shadow_soft_size = size
    elif kind == "AREA":
        ld.size = size
    o = bpy.data.objects.new(name, ld)
    o.location = P(*three_pos)
    if rot:
        o.rotation_euler = rot
    COL_RENDER.objects.link(o)
    return o


add_light("Sun", "SUN", (0, 30, 0), 4.2, (1.0, 0.9, 0.76), rot=(math.radians(28), math.radians(-18), math.radians(20)))
add_light("Hearth", "POINT", (0, 1.3, 5.5), 260, (1.0, 0.55, 0.22), 0.4)
add_light("AcidGlow", "AREA", (0, -0.2, -2), 600, (0.45, 1.0, 0.35), 6.0)
add_light("PortalGlow", "POINT", (0, 3.6, -19.2), 140, (1.0, 0.8, 0.35), 0.8)
add_light("HallFill", "AREA", (0, 8.4, 4), 900, (1.0, 0.92, 0.82), 9.0)
add_light("DeckFill", "AREA", (0, 8.4, -17), 300, (1.0, 0.92, 0.82), 9.0)
add_light("LandingFill", "AREA", (0, 8.4, -8), 500, (1.0, 0.92, 0.82), 8.0)


def camera(name, eye, target, lens):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    cd.clip_start = 0.05
    cd.clip_end = 200
    o = bpy.data.objects.new(name, cd)
    o.location = P(*eye)
    d = P(*target) - P(*eye)
    o.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    COL_RENDER.objects.link(o)
    return o


CAMS = [
    ("01-pov-spawn-hall", (0.0, 1.65, 10.4), (0.0, 1.3, -6.0), 20),
    ("02-overview-dungeon", (1.2, 6.9, 11.5), (0.0, 0.0, -6.5), 14),
    ("03-obstacles-acid-ledge-tunnel", (3.6, 3.4, 3.4), (-0.4, 0.6, -10.0), 20),
    ("04-portal-exit", (3.3, 3.5, -16.35), (-0.2, 3.3, -21.2), 13),
    ("05-pedestals-cauldron-detail", (2.7, 2.5, 9.6), (-0.3, 0.6, 5.0), 22),
]
cams = [camera("Cam_" + n, e, t, l) for n, e, t, l in CAMS]
scene.camera = cams[0]

r = scene.render
r.engine = "BLENDER_EEVEE" if "BLENDER_EEVEE" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items] else "BLENDER_EEVEE_NEXT"
r.resolution_x, r.resolution_y, r.resolution_percentage = 1280, 720, 100
r.image_settings.file_format = "PNG"
ee = scene.eevee
for attr, val in (("taa_render_samples", 48), ("use_shadows", True), ("use_raytracing", True),
                  ("use_gtao", True), ("shadow_ray_count", 2)):
    try:
        setattr(ee, attr, val)
    except Exception:
        pass
vs = scene.view_settings
try:
    vs.view_transform = "AgX"
    vs.look = "AgX - Punchy"
except Exception:
    pass
vs.exposure = 0.15

os.makedirs(os.path.dirname(BLEND_OUT), exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT, compress=True)
print("@@BLEND", os.path.getsize(BLEND_OUT))

if RENDER:
    os.makedirs(CAPS, exist_ok=True)
    only = [a.split("=", 1)[1] for a in sys.argv if a.startswith("--only=")]
    for cam, (n, *_ ) in zip(cams, CAMS):
        if only and not any(n.startswith(x) for x in only):
            continue
        scene.camera = cam
        r.filepath = os.path.join(CAPS, n + ".png")
        bpy.ops.render.render(write_still=True)
        print("@@RENDER", r.filepath)
