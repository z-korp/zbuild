"""Review renders of the current right FP hand (open hand and fist, 6 views each).

Run inside Blender with apprenti.blend open. The posed right hand is copied (deformed, world space)
into a temporary scene with a neutral light-grey background and soft lighting; nothing in the
model or the main scene is changed, and the temporary scene is deleted at the end.
"""
import math
import os

import bpy
from mathutils import Matrix, Vector

OUT = os.path.dirname(os.path.abspath(bpy.path.abspath('//hands-review/x')))
SIZE = 1024
# (pose name, NLA track, clip frame): fp_grab frame 10 is the open reaching hand, fp_punch frame 7 the fist
# close-up views use the open reaching hand (fp_grab frame 10) and the fist (fp_punch frame 7); the POV views use
# the hand held out palm up (fp_hold frame 0) and the guard fist (fp_punch frame 0), where it fills about 15-20 % of the frame
POSES = [('ouverte', 'fp_grab', 10, 'fp_hold', 0), ('poing', 'fp_punch', 7, 'fp_punch', 0)]

main = bpy.context.scene
fp = bpy.data.objects['Apprenti_FP']
MAINS = 'Apprenti_FP_Mains'  # object to review (can be set before calling run())
mains = None
pov = bpy.data.objects['POVCam']


def solo(track):
    ad = fp.animation_data
    for t in ad.nla_tracks:
        t.is_solo = False
    ad.nla_tracks[track].is_solo = True


def right_hand_copy(name):
    global mains
    mains = bpy.data.objects[MAINS]
    """Deformed right hand as a new world-space mesh object (vertices weighted to *_R bones only)."""
    dg = bpy.context.evaluated_depsgraph_get()
    ev = mains.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev, depsgraph=dg)
    me.transform(mains.matrix_world)
    right = {g.index for g in mains.vertex_groups if g.name.endswith('_R')}
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(me)
    keep = set()
    for v in mains.data.vertices:
        if sum(g.weight for g in v.groups if g.group in right) > 0.5:
            keep.add(v.index)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.index not in keep], context='VERTS')
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    return bpy.data.objects.new(name, me)


def hand_frame():
    pb = fp.pose.bones['Hand_R']
    m = fp.matrix_world @ pb.matrix
    rest = fp.data.bones['Hand_R'].matrix_local.to_3x3()
    rot = m.to_3x3().normalized()
    fingers = rot.col[1].normalized()
    palm = (rot @ (rest.inverted() @ Vector((0, 0, -1)))).normalized()
    thumb = (fp.matrix_world @ fp.pose.bones['Thumb2_R'].head) - m.translation
    thumb = (thumb - thumb.project(fingers) - thumb.project(palm)).normalized()
    return fingers, palm, thumb


def look_at(cam, target, direction, dist):
    cam.location = target + direction.normalized() * dist
    q = (target - cam.location).to_track_quat('-Z', 'Y')
    cam.rotation_euler = q.to_euler()


def setup_scene():
    sc = bpy.data.scenes.new('HandsReview')
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.resolution_x = SIZE
    sc.render.resolution_y = SIZE
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.view_settings.view_transform = 'AgX'
    w = bpy.data.worlds.new('HandsReviewWorld')
    w.use_nodes = True
    bg = w.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.85, 0.85, 0.85, 1)
    bg.inputs['Strength'].default_value = 0.55
    sc.world = w
    key = bpy.data.lights.new('HR_Key', 'AREA')
    key.energy = 14
    key.size = 1.5
    ko = bpy.data.objects.new('HR_Key', key)
    sc.collection.objects.link(ko)
    cam = bpy.data.cameras.new('HR_Cam')
    co = bpy.data.objects.new('HR_Cam', cam)
    sc.collection.objects.link(co)
    sc.camera = co
    return sc, co, ko, w


def run():
    sc, cam_ob, key_ob, world = setup_scene()
    made = []
    try:
        for pose, track, f, pov_track, pov_f in POSES:
            bpy.context.window.scene = main
            solo(track)
            main.frame_set(f)
            bpy.context.view_layer.update()
            hand = right_hand_copy(f'HR_hand_{pose}')
            fingers, palm, thumb = hand_frame()
            bpy.context.window.scene = sc
            sc.collection.objects.link(hand)
            # frame the hand itself (the bare forearm runs out of the picture)
            center = (fp.matrix_world @ fp.pose.bones['Hand_R'].head) + fingers * 0.075
            radius = 0.12
            views = {
                'dos': -palm,
                'paume': palm,
                'profil_pouce': thumb,
                'profil_auriculaire': -thumb,
                '3-4': (-palm + thumb + fingers * 0.8),
            }
            for view, d in views.items():
                cam_ob.data.type = 'PERSP'
                cam_ob.data.lens = 70
                look_at(cam_ob, center, d, radius * 4.2)
                # soft key light from above-front of the camera side
                key_ob.location = cam_ob.location + Vector((0, 0, radius * 3))
                key_ob.rotation_euler = (center - key_ob.location).to_track_quat('-Z', 'Y').to_euler()
                sc.render.filepath = os.path.join(OUT, f'{pose}_{view}.png')
                bpy.ops.render.render(write_still=True, scene=sc.name)
                made.append(sc.render.filepath)
            # POV: the game camera itself (square crop of its 78 degree view), hand in its POV pose
            sc.collection.objects.unlink(hand)
            m = hand.data
            bpy.data.objects.remove(hand)
            bpy.data.meshes.remove(m)
            bpy.context.window.scene = main
            solo(pov_track)
            main.frame_set(pov_f)
            bpy.context.view_layer.update()
            hand = right_hand_copy(f'HR_hand_{pose}_pov')
            bpy.context.window.scene = sc
            sc.collection.objects.link(hand)
            loc, rot, _ = pov.matrix_world.decompose()  # POVCam carries a scale from the head bone
            cam_ob.matrix_world = Matrix.LocRotScale(loc, rot, None)
            cam_ob.data.sensor_fit = 'HORIZONTAL'
            cam_ob.data.angle = pov.data.angle
            cam_ob.data.clip_start = 0.01
            key_ob.location = cam_ob.location + Vector((0, 0, 0.5))
            key_ob.rotation_euler = (center - key_ob.location).to_track_quat('-Z', 'Y').to_euler()
            sc.render.filepath = os.path.join(OUT, f'{pose}_pov.png')
            bpy.ops.render.render(write_still=True, scene=sc.name)
            made.append(sc.render.filepath)
            sc.collection.objects.unlink(hand)
            m = hand.data
            bpy.data.objects.remove(hand)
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
