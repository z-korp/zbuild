"""Build the low-poly "apprenti alchimiste" for Alchimie aveugle.

Run inside Blender (Scripting tab or MCP execute_blender_code):
    exec(open(r"<path>/build_apprenti.py").read())

Conventions: 1 unit = 1 m, origin at the feet, character faces -Y in Blender
(+Z in three.js after the glTF +Y-up export), total height ~1.2 m with the hat.
"""
import math
import bmesh
import bpy
from mathutils import Matrix, Vector

# --------------------------------------------------------------------------- reset
for ob in list(bpy.data.objects):
    bpy.data.objects.remove(ob, do_unlink=True)
for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.armatures, bpy.data.cameras, bpy.data.lights):
    for block in list(coll):
        if block.users == 0:
            coll.remove(block)

scene = bpy.context.scene
scene.unit_settings.system = "METRIC"
scene.unit_settings.scale_length = 1.0
COL = scene.collection


# --------------------------------------------------------------------------- materials
def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(h):
    h = h.lstrip("#")
    return tuple(srgb_to_linear(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4)) + (1.0,)


def material(name, hexcol, rough=0.85, metal=0.0):
    m = bpy.data.materials.new(name)
    if bpy.app.version < (5, 0, 0):
        m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_rgba(hexcol)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    m.diffuse_color = hex_rgba(hexcol)
    return m


M = {
    "skin": material("Skin", "#EFC4A6"),
    "coat": material("Coat_Lavender", "#8F86B5"),
    "apron": material("Apron_Cream", "#F3E4D2"),
    "pants": material("Pants_Sand", "#E3CDB2"),
    "hat": material("Hat_Rose", "#D992A5"),
    "mitten": material("Mitten_Sage", "#9AB9AB"),
    "scarf": material("Scarf_Honey", "#EAC36D"),
    "leather": material("Leather_Brown", "#7A4A32"),
    "leather_dark": material("Leather_Dark", "#553222", 0.9),
    "brass": material("Brass", "#C9A04A", 0.45, 1.0),
    "eye": material("Eye_Black", "#1C1820", 0.5),
    "eye_spark": material("Eye_Highlight", "#FFFFFF", 0.4),
    "cheek": material("Cheek_Pink", "#E79BB0"),
    "mouth": material("Mouth", "#8C3B4C"),
    "hair": material("Hair_Chestnut", "#6B4632"),
    "potion_rose": material("Potion_Rose", "#D992A5", 0.3),
    "potion_sage": material("Potion_Sage", "#9AB9AB", 0.3),
    "potion_violet": material("Potion_Violet", "#8F86B5", 0.3),
    "glass": material("Glass_Milk", "#F3E4D2", 0.25),
}


# --------------------------------------------------------------------------- helpers
def new_obj(name, bm, mat, smooth=True):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    COL.objects.link(ob)
    me.materials.append(mat)
    for p in me.polygons:
        p.use_smooth = smooth
    return ob


def bm_transform(bm, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    mat = (Matrix.Translation(loc)
           @ Matrix.Rotation(rot[2], 4, "Z") @ Matrix.Rotation(rot[1], 4, "Y") @ Matrix.Rotation(rot[0], 4, "X")
           @ Matrix.Diagonal(Vector(scale).to_4d()))
    bmesh.ops.transform(bm, matrix=mat, verts=bm.verts)


def sphere(name, mat, loc, scale, rot=(0, 0, 0), seg=16, rings=10, smooth=True):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1.0)
    bm_transform(bm, loc, rot, scale)
    return new_obj(name, bm, mat, smooth)


def box(name, mat, loc, scale, rot=(0, 0, 0), bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:] + bm.verts[:], offset=bevel, segments=1, affect="EDGES", profile=0.5)
    bm_transform(bm, loc, rot, scale)
    return new_obj(name, bm, mat, smooth=bool(bevel))


