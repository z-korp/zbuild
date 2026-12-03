"""Review renders of the ladle grip in fp_stir: right hand + forearm + ladle, 4 views x 3 frames.

Run inside Blender with apprenti.blend open. The posed right hand (with its forearm) and the review
ladle are copied, deformed and in world space, into a temporary scene (light grey background, soft
light, Eevee, 1024x1024); nothing in the model or the main scene is changed, and the temporary scene
is deleted at the end.
"""
import os

import bmesh
import bpy
from mathutils import Matrix, Vector

OUT = os.path.dirname(os.path.abspath(bpy.path.abspath('//stir-review/x')))
SIZE = 1024
FRAMES = [('debut', 0), ('milieu', 22), ('fin', 43)]   # fp_stir: one turn over 44 frames (44 = 0)

main = bpy.context.scene
fp = bpy.data.objects['Apprenti_FP']
pov = bpy.data.objects['POVCam']


def solo(track):
    ad = fp.animation_data
    for t in ad.nla_tracks:
        t.is_solo = False
    ad.nla_tracks[track].is_solo = True


def world_copy(ob, name, keep=None):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), depsgraph=dg)
    me.transform(ob.matrix_world)
    if keep is not None:
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.verts.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.index not in keep], context='VERTS')
        bm.to_mesh(me)
        bm.free()
    return bpy.data.objects.new(name, me)


def right_side_verts(mains):
    right = {g.index for g in mains.vertex_groups if g.name.endswith('_R')}
    return {v.index for v in mains.data.vertices if sum(g.weight for g in v.groups if g.group in right) > 0.5}


def setup_scene():
    sc = bpy.data.scenes.new('StirReview')
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.resolution_x = sc.render.resolution_y = SIZE
    sc.render.resolution_percentage = 100
    sc.view_settings.view_transform = 'AgX'
    w = bpy.data.worlds.new('StirReviewWorld')
    w.use_nodes = True
    bg = w.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.85, 0.85, 0.85, 1)
    bg.inputs['Strength'].default_value = 0.55
    sc.world = w
    key = bpy.data.lights.new('SR_Key', 'AREA')
    key.energy = 14
    key.size = 1.5
    ko = bpy.data.objects.new('SR_Key', key)
    sc.collection.objects.link(ko)
    cam = bpy.data.cameras.new('SR_Cam')
    co = bpy.data.objects.new('SR_Cam', cam)
    sc.collection.objects.link(co)
    sc.camera = co
    return sc, co, ko, w


def aim(cam, target, direction, dist, up_hint):
    cam.location = target + direction.normalized() * dist
    q = (target - cam.location).to_track_quat('-Z', 'Y')
    cam.rotation_euler = q.to_euler()


def run():
    mains = bpy.data.objects['Apprenti_FP_Mains']
    ladle = bpy.data.objects['Prop_Louche']
    keep = right_side_verts(mains)
    sc, cam_ob, key_ob, world = setup_scene()
    made = []
    try:
        for label, f in FRAMES:
            bpy.context.window.scene = main
            # play it inside REVIEW_all: the review ladle is only shown (and so only evaluated) there
            solo('REVIEW_all')
            start = next(m.frame for m in main.timeline_markers if ' fp_stir ' in m.name)
            main.frame_set(start + f)
            bpy.context.view_layer.update()
            hand = world_copy(mains, f'SR_hand_{label}', keep)
            stick = world_copy(ladle, f'SR_ladle_{label}')
            pot = world_copy(bpy.data.objects['Prop_Chaudron'], f'SR_pot_{label}')
            sock = fp.matrix_world @ fp.pose.bones['grip_R'].matrix
            axis = sock.to_3x3().col[1].normalized()        # ladle axis (grip_R Y)
            palm = sock.to_3x3().col[2].normalized()        # grip_R Z points out of the palm
            fingers = palm.cross(axis).normalized()
            center = sock.translation
            cam_up = (pov.matrix_world.to_3x3() @ Vector((0, 1, 0))).normalized()
            thumb_side = axis  # thumb is on the top of the fist, along the handle
            bpy.context.window.scene = sc
            for o in (hand, stick, pot):
                sc.collection.objects.link(o)
            views = {
                'profil_pouce': (-palm.cross(cam_up)).normalized() if abs(palm.dot(cam_up)) < 0.95 else fingers,
                'dessus': cam_up,
                'face_louche': palm,                          # from the ladle side towards the palm
            }
            cam_ob.data.type = 'PERSP'
            cam_ob.data.lens = 70
            for view, d in views.items():
                aim(cam_ob, center, d, 0.5, cam_up)
                key_ob.location = cam_ob.location + cam_up * 0.4
                key_ob.rotation_euler = (center - key_ob.location).to_track_quat('-Z', 'Y').to_euler()
                sc.render.filepath = os.path.join(OUT, f'{label}_{view}.png')
                bpy.ops.render.render(write_still=True, scene=sc.name)
                made.append(sc.render.filepath)
            loc, rot, _ = pov.matrix_world.decompose()
            cam_ob.matrix_world = Matrix.LocRotScale(loc, rot, None)
            cam_ob.data.sensor_fit = 'HORIZONTAL'
            cam_ob.data.angle = pov.data.angle
            cam_ob.data.clip_start = 0.01
            key_ob.location = cam_ob.location + cam_up * 0.5
            key_ob.rotation_euler = (center - key_ob.location).to_track_quat('-Z', 'Y').to_euler()
            sc.render.filepath = os.path.join(OUT, f'{label}_povcam.png')
            bpy.ops.render.render(write_still=True, scene=sc.name)
            made.append(sc.render.filepath)
            for o in (hand, stick, pot):
                m = o.data
                bpy.data.objects.remove(o)
                bpy.data.meshes.remove(m)
    finally:
        bpy.context.window.scene = main
        for o in (cam_ob, key_ob):
            d = o.data
            bpy.data.objects.remove(o)
            if isinstance(d, bpy.types.Camera):
                bpy.data.cameras.remove(d)
            else:
                bpy.data.lights.remove(d)
        bpy.data.scenes.remove(sc)
        bpy.data.worlds.remove(world)
    return made
