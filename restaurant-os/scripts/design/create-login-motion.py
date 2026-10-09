"""Create the original MaWall Login V5 motion study in Blender.

Run with Blender, never a system Python interpreter:
  blender --background --python create-login-motion.py -- --output-dir PATH

Only a still preview is rendered. The saved project contains the full loop;
render the animation in a separate Blender process after reviewing the still.
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
import sys
import time

import bpy
from mathutils import Vector


def arguments():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--preview-only", action="store_true",
                        help="Skip saving the editable .blend; render the still only.")
    parser.add_argument("--frames", type=int, default=240)
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--resolution", type=int, default=1080,
                        help="Square render width and height, in pixels.")
    parser.add_argument("--samples", type=int, default=64)
    parser.add_argument("--engine", choices=("cycles", "eevee"), default="cycles")
    parser.add_argument("--preview-frame", type=int, default=102)
    args = parser.parse_args(argv)
    if args.frames < 24 or args.fps < 12 or args.resolution < 256 or args.samples < 8:
        parser.error("Use at least 24 frames, 256 pixels and 8 samples.")
    return args


ARGS = arguments()
OUT = Path(ARGS.output_dir).resolve()
OUT.mkdir(parents=True, exist_ok=True)
TAU = math.tau
PERIOD = ARGS.frames
BUILD_STARTED = time.perf_counter()

# This process owns its scene. The user's open Blender session is untouched.
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
# Blender 4.x names this EEVEE_NEXT; 5.2 uses EEVEE again.
engine_ids = {item.identifier for item in scene.render.bl_rna.properties["engine"].enum_items}
scene.render.engine = ("CYCLES" if ARGS.engine == "cycles" else
                       "BLENDER_EEVEE" if "BLENDER_EEVEE" in engine_ids else "BLENDER_EEVEE_NEXT")
scene.render.resolution_x = ARGS.resolution
scene.render.resolution_y = ARGS.resolution
scene.render.resolution_percentage = 100
scene.render.fps = ARGS.fps
scene.render.fps_base = 1
scene.frame_start = 1
scene.frame_end = PERIOD
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.render.film_transparent = False
scene.render.filepath = str(OUT / "frames" / "frame_")
DEVICE = "EEVEE GPU"
if ARGS.engine == "cycles":
    scene.cycles.samples = ARGS.samples
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.02
    scene.cycles.max_bounces = 7
    scene.cycles.diffuse_bounces = 4
    scene.cycles.glossy_bounces = 4
    scene.cycles.transmission_bounces = 4
    scene.render.use_persistent_data = True
    prefs = bpy.context.preferences.addons["cycles"].preferences
    try:
        prefs.compute_device_type = "OPTIX"
        prefs.get_devices()
        gpu_devices = [device for device in prefs.devices if device.type == "OPTIX"]
        if not gpu_devices:
            prefs.compute_device_type = "CUDA"
            prefs.get_devices()
            gpu_devices = [device for device in prefs.devices if device.type == "CUDA"]
        for device in prefs.devices:
            device.use = device in gpu_devices
        scene.cycles.device = "GPU" if gpu_devices else "CPU"
        DEVICE = ", ".join(device.name for device in gpu_devices) if gpu_devices else "Cycles CPU"
    except Exception as error:
        scene.cycles.device = "CPU"
        DEVICE = f"Cycles CPU (GPU setup unavailable: {type(error).__name__})"
if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
    scene.eevee.taa_render_samples = ARGS.samples
scene.view_settings.view_transform = "AgX"
try:
    scene.view_settings.look = "AgX - Medium High Contrast"
except TypeError:
    pass
scene.view_settings.exposure = -0.1


def linear_channel(value):
    value /= 255.0
    return value / 12.92 if value < 0.04045 else ((value + 0.055) / 1.055) ** 2.4


def rgba(hex_color):
    hex_color = hex_color.lstrip("#")
    return tuple(linear_channel(int(hex_color[index:index + 2], 16))
                 for index in (0, 2, 4)) + (1.0,)


def material(name, color, roughness=0.42, metallic=0.0, grain=False):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = rgba(color)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = rgba(color)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Coat Weight"].default_value = 0.12
    shader.inputs["Coat Roughness"].default_value = 0.38
    if grain:
        noise = mat.node_tree.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 155
        noise.inputs["Detail"].default_value = 2
        bump = mat.node_tree.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.065
        bump.inputs["Distance"].default_value = 0.006
        mat.node_tree.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        mat.node_tree.links.new(bump.outputs["Normal"], shader.inputs["Normal"])
    return mat


MAT = {
    "backdrop": material("01 · warm paper backdrop", "F3F0E7", 0.8),
    "cream": material("02 · porcelain", "FFFBF0", 0.26, grain=True),
    "sand": material("03 · oat clay", "D5C9B0", 0.53, grain=True),
    "orange": material("04 · glazed terracotta", "D85E35", 0.37, grain=True),
    "orange_light": material("05 · apricot", "F8B477", 0.42),
    "dark": material("06 · forest enamel", "23483D", 0.3, grain=True),
    "sage": material("07 · sage clay", "8FAB93", 0.47),
    "mint": material("08 · mint porcelain", "D5E4CD", 0.44),
    "gold": material("09 · brushed warm brass", "D7AB66", 0.27, 0.55),
    "red": material("10 · roasted tomato", "C64628", 0.27),
    "green": material("11 · basil", "467455", 0.42),
    "ink": material("12 · interface graphite", "35443B", 0.45),
    "eggplant": material("13 · aubergine skin", "4B3047", 0.25),
    "flesh": material("14 · aubergine flesh", "DED7AF", 0.46),
    "zucchini": material("15 · zucchini flesh", "C8D991", 0.4),
    "seed": material("16 · vegetable seeds", "F0C16E", 0.5),
    "sauce": material("17 · tomato sauce", "A13721", 0.22),
    "coffee": material("18 · espresso", "503120", 0.15),
    "linen": material("19 · natural linen", "E7DDC7", 0.76, grain=True),
}


def finish(obj, mat, parent=None, smooth=True):
    obj.data.materials.append(MAT[mat] if isinstance(mat, str) else mat)
    if parent:
        obj.parent = parent
    if smooth and obj.type == "MESH":
        for polygon in obj.data.polygons:
            polygon.use_smooth = True
    return obj


def empty(name, location=(0, 0, 0), rotation=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    scene.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = rotation
    return obj


def ball(name, location, scale, mat, parent=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=20,
                                       location=location)
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale if isinstance(scale, tuple) else (scale,) * 3
    return finish(obj, mat, parent)


def box(name, location, dimensions, mat, bevel=0.1, parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = dimensions
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    modifier = obj.modifiers.new("Rounded crafted edges", "BEVEL")
    modifier.width = min(bevel, min(dimensions) * 0.48)
    modifier.segments = 5
    obj.modifiers.new("Weighted flat-face normals", "WEIGHTED_NORMAL")
    return finish(obj, mat, parent, smooth=False)


def cylinder(name, location, radius, depth, mat, parent=None, bevel=0.045):
    bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=radius, depth=depth,
                                      location=location)
    obj = bpy.context.object
    obj.name = name
    if bevel:
        modifier = obj.modifiers.new("Soft edge", "BEVEL")
        modifier.width = min(bevel, depth * 0.35)
        modifier.segments = 3
        obj.modifiers.new("Weighted normals", "WEIGHTED_NORMAL")
    return finish(obj, mat, parent)


def torus(name, location, major, minor, mat, parent=None):
    bpy.ops.mesh.primitive_torus_add(major_segments=64, minor_segments=12,
                                   location=location, major_radius=major,
                                   minor_radius=minor)
    obj = bpy.context.object
    obj.name = name
    return finish(obj, mat, parent)


def curve(name, points, mat, radius=0.025, parent=None, cyclic=False):
    data = bpy.data.curves.new(name, "CURVE")
    data.dimensions = "3D"
    data.resolution_u = 24
    data.bevel_depth = radius
    data.bevel_resolution = 4
    spline = data.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for point, coordinate in zip(spline.bezier_points, points):
        point.co = coordinate
        point.handle_left_type = "AUTO"
        point.handle_right_type = "AUTO"
    spline.use_cyclic_u = cyclic
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    return finish(obj, mat, parent)


def lathe(name, profile, mat, parent=None, segments=96):
    vertices = []
    for radius, height in profile:
        for index in range(segments):
            angle = TAU * index / segments
            vertices.append((radius * math.cos(angle), radius * math.sin(angle), height))
    faces = []
    for row in range(len(profile) - 1):
        for index in range(segments):
            a = row * segments + index
            b = row * segments + (index + 1) % segments
            faces.append((a, b, b + segments, a + segments))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    return finish(obj, mat, parent)


def text(name, body, location, size, mat, parent=None):
    data = bpy.data.curves.new(name, "FONT")
    data.body = body
    data.size = size
    data.extrude = 0.002
    data.bevel_depth = 0.0005
    data.align_x = "LEFT"
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = (math.pi / 2, 0, 0)
    return finish(obj, mat, parent)


def periodic(obj, property_name, index, base, amplitude, phase=0, harmonic=1,
             cosine=False):
    driver = obj.driver_add(property_name, index).driver
    wave = "cos" if cosine else "sin"
    driver.expression = (f"{base:.10f}+{amplitude:.10f}*{wave}("
                         f"{TAU * harmonic / PERIOD:.12f}*(frame-1)+{phase:.10f})")


def area(name, location, energy, size, target, color=(1, 1, 1)):
    data = bpy.data.lights.new(name, "AREA")
    data.energy = energy
    data.shape = "DISK"
    data.size = size
    data.color = color
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()
    return obj


# V2 sculptural detail helpers, kept procedural and independent of external assets.
def card(name, location, width, height, depth, mat, radius=0.12, parent=None):
    outline = []
    for cx, cz, start in ((width / 2 - radius, height / 2 - radius, 0),
                          (-width / 2 + radius, height / 2 - radius, 90),
                          (-width / 2 + radius, -height / 2 + radius, 180),
                          (width / 2 - radius, -height / 2 + radius, 270)):
        for step in range(9):
            angle = math.radians(start + step * 90 / 8)
            outline.append((cx + radius * math.cos(angle), cz + radius * math.sin(angle)))
    vertices = [(x, y, z) for y in (-depth / 2, depth / 2) for x, z in outline]
    count = len(outline)
    faces = [tuple(range(count)), tuple(reversed(range(count, count * 2)))]
    faces += [(i, i + count, (i + 1) % count + count, (i + 1) % count) for i in range(count)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.location = location
    bevel = obj.modifiers.new('Tiny polished edge', 'BEVEL')
    bevel.width = min(0.008, depth * 0.22)
    bevel.segments = 3
    obj.modifiers.new('Weighted normals', 'WEIGHTED_NORMAL')
    return finish(obj, mat, parent, smooth=False)


def leaf(name, location, length, width, mat, parent=None, rotation=(0, 0, 0), veins=True):
    vertices = []
    sections = 12
    for i in range(sections + 1):
        fraction = i / sections
        half = width * math.sin(math.pi * fraction) * 0.5
        bend = length * 0.12 * math.sin(math.pi * fraction)
        vertices += [(length * fraction, -half, bend * 0.55),
                     (length * fraction, 0, bend + 0.012),
                     (length * fraction, half, bend * 0.55)]
    faces = []
    for i in range(sections):
        a = i * 3
        faces += [(a, a + 3, a + 4, a + 1), (a + 1, a + 4, a + 5, a + 2)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = rotation
    finish(obj, mat, parent)
    solid = obj.modifiers.new('Soft fleshy edge', 'SOLIDIFY')
    solid.thickness = 0.009
    subdiv = obj.modifiers.new('Organic leaf surface', 'SUBSURF')
    subdiv.levels = 1
    subdiv.render_levels = 1
    if veins:
        curve(name + ' · midrib', [(0, 0, 0.015), (length * 0.45, 0, length * 0.12 + 0.019),
                                   (length * 0.98, 0, 0.023)], 'mint', 0.0055, obj)
        for side in (-1, 1):
            for i in range(1, 4):
                t = 0.2 + i * 0.15
                h = length * 0.12 * math.sin(math.pi * t) + 0.01
                curve(name + f' · vein {side}:{i}',
                      [(length * t, 0, h + 0.009),
                       (length * (t + 0.15), side * width * 0.35, h * 0.72)],
                      'sage', 0.003, obj)
    return obj


def animated(obj, callback, channels=('location', 'rotation_euler', 'scale')):
    # Sample analytic, periodic motion once at creation time. The saved project
    # plays in Blender without Python handlers or allowing embedded scripts.
    for frame in range(1, PERIOD + 2):
        pose = callback((frame - 1) / PERIOD)
        for channel in channels:
            if channel in pose:
                setattr(obj, channel, pose[channel])
                obj.keyframe_insert(data_path=channel, frame=frame, group='MaWall · choreography')
    action = obj.animation_data.action
    for layer in action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                for fcurve in bag.fcurves:
                    for key in fcurve.keyframe_points:
                        key.interpolation = 'LINEAR'
    return obj


def pulse(t, peak=0.42, power=1.7):
    return (0.5 + 0.5 * math.cos(TAU * (t - peak))) ** power


def theta(t, phase=0):
    return TAU * t + phase


def stage():
    outline = []
    segments = 128
    for i in range(segments):
        angle = TAU * i / segments
        radius = 3.12 + 0.065 * math.cos(angle * 3 + 0.4)
        outline.append((radius * math.cos(angle), 0.22 + radius * math.sin(angle)))
    vertices = [(x, y, z) for z in (0.1, 0.34) for x, y in outline]
    faces = [tuple(reversed(range(segments))), tuple(range(segments, segments * 2))]
    faces += [(i, (i + 1) % segments, (i + 1) % segments + segments, i + segments)
              for i in range(segments)]
    mesh = bpy.data.meshes.new('A soft, subtly organic stage')
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new('STUDIO · porcelain island', mesh)
    scene.collection.objects.link(obj)
    bevel = obj.modifiers.new('Soft sculptural perimeter', 'BEVEL')
    bevel.width = 0.09
    bevel.segments = 6
    obj.modifiers.new('Weighted normals', 'WEIGHTED_NORMAL')
    finish(obj, 'cream', smooth=False)
    trim = [(x * 0.99, (y - 0.22) * 0.99 + 0.22, 0.16) for x, y in outline[::4]]
    curve('STUDIO · sage edge inlay', trim, 'sage', 0.026, cyclic=True)


stage()
bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, 0))
ground = bpy.context.object
ground.name = 'STUDIO · warm porcelain backdrop'
finish(ground, 'backdrop', smooth=False)

route = [(-2.28, 0.6, 0.365), (-2.5, -0.6, 0.365), (-1.7, -1.58, 0.365),
         (-0.05, -1.9, 0.365), (1.72, -1.4, 0.365), (2.5, -0.16, 0.365),
         (2.2, 1.6, 0.365), (0.5, 2.43, 0.365), (-1.25, 1.9, 0.365)]
curve('FLOW · engraved restaurant circuit', route, 'sand', 0.027)
for index in (0, 3, 6):
    x, y, z = route[index]
    cylinder(f'FLOW · route node {index}', (x, y, z), 0.085, 0.02, 'gold', bevel=0.006)

# Cuisine: a layered porcelain platter, sauce and a hand-arranged ratatouille.
hero = empty('CUISINE · hero assembly', (-0.38, -0.38, 0.39))
lathe('CUISINE · deep artisan plate', [(0, 0.03), (0.9, 0.03), (1.18, 0.055),
       (1.44, 0.13), (1.55, 0.23), (1.55, 0.265), (1.49, 0.28), (1.38, 0.24),
       (1.12, 0.17), (0.85, 0.135), (0, 0.135)], 'cream', hero)
torus('CUISINE · brass fine rim', (0, 0, 0.266), 1.505, 0.012, 'gold', hero)
torus('CUISINE · inner sage pinstripe', (0, 0, 0.203), 1.25, 0.009, 'sage', hero)
cylinder('CUISINE · sauce bed', (0, 0, 0.158), 0.94, 0.045, 'sauce', hero, bevel=0.015)
for index in range(28):
    angle = TAU * index / 28
    kind = index % 4
    slice_root = empty(f'FOOD · ratatouille slice {index + 1}',
                       (0.635 * math.cos(angle), 0.635 * math.sin(angle), 0.31),
                       (0, math.radians(42), angle + math.pi / 2))
    slice_root.parent = hero
    # A restrained wave settles the plated ingredients as the cloche opens.
    # Parent transforms keep all flesh, rind and seeds moving together.
    animated(slice_root, lambda t, angle=angle, index=index: {
        'location': (0.635 * math.cos(angle), 0.635 * math.sin(angle),
                     0.31 + 0.08 * pulse(t, 0.30 + 0.25 * index / 28, 3.5)),
        'rotation_euler': (0, math.radians(42) +
                           0.05 * pulse(t, 0.30 + 0.25 * index / 28, 3.5),
                           angle + math.pi / 2)}, ('location', 'rotation_euler'))
    skin, flesh = (('red', 'orange_light'), ('green', 'zucchini'),
                   ('eggplant', 'flesh'), ('orange_light', 'seed'))[kind]
    cylinder(f'FOOD · slice {index + 1} rind', (0, 0, 0), 0.227, 0.055,
             skin, slice_root, bevel=0.009)
    cylinder(f'FOOD · slice {index + 1} flesh', (0, 0, 0.032), 0.206, 0.012,
             flesh, slice_root, bevel=0.004)
    torus(f'FOOD · slice {index + 1} edge', (0, 0, 0.04), 0.212, 0.008, skin, slice_root)
    if kind == 0:
        for lobe in range(4):
            a = TAU * lobe / 4
            ball(f'FOOD · tomato cavity {index}:{lobe}',
                 (0.105 * math.cos(a), 0.105 * math.sin(a), 0.042),
                 (0.048, 0.064, 0.009), 'red', slice_root)
    for seed_index in range(5):
        a = TAU * seed_index / 5 + 0.2
        seed = ball(f'FOOD · seed {index}:{seed_index}',
                    (0.098 * math.cos(a), 0.098 * math.sin(a), 0.054),
                    (0.013, 0.006, 0.004), 'seed' if kind != 3 else 'cream', slice_root)
        seed.rotation_euler.z = a + 0.6

for index in range(3):
    angle = index * 2.1
    garnish = leaf(f'FOOD · fresh basil {index + 1}',
                   (-0.11 + 0.08 * math.cos(angle), 0.09 * math.sin(angle), 0.45 + index * 0.016),
                   0.4, 0.19, 'green', hero,
                   rotation=(0, -0.23 + index * 0.1, angle))
for index in range(9):
    angle = 0.23 + index * 0.66
    radius = 1.08 + 0.055 * math.sin(index * 2.8)
    ball(f'FOOD · golden oil drop {index}',
         (radius * math.cos(angle), radius * math.sin(angle), 0.191),
         (0.024, 0.024, 0.009), 'gold', hero)
for index in range(5):
    angle = 0.46 + index * 0.21
    leaf(f'FOOD · small plated herb {index}',
         (1.08 * math.cos(angle), 1.08 * math.sin(angle), 0.2),
         0.12, 0.055, 'green', hero, rotation=(0, 0, angle), veins=False)

# The cloche follows an arc with overlapping tilt and a tiny settling overshoot.
cloche = empty('CHOREOGRAPHY · cloche opens')
profile = [(1.455, 0), (1.48, 0.045), (1.465, 0.105)]
for index in range(1, 31):
    angle = math.pi / 2 * index / 31
    profile.append((1.455 * math.cos(angle), 0.08 + 0.94 * math.sin(angle)))
profile += [(0.04, 1.024), (0, 1.025), (0, 0.957)]
for index in range(30, 0, -1):
    angle = math.pi / 2 * index / 31
    profile.append((1.365 * math.cos(angle), 0.08 + 0.875 * math.sin(angle)))
profile += [(1.365, 0.013), (1.455, 0)]
lathe('CLOCHE · terracotta enamel shell', profile, 'orange', cloche, segments=128)
torus('CLOCHE · crafted ivory lip', (0, 0, 0.045), 1.455, 0.033, 'cream', cloche)
torus('CLOCHE · fine brass foot bead', (0, 0, 0.087), 1.457, 0.01, 'gold', cloche)
cylinder('CLOCHE · knob brass ferrule', (0, 0, 1.026), 0.16, 0.085, 'gold', cloche)
ball('CLOCHE · tactile porcelain handle', (0, 0, 1.165), (0.265, 0.205, 0.14), 'cream', cloche)
curve('CLOCHE · knob embossed line', [(-0.16, -0.018, 1.286), (0, -0.026, 1.307),
                                   (0.16, -0.018, 1.286)], 'sand', 0.005, cloche)

def cloche_pose(t):
    opening = 0.19 + 0.81 * pulse(t, 0.42, 1.8)
    settling = math.sin(theta(t, -0.65)) * pulse(t, 0.61, 5) * 0.035
    return {'location': (-0.38 - 0.37 * opening, -0.38 + 0.38 * opening,
                         0.805 + 1.04 * opening + settling),
            'rotation_euler': (-0.025 - 0.07 * opening,
                               -0.085 - 0.285 * opening,
                               0.04 * math.sin(theta(t, 0.2))),
            'scale': (1, 1, 1)}
animated(cloche, cloche_pose)

# A POS device with a sculpted case, screen, bezel, ports and a designed UI.
terminal = empty('ORDERS · premium point-of-sale', (1.75, 0.94, 0.37),
                 (0, 0, math.radians(-13)))
cylinder('POS · weighted porcelain foot', (0, 0.06, 0.065), 0.47, 0.13, 'cream', terminal)
torus('POS · brass foot inset', (0, 0.06, 0.112), 0.405, 0.012, 'gold', terminal)
box('POS · sculpted neck', (0, 0.105, 0.36), (0.27, 0.29, 0.57), 'dark', 0.11, terminal)
screen = empty('CHOREOGRAPHY · POS subtle response', (0, 0, 0.42))
screen.parent = terminal
card('POS · sage rear case', (0, 0, 1.12), 1.61, 2.22, 0.245, 'dark', 0.18, screen)
card('POS · brass inset frame', (0, -0.128, 1.12), 1.46, 2.055, 0.026, 'gold', 0.115, screen)
card('POS · porcelain screen', (0, -0.147, 1.12), 1.421, 2.012, 0.025, 'cream', 0.104, screen)
for index, (x, z) in enumerate(((-0.48, 1.91), (-0.395, 1.91), (-0.48, 1.825), (-0.395, 1.825))):
    sphere = ball(f'POS · MaWall mark node {index}', (x, -0.173, z), (0.034, 0.009, 0.034),
                  'orange' if index < 3 else 'sage', screen)
text('POS · MaWall wordmark', 'MaWall', (-0.29, -0.18, 1.815), 0.182, 'ink', screen)
text('POS · orders label', 'PEDIDOS', (-0.55, -0.18, 1.647), 0.069, 'sage', screen)
card('POS · connection indicator', (0.49, -0.179, 1.896), 0.078, 0.078, 0.014, 'sage', 0.034, screen)
active = empty('CHOREOGRAPHY · active order card', (0, -0.179, 1.35))
active.parent = screen
card('POS · active order background', (0, 0, 0), 1.17, 0.39, 0.025, 'mint', 0.06, active)
text('POS · active order number', '03', (-0.495, -0.018, -0.09), 0.265, 'dark', active)
text('POS · active order dish', 'MESA 08', (0.025, -0.02, 0.055), 0.086, 'dark', active)
text('POS · active order status', 'EM PREPARO', (0.025, -0.02, -0.049), 0.052, 'sage', active)
card('POS · progress track', (0.247, -0.019, -0.124), 0.41, 0.02, 0.012, 'sand', 0.008, active)
progress = card('CHOREOGRAPHY · order progress', (0.247, -0.028, -0.124), 0.39, 0.02, 0.012,
                'orange', 0.007, active)
animated(progress, lambda t: {'scale': (0.2 + 0.8 * pulse(t, 0.59, 1.1), 1, 1)}, ('scale',))
for index in range(2):
    z = 0.998 - index * 0.195
    card(f'POS · secondary order card {index}', (0, -0.177, z), 1.16, 0.156, 0.016,
         'linen', 0.025, screen)
    text(f'POS · secondary order number {index}', ('02', '01')[index],
         (-0.51, -0.191, z - 0.046), 0.115, 'sage', screen)
    card(f'POS · secondary order name {index}', (0.05, -0.191, z + 0.022),
         0.41, 0.025, 0.01, 'sand', 0.008, screen)
    card(f'POS · secondary order detail {index}', (0.008, -0.191, z - 0.038),
         0.32, 0.021, 0.01, 'sand', 0.007, screen)
    ball(f'POS · secondary order status {index}', (0.465, -0.195, z),
         (0.027, 0.009, 0.027), 'sage', screen)
card('POS · footer action', (0, -0.177, 0.5), 1.15, 0.205, 0.022, 'orange', 0.047, screen)
text('POS · footer action label', 'CONTINUAR', (-0.265, -0.194, 0.472), 0.09, 'cream', screen)
curve('POS · action arrow', [(0.35, -0.196, 0.5), (0.44, -0.196, 0.5),
                           (0.405, -0.196, 0.535), (0.44, -0.196, 0.5),
                           (0.405, -0.196, 0.465)], 'cream', 0.006, screen)
card('POS · home indicator', (0, -0.171, 0.22), 0.24, 0.022, 0.01, 'sand', 0.009, screen)
for index in range(3):
    ball(f'POS · edge port {index}', (0.68, 0.061, 0.52 + index * 0.08),
         (0.012, 0.022, 0.022), 'ink', screen)
animated(screen, lambda t: {'rotation_euler': (0.025 * pulse(t, 0.64, 3),
                                              0.018 * math.sin(theta(t, 1.4)),
                                              0.018 * math.sin(theta(t, 1.0)))}, ('rotation_euler',))
animated(active, lambda t: {'location': (0, -0.179 - 0.036 * pulse(t, 0.52, 5), 1.35),
                            'scale': (1 + 0.025 * pulse(t, 0.52, 5), 1,
                                      1 + 0.025 * pulse(t, 0.52, 5))}, ('location', 'scale'))

# The order ticket travels a visible short arc and settles after the reveal.
ticket = empty('CHOREOGRAPHY · travelling order ticket')
card('TICKET · thick natural paper', (0, 0, 0), 0.85, 1.32, 0.064, 'cream', 0.038, ticket)
for index in range(10):
    x = -0.382 + index * 0.085
    ball(f'TICKET · finely scalloped edge {index}', (x, 0, -0.654),
         (0.044, 0.03, 0.047), 'cream', ticket)
card('TICKET · embossed orange header', (0, -0.038, 0.476), 0.65, 0.089, 0.02,
     'orange', 0.018, ticket)
text('TICKET · MaWall label', 'MaWall', (-0.173, -0.051, 0.45), 0.085, 'cream', ticket)
text('TICKET · number', '08', (-0.29, -0.045, 0.054), 0.315, 'dark', ticket)
text('TICKET · label', 'MESA', (-0.29, -0.045, 0.327), 0.07, 'sage', ticket)
text('TICKET · menu line', 'RATATOUILLE', (-0.3, -0.043, -0.093), 0.061, 'ink', ticket)
for index, width in enumerate((0.55, 0.41, 0.49)):
    card(f'TICKET · fine printed line {index}', (-0.035, -0.041, -0.186 - index * 0.078),
         width, 0.025, 0.01, 'sand', 0.006, ticket)
for index in range(17):
    card(f'TICKET · barcode line {index}', (-0.303 + index * 0.0378, -0.041, -0.49),
         0.009 if index % 3 else 0.019, 0.10 + (0.015 if index % 4 == 0 else 0),
         0.009, 'sage', 0.004, ticket)

def ticket_pose(t):
    travel = pulse(t, 0.27, 2)
    flutter = math.sin(theta(t, 1.3))
    return {'location': (-2.82 + 0.34 * travel, -0.60 + 0.60 * travel,
                         1.56 + 0.17 * travel + 0.06 * flutter),
            'rotation_euler': (-0.14 + 0.08 * flutter, -0.08 + 0.04 * travel,
                               -0.19 + 0.33 * travel + 0.035 * flutter),
            'scale': (1, 1, 1)}
animated(ticket, ticket_pose)

# Hospitality: veined wooden table, folded linen, hand-thrown cup and latte art.
table = empty('HOSPITALITY · small bistro table', (-1.37, 1.73, 0.355))
cylinder('TABLE · stable porcelain foot', (0, 0, 0.061), 0.39, 0.122, 'cream', table)
cylinder('TABLE · sage pedestal', (0, 0, 0.47), 0.11, 0.8, 'dark', table)
cylinder('TABLE · sculpted oat top', (0, 0, 0.93), 0.71, 0.135, 'sand', table)
torus('TABLE · edge bead', (0, 0, 0.93), 0.699, 0.014, 'gold', table)
napkin = box('TABLE · folded natural linen', (-0.19, -0.09, 1.02),
             (0.41, 0.44, 0.047), 'linen', 0.019, table)
napkin.rotation_euler.z = 0.23
for index in range(3):
    curve(f'TABLE · linen fold {index}', [(-0.35 + index * 0.14, -0.28, 1.047),
                                       (-0.27 + index * 0.14, 0.07, 1.047)],
          'cream', 0.0045, table)
cylinder('TABLE · saucer', (0.205, 0.12, 1.029), 0.29, 0.025, 'cream', table, bevel=0.009)
torus('TABLE · saucer rim', (0.205, 0.12, 1.043), 0.258, 0.012, 'cream', table)
cup = lathe('TABLE · hand-thrown espresso cup', [(0, 0), (0.11, 0), (0.15, 0.055),
             (0.167, 0.24), (0.169, 0.26), (0.142, 0.264), (0.12, 0.07), (0, 0.07)],
            'cream', table)
cup.location = (0.205, 0.12, 1.049)
handle = torus('TABLE · cup handle', (0.375, 0.12, 1.193), 0.072, 0.024, 'cream', table)
handle.rotation_euler.x = math.pi / 2
cylinder('TABLE · espresso', (0.205, 0.12, 1.29), 0.139, 0.01, 'coffee', table, bevel=0)
for index in range(4):
    heart = ball(f'TABLE · latte art petal {index}', (0.205, 0.115 + index * 0.027, 1.3),
                 (0.077 - index * 0.014, 0.022, 0.0025), 'orange_light', table)
curve('TABLE · latte art stem', [(0.205, 0.069, 1.303), (0.205, 0.215, 1.303)],
      'cream', 0.005, table)
curve('TABLE · brass spoon', [(-0.025, -0.3, 1.051), (0.06, -0.055, 1.053)],
      'gold', 0.012, table)
ball('TABLE · spoon bowl', (0.068, -0.025, 1.054), (0.035, 0.052, 0.01), 'gold', table)

# Dispatch: stitched soft bag, sculpted handles and a confirmation medallion.
dispatch = empty('CHOREOGRAPHY · dispatch response')
cylinder('BAG · station platform', (0, 0, 0.047), 0.53, 0.095, 'sage', dispatch)
torus('BAG · station brass pinstripe', (0, 0, 0.086), 0.468, 0.012, 'gold', dispatch)
box('BAG · softly tailored body', (0, 0, 0.54), (0.77, 0.46, 0.83), 'orange_light', 0.18, dispatch)
card('BAG · folded top seam', (0, -0.232, 0.883), 0.60, 0.105, 0.018, 'orange', 0.035, dispatch)
curve('BAG · left stitched seam', [(-0.275, -0.231, 0.22), (-0.30, -0.239, 0.49),
                                 (-0.275, -0.227, 0.8)], 'cream', 0.0055, dispatch)
curve('BAG · right stitched seam', [(0.275, -0.231, 0.22), (0.30, -0.239, 0.49),
                                  (0.275, -0.227, 0.8)], 'cream', 0.0055, dispatch)
for y in (-0.045, 0.105):
    curve(f'BAG · leather handle {y}', [(-0.215, y, 0.94), (-0.21, y, 1.17),
                                       (0, y, 1.27), (0.21, y, 1.17), (0.215, y, 0.94)],
          'orange', 0.036, dispatch)
for x in (-0.22, 0.22):
    rivet = ball(f'BAG · brass rivet {x}', (x, -0.075, 0.963), (0.021, 0.016, 0.021), 'gold', dispatch)
badge = cylinder('BAG · embossed porcelain seal', (0, -0.249, 0.55), 0.173, 0.025, 'cream', dispatch)
badge.rotation_euler.x = math.pi / 2
check = empty('CHOREOGRAPHY · confirmation check', (0, -0.269, 0.55))
check.parent = dispatch
curve('BAG · green checkmark', [(-0.078, 0, 0.012), (-0.018, 0, -0.057),
                              (0.094, 0, 0.083)], 'dark', 0.018, check)
animated(check, lambda t: {'scale': (0.83 + 0.28 * pulse(t, 0.64, 5), 1,
                                     0.83 + 0.28 * pulse(t, 0.64, 5)),
                           'rotation_euler': (0, 0.1 * math.sin(theta(t, 0.5)), 0)},
         ('scale', 'rotation_euler'))

def dispatch_pose(t):
    response = pulse(t, 0.66, 5)
    settle = math.sin(theta(t, 0.7)) * pulse(t, 0.78, 5)
    return {'location': (1.99, -1.19, 0.47 + 0.11 * response),
            'rotation_euler': (0.028 * settle, -0.07 * response,
                               -0.21 + 0.08 * math.sin(theta(t, 1.7))),
            'scale': (1 + 0.035 * settle, 1 + 0.025 * settle, 1 - 0.055 * settle)}
animated(dispatch, dispatch_pose)

# A small, detailed garnish cluster adds food identity at the near edge.
garden = empty('DETAIL · fresh ingredients', (-1.87, -1.44, 0.595))
ball('GARDEN · heirloom tomato', (0, 0, 0), (0.225, 0.205, 0.195), 'red', garden)
for index in range(6):
    angle = TAU * index / 6
    leaf(f'GARDEN · tomato calyx {index}', (0, 0, 0.189), 0.17, 0.062,
         'green', garden, rotation=(0, -0.14, angle), veins=False)
curve('GARDEN · tomato stem', [(0, 0, 0.2), (-0.025, 0.02, 0.276), (-0.075, 0.025, 0.302)],
      'green', 0.022, garden)
for index in range(2):
    leaf(f'GARDEN · fresh basil leaf {index}', (-0.28 - index * 0.05, 0.055 + index * 0.14, -0.065),
         0.37, 0.145, 'sage', garden, rotation=(0, -0.08, 2.6 + index * 0.7))
for index in range(3):
    ball(f'GARDEN · aromatic pepper {index}', (-0.34 + index * 0.06, -0.16, -0.11),
         0.017, 'ink', garden)

# A restrained confirmation pulse passes through the route. No confetti storm.
for index, phase in enumerate((0.12, 2.22, 4.31)):
    token = ball(f'CHOREOGRAPHY · circulating route token {index}', (0, 0, 0),
                 (0.062, 0.062, 0.062), ('orange', 'sage', 'gold')[index])
    animated(token, lambda t, phase=phase: {
        'location': (2.61 * math.cos(theta(t, phase)),
                     0.20 + 2.13 * math.sin(theta(t, phase)),
                     0.425 + 0.035 * math.sin(2 * theta(t, phase))),
        'scale': (0.062, 0.062, 0.062)})
for index, (x, y) in enumerate(((-2.35, 0.55), (2.29, 1.61))):
    ring = torus(f'CHOREOGRAPHY · flow confirmation ring {index}', (x, y, 0.381),
                 0.12, 0.011, 'orange' if index == 0 else 'sage')
    animated(ring, lambda t, index=index: {
        'scale': ((0.72 + 0.65 * pulse(t, 0.28 + index * 0.35, 5)),) * 3}, ('scale',))

# Long, elegant steam strokes hover beside the raised cloche, without simulation.
steam = empty('CHOREOGRAPHY · aromatic steam')
for index in range(2):
    curve(f'STEAM · sculpted ribbon {index}',
          [(index * 0.20, 0, 0), (index * 0.2 - 0.07, 0.02, 0.55),
           (index * 0.2 + 0.07, 0.03, 1.15), (index * 0.2 - 0.04, 0.03, 1.8)],
          'cream' if index == 0 else 'mint', 0.014, steam)
animated(steam, lambda t: {'location': (-1.30, -1.35, 1.13 + 0.08 * pulse(t, 0.48, 2)),
                           'rotation_euler': (0, 0.03 * math.sin(theta(t)),
                                              0.1 * math.sin(theta(t, 0.8))),
                           'scale': (0.38 + 0.62 * pulse(t, 0.46, 2),) * 3})

# Lighting chosen for soft contact shadows and clear, tactile materials.
world = bpy.data.worlds.new('STUDIO · broad neutral environment')
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.78, 0.81, 0.78, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.22
scene.world = world
area('STUDIO · large warm key', (-4.5, -4.5, 8), 950, 5.5, (0, 0, 1), (1, 0.92, 0.83))
area('STUDIO · cool soft fill', (5.5, -2.7, 5), 380, 5, (0, 0, 1), (0.90, 0.96, 1))
area('STUDIO · long rim', (0, 5.3, 6), 850, 4.5, (0, 0, 1), (1, 0.96, 0.88))
area('STUDIO · upper porcelain bounce', (0, -0.5, 9), 180, 4, (0, 0, 0), (1, 1, 1))

camera_data = bpy.data.cameras.new('CAMERA · carefully framed editorial orthographic')
camera = bpy.data.objects.new(camera_data.name, camera_data)
scene.collection.objects.link(camera)
camera.location = (7.0, -11.7, 9.2)
target = Vector((0.01, 0.16, 1.12))
camera.rotation_euler = (target - camera.location).to_track_quat('-Z', 'Y').to_euler()
camera_data.type = 'ORTHO'
camera_data.ortho_scale = 8.10
camera_data.lens = 55
scene.camera = camera

scene['design'] = 'MaWall · A cozinha em movimento · V2 detailed original motion study'
scene['loop_frames'] = PERIOD
scene['loop_seconds'] = PERIOD / ARGS.fps
scene['loop_contract'] = f'Render frames 1..{PERIOD}; frame {PERIOD + 1} equals frame 1.'
scene['source_script'] = 'restaurant-os/scripts/design/create-login-motion.py'
scene['preview_only'] = True
scene['choreography'] = 'Preparation → cloche reveal → order progress → dispatch confirmation → settle.'
scene['motion_baked'] = 'Analytic periodic functions sampled to keyframes; no embedded Python handlers.'

moving = [obj for obj in scene.objects if obj.animation_data]
def evaluated_transforms(frame):
    scene.frame_set(frame)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    return {obj.name: [float(value) for row in obj.evaluated_get(depsgraph).matrix_world for value in row]
            for obj in moving}

start = evaluated_transforms(1)
end = evaluated_transforms(PERIOD + 1)
loop_error = max(abs(a - b) for name in start for a, b in zip(start[name], end[name]))
if loop_error > 0.0001:
    raise RuntimeError(f'Loop seam is not closed: transform error {loop_error}')
scene.frame_set(min(max(1, ARGS.preview_frame), PERIOD))

for screen_data in bpy.data.screens:
    for area_data in screen_data.areas:
        if area_data.type == 'VIEW_3D':
            area_data.spaces.active.region_3d.view_perspective = 'CAMERA'
            area_data.spaces.active.shading.type = 'MATERIAL'
            area_data.spaces.active.overlay.show_overlays = False

blend_path = OUT / 'mawall-login-motion-v2.blend'
if not ARGS.preview_only:
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))
scene.render.filepath = str(OUT / 'preview.png')
render_started = time.perf_counter()
bpy.ops.render.render(write_still=True)
render_seconds = time.perf_counter() - render_started
manifest = {
    'title': 'MaWall · A cozinha em movimento · V2',
    'blender_version': bpy.app.version_string,
    'engine': scene.render.engine,
    'device': DEVICE,
    'editable_project': str(blend_path) if not ARGS.preview_only else None,
    'preview': str(OUT / 'preview.png'),
    'preview_frame': scene.frame_current,
    'resolution': [ARGS.resolution, ARGS.resolution],
    'fps': ARGS.fps,
    'frames': PERIOD,
    'seconds': PERIOD / ARGS.fps,
    'animated_objects': len(moving),
    'loop_transform_error': loop_error,
    'objects': len(scene.objects),
    'samples': ARGS.samples,
    'preview_render_seconds': round(render_seconds, 3),
    'total_build_seconds': round(time.perf_counter() - BUILD_STARTED, 3),
    'assets': 'All geometry, materials and animation created procedurally; no external assets.',
    'animation_rendered': False,
    'previous_version': 'Preserved separately in .local/dev/design/login-motion/',
}
(OUT / 'scene-manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
print('MAWALL_MOTION_V2_READY ' + json.dumps(manifest))
