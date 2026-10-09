"""Look provisorio do filme A: os materiais e as luzes da rodada 2 (prancha_A_v2.py), atras da mesma
interface que o scripts/look_A.py vai ter. Trocar de look = trocar um import (build.py --look look_A).

CONTRATO  apply_look(scene, objs) -> dict
  objs (o build ja criou, na pose de repouso, sem material):
    "stations": {"tl","tr","br","bl"} -> Object   (role MARK, pass_index 1..4; gemeos tl/br e tr/bl
                                                  compartilham a MESMA malha: textura so em coordenadas
                                                  de objeto, nada aleatorio por objeto)
    "rings":    {"tl","tr","br","bl"} -> Object   (quartos do anel q0..q3, filhos das estacoes)
    "dot": Object (TABLE, parado)   "floor": Object (STATIC)   "camera": Object (pose de repouso)
    "station_info": {"tl": {...}, "tr": {...}}    (cantos/entalhe da malha, do build_station_mesh)
    "rest": {"cam_az", "cam_el", "cam_dist", "target"}   (pose de repouso da camera, p/ cartoes de reflexo)
  O look pode: criar/atribuir materiais, criar luzes/cartoes/mundo, trocar a malha do ponto ou das
  estacoes (desde que os gemeos continuem com a mesma malha), mudar o render.
  O look NAO anima nada: o build grava as chaves depois. Para o build animar, o look devolve:
    "anim": {"lantern": (Object luz, energia_base), "leak": (Object luz, energia_base),
             "dot_emission": (socket default_value, valor_base)}        (qualquer um pode faltar)
      energia(f) = energia_base * nivel(f), com nivel de motion.light_levels (forma do 06 P2-9).
    "grade": dict de parametros para grade.apply_grade (opcional; None = padrao do v2)
    "light_shape": dict opcional que substitui motion.LIGHT_SHAPE (a, b) por luz
    "notes": texto livre que vai para o build-report
"""
import math

import bpy
from mathutils import Quaternion, Vector

import prancha_A_v2 as v2

CM = v2.CM


def _coll(name, items):
    c = bpy.data.collections.new(name)
    for o in items:
        c.objects.link(o)
    return c


