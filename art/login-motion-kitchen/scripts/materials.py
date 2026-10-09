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
    return mat


def wood(name="Dark walnut along each board"):
    mat = simple(name, "493022", .39, coat=.14)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = nodes.get("Principled BSDF")
    coords = nodes.new("ShaderNodeTexCoord")
    mapping = nodes.new("ShaderNodeVectorMath")
    mapping.operation = "MULTIPLY"
    mapping.inputs[1].default_value = (.48, 18, 36)
    links.new(coords.outputs["Object"], mapping.inputs[0])
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 2.3
    noise.inputs["Detail"].default_value = 3.5
    noise.inputs["Roughness"].default_value = .58
    links.new(mapping.outputs[0], noise.inputs["Vector"])
    ramp = nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = .18
    ramp.color_ramp.elements[0].color = color("251810")
    ramp.color_ramp.elements[1].position = .83
    ramp.color_ramp.elements[1].color = color("795037")
    ramp.color_ramp.elements.new(.48).color = color("50311F")
    links.new(noise.outputs["Fac"], ramp.inputs[0])
    links.new(ramp.outputs[0], shader.inputs["Base Color"])
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = .2
    bump.inputs["Distance"].default_value = .008
    links.new(noise.outputs["Fac"], bump.inputs["Height"])
    links.new(bump.outputs[0], shader.inputs["Normal"])
    return mat


def copper():
    mat = simple("Hand-worked warm copper", "BC7950", .28, metallic=.88)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = nodes.get("Principled BSDF")
    texture = nodes.new("ShaderNodeTexNoise")
    texture.inputs["Scale"].default_value = 45
    texture.inputs["Detail"].default_value = 2
    ramp = nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = color("9C613E")
    ramp.color_ramp.elements[1].color = color("DEAF79")
    links.new(texture.outputs["Fac"], ramp.inputs[0])
    links.new(ramp.outputs[0], shader.inputs["Base Color"])
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = .055
    bump.inputs["Distance"].default_value = .004
    links.new(texture.outputs["Fac"], bump.inputs["Height"])
    links.new(bump.outputs[0], shader.inputs["Normal"])
    return mat


def linen():
    mat = simple("Natural loosely woven linen", "D9CBB3", .79)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = nodes.get("Principled BSDF")
    shader.inputs["Sheen Weight"].default_value = .28
    texture = nodes.new("ShaderNodeTexCoord")
    waves = []
    for direction in ("X", "Y"):
        wave = nodes.new("ShaderNodeTexWave")
        wave.wave_type = "BANDS"
        wave.bands_direction = direction
        wave.inputs["Scale"].default_value = 85
        wave.inputs["Distortion"].default_value = .5
        links.new(texture.outputs["UV"], wave.inputs["Vector"])
        waves.append(wave)
    mix = nodes.new("ShaderNodeMath")
    mix.operation = "MULTIPLY"
    links.new(waves[0].outputs["Fac"], mix.inputs[0])
    links.new(waves[1].outputs["Fac"], mix.inputs[1])
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = .14
    bump.inputs["Distance"].default_value = .004
    links.new(mix.outputs[0], bump.inputs["Height"])
    links.new(bump.outputs[0], shader.inputs["Normal"])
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
        noise.inputs["Scale"].default_value = 23
        noise.inputs["Detail"].default_value = 2
        mask = nodes.new("ShaderNodeValToRGB")
        mask.color_ramp.elements[0].position = .46
        mask.color_ramp.elements[0].color = (0, 0, 0, 1)
        mask.color_ramp.elements[1].position = .76
        mask.color_ramp.elements[1].color = (.3, .3, .3, 1)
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
        edge.inputs["From Min"].default_value = .30
        edge.inputs["From Max"].default_value = .49
        edge.inputs["To Min"].default_value = 0
        edge.inputs["To Max"].default_value = .62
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
