"""Blender fixes on six normalised CC0 models of ../glb, asked for by the three.js side.

Run inside Blender with alchimie_props.blend open (interactive session) after build_props.py has been
exec'd in the same namespace (it provides mat(), Kit, box(), T(), finish() ...):
    exec(open('build_props.py').read()); exec(open('fix_cc0.py').read()); fix_all(); export_cc0()

Each model is imported from ../glb/<id>.glb into its own collection cc0_<id>, fixed, and written back
over ../glb/<id>.glb. The pipeline (tools/asset-pipeline/normalize.mjs) would undo these fixes if it is
re-run; fix_all() expects the pipeline output, not an already fixed file (the fixes are not idempotent):
after normalize.mjs, run fix_all() and export_cc0() once again.

- sign_post: the stray _defaultMat face at the foot (y = 0) is deleted; post and panel are separate
  objects; the panel gets UVs over the 0-1 square on its front (u left to right, v bottom to top) so
  the game can map a text texture on it, the post gets packed UVs.
- floor_stone: the walkable plane stays at y = 0 and the raised detail stones are flattened to a 2 cm
  relief (they stood 5-10 cm proud and the feet sank into them); nothing goes below y = 0.
- ing_moondust: the jar is split into MoonDust_Glass (M_glass), MoonDust_Lid (M_wood_dark) and a new
  MoonDust_Powder (M_moondust) inside the glass, so the game can make the glass transparent and the
  powder glow.
- fire_pit: one object per material (logs, log ends, stones) and a new FirePit_Embers object (bed of
  rounded coals under the logs, material M_embers) for the hearth shader.
- wall_stone: the flat room-facing side (Blender -Y, three.js +Z) gets courses of bevelled stones in
  relief (Wall_Stones / Wall_StonesLight, same rhythm and bevel as the tunnel bricks and the ledge).
- ladle: bowl 20 % narrower across (0.31 -> 0.25 m) to clear the cauldron rim while stirring.
"""
import math
import os
import random

import bmesh
import bpy
from mathutils import Matrix, Vector

GLB = os.path.normpath(os.path.join(HERE, '..', 'glb'))
PALETTE.update({'moondust': '#cfd4ff', 'embers': '#ff7a2e'})
CC0 = ['sign_post', 'floor_stone', 'ing_moondust', 'fire_pit', 'wall_stone', 'ladle']


def import_cc0(name):
    c = new_coll('cc0_' + name)
    lc = bpy.context.view_layer.layer_collection.children[c.name]
    bpy.context.view_layer.active_layer_collection = lc
    bpy.ops.import_scene.gltf(filepath=os.path.join(GLB, name + '.glb'))
    root = bpy.data.objects[name]
    # drop the glTF importer's intermediate RootNode empties: parts hang directly under the root
    for o in list(root.children_recursive):
        if o.type == 'EMPTY':
            for ch in list(o.children):
                mw = ch.matrix_world.copy()
                ch.parent = root
                ch.matrix_world = mw
            bpy.data.objects.remove(o)
    # a re-import suffixes the material names (wood.001): drop the unused previous copy, keep the name
    for o in root.children_recursive:
        for m in (o.data.materials if o.type == 'MESH' else []):
            base = m.name.rsplit('.', 1)[0] if m.name[-4:-3] == '.' and m.name[-3:].isdigit() else m.name
            old = bpy.data.materials.get(base)
            if old is not None and old != m and old.users == 0:
                bpy.data.materials.remove(old)
            if base != m.name and base not in bpy.data.materials:
                m.name = base
    return c, root


def split_by_material(ob, names):
    """Separate `ob` into one object per material; names maps material name -> new object name."""
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.separate(type='MATERIAL')
    bpy.ops.object.mode_set(mode='OBJECT')
    out = {}
    for o in bpy.context.selected_objects:
        m = o.data.materials[o.data.polygons[0].material_index] if o.data.polygons else None
        if m is None:
            continue
        for p in o.data.polygons:
            p.material_index = 0
        o.data.materials.clear()
        o.data.materials.append(m)
        base = m.name.split('.')[0]          # a re-import suffixes the material names (.001)
        o.name = o.data.name = names.get(base, f'{ob.name}_{base}')
        out[o.name] = o
    return out




