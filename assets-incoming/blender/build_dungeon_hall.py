"""Build the zfusion dungeon hall (V3 - Neon Cathedral of Alchemy) in Blender from shared/level.js.

Run:  blender -b --factory-startup -P assets-incoming/blender/build_dungeon_hall.py -- [--render]

Writes assets-incoming/blender/dungeon_hall.blend and public/models/lab/dungeon_hall.glb, and with
--render the captures in docs/blender-dungeon-captures/.

Coordinates: gameplay data (shared/level.js) is three.js, Y up, walking towards -Z. Blender is
Z up, so a three.js point (x, y, z) sits at Blender (x, -z, y); the glTF exporter's +Y-up
conversion maps it straight back. Every walkable floor top is exactly at three y = 0 (lab,
landing) or y = 1.7 (ledge deck); the acid pit is sunk 1.4 m with its acid at y = -0.7.
"""

import bpy
import bmesh
import math
import os
import random
import sys
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
LAB = os.path.join(ROOT, "public", "models", "lab")
BLEND_OUT = os.path.join(ROOT, "assets-incoming", "blender", "dungeon_hall.blend")
GLB_OUT = os.path.join(LAB, "dungeon_hall.glb")
CAPS = os.path.join(ROOT, "docs", "blender-dungeon-captures")
RENDER = "--render" in sys.argv

# --- shared/level.js (100% collider-faithful) -----------------------------------------------
WALL_H = 9.0
CAULDRON = (0.0, 0.0, 5.5)
PEDESTALS = [
    (-4.1, 2.0), (-4.1, 4.5), (-4.1, 7.0), (-4.1, 9.5),
    (4.1, 2.0), (4.1, 4.5), (4.1, 7.0), (4.1, 9.5),
]
PIT = dict(minX=-5.0, maxX=5.0, minZ=-4.0, maxZ=0.0)
PIT_DEPTH = 1.4
ACID_Y = -0.7
LEDGE_Y, LEDGE_MINZ, LEDGE_MAXZ = 1.7, -22.0, -9.0
TUN = dict(minX=-0.6, maxX=0.6, minZ=-16.0, maxZ=-13.0, clearance=0.95)
EXIT_Z = -20.0
SPAWN_Z = 10.0

random.seed(13)


def P(x, y, z):
    """three.js point -> Blender point."""
    return Vector((x, -z, y))


def P3(v):
    """three.js Vector/tuple -> Blender Vector."""
    return Vector((v[0], -v[2], v[1]))


# --- scene reset ----------------------------------------------------------------------------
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

# --- materials (Blender 5.1 safe, with ShaderNodeMix RGBA MULTIPLY for vertex-color AO) -----
MATS = {}


