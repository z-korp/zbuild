"""Render one 3/4 view per object (Eevee, light grey background, soft sun) for the common board.

Run in the same Blender session as build_props.py (after build_all()). Writes _renders/<id>.png;
the board itself is assembled with ImageMagick (see the README of this folder).
"""
import math
import os

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__)) if '__file__' in globals() else bpy.path.abspath('//')
NAMES = ['ing_mandrake', 'ing_newt_eye', 'ing_phoenix_feather', 'ing_toad_slime', 'obstacle_acid_pit',
         'obstacle_ledge', 'obstacle_tunnel', 'exit_portal']


def setup():
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.resolution_x = sc.render.resolution_y = 640
    sc.view_settings.view_transform = 'Standard'
    w = bpy.data.worlds.get('Board') or bpy.data.worlds.new('Board')
    w.use_nodes = True
    bg = w.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.62, 0.6, 0.57, 1)
    bg.inputs['Strength'].default_value = 1.0
    sc.world = w
    sun = bpy.data.objects.get('Board_Sun')
    if not sun:
        sun = bpy.data.objects.new('Board_Sun', bpy.data.lights.new('Board_Sun', 'SUN'))
        sc.collection.objects.link(sun)
    sun.data.energy = 3.0
    sun.data.angle = math.radians(20)
    sun.rotation_euler = (math.radians(40), math.radians(10), math.radians(-35))
    cam = bpy.data.objects.get('Board_Cam')
    if not cam:
        cam = bpy.data.objects.new('Board_Cam', bpy.data.cameras.new('Board_Cam'))
        sc.collection.objects.link(cam)
    cam.data.lens = 50
    sc.camera = cam
    floor = bpy.data.objects.get('Board_Floor')
    if not floor:
        me = bpy.data.meshes.new('Board_Floor')
        me.from_pydata([(-1, -1, 0), (1, -1, 0), (1, 1, 0), (-1, 1, 0)], [], [(0, 1, 2, 3)])
        floor = bpy.data.objects.new('Board_Floor', me)
        sc.collection.objects.link(floor)
        m = bpy.data.materials.new('Board_Floor')
        m.use_nodes = True
        m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.55, 0.53, 0.5, 1)
        m.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 1
        me.materials.append(m)
    return sc, cam, floor


def render_all():
    sc, cam, floor = setup()
    out = os.path.join(HERE, '_renders')
    os.makedirs(out, exist_ok=True)
    made = []
    for name in NAMES:
        ob = bpy.data.objects[name]
        parts = [o for o in [ob] + list(ob.children_recursive) if o.type == 'MESH']
        for o in bpy.data.objects:
            if o.type == 'MESH' and o.name != 'Board_Floor':
                show = o in parts
                o.hide_render = not show
                o.hide_set(not show)
        ob.location = (0, 0, 0)
        bpy.context.view_layer.update()
        # the object is an Empty with one mesh per part: frame the parts' bounding boxes
        corners = [o.matrix_world @ Vector(c) for o in parts for c in o.bound_box]
        lo = Vector([min(c[i] for c in corners) for i in range(3)])
        hi = Vector([max(c[i] for c in corners) for i in range(3)])
        size = (hi - lo).length
        centre = (lo + hi) / 2
        floor.scale = (size * 3, size * 3, 1)
        floor.location = (0, 0, min(lo.z, 0) - 0.001)
        d = Vector((0.75, -1.0, 0.62)).normalized()
        cam.location = centre + d * size * 1.55
        cam.rotation_euler = (centre - cam.location).to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = os.path.join(out, name + '.png')
        bpy.ops.render.render(write_still=True)
        made.append(sc.render.filepath)
    for o in bpy.data.objects:
        o.hide_render = False
        o.hide_set(False)
    return made