def fix_sign_post():
    c, root = import_cc0('sign_post')
    ob = next(o for o in root.children if o.type == 'MESH')
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bad = [i for i, m in enumerate(ob.data.materials) if m.name.split('.')[0] == '_defaultMat']
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index in bad], context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bm.to_mesh(ob.data)
    bm.free()
    for i in sorted(bad, reverse=True):
        ob.data.materials.pop(index=i)
    parts = split_by_material(ob, {'wood': 'Sign_Post', 'woodDark': 'Sign_Panel'})
    panel = parts['Sign_Panel']
    me = panel.data
    vs = [v.co for v in me.vertices]
    x0, x1 = min(v.x for v in vs), max(v.x for v in vs)
    z0, z1 = min(v.z for v in vs), max(v.z for v in vs)
    uv = me.uv_layers.new(name='UVMap')
    for p in me.polygons:
        for li in p.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            u = (co.x - x0) / (x1 - x0)
            if p.normal.y > 0.5:      # back side: mirrored so it reads the right way round from behind
                u = 1 - u
            uv.data[li].uv = (u, (co.z - z0) / (z1 - z0))
    finish(root, centre=False)
    return root


def fix_floor_stone():
    c, root = import_cc0('floor_stone')
    ob = next(o for o in root.children if o.type == 'MESH')
    ob.name = 'Floor_Tile'
    for v in ob.data.vertices:
        if v.co.z > 1e-4:
            v.co.z *= 0.2            # 0.05 -> 0.01, 0.10 -> 0.02
    finish(root, centre=False)
    return root


def fix_moondust():
    c, root = import_cc0('ing_moondust')
    ob = next(o for o in root.children if o.type == 'MESH')
    LID_Z = 0.233                    # the lid starts at the rim at z 0.231-0.242
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    me_lid = bpy.data.meshes.new('MoonDust_Lid')
    lid = bmesh.new()
    lid.from_mesh(ob.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.calc_center_median().z > LID_Z], context='FACES')
    bmesh.ops.delete(lid, geom=[f for f in lid.faces if f.calc_center_median().z <= LID_Z], context='FACES')
    for b in (bm, lid):
        bmesh.ops.delete(b, geom=[v for v in b.verts if not v.link_faces], context='VERTS')
    bm.to_mesh(ob.data)
    lid.to_mesh(me_lid)
    bm.free()
    lid.free()
    ob.name = ob.data.name = 'MoonDust_Glass'
    ob.data.materials.clear()
    ob.data.materials.append(mat('glass'))
    me_lid.materials.clear()
    me_lid.materials.append(mat('wood_dark'))
    lo = bpy.data.objects.new('MoonDust_Lid', me_lid)
    c.objects.link(lo)
    lo.parent = root
    # powder: a soft heap filling 60 % of the jar, just inside the glass (radius 0.106 -> 0.094)
    k = Kit('MoonDust')

    def heap(bm):
        bmesh.ops.create_cone(bm, cap_ends=True, segments=24, radius1=0.092, radius2=0.094, depth=0.12,
                              matrix=Matrix.Translation((0, 0, 0.075)))
        bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=8, radius=1,
                                  matrix=Matrix.Translation((0, 0, 0.135)) @ Matrix.Diagonal((0.093, 0.093, 0.035, 1)))
    k.add('Powder', 'moondust', heap)
    tmp = k.to_objects('_moondust_tmp', c)
    for o in list(tmp.children):
        o.parent = root
    bpy.data.objects.remove(tmp)
    finish(root, centre=False)
    return root


def fix_fire_pit():
    c, root = import_cc0('fire_pit')
    ob = next(o for o in root.children if o.type == 'MESH')
    split_by_material(ob, {'Wood': 'FirePit_Logs', 'WoodSide': 'FirePit_LogEnds',
                           'Stone_Dark': 'FirePit_StonesDark', 'Stone_Light': 'FirePit_Stones'})
    add_embers(c, root)
    finish(root, centre=False)
    return root


