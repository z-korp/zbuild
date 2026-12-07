import bpy, re, os, json, sys

BASE = r"C:\Users\picho\orca\workspaces\zfusion\pc-blender-3d"
D3 = os.path.join(BASE, "preview", "characters", "3d")
BLEND = os.path.join(D3, "psx_arms_peak.blend")
GLB = os.path.join(D3, "psx_arms_peak.glb")
DOCS = os.path.join(BASE, "docs", "blender-psx-arms-preview")
SHEET = os.path.join(DOCS, "psx_arms_peak_preview.png")
TMP = os.path.join(os.environ["TEMP"], "psx_frames")
os.makedirs(DOCS, exist_ok=True)
os.makedirs(TMP, exist_ok=True)

sc = bpy.context.scene
m = bpy.data.objects["ArmsMesh"]
rig = bpy.data.objects["ArmsRig"]
me = m.data


def srgb(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c] + [1]


# --- texture path fix (original kept in psx_arms_raw) ---
img = bpy.data.images["arms_01.png"]
img.filepath = "//psx_arms_raw/arms_01.png"
img.reload()


def mk(name, hexc, rough, sss=0.0, tex=False, metal=0.0):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial"); out.location = (400, 0)
    b = nt.nodes.new("ShaderNodeBsdfPrincipled"); b.location = (100, 0)
    nt.links.new(b.outputs[0], out.inputs[0])
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    col = srgb(hexc)
    if tex:
        # Peach base, multiplied by a lifted luminance of the PSX texture:
        # keeps nails/knuckles as soft hints, drops the PSX colour noise.
        t = nt.nodes.new("ShaderNodeTexImage"); t.image = img; t.location = (-600, 200)
        bw = nt.nodes.new("ShaderNodeRGBToBW"); bw.location = (-350, 250)
        mr = nt.nodes.new("ShaderNodeMapRange"); mr.location = (-180, 300)
        mr.inputs["From Min"].default_value = 0.25
        mr.inputs["From Max"].default_value = 0.6
        mr.inputs["To Min"].default_value = 0.82
        mr.inputs["To Max"].default_value = 1.0
        mix = nt.nodes.new("ShaderNodeMix"); mix.data_type = "RGBA"; mix.blend_type = "MULTIPLY"
        mix.location = (-120, 80)
        mix.inputs["Factor"].default_value = 1.0
        mix.inputs[6].default_value = col
        nt.links.new(t.outputs[0], bw.inputs[0])
        nt.links.new(bw.outputs[0], mr.inputs[0])
        nt.links.new(mr.outputs[0], mix.inputs[7])
        nt.links.new(mix.outputs[2], b.inputs["Base Color"])
        b.inputs["Subsurface Weight"].default_value = sss
        b.inputs["Subsurface Radius"].default_value = (1.0, 0.45, 0.3)
        b.inputs["Subsurface Scale"].default_value = 0.02
    else:
        b.inputs["Base Color"].default_value = col
    return mat


skin = mk("Mat_Peau_Peak", "#F0B995", 0.68, 0.12, True)
sleeve = mk("Mat_Manchette_Peak", "#D86A2E", 0.8)
cuff = mk("Mat_Bordure_Peak", "#C9A23F", 0.45, metal=0.35)
orig = bpy.data.materials.get("Arms")
if orig:
    orig.name = "Mat_PSX_Original_Ref"
    orig.use_fake_user = True

# --- per-face material: hands = skin, forearm near wrist = gold cuff, rest = sleeve ---
gi = {g.index: g.name for g in m.vertex_groups}
handre = re.compile(r"^(hand|palm|f_|thumb)")
hs = []
for v in me.vertices:
    tot = sum(g.weight for g in v.groups) or 1
    hs.append(sum(g.weight for g in v.groups if handre.match(gi[g.group])) / tot)
inv = m.matrix_world.inverted()
segs = []
for s in "LR":
    b = rig.data.bones["forearm." + s]
    segs.append((inv @ (rig.matrix_world @ b.head_local), inv @ (rig.matrix_world @ b.tail_local)))
me.materials.clear()
for x in (skin, sleeve, cuff):
    me.materials.append(x)
for p in me.polygons:
    if sum(hs[i] for i in p.vertices) / len(p.vertices) > 0.5:
        p.material_index = 0
        continue
    best = None
    for hd, tl in segs:
        d = tl - hd
        t = (p.center - hd).dot(d) / d.length_squared
        dist = (hd + d * max(0, min(1, t)) - p.center).length
        if best is None or dist < best[0]:
            best = (dist, t)
    p.material_index = 2 if best[1] > 0.80 else 1

# --- POVCam ---
cam = bpy.data.objects.get("Camera") or bpy.data.objects["POVCam"]
cam.name = "POVCam"; cam.data.name = "POVCam"
cam.data.lens_unit = "FOV"; cam.data.angle = 78 * 3.14159265 / 180; cam.data.clip_start = 0.01
sc.camera = cam

