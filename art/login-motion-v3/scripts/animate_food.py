"""Native editable rigid food choreography; no handlers or runtime dependency.

Public: animate_food(food, meal). Experimental CLI applies the choreography
only in memory to an existing .blend, runs trajectories.py, and never saves it.
"""
import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


def _ease(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def _bezier(a, b, c, d, t):
    return a * ((1 - t) ** 3) + b * (3 * (1 - t) ** 2 * t) + c * (3 * (1 - t) * t * t) + d * (t ** 3)


def _position(source, rest, t):
    if t <= 0:
        return source
    if t >= 6:
        return rest
    # Positions are local to meal (world offset -.15,-.28,.965 in kitchen).
    lift = source + Vector((0, 0, .50))
    gate = Vector((-1.55, .38, 1.735))  # world -1.70,.10,2.70
    angle = math.atan2(rest.y, rest.x) + math.pi / 4
    insertion = Vector((.5 * math.cos(angle), .5 * math.sin(angle), 1))
    above = rest + insertion * .36
    if t < 1.2:
        return _bezier(source, source, lift - Vector((0, 0, .2)), lift, t / 1.2)
    if t < 3.3:
        return _bezier(lift, lift + Vector((0, 0, .35)),
                       gate - Vector((.35, -.14, 0)), gate, (t - 1.2) / 2.1)
    if t < 5:
        return _bezier(gate, gate + Vector((.283333333, -.113333333, 0)),
                       above + insertion * .453333333, above, (t - 3.3) / 1.7)
    return _bezier(above, above - insertion * .266666667, rest, rest, t - 5)


def _set_animation(obj, positions, rotations, fps):
    obj.animation_data_clear()
    factor = fps / 30
    for logical, position in positions:
        obj.location = position
        obj.keyframe_insert(data_path='location', frame=1 + (logical - 1) * factor)
    for logical, rotation in rotations:
        obj.rotation_euler = rotation
        obj.keyframe_insert(data_path='rotation_euler', frame=1 + (logical - 1) * factor)
    for fc in obj.animation_data.action.fcurves:
        for p in fc.keyframe_points:
            p.interpolation = 'LINEAR'
            # A discrete hidden replenishment, synchronized with meal reset.
            if abs(p.co.x - (1 + (225 - 1) * factor)) < 1e-4:
                p.interpolation = 'CONSTANT'


def animate_food(food, meal):
    """Choreograph the 32 rigid slices and basil with editable baked keyframes.

    A 30-fps scene uses logical keys directly. On a 60-fps scene the same seconds
    map to odd frame positions; do not retime twice. Geometry is never deformed.
    """
    fps = bpy.context.scene.render.fps / bpy.context.scene.render.fps_base
    evidence = {'fps': fps, 'flight_duration_logical_frames': 6.0, 'gap_logical_frames': .95,
                'first_launch_logical': 77, 'motion': 'lift, front corridor, aligned approach, oblique fan insertion',
                'sampling_logical_frames': .125, 'ingredients': []}
    for i, obj in enumerate(food['ingredients']):
        rest = Vector(obj['rest_location'])
        rot = Vector(obj['rest_rotation'])
        flat = Vector((0, 0, rot.z))
        source = Vector((-3.155 + (i % 4) * .47, 2.23, .28 + (7 - i // 4) * .034))
        start = 77 + i * .95
        positions = [(1, source), (start, source)]
        rotations = [(1, flat), (start, flat)]
        ts = sorted(set([j / 8 for j in range(49)] + [1.2, 3.3, 5.0, 6.0]))
        for t in ts[1:]:
            positions.append((start + t, _position(source, rest, t)))
            rotation = flat.lerp(rot, _ease((t - 1.2) / 2.1))
            rotations.append((start + t, rotation))
        positions += [(225, rest), (226, source), (241, source)]
        rotations += [(225, rot), (226, flat), (241, flat)]
        _set_animation(obj, positions, rotations, fps)
        obj['flight_start_logical'] = start
        obj['flight_end_logical'] = start + 6
        evidence['ingredients'].append({'name': obj.name, 'start': start, 'end': start + 6,
                                        'source_local': list(source), 'rest_local': list(rest)})
    # Basil finishes after the last slice. Different sizes retain their geometry.
    for i, obj in enumerate(food.get('garnish', [])):
        rest = Vector(obj['rest_location'])
        rot = Vector(obj['rest_rotation'])
        source = Vector((-2.0 + i * .16, 2.22, .35 + i * .055))
        start = 113 + i * 1.2
        positions = [(1, source), (start, source)]
        for j in range(1, 49):
            t = j / 8
            positions.append((start + t, _position(source, rest, t)))
        positions += [(225, rest), (226, source), (241, source)]
        _set_animation(obj, positions, [(1, rot), (241, rot)], fps)
    return evidence


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--report', required=True)
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    scene = bpy.context.scene
    ingredients = sorted([o for o in scene.objects if o.get('ingredient')], key=lambda o: o['assembly_index'])
    garnish = sorted([o for o in scene.objects if o.name.startswith('FINISH ')], key=lambda o: o.name)
    meal = scene.objects['CTRL • prato para mesa 08']
    evidence = animate_food({'ingredients': ingredients, 'garnish': garnish}, meal)
    out = Path(args.report)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.with_name(out.stem + '-motion.json').write_text(json.dumps(evidence, indent=2, ensure_ascii=False))
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import trajectories
    sys.argv = [sys.argv[0], '--', '--output', str(out), '--logical-start', '76', '--logical-end', '123']
    trajectories.main()
    print('EXPERIMENT_ONLY_NO_BLEND_SAVED', flush=True)


if __name__ == '__main__':
    main()
