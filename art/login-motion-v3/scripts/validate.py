"""Read-only evaluated-geometry audit for MaWall Blender 4.5.14.

Blender --background scene.blend --python scripts/validate.py -- --output report.json
Samples the scene's full frame range and all three quarter-frame subframes at
its native FPS. No renders or scene saves. Tests the conservative complete steam
envelope, not emitter points. The loop endpoint is always frame_end + 1.
"""
import argparse
import hashlib
import json
import math
import re
import sys
import time
from array import array
from pathlib import Path

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[1]


def frame(scene, value):
    whole = math.floor(value)
    scene.frame_set(whole, subframe=value - whole)
    bpy.context.view_layer.update()


def geometry(obj, depsgraph):
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    mesh.calc_loop_triangles()
    verts = [evaluated.matrix_world @ v.co for v in mesh.vertices]
    tris = [tuple(t.vertices) for t in mesh.loop_triangles
            if t.area > 1e-13]
    evaluated.to_mesh_clear()
    return {"vertices": verts, "triangles": tris,
            "bvh": BVHTree.FromPolygons(verts, tris, all_triangles=True, epsilon=0)}


def geometry_fingerprint(geometry):
    coordinates = array('f', (v for co in geometry['vertices'] for v in co))
    topology = array('i', (v for tri in geometry['triangles'] for v in tri))
    digest = hashlib.sha256(coordinates.tobytes())
    digest.update(topology.tobytes())
    return digest.hexdigest()


def point_triangle(p, a, b, c):
    # Closest point, Ericson's region tests; exact for nondegenerate triangles.
    ab, ac, ap = b - a, c - a, p - a
    d1, d2 = ab.dot(ap), ac.dot(ap)
    if d1 <= 0 and d2 <= 0:
        return a
    bp = p - b
    d3, d4 = ab.dot(bp), ac.dot(bp)
    if d3 >= 0 and d4 <= d3:
        return b
    vc = d1 * d4 - d3 * d2
    if vc <= 0 and d1 >= 0 and d3 <= 0:
        return a + ab * (d1 / (d1 - d3))
    cp = p - c
    d5, d6 = ab.dot(cp), ac.dot(cp)
    if d6 >= 0 and d5 <= d6:
        return c
    vb = d5 * d2 - d1 * d6
    if vb <= 0 and d2 >= 0 and d6 <= 0:
        return a + ac * (d2 / (d2 - d6))
    va = d3 * d6 - d5 * d4
    if va <= 0 and d4 - d3 >= 0 and d5 - d6 >= 0:
        return b + (c - b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6)))
    denom = 1 / (va + vb + vc)
    return a + ab * (vb * denom) + ac * (vc * denom)


def segment_distance(p1, q1, p2, q2):
    d1, d2, r = q1 - p1, q2 - p2, p1 - p2
    a, e = d1.length_squared, d2.length_squared
    f = d2.dot(r)
    if a < 1e-18 and e < 1e-18:
        return r.length
    if a < 1e-18:
        s, t = 0, max(0, min(1, f / e))
    else:
        c = d1.dot(r)
        if e < 1e-18:
            t, s = 0, max(0, min(1, -c / a))
        else:
            b = d1.dot(d2)
            denom = a * e - b * b
            s = max(0, min(1, (b * f - c * e) / denom)) if denom > 1e-18 else 0
            t = (b * s + f) / e
            if t < 0:
                t, s = 0, max(0, min(1, -c / a))
            elif t > 1:
                t, s = 1, max(0, min(1, (b - c) / a))
    return ((p1 + d1 * s) - (p2 + d2 * t)).length


def triangle_distance(a, b):
    distances = [(p - point_triangle(p, *b)).length for p in a]
    distances += [(p - point_triangle(p, *a)).length for p in b]
    distances += [segment_distance(a[i], a[(i + 1) % 3], b[j], b[(j + 1) % 3])
                  for i in range(3) for j in range(3)]
    return min(distances)


