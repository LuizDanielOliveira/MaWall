"""Read-only ingredient trajectory collisions on evaluated Blender geometry.

Blender --background scene.blend --python scripts/trajectories.py -- --output report.json
Logical timing uses the original 30-fps choreography; a 60-fps scene is mapped
by frame 1 + (logical_frame - 1) * fps / 30, preserving seconds.
"""
import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from validate import frame, geometry, geometry_fingerprint, inside

ROOT = Path(__file__).resolve().parents[1]


def bounds(g):
    return [(min(v[i] for v in g['vertices']), max(v[i] for v in g['vertices'])) for i in range(3)]


def broadphase(a, b):
    return all(a[i][0] <= b[i][1] and b[i][0] <= a[i][1] for i in range(3))


def collision(a, b):
    intersections = a['bvh'].overlap(b['bvh'])
    result = {'intersecting_triangle_pairs': len(intersections)}
    if intersections:
        result['collision'] = True
        result['containment'] = None
    else:
        # Once surfaces do not intersect, representative interior points catch
        # one connected closed slice lying wholly inside another volume.
        # Use actual surface vertices: the averaged center of the hollow shell
        # lies in its cavity and would not prove material containment.
        a_inside = inside(a['vertices'][0], b, 2.6e-6)
        b_inside = inside(b['vertices'][0], a, 2.6e-6)
        result['collision'] = a_inside or b_inside
        result['containment'] = {'a_in_b': a_inside, 'b_in_a': b_inside}
    return result


def intervals(values, step=.25):
    if not values:
        return []
    result, start, last = [], values[0], values[0]
    for value in values[1:]:
        if abs(value - last - step) > 1e-5:
            result.append([start, last])
            start = value
        last = value
    result.append([start, last])
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', default=str(ROOT / 'review' / 'trajectory-validation.json'))
    parser.add_argument('--logical-start', type=float, default=76)
    parser.add_argument('--logical-end', type=float, default=118)
    parser.add_argument('--logical-step', type=float, default=None,
                        help='Default samples every quarter native frame at scene FPS')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    assert bpy.app.version[:3] == (4, 5, 14), bpy.app.version_string
    scene = bpy.context.scene
    fps = scene.render.fps / scene.render.fps_base
    if args.logical_step is None:
        args.logical_step = .25 * 30 / fps
    shell = scene.objects['TAMPA • casca com espessura']
    rigs = sorted((o for o in scene.objects if o.get('ingredient')), key=lambda o: o['assembly_index'])
    bodies = []
    for rig in rigs:
        body = next((o for o in rig.children if 'peel and flesh' in o.name), None)
        if body is None:
            raise RuntimeError('No exterior body mesh for ' + rig.name)
        bodies.append(body)
    records, shell_cache = {}, {}
    tests, broadphase_rejections, evaluated_samples = 0, 0, []
    started = time.monotonic()
    logicals = [args.logical_start + i * args.logical_step
                for i in range(round((args.logical_end - args.logical_start) / args.logical_step) + 1)]
    # Closed-lid source poses are also checked: waiting in a tray is no exemption.
    logicals = sorted(set([1.0, 50.0] + logicals))

    def add_record(kind, a, b, logical, actual, result):
        key = kind + '|' + a.name + '|' + b.name
        if key not in records:
            records[key] = {'kind': kind, 'objects': [a.name, b.name], 'logical_frames': [],
                            'actual_frames': [], 'maximum_triangle_intersections': 0,
                            'first_sample': {'logical_frame': logical, 'actual_frame': actual,
                                             'a_world_origin': list(a.matrix_world.translation),
                                             'b_world_origin': list(b.matrix_world.translation),
                                             'result': result}}
        record = records[key]
        record['logical_frames'].append(logical)
        record['actual_frames'].append(actual)
        record['maximum_triangle_intersections'] = max(record['maximum_triangle_intersections'], result['intersecting_triangle_pairs'])

    for sample_index, logical in enumerate(logicals):
        actual = 1 + (logical - 1) * fps / 30
        frame(scene, actual)
        dg = bpy.context.evaluated_depsgraph_get()
        shell_geo = geometry(shell, dg)
        shell_key = geometry_fingerprint(shell_geo)
        if shell_key not in shell_cache:
            shell_cache[shell_key] = shell_geo
        shell_geo = shell_cache[shell_key]
        shell_bounds = bounds(shell_geo)
        body_geos = [geometry(o, dg) for o in bodies]
        body_bounds = [bounds(g) for g in body_geos]
        for i, (body, g, box) in enumerate(zip(bodies, body_geos, body_bounds)):
            if broadphase(box, shell_bounds):
                tests += 1
                hit = collision(g, shell_geo)
                if hit['collision']:
                    add_record('ingredient_vs_shell', body, shell, logical, actual, hit)
            else:
                broadphase_rejections += 1
            for j in range(i + 1, len(bodies)):
                if broadphase(box, body_bounds[j]):
                    tests += 1
                    hit = collision(g, body_geos[j])
                    if hit['collision']:
                        add_record('ingredient_vs_ingredient', body, bodies[j], logical, actual, hit)
                else:
                    broadphase_rejections += 1
        evaluated_samples.append({'logical_frame': logical, 'actual_frame': actual})
        if sample_index % 30 == 0:
            print('TRAJECTORIES_PROGRESS', sample_index, '/', len(logicals), 'colliding_pairs', len(records), flush=True)
    for record in records.values():
        record['logical_intervals'] = intervals(record['logical_frames'], args.logical_step)
        record['sample_count'] = len(record['logical_frames'])
    source = Path(bpy.data.filepath)
    report = {'blender_version': bpy.app.version_string, 'blend': str(source),
              'blend_sha256': hashlib.sha256(source.read_bytes()).hexdigest(),
              'fps': fps, 'duration_seconds': time.monotonic() - started,
              'method': 'Final evaluated exterior slice meshes and solidified/beveled cloche. AABB rejection only as broadphase, then BVH triangle/triangle intersection and three-ray volume containment.',
              'sampling': evaluated_samples, 'ingredient_bodies': [o.name for o in bodies],
              'geometry_pair_tests_after_broadphase': tests, 'broadphase_rejections': broadphase_rejections,
              'shell_colliding_pairs': sum(r['kind'] == 'ingredient_vs_shell' for r in records.values()),
              'ingredient_colliding_pairs': sum(r['kind'] == 'ingredient_vs_ingredient' for r in records.values()),
              'collisions': list(records.values()),
              'limitations': ['Exterior slice bodies checked; seeds, juice, sauce and garnish construction are outside this audit.',
                              'Cloche shell checked with its modifiers; handle and rim are outside this audit.',
                              'No visibility exemptions: tray-contained source ingredients are still tested.',
                              'Finite quarter-logical-frame sampling, not continuous swept-volume proof.']}
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print('TRAJECTORIES_REPORT', output, flush=True)
    print('TRAJECTORIES_SUMMARY', json.dumps({k: report[k] for k in ('shell_colliding_pairs', 'ingredient_colliding_pairs', 'duration_seconds')}, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
