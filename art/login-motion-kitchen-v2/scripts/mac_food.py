"""Editable ratatouille for MaWall V3, native Blender 4.5 geometry.

Only build_food(parent, collection) is public.  It changes no scene settings,
selection, frame, keyframes or application preferences.  Dimensions are in the
parent's local space: ceramic radius 1.22, bottom z=.012, food below z=.55.

The 32 slice controllers are direct children of ``parent``.  Their geometry is
local and can be animated as a rigid unit.  ``rest_*`` custom properties record
the assembled pose.  The sauce intentionally receives the bottoms of slices;
seeds and locules stay well inside the skin.  Every surface is real geometry.
"""

import math
import random

import bpy


def _linear(v):
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def _rgba(hex_colour):
    h = hex_colour.lstrip('#')
    return tuple(_linear(int(h[i:i + 2], 16) / 255.0) for i in (0, 2, 4)) + (1.0,)


def _mat(name, colour, roughness=.4, *, variation=.055, scale=8.0,
         bump=.025, coat=.0, subsurface=.0, metallic=.0, transmission=.0):
    mat = bpy.data.materials.new('FOOD · ' + name)
    mat.diffuse_color = _rgba(colour)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = _rgba(colour)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Coat Weight'].default_value = coat
    bsdf.inputs['Coat Roughness'].default_value = .26
    bsdf.inputs['Subsurface Weight'].default_value = subsurface
    bsdf.inputs['Subsurface Radius'].default_value = (.55, .28, .16)
    bsdf.inputs['Transmission Weight'].default_value = transmission
    bsdf.inputs['IOR'].default_value = 1.46
    if variation or bump:
        noise = nodes.new('ShaderNodeTexNoise')
        noise.name = 'Soft organic variation (local coordinates)'
        noise.inputs['Scale'].default_value = scale
        noise.inputs['Detail'].default_value = 2.0
        noise.inputs['Roughness'].default_value = .65
        tex = nodes.new('ShaderNodeTexCoord')
        links.new(tex.outputs['Generated'], noise.inputs['Vector'])
        if variation:
            ramp = nodes.new('ShaderNodeValToRGB')
            base = _rgba(colour)
            ramp.color_ramp.elements[0].position = .14
            ramp.color_ramp.elements[1].position = .86
            ramp.color_ramp.elements[0].color = tuple(c * (1 - variation) for c in base[:3]) + (1,)
            ramp.color_ramp.elements[1].color = tuple(min(c * (1 + variation), 1) for c in base[:3]) + (1,)
            links.new(noise.outputs['Fac'], ramp.inputs[0])
            links.new(ramp.outputs[0], bsdf.inputs['Base Color'])
        if bump:
            bump_node = nodes.new('ShaderNodeBump')
            bump_node.inputs['Strength'].default_value = bump
            bump_node.inputs['Distance'].default_value = .009
            links.new(noise.outputs['Fac'], bump_node.inputs['Height'])
            links.new(bump_node.outputs[0], bsdf.inputs['Normal'])
    return mat