def torus(name, mat, loc, major, minor, rot=(0, 0, 0), scale=(1, 1, 1), seg=20, ring=6):
    bm = bmesh.new()
    verts = []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        row = []
        for j in range(ring):
            b = 2 * math.pi * j / ring
            r = major + minor * math.cos(b)
            row.append(bm.verts.new((r * math.cos(a), r * math.sin(a), minor * math.sin(b))))
        verts.append(row)
    for i in range(seg):
        for j in range(ring):
            bm.faces.new((verts[i][j], verts[(i + 1) % seg][j], verts[(i + 1) % seg][(j + 1) % ring], verts[i][(j + 1) % ring]))
    bm_transform(bm, loc, rot, scale)
    return new_obj(name, bm, mat)


def lathe(name, mat, profile, seg=16, offset=None, yscale=1.0, cap_bottom=True, cap_top=True):
    """profile: list of (radius, z). offset(t) -> (dx, dy) shifts each ring (t in 0..1)."""
    bm = bmesh.new()
    rings = []
    n = len(profile)
    for k, (r, z) in enumerate(profile):
        t = k / (n - 1)
        dx, dy = offset(t) if offset else (0.0, 0.0)
        if r <= 1e-5:
            rings.append([bm.verts.new((dx, dy, z))])
            continue
        rings.append([bm.verts.new((dx + r * math.cos(2 * math.pi * i / seg),
                                    dy + yscale * r * math.sin(2 * math.pi * i / seg), z)) for i in range(seg)])
    for a, b in zip(rings[:-1], rings[1:]):
        if len(a) == 1:
            for i in range(seg):
                bm.faces.new((a[0], b[i], b[(i + 1) % seg]))
        elif len(b) == 1:
            for i in range(seg):
                bm.faces.new((a[i], a[(i + 1) % seg], b[0]))
        else:
            for i in range(seg):
                bm.faces.new((a[i], a[(i + 1) % seg], b[(i + 1) % seg], b[i]))
    if cap_bottom and len(rings[0]) > 1:
        bm.faces.new(list(reversed(rings[0])))
    if cap_top and len(rings[-1]) > 1:
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return new_obj(name, bm, mat)


def limb(name, mat, a, b, r0, r1, seg=10):
    """Tapered capsule-ish tube from point a to point b."""
    a, b = Vector(a), Vector(b)
    length = (b - a).length
    prof = [(0.0, 0.0), (r0 * 0.7, 0.012), (r0, 0.035), (r1, length - 0.02), (r1 * 0.6, length), (0.0, length + 0.008)]
    ob = lathe(name, mat, prof, seg=seg)
    q = Vector((0, 0, 1)).rotation_difference((b - a).normalized())
    ob.data.transform(Matrix.Translation(a) @ q.to_matrix().to_4x4())
    return ob


def join(name, objs):
    for o in COL.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    ob.data.name = name
    return ob


def head_surface(x, z, cx=0.0, cz=0.78, r=0.2, ys=0.94):
    """Front (-Y) surface point of the head ellipsoid at (x, z)."""
    d = r * r - (x - cx) ** 2 - (z - cz) ** 2
    return -ys * math.sqrt(max(d, 0.0))


def on_face(x, z, inset=0.004):
    return head_surface(x, z) + inset


def face_tilt(x, z):
    """Rotation that roughly aligns a flat face decal with the head normal."""
    return (math.asin(max(-1, min(1, (z - 0.78) / 0.2))) * 0.9, 0.0, math.asin(max(-1, min(1, x / 0.2))) * 0.9)


# --------------------------------------------------------------------------- body
HEAD_Z = 0.78

body = lathe("Body", M["coat"], [
    (0.0, 0.17), (0.21, 0.17), (0.255, 0.21), (0.272, 0.30), (0.268, 0.42),
    (0.250, 0.52), (0.215, 0.60), (0.150, 0.655), (0.060, 0.675), (0.0, 0.68),
], seg=20, yscale=0.86)