def apply_look(scene, objs):
    ls = {"coff": 0.05}
    st, rings = objs["stations"], objs["rings"]
    dot, floor = objs["dot"], objs["floor"]
    stamp_img = v2.make_stamp_image()
    fp_img, halo_img = v2.make_footprint_image()
    M = {
        "glazed": v2.mat_glazed(stamp_img, v2.make_sdf_image("tl")),
        "raw": v2.mat_raw(stamp_img, v2.make_sdf_image("tr")),
        "bronze": v2.mat_bronze(),
        "dot": v2.mat_dot(),
        "floor": v2.mat_floor(fp_img, halo_img),
    }
    for key in ("tl", "tr"):
        me = st[key].data
        me.materials.clear()
        me.materials.append(M["glazed"] if v2.STATIONS[key]["glazed"] else M["raw"])
        rme = rings[key].data
        rme.materials.clear()
        rme.materials.append(M["bronze"])
    dot.data.materials.clear()
    dot.data.materials.append(M["dot"])
    floor.data.materials.clear()
    floor.data.materials.append(M["floor"])

    stations = [st[k] for k in ("tl", "tr", "br", "bl")]
    ringobs = [rings[k] for k in ("tl", "tr", "br", "bl")]

    def link(o):
        scene.collection.objects.link(o)
        return o

    # ---- luzes: copia literal do prancha_A_v2.build_scene (galeria escura quente, 05 sec. 3.2)
    def area(name, sx, sy, pos, aim, power, temp, spread=None, vis="all"):
        L = bpy.data.lights.new(name, "AREA")
        L.shape = "RECTANGLE"
        L.size, L.size_y = sx, sy
        L.energy = power
        if temp is None:
            L.use_temperature = False
        else:
            L.use_temperature = True
            L.temperature = temp
        if spread is not None:
            L.spread = math.radians(spread)
        o = link(bpy.data.objects.new(name, L))
        pos, aim = Vector(pos), Vector(aim)
        o.location = pos
        o.rotation_euler = (aim - pos).to_track_quat("-Z", "Y").to_euler()
        o.visible_camera = False
        if vis == "glossy":
            o.visible_diffuse = False
            o.visible_transmission = False
            o.visible_volume_scatter = False
        elif vis == "diffuse":
            o.visible_glossy = False
            o.visible_transmission = False
            o.visible_volume_scatter = False
        o["role"] = "LIGHT"
        return o

    lights = {}
    lights["key"] = area("key_claraboia", 0.9, 0.6, (0.45, 0.55, 0.85), (0.18, 0.20, 0.0), 3.6, 4000.0, spread=60.0)
    lights["ringkey"] = area("key_bronze", 0.9, 0.6, (0.45, 0.55, 0.85), (0.18, 0.20, 0.0), 1.1, 3800, spread=60.0)
    Lf = bpy.data.lights.new("key_pedra", "SPOT")
    Lf.energy = 42.0
    Lf.spot_size = math.radians(27.0)
    Lf.spot_blend = 1.0
    Lf.shadow_soft_size = 0.20
    Lf.use_temperature = True
    Lf.temperature = 3600
    fo = link(bpy.data.objects.new("key_pedra", Lf))
    fo.location = (0.45, 0.55, 0.85)
    fo.rotation_euler = (Vector((-0.04, -0.03, 0.0)) - fo.location).to_track_quat("-Z", "Y").to_euler()
    fo.visible_camera = False
    fo["role"] = "LIGHT"
    lights["floorkey"] = fo
    Ls = bpy.data.lights.new("poca_spot", "SPOT")
    Ls.energy = 2.0
    Ls.spot_size = math.radians(42.0)
    Ls.spot_blend = 1.0
    Ls.shadow_soft_size = 0.12
    Ls.use_temperature = True
    Ls.temperature = 3500
    so = link(bpy.data.objects.new("poca_spot", Ls))
    so.location = v2.sph(math.radians(55.0), math.radians(76.0), 1.3, (0.0, 0.0, 0.0))
    so.rotation_euler = (Vector((0.0, 0.0, 0.0)) - so.location).to_track_quat("-Z", "Y").to_euler()
    so.visible_camera = False
    so["role"] = "LIGHT"
    lights["pool"] = so
    lights["rim"] = area("recorte_baixo", 1.6, 0.05, (0.30, 1.05, 0.28), (0.0, 0.0, 0.02), 7.5, 4200)
    lights["kick"] = area("kicker_frontal", 0.8, 0.04, (0.25, -1.20, 0.55), (0.0, 0.0, 0.02), 3.0, 3800, vis="glossy")
    lights["side"] = area("fio_lateral_dir", 0.05, 0.5, (1.10, 0.45, 0.10), (0.0, 0.0, 0.02), 1.8, 3800, vis="glossy")
    lights["bounce"] = area("rebatimento_osso", 1.2, 0.5, (0.85, -0.95, 0.30), (0.0, 0.0, 0.02), 12.0, None, vis="diffuse")
    lights["bounce"].data.color = v2.hexlin("#E9DFCF")[:3]

    rest = objs["rest"]
    az0, el0 = rest["cam_az"], rest["cam_el"]
    tgt_top = Vector(rest["target"])
    card_pos = v2.sph(az0 + math.pi, el0, 1.0, tgt_top)

    def card(name, w, h, pos, roll_deg, mat, receivers, offset_v=0.0):
        me = v2.mesh_from(name, [(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [[0, 1, 2, 3]])
        ob = link(bpy.data.objects.new(name, me))
        q = (tgt_top - pos).to_track_quat("Z", "Y") @ Quaternion((0.0, 0.0, 1.0), math.radians(roll_deg))
        ob.rotation_euler = q.to_euler()
        ob.location = pos + q @ Vector((0.0, offset_v, 0.0))
        me.materials.append(mat)
        ob.visible_camera = False
        ob.visible_diffuse = False
        ob.visible_shadow = False
        ob.visible_transmission = False
        ob.visible_volume_scatter = False
        ob.light_linking.receiver_collection = receivers
        ob["role"] = "LIGHT"
        return ob

    card_recv = _coll("cartao_recebe", [st[k] for k in ("tl", "tr", "br", "bl") if v2.STATIONS[k]["glazed"]] + [dot])
    croll, cw = 15.0, 0.15
    lights["card"] = card("cartao_faixa", 0.80, cw, card_pos, croll,
                          v2.mat_card("cartao_faixa_em", 0.80, cw, 20.0, "#FFE6CC", "band", lo=0.25),
                          card_recv, offset_v=ls["coff"])
    lights["line"] = card("cartao_fio", 0.80, 0.024, card_pos, croll,
                          v2.mat_card("cartao_fio_em", 0.80, 0.024, 24.0, "#FFE9D4", "line"),
                          card_recv, offset_v=ls["coff"] + 0.17)
    soft_mat = v2.mat_card("cartao_macio_em", 1.0, 0.75, 0.8, "#FFE2C8", "band", lo=0.0, feather=0.35)
    lights["soft"] = card("cartao_macio", 1.0, 0.75, v2.sph(az0 + math.pi, el0, 1.12, tgt_top), croll, soft_mat, card_recv)
    strip_recv = _coll("faixa_recebe", ringobs)
    lights["strip"] = card("faixa_bronze", 0.60, 0.12, card_pos, croll,
                           v2.mat_card("faixa_emissao", 0.60, 0.12, 8.0, "#FFE6CC", "line"), strip_recv)
    edge_recv = _coll("fios_recebem", stations + ringobs + [dot])
    for k in ("rim", "kick", "side"):
        lights[k].light_linking.receiver_collection = edge_recv
    lights["bounce"].light_linking.receiver_collection = _coll("rebatimento_recebe", stations + ringobs + [dot])
    lights["key"].light_linking.receiver_collection = _coll("key_recebe", stations + [dot])
    lights["pool"].light_linking.receiver_collection = _coll("poca_recebe", [floor])
    lights["ringkey"].light_linking.receiver_collection = _coll("key_bronze_recebe", ringobs)
    lights["floorkey"].light_linking.receiver_collection = _coll("key_pedra_recebe", [floor])

    def point(name, loc, radius, power, temp=2100):
        Lp = bpy.data.lights.new(name, "POINT")
        Lp.shadow_soft_size = radius
        Lp.energy = power
        Lp.use_temperature = True
        Lp.temperature = temp
        o = link(bpy.data.objects.new(name, Lp))
        o.location = loc
        o["role"] = "LIGHT"
        return o

    # lanterna: base 1,0 (no v2: (0,45 + 1,4*aberto)*L); vazamento: base 14,0 (leakk); o build anima
    lights["lantern"] = point("lanterna", (0, 0, 0.022), 0.028, 1.0)
    lights["leak"] = point("lanterna_vazamento", (0, 0, 0.012), 0.035, 1.0)
    v2.leak_profile(lights["leak"].data, 14.0)
    lights["lantern"].light_linking.receiver_collection = _coll("lanterna_recebe", stations + ringobs)
    lights["lantern"].light_linking.blocker_collection = _coll("lanterna_bloqueia", stations + ringobs)
    lights["leak"].light_linking.receiver_collection = _coll("so_pedra", [floor])
    lights["leak"].light_linking.blocker_collection = _coll("vazamento_bloqueia", stations + ringobs)
    lights["lantern"]["anim"] = "lantern"
    lights["leak"]["anim"] = "leak"

    w = bpy.data.worlds.new("mundo")
    scene.world = w
    bg = w.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = v2.hexlin("#0B0907")
    bg.inputs["Strength"].default_value = 0.25

    emv = M["dot"].node_tree.nodes[M["dot"]["emission_node"]]
    return {
        "lights": lights,
        "anim": {
            "lantern": (lights["lantern"], 1.0),
            "leak": (lights["leak"], 14.0),
            "dot_emission": (emv.outputs[0], 0.08),
        },
        "grade": None,
        "notes": "look_stub: materiais e luzes do prancha_A_v2 (rodada 2), sem os itens P0/P1 do 06.",
    }
