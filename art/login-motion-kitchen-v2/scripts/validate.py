"""Read-only Blender 4.5.14 audit of the eight-second kitchen motion.

Load the completed .blend with --disable-autoexec, then run this file with
--python. It does not import the builder, render, change source assets or save
the scene. Only its JSON report is written. Frames 1..480 are useful; 481 is
the exclusive loop endpoint. A static-geometry cache is used only when the
datablock/modifier graph is provably time invariant, not merely because an
object happens to have the same transform at two frames.
"""
import argparse
import hashlib
import json
import math
import sys
import time
from array import array
from collections import Counter, defaultdict
from pathlib import Path

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree


ROOT = Path(__file__).resolve().parents[1]
ROLES = {'STATIC', 'STEAM', 'FLAME', 'CURTAIN', 'FIRE_LIGHT'}
EPS = 1e-6
INVISIBLE = 1e-8
SAFE_MODIFIERS = {'BEVEL', 'WEIGHTED_NORMAL', 'SUBSURF', 'TRIANGULATE',
                  'EDGE_SPLIT', 'WELD', 'SOLIDIFY', 'SMOOTH'}


def plain(value):
    if isinstance(value, (str, bool, int, float)) or value is None:
        return value
    try:
        return [float(x) for x in value]
    except (TypeError, ValueError):
        return str(value)


def delta(a, b):
    if isinstance(a, bool) or isinstance(b, bool):
        return 0.0 if a == b else math.inf
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return abs(a - b)
    if isinstance(a, list) and isinstance(b, list):
        return max((delta(x, y) for x, y in zip(a, b)), default=0.0) if len(a) == len(b) else math.inf
    return 0.0 if a == b else math.inf


def magnitude(value):
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return abs(value)
    if isinstance(value, list):
        return max((magnitude(x) for x in value), default=0.0)
    return 0.0


def numeric(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) or (
        isinstance(value, list) and all(numeric(x) for x in value))


def combine(values, coefficients, divisor):
    if isinstance(values[0], list):
        if any(len(v) != len(values[0]) for v in values):
            return None
        return [combine([v[i] for v in values], coefficients, divisor)
                for i in range(len(values[0]))]
    if all(numeric(v) for v in values):
        return sum(c * v for c, v in zip(coefficients, values)) / divisor
    return None


def set_frame(scene, value):
    whole = math.floor(value)
    scene.frame_set(whole, subframe=value - whole)
    bpy.context.view_layer.update()
    return bpy.context.evaluated_depsgraph_get()


def animated(data):
    animation = getattr(data, 'animation_data', None)
    return bool(animation and (animation.action or animation.drivers or animation.nla_tracks))


def immutable_geometry(obj):
    if animated(obj) or animated(obj.data):
        return False
    keys = getattr(obj.data, 'shape_keys', None)
    if keys and animated(keys):
        return False
    for modifier in obj.modifiers:
        if modifier.type not in SAFE_MODIFIERS:
            return False
        # Even a standard modifier can depend on another scene object.
        for prop in modifier.bl_rna.properties:
            if prop.type == 'POINTER' and prop.identifier != 'rna_type':
                target = getattr(modifier, prop.identifier, None)
                if isinstance(target, bpy.types.Object):
                    return False
    return True


def mesh_state(obj, graph):
    evaluated = obj.evaluated_get(graph)
    if obj.type not in {'MESH', 'CURVE', 'SURFACE', 'META', 'FONT'}:
        return None
    mesh = evaluated.to_mesh()
    if mesh is None:
        return None
    try:
        mesh.calc_loop_triangles()
        local = [v.co.copy() for v in mesh.vertices]
        vertices = [evaluated.matrix_world @ v for v in local]
        triangles = [tuple(t.vertices) for t in mesh.loop_triangles if t.area > 1e-12]
        topology = array('i', (v for triangle in triangles for v in triangle))
        fingerprint = hashlib.sha256(topology.tobytes()).hexdigest()
        return {'local': local, 'vertices': vertices, 'triangles': triangles,
                'topology': fingerprint,
                'bounds': ([min(v[i] for v in vertices) for i in range(3)],
                           [max(v[i] for v in vertices) for i in range(3)]) if vertices else None}
    finally:
        evaluated.to_mesh_clear()


