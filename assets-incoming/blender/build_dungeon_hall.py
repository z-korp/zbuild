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
    # cool slate floor so the warm sandstone, the bordeaux carpets and the emerald acid pop
    floorA=mat("M_Floor_Slate", "#7e8891"),
    floorB=mat("M_Floor_SlateLight", "#939ca2"),
    floorC=mat("M_Floor_SlateDark", "#6a737e"),
    grout=mat("M_Floor_Grout", "#353a41"),
    plaster=mat("M_Wall_Sandstone", "#e3b47c"),
    wallstone=mat("M_Wall_Stone", "#c08a55"),
    wallstone2=mat("M_Wall_StoneLight", "#d9a66c"),
    nicheBack=mat("M_Niche_Back", "#2d5870"),
    pillar=mat("M_Pillar_Stone", "#f1d5a4"),
    pillarDark=mat("M_Pillar_Trim", "#c4945e"),
    arch=mat("M_Arch_Stone", "#efcf98"),
    archKey=mat("M_Arch_Keystone", "#d8a24a", rough=0.6),
    wood=mat("M_Beam_Oak", "#5a3620"),
    woodDark=mat("M_Beam_OakDark", "#3e2516"),
    iron=mat("M_Beam_Iron", "#34353d", rough=0.45, metal=0.7),
    frame=mat("M_Window_Frame", "#f0d3a0"),
    lead=mat("M_Window_Lead", "#4a3d35", rough=0.5, metal=0.4),
    glass=mat("M_Window_Glow", "#ffe2a0", rough=0.3, emit="#ffd27a", strength=2.4),
    glassBlue=mat("M_Window_GlowBlue", "#a9d8ff", rough=0.3, emit="#8cc8ff", strength=1.8),
    carpet=mat("M_Carpet_Bordeaux", "#8c1f2c"),
    carpetGold=mat("M_Carpet_Gold", "#e0a83a"),
    bannerRed=mat("M_Banner_Bordeaux", "#9c2333"),
    bannerBlue=mat("M_Banner_Blue", "#264f9a"),
    bannerGold=mat("M_Banner_Gold", "#f2c14e", rough=0.55, metal=0.3),
    rod=mat("M_Banner_Rod", "#3e2516"),
    pitWall=mat("M_Pit_Stone", "#56535f"),
    pitWallLight=mat("M_Pit_StoneLight", "#6b6774"),
    pitRim=mat("M_Pit_Rim", "#bba78a"),
    pitFloor=mat("M_Pit_Floor", "#22332a"),
    moss=mat("M_Moss", "#4f7f2c"),
    mossLight=mat("M_MossLight", "#6fa23a"),
    acid=mat("M_Acid", "#14c45e", rough=0.12, emit="#0fbf58", strength=0.9),
    ledge=mat("M_Ledge_Stone", "#a59684"),
    ledgeLight=mat("M_Ledge_StoneLight", "#c2b096"),
    ledgeDark=mat("M_Ledge_StoneDark", "#8a7d70"),
    tunnel=mat("M_Tunnel_Wall", "#dcab76"),
    tunnelRecess=mat("M_Tunnel_Recess", "#a65f3b"),
    tunnelInner=mat("M_Tunnel_Glow", "#ffb36a", rough=0.6, emit="#ff9438", strength=0.9),
    runes=mat("M_Rune_Glow", "#ffd45a", rough=0.4, emit="#ffc23a", strength=3.0),
    sanctDark=mat("M_Sanctum_Dark", "#2f2d38"),
    sanctStone=mat("M_Sanctum_Stone", "#47434f"),
    brass=mat("M_Sanctum_Brass", "#e0a940", rough=0.35, metal=0.65),
    dais=mat("M_Dais_Stone", "#d3bd9b"),
    daisDark=mat("M_Dais_Trim", "#a88c6c"),
    portalRecess=mat("M_Portal_Recess", "#27305f"),
    reveal=mat("M_Window_Reveal", "#f3cf98"),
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

    def fbox(self, frame, u0, u1, y0, y1, t0, t1, mi=0, bevel=0.03, seg=1):
        """Box in a local frame: u along the wall, y up, t out of the wall (towards the room)."""
        bevel = min(bevel, 0.45 * min(abs(u1 - u0), abs(y1 - y0), abs(t1 - t0)))
        self.hexa(lambda sx, sy, sz: frame(u0 if sx < 0 else u1, y0 if sy < 0 else y1, t0 if sz < 0 else t1),
                  mi, bevel, seg)

    def cyl(self, c, r, h, mi=0, sides=12, bevel=0.03, r_top=None):
        """Upright cylinder, base centre c (three.js)."""
        rt = r if r_top is None else r_top
        res = bmesh.ops.create_cone(self.bm, cap_ends=True, cap_tris=False, segments=sides,
                                    radius1=r, radius2=rt, depth=h)
        verts = res["verts"]
        for v in verts:
            v.co = v.co + P(c[0], c[1], c[2]) + Vector((0, 0, h / 2))
        self._finish_part(verts, mi, bevel, 1)

    def ring(self, cx, cz, y0, y1, r0, r1, n, mi, gap=0.03, bevel=0.0, a_off=0.0):
        """Flat annulus of n segments on the floor plane (centre cx, cz)."""
        for i in range(n):
            a0 = a_off + i * math.tau / n + gap / max(r0, 0.2) * 0.5
            a1 = a_off + (i + 1) * math.tau / n - gap / max(r0, 0.2) * 0.5
            self.hexa(lambda sx, sy, sz, a0=a0, a1=a1: (
                cx + (r0 if sz < 0 else r1) * math.cos(a0 if sx < 0 else a1), y0 if sy < 0 else y1,
                cz + (r0 if sz < 0 else r1) * math.sin(a0 if sx < 0 else a1)), mi, bevel)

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


# --- local frames: (u along the wall, y up, t out of the wall towards the room) -------------
def side_frame(s, zc):
    return lambda u, y, t: (s * (5.0 - t), y, zc + u)


def zwall_frame(zf, facing, xc=0.0):
    """Wall face at z = zf whose room side is towards facing (+1 = +z)."""
    return lambda u, y, t: (xc + u * facing, y, zf + facing * t)


# --- pointed (two-centred) arches ----------------------------------------------------------
def pointed(half, rise, c_frac=0.5):
    """Left arc of a pointed arch springing at (-half, 0) and meeting its twin at (0, rise)."""
    c = half * c_frac
    yc = (rise * rise - half * half - 2 * half * c) / (2 * rise)
    R = math.hypot(half + c, yc)
    a_s = math.atan2(-yc, -half - c)
    if a_s < 0:                 # centre above the springing line: keep the sweep on the left side
        a_s += math.tau
    return c, yc, R, a_s, math.atan2(rise - yc, -c)


