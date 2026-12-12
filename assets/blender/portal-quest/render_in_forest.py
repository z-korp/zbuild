"""Render the exported portal quest GLBs inside the Night Forest layout.

Rebuilds the game's scene from shared/level.js (trees, rocks, stumps, cauldron, quest pieces;
dumped to JSON by `node render_layout.mjs`) with the same forest GLBs, a night sky and
moonlight close to src/atmosphere.js, then renders a wide view from the spawn and a 3/4 view
of each piece among the trees.

  node assets/blender/portal-quest/render_layout.mjs > <tmp>/layout.json
  blender -b --factory-startup --python render_in_forest.py -- <tmp>/layout.json
"""
import bpy, json, math, os, sys
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
FOREST = os.path.join(REPO, 'public', 'models', 'forest')
LAB = os.path.join(REPO, 'public', 'models', 'lab')
QUEST = os.path.join(REPO, 'public', 'models', 'portal-quest')
OUT = os.path.join(REPO, 'docs', 'design', 'portal-quest-renders')
ARGS = sys.argv[sys.argv.index('--') + 1:]
LAYOUT = json.load(open(ARGS[0]))
ONLY = ARGS[1:]  # optional list of shot names


def hexcol(h):
    h = h.lstrip('#')
    srgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb)


def w(x, z):
    """three.js (x, z) on the ground -> Blender (x, y)."""
    return (x, -z)


def lib(path):
    """Import a GLB once into a hidden collection; returns the collection to instance."""
    name = os.path.basename(path)
    c = bpy.data.collections.get(name)
    if c:
        return c
    c = bpy.data.collections.new(name)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    for o in set(bpy.data.objects) - before:
        for uc in list(o.users_collection):
            uc.objects.unlink(o)
        c.objects.link(o)
        # the game tints the white Quaternius foliage atlases per tree (src/forest.js palettes)
        if name.startswith(('q_pine', 'q_common', 'q_maple', 'q_birch', 'q_bush', 'q_fern', 'q_grass', 'q_flower')) and o.type == 'MESH':
            for m in o.data.materials:
                if m and 'Bark' not in m.name and m.use_nodes and not m.get('pq_tinted'):
                    tint_material(m, '2a7a62' if name.startswith('q_pine') else '3c8a5e')
    return c


def tint_material(m, hexc):
    nt = m.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    if not bsdf:
        return
    src = bsdf.inputs['Base Color'].links[0].from_socket if bsdf.inputs['Base Color'].links else None
    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.blend_type = 'MULTIPLY'
    mix.inputs['Factor'].default_value = 1.0
    if src:
        nt.links.new(src, mix.inputs['A'])
    else:
        mix.inputs['A'].default_value = bsdf.inputs['Base Color'].default_value
    mix.inputs['B'].default_value = (*hexcol(hexc), 1)
    nt.links.new(mix.outputs['Result'], bsdf.inputs['Base Color'])
    m['pq_tinted'] = True


def inst(path, x, z, y=0.0, rot=0.0, scale=(1, 1, 1), name=None):
    c = lib(path)
    e = bpy.data.objects.new(name or os.path.basename(path), None)
    e.instance_type = 'COLLECTION'
    e.instance_collection = c
    e.location = (*w(x, z), y)
    e.rotation_euler = (0, 0, rot)
    e.scale = scale
    bpy.context.scene.collection.objects.link(e)
    return e