def exact_surface_distance(a, b):
    """Triangle distance including edge/edge pairs; BVH only prunes candidates.

    For triangle A, every B capable of beating best must come within
    best + A's centroid radius of A's centroid (triangle inequality).
    """
    if a["bvh"].overlap(b["bvh"]):
        return 0.0
    best = min(b["bvh"].find_nearest(v)[3] for v in a["vertices"])
    for indices in a["triangles"]:
        tri_a = [a["vertices"][i] for i in indices]
        center = sum(tri_a, Vector()) / 3
        radius = max((v - center).length for v in tri_a)
        candidates = b["bvh"].find_nearest_range(center, best + radius + 1e-7)
        for _, _, index, _ in candidates:
            tri_b = [b["vertices"][i] for i in b["triangles"][index]]
            best = min(best, triangle_distance(tri_a, tri_b))
    return float(best)


def inside(point, geometry, epsilon):
    """Majority parity from 3 non-axis rays catches full volume containment."""
    votes = []
    for direction in (Vector((.931, .277, .236)), Vector((.143, .957, .252)), Vector((.219, .313, .924))):
        direction.normalize()
        origin, count = point.copy(), 0
        for _ in range(128):
            hit, _, _, _ = geometry["bvh"].ray_cast(origin, direction)
            if hit is None:
                break
            count += 1
            origin = hit + direction * epsilon
        votes.append(bool(count % 2))
    return sum(votes) >= 2