def pointed_profile(half, spring, rise, bottom, n=8, c_frac=0.5):
    c, yc, R, a_s, a_c = pointed(half, rise, c_frac)
    left = [(c + R * math.cos(a_s + (a_c - a_s) * i / n), spring + yc + R * math.sin(a_s + (a_c - a_s) * i / n))
            for i in range(n + 1)]
    right = [(-x, y) for x, y in reversed(left[:-1])]
    return [(-half, bottom)] + left + right + [(half, bottom)]


def pointed_ring(b, frame, half, spring, rise, band, t0, t1, n, mi, key_mi, bevel=0.025, c_frac=0.5,
                 kw=0.2, rune=None):
    """Voussoirs along both arcs of a pointed opening, plus a proud keystone (and a rune inlay)."""
    c, yc, R, a_s, a_c = pointed(half, rise, c_frac)
    a_k = math.acos(max(-1.0, min(1.0, (-kw - c) / R)))  # stop where the keystone starts
    g = 0.025 / R
    for s in (-1, 1):
        for i in range(n):
            lo = a_s + (a_k - a_s) * i / n - g
            hi = a_s + (a_k - a_s) * (i + 1) / n + g

            def corner(sx, sy, sz, lo=lo, hi=hi, s=s):
                a = lo if sx < 0 else hi
                r = R if sy < 0 else R + band
                x = c + r * math.cos(a)
                return frame(x if s < 0 else -x, spring + yc + r * math.sin(a), t0 if sz < 0 else t1)
            b.hexa(corner, mi, bevel)
    crown = spring + rise
    b.hexa(lambda sx, sy, sz: frame(sx * (kw if sy < 0 else kw * 1.55), crown - 0.1 if sy < 0 else crown + band + 0.12,
                                    t0 - 0.02 if sz < 0 else t1 + 0.05), key_mi, bevel)
    if rune is not None:
        ym = crown + band * 0.55
        b.hexa(lambda sx, sy, sz: frame((sy - sz) * 0.5 * 0.12, ym + (sy + sz) * 0.5 * 0.12,
                                        t1 + 0.05 + (0.0 if sx < 0 else 0.02)), rune, 0.0)


# --- cutters (exact booleans) ---------------------------------------------------------------
def prism(bm, frame, prof_a, t_a, prof_b, t_b):
    va = [bm.verts.new(P(*frame(u, y, t_a))) for u, y in prof_a]
    vb = [bm.verts.new(P(*frame(u, y, t_b))) for u, y in prof_b]
    fs = [bm.faces.new(va), bm.faces.new(list(reversed(vb)))]
    n = len(va)
    for i in range(n):
        j = (i + 1) % n
        fs.append(bm.faces.new((va[i], va[j], vb[j], vb[i])))
    bmesh.ops.recalc_face_normals(bm, faces=fs)


