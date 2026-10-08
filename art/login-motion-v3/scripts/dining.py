"""Mesa bistrô 08 e cloche de serviço; geometria editável no Blender 4.5.

build_dining(collection) constrói a estação sem mudar cena, câmera ou render.
As chaves estão na direção original de 30 fps; o builder pode retimá-las para
60 fps junto das demais ações. Tudo é filho de root, cuja transformação é
identidade. A dobradiça lid fica em (2.59, .96, 1.005), em coordenadas globais.
"""

import math
from pathlib import Path

import bpy
from mathutils import Vector


def _linear(value):
    return value / 12.92 if value <= .04045 else ((value + .055) / 1.055) ** 2.4


def _rgba(value):
    return tuple(_linear(int(value[i:i + 2], 16) / 255) for i in (0, 2, 4)) + (1,)


def _material(name, color, roughness=.4, metallic=0, coat=0):
    material = bpy.data.materials.new('MESA 08 • ' + name)
    material.use_nodes = True
    material.diffuse_color = _rgba(color)
    shader = material.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = _rgba(color)
    shader.inputs['Roughness'].default_value = roughness
    shader.inputs['Metallic'].default_value = metallic
    shader.inputs['Coat Weight'].default_value = coat
    shader.inputs['Coat Roughness'].default_value = .3
    return material


def _wood():
    material = _material('freijó acetinado', 'b78653', .47, coat=.15)
    nodes, links = material.node_tree.nodes, material.node_tree.links
    shader = nodes.get('Principled BSDF')
    coordinates = nodes.new('ShaderNodeTexCoord')
    mapping = nodes.new('ShaderNodeVectorMath')
    mapping.operation = 'MULTIPLY'
    mapping.inputs[1].default_value = (3, 54, 5)
    noise = nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 2
    noise.inputs['Detail'].default_value = 2
    ramp = nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = .2
    ramp.color_ramp.elements[0].color = _rgba('a97c4e')
    ramp.color_ramp.elements[1].position = .8
    ramp.color_ramp.elements[1].color = _rgba('c69a67')
    bump = nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = .075
    bump.inputs['Distance'].default_value = .004
    links.new(coordinates.outputs['Generated'], mapping.inputs[0])
    links.new(mapping.outputs['Vector'], noise.inputs['Vector'])
    links.new(noise.outputs['Fac'], ramp.inputs[0])
    links.new(ramp.outputs['Color'], shader.inputs['Base Color'])
    links.new(noise.outputs['Fac'], bump.inputs['Height'])
    links.new(bump.outputs['Normal'], shader.inputs['Normal'])
    return material


def _linen(name, color):
    material = _material(name, color, .88)
    nodes, links = material.node_tree.nodes, material.node_tree.links
    noise = nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 145
    noise.inputs['Detail'].default_value = 1
    bump = nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = .09
    bump.inputs['Distance'].default_value = .003
    links.new(noise.outputs['Fac'], bump.inputs['Height'])
    links.new(bump.outputs['Normal'], nodes.get('Principled BSDF').inputs['Normal'])
    return material