# --- NLA REVIEW_all ---
ORDER = ["rest", "relax", "guard_draw", "guard_idle", "jab.L", "jab.R", "push.L", "push.R",
         "grab.L", "grab.R", "knife_draw", "knife_idle", "knife_hit_01", "knife_hit_02",
         "finger_gun_idle", "finger_gun_fire", "finger_gun_broken", "finger_gun_fix"]
ad = rig.animation_data or rig.animation_data_create()
for t in list(ad.nla_tracks):
    ad.nla_tracks.remove(t)
ad.action = None
tr = ad.nla_tracks.new(); tr.name = "REVIEW_all"
f = 1
table = []
for n in ORDER:
    a = bpy.data.actions[n]
    s = tr.strips.new(n, int(f), a)
    s.extrapolation = "HOLD_FORWARD"
    table.append({"name": n, "frames": int(a.frame_range[1] - a.frame_range[0] + 1),
                  "sec": round((a.frame_range[1] - a.frame_range[0] + 1) / sc.render.fps, 2),
                  "nla_start": int(s.frame_start), "nla_end": int(s.frame_end)})
    f = s.frame_end + 6
tr.strips[0].extrapolation = "HOLD"
tr.is_solo = True
sc.frame_start = 1
sc.frame_end = int(tr.strips[-1].frame_end)

# --- scene look ---
vl = bpy.context.view_layer
for c in vl.layer_collection.children:
    if c.name in ("Ref", "WGTS_ArmsRig"):
        c.exclude = True
w = sc.world or bpy.data.worlds.new("World"); sc.world = w; w.use_nodes = True
bg = w.node_tree.nodes.get("Background")
if bg:
    bg.inputs[0].default_value = (0.32, 0.36, 0.42, 1)
    bg.inputs[1].default_value = 1.0
if not bpy.data.objects.get("KeySun"):
    l = bpy.data.lights.new("KeySun", "SUN"); l.energy = 3.0; l.color = (1, 0.95, 0.88)
    o = bpy.data.objects.new("KeySun", l); sc.collection.objects.link(o); o.rotation_euler = (0.9, 0.2, 0.6)
sc.render.engine = "BLENDER_EEVEE"

# knife prop visible only during knife_* strips of REVIEW_all
knife = bpy.data.objects.get("knife_dummy")
if knife:
    kr = [(s["nla_start"], s["nla_end"]) for s in table if s["name"].startswith("knife")]
    k0, k1 = kr[0][0], kr[-1][1]

    def keyhide(fr, val):
        knife.hide_viewport = val; knife.hide_render = val
        knife.keyframe_insert("hide_viewport", frame=fr)
        knife.keyframe_insert("hide_render", frame=fr)

    keyhide(1, True); keyhide(k0, False); keyhide(k1 + 1, True)
    for fc in knife.animation_data.action.fcurves if hasattr(knife.animation_data.action, "fcurves") else []:
        for kp in fc.keyframe_points:
            kp.interpolation = "CONSTANT"
sc.frame_set(1)
bpy.ops.wm.save_as_mainfile(filepath=BLEND)

# --- GLB (all actions as separate animations, skinned, 3 material slots) ---
bpy.ops.object.select_all(action="DESELECT")
for o in (m, rig):
    o.select_set(True)
bpy.ops.export_scene.gltf(filepath=GLB, export_format="GLB", use_selection=True,
                          export_animation_mode="ACTIONS", export_skins=True,
                          export_apply=False, export_yup=True)

# --- contact sheet 3x2 from POVCam ---
POSES = [(40, "relax"), (130, "guard_idle"), (182, "jab.L"), (250, "push.L"),
         (395, "knife_idle"), (505, "finger_gun_idle")]
W, H = 640, 360
sc.render.resolution_x = W; sc.render.resolution_y = H; sc.render.resolution_percentage = 100
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGBA"
tiles = []
for fr, n in POSES:
    sc.frame_set(fr)
    p = os.path.join(TMP, f"{fr:04d}.png")
    sc.render.filepath = p
    bpy.ops.render.render(write_still=True)
    tiles.append(p)
cols, rows = 3, 2
sheet = [0.0] * (W * cols * H * rows * 4)
for idx, p in enumerate(tiles):
    im = bpy.data.images.load(p)
    px = list(im.pixels)
    cx, cy = idx % cols, rows - 1 - idx // cols
    for y in range(H):
        src = y * W * 4
        dst = ((cy * H + y) * W * cols + cx * W) * 4
        sheet[dst:dst + W * 4] = px[src:src + W * 4]
    bpy.data.images.remove(im)
out = bpy.data.images.new("sheet", W * cols, H * rows, alpha=True)
out.pixels = sheet
out.filepath_raw = SHEET
out.file_format = "PNG"
out.save()

info = {"bones_total": len(rig.data.bones), "bones_deform": sum(b.use_deform for b in rig.data.bones),
        "anims": table, "fps": sc.render.fps, "frame_end": sc.frame_end}
with open(os.path.join(TMP, "info.json"), "w") as fh:
    json.dump(info, fh, indent=1)
print("PSX_DONE")