def hexrgb(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return [((v + 0.055) / 1.055) ** 2.4 if v > 0.04045 else v / 12.92 for v in c] + [1.0]


def mat(name, color, rough=0.82, emit=None, strength=0.0, metal=0.0, vcol=True):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    try:
        m.use_nodes = True
    except Exception:
        pass
    nt = m.node_tree
    nodes = nt.nodes
    links = nt.links
    b = nodes["Principled BSDF"]
    rgba = hexrgb(color)
    if vcol:
        vc = nodes.new(type="ShaderNodeVertexColor")
        vc.layer_name = "Color"
        vc.location = (-440, 120)
        mx = nodes.new(type="ShaderNodeMix")
        mx.data_type = "RGBA"
        mx.blend_type = "MULTIPLY"
        mx.clamp_factor = True
        mx.location = (-200, 180)
        mx.inputs[0].default_value = 1.0
        rgba_in = [s for s in mx.inputs if s.type == "RGBA"]
        rgba_out = [s for s in mx.outputs if s.type == "RGBA"][0]
        rgba_in[0].default_value = rgba
        links.new(vc.outputs["Color"], rgba_in[1])
        links.new(rgba_out, b.inputs["Base Color"])
    else:
        b.inputs["Base Color"].default_value = rgba
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = hexrgb(emit)
        b.inputs["Emission Strength"].default_value = strength
    m.diffuse_color = rgba
    MATS[name] = m
    return m


M = dict(
    # Cool noble slate flagstones so warm sandstone, brass sanctum & emerald acid pop
    floorA=mat("M_Floor_Slate", "#798594", rough=0.80),
    floorB=mat("M_Floor_SlateLight", "#919ca8", rough=0.78),
    floorC=mat("M_Floor_SlateDark", "#636e7c", rough=0.84),
    floorWarm=mat("M_Floor_SlateWarm", "#8c8983", rough=0.82),
    grout=mat("M_Floor_Grout", "#2c313a", rough=0.95),
    # Warm sunlit sandstone walls & dressed stone courses (Peak / Zelda warmth)
    plaster=mat("M_Wall_Sandstone", "#e2b278", rough=0.86),
    wallstone=mat("M_Wall_Stone", "#c1874f", rough=0.84),
    wallstone2=mat("M_Wall_StoneLight", "#d8a368", rough=0.82),
    wallstoneDark=mat("M_Wall_StoneDark", "#a46d3f", rough=0.86),
    # Carved pale limestone for piers, arches, gothic tracery & keystones
    pillar=mat("M_Pillar_Stone", "#f2d8aa", rough=0.78),
    pillarDark=mat("M_Pillar_Trim", "#c6945c", rough=0.80),
    arch=mat("M_Arch_Stone", "#f0d19a", rough=0.78),
    archInner=mat("M_Arch_Inner", "#d9ad74", rough=0.82),
    archKey=mat("M_Arch_Keystone", "#dfa546", rough=0.52, metal=0.22),
    # Deep alcoves & celestial indigo portal vault
    nicheBack=mat("M_Niche_Back", "#1f455e", rough=0.88),
    nicheRib=mat("M_Niche_Rib", "#306282", rough=0.78),
    portalRecess=mat("M_Portal_Recess", "#1a2352", rough=0.88),
    portalRib=mat("M_Portal_Rib", "#2f3f82", rough=0.74),
    # Dark oak hammerbeam roof & forged iron hardware
    wood=mat("M_Beam_Oak", "#57321d", rough=0.80),
    woodDark=mat("M_Beam_OakDark", "#3a2012", rough=0.84),
    iron=mat("M_Beam_Iron", "#2e313b", rough=0.42, metal=0.72),
    # Gothic stained-glass windows & warm stone reveals
    frame=mat("M_Window_Frame", "#f1d4a2", rough=0.78),
    lead=mat("M_Window_Lead", "#3f342d", rough=0.50, metal=0.45),
    glass=mat("M_Window_Glow", "#ffe4a3", rough=0.28, emit="#ffd070", strength=2.3, vcol=False),
    glassBlue=mat("M_Window_GlowBlue", "#a6d8ff", rough=0.28, emit="#7ec4ff", strength=2.0, vcol=False),
    reveal=mat("M_Window_Reveal", "#f0cc92", rough=0.82),
    # Royal alchemy banners
    bannerRed=mat("M_Banner_Bordeaux", "#9c2234", rough=0.86),
    bannerBlue=mat("M_Banner_Blue", "#244d99", rough=0.86),
    bannerGold=mat("M_Banner_Gold", "#f4c450", rough=0.48, metal=0.38),
    rod=mat("M_Banner_Rod", "#3a2113", rough=0.72),
    # Acid pit masonry, sculpted gargoyles, moss & glowing emerald acid
    pitWall=mat("M_Pit_Stone", "#4e4c5a", rough=0.84),
    pitWallLight=mat("M_Pit_StoneLight", "#676475", rough=0.80),
    pitRim=mat("M_Pit_Rim", "#baa588", rough=0.78),
    pitFloor=mat("M_Pit_Floor", "#1d2e26", rough=0.92),
    gargoyle=mat("M_Gargoyle_Stone", "#746e78", rough=0.72),
    gargoyleDark=mat("M_Gargoyle_Dark", "#494552", rough=0.78),
    moss=mat("M_Moss", "#4c7e2b", rough=0.88),
    mossLight=mat("M_MossLight", "#72a83c", rough=0.84),
    acid=mat("M_Acid", "#14c85e", rough=0.10, emit="#10c458", strength=0.95, vcol=False),
    acidFoam=mat("M_Acid_Foam", "#84ff9e", rough=0.20, emit="#5ef082", strength=1.5, vcol=False),
    # High ledge rampart & monumental tunnel facade (deep obsidian void + warm lantern ember)
    ledge=mat("M_Ledge_Stone", "#a39482", rough=0.82),
    ledgeLight=mat("M_Ledge_StoneLight", "#c4b196", rough=0.78),
    ledgeDark=mat("M_Ledge_StoneDark", "#807366", rough=0.86),
    tunnel=mat("M_Tunnel_Wall", "#dba972", rough=0.84),
    tunnelRecess=mat("M_Tunnel_Recess", "#6d4234", rough=0.86),
    tunnelDark=mat("M_Tunnel_Dark", "#3a2a32", rough=0.86),
    tunnelInner=mat("M_Tunnel_Glow", "#14111c", rough=0.95, vcol=False),
    tunnelEmber=mat("M_Tunnel_Ember", "#ffaa3c", rough=0.25, emit="#ff8418", strength=3.8, vcol=False),
    # Interactive gameplay accents: cauldron brew, hearth flames, high-contrast dark pedestals
    flameOuter=mat("M_Flame_Outer", "#ff6210", rough=0.25, emit="#ff5a0a", strength=4.6, vcol=False),
    flameCore=mat("M_Flame_Core", "#ffe870", rough=0.20, emit="#ffdc44", strength=6.2, vcol=False),
    brewViolet=mat("M_Brew_Violet", "#a632ff", rough=0.14, emit="#be48ff", strength=3.6, vcol=False),
    brewBubble=mat("M_Brew_Bubble", "#dda0ff", rough=0.12, emit="#cf72ff", strength=4.2, vcol=False),
    pedestalDark=mat("M_Pedestal_Dark", "#34394a", rough=0.62, metal=0.18),
    pedestalGold=mat("M_Pedestal_Gold", "#ffd44d", rough=0.28, metal=0.65, emit="#ffb828", strength=1.45, vcol=False),
    # Sanctum stones, polished brass, glowing runes, Peak monoliths
    runes=mat("M_Rune_Glow", "#ffd85e", rough=0.35, emit="#ffc436", strength=3.0, vcol=False),
    sanctDark=mat("M_Sanctum_Dark", "#282734", rough=0.76),
    sanctStone=mat("M_Sanctum_Stone", "#464354", rough=0.78),
    sanctSlate=mat("M_Sanctum_Slate", "#373e52", rough=0.76),
    brass=mat("M_Sanctum_Brass", "#e3aa3c", rough=0.32, metal=0.70),
    brassBright=mat("M_Sanctum_BrassBright", "#f5ca5e", rough=0.26, metal=0.75),
    dais=mat("M_Dais_Stone", "#dac29e", rough=0.76),
    daisDark=mat("M_Dais_Trim", "#a68967", rough=0.82),
    monolith=mat("M_Monolith_Stone", "#4a4f69", rough=0.76),
    monolithDark=mat("M_Monolith_Dark", "#33364b", rough=0.82),
)


# --- vertex-color painting (hand-painted AO & stone warmth for toon shading) ----------------
def _clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else (hi if v > hi else v)


def _hash3(x, y, z):
    n = math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453
    return n - math.floor(n)


def paint_vertex_colors(ob, mode="arch"):
    """Bake subtle stylized AO + warm/cool stone variation into the 'Color' corner attribute."""
    me = ob.data
    if not me.polygons:
        return
    if "Color" in me.color_attributes:
        me.color_attributes.remove(me.color_attributes["Color"])
    attr = me.color_attributes.new(name="Color", type="BYTE_COLOR", domain="CORNER")
    me.color_attributes.active_color = attr
    try:
        me.color_attributes.render_color_index = me.color_attributes.find("Color")
    except Exception:
        pass

    verts = me.vertices
    loops = me.loops
    data = attr.data

    for poly in me.polygons:
        # Face normal in Blender coords (nz = up in three.js)
        fn = poly.normal
        # Deterministic per-piece subtle variation from quantized polygon center
        fc = poly.center
        h1 = _hash3(round(fc.x * 2.5), round(fc.y * 2.5), round(fc.z * 2.5))
        h2 = _hash3(round(fc.x * 2.5) + 17.0, round(fc.y * 2.5) - 9.0, round(fc.z * 2.5) + 5.0)

        # Directional stylized lift: sunlit top edges slightly warmer, undersides softly shaded
        dir_shade = 0.96 + 0.04 * fn.z
        if fn.z < -0.25:
            dir_shade -= 0.10 * (-fn.z - 0.25)

        # Gentle per-stone warm/cool shift
        var_scale = 0.045 if mode in ("floor", "wallstone", "ledge", "pit") else 0.028
        lum_j = (h1 - 0.5) * 2.0 * var_scale
        warm_j = (h2 - 0.5) * 0.032

        for li in poly.loop_indices:
            co = verts[loops[li].vertex_index].co
            # Convert Blender (x, y, z) back to three.js (tx, ty, tz)
            tx, ty, tz = co.x, co.z, -co.y
            r = dir_shade + lum_j + warm_j
            g = dir_shade + lum_j
            b = dir_shade + lum_j - warm_j

            if mode == "floor":
                # Wall-contact AO around perimeter and ledge toe
                edge_d = min(abs(abs(tx) - 5.0), abs(tz - 12.0), abs(tz + 22.0))
                if edge_d < 0.75:
                    ao = 0.84 + 0.16 * (edge_d / 0.75)
                    r *= ao; g *= ao; b *= ao
                if -9.8 < tz < -8.2 and ty < 0.25:
                    ld = min(1.0, abs(tz + 9.0) / 0.8)
                    ao = 0.82 + 0.18 * ld
                    r *= ao; g *= ao; b *= ao
                # Subtle warm hearth glow near the cauldron sanctum
                cd = math.hypot(tx - CAULDRON[0], tz - CAULDRON[2])
                if cd < 3.6:
                    w = (1.0 - cd / 3.6) * 0.04
                    r += w; g += w * 0.5
            elif mode in ("walls", "wallstone", "arch", "alcove", "facade"):
                # Contact AO near floor / ledge deck
                fl = LEDGE_Y if tz < LEDGE_MAXZ - 0.05 else 0.0
                dy = ty - fl
                if -0.1 < dy < 0.95:
                    ao = 0.82 + 0.18 * _clamp(dy / 0.95)
                    r *= ao; g *= ao; b *= ao
                # Soft shadow under high cornice / ceiling beams
                if ty > 7.8:
                    ao = 1.0 - 0.11 * _clamp((ty - 7.8) / 1.2)
                    r *= ao; g *= ao; b *= ao
                # Depth darkening inside recessed alcoves & portal niche
                if abs(tx) > 5.03:
                    depth = _clamp((abs(tx) - 5.03) / 0.65)
                    ao = 1.0 - 0.22 * depth
                    r *= ao; g *= ao; b *= ao
                if tz < -22.03:
                    depth = _clamp((-22.03 - tz) / 0.55)
                    ao = 1.0 - 0.18 * depth
                    r *= ao; g *= ao; b *= ao
            elif mode == "pit":
                # Damp emerald-darkened lower pit courses near acid surface
                if ty < -0.35:
                    damp = _clamp((-0.35 - ty) / 0.65)
                    r *= (1.0 - 0.22 * damp)
                    g *= (1.0 - 0.06 * damp)
                    b *= (1.0 - 0.18 * damp)
            elif mode == "ledge":
                # Ground contact AO + sunlit top rim
                if ty < 0.55:
                    ao = 0.80 + 0.20 * _clamp(ty / 0.55)
                    r *= ao; g *= ao; b *= ao
                elif ty > 1.38:
                    r += 0.03; g += 0.025; b += 0.01
            elif mode == "beams":
                # Rich dark underside and warm sunlit upper timber faces
                ao = 0.86 + 0.14 * _clamp((ty - 7.5) / 3.5)
                r *= ao; g *= ao; b *= ao
            elif mode == "sanctum":
                # Crisp radial vignette toward outer sanctum rim
                cd = math.hypot(tx - CAULDRON[0], tz - CAULDRON[2])
                ao = 0.98 - 0.08 * _clamp(cd / 2.6)
                r *= ao; g *= ao; b *= ao
            elif mode == "exit":
                # Luminous golden lift toward the center of the exit dais & monolith tips
                if ty > LEDGE_Y + 0.3:
                    lift = _clamp((ty - (LEDGE_Y + 0.3)) / 3.2)
                    r *= (0.88 + 0.12 * lift)
                    g *= (0.88 + 0.12 * lift)
                    b *= (0.90 + 0.10 * lift)

            data[li].color = (_clamp(r, 0.0, 1.0), _clamp(g, 0.0, 1.0), _clamp(b, 0.0, 1.0), 1.0)


# --- mesh builder ---------------------------------------------------------------------------
class Builder:
    """Collects stylized sculpted primitives (in three.js coords) into one bmesh with materials."""

    def __init__(self, name, mats):
        self.name = name
        self.mats = mats
        self.bm = bmesh.new()

    def _finish_part(self, verts, mi, bevel, seg):
        faces = list({f for v in verts for f in v.link_faces})
        for f in faces:
            f.material_index = mi
        if bevel > 0 and verts:
            edges = list({e for v in verts for e in v.link_edges})
            res = bmesh.ops.bevel(
                self.bm,
                geom=edges + verts,
                offset=bevel,
                segments=seg,
                profile=0.5,
                affect="EDGES",
                clamp_overlap=True,
            )
            if isinstance(res, dict):
                for f in res.get("faces", ()):
                    f.material_index = mi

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
        bevel = min(bevel, 0.44 * min(mx[i] - mn[i] for i in range(3)))
        self.hexa(
            lambda sx, sy, sz: (
                mn[0] if sx < 0 else mx[0],
                mn[1] if sy < 0 else mx[1],
                mn[2] if sz < 0 else mx[2],
            ),
            mi,
            bevel,
            seg,
        )

    def fbox(self, frame, u0, u1, y0, y1, t0, t1, mi=0, bevel=0.03, seg=1):
        """Box in local wall frame: u along wall, y up, t out of wall towards room."""
        d_min = min(abs(u1 - u0), abs(y1 - y0), abs(t1 - t0))
        if d_min <= 1e-4:
            return
        bevel = min(bevel, 0.44 * d_min)
        self.hexa(
            lambda sx, sy, sz: frame(
                u0 if sx < 0 else u1,
                y0 if sy < 0 else y1,
                t0 if sz < 0 else t1,
            ),
            mi,
            bevel,
            seg,
        )

    def loft(self, rings, mi=0, bevel=0.0, seg=1, cap=True):
        """Loft a closed tube/prism through rings of three.js (x, y, z) points."""
        if len(rings) < 2 or len(rings[0]) < 3:
            return
        n = len(rings[0])
        v_rings = [[self.bm.verts.new(P(*pt)) for pt in ring] for ring in rings]
        faces = []
        for k in range(len(v_rings) - 1):
            ra, rb = v_rings[k], v_rings[k + 1]
            for i in range(n):
                j = (i + 1) % n
                faces.append(self.bm.faces.new((ra[i], ra[j], rb[j], rb[i])))
        if cap:
            faces.append(self.bm.faces.new(list(reversed(v_rings[0]))))
            faces.append(self.bm.faces.new(v_rings[-1]))
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        all_verts = [v for r in v_rings for v in r]
        self._finish_part(all_verts, mi, bevel, seg)

    def chamfer_fbox(self, frame, uc, hu_b, hu_t, y0, y1, t0, t1_b, t1_t, ch=0.10, mi=0, bevel=0.02):
        """Tapered wall-mounted pier/capital/plinth with 45-deg chamfered front corners."""
        def _ring(hu, t1, y):
            c = min(ch, hu * 0.45, max(0.02, (t1 - t0) * 0.42))
            return [
                frame(uc - hu, y, t0),
                frame(uc + hu, y, t0),
                frame(uc + hu, y, t1 - c),
                frame(uc + hu - c, y, t1),
                frame(uc - hu + c, y, t1),
                frame(uc - hu, y, t1 - c),
            ]
        self.loft([_ring(hu_b, t1_b, y0), _ring(hu_t, t1_t, y1)], mi=mi, bevel=bevel, seg=1, cap=True)

    def sweep_beam(self, pts, w, h, normal_hint=(0, 0, 1), mi=0, bevel=0.015, chamfer=0.0):
        """Sweep a rectangular or chamfered beam along a 3D list of three.js points.

        normal_hint should be perpendicular to the curve's plane (e.g. (0,0,1) for XY arches,
        (1,0,0) for YZ wall curves) so the cross-section never twists even at vertical tangents.
        """
        if len(pts) < 2:
            return
        n_v = Vector(normal_hint).normalized()
        pvs = [Vector(p) for p in pts]
        rings = []
        for idx, pt in enumerate(pvs):
            if idx == 0:
                tang = (pvs[1] - pvs[0]).normalized()
            elif idx == len(pvs) - 1:
                tang = (pvs[-1] - pvs[-2]).normalized()
            else:
                tang = (pvs[idx + 1] - pvs[idx - 1]).normalized()
            # Project plane normal orthogonal to tangent -> twist-free constant side vector
            side = n_v - tang * n_v.dot(tang)
            if side.length < 1e-4:
                alt = Vector((0, 1, 0)) if abs(tang.y) < 0.9 else Vector((1, 0, 0))
                side = tang.cross(alt)
            side.normalize()
            up = side.cross(tang).normalized()
            hw, hh = w * 0.5, h * 0.5
            if chamfer > 1e-4:
                c = min(chamfer, hw * 0.45, hh * 0.45)
                prof = [
                    (-hw + c, -hh), (hw - c, -hh), (hw, -hh + c), (hw, hh - c),
                    (hw - c, hh), (-hw + c, hh), (-hw, hh - c), (-hw, -hh + c),
                ]
            else:
                prof = [(-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh)]
            ring = []
            for sx, sy in prof:
                q = pt + side * sx + up * sy
                ring.append((q.x, q.y, q.z))
            rings.append(ring)
        self.loft(rings, mi=mi, bevel=bevel, seg=1, cap=True)

    def cyl(self, c, r, h, mi=0, sides=12, bevel=0.03, r_top=None):
        """Upright cylinder/frustum, base centre c (three.js)."""
        rt = r if r_top is None else r_top
        res = bmesh.ops.create_cone(
            self.bm, cap_ends=True, cap_tris=False, segments=sides, radius1=r, radius2=rt, depth=h
        )
        verts = res["verts"]
        for v in verts:
            v.co = v.co + P(c[0], c[1], c[2]) + Vector((0, 0, h / 2.0))
        self._finish_part(verts, mi, bevel, 1)

    def ring(self, cx, cz, y0, y1, r0, r1, n, mi, gap=0.03, bevel=0.0, a_off=0.0):
        """Flat annulus of n segments on the floor plane (centre cx, cz)."""
        for i in range(n):
            a0 = a_off + i * math.tau / n + gap / max(r0, 0.2) * 0.5
            a1 = a_off + (i + 1) * math.tau / n - gap / max(r0, 0.2) * 0.5
            self.hexa(
                lambda sx, sy, sz, a0=a0, a1=a1: (
                    cx + (r0 if sz < 0 else r1) * math.cos(a0 if sx < 0 else a1),
                    y0 if sy < 0 else y1,
                    cz + (r0 if sz < 0 else r1) * math.sin(a0 if sx < 0 else a1),
                ),
                mi,
                bevel,
            )

    def arch_ring(self, center, u, v, w, r_in, r_out, a0, a1, d0, d1, n, mi, gap=0.025, bevel=0.025,
                  key=None, alt_out=0.0):
        """Voussoir ring: point = center + u*r*cos(a) + v*r*sin(a) + w*t (all three.js vectors)."""
        C, U, V, W = map(Vector, (center, u, v, w))
        step = (a1 - a0) / n
        for i in range(n):
            lo = a0 + i * step + (gap / max(r_in, 0.1)) * 0.5
            hi = a0 + (i + 1) * step - (gap / max(r_in, 0.1)) * 0.5
            mid = n // 2
            is_key = key is not None and n % 2 == 1 and i == mid
            mi_i = key if is_key else mi
            ro = r_out + (0.14 if is_key else (alt_out if i % 2 == 0 else 0.0))

            def corner(sx, sy, sz, lo=lo, hi=hi, ro=ro):
                a = lo if sx < 0 else hi
                rr = r_in if sy < 0 else ro
                t = d0 if sz < 0 else d1
                p = C + U * (rr * math.cos(a)) + V * (rr * math.sin(a)) + W * t
                return (p.x, p.y, p.z)

            self.hexa(corner, mi_i, bevel)

    def moss_cluster(self, three_pos, scale=1.0, drape="flat", mi_a=1, mi_b=2):
        """Stylized organic multi-lobe moss / ivy cluster."""
        if drape == "cascade":
            lobes = [
                (0.0, 0.0, 0.0, 0.22, 0.11, 0.09, mi_a),
                (-0.18, -0.06, 0.02, 0.16, 0.13, 0.07, mi_b),
                (0.16, -0.10, 0.02, 0.15, 0.16, 0.07, mi_a),
                (0.05, -0.24, 0.03, 0.11, 0.15, 0.06, mi_b),
                (-0.08, -0.34, 0.03, 0.08, 0.12, 0.05, mi_a),
            ]
        else:
            lobes = [
                (0.0, 0.0, 0.0, 0.24, 0.07, 0.15, mi_a),
                (0.18, 0.01, -0.05, 0.15, 0.06, 0.11, mi_b),
                (-0.15, 0.005, 0.06, 0.13, 0.05, 0.10, mi_a),
            ]
        for dx, dy, dz, sx_, sy_, sz_, mi_ in lobes:
            r = bmesh.ops.create_icosphere(self.bm, subdivisions=1, radius=1.0)
            for v in r["verts"]:
                p_three = (
                    three_pos[0] + (dx + v.co.x * sx_) * scale,
                    three_pos[1] + (dy + v.co.z * sy_) * scale,
                    three_pos[2] + (dz + v.co.y * sz_) * scale,
                )
                v.co = P(*p_three)
                for fc in v.link_faces:
                    fc.material_index = mi_

    def build(self, coll, smooth_angle=40, uv=True, vcol_mode="arch"):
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
        if vcol_mode:
            paint_vertex_colors(ob, mode=vcol_mode)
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
        minu = min(u.x for u in us)
        minv = min(u.y for u in us)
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


# --- local frames: (u along wall, y up, t out of wall towards room) -------------------------
def side_frame(s, zc):
    return lambda u, y, t: (s * (5.0 - t), y, zc + u)


def zwall_frame(zf, facing, xc=0.0):
    """Wall face at z = zf whose room side is towards facing (+1 = +z)."""
    return lambda u, y, t: (xc + u * facing, y, zf + facing * t)


# --- pointed (two-centred) gothic arches ----------------------------------------------------
def pointed(half, rise, c_frac=0.5):
    """Left arc of a pointed arch springing at (-half, 0) and meeting its twin at (0, rise)."""
    c = half * c_frac
    yc = (rise * rise - half * half - 2.0 * half * c) / (2.0 * rise)
    R = math.hypot(half + c, yc)
    a_s = math.atan2(-yc, -half - c)
    if a_s < 0:
        a_s += math.tau
    return c, yc, R, a_s, math.atan2(rise - yc, -c)


def pointed_profile(half, spring, rise, bottom, n=8, c_frac=0.5):
    c, yc, R, a_s, a_c = pointed(half, rise, c_frac)
    left = [
        (c + R * math.cos(a_s + (a_c - a_s) * i / n), spring + yc + R * math.sin(a_s + (a_c - a_s) * i / n))
        for i in range(n + 1)
    ]
    right = [(-x, y) for x, y in reversed(left[:-1])]
    return [(-half, bottom)] + left + right + [(half, bottom)]


def pointed_ring(b, frame, half, spring, rise, band, t0, t1, n, mi, key_mi, bevel=0.025, c_frac=0.5,
                 kw=0.2, rune=None, alt_band=0.0, pendant=0.0):
    """Voussoirs along both arcs of a pointed opening, with optional alternating sizes & pendant keystone."""
    c, yc, R, a_s, a_c = pointed(half, rise, c_frac)
    a_k = math.acos(max(-1.0, min(1.0, (-kw - c) / R)))
    g = 0.022 / R
    for s in (-1, 1):
        for i in range(n):
            lo = a_s + (a_k - a_s) * i / n - g
            hi = a_s + (a_k - a_s) * (i + 1) / n + g
            b_i = band + (alt_band if i % 2 == 0 else 0.0)

            def corner(sx, sy, sz, lo=lo, hi=hi, s=s, b_i=b_i):
                a = lo if sx < 0 else hi
                r = R if sy < 0 else R + b_i
                x = c + r * math.cos(a)
                return frame(x if s < 0 else -x, spring + yc + r * math.sin(a), t0 if sz < 0 else t1)

            b.hexa(corner, mi, bevel)
    crown = spring + rise
    b.hexa(
        lambda sx, sy, sz: frame(
            sx * (kw * 0.9 if sy < 0 else kw * 1.55),
            (crown - 0.12 - pendant) if sy < 0 else (crown + band + 0.16),
            t0 - 0.03 if sz < 0 else t1 + 0.06,
        ),
        key_mi,
        bevel,
    )
    if rune is not None:
        ym = crown + band * 0.52
        b.hexa(
            lambda sx, sy, sz: frame(
                (sy - sz) * 0.5 * 0.13,
                ym + (sy + sz) * 0.5 * 0.13,
                t1 + 0.062 + (0.0 if sx < 0 else 0.025),
            ),
            rune,
            0.0,
        )


def pointed_hood(b, frame, half, spring, rise, band, t0, t1, n, mi, c_frac=0.5, finial=True, fin_mi=None,
                 normal_hint=(1, 0, 0)):
    """Thin sculpted gothic hood-molding / label crowning a pointed arch, plus finial apex."""
    c, yc, R, a_s, a_c = pointed(half, rise, c_frac)
    ro = R + band
    for s in (-1, 1):
        pts = []
        for i in range(n + 1):
            a = a_s + (a_c - a_s) * i / n
            x = c + ro * math.cos(a)
            y = spring + yc + ro * math.sin(a)
            pts.append(frame(x if s < 0 else -x, y, (t0 + t1) * 0.5))
        b.sweep_beam(pts, w=abs(t1 - t0), h=0.09, normal_hint=normal_hint, mi=mi, bevel=0.0)
    if finial:
        crown = spring + rise + band
        fmi = mi if fin_mi is None else fin_mi
        b.hexa(
            lambda sx, sy, sz: frame(
                sx * (0.14 if sy < 0 else 0.03),
                crown - 0.04 if sy < 0 else crown + 0.36,
                t0 if sz < 0 else t1 + 0.02,
            ),
            fmi,
            0.0,
        )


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


# --- architectural layout -------------------------------------------------------------------
PILLAR_Z = [11.55, 8.25, 3.25, 0.6, -6.6, -12.5, -16.55, -21.55]
ARCH_Z = [8.25, 3.25, 0.6, -6.6, -16.55]
NICHE_Z = [2.0, 4.5, 7.0, 9.5]                                  # one gothic reliquary behind each pedestal
WINDOWS = [
    (2.0, 3.95, 1), (4.5, 3.95, 1), (7.0, 3.95, 1), (9.5, 3.95, 1),
    (-2.0, 3.95, 1), (-9.65, 4.55, 1), (-19.0, 4.55, 2),        # (z, sill, glass_mat_idx: 1=warm gold, 2=mystic blue)
]
BANNER_Z = [8.25, 3.25, -6.6, -12.5]
SANCT = dict(minX=-2.1, maxX=2.1, minZ=3.4, maxZ=7.6)           # cauldron sanctum square
CAPITAL_Y = 5.95
PIER_IN = 4.58                                                   # pier inner face (leaves room around pedestals)


def base_y(z):
    return LEDGE_Y if z < LEDGE_MAXZ else 0.0


# ============================================================================================
# 1. FLOOR (Dungeon_Floor) - varied slate flagstones, border bands, zero overlap, exact y=0/1.7
# ============================================================================================
def floor_rows(b, x0, x1, z0, z1, top):
    """Staggered slate courses between z0 > z1 (walking towards -Z), never rising above top."""
    z = z0
    depths = [1.38, 1.58, 1.26, 1.46]
    row = 0
    while z > z1 + 1e-3:
        d = min(depths[row % len(depths)], z - z1)
        if z - d - z1 < 0.40:
            d = z - z1
        x = x0
        stagger = (row % 2) * 0.55
        first = True
        while x < x1 - 1e-3:
            if first and stagger > 0.1 and (x1 - x) > 1.5:
                w = min(1.05 + stagger * 0.4, x1 - x)
                first = False
            else:
                w = min(random.choice([1.42, 1.68, 1.95, 1.54]), x1 - x)
                first = False
            if x1 - (x + w) < 0.48:
                w = x1 - x
            tilt = random.uniform(-0.011, 0.0)
            mi = random.choice([0, 0, 1, 2, 0, 3])
            # Hand-chamfered top flagstone (crisp sunlit bevel lip, 1/3 the glTF verts of bmesh bevel)
            c = 0.026
            xa, xb = x + 0.022, x + w - 0.022
            za, zb = z - d + 0.022, z - 0.022
            y_bot, y_mid, y_top = top - 0.14, top + tilt - c, top + tilt
            b.loft(
                [
                    [(xa, y_bot, za), (xb, y_bot, za), (xb, y_bot, zb), (xa, y_bot, zb)],
                    [(xa, y_mid, za), (xb, y_mid, za), (xb, y_mid, zb), (xa, y_mid, zb)],
                    [(xa + c, y_top, za + c), (xb - c, y_top, za + c), (xb - c, y_top, zb - c), (xa + c, y_top, zb - c)],
                ],
                mi=mi,
                bevel=0.0,
                cap=True,
            )
            x += w
        z -= d
        row += 1


floor = Builder("Dungeon_Floor", [M["floorA"], M["floorB"], M["floorC"], M["floorWarm"], M["grout"]])
floor_rows(floor, -5.0, 5.0, 12.0, SANCT["maxZ"], 0.0)                           # spawn end
floor_rows(floor, -5.0, SANCT["minX"], SANCT["maxZ"], SANCT["minZ"], 0.0)        # west of sanctum
floor_rows(floor, SANCT["maxX"], 5.0, SANCT["maxZ"], SANCT["minZ"], 0.0)         # east of sanctum
floor_rows(floor, -5.0, 5.0, SANCT["minZ"], 0.30, 0.0)                           # sanctum -> compact acid pit rim
floor_rows(floor, -5.0, 5.0, -4.30, -9.0, 0.0)                                   # landing before ledge
floor_rows(floor, -5.0, 5.0, LEDGE_MAXZ - 0.42, TUN["maxZ"], LEDGE_Y)            # ledge deck before tunnel
floor_rows(floor, -0.80, 0.80, TUN["maxZ"], TUN["minZ"], LEDGE_Y)                # widened tunnel floor
floor_rows(floor, -5.0, 5.0, TUN["minZ"], LEDGE_MINZ, LEDGE_Y)                   # exit deck
for (a, b_, c, d, y) in (
    (-5.0, 5.0, 0.30, 12.0, 0.0),
    (-5.0, 5.0, -9.0, -4.30, 0.0),
    (-5.0, 5.0, TUN["maxZ"], LEDGE_MAXZ - 0.42, LEDGE_Y),
    (-5.0, 5.0, LEDGE_MINZ, TUN["minZ"], LEDGE_Y),
    (-0.80, 0.80, TUN["minZ"], TUN["maxZ"], LEDGE_Y),
):
    floor.box((a, y - 0.17, c), (b_, y - 0.125, d), mi=4, bevel=0.0)             # dark mortar bed
floor.build(COL_ARCH, smooth_angle=38, vcol_mode="floor")


# ============================================================================================
# 2. WALLS (Dungeon_Walls) - sandstone shell with deep gothic alcoves, splayed windows & vault
# ============================================================================================
WALL_MATS = [M["plaster"], M["nicheBack"], M["portalRecess"], M["reveal"]]
NICHE = dict(half=0.58, bottom=0.34, spring=1.98, rise=0.84, depth=0.62)
WIN = dict(half=0.48, rise=0.82, h=1.55, splay=1.34, depth=0.74)
PORTAL_ARCH = dict(half=2.65, spring=LEDGE_Y + 3.35, rise=2.85, depth=0.54)

wall_parts = []
for name, mn, mx in (
    ("west", (-6.0, -1.6, -22.0), (-5.0, WALL_H, 12.0)),
    ("east", (5.0, -1.6, -22.0), (6.0, WALL_H, 12.0)),
    ("back", (-6.0, -1.6, 12.0), (6.0, WALL_H, 13.0)),
    ("front", (-6.0, -1.6, -23.0), (6.0, WALL_H, -22.0)),
):
    wb = Builder("Wall_" + name, WALL_MATS)
    wb.box(mn, mx, bevel=0.04)
    ob = wb.build(COL_ARCH, vcol_mode=None)
    wall_parts.append(ob)
    if name in ("west", "east"):
        s = -1 if name == "west" else 1
        cbm = bmesh.new()
        for z in NICHE_Z:
            pr = pointed_profile(NICHE["half"], NICHE["spring"], NICHE["rise"], NICHE["bottom"], n=8)
            prism(cbm, side_frame(s, z), pr, 0.12, pr, -NICHE["depth"])
        apply_cut(ob, cbm, M["nicheBack"])

        cbm = bmesh.new()
        for z, sill, _gm in WINDOWS:
            outer = pointed_profile(WIN["half"], sill + WIN["h"], WIN["rise"], sill + 0.12, n=7)
            inner = pointed_profile(
                WIN["half"] * WIN["splay"], sill + WIN["h"] + 0.06, WIN["rise"] * 1.22, sill - 0.08, n=7
            )
            prism(cbm, side_frame(s, z), inner, 0.12, outer, -WIN["depth"])
        apply_cut(ob, cbm, M["reveal"])
    if name == "front":
        cbm = bmesh.new()
        pr = pointed_profile(PORTAL_ARCH["half"], PORTAL_ARCH["spring"], PORTAL_ARCH["rise"], LEDGE_Y + 0.05, n=10)
        prism(cbm, zwall_frame(-22.0, 1), pr, 0.12, pr, -PORTAL_ARCH["depth"])
        apply_cut(ob, cbm, M["portalRecess"])

bpy.ops.object.select_all(action="DESELECT")
for ob in wall_parts:
    ob.select_set(True)
bpy.context.view_layer.objects.active = wall_parts[0]
bpy.ops.object.join()
walls_ob = bpy.context.view_layer.objects.active
walls_ob.name = walls_ob.data.name = "Dungeon_Walls"
uv_project(walls_ob)
paint_vertex_colors(walls_ob, mode="walls")


# ============================================================================================
# 3. GOTHIC WINDOWS & GRAND ROSE WINDOW (Dungeon_Windows)
# ============================================================================================
win = Builder("Dungeon_Windows", [M["frame"], M["glass"], M["glassBlue"], M["lead"], M["pillarDark"], M["brass"]])
for s in (-1, 1):
    for z, sill, gm in WINDOWS:
        f = side_frame(s, z)
        sp = sill + WIN["h"]
        pane = pointed_profile(WIN["half"] + 0.02, sp, WIN["rise"], sill + 0.10, n=4)
        pbm = win.bm
        va = [pbm.verts.new(P(*f(u, y, -WIN["depth"] + 0.04))) for u, y in pane]
        vb = [pbm.verts.new(P(*f(u, y, -WIN["depth"] + 0.02))) for u, y in pane]
        faces = [pbm.faces.new(va), pbm.faces.new(list(reversed(vb)))]
        for i in range(len(va)):
            j = (i + 1) % len(va)
            faces.append(pbm.faces.new((va[i], va[j], vb[j], vb[i])))
        bmesh.ops.recalc_face_normals(pbm, faces=faces)
        for fc in faces:
            fc.material_index = gm

        # Gothic stone & lead tracery: central stone mullion, lancet twin arches, top diamond oculus
        t0, t1 = -WIN["depth"] + 0.04, -WIN["depth"] + 0.11
        win.fbox(f, -0.042, 0.042, sill + 0.10, sp + 0.06, t0, t1, mi=0, bevel=0.0)
        for yy in (sill + 0.65, sp - 0.12):
            win.fbox(f, -WIN["half"], WIN["half"], yy - 0.024, yy + 0.024, t0, t0 + 0.04, mi=3, bevel=0.0)
        # Twin lancet mini-arches branching off the central mullion
        for side in (-1, 1):
            pts = []
            for k in range(3):
                a = math.pi * k / 2.0
                uu = side * (WIN["half"] * 0.50 + WIN["half"] * 0.46 * math.cos(a))
                yy = sp - 0.04 + 0.34 * math.sin(a)
                pts.append(f(uu, yy, (t0 + t1) * 0.5))
            win.sweep_beam(pts, w=0.06, h=0.055, normal_hint=(1, 0, 0), mi=0, bevel=0.0)
        # Sculpted diamond oculus boss in the gothic tympanum
        oy = sp + WIN["rise"] * 0.50
        win.hexa(
            lambda sx, sy, sz, f=f, oy=oy, t0=t0, t1=t1: f(
                (sy - sz) * 0.5 * 0.15, oy + (sy + sz) * 0.5 * 0.15, t0 if sx < 0 else t1
            ),
            0,
            0.0,
        )

        # Splayed outer stone surround: molded sill + 2 corbel brackets + alternating quoins + hood mold
        hi_ = WIN["half"] * WIN["splay"]
        win.fbox(f, -hi_ - 0.22, hi_ + 0.22, sill - 0.22, sill - 0.07, -0.06, 0.15, mi=4, bevel=0.0)
        for cu in (-hi_ - 0.04, hi_ + 0.04):
            win.fbox(f, cu - 0.08, cu + 0.08, sill - 0.38, sill - 0.22, -0.06, 0.11, mi=0, bevel=0.0)
        for k, (y0, y1) in enumerate((
            (sill - 0.07, sill + 0.50),
            (sill + 0.50, sill + 1.02),
            (sill + 1.02, sp + 0.06),
        )):
            wdt = 0.20 if k % 2 == 0 else 0.13
            for side in (-1, 1):
                u0, u1 = sorted((side * hi_, side * (hi_ + wdt)))
                win.fbox(f, u0, u1, y0 + 0.014, y1 - 0.014, -0.06, 0.09, mi=0 if k % 2 == 0 else 4, bevel=0.0)
        pointed_ring(
            win, f, hi_, sp + 0.06, WIN["rise"] * 1.22, 0.17, -0.06, 0.09, 2, 0, 4,
            bevel=0.0, kw=0.13, alt_band=0.03,
        )
        pointed_hood(win, f, hi_, sp + 0.06, WIN["rise"] * 1.22, 0.22, 0.05, 0.15, 2, 4, finial=True, fin_mi=0, normal_hint=(1, 0, 0))

# Grand Alchemical Rose Window over the lab entrance (back wall, z = 12.0, cleanly above door arch)
rzc, ry, rr = 12.0, 7.62, 0.86
win.arch_ring((0, ry, rzc), (1, 0, 0), (0, 1, 0), (0, 0, 1), 0.0, rr, 0, math.tau, -0.05, -0.02, 12, 2, gap=0, bevel=0)
win.arch_ring((0, ry, rzc), (1, 0, 0), (0, 1, 0), (0, 0, 1), rr, rr + 0.24, 0, math.tau, -0.20, 0.05, 12, 0, bevel=0.0, alt_out=0.04)
win.arch_ring((0, ry, rzc), (1, 0, 0), (0, 1, 0), (0, 0, 1), rr * 0.40, rr * 0.48, 0, math.tau, -0.14, -0.01, 8, 5, gap=0, bevel=0.0)
for k in range(6):
    a = k * math.pi / 3.0
    p0 = (rr * 0.44 * math.cos(a), ry + rr * 0.44 * math.sin(a), rzc - 0.08)
    p1 = (rr * math.cos(a), ry + rr * math.sin(a), rzc - 0.08)
    win.sweep_beam([p0, p1], w=0.07, h=0.06, normal_hint=(0, 0, 1), mi=0, bevel=0.0)
win.build(COL_ARCH, smooth_angle=40, vcol_mode="arch")


# ============================================================================================
# 4. GOTHIC RELIQUARY ALCOVES (Dungeon_Alcoves) - ribbed backs, hex sigils & pedestal circles
# ============================================================================================
alc = Builder(
    "Dungeon_Alcoves",
    [M["pillar"], M["pillarDark"], M["archKey"], M["pedestalGold"], M["nicheRib"], M["brass"], M["sanctDark"]],
)
for s in (-1, 1):
    for z in NICHE_Z:
        f = side_frame(s, z)
        h = NICHE["half"]
        nb = -NICHE["depth"]

        # Ribbed blue-night interior back (3 slender ribs)
        for ru in (-0.30, 0.0, 0.30):
            top_y = NICHE["spring"] + (NICHE["rise"] - 0.08 if ru == 0.0 else NICHE["rise"] * 0.48)
            alc.fbox(f, ru - 0.030, ru + 0.030, NICHE["bottom"] + 0.02, top_y, nb, nb + 0.065, mi=4, bevel=0.0)
        # Clean hexagonal brass sigil ONLY on the 8 useful ingredient alcoves (no distracting glowing dot)
        hy = 1.42
        for k in range(6):
            a0 = k * math.tau / 6.0
            a1 = (k + 1) * math.tau / 6.0
            p0 = f(0.30 * math.cos(a0), hy + 0.30 * math.sin(a0), nb + 0.08)
            p1 = f(0.30 * math.cos(a1), hy + 0.30 * math.sin(a1), nb + 0.08)
            alc.sweep_beam([p0, p1], w=0.028, h=0.032, normal_hint=(1, 0, 0), mi=5, bevel=0.0)

        # Molded shelf sill + 2 carved stone corbel brackets under the alcove
        alc.fbox(f, -h - 0.22, h + 0.22, NICHE["bottom"] - 0.14, NICHE["bottom"] + 0.03, -0.06, 0.18, mi=1, bevel=0.0)
        for cu in (-h - 0.04, h + 0.04):
            alc.chamfer_fbox(f, cu, 0.07, 0.11, 0.0, NICHE["bottom"] - 0.14, -0.06, 0.08, 0.15, ch=0.03, mi=1, bevel=0.0)

        # Streamlined engaged flanking colonnettes framing the niche
        for side in (-1, 1):
            cu = side * (h + 0.11)
            alc.chamfer_fbox(f, cu, 0.10, 0.09, NICHE["bottom"] + 0.03, NICHE["spring"] + 0.02, -0.06, 0.14, 0.13, ch=0.035, mi=0, bevel=0.0)

        # Pointed archivolt + sculpted golden keystone (no noisy glowing diamond!) + gothic hood
        pointed_ring(
            alc, f, h, NICHE["spring"], NICHE["rise"], 0.17, -0.06, 0.12, 2, 0, 2,
            bevel=0.0, kw=0.12, alt_band=0.025,
        )
        pointed_hood(alc, f, h, NICHE["spring"], NICHE["rise"], 0.22, 0.06, 0.17, 2, 1, finial=True, fin_mi=2, normal_hint=(1, 0, 0))

        # High-contrast dark slate base plinth + crisp engraved gold floor circle (stepped, 0 z-fighting, lean tris!)
        px = s * 4.1
        alc.cyl((px, -0.02, z), 0.64, 0.032, mi=6, sides=12, bevel=0.0, r_top=0.62)              # engraved dark outer groove (y=0.012)
        alc.cyl((px, -0.02, z), 0.59, 0.040, mi=3, sides=12, bevel=0.0, r_top=0.58)              # luminous engraved gold circle (y=0.020)
        alc.cyl((px, -0.02, z), 0.52, 0.056, mi=6, sides=12, bevel=0.0, r_top=0.46)              # dark stepped pedestal base (y=0.036)

alc.build(COL_ARCH, smooth_angle=40, vcol_mode="alcove")


# ============================================================================================
# 5. WALL ARCHITECTURE & SCULPTED RELIEF (Dungeon_WallStones) - no flat empty beige planes!
# ============================================================================================
ws = Builder(
    "Dungeon_WallStones",
    [M["wallstone"], M["wallstone2"], M["wallstoneDark"], M["pillar"], M["pillarDark"]],
)


def wainscot_x(side, z0, z1, base, holes=()):
    """Continuous chamfered skirting + two heavy irregular bossaged courses, clear of piers/niches."""
    f = side_frame(side, 0.0)
    # Collect forbidden intervals around piers and alcoves so stones never clip or z-fight
    blocked = [(pz - 0.56, pz + 0.56) for pz in PILLAR_Z]
    for hz in holes:
        blocked.append((hz - 0.80, hz + 0.80))
    blocked.sort()

    # Carve [z1, z0] into clean open wall bays
    spans = [(z1, z0)]
    for ba, bb in blocked:
        nxt = []
        for sa, sb in spans:
            if bb <= sa or ba >= sb:
                nxt.append((sa, sb))
            else:
                if sa < ba - 0.15:
                    nxt.append((sa, ba))
                if sb > bb + 0.15:
                    nxt.append((bb, sb))
        spans = nxt

    for sa, sb in spans:
        # Molded skirting cap & base strip tying the bay together
        ws.fbox(f, sa + 0.02, sb - 0.02, base, base + 0.14, -0.06, 0.12, mi=2, bevel=0.0)
        ws.fbox(f, sa + 0.02, sb - 0.02, base + 0.86, base + 0.96, -0.06, 0.13, mi=4, bevel=0.0)
        for k, (y0, y1) in enumerate(((base + 0.14, base + 0.52), (base + 0.52, base + 0.86))):
            z = sb
            while z > sa + 0.05:
                w = min(random.choice([0.95, 1.20, 1.45, 0.85]), z - sa)
                if z - w - sa < 0.32:
                    w = z - sa
                za, zb = z - w, z
                depth = random.uniform(0.065, 0.105)
                ws.fbox(
                    f, za + 0.018, zb - 0.018, y0 + 0.016, y1 - 0.016,
                    -0.06, depth, mi=random.choice([0, 0, 1, 2]), bevel=0.0,
                )
                z -= w


def wainscot_z(zf, facing, x0, x1, base):
    f = zwall_frame(zf, facing)
    ws.fbox(f, x0 + 0.02, x1 - 0.02, base, base + 0.14, -0.06, 0.12, mi=2, bevel=0.0)
    ws.fbox(f, x0 + 0.02, x1 - 0.02, base + 0.86, base + 0.96, -0.06, 0.13, mi=4, bevel=0.0)
    x = x0
    while x < x1 - 0.05:
        w = min(random.choice([0.95, 1.25]), x1 - x)
        if x1 - (x + w) < 0.32:
            w = x1 - x
        depth = random.uniform(0.065, 0.10)
        ws.fbox(f, x + 0.018, x + w - 0.018, base + 0.16, base + 0.84, -0.06, depth, mi=random.choice([0, 1, 2]), bevel=0.0)
        x += w


for side in (-1, 1):
    wainscot_x(side, 12.0, 0.30, 0.0, NICHE_Z)
    wainscot_x(side, -4.30, -9.0, 0.0)
    wainscot_x(side, -9.0, -22.0, LEDGE_Y)

    # Multi-stepped horizontal string course right beneath window corbels (y = 3.36..3.56, clear of piers)
    f0 = side_frame(side, 0.0)
    for zb, za in ((8.8, 11.0), (3.8, 7.7), (1.15, 2.7), (-6.05, 0.05), (-11.95, -7.15), (-21.0, -17.1)):
        ws.fbox(f0, zb, za, 3.36, 3.49, -0.06, 0.10, mi=4, bevel=0.0)
        ws.fbox(f0, zb, za, 3.49, 3.56, -0.06, 0.14, mi=3, bevel=0.0)

    # Upper double string-course + crowning cornice with sculpted modillion dentils!
    for y0, y1, d, mi_ in (
        (7.24, 7.40, 0.12, 4),
        (7.40, 7.52, 0.18, 3),
        (8.46, 8.64, 0.18, 4),
        (8.64, 9.00, 0.28, 3),
    ):
        x0_, x1_ = (5.0 - d, 5.04) if side > 0 else (-5.04, -5.0 + d)
        ws.box((x0_, y0, -22.0), (x1_, y1, 12.0), mi=mi_, bevel=0.0)
    # Modillion brackets beneath the top cornice along the whole nave
    zm = -21.2
    while zm < 11.3:
        if all(abs(zm - pz) > 0.45 for pz in PILLAR_Z):
            ws.fbox(f0, zm - 0.10, zm + 0.10, 8.28, 8.48, -0.05, 0.22, mi=4, bevel=0.0)
        zm += 1.25

    # Blind gothic wall arcades tucked cleanly UNDER the y=3.36 string course (peak <= 3.22!)
    for bz, by0, by1 in ((-2.0, 0.48, 2.62), (-5.25, 0.96, 2.62), (-10.8, LEDGE_Y + 0.96, 3.85)):
        fb = side_frame(side, bz)
        ws.fbox(fb, -0.78, -0.62, by0, by1 - 0.42, -0.06, 0.08, mi=4, bevel=0.0)
        ws.fbox(fb, 0.62, 0.78, by0, by1 - 0.42, -0.06, 0.08, mi=4, bevel=0.0)
        pointed_ring(ws, fb, 0.62, by1 - 0.42, 0.56, 0.14, -0.06, 0.08, 2, 4, 3, bevel=0.0, kw=0.10)

    # Subtle scattered dressed relief stones on upper/mid wall expanses (breaks flat plaster!)
    relief_spots = [
        (10.6, 5.4, 0.55, 0.30), (5.8, 6.4, 0.62, 0.28),
        (0.0, 6.5, 0.58, 0.28), (-5.5, 4.9, 0.60, 0.28),
        (-8.1, 6.1, 0.56, 0.26), (-11.2, 5.5, 0.54, 0.28), (-20.4, 6.2, 0.56, 0.28),
    ]
    for rz, ry_, rw, rh in relief_spots:
        ws.fbox(
            f0, rz - rw * 0.5, rz + rw * 0.5, ry_ - rh * 0.5, ry_ + rh * 0.5,
            -0.06, random.uniform(0.035, 0.06), mi=random.choice([0, 1, 2]), bevel=0.0,
        )

# Transverse upper cornices on back, front (split clear of portal arch!) and top of tunnel walls
ws.box((-5.0, 7.28, 12.0 - 0.16), (5.0, 7.46, 12.04), mi=4, bevel=0.0)
ws.box((-5.0, 8.50, 12.0 - 0.26), (5.0, 8.98, 12.04), mi=3, bevel=0.0)
for sx_ in (-1, 1):
    x_a, x_b = sorted((sx_ * 3.05, sx_ * 5.0))
    ws.box((x_a, 7.28, -22.04), (x_b, 7.46, -22.0 + 0.16), mi=4, bevel=0.0)
ws.box((-5.0, 8.50, -22.04), (5.0, 8.98, -22.0 + 0.26), mi=3, bevel=0.0)
for zf, facing in ((TUN["maxZ"], 1), (TUN["minZ"], -1)):
    za, zb = sorted((zf, zf + facing * 0.26))
    ws.box((-5.0, 8.50, za), (5.0, 8.98, zb), mi=3, bevel=0.0)

# Alternating corner quoins on the back and front end walls
for zf, facing, y_start in ((12.0, -1, 0.96), (-22.0, 1, LEDGE_Y + 0.96)):
    fz = zwall_frame(zf, facing)
    for side in (-1, 1):
        yq = y_start
        idx = 0
        while yq < 7.1:
            qh = 0.52 if idx % 2 == 0 else 0.42
            qw = 0.68 if idx % 2 == 0 else 0.44
            u0, u1 = sorted((side * 4.96, side * (4.96 - qw)))
            ws.fbox(fz, u0, u1, yq + 0.015, min(7.24, yq + qh - 0.015), -0.06, 0.075, mi=idx % 2, bevel=0.0)
            yq += qh
            idx += 1

wainscot_z(12.0, -1, -4.45, -2.25, 0.0)
wainscot_z(12.0, -1, 2.25, 4.45, 0.0)
wainscot_z(-22.0, 1, -4.45, -3.55, LEDGE_Y)
wainscot_z(-22.0, 1, 3.55, 4.45, LEDGE_Y)
ws.build(COL_ARCH, smooth_angle=38, vcol_mode="wallstone")


# ============================================================================================
# 6. EXPRESSIVE TAPERED GOTHIC PIERS (Dungeon_Pillars) - chamfered, flared, banded & corbelled
# ============================================================================================
pil = Builder("Dungeon_Pillars", [M["pillar"], M["pillarDark"], M["brass"], M["archKey"]])
for z in PILLAR_Z:
    base = base_y(z)
    for s in (-1, 1):
        f = side_frame(s, z)
        # 2-tier flared chamfered plinth (Peak/Spyro expressive sturdy foot)
        pil.chamfer_fbox(f, 0.0, 0.56, 0.49, base, base + 0.28, -0.06, 0.52, 0.47, ch=0.14, mi=1, bevel=0.0)
        pil.chamfer_fbox(f, 0.0, 0.46, 0.41, base + 0.28, base + 0.58, -0.06, 0.45, 0.40, ch=0.12, mi=1, bevel=0.0)

        # Tapered chamfered main shaft with subtle entasis (wider at base, refined toward capital)
        mid_y = (base + 0.58 + CAPITAL_Y - 0.60) * 0.5
        pil.chamfer_fbox(f, 0.0, 0.40, 0.32, base + 0.58, CAPITAL_Y - 0.60, -0.06, 0.39, 0.33, ch=0.10, mi=0, bevel=0.0)
        # Sculpted stone mid-ring collar with brass emblem
        pil.chamfer_fbox(f, 0.0, 0.43, 0.43, mid_y - 0.12, mid_y + 0.12, -0.06, 0.43, 0.43, ch=0.11, mi=1, bevel=0.0)
        pil.fbox(f, -0.10, 0.10, mid_y - 0.06, mid_y + 0.06, 0.40, 0.46, mi=2, bevel=0.0)

        # Engaged flanking side colonnette ribs giving the pier a gothic compound profile
        for cu in (-0.36, 0.36):
            pil.chamfer_fbox(f, cu, 0.09, 0.075, base + 0.50, CAPITAL_Y - 0.56, -0.06, 0.24, 0.21, ch=0.035, mi=1, bevel=0.0)

        # Flared gothic bell capital + astragal + bold overhanging abacus
        pil.chamfer_fbox(f, 0.0, 0.38, 0.52, CAPITAL_Y - 0.60, CAPITAL_Y - 0.18, -0.06, 0.38, 0.53, ch=0.13, mi=0, bevel=0.0)
        pil.chamfer_fbox(f, 0.0, 0.56, 0.58, CAPITAL_Y - 0.18, CAPITAL_Y, -0.06, 0.56, 0.59, ch=0.14, mi=1, bevel=0.0)

        # Upper wall pilaster + sweeping 3-step gothic corbel bracket carrying the oak hammerbeams
        pil.chamfer_fbox(f, 0.0, 0.30, 0.25, CAPITAL_Y, 7.70, -0.06, 0.24, 0.20, ch=0.07, mi=0, bevel=0.0)
        for k, (y0, y1, tb, tt, hu) in enumerate((
            (7.70, 8.04, 0.24, 0.42, 0.26),
            (8.04, 8.40, 0.42, 0.60, 0.29),
            (8.40, 8.76, 0.60, 0.78, 0.32),
        )):
            pil.chamfer_fbox(f, 0.0, hu, hu + 0.02, y0, y1, -0.06, tb, tt, ch=0.07, mi=k % 2, bevel=0.0)
pil.build(COL_ARCH, smooth_angle=42, vcol_mode="arch")


# ============================================================================================
# 7. MONUMENTAL DOUBLE-RIBBED GOTHIC ARCHES (Dungeon_Arches)
# ============================================================================================
arches = Builder("Dungeon_Arches", [M["arch"], M["archInner"], M["archKey"], M["runes"], M["pillarDark"]])
ARCH_HALF, ARCH_RISE = PIER_IN, 2.55

for z in ARCH_Z:
    f = lambda u, y, t, z=z: (u, y, z + t)
    # Inner molded soffit rib (narrower, deeper profile)
    pointed_ring(
        arches, f, ARCH_HALF, CAPITAL_Y, ARCH_RISE, 0.26, -0.18, 0.18, 5, 1, 2,
        bevel=0.0, kw=0.22,
    )
    # Outer grand voussoir arch (glowing keystone diamond ONLY on the 2 primary hero arches!)
    rune_mi = 3 if z in (3.25, -6.6) else None
    pointed_ring(
        arches, f, ARCH_HALF - 0.12, CAPITAL_Y + 0.14, ARCH_RISE + 0.12, 0.48, -0.34, 0.34, 5, 0, 2,
        bevel=0.0, kw=0.28, rune=rune_mi, alt_band=0.09, pendant=0.16,
    )

# Longitudinal wall formeret ribs arching gracefully between bays along the upper nave walls
for s in (-1, 1):
    for za, zb in ((11.55, 8.25), (8.25, 3.25), (3.25, 0.6), (0.6, -6.6), (-6.6, -12.5), (-16.55, -21.55)):
        span = abs(za - zb)
        if span < 2.2:
            continue
        zc = (za + zb) * 0.5
        half = span * 0.5 - 0.25
        rise = min(1.35, half * 0.48)
        fs = side_frame(s, zc)
        pts = []
        for i in range(5):
            a = math.pi * i / 4.0
            uu = -half * math.cos(a)
            yy = CAPITAL_Y + 0.15 + rise * math.sin(a)
            pts.append(fs(uu, yy, 0.12))
        arches.sweep_beam(pts, w=0.20, h=0.22, normal_hint=(1, 0, 0), mi=4, bevel=0.0)

# Grand lab entrance arch on the back wall (z = 12.0, cleanly below the rose window)
arches.arch_ring((0, 4.00, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), 2.08, 2.54, 0, math.pi, 11.58, 12.0, 7, 0, key=2, alt_out=0.05, bevel=0.0)
arches.arch_ring((0, 4.00, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), 1.90, 2.10, 0, math.pi, 11.72, 12.0, 7, 1, bevel=0.0)
for x in (-2.31, 2.31):
    arches.box((x - 0.26, 0.0, 11.58), (x + 0.26, 4.00, 12.0), mi=0, bevel=0.0)
    arches.box((x - 0.32, 3.86, 11.50), (x + 0.32, 4.12, 12.0), mi=4, bevel=0.0)
arches.build(COL_ARCH, smooth_angle=40, vcol_mode="arch")


# ============================================================================================
# 8. SPECTACULAR ARCHED-BRACE HAMMERBEAM OAK ROOF (Dungeon_Beams) - open cathedral ceiling!
# ============================================================================================
beams = Builder("Dungeon_Beams", [M["wood"], M["woodDark"], M["iron"], M["brass"]])
RIDGE_Y = 11.75
COLLAR_Y = 9.72
# Hammerbeam bays sit cleanly over cauldron, acid pit, ledge & exit portal (zero stone-arch overlap)
HAMMER_BAYS = [11.55, 5.75, -2.0, -9.6, -19.0, -21.55]
ALL_TRUSS_Z = sorted(set(PILLAR_Z + HAMMER_BAYS), reverse=True)

for z in ALL_TRUSS_Z:
    has_stone_arch = z in ARCH_Z
    is_hammer = z in HAMMER_BAYS
    # Raised collar tie-beam sitting cleanly above every stone arch keystone (y = 9.56..9.90)
    beams.box((-4.75, COLLAR_Y - 0.16, z - 0.16), (4.75, COLLAR_Y + 0.18, z + 0.16), mi=0, bevel=0.0)

    for side in (-1, 1):
        # Principal pitched rafters from wall plate to high cathedral ridge
        p_eave = (side * 5.25, 9.02, z)
        p_ridge = (0.0, RIDGE_Y, z)
        beams.sweep_beam([p_eave, p_ridge], w=0.22, h=0.30, normal_hint=(0, 0, 1), mi=0, bevel=0.0)

        # Openwork curved queen-struts above the collar beam framing the blue sky!
        q_pts = []
        for k in range(3):
            u = k / 2.0
            qx = side * (0.14 + 2.10 * u)
            qy = COLLAR_Y + 0.12 + 0.98 * math.sin(math.pi * 0.5 * u)
            q_pts.append((qx, qy, z))
        beams.sweep_beam(q_pts, w=0.15, h=0.17, normal_hint=(0, 0, 1), mi=1, bevel=0.0)

        if is_hammer and not has_stone_arch:
            # Hammer-beam bracket & sweeping curved oak arch-brace springing from wall corbel!
            beams.box(
                (min(side * 4.98, side * 3.50), 8.78, z - 0.16),
                (max(side * 4.98, side * 3.50), 9.12, z + 0.16),
                mi=1,
                bevel=0.0,
            )
            brace_pts = []
            for k in range(5):
                u = k / 4.0
                a = math.pi * 0.5 * u
                bx = side * (4.74 - 3.05 * (1.0 - math.cos(a)))
                by = 7.62 + 2.12 * math.sin(a)
                brace_pts.append((bx, by, z))
            beams.sweep_beam(brace_pts, w=0.20, h=0.26, normal_hint=(0, 0, 1), mi=0, bevel=0.0)
            beams.box((side * 4.30 - 0.06, 8.74, z - 0.19), (side * 4.30 + 0.06, 9.16, z + 0.19), mi=2, bevel=0.0)
            if z not in PILLAR_Z:
                f_c = side_frame(side, z)
                beams.chamfer_fbox(f_c, 0.0, 0.22, 0.28, 7.60, 8.78, -0.06, 0.22, 0.54, ch=0.06, mi=1, bevel=0.0)

        # Forged iron straps at collar joints
        beams.box((side * 1.75 - 0.06, COLLAR_Y - 0.20, z - 0.20), (side * 1.75 + 0.06, COLLAR_Y + 0.20, z + 0.20), mi=2, bevel=0.0)

    # Central king-post with brass finial drop (shorter drop on stone-arch bays so it clears the keystone!)
    drop = 0.18 if has_stone_arch else 0.42
    beams.box((-0.16, COLLAR_Y - drop, z - 0.16), (0.16, RIDGE_Y + 0.05, z + 0.16), mi=1, bevel=0.0)
    beams.box((-0.20, COLLAR_Y - 0.20, z - 0.20), (0.20, COLLAR_Y + 0.20, z + 0.20), mi=2, bevel=0.0)
    if is_hammer and not has_stone_arch:
        beams.box((-0.11, COLLAR_Y - drop - 0.16, z - 0.11), (0.11, COLLAR_Y - drop, z + 0.11), mi=3, bevel=0.0)

# Longitudinal ridge beam, mid-purlins & wall plates
beams.box((-0.20, RIDGE_Y - 0.12, -22.2), (0.20, RIDGE_Y + 0.30, 12.2), mi=1, bevel=0.0)
for side in (-1, 1):
    beams.box((side * 2.55 - 0.15, 10.28, -22.2), (side * 2.55 + 0.15, 10.58, 12.2), mi=1, bevel=0.0)
    beams.box((side * 4.92 - 0.14, 9.00, -22.2), (side * 4.92 + 0.14, 9.26, 12.2), mi=1, bevel=0.0)

# Curved longitudinal wind-braces between bays along the purlins
for i in range(len(ALL_TRUSS_Z) - 1):
    za, zb = ALL_TRUSS_Z[i], ALL_TRUSS_Z[i + 1]
    if abs(za - zb) < 2.2:
        continue
    half = min(1.15, abs(za - zb) * 0.38)
    for side in (-1, 1):
        for dir_ in (-1, 1):
            wb_pts = []
            for k in range(3):
                u = k / 2.0
                wz = (za if dir_ > 0 else zb) - dir_ * half * u
                wy = 9.75 + 0.68 * math.sin(math.pi * 0.5 * u)
                wx = side * (3.55 - 0.98 * u)
                wb_pts.append((wx, wy, wz))
            beams.sweep_beam(wb_pts, w=0.11, h=0.13, normal_hint=(0, 1, 0), mi=1, bevel=0.0)

beams.build(COL_ARCH, smooth_angle=42, vcol_mode="beams")


# ============================================================================================
# 9. DRAPED HERALDIC BANNERS (Dungeon_Banners) - soft flutter, forged rods & alchemical crest
# ============================================================================================
ban = Builder("Dungeon_Banners", [M["bannerRed"], M["bannerBlue"], M["bannerGold"], M["rod"], M["iron"]])
for i, z in enumerate(BANNER_Z):
    base = base_y(z)
    for side in (-1, 1):
        f = side_frame(side, z)
        top, bottom, w = base + 3.45, base + 1.15, 0.38
        cloth = 0 if (i + (side > 0)) % 2 == 0 else 1
        t = 0.43

        # Forged iron wall brackets + dark oak rod + gold finials
        for bu in (-0.38, 0.38):
            ban.fbox(f, bu - 0.035, bu + 0.035, top - 0.10, top + 0.02, 0.30, t + 0.06, mi=4, bevel=0.0)
        ban.fbox(f, -0.48, 0.48, top - 0.06, top + 0.01, t, t + 0.07, mi=3, bevel=0.0)
        for u in (-0.51, 0.51):
            ban.chamfer_fbox(f, u, 0.06, 0.03, top - 0.09, top + 0.04, t - 0.01, t + 0.08, t + 0.06, ch=0.02, mi=2, bevel=0.0)

        # Gently undulating cloth body (2 vertical segments with subtle wave + slight taper)
        cloth_rings = []
        segs = 2
        for k in range(segs + 1):
            v = k / segs
            yy = (top - 0.05) * (1.0 - v) + (bottom + 0.34) * v
            wave = 0.024 * math.sin(v * math.pi * 1.2 + i * 0.8)
            ww = w * (1.0 - 0.05 * v)
            tt = t + 0.035 + wave
            cloth_rings.append([
                f(-ww, yy, tt - 0.014), f(ww, yy, tt - 0.014),
                f(ww, yy, tt + 0.014), f(-ww, yy, tt + 0.014),
            ])
        ban.loft(cloth_rings, mi=cloth, bevel=0.0, cap=True)

        # Swallowtail bottom forks
        tb_wave = 0.024 * math.sin(math.pi * 1.2 + i * 0.8)
        tb_t = t + 0.035 + tb_wave
        for tz in (-1, 1):
            def tail(sx, sy, sz, tz=tz, tb_t=tb_t):
                tt = tb_t + (0.014 if sx > 0 else -0.014) + (0.015 if sy < 0 else 0.0)
                if sy > 0:
                    return f(tz * w * 0.95 if sz * tz > 0 else 0.0, bottom + 0.34, tt)
                return f(tz * (w * 0.94 if sz * tz > 0 else w * 0.66), bottom, tt)
            ban.hexa(tail, cloth, 0.0)

        # Clean restrained heraldry: gold top hem + single diamond only on lab banners (no 3-layer noise)
        ban.fbox(f, -w * 0.98, w * 0.98, top - 0.25, top - 0.18, t + 0.052, t + 0.068, mi=2, bevel=0.0)
        if i % 2 == 0:
            ey = base + 2.48
            et = t + 0.055 + 0.024 * math.sin(0.5 * math.pi * 1.2 + i * 0.8)
            ban.hexa(
                lambda sx, sy, sz, et=et, ey=ey: f(
                    (sy - sz) * 0.5 * 0.18, ey + (sy + sz) * 0.5 * 0.18, et + (0.0 if sx < 0 else 0.014)
                ),
                2,
                0.0,
            )
ban.build(COL_ARCH, smooth_angle=45, vcol_mode="arch")


# ============================================================================================
# 10. ACID PIT: BATTERED WALLS, CARVED RIM, GARGOYLE SPOUTS & PARABOLIC STREAMS
# ============================================================================================
x0, x1, zN, zS = PIT["minX"], PIT["maxX"], PIT["minZ"], PIT["maxZ"]

# Battered dark wet masonry + submerged vertical buttress ribs (unbeveled below acid line -> crisp & lean)
pit = Builder("Acid_Pit_Walls", [M["pitWall"], M["pitWallLight"], M["pitFloor"]])
pit.box((x0, -PIT_DEPTH - 0.12, zN - 0.32), (x1, -PIT_DEPTH, zS + 0.32), mi=2, bevel=0.0)
for course, (y0, y1) in enumerate(((-1.40, -1.00), (-1.00, -0.62), (-0.62, -0.30))):
    batter = 0.06 * (2 - course)
    off = 0.38 * (course % 2)
    x = x0 - off
    while x < x1:
        w = random.choice([1.05, 1.35, 1.65])
        a, b_ = max(x, x0), min(x + w, x1)
        if b_ - a > 0.25:
            d = random.uniform(0.0, 0.04) + batter
            mi_ = random.choice([0, 0, 1])
            pit.box((a + 0.022, y0 + 0.018, zS - 0.04 - d), (b_ - 0.022, y1 - 0.018, zS + 0.32), mi=mi_, bevel=0.0)
            pit.box((a + 0.022, y0 + 0.018, zN - 0.32), (b_ - 0.022, y1 - 0.018, zN + 0.04 + d), mi=mi_, bevel=0.0)
        x += w
    for side in (-1, 1):
        z = zN
        while z < zS - 1e-3:
            w = min(random.choice([1.15, 1.45]), zS - z)
            f = side_frame(side, 0.0)
            pit.fbox(f, z + 0.022, z + w - 0.022, y0 + 0.018, y1 - 0.018, -0.42, 0.04 + batter, mi=random.choice([0, 1]), bevel=0.0)
            z += w

# Submerged gothic buttress ribs along north & south pit walls for architectural depth
for bx in (-3.2, -1.1, 1.1, 3.2):
    pit.box((bx - 0.14, -1.40, zS - 0.22), (bx + 0.14, -0.30, zS + 0.08), mi=1, bevel=0.0)
    pit.box((bx - 0.14, -1.40, zN - 0.08), (bx + 0.14, -0.30, zN + 0.22), mi=1, bevel=0.0)
pit.build(COL_PLAY, smooth_angle=50, vcol_mode="pit")

# Compact ~0.35 m coping rim for a super-clean pit leap + lowered 0.34 m corner bollards
rim = Builder("Acid_Pit_Rim", [M["pitRim"], M["moss"], M["mossLight"], M["pitWall"], M["brass"]])
for edge, (zr0, zr1) in enumerate(((zS - 0.05, zS + 0.30), (zN - 0.30, zN + 0.05))):
    x = x0
    while x < x1 - 1e-3:
        w = min(random.choice([1.00, 1.32, 1.60]), x1 - x)
        if x1 - (x + w) < 0.40:
            w = x1 - x
        top = -random.choice([0.0, 0.0, 0.010, 0.020])
        ovh = random.uniform(-0.015, 0.02)
        z_a = zr0 - ovh if edge == 0 else zr0
        z_b = zr1 if edge == 0 else zr1 + ovh
        rim.box((x + 0.024, -0.32, z_a + 0.015), (x + w - 0.024, top, z_b - 0.015), mi=0, bevel=0.05, seg=1)
        x += w

# 4 compact sculpted corner bollards (height 0.34 m, tucked cleanly against the side walls)
for sx_ in (-1, 1):
    for sz_ in (zS + 0.16, zN - 0.16):
        bx = sx_ * 4.78
        rim.cyl((bx, -0.04, sz_), 0.21, 0.26, mi=3, sides=8, bevel=0.0, r_top=0.17)
        rim.cyl((bx, 0.22, sz_), 0.18, 0.08, mi=0, sides=8, bevel=0.0, r_top=0.10)
        rim.cyl((bx, 0.30, sz_), 0.08, 0.04, mi=4, sides=8, bevel=0.0, r_top=0.04)

# Multi-lobe organic moss tufts along damp joints
for (mx_, mz, sc) in ((-3.4, zS + 0.24, 0.90), (2.2, zS + 0.25, 0.78), (-1.4, zN - 0.25, 0.85), (3.3, zN - 0.24, 0.92)):
    rim.moss_cluster((mx_, -0.02, mz), scale=sc, drape="flat", mi_a=1, mi_b=2)
rim.build(COL_PLAY, smooth_angle=55, vcol_mode="ledge")

# 2 Sculpted Alchemical Gargoyle / Dragon Heads pouring parabolic emerald acid into the basin!
spo = Builder(
    "Acid_Pit_Spouts",
    [M["gargoyle"], M["gargoyleDark"], M["pitFloor"], M["brass"], M["acidFoam"], M["pitRim"]],
)
streams = Builder("Acid_Spout_Streams", [M["acid"], M["acidFoam"]])

for s in (-1, 1):
    zc = (zN + zS) * 0.5
    f = side_frame(s, zc)

    # Octagonal carved stone backplate shield mounted on side wall with brass corner rivets
    spo.chamfer_fbox(f, 0.0, 0.58, 0.54, -0.58, 0.46, -0.10, 0.16, 0.14, ch=0.18, mi=1, bevel=0.0)
    for ru in (-0.36, 0.36):
        for ry_ in (-0.36, 0.26):
            spo.fbox(f, ru - 0.045, ru + 0.045, ry_ - 0.045, ry_ + 0.045, 0.12, 0.19, mi=3, bevel=0.0)

    # Sculpted angular dragon/gargoyle cranium & snout lofted out over the pit (t = 0.12 -> 0.78)
    head_rings = [
        # Neck base attached to shield
        [f(-0.34, -0.34, 0.10), f(0.34, -0.34, 0.10), f(0.38, 0.02, 0.10), f(0.24, 0.30, 0.10), f(-0.24, 0.30, 0.10), f(-0.38, 0.02, 0.10)],
        # Heavy cheekbone / brow swell
        [f(-0.30, -0.30, 0.34), f(0.30, -0.30, 0.34), f(0.36, 0.06, 0.36), f(0.22, 0.32, 0.32), f(-0.22, 0.32, 0.32), f(-0.36, 0.06, 0.36)],
        # Upper snout bridge tapering forward
        [f(-0.22, -0.14, 0.62), f(0.22, -0.14, 0.62), f(0.25, 0.02, 0.62), f(0.14, 0.18, 0.58), f(-0.14, 0.18, 0.58), f(-0.25, 0.02, 0.62)],
        # Chiseled muzzle tip
        [f(-0.15, -0.13, 0.78), f(0.15, -0.13, 0.78), f(0.17, -0.02, 0.78), f(0.09, 0.09, 0.74), f(-0.09, 0.09, 0.74), f(-0.17, -0.02, 0.78)],
    ]
    spo.loft(head_rings, mi=0, bevel=0.015, seg=1, cap=True)

    # Furrowed brow ridges + glowing emerald-gold eyes + swept curved horns (both sides)
    for side_u in (-1, 1):
        # Heavy overhanging brow crest
        spo.hexa(
            lambda sx, sy, sz, su=side_u: f(
                su * (0.06 if sx < 0 else 0.33),
                (0.10 if sx < 0 else 0.22) + (0.0 if sy < 0 else 0.09),
                0.26 if sz < 0 else 0.52,
            ),
            1,
            0.0,
        )
        # Glowing alchemical eye tucked under the brow
        spo.fbox(
            f,
            min(side_u * 0.14, side_u * 0.27),
            max(side_u * 0.14, side_u * 0.27),
            0.02, 0.10, 0.40, 0.48, mi=4, bevel=0.0,
        )
        # Sweeping 4-section curved horn curling back & upward
        horn_pts = [
            (side_u * 0.22, 0.24, 0.30, 0.09),
            (side_u * 0.36, 0.36, 0.20, 0.072),
            (side_u * 0.44, 0.48, 0.08, 0.052),
            (side_u * 0.42, 0.58, 0.02, 0.022),
        ]
        h_rings = []
        for hu, hy, ht, hr in horn_pts:
            h_rings.append([
                f(hu - hr, hy - hr * 0.8, ht),
                f(hu + hr, hy - hr * 0.8, ht),
                f(hu + hr * 0.8, hy + hr, ht),
                f(hu - hr * 0.8, hy + hr, ht),
            ])
        spo.loft(h_rings, mi=5, bevel=0.0, cap=True)

        # Sharp sculpted fangs flanking the open mouth
        spo.loft(
            [
                [f(side_u * 0.14 - 0.035, -0.14, 0.64), f(side_u * 0.14 + 0.035, -0.14, 0.64),
                 f(side_u * 0.14 + 0.035, -0.14, 0.72), f(side_u * 0.14 - 0.035, -0.14, 0.72)],
                [f(side_u * 0.14 - 0.012, -0.26, 0.67), f(side_u * 0.14 + 0.012, -0.26, 0.67),
                 f(side_u * 0.14 + 0.012, -0.26, 0.70), f(side_u * 0.14 - 0.012, -0.26, 0.70)],
            ],
            mi=5,
            bevel=0.0,
            cap=True,
        )

    # Dorsal nasal crest spine
    spo.fbox(f, -0.045, 0.045, 0.16, 0.32, 0.18, 0.56, mi=1, bevel=0.0)
    # Dark open maw recess
    spo.fbox(f, -0.17, 0.17, -0.34, -0.13, 0.44, 0.68, mi=2, bevel=0.0)
    # Lower jaw / hollowed stone trough pouring the acid out to t = 0.86
    spo.fbox(f, -0.20, 0.20, -0.42, -0.33, 0.36, 0.84, mi=0, bevel=0.0)
    for u_side in (-0.20, 0.14):
        spo.fbox(f, u_side, u_side + 0.06, -0.40, -0.24, 0.40, 0.82, mi=1, bevel=0.0)

    # Parabolic curved glowing acid stream pouring from the gargoyle's jaw into the basin!
    st_rings = []
    segs = 5
    for k in range(segs + 1):
        v = k / segs
        tt = 0.66 + 0.58 * v
        yy = -0.32 - 0.41 * (v * v)             # gravity arc reaching ACID_Y - 0.03
        hw_ = 0.10 + 0.055 * v
        th_ = 0.042 + 0.02 * v
        st_rings.append([
            f(-hw_, yy - th_, tt), f(hw_, yy - th_, tt),
            f(hw_, yy + th_, tt), f(-hw_, yy + th_, tt),
        ])
    streams.loft(st_rings, mi=0, bevel=0.0, cap=True)

    # Concentric foaming splash rings at the impact point on the acid surface (strictly above ACID_Y)
    imp = f(0.0, 0.0, 1.24)
    streams.ring(imp[0], imp[2], ACID_Y - 0.02, ACID_Y + 0.024, 0.10, 0.24, 8, 1, gap=0.0)
    streams.ring(imp[0], imp[2], ACID_Y - 0.02, ACID_Y + 0.016, 0.32, 0.42, 10, 1, gap=0.04)

spo.build(COL_PLAY, smooth_angle=48, vcol_mode="pit")
streams.build(COL_PLAY, smooth_angle=50, vcol_mode=None)

# Subdivided Acid_Surface plane (compatible with Three.js wave animation!)
acid_me = bpy.data.meshes.new("Acid_Surface")
abm = bmesh.new()
bmesh.ops.create_grid(abm, x_segments=20, y_segments=8, size=0.5)
for v in abm.verts:
    v.co = Vector((v.co.x * (x1 - x0 - 0.02), v.co.y * (zS - zN - 0.02), 0.0))
abm.to_mesh(acid_me)
abm.free()
acid_me.materials.append(M["acid"])
acid = bpy.data.objects.new("Acid_Surface", acid_me)
acid.location = P(0.0, ACID_Y, (zN + zS) * 0.5)
COL_PLAY.objects.link(acid)
uv_project(acid)


# ============================================================================================
# 11. FORTIFIED HIGH LEDGE RAMPART (Obstacle_Ledge) - battered buttresses, corbels & ivy
# ============================================================================================
led = Builder(
    "Obstacle_Ledge",
    [M["ledge"], M["ledgeLight"], M["ledgeDark"], M["moss"], M["mossLight"], M["pillarDark"]],
)
# Hidden solid core
led.box((-5.0, -0.16, LEDGE_MINZ), (5.0, LEDGE_Y - 0.16, LEDGE_MAXZ - 0.24), mi=0, bevel=0.0)

# Massive battered cyclopean stone courses (slightly thicker at bottom for monumental strength)
for course, (y0, y1, widths, batter) in enumerate((
    (0.00, 0.66, [1.55, 1.95, 2.35], 0.05),
    (0.66, 1.14, [1.10, 1.45, 1.75], 0.02),
    (1.14, 1.46, [0.95, 1.25, 1.50], 0.00),
)):
    x = -5.0 - random.uniform(0.2, 0.55)
    while x < 5.0:
        w = random.choice(widths)
        a, b_ = max(x, -5.0), min(x + w, 5.0)
        if b_ - a > 0.25:
            front = LEDGE_MAXZ + batter + random.uniform(-0.035, 0.015)
            led.box(
                (a + 0.026, y0 + 0.022, LEDGE_MAXZ - 0.42),
                (b_ - 0.026, y1 - 0.022, front),
                mi=random.choice([0, 0, 1, 2]),
                bevel=0.0,
            )
        x += w

# Heavy battered corner buttresses against the side walls (|x| in [4.22, 5.0])
for side in (-1, 1):
    ux0, ux1 = sorted((side * 4.22, side * 5.02))
    but_rings = [
        [(ux0, 0.0, LEDGE_MAXZ - 0.35), (ux1, 0.0, LEDGE_MAXZ - 0.35), (ux1, 0.0, LEDGE_MAXZ + 0.28), (ux0, 0.0, LEDGE_MAXZ + 0.24)],
        [(ux0, 1.38, LEDGE_MAXZ - 0.35), (ux1, 1.38, LEDGE_MAXZ - 0.35), (ux1, 1.38, LEDGE_MAXZ + 0.14), (ux0, 1.38, LEDGE_MAXZ + 0.12)],
        [(ux0, 1.66, LEDGE_MAXZ - 0.35), (ux1, 1.66, LEDGE_MAXZ - 0.35), (ux1, 1.66, LEDGE_MAXZ + 0.06), (ux0, 1.66, LEDGE_MAXZ + 0.06)],
    ]
    led.loft(but_rings, mi=2, bevel=0.0, cap=True)

# 4 sculpted corbel brackets under the overhanging coping deck
for cx_ in (-3.1, -1.05, 1.05, 3.1):
    led.box((cx_ - 0.15, 1.24, LEDGE_MAXZ - 0.04), (cx_ + 0.15, 1.46, LEDGE_MAXZ + 0.11), mi=2, bevel=0.0)
    led.box((cx_ - 0.11, 1.08, LEDGE_MAXZ - 0.04), (cx_ + 0.11, 1.24, LEDGE_MAXZ + 0.06), mi=2, bevel=0.0)

# Chamfered coping slabs along the top edge, flush at y = LEDGE_Y (1.70)
x = -5.0
while x < 5.0 - 1e-3:
    w = min(random.choice([1.25, 1.55, 1.85]), 5.0 - x)
    if 5.0 - (x + w) < 0.48:
        w = 5.0 - x
    led.box(
        (x + 0.022, 1.46 + 0.016, LEDGE_MAXZ - 0.42),
        (x + w - 0.022, LEDGE_Y, LEDGE_MAXZ + 0.11),
        mi=1,
        bevel=0.06,
        seg=1,
    )
    x += w

# Expressive carved climbing holds (readable visual clue for the climb!)
for hx, hy, hw_ in ((-2.45, 0.80, 0.24), (-0.35, 0.56, 0.28), (1.75, 0.96, 0.24), (3.45, 0.62, 0.22)):
    led.box((hx - hw_, hy, LEDGE_MAXZ - 0.04), (hx + hw_, hy + 0.14, LEDGE_MAXZ + 0.13), mi=1, bevel=0.045, seg=1)

# Cascading stylized ivy / moss clusters tucked asymmetrically under the coping
for (mx_, my, sc) in ((-3.85, 1.46, 0.95), (0.65, 1.46, 0.82), (3.85, 1.44, 0.78)):
    led.moss_cluster((mx_, my, LEDGE_MAXZ + 0.08), scale=sc, drape="cascade", mi_a=3, mi_b=4)

led.build(COL_PLAY, smooth_angle=45, vcol_mode="ledge")


# ============================================================================================
# 12. LOW TUNNEL & MONUMENTAL ASTROLABE FACADE (Obstacle_Tunnel + Obstacle_Tunnel_Facade)
# ============================================================================================
tw = Builder("Obstacle_Tunnel", [M["tunnel"], M["tunnelInner"], M["tunnelRecess"]])
tw.box((-5.0, LEDGE_Y, TUN["minZ"]), (5.0, WALL_H, TUN["maxZ"]), mi=0, bevel=0.04)
tunnel = tw.build(COL_PLAY, vcol_mode=None)

# 1.3x visually wider tunnel mouth (hw_vis = 0.78) at exact collider height clearance = 0.95 m!
jamb, crown, hw = 0.72, TUN["clearance"], 0.78
Rv = (hw * hw + (crown - jamb) ** 2) / (2.0 * (crown - jamb))
cy = crown - Rv
passage = [(-hw, -0.05)]
for i in range(13):
    a = math.pi / 2.0 + math.asin(hw / Rv) * (1.0 - 2.0 * i / 12.0)
    passage.append((Rv * math.cos(a), cy + Rv * math.sin(a)))
passage[1] = (-hw, jamb)
passage[-1] = (hw, jamb)
passage.append((hw, -0.05))
passage = [(u, LEDGE_Y + y) for u, y in passage]

FAC = dict(half=2.18, spring=LEDGE_Y + 2.55, rise=2.38, depth=0.56, sill=LEDGE_Y + 0.44)
cbm = bmesh.new()
prism(cbm, zwall_frame(TUN["maxZ"], 1), passage, 0.5, passage, -3.5)
apply_cut(tunnel, cbm, M["tunnelInner"])
for zf, facing in ((TUN["maxZ"], 1), (TUN["minZ"], -1)):
    cbm = bmesh.new()
    pr = pointed_profile(FAC["half"], FAC["spring"], FAC["rise"], LEDGE_Y - 0.05, n=8)
    prism(cbm, zwall_frame(zf, facing), pr, 0.12, pr, -FAC["depth"])
    apply_cut(tunnel, cbm, M["tunnelRecess"])
paint_vertex_colors(tunnel, mode="facade")

# Monumental sculpted facade on BOTH sides of the tunnel wall (tunnel mouth is the hero!)
fac = Builder(
    "Obstacle_Tunnel_Facade",
    [
        M["arch"], M["archKey"], M["tunnelEmber"], M["pillar"], M["pillarDark"],
        M["tunnelDark"], M["wallstone"], M["brass"], M["iron"], M["archInner"],
    ],
)
for zf, facing in ((TUN["maxZ"], 1), (TUN["minZ"], -1)):
    f = zwall_frame(zf, facing)
    back = -FAC["depth"]

    # Deep stepped plinth sill flanking the widened tunnel mouth inside the recess
    for side in (-1, 1):
        u0, u1 = sorted((side * (hw + 0.24), side * FAC["half"]))
        fac.fbox(f, u0, u1, LEDGE_Y, FAC["sill"], back, 0.06, mi=6, bevel=0.0)
        u0, u1 = sorted((side * hw, side * (hw + 0.24)))
        fac.fbox(f, u0, u1, LEDGE_Y, FAC["sill"] + 0.08, back, 0.08, mi=4, bevel=0.0)

    # --- Restrained, Refined Astrolabe Relief above the Tunnel (matte stone + antique brass, no glare) ---
    ay = LEDGE_Y + 3.20                 # higher & smaller so the tunnel mouth commands focus
    ar = 0.84
    for k in range(8):
        a = k * math.pi / 4.0
        p0 = f(0.24 * math.cos(a), ay + 0.24 * math.sin(a), back + 0.035)
        p1 = f((ar + 0.10) * math.cos(a), ay + (ar + 0.10) * math.sin(a), back + 0.035)
        fac.sweep_beam([p0, p1], w=0.065, h=0.065, normal_hint=(0, 0, 1), mi=5, bevel=0.0)
    d_st0, d_st1 = sorted((zf + facing * (back - 0.01), zf + facing * (back + 0.10)))
    fac.arch_ring((0, ay, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), ar - 0.13, ar, 0, math.tau, d_st0, d_st1, 12, 9, gap=0.02, bevel=0.0)
    d_br0, d_br1 = sorted((zf + facing * (back + 0.03), zf + facing * (back + 0.13)))
    fac.arch_ring((0, ay, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), ar - 0.19, ar - 0.14, 0, math.tau, d_br0, d_br1, 12, 7, gap=0.0, bevel=0.0)
    d_c0, d_c1 = sorted((zf + facing * (back + 0.03), zf + facing * (back + 0.14)))
    fac.arch_ring((0, ay, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), 0.0, 0.24, 0, math.tau, d_c0, d_c1, 8, 5, gap=0.0, bevel=0.0)

    # --- Hero Widened Tunnel Portal: obsidian throat + warm glowing ember rim + 2 wrought-iron lanterns! ---
    d0, d1 = sorted((zf + facing * (back - 0.02), zf + facing * (back + 0.18)))
    fac.arch_ring(
        (0, LEDGE_Y + cy, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1),
        Rv + 0.05, Rv + 0.48,
        math.pi / 2.0 - math.asin(hw / Rv) - 0.08, math.pi / 2.0 + math.asin(hw / Rv) + 0.08,
        d0, d1, 7, 0, gap=0.025, bevel=0.025, key=1, alt_out=0.05,
    )
    # Warm glowing amber inner arch trim framing the pitch-dark tunnel mouth
    de0, de1 = sorted((zf + facing * (back - 0.01), zf + facing * (back + 0.12)))
    fac.arch_ring(
        (0, LEDGE_Y + cy, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1),
        Rv + 0.008, Rv + 0.052,
        math.pi / 2.0 - math.asin(hw / Rv) - 0.02, math.pi / 2.0 + math.asin(hw / Rv) + 0.02,
        de0, de1, 7, 2, gap=0.0, bevel=0.0,
    )
    for side in (-1, 1):
        for k in range(3):
            y0_ = LEDGE_Y + k * 0.24
            u0, u1 = sorted((side * (hw + 0.04), side * (hw + (0.38 if k % 2 == 0 else 0.28))))
            fac.fbox(f, u0, u1, y0_ + 0.012, y0_ + 0.228, back - 0.02, back + 0.16, mi=3, bevel=0.0)
        # Warm glowing vertical ember trim strips along tunnel jamb edges
        u0, u1 = sorted((side * (hw + 0.006), side * (hw + 0.044)))
        fac.fbox(f, u0, u1, LEDGE_Y + 0.02, LEDGE_Y + jamb, back - 0.01, back + 0.12, mi=2, bevel=0.0)

        # Stylized wrought-iron & glowing amber beacon lantern flanking each side of the tunnel mouth!
        lu_l = side * (hw + 0.44)
        fac.fbox(f, lu_l - 0.04, lu_l + 0.04, LEDGE_Y + 1.06, LEDGE_Y + 1.12, back, back + 0.28, mi=8, bevel=0.0)   # iron bracket
        fac.fbox(f, lu_l - 0.10, lu_l + 0.10, LEDGE_Y + 0.98, LEDGE_Y + 1.06, back + 0.14, back + 0.32, mi=8, bevel=0.0)  # lantern cap
        fac.fbox(f, lu_l - 0.075, lu_l + 0.075, LEDGE_Y + 0.76, LEDGE_Y + 0.98, back + 0.16, back + 0.30, mi=2, bevel=0.0)  # glowing glass
        fac.fbox(f, lu_l - 0.10, lu_l + 0.10, LEDGE_Y + 0.70, LEDGE_Y + 0.76, back + 0.14, back + 0.32, mi=8, bevel=0.0)  # lantern base

    # --- Double-Order Gothic Archivolt Framing the Great Recess (clean keystone, no extra glowing diamond) ---
    pointed_ring(fac, f, FAC["half"], FAC["spring"], FAC["rise"], 0.24, -0.22, 0.08, 5, 9, 4, bevel=0.0, kw=0.22)
    pointed_ring(
        fac, f, FAC["half"] + 0.04, FAC["spring"] + 0.04, FAC["rise"] + 0.08, 0.58, -0.06, 0.26, 5, 0, 1,
        bevel=0.0, kw=0.30, alt_band=0.08,
    )
    pointed_hood(fac, f, FAC["half"] + 0.04, FAC["spring"] + 0.04, FAC["rise"] + 0.08, 0.66, 0.14, 0.32, 4, 4, finial=True, fin_mi=1, normal_hint=(0, 0, 1))

    # Jamb quoins + engaged colonnettes + tapered flanking buttress piers + side lancet blind niches
    for side in (-1, 1):
        for k, (y0_, y1_) in enumerate((
            (LEDGE_Y, LEDGE_Y + 0.68), (LEDGE_Y + 0.68, LEDGE_Y + 1.32),
            (LEDGE_Y + 1.32, LEDGE_Y + 1.94), (LEDGE_Y + 1.94, FAC["spring"]),
        )):
            wdt = 0.62 if k % 2 == 0 else 0.46
            u0, u1 = sorted((side * FAC["half"], side * (FAC["half"] + wdt)))
            fac.fbox(f, u0, u1, y0_ + 0.015, y1_ - 0.015, -0.06, 0.22, mi=0 if k % 2 == 0 else 3, bevel=0.0)

        cu = side * (FAC["half"] - 0.08)
        fac.chamfer_fbox(f, cu, 0.12, 0.10, FAC["sill"], FAC["spring"] + 0.10, -0.26, 0.06, 0.08, ch=0.04, mi=3, bevel=0.0)

        u = side * 3.82
        fac.chamfer_fbox(f, u, 0.52, 0.44, LEDGE_Y, LEDGE_Y + 0.48, -0.06, 0.38, 0.32, ch=0.12, mi=4, bevel=0.0)
        fac.chamfer_fbox(f, u, 0.42, 0.34, LEDGE_Y + 0.48, 6.95, -0.06, 0.30, 0.22, ch=0.10, mi=3, bevel=0.0)
        fac.chamfer_fbox(f, u, 0.38, 0.48, 6.95, 7.28, -0.06, 0.26, 0.36, ch=0.12, mi=4, bevel=0.0)
        fac.chamfer_fbox(f, u, 0.40, 0.40, 4.35, 4.52, -0.06, 0.30, 0.30, ch=0.09, mi=7, bevel=0.0)

        lu = side * 3.05
        fac.fbox(f, lu - 0.22, lu + 0.22, LEDGE_Y + 1.05, LEDGE_Y + 2.85, -0.06, 0.05, mi=5, bevel=0.0)
        fac.fbox(f, lu - 0.28, lu - 0.20, LEDGE_Y + 1.00, LEDGE_Y + 2.90, -0.06, 0.11, mi=4, bevel=0.0)
        fac.fbox(f, lu + 0.20, lu + 0.28, LEDGE_Y + 1.00, LEDGE_Y + 2.90, -0.06, 0.11, mi=4, bevel=0.0)
        fac.fbox(f, lu - 0.30, lu + 0.30, LEDGE_Y + 0.90, LEDGE_Y + 1.02, -0.06, 0.14, mi=4, bevel=0.0)
        fac.fbox(f, lu - 0.30, lu + 0.30, LEDGE_Y + 2.88, LEDGE_Y + 3.02, -0.06, 0.14, mi=4, bevel=0.0)

    # Grand facade crowning cornice + modillions (kept clear of the central finial peak)
    for side in (-1, 1):
        u0, u1 = sorted((side * 0.72, side * 5.0))
        fac.fbox(f, u0, u1, 7.26, 7.56, -0.06, 0.30, mi=4, bevel=0.0)
    for mx_ in (-4.4, -3.5, -2.6, -1.7, 1.7, 2.6, 3.5, 4.4):
        fac.fbox(f, mx_ - 0.11, mx_ + 0.11, 7.06, 7.28, -0.05, 0.24, mi=3, bevel=0.0)

fac.build(COL_PLAY, smooth_angle=42, vcol_mode="facade")


# ============================================================================================
# 13. CAULDRON SANCTUM (Cauldron_Sanctum) - sculpted 8-petal alchemical rosette, 0 z-fighting
# ============================================================================================
san = Builder(
    "Cauldron_Sanctum",
    [M["sanctDark"], M["sanctStone"], M["sanctSlate"], M["brass"], M["brassBright"]],
)
cx, cz = CAULDRON[0], CAULDRON[2]

# Dark carved square base slab filling the floor cutout cleanly
san.box((SANCT["minX"], -0.11, SANCT["minZ"]), (SANCT["maxX"], 0.014, SANCT["maxZ"]), mi=0, bevel=0.012, seg=1)
# Hearth floor disc under FirePit
san.cyl((cx, -0.08, cz), 0.90, 0.098, mi=1, sides=16, bevel=0.0)
# 8 radial slate-indigo rosette petals
san.ring(cx, cz, -0.05, 0.020, 1.12, 1.60, 8, 2, gap=0.06, bevel=0.0, a_off=math.pi / 8.0)
# 12 carved stone curb voussoirs forming an ornate outer ring
san.ring(cx, cz, -0.05, 0.026, 1.66, 1.98, 12, 1, gap=0.035, bevel=0.0, a_off=0.0)
# 8 radiating brass spokes tucked between the petals
for k in range(8):
    a = k * math.pi / 4.0
    ca, sa_ = math.cos(a), math.sin(a)
    nx, nz = -sa_ * 0.020, ca * 0.020
    p0 = (cx + 1.13 * ca, cz + 1.13 * sa_)
    p1 = (cx + 1.60 * ca, cz + 1.60 * sa_)
    san.hexa(
        lambda sx, sy, sz, p0=p0, p1=p1, nx=nx, nz=nz: (
            (p0 if sx < 0 else p1)[0] + sz * nx,
            -0.04 if sy < 0 else 0.028,
            (p0 if sx < 0 else p1)[1] + sz * nz,
        ),
        3,
        0.0,
    )
# Graduated outer brass circle + 8 cardinal brass studs
san.ring(cx, cz, -0.04, 0.032, 1.60, 1.66, 16, 3, gap=0.0)
for k in range(8):
    a = k * math.pi / 4.0
    px, pz = cx + 1.63 * math.cos(a), cz + 1.63 * math.sin(a)
    san.cyl((px, -0.02, pz), 0.052, 0.061, mi=4, sides=6, bevel=0.0)
# Inner brass collar framing the hearth crown
san.ring(cx, cz, -0.04, 0.038, 1.07, 1.12, 12, 4, gap=0.0)
# 12 carved hearth border stones cradling FirePit (r = 0.87..1.07)
san.ring(cx, cz, -0.04, 0.045, 0.87, 1.07, 12, 1, gap=0.032, bevel=0.0, a_off=math.pi / 12.0)

# Two interlaced brass triangles (alchemical hexagram) with strictly distinct heights per bar!
bar_idx = 0
for tri_off in (math.pi / 2.0, -math.pi / 2.0):
    for k in range(3):
        a0 = tri_off + k * math.tau / 3.0
        a1 = tri_off + (k + 1) * math.tau / 3.0
        p0 = (cx + 1.60 * math.cos(a0), cz + 1.60 * math.sin(a0))
        p1 = (cx + 1.60 * math.cos(a1), cz + 1.60 * math.sin(a1))
        dx, dz = p1[0] - p0[0], p1[1] - p0[1]
        L = math.hypot(dx, dz)
        nx, nz = -dz / L * 0.022, dx / L * 0.022
        top_y = 0.0330 + 0.0014 * bar_idx
        bar_idx += 1
        san.hexa(
            lambda sx, sy, sz, p0=p0, p1=p1, nx=nx, nz=nz, top_y=top_y: (
                (p0 if sx < 0 else p1)[0] + sz * nx,
                -0.04 if sy < 0 else top_y,
                (p0 if sx < 0 else p1)[1] + sz * nz,
            ),
            4 if bar_idx % 2 == 0 else 3,
            0.0,
        )

# 4 clean sculpted corner stone + antique brass medallions (no distracting bright glare)
for sxn in (-1, 1):
    for szn in (-1, 1):
        px, pz = cx + sxn * 1.76, cz + szn * 1.76
        san.cyl((px, -0.04, pz), 0.22, 0.062, mi=1, sides=8, bevel=0.0)
        san.cyl((px, -0.03, pz), 0.13, 0.060, mi=3, sides=8, bevel=0.0)
san.build(COL_PLAY, smooth_angle=40, vcol_mode="sanctum")


# ============================================================================================
# 14. EXIT SANCTUM (Exit_Sanctum) - radial dais, Peak runic monoliths & clean indigo vault
# ============================================================================================
ex = Builder(
    "Exit_Sanctum",
    [
        M["dais"], M["daisDark"], M["arch"], M["archKey"], M["runes"],
        M["pillar"], M["brass"], M["brassBright"], M["monolith"], M["monolithDark"], M["portalRib"],
    ],
)
EZ0 = -22.0
DAIS_CZ = -20.55

# 2-tier sculpted radial semi-octagonal dais (7 chamfered wedge slabs per tier + proud brass edge inlay!)
for (rad_in, rad_out, y_bot, y_top, mi_stone, brass_top, segs) in (
    (2.38, 3.85, LEDGE_Y - 0.05, LEDGE_Y + 0.080, 1, LEDGE_Y + 0.086, 7),
    (0.00, 2.46, LEDGE_Y + 0.02, LEDGE_Y + 0.155, 0, LEDGE_Y + 0.162, 7),
):
    for k in range(segs):
        a0 = math.pi * k / segs
        a1 = math.pi * (k + 1) / segs
        am = a0 + 0.012
        an = a1 - 0.012
        if rad_in > 0.1:
            def _pt(r, a, y):
                return (r * math.cos(a), y, DAIS_CZ + r * math.sin(a))
            ring_b = [_pt(rad_in, am, y_bot), _pt(rad_out, am, y_bot), _pt(rad_out, an, y_bot), _pt(rad_in, an, y_bot)]
            ring_t = [_pt(rad_in, am, y_top), _pt(rad_out, am, y_top), _pt(rad_out, an, y_top), _pt(rad_in, an, y_top)]
            ex.loft([ring_b, ring_t], mi=mi_stone, bevel=0.018, seg=1, cap=True)
        # Proud brass edge trim parallel to each stone facet chord (zero coplanar!)
        r_b0, r_b1 = rad_out - 0.13, rad_out - 0.06
        b_ring_b = [
            (r_b0 * math.cos(am), y_top - 0.008, DAIS_CZ + r_b0 * math.sin(am)),
            (r_b1 * math.cos(am), y_top - 0.008, DAIS_CZ + r_b1 * math.sin(am)),
            (r_b1 * math.cos(an), y_top - 0.008, DAIS_CZ + r_b1 * math.sin(an)),
            (r_b0 * math.cos(an), y_top - 0.008, DAIS_CZ + r_b0 * math.sin(an)),
        ]
        b_ring_t = [(p[0], brass_top, p[2]) for p in b_ring_b]
        ex.loft([b_ring_b, b_ring_t], mi=6, bevel=0.0, cap=True)

# Solid inner semi-octagonal platform deck for tier 2 (clean flat top at LEDGE_Y + 0.155 under Exit_Portal)
dais_pts = []
for k in range(8):
    a = math.pi * k / 7.0
    dais_pts.append((2.46 * math.cos(a), DAIS_CZ + 2.46 * math.sin(a)))
dais_pts.append((-2.46, EZ0))
dais_pts.append((2.46, EZ0))
ex.loft(
    [
        [(x_, LEDGE_Y - 0.02, z_) for x_, z_ in dais_pts],
        [(x_, LEDGE_Y + 0.155, z_) for x_, z_ in dais_pts],
    ],
    mi=0,
    bevel=0.02,
    seg=1,
    cap=True,
)
ex.box((-3.85, LEDGE_Y - 0.04, EZ0), (3.85, LEDGE_Y + 0.078, DAIS_CZ), mi=1, bevel=0.0)

# --- 2 Dramatic Tilted Peak / Zelda Runic Monoliths flanking the Exit Portal ---
for side in (-1, 1):
    mx0 = side * 3.35
    mz0 = -19.55
    my0 = LEDGE_Y + 0.06
    tilt_x = side * 0.19
    tilt_z = 0.05

    ex.cyl((mx0, my0 - 0.04, mz0), 0.56, 0.24, mi=9, sides=6, bevel=0.0, r_top=0.46)

    mono_levels = [
        (0.08, 0.38, 0.30),
        (1.15, 0.34, 0.27),
        (2.35, 0.25, 0.21),
        (3.05, 0.13, 0.11),
        (3.32, 0.03, 0.03),
    ]
    m_rings = []
    for h_, rx_, rz_ in mono_levels:
        cx_ = mx0 + tilt_x * h_
        cz_ = mz0 + tilt_z * h_
        cy_ = my0 + h_
        ring = []
        for k in range(6):
            a = k * math.tau / 6.0 + 0.22 * side
            mod = 1.0 + 0.12 * math.cos(2.0 * a + side)
            ring.append((cx_ + rx_ * mod * math.cos(a), cy_, cz_ + rz_ * mod * math.sin(a)))
        m_rings.append(ring)
    ex.loft(m_rings, mi=8, bevel=0.0, cap=True)

    for bh, brx, brz in ((0.95, 0.38, 0.31), (2.05, 0.30, 0.25)):
        c_rings = []
        for dh in (-0.06, 0.06):
            hh = bh + dh
            cx_ = mx0 + tilt_x * hh
            cz_ = mz0 + tilt_z * hh
            cy_ = my0 + hh
            ring = []
            for k in range(6):
                a = k * math.tau / 6.0 + 0.22 * side
                mod = 1.0 + 0.12 * math.cos(2.0 * a + side)
                ring.append((cx_ + brx * mod * math.cos(a), cy_, cz_ + brz * mod * math.sin(a)))
            c_rings.append(ring)
        ex.loft(c_rings, mi=6, bevel=0.0, cap=True)

    # 2 clean vertical glowing runic diamonds inlaid into the player-facing facet
    for rh, rsz, rz_surf in ((1.50, 0.13, 0.24), (2.42, 0.10, 0.18)):
        cx_ = mx0 + tilt_x * rh
        cz_ = mz0 + tilt_z * rh
        cy_ = my0 + rh
        ex.hexa(
            lambda sx, sy, sz, cx_=cx_, cy_=cy_, cz_=cz_, rsz=rsz, rz_surf=rz_surf: (
                cx_ + (sy - sz) * 0.5 * rsz,
                cy_ + (sy + sz) * 0.5 * rsz * 1.45,
                cz_ + (rz_surf * 0.65 if sx < 0 else rz_surf + 0.032),
            ),
            4,
            0.0,
        )

# --- Clean Sculpted Celestial Indigo Vault Backdrop behind Exit_Portal (floating gold dot arc removed!) ---
f = zwall_frame(-22.0, 1)
pb = -PORTAL_ARCH["depth"]
pc_y = LEDGE_Y + 2.30

for k in range(5):
    a = math.pi * (0.14 + 0.72 * k / 4.0)
    r_len = 2.45 if k in (0, 4) else (2.95 if k in (1, 3) else 3.45)
    p0 = f(0.55 * math.cos(a), pc_y + 0.55 * math.sin(a), pb + 0.05)
    p1 = f(r_len * math.cos(a), pc_y + r_len * math.sin(a), pb + 0.05)
    ex.sweep_beam([p0, p1], w=0.11, h=0.10, normal_hint=(0, 0, 1), mi=10, bevel=0.0)

# Double monumental gothic archivolt + twin engaged colonnettes + royal keystone
pointed_ring(
    ex, f, PORTAL_ARCH["half"], PORTAL_ARCH["spring"], PORTAL_ARCH["rise"], 0.24, -0.26, 0.10, 5, 1, 3,
    bevel=0.0, kw=0.24,
)
pointed_ring(
    ex, f, PORTAL_ARCH["half"] + 0.04, PORTAL_ARCH["spring"] + 0.04, PORTAL_ARCH["rise"] + 0.08, 0.62, -0.06, 0.36, 5, 2, 3,
    bevel=0.025, kw=0.32, alt_band=0.08,
)
pointed_hood(ex, f, PORTAL_ARCH["half"] + 0.04, PORTAL_ARCH["spring"] + 0.04, PORTAL_ARCH["rise"] + 0.08, 0.70, 0.20, 0.42, 4, 3, finial=True, fin_mi=7, normal_hint=(0, 0, 1))

for side in (-1, 1):
    for k, (y0_, y1_) in enumerate((
        (LEDGE_Y + 0.08, LEDGE_Y + 0.90), (LEDGE_Y + 0.90, LEDGE_Y + 1.72),
        (LEDGE_Y + 1.72, LEDGE_Y + 2.54), (LEDGE_Y + 2.54, PORTAL_ARCH["spring"]),
    )):
        wdt = 0.64 if k % 2 == 0 else 0.48
        u0, u1 = sorted((side * PORTAL_ARCH["half"], side * (PORTAL_ARCH["half"] + wdt)))
        ex.fbox(f, u0, u1, y0_ + 0.015, y1_ - 0.015, -0.06, 0.34, mi=2 if k % 2 == 0 else 5, bevel=0.0)
    u = side * (PORTAL_ARCH["half"] + 0.32)
    ex.chamfer_fbox(f, u, 0.38, 0.48, PORTAL_ARCH["spring"] - 0.06, PORTAL_ARCH["spring"] + 0.26, -0.06, 0.36, 0.48, ch=0.12, mi=5, bevel=0.0)
    ex.chamfer_fbox(f, side * (PORTAL_ARCH["half"] - 0.06), 0.14, 0.12, LEDGE_Y + 0.16, PORTAL_ARCH["spring"], -0.26, 0.14, 0.12, ch=0.04, mi=5, bevel=0.0)

ex.build(COL_PLAY, smooth_angle=42, vcol_mode="exit")


# ============================================================================================
# 15. IMPORTED CC0 / GAMEPLAY MODELS (exact compatibility with Three.js & shared/level.js)
# ============================================================================================
def import_glb(fname, coll):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(LAB, fname))
    new = [o for o in bpy.data.objects if o not in before]
    for o in new:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        coll.objects.link(o)
    return new


