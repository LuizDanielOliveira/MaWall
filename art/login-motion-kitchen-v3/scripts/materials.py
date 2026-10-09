"""Procedural, asset-free wood, glazed tile, copper, linen and steam."""
import bpy


def color(hex_value):
    values = [int(hex_value[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4
                 for v in values) + (1,)


def simple(name, hex_value, roughness=.45, metallic=0, coat=0):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = color(hex_value)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = color(hex_value)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Coat Weight"].default_value = coat
    shader.inputs["Coat Roughness"].default_value = .32
    # Material-scale structure, never animated noise: stable at the loop seam.
    kind = name.lower()
    ceramic = any(word in kind for word in ("stoneware", "earthenware", "tile", "enamel"))
    mineral = any(word in kind for word in ("plaster", "grout", "cast iron"))
    metal = any(word in kind for word in ("brass", "tin lining", "brushed steel"))
    if ceramic or mineral or metal:
        nodes, links = mat.node_tree.nodes, mat.node_tree.links
        coords = nodes.new("ShaderNodeTexCoord")
        large = nodes.new("ShaderNodeTexNoise")
        large.name = "Quiet variation in the fired or worked surface"
        large.inputs["Scale"].default_value = 4.2 if ceramic else 9
        large.inputs["Detail"].default_value = 2
        links.new(coords.outputs["Generated"], large.inputs["Vector"])
        base = color(hex_value)
        tones = nodes.new("ShaderNodeValToRGB")
        for element, multiplier in zip(tones.color_ramp.elements, (.90, 1.055)):
            element.color = tuple(min(1, c * multiplier) for c in base[:3]) + (1,)
        links.new(large.outputs["Fac"], tones.inputs[0])
        links.new(tones.outputs[0], shader.inputs["Base Color"])
        rough = nodes.new("ShaderNodeMapRange")
        rough.inputs["To Min"].default_value = max(.12, roughness - .055)
        rough.inputs["To Max"].default_value = min(.98, roughness + .085)
        links.new(large.outputs["Fac"], rough.inputs["Value"])
        links.new(rough.outputs[0], shader.inputs["Roughness"])
        fine = nodes.new("ShaderNodeTexNoise")
        fine.inputs["Scale"].default_value = 115 if ceramic else 75
        fine.inputs["Detail"].default_value = 2
        links.new(coords.outputs["Object"], fine.inputs["Vector"])
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = .09 if ceramic else .18
        bump.inputs["Distance"].default_value = .0007 if ceramic else .0013
        links.new(fine.outputs["Fac"], bump.inputs["Height"])
        links.new(bump.outputs[0], shader.inputs["Normal"])
    if "still olive herb broth" in kind:
        shader.inputs["Base Color"].default_value = color("444B29")
        shader.inputs["Roughness"].default_value = .68
        shader.inputs["IOR"].default_value = 1.333
        shader.inputs["Specular IOR Level"].default_value = .13
    return mat


def wood(name="Dark walnut along each board"):
    mat = simple(name, "493022", .49, coat=.055)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = nodes.get("Principled BSDF")
    coords = nodes.new("ShaderNodeTexCoord")
    identity = nodes.new("ShaderNodeObjectInfo")
    phase = nodes.new("ShaderNodeMath")
    phase.operation = "MULTIPLY"
    phase.inputs[1].default_value = 37.17
    links.new(identity.outputs["Random"], phase.inputs[0])
    offset = nodes.new("ShaderNodeVectorMath")
    offset.operation = "ADD"
    links.new(coords.outputs["Object"], offset.inputs[0])
    links.new(phase.outputs[0], offset.inputs[1])
    mapping = nodes.new("ShaderNodeVectorMath")
    mapping.operation = "MULTIPLY"
    mapping.inputs[1].default_value = (.48, 5.1, 7.2)
    links.new(offset.outputs[0], mapping.inputs[0])
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 1.45
    noise.inputs["Detail"].default_value = 3
    noise.inputs["Roughness"].default_value = .58
    links.new(mapping.outputs[0], noise.inputs["Vector"])
    ramp = nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = .18
    ramp.color_ramp.elements[0].color = color("382B22")
    ramp.color_ramp.elements[1].position = .83
    ramp.color_ramp.elements[1].color = color("604734")
    ramp.color_ramp.elements.new(.48).color = color("4D392B")
    links.new(noise.outputs["Fac"], ramp.inputs[0])
    links.new(ramp.outputs[0], shader.inputs["Base Color"])
    bump = nodes.new("ShaderNodeBump")
    pores = nodes.new("ShaderNodeTexNoise")
    pores.name = "Fine along-grain pores, below the broad colour structure"
    pores.inputs["Scale"].default_value = 18
    pores.inputs["Detail"].default_value = 2
    links.new(mapping.outputs[0], pores.inputs["Vector"])
    bump.inputs["Strength"].default_value = .11
    bump.inputs["Distance"].default_value = .00065
    links.new(pores.outputs["Fac"], bump.inputs["Height"])
    links.new(bump.outputs[0], shader.inputs["Normal"])
    rough = nodes.new("ShaderNodeMapRange")
    rough.inputs["To Min"].default_value = .47
    rough.inputs["To Max"].default_value = .61
    links.new(noise.outputs["Fac"], rough.inputs["Value"])
    links.new(rough.outputs[0], shader.inputs["Roughness"])
    return mat


def copper():
    mat = simple("Hand-worked warm copper", "BC7950", .31, metallic=.92)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = nodes.get("Principled BSDF")
    texture = nodes.new("ShaderNodeTexNoise")
    coords = nodes.new("ShaderNodeTexCoord")
    texture.inputs["Scale"].default_value = 7
    texture.inputs["Detail"].default_value = 2
    ramp = nodes.new("ShaderNodeValToRGB")
    links.new(coords.outputs["Object"], texture.inputs["Vector"])
    ramp.color_ramp.elements[0].color = color("9D6040")
    ramp.color_ramp.elements[1].color = color("DCA373")
    links.new(texture.outputs["Fac"], ramp.inputs[0])
    links.new(ramp.outputs[0], shader.inputs["Base Color"])
    bump = nodes.new("ShaderNodeBump")
    hammered = nodes.new("ShaderNodeTexVoronoi")
    hammered.name = "Small overlapping hammer marks"
    hammered.inputs["Scale"].default_value = 43
    links.new(coords.outputs["Object"], hammered.inputs["Vector"])
    bump.inputs["Strength"].default_value = .16
    bump.inputs["Distance"].default_value = .0015
    links.new(hammered.outputs["Distance"], bump.inputs["Height"])
    links.new(bump.outputs[0], shader.inputs["Normal"])
    rough = nodes.new("ShaderNodeMapRange")
    rough.inputs["To Min"].default_value = .26
    rough.inputs["To Max"].default_value = .40
    links.new(texture.outputs["Fac"], rough.inputs["Value"])
    links.new(rough.outputs[0], shader.inputs["Roughness"])
    return mat


def linen():
    mat = simple("Natural loosely woven linen", "D9CBB3", .79)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = nodes.get("Principled BSDF")
    shader.inputs["Sheen Weight"].default_value = .34
    shader.inputs["Sheen Roughness"].default_value = .72
    texture = nodes.new("ShaderNodeTexCoord")
    waves = []
    for direction in ("X", "Y"):
        wave = nodes.new("ShaderNodeTexWave")
        wave.wave_type = "BANDS"
        wave.bands_direction = direction
        wave.inputs["Scale"].default_value = 115 if direction == "X" else 92
        wave.inputs["Distortion"].default_value = .25
        links.new(texture.outputs["UV"], wave.inputs["Vector"])
        waves.append(wave)
    mix = nodes.new("ShaderNodeMath")
    mix.operation = "MULTIPLY"
    links.new(waves[0].outputs["Fac"], mix.inputs[0])
    links.new(waves[1].outputs["Fac"], mix.inputs[1])
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = .18
    bump.inputs["Distance"].default_value = .0009
    links.new(mix.outputs[0], bump.inputs["Height"])
    links.new(bump.outputs[0], shader.inputs["Normal"])
    slubs = nodes.new("ShaderNodeTexNoise")
    slubs.name = "Unbleached threads with subdued fibre colour"
    slubs.inputs["Scale"].default_value = 24
    slubs.inputs["Detail"].default_value = 2
    links.new(texture.outputs["UV"], slubs.inputs["Vector"])
    tones = nodes.new("ShaderNodeValToRGB")
    tones.color_ramp.elements[0].color = color("CBBDA4")
    tones.color_ramp.elements[1].color = color("E1D5BC")
    links.new(slubs.outputs["Fac"], tones.inputs[0])
    links.new(tones.outputs[0], shader.inputs["Base Color"])
    return mat


def emission(name, hex_value, strength):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    nodes.clear()
    shader = nodes.new("ShaderNodeEmission")
    shader.inputs[0].default_value = color(hex_value)
    shader.inputs[1].default_value = strength
    output = nodes.new("ShaderNodeOutputMaterial")
    mat.node_tree.links.new(shader.outputs[0], output.inputs["Surface"])
    return mat


def steam(index):
    mat = bpy.data.materials.new(f"Soft water vapour {index:02d}")
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    nodes.clear()
    output = nodes.new("ShaderNodeOutputMaterial")
    volume = nodes.new("ShaderNodeVolumePrincipled")
    volume.inputs["Color"].default_value = color("EEE9DD")
    volume.inputs["Anisotropy"].default_value = .18
    links.new(volume.outputs[0], output.inputs["Volume"])
    coords = nodes.new("ShaderNodeTexCoord")
    offset = nodes.new("ShaderNodeVectorMath")
    offset.operation = "SUBTRACT"
    offset.inputs[1].default_value = (.5, .5, .5)
    links.new(coords.outputs["Generated"], offset.inputs[0])
    length = nodes.new("ShaderNodeVectorMath")
    length.operation = "LENGTH"
    links.new(offset.outputs[0], length.inputs[0])
    radial = nodes.new("ShaderNodeMapRange")
    radial.clamp = True
    radial.interpolation_type = "SMOOTHERSTEP"
    radial.inputs["From Min"].default_value = .08
    radial.inputs["From Max"].default_value = .48
    radial.inputs["To Min"].default_value = 1
    radial.inputs["To Max"].default_value = 0
    links.new(length.outputs["Value"], radial.inputs["Value"])
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 4.3
    noise.inputs["Detail"].default_value = 2.5
    links.new(coords.outputs["Generated"], noise.inputs["Vector"])
    shape = nodes.new("ShaderNodeMath")
    shape.operation = "MULTIPLY"
    links.new(radial.outputs[0], shape.inputs[0])
    links.new(noise.outputs["Fac"], shape.inputs[1])
    gain = nodes.new("ShaderNodeValue")
    gain.name = "STEAM_DENSITY"
    gain.label = "Baked fade is zero before each invisible recycling"
    density = nodes.new("ShaderNodeMath")
    density.operation = "MULTIPLY"
    links.new(shape.outputs[0], density.inputs[0])
    links.new(gain.outputs[0], density.inputs[1])
    links.new(density.outputs[0], volume.inputs["Density"])
    return mat, gain.outputs[0]


def roast(food_materials):
    """Keep the borrowed mesh/material structure; add subtle roast mottling."""
    for key, mat in food_materials.items():
        if not key.endswith(("_skin", "_flesh")):
            continue
        nodes, links = mat.node_tree.nodes, mat.node_tree.links
        shader = nodes.get("Principled BSDF")
        original_link = next(iter(shader.inputs["Base Color"].links), None)
        if not original_link:
            continue
        original = original_link.from_socket
        noise = nodes.new("ShaderNodeTexNoise")
        noise.name = "Kitchen finish · subtle roasted edges"
        noise.inputs["Scale"].default_value = 14
        noise.inputs["Detail"].default_value = 2
        mask = nodes.new("ShaderNodeValToRGB")
        mask.color_ramp.elements[0].position = .39
        mask.color_ramp.elements[0].color = (0, 0, 0, 1)
        mask.color_ramp.elements[1].position = .73
        mask.color_ramp.elements[1].color = (.42, .42, .42, 1)
        links.new(noise.outputs["Fac"], mask.inputs[0])
        mix = nodes.new("ShaderNodeMixRGB")
        mix.blend_type = "MULTIPLY"
        mix.inputs[2].default_value = color("774323")
        coords = nodes.new("ShaderNodeTexCoord")
        center = nodes.new("ShaderNodeVectorMath")
        center.operation = "SUBTRACT"
        center.inputs[1].default_value = (.5, .5, .5)
        links.new(coords.outputs["Generated"], center.inputs[0])
        flatten = nodes.new("ShaderNodeVectorMath")
        flatten.operation = "MULTIPLY"
        flatten.inputs[1].default_value = (1, 1, 0)
        links.new(center.outputs[0], flatten.inputs[0])
        length = nodes.new("ShaderNodeVectorMath")
        length.operation = "LENGTH"
        links.new(flatten.outputs[0], length.inputs[0])
        edge = nodes.new("ShaderNodeMapRange")
        edge.clamp = True
        edge.interpolation_type = "SMOOTHERSTEP"
        edge.inputs["From Min"].default_value = .27
        edge.inputs["From Max"].default_value = .48
        edge.inputs["To Min"].default_value = 0
        edge.inputs["To Max"].default_value = .69
        links.new(length.outputs["Value"], edge.inputs["Value"])
        combine = nodes.new("ShaderNodeMath")
        combine.operation = "MAXIMUM"
        links.new(edge.outputs[0], combine.inputs[0])
        links.new(mask.outputs[0], combine.inputs[1])
        links.new(combine.outputs[0], mix.inputs[0])
        links.new(original, mix.inputs[1])
        links.new(mix.outputs[0], shader.inputs["Base Color"])
        shader.inputs["Roughness"].default_value = min(.58, shader.inputs["Roughness"].default_value + .075)
        shader.inputs["Coat Weight"].default_value *= .6
        shader.inputs["Specular IOR Level"].default_value = .3
        if key.endswith("_flesh"):
            shader.inputs["Subsurface Weight"].default_value = .045
            shader.inputs["Subsurface Radius"].default_value = (.035, .018, .009)
        roughness = nodes.new("ShaderNodeMapRange")
        roughness.inputs["To Min"].default_value = .39 if key.endswith("_flesh") else .43
        roughness.inputs["To Max"].default_value = .56 if key.endswith("_flesh") else .61
        links.new(noise.outputs["Fac"], roughness.inputs["Value"])
        links.new(roughness.outputs[0], shader.inputs["Roughness"])