def build_dining(collection):
    objects = []

    def empty(name, location=(0, 0, 0), parent=None):
        ob = bpy.data.objects.new(name, None)
        collection.objects.link(ob)
        ob.parent = parent
        ob.location = location
        ob.empty_display_type = 'PLAIN_AXES'
        ob.empty_display_size = .12
        objects.append(ob)
        return ob

    root = empty('MESA 08 • conjunto bistrô')
    root['papel'] = 'Mesa de destino reconhecível: prato servido, cloche fecha para conservar o calor.'
    root['apoio_prato_z'] = .965
    root['destino_prato'] = (2.59, -.28, .965)

    def mesh(name, vertices, faces, material, parent=root, smooth=False):
        data = bpy.data.meshes.new(name + ' • malha')
        data.from_pydata(vertices, [], faces)
        data.update()
        data.materials.append(material)
        ob = bpy.data.objects.new(name, data)
        collection.objects.link(ob)
        ob.parent = parent
        for polygon in data.polygons:
            polygon.use_smooth = smooth
        objects.append(ob)
        return ob

    def bevel(ob, amount, segments=3):
        modifier = ob.modifiers.new('Bordas de marcenaria', 'BEVEL')
        modifier.width = amount
        modifier.segments = segments
        ob.modifiers.new('Normais de acabamento', 'WEIGHTED_NORMAL')
        return ob

    def box(name, location, size, material, radius=.01, parent=root):
        sx, sy, sz = (dimension / 2 for dimension in size)
        vertices = [(x, y, z) for x in (-sx, sx) for y in (-sy, sy) for z in (-sz, sz)]
        faces = [(0, 4, 6, 2), (1, 3, 7, 5), (0, 1, 5, 4),
                 (2, 6, 7, 3), (0, 2, 3, 1), (4, 5, 7, 6)]
        ob = mesh(name, vertices, faces, material, parent)
        ob.location = location
        return bevel(ob, radius) if radius else ob

    def cylinder(name, location, radius, depth, material, parent=root, edge=.01, segments=96):
        vertices = [(radius * math.cos(math.tau * i / segments),
                     radius * math.sin(math.tau * i / segments), z)
                    for z in (-depth / 2, depth / 2) for i in range(segments)]
        faces = [tuple(reversed(range(segments))), tuple(range(segments, 2 * segments))]
        faces += [(i, (i + 1) % segments, (i + 1) % segments + segments, i + segments)
                  for i in range(segments)]
        ob = mesh(name, vertices, faces, material, parent)
        for polygon in list(ob.data.polygons)[2:]:
            polygon.use_smooth = True
        ob.location = location
        return bevel(ob, edge) if edge else ob

    def tube(name, points, radius, material, parent=root, cyclic=False):
        data = bpy.data.curves.new(name + ' • curva', 'CURVE')
        data.dimensions = '3D'
        data.resolution_u = 16
        data.bevel_depth = radius
        data.bevel_resolution = 4
        data.use_fill_caps = True
        spline = data.splines.new('BEZIER')
        spline.bezier_points.add(len(points) - 1)
        spline.use_cyclic_u = cyclic
        for control, coordinate in zip(spline.bezier_points, points):
            control.co = coordinate
            control.handle_left_type = control.handle_right_type = 'AUTO'
        ob = bpy.data.objects.new(name, data)
        collection.objects.link(ob)
        ob.parent = parent
        data.materials.append(material)
        objects.append(ob)
        return ob

    def rod(name, start, end, radius, material):
        a, b = Vector(start), Vector(end)
        ob = cylinder(name, (a + b) / 2, radius, (b - a).length, material, edge=.008, segments=48)
        ob.rotation_euler = (b - a).to_track_quat('Z', 'Y').to_euler()
        return ob

    wood = _wood()
    cream = _material('porcelana creme de serviço', 'f5efe4', .25, coat=.25)
    brass = _material('latão escovado', 'b5a075', .28, metallic=.78)
    silver = _material('talheres de aço polido', 'c8c5b8', .22, metallic=.9)
    green = _material('laca verde manjericão', '254b3c', .36)
    linen = _linen('guardanapo de linho', 'dfcfb2')
    upholstery = _linen('estofado verde oliva', '56705c')

    # Surface z=.965; the requested source plate bottom is z=.977.
    tabletop = cylinder('MESA 08 • tampo circular de freijó', (2.59, -.28, .945), 1.52, .04, wood, edge=.007, segments=128)
    tabletop['superficie_z'] = .965
    tabletop['raio'] = 1.52
    cylinder('MESA 08 • saia inferior do tampo', (2.59, -.28, .899), 1.40, .052, wood, edge=.012)
    cylinder('MESA 08 • pé central em madeira', (2.59, -.28, .6375), .16, .525, wood, edge=.025)
    cylinder('MESA 08 • sapata apoiada na base', (2.59, -.28, .375), .56, .05, green, edge=.018)
    cylinder('MESA 08 • colar do pedestal', (2.59, -.28, .42), .175, .04, brass, edge=.005)

    # Same physical hemisphere/hinge as the kitchen, with a distinct cream finish.
    lid = empty('MESA 08 • CTRL cloche articulada', (2.59, .96, 1.005), root)
    lid['papel'] = 'Fecha sobre o prato antes da reposição oculta; não usar escala para desaparecer comida.'
    lid['tempo_base_fps'] = 30
    vertices, faces = [], []
    segments, rings = 80, 26
    for ring in range(rings):
        theta = math.pi / 2 * ring / rings
        radius, height = 1.30 * math.cos(theta), math.sin(theta)
        for i in range(segments):
            angle = math.tau * i / segments
            vertices.append((radius * math.cos(angle), -1.24 + radius * math.sin(angle), height))
    for ring in range(rings - 1):
        for i in range(segments):
            following = (i + 1) % segments
            faces.append((ring * segments + i, ring * segments + following,
                          (ring + 1) * segments + following, (ring + 1) * segments + i))
    apex = len(vertices)
    vertices.append((0, -1.24, 1.0))
    for i in range(segments):
        faces.append(((rings - 1) * segments + i, (rings - 1) * segments + (i + 1) % segments, apex))
    shell = mesh('MESA 08 • cloche creme com interior verdadeiro', vertices, faces, cream, lid, smooth=True)
    solidify = shell.modifiers.new('Porcelana com espessura interna', 'SOLIDIFY')
    solidify.thickness = .032
    solidify.offset = -1
    edge = shell.modifiers.new('Acabamento do lábio', 'BEVEL')
    edge.width = .008
    edge.segments = 3
    tube('MESA 08 • aro de serviço em latão',
         [(1.302 * math.cos(math.tau * i / 80), -1.24 + 1.302 * math.sin(math.tau * i / 80), 0)
          for i in range(80)], .022, brass, lid, cyclic=True)
    cylinder('MESA 08 • fixação da alça', (0, -1.24, 1.008), .086, .044, brass, lid, edge=.009)
    tube('MESA 08 • alça baixa de serviço', [(-.18, -1.24, 1.02), (-.16, -1.24, 1.13),
                                           (.16, -1.24, 1.13), (.18, -1.24, 1.02)], .036, brass, lid)
    axle = cylinder('MESA 08 • eixo da dobradiça', (2.59, .96, 1.01), .065, .57, brass, edge=.008)
    axle.rotation_euler[1] = math.pi / 2
    for x in (2.35, 2.83):
        box('MESA 08 • suporte de dobradiça', (x, 1.02, .995), (.11, .22, .10), green, .018)
    for frame, angle in ((1, 0), (145, 0), (162, -1.9), (200, -1.9), (218, 0), (241, 0)):
        lid.rotation_euler = (angle, 0, 0)
        lid.keyframe_insert(data_path='rotation_euler', frame=frame)
    for fcurve in lid.animation_data.action.fcurves:
        for point in fcurve.keyframe_points:
            point.interpolation = 'BEZIER'
            point.handle_left_type = point.handle_right_type = 'AUTO_CLAMPED'
    lid.rotation_euler = (0, 0, 0)

    # Narrow real place setting fits between the closed cloche and circular edge.
    # Inner edge x=3.925 clears the closed cloche+rim x=3.914. The outer
    # corner stays within the 1.52 tabletop radius, including the cloth hem.
    napkin = box('MESA 08 • guardanapo dobrado', (3.995, -.30, .977), (.14, .62, .024), linen, .006)
    napkin['apoio'] = 'Base do linho z=.965, sobre o tampo; talheres apoiados sobre z=.989.'
    tube('MESA 08 • costura do guardanapo', [(3.937, -.59, .989), (3.937, -.30, .989), (3.937, -.01, .989)], .0015, green)
    fork_x = 3.95
    box('MESA 08 • cabo do garfo', (fork_x, -.395, .996), (.021, .30, .014), silver, .008)
    box('MESA 08 • pescoço do garfo', (fork_x, -.21, .996), (.016, .08, .011), silver, .005)
    box('MESA 08 • travessa do garfo', (fork_x, -.17, .996), (.047, .018, .011), silver, .005)
    for i in range(4):
        box('MESA 08 • dente do garfo %02d' % (i + 1), (fork_x + (i - 1.5) * .012, -.12, .996), (.007, .10, .011), silver, .003)
    knife_x = 4.015
    box('MESA 08 • cabo da faca', (knife_x, -.405, .996), (.025, .28, .014), silver, .009)
    box('MESA 08 • lâmina da faca', (knife_x - .003, -.16, .995), (.032, .25, .012), silver, .010)

    # The marker sits outside the cloche's 1.30 radius and on the table surface.
    cylinder('MESA 08 • base da identificação', (2.59, -1.65, .974), .105, .018, brass, edge=.005, segments=48)
    rod('MESA 08 • haste da identificação', (2.59, -1.65, .981), (2.59, -1.65, 1.055), .014, brass)
    marker = box('MESA 08 • placa esmaltada', (2.59, -1.65, 1.15), (.70, .055, .23), green, .032)
    font_path = Path(__file__).resolve().parents[1] / 'references/SpaceGrotesk-Semibold.ttf'
    font = bpy.data.fonts.load(str(font_path), check_existing=True) if font_path.is_file() else None
    text_data = bpy.data.curves.new('MESA 08 • inscrição', 'FONT')
    text_data.body = 'MESA 08'
    text_data.align_x = 'CENTER'
    text_data.size = .148
    text_data.extrude = .001
    text_data.resolution_u = 8
    if font:
        text_data.font = font
    text_data.materials.append(cream)
    label = bpy.data.objects.new('MESA 08 • inscrição em português', text_data)
    collection.objects.link(label)
    label.parent = root
    label.location = (2.59, -1.680, 1.102)
    label.rotation_euler = (math.pi / 2, 0, 0)
    objects.append(label)

    # A real small bistro chair gives the destination a dining-room silhouette.
    # Seat front is y=2.50; its backrest is farther away than the open cloche.
    chair = box('MESA 08 • assento de linho verde', (2.59, 2.85, .87), (.88, .70, .12), upholstery, .075)
    box('MESA 08 • estrutura sob o assento', (2.59, 2.85, .785), (.78, .60, .05), wood, .025)
    for xside in (-1, 1):
        for yside in (-1, 1):
            # Splayed legs have horizontal end faces, so all four feet meet
            # z=.35 without a tilted cylinder penetrating the studio base.
            bottom = (2.59 + xside * .40, 2.85 + yside * .30)
            top = (2.59 + xside * .32, 2.85 + yside * .23)
            vertices = [(cx + dx, cy + dy, z)
                        for (cx, cy), z, radius in ((bottom, .35, .035), (top, .805, .038))
                        for dx, dy in ((-radius, -radius), (radius, -radius), (radius, radius), (-radius, radius))]
            faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4),
                     (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
            bevel(mesh('MESA 08 • perna da cadeira', vertices, faces, wood), .008)
    tube('MESA 08 • encosto de madeira curvada',
         [(2.18, 3.10, .83), (2.16, 3.12, 1.48), (2.31, 3.19, 1.69),
          (2.87, 3.19, 1.69), (3.02, 3.12, 1.48), (3.00, 3.10, .83)], .043, wood)
    back = box('MESA 08 • almofada do encosto', (2.59, 3.145, 1.41), (.76, .095, .39), upholstery, .065)
    back.rotation_euler[0] = math.radians(-5)
    for x in (2.20, 2.98):
        cylinder('MESA 08 • ferragem discreta do encosto', (x, 3.10, .99), .051, .028, brass, edge=.007, segments=32)

    return {'root': root, 'lid': lid, 'shell': shell, 'tabletop': tabletop,
            'chair': chair, 'marker': marker, 'napkin': napkin, 'all': objects}