def place(objs, name, three_pos, yaw=0.0, scale=1.0, coll=COL_PLAY):
    """Parent imported objects under a named empty (the pivot) at three_pos."""
    for o in objs:
        if o.name == name:
            o.name = name + "_Mesh"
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


# --- Cauldron + bright highlight lip + visible emissive flames + Blender preview violet brew ---
cobjs = import_glb("cauldron.glb", COL_PLAY)
cauldron_piv = place(cobjs, "Cauldron", (CAULDRON[0], -0.05, CAULDRON[2]), scale=0.82)
# Brighten cauldron rim material ('Stone') so the upper lip detaches sharply against dark stone
for o in cobjs:
    for ms in o.material_slots:
        m = ms.material
        if not m or not m.node_tree or "Principled BSDF" not in m.node_tree.nodes:
            continue
        b = m.node_tree.nodes["Principled BSDF"]
        if m.name.startswith("Stone"):
            b.inputs["Base Color"].default_value = hexrgb("#f7e5be")
            b.inputs["Roughness"].default_value = 0.34
            b.inputs["Metallic"].default_value = 0.32
            b.inputs["Emission Color"].default_value = hexrgb("#ffdfa0")
            b.inputs["Emission Strength"].default_value = 0.28
# Sleek sculpted bright-brass crown bead around the cauldron mouth in Cauldron local space (scale=0.82, y0=-0.05)
crim = Builder("Cauldron_Rim_Highlight", [M["brassBright"]])
crim.ring(0.0, 0.0, 1.288, 1.334, 0.548, 0.628, 20, 0, gap=0.0, bevel=0.0)
crim_ob = crim.build(COL_PLAY, smooth_angle=50, vcol_mode=None)
crim_ob.parent = cauldron_piv

