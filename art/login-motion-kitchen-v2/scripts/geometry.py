"""Small construction helpers for the independent Parisian kitchen scene."""
import math

import bpy


def register(obj, collection, material=None, role="STATIC", parent=None):
    for previous in list(obj.users_collection):
        previous.objects.unlink(obj)
    collection.objects.link(obj)
    obj["motion_role"] = role
    if material:
        obj.data.materials.append(material)
    if parent:
        obj.parent = parent
    return obj


def empty(name, collection, location=(0, 0, 0), role="STATIC", data=None):
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    obj.location = location
    obj["motion_role"] = role
    return obj


def box(name, collection, location, dimensions, material, bevel=.025):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = dimensions
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    register(obj, collection, material)
    if bevel:
        mod = obj.modifiers.new("Crafted edges", "BEVEL")
        mod.width = min(bevel, min(dimensions) * .4)
        mod.segments = 4
        obj.modifiers.new("Weighted surface normals", "WEIGHTED_NORMAL")
    return obj


def sphere(name, collection, location, scale, material=None, role="STATIC"):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, location=location)
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    register(obj, collection, material, role)
    for polygon in obj.data.polygons:
        polygon.use_smooth = True
    return obj


def cylinder(name, collection, location, radius, depth, material, bevel=.012):
    bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=radius, depth=depth,
                                      location=location)
    obj = bpy.context.object
    obj.name = name
    register(obj, collection, material)
    if bevel:
        mod = obj.modifiers.new("Rolled edge", "BEVEL")
        mod.width = min(bevel, depth * .3)
        mod.segments = 3
        obj.modifiers.new("Weighted normals", "WEIGHTED_NORMAL")
    for polygon in obj.data.polygons:
        polygon.use_smooth = True
    return obj


def torus(name, collection, location, radius, minor, material):
    bpy.ops.mesh.primitive_torus_add(major_segments=64, minor_segments=12,
                                   major_radius=radius, minor_radius=minor,
                                   location=location)
    obj = bpy.context.object
    obj.name = name
    register(obj, collection, material)
    for polygon in obj.data.polygons:
        polygon.use_smooth = True
    return obj


def curve(name, collection, points, radius, material):
    data = bpy.data.curves.new(name, "CURVE")
    data.dimensions = "3D"
    data.resolution_u = 20
    data.bevel_depth = radius
    data.bevel_resolution = 3
    data.use_fill_caps = True
    spline = data.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for point, coord in zip(spline.bezier_points, points):
        point.co = coord
        point.handle_left_type = point.handle_right_type = "AUTO"
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    obj["motion_role"] = "STATIC"
    data.materials.append(material)
    return obj


def mesh(name, collection, vertices, faces, material, smooth=False, role="STATIC"):
    data = bpy.data.meshes.new(name + " geometry")
    data.from_pydata(vertices, [], faces)
    data.update()
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    obj["motion_role"] = role
    if material:
        data.materials.append(material)
    for polygon in data.polygons:
        polygon.use_smooth = smooth
    return obj


def lathe(name, collection, profile, material, location=(0, 0, 0), segments=96):
    # One vertex at the axis prevents coincident zero-area strips and pinched normals.
    vertices, rows = [], []
    for radius, z in profile:
        if abs(radius) < 1e-9:
            rows.append([len(vertices)])
            vertices.append((0, 0, z))
        else:
            rows.append(list(range(len(vertices), len(vertices) + segments)))
            vertices.extend((radius * math.cos(math.tau * i / segments),
                             radius * math.sin(math.tau * i / segments), z)
                            for i in range(segments))
    faces = []
    for previous, following in zip(rows, rows[1:]):
        if len(previous) == len(following) == 1:
            continue
        for i in range(segments):
            nxt = (i + 1) % segments
            if len(previous) == 1:
                faces.append((previous[0], following[nxt], following[i]))
            elif len(following) == 1:
                faces.append((previous[i], previous[nxt], following[0]))
            else:
                faces.append((previous[i], previous[nxt], following[nxt], following[i]))
    obj = mesh(name, collection, vertices, faces, material, smooth=True)
    obj.location = location
    return obj


def obstacle(obj, roles="STEAM,CURTAIN,FLAME"):
    obj["collision_for"] = roles
    return obj
