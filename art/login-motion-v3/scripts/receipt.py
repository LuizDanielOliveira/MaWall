"""A real-length receipt following a fixed printer mouth, Blender 4.5.

build_receipt(printer, collection, font, paper_mat, ink_mat) returns a controller,
paper, printing and every created object.  Animation lives on ordinary property
keyframes; absolute shape keys follow that property through simple drivers.
There are no handlers and no changes to the scene or application settings.

The default exit is ejection into a genuine receiving cavity.  The optional
exit_mode='retract' returns the page through the same path without requiring a
bin.  A decorative box above a solid counter is NOT a valid ejection cavity:
at feed=2 the page extends from local z=-.142 to -.792, and must be enclosed.
"""

import math

import bmesh
import bpy


WIDTH = .674
LENGTH = .650
THICKNESS = .004
RADIUS = .300
MOUTH_Y = -.322
MOUTH_Z = .337
FEED_STEP = .025
SHAPE_TIME_PER_FEED = 10.0 / FEED_STEP


def _path(t):
    """Position and outward unit normal on the exact material centerline."""
    if t < 0:
        return MOUTH_Y - t, MOUTH_Z, 0.0, 1.0
    theta = min(t / RADIUS, math.pi / 2)
    s, c = math.sin(theta), math.cos(theta)
    y = MOUTH_Y - RADIUS * s
    z = MOUTH_Z - RADIUS * (1 - c) - max(0.0, t - RADIUS * math.pi / 2)
    return y, z, -s, c


def _position(x, material_v, offset, feed):
    y, z, ny, nz = _path(LENGTH * (material_v - 1 + feed))
    return x, y + ny * offset, z + nz * offset


def _mesh(name, uv_offsets, faces, material, root, collection):
    verts = [_position(x, v, offset, 0) for x, v, offset in uv_offsets]
    data = bpy.data.meshes.new(name + ' · mesh')
    data.from_pydata(verts, [], faces)
    data.materials.append(material)
    data.update()
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    obj.parent = root
    obj['surface_offset'] = max((co[2] for co in uv_offsets), default=0)
    return obj


def _shape_feed(obj, material_coordinates, controller):
    """81 absolute samples: material displacement .01625 between shapes.

    The shape-key frames in Blender are read-only and are assigned in increments
    of 10.  The expression below translates the physical feed into those times.
    Linear interpolation limits centerline chord error to about .00011 units.
    """
    key = obj.shape_key_add(name='Feed 0.000 · inside printer', from_mix=False)
    key.interpolation = 'KEY_LINEAR'
    obj.data.shape_keys.use_relative = False
    for i in range(1, round(2 / FEED_STEP) + 1):
        feed = i * FEED_STEP
        key = obj.shape_key_add(name=f'Feed {feed:.3f}', from_mix=False)
        key.interpolation = 'KEY_LINEAR'
        for point, (x, v, offset) in zip(key.data, material_coordinates):
            point.co = _position(x, v, offset, feed)
    keys = obj.data.shape_keys
    keys.name = obj.name + ' · absolute feed samples'
    keys.eval_time = 0
    curve = keys.driver_add('eval_time')
    driver = curve.driver
    driver.type = 'SCRIPTED'
    driver.expression = f'min(max(feed,0.0),2.0)*{SHAPE_TIME_PER_FEED:.1f}'
    variable = driver.variables.new()
    variable.name = 'feed'
    variable.type = 'SINGLE_PROP'
    variable.targets[0].id = controller
    variable.targets[0].data_path = '["feed"]'
    obj['material_mapping'] = 't = .65 * (v - 1 + controller.feed)'
    obj['feed_shape_step'] = FEED_STEP


