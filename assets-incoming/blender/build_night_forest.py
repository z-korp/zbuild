"""Build the zfusion Night Forest (Peak-style Moonlit Woods) in Blender 5.1 from shared/level.js.

Run:  blender -b --factory-startup -P assets-incoming/blender/build_night_forest.py -- [--render]

Writes assets-incoming/blender/night_forest.blend and public/models/lab/night_forest.glb, and with
--render the 5 Eevee 1280x720 captures in docs/blender-forest-captures/.

Coordinates: gameplay data (shared/level.js) is three.js, Y up, walking north towards -Z. Blender is
Z up, so a three.js point (x, y, z) sits at Blender (x, -z, y); the glTF exporter's +Y-up
conversion maps it straight back. Every walkable playable floor sits strictly at three y = 0 (with
the shallow non-lethal pond smoothly recessed below Forest_Pond_Water and perimeter hills rising
outside FOREST_RADIUS = 29.5 m). Zero coplanar faces, zero artificial ingredient beacons.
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
BLEND_OUT = os.path.join(ROOT, "assets-incoming", "blender", "night_forest.blend")
GLB_OUT = os.path.join(LAB, "night_forest.glb")
CAPS = os.path.join(ROOT, "docs", "blender-forest-captures")
RENDER = "--render" in sys.argv

# ============================================================================================
# 0. EXACT shared/level.js DATA & DETERMINISTIC LAYOUT PORT (100% collider-faithful)
# ============================================================================================
FOREST_RADIUS = 29.5
CLEARING_RADIUS = 8.8
SPAWN = dict(minX=-2.2, maxX=2.2, minZ=4.4, maxZ=6.0)
CAULDRON = (0.0, 0.0, 0.0)
CAULDRON_SCALE = 0.82
BREW_SURFACE = 1.24 * CAULDRON_SCALE

POND = dict(x=-16.2, z=16.0, rx=3.9, rz=3.1)

CAMP_LOGS = [
    dict(x=-5.4, z=2.2, rotY=1.12, length=2.2, radius=0.27),
    dict(x=5.4, z=2.2, rotY=-1.12, length=2.2, radius=0.27),
]

FORAGE_ZONES = [
    dict(id="undergrowth", label="Zone_MossyUnderstory", center=(-14.5, 0.0, -13.4), radius=6.6, ingredients=("bluecap", "mandrake")),
    dict(id="marsh", label="Zone_MoonlitPond", center=(-15.0, 0.0, 15.2), radius=7.0, ingredients=("toadslime", "newt")),
    dict(id="crag", label="Zone_MoonstoneOutcrop", center=(15.8, 0.0, -12.6), radius=6.6, ingredients=("moondust", "blacksalt")),
    dict(id="grove", label="Zone_ElderOakCrag", center=(14.2, 0.0, 15.0), radius=6.6, ingredients=("emberroot", "phoenix")),
]

ZONE_PROPS = dict(
    stumps=[
        dict(x=-15.8, z=-12.4, radius=0.52, height=0.52, rotY=0.4),
        dict(x=-12.6, z=-14.8, radius=0.45, height=0.44, rotY=1.8),
        dict(x=-16.4, z=-15.4, radius=0.48, height=0.58, rotY=3.1),
    ],
    fallenLogs=[
        dict(x=-12.6, z=-11.2, rotY=0.52, length=3.1, radius=0.29),
        dict(x=11.4, z=14.5, rotY=1.18, length=2.8, radius=0.25),
    ],
    flatStones=[
        dict(x=-13.2, z=14.2, radius=0.62, height=0.24, rotY=0.3, kind="mossy"),
        dict(x=-15.3, z=18.8, radius=0.58, height=0.26, rotY=1.4, kind="mossy"),
        dict(x=-13.6, z=12.1, radius=0.56, height=0.28, rotY=2.2, kind="mossy"),
        dict(x=14.6, z=-11.4, radius=0.68, height=0.36, rotY=0.7, kind="granite"),
        dict(x=17.2, z=-12.8, radius=0.62, height=0.34, rotY=2.0, kind="granite"),
        dict(x=14.4, z=12.6, radius=0.58, height=0.34, rotY=1.1, kind="warm"),
    ],
    cragOutcrops=[
        dict(x=17.6, z=-14.5, radius=1.05, height=1.9, rotY=0.5, kind="basalt"),
        dict(x=19.0, z=-12.4, radius=0.95, height=2.2, rotY=1.4, kind="basalt"),
        dict(x=16.4, z=-15.6, radius=0.85, height=1.4, rotY=2.5, kind="basalt"),
        dict(x=13.0, z=-13.8, radius=0.90, height=1.1, rotY=0.9, kind="granite"),
        dict(x=15.3, z=-9.8, radius=0.78, height=0.92, rotY=1.9, kind="granite"),
    ],
    groveStones=[
        dict(x=13.2, z=15.8, radius=0.62, height=0.45, rotY=0.4),
        dict(x=16.6, z=13.9, radius=0.68, height=0.52, rotY=1.7),
        dict(x=15.0, z=17.9, radius=0.58, height=0.42, rotY=2.6),
        dict(x=12.2, z=16.9, radius=0.72, height=0.55, rotY=0.9),
    ],
    ancientOak=dict(x=15.2, z=15.9, scale=1.62, trunkRadius=0.68, height=10.5, rotY=0.65),
)

FORAGE_SPOTS = [
    dict(index=0, id="mandrake", ingredientIndex=0, zone="undergrowth", pos=(-13.5, 0.0, -12.2), rotY=0.4),
    dict(index=1, id="newt", ingredientIndex=1, zone="marsh", pos=(-12.0, 0.0, 13.8), rotY=1.2),
    dict(index=2, id="moondust", ingredientIndex=2, zone="crag", pos=(14.6, 0.36, -11.4), rotY=0.8),
    dict(index=3, id="bluecap", ingredientIndex=3, zone="undergrowth", pos=(-15.8, 0.52, -12.4), rotY=2.1),
    dict(index=4, id="phoenix", ingredientIndex=4, zone="grove", pos=(12.6, 0.0, 13.4), rotY=0.5),
    dict(index=5, id="blacksalt", ingredientIndex=5, zone="crag", pos=(16.8, 0.0, -13.8), rotY=1.9),
    dict(index=6, id="toadslime", ingredientIndex=6, zone="marsh", pos=(-13.2, 0.24, 14.2), rotY=2.7),
    dict(index=7, id="emberroot", ingredientIndex=7, zone="grove", pos=(13.9, 0.0, 15.0), rotY=0.9),
    dict(index=8, id="mandrake", ingredientIndex=0, zone="undergrowth", pos=(-11.9, 0.0, -12.1), rotY=2.4),
    dict(index=9, id="mandrake", ingredientIndex=0, zone="undergrowth", pos=(-14.6, 0.0, -14.5), rotY=1.3),
    dict(index=10, id="mandrake", ingredientIndex=0, zone="undergrowth", pos=(-13.7, 0.0, -15.7), rotY=3.9),
    dict(index=11, id="bluecap", ingredientIndex=3, zone="undergrowth", pos=(-14.9, 0.0, -12.9), rotY=0.7),
    dict(index=12, id="bluecap", ingredientIndex=3, zone="undergrowth", pos=(-12.6, 0.44, -14.8), rotY=4.1),
    dict(index=13, id="bluecap", ingredientIndex=3, zone="undergrowth", pos=(-15.8, 0.0, -14.6), rotY=5.2),
    dict(index=14, id="toadslime", ingredientIndex=6, zone="marsh", pos=(-14.4, 0.0, 12.9), rotY=1.5),
    dict(index=15, id="toadslime", ingredientIndex=6, zone="marsh", pos=(-12.2, 0.0, 16.0), rotY=3.3),
    dict(index=16, id="toadslime", ingredientIndex=6, zone="marsh", pos=(-15.3, 0.26, 18.8), rotY=0.6),
    dict(index=17, id="newt", ingredientIndex=1, zone="marsh", pos=(-13.6, 0.28, 12.1), rotY=2.8),
    dict(index=18, id="newt", ingredientIndex=1, zone="marsh", pos=(-11.8, 0.0, 15.0), rotY=4.5),
    dict(index=19, id="newt", ingredientIndex=1, zone="marsh", pos=(-18.9, 0.0, 13.3), rotY=0.2),
    dict(index=20, id="moondust", ingredientIndex=2, zone="crag", pos=(16.3, 0.0, -11.0), rotY=2.2),
    dict(index=21, id="moondust", ingredientIndex=2, zone="crag", pos=(15.1, 0.0, -13.4), rotY=3.7),
    dict(index=22, id="moondust", ingredientIndex=2, zone="crag", pos=(17.2, 0.34, -12.8), rotY=5.1),
    dict(index=23, id="blacksalt", ingredientIndex=5, zone="crag", pos=(17.9, 0.0, -11.6), rotY=0.6),
    dict(index=24, id="blacksalt", ingredientIndex=5, zone="crag", pos=(15.7, 0.0, -14.6), rotY=2.9),
    dict(index=25, id="blacksalt", ingredientIndex=5, zone="crag", pos=(13.9, 0.0, -13.0), rotY=4.4),
    dict(index=26, id="emberroot", ingredientIndex=7, zone="grove", pos=(14.7, 0.0, 14.0), rotY=1.7),
    dict(index=27, id="emberroot", ingredientIndex=7, zone="grove", pos=(16.3, 0.0, 14.8), rotY=3.2),
    dict(index=28, id="emberroot", ingredientIndex=7, zone="grove", pos=(13.1, 0.0, 16.5), rotY=4.9),
    dict(index=29, id="phoenix", ingredientIndex=4, zone="grove", pos=(14.4, 0.34, 12.6), rotY=2.5),
    dict(index=30, id="phoenix", ingredientIndex=4, zone="grove", pos=(11.9, 0.0, 15.6), rotY=3.8),
    dict(index=31, id="phoenix", ingredientIndex=4, zone="grove", pos=(15.9, 0.0, 17.4), rotY=5.4),
]

MOON_DIR = Vector((-0.26, 0.42, -0.87)).normalized()


def mulberry32(seed):
    """Exact bit-for-bit port of shared/level.js mulberry32 PRNG."""
    s = seed & 0xFFFFFFFF

    def rand():
        nonlocal s
        s = (s + 0x6D2B79F5) & 0xFFFFFFFF
        t = ((s ^ (s >> 15)) * (1 | s)) & 0xFFFFFFFF
        t = ((t + (((t ^ (t >> 7)) * (61 | t)) & 0xFFFFFFFF)) & 0xFFFFFFFF) ^ t
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0

    return rand


def quad_bezier(p0, p1, p2, steps=14):
    pts = []
    for i in range(steps + 1):
        t = i / steps
        inv = 1.0 - t
        pts.append((
            inv * inv * p0[0] + 2.0 * inv * t * p1[0] + t * t * p2[0],
            inv * inv * p0[1] + 2.0 * inv * t * p1[1] + t * t * p2[1],
        ))
    return pts


TRAILS = [
    quad_bezier((-3.2, -3.0), (-9.2, -5.8), (-12.2, -10.8)),
    quad_bezier((3.2, -3.0), (9.8, -5.2), (13.2, -10.5)),
    quad_bezier((-3.4, 3.2), (-9.4, 7.6), (-11.8, 12.6)),
    quad_bezier((3.4, 3.2), (9.4, 7.4), (11.6, 12.2)),
    quad_bezier((-11.5, -15.5), (0.5, -20.5), (12.5, -14.8), 14),
]


def dist_to_trails(x, z):
    best = 1e9
    for poly in TRAILS:
        for i in range(len(poly) - 1):
            ax, az = poly[i]
            bx, bz = poly[i + 1]
            dx, dz = bx - ax, bz - az
            len_sq = dx * dx + dz * dz
            t = max(0.0, min(1.0, ((x - ax) * dx + (z - az) * dz) / len_sq)) if len_sq > 1e-6 else 0.0
            d = math.hypot(x - (ax + dx * t), z - (az + dz * t))
            if d < best:
                best = d
    return best


def pond_norm_dist(x, z, pad=0.0):
    nx = (x - POND["x"]) / (POND["rx"] + pad)
    nz = (z - POND["z"]) / (POND["rz"] + pad)
    return math.hypot(nx, nz)


def in_pond(x, z, pad=0.0):
    return pond_norm_dist(x, z, pad) <= 1.0


def in_any_zone_heart(x, z, scale=0.85):
    for zd in FORAGE_ZONES:
        if math.hypot(x - zd["center"][0], z - zd["center"][2]) < zd["radius"] * scale:
            return True
    return False


def near_any_forage_spot(x, z, min_dist):
    for s in FORAGE_SPOTS:
        if math.hypot(x - s["pos"][0], z - s["pos"][2]) < min_dist:
            return True
    return False


def _rf(v, n=2):
    return round(v, n)


def generate_forest_layout():
    """Exact deterministic port of generateForestLayout() in shared/level.js."""
    rand = mulberry32(0x4E16F0A3)
    trees, rocks, stumps = [], [], []

    # Signature Ancient Oak in the SE grove zone (TREES[0])
    oak = ZONE_PROPS["ancientOak"]
    trees.append(dict(
        x=oak["x"], z=oak["z"], kind="broadleaf", scale=oak["scale"], rotY=oak["rotY"],
        tiltX=0.03, tiltZ=-0.02, trunkRadius=oak["trunkRadius"], height=oak["height"],
        hueShift=0.04, perimeter=False, ancient=True,
    ))

    # 1. Interior explorable trees (radius 9.4 .. 28.8 m)
    for _ in range(2000):
        if len(trees) >= 112:
            break
        angle = rand() * math.tau
        r = math.sqrt(rand()) * (FOREST_RADIUS - 0.8)
        x = math.cos(angle) * r
        z = math.sin(angle) * r
        if r < CLEARING_RADIUS + 0.7:
            continue
        if dist_to_trails(x, z) < 2.25:
            continue
        if in_any_zone_heart(x, z, 0.78):
            continue
        if near_any_forage_spot(x, z, 2.5):
            continue
        if in_pond(x, z, 1.5):
            continue
        if any(math.hypot(x - t["x"], z - t["z"]) < 3.45 for t in trees):
            continue
        near_grove = math.hypot(x - 14.2, z - 15.0) < 11.0 or math.hypot(x + 14.5, z + 13.4) < 11.0
        kind = "pine" if rand() < (0.55 if near_grove else 0.78) else "broadleaf"
        scale = 0.82 + rand() * 0.62
        trees.append(dict(
            x=_rf(x), z=_rf(z), kind=kind, scale=_rf(scale),
            rotY=_rf(rand() * math.tau),
            tiltX=_rf((rand() - 0.5) * 0.09, 3),
            tiltZ=_rf((rand() - 0.5) * 0.09, 3),
            trunkRadius=_rf(0.34 * scale),
            height=_rf((7.8 if kind == "pine" else 6.4) * scale),
            hueShift=_rf((rand() - 0.5) * 0.14, 3),
            perimeter=False, ancient=False,
        ))

    # 2. Dense organic perimeter treeline (radius 30.2 .. 43.5 m)
    ring_specs = [
        (30.2, 33.2, 62, 1.18, 1.68),
        (34.0, 38.5, 54, 1.35, 1.92),
        (39.2, 43.5, 40, 1.50, 2.10),
    ]
    for r_min, r_max, count, s_min, s_max in ring_specs:
        for i in range(count):
            base_angle = (i / count) * math.tau
            angle = base_angle + (rand() - 0.5) * (math.tau / count) * 0.7
            r = r_min + rand() * (r_max - r_min)
            x, z = math.cos(angle) * r, math.sin(angle) * r
            scale = s_min + rand() * (s_max - s_min)
            trees.append(dict(
                x=_rf(x), z=_rf(z),
                kind="pine" if rand() < 0.88 else "broadleaf",
                scale=_rf(scale),
                rotY=_rf(rand() * math.tau),
                tiltX=_rf((rand() - 0.5) * 0.08, 3),
                tiltZ=_rf((rand() - 0.5) * 0.08, 3),
                trunkRadius=_rf(0.4 * scale),
                height=_rf(8.4 * scale),
                hueShift=_rf((rand() - 0.5) * 0.12, 3),
                perimeter=True, ancient=False,
            ))

    # 3. Interior mossy boulders
    for _ in range(900):
        if len(rocks) >= 48:
            break
        angle = rand() * math.tau
        r = 9.5 + rand() * (FOREST_RADIUS - 10.5)
        x, z = math.cos(angle) * r, math.sin(angle) * r
        if dist_to_trails(x, z) < 2.15:
            continue
        if in_any_zone_heart(x, z, 0.8):
            continue
        if near_any_forage_spot(x, z, 2.1):
            continue
        if in_pond(x, z, 0.5):
            continue
        if any((not t["perimeter"]) and math.hypot(x - t["x"], z - t["z"]) < 1.8 for t in trees):
            continue
        if any(math.hypot(x - rk["x"], z - rk["z"]) < 2.4 for rk in rocks):
            continue
        rad = 0.55 + rand() * 0.95
        rocks.append(dict(
            x=_rf(x), z=_rf(z), radius=_rf(rad),
            height=_rf(rad * (0.65 + rand() * 0.45)),
            rotY=_rf(rand() * math.tau),
            variant=int(math.floor(rand() * 3)),
            solid=rad >= 0.72,
            perimeter=False,
        ))

    # Perimeter crag boulders
    for i in range(36):
        angle = (i / 36.0) * math.tau + (rand() - 0.5) * 0.14
        r = 30.2 + rand() * 4.5
        rad = 1.2 + rand() * 1.4
        rocks.append(dict(
            x=_rf(math.cos(angle) * r), z=_rf(math.sin(angle) * r),
            radius=_rf(rad),
            height=_rf(rad * (0.75 + rand() * 0.5)),
            rotY=_rf(rand() * math.tau),
            variant=int(math.floor(rand() * 3)),
            solid=False,
            perimeter=True,
        ))

    # 4. Scattered hollow stumps outside zone hearts
    for _ in range(400):
        if len(stumps) >= 12:
            break
        angle = rand() * math.tau
        r = 9.4 + rand() * (FOREST_RADIUS - 11.2)
        x, z = math.cos(angle) * r, math.sin(angle) * r
        if dist_to_trails(x, z) < 1.9:
            continue
        if in_any_zone_heart(x, z, 0.85):
            continue
        if near_any_forage_spot(x, z, 2.0):
            continue
        if in_pond(x, z, 1.0):
            continue
        if any((not t["perimeter"]) and math.hypot(x - t["x"], z - t["z"]) < 2.2 for t in trees):
            continue
        if any(math.hypot(x - rk["x"], z - rk["z"]) < 1.9 for rk in rocks):
            continue
        if any(math.hypot(x - st["x"], z - st["z"]) < 4.5 for st in stumps):
            continue
        rad = 0.38 + rand() * 0.24
        stumps.append(dict(
            x=_rf(x), z=_rf(z), radius=_rf(rad),
            height=_rf(0.45 + rand() * 0.35),
            rotY=_rf(rand() * math.tau),
        ))

    return trees, rocks, ZONE_PROPS["stumps"] + stumps


TREES, ROCKS, STUMPS = generate_forest_layout()
random.seed(42)


def _clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else (hi if v > hi else v)


def _smoothstep(edge0, edge1, x):
    t = _clamp((x - edge0) / max(edge1 - edge0, 1e-6))
    return t * t * (3.0 - 2.0 * t)


def ground_y(x, z):
    """Exact forest terrain height: strictly y=0 on walkable playable forest, shallow recessed
    bowl under the pond, gentle enclosing Peak hills outside FOREST_RADIUS."""
    r = math.hypot(x, z)
    if r > FOREST_RADIUS + 0.8:
        t = _smoothstep(FOREST_RADIUS + 0.8, 46.5, r)
        a = math.atan2(z, x)
        ridge = 1.0 + math.sin(a * 5.0 + 0.6) * 0.28 + math.cos(a * 3.0 - 0.4) * 0.22
        return t * t * 4.0 * ridge
    dp = pond_norm_dist(x, z, pad=0.18)
    if dp < 1.0:
        bowl = 1.0 - dp * dp
        return -0.38 * (bowl ** 1.35)
    return 0.0


def P(x, y, z):
    """three.js (x, y, z) -> Blender (x, -z, y)."""
    return Vector((x, -z, y))


# ============================================================================================
# 1. SCENE RESET, COLLECTIONS & BLENDER 5.1 MATERIALS (Vertex-Color AO via ShaderNodeMix)
# ============================================================================================
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"


def collection(name, parent=None):
    c = bpy.data.collections.new(name)
    (parent or scene.collection).children.link(c)
    return c


COL_TERRAIN = collection("Forest_Terrain")
COL_FOLIAGE = collection("Forest_Foliage")
COL_LANDMARKS = collection("Forest_Landmarks")
COL_PLAY = collection("Forest_Gameplay")
COL_RENDER = collection("Render_Only")

MATS = {}


def hexrgb(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return [((v + 0.055) / 1.055) ** 2.4 if v > 0.04045 else v / 12.92 for v in c] + [1.0]


def mat(name, color, rough=0.84, emit=None, strength=0.0, metal=0.0, vcol=True, coat=0.0):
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
    if coat > 0.0:
        for cname in ("Coat Weight", "Clearcoat"):
            if cname in b.inputs:
                b.inputs[cname].default_value = coat
                break
    if emit:
        b.inputs["Emission Color"].default_value = hexrgb(emit)
        b.inputs["Emission Strength"].default_value = strength
    m.diffuse_color = rgba
    MATS[name] = m
    return m


M = dict(
    # Lush nocturnal moss turf & perimeter slope
    floor=mat("M_Forest_Floor", "#2d5646", rough=0.88),
    floorDeep=mat("M_Forest_Floor_Deep", "#21403a", rough=0.90),
    pondBed=mat("M_Pond_Bed", "#1a3040", rough=0.86),
    # Warm packed-earth trails & hearth clearing
    trail=mat("M_Trail_Earth", "#856248", rough=0.88),
    trailEdge=mat("M_Trail_Edge", "#634938", rough=0.92),
    # Clearing stones & hearth ring
    clearStone=mat("M_Clearing_Stone", "#71849c", rough=0.78),
    clearStoneLight=mat("M_Clearing_Stone_Light", "#92a6be", rough=0.74),
    hearthStone=mat("M_Hearth_Stone", "#4d4b58", rough=0.82),
    # Pines (3 Peak nocturnal evergreen tones)
    pineTeal=mat("M_Pine_Teal", "#1e585a", rough=0.82),
    pineSpruce=mat("M_Pine_Spruce", "#25604a", rough=0.82),
    pineBlue=mat("M_Pine_Blue", "#2d5b70", rough=0.80),
    # Oaks (layered Peak jade-emerald canopy puffs)
    oakLeafA=mat("M_Oak_Leaf_A", "#2e7256", rough=0.82),
    oakLeafB=mat("M_Oak_Leaf_B", "#428964", rough=0.80),
    oakElder=mat("M_Oak_Elder", "#2a6858", rough=0.82),
    # Bark, cut wood & hollow timber
    barkPine=mat("M_Bark_Pine", "#614738", rough=0.88),
    barkOak=mat("M_Bark_Oak", "#6c5443", rough=0.88),
    woodCut=mat("M_Wood_Cut", "#b5875c", rough=0.82),
    barkHollow=mat("M_Bark_Hollow", "#31241c", rough=0.94),
    # Moss, ferns, marsh reeds, lily pads & natural forest mushrooms
    moss=mat("M_Moss_Rich", "#3f844c", rough=0.86),
    mossLight=mat("M_Moss_Bright", "#60a85c", rough=0.84),
    fern=mat("M_Fern", "#3a8454", rough=0.80),
    reed=mat("M_Reed_Stalk", "#4f8052", rough=0.82),
    cattail=mat("M_Cattail", "#643e29", rough=0.90),
    lilyPad=mat("M_Lily_Pad", "#3b885c", rough=0.44),
    lilyFlower=mat("M_Lily_Flower", "#f0f2fa", rough=0.52),
    mushCapTeal=mat("M_Decor_Cap_Teal", "#4290a4", rough=0.54),
    mushCapCream=mat("M_Decor_Cap_Cream", "#cebca0", rough=0.66),
    mushStem=mat("M_Decor_Stem", "#ddd2be", rough=0.78),
    # Rocks, moonstones, basalt & volcanic stone
    boulder=mat("M_Boulder_Slate", "#60728a", rough=0.78),
    boulderLight=mat("M_Boulder_Light", "#7a8da6", rough=0.74),
    boulderWet=mat("M_Boulder_Wet", "#3e5268", rough=0.30, coat=0.35),
    moonstone=mat("M_Moonstone", "#96aecb", rough=0.68),
    moonRune=mat("M_Moonstone_Rune", "#d4eaff", rough=0.34, emit="#a6d2ff", strength=0.90, vcol=False),
    basalt=mat("M_Basalt", "#3c415a", rough=0.64),
    basaltSalt=mat("M_Basalt_Salt", "#929ab8", rough=0.54),
    volcanic=mat("M_Volcanic_Rock", "#3c343c", rough=0.76),
    volcanicWarm=mat("M_Volcanic_Warm", "#844a34", rough=0.70),
    # Reflective moonlit pond water
    pondWater=mat("M_Pond_Water", "#153258", rough=0.05, metal=0.14, coat=0.75),
    # Hearth cauldron rim, flames & preview brew
    cauldronRim=mat("M_Cauldron_Rim", "#f2ddb8", rough=0.34, metal=0.38, emit="#ffdfa0", strength=0.24, vcol=False),
    flameOuter=mat("M_Flame_Outer", "#ff6414", rough=0.22, emit="#ff5c0c", strength=5.2, vcol=False),
    flameCore=mat("M_Flame_Core", "#ffea78", rough=0.18, emit="#ffe048", strength=7.0, vcol=False),
    brewLavender=mat("M_Brew_Lavender", "#a454ff", rough=0.14, emit="#b868ff", strength=3.2, vcol=False),
    brewBubble=mat("M_Brew_Bubble", "#deb8ff", rough=0.12, emit="#d69eff", strength=3.8, vcol=False),
)


# ============================================================================================
# 2. VERTEX-COLOR AO & STYLIZED NOCTURNAL SHADING + UV PROJECTION + BUILDER
# ============================================================================================
def _hash3(x, y, z):
    n = math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453
    return n - math.floor(n)


def paint_vertex_colors(ob, mode="ground"):
    """Bake stylized Peak nocturnal AO, warm hearth bounce, and subtle moonlight lift into 'Color'."""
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
    tree_pts = [(t["x"], t["z"], 2.3 * t["scale"]) for t in TREES if not t["perimeter"]]

    for poly in me.polygons:
        fn = poly.normal
        fc = poly.center
        h1 = _hash3(round(fc.x * 1.4), round(fc.y * 1.4), round(fc.z * 1.4))
        h2 = _hash3(round(fc.x * 1.4) + 19.0, round(fc.y * 1.4) - 7.0, round(fc.z * 1.4) + 11.0)

        up_lift = 0.92 + 0.08 * fn.z
        if fn.z < -0.2:
            up_lift -= 0.14 * (-fn.z - 0.2)

        lum_j = (h1 - 0.5) * 0.08
        cool_j = (h2 - 0.5) * 0.04

        for li in poly.loop_indices:
            co = verts[loops[li].vertex_index].co
            tx, ty, tz = co.x, co.z, -co.y
            r = up_lift + lum_j - cool_j * 0.4
            g = up_lift + lum_j
            b = up_lift + lum_j + cool_j * 0.6

            d_fire = math.hypot(tx - CAULDRON[0], tz - CAULDRON[2])
            if d_fire < 9.5:
                w = (1.0 - d_fire / 9.5) ** 1.5
                r += 0.12 * w
                g += 0.05 * w
                b -= 0.04 * w

            if mode == "ground":
                for ux, uz, ur in tree_pts:
                    dx, dz = tx - ux, tz - uz
                    if abs(dx) < ur and abs(dz) < ur:
                        d = math.hypot(dx, dz)
                        if d < ur:
                            ao = 0.78 + 0.22 * (d / ur)
                            r *= ao; g *= ao; b *= ao
                            break
                dp = pond_norm_dist(tx, tz, pad=0.25)
                if dp < 1.0:
                    wet = 0.62 + 0.38 * dp
                    r *= wet * 0.92; g *= wet; b *= (wet + 0.06)
                # Subtle natural zone floor tone shifts (cool slate crag, rich moss undergrowth, warm grove)
                d_crag = math.hypot(tx - 15.8, tz + 12.6)
                if d_crag < 7.5:
                    t_c = 1.0 - d_crag / 7.5
                    r *= (1.0 - 0.06 * t_c); g *= (1.0 - 0.04 * t_c); b += 0.05 * t_c
                d_grove = math.hypot(tx - 14.2, tz - 15.0)
                if d_grove < 7.5:
                    t_g = 1.0 - d_grove / 7.5
                    r += 0.04 * t_g; g += 0.02 * t_g
                rad = math.hypot(tx, tz)
                if rad > FOREST_RADIUS:
                    s_ao = 1.0 - 0.24 * _clamp((rad - FOREST_RADIUS) / 14.0)
                    r *= s_ao; g *= s_ao; b *= (s_ao + 0.03)
            elif mode == "trail":
                edge_ao = 0.80 + 0.20 * _clamp((ty + 0.040) / 0.062)
                r *= edge_ao; g *= edge_ao; b *= edge_ao
            elif mode == "foliage":
                if ty < 1.2:
                    ao = 0.74 + 0.26 * _clamp(ty / 1.2)
                    r *= ao; g *= ao; b *= ao
                else:
                    hi = _clamp((ty - 1.5) / 9.0) * 0.14
                    r += hi * 0.6; g += hi * 0.85; b += hi * 1.15
                if fn.z < 0.0:
                    under = 0.76 + 0.24 * (1.0 + fn.z)
                    r *= under; g *= under; b *= under
            elif mode == "rock":
                if ty < 0.45:
                    ao = 0.72 + 0.28 * _clamp(ty / 0.45)
                    r *= ao; g *= ao; b *= ao
                if fn.z > 0.45:
                    r += 0.05; g += 0.06; b += 0.09
            elif mode == "pond":
                dp = pond_norm_dist(tx, tz)
                edge = _clamp(dp)
                r = 0.70 + 0.24 * edge
                g = 0.80 + 0.20 * edge
                b = 0.96 + 0.04 * edge
            elif mode == "wood":
                if ty < 0.35:
                    ao = 0.74 + 0.26 * _clamp(ty / 0.35)
                    r *= ao; g *= ao; b *= ao
            elif mode == "flora":
                ao = 0.70 + 0.30 * _clamp(ty / 0.65)
                r *= ao; g *= ao; b *= ao

            data[li].color = (_clamp(r), _clamp(g), _clamp(b), 1.0)


def uv_project(ob):
    """Box-project UVs (1 UV unit = 2 m), normalized cleanly into 0..1."""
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
            a, b_ = [(co.y, co.z), (co.x, co.z), (co.x, co.y)][ax]
            l[lay].uv = (a * 0.5, b_ * 0.5)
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


def empty(name, three_pos, coll, size=0.5):
    o = bpy.data.objects.new(name, None)
    o.location = P(*three_pos)
    o.empty_display_type = "PLAIN_AXES"
    o.empty_display_size = size
    coll.objects.link(o)
    return o


class Builder:
    """Collects stylized sculpted organic & rock geometry (in three.js coords) into one bmesh."""

    def __init__(self, name, mats):
        self.name = name
        self.mats = mats
        self.bm = bmesh.new()

    def _finish_faces(self, faces, mi):
        for f in faces:
            f.material_index = mi

    def loft(self, rings, mi=0, cap_bottom=True, cap_top=True):
        if len(rings) < 2 or len(rings[0]) < 3:
            return []
        n = len(rings[0])
        v_rings = [[self.bm.verts.new(P(*pt)) for pt in ring] for ring in rings]
        faces = []
        for k in range(len(v_rings) - 1):
            ra, rb = v_rings[k], v_rings[k + 1]
            for i in range(n):
                j = (i + 1) % n
                faces.append(self.bm.faces.new((ra[i], ra[j], rb[j], rb[i])))
        if cap_bottom:
            faces.append(self.bm.faces.new(list(reversed(v_rings[0]))))
        if cap_top:
            faces.append(self.bm.faces.new(v_rings[-1]))
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        self._finish_faces(faces, mi)
        return faces

    def loft_tip(self, rings, tip_pt, mi=0, cap_bottom=True):
        if len(rings) < 1 or len(rings[0]) < 3:
            return []
        n = len(rings[0])
        v_rings = [[self.bm.verts.new(P(*pt)) for pt in ring] for ring in rings]
        v_tip = self.bm.verts.new(P(*tip_pt))
        faces = []
        for k in range(len(v_rings) - 1):
            ra, rb = v_rings[k], v_rings[k + 1]
            for i in range(n):
                j = (i + 1) % n
                faces.append(self.bm.faces.new((ra[i], ra[j], rb[j], rb[i])))
        top_r = v_rings[-1]
        for i in range(n):
            j = (i + 1) % n
            faces.append(self.bm.faces.new((top_r[i], top_r[j], v_tip)))
        if cap_bottom:
            faces.append(self.bm.faces.new(list(reversed(v_rings[0]))))
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        self._finish_faces(faces, mi)
        return faces

    def cyl(self, c, r, h, mi=0, sides=10, r_top=None):
        rt = r if r_top is None else r_top
        res = bmesh.ops.create_cone(
            self.bm, cap_ends=True, cap_tris=False, segments=sides, radius1=r, radius2=rt, depth=h
        )
        verts = res["verts"]
        off = P(c[0], c[1], c[2]) + Vector((0, 0, h * 0.5))
        for v in verts:
            v.co = v.co + off
        faces = list({f for v in verts for f in v.link_faces})
        self._finish_faces(faces, mi)
        return faces

    def ring_flat(self, cx, cz, y0, y1, r0, r1, n, mi):
        r_lo_in, r_lo_out, r_hi_in, r_hi_out = [], [], [], []
        for i in range(n):
            a = i * math.tau / n
            ca, sa = math.cos(a), math.sin(a)
            r_lo_in.append(self.bm.verts.new(P(cx + r0 * ca, y0, cz + r0 * sa)))
            r_lo_out.append(self.bm.verts.new(P(cx + r1 * ca, y0, cz + r1 * sa)))
            r_hi_in.append(self.bm.verts.new(P(cx + r0 * ca, y1, cz + r0 * sa)))
            r_hi_out.append(self.bm.verts.new(P(cx + r1 * ca, y1, cz + r1 * sa)))
        faces = []
        for i in range(n):
            j = (i + 1) % n
            faces.append(self.bm.faces.new((r_lo_out[i], r_lo_out[j], r_hi_out[j], r_hi_out[i])))
            faces.append(self.bm.faces.new((r_hi_in[i], r_hi_in[j], r_lo_in[j], r_lo_in[i])))
            faces.append(self.bm.faces.new((r_hi_out[i], r_hi_out[j], r_hi_in[j], r_hi_in[i])))
            faces.append(self.bm.faces.new((r_lo_in[i], r_lo_in[j], r_lo_out[j], r_lo_out[i])))
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        self._finish_faces(faces, mi)

    def build(self, coll, smooth_angle=42, uv=True, vcol_mode="ground"):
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


# ============================================================================================
# 3. SCULPTED ORGANIC PRIMITIVES (Peak Pines, Oaks, Ancient Oak, Boulders, Stumps, Ferns, Reeds)
# ============================================================================================
def _rot_xz(dx, dz, ang):
    ca, sa = math.cos(ang), math.sin(ang)
    return dx * ca - dz * sa, dx * sa + dz * ca


def _apply_tilt(lx, ly, lz, tx, tz):
    return lx + ly * tz, ly, lz + ly * tx


def add_peak_boulder(b, cx, y0, cz, rx, ry, rz, rot_y=0.0, seed=1, mi_rock=0, mi_moss=None,
                     flat_top=False, sides=7):
    """Sculpted chiseled Peak-style faceted boulder with optional draped moss cap."""
    rng = random.Random(seed)
    ring_specs = [
        (-0.22, 0.94, 0.08),
        (ry * 0.38, 1.06, 0.14),
        (ry * (0.86 if flat_top else 0.78), 0.74 if flat_top else 0.56, 0.12),
    ]
    ang_offs = [rng.uniform(-0.18, 0.18) for _ in range(sides)]
    rad_scales = [rng.uniform(0.84, 1.18) for _ in range(sides)]
    rings = []
    for k, (h_off, r_mul, jit) in enumerate(ring_specs):
        ring = []
        shift_x = rng.uniform(-0.08, 0.08) * rx * k
        shift_z = rng.uniform(-0.08, 0.08) * rz * k
        for i in range(sides):
            a = i * math.tau / sides + ang_offs[i]
            rm = r_mul * rad_scales[i] * (1.0 + rng.uniform(-jit, jit))
            lx = math.cos(a) * rx * rm + shift_x
            lz = math.sin(a) * rz * rm + shift_z
            wx, wz = _rot_xz(lx, lz, rot_y)
            ly = y0 + h_off + (0.0 if (k == 0 or (flat_top and k == 2)) else rng.uniform(-0.06, 0.08) * ry)
            ring.append((cx + wx, ly, cz + wz))
        rings.append(ring)

    if flat_top:
        top_ring = [(cx + (pt[0] - cx) * 0.78, y0 + ry, cz + (pt[2] - cz) * 0.78) for pt in rings[-1]]
        rings.append(top_ring)
        b.loft(rings, mi=mi_rock, cap_bottom=True, cap_top=True)
    else:
        crest_x, crest_z = _rot_xz(rng.uniform(-0.16, 0.16) * rx, rng.uniform(-0.16, 0.16) * rz, rot_y)
        b.loft_tip(rings, (cx + crest_x, y0 + ry, cz + crest_z), mi=mi_rock, cap_bottom=True)

    if mi_moss is not None and not flat_top:
        m_rings = []
        mx_off = rng.uniform(-0.12, 0.12) * rx
        mz_off = rng.uniform(-0.12, 0.12) * rz
        for k, (rm, dh) in enumerate(((0.56, -0.05), (0.36, 0.045))):
            r_m = []
            for i in range(6):
                a = i * math.tau / 6.0 + 0.2 * k
                lr = rm * (0.88 + 0.24 * (i % 2))
                wx, wz = _rot_xz(math.cos(a) * rx * lr + mx_off, math.sin(a) * rz * lr + mz_off, rot_y)
                r_m.append((cx + wx, y0 + ry * 0.88 + dh, cz + wz))
            m_rings.append(r_m)
        b.loft(m_rings, mi=mi_moss, cap_bottom=True, cap_top=True)


def add_stylized_pine(b, x, y0, z, scale, rot_y, tilt_x, tilt_z, variant, is_perimeter,
                      mi_bark, mi_fol):
    """Sculpted Peak stylized pine: curved trunk with root flare + asymmetrical notched/drooping
    bough tiers (4 distinct archetypes, ZERO simple stacked cones!)."""
    rng = random.Random(int(round(x * 73 + z * 131 + variant * 19)))
    if variant == 0:
        h_mul, w_mul, bend = 1.08, 0.90, 0.18
        tiers = 5
    elif variant == 1:
        h_mul, w_mul, bend = 0.96, 1.05, 0.42
        tiers = 4
    elif variant == 2:
        h_mul, w_mul, bend = 0.92, 1.18, 0.14
        tiers = 5
    else:
        h_mul, w_mul, bend = 1.02, 0.98, 0.30
        tiers = 4

    total_h = (8.2 if is_perimeter else 7.6) * scale * h_mul
    r_base = (0.36 if is_perimeter else 0.33) * scale
    bend_dir = rot_y + rng.uniform(-0.8, 0.8)
    bdx, bdz = math.cos(bend_dir) * bend * scale, math.sin(bend_dir) * bend * scale

    def spine(t):
        s = math.sin(t * math.pi)
        lx = bdx * (t * 0.7 + s * 0.45)
        lz = bdz * (t * 0.7 + s * 0.45)
        ly = -0.30 + t * (total_h * 0.86 + 0.30)
        lx, ly, lz = _apply_tilt(lx, ly, lz, tilt_x, tilt_z)
        return x + lx, y0 + ly, z + lz

    t_sides = 4 if is_perimeter else 5
    trunk_rings = []
    for t, r_fac in ((0.0, 1.38), (0.28, 0.82), (0.94, 0.18)):
        sx, sy, sz = spine(t)
        ring = []
        for i in range(t_sides):
            a = rot_y + i * math.tau / t_sides
            flare = 1.18 if (t == 0.0 and i % 2 == 0) else 1.0
            rr = r_base * r_fac * flare
            ring.append((sx + math.cos(a) * rr, sy, sz + math.sin(a) * rr))
        trunk_rings.append(ring)
    b.loft(trunk_rings, mi=mi_bark, cap_bottom=True, cap_top=True)

    n_pts = 6 if is_perimeter else 8
    start_t = 0.25 if variant == 1 else 0.19
    if is_perimeter:
        tiers = 3
    for k in range(tiers):
        u = k / max(tiers - 1, 1)
        t_bot = start_t + u * (0.72 - start_t)
        t_top = min(1.0, t_bot + (0.30 - 0.04 * u))
        bx_, by_, bz_ = spine(t_bot)
        tx_, ty_, tz_ = spine(t_top)
        if k == tiers - 1:
            ty_ = y0 + total_h

        tier_r = (2.15 * (1.0 - 0.64 * u) + 0.30) * scale * w_mul
        asym_a = rot_y + k * 1.18 + rng.uniform(-0.30, 0.30)
        droop_base = (0.36 - 0.16 * u) * scale

        r_collar = max(0.14, r_base * (0.72 - 0.45 * u))
        collar_ring, skirt_ring = [], []
        for i in range(n_pts):
            a = asym_a + i * math.tau / n_pts
            is_tip = (i % 2 == 0)
            rad_mul = rng.uniform(0.98, 1.22) if is_tip else rng.uniform(0.54, 0.70)
            wind_push = 1.0 + (0.18 if variant == 1 else 0.09) * math.cos(a - bend_dir)
            rr = tier_r * rad_mul * wind_push
            droop = droop_base * (1.18 if is_tip else 0.30) * rng.uniform(0.85, 1.25)
            collar_ring.append((bx_ + math.cos(a) * r_collar, by_ + 0.12 * scale, bz_ + math.sin(a) * r_collar))
            skirt_ring.append((bx_ + math.cos(a) * rr, by_ - droop, bz_ + math.sin(a) * rr))

        if k == tiers - 1:
            tip_off_x = math.cos(bend_dir) * 0.12 * scale
            tip_off_z = math.sin(bend_dir) * 0.12 * scale
            b.loft_tip([collar_ring, skirt_ring], (tx_ + tip_off_x, ty_, tz_ + tip_off_z),
                       mi=mi_fol, cap_bottom=False)
        else:
            tr_r = tier_r * 0.22
            top_ring = [
                (tx_ + math.cos(asym_a + i * math.tau / n_pts) * tr_r, ty_,
                 tz_ + math.sin(asym_a + i * math.tau / n_pts) * tr_r)
                for i in range(n_pts)
            ]
            b.loft([collar_ring, skirt_ring, top_ring], mi=mi_fol, cap_bottom=False, cap_top=True)


def add_canopy_lobe(b, cx, cy, cz, rx, ry, rz, rot_y, seed, mi_fol, sides=6):
    rng = random.Random(seed)
    rings = []
    profile = [(-ry * 0.62, 0.56), (-ry * 0.15, 1.02), (ry * 0.48, 0.80)]
    ang_j = [rng.uniform(-0.14, 0.14) for _ in range(sides)]
    rad_j = [rng.uniform(0.88, 1.14) for _ in range(sides)]
    for dy, rm in profile:
        ring = []
        for i in range(sides):
            a = rot_y + i * math.tau / sides + ang_j[i]
            rr = rm * rad_j[i]
            ring.append((
                cx + math.cos(a) * rx * rr,
                cy + dy + rng.uniform(-0.08, 0.08) * ry,
                cz + math.sin(a) * rz * rr,
            ))
        rings.append(ring)
    b.loft_tip(
        rings,
        (cx + rng.uniform(-0.14, 0.14) * rx, cy + ry * 0.96, cz + rng.uniform(-0.14, 0.14) * rz),
        mi=mi_fol,
        cap_bottom=True,
    )


def add_stylized_oak(b, x, y0, z, scale, rot_y, tilt_x, tilt_z, is_perimeter,
                     mi_bark, mi_leaf_a, mi_leaf_b):
    rng = random.Random(int(round(x * 89 + z * 53 + scale * 100)))
    h = (6.6 if is_perimeter else 6.1) * scale
    r0 = (0.38 if is_perimeter else 0.34) * scale
    bend_a = rot_y + rng.uniform(-0.6, 0.6)
    bdx, bdz = math.cos(bend_a) * 0.35 * scale, math.sin(bend_a) * 0.35 * scale

    fork_y = h * 0.54
    t_rings = []
    for k, (fy, rf, off) in enumerate(((-0.28, 1.38, 0.0), (fork_y * 0.35, 0.92, 0.35), (fork_y, 0.68, 1.0))):
        lx, ly, lz = _apply_tilt(bdx * off, fy, bdz * off, tilt_x, tilt_z)
        ring = []
        for i in range(5):
            a = rot_y + i * math.tau / 5.0
            rr = r0 * rf * (1.16 if k == 0 and i % 2 == 0 else 1.0)
            ring.append((x + lx + math.cos(a) * rr, y0 + ly, z + lz + math.sin(a) * rr))
        t_rings.append(ring)
    b.loft(t_rings, mi=mi_bark, cap_bottom=True, cap_top=True)

    n_limbs = 2 if is_perimeter else 3
    fx, fy_w, fz = x + bdx, y0 + fork_y, z + bdz
    for k in range(n_limbs):
        la = rot_y + k * (math.tau / n_limbs) + rng.uniform(-0.3, 0.3)
        reach = (1.35 + rng.uniform(0.0, 0.55)) * scale
        rise = (1.55 + rng.uniform(0.0, 0.65)) * scale
        ex, ey, ez = fx + math.cos(la) * reach, fy_w + rise, fz + math.sin(la) * reach
        l_rings = []
        for t, rr in ((0.0, r0 * 0.54), (0.55, r0 * 0.36), (1.0, r0 * 0.20)):
            px = fx + (ex - fx) * t
            py = fy_w + (ey - fy_w) * t - 0.14 * scale * math.sin(t * math.pi)
            pz = fz + (ez - fz) * t
            l_rings.append([
                (px + math.cos(la + i * math.tau / 4.0) * rr, py, pz + math.sin(la + i * math.tau / 4.0) * rr)
                for i in range(4)
            ])
        b.loft(l_rings, mi=mi_bark, cap_bottom=False, cap_top=True)
        mi_l = mi_leaf_a if k % 2 == 0 else mi_leaf_b
        pr = (1.55 + rng.uniform(-0.18, 0.25)) * scale
        add_canopy_lobe(b, ex, ey + 0.35 * scale, ez, pr, pr * 0.72, pr * 0.94, la,
                        int(x * 17 + z * 31 + k * 7), mi_l, sides=6)

    cr = (1.90 if is_perimeter else 1.75) * scale
    add_canopy_lobe(b, fx + bdx * 0.3, fy_w + 2.15 * scale, fz + bdz * 0.3,
                    cr, cr * 0.76, cr * 0.96, rot_y + 0.5, int(x * 41 + z * 19), mi_leaf_a, sides=7)
    if not is_perimeter:
        sa = rot_y + 2.3
        sr = 1.25 * scale
        add_canopy_lobe(b, fx + math.cos(sa) * 1.45 * scale, fy_w + 1.10 * scale,
                        fz + math.sin(sa) * 1.45 * scale, sr, sr * 0.68, sr * 0.92,
                        sa, int(x * 61 + z * 23), mi_leaf_b, sides=6)


def add_ancient_elder_oak(b, x, z, rot_y, trunk_r, height, mi_bark, mi_leaf_a, mi_leaf_b, mi_moss):
    """Heroic gnarled Ancient Oak (exact ZONE_PROPS.ancientOak in SE Grove): twisted fluted trunk,
    6 sinuous surface roots bursting from the soil, 4 sweeping ancient boughs, 9 Peak canopy clouds."""
    rng = random.Random(int(round(x * 101 + z * 37)))
    y0 = ground_y(x, z)
    r0 = trunk_r
    sc = height / 9.8

    # 1. Twisted flared ancient trunk (7 sides, 5 rings)
    trunk_rings = []
    for k, (t, rf, twist, ox, oz) in enumerate((
        (0.00, 1.48, 0.00, 0.0, 0.0),
        (0.18, 1.06, 0.24, 0.16 * sc, -0.09 * sc),
        (0.45, 0.84, 0.52, 0.34 * sc, 0.14 * sc),
        (0.74, 0.66, 0.78, 0.22 * sc, 0.26 * sc),
        (1.00, 0.48, 0.96, 0.12 * sc, 0.20 * sc),
    )):
        ly = -0.35 + t * (height * 0.58 + 0.35)
        ring = []
        for i in range(7):
            a = rot_y + twist + i * math.tau / 7.0
            flute = 1.18 if (k <= 1 and i % 2 == 0) else (0.90 if k <= 1 else 1.0)
            rr = r0 * rf * flute
            ring.append((x + ox + math.cos(a) * rr, y0 + ly, z + oz + math.sin(a) * rr))
        trunk_rings.append(ring)
    b.loft(trunk_rings, mi=mi_bark, cap_bottom=True, cap_top=True)

    # 2. 6 thick gnarled buttress roots erupting cleanly out of the ground
    for k in range(6):
        ra = rot_y + k * math.tau / 6.0 + rng.uniform(-0.18, 0.18)
        r_len = (2.2 + rng.uniform(0.0, 0.85)) * sc
        r_rings = []
        for t, rad, ry_h in (
            (0.00, 0.30 * sc, 1.02 * sc),
            (0.32, 0.24 * sc, 0.48 * sc),
            (0.68, 0.17 * sc, 0.12 * sc),
            (1.00, 0.10 * sc, -0.24),
        ):
            bend = math.sin(t * math.pi) * 0.24 * sc * (1 if k % 2 == 0 else -1)
            px = x + math.cos(ra) * (r0 * 0.68 + r_len * t) - math.sin(ra) * bend
            pz = z + math.sin(ra) * (r0 * 0.68 + r_len * t) + math.cos(ra) * bend
            py = ground_y(px, pz) + ry_h
            ring = []
            for i in range(5):
                ca = i * math.tau / 5.0
                sx = -math.sin(ra) * math.cos(ca) * rad
                sz = math.cos(ra) * math.cos(ca) * rad
                sy = math.sin(ca) * rad * 0.85
                ring.append((px + sx, py + sy, pz + sz))
            r_rings.append(ring)
        b.loft(r_rings, mi=mi_bark, cap_bottom=True, cap_top=True)

    # 3. 4 heavy sweeping ancient boughs + 9 layered Peak canopy clusters
    fx, fy, fz = x + 0.15 * sc, y0 + height * 0.54, z + 0.20 * sc
    for k in range(4):
        la = rot_y + k * math.tau / 4.0 + 0.35 + rng.uniform(-0.16, 0.16)
        reach = (2.7 + rng.uniform(0.0, 0.7)) * sc
        rise = (2.1 + rng.uniform(0.0, 0.65)) * sc
        ex, ey, ez = fx + math.cos(la) * reach, fy + rise, fz + math.sin(la) * reach
        l_rings = []
        for t, rad in ((0.0, 0.34 * sc), (0.45, 0.24 * sc), (0.85, 0.15 * sc), (1.0, 0.09 * sc)):
            px = fx + (ex - fx) * t
            py = fy + (ey - fy) * t + 0.34 * sc * math.sin(t * math.pi)
            pz = fz + (ez - fz) * t
            l_rings.append([
                (px + math.cos(la + i * math.tau / 5.0) * rad, py, pz + math.sin(la + i * math.tau / 5.0) * rad)
                for i in range(5)
            ])
        b.loft(l_rings, mi=mi_bark, cap_bottom=False, cap_top=True)

        pr = (2.15 + rng.uniform(-0.15, 0.25)) * sc
        add_canopy_lobe(b, ex, ey + 0.48 * sc, ez, pr, pr * 0.68, pr * 0.94,
                        la, 900 + k * 13, mi_leaf_a if k % 2 == 0 else mi_leaf_b, sides=7)
        mx_ = fx + (ex - fx) * 0.62 - math.sin(la) * 0.85 * sc
        mz_ = fz + (ez - fz) * 0.62 + math.cos(la) * 0.85 * sc
        sr = 1.52 * sc
        add_canopy_lobe(b, mx_, fy + rise * 0.86, mz_, sr, sr * 0.66, sr * 0.92,
                        la + 0.9, 950 + k * 17, mi_leaf_b if k % 2 == 0 else mi_leaf_a, sides=6)

    cr = 2.75 * sc
    add_canopy_lobe(b, fx, fy + 3.15 * sc, fz, cr, cr * 0.74, cr * 0.95, rot_y, 999, mi_leaf_a, sides=7)
    add_canopy_lobe(b, fx + 0.42 * sc, y0 + 1.15 * sc, fz - 0.32 * sc,
                    0.56 * sc, 0.28 * sc, 0.48 * sc, rot_y, 987, mi_moss, sides=5)


def add_stump(b, cx, y0, cz, radius, height, rot_y, mi_bark, mi_cut, mi_hollow, hollow=True, sides=8):
    rng = random.Random(int(round(cx * 59 + cz * 83)))
    rings = []
    for k, (dy, rm) in enumerate(((-0.22, 1.38), (height * 0.28, 1.02), (height * 0.85, 0.94), (height, 0.90))):
        ring = []
        for i in range(sides):
            a = rot_y + i * math.tau / sides
            flute = (1.16 if i % 2 == 0 else 0.88) if k == 0 else (1.04 if i % 2 == 0 else 0.96)
            rr = radius * rm * flute * rng.uniform(0.95, 1.05)
            ring.append((cx + math.cos(a) * rr, y0 + dy, cz + math.sin(a) * rr))
        rings.append(ring)
    b.loft(rings, mi=mi_bark, cap_bottom=True, cap_top=not hollow)

    if hollow:
        outer_r = rings[-1]
        inner_r = [(cx + (pt[0] - cx) * 0.64, y0 + height + 0.006, cz + (pt[2] - cz) * 0.64) for pt in outer_r]
        deep_r = [(cx + (pt[0] - cx) * 0.48, y0 + max(0.08, height - 0.22), cz + (pt[2] - cz) * 0.48) for pt in outer_r]
        b.loft([outer_r, inner_r], mi=mi_cut, cap_bottom=False, cap_top=False)
        b.loft([inner_r, deep_r], mi=mi_hollow, cap_bottom=False, cap_top=True)


def add_fallen_log(b, cx, y0, cz, length, radius, rot_y, mi_bark, mi_cut, mi_moss=None,
                   chocks=False, hollow=False):
    sides = 8
    dx, dz = math.cos(rot_y), math.sin(rot_y)
    nx, nz = -dz, dx
    n_seg = 4
    rings = []
    for k in range(n_seg + 1):
        u = (k / n_seg) - 0.5
        s = u * length
        taper = 1.0 + 0.08 * u
        bend = math.sin(u * math.pi) * 0.05 * length
        ring = []
        for i in range(sides):
            a = i * math.tau / sides
            groove = 1.0 + (0.04 if i % 2 == 0 else -0.03)
            rr = radius * taper * groove
            px = cx + dx * s + nx * (math.cos(a) * rr + bend)
            pz = cz + dz * s + nz * (math.cos(a) * rr + bend)
            py = y0 + radius * 0.88 + math.sin(a) * rr
            ring.append((px, py, pz))
        rings.append(ring)

    b.loft(rings, mi=mi_bark, cap_bottom=False, cap_top=False)

    for end_idx, sign in ((0, -1.0), (-1, 1.0)):
        r_end = rings[end_idx]
        c_end = (cx + dx * (sign * length * 0.5), y0 + radius * 0.88, cz + dz * (sign * length * 0.5))
        r_in = [
            (
                c_end[0] + (pt[0] - c_end[0]) * 0.78 + dx * sign * 0.025,
                c_end[1] + (pt[1] - c_end[1]) * 0.78,
                c_end[2] + (pt[2] - c_end[2]) * 0.78 + dz * sign * 0.025,
            )
            for pt in r_end
        ]
        if hollow and end_idx == 0:
            r_deep = [
                (
                    c_end[0] + (pt[0] - c_end[0]) * 0.52 - dx * sign * 0.35,
                    c_end[1] + (pt[1] - c_end[1]) * 0.52,
                    c_end[2] + (pt[2] - c_end[2]) * 0.52 - dz * sign * 0.35,
                )
                for pt in r_end
            ]
            b.loft([r_end, r_in], mi=mi_cut, cap_bottom=False, cap_top=False)
            b.loft([r_in, r_deep], mi=mi_bark, cap_bottom=False, cap_top=True)
        else:
            b.loft([r_end, r_in], mi=mi_cut, cap_bottom=False, cap_top=True)

    if chocks:
        for u in (-0.32, 0.32):
            px, pz = cx + dx * (u * length), cz + dz * (u * length)
            add_peak_boulder(b, px, y0, pz, radius * 0.95, radius * 0.58, radius * 1.15,
                             rot_y, seed=int(px * 31 + pz * 17), mi_rock=mi_bark, sides=6)

    if mi_moss is not None:
        for u in (-0.18, 0.22):
            mx_, mz_ = cx + dx * (u * length), cz + dz * (u * length)
            add_canopy_lobe(b, mx_, y0 + radius * 1.78, mz_,
                            radius * 0.95, radius * 0.34, radius * 0.80,
                            rot_y, seed=int(mx_ * 43 + mz_ * 29), mi_fol=mi_moss, sides=5)


def add_fern_cluster(b, cx, y0, cz, scale, rot_y, mi_fern, n_fronds=5):
    rng = random.Random(int(round(cx * 71 + cz * 97)))
    for k in range(n_fronds):
        a = rot_y + k * math.tau / n_fronds + rng.uniform(-0.22, 0.22)
        flen = (0.68 + rng.uniform(-0.10, 0.16)) * scale
        fh = (0.44 + rng.uniform(-0.08, 0.14)) * scale
        fw = 0.18 * scale
        dx, dz = math.cos(a), math.sin(a)
        nx, nz = -dz, dx
        v0 = b.bm.verts.new(P(cx + dx * 0.04, y0 - 0.02, cz + dz * 0.04))
        v1l = b.bm.verts.new(P(cx + dx * flen * 0.36 - nx * fw * 0.85, y0 + fh * 0.62, cz + dz * flen * 0.36 - nz * fw * 0.85))
        v1c = b.bm.verts.new(P(cx + dx * flen * 0.36, y0 + fh * 0.56, cz + dz * flen * 0.36))
        v1r = b.bm.verts.new(P(cx + dx * flen * 0.36 + nx * fw * 0.85, y0 + fh * 0.62, cz + dz * flen * 0.36 + nz * fw * 0.85))
        v2l = b.bm.verts.new(P(cx + dx * flen * 0.72 - nx * fw, y0 + fh * 0.88, cz + dz * flen * 0.72 - nz * fw))
        v2c = b.bm.verts.new(P(cx + dx * flen * 0.72, y0 + fh * 0.80, cz + dz * flen * 0.72))
        v2r = b.bm.verts.new(P(cx + dx * flen * 0.72 + nx * fw, y0 + fh * 0.88, cz + dz * flen * 0.72 + nz * fw))
        v3 = b.bm.verts.new(P(cx + dx * flen, y0 + fh * 0.54, cz + dz * flen))
        fs = [
            b.bm.faces.new((v0, v1l, v1c)),
            b.bm.faces.new((v0, v1c, v1r)),
            b.bm.faces.new((v1l, v2l, v2c, v1c)),
            b.bm.faces.new((v1c, v2c, v2r, v1r)),
            b.bm.faces.new((v2l, v3, v2c)),
            b.bm.faces.new((v2c, v3, v2r)),
        ]
        bmesh.ops.recalc_face_normals(b.bm, faces=fs)
        b._finish_faces(fs, mi_fern)


def add_reed_stalk(b, cx, y0, cz, height, lean_a, lean_amt, mi_reed, mi_cattail=None):
    dx, dz = math.cos(lean_a), math.sin(lean_a)
    rings = []
    for t, rr in ((0.0, 0.032), (0.48, 0.022), (0.86, 0.014)):
        ox, oz = dx * lean_amt * (t * t), dz * lean_amt * (t * t)
        py = y0 - 0.08 + t * (height + 0.08)
        rings.append([
            (cx + ox + math.cos(i * math.tau / 4.0) * rr, py, cz + oz + math.sin(i * math.tau / 4.0) * rr)
            for i in range(4)
        ])
    b.loft_tip(rings, (cx + dx * lean_amt, y0 + height, cz + dz * lean_amt), mi=mi_reed, cap_bottom=False)
    if mi_cattail is not None:
        t0, t1 = 0.66, 0.88
        c_rings = []
        for t, rr in ((t0, 0.024), (t0 + 0.04, 0.052), (t1 - 0.04, 0.050), (t1, 0.022)):
            ox, oz = dx * lean_amt * (t * t), dz * lean_amt * (t * t)
            py = y0 - 0.08 + t * (height + 0.08)
            c_rings.append([
                (cx + ox + math.cos(i * math.tau / 5.0) * rr, py, cz + oz + math.sin(i * math.tau / 5.0) * rr)
                for i in range(5)
            ])
        b.loft(c_rings, mi=mi_cattail, cap_bottom=True, cap_top=True)


def add_lily_pad(b, cx, y_water, cz, radius, rot_y, mi_pad, mi_flower=None):
    y_bot = y_water + 0.018
    y_top = y_water + 0.036
    n_arc = 10
    gap = 0.42
    pts_top = [b.bm.verts.new(P(cx, y_top, cz))]
    pts_bot = [b.bm.verts.new(P(cx, y_bot, cz))]
    for i in range(n_arc + 1):
        a = rot_y + gap * 0.5 + (i / n_arc) * (math.tau - gap)
        rr = radius * (0.96 + 0.06 * math.sin(i * 1.7))
        px, pz = cx + math.cos(a) * rr, cz + math.sin(a) * rr
        pts_top.append(b.bm.verts.new(P(px, y_top + 0.008, pz)))
        pts_bot.append(b.bm.verts.new(P(px, y_bot, pz)))
    fs = []
    for i in range(1, n_arc + 1):
        fs.append(b.bm.faces.new((pts_top[0], pts_top[i], pts_top[i + 1])))
        fs.append(b.bm.faces.new((pts_bot[i + 1], pts_bot[i], pts_bot[0])))
        fs.append(b.bm.faces.new((pts_top[i], pts_bot[i], pts_bot[i + 1], pts_top[i + 1])))
    bmesh.ops.recalc_face_normals(b.bm, faces=fs)
    b._finish_faces(fs, mi_pad)

    if mi_flower is not None:
        for k in range(6):
            a = rot_y + k * math.tau / 6.0
            dx, dz = math.cos(a), math.sin(a)
            nx, nz = -dz, dx
            p0 = b.bm.verts.new(P(cx + dx * 0.02, y_top + 0.01, cz + dz * 0.02))
            p1 = b.bm.verts.new(P(cx + dx * 0.09 - nx * 0.045, y_top + 0.075, cz + dz * 0.09 - nz * 0.045))
            p2 = b.bm.verts.new(P(cx + dx * 0.16, y_top + 0.105, cz + dz * 0.16))
            p3 = b.bm.verts.new(P(cx + dx * 0.09 + nx * 0.045, y_top + 0.075, cz + dz * 0.09 + nz * 0.045))
            pf = b.bm.faces.new((p0, p1, p2, p3))
            bmesh.ops.recalc_face_normals(b.bm, faces=[pf])
            pf.material_index = mi_flower


def add_woodland_mushroom(b, cx, y0, cz, scale, tilt_a, mi_stem, mi_cap):
    dx, dz = math.cos(tilt_a) * 0.06 * scale, math.sin(tilt_a) * 0.06 * scale
    h = 0.28 * scale
    s_rings = []
    for t, rr in ((0.0, 0.045 * scale), (0.55, 0.032 * scale), (1.0, 0.026 * scale)):
        px, py, pz = cx + dx * t, y0 - 0.02 + t * (h + 0.02), cz + dz * t
        s_rings.append([(px + math.cos(i * math.tau / 5.0) * rr, py, pz + math.sin(i * math.tau / 5.0) * rr) for i in range(5)])
    b.loft(s_rings, mi=mi_stem, cap_bottom=True, cap_top=True)
    tx, ty, tz = cx + dx, y0 + h, cz + dz
    cr = 0.14 * scale
    c_rings = [
        [(tx + math.cos(i * math.tau / 6.0) * cr * 0.35, ty - 0.015 * scale, tz + math.sin(i * math.tau / 6.0) * cr * 0.35) for i in range(6)],
        [(tx + math.cos(i * math.tau / 6.0) * cr, ty, tz + math.sin(i * math.tau / 6.0) * cr) for i in range(6)],
        [(tx + math.cos(i * math.tau / 6.0) * cr * 0.68, ty + 0.075 * scale, tz + math.sin(i * math.tau / 6.0) * cr * 0.68) for i in range(6)],
    ]
    b.loft_tip(c_rings, (tx, ty + 0.115 * scale, tz), mi=mi_cap, cap_bottom=False)


# ============================================================================================
# 4. BUILD Forest_Ground (non-uniform watertight grid, y=0 playable, smooth pond & outer hills)
# ============================================================================================
def _axis_ticks(lo, hi, fine_lo, fine_hi, coarse_step=2.25, fine_step=0.80):
    ticks = []
    v = lo
    while v < fine_lo - 0.4:
        ticks.append(v)
        v += coarse_step
    v = fine_lo
    while v <= fine_hi + 1e-4:
        ticks.append(v)
        v += fine_step
    v = fine_hi + coarse_step * 0.75
    while v <= hi + 1e-4:
        ticks.append(v)
        v += coarse_step
    return ticks


ground = Builder("Forest_Ground", [M["floor"], M["floorDeep"], M["pondBed"]])
xs = _axis_ticks(-50.0, 50.0, POND["x"] - 4.8, POND["x"] + 4.8)
zs = _axis_ticks(-50.0, 50.0, POND["z"] - 4.0, POND["z"] + 4.0)
grid_v = {}
MAX_R = 50.5
for ix, gx in enumerate(xs):
    for iz, gz in enumerate(zs):
        r = math.hypot(gx, gz)
        if r <= MAX_R + 2.4:
            gx_c, gz_c = (gx * (MAX_R / r), gz * (MAX_R / r)) if r > MAX_R else (gx, gz)
            grid_v[(ix, iz)] = ground.bm.verts.new(P(gx_c, ground_y(gx_c, gz_c), gz_c))

g_faces = []
for ix in range(len(xs) - 1):
    for iz in range(len(zs) - 1):
        keys = ((ix, iz), (ix + 1, iz), (ix + 1, iz + 1), (ix, iz + 1))
        if all(k in grid_v for k in keys):
            mx = 0.5 * (xs[ix] + xs[ix + 1])
            mz = 0.5 * (zs[iz] + zs[iz + 1])
            f = ground.bm.faces.new([grid_v[k] for k in keys])
            if pond_norm_dist(mx, mz, pad=0.12) < 1.0:
                f.material_index = 2
            elif math.hypot(mx, mz) > FOREST_RADIUS + 1.0:
                f.material_index = 1
            else:
                f.material_index = 0
            g_faces.append(f)

bmesh.ops.recalc_face_normals(ground.bm, faces=g_faces)
ground.build(COL_TERRAIN, smooth_angle=50, vcol_mode="ground")


# ============================================================================================
# 5. BUILD Forest_Trails (unified SDF mesh: ZERO self-overlap, ZERO coplanar faces with y=0!)
# ============================================================================================
def _smin(a, b_, k=0.95):
    h = max(k - abs(a - b_), 0.0) / k
    return min(a, b_) - h * h * k * 0.25


def trail_sdf(x, z):
    """Negative inside packed-earth clearing & 4 winding quadrant trails + north loop."""
    a = math.atan2(z, x)
    clear_r = 4.65 + 0.32 * math.sin(3.0 * a + 0.4) + 0.20 * math.cos(5.0 * a - 0.6)
    d = math.hypot(x, z) - clear_r

    w_var = 1.24 + 0.14 * math.sin(x * 0.33 + z * 0.27)
    d_tr = dist_to_trails(x, z) - w_var
    d = _smin(d, d_tr, 0.95)

    # Gentle organic earth openings where trails fade into each of the 4 natural zones
    for zd in FORAGE_ZONES:
        zx, _, zz = zd["center"]
        d = _smin(d, math.hypot(x - zx, z - zz) - 1.9, 0.85)

    d_pond_clear = (1.08 - pond_norm_dist(x, z, pad=0.15)) * 2.8
    return max(d, d_pond_clear)


trails = Builder("Forest_Trails", [M["trail"], M["trailEdge"]])
t_step = 0.64
t_min, t_max = -23.0, 23.0
nt = int(round((t_max - t_min) / t_step))
t_coords = [t_min + i * t_step for i in range(nt + 1)]
sdf_grid = [[trail_sdf(t_coords[ix], t_coords[iz]) for iz in range(nt + 1)] for ix in range(nt + 1)]

BAND = 0.34
t_verts = {}


def _get_trail_vert(ix, iz):
    key = (ix, iz)
    if key in t_verts:
        return t_verts[key]
    px, pz = t_coords[ix], t_coords[iz]
    d = sdf_grid[ix][iz]
    if d > BAND * 0.65:
        for _ in range(3):
            eps = 0.14
            gx = (trail_sdf(px + eps, pz) - trail_sdf(px - eps, pz)) / (2.0 * eps)
            gz = (trail_sdf(px, pz + eps) - trail_sdf(px, pz - eps)) / (2.0 * eps)
            gl = math.hypot(gx, gz)
            if gl > 1e-4:
                step_d = max(-0.36, min(0.36, (BAND - d) / gl))
                px += (gx / gl) * step_d
                pz += (gz / gl) * step_d
                d = trail_sdf(px, pz)
    if d <= 0.0:
        py = 0.022
    else:
        u = _clamp(d / BAND)
        py = 0.022 * (1.0 - u) - 0.055 * u
    v = trails.bm.verts.new(P(px, py, pz))
    t_verts[key] = v
    return v


t_faces = []
for ix in range(nt):
    for iz in range(nt):
        ds = (sdf_grid[ix][iz], sdf_grid[ix + 1][iz], sdf_grid[ix + 1][iz + 1], sdf_grid[ix][iz + 1])
        if min(ds) < 0.06:
            f = trails.bm.faces.new((
                _get_trail_vert(ix, iz), _get_trail_vert(ix + 1, iz),
                _get_trail_vert(ix + 1, iz + 1), _get_trail_vert(ix, iz + 1),
            ))
            f.material_index = 1 if max(ds) > 0.06 else 0
            t_faces.append(f)

bmesh.ops.recalc_face_normals(trails.bm, faces=t_faces)
trails.build(COL_TERRAIN, smooth_angle=55, vcol_mode="trail")


# ============================================================================================
# 6. BUILD Forest_Clearing_Stones (hearth stone ring, stepping flagstones, mossy clearing border)
# ============================================================================================
cstones = Builder(
    "Forest_Clearing_Stones",
    [M["hearthStone"], M["clearStone"], M["clearStoneLight"], M["moss"], M["mossLight"]],
)

# 6a. Inner hearth stone ring around FirePit (r = 1.08..1.30 m)
for k in range(14):
    a = k * math.tau / 14.0 + (0.06 if k % 2 else -0.05)
    rr = 1.12 + (0.06 if k % 3 == 0 else 0.0)
    sx, sz = math.cos(a) * rr, math.sin(a) * rr
    add_peak_boulder(
        cstones, sx, 0.0, sz,
        rx=0.24 + (k % 3) * 0.03,
        ry=0.16 + (k % 4) * 0.032,
        rz=0.19 + ((k + 1) % 3) * 0.025,
        rot_y=a + 0.4, seed=200 + k,
        mi_rock=0 if k % 3 != 0 else 1,
        mi_moss=3 if k % 4 == 0 else None,
        sides=6,
    )

# 6b. Chamfered flat-topped clearing flagstones (y_top = +0.042 m -> cleanly proud of trails at +0.022 m)
flag_specs = [
    (-2.3, 3.1, 0.56, 0.42, 0.4), (2.4, 3.0, 0.54, 0.40, -0.5),
    (-3.2, -1.6, 0.52, 0.44, 1.1), (3.1, -1.8, 0.58, 0.42, -0.9),
    (-1.2, -3.5, 0.62, 0.44, 0.2), (1.3, -3.4, 0.56, 0.40, -0.3),
    (-0.4, 3.5, 0.64, 0.46, 0.1), (0.9, 3.8, 0.52, 0.38, -0.4),
    (-3.4, 1.4, 0.50, 0.38, 0.7), (3.5, 1.2, 0.54, 0.42, -0.8),
    (-2.6, -2.9, 0.46, 0.36, 0.5), (2.7, -2.7, 0.48, 0.36, -0.6),
]
for idx, (fx, fz, frx, frz, fyaw) in enumerate(flag_specs):
    add_peak_boulder(
        cstones, fx, 0.0, fz, rx=frx, ry=0.042, rz=frz, rot_y=fyaw,
        seed=300 + idx, mi_rock=1 if idx % 2 == 0 else 2, flat_top=True, sides=6,
    )

# 6c. Mossy outer clearing border stones (r = 7.4..8.6 m, cleanly off all trails, spawn & camp logs)
for k in range(28):
    a = k * math.tau / 28.0 + 0.11
    rr = 7.5 + (k % 3) * 0.42
    sx, sz = math.cos(a) * rr, math.sin(a) * rr
    if dist_to_trails(sx, sz) < 1.95:
        continue
    if abs(sx) < 2.8 and 3.4 < sz < 7.8:
        continue
    if any(math.hypot(sx - lg["x"], sz - lg["z"]) < 1.9 for lg in CAMP_LOGS):
        continue
    sz_rad = 0.46 + (k % 3) * 0.18
    add_peak_boulder(
        cstones, sx, 0.0, sz,
        rx=sz_rad, ry=sz_rad * (0.52 + (k % 2) * 0.20), rz=sz_rad * 0.84,
        rot_y=a + 0.6, seed=400 + k,
        mi_rock=1 if k % 2 == 0 else 2,
        mi_moss=3 if k % 2 == 0 else 4,
        sides=6,
    )

cstones.build(COL_TERRAIN, smooth_angle=36, vcol_mode="rock")


# ============================================================================================
# 7. BUILD Forest_Pines (sculpted Peak pines, 4 variants, exact shared/level.js positions)
# ============================================================================================
pines = Builder("Forest_Pines", [M["barkPine"], M["pineTeal"], M["pineSpruce"], M["pineBlue"]])
pine_idx = 0
for t in TREES:
    if t["kind"] != "pine":
        continue
    add_stylized_pine(
        pines, t["x"], ground_y(t["x"], t["z"]), t["z"],
        scale=t["scale"], rot_y=t["rotY"], tilt_x=t["tiltX"], tilt_z=t["tiltZ"],
        variant=pine_idx % 4, is_perimeter=t["perimeter"],
        mi_bark=0, mi_fol=1 + (pine_idx % 3),
    )
    pine_idx += 1
pines.build(COL_FOLIAGE, smooth_angle=35, vcol_mode="foliage")


# ============================================================================================
# 8. BUILD Forest_Oaks (broadleaf Peak oaks + Heroic Ancient Oak at exact ZONE_PROPS.ancientOak)
# ============================================================================================
oaks = Builder("Forest_Oaks", [M["barkOak"], M["oakLeafA"], M["oakLeafB"], M["oakElder"], M["moss"]])
for t in TREES:
    if t["kind"] == "pine":
        continue
    if t.get("ancient"):
        # Monumental Ancient Gnarled Oak at exact ZONE_PROPS.ancientOak (15.2, 15.9)
        add_ancient_elder_oak(
            oaks, t["x"], t["z"], rot_y=t["rotY"],
            trunk_r=t["trunkRadius"], height=t["height"],
            mi_bark=0, mi_leaf_a=3, mi_leaf_b=2, mi_moss=4,
        )
    else:
        add_stylized_oak(
            oaks, t["x"], ground_y(t["x"], t["z"]), t["z"],
            scale=t["scale"], rot_y=t["rotY"], tilt_x=t["tiltX"], tilt_z=t["tiltZ"],
            is_perimeter=t["perimeter"], mi_bark=0, mi_leaf_a=1, mi_leaf_b=2,
        )
oaks.build(COL_FOLIAGE, smooth_angle=44, vcol_mode="foliage")


# ============================================================================================
# 9. BUILD Forest_Boulders (procedural rocks + wet pond shore + flatStones + groveStones)
# ============================================================================================
boulders = Builder(
    "Forest_Boulders",
    [M["boulder"], M["boulderLight"], M["boulderWet"], M["volcanic"], M["volcanicWarm"], M["moss"], M["mossLight"]],
)

# 9a. Exact procedural boulders from shared/level.js (48 interior + 36 perimeter)
for idx, rk in enumerate(ROCKS):
    y0 = ground_y(rk["x"], rk["z"])
    near_pond = pond_norm_dist(rk["x"], rk["z"], pad=3.2) < 1.0
    near_grove = math.hypot(rk["x"] - 14.2, rk["z"] - 15.0) < 8.0
    mi_r = 2 if near_pond else (3 if near_grove else (0 if rk["variant"] != 1 else 1))
    mi_m = None if near_grove else (5 if idx % 2 == 0 else 6)
    add_peak_boulder(
        boulders, rk["x"], y0, rk["z"],
        rx=rk["radius"], ry=rk["height"], rz=rk["radius"] * (0.86 + 0.14 * (rk["variant"] == 2)),
        rot_y=rk["rotY"], seed=500 + idx, mi_rock=mi_r, mi_moss=mi_m,
        sides=6 if rk["perimeter"] else 7,
    )

# 9b. Exact ZONE_PROPS.flatStones (foraging rest stones in Marsh, Crag, and Ancient Oak Grove!)
for idx, fs in enumerate(ZONE_PROPS["flatStones"]):
    mi_r = 2 if fs["kind"] == "mossy" else (1 if fs["kind"] == "granite" else 4)
    add_peak_boulder(
        boulders, fs["x"], ground_y(fs["x"], fs["z"]), fs["z"],
        rx=fs["radius"], ry=fs["height"], rz=fs["radius"] * 0.88,
        rot_y=fs["rotY"], seed=650 + idx, mi_rock=mi_r, flat_top=True, sides=7,
    )

# 9c. Exact ZONE_PROPS.groveStones (dark volcanic / warm mineral rocks around the Ancient Oak!)
for idx, gs in enumerate(ZONE_PROPS["groveStones"]):
    add_peak_boulder(
        boulders, gs["x"], ground_y(gs["x"], gs["z"]), gs["z"],
        rx=gs["radius"], ry=gs["height"], rz=gs["radius"] * 0.90,
        rot_y=gs["rotY"], seed=720 + idx, mi_rock=3 if idx % 2 == 0 else 4, sides=7,
    )

# 9d. Pond shoreline wet river boulders ringing Moonlit Pond (-16.2, 16.0) cleanly off shore spots
for k in range(16):
    a = k * math.tau / 16.0 + 0.15
    rx_p = POND["rx"] + 0.22 + (k % 3) * 0.18
    rz_p = POND["rz"] + 0.22 + ((k + 1) % 3) * 0.16
    px = POND["x"] + math.cos(a) * rx_p
    pz = POND["z"] + math.sin(a) * rz_p
    if near_any_forage_spot(px, pz, 1.35) or dist_to_trails(px, pz) < 1.35:
        continue
    if any(math.hypot(px - fs["x"], pz - fs["z"]) < 1.2 for fs in ZONE_PROPS["flatStones"]):
        continue
    rad = 0.34 + (k % 4) * 0.13
    add_peak_boulder(
        boulders, px, ground_y(px, pz) - 0.04, pz,
        rx=rad * 1.15, ry=rad * 0.62, rz=rad * 0.92,
        rot_y=a + 0.5, seed=760 + k, mi_rock=2, mi_moss=5 if k % 3 == 0 else None, sides=6,
    )

boulders.build(COL_LANDMARKS, smooth_angle=34, vcol_mode="rock")


# ============================================================================================
# 10. BUILD Forest_Standing_Stones (NE Moonlit Crag: tilted rune menhirs + hexagonal basalt!)
# ============================================================================================
stones = Builder(
    "Forest_Standing_Stones",
    [M["moonstone"], M["moonRune"], M["basalt"], M["basaltSalt"], M["moss"], M["mossLight"]],
)


def add_menhir(b, cx, cz, rx, rz, height, rot_y, tilt_x, tilt_z, seed, mi_stone, mi_rune, mi_moss):
    """Sculpted faceted Peak standing stone / menhir with fine moonlit carved lunar runes."""
    rng = random.Random(seed)
    y0 = ground_y(cx, cz)
    sides = 6
    rings = []
    specs = [(-0.30, 1.18), (height * 0.22, 1.04), (height * 0.62, 0.86), (height * 0.88, 0.56)]
    ang_j = [rng.uniform(-0.12, 0.12) for _ in range(sides)]
    rad_j = [rng.uniform(0.88, 1.14) for _ in range(sides)]
    for dy, rm in specs:
        ring = []
        for i in range(sides):
            a = i * math.tau / sides + ang_j[i]
            lx = math.cos(a) * rx * rm * rad_j[i]
            lz = math.sin(a) * rz * rm * rad_j[i]
            wx, wz = _rot_xz(lx, lz, rot_y)
            wx, ly, wz = _apply_tilt(wx, dy, wz, tilt_x, tilt_z)
            ring.append((cx + wx, y0 + ly, cz + wz))
        rings.append(ring)
    tx, ty, tz = _apply_tilt(0.0, height, 0.0, tilt_x, tilt_z)
    b.loft_tip(rings, (cx + tx, y0 + ty, cz + tz), mi=mi_stone, cap_bottom=True)

    add_canopy_lobe(b, cx + math.cos(rot_y) * rx * 0.52, y0 + 0.24, cz + math.sin(rot_y) * rz * 0.52,
                    rx * 0.60, 0.22, rz * 0.52, rot_y, seed + 5, mi_moss, sides=5)

    # Fine carved geometric lunar rune strip catching moonlight along the inward crag face
    fx, fz = math.cos(rot_y), math.sin(rot_y)
    sx_v, sz_v = -fz, fx
    r_out = max(rx, rz) * 0.96
    rune_segs = [
        ((0.0, height * 0.26), (0.0, height * 0.72), 0.030),
        ((-0.14, height * 0.52), (0.0, height * 0.66), 0.026),
        ((0.14, height * 0.52), (0.0, height * 0.66), 0.026),
        ((-0.14, height * 0.52), (0.0, height * 0.38), 0.026),
        ((0.14, height * 0.52), (0.0, height * 0.38), 0.026),
        ((-0.12, height * 0.30), (0.12, height * 0.30), 0.022),
    ]
    for (u0, h0), (u1, h1), w_r in rune_segs:
        du, dh = u1 - u0, h1 - h0
        ln = max(math.hypot(du, dh), 1e-4)
        pu, ph = -dh / ln * w_r, du / ln * w_r
        r_a, r_b = [], []
        for u_c, h_c in ((u0 - pu, h0 - ph), (u0 + pu, h0 + ph), (u1 + pu, h1 + ph), (u1 - pu, h1 - ph)):
            taper_r = r_out * (1.08 - 0.36 * (h_c / height))
            lx0 = fx * (taper_r - 0.04) + sx_v * u_c
            lz0 = fz * (taper_r - 0.04) + sz_v * u_c
            lx1 = fx * (taper_r + 0.036) + sx_v * u_c
            lz1 = fz * (taper_r + 0.036) + sz_v * u_c
            wx0, ly0, wz0 = _apply_tilt(lx0, h_c, lz0, tilt_x, tilt_z)
            wx1, ly1, wz1 = _apply_tilt(lx1, h_c, lz1, tilt_x, tilt_z)
            r_a.append((cx + wx0, y0 + ly0, cz + wz0))
            r_b.append((cx + wx1, y0 + ly1, cz + wz1))
        b.loft([r_a, r_b], mi=mi_rune, cap_bottom=True, cap_top=True)


def add_hex_basalt_column(b, cx, cz, radius, height, rot_y, tilt_x, tilt_z, mi_col, mi_cap):
    y0 = ground_y(cx, cz)
    rings = []
    for dy, rm in ((-0.28, 1.06), (height * 0.94, 0.96), (height, 0.80)):
        ring = []
        for i in range(6):
            a = rot_y + i * math.tau / 6.0
            lx, lz = math.cos(a) * radius * rm, math.sin(a) * radius * rm
            wx, ly, wz = _apply_tilt(lx, dy, lz, tilt_x, tilt_z)
            ring.append((cx + wx, y0 + ly, cz + wz))
        rings.append(ring)
    b.loft(rings[:2], mi=mi_col, cap_bottom=True, cap_top=False)
    b.loft(rings[1:], mi=mi_cap, cap_bottom=False, cap_top=True)


# Exact ZONE_PROPS.cragOutcrops (100% collider-faithful!) in NE Moonlit Crag (15.8, -12.6):
# - 2 granite outcrops + 1 towering lunar monolith -> tilted carved moonstone menhirs with runes
# - 3 basalt outcrops -> dramatic canted hexagonal basalt clusters + companion crystal spires
crag_cx, _, crag_cz = FORAGE_ZONES[2]["center"]
for idx, co in enumerate(ZONE_PROPS["cragOutcrops"]):
    cx, cz, rad, ch, yaw = co["x"], co["z"], co["radius"], co["height"], co["rotY"]
    face_in = math.atan2(crag_cz - cz, crag_cx - cx)
    if co["kind"] == "granite":
        # Sculpted tilted moonstone menhir rising tall out of its collider footprint
        mh = max(ch * 2.55, 2.55)
        add_menhir(stones, cx, cz, rx=rad * 0.64, rz=rad * 0.50, height=mh, rot_y=face_in,
                   tilt_x=0.07 if idx % 2 == 0 else -0.06, tilt_z=-0.08 if idx % 2 == 0 else 0.07,
                   seed=910 + idx, mi_stone=0, mi_rune=1, mi_moss=4 if idx % 2 == 0 else 5)
    else:
        # Canted hexagonal basalt crystal cluster (primary column + 2 tight satellite shards inside collider)
        add_hex_basalt_column(stones, cx, cz, rad * 0.56, ch * 1.28, yaw,
                              0.08 if idx % 2 == 0 else -0.07, -0.09 if idx % 2 == 0 else 0.08,
                              mi_col=2, mi_cap=3)
        for s_k, (da, dr, h_f) in enumerate(((1.1, 0.42, 0.72), (-1.4, 0.38, 0.54))):
            sx = cx + math.cos(yaw + da) * rad * dr
            sz = cz + math.sin(yaw + da) * rad * dr
            add_hex_basalt_column(stones, sx, sz, rad * 0.36, ch * h_f, yaw + da,
                                  -0.06 * (s_k + 1), 0.07 * (1 if s_k == 0 else -1), mi_col=2, mi_cap=3)

# One grand sentinel Moonstone Menhir on the outer northern crest of the Crag (18.6, -16.4, clear of trees & spots)
add_menhir(stones, 18.4, -15.8, rx=0.56, rz=0.42, height=3.65,
           rot_y=math.atan2(crag_cz + 15.8, crag_cx - 18.4), tilt_x=0.08, tilt_z=-0.06,
           seed=940, mi_stone=0, mi_rune=1, mi_moss=4)

stones.build(COL_LANDMARKS, smooth_angle=32, vcol_mode="rock")


# ============================================================================================
# 11. BUILD Forest_Stumps_Logs (all STUMPS + CAMP_LOGS + ZONE_PROPS.fallenLogs)
# ============================================================================================
stumps_b = Builder(
    "Forest_Stumps_Logs",
    [M["barkOak"], M["woodCut"], M["barkHollow"], M["moss"], M["mossLight"]],
)

# 11a. Exact STUMPS (3 undergrowth zone stumps + 12 scattered woodland stumps)
for idx, st in enumerate(STUMPS):
    # The first 3 are ZONE_PROPS.stumps where Bluecaps rest on top -> clean flat-rimmed hollow stumps!
    add_stump(stumps_b, st["x"], ground_y(st["x"], st["z"]), st["z"],
              st["radius"], st["height"], st["rotY"],
              mi_bark=0, mi_cut=1, mi_hollow=2, hollow=True, sides=8 if idx < 3 else 7)

# 11b. Cozy sculpted campfire seating logs (exact CAMP_LOGS from shared/level.js + 2 companion logs)
for lg in CAMP_LOGS:
    add_fallen_log(stumps_b, lg["x"], 0.0, lg["z"], lg["length"], lg["radius"], lg["rotY"],
                   mi_bark=0, mi_cut=1, mi_moss=3, chocks=True)

for lx, lz, llen, lrad, lyaw in ((-5.5, -3.9, 1.75, 0.22, -0.82), (5.5, -3.9, 1.70, 0.22, 0.85)):
    if dist_to_trails(lx, lz) > 1.7:
        add_fallen_log(stumps_b, lx, 0.0, lz, llen, lrad, lyaw, mi_bark=0, mi_cut=1, mi_moss=4, chocks=False)

# 11c. Exact ZONE_PROPS.fallenLogs (mossy hollow nurse logs in NW Undergrowth & SE Ancient Grove)
for idx, fl in enumerate(ZONE_PROPS["fallenLogs"]):
    add_fallen_log(stumps_b, fl["x"], ground_y(fl["x"], fl["z"]), fl["z"],
                   fl["length"], fl["radius"], fl["rotY"],
                   mi_bark=0, mi_cut=1, mi_moss=3 if idx == 0 else 4, hollow=True)

stumps_b.build(COL_LANDMARKS, smooth_angle=38, vcol_mode="wood")


# ============================================================================================
# 12. BUILD Forest_Pond_Water (smooth reflective midnight-blue mirror recessed cleanly below y=0)
# ============================================================================================
pond = Builder("Forest_Pond_Water", [M["pondWater"]])
POND_Y = -0.048
n_sec = 28
p_center = pond.bm.verts.new(P(POND["x"], POND_Y + 0.004, POND["z"]))
p_rings = []
for frac, dy in ((0.42, 0.002), (0.76, 0.001), (1.03, 0.0)):
    ring = []
    for i in range(n_sec):
        a = i * math.tau / n_sec
        ring.append(pond.bm.verts.new(P(
            POND["x"] + math.cos(a) * POND["rx"] * frac,
            POND_Y + dy,
            POND["z"] + math.sin(a) * POND["rz"] * frac,
        )))
    p_rings.append(ring)
pf = []
for i in range(n_sec):
    j = (i + 1) % n_sec
    pf.append(pond.bm.faces.new((p_center, p_rings[0][i], p_rings[0][j])))
    pf.append(pond.bm.faces.new((p_rings[0][i], p_rings[1][i], p_rings[1][j], p_rings[0][j])))
    pf.append(pond.bm.faces.new((p_rings[1][i], p_rings[2][i], p_rings[2][j], p_rings[1][j])))
bmesh.ops.recalc_face_normals(pond.bm, faces=pf)
pond._finish_faces(pf, 0)
pond.build(COL_TERRAIN, smooth_angle=70, vcol_mode="pond")


# ============================================================================================
# 13. BUILD Forest_Reeds_Ferns (ferns, pond reeds & cattails, lily pads, discreet forest fungi)
# ============================================================================================
flora = Builder(
    "Forest_Reeds_Ferns",
    [M["fern"], M["reed"], M["cattail"], M["lilyPad"], M["lilyFlower"], M["mushCapTeal"], M["mushCapCream"], M["mushStem"]],
)

# 13a. Sculpted lily pads + 2 delicate night water-lilies on Moonlit Pond (-16.2, 16.0)
lily_specs = [
    (-1.45, -0.80, 0.44, 0.4, True),
    (1.05, -1.10, 0.38, 2.1, False),
    (-0.40, 1.25, 0.48, 3.8, True),
    (1.55, 0.60, 0.40, 5.2, False),
    (-2.15, 0.55, 0.35, 1.2, False),
    (0.18, -0.22, 0.32, 4.4, False),
    (-1.15, 1.55, 0.36, 2.9, False),
    (1.90, -0.35, 0.34, 0.9, False),
]
for dx, dz, rad, yaw, has_blossom in lily_specs:
    add_lily_pad(flora, POND["x"] + dx, POND_Y, POND["z"] + dz, rad, yaw,
                 mi_pad=3, mi_flower=4 if has_blossom else None)

# 13b. Tall marsh reeds & velvety cattails clustering along the Moonlit Pond banks
reed_rng = random.Random(1337)
reed_banks = [
    (POND["x"] - 3.6, POND["z"] + 0.8, 7),
    (POND["x"] - 2.9, POND["z"] - 1.9, 6),
    (POND["x"] - 1.3, POND["z"] + 2.9, 7),
    (POND["x"] + 1.5, POND["z"] + 2.6, 6),
    (POND["x"] + 3.2, POND["z"] + 1.1, 6),
    (POND["x"] + 0.5, POND["z"] - 2.9, 5),
    (POND["x"] - 3.3, POND["z"] + 2.2, 5),
]
for bx, bz, cnt in reed_banks:
    for k in range(cnt):
        a = reed_rng.uniform(0, math.tau)
        d = reed_rng.uniform(0.05, 0.68)
        rx, rz = bx + math.cos(a) * d, bz + math.sin(a) * d
        rh = reed_rng.uniform(0.88, 1.52)
        add_reed_stalk(
            flora, rx, ground_y(rx, rz), rz, rh,
            lean_a=reed_rng.uniform(0, math.tau),
            lean_amt=reed_rng.uniform(0.08, 0.24),
            mi_reed=1, mi_cattail=2 if (k % 2 == 0) else None,
        )

# 13c. Stylized curled Peak fern rosettes around NW Undergrowth, SW Pond, NE Crag, SE Oak Grove & clearing
fern_spots = [
    # Zone 1: NW Mossy Undergrowth (-14.5, -13.4)
    (-16.6, -13.4, 1.22), (-15.2, -11.4, 1.12), (-13.6, -13.6, 1.15), (-11.6, -13.4, 1.05),
    (-14.0, -16.8, 1.18), (-17.4, -14.8, 1.24), (-11.2, -10.5, 1.00), (-15.8, -16.6, 1.15),
    (-12.2, -16.0, 1.05), (-17.0, -11.6, 1.10),
    # Zone 2: SW Moonlit Pond banks (-16.2, 16.0)
    (POND["x"] + 3.7, POND["z"] - 1.2, 1.12), (POND["x"] - 3.9, POND["z"] - 0.8, 1.18),
    (POND["x"] + 1.0, POND["z"] + 3.4, 1.12), (POND["x"] - 2.4, POND["z"] - 3.2, 1.08),
    (-11.4, 14.4, 1.02), (-12.8, 11.4, 1.05),
    # Zone 3: NE Moonstone Crag base (15.8, -12.6)
    (12.2, -13.4, 1.05), (14.6, -9.2, 1.00), (18.6, -13.8, 1.10), (16.8, -16.4, 1.08),
    # Zone 4: SE Ancient Oak Grove (14.2, 15.0)
    (16.6, 16.4, 1.22), (14.2, 17.4, 1.15), (12.8, 14.6, 1.08), (16.8, 12.6, 1.10),
    (11.0, 15.8, 1.12), (17.2, 15.4, 1.18),
    # Clearing edge mossy tufts (cleanly off trails)
    (-6.8, 2.8, 1.05), (6.7, 2.9, 1.05), (-6.8, -3.2, 1.00), (6.8, -3.2, 1.00),
    (-3.2, 7.6, 0.95), (3.4, 7.4, 0.95), (-5.2, 6.2, 1.05), (5.3, 6.0, 1.05),
]
for st in STUMPS[3:]:
    a = st["rotY"] + 0.8
    fx = st["x"] + math.cos(a) * (st["radius"] + 0.45)
    fz = st["z"] + math.sin(a) * (st["radius"] + 0.45)
    fern_spots.append((fx, fz, 0.92 + (st["radius"] - 0.38) * 0.8))

for idx, (fx, fz, fsc) in enumerate(fern_spots):
    add_fern_cluster(flora, fx, ground_y(fx, fz), fz, fsc, rot_y=idx * 1.1, mi_fern=0, n_fronds=5)

# 13d. Discreet natural woodland decorative mushrooms (strictly organic understory decor, zero beacons!)
mush_spots = [
    (-16.1, -11.9, 0.95, 5), (-15.4, -11.8, 0.68, 5),
    (-13.0, -14.2, 0.88, 5), (-12.1, -15.3, 0.64, 6),
    (-16.8, -15.1, 0.90, 5), (-16.1, -15.9, 0.62, 6),
    (-12.3, -10.8, 0.85, 6), (-12.9, -11.6, 0.60, 6),
    (11.1, 14.2, 0.78, 6), (11.7, 14.9, 0.56, 6),
    (-6.2, -3.5, 0.72, 6), (6.1, -3.4, 0.68, 6),
]
for idx, (mx_, mz_, msc, mcap) in enumerate(mush_spots):
    add_woodland_mushroom(flora, mx_, ground_y(mx_, mz_), mz_, msc, tilt_a=idx * 1.4, mi_stem=7, mi_cap=mcap)

flora.build(COL_FOLIAGE, smooth_angle=52, vcol_mode="flora")


# ============================================================================================
# 14. IMPORTED GAMEPLAY ASSETS: Cauldron, FirePit + Sculpted Flames, Brew Preview, Empties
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


# 14a. Cauldron + bright highlight lip + Cauldron_Anchor + lavender Render_Only brew preview
cobjs = import_glb("cauldron.glb", COL_PLAY)
cauldron_piv = place(cobjs, "Cauldron", (CAULDRON[0], -0.05, CAULDRON[2]), scale=CAULDRON_SCALE)
for o in cobjs:
    for ms in o.material_slots:
        m = ms.material
        if not m or not m.node_tree or "Principled BSDF" not in m.node_tree.nodes:
            continue
        pb = m.node_tree.nodes["Principled BSDF"]
        if m.name.startswith("Stone"):
            pb.inputs["Base Color"].default_value = hexrgb("#f4e2bc")
            pb.inputs["Roughness"].default_value = 0.34
            pb.inputs["Metallic"].default_value = 0.32
            pb.inputs["Emission Color"].default_value = hexrgb("#ffdfa0")
            pb.inputs["Emission Strength"].default_value = 0.25

crim = Builder("Cauldron_Rim_Highlight", [M["cauldronRim"]])
crim.ring_flat(0.0, 0.0, 1.288, 1.334, 0.548, 0.628, 20, 0)
crim_ob = crim.build(COL_PLAY, smooth_angle=50, vcol_mode=None)
crim_ob.parent = cauldron_piv

empty("Cauldron_Anchor", (CAULDRON[0], BREW_SURFACE, CAULDRON[2]), COL_PLAY, size=0.35)

brew = Builder("Cauldron_Brew_Preview", [M["brewLavender"], M["brewBubble"]])
brew.cyl((CAULDRON[0], 0.995, CAULDRON[2]), 0.43, 0.028, mi=0, sides=20)
for bx, by, bz, br in (
    (-0.14, 1.032, -0.08, 0.068),
    (0.16, 1.040, 0.08, 0.056),
    (0.02, 1.055, -0.04, 0.048),
    (-0.08, 1.078, 0.12, 0.036),
    (0.11, 1.028, -0.14, 0.044),
):
    r_sph = bmesh.ops.create_icosphere(brew.bm, subdivisions=1, radius=br)
    for v in r_sph["verts"]:
        v.co = v.co + P(bx, by, bz)
        for fc in v.link_faces:
            fc.material_index = 1
brew.build(COL_RENDER, smooth_angle=60, vcol_mode=None)

# 14b. FirePit + glowing embers + sculpted licking flames
fobjs = import_glb("fire_pit.glb", COL_PLAY)
fire_piv = place(fobjs, "FirePit", (CAULDRON[0], 0.0, CAULDRON[2]))
for o in fobjs:
    for ms in o.material_slots:
        m = ms.material
        if not m or not m.node_tree or "Principled BSDF" not in m.node_tree.nodes:
            continue
        pb = m.node_tree.nodes["Principled BSDF"]
        if "ember" in m.name.lower() or "fire" in m.name.lower():
            pb.inputs["Base Color"].default_value = hexrgb("#ff761a")
            pb.inputs["Emission Color"].default_value = hexrgb("#ff600e")
            pb.inputs["Emission Strength"].default_value = 5.8

flames = Builder("FirePit_Flames", [M["flameOuter"], M["flameCore"]])
for k in range(10):
    a = k * math.tau / 10.0 + 0.22
    rf = 0.56 if k % 2 == 0 else 0.46
    hf = 0.46 if k % 2 == 0 else 0.34
    fx, fz = rf * math.cos(a), rf * math.sin(a)
    ox, oz = 0.07 * math.cos(a), 0.07 * math.sin(a)
    flames.loft_tip(
        [
            [(fx - 0.09, 0.04, fz - 0.09), (fx + 0.09, 0.04, fz - 0.09), (fx + 0.09, 0.04, fz + 0.09), (fx - 0.09, 0.04, fz + 0.09)],
            [(fx + ox - 0.055, 0.22, fz + oz - 0.055), (fx + ox + 0.055, 0.22, fz + oz - 0.055), (fx + ox + 0.055, 0.22, fz + oz + 0.055), (fx + ox - 0.055, 0.22, fz + oz + 0.055)],
        ],
        (fx + ox * 1.45, hf, fz + oz * 1.45),
        mi=0,
        cap_bottom=True,
    )
    if k % 2 == 0:
        flames.cyl((fx * 0.90, 0.06, fz * 0.90), 0.055, 0.24, mi=1, sides=5, r_top=0.010)
flames_ob = flames.build(COL_PLAY, smooth_angle=50, vcol_mode=None)
flames_ob.parent = fire_piv

# 14c. Gameplay Empties: Spawn_Point, 4 Natural Biome Zones & all 32 Forage Spots
empty("Spawn_Point", (0.0, 0.0, 5.2), COL_PLAY, size=0.6)
for zd in FORAGE_ZONES:
    empty(zd["label"], zd["center"], COL_PLAY, size=0.85)
for sp in FORAGE_SPOTS:
    empty(f"Spot_{sp['index']:02d}_{sp['id']}", sp["pos"], COL_PLAY, size=0.35)

# Make imported meshes single-user
for o in bpy.data.objects:
    if o.type == "MESH" and o.data.users > 1:
        o.data = o.data.copy()


# ============================================================================================
# 15. STATS & GLB EXPORT (excludes Render_Only)
# ============================================================================================
stats = {}
total_tris = 0
for o in bpy.data.objects:
    if o.type != "MESH" or COL_RENDER in o.users_collection:
        continue
    t_cnt = sum(len(p.vertices) - 2 for p in o.data.polygons)
    stats[o.name] = t_cnt
    total_tris += t_cnt
print("@@TRIS", total_tris)
for k, v in sorted(stats.items(), key=lambda kv: -kv[1]):
    print("@@", k, v)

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


# ============================================================================================
# 16. RENDER-ONLY NIGHT SKY, FULL MOON, STARS, MOONLIGHT + CAMPFIRE RIG & 5 EEVEE CAMERAS
# ============================================================================================
world = bpy.data.worlds.new("Night_Forest_Sky")
scene.world = world
try:
    world.use_nodes = True
except Exception:
    pass
wnt = world.node_tree
wnodes, wlinks = wnt.nodes, wnt.links
wnodes.clear()

w_out = wnodes.new(type="ShaderNodeOutputWorld")
w_out.location = (640, 0)
w_bg = wnodes.new(type="ShaderNodeBackground")
w_bg.location = (400, 0)
w_bg.inputs["Strength"].default_value = 1.18

w_tc = wnodes.new(type="ShaderNodeTexCoord")
w_tc.location = (-780, 0)
w_sep = wnodes.new(type="ShaderNodeSeparateXYZ")
w_sep.location = (-560, 120)
w_ramp = wnodes.new(type="ShaderNodeValToRGB")
w_ramp.location = (-300, 140)
cr = w_ramp.color_ramp
cr.elements[0].position = 0.0
cr.elements[0].color = hexrgb("#2d4e82")
e1 = cr.elements.new(0.16)
e1.color = hexrgb("#1b3260")
e2 = cr.elements.new(0.45)
e2.color = hexrgb("#102044")
cr.elements[-1].position = 0.90
cr.elements[-1].color = hexrgb("#081228")

# Crisp starry Voronoi pinpoints fading naturally above the luminous horizon mist
w_vor = wnodes.new(type="ShaderNodeTexVoronoi")
w_vor.location = (-560, -180)
w_vor.inputs["Scale"].default_value = 165.0
w_st_ramp = wnodes.new(type="ShaderNodeValToRGB")
w_st_ramp.location = (-300, -180)
scr = w_st_ramp.color_ramp
scr.elements[0].position = 0.0
scr.elements[0].color = (1.0, 0.98, 0.92, 1.0)
scr.elements[1].position = 0.042
scr.elements[1].color = (0.0, 0.0, 0.0, 1.0)

w_st_mask = wnodes.new(type="ShaderNodeMapRange")
w_st_mask.clamp = True
w_st_mask.inputs["From Min"].default_value = 0.08
w_st_mask.inputs["From Max"].default_value = 0.34
w_st_mask.inputs["To Min"].default_value = 0.0
w_st_mask.inputs["To Max"].default_value = 0.90
w_st_mask.location = (-300, -40)

w_mix = wnodes.new(type="ShaderNodeMix")
w_mix.data_type = "RGBA"
w_mix.blend_type = "ADD"
w_mix.location = (120, 40)
w_rgba_in = [s for s in w_mix.inputs if s.type == "RGBA"]
w_rgba_out = [s for s in w_mix.outputs if s.type == "RGBA"][0]

wlinks.new(w_tc.outputs["Generated"], w_sep.inputs["Vector"])
wlinks.new(w_sep.outputs["Z"], w_ramp.inputs["Fac"])
wlinks.new(w_sep.outputs["Z"], w_st_mask.inputs["Value"])
wlinks.new(w_tc.outputs["Generated"], w_vor.inputs["Vector"])
wlinks.new(w_vor.outputs["Distance"], w_st_ramp.inputs["Fac"])
wlinks.new(w_st_mask.outputs["Result"], w_mix.inputs[0])
wlinks.new(w_ramp.outputs["Color"], w_rgba_in[0])
wlinks.new(w_st_ramp.outputs["Color"], w_rgba_in[1])
wlinks.new(w_rgba_out, w_bg.inputs["Color"])
wlinks.new(w_bg.outputs["Background"], w_out.inputs["Surface"])

# 16b. Physical Glowing Full Moon + Soft Radial-Fade Halo in Render_Only
moon_dist = 128.0
moon_pos = (MOON_DIR.x * moon_dist, MOON_DIR.y * moon_dist, MOON_DIR.z * moon_dist)
m_moon = mat("M_Full_Moon", "#f8f4e6", rough=0.10, emit="#fff9e8", strength=6.5, vcol=False)
m_halo = mat("M_Moon_Halo", "#7cb2ff", rough=0.10, emit="#70aaff", strength=1.45, vcol=False)
try:
    hnt = m_halo.node_tree
    hnodes, hlinks = hnt.nodes, hnt.links
    hb = hnodes["Principled BSDF"]
    hlw = hnodes.new(type="ShaderNodeLayerWeight")
    hlw.inputs["Blend"].default_value = 0.55
    hlw.location = (-460, -80)
    hrmp = hnodes.new(type="ShaderNodeValToRGB")
    hrmp.location = (-240, -80)
    hcr = hrmp.color_ramp
    hcr.elements[0].position = 0.0
    hcr.elements[0].color = (0.34, 0.34, 0.34, 1.0)
    hcr.elements[1].position = 0.85
    hcr.elements[1].color = (0.0, 0.0, 0.0, 1.0)
    hlinks.new(hlw.outputs["Facing"], hrmp.inputs["Fac"])
    hlinks.new(hrmp.outputs["Color"], hb.inputs["Alpha"])
    for attr_name, val in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
        try:
            setattr(m_halo, attr_name, val)
        except Exception:
            pass
except Exception:
    pass

moon_b = Builder("Night_Full_Moon", [m_moon])
r_ms = bmesh.ops.create_icosphere(moon_b.bm, subdivisions=2, radius=6.4)
for v in r_ms["verts"]:
    v.co = v.co + P(*moon_pos)
moon_b.build(COL_RENDER, smooth_angle=80, uv=False, vcol_mode=None)

halo_b = Builder("Night_Moon_Halo", [m_halo])
r_hs = bmesh.ops.create_icosphere(halo_b.bm, subdivisions=2, radius=11.8)
for v in r_hs["verts"]:
    v.co = v.co + P(*moon_pos)
halo_b.build(COL_RENDER, smooth_angle=80, uv=False, vcol_mode=None)


# 16c. Night Forest Lighting Rig (crisp silver moonlight + cozy warm campfire beacon + zone readability)
def add_light(name, kind, three_pos, energy, color, size=0.5, rot=None, target=None):
    ld = bpy.data.lights.new(name, kind)
    ld.energy = energy
    ld.color = color
    if kind == "SUN":
        ld.angle = math.radians(3.2)
    elif kind in ("POINT", "SPOT"):
        ld.shadow_soft_size = size
    elif kind == "AREA":
        ld.size = size
    o = bpy.data.objects.new(name, ld)
    o.location = P(*three_pos)
    if target is not None:
        d = P(*target) - P(*three_pos)
        o.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    elif rot is not None:
        o.rotation_euler = rot
    COL_RENDER.objects.link(o)
    return o


add_light("Moon_Key", "SUN", (moon_pos[0] * 0.3, moon_pos[1] * 0.3, moon_pos[2] * 0.3),
          2.6, (0.76, 0.88, 1.0), target=(0.0, 0.0, 0.0))
add_light("Sky_CounterRim", "SUN", (-moon_pos[0] * 0.25, 16.0, -moon_pos[2] * 0.25),
          0.78, (0.44, 0.68, 0.96), target=(0.0, 0.0, 0.0))
add_light("Campfire_Hearth", "POINT", (0.0, 1.05, 0.0), 820, (1.0, 0.54, 0.16), 0.42)
add_light("Campfire_ClearingBounce", "POINT", (0.0, 3.0, 0.0), 280, (1.0, 0.68, 0.28), 1.8)
add_light("Cauldron_BrewGlow", "POINT", (0.0, 1.48, 0.0), 115, (0.76, 0.44, 1.0), 0.35)
add_light("Zone_Pond_MoonFill", "AREA", (POND["x"], 10.0, POND["z"]), 220, (0.74, 0.88, 1.0), 7.5,
          target=(POND["x"], 0.0, POND["z"]))
add_light("Zone_Moonstone_Fill", "AREA", (15.8, 10.5, -12.6), 240, (0.78, 0.90, 1.0), 7.5,
          target=(15.8, 0.0, -12.6))
add_light("Zone_ElderOak_Fill", "AREA", (14.2, 11.5, 15.0), 190, (0.74, 0.86, 1.0), 8.0,
          target=(14.2, 0.0, 15.0))
add_light("Zone_Understory_Fill", "AREA", (-14.5, 10.5, -13.4), 170, (0.72, 0.86, 1.0), 8.0,
          target=(-14.5, 0.0, -13.4))


# 16d. 5 Inspection Cameras (aligned to exact 4 zones in shared/level.js, Eevee 1280x720)
def camera(name, eye, target, lens):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    cd.clip_start = 0.05
    cd.clip_end = 260.0
    o = bpy.data.objects.new(name, cd)
    o.location = P(*eye)
    d = P(*target) - P(*eye)
    o.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    COL_RENDER.objects.link(o)
    return o


CAMS = [
    ("01-forest-pov-clearing", (0.0, 1.85, 6.6), (-0.8, 2.2, -16.0), 22),
    ("02-forest-overview", (3.5, 34.0, 38.0), (0.0, 0.0, -2.5), 24),
    ("03-forest-pond-marsh", (-10.4, 2.5, 10.8), (-16.2, 0.4, 16.0), 25),
    ("04-forest-moonstone-outcrop", (10.6, 2.5, -7.8), (16.4, 1.5, -13.4), 24),
    ("05-forest-cauldron-detail", (4.0, 2.1, 4.5), (-0.15, 0.75, 0.0), 28),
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
vs.exposure = 0.24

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