# Gameplay brew anchor (100% preserved for Three.js!)
empty("Cauldron_Anchor", (CAULDRON[0], 1.24 * 0.82, CAULDRON[2]), COL_PLAY, 0.3)

# Saturated violet-amethyst alchemical brew surface + glowing bubbles (Render_Only -> visible in Blender, never clashes with Three.js!)
brew = Builder("Cauldron_Brew_Preview", [M["brewViolet"], M["brewBubble"]])
brew.cyl((CAULDRON[0], 0.995, CAULDRON[2]), 0.43, 0.028, mi=0, sides=20, bevel=0.0)
for (bx, by, bz, br) in (
    (-0.14, 1.032, 5.42, 0.068),
    (0.16, 1.040, 5.58, 0.056),
    (0.02, 1.055, 5.46, 0.048),
    (-0.08, 1.078, 5.62, 0.036),
    (0.11, 1.028, 5.36, 0.044),
):
    r_sph = bmesh.ops.create_icosphere(brew.bm, subdivisions=1, radius=br)
    for v in r_sph["verts"]:
        v.co = v.co + P(bx, by, bz)
        for fc in v.link_faces:
            fc.material_index = 1
brew.build(COL_RENDER, smooth_angle=60, vcol_mode=None)

# Hearth + boosted glowing embers + sculpted visible licking flames beneath the cauldron!
fobjs = import_glb("fire_pit.glb", COL_PLAY)
fire_piv = place(fobjs, "FirePit", (CAULDRON[0], 0.0, CAULDRON[2]))
for o in fobjs:
    for ms in o.material_slots:
        m = ms.material
        if not m or not m.node_tree or "Principled BSDF" not in m.node_tree.nodes:
            continue
        b = m.node_tree.nodes["Principled BSDF"]
        if "ember" in m.name.lower() or "fire" in m.name.lower():
            b.inputs["Base Color"].default_value = hexrgb("#ff7218")
            b.inputs["Emission Color"].default_value = hexrgb("#ff5e0c")
            b.inputs["Emission Strength"].default_value = 5.5