def _empty(name, parent, collection, all_objects, location=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    collection.objects.link(obj)
    obj.parent = parent
    obj.location = location
    obj.empty_display_type = 'PLAIN_AXES'
    obj.empty_display_size = .09
    all_objects.append(obj)
    return obj


def _mesh(name, verts, faces, materials, parent, collection, all_objects,
          material_indices=None, smooth=True):
    data = bpy.data.meshes.new(name + ' · mesh')
    data.from_pydata(verts, [], faces)
    data.materials.clear()
    for mat in materials:
        data.materials.append(mat)
    data.update()
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    obj.parent = parent
    for i, poly in enumerate(data.polygons):
        poly.use_smooth = smooth
        if material_indices:
            poly.material_index = material_indices[i]
    all_objects.append(obj)
    return obj


def _lathe(name, profile, segments, mat, parent, collection, all_objects):
    verts = []
    for radius, z in profile:
        for j in range(segments):
            angle = 2 * math.pi * j / segments
            verts.append((radius * math.cos(angle), radius * math.sin(angle), z))
    faces = []
    for i in range(len(profile) - 1):
        for j in range(segments):
            j2 = (j + 1) % segments
            faces.append((i * segments + j, i * segments + j2,
                          (i + 1) * segments + j2, (i + 1) * segments + j))
    return _mesh(name, verts, faces, [mat], parent, collection, all_objects)


def _ellipsoid_append(verts, faces, center, radii, angle=0, segments=12, rings=6):
    """Small closed ellipsoid, batched into a single object per slice."""
    start = len(verts)
    ca, sa = math.cos(angle), math.sin(angle)
    for i in range(rings + 1):
        latitude = math.pi * i / rings
        sl, cl = math.sin(latitude), math.cos(latitude)
        for j in range(segments):
            longitude = math.tau * j / segments
            x = radii[0] * sl * math.cos(longitude)
            y = radii[1] * sl * math.sin(longitude)
            verts.append((center[0] + ca * x - sa * y,
                          center[1] + sa * x + ca * y,
                          center[2] + radii[2] * cl))
    for i in range(rings):
        for j in range(segments):
            nj = (j + 1) % segments
            faces.append((start + i * segments + j,
                          start + (i + 1) * segments + j,
                          start + (i + 1) * segments + nj,
                          start + i * segments + nj))


def _tube(name, coords, radius, mat, parent, collection, all_objects):
    curve = bpy.data.curves.new(name + ' · curve', 'CURVE')
    curve.dimensions = '3D'
    curve.resolution_u = 8
    curve.bevel_depth = radius
    curve.bevel_resolution = 2
    curve.use_fill_caps = True
    spline = curve.splines.new('BEZIER')
    spline.bezier_points.add(len(coords) - 1)
    for bp, coord in zip(spline.bezier_points, coords):
        bp.co = coord
        bp.handle_left_type = 'AUTO'
        bp.handle_right_type = 'AUTO'
    curve.materials.append(mat)
    obj = bpy.data.objects.new(name, curve)
    collection.objects.link(obj)
    obj.parent = parent
    all_objects.append(obj)
    return obj


def _slice(kind, index, radius, thickness, materials, parent, collection, all_objects):
    """Lobed peel, softly convex cut faces, pulp locules and embedded seeds."""
    rng = random.Random(921 + index * 113)
    n = 48
    phase = rng.uniform(0, math.tau)
    lobe_count = 5 if kind == 'tomato' else 6
    amount = .028 if kind == 'tomato' else .018
    # Outermost peel at ±.34 thickness; the bevel rolls into the cut surface.
    profile = [(.0, -.58), (.43, -.563), (.89, -.5),
               (.975, -.43), (1.0, -.31), (1.0, .31),
               (.975, .43), (.89, .5), (.43, .563), (.0, .58)]
    verts = []
    for r, h in profile:
        for j in range(n):
            a = math.tau * j / n
            organic = 1 + amount * math.sin(lobe_count * a + phase) + .009 * math.sin(3 * a - phase)
            # Shape varies subtly in both outline and height without faceting.
            verts.append((radius * r * organic * math.cos(a),
                          radius * r * organic * math.sin(a) * (.96 + .02 * math.sin(phase)),
                          thickness * h))
    faces, indices = [], []
    for ring in range(len(profile) - 1):
        for j in range(n):
            nj = (j + 1) % n
            faces.append((ring * n + j, ring * n + nj,
                          (ring + 1) * n + nj, (ring + 1) * n + j))
            indices.append(1 if ring in (0, 1, 7, 8) else 0)
    _mesh(f'{kind.title()} {index:02d} · peel and flesh', verts, faces,
          [materials[kind + '_skin'], materials[kind + '_flesh']],
          parent, collection, all_objects, indices)

    seed_verts, seed_faces, locule_verts, locule_faces = [], [], [], []
    lobes = 5 if kind == 'tomato' else (3 if kind in ('zucchini', 'squash') else 4)
    for side in (-1, 1):
        for k in range(lobes):
            a = phase + k * math.tau / lobes
            if kind == 'tomato':
                rr = radius * .48
                loc_center = (rr * math.cos(a), rr * math.sin(a), side * thickness * .548)
                _ellipsoid_append(locule_verts, locule_faces, loc_center,
                                  (radius * .225, radius * .14, .0025), a,
                                  segments=16, rings=4)
                seeds_per_lobe = 3
            elif kind in ('zucchini', 'squash'):
                rr = radius * .355
                loc_center = (rr * math.cos(a), rr * math.sin(a), side * thickness * .563)
                _ellipsoid_append(locule_verts, locule_faces, loc_center,
                                  (radius * .25, radius * .135, .002), a,
                                  segments=12, rings=4)
                seeds_per_lobe = 3
            else:
                seeds_per_lobe = 3
            for s in range(seeds_per_lobe):
                a_seed = a + (s - 1) * (.19 if kind == 'tomato' else .20)
                rr = radius * (rng.uniform(.36, .62) if kind == 'aubergine' else .43 + .04 * (s % 2))
                x, y = rr * math.cos(a_seed), rr * math.sin(a_seed)
                # Raised by less than 1% of the slice diameter: seeds are in
                # the flesh, with an explicit >.2 radius clearance from peel.
                z = side * (thickness * (.58 - .055 * (rr / radius) ** 2) + .0023)
                if kind == 'tomato':
                    axes = (radius * .041, radius * .025, .0024)
                elif kind == 'aubergine':
                    axes = (radius * .030, radius * .018, .0017)
                else:
                    axes = (radius * .068, radius * .029, .0022)
                _ellipsoid_append(seed_verts, seed_faces, (x, y, z), axes,
                                  a_seed + .18, segments=10, rings=4)
    if locule_verts:
        _mesh(f'{kind.title()} {index:02d} · juice locules', locule_verts, locule_faces,
              [materials[kind + '_locule']], parent, collection, all_objects)
    _mesh(f'{kind.title()} {index:02d} · seeds', seed_verts, seed_faces,
          [materials[kind + '_seed']], parent, collection, all_objects)


def _leaf(index, length, width, parent, materials, collection, all_objects):
    # A hand-built thick leaf: central ridge, curled tip and non-flat margins.
    rows, cols = 16, 8
    verts = []
    for side in (0, 1):
        for i in range(rows + 1):
            t = i / rows
            envelope = max(.009, math.sin(math.pi * t) ** .72)
            for j in range(cols + 1):
                q = 2 * j / cols - 1
                edge_wave = 1 + .065 * math.sin(t * math.pi * 7 + index)
                x = length * t
                y = width * envelope * q * edge_wave
                z = (.047 * math.sin(math.pi * t) - .022 * t * t
                     + .019 * (1 - q * q) * envelope
                     + .006 * q * math.sin(t * math.pi * 2))
                verts.append((x, y, z - side * .0025))
    faces = []
    layer_size = (rows + 1) * (cols + 1)
    for layer in (0, 1):
        offset = layer * layer_size
        for i in range(rows):
            for j in range(cols):
                a = offset + i * (cols + 1) + j
                face = (a, a + cols + 1, a + cols + 2, a + 1)
                faces.append(face if layer == 0 else tuple(reversed(face)))
    perimeter = ([j for j in range(cols + 1)]
                 + [i * (cols + 1) + cols for i in range(1, rows + 1)]
                 + [rows * (cols + 1) + j for j in range(cols - 1, -1, -1)]
                 + [i * (cols + 1) for i in range(rows - 1, 0, -1)])
    for i, a in enumerate(perimeter):
        b = perimeter[(i + 1) % len(perimeter)]
        faces.append((a, b, b + layer_size, a + layer_size))
    _mesh(f'Basil {index:02d} · curved lamina', verts, faces,
          [materials['leaf']], parent, collection, all_objects)
    coords = []
    for t in (0, .2, .4, .65, .86, 1):
        ridge = .047 * math.sin(math.pi * t) - .022 * t * t + .019 * math.sin(math.pi * t) ** .72
        coords.append((length * t, 0, ridge + .0017))
    _tube(f'Basil {index:02d} · midrib', coords, .0016,
          materials['leaf_vein'], parent, collection, all_objects)
    # Veins are intentionally broad enough to read in the food close-up.
    for k, t in enumerate((.24, .42, .60, .76)):
        for side in (-1, 1):
            t2 = min(.97, t + .115)
            ridge = .047 * math.sin(math.pi * t) - .022 * t * t + .019 * math.sin(math.pi * t) ** .72
            y = side * width * math.sin(math.pi * t2) ** .72 * .80
            z = (.047 * math.sin(math.pi * t2) - .022 * t2 * t2
                 + .019 * .36 * math.sin(math.pi * t2) ** .72
                 + .006 * side * .8 * math.sin(t2 * math.pi * 2))
            _tube(f'Basil {index:02d} · vein {k}-{side}',
                  [(length * t, 0, ridge + .0019),
                   (length * (t + .06), y * .55, (ridge + z) * .5 + .002),
                   (length * t2, y, z + .002)],
                  .0008, materials['leaf_vein'], parent, collection, all_objects)


def _rest(obj):
    obj['rest_location'] = list(obj.location)
    obj['rest_rotation'] = list(obj.rotation_euler)
    obj['rest_scale'] = list(obj.scale)


def build_food(parent, collection):
    """Build a portable plated ratatouille; all roots belong to parent.

    Returns plate (rig), ingredients (32 rigid rigs), garnish (4 leaf rigs),
    all (all created Blender objects), sauce (mesh), and local landing poses.
    """
    all_objects, ingredients, garnish = [], [], []
    mats = {
        'ceramic': _mat('Warm ivory glazed stoneware', 'e7d9ba', .22, variation=.032, scale=110, bump=.035, coat=.28),
        'rim': _mat('Hand-painted warm rim', 'a95632', .31, variation=.035, coat=.20),
        'sauce': _mat('Roasted tomato and pepper sauce', 'a9361a', .33, variation=.16, scale=12, bump=.12, coat=.18, subsurface=.035),
        'oil': _mat('Olive oil', 'bd8b2c', .16, variation=.05, bump=0, coat=.34, transmission=.2),
        'leaf': _mat('Fresh basil lamina', '487128', .34, variation=.13, scale=26, bump=.07, coat=.10, subsurface=.055),
        'leaf_vein': _mat('Basil veins', '75923d', .42, variation=.04, bump=0, subsurface=.04),
        'tomato_skin': _mat('Tomato scarlet skin', 'b83c23', .26, variation=.075, scale=18, bump=.025, coat=.24, subsurface=.065),
        'tomato_flesh': _mat('Tomato coral flesh', 'd6502b', .34, variation=.10, scale=9, bump=.035, coat=.14, subsurface=.09),
        'tomato_locule': _mat('Tomato seed gel', 'c5782b', .24, variation=.14, scale=5, bump=.015, coat=.22, subsurface=.07),
        'tomato_seed': _mat('Tomato golden seeds', 'ecd18a', .40, variation=.08, bump=.015, subsurface=.04),
        'zucchini_skin': _mat('Zucchini green peel', '34542b', .30, variation=.16, scale=12, bump=.045, coat=.14),
        'zucchini_flesh': _mat('Zucchini pale flesh', 'c1ce79', .43, variation=.07, scale=12, bump=.04, subsurface=.07),
        'zucchini_locule': _mat('Zucchini seed bed', 'a4b65f', .43, variation=.09, bump=.025, subsurface=.065),
        'zucchini_seed': _mat('Zucchini ivory seeds', 'e3dca2', .44, variation=.05, bump=.015, subsurface=.035),
        'aubergine_skin': _mat('Aubergine purple peel', '4c2942', .23, variation=.10, scale=8, bump=.02, coat=.28),
        'aubergine_flesh': _mat('Aubergine warm ivory flesh', 'd2c196', .48, variation=.10, scale=13, bump=.06, subsurface=.04),
        'aubergine_seed': _mat('Aubergine toasted seeds', '9c7849', .49, variation=.10, bump=.015),
        'squash_skin': _mat('Golden squash peel', 'db942c', .32, variation=.08, scale=11, bump=.035, coat=.1),
        'squash_flesh': _mat('Golden squash flesh', 'efbc51', .42, variation=.08, scale=12, bump=.04, subsurface=.075),
        'squash_locule': _mat('Golden squash seed bed', 'cfac51', .40, variation=.08, bump=.02, subsurface=.055),
        'squash_seed': _mat('Squash ivory seeds', 'efe0a3', .45, variation=.05, bump=.01, subsurface=.035),
    }
    plate = _empty('FOOD · ceramic and sauce rig', parent, collection, all_objects)
    plate['role'] = 'rigid service plate; sauce travels with ceramic'
    profile = [(0, .03), (.48, .03), (.61, .026), (.625, .013),
               (.648, .012), (.705, .012), (.723, .03), (.726, .044),
               (.86, .058), (.99, .085), (1.105, .119), (1.195, .151),
               (1.22, .171), (1.217, .183), (1.199, .193), (1.177, .19),
               (1.10, .166), (.99, .131), (.88, .105), (.77, .093),
               (.59, .091), (0, .091)]
    _lathe('Plate · continuous ceramic profile', profile, 112, mats['ceramic'],
           plate, collection, all_objects)
    rim_profile = []
    for i in range(13):
        a = math.tau * i / 12
        rim_profile.append((1.177 + .0037 * math.cos(a), .1902 + .0023 * math.sin(a)))
    _lathe('Plate · fine painted rim', rim_profile, 112, mats['rim'], plate, collection, all_objects)

    # A thick sauce puddle with a shallow dome and a rolled meniscus.
    verts, faces = [], []
    n = 80
    sauce_profile = [(0, .095), (.72, .095), (.805, .102), (.818, .112),
                     (.79, .124), (.62, .133), (.30, .139), (0, .14)]
    for rr, zz in sauce_profile:
        for j in range(n):
            a = math.tau * j / n
            r = rr * (1 + .015 * math.sin(5 * a + .8) + .011 * math.sin(9 * a))
            verts.append((r * math.cos(a), r * math.sin(a), zz))
    for i in range(len(sauce_profile) - 1):
        for j in range(n):
            nj = (j + 1) % n
            faces.append((i * n + j, i * n + nj, (i + 1) * n + nj, (i + 1) * n + j))
    sauce = _mesh('Sauce · thick roasted tomato puddle', verts, faces,
                  [mats['sauce']], plate, collection, all_objects)
    sauce['intentional_contact'] = 'Lower vegetable edges sit in sauce; sauce bottom rests on ceramic well.'
    oilv, oilf = [], []
    for i in range(9):
        a = .4 + i * 2.399963
        r = .748 + .016 * math.sin(i * 3.1)
        _ellipsoid_append(oilv, oilf, (r * math.cos(a), r * math.sin(a), .129),
                          (.017 + (i % 3) * .003, .009, .003), a + .2,
                          segments=12, rings=4)
    _mesh('Sauce · olive oil highlights', oilv, oilf, [mats['oil']],
          plate, collection, all_objects)

    # Radial planes plus a controlled lean produce an edible overlapping fan.  Ring
    # radii and tilt keep the solid slices within separate angular sectors.
    kinds = ('tomato', 'zucchini', 'squash', 'aubergine')
    for ring, count, ring_radius in ((0, 24, .550), (1, 8, .171)):
        for j in range(count):
            index = len(ingredients)
            angle = math.tau * j / count + (0.09 if ring else .015)
            kind = kinds[(j + ring * 2) % len(kinds)]
            radius = (.208 + .006 * math.sin(j * 1.7)) if ring == 0 else (.126 + .003 * math.sin(j * 1.6))
            thickness = .028 if ring == 0 else .022
            z = .294 + .003 * math.sin(j * 1.2) if ring == 0 else .252 + .002 * math.sin(j)
            root = _empty(f'INGREDIENT {index + 1:02d} · {kind}', parent, collection,
                          all_objects, (ring_radius * math.cos(angle), ring_radius * math.sin(angle), z))
            root.rotation_euler = (math.radians(56 if ring == 0 else 68), 0, angle)
            root['ingredient'] = kind
            root['assembly_index'] = index
            root['ring'] = ring
            root['slice_radius'] = radius
            root['slice_thickness'] = thickness
            _slice(kind, index + 1, radius, thickness, mats, root, collection, all_objects)
            _rest(root)
            ingredients.append(root)

    for i, (a, length, width, dz) in enumerate(((.45, .21, .086, 0),
                                              (2.43, .186, .075, .014),
                                              (4.63, .174, .071, .025),
                                              (1.35, .147, .057, .037))):
        root = _empty(f'FINISH {i + 1:02d} · basil leaf', parent, collection, all_objects,
                      (-.023, -.012, .395 + dz))
        root.rotation_euler = (math.radians(4 * math.sin(i)), math.radians(-12 + i * 4), a)
        _leaf(i + 1, length, width, root, mats, collection, all_objects)
        _rest(root)
        garnish.append(root)
    _rest(plate)
    return {
        'plate': plate,
        'ingredients': ingredients,
        'garnish': garnish,
        'all': all_objects,
        'sauce': sauce,
        'landing_poses': {obj.name: {'location': tuple(obj.location),
                                      'rotation_euler': tuple(obj.rotation_euler),
                                      'scale': tuple(obj.scale)}
                          for obj in [plate] + ingredients + garnish},
        'materials': mats,
    }