def geometry_delta(a, b):
    if a is None or b is None:
        return 0.0 if a is b else math.inf
    if a['topology'] != b['topology'] or len(a['vertices']) != len(b['vertices']):
        return math.inf
    return max(((x - y).length for x, y in zip(a['vertices'], b['vertices'])), default=0.0)


def bvh(geometry):
    if '_bvh' not in geometry:
        geometry['_bvh'] = BVHTree.FromPolygons(geometry['vertices'], geometry['triangles'], all_triangles=True)
        counts, representatives, parents = Counter(), [], list(range(len(geometry['vertices'])))
        def find(index):
            while parents[index] != index:
                parents[index] = parents[parents[index]]
                index = parents[index]
            return index
        for triangle in geometry['triangles']:
            for a, b in zip(triangle, triangle[1:] + triangle[:1]):
                counts[tuple(sorted((a, b)))] += 1
                parents[find(a)] = find(b)
        components = {}
        for triangle in geometry['triangles']:
            index = triangle[0]
            components.setdefault(find(index), geometry['vertices'][index])
        representatives.extend(components.values())
        geometry['_closed'] = bool(counts) and all(count == 2 for count in counts.values())
        geometry['_representatives'] = representatives
    return geometry['_bvh']


def contained(point, geometry):
    tree = bvh(geometry)
    if not geometry['_closed']:
        return False
    votes = 0
    for direction in (Vector((.931, .277, .236)), Vector((.143, .957, .252)), Vector((.219, .313, .924))):
        direction.normalize()
        origin, count = point.copy(), 0
        for _ in range(256):
            hit, _, _, _ = tree.ray_cast(origin, direction)
            if hit is None:
                break
            count += 1
            origin = hit + direction * 1e-7
        votes += count % 2
    return votes >= 2


def overlap(a, b):
    if not a['bounds'] or not b['bounds']:
        return False
    amin, amax = a['bounds']
    bmin, bmax = b['bounds']
    if any(amax[i] < bmin[i] - EPS or bmax[i] < amin[i] - EPS for i in range(3)):
        return False
    ta, tb = bvh(a), bvh(b)
    if ta.overlap(tb):
        return True
    # With no surface crossing, test one vertex of every connected surface.
    return (any(contained(p, b) for p in a['_representatives']) or
            any(contained(p, a) for p in b['_representatives']))


def node_trees(data):
    seen = set()
    def visit(tree):
        if tree is None or tree.as_pointer() in seen:
            return
        seen.add(tree.as_pointer())
        yield tree
        for node in tree.nodes:
            if node.type == 'GROUP':
                yield from visit(node.node_tree)
    yield from visit(getattr(data, 'node_tree', None))


def reaches_density(output):
    """A live control must feed a volume-density input, not an unused node."""
    pending, seen = [output], set()
    while pending:
        socket = pending.pop()
        if socket.as_pointer() in seen:
            continue
        seen.add(socket.as_pointer())
        for link in socket.links:
            node = link.to_node
            if node.bl_idname == 'ShaderNodeVolumePrincipled' and link.to_socket.name == 'Density':
                volume = node.outputs.get('Volume')
                if volume and any(item.to_node.bl_idname == 'ShaderNodeOutputMaterial' and
                                  item.to_socket.name == 'Volume' for item in volume.links):
                    return True
            pending.extend(node.outputs)
    return False


def material_inputs(data, graph):
    state = {}
    for tree in node_trees(data):
        try:
            evaluated = tree.evaluated_get(graph)
        except (AttributeError, RuntimeError):
            evaluated = tree
        for node in evaluated.nodes:
            for side in ('inputs', 'outputs'):
                for index, socket in enumerate(getattr(node, side)):
                    if hasattr(socket, 'default_value'):
                        key = f'{tree.name}/{node.name}/{side}/{index}/{socket.name}'
                        state[key] = plain(socket.default_value)
    return state