# Built in FirePit local space around (0, 0, 0) so parenting needs zero inverse transform
flames = Builder("FirePit_Flames", [M["flameOuter"], M["flameCore"]])
for k in range(8):
    a = k * math.tau / 8.0 + 0.25
    rf = 0.56 if k % 2 == 0 else 0.48
    hf = 0.42 if k % 2 == 0 else 0.34
    fx, fz = rf * math.cos(a), rf * math.sin(a)
    ox, oz = 0.06 * math.cos(a), 0.06 * math.sin(a)
    flames.loft(
        [
            [(fx - 0.09, 0.04, fz - 0.09), (fx + 0.09, 0.04, fz - 0.09), (fx + 0.09, 0.04, fz + 0.09), (fx - 0.09, 0.04, fz + 0.09)],
            [(fx + ox - 0.06, 0.20, fz + oz - 0.06), (fx + ox + 0.06, 0.20, fz + oz - 0.06), (fx + ox + 0.06, 0.20, fz + oz + 0.06), (fx + ox - 0.06, 0.20, fz + oz + 0.06)],
            [(fx + ox * 1.4 - 0.015, hf, fz + oz * 1.4 - 0.015), (fx + ox * 1.4 + 0.015, hf, fz + oz * 1.4 - 0.015), (fx + ox * 1.4 + 0.015, hf, fz + oz * 1.4 + 0.015), (fx + ox * 1.4 - 0.015, hf, fz + oz * 1.4 + 0.015)],
        ],
        mi=0,
        bevel=0.0,
        cap=True,
    )
    if k % 2 == 0:
        flames.cyl((fx * 0.92, 0.06, fz * 0.92), 0.055, 0.22, mi=1, sides=5, bevel=0.0, r_top=0.012)