def _font_geometry(name, body, size, font, collection):
    """Keep an editable FONT datablock, tessellate visible ink for conformance."""
    curve = bpy.data.curves.new(name + ' · editable lettering source', 'FONT')
    curve.body = body
    curve.font = font
    curve.size = size
    curve.align_x = 'CENTER'
    curve.align_y = 'BOTTOM_BASELINE'
    curve.resolution_u = 6
    curve.extrude = 0
    curve.bevel_depth = 0
    curve.fill_mode = 'BOTH'
    curve.use_fake_user = True
    source = bpy.data.objects.new(name + ' · temporary font evaluation', curve)
    collection.objects.link(source)
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = source.evaluated_get(depsgraph)
    mesh = bpy.data.meshes.new_from_object(evaluated, depsgraph=depsgraph)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    # Ink triangles must follow the paper, not bridge the bend as flat glyphs.
    for _ in range(4):
        edges = [edge for edge in bm.edges if edge.calc_length() > .010]
        if not edges:
            break
        bmesh.ops.subdivide_edges(bm, edges=edges, cuts=1, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    bm.verts.ensure_lookup_table()
    bm.verts.index_update()
    vertices = [(v.co.x, v.co.y) for v in bm.verts]
    faces = [tuple(v.index for v in face.verts) for face in bm.faces]
    bm.free()
    bpy.data.objects.remove(source, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    return vertices, faces, curve


def _feed_keys(controller, exit_mode):
    start = [(1, 0), (26, 0), (29, .055), (46, .925), (50, 1), (200, 1)]
    if exit_mode == 'eject':
        sequence = start + [(205, 1.03), (222, 1.88), (226, 2),
                            (234, 2), (235, 0), (241, 0)]
    else:
        sequence = start + [(205, .97), (222, .12), (226, 0), (241, 0)]
    for frame, feed in sequence:
        controller['feed'] = float(feed)
        controller.keyframe_insert(data_path='["feed"]', frame=frame, group='Receipt / real material feed')
    action = controller.animation_data.action
    action.name = 'COMANDA · actual feed distance · 30fps'
    for fcurve in action.fcurves:
        for key in fcurve.keyframe_points:
            key.interpolation = 'BEZIER'
            key.handle_left_type = key.handle_right_type = 'AUTO_CLAMPED'
            if exit_mode == 'eject' and key.co.x == 234:
                key.interpolation = 'CONSTANT'
    controller['feed'] = 0.0


def _concealed_reset(objects):
    # Root visibility is not inherited by mesh children, so animate the meshes.
    for obj in objects:
        for frame, hidden in ((1, False), (225, False), (226, True),
                              (235, True), (236, False), (241, False)):
            obj.hide_render = hidden
            obj.hide_viewport = hidden
            obj.keyframe_insert(data_path='hide_render', frame=frame, group='Concealed receipt reset')
            obj.keyframe_insert(data_path='hide_viewport', frame=frame, group='Concealed receipt reset')
        for fcurve in obj.animation_data.action.fcurves:
            for key in fcurve.keyframe_points:
                key.interpolation = 'CONSTANT'
        obj.hide_render = False
        obj.hide_viewport = False


def build_receipt(parent, collection, font, paper_mat, ink_mat, *, exit_mode='eject'):
    """Create the receipt rig in printer-local coordinates; no global changes.

    ``exit_mode='eject'``: feed 0→1 on 26–50, hold to 200, 1→2 by 226,
    hidden at 226, replenish inside printer at 235.  Requires a real lower bin.
    ``exit_mode='retract'``: same printing, then feed 1→0 on 200–226; no hide.

    The caller may rescale every returned object's action from 30 to 60 fps.
    Only controller and visibility actions have timeline keys; shape-key times
    represent material distance and MUST NOT be rescaled.
    """
    if exit_mode not in ('eject', 'retract'):
        raise ValueError("exit_mode must be 'eject' or 'retract'")
    root = bpy.data.objects.new('CTRL · comanda / alimentação real', None)
    collection.objects.link(root)
    root.parent = parent
    root.empty_display_type = 'PLAIN_AXES'
    root.empty_display_size = .075
    root['feed'] = 0.0
    root.id_properties_ui('feed').update(min=0, max=2, soft_min=0, soft_max=2,
                                        description='Paper lengths transported along the fixed mouth path. 0 inside, 1 extended, 2 ejected.')
    root['paper_length'] = LENGTH
    root['paper_width'] = WIDTH
    root['paper_thickness'] = THICKNESS
    root['path_radius'] = RADIUS
    root['exit_mode'] = exit_mode
    root['logical_fps'] = 30
    root['mouth_local'] = [0.0, MOUTH_Y, MOUTH_Z]
    root['instructions'] = 'Edit custom-property feed keys. Shape-key eval_time is material distance, not scene time. No handlers.'
    root['ejection_requires_cavity'] = 'At feed=2: x±.337, y≈−.622, z=−.142..−.792 relative to printer. Do not enclose with a solid-filled counter.'
    all_objects = [root]

    coordinates, faces = [], []
    rows, columns = 130, 4
    for row in range(rows + 1):
        for col in range(columns + 1):
            coordinates.append((WIDTH * (col / columns - .5), row / rows, 0))
    for row in range(rows):
        for col in range(columns):
            a = row * (columns + 1) + col
            faces.append((a, a + columns + 1, a + columns + 2, a + 1))
    paper = _mesh('COMANDA · continuous paper through slot', coordinates, faces,
                  paper_mat, root, collection)
    for polygon in paper.data.polygons:
        polygon.use_smooth = True
    _shape_feed(paper, coordinates, root)
    solidify = paper.modifiers.new('Real paper thickness · 0.004', 'SOLIDIFY')
    solidify.thickness = THICKNESS
    solidify.offset = 0
    solidify.use_even_offset = True
    paper['physical_length'] = LENGTH
    paper['physical_width'] = WIDTH
    paper['note'] = 'Centerline arc length .65; no scaling or root translation is used for feed.'
    all_objects.append(paper)

    labels = []
    text_specs = [('COZINHA', .033, .125),
                  ('MESA 08', .109, .335),
                  ('RATATOUILLE', .052, .490),
                  ('01  /  SALÃO', .030, .605),
                  ('PEDIDO 008', .025, .935)]
    for body, size, baseline_v in text_specs:
        name = 'COMANDA · ink / ' + body
        xy, text_faces, source = _font_geometry(name, body, size, font, collection)
        # Font-up moves towards the mouth, so print reads down the hanging page.
        uv_offsets = [(x, baseline_v - y / LENGTH, THICKNESS / 2 + .0006) for x, y in xy]
        ink = _mesh(name, uv_offsets, text_faces, ink_mat, root, collection)
        ink['printed_body'] = body
        ink['editable_text_source'] = source.name
        ink['source_font'] = font.name
        _shape_feed(ink, uv_offsets, root)
        labels.append(ink)
        all_objects.append(ink)

    # Bars and rules are meshes on the exact same material coordinates as ink.
    coords, faces = [], []
    pattern = [1, 1, 3, 1, 2, 1, 1, 3, 2, 1, 2, 2, 1, 3, 1, 1, 2, 3, 1]
    unit = .0078
    total = sum(pattern) * unit + (len(pattern) - 1) * .007
    xx = -total / 2
    for index, width_units in enumerate(pattern):
        bar_width = width_units * unit
        v0, v1 = (.700, .835 if index in (0, 1, 17, 18) else .820)
        for j in range(9):
            v = v0 + (v1 - v0) * j / 8
            coords.extend(((xx, v, THICKNESS / 2 + .0006),
                           (xx + bar_width, v, THICKNESS / 2 + .0006)))
        start = len(coords) - 18
        for j in range(8):
            a = start + 2 * j
            faces.append((a, a + 2, a + 3, a + 1))
        xx += bar_width + .007
    for v in (.166, .645):
        start = len(coords)
        coords.extend(((-.268, v, .0026), (-.268, v + .0025, .0026),
                       (.268, v + .0025, .0026), (.268, v, .0026)))
        faces.append((start, start + 1, start + 2, start + 3))
    bars = _mesh('COMANDA · barcode and print rules', coords, faces,
                 ink_mat, root, collection)
    _shape_feed(bars, coords, root)
    labels.append(bars)
    all_objects.append(bars)

    _feed_keys(root, exit_mode)
    if exit_mode == 'eject':
        _concealed_reset([paper] + labels)
    return {
        'root': root,
        'controller': root,
        'paper': paper,
        'labels': labels,
        'all': all_objects,
        'feed_property': '["feed"]',
        'logical_fps': 30,
        'mouth_local': (0, MOUTH_Y, MOUTH_Z),
        'required_ejection_cavity_local': {
            'x': (-WIDTH / 2 - .01, WIDTH / 2 + .01),
            'y': (MOUTH_Y - RADIUS - .012, MOUTH_Y - RADIUS + .012),
            'z': (-.81, -.105),
        },
    }
