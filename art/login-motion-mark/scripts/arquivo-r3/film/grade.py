"""Gradacao no compositor (06 P2-8): a mesma conta do grade() numpy do prancha_A_v2, feita no Blender.

O v2 renderizava com AgX + look, lia o PNG e aplicava em espaco de display linear:
  vinheta -0,35 EV nos cantos (raio a partir de (0,58; 0,53)) e -0,5 EV na borda esquerda;
  sombras ate 20% menos saturadas abaixo de L 0,08; piso do preto em #120E0A (lin*(1-p)+p).
Aqui: Render Layers -> Convert to Display (AgX + look, sRGB) -> sRGB->Linear Rec.709 -> as tres contas
-> saida. A cena fica em view 'Standard' (que so recodifica linear -> sRGB), entao o PNG que sai do
Blender ja e o quadro final: o encoder le direto, sem pos-processo fora do Blender.
"""
GRADE_DEFAULT = {
    "view": "AgX",
    "look": "AgX - Medium High Contrast",
    "exposure": 0.0,
    "center": (0.58, 0.53),       # centro de interesse (01 sec. 0), coordenadas com origem no topo-esquerdo
    "radius": 0.62,
    "corner_ev": -0.35, "corner_start": 0.45, "corner_span": 0.55, "corner_pow": 1.6, "rad_max": 1.5,
    "left_ev": -0.5, "left_width": 0.38, "left_pow": 1.5,
    "desat": 0.20, "desat_below": 0.08,
    "floor_hex": "#120E0A",
}


def _srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def apply_grade(scene, params=None):
    import bpy
    p = dict(GRADE_DEFAULT)
    p.update(params or {})
    ng = bpy.data.node_groups.new("gradacao_giro", "CompositorNodeTree")
    scene.compositing_node_group = ng
    ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    N = ng.nodes
    Lk = ng.links

    def node(t, **kw):
        n = N.new(t)
        for k, v in kw.items():
            setattr(n, k, v)
        return n

    def math_(op, a, b=None, clamp=False):
        n = node("ShaderNodeMath", operation=op, use_clamp=clamp)
        for i, v in enumerate((a, b)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = float(v)
            else:
                Lk.new(v, n.inputs[i])
        return n.outputs[0]

    rl = node("CompositorNodeRLayers")
    rl.scene = scene
    src = rl.outputs["Image"]
    if abs(p["exposure"]) > 1e-9:
        # a exposicao da view e so leitura no no; a do v2 era um ganho em linear de cena antes do AgX
        ex = node("CompositorNodeExposure")
        Lk.new(src, ex.inputs["Image"])
        ex.inputs["Exposure"].default_value = p["exposure"]
        src = ex.outputs["Image"]
    disp = node("CompositorNodeConvertToDisplay")
    disp.view_settings.view_transform = p["view"]
    disp.view_settings.look = p["look"]
    disp.display_settings.display_device = "sRGB"
    Lk.new(src, disp.inputs["Image"])
    lin = node("CompositorNodeConvertColorSpace")
    lin.from_color_space = "sRGB"
    lin.to_color_space = "Linear Rec.709"
    Lk.new(disp.outputs["Image"], lin.inputs["Image"])

    # coordenadas normalizadas do pixel (0..1, origem embaixo-esquerda) -> u, v_topo
    co = node("CompositorNodeImageCoordinates")
    Lk.new(rl.outputs["Image"], co.inputs["Image"])
    sxyz = node("ShaderNodeSeparateXYZ")
    Lk.new(co.outputs["Normalized"], sxyz.inputs[0])
    u = sxyz.outputs[0]
    v = math_("SUBTRACT", 1.0, sxyz.outputs[1])
    cx, cy = p["center"]
    rx = math_("DIVIDE", math_("SUBTRACT", u, cx), p["radius"])
    ry = math_("DIVIDE", math_("SUBTRACT", v, cy), p["radius"])
    rad = math_("MINIMUM", math_("SQRT", math_("ADD", math_("MULTIPLY", rx, rx), math_("MULTIPLY", ry, ry))), p["rad_max"])
    c1 = math_("DIVIDE", math_("SUBTRACT", rad, p["corner_start"]), p["corner_span"], clamp=True)
    ev = math_("MULTIPLY", math_("POWER", c1, p["corner_pow"]), p["corner_ev"])
    c2 = math_("SUBTRACT", 1.0, math_("DIVIDE", u, p["left_width"]), clamp=True)
    ev = math_("ADD", ev, math_("MULTIPLY", math_("POWER", c2, p["left_pow"]), p["left_ev"]))
    fac = math_("POWER", 2.0, ev)
    vig = node("ShaderNodeVectorMath", operation="SCALE")
    Lk.new(lin.outputs["Image"], vig.inputs[0])
    Lk.new(fac, vig.inputs["Scale"])
    col = vig.outputs[0]

    # sombras menos saturadas (luminancia Rec.709 em display linear, como no v2)
    dot = node("ShaderNodeVectorMath", operation="DOT_PRODUCT")
    Lk.new(col, dot.inputs[0])
    dot.inputs[1].default_value = (0.2126, 0.7152, 0.0722)
    L = dot.outputs["Value"]
    k = math_("MULTIPLY", math_("SUBTRACT", 1.0, math_("DIVIDE", L, p["desat_below"]), clamp=True), p["desat"])
    gray = node("ShaderNodeCombineXYZ")
    for i in range(3):
        Lk.new(L, gray.inputs[i])
    mix = node("ShaderNodeMix", data_type="VECTOR", clamp_factor=True)
    mix.factor_mode = "UNIFORM"
    Lk.new(k, mix.inputs[0])
    Lk.new(col, mix.inputs[4])
    Lk.new(gray.outputs[0], mix.inputs[5])
    col = mix.outputs[1]

    # piso do preto: lin*(1-p) + p
    h = p["floor_hex"].lstrip("#")
    fl = [_srgb_to_lin(int(h[i:i + 2], 16) / 255.0) for i in (0, 2, 4)]
    fma = node("ShaderNodeVectorMath", operation="MULTIPLY_ADD")
    Lk.new(col, fma.inputs[0])
    fma.inputs[1].default_value = tuple(1.0 - f for f in fl)
    fma.inputs[2].default_value = tuple(fl)
    out = node("NodeGroupOutput")
    Lk.new(fma.outputs[0], out.inputs[0])

    vs = scene.view_settings
    vs.view_transform = "Standard"
    vs.look = "None"
    vs.exposure = 0.0
    vs.gamma = 1.0
    scene.display_settings.display_device = "sRGB"
    scene.render.use_compositing = True
    scene.render.compositor_device = "CPU"
    scene.render.compositor_precision = "FULL"
    scene["grade"] = {k: (list(v) if isinstance(v, tuple) else v) for k, v in p.items()}
    return ng