def steam_density(obj, graph):
    gains = []
    for material in getattr(obj.data, 'materials', ()):
        if material is None:
            continue
        for tree in node_trees(material):
            try:
                tree = tree.evaluated_get(graph)
            except (AttributeError, RuntimeError):
                pass
            node = tree.nodes.get('STEAM_DENSITY')
            if node and node.outputs and reaches_density(node.outputs[0]):
                gains.append(float(node.outputs[0].default_value))
    return max(gains) if gains else None


def camera_state(obj):
    data = obj.data
    state = {name: plain(getattr(data, name)) for name in
             ('type', 'lens', 'ortho_scale', 'shift_x', 'shift_y', 'clip_start', 'clip_end', 'sensor_width', 'sensor_height')}
    if hasattr(data, 'dof'):
        state.update({'dof/' + name: plain(getattr(data.dof, name)) for name in
                      ('use_dof', 'focus_distance', 'aperture_fstop', 'aperture_blades', 'aperture_rotation', 'aperture_ratio')})
        state['dof/focus_object'] = data.dof.focus_object.name if data.dof.focus_object else None
    return state


def scalar_state(scene, objects, graph):
    state = {'scene/active_camera': scene.camera.name if scene.camera else None,
             'scene/exposure': scene.view_settings.exposure,
             'scene/gamma': scene.view_settings.gamma,
             'scene/view_transform': scene.view_settings.view_transform,
             'scene/look': scene.view_settings.look}
    for obj in objects:
        evaluated = obj.evaluated_get(graph)
        prefix = 'object/' + obj.name + '/'
        state[prefix + 'matrix'] = [float(v) for row in evaluated.matrix_world for v in row]
        state[prefix + 'hide_render'] = bool(evaluated.hide_render)
        state[prefix + 'hide_viewport'] = bool(evaluated.hide_viewport)
        state[prefix + 'material_slots'] = [m.name if m else None for m in getattr(evaluated.data, 'materials', ())]
        for prop in ('visible_camera', 'visible_diffuse', 'visible_glossy',
                     'visible_transmission', 'visible_volume_scatter', 'visible_shadow'):
            if hasattr(evaluated, prop):
                state[prefix + 'visibility/' + prop] = plain(getattr(evaluated, prop))
        shape_keys = getattr(obj.data, 'shape_keys', None)
        if shape_keys:
            try:
                shape_keys = shape_keys.evaluated_get(graph)
            except (AttributeError, RuntimeError):
                pass
            for block in shape_keys.key_blocks:
                state[prefix + 'shape/' + block.name + '/value'] = float(block.value)
            state[prefix + 'shape/eval_time'] = float(shape_keys.eval_time)
        if obj.type == 'CAMERA':
            state.update({prefix + 'camera/' + key: value for key, value in camera_state(evaluated).items()})
        if obj.type == 'LIGHT':
            for prop in ('energy', 'color', 'size', 'shadow_soft_size', 'use_shadow', 'type'):
                if hasattr(evaluated.data, prop):
                    state[prefix + 'light/' + prop] = plain(getattr(evaluated.data, prop))
    for prefix, datablocks in (('material/', bpy.data.materials), ('world/', bpy.data.worlds)):
        for data in datablocks:
            state.update({prefix + data.name + '/' + key: value
                          for key, value in material_inputs(data, graph).items()})
    return state


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', default=str(ROOT / '.localout' / 'validation.json'))
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    started = time.monotonic()
    scene, failures, examples, limitations = bpy.context.scene, Counter(), [], []
    source = Path(bpy.data.filepath)
    source_sha_at_start = hashlib.sha256(source.read_bytes()).hexdigest() if source.is_file() else None
    objects = list(scene.objects)
    roles = {obj.name: str(obj.get('motion_role', 'STATIC')).upper() for obj in objects}
    def fail(code, **details):
        failures[code] += 1
        if sum(1 for item in examples if item['code'] == code) < 12:
            examples.append({'code': code, **details})
    def limit(text):
        if text not in limitations:
            limitations.append(text)
    if bpy.app.version[:3] != (4, 5, 14):
        fail('blender_version', actual=bpy.app.version_string, expected='4.5.14')
    fps = scene.render.fps / scene.render.fps_base
    count = scene.frame_end - scene.frame_start + 1
    if scene.frame_start != 1 or count != 480 or abs(fps - 60) > EPS:
        fail('timeline', actual=[scene.frame_start, scene.frame_end, fps], expected=[1, 480, 60])
    for obj in objects:
        if roles[obj.name] not in ROLES:
            fail('unknown_role', object=obj.name, role=roles[obj.name])
        if obj.type == 'FONT':
            fail('text_object', object=obj.name)
    if not scene.camera:
        fail('missing_camera')
    elif roles[scene.camera.name] != 'STATIC':
        fail('camera_not_static', object=scene.camera.name)
    for role in ('STEAM', 'FLAME', 'CURTAIN', 'FIRE_LIGHT'):
        if role not in roles.values():
            fail('missing_ambient_role', role=role)

    material_users = defaultdict(set)
    for obj in objects:
        for material in getattr(obj.data, 'materials', ()):
            if material:
                material_users[material.name].add(obj.name)
    def property_owners(key):
        if key.startswith('object/'):
            return {key.split('/')[1]}
        if key.startswith('material/'):
            return material_users[key.split('/')[1]]
        return set()
    def permitted_change(key):
        owners = property_owners(key)
        if not owners:
            return False
        owner_roles = {roles[name] for name in owners}
        if 'STATIC' in owner_roles or not owner_roles <= ROLES:
            return False
        if key.startswith('object/'):
            role = roles[next(iter(owners))]
            if 'hide_' in key or '/visibility/' in key or key.endswith('/material_slots'):
                return False
            if role == 'FIRE_LIGHT':
                return key.endswith('/light/energy') or key.endswith('/light/color')
        return True

    graph = set_frame(scene, 1)
    baseline = scalar_state(scene, objects, graph)
    baseline_geometry = {obj.name: mesh_state(obj, graph) for obj in objects
                         if obj.type in {'MESH', 'CURVE', 'SURFACE', 'META', 'FONT'}}
    fixed = {obj.name: immutable_geometry(obj) for obj in objects if roles[obj.name] == 'STATIC' and obj.name in baseline_geometry}
    obstacles = []
    for obj in objects:
        targets = {r.strip().upper() for r in str(obj.get('collision_for', '')).split(',') if r.strip()}
        if targets and obj.name in baseline_geometry:
            obstacles.append((obj, targets))
    for role in ('STEAM', 'CURTAIN', 'FLAME'):
        if not any(role in targets for _, targets in obstacles):
            limit(f'No collision_for obstacle was supplied for {role}; obstacle clearance is not certified for that role.')
    geometry_checks, cached_geometry, active_steam_checks = 0, 0, 0
    max_static_matrix, max_static_mesh = 0.0, 0.0
    movement = defaultdict(float)
    pin_checks, anchor_checks, collision_checks = 0, 0, 0
    checkpoints = {1, 1.25, 1.5, 1.75, count / 4 + .25, count / 2 + .5,
                   count * 3 / 4 + .75, count, count + .25, count + .5, count + .75}
    steam_objects = [obj for obj in objects if roles[obj.name] == 'STEAM']
    for obj in steam_objects:
        if not obj.get('steam_envelope'):
            fail('missing_steam_envelope', object=obj.name)
        if steam_density(obj, graph) is None:
            fail('missing_linked_steam_density', object=obj.name, expected='linked STEAM_DENSITY Value output')
    for index in range(count * 4):
        frame = 1 + index / 4
        graph = set_frame(scene, frame)
        state = scalar_state(scene, objects, graph)
        for key, initial in baseline.items():
            difference = delta(initial, state.get(key))
            if not permitted_change(key) and difference > EPS * max(1.0, magnitude(initial)):
                fail('static_property_changed', frame=frame, property=key, delta=difference)
            if key.endswith('/matrix') and property_owners(key) and roles[next(iter(property_owners(key)))] == 'STATIC':
                max_static_matrix = max(max_static_matrix, difference)
            if permitted_change(key):
                for owner in property_owners(key):
                    movement[roles[owner]] = max(movement[roles[owner]], difference)
        current_geometry = {}
        for obj in objects:
            if obj.name not in baseline_geometry:
                continue
            role = roles[obj.name]
            if role == 'STATIC' and fixed.get(obj.name) and frame not in checkpoints:
                cached_geometry += 1
                current_geometry[obj.name] = baseline_geometry[obj.name]
                continue
            geometry = mesh_state(obj, graph)
            geometry_checks += 1
            current_geometry[obj.name] = geometry
            difference = geometry_delta(baseline_geometry[obj.name], geometry)
            if role == 'STATIC':
                max_static_mesh = max(max_static_mesh, difference)
                if difference > EPS:
                    fail('static_evaluated_mesh_changed', object=obj.name, frame=frame, distance=difference)
            elif math.isfinite(difference):
                movement[role] = max(movement[role], difference)
            if role == 'CURTAIN' and geometry:
                pins = list(obj.get('pinned_vertex_indices', obj.get('curtain_anchor_indices', [])))
                if not pins:
                    fail('missing_curtain_pins', object=obj.name, frame=frame)
                for pin in pins:
                    pin = int(pin)
                    if pin >= len(geometry['vertices']) or pin < 0:
                        fail('invalid_curtain_pin', object=obj.name, index=pin)
                        continue
                    pin_checks += 1
                    distance = (geometry['vertices'][pin] - baseline_geometry[obj.name]['vertices'][pin]).length
                    if distance > EPS:
                        fail('curtain_anchor_moved', object=obj.name, frame=frame, vertex=pin, distance=distance)
            if role == 'FLAME' and geometry and geometry['vertices']:
                anchor = obj.get('flame_anchor')
                reference = scene.objects.get(anchor) if isinstance(anchor, str) else None
                if reference:
                    point = reference.evaluated_get(graph).matrix_world.translation
                    radius = float(reference.get('anchor_radius', .025))
                elif anchor is not None:
                    point, radius = Vector(anchor), float(obj.get('anchor_radius', .025))
                else:
                    fail('missing_flame_anchor', object=obj.name, frame=frame)
                    continue
                anchor_checks += 1
                bottom = min(v.z for v in geometry['vertices'])
                bottom_vertices = [v for v in geometry['vertices'] if v.z <= bottom + EPS]
                tolerance = float(obj.get('anchor_z_tolerance', .002))
                if abs(bottom - point.z) > tolerance or any(math.hypot(v.x - point.x, v.y - point.y) > radius + EPS for v in bottom_vertices):
                    fail('flame_base_unanchored', object=obj.name, frame=frame, bottom_z=bottom, anchor=list(point), radius=radius)
        for obj in objects:
            role = roles[obj.name]
            if role not in {'STEAM', 'CURTAIN', 'FLAME'}:
                continue
            geometry = current_geometry.get(obj.name)
            if not geometry or not geometry['triangles']:
                fail('ambient_geometry_missing', object=obj.name, frame=frame)
                continue
            if role == 'STEAM':
                gain = steam_density(obj, graph)
                if gain is not None and (gain < 0 or not math.isfinite(gain)):
                    fail('steam_density_invalid', object=obj.name, frame=frame, gain=gain)
                    continue
                if gain is None or gain <= INVISIBLE:
                    continue
                active_steam_checks += 1
                opening = scene.objects.get(str(obj.get('steam_opening', 'POT_OPENING_REF')))
                if opening is None:
                    fail('steam_opening_missing', object=obj.name, frame=frame)
                else:
                    inverse = opening.evaluated_get(graph).matrix_world.inverted_safe()
                    local = [inverse @ vertex for vertex in geometry['vertices']]
                    if min(vertex.z for vertex in local) < -EPS:
                        fail('steam_below_open_rim', object=obj.name, frame=frame, minimum_local_z=min(v.z for v in local))
                    radius = float(opening.get('opening_radius', scene.get('pot_opening_radius', 0)))
                    if radius <= 0:
                        fail('opening_radius_missing', object=opening.name)
                    elif any(math.hypot(v.x, v.y) > radius + EPS for v in local if v.z <= .08):
                        fail('steam_leaves_opening_at_rim', object=obj.name, frame=frame, opening_radius=radius)
                if 'steam_envelope_min' in scene and 'steam_envelope_max' in scene:
                    lower, upper = scene['steam_envelope_min'], scene['steam_envelope_max']
                    gmin, gmax = geometry['bounds']
                    if any(gmin[i] < lower[i] - EPS or gmax[i] > upper[i] + EPS for i in range(3)):
                        fail('steam_outside_declared_corridor', object=obj.name, frame=frame, bounds=geometry['bounds'])
                else:
                    limit('No scene steam_envelope_min/max corridor was supplied; the full plume corridor has not been certified.')
            for obstacle, targets in obstacles:
                if role not in targets or obstacle.name == obj.name:
                    continue
                if role == 'FLAME' and obstacle.get('is_flame_surface'):
                    continue
                other = current_geometry.get(obstacle.name)
                if not other:
                    continue
                collision_checks += 1
                if overlap(geometry, other):
                    fail('ambient_obstacle_intersection', object=obj.name, obstacle=obstacle.name, role=role, frame=frame)
        if index % 120 == 0:
            print('KITCHEN_VALIDATE_PROGRESS', index, '/', count * 4, flush=True)

    # Third-order, one-sided boundary derivatives cancel curvature terms that
    # make simple left/right secants falsely reject a smooth sine/cosine loop.
    # Values are evaluated inside the useful cycle, without extrapolating an
    # F-curve beyond its first/last key. Float32 evaluation has a stated tolerance.
    h, endpoint, seam = .25, count + 1, {}
    samples = (1, 1 + h, 1 + 2 * h, 1 + 3 * h,
               endpoint, endpoint - h, endpoint - 2 * h, endpoint - 3 * h)
    for frame in samples:
        graph = set_frame(scene, frame)
        snapshot = scalar_state(scene, objects, graph)
        densities = {obj.name: steam_density(obj, graph) for obj in steam_objects}
        for obj in objects:
            if roles[obj.name] in {'STEAM', 'FLAME', 'CURTAIN'}:
                geometry = mesh_state(obj, graph)
                if geometry:
                    snapshot['object/' + obj.name + '/evaluated_vertices'] = [float(v) for point in geometry['vertices'] for v in point]
                    snapshot['object/' + obj.name + '/topology'] = geometry['topology']
        seam[frame] = {'state': snapshot, 'densities': densities}
    masked, maximum_endpoint, maximum_velocity = [], 0.0, 0.0
    for key, value in seam[1]['state'].items():
        other = seam[endpoint]['state'].get(key)
        owners = property_owners(key)
        transparent = bool(owners) and all(roles[name] == 'STEAM' and
            seam[1]['densities'].get(name) is not None and seam[endpoint]['densities'].get(name) is not None and
            abs(seam[1]['densities'][name]) <= INVISIBLE and abs(seam[endpoint]['densities'][name]) <= INVISIBLE
            for name in owners)
        # Density itself must close and retain a smooth fade even at zero.
        if transparent and 'STEAM_DENSITY' not in key:
            masked.append(key)
            continue
        difference = delta(value, other)
        maximum_endpoint = max(maximum_endpoint, difference)
        scale = max(1.0, magnitude(value), magnitude(other))
        if difference > 2e-6 * scale:
            fail('loop_endpoint_mismatch', property=key, delta=difference)
        if numeric(value) and numeric(other):
            right = combine([seam[1 + k * h]['state'][key] for k in range(4)], [-11, 18, -9, 2], 6 * h)
            left = combine([seam[endpoint - k * h]['state'][key] for k in range(4)], [11, -18, 9, -2], 6 * h)
            if right is not None and left is not None:
                speed_difference = delta(right, left)
                maximum_velocity = max(maximum_velocity, speed_difference)
                if speed_difference > 2e-4 * scale:
                    fail('loop_velocity_mismatch', property=key, delta_per_frame=speed_difference,
                         tolerance_per_frame=2e-4 * scale)
    for role in ('STEAM', 'FLAME', 'CURTAIN', 'FIRE_LIGHT'):
        if movement[role] <= EPS:
            fail('ambient_role_has_no_observed_motion', role=role)
    if active_steam_checks == 0:
        fail('no_active_steam_sample')
    source_sha_at_end = hashlib.sha256(source.read_bytes()).hexdigest() if source.is_file() else None
    if source_sha_at_start != source_sha_at_end:
        fail('source_file_changed_during_audit', before=source_sha_at_start, after=source_sha_at_end)
    limit('No render or visual playback is performed. Material appearance, temporal denoising, perceived softness, visible mesh logos, framing and mobile crops require rendered review.')
    limit('Collision clearance covers only explicitly tagged collision_for obstacles. Constructive flame/burner surfaces marked is_flame_surface are excluded; this is not a general all-object collision certification.')
    limit('The STEAM_DENSITY output must be the actual linked final density gain. Procedural density support is conservatively enclosed by the full steam mesh, not measured voxel by voxel.')
    limit('Velocity continuity uses third-order one-sided finite differences at 0.25 frame and a float32-aware tolerance; it is a numerical boundary audit, not symbolic proof.')
    report = {
        'status': 'failed' if failures else 'passed',
        'blender_version': bpy.app.version_string,
        'blend': str(source),
        'blend_sha256': source_sha_at_start,
        'blend_sha256_after_audit': source_sha_at_end,
        'source_file_stable_during_audit': source_sha_at_start == source_sha_at_end,
        'sampling': {'useful_frames': [1, count], 'exclusive_endpoint': count + 1,
                     'fps': fps, 'duration_seconds': count / fps if fps else None,
                     'subframes': [0, .25, .5, .75], 'full_cycle_samples': count * 4},
        'roles': dict(Counter(roles.values())),
        'static': {'maximum_matrix_delta': max_static_matrix,
                   'maximum_evaluated_vertex_distance': max_static_mesh,
                   'all_evaluated_mesh_checks_including_ambient': geometry_checks,
                   'time_invariant_mesh_cache_hits': cached_geometry,
                   'cache_proof': 'No object/data/shape-key animation, no unrecognized modifier and no modifier object dependency. Evaluated topology and world-space vertices are additionally sampled at eleven distributed integer/quarter-frame checkpoints.'},
        'ambient': {'maximum_observed_change_by_role': dict(movement),
                    'active_full_steam_envelopes_checked': active_steam_checks,
                    'curtain_pinned_vertex_checks': pin_checks,
                    'flame_anchor_checks': anchor_checks,
                    'tagged_collision_pair_checks': collision_checks},
        'loop': {'endpoint_maximum_absolute_delta': maximum_endpoint,
                 'velocity_maximum_absolute_delta_per_frame': maximum_velocity,
                 'method': 'Third-order left/right one-sided boundary derivative, h=0.25 frame.',
                 'invisible_steam_properties_exempted': masked,
                 'invisible_threshold': INVISIBLE,
                 'density_always_checked': True},
        'failure_counts': dict(failures), 'failure_examples': examples,
        'limitations': limitations, 'elapsed_seconds': time.monotonic() - started,
        'read_only_scene': True,
    }
    output = Path(args.out).resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    def json_safe(value):
        if isinstance(value, float) and not math.isfinite(value):
            return str(value)
        if isinstance(value, dict):
            return {key: json_safe(item) for key, item in value.items()}
        if isinstance(value, (list, tuple)):
            return [json_safe(item) for item in value]
        return value
    output.write_text(json.dumps(json_safe(report), ensure_ascii=False, indent=2, allow_nan=False), encoding='utf-8')
    print('KITCHEN_VALIDATION_REPORT', str(output), flush=True)
    print('KITCHEN_VALIDATION_SUMMARY', json.dumps({'status': report['status'], 'failures': dict(failures),
          'active_steam_samples': active_steam_checks, 'seconds': report['elapsed_seconds']}), flush=True)
    if failures:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
