"""Review renders of the POV grimoire (run inside Blender with apprenti.blend open).

render_clip(clip, frames, out_dir): solo the clip's NLA track and render the POV camera on the given
frames (clip-local), so each frame matches the game's viewmodel framing (78 deg horizontal FOV).
render_turntable(out_dir, n): the book alone, open, seen from a few angles around it.
"""
import os

import bpy
from mathutils import Vector

fp = bpy.data.objects['Apprenti_FP']
HIDE_3P = ('Apprenti_', 'TP_Prop_', 'Prop_')


def _setup(res=(960, 540)):
    sc = bpy.context.scene
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'
    sc.render.film_transparent = False
    for o in bpy.data.objects:
        if o.type != 'MESH':
            continue
        hide = o.name.startswith(HIDE_3P) and o.name != 'Apprenti_FP_Mains'
        o.hide_render = hide
    # the review stand-ins (vial, ladle...) have keyed visibility: leave their collections out of the render
    for lc in bpy.context.view_layer.layer_collection.children:
        if lc.name.endswith('Preview_Props'):
            lc.exclude = True
    return sc


def solo(clip):
    ad = fp.animation_data
    ad.action = None
    for t in ad.nla_tracks:
        t.is_solo = False
        t.mute = t.name != clip
    tr = ad.nla_tracks[clip]
    tr.is_solo = True
    return tr.strips[0]


def render_clip(clip, frames, out_dir, cam='POVCam', prefix=None):
    sc = _setup()
    sc.camera = bpy.data.objects[cam]
    strip = solo(clip)
    os.makedirs(out_dir, exist_ok=True)
    paths = []
    for f in frames:
        sc.frame_set(int(strip.frame_start + f))
        p = os.path.join(out_dir, f'{prefix or clip}_f{f:02d}.png')
        sc.render.filepath = p
        bpy.ops.render.render(write_still=True)
        paths.append(p)
    return paths


def unsolo():
    for t in fp.animation_data.nla_tracks:
        t.is_solo = False
        t.mute = False
    for lc in bpy.context.view_layer.layer_collection.children:
        if lc.name.endswith('Preview_Props'):
            lc.exclude = False
    fp.animation_data.nla_tracks['REVIEW_all'].is_solo = True


def render_turntable(out_dir, n=6, clip='fp_book_idle', frame=0, dist=0.95, height=0.22):
    """The open book alone (hands hidden) from n angles around it, camera aimed at the book."""
    sc = _setup()
    strip = solo(clip)
    sc.frame_set(int(strip.frame_start + frame))
    hands = bpy.data.objects['Apprenti_FP_Mains']
    was = hands.hide_render
    hands.hide_render = True
    sock = fp.pose.bones['book_socket']
    centre = fp.matrix_world @ sock.head
    cam = bpy.data.objects.get('GrimoireTurnCam')
    if cam is None:
        cam = bpy.data.objects.new('GrimoireTurnCam', bpy.data.cameras.new('GrimoireTurnCam'))
        bpy.context.scene.collection.objects.link(cam)
    cam.data.lens = 50
    # book frame: the socket's world rotation (X right, Y up the page, Z to the reader)
    m = (fp.matrix_world @ sock.matrix).to_3x3().normalized()
    right, up, front = m.col[0], m.col[1], m.col[2]
    os.makedirs(out_dir, exist_ok=True)
    paths = []
    import math
    for i in range(n):
        a = math.radians(-70 + 140 * i / max(n - 1, 1))
        d = (front * math.cos(a) + right * math.sin(a)) * dist + up * height
        cam.location = centre + d
        look = (centre - cam.location).normalized()
        cam.rotation_euler = look.to_track_quat('-Z', 'Y').to_euler()
        # roll so the page's up stays up on screen
        sc.camera = cam
        p = os.path.join(out_dir, f'turn_{i:02d}.png')
        sc.render.filepath = p
        bpy.ops.render.render(write_still=True)
        paths.append(p)
    hands.hide_render = was
    return paths