flames_ob = flames.build(COL_PLAY, smooth_angle=50, vcol_mode=None)
flames_ob.parent = fire_piv

# --- Ingredient pedestals 0..7: dark slate-iron contrast + luminous gold crown ring on top! ---
for i, (x, z) in enumerate(PEDESTALS):
    pobjs = import_glb("pedestal.glb", COL_PLAY)
    for o in pobjs:
        if o.type == "MESH":
            o.name = f"Pedestal_{i}_Mesh"
    piv = place(pobjs, f"Pedestal_{i}", (x, 0.0, z))
    # Built in Pedestal_i local space around (0, 0, 0): dark base collar + luminous gold crown & glowing top ring
    ptrim = Builder(f"Pedestal_{i}_Crown", [M["pedestalGold"], M["pedestalDark"]])
    ptrim.box((-0.355, 0.865, -0.355), (0.355, 0.902, 0.355), mi=0, bevel=0.0)
    ptrim.cyl((0.0, 0.896, 0.0), 0.295, 0.018, mi=0, sides=12, bevel=0.0)       # luminous gold crown top disc (y=0.914)
    ptrim.cyl((0.0, 0.900, 0.0), 0.215, 0.020, mi=1, sides=12, bevel=0.0)       # dark inner well -> forms glowing gold ring! (y=0.920)
    ptrim.box((-0.365, 0.00, -0.365), (0.365, 0.075, 0.365), mi=1, bevel=0.0)
    ptrim_ob = ptrim.build(COL_PLAY, smooth_angle=45, vcol_mode=None)
    ptrim_ob.parent = piv