def build_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    # forest (same files and the same rules as src/forest.js, simplified)
    interior = ['q_pine_1.glb', 'q_pine_3.glb', 'q_pine_4.glb', 'q_pine_5.glb']
    perimeter = ['q_pine_4.glb', 'q_pine_4.glb', 'q_pine_3.glb', 'q_pine_1.glb']
    broad = ['q_common_tree.glb', 'q_maple_1.glb', 'q_birch_1.glb']
    for i, t in enumerate(LAYOUT['TREES']):
        if t['kind'] == 'pine':
            f = (perimeter if t['perimeter'] else interior)[i % 4]
            s = t['scale']
            inst(os.path.join(FOREST, f), t['x'], t['z'], -0.1, t['rotY'], (s * 0.94, s * 0.94, s * (0.9 + (i % 5) * 0.04)))
        else:
            f = 'q_common_tree.glb' if t['perimeter'] else broad[i % 3]
            s = t['scale']
            inst(os.path.join(FOREST, f), t['x'], t['z'], -0.1, t['rotY'], (s, s, s))
    rocks = ['q_rock_1.glb', 'q_rock_2.glb', 'q_rock_3.glb']
    for rk in LAYOUT['ROCKS']:
        per = math.hypot(rk['x'], rk['z']) > LAYOUT['FOREST_RADIUS']
        sxz = rk['radius'] * 0.96
        sy = rk['height'] * (1.15 if per else 0.85)
        inst(os.path.join(FOREST, rocks[rk['variant'] % 3]), rk['x'], rk['z'], -0.06, rk['rotY'],
             (sxz, sxz * (0.9 + (rk['variant'] % 3) * 0.08), sy))
    for st in LAYOUT['STUMPS']:
        inst(os.path.join(FOREST, 'stump_roundDetailed.glb'), st['x'], st['z'], 0, st['rotY'],
             (st['radius'] * 2, st['radius'] * 2, st['height'] / 0.6))
    for lg in LAYOUT['CAMP_LOGS']:
        inst(os.path.join(FOREST, 'log_large.glb'), lg['x'], lg['z'], 0, lg['rotY'], (lg['length'] / 2.6, 0.5, 0.5))
    # undergrowth around the clearing edge
    import random
    r = random.Random(7)
    for k in range(160):
        a = r.uniform(0, 2 * math.pi)
        d = r.uniform(9.5, 30)
        x, z = d * math.cos(a), d * math.sin(a)
        if any(math.hypot(x - p['x'], z - p['z']) < 9 for p in LAYOUT['QUEST_PIECES'].values()):
            continue
        f = r.choice(['q_fern.glb', 'q_bush.glb', 'q_grass.glb', 'q_grass.glb', 'q_flower.glb', 'q_bush_flowers.glb'])
        s = r.uniform(0.7, 1.2)
        inst(os.path.join(FOREST, f), x, z, 0, r.uniform(0, 6.3), (s, s, s))
    # cauldron and fire
    inst(os.path.join(LAB, 'fire_pit.glb'), 0, 0)
    inst(os.path.join(LAB, 'cauldron.glb'), 0, 0)
    # quest pieces where shared/level.js puts them
    P = LAYOUT['QUEST_PIECES']
    for key, file in (('portal', 'portal.glb'), ('island', 'acid_island.glb'), ('ledge', 'high_ledge.glb'), ('tunnel', 'narrow_tunnel.glb')):
        p = P[key]
        inst(os.path.join(QUEST, file), p['x'], p['z'], 0, p['rotY'], name=f'quest_{key}')
    for k, spot in enumerate(LAYOUT['STONE_SPOTS']):
        x, y, z = spot['stone']
        inst(os.path.join(QUEST, f'stone_{k + 1}.glb'), x, z, y, 0.0, name=f'stone_{k + 1}')
    # hide the activated portal surface (it is hidden in game until the portal opens)
    for o in bpy.data.collections['portal.glb'].objects:
        if o.name.startswith('portal_active'):
            o.hide_render = True
    # ground
    bpy.ops.mesh.primitive_circle_add(vertices=96, radius=70, fill_type='NGON')
    g = bpy.context.active_object
    gm = bpy.data.materials.new('ground')
    gm.use_nodes = True
    bsdf = gm.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (*hexcol('2b4436'), 1)
    bsdf.inputs['Roughness'].default_value = 1.0
    g.data.materials.append(gm)
    # clearing: trampled earth around the cauldron
    bpy.ops.mesh.primitive_circle_add(vertices=64, radius=LAYOUT['CLEARING_RADIUS'], fill_type='NGON', location=(0, 0, 0.005))
    cl = bpy.context.active_object
    cm = bpy.data.materials.new('clearing')
    cm.use_nodes = True
    cm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*hexcol('2f3326'), 1)
    cl.data.materials.append(cm)
    # night: sky, moon, cool rim, campfire
    world = bpy.data.worlds.new('night')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (*hexcol('132546'), 1)
    world.node_tree.nodes['Background'].inputs[1].default_value = 1.6
    sc.world = world

    def light(name, kind, energy, color, rot=(0, 0, 0), loc=(0, 0, 0), size=None):
        l = bpy.data.lights.new(name, kind)
        l.energy = energy
        l.color = hexcol(color)
        if size is not None:
            l.shadow_soft_size = size
        o = bpy.data.objects.new(name, l)
        o.rotation_euler = [math.radians(a) for a in rot]
        o.location = loc
        sc.collection.objects.link(o)
    light('moon', 'SUN', 2.6, 'd2e6ff', rot=(48, 0, 200))
    light('rim', 'SUN', 0.7, '6398cc', rot=(70, 0, 20))
    light('fill', 'SUN', 0.5, '335548', rot=(160, 0, 0))
    light('fire', 'POINT', 350, 'ff9a4a', loc=(0, 0, 1.3), size=0.4)
    light('acid', 'POINT', 260, '9dff5a', loc=(*w(LAYOUT['ACID']['x'], LAYOUT['ACID']['z']), 1.2), size=0.5)
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.resolution_x, sc.render.resolution_y = 1280, 720
    sc.render.dither_intensity = 0
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGB'
    sc.render.image_settings.color_depth = '8'
    sc.render.image_settings.compression = 100
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.view_settings.exposure = 0.6
    try:
        sc.eevee.use_shadows = True
    except AttributeError:
        pass