# Cream apron: curved front panel following the coat, then solidified.
def apron_panel():
    bm = bmesh.new()
    zs = [0.2, 0.26, 0.33, 0.39, 0.44]
    rs = [0.264, 0.282, 0.287, 0.285, 0.278]
    angles = [math.radians(a) for a in range(-132, -47, 12)]  # front arc around -Y
    grid = []
    for z, r in zip(zs, rs):
        row = []
        for ang in angles:
            row.append(bm.verts.new((r * math.cos(ang), 0.86 * r * math.sin(ang), z)))
        grid.append(row)
    for i in range(len(zs) - 1):
        for j in range(len(angles) - 1):
            bm.faces.new((grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = new_obj("Apron", bm, M["apron"])
    for p in ob.data.polygons:
        if p.normal.y > 0:
            ob.data.flip_normals()
            break
    mod = ob.modifiers.new("Solidify", "SOLIDIFY")
    mod.thickness = 0.014
    mod.offset = 1.0
    return ob


apron = apron_panel()
apron_bib = box("ApronBib", M["apron"], (0, -0.2, 0.545), (0.085, 0.012, 0.055), rot=(math.radians(-24), 0, 0), bevel=0.25)

belt = torus("Belt", M["leather"], (0, 0, 0.43), 0.29, 0.022, scale=(1.0, 0.875, 1.0), seg=20, ring=5)
buckle = box("Buckle", M["brass"], (0, -0.262, 0.43), (0.035, 0.01, 0.03), bevel=0.3)

scarf = torus("Scarf", M["scarf"], (0, 0, 0.635), 0.15, 0.04, scale=(1.0, 0.92, 1.0), seg=18, ring=8)
scarf_tail = sphere("ScarfTail", M["scarf"], (0.085, -0.15, 0.56), (0.045, 0.022, 0.08), rot=(0.2, 0.0, 0.35), seg=10, rings=6)

# Satchel hanging from the belt on the hip (character's left = +X).
satchel = box("Satchel", M["leather"], (0.29, -0.03, 0.33), (0.045, 0.1, 0.085), bevel=0.35)
satchel_flap = box("SatchelFlap", M["leather_dark"], (0.338, -0.03, 0.37), (0.008, 0.095, 0.05), bevel=0.4)
satchel_clasp = box("SatchelClasp", M["brass"], (0.348, -0.03, 0.34), (0.008, 0.02, 0.018), bevel=0.3)
strap = box("SatchelLoop", M["leather_dark"], (0.282, -0.03, 0.43), (0.02, 0.03, 0.04), bevel=0.3)

# Three potion vials hanging from the belt (front, character's right = -X).
vial_parts = []
for k, (x, potion) in enumerate(((-0.115, "potion_rose"), (-0.165, "potion_sage"), (-0.205, "potion_violet"))):
    ang = math.atan2(-0.86 * 0.27, x)
    vy = -0.875 * math.sqrt(max(0.29 ** 2 - x * x, 0.0)) - 0.02
    z0 = 0.37 - 0.01 * k
    vial_parts.append(sphere(f"VialBody{k}", M[potion], (x, vy, z0), (0.028, 0.028, 0.03), seg=10, rings=6))
    vial_parts.append(lathe(f"VialNeck{k}", M["glass"], [(0.012, z0 + 0.02), (0.012, z0 + 0.055)], seg=8))
    vial_parts.append(lathe(f"VialCork{k}", M["leather"], [(0.0, z0 + 0.052), (0.015, z0 + 0.052), (0.014, z0 + 0.072), (0.0, z0 + 0.072)], seg=8))
    for o in vial_parts[-2:]:
        o.data.transform(Matrix.Translation((x, vy, 0)))

# --------------------------------------------------------------------------- legs and boots
legs, boots = {}, {}
for side, sx in (("L", 1), ("R", -1)):
    x = 0.095 * sx
    leg = lathe(f"Leg_{side}", M["pants"], [(0.0, 0.10), (0.072, 0.10), (0.078, 0.16), (0.072, 0.22), (0.0, 0.24)], seg=12)
    leg.data.transform(Matrix.Translation((x, 0.0, 0.0)))
    shaft = lathe(f"BootShaft_{side}", M["leather"], [(0.0, 0.03), (0.083, 0.03), (0.086, 0.10), (0.092, 0.135), (0.0, 0.135)], seg=12)
    shaft.data.transform(Matrix.Translation((x, 0.0, 0.0)))
    toe = sphere(f"BootToe_{side}", M["leather"], (x, -0.05, 0.055), (0.085, 0.11, 0.062), seg=12, rings=7)
    sole = box(f"BootSole_{side}", M["leather_dark"], (x, -0.03, 0.014), (0.088, 0.125, 0.014), bevel=0.5)
    cuff = torus(f"BootCuff_{side}", M["leather_dark"], (x, 0.0, 0.128), 0.09, 0.014, seg=14, ring=5)
    strap_b = torus(f"BootStrap_{side}", M["leather_dark"], (x, 0.0, 0.078), 0.087, 0.009, seg=14, ring=4)
    buckle_b = box(f"BootBuckle_{side}", M["brass"], (x + 0.0, -0.088, 0.078), (0.018, 0.006, 0.014), bevel=0.3)
    legs[side] = leg
    boots[side] = join(f"Boot_{side}", [shaft, toe, sole, cuff, strap_b, buckle_b])

# --------------------------------------------------------------------------- arms and mittens
arms, mittens = {}, {}
for side, sx in (("L", 1), ("R", -1)):
    shoulder = Vector((0.205 * sx, 0.0, 0.575))
    wrist = Vector((0.315 * sx, -0.035, 0.365))
    sleeve = limb(f"Sleeve_{side}", M["coat"], shoulder, wrist, 0.072, 0.064, seg=12)
    cuff_dir = (wrist - shoulder).normalized()
    cuff_rot = Vector((0, 0, 1)).rotation_difference(cuff_dir).to_euler()
    cuff = torus(f"SleeveCuff_{side}", M["apron"], wrist - cuff_dir * 0.015, 0.064, 0.017, rot=tuple(cuff_rot), seg=14, ring=5)
    arms[side] = join(f"Arm_{side}", [sleeve, cuff])
    hand_c = wrist + cuff_dir * 0.05
    palm = sphere(f"MittenPalm_{side}", M["mitten"], hand_c, (0.058, 0.05, 0.068), seg=12, rings=8)
    thumb = sphere(f"MittenThumb_{side}", M["mitten"], hand_c + Vector((-0.03 * sx, -0.04, 0.02)), (0.022, 0.022, 0.03),
                   rot=(0.3, 0.0, 0.0), seg=8, rings=6)
    mittens[side] = join(f"Mitten_{side}", [palm, thumb])

# --------------------------------------------------------------------------- head and face
head = sphere("Head", M["skin"], (0, 0, HEAD_Z), (0.2, 0.188, 0.19), seg=18, rings=12)
nose = sphere("Nose", M["skin"], (0, on_face(0, 0.80) - 0.012, 0.80), (0.022, 0.02, 0.018), seg=10, rings=6)
ears = [sphere(f"Ear{s}", M["skin"], (0.195 * s, 0.0, 0.79), (0.025, 0.035, 0.045), seg=10, rings=6) for s in (1, -1)]
head = join("Head", [head, nose] + ears)

# Hair: back/top cap with a fringe peeking under the hat.
hair_bm = bmesh.new()
bmesh.ops.create_uvsphere(hair_bm, u_segments=16, v_segments=10, radius=1.0)
bm_transform(hair_bm, (0, 0.012, HEAD_Z + 0.012), (0, 0, 0), (0.212, 0.2, 0.2))
cut = bmesh.ops.bisect_plane(hair_bm, geom=hair_bm.verts[:] + hair_bm.edges[:] + hair_bm.faces[:],
                             plane_co=(0, -0.05, HEAD_Z + 0.03), plane_no=(0, -0.55, -0.83), clear_outer=True)
hair = new_obj("Hair", hair_bm, M["hair"])
hair.modifiers.new("Solidify", "SOLIDIFY").thickness = 0.012
fringe = [sphere(f"Fringe{k}", M["hair"], (x, on_face(x, 0.905) - 0.004, 0.905), (0.05, 0.03, 0.03), rot=(0.4, 0, rz),
                 seg=8, rings=5) for k, (x, rz) in enumerate(((-0.08, 0.35), (-0.02, 0.0), (0.05, -0.2), (0.11, -0.5)))]

eye_parts, spark_parts = [], []
for s in (1, -1):
    x, z = 0.072 * s, 0.81
    tilt = face_tilt(x, z)
    eye_parts.append(sphere(f"Eye{s}", M["eye"], (x, on_face(x, z), z), (0.024, 0.012, 0.038), rot=(tilt[0], 0, -tilt[2]), seg=10, rings=6))
    xs, zs = x + 0.008 * s - 0.006, z + 0.014
    spark_parts.append(sphere(f"Spark{s}", M["eye_spark"], (xs, on_face(xs, zs) - 0.008, zs), (0.007, 0.004, 0.009), seg=8, rings=4))
eyes = join("Eyes", eye_parts + spark_parts)
# Keep both materials on the joined Eyes mesh.

brow_parts = []
for s in (1, -1):
    x, z = 0.074 * s, 0.868
    brow_parts.append(box(f"Brow{s}", M["hair"], (x, on_face(x, z) - 0.002, z), (0.03, 0.007, 0.008),
                          rot=(0.2, 0, math.radians(-12 * s)), bevel=0.4))
brows = join("Brows", brow_parts)

mouth = torus("Mouth", M["mouth"], (0, on_face(0, 0.735) - 0.002, 0.738), 0.022, 0.0055,
              rot=(math.radians(90 - 30), 0, 0), scale=(1.0, 1.0, 1.0), seg=14, ring=4)
# keep only the lower half of the ring -> smile
bm = bmesh.new()
bm.from_mesh(mouth.data)
bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, 0.738), plane_no=(0, 0, 1), clear_outer=True)
bmesh.ops.holes_fill(bm, edges=bm.edges[:], sides=8)
bm.to_mesh(mouth.data)
bm.free()