# Restyle pedestal.glb's Marble to rich dark slate-ironstone (breaks cream-on-cream!)
for m in bpy.data.materials:
    if m.name.startswith("Marble") and m.node_tree and "Principled BSDF" in m.node_tree.nodes:
        pb_ = m.node_tree.nodes["Principled BSDF"]
        pb_.inputs["Base Color"].default_value = hexrgb("#34394a")
        pb_.inputs["Roughness"].default_value = 0.62
        pb_.inputs["Metallic"].default_value = 0.18

# --- Exit portal on the radial dais: saturated cyan-blue-violet magical vortex membrane! ---
eobjs = import_glb("exit_portal.glb", COL_PLAY)
place(eobjs, "Exit_Portal", (0.0, LEDGE_Y, EXIT_Z))
bpy.context.view_layer.update()
ring = next(o for o in eobjs if o.name.startswith("Portal_Ring"))
pts = [ring.matrix_world @ Vector(c) for c in ring.bound_box]
rc = sum(pts, Vector()) / 8.0
rr = (max(p.z for p in pts) - min(p.z for p in pts)) / 2.0
vrad = rr * 0.90

# 2-ring radial disc so both Blender shader & glTF vertex-color fallback have a smooth cyan->violet gradient
vbm = bmesh.new()
vc_center = vbm.verts.new(Vector((0.0, 0.0, 0.0)))
n_v = 28
r_mid = [vbm.verts.new(Vector((vrad * 0.50 * math.cos(k * math.tau / n_v), 0.0, vrad * 0.50 * math.sin(k * math.tau / n_v)))) for k in range(n_v)]
r_out = [vbm.verts.new(Vector((vrad * math.cos(k * math.tau / n_v), 0.0, vrad * math.sin(k * math.tau / n_v)))) for k in range(n_v)]
for k in range(n_v):
    kn = (k + 1) % n_v
    vbm.faces.new((vc_center, r_mid[k], r_mid[kn]))
    vbm.faces.new((r_mid[k], r_out[k], r_out[kn], r_mid[kn]))