def pair_check(envelope, shell, scale):
    epsilon = scale * 1e-6
    overlaps = envelope["bvh"].overlap(shell["bvh"])
    # Without surface crossing, a connected closed volume either lies wholly
    # inside or wholly outside. Test real vertices + a center in both directions.
    ev = envelope["vertices"]
    center = sum(ev, Vector()) / len(ev)
    envelope_probes = [center] + ev[::max(1, len(ev) // 24)]
    shell_probes = shell["vertices"][::max(1, len(shell["vertices"]) // 96)]
    e_inside = [i for i, p in enumerate(envelope_probes) if inside(p, shell, epsilon)]
    s_inside = [i for i, p in enumerate(shell_probes) if inside(p, envelope, epsilon)]
    signed = []
    for p in envelope_probes:
        nearest, normal, _, distance = shell["bvh"].find_nearest(p)
        signed.append(float(distance if (p - nearest).dot(normal) >= 0 else -distance))
    distance = exact_surface_distance(envelope, shell)
    return {"triangle_intersection_count": len(overlaps),
            "envelope_samples_inside_shell_material": e_inside,
            "shell_samples_inside_envelope": s_inside,
            "nearest_normal_signed_distance_range": [min(signed), max(signed)],
            "minimum_surface_distance_scene_units": distance,
            "margin_relative_to_cloche_diameter": distance / scale,
            "collision": bool(overlaps or e_inside or s_inside)}


def plain(value):
    if isinstance(value, (int, float, bool, str)):
        return value
    try:
        return [float(v) for v in value]
    except (TypeError, ValueError):
        return str(value)


def snapshot(scene):
    state = {}
    dg = bpy.context.evaluated_depsgraph_get()
    for obj in scene.objects:
        e = obj.evaluated_get(dg)
        key = "object/" + obj.name
        state[key + "/matrix"] = [float(v) for row in e.matrix_world for v in row]
        state[key + "/hide_render"] = bool(e.hide_render)
        if obj.type == 'LIGHT':
            for prop in ('energy', 'color', 'size', 'shadow_soft_size'):
                if hasattr(e.data, prop):
                    state[key + "/light/" + prop] = plain(getattr(e.data, prop))
        if obj.type == 'CAMERA':
            for prop in ('lens', 'ortho_scale', 'shift_x', 'shift_y', 'clip_start', 'clip_end'):
                state[key + "/camera/" + prop] = plain(getattr(e.data, prop))
    for prefix, datablocks in (("material/", bpy.data.materials), ("world/", bpy.data.worlds)):
        for data in datablocks:
            if not data.use_nodes:
                continue
            for node in data.node_tree.nodes:
                for index, socket in enumerate(node.inputs):
                    if hasattr(socket, 'default_value'):
                        state[f"{prefix}{data.name}/{node.name}/{index}/{socket.name}"] = plain(socket.default_value)
    state['active_camera'] = scene.camera.name
    return state


def numeric_delta(a, b):
    if isinstance(a, (bool, str)) or isinstance(b, (bool, str)):
        return 0 if a == b else None
    if isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            return None
        return max((abs(x - y) for x, y in zip(a, b)), default=0)
    if isinstance(a, (float, int)) and isinstance(b, (float, int)):
        return abs(a - b)
    return 0 if a == b else None


def velocity(a, b, dt):
    if isinstance(a, (bool, str)) or isinstance(b, (bool, str)):
        return None
    if isinstance(a, list) and isinstance(b, list):
        return [(y - x) / dt for x, y in zip(a, b)]
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return (b - a) / dt
    return None


def seam_check(scene):
    start, end = scene.frame_start, scene.frame_end
    endpoint = end + 1
    values = {}
    for f in (start, start + .25, end, end + .75, endpoint):
        frame(scene, f)
        values[f] = snapshot(scene)
    differences, speed_differences, changes_last_useful = [], [], []
    for key in values[start]:
        d = numeric_delta(values[start][key], values[endpoint][key])
        if d is None or d > 1e-6:
            differences.append({"property": key, "maximum_absolute_delta": d})
        left = velocity(values[end + .75][key], values[endpoint][key], .25)
        right = velocity(values[start][key], values[start + .25][key], .25)
        if left is not None and right is not None:
            dv = numeric_delta(left, right)
            if dv is None or dv > 1e-5:
                speed_differences.append({"property": key, "velocity_delta_per_frame": dv})
        d = numeric_delta(values[end][key], values[start][key])
        if d is None or d > 1e-5:
            changes_last_useful.append({"property": key, "maximum_absolute_delta": d})
    return {"properties_compared": len(values[start]), "endpoint_frames": [start, endpoint],
            "endpoint_mismatches": differences, "velocity_mismatches": speed_differences,
            "last_useful_to_first_changes": changes_last_useful,
            "velocity_method": "one-sided finite difference over 0.25 frame; world matrices + shader sockets + camera/lights"}


def density_gain(material):
    volume = next(n for n in material.node_tree.nodes if n.bl_idname == 'ShaderNodeVolumePrincipled')
    gain = volume.inputs['Density'].links[0].from_node
    return float(gain.inputs[1].default_value)


def density_driver_evidence(material):
    animation = material.node_tree.animation_data
    expressions = [f.driver.expression for f in animation.drivers] if animation else []
    thresholds = [float(match.group(1)) for expression in expressions
                  for match in re.finditer(r'\bopen\s*<\s*(-?[\d.]+)', expression)]
    return {'expressions': expressions, 'opening_threshold': thresholds[0] if thresholds else None}


def targeted_pairs(scene):
    """Additional geometric triage; constructive joins are kept separate."""
    probes = []
    pairs = [
        ('Plate · glazed ceramic body', 'SALAO • fundo fechado', [190, 200, 210, 224, 225]),
        ('COMANDA • papel curvo', 'IMPRESSORA • face superior', [1, 26, 30, 36, 42, 48, 50, 61, 201, 210, 219, 226]),
        ('COMANDA • papel curvo', 'IMPRESSORA • cobertura traseira', [1, 26, 30, 36, 42, 48, 50, 61, 201, 210, 219, 226]),
    ]
    # Match the editable ceramic surface by prefix if the food module names it differently.
    plate = next((o.name for o in scene.objects if o.name.startswith('Plate') and 'ceramic' in o.name.lower()), None)
    if plate:
        pairs[0] = (plate, pairs[0][1], pairs[0][2])
    for aname, bname, frames in pairs:
        a, b = scene.objects.get(aname), scene.objects.get(bname)
        if a is None or b is None:
            probes.append({"objects": [aname, bname], "status": "object_not_found"})
            continue
        for f in frames:
            frame(scene, f)
            dg = bpy.context.evaluated_depsgraph_get()
            ga, gb = geometry(a, dg), geometry(b, dg)
            count = len(ga['bvh'].overlap(gb['bvh']))
            if count:
                probes.append({"objects": [aname, bname], "frame": f, "intersecting_triangle_pairs": count})
    return probes


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', default=str(ROOT / 'review' / 'validation.json'))
    parser.add_argument('--triage', action='store_true', help='Also run sampled plate/printer triage')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    assert bpy.app.version[:3] == (4, 5, 14), bpy.app.version_string
    started = time.monotonic()
    scene = bpy.context.scene
    shell = scene.objects['TAMPA • casca com espessura']
    lid = scene.objects['CTRL • tampa articulada']
    steam = [o for o in scene.objects if o.get('steam_envelope')]
    if not steam:
        raise RuntimeError('No bounded steam envelopes were found')
    material = steam[0].data.materials[0]
    driver_evidence = density_driver_evidence(material)
    samples, states, collisions, invalid_gates = [], {}, [], []
    diameter = 2.6
    minimum = None
    total_samples = (scene.frame_end - scene.frame_start + 1) * 4
    fps = scene.render.fps / scene.render.fps_base
    for k in range(total_samples):
        f = scene.frame_start + k / 4
        frame(scene, f)
        gain = density_gain(material)
        angle = lid.rotation_euler.x
        sample = {'frame': f, 'gain': gain, 'lid_angle': angle}
        if gain > 1e-8:
            threshold = driver_evidence['opening_threshold']
            if threshold is not None and angle >= threshold:
                invalid_gates.append(sample.copy())
            # Evaluate final geometry at *every* active quarter-frame, including
            # modifiers. Only expensive pair distances reuse identical meshes.
            dg = bpy.context.evaluated_depsgraph_get()
            shell_geo = geometry(shell, dg)
            steam_geo = {o.name: geometry(o, dg) for o in steam}
            state_key = (geometry_fingerprint(shell_geo),
                         *(geometry_fingerprint(steam_geo[o.name]) for o in steam))
            if state_key not in states:
                checks = {o.name: pair_check(steam_geo[o.name], shell_geo, diameter) for o in steam}
                states[state_key] = {'first_sample_frame': f, 'envelopes': checks}
            evaluated = states[state_key]
            sample['geometry_state'] = list(states).index(state_key)
            for name, result in evaluated['envelopes'].items():
                if result['collision']:
                    collisions.append({'frame': f, 'envelope': name, 'geometry_state': sample['geometry_state']})
                distance = result['minimum_surface_distance_scene_units']
                if minimum is None or distance < minimum['distance_scene_units']:
                    minimum = {'frame': f, 'envelope': name, 'distance_scene_units': distance,
                               'distance_meters': distance * scene.unit_settings.scale_length,
                               'fraction_of_cloche_diameter': distance / diameter}
        samples.append(sample)
        if k % max(1, total_samples // 6) == 0:
            print('VALIDATE_PROGRESS', k, '/', total_samples, flush=True)
    seam = seam_check(scene)
    physical = targeted_pairs(scene) if args.triage else []
    source = Path(bpy.data.filepath)
    report = {
        'blender_version': bpy.app.version_string,
        'blend': str(source),
        'blend_sha256': hashlib.sha256(source.read_bytes()).hexdigest() if source.is_file() else None,
        'duration_seconds': time.monotonic() - started,
        'sampling': {'frames': [scene.frame_start, scene.frame_end], 'fps': fps,
                     'duration_seconds': (scene.frame_end - scene.frame_start + 1) / fps,
                     'quarter_subframes': [.25, .5, .75], 'total': len(samples)},
        'steam_validation': {
            'method': 'Evaluated full envelope meshes versus evaluated solidified/beveled cloche; BVH triangle intersections; three-ray parity containment; nearest signed distances; triangle distance including all edge-edge candidates.',
            'support': 'Conservative complete closed ellipsoidal mesh. Actual procedural density support is a subset; invisible envelopes at zero gain are not steam.',
            'cloche_diameter_scene_units': diameter,
            'density_driver': driver_evidence,
            'collision_samples': collisions, 'density_gate_violations': invalid_gates,
            'minimum_clearance': minimum, 'unique_active_geometry_states': list(states.values()),
            'samples': samples,
        },
        'loop_continuity': seam,
        'targeted_physical_intersections': physical,
        'targeted_physical_triage_enabled': args.triage,
        'limitations': ['No render or five-loop visual playback in this script.',
                        'Additional plate/printer checks are sampled triage, not a full all-object collision proof.',
                        'Signed nearest normals supplement parity; parity is the containment decision.',
                        'Scene has motion blur disabled; quarter-frame sampling is still included.'],
    }
    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2, ensure_ascii=False))
    print('VALIDATION_REPORT', out, flush=True)
    print('VALIDATION_SUMMARY', json.dumps({'steam_collision_samples': len(collisions),
          'steam_gate_violations': len(invalid_gates), 'minimum_clearance': minimum,
          'seam_endpoints': len(seam['endpoint_mismatches']),
          'seam_velocities': len(seam['velocity_mismatches']),
          'physical_triage_intersections': len(physical)}, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