def apply_cut(ob, cbm, cut_mat):
    bmesh.ops.triangulate(cbm, faces=cbm.faces[:])
    bmesh.ops.recalc_face_normals(cbm, faces=cbm.faces[:])
    cme = bpy.data.meshes.new("cutter")
    cbm.to_mesh(cme)
    cbm.free()
    cme.materials.append(cut_mat)
    cutter = bpy.data.objects.new("cutter", cme)
    scene.collection.objects.link(cutter)
    mod = ob.modifiers.new("cut", "BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.object = cutter
    mod.solver = "EXACT"
    try:
        mod.material_mode = "TRANSFER"
    except Exception:
        pass
    bpy.context.view_layer.objects.active = ob
    n0 = len(ob.data.polygons)
    bpy.ops.object.modifier_apply(modifier="cut")
    print("@@CUT", ob.name, n0, len(ob.data.polygons))
    bpy.data.objects.remove(cutter)
    for p in ob.data.polygons:
        p.use_smooth = True
    try:
        ob.data.set_sharp_from_angle(angle=math.radians(35))
    except Exception:
        pass
    uv_project(ob)


# --- layout ---------------------------------------------------------------------------------
PILLAR_Z = [11.55, 8.25, 3.25, 0.6, -6.6, -12.5, -16.55, -21.55]
ARCH_Z = [8.25, 3.25, -6.6, -16.55]
NICHE_Z = [2.0, 4.5, 7.0, 9.5]                           # one alcove behind each pedestal
WINDOWS = [(z, 4.0) for z in NICHE_Z] + [(-2.0, 4.0), (-9.7, 4.6), (-19.0, 4.6)]   # (z, sill)
BANNER_Z = [8.25, 3.25, -6.6, -12.5]
SANCT = dict(minX=-2.1, maxX=2.1, minZ=3.4, maxZ=7.6)    # cauldron sanctum square
CAPITAL_Y = 6.0
PIER_IN = 4.6                                             # pier face (x), shallow enough to walk past


def base_y(z):
    return LEDGE_Y if z < LEDGE_MAXZ else 0.0


# --- floor ----------------------------------------------------------------------------------
def floor_rows(b, x0, x1, z0, z1, top):
    """Slate rows between z0 > z1 (walking towards -Z), tiles with random widths."""
    z = z0
    depths = [1.0, 1.2, 0.9]
    row = 0
    while z > z1 + 1e-3:
        d = min(depths[row % 3], z - z1)
        if z - d - z1 < 0.3:
            d = z - z1
        x = x0
        while x < x1 - 1e-3:
            w = min(random.choice([1.1, 1.3, 1.5, 1.7, 1.2]), x1 - x)
            if x1 - (x + w) < 0.35:
                w = x1 - x
            tilt = random.uniform(-0.012, 0.0)  # tiles never rise above the walk height
            b.box((x + 0.03, top - 0.14, z - d + 0.03), (x + w - 0.03, top + tilt, z - 0.03),
                  mi=random.choice([0, 0, 1, 2]), bevel=0.035)
            x += w
        z -= d
        row += 1


floor = Builder("Dungeon_Floor", [M["floorA"], M["floorB"], M["floorC"], M["grout"]])
floor_rows(floor, -5, 5, 12, SANCT["maxZ"], 0.0)                                  # spawn end
floor_rows(floor, -5, SANCT["minX"], SANCT["maxZ"], SANCT["minZ"], 0.0)          # beside the sanctum
floor_rows(floor, SANCT["maxX"], 5, SANCT["maxZ"], SANCT["minZ"], 0.0)
floor_rows(floor, -5, 5, SANCT["minZ"], 0.45, 0.0)                                # up to the pit rim
floor_rows(floor, -5, 5, -4.45, -9, 0.0)                                          # landing
floor_rows(floor, -5, 5, LEDGE_MAXZ - 0.42, TUN["maxZ"], LEDGE_Y)                 # deck before the tunnel
floor_rows(floor, -0.6, 0.6, TUN["maxZ"], TUN["minZ"], LEDGE_Y)                   # tunnel passage
floor_rows(floor, -5, 5, TUN["minZ"], LEDGE_MINZ, LEDGE_Y)                        # exit deck
for (a, b_, c, d, y) in ((-5, 5, 0.45, 12, 0), (-5, 5, -9, -4.45, 0), (-5, 5, TUN["maxZ"], LEDGE_MAXZ - 0.42, LEDGE_Y),
                         (-5, 5, LEDGE_MINZ, TUN["minZ"], LEDGE_Y), (-0.6, 0.6, TUN["minZ"], TUN["maxZ"], LEDGE_Y)):
    floor.box((a, y - 0.16, c), (b_, y - 0.12, d), mi=3, bevel=0)   # grout bed: gaps read dark
floor.build(COL_ARCH)

# --- walls: one massive sandstone shell, alcoves and embrasures cut into it ----------------
WALL_MATS = [M["plaster"], M["nicheBack"], M["portalRecess"], M["reveal"]]
NICHE = dict(half=0.55, bottom=0.35, spring=1.9, rise=0.75, depth=0.55)
WIN = dict(half=0.46, rise=0.75, h=1.45, splay=1.32, depth=0.72)
PORTAL_ARCH = dict(half=2.55, spring=LEDGE_Y + 3.3, rise=2.75, depth=0.45)
wall_parts = []
for name, mn, mx in (("west", (-6, -1.6, -22), (-5, WALL_H, 12)), ("east", (5, -1.6, -22), (6, WALL_H, 12)),
                     ("back", (-6, -1.6, 12), (6, WALL_H, 13)), ("front", (-6, -1.6, -23), (6, WALL_H, -22))):
    wb = Builder("Wall_" + name, WALL_MATS)
    wb.box(mn, mx, bevel=0.04)
    ob = wb.build(COL_ARCH)
    wall_parts.append(ob)
    if name in ("west", "east"):
        s = -1 if name == "west" else 1
        cbm = bmesh.new()                       # alcoves behind the pedestals: deep teal backs
        for z in NICHE_Z:
            pr = pointed_profile(NICHE["half"], NICHE["spring"], NICHE["rise"], NICHE["bottom"])
            prism(cbm, side_frame(s, z), pr, 0.1, pr, -NICHE["depth"])
        apply_cut(ob, cbm, M["nicheBack"])
        cbm = bmesh.new()                       # splayed window embrasures
        for z, sill in WINDOWS:
            outer = pointed_profile(WIN["half"], sill + WIN["h"], WIN["rise"], sill + 0.12)
            inner = pointed_profile(WIN["half"] * WIN["splay"], sill + WIN["h"] + 0.05, WIN["rise"] * 1.2, sill - 0.08)
            prism(cbm, side_frame(s, z), inner, 0.1, outer, -WIN["depth"])
        apply_cut(ob, cbm, M["reveal"])
    if name == "front":                         # deep indigo recess behind the exit portal
        cbm = bmesh.new()
        pr = pointed_profile(PORTAL_ARCH["half"], PORTAL_ARCH["spring"], PORTAL_ARCH["rise"], LEDGE_Y + 0.1)
        prism(cbm, zwall_frame(-22.0, 1), pr, 0.1, pr, -PORTAL_ARCH["depth"])
        apply_cut(ob, cbm, M["portalRecess"])
bpy.ops.object.select_all(action="DESELECT")
for ob in wall_parts:
    ob.select_set(True)
bpy.context.view_layer.objects.active = wall_parts[0]
bpy.ops.object.join()
walls_ob = bpy.context.view_layer.objects.active
walls_ob.name = walls_ob.data.name = "Dungeon_Walls"
uv_project(walls_ob)

# Window glass, lead cames and stone frames
win = Builder("Dungeon_Windows", [M["frame"], M["glass"], M["glassBlue"], M["lead"]])
for s in (-1, 1):
    for z, sill in WINDOWS:
        f = side_frame(s, z)
        sp = sill + WIN["h"]
        pane = pointed_profile(WIN["half"] + 0.02, sp, WIN["rise"], sill + 0.1)
        pbm = win.bm
        va = [pbm.verts.new(P(*f(u, y, -WIN["depth"] + 0.04))) for u, y in pane]
        vb = [pbm.verts.new(P(*f(u, y, -WIN["depth"] + 0.02))) for u, y in pane]
        faces = [pbm.faces.new(va), pbm.faces.new(list(reversed(vb)))]
        for i in range(len(va)):
            j = (i + 1) % len(va)
            faces.append(pbm.faces.new((va[i], va[j], vb[j], vb[i])))
        for fc in faces:
            fc.material_index = 1
        t0, t1 = -WIN["depth"] + 0.04, -WIN["depth"] + 0.08
        win.fbox(f, -0.025, 0.025, sill + 0.1, sp + WIN["rise"], t0, t1, mi=3, bevel=0)       # mullion
        for yy in (sill + 0.6, sp):
            win.fbox(f, -WIN["half"], WIN["half"], yy - 0.025, yy + 0.025, t0, t1, mi=3, bevel=0)
        # stone frame: sill, jamb blocks and voussoirs on the splayed inner opening
        hi_ = WIN["half"] * WIN["splay"]
        win.fbox(f, -hi_ - 0.16, hi_ + 0.16, sill - 0.24, sill - 0.08, -0.05, 0.1, mi=0, bevel=0.03)
        for k, (y0, y1) in enumerate(((sill - 0.08, sill + 0.55), (sill + 0.55, sill + 1.05), (sill + 1.05, sp + 0.05))):
            wdt = 0.16 if k % 2 == 0 else 0.11
            for side in (-1, 1):
                u0, u1 = sorted((side * hi_, side * (hi_ + wdt)))
                win.fbox(f, u0, u1, y0 + 0.012, y1 - 0.012, -0.05, 0.07, mi=0, bevel=0.0)
        pointed_ring(win, f, hi_, sp + 0.05, WIN["rise"] * 1.2, 0.15, -0.05, 0.07, 3, 0, 0, bevel=0.0, kw=0.12)
# Rose window over the lab door (back wall)
for zc, y, r, facing in ((12.0, 7.0, 0.95, -1),):
    win.arch_ring((0, y, zc), (1, 0, 0), (0, 1, 0), (0, 0, 1), 0.0, r, 0, 2 * math.pi,
                  facing * 0.02 - 0.01, facing * 0.02 + 0.01, 1, 2, gap=0, bevel=0)
    win.arch_ring((0, y, zc), (1, 0, 0), (0, 1, 0), (0, 0, 1), r, r + 0.28, 0, 2 * math.pi,
                  min(0, facing * 0.16), max(0, facing * 0.16), 12, 0, bevel=0.02)
    for k in range(4):
        a = k * math.pi / 4
        c, sn = math.cos(a), math.sin(a)
        win.hexa(lambda sx, sy, sz, c=c, sn=sn: (sx * r * c - sy * 0.04 * sn, y + sx * r * sn + sy * 0.04 * c,
                                                 zc + facing * (0.03 if sz < 0 else 0.1)), 3, 0.0)
win.build(COL_ARCH)

# Alcove frames: proud pointed surrounds, jambs and a stone shelf behind every pedestal
alc = Builder("Dungeon_Alcoves", [M["pillar"], M["pillarDark"], M["archKey"], M["runes"]])
for s in (-1, 1):
    for z in NICHE_Z:
        f = side_frame(s, z)
        h = NICHE["half"]
        alc.fbox(f, -h - 0.14, h + 0.14, NICHE["bottom"] - 0.14, NICHE["bottom"] + 0.02, -0.05, 0.12, mi=1, bevel=0.03)
        for k, (y0, y1) in enumerate(((NICHE["bottom"], 0.9), (0.9, 1.45), (1.45, NICHE["spring"]))):
            wdt = 0.15 if k % 2 == 0 else 0.11
            for side in (-1, 1):
                u0, u1 = sorted((side * h, side * (h + wdt)))
                alc.fbox(f, u0, u1, y0 + 0.012, y1 - 0.012, -0.05, 0.08, mi=0, bevel=0.0)
        pointed_ring(alc, f, h, NICHE["spring"], NICHE["rise"], 0.15, -0.05, 0.08, 3, 0, 2, bevel=0.0, kw=0.11,
                     rune=3)
alc.build(COL_ARCH)

# Plinth course, string course and crowning cornice (kept clear of alcoves and the portal)
ws = Builder("Dungeon_WallStones", [M["wallstone"], M["wallstone2"]])


def wainscot_x(side, z0, z1, base, holes=()):
    z = z0
    while z > z1 + 1e-3:
        w = min(random.choice([0.9, 1.2, 1.5]), z - z1)
        for k, (y0, y1) in enumerate(((base, base + 0.42), (base + 0.42, base + 0.8))):
            off = 0.0 if k == 0 else random.choice([0.3, -0.3])
            za, zb = max(z1, z - w + off), min(z0, z + off)
            for hz in holes:
                if za < hz + 0.75 and zb > hz - 0.75:
                    if (za + zb) / 2 > hz:
                        za = max(za, hz + 0.75)
                    else:
                        zb = min(zb, hz - 0.75)
            if zb - za < 0.2:
                continue
            depth = random.uniform(0.06, 0.09)
            f = side_frame(side, 0)
            ws.fbox(f, za + 0.02, zb - 0.02, y0 + 0.02, y1 - 0.02, -0.05, depth, mi=random.choice([0, 0, 1]), bevel=0.035)
        z -= w


def wainscot_z(zf, facing, x0, x1, base):
    x = x0
    while x < x1 - 1e-3:
        w = min(random.choice([0.9, 1.2, 1.5]), x1 - x)
        depth = random.uniform(0.06, 0.09)
        za, zb = (zf, zf + depth) if facing > 0 else (zf - depth, zf)
        ws.box((x + 0.02, base + 0.02, za), (x + w - 0.02, base + 0.8, zb), mi=random.choice([0, 1]), bevel=0.035)
        x += w


for side in (-1, 1):
    wainscot_x(side, 12, 0.45, 0.0, NICHE_Z)
    wainscot_x(side, -4.45, -9.0, 0.0)
    wainscot_x(side, -9.0, -22, LEDGE_Y)
    for y0, y1, d in ((7.3, 7.52, 0.14), (8.55, 9.0, 0.24)):
        x0, x1 = (5 - d, 5.02) if side > 0 else (-5.02, -5 + d)
        ws.box((x0, y0, -22), (x1, y1, 12), mi=1, bevel=0.05)
for y0, y1, d in ((7.3, 7.52, 0.14), (8.55, 9.0, 0.24)):
    ws.box((-5, y0, 12 - d), (5, y1, 12.02), mi=1, bevel=0.05)
    ws.box((-5, y0, -22.02), (5, y1, -22 + d), mi=1, bevel=0.05)
    for zf, facing in ((TUN["maxZ"], 1), (TUN["minZ"], -1)):
        za, zb = sorted((zf, zf + facing * d))
        ws.box((-5, y0, za), (5, y1, zb), mi=1, bevel=0.05)
wainscot_z(12.0, -1, -5, -2.1, 0)
wainscot_z(12.0, -1, 2.1, 5, 0)
wainscot_z(-22.0, 1, -5, -3.9, LEDGE_Y)
wainscot_z(-22.0, 1, 3.9, 5, LEDGE_Y)
ws.build(COL_ARCH)

# --- massive piers with stepped plinths, moulded capitals and corbels -----------------------
pil = Builder("Dungeon_Pillars", [M["pillar"], M["pillarDark"]])
for z in PILLAR_Z:
    base = base_y(z)
    for s in (-1, 1):
        f = side_frame(s, z)
        pil.fbox(f, -0.52, 0.52, base, base + 0.28, -0.05, 0.5, mi=1, bevel=0.05)          # plinth
        pil.fbox(f, -0.47, 0.47, base + 0.28, base + 0.5, -0.05, 0.45, mi=1, bevel=0.06)
        pil.fbox(f, -0.42, 0.42, base + 0.5, CAPITAL_Y - 0.5, -0.05, 0.4, mi=0, bevel=0.08)  # shaft
        pil.fbox(f, -0.46, 0.46, CAPITAL_Y - 0.5, CAPITAL_Y - 0.36, -0.05, 0.44, mi=1, bevel=0.04)  # necking
        pil.fbox(f, -0.5, 0.5, CAPITAL_Y - 0.36, CAPITAL_Y - 0.14, -0.05, 0.5, mi=0, bevel=0.07)
        pil.fbox(f, -0.56, 0.56, CAPITAL_Y - 0.14, CAPITAL_Y, -0.05, 0.56, mi=1, bevel=0.03)  # abacus
        pil.fbox(f, -0.3, 0.3, CAPITAL_Y, 8.0, -0.05, 0.22, mi=0, bevel=0.04)                 # pilaster
        for k, (y0, y1, t) in enumerate(((8.0, 8.25, 0.34), (8.25, 8.5, 0.5), (8.5, 8.75, 0.66))):
            pil.fbox(f, -0.26, 0.26, y0, y1, -0.05, t, mi=k % 2, bevel=0.04)                 # corbel
pil.build(COL_ARCH)

# --- pointed transverse arches --------------------------------------------------------------
arches = Builder("Dungeon_Arches", [M["arch"], M["archKey"], M["runes"]])
ARCH_HALF, ARCH_RISE = PIER_IN, 2.45
for z in ARCH_Z:
    f = lambda u, y, t, z=z: (u, y, z + t)
    pointed_ring(arches, f, ARCH_HALF, CAPITAL_Y, ARCH_RISE, 0.55, -0.32, 0.32, 6, 0, 1, bevel=0.03, kw=0.26)
# Lab door arch (back wall)
arches.arch_ring((0, 4.3, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), 2.3, 2.8, 0, math.pi, 11.62, 12.0, 9, 0, key=1)
for x in (-2.55, 2.55):
    arches.box((x - 0.25, 0, 11.62), (x + 0.25, 4.3, 12.0), mi=0, bevel=0.05)
arches.build(COL_ARCH)

# --- open dark-oak roof with iron straps ----------------------------------------------------
beams = Builder("Dungeon_Beams", [M["wood"], M["woodDark"], M["iron"]])
for z in PILLAR_Z:
    beams.box((-4.95, 8.75, z - 0.18), (4.95, 9.17, z + 0.18), mi=0, bevel=0.04)
    beams.box((-0.16, 9.17, z - 0.16), (0.16, 10.3, z + 0.16), mi=1, bevel=0.03)
    for side in (-1, 1):
        def rafter(sx, sy, sz, side=side, z=z):
            t = 0.0 if sx < 0 else 1.0
            return (side * (5.3 - 5.3 * t), 9.1 + 1.35 * t + (0.0 if sy < 0 else 0.3), z + 0.14 * sz)
        beams.hexa(rafter, 0, 0.03)
        # iron straps: beam ends on the corbels and the king-post joint
        beams.box((side * 4.35 - 0.06, 8.72, z - 0.2), (side * 4.35 + 0.06, 9.2, z + 0.2), mi=2, bevel=0.01)
        beams.box((side * 0.32 - 0.05, 8.72, z - 0.2), (side * 0.32 + 0.05, 9.2, z + 0.2), mi=2, bevel=0.01)
    beams.box((-0.19, 9.45, z - 0.19), (0.19, 9.55, z + 0.19), mi=2, bevel=0.01)
beams.box((-0.18, 10.25, -22.2), (0.18, 10.6, 12.2), mi=1, bevel=0.04)
for side in (-1, 1):
    beams.box((side * 2.6 - 0.14, 9.72, -22.2), (side * 2.6 + 0.14, 9.98, 12.2), mi=1, bevel=0.03)
beams.build(COL_ARCH)

# --- carpets (clear of the cauldron sanctum) ------------------------------------------------
car = Builder("Dungeon_Carpet", [M["carpet"], M["carpetGold"]])
for z0, z1 in ((7.75, 11.4), (0.75, 3.25)):
    car.box((-0.85, 0.0, z0), (0.85, 0.014, z1), mi=1, bevel=0.004)
    car.box((-0.72, 0.014, z0 + 0.1), (0.72, 0.02, z1 - 0.1), mi=0, bevel=0.003)
    for x in (-0.5, 0.5):
        car.box((x - 0.03, 0.02, z0 + 0.25), (x + 0.03, 0.023, z1 - 0.25), mi=1, bevel=0)
car.build(COL_ARCH)

# --- banners: on the pier faces, below the window sills -------------------------------------
ban = Builder("Dungeon_Banners", [M["bannerRed"], M["bannerBlue"], M["bannerGold"], M["rod"]])
for i, z in enumerate(BANNER_Z):
    base = base_y(z)
    for side in (-1, 1):
        f = side_frame(side, z)
        top, bottom, w = base + 3.35, base + 1.2, 0.36
        cloth = 0 if (i + (side > 0)) % 2 == 0 else 1
        t = 0.44                                                    # just proud of the pier face
        ban.fbox(f, -0.44, 0.44, top - 0.07, top, t, t + 0.07, mi=3, bevel=0.02)
        for u in (-0.47, 0.47):
            ban.fbox(f, u - 0.05, u + 0.05, top - 0.09, top + 0.02, t - 0.01, t + 0.09, mi=2, bevel=0.01)
        ban.hexa(lambda sx, sy, sz: f(sz * w, bottom + 0.3 if sy < 0 else top - 0.06, t + 0.03 + 0.012 * (sx + 1)), cloth, 0.0)
        for tz in (-1, 1):
            def tail(sx, sy, sz, tz=tz):
                tt = t + 0.03 + 0.012 * (sx + 1)
                if sy > 0:
                    return f(tz * w if sz * tz > 0 else 0.0, bottom + 0.3, tt)
                return f(tz * (w if sz * tz > 0 else w - 0.09), bottom, tt)
            ban.hexa(tail, cloth, 0.0)
        ban.hexa(lambda sx, sy, sz: f((sy - sz) * 0.5 * 0.2, base + 2.45 + (sy + sz) * 0.5 * 0.2,
                                      t + 0.06 + (0.0 if sx < 0 else 0.015)), 2, 0.0)
        ban.fbox(f, -w, w, top - 0.24, top - 0.17, t + 0.055, t + 0.07, mi=2, bevel=0)
ban.build(COL_ARCH)

# --- acid pit: battered dark masonry, eroded coping, two carved spouts ----------------------
pit = Builder("Acid_Pit_Walls", [M["pitWall"], M["pitWallLight"], M["pitFloor"]])
x0, x1, zN, zS = PIT["minX"], PIT["maxX"], PIT["minZ"], PIT["maxZ"]
pit.box((x0, -PIT_DEPTH - 0.1, zN - 0.45), (x1, -PIT_DEPTH, zS + 0.45), mi=2, bevel=0)
for course, (y0, y1) in enumerate(((-1.4, -1.02), (-1.02, -0.62), (-0.62, -0.3))):
    batter = 0.05 * (2 - course)                    # lower courses step out: a battered, sturdy base
    off = 0.35 * (course % 2)
    x = x0 - off
    while x < x1:
        w = random.choice([0.7, 0.9, 1.1, 1.3])
        a, b_ = max(x, x0), min(x + w, x1)
        if b_ - a > 0.15:
            d = random.uniform(0.0, 0.035) + batter
            mi_ = random.choice([0, 0, 1])
            pit.box((a + 0.025, y0 + 0.02, zS - 0.04 - d), (b_ - 0.025, y1 - 0.02, zS + 0.45), mi=mi_, bevel=0.05, seg=1)
            pit.box((a + 0.025, y0 + 0.02, zN - 0.45), (b_ - 0.025, y1 - 0.02, zN + 0.04 + d), mi=mi_, bevel=0.05, seg=1)
        x += w
    for side in (-1, 1):
        z = zN
        while z < zS - 1e-3:
            w = min(random.choice([0.9, 1.2]), zS - z)
            f = side_frame(side, 0)
            pit.fbox(f, z + 0.025, z + w - 0.025, y0 + 0.02, y1 - 0.02, -0.4, 0.04 + batter, mi=random.choice([0, 1]),
                     bevel=0.05, seg=1)
            z += w
pit.build(COL_PLAY, smooth_angle=50)

# Eroded coping: chunky rounded stones, a few chipped lower, overhanging the acid a little
rim = Builder("Acid_Pit_Rim", [M["pitRim"], M["moss"], M["mossLight"]])
for edge, (zr0, zr1) in enumerate(((zS - 0.08, zS + 0.45), (zN - 0.45, zN + 0.08))):
    x = x0
    while x < x1 - 1e-3:
        w = min(random.choice([0.7, 0.9, 1.1, 1.3]), x1 - x)
        if x1 - (x + w) < 0.3:
            w = x1 - x
        top = -random.choice([0.0, 0.0, 0.012, 0.03])
        rim.box((x + 0.03, -0.32, zr0 + 0.02), (x + w - 0.03, top, zr1 - 0.02), mi=0, bevel=0.075, seg=2)
        x += w
for (mx_, mz, sx_) in ((-3.7, zS + 0.38, 1.0), (2.1, zS + 0.4, 0.7), (-1.2, zN - 0.4, 0.8), (3.8, zN - 0.38, 1.1)):
    for k, (rr, mi_) in enumerate(((0.2, 1), (0.13, 2))):
        r = bmesh.ops.create_icosphere(rim.bm, subdivisions=1, radius=rr * sx_)
        for v in r["verts"]:
            v.co = Vector((v.co.x * 1.9, v.co.y * 0.8, v.co.z * 0.3)) + P(mx_ + k * 0.18, -0.07, mz)
            for fc in v.link_faces:
                fc.material_index = mi_
rim.build(COL_PLAY, smooth_angle=55)

# Two carved spouts in the side walls, pouring acid into the basin
spo = Builder("Acid_Pit_Spouts", [M["pitRim"], M["pitWall"], M["pitFloor"]])
streams = Builder("Acid_Spout_Streams", [M["acid"]])
for s in (-1, 1):
    f = side_frame(s, (zN + zS) / 2)
    spo.fbox(f, -0.42, 0.42, -0.62, -0.02, -0.1, 0.18, mi=1, bevel=0.05, seg=2)                 # wall boss
    spo.fbox(f, -0.26, 0.26, -0.5, -0.12, 0.18, 0.42, mi=0, bevel=0.06, seg=2)                  # carved head
    spo.fbox(f, -0.14, 0.14, -0.4, -0.26, 0.4, 0.43, mi=2, bevel=0.0)                           # dark mouth
    spo.fbox(f, -0.17, 0.17, -0.44, -0.38, 0.38, 0.68, mi=0, bevel=0.02)                        # trough floor
    for u in (-0.17, 0.13):
        spo.fbox(f, u, u + 0.04, -0.44, -0.3, 0.38, 0.68, mi=0, bevel=0.01)                     # trough sides
    streams.hexa(lambda sx, sy, sz: f(sz * (0.1 if sy > 0 else 0.15),
                                      -0.39 if sy > 0 else ACID_Y - 0.02,
                                      (0.6 if sy > 0 else 0.74) + (0.0 if sx < 0 else 0.07)), 0, 0.0)
spo.build(COL_PLAY, smooth_angle=50)
streams.build(COL_PLAY)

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

# --- high ledge: massive courses of mixed sizes, chamfered coping, stylized moss -------------
led = Builder("Obstacle_Ledge", [M["ledge"], M["ledgeLight"], M["ledgeDark"], M["moss"], M["mossLight"]])
led.box((-5, -0.16, LEDGE_MINZ), (5, LEDGE_Y - 0.16, LEDGE_MAXZ - 0.25), mi=0, bevel=0)  # hidden core
for course, (y0, y1, widths) in enumerate(((0.0, 0.66, [1.3, 1.7, 2.1]), (0.66, 1.1, [0.8, 1.0, 1.3]),
                                           (1.1, 1.44, [0.6, 0.8, 1.1]))):
    x = -5 - random.uniform(0.2, 0.6)
    while x < 5:
        w = random.choice(widths)
        a, b_ = max(x, -5), min(x + w, 5)
        if b_ - a > 0.2:
            front = LEDGE_MAXZ + random.uniform(-0.04, 0.0)
            led.box((a + 0.03, y0 + 0.03, LEDGE_MAXZ - 0.4), (b_ - 0.03, y1 - 0.03, front),
                    mi=random.choice([0, 0, 1, 2]), bevel=0.07, seg=2)
        x += w
x = -5
while x < 5 - 1e-3:                       # coping: the deck's chamfered edge, flush with the tiles
    w = min(random.choice([1.4, 1.8]), 5 - x)
    if 5 - (x + w) < 0.5:
        w = 5 - x
    led.box((x + 0.02, 1.44 + 0.02, LEDGE_MAXZ - 0.42), (x + w - 0.02, LEDGE_Y, LEDGE_MAXZ + 0.07), mi=1, bevel=0.07, seg=2)
    x += w
for hx, hy in ((-2.6, 0.82), (0.7, 0.6), (2.9, 0.95)):          # a few proud stones read as holds
    led.box((hx - 0.22, hy, LEDGE_MAXZ - 0.05), (hx + 0.22, hy + 0.14, LEDGE_MAXZ + 0.1), mi=1, bevel=0.05, seg=2)
for (mx_, my, sc) in ((-4.0, 1.42, 0.8), (1.8, 1.44, 0.7), (4.1, 0.66, 0.6)):
    for k, (rr, mi_) in enumerate(((0.22, 3), (0.14, 4))):        # moss draped over joints
        r = bmesh.ops.create_icosphere(led.bm, subdivisions=1, radius=rr * sc)
        for v in r["verts"]:
            v.co = Vector((v.co.x * 2.0, v.co.y * 0.25, v.co.z * 0.75)) + P(mx_ + k * 0.2, my - 0.05 - k * 0.06, LEDGE_MAXZ + 0.03)
            for fc in v.link_faces:
                fc.material_index = mi_
led.build(COL_PLAY, smooth_angle=45)

# --- the low-tunnel wall: a monumental facade on both faces --------------------------------
tw = Builder("Obstacle_Tunnel", [M["tunnel"], M["tunnelInner"], M["tunnelRecess"]])
tw.box((-5, LEDGE_Y, TUN["minZ"]), (5, WALL_H, TUN["maxZ"]), mi=0, bevel=0.04)
tunnel = tw.build(COL_PLAY)
jamb, crown, hw = 0.75, TUN["clearance"], TUN["maxX"]
Rv = (hw * hw + (crown - jamb) ** 2) / (2 * (crown - jamb))
cy = crown - Rv
passage = [(-hw, -0.05)]
for i in range(13):
    a = math.pi / 2 + math.asin(hw / Rv) * (1 - 2 * i / 12)
    passage.append((Rv * math.cos(a), cy + Rv * math.sin(a)))
passage[1] = (-hw, jamb)
passage[-1] = (hw, jamb)
passage.append((hw, -0.05))
passage = [(u, LEDGE_Y + y) for u, y in passage]
FAC = dict(half=2.0, spring=LEDGE_Y + 2.55, rise=2.25, depth=0.5, sill=LEDGE_Y + 0.42)
cbm = bmesh.new()
prism(cbm, zwall_frame(TUN["maxZ"], 1), passage, 0.5, passage, -3.5)
apply_cut(tunnel, cbm, M["tunnelInner"])
for zf, facing in ((TUN["maxZ"], 1), (TUN["minZ"], -1)):
    cbm = bmesh.new()
    pr = pointed_profile(FAC["half"], FAC["spring"], FAC["rise"], LEDGE_Y - 0.05)
    prism(cbm, zwall_frame(zf, facing), pr, 0.1, pr, -FAC["depth"])
    apply_cut(tunnel, cbm, M["tunnelRecess"])

fac = Builder("Obstacle_Tunnel_Facade", [M["arch"], M["archKey"], M["runes"], M["pillar"], M["pillarDark"],
                                         M["tunnelRecess"], M["wallstone"]])
for zf, facing in ((TUN["maxZ"], 1), (TUN["minZ"], -1)):
    f = zwall_frame(zf, facing)
    back = -FAC["depth"]
    # recess sill: the deep recess reads as solid masonry, only the passage channel is open
    for side in (-1, 1):
        u0, u1 = sorted((side * (hw + 0.2), side * FAC["half"]))
        fac.fbox(f, u0, u1, LEDGE_Y, FAC["sill"], back, 0.04, mi=6, bevel=0.04)
        u0, u1 = sorted((side * hw, side * (hw + 0.2)))
        fac.fbox(f, u0, u1, LEDGE_Y, FAC["sill"] + 0.06, back, 0.06, mi=4, bevel=0.03)
    # chunky bevelled voussoirs around the passage, on the recess back face, rune keystone
    d0, d1 = sorted((zf + facing * (back - 0.02), zf + facing * (back + 0.1)))
    fac.arch_ring((0, LEDGE_Y + cy, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), Rv + 0.02, Rv + 0.42,
                  math.pi / 2 - math.asin(hw / Rv) - 0.1, math.pi / 2 + math.asin(hw / Rv) + 0.1,
                  d0, d1, 7, 0, gap=0.03, bevel=0.035, key=1)
    for side in (-1, 1):
        for k in range(3):
            y0 = LEDGE_Y + k * 0.25
            u0, u1 = sorted((side * (hw + 0.02), side * (hw + (0.34 if k % 2 == 0 else 0.24))))
            fac.fbox(f, u0, u1, y0 + 0.012, y0 + 0.238, back - 0.02, back + 0.1, mi=3, bevel=0.025)
    fac.hexa(lambda sx, sy, sz: f((sy - sz) * 0.5 * 0.1, LEDGE_Y + crown + 0.3 + (sy + sz) * 0.5 * 0.1,
                                  back + 0.14 + (0.0 if sx < 0 else 0.02)), 2, 0.0)
    # great pointed arch framing the recess, keystone carved with a glowing rune
    pointed_ring(fac, f, FAC["half"], FAC["spring"], FAC["rise"], 0.62, -0.05, 0.22, 6, 0, 1, bevel=0.04, kw=0.28,
                 rune=2)
    for side in (-1, 1):                    # jamb blocks carrying the arch down to the deck
        for k, (y0, y1) in enumerate(((LEDGE_Y, LEDGE_Y + 0.7), (LEDGE_Y + 0.7, LEDGE_Y + 1.35),
                                      (LEDGE_Y + 1.35, LEDGE_Y + 1.95), (LEDGE_Y + 1.95, FAC["spring"]))):
            wdt = 0.62 if k % 2 == 0 else 0.48
            u0, u1 = sorted((side * FAC["half"], side * (FAC["half"] + wdt)))
            fac.fbox(f, u0, u1, y0 + 0.015, y1 - 0.015, -0.05, 0.2, mi=0, bevel=0.04)
        # buttress piers framing the facade
        u = side * 3.75
        fac.fbox(f, u - 0.45, u + 0.45, LEDGE_Y, LEDGE_Y + 0.4, -0.05, 0.3, mi=4, bevel=0.05)
        fac.fbox(f, u - 0.38, u + 0.38, LEDGE_Y + 0.4, 6.75, -0.05, 0.22, mi=3, bevel=0.06)
        fac.fbox(f, u - 0.46, u + 0.46, 6.75, 7.05, -0.05, 0.3, mi=4, bevel=0.04)
    fac.fbox(f, -5.0, 5.0, 7.05, 7.3, -0.05, 0.26, mi=4, bevel=0.05)            # facade cornice
fac.build(COL_PLAY)

# --- cauldron sanctum: dark stone circle with brass inlays (flush, below the carpets) --------
san = Builder("Cauldron_Sanctum", [M["sanctDark"], M["sanctStone"], M["brass"]])
cx, cz = CAULDRON[0], CAULDRON[2]
san.box((SANCT["minX"], -0.14, SANCT["minZ"]), (SANCT["maxX"], -0.004, SANCT["maxZ"]), mi=0, bevel=0.03)
san.cyl((cx, -0.1, cz), 1.1, 0.096, mi=1, sides=24, bevel=0.0)                             # hearth stone
san.ring(cx, cz, -0.1, -0.004, 1.17, 1.84, 12, 1, gap=0.05, a_off=0.13)                   # carved ring
san.ring(cx, cz, -0.05, 0.0, 1.88, 1.96, 32, 2, gap=0.0)                                  # brass circle
san.ring(cx, cz, -0.05, 0.0, 1.11, 1.15, 24, 2, gap=0.0)                                  # brass inner circle
for k in range(3):                                                                         # brass triangle
    a0, a1 = math.pi / 2 + k * math.tau / 3, math.pi / 2 + (k + 1) * math.tau / 3
    p0 = (cx + 1.84 * math.cos(a0), cz + 1.84 * math.sin(a0))
    p1 = (cx + 1.84 * math.cos(a1), cz + 1.84 * math.sin(a1))
    dx, dz = p1[0] - p0[0], p1[1] - p0[1]
    L = math.hypot(dx, dz)
    nx, nz = -dz / L * 0.025, dx / L * 0.025
    san.hexa(lambda sx, sy, sz, p0=p0, p1=p1, nx=nx, nz=nz: (
        (p0 if sx < 0 else p1)[0] + sz * nx, -0.05 if sy < 0 else 0.0, (p0 if sx < 0 else p1)[1] + sz * nz), 2, 0.0)
for sxn in (-1, 1):                                                                         # corner rune diamonds
    for szn in (-1, 1):
        px, pz = cx + sxn * 1.78, cz + szn * 1.78
        san.hexa(lambda sx, sy, sz, px=px, pz=pz: (px + (sx - sz) * 0.5 * 0.14, -0.05 if sy < 0 else 0.0,
                                                   pz + (sx + sz) * 0.5 * 0.14), 2, 0.0)
san.build(COL_PLAY, smooth_angle=40)

# --- exit sanctum: carved dais, great pointed arch and indigo recess behind the portal ------
ex = Builder("Exit_Sanctum", [M["dais"], M["daisDark"], M["arch"], M["archKey"], M["runes"], M["pillar"], M["brass"]])
EZ0 = -22.0
for (hx, zf, top, mi_) in ((3.9, -16.9, LEDGE_Y + 0.08, 1), (2.55, -17.75, LEDGE_Y + 0.16, 0)):
    ex.box((-hx, LEDGE_Y - 0.05, EZ0), (hx, top, zf), mi=mi_, bevel=0.035, seg=2)
    ex.box((-hx + 0.15, top - 0.004, zf - 0.09), (hx - 0.15, top + 0.0, zf - 0.06), mi=6, bevel=0)  # brass nosing inlay
f = zwall_frame(-22.0, 1)
pointed_ring(ex, f, PORTAL_ARCH["half"], PORTAL_ARCH["spring"], PORTAL_ARCH["rise"], 0.6, -0.05, 0.34, 6, 2, 3,
             bevel=0.04, kw=0.3, rune=4)
for side in (-1, 1):
    for k, (y0, y1) in enumerate(((LEDGE_Y + 0.08, LEDGE_Y + 0.9), (LEDGE_Y + 0.9, LEDGE_Y + 1.7),
                                  (LEDGE_Y + 1.7, LEDGE_Y + 2.5), (LEDGE_Y + 2.5, PORTAL_ARCH["spring"]))):
        wdt = 0.6 if k % 2 == 0 else 0.46
        u0, u1 = sorted((side * PORTAL_ARCH["half"], side * (PORTAL_ARCH["half"] + wdt)))
        ex.fbox(f, u0, u1, y0 + 0.015, y1 - 0.015, -0.05, 0.32, mi=2, bevel=0.04, seg=2)
    u = side * (PORTAL_ARCH["half"] + 0.3)
    ex.fbox(f, u - 0.42, u + 0.42, PORTAL_ARCH["spring"] - 0.02, PORTAL_ARCH["spring"] + 0.22, -0.05, 0.42, mi=5,
            bevel=0.04, seg=2)
ex.build(COL_PLAY)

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
        m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = hexrgb("#efd9b0")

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
vme.materials.append(mat("M_Portal_Vortex", "#ffd36b", rough=0.3, emit="#ffb340", strength=1.4))
vortex = bpy.data.objects.new("Portal_Vortex", vme)
vortex.location = rc
COL_PLAY.objects.link(vortex)
uv_project(vortex)
vm = vme.materials[0]
vb = vm.node_tree.nodes["Principled BSDF"]
vb.inputs["Alpha"].default_value = 0.55
for attr, val in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
    try:
        setattr(vm, attr, val)
    except Exception:
        pass
for o in eobjs:
    for ms in o.material_slots:
        m = ms.material
        if not m or not m.use_nodes:
            continue
        b = m.node_tree.nodes["Principled BSDF"]
        if m.name.startswith("M_stone_light"):
            b.inputs["Base Color"].default_value = hexrgb("#e6d2ae")
        elif m.name.startswith("M_stone"):
            b.inputs["Base Color"].default_value = hexrgb("#cdb592")
        elif m.name.startswith("M_yellow"):          # the rune ring: bright readable gold
            b.inputs["Base Color"].default_value = hexrgb("#ffc93c")
            b.inputs["Emission Color"].default_value = hexrgb("#ffb020")
            b.inputs["Emission Strength"].default_value = 1.2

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
bg.inputs[1].default_value = 0.75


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


add_light("Sun", "SUN", (0, 30, 0), 5.2, (1.0, 0.86, 0.68), rot=(math.radians(28), math.radians(-18), math.radians(20)))
add_light("Hearth", "POINT", (0, 1.3, 5.5), 260, (1.0, 0.55, 0.22), 0.4)
add_light("AcidGlow", "AREA", (0, -0.2, -2), 260, (0.35, 1.0, 0.55), 6.0)
add_light("PortalGlow", "POINT", (0, 3.6, -19.2), 140, (1.0, 0.8, 0.35), 0.8)
add_light("HallFill", "AREA", (0, 8.4, 4), 550, (1.0, 0.92, 0.82), 9.0)
add_light("DeckFill", "AREA", (0, 8.4, -17), 220, (1.0, 0.92, 0.82), 9.0)
add_light("LandingFill", "AREA", (0, 8.4, -8), 350, (1.0, 0.92, 0.82), 8.0)
add_light("TunnelGlow", "POINT", (0, 2.2, -14.5), 120, (1.0, 0.6, 0.28), 0.3)
add_light("TunnelGlowExit", "POINT", (0, 2.4, -16.6), 60, (1.0, 0.6, 0.28), 0.3)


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