def add_embers(c, root):
    """FirePit_Embers: a bed of puffy coals under and between the logs (the stone ring's inner radius is
    about 0.45 m), resting on the ground (nothing under y = 0)."""
    old = bpy.data.objects.get('FirePit_Embers')
    if old is not None:
        bpy.data.objects.remove(old)
    rnd = random.Random(5)
    k = Kit('FirePit')
    k.add('Embers', 'embers', cyl(0.34, 0.30, 0.03, 24, bevel=0.012))
    for i in range(26):
        a = rnd.uniform(0, 2 * math.pi)
        r = 0.36 * math.sqrt(rnd.random())
        s = rnd.uniform(0.045, 0.08)
        k.add('Embers', 'embers', ico(1, 2), T((r * math.cos(a), r * math.sin(a), s * 0.6 + 0.004),
                                               (0, 0, rnd.uniform(0, 90)), (s, s * rnd.uniform(0.8, 1.1), s * 0.6)))
    tmp = k.to_objects('_fire_tmp', c)
    for o in list(tmp.children):
        o.parent = root
    bpy.data.objects.remove(tmp)
    return bpy.data.objects['FirePit_Embers']


def fix_wall_stone():
    c, root = import_cc0('wall_stone')
    ob = next(o for o in root.children if o.type == 'MESH')
    ob.name = 'Wall_Base'
    ob.data.materials[0].name = 'colormap_wall'      # the floor tile's Kenney colormap keeps 'colormap'
    rnd = random.Random(19)
    k = Kit('Wall')
    FACE_Y = -0.997                  # room-facing plane of the Kenney wall (three.js +Z after export)
    X0, X1, Z0, Z1 = -2.0, 2.0, 0.9, 4.05   # above the dark base band, under the top cap
    rows = 8
    h = (Z1 - Z0) / rows
    for r in range(rows):
        z0 = Z0 + r * h
        x = X0 + (0.0 if r % 2 == 0 else -0.3)
        while x < X1 - 0.05:
            w = rnd.uniform(0.5, 0.8)
            x0, x1 = max(x, X0), min(x + w, X1)
            x += w
            if x1 - x0 < 0.15:
                continue
            part, col = ('Stones', 'stone') if rnd.random() < 0.65 else ('StonesLight', 'stone_light')
            out = rnd.uniform(0.03, 0.05)
            k.add(part, col, box(x1 - x0 - 0.035, out * 2, h - 0.035, bevel=0.03, seg=1),
                  T(((x0 + x1) / 2, FACE_Y, z0 + 0.0175)))
    tmp = k.to_objects('_wall_tmp', c)
    for o in list(tmp.children):
        o.parent = root
    bpy.data.objects.remove(tmp)
    finish(root, centre=False)
    return root


def fix_ladle():
    """Bowl 20 % narrower across (0.31 -> 0.25 m) so it clears the cauldron rim in fp_stir; the handle
    and the bowl depth are unchanged (the bowl is at the top of the model, the game turns it over)."""
    c, root = import_cc0('ladle')
    ob = next(o for o in root.children if o.type == 'MESH')
    ob.name = 'Ladle'
    for v in ob.data.vertices:
        t = min(max((v.co.z - 0.47) / 0.06, 0.0), 1.0)     # eased in over the neck, full on the bowl
        v.co.x *= 1 - 0.2 * t * t * (3 - 2 * t)
    finish(root, centre=False)
    return root


FIXES = [('sign_post', fix_sign_post), ('floor_stone', fix_floor_stone), ('ing_moondust', fix_moondust),
         ('fire_pit', fix_fire_pit), ('wall_stone', fix_wall_stone), ('ladle', fix_ladle)]


def fix_all():
    return {name: fn().name for name, fn in FIXES}


def export_cc0(out=GLB):
    files = {}
    for name, _ in FIXES:
        ob = bpy.data.objects[name]
        bpy.ops.object.select_all(action='DESELECT')
        ob.select_set(True)
        for ch in ob.children_recursive:
            ch.select_set(True)
        bpy.context.view_layer.objects.active = ob
        path = os.path.join(out, name + '.glb')
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_yup=True,
                                  export_apply=True, export_animations=False, export_materials='EXPORT')
        files[name] = path
    return files