vme = bpy.data.meshes.new("Portal_Vortex")
vbm.to_mesh(vme)
vbm.free()
for p in vme.polygons:
    p.use_smooth = True

# Saturated magical cyan -> cobalt blue -> royal violet shader (Blender 5.1 ValToRGB radial gradient)
vm = bpy.data.materials.new("M_Portal_Vortex")
try:
    vm.use_nodes = True
except Exception:
    pass
vnt = vm.node_tree
vnodes, vlinks = vnt.nodes, vnt.links
vb = vnodes["Principled BSDF"]
vtc = vnodes.new(type="ShaderNodeTexCoord")
vtc.location = (-820, 120)
vlen = vnodes.new(type="ShaderNodeVectorMath")
vlen.operation = "LENGTH"
vlen.location = (-620, 120)
vmap = vnodes.new(type="ShaderNodeMapRange")
vmap.clamp = True
vmap.inputs["From Min"].default_value = 0.0
vmap.inputs["From Max"].default_value = max(vrad, 0.1)
vmap.location = (-440, 120)
vramp = vnodes.new(type="ShaderNodeValToRGB")
vramp.location = (-240, 140)
cr = vramp.color_ramp
cr.elements[0].position = 0.0
cr.elements[0].color = hexrgb("#46e8ff")        # bright electric cyan core
e_mid = cr.elements.new(0.48)
e_mid.color = hexrgb("#3d58ff")                 # vivid arcane cobalt blue
cr.elements[-1].position = 1.0
cr.elements[-1].color = hexrgb("#9224ff")       # saturated royal violet rim
vlinks.new(vtc.outputs["Object"], vlen.inputs[0])
vlinks.new(vlen.outputs["Value"], vmap.inputs["Value"])
vlinks.new(vmap.outputs["Result"], vramp.inputs["Fac"])
vlinks.new(vramp.outputs["Color"], vb.inputs["Base Color"])
vlinks.new(vramp.outputs["Color"], vb.inputs["Emission Color"])
vb.inputs["Emission Strength"].default_value = 3.2
vb.inputs["Roughness"].default_value = 0.14
vb.inputs["Alpha"].default_value = 0.88
vm.diffuse_color = hexrgb("#5842ff")
for attr_name, val in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
    try:
        setattr(vm, attr_name, val)
    except Exception:
        pass
vme.materials.append(vm)
vortex = bpy.data.objects.new("Portal_Vortex", vme)
vortex.location = rc
COL_PLAY.objects.link(vortex)
uv_project(vortex)

# Also bake matching cyan->blue->violet radial vertex colors on Portal_Vortex for glTF previews
vattr = vme.color_attributes.new(name="Color", type="BYTE_COLOR", domain="CORNER")
vme.color_attributes.active_color = vattr
c0, c1, c2 = hexrgb("#46e8ff"), hexrgb("#3d58ff"), hexrgb("#9224ff")
for poly in vme.polygons:
    for li in poly.loop_indices:
        co = vme.vertices[vme.loops[li].vertex_index].co
        t_r = _clamp(math.hypot(co.x, co.z) / max(vrad, 0.1))
        if t_r < 0.5:
            u_ = t_r * 2.0
            col = [c0[j] * (1.0 - u_) + c1[j] * u_ for j in range(3)]
        else:
            u_ = (t_r - 0.5) * 2.0
            col = [c1[j] * (1.0 - u_) + c2[j] * u_ for j in range(3)]
        vattr.data[li].color = (col[0], col[1], col[2], 1.0)

for o in eobjs:
    for ms in o.material_slots:
        m = ms.material
        if not m or not m.node_tree or "Principled BSDF" not in m.node_tree.nodes:
            continue
        b = m.node_tree.nodes["Principled BSDF"]
        if m.name.startswith("M_stone_light"):
            b.inputs["Base Color"].default_value = hexrgb("#ead5b0")
        elif m.name.startswith("M_stone"):
            b.inputs["Base Color"].default_value = hexrgb("#cdb48e")
        elif m.name.startswith("M_yellow"):
            b.inputs["Base Color"].default_value = hexrgb("#ffcb3d")
            b.inputs["Emission Color"].default_value = hexrgb("#ffb224")
            b.inputs["Emission Strength"].default_value = 1.35

# Lab door in the back wall
dobjs = import_glb("door_arch.glb", COL_ARCH)
place(dobjs, "Dungeon_Door", (0.0, 0.0, 11.42), yaw=math.pi, coll=COL_ARCH)
for o in dobjs:
    if o.type == "MESH":
        o.name = "Dungeon_Door_" + o.name

empty("Spawn_Point", (0.0, 0.0, SPAWN_Z), COL_PLAY)
empty("Pit_Respawn", (0.0, 0.0, 1.2), COL_PLAY)

# Make imported meshes single-user
for o in bpy.data.objects:
    if o.type == "MESH" and o.data.users > 1:
        o.data = o.data.copy()

# --- stats ----------------------------------------------------------------------------------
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

# --- GLB export -----------------------------------------------------------------------------
for o in bpy.data.objects:
    o.select_set(COL_RENDER not in o.users_collection)

gltf_kwargs = dict(
    filepath=GLB_OUT,
    export_format="GLB",
    use_selection=True,
    export_apply=True,
    export_yup=True,
    export_lights=False,
    export_cameras=False,
    export_extras=False,
    export_texcoords=True,
    export_normals=True,
)
try:
    if "export_vertex_color" in bpy.ops.export_scene.gltf.get_rna_type().properties:
        gltf_kwargs["export_vertex_color"] = "MATERIAL"
except Exception:
    pass
bpy.ops.export_scene.gltf(**gltf_kwargs)
print("@@GLB", os.path.getsize(GLB_OUT))

# --- render setup (Eevee 1280x720, AgX Punchy, 5 inspection cameras) ------------------------
world = bpy.data.worlds.new("Sky")
scene.world = world
try:
    world.use_nodes = True
except Exception:
    pass
bg = world.node_tree.nodes["Background"]
bg.inputs[0].default_value = (0.38, 0.64, 1.0, 1.0)
bg.inputs[1].default_value = 0.78


def add_light(name, kind, three_pos, energy, color, size=0.5, rot=None):
    ld = bpy.data.lights.new(name, kind)
    ld.energy = energy
    ld.color = color
    if kind == "SUN":
        ld.angle = math.radians(2.8)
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


add_light("Sun", "SUN", (0, 30, 0), 5.4, (1.0, 0.85, 0.66), rot=(math.radians(30), math.radians(-18), math.radians(22)))
add_light("Hearth", "POINT", (0, 0.80, 5.5), 390, (1.0, 0.52, 0.16), 0.35)
add_light("BrewGlow", "POINT", (0, 1.35, 5.5), 110, (0.76, 0.34, 1.0), 0.35)
add_light("AcidGlow", "AREA", (0, -0.2, -2.0), 300, (0.30, 1.0, 0.52), 6.0)
add_light("PortalGlow", "POINT", (0, 3.6, -19.0), 250, (0.46, 0.42, 1.0), 0.9)
add_light("PortalRimBlue", "POINT", (0, 5.2, -21.1), 130, (0.38, 0.72, 1.0), 1.2)
add_light("HallFill", "AREA", (0, 8.4, 4.0), 500, (1.0, 0.92, 0.82), 9.0)
add_light("DeckFill", "AREA", (0, 8.4, -17.0), 220, (0.92, 0.90, 1.0), 9.0)
add_light("LandingFill", "AREA", (0, 8.4, -8.0), 350, (1.0, 0.92, 0.82), 8.0)
add_light("TunnelLanternFront", "POINT", (0, 2.55, -12.6), 95, (1.0, 0.62, 0.22), 0.35)
add_light("TunnelLanternBack", "POINT", (0, 2.55, -16.4), 70, (1.0, 0.62, 0.22), 0.35)


def camera(name, eye, target, lens):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    cd.clip_start = 0.05
    cd.clip_end = 200.0
    o = bpy.data.objects.new(name, cd)
    o.location = P(*eye)
    d = P(*target) - P(*eye)
    o.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    COL_RENDER.objects.link(o)
    return o


CAMS = [
    ("01-pov-spawn-hall", (0.0, 1.65, 10.4), (0.0, 1.45, -6.0), 20),
    ("02-overview-dungeon", (1.2, 6.9, 11.5), (0.0, 0.2, -6.5), 14),
    ("03-obstacles-acid-ledge-tunnel", (3.6, 3.4, 3.4), (-0.4, 0.7, -10.0), 20),
    ("04-portal-exit", (3.3, 3.5, -16.35), (-0.2, 3.3, -21.2), 13),
    ("05-pedestals-cauldron-detail", (2.7, 2.5, 9.6), (-0.3, 0.65, 5.0), 22),
]
cams = [camera("Cam_" + n, e, t, l) for n, e, t, l in CAMS]
scene.camera = cams[0]

r = scene.render
r.engine = (
    "BLENDER_EEVEE"
    if "BLENDER_EEVEE" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
    else "BLENDER_EEVEE_NEXT"
)
r.resolution_x, r.resolution_y, r.resolution_percentage = 1280, 720, 100
r.image_settings.file_format = "PNG"
ee = scene.eevee
for attr_name, val in (
    ("taa_render_samples", 48),
    ("use_shadows", True),
    ("use_raytracing", True),
    ("use_gtao", True),
    ("shadow_ray_count", 2),
):
    try:
        setattr(ee, attr_name, val)
    except Exception:
        pass
vs = scene.view_settings
try:
    vs.view_transform = "AgX"
    vs.look = "AgX - Punchy"
except Exception:
    pass
vs.exposure = 0.14

os.makedirs(os.path.dirname(BLEND_OUT), exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT, compress=True)
print("@@BLEND", os.path.getsize(BLEND_OUT))

if RENDER:
    os.makedirs(CAPS, exist_ok=True)
    only = [a.split("=", 1)[1] for a in sys.argv if a.startswith("--only=")]
    for cam, (n, *_) in zip(cams, CAMS):
        if only and not any(n.startswith(x) for x in only):
            continue
        scene.camera = cam
        r.filepath = os.path.join(CAPS, n + ".png")
        bpy.ops.render.render(write_still=True)
        print("@@RENDER", r.filepath)