cheek_parts = []
for s in (1, -1):
    x, z = 0.125 * s, 0.765
    tilt = face_tilt(x, z)
    cheek_parts.append(sphere(f"Cheek{s}", M["cheek"], (x, on_face(x, z) + 0.002, z), (0.032, 0.01, 0.02),
                              rot=(tilt[0], 0, -tilt[2]), seg=12, rings=6))
cheeks = join("Cheeks", cheek_parts)

# --------------------------------------------------------------------------- hat (soft, slightly crooked)
HAT_BASE = 0.905
brim = lathe("HatBrim", M["hat"], [(0.0, HAT_BASE - 0.012), (0.27, HAT_BASE - 0.022), (0.30, HAT_BASE - 0.008),
                                    (0.275, HAT_BASE + 0.008), (0.0, HAT_BASE + 0.01)], seg=22)
cone_prof = []
steps = 10
for k in range(steps + 1):
    t = k / steps
    r = 0.165 * (1 - t) ** 1.1 + (0.0 if k == steps else 0.012)
    cone_prof.append((r if k < steps else 0.0, HAT_BASE + 0.40 * t - 0.12 * t ** 3))


def hat_bend(t):
    return (-0.06 * t ** 2.0, 0.17 * t ** 2.6)


cone = lathe("HatCone", M["hat"], cone_prof, seg=16, offset=hat_bend, cap_bottom=True, cap_top=False)
band = torus("HatBand", M["scarf"], (0, 0, HAT_BASE + 0.035), 0.165, 0.02, seg=20, ring=5)
star = sphere("HatStar", M["brass"], (0.06, -0.155, HAT_BASE + 0.04), (0.022, 0.008, 0.022), rot=(0.2, 0, 0.35), seg=5, rings=3, smooth=False)
hat = join("Hat", [cone, brim, band, star])
# Crooked tilt, pivoting on the head.
pivot = Vector((0, 0, HAT_BASE))
hat.data.transform(Matrix.Translation(pivot) @ Matrix.Rotation(math.radians(-7), 4, "Y")
                   @ Matrix.Rotation(math.radians(4), 4, "X") @ Matrix.Translation(-pivot))

