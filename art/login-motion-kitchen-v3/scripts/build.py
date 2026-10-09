"""Build a ten-second, refined Parisian kitchen for the MaWall login.

Only --review renders a still. The scene never needs Python during playback.
Example: blender -b --factory-startup --python build.py -- --output-dir PATH
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import random
import sys
import time

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from geometry import box, cylinder, curve, empty, lathe, mesh, obstacle, sphere, torus
from materials import color, copper, emission, linen, roast, simple, steam, wood
from mac_food import build_food

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--output-dir", required=True)
parser.add_argument("--resolution", type=int, default=2048)
parser.add_argument("--samples", type=int, default=256)
parser.add_argument("--review", action="store_true")
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
if args.resolution < 256 or args.samples < 16:
    parser.error("At least 256 px and 16 samples are required.")
if bpy.app.version[:2] != (4, 5):
    raise RuntimeError("Build and save with Blender 4.5 LTS; this scene targets 4.5.14.")
OUT = Path(args.output_dir).resolve()
OUT.mkdir(parents=True, exist_ok=True)
START = time.perf_counter()
FRAMES, FPS, TAU = 600, 60, math.tau
rng = random.Random(20261007)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.name = "Parisian kitchen III · ten seconds of quiet life"
sc.frame_start, sc.frame_end = 1, FRAMES
sc.render.fps = FPS
sc.render.resolution_x = sc.render.resolution_y = args.resolution
sc.render.resolution_percentage = 100
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGB"
sc.render.filepath = "//frames/frame_"
sc.render.engine = "CYCLES"
sc.cycles.samples = args.samples
sc.cycles.use_denoising = True
sc.cycles.use_adaptive_sampling = True
sc.cycles.adaptive_threshold = .012
sc.cycles.max_bounces = 8
sc.cycles.diffuse_bounces = 4
sc.cycles.glossy_bounces = 4
sc.cycles.transmission_bounces = 6
sc.cycles.volume_bounces = 2
sc.cycles.seed = 20261007
sc.cycles.use_animated_seed = False
sc.render.use_persistent_data = True
sc.view_settings.view_transform = "AgX"
sc.view_settings.look = "AgX - Medium High Contrast"
sc.view_settings.exposure = -.25

prefs = bpy.context.preferences.addons["cycles"].preferences
DEVICE = "CPU"
for backend in ("OPTIX", "CUDA", "METAL", "HIP", "ONEAPI"):
    try:
        prefs.compute_device_type = backend
        prefs.get_devices()
        found = [device for device in prefs.devices if device.type == backend]
        if found:
            for device in prefs.devices:
                device.use = device in found
            sc.cycles.device = "GPU"
            DEVICE = backend + ": " + ", ".join(device.name for device in found)
            break
    except (TypeError, RuntimeError):
        continue
else:
    sc.cycles.device = "CPU"
# Keep OpenImageDenoise's HIGH/ACCURATE filter; only change its compute device.
sc.cycles.denoiser = "OPENIMAGEDENOISE"
sc.cycles.denoising_quality = "HIGH"
sc.cycles.denoising_prefilter = "ACCURATE"
sc.cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
sc.cycles.denoising_use_gpu = bool(args.review and prefs.has_oidn_gpu_devices())

COL = {}
for key, label in (("architecture", "01 Architecture and tile"),
                   ("counter", "02 Walnut counter"), ("food", "03 Borrowed Mac food"),
                   ("cookware", "04 Copper and cast iron"), ("props", "05 Pantry and linen"),
                   ("window", "06 Window and curtain"), ("motion", "07 Subtle environment"),
                   ("lights", "08 Camera and lighting")):
    col = bpy.data.collections.new(label)
    sc.collection.children.link(col)
    COL[key] = col


def periodic_keys(owner):
    if not owner.animation_data or not owner.animation_data.action:
        return
    for fcurve in owner.animation_data.action.fcurves:
        points = list(fcurve.keyframe_points)
        coordinates = [(float(point.co.x), float(point.co.y)) for point in points]
        slopes = []
        is_density = "STEAM_DENSITY" in fcurve.data_path
        for index, (frame, value) in enumerate(coordinates):
            previous = coordinates[max(0, index - 1)]
            following = coordinates[min(len(coordinates) - 1, index + 1)]
            slope = (following[1] - previous[1]) / (following[0] - previous[0])
            if is_density:
                # Monotone Hermite tangents preserve the exact invisible plateau.
                # Auto handles can differ at equivalent endpoints after clamping.
                if value <= 0:
                    slope = 0
                elif index > 0 and index < len(coordinates) - 1:
                    before = (value - previous[1]) / (frame - previous[0])
                    after = (following[1] - value) / (following[0] - frame)
                    if before * after <= 0:
                        slope = 0
                    else:
                        slope = math.copysign(min(abs(slope), 3 * abs(before),
                                                  3 * abs(after)), before)
            slopes.append(slope)
        seam = {int(frame): index for index, (frame, value) in enumerate(coordinates)}
        start, end = seam[1], seam[FRAMES + 1]
        slopes[start] = slopes[end] = (slopes[start] + slopes[end]) * .5
        points[end].co.y = points[start].co.y
        for index, point in enumerate(points):
            point.interpolation = "BEZIER"
            point.handle_left_type = point.handle_right_type = "FREE"
            frame, value = point.co
            point.handle_left = (frame - 1 / 3, value - slopes[index] / 3)
            point.handle_right = (frame + 1 / 3, value + slopes[index] / 3)


def animate(obj, callback, channels=("location", "rotation_euler", "scale")):
    for frame in range(0, FRAMES + 3):
        pose = callback((frame - 1) / FRAMES)
        for channel in channels:
            if channel in pose:
                setattr(obj, channel, pose[channel])
                obj.keyframe_insert(channel, frame=frame)
    periodic_keys(obj)


def animate_socket(socket, callback):
    for frame in range(0, FRAMES + 3):
        socket.default_value = callback((frame - 1) / FRAMES)
        socket.keyframe_insert("default_value", frame=frame)
    periodic_keys(socket.id_data)


def smoother(value):
    value = min(1, max(0, value))
    return value * value * value * (value * (value * 6 - 15) + 10)


def steam_gain(fraction):
    # An entire dead interval straddles recycling, including interpolated subframes.
    return 1.55 * smoother((fraction - .08) / .13) * (1 - smoother((fraction - .56) / .32))


def light(name, position, energy, size, target, rgb):
    data = bpy.data.lights.new(name, "AREA")
    data.energy, data.shape, data.size = energy, "DISK", size
    data.color = rgb
    obj = empty(name, COL["lights"], position, data=data)
    obj.visible_camera = False
    obj.visible_transmission = False
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()
    return obj


MAT = {
    "walnut": wood(), "copper": copper(), "linen": linen(),
    "grout": simple("Muted dark mineral grout", "354037", .92),
    "plaster": simple("Warm lime plaster", "ADAA8E", .91),
    "iron": simple("Seasoned dark cast iron", "1B2521", .68, metallic=.18),
    "brass": simple("Aged brass fittings", "B29B5C", .31, metallic=.78),
    "steel": simple("Soft brushed tin lining", "A2A59A", .32, metallic=.81),
    "cream": simple("Warm handmade stoneware", "D6CBAD", .34, coat=.1),
    "green": simple("Deep forest enamel", "274637", .32, coat=.18),
    "clay": simple("Rust earthenware", "945735", .51),
    "coffee": simple("Dark coffee beans", "2F2119", .7),
    "broth": simple("Still olive herb broth", "62623A", .55, coat=0),
    "broth_herb": simple("Small cooked herbs in the open broth", "53643C", .72),
}

# Real window opening, architectural thickness and a softly varied tiled wall.
wall_y = 3.25
window_left, window_right, window_bottom, window_top = 1.15, 3.8, 1.62, 4.4
for name, loc, dims in (
        ("WALL_LEFT", (-1.675, wall_y, 2.9), (5.65, .24, 5.8)),
        ("WALL_RIGHT", (4.65, wall_y, 2.9), (1.7, .24, 5.8)),
        ("WALL_WINDOW_SILL", (2.475, wall_y, .8), (2.65, .24, 1.6)),
        ("WALL_WINDOW_HEADER", (2.475, wall_y, 5.2), (2.65, .24, 1.6))):
    obstacle(box(name, COL["architecture"], loc, dims, MAT["grout"], .01))
tile_mats = [simple(f"Glazed forest tile tone {i}", shade, .31 + i * .013, coat=.18)
             for i, shade in enumerate(("284A3C", "2D5140", "325543", "31533E", "274839"))]
for row in range(14):
    z = 1.2 + row * .239
    for column in range(22):
        x = -4.39 + column * .425
        if window_left - .03 < x < window_right + .03 and window_bottom - .1 < z < window_top + .1:
            continue
        tile = box(f"TILE_{row:02d}_{column:02d}", COL["architecture"],
                   (x + rng.uniform(-.0015, .0015), 3.09 + rng.uniform(-.005, .005),
                    z + rng.uniform(-.001, .001)),
                   (.411 + rng.uniform(-.0025, .0025), .067, .225 + rng.uniform(-.001, .001)),
                   tile_mats[rng.randrange(len(tile_mats))], .009 + rng.uniform(0, .003))
        tile.rotation_euler.x = rng.uniform(-.006, .006)
        tile.rotation_euler.z = rng.uniform(-.004, .004)
        obstacle(tile, "STEAM,CURTAIN")
box("UPPER_LIME_PLASTER", COL["architecture"], (-1.62, 3.085, 5.08),
    (5.57, .04, 1.18), MAT["plaster"], .005)
box("LEFT_ROOM_RETURN", COL["architecture"], (-4.58, 1.1, 2.65),
    (.22, 4.5, 5.3), MAT["green"], .03)

# Joinery, board seams, thickness and coherent along-grain walnut surface.
for index in range(7):
    board = box(f"COUNTER_BOARD_{index:02d}", COL["counter"],
                (0, -1.42 + index * .535, 1.055), (8.8, .522, .19), MAT["walnut"], .018)
    obstacle(board)
box("COUNTER_FRONT_APRON", COL["counter"], (0, -1.755, .66),
    (8.75, .12, .64), MAT["walnut"], .035)
box("COUNTER_SOLID_CABINET", COL["counter"], (0, .11, .52),
    (8.7, 3.61, 1.04), MAT["walnut"], .025)
for index in range(4):
    x = -3.26 + index * 2.17
    box(f"DRAWER_{index}", COL["counter"], (x, -1.82, .67),
        (2.04, .04, .46), MAT["walnut"], .025)
    pull = torus(f"DRAWER_PULL_{index}", COL["counter"],
                 (x, -1.87, .76), .067, .013, MAT["brass"])
    pull.rotation_euler.x = math.pi / 2

# Exact Mac source is preserved; this revision explicitly changes static meshes/poses.
meal = empty("STATIC_RATATOUILLE_ROOT", COL["food"], (-.27, -.61, 1.138))
meal.rotation_euler.z = -.22
meal.scale = (1.09, 1.09, 1.09)
food = build_food(meal, COL["food"])
for root in food["ingredients"]:
    index = root["assembly_index"]
    radius, thickness = root["slice_radius"], root["slice_thickness"]
    phase = index * 1.61803398875
    lean = math.radians((29 if root["ring"] == 0 else 37) + 3.6 * math.sin(phase))
    root.rotation_euler.x = lean
    root.rotation_euler.y = .019 * math.sin(phase * .7)
    root.rotation_euler.z += .012 * math.sin(phase * 1.3)
    # The lower cut edge sits inside the existing sauce rather than floating.
    root.location.z = .136 + radius * math.sin(lean) + thickness * math.cos(lean) * .46
    root["mac_rest_location"] = list(root["rest_location"])
    root["mac_rest_rotation"] = list(root["rest_rotation"])
    root["rest_location"] = list(root.location)
    root["rest_rotation"] = list(root.rotation_euler)
    root["kitchen_revision"] = "V3: lower, relaxed cooked slices; static individually settled lean"
    for child in root.children:
        if child.type != "MESH":
            continue
        for vertex in child.data.vertices:
            x, y, z = vertex.co
            angle, radial = math.atan2(y, x), min(1.1, math.hypot(x, y) / radius)
            scallop = 1 + .013 * math.sin(3 * angle + phase) + .008 * math.sin(7 * angle - phase)
            vertex.co.x = x * scallop * (1 + .017 * math.sin(phase))
            vertex.co.y = y * scallop * (1 + .022 * math.cos(phase * .8))
            vertex.co.z = z + (.0054 * math.sin(4 * angle + phase)
                              + .0021 * math.sin(7 * angle - phase)) * radial ** 2
        child.data.update()
        child["static_finish"] = "Cooked edge curl; seeds and locules share the same deformation"
for garnish in food["garnish"]:
    garnish.location.z -= .075
    garnish.scale *= .77
    garnish.rotation_euler.y += .025 * math.sin(garnish.location.z * 17)
for obj in (food["sauce"], next(item for item in food["all"] if item.name == "Sauce · olive oil highlights")):
    for vertex in obj.data.vertices:
        angle = math.atan2(vertex.co.y, vertex.co.x)
        radial = math.hypot(vertex.co.x, vertex.co.y)
        factor = 1 + .008 * math.sin(3 * angle + .8) + .006 * math.sin(7 * angle)
        vertex.co.x *= factor
        vertex.co.y *= factor
        vertex.co.z += .0009 * math.sin(5 * angle) * min(1, radial / .8)
    obj.data.update()
roast(food["materials"])
for key, roughness, coat in (("sauce", .48, .07), ("oil", .29, .19)):
    shader = food["materials"][key].node_tree.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Coat Weight"].default_value = coat
for obj in food["all"]:
    obj["motion_role"] = "STATIC"
    obj["food_source"] = "Mac V3 exact source; kitchen V3 documented static post-process"
food["plate"]["static_food_root"] = True

# The vintage range is deliberately behind the dish and the steam corridor.
pot_x, pot_y = .35, 1.55
STOVE_LIFT = .475
POT_RAISE = .09
obstacle(box("RANGE_CREAM_BODY", COL["cookware"], (pot_x, pot_y, .87),
             (1.8, 1.4, .39), MAT["cream"], .09), "FLAME")
obstacle(box("RANGE_CAST_IRON_TOP", COL["cookware"], (pot_x, pot_y, 1.083),
             (1.86, 1.46, .055), MAT["iron"], .04), "FLAME")
for x in (pot_x,):
    knob = cylinder(f"RANGE_KNOB_{x}", COL["cookware"], (x, .825, .87),
                    .084, .049, MAT["iron"])
    knob.rotation_euler.x = math.pi / 2
    box("RANGE_KNOB_SINGLE_BURNER_INDICATOR", COL["cookware"],
        (x, .796, .907), (.009, .003, .024), MAT["cream"], .001)
for side in (-1, 1):
    # A real fastening detail on the single-burner enamel fascia.
    screw = cylinder(f"RANGE_FASCIA_FASTENER_{side}", COL["cookware"],
                     (pot_x + side * .64, .818, .87), .013, .007, MAT["steel"], .002)
    screw.rotation_euler.x = math.pi / 2
for direction in range(4):
    angle = math.pi / 2 * direction
    grate = box(f"BURNER_SUPPORT_{direction}", COL["cookware"],
                (pot_x + .27 * math.cos(angle), pot_y + .27 * math.sin(angle), 1.185),
                (.54, .045, .16), MAT["iron"], .012)
    grate.rotation_euler.z = angle
    grate["intentional_contact"] = "Supports the static pot; not a steam obstacle."
    obstacle(grate, "FLAME")
ring = torus("BURNER_RING", COL["cookware"], (pot_x, pot_y, 1.12), .345, .027, MAT["iron"])
ring["is_flame_surface"] = True
pot_base = 1.175
pot_profile = [(0, 0), (.38, 0), (.485, .04), (.526, .11), (.54, .53),
               (.542, .607), (.514, .622), (.485, .602), (.484, .15), (.435, .078), (0, .078)]
pot = lathe("POT_COPPER_BODY", COL["cookware"], pot_profile, MAT["copper"],
            (pot_x, pot_y, pot_base))
pot["pot_body"] = True
obstacle(pot)
rim_z = pot_base + .615
rim = torus("POT_ROLLED_RIM", COL["cookware"], (pot_x, pot_y, rim_z), .512, .013, MAT["steel"])
obstacle(rim)
for side in (-1, 1):
    curve(f"POT_HANDLE_{side}", COL["cookware"],
          [(pot_x + side * .525, pot_y - .15, 1.62),
           (pot_x + side * .73, pot_y - .16, 1.64),
           (pot_x + side * .8, pot_y, 1.64),
           (pot_x + side * .73, pot_y + .16, 1.64),
           (pot_x + side * .525, pot_y + .15, 1.62)], .027, MAT["brass"])
    for offset in (-.12, .12):
        sphere(f"POT_RIVET_{side}_{offset}", COL["cookware"],
               (pot_x + side * .526, pot_y + offset, 1.62), (.024, .025, .025), MAT["steel"])
lathe("POT_STILL_BROTH", COL["cookware"],
      [(0, -.01), (.468, -.01), (.478, -.003), (.477, .003),
       (.465, .001), (.42, 0), (.2, -.0006), (0, -.0008)],
      MAT["broth"], (pot_x, pot_y, rim_z - .0815), segments=96)
for index, (dx, dy, angle) in enumerate(((-.22, -.13, -.7), (.12, -.21, .65),
                                         (.19, .16, -.15))):
    fragment = sphere(f"POT_STATIC_HERB_{index}", COL["cookware"],
                      (pot_x + dx, pot_y + dy, rim_z - .078),
                      (.028, .064, .005), MAT["broth_herb"])
    fragment.rotation_euler.z = angle
opening = empty("POT_OPENING_REF", COL["cookware"], (pot_x, pot_y, rim_z))
opening["pot_opening"] = True
opening["opening_radius"] = .479
for cookware_object in COL["cookware"].objects:
    cookware_object.location.z += STOVE_LIFT
    if cookware_object.name.startswith("POT_"):
        cookware_object.location.z += POT_RAISE
pot_base += STOVE_LIFT + POT_RAISE
rim_z += STOVE_LIFT + POT_RAISE
sc["pot_opening_center"] = list(opening.location)
sc["pot_opening_radius"] = .479
sc["pot_rim_z"] = rim_z

# Shelves stay entirely left of the rising steam, with real brackets and depth.
for index, z in enumerate((2.17, 3.37)):
    shelf = box(f"PANTRY_SHELF_{index}", COL["props"], (-2.59, 2.77, z),
                (2.64, .6, .115), MAT["walnut"], .025)
    obstacle(shelf, "STEAM,CURTAIN")
    for x in (-3.62, -1.57):
        curve(f"SHELF_BRACKET_{index}_{x}", COL["props"],
              [(x, 3.02, z - .35), (x, 3.02, z - .06), (x, 2.57, z - .06)],
              .024, MAT["iron"])
    top_z = z + .0575
    jar_x = -2.78 if index == 0 else -3.45
    h, r = (.47, .19) if index == 0 else (.37, .155)
    lathe(f"PANTRY_JAR_{index}", COL["props"],
          [(0, 0), (r * .9, 0), (r, .04), (r * .97, h - .08), (r * .76, h),
           (r * .66, h), (r * .66, h - .07), (r * .75, .06), (0, .06)],
          MAT["green" if index == 0 else "clay"], (jar_x, 2.7, top_z))
    cylinder(f"PANTRY_CORK_{index}", COL["props"],
             (jar_x, 2.7, top_z + h + .0225), r * .79, .045, MAT["walnut"])
    plates_x = -3.47 if index == 0 else -2.56
    for stack in range(4 if index == 0 else 5):
        plate_z = top_z + stack * .029
        lathe(f"PANTRY_STACKED_PLATE_{index}_{stack}", COL["props"],
              [(0, .005), (.14, .005), (.22, .02), (.26, .035), (.26, .045),
               (.22, .037), (.14, .022), (0, .02)], MAT["cream"],
              (plates_x, 2.7, plate_z))
    bowl_x = -1.83 if index == 0 else -1.64
    lathe(f"PANTRY_SERVING_BOWL_{index}", COL["props"],
          [(0, 0), (.13, 0), (.19, .04), (.29, .21), (.295, .235),
           (.27, .239), (.24, .19), (.14, .045), (0, .036)],
          MAT["clay" if index == 0 else "cream"], (bowl_x, 2.68, top_z))

# A hanging saucepan at far left; no prop occupies the steam column.
pan = lathe("HANGING_COPPER_SAUCEPAN", COL["props"],
            [(0, 0), (.3, 0), (.36, .04), (.4, .18), (.39, .205), (.35, .188),
             (.31, .063), (0, .06)], MAT["copper"], (-4.03, 2.98, 2.76))
pan.rotation_euler.x = math.pi / 2
curve("HANGING_PAN_HANDLE", COL["props"],
      [(-4.03, 2.79, 3.07), (-4.03, 2.79, 3.56), (-4.03, 2.82, 3.64)], .035, MAT["brass"])

# The sieve has actual perforations, rolled rim and a handle clear of both shelves.
sieve_x, sieve_y, sieve_z = -2.31, 2.74, 2.72
for radius in (.07, .12, .17, .22):
    points = [(sieve_x + radius * math.cos(TAU * i / 32),
               sieve_y - .08 * (1 - (radius / .23) ** 2),
               sieve_z + radius * math.sin(TAU * i / 32)) for i in range(33)]
    curve(f"COPPER_SIEVE_RING_{radius}", COL["props"], points, .006, MAT["copper"])
for index in range(12):
    angle = TAU * index / 12
    curve(f"COPPER_SIEVE_WIRE_{index}", COL["props"],
          [(sieve_x, sieve_y - .08, sieve_z),
           (sieve_x + .13 * math.cos(angle), sieve_y - .053, sieve_z + .13 * math.sin(angle)),
           (sieve_x + .23 * math.cos(angle), sieve_y, sieve_z + .23 * math.sin(angle))],
          .004, MAT["copper"])
curve("COPPER_SIEVE_HANDLE", COL["props"],
      [(sieve_x, sieve_y, 2.948), (sieve_x, sieve_y, 3.19), (sieve_x, 2.88, 3.235)],
      .02, MAT["brass"])

# Linen has millimetre thickness, broad gravity folds, stitched edges and contact.
def napkin_point(u, v):
    x = 1.26 + .81 * u + .003 * math.sin(TAU * v) * (u ** 7)
    y = -.875 + .63 * v + .004 * math.sin(math.pi * u) * (v ** 8)
    z = 1.151 + .003 * math.sin(math.pi * u * 2) ** 2
    z += .020 * math.sin(math.pi * v) ** 2 * math.exp(-((u - .13) / .15) ** 2)
    z += .003 * math.sin(math.pi * (v + .32 * u)) ** 2
    z += .009 * u ** 10 * v ** 8
    return (x, y, z)

napkin_nx, napkin_ny = 32, 40
napkin_verts, napkin_faces = [], []
for j in range(napkin_ny + 1):
    for i in range(napkin_nx + 1):
        napkin_verts.append(napkin_point(i / napkin_nx, j / napkin_ny))
for j in range(napkin_ny):
    for i in range(napkin_nx):
        a = j * (napkin_nx + 1) + i
        napkin_faces.append((a, a + 1, a + napkin_nx + 2, a + napkin_nx + 1))
napkin = mesh("STATIC_FOLDED_NAPKIN", COL["props"], napkin_verts, napkin_faces, MAT["linen"], True)
napkin_solid = napkin.modifiers.new("Linen thickness", "SOLIDIFY")
napkin_solid.thickness = .0016
napkin_solid.offset = 0
napkin_uv = napkin.data.uv_layers.new(name="FoldedLinenUV")
for loop in napkin.data.loops:
    index = loop.vertex_index
    napkin_uv.data[loop.index].uv = ((index % (napkin_nx + 1)) / napkin_nx,
                                   (index // (napkin_nx + 1)) / napkin_ny)
for side in range(4):
    points = []
    for index in range(25):
        t = index / 24
        u, v = ((.007, t), (.993, t), (t, .009), (t, .991))[side]
        point = Vector(napkin_point(u, v))
        point.z += .0012
        points.append(point)
    curve(f"NAPKIN_FINE_SEWN_HEM_{side}", COL["props"], points, .0013, MAT["linen"])
curve("STATIC_WOODEN_SPOON_HANDLE", COL["props"],
      [(1.46, -.74, 1.176), (1.85, -.3, 1.177), (2.01, -.19, 1.169)], .017, MAT["walnut"])
spoon_bowl = lathe("STATIC_CONCAVE_WOODEN_SPOON", COL["props"],
                   [(0, 0), (.035, 0), (.069, .006), (.10, .023), (.105, .032),
                    (.098, .034), (.084, .025), (.058, .014), (.026, .007), (0, .006)],
                   MAT["walnut"], (2.065, -.13, 1.15), segments=64)
spoon_bowl.scale = (.85, 1.3, 1)
spoon_bowl["intentional_contact"] = "Underside rests on the walnut counter; hollow bowl is open."

# Joinery reveals layered recesses, rather than a flat frame around a sky card.
for name, pos, dims in (
        ("WINDOW_LEFT_JAMB", (1.14, 3.17, 3.01), (.17, .4, 2.92)),
        ("WINDOW_RIGHT_JAMB", (3.82, 3.17, 3.01), (.17, .4, 2.92)),
        ("WINDOW_TOP_FRAME", (2.48, 3.17, 4.45), (2.81, .4, .16)),
        ("WINDOW_SILL", (2.48, 2.98, 1.6), (2.96, .64, .16)),
        ("WINDOW_CENTRE_MULLION", (2.47, 3.18, 3.03), (.085, .22, 2.75)),
        ("WINDOW_HORIZONTAL_MULLION", (2.48, 3.18, 3.21), (2.6, .22, .075))):
    obstacle(box(name, COL["window"], pos, dims, MAT["cream"], .018), "STEAM,CURTAIN")
for side, x in (("LEFT", 1.255), ("RIGHT", 3.705)):
    obstacle(box(f"WINDOW_RECESSED_SASH_{side}", COL["window"], (x, 3.265, 3.025),
                 (.039, .065, 2.64), MAT["cream"], .008), "CURTAIN")
for side, z in (("TOP", 4.335), ("BOTTOM", 1.715)):
    obstacle(box(f"WINDOW_RECESSED_SASH_{side}", COL["window"], (2.48, 3.265, z),
                 (2.49, .065, .038), MAT["cream"], .007), "CURTAIN")
glass = simple("Slightly imperfect clear window glass", "E3E9DD", .05)
bs = glass.node_tree.nodes.get("Principled BSDF")
bs.inputs["Transmission Weight"].default_value = 1
bs.inputs["IOR"].default_value = 1.45
obstacle(box("WINDOW_GLASS", COL["window"], (2.48, 3.315, 3.025),
             (2.57, .017, 2.73), glass, .002), "CURTAIN")
sky = emission("Peach evening beyond the window", "D8AD82", .36)
box("EXTERIOR_WARM_SKY", COL["window"], (2.5, 24.0, 5.3), (28, .05, 16), sky, .001)
roof = simple("Muted Paris roof slate", "626D70", .84)
facade_mats = [simple(f"Distant limestone facade {i}", shade, .91)
              for i, shade in enumerate(("999187", "A39C91", "B0A296"))]
far_roof = simple("Hazy distant blue slate", "969B97", .94)
for index in range(7):
    x = -2.8 + index * 1.85
    z = .82 + .22 * math.sin(index * 1.7)
    mesh(f"EXTERIOR_PITCHED_ROOF_{index}", COL["window"],
         [(x - .88, 7.7, z), (x + .88, 7.7, z), (x - .88, 9.6, z), (x + .88, 9.6, z),
          (x - .88, 8.65, z + .76), (x + .88, 8.65, z + .76)],
         [(0, 1, 5, 4), (4, 5, 3, 2), (0, 4, 2), (1, 3, 5)], roof)
    # A slate ridge and subdued facade make these distant roofs architectural.
    box(f"EXTERIOR_SLATED_RIDGE_{index}", COL["window"], (x, 8.65, z + .76),
        (1.77, .058, .043), roof, .007)
    box(f"EXTERIOR_SUBDUED_FACADE_{index}", COL["window"], (x, 8.55, z - .9),
        (1.77, 1.7, 1.8), facade_mats[index % len(facade_mats)], .013)
    box(f"EXTERIOR_CHIMNEY_{index}", COL["window"], (x + .38, 8.9, z + .85),
        (.22, .24, .69), facade_mats[(index + 1) % len(facade_mats)], .017)
    for chimney_pot in (-1, 1):
        cylinder(f"EXTERIOR_CHIMNEY_POT_{index}_{chimney_pot}", COL["window"],
                 (x + .38 + chimney_pot * .061, 8.9, z + 1.23), .038, .12, MAT["clay"], .006)
    # Fine, quiet dormer silhouettes indicate architecture without competing
    # with the food; distance gives real perspective/depth-of-field separation.
    dormer = box(f"EXTERIOR_DORMER_{index}", COL["window"], (x - .29, 8.01, z + .33),
                 (.31, .34, .35), facade_mats[index % len(facade_mats)], .013)
    box(f"EXTERIOR_DORMER_GLASS_{index}", COL["window"], (x - .29, 7.833, z + .35),
        (.16, .015, .21), MAT["iron"], .011)
for index in range(6):
    x, y = -4 + index * 2.3, 13.5
    z = 1.55 + .24 * math.cos(index * 1.33)
    mesh(f"EXTERIOR_FAR_ROOF_{index}", COL["window"],
         [(x - 1.1, y, z), (x + 1.1, y, z), (x - 1.1, y + 2.4, z),
          (x + 1.1, y + 2.4, z), (x - 1.1, y + 1.2, z + .85), (x + 1.1, y + 1.2, z + .85)],
         [(0, 1, 5, 4), (4, 5, 3, 2), (0, 4, 2), (1, 3, 5)], far_roof)

plant_root = Vector((2.85, 2.77, 1.68))
lathe("WINDOW_TERRACOTTA_HERB_POT", COL["props"],
      [(0, 0), (.10, 0), (.125, .02), (.17, .26), (.165, .29), (.145, .29),
       (.12, .05), (0, .045)], MAT["clay"], plant_root)
leaf_mat = simple("Static kitchen herb leaves", "50683A", .64)
vein_mat = simple("Soft structural kitchen herb veins", "678046", .69)
soil_mat = simple("Matte soil below the herb pot rim", "3B2C20", .98)
lathe("WINDOW_HERB_SOIL", COL["props"],
      [(0, -.008), (.137, -.008), (.141, 0), (.115, .003), (.06, .005), (0, .004)],
      soil_mat, plant_root + Vector((0, 0, .263)), segments=64)

stem_origins, stem_tips = [], []
for branch in range(5):
    angle = TAU * branch / 5 + .25
    root = plant_root + Vector((.018 * math.cos(angle), .018 * math.sin(angle), .268))
    tip = plant_root + Vector((.056 * math.cos(angle), .056 * math.sin(angle),
                               .515 + .029 * math.sin(branch * 1.7)))
    middle = root.lerp(tip, .48) + Vector((.009 * math.sin(angle), -.012 * math.cos(angle), .008))
    curve(f"WINDOW_HERB_MAIN_STEM_{branch}", COL["props"], [root, middle, tip], .0027, leaf_mat)
    stem_origins.append(root)
    stem_tips.append(tip)

for index in range(15):
    branch, level = index % 5, index // 5
    angle = TAU * branch / 5 + .18 + .43 * math.sin(index * 1.7)
    direction = Vector((math.cos(angle), math.sin(angle), .12 + .10 * math.sin(index * .8)))
    direction.normalize()
    transverse = Vector((-math.sin(angle), math.cos(angle), 0))
    joint = stem_origins[branch].lerp(stem_tips[branch], .27 + .24 * level)
    base = joint + direction * (.025 + .005 * level)
    petiole_mid = joint.lerp(base, .52) + Vector((0, 0, .009))
    curve(f"WINDOW_HERB_PETIOLE_{index}", COL["props"], [joint, petiole_mid, base], .0017, leaf_mat)
    length = .145 + .018 * math.sin(index * 1.3) + .012 * level
    half_width = .033 + .005 * math.cos(index * 1.4)
    phase = index * 1.61803398875

    def leaf_position(t, s, base=base, direction=direction, transverse=transverse,
                      length=length, half_width=half_width, phase=phase):
        envelope = max(0, math.sin(math.pi * t)) ** .72
        width = half_width * envelope * (1 + .06 * math.sin(5 * math.pi * t + phase))
        arch = .015 * math.sin(math.pi * t) - .022 * t ** 2
        ridge = .010 * math.sin(math.pi * t) * (1 - abs(s) ** 1.35)
        ripple = .0028 * math.sin(3 * math.pi * t + phase) * s ** 2 * envelope
        twist = .0035 * s * envelope * math.sin(phase)
        return base + direction * (length * t) + transverse * (width * s) + Vector((0, 0, arch + ridge + ripple + twist))

    leaf_verts, leaf_faces, leaf_rows, leaf_uvs = [], [], [], []
    for row in range(13):
        t = row / 12
        sides = [0] if row in (0, 12) else [-1 + column / 3 for column in range(7)]
        indices = []
        for s in sides:
            indices.append(len(leaf_verts))
            leaf_verts.append(leaf_position(t, s))
            leaf_uvs.append((t, (s + 1) / 2))
        leaf_rows.append(indices)
    for previous, following in zip(leaf_rows, leaf_rows[1:]):
        if len(previous) == 1:
            leaf_faces.extend((previous[0], following[column], following[column + 1]) for column in range(6))
        elif len(following) == 1:
            leaf_faces.extend((previous[column], following[0], previous[column + 1]) for column in range(6))
        else:
            leaf_faces.extend((previous[column], following[column], following[column + 1], previous[column + 1]) for column in range(6))
    leaf = mesh(f"WINDOW_HERB_CURVED_LEAF_{index}", COL["props"], leaf_verts, leaf_faces, leaf_mat, True)
    thickness = leaf.modifiers.new("Delicate botanical leaf thickness", "SOLIDIFY")
    thickness.thickness, thickness.offset = .00035, 0
    uv = leaf.data.uv_layers.new(name="BotanicalLaminaUV")
    for loop in leaf.data.loops:
        uv.data[loop.index].uv = leaf_uvs[loop.vertex_index]
    leaf["physical_finish"] = "Curved lamina, asymmetric curled margin, smooth normals and structural veins; static"
    midrib = [leaf_position(t, 0) + Vector((0, 0, .00045)) for t in (0, .17, .35, .55, .76, 1)]
    curve(f"WINDOW_HERB_MIDRIB_{index}", COL["props"], midrib, .00065, vein_mat)
    for order, t in enumerate((.31, .57)):
        for side in (-1, 1):
            points = [leaf_position(t, 0), leaf_position(t + .08, side * .48),
                      leaf_position(t + .16, side * .84)]
            points = [point + Vector((0, 0, .00034)) for point in points]
            curve(f"WINDOW_HERB_LATERAL_VEIN_{index}_{order}_{side}", COL["props"], points, .00032, vein_mat)

pole = cylinder("CURTAIN_ROD", COL["window"], (2.5, 2.81, 4.56), .022, 3.02, MAT["brass"])
pole.rotation_euler.y = math.pi / 2
nx, ny = 64, 72
left, width, top, height = 1.205, .80, 4.44, 2.66
verts = []
for row in range(ny + 1):
    v = row / ny
    for col in range(nx + 1):
        u = col / nx
        fold_phase = TAU * (7 * u + .035 * math.sin(TAU * u))
        depth = .036 + .018 * math.sin(math.pi * v) ** 2
        y = 2.79 + depth * math.cos(fold_phase) + .009 * math.sin(TAU * 2.3 * u) * v
        hem = .004 * math.exp(-((v - .991) / .009) ** 2)
        y += hem + .002 * math.exp(-((u - .012) / .01) ** 2)
        x = left + width * u + .018 * math.sin(math.pi * v) * (u - .5)
        z = top - height * v + (.009 * math.cos(TAU * 3 * u) + .006 * math.sin(fold_phase)) * v ** 7
        verts.append((x, y, z))
faces = []
for row in range(ny):
    for col in range(nx):
        a = row * (nx + 1) + col
        faces.append((a, a + 1, a + nx + 2, a + nx + 1))
curtain = mesh("CURTAIN_MESH", COL["window"], verts, faces, MAT["linen"], True, "CURTAIN")
curtain["pinned_vertex_indices"] = list(range(nx + 1))
curtain["motion_amplitude_max"] = .062
curtain["physical_finish"] = "Irregular gravity pleats, rolled hem, side seam and 1.5 mm thickness"
solid = curtain.modifiers.new("Thin linen edge thickness", "SOLIDIFY")
solid.thickness, solid.offset = .0015, 0
uv = curtain.data.uv_layers.new(name="WovenFabricUV")
for loop in curtain.data.loops:
    index = loop.vertex_index
    uv.data[loop.index].uv = ((index % (nx + 1)) / nx, (index // (nx + 1)) / ny)
curtain.shape_key_add(name="Basis")
for mode in range(2):
    key = curtain.shape_key_add(name=f"Soft window breeze {mode + 1}")
    for index, coord in enumerate(verts):
        u = (index % (nx + 1)) / nx
        v = (index // (nx + 1)) / ny
        weight = math.sin(math.pi * v / 2) ** 1.7
        key.data[index].co.y += (.027 if mode == 0 else .017) * weight * math.sin(TAU * .65 * u + mode * 1.1)
        key.data[index].co.x += (.012 if mode == 0 else -.010) * weight * math.sin(math.pi * v)
    for frame in range(0, FRAMES + 3):
        t = (frame - 1) / FRAMES
        key.value = .5 + .5 * (math.sin(TAU * t) if mode == 0 else math.cos(TAU * t))
        key.keyframe_insert("value", frame=frame)
periodic_keys(curtain.data.shape_keys)
anchor = empty("CURTAIN_ANCHOR_REF", COL["window"], (left + width / 2, 2.79, top))
anchor["fixed_top_row"] = True
for index in range(7):
    x = left + .06 + index * .117
    ring = torus(f"CURTAIN_RING_{index}", COL["window"], (x, 2.79, 4.503),
                 .06, .006, MAT["brass"])
    ring.rotation_euler.x = math.pi / 2

# Two offset, thin plumes break the former straight column. Each parcel fades
# to exactly zero while it returns inside the open pot; no lid, cache or driver.
steam_objects, density_sockets = [], []
for index in range(14):
    material, density = steam(index)
    obj = sphere(f"STEAM_WISP_{index:02d}", COL["motion"], (0, 0, 0), (1, 1, 1),
                 material, "STEAM")
    obj["steam_envelope"] = True
    obj["steam_opening"] = opening.name
    obj["zero_before_phase_wrap"] = True
    phase = (index % 7) / 7 + (0 if index < 7 else .064)
    strand = -1 if index < 7 else 1
    def pose(t, phase=phase, strand=strand):
        f = (t + phase) % 1
        sway = TAU * (t + phase)
        height_phase = f * 4.1
        return {"location": (pot_x + strand * .083 + .018 * math.sin(sway)
                             + (.012 + .078 * f) * math.sin(height_phase + phase * 2),
                             pot_y + strand * .052 + (.012 + .035 * f) * math.cos(height_phase * .8 + phase * 3),
                             rim_z + .115 + 1.35 * f),
                "rotation_euler": (.05 * math.sin(sway), .10 * math.sin(height_phase),
                                   .18 * math.sin(sway)),
                "scale": (.035 + .082 * f, .032 + .068 * f, .105 + .235 * f)}
    animate(obj, pose)
    animate_socket(density, lambda t, phase=phase: steam_gain((t + phase) % 1))
    steam_objects.append(obj)
    density_sockets.append(density)

# Small, steady flame shapes retain an anchored base through subtle oscillation.
flame_material = emission("Soft amber gas flame tips", "E9A15D", 1.8)
flame_core = emission("Quiet pale blue burner root", "799EA9", 1.25)
flame_objects = []
for index in range(12):
    angle = TAU * index / 12 + math.pi / 12
    x, y = pot_x + .33 * math.cos(angle), pot_y + .33 * math.sin(angle)
    base_z = 1.152 + STOVE_LIFT
    ref = empty(f"FLAME_ANCHOR_{index:02d}", COL["motion"], (x, y, base_z))
    ref["anchor_radius"] = .021
    obj = lathe(f"FLAME_{index:02d}", COL["motion"],
                [(0, 0), (.63, .10), (.94, .27), (.79, .48),
                 (.46, .70), (.19, .87), (0, 1)], flame_material, (x, y, base_z), segments=24)
    obj["motion_role"] = "FLAME"
    obj.data.materials.append(flame_core)
    for polygon in obj.data.polygons:
        if polygon.index // 24 < 2:
            polygon.material_index = 1
    for vertex in obj.data.vertices:
        vertex.co.x += .18 * vertex.co.z ** 3
    obj["flame_anchor"] = ref.name
    def flame_pose(t, angle=angle, x=x, y=y, base_z=base_z):
        h = .068 * (1 + .048 * math.sin(TAU * 3 * t + angle) + .023 * math.sin(TAU * 5 * t))
        return {"location": (x, y, base_z), "scale": (.015, .017, h),
                "rotation_euler": (0, 0, angle)}
    animate(obj, flame_pose)
    flame_objects.append(obj)
fire_data = bpy.data.lights.new("Warm burner reflection", "POINT")
fire_data.color = (1, .28, .068)
fire_data.shadow_soft_size = .23
fire = empty("FIRE_LIGHT", COL["lights"], (pot_x, pot_y - .29, 1.185 + STOVE_LIFT), "FIRE_LIGHT", data=fire_data)
for frame in range(0, FRAMES + 3):
    t = (frame - 1) / FRAMES
    fire_data.energy = 3.5 * (1 + .027 * math.sin(TAU * 3 * t) + .013 * math.sin(TAU * 5 * t + .4))
    fire_data.keyframe_insert("energy", frame=frame)
periodic_keys(fire_data)

world = bpy.data.worlds.new("Quiet dusk ambient")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = (.34, .41, .39, 1)
world.node_tree.nodes["Background"].inputs["Strength"].default_value = .065
sc.world = world
light("GOLDEN_WINDOW_KEY", (3.55, 4.65, 4.15), 880, 2.25, (-.3, -.4, 1.3), (1, .76, .50))
light("QUIET_CAMERA_FILL", (-2.4, -3.8, 4.7), 180, 4.2, (-.1, .5, 1.35), (.79, .87, 1))
light("COPPER_EDGE_BOUNCE", (-3.1, 1.8, 3.8), 70, 2.6, (.3, 1.5, 1.7), (1, .85, .62))
light("QUIET_STEAM_RIM", (.0, 2.72, 3.05), 75, 1.6, (.4, 1.55, 3.0), (1, .88, .68))
light("PLATED_FOOD_WINDOW_BOUNCE", (-.85, -2.55, 3.45), 130, 2.35,
      (-.27, -.61, 1.45), (1, .87, .72))

camera_data = bpy.data.cameras.new("Fixed cinematic kitchen camera")
camera = empty("KITCHEN_CAMERA_FIXED", COL["lights"], (3.05, -7.85, 5.2), data=camera_data)
target = Vector((-.02, .75, 1.57))
camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
camera_data.type = "PERSP"
camera_data.lens = 49
camera_data.dof.use_dof = True
camera_data.dof.focus_object = meal
camera_data.dof.aperture_fstop = 5.6
sc.camera = camera

sc["duration_seconds"] = 10.0
sc["loop_frames"] = FRAMES
sc["loop_endpoint"] = FRAMES + 1
sc["direction"] = "Fixed camera; food and utensils are still. Only quiet kitchen atmosphere moves."
sc["food_provenance_commit"] = "417c1cde7fb6f1c4821f209263aaf8fd671e8313"
sc["curtain_anchor_center"] = list(anchor.location)
sc["collision_clearance_units"] = .025

# Whole-scene endpoints include evaluated mesh/shape state and shader/light gains.
def snapshot(frame):
    sc.frame_set(frame)
    deps = bpy.context.evaluated_depsgraph_get()
    result = {}
    for obj in sc.objects:
        evaluated = obj.evaluated_get(deps)
        values = [float(v) for row in evaluated.matrix_world for v in row]
        if obj.type == "MESH" and obj.get("motion_role") == "CURTAIN":
            values.extend(float(v) for vertex in evaluated.data.vertices for v in vertex.co)
        result[obj.name] = values
    result["shader_and_light"] = [socket.default_value for socket in density_sockets] + [fire_data.energy]
    return result
first, endpoint = snapshot(1), snapshot(FRAMES + 1)
loop_error = max(abs(a - b) for name in first for a, b in zip(first[name], endpoint[name]))
if loop_error > 1e-5:
    raise RuntimeError(f"Loop endpoint mismatch: {loop_error}")

def world_bounds(objects):
    values = []
    for obj in objects:
        evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        values.extend(evaluated.matrix_world @ Vector(corner) for corner in evaluated.bound_box)
    return ([min(v[i] for v in values) for i in range(3)],
            [max(v[i] for v in values) for i in range(3)])

steam_mins, steam_maxs = [], []
rois = {"steam": [], "flame": [], "curtain": []}
for frame in range(1, FRAMES + 2, 8):
    sc.frame_set(frame)
    lower, upper = world_bounds(steam_objects)
    steam_mins.append(lower)
    steam_maxs.append(upper)
    for role, objects in (("steam", steam_objects), ("flame", flame_objects), ("curtain", [curtain])):
        for obj in objects:
            evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
            for corner in evaluated.bound_box:
                point = world_to_camera_view(sc, camera, evaluated.matrix_world @ Vector(corner))
                rois[role].append((point.x, 1 - point.y))
motion_rois = {role: [max(0, min(p[0] for p in points) - .01),
                      max(0, min(p[1] for p in points) - .01),
                      min(1, max(p[0] for p in points) + .01),
                      min(1, max(p[1] for p in points) + .01)] for role, points in rois.items()}
composition_rois = {}
for role, objects in (("plate", [o for o in food["all"] if o.type in ("MESH", "CURVE")]),
                      ("pot", [pot, rim])):
    points = []
    for obj in objects:
        evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        for corner in evaluated.bound_box:
            point = world_to_camera_view(sc, camera, evaluated.matrix_world @ Vector(corner))
            points.append((point.x, 1 - point.y))
    composition_rois[role] = [max(0, min(p[0] for p in points) - .005),
                              max(0, min(p[1] for p in points) - .005),
                              min(1, max(p[0] for p in points) + .005),
                              min(1, max(p[1] for p in points) + .005)]
envelope_min = [min(v[i] for v in steam_mins) for i in range(3)]
envelope_max = [max(v[i] for v in steam_maxs) for i in range(3)]
sc["steam_envelope_min"], sc["steam_envelope_max"] = envelope_min, envelope_max
sc.frame_set(1)
bpy.ops.object.select_all(action="DESELECT")
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == "VIEW_3D":
            area.spaces.active.region_3d.view_perspective = "CAMERA"
            area.spaces.active.shading.type = "MATERIAL"
            area.spaces.active.overlay.show_overlays = False
blend_path = OUT / "mawall-login-kitchen-v3-blender45.blend"
bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

manifest = {
    "title": "Original Parisian kitchen III · ten seconds of quiet life",
    "editable_project": str(blend_path),
    "resolution": [args.resolution, args.resolution], "fps": FPS, "frames": FRAMES,
    "seconds": FRAMES / FPS, "endpoint": FRAMES + 1, "loop_transform_error": loop_error,
    "engine": "CYCLES", "samples": args.samples, "device": DEVICE,
    "blender_version": bpy.app.version_string,
    "objects": len(sc.objects), "motion_rois": motion_rois, "composition_rois": composition_rois,
    "steam_envelope": {"min": envelope_min, "max": envelope_max, "opening_ref": opening.name},
    "pot_opening": {"center": list(opening.location), "radius": .479, "rim_z": rim_z},
    "curtain_anchor": {"ref": anchor.name, "center": list(anchor.location), "pinned_vertices": nx + 1},
    "food_provenance": {"source_commit": sc["food_provenance_commit"],
                        "source_file": "art/login-motion-v3/scripts/food.py",
                        "reused_file": "scripts/mac_food.py",
                        "sha256": hashlib.sha256((HERE / "mac_food.py").read_bytes()).hexdigest(),
                        "geometry_changed": True,
                        "finish": "V3 lower roasted slices, reduced garnish, relaxed edges shared by skin/pulp/seeds; static irregular sauce/oil; materials after the exact Mac builder."},
    "revision": 3,
    "ambient_only": True,
    "denoising": {"algorithm": sc.cycles.denoiser, "quality": sc.cycles.denoising_quality,
                  "prefilter": sc.cycles.denoising_prefilter, "gpu": sc.cycles.denoising_use_gpu},
    "motion_roles": {role: sum(obj.get("motion_role", "STATIC") == role for obj in sc.objects)
                     for role in ("STATIC", "STEAM", "FLAME", "CURTAIN", "FIRE_LIGHT")},
    "fixed_camera": True, "no_text_or_logos": not any(obj.type == "FONT" for obj in sc.objects),
    "all_food_static": all(not obj.animation_data for obj in food["all"]),
    "animation_rendered": False,
}
if args.review:
    sc.render.filepath = str(OUT / "preview.png")
    render_start = time.perf_counter()
    bpy.ops.render.render(write_still=True)
    manifest["preview"] = str(OUT / "preview.png")
    manifest["preview_render_seconds"] = round(time.perf_counter() - render_start, 3)
manifest["build_seconds"] = round(time.perf_counter() - START, 3)
(OUT / "scene-manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
print("KITCHEN_BUILD_READY " + json.dumps(manifest))