def shot(name, eye, target, lens=28, clear=2.2):
    if ONLY and name not in ONLY:
        return
    sc = bpy.context.scene
    cam = bpy.data.objects.get('cam') or bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    if cam.name not in sc.collection.objects:
        sc.collection.objects.link(cam)
    cam.data.lens = lens
    cam.data.clip_end = 300
    e = Vector((*w(eye[0], eye[2]), eye[1]))
    t = Vector((*w(target[0], target[2]), target[1]))
    cam.location = e
    cam.rotation_euler = (t - e).to_track_quat('-Z', 'Y').to_euler()
    sc.camera = cam
    # keep the line of sight free: hide forest props standing between the camera and the target
    a2, b2 = e.xy, t.xy
    seg = b2 - a2
    for o in sc.collection.objects:
        if o.instance_type != 'COLLECTION' or o.name.startswith(('quest_', 'stone_')):
            continue
        p = o.location.xy
        k = max(0.0, min(1.0, (p - a2).dot(seg) / seg.length_squared))
        o.hide_render = (p - (a2 + seg * k)).length < clear and k < 0.85
    sc.render.filepath = os.path.join(OUT, f'{name}.png')
    bpy.ops.render.render(write_still=True)


def main():
    os.makedirs(OUT, exist_ok=True)
    build_scene()
    P = LAYOUT['QUEST_PIECES']
    # three.js coordinates (x, y up, z) for eyes and targets
    shot('context_spawn', (0, 1.6, 6.5), (0, 3.2, -10), lens=24)
    shot('context_overview', (14, 26, 26), (0, 0, 0), lens=20)
    shot('portal', (6.5, 2.4, -1.5), (0, 3.4, -10), lens=26)
    shot('acid_island', (-8.0, 4.6, 5.5), (-19, 0.4, 0), lens=24)
    shot('high_ledge', (12.0, 3.0, 5.5), (20, 1.4, 0), lens=26)
    shot('narrow_tunnel', (2.2, 2.0, 11.0), (0, 1.0, 18.5), lens=26)
    shot('narrow_tunnel_chamber', (0, 9.5, 29.5), (0, 0.5, 22.0), lens=30)
    shot('stones', (-17.2, 1.9, 1.9), (-19, 1.2, 0), lens=40)
    shot('portal_holes', (1.2, 2.4, -3.0), (0, 3.6, -10), lens=20)


main()