# --------------------------------------------------------------------------- groups
torso = join("Body", [body, apron_bib])  # keep Apron separate (solidify)
satchel_obj = join("Satchel", [satchel, satchel_flap, satchel_clasp, strap])
vials = join("Vials", vial_parts)
scarf_obj = join("Scarf", [scarf, scarf_tail])
belt_obj = join("Belt", [belt, buckle])
hair_obj = join("Hair", [hair] + fringe)

# Apply every modifier so the export matches what we see.
for ob in [o for o in COL.objects if o.type == "MESH"]:
    bpy.context.view_layer.objects.active = ob
    for o in COL.objects:
        o.select_set(o == ob)
    for mod in list(ob.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)

# Clean normals: merge doubles and recompute outside normals for closed parts.
for ob in [o for o in COL.objects if o.type == "MESH"]:
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    if ob.name not in ("Apron",):
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()

# --------------------------------------------------------------------------- minimal armature
arm_data = bpy.data.armatures.new("ApprentiRig")
rig = bpy.data.objects.new("ApprentiRig", arm_data)
COL.objects.link(rig)
bpy.context.view_layer.objects.active = rig
for o in COL.objects:
    o.select_set(o == rig)
bpy.ops.object.mode_set(mode="EDIT")
eb = arm_data.edit_bones


def bone(name, head, tail, parent=None):
    b = eb.new(name)
    b.head, b.tail = head, tail
    if parent:
        b.parent = eb[parent]
    return b


bone("Root", (0, 0, 0), (0, 0.12, 0))
bone("Hips", (0, 0, 0.24), (0, 0, 0.42), "Root")
bone("Spine", (0, 0, 0.42), (0, 0, 0.62), "Hips")
bone("Head", (0, 0, 0.62), (0, 0, 0.95), "Spine")
for side, sx in (("L", 1), ("R", -1)):
    bone(f"Arm.{side}", (0.205 * sx, 0, 0.575), (0.315 * sx, -0.035, 0.365), "Spine")
    bone(f"Hand.{side}", (0.315 * sx, -0.035, 0.365), (0.33 * sx, -0.045, 0.3), f"Arm.{side}")
    bone(f"Leg.{side}", (0.095 * sx, 0, 0.24), (0.095 * sx, 0, 0.03), "Hips")
for b in eb:
    b.use_deform = False
bpy.ops.object.mode_set(mode="OBJECT")

BONE_OF = {
    "Body": "Spine", "Apron": "Hips", "Belt": "Hips", "Satchel": "Hips", "Vials": "Hips", "Scarf": "Spine",
    "Head": "Head", "Hair": "Head", "Hat": "Head", "Eyes": "Head", "Brows": "Head", "Mouth": "Head", "Cheeks": "Head",
    "Arm_L": "Arm.L", "Arm_R": "Arm.R", "Mitten_L": "Hand.L", "Mitten_R": "Hand.R",
    "Leg_L": "Leg.L", "Leg_R": "Leg.R", "Boot_L": "Leg.L", "Boot_R": "Leg.R",
}
bpy.context.view_layer.update()
for name, bname in BONE_OF.items():
    ob = bpy.data.objects[name]
    world = ob.matrix_world.copy()
    ob.parent = rig
    ob.parent_type = "BONE"
    ob.parent_bone = bname
    bpy.context.view_layer.update()
    ob.matrix_world = world
bpy.context.view_layer.update()

# --------------------------------------------------------------------------- report
depsgraph = bpy.context.evaluated_depsgraph_get()
tris = 0
for ob in COL.objects:
    if ob.type == "MESH":
        ev = ob.evaluated_get(depsgraph)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        tris += len(me.loop_triangles)
        ev.to_mesh_clear()
mins = Vector((1e9,) * 3)
maxs = Vector((-1e9,) * 3)
for ob in COL.objects:
    if ob.type == "MESH":
        for c in ob.bound_box:
            w = ob.matrix_world @ Vector(c)
            mins = Vector(map(min, mins, w))
            maxs = Vector(map(max, maxs, w))
BUILD_REPORT = {"triangles": tris, "min": tuple(round(v, 3) for v in mins), "max": tuple(round(v, 3) for v in maxs),
                "objects": sorted(o.name for o in COL.objects)}
