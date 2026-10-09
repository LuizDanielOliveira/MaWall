"""Build deterministico do filme A (Giro): constroi a cena UMA vez e grava chaves LINEAR por quadro.

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --factory-startup ^
      --python-exit-code 1 --python art/login-motion-mark/scripts/film/build.py -- [--look look_A] [--look-cfg craq=0.03]

Saidas em render/film/ (ignorada pelo git): giro.blend, scene-manifest.json (contrato do
encode-login-motion.mjs), build-report.json (impressao digital, SHAs, tempos). Copia os dois JSON
pequenos para review/film/.

O que e animado (chaves em todo quadro de 0 a 542, LINEAR; 541 = 1 por meia-volta):
  4 estacoes (x, y e rotacao em Z como quaterniao w/z, 0 e 180 graus exatos) - os 4 quartos do anel
  vao junto (filhos das estacoes);
  camera (posicao, rotacao, distancia de foco); energia da lanterna e do vazamento; emissao do ponto.
Motion blur: obturador 0,5, posicao CENTER. Gradacao: compositor (grade.py).
O look (materiais/luzes) vem de um modulo com apply_look(scene, objs): --look look_A (padrao, rodada 3) ou
--look look_stub (rodada 2). --look-cfg sobrepoe chaves do DEFAULTS do look_A (A/B sem editar o arquivo).
"""
import argparse
import importlib
import math
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402  (poe scripts/ e scripts/film/ no sys.path)

import bpy  # noqa: E402
import numpy as np  # noqa: E402
from bpy_extras import anim_utils  # noqa: E402
from mathutils import Vector  # noqa: E402

import grade  # noqa: E402
import markgeo  # noqa: E402
import motion  # noqa: E402
import prancha_A_v2 as v2  # noqa: E402

T0 = time.time()
CLAMP_INDIRECT = 10.0   # o look pode trocar (rodada 4: look_A.DEFAULTS["clamp_indirect"] = 4, contra o brilho da fenda)
BLUR_GLOSSY = 0.5       # idem ("blur_glossy"; rodada 4: contra o cintilar da estria fina do anel com a camera andando)


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--out-dir", default=common.WORK)
    p.add_argument("--look", default="look_A", help="modulo com apply_look(scene, objs): look_A (rodada 3, padrao) | look_stub (rodada 2)")
    p.add_argument("--res", type=int, default=1920)
    p.add_argument("--samples", type=int, default=256)
    p.add_argument("--el", type=float, default=motion.CAM_EL_BASE)
    p.add_argument("--framing", default="film", choices=sorted(motion.FRAMING),
                   help="film = 36%% / centro y 0,51 (passa nas zonas calmas); v2 = enquadramento dos style frames")
    p.add_argument("--look-cfg", default="", help="sobrepoe chaves do DEFAULTS do look (so look_A), ex.: craq=0.02,peel=0.2")
    p.add_argument("--no-save", action="store_true")
    p.add_argument("--no-review-copy", action="store_true")
    p.add_argument("--fast", action="store_true", help="iteracao (iter_r5.py): pula os auto-testes de emenda/envelope e nao salva")
    return p.parse_args(common.script_args())


# ----------------------------------------------------------------------------- chaves LINEAR em lote
def key_linear(owner, prop, anim_id, data_path, frames, values, index=-1):
    """Cria a curva pelo keyframe_insert (o 5.x monta acao/slot/channelbag) e troca os pontos em lote."""
    if index >= 0:
        owner.keyframe_insert(prop, index=index, frame=float(frames[0]))
    else:
        owner.keyframe_insert(prop, frame=float(frames[0]))
    ad = anim_id.animation_data
    cb = anim_utils.action_get_channelbag_for_slot(ad.action, ad.action_slot)
    fc = cb.fcurves.find(data_path, index=max(index, 0))
    if fc is None:
        raise RuntimeError("curva nao encontrada: %s[%d] em %s" % (data_path, index, anim_id.name))
    fc.keyframe_points.clear()
    fc.keyframe_points.add(len(frames))
    co = np.empty(2 * len(frames))
    co[0::2] = frames
    co[1::2] = values
    fc.keyframe_points.foreach_set("co", co.tolist())
    for kp in fc.keyframe_points:
        kp.interpolation = "LINEAR"
        kp.handle_left_type = kp.handle_right_type = "VECTOR"
    fc.extrapolation = "CONSTANT"
    fc.update()
    return fc


# ----------------------------------------------------------------------------- cena
def build_geometry(scene, look=None, dot_variant=None):
    meshes, rings, info = {}, {}, {}
    for key in ("tl", "tr"):
        me, inf = v2.build_station_mesh(key)
        me.name = "estacao_" + key
        meshes[key], info[key] = me, inf
        rme = v2.build_ring_mesh(key)
        rme.name = "anel_" + key
        rings[key] = rme
    st, rq = {}, {}
    for key, sd in motion.STATIONS.items():
        ob = bpy.data.objects.new("estacao_" + sd["name"], meshes[sd["mesh"]])
        scene.collection.objects.link(ob)
        ob.rotation_mode = "QUATERNION"
        ob.location = (0.0, 0.0, motion.STATION_Z)
        ob.rotation_quaternion = motion.rot_quaternion(sd["rest_rot"])
        ob.pass_index = sd["idx"]
        ob["key"] = key
        ob["svg_path_id"] = sd["path"]
        ob["svg_opacity"] = markgeo.PATHS[sd["path"]][1]
        ob["station"] = sd["name"]
        ob["twin"] = motion.PERMUTATION[key]
        ob["role"] = "MARK"
        q = motion.RING_QUARTER[key]
        r = bpy.data.objects.new("anel_" + q + "_" + sd["name"], rings[sd["mesh"]])
        scene.collection.objects.link(r)
        r.parent = ob
        r.pass_index = v2.IDX_RING
        r["role"] = "RING"
        r["quarter"] = q
        r["carrier"] = key
        st[key], rq[key] = ob, r
    dot_me = None
    if look is not None and hasattr(look, "build_dot_mesh"):
        variant = dot_variant or getattr(look, "DEFAULTS", {}).get("dot", "a")
        dot_me = look.build_dot_mesh(variant)          # perfil do ponto decidido no look (06 P0-1)
    dot = bpy.data.objects.new("ponto_mesa", dot_me or v2.build_dot_mesh())
    scene["dot_variant"] = variant if dot_me is not None else "v2"
    scene.collection.objects.link(dot)
    dot.pass_index = v2.IDX_DOT
    dot["role"] = "TABLE"
    fl_me = v2.mesh_from("piso", [(-4, -4, 0), (4, -4, 0), (4, 4, 0), (-4, 4, 0)], [[0, 1, 2, 3]])
    floor = bpy.data.objects.new("basalto", fl_me)
    scene.collection.objects.link(floor)
    floor.pass_index = v2.IDX_FLOOR
    floor["role"] = "STATIC"
    return st, rq, dot, floor, info


def build_camera(scene, el_base, framing):
    fr = motion.FRAMING[framing]
    motion.CAM_DIST = fr["dist"]
    cd = bpy.data.cameras.new("cam")
    cd.lens = 85.0
    cd.sensor_width = 36.0
    cd.sensor_fit = "HORIZONTAL"
    cd.shift_x = fr["shift_x"]
    cd.shift_y = fr["shift_y"]
    cd.clip_start = 0.05
    cd.clip_end = 20.0
    cd.dof.use_dof = True
    cd.dof.aperture_fstop = 4.5
    cd.dof.aperture_blades = 9
    cam = bpy.data.objects.new("camera", cd)
    scene.collection.objects.link(cam)
    cam.rotation_mode = "XYZ"
    cam["role"] = "CAMERA"
    scene.camera = cam
    st0 = motion.motion_state(1)
    cam.location = motion.camera_location(st0, el_base)
    tgt = Vector(motion.CAM_TGT)
    cam.rotation_euler = (tgt - cam.location).to_track_quat("-Z", "Y").to_euler()
    return cam


def configure_render(scene, res, samples):
    """Mesmos ajustes do prancha_A_v2.configure_render (menos dispositivo: preferencia nao vai no .blend)."""
    scene.render.engine = "CYCLES"
    scene.render.resolution_x = scene.render.resolution_y = res
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.render.use_persistent_data = False
    scene.render.use_motion_blur = True
    scene.render.motion_blur_shutter = 0.5
    scene.render.motion_blur_position = "CENTER"
    cy = scene.cycles
    cy.device = "GPU"
    cy.samples = samples
    cy.use_adaptive_sampling = True
    cy.adaptive_threshold = 0.01
    cy.use_denoising = True
    cy.denoiser = "OPENIMAGEDENOISE"
    cy.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    cy.denoising_prefilter = "ACCURATE"
    cy.denoising_quality = "HIGH"
    cy.denoising_use_gpu = True
    cy.seed = 0
    cy.use_animated_seed = False
    cy.use_light_tree = True
    cy.max_bounces = 12
    cy.diffuse_bounces = 4
    cy.glossy_bounces = 6
    cy.transmission_bounces = 8
    cy.transparent_max_bounces = 8
    cy.volume_bounces = 0
    cy.sample_clamp_indirect = float(CLAMP_INDIRECT)
    cy.blur_glossy = float(BLUR_GLOSSY)
    cy.caustics_reflective = False
    cy.caustics_refractive = False
    cy.filter_width = 1.5
    scene.render.dither_intensity = 1.0
    ims = scene.render.image_settings
    ims.file_format = "PNG"
    ims.color_mode = "RGB"
    ims.color_depth = "8"
    ims.compression = 15
    scene.render.use_file_extension = True


def write_keys(scene, st, cam, dot, look_out, el_base):
    frames = np.arange(motion.KEY_FIRST, motion.KEY_LAST + 1, dtype=np.float64)
    states = [motion.motion_state(f) for f in frames]
    # estacoes
    for key, ob in st.items():
        poses = [motion.station_pose(key, s) for s in states]
        xs = np.array([p[0][0] for p in poses])
        ys = np.array([p[0][1] for p in poses])
        qs = np.array([motion.rot_quaternion(p[1]) for p in poses])
        key_linear(ob, "location", ob, "location", frames, xs, 0)
        key_linear(ob, "location", ob, "location", frames, ys, 1)
        key_linear(ob, "rotation_quaternion", ob, "rotation_quaternion", frames, qs[:, 0], 0)
        key_linear(ob, "rotation_quaternion", ob, "rotation_quaternion", frames, qs[:, 3], 3)
    # camera: posicao, rotacao (euler compativel quadro a quadro) e foco no topo do ponto
    tgt = Vector(motion.CAM_TGT)
    dz = common.mesh_local_verts(dot.data)[:, 2].max()
    focus_pt = Vector((0.0, 0.0, float(dz)))
    locs, rots, foc = [], [], []
    prev = None
    for s in states:
        loc = Vector(motion.camera_location(s, el_base))
        q = (tgt - loc).to_track_quat("-Z", "Y")
        e = q.to_euler("XYZ", prev) if prev is not None else q.to_euler("XYZ")
        prev = e
        locs.append(loc)
        rots.append(e)
        foc.append((focus_pt - loc).length)
    for i in range(3):
        key_linear(cam, "location", cam, "location", frames, np.array([l[i] for l in locs]), i)
        key_linear(cam, "rotation_euler", cam, "rotation_euler", frames, np.array([r[i] for r in rots]), i)
    key_linear(cam.data.dof, "focus_distance", cam.data, "dof.focus_distance", frames, np.array(foc))
    look_mod = look_out.get("_module")
    if look_mod is not None and hasattr(look_mod, "drive") and not look_out.get("anim"):
        return key_from_drive(look_mod, look_out, frames, states), float(dz)
    # luz animada: energia = base do look * nivel(f)
    shape = look_out.get("light_shape") or motion.LIGHT_SHAPE
    levels = [motion.light_levels(s, shape) for s in states]
    anim = dict(look_out.get("anim") or {})
    for ob in scene.objects:                       # convencao: luz com ob["anim"]
        if ob.type == "LIGHT" and ob.get("anim") in ("lantern", "leak") and ob["anim"] not in anim:
            anim[ob["anim"]] = (ob, ob.data.energy)
    keyed = {}
    for name in ("lantern", "leak"):
        if name in anim:
            ob, base = anim[name]
            ob["anim"] = name
            vals = np.array([base * lv[name] for lv in levels])
            key_linear(ob.data, "energy", ob.data, "energy", frames, vals)
            keyed[name] = {"light": ob.name, "base": base, "min": float(vals.min()), "max": float(vals.max())}
    if "dot_emission" in anim:
        sock, base = anim["dot_emission"]
        nt = sock.id_data
        path = sock.path_from_id("default_value")
        vals = np.array([base * lv["dot_emission"] for lv in levels])
        key_linear(sock, "default_value", nt, path, frames, vals)
        keyed["dot_emission"] = {"path": path, "base": base, "min": float(vals.min()), "max": float(vals.max())}
    return keyed, float(dz)


def key_from_drive(look_mod, look_out, frames, states):
    """Contrato do look_A: drive(look, aberto, respiracao) muda energias/emissao na hora. O build chama o
    drive do proprio look em cada quadro (0..542) e grava o que ele produziu como chaves LINEAR: a forma
    no tempo e a do look, sem reescrever formula nenhuma aqui."""
    L = look_out.get("lights", {})
    lan, leak = L.get("lantern"), L.get("leak")
    em = look_out.get("dot_emission_node")
    cue = look_out.get("card_cue_node")          # rodada 4: clique de luz (nivel da faixa dos esmaltados)
    seq = {"lantern": [], "leak": [], "dot_emission": [], "card_cue": []}
    import inspect
    takes_state = "state" in inspect.signature(look_mod.drive).parameters
    for s in states:
        if takes_state:
            look_mod.drive(look_out, motion.open_fraction(s), s["lantern"], state=s)
        else:
            look_mod.drive(look_out, motion.open_fraction(s), s["lantern"])
        if lan is not None:
            seq["lantern"].append(lan.data.energy)
        if leak is not None:
            seq["leak"].append(leak.data.energy)
        if em is not None:
            seq["dot_emission"].append(em.outputs[0].default_value)
        if cue is not None:
            seq["card_cue"].append(cue.outputs[0].default_value)
    keyed = {"mode": "drive() do look"}
    for name, ob in (("lantern", lan), ("leak", leak)):
        if ob is None:
            continue
        ob["anim"] = name
        vals = np.array(seq[name])
        key_linear(ob.data, "energy", ob.data, "energy", frames, vals)
        keyed[name] = {"light": ob.name, "min": float(vals.min()), "max": float(vals.max())}
    if em is not None:
        vals = np.array(seq["dot_emission"])
        sock = em.outputs[0]
        path = sock.path_from_id("default_value")
        key_linear(sock, "default_value", sock.id_data, path, frames, vals)
        keyed["dot_emission"] = {"path": path, "min": float(vals.min()), "max": float(vals.max())}
    if cue is not None:
        vals = np.array(seq["card_cue"])
        sock = cue.outputs[0]
        path = sock.path_from_id("default_value")
        key_linear(sock, "default_value", sock.id_data, path, frames, vals)
        ramp = [int(f) for f, a, b in zip(frames[1:], vals[:-1], vals[1:]) if abs(b - a) > 1e-4]
        keyed["card_cue"] = {"path": path, "min": float(vals.min()), "max": float(vals.max()),
                             "changes_in_frames": [ramp[0], ramp[-1]] if ramp else None}
    return keyed


def grade_params_for(look_mod, look_out):
    """Parametros da gradacao: o dict 'grade' do look, ou as constantes do look_A (SHADOW_L, FLOOR_HEX e
    look/exposicao do cfg) traduzidas para o grade.py; None = o do v2."""
    if look_out.get("grade"):
        return look_out["grade"]
    p = {}
    if hasattr(look_mod, "SHADOW_L"):
        p["desat_below"] = float(look_mod.SHADOW_L)
    if hasattr(look_mod, "FLOOR_HEX"):
        p["floor_hex"] = look_mod.FLOOR_HEX
    cfg = look_out.get("cfg") or {}
    if "look" in cfg:
        p["look"] = cfg["look"]
    if "exposure" in cfg:
        p["exposure"] = float(cfg["exposure"])
    return p or None


def crosscheck_v2():
    """A coreografia do filme x prancha_A_v2.motion_state, quadro a quadro (1..541)."""
    worst = {"offset_cm": 0.0, "lantern": 0.0, "cam_dev": 0.0, "rot_deg": 0.0}
    for f in range(1, motion.ENDPOINT + 1):
        a, b = motion.motion_state(f), v2.motion_state(f)
        worst["offset_cm"] = max(worst["offset_cm"], max(abs(a["offset_cm"][k] - b["offset_cm"][k]) for k in a["offset_cm"]))
        worst["lantern"] = max(worst["lantern"], abs(a["lantern"] - b["lantern"]))
        worst["cam_dev"] = max(worst["cam_dev"], abs(a["cam_dev"] - b["cam_dev"]))
        worst["rot_deg"] = max(worst["rot_deg"], abs(a["rot_deg"] - b["rot_deg"]))
    worst["identical_except_rotation"] = worst["offset_cm"] == 0 and worst["lantern"] == 0 and worst["cam_dev"] == 0
    worst["rotation_note"] = "giro = senoide exata (01: 'senoidal', 29,8 graus/s); v2 usa o bezier CSS (30,08 graus/s > teto)"
    return worst


def main():
    a = parse_args()
    out_dir = os.path.abspath(a.out_dir)
    os.makedirs(out_dir, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.name = "giro"
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    scene.render.fps = motion.FPS
    scene.render.fps_base = 1.0
    scene.frame_start, scene.frame_end = 1, motion.FRAMES
    scene.frame_current = 1

    look = importlib.import_module(a.look)
    global CLAMP_INDIRECT
    CLAMP_INDIRECT = getattr(look, "DEFAULTS", {}).get("clamp_indirect", 10.0)
    pre_cfg = dict(kv.split("=", 1) for kv in a.look_cfg.split(",") if kv)
    if "clamp_indirect" in pre_cfg:
        CLAMP_INDIRECT = float(pre_cfg["clamp_indirect"])
    global BLUR_GLOSSY
    BLUR_GLOSSY = float(pre_cfg.get("blur_glossy", getattr(look, "DEFAULTS", {}).get("blur_glossy", 0.5)))
    st, rq, dot, floor, info = build_geometry(scene, look, pre_cfg.get("dot"))
    cam = build_camera(scene, a.el, a.framing)
    az0, el0, d0 = motion.camera_pose(0.0, a.el)
    objs = {"stations": st, "rings": rq, "dot": dot, "floor": floor, "camera": cam, "station_info": info,
            "rest": {"cam_az": az0, "cam_el": el0, "cam_dist": d0, "target": motion.CAM_TGT}}
    t_look = time.time()
    look_cfg = {}
    for kv in (x for x in a.look_cfg.split(",") if x):
        k, v = kv.split("=", 1)
        try:
            look_cfg[k] = float(v)
        except ValueError:
            look_cfg[k] = v
    look_out = (look.apply_look(scene, objs, look_cfg) if look_cfg else look.apply_look(scene, objs)) or {}
    look_out["_module"] = look
    t_look = time.time() - t_look
    # o look pode ter trocado a malha do ponto/estacoes: os gemeos tem de continuar juntos
    if st["tl"].data != st["br"].data or st["tr"].data != st["bl"].data:
        raise RuntimeError("o look separou as malhas dos gemeos de 180 graus")
    configure_render(scene, a.res, a.samples)
    grade_fn = getattr(look, "apply_grade", None)
    grade_params = None
    if grade_fn:
        grade_fn(scene)
    else:
        grade_params = grade_params_for(look, look_out)
        grade.apply_grade(scene, grade_params)
    keyed, dot_top = write_keys(scene, st, cam, dot, look_out, a.el)
    scene.frame_set(1)

    # auto-teste antes de salvar (o validate refaz tudo a partir do .blend salvo)
    import checks
    if a.fast:
        T_FAST = round(time.time() - T0, 2)
        print("FILM_BUILD_FAST", json_dump({"keyed": keyed, "seconds": T_FAST}))
        return
    seam = checks.seam_report(scene)
    env = checks.envelope_and_speed(scene)
    fp_hash, _ = common.scene_fingerprint(scene)
    blend = os.path.join(out_dir, common.BLEND_NAME)
    if not a.no_save:
        bpy.ops.wm.save_as_mainfile(filepath=blend, compress=True)
    blend_sha = common.sha256_file(blend) if not a.no_save else None

    bbox = env["envelope_bbox"]
    manifest = {
        "title": "MaWall · Restaurant OS · login · A Giro (a meia-volta da operacao)",
        "concept": "A-giro",
        "delivery_profile": "mark-30fps-18s",
        "fps": motion.FPS,
        "frames": motion.FRAMES,
        "endpoint": motion.ENDPOINT,
        "duration_seconds": motion.FRAMES / motion.FPS,
        "resolution": [a.res, a.res],
        "loop_transform_error": seam["loop_transform_error"],
        "loop_permutation": {**{"estacao_" + motion.STATIONS[k]["name"]: "estacao_" + motion.STATIONS[v]["name"]
                                for k, v in motion.PERMUTATION.items()}, **motion.RING_PERMUTATION},
        "editable_project": common.BLEND_NAME,
        "motion_rois": {"mark": [max(0.0, bbox[0]), max(0.0, bbox[1]), min(1.0, bbox[2]), min(1.0, bbox[3])]},
        "composition_rois": {k: list(v) for k, v in checks.CALM_ZONES.items()},
        "look_module": a.look,
        "look_cfg_overrides": look_cfg,
        "framing": {"name": a.framing, **motion.FRAMING[a.framing]},
        "render": {"engine": "CYCLES", "samples": a.samples, "motion_blur": {"shutter": 0.5, "position": "CENTER"},
                   "denoiser": "OPENIMAGEDENOISE", "seed": 0, "animated_seed": False},
        "assets": "Geometria, materiais, luz e animacao procedurais; nenhum asset externo.",
    }
    report = {
        "blender_version": bpy.app.version_string,
        "blend": blend, "blend_sha256": blend_sha,
        "fingerprint": fp_hash,
        "brandmark_sha256": common.sha256_file(common.BRANDMARK) if os.path.isfile(common.BRANDMARK) else None,
        "scripts_sha256": common.scripts_sha(),
        "look": {"module": a.look, "file": getattr(look, "__file__", None), "notes": look_out.get("notes"),
                 "cfg_overrides": look_cfg,
                 "seconds": round(t_look, 2), "grade_params": grade_params,
                 "dot_mesh": "look.build_dot_mesh" if hasattr(look, "build_dot_mesh") else "prancha_A_v2.build_dot_mesh"},
        "framing": {"name": a.framing, **motion.FRAMING[a.framing]},
        "keyed": keyed, "dot_top_m": dot_top,
        "key_range": [motion.KEY_FIRST, motion.KEY_LAST], "interpolation": "LINEAR",
        "objects": len(scene.objects), "meshes": {m.name: [len(m.vertices), len(m.polygons)] for m in bpy.data.meshes},
        "crosscheck_v2_motion": crosscheck_v2(),
        "seam_selfcheck": {k: seam[k] for k in ("loop_transform_error", "velocity_continuous", "pairs",
                                                "same_object_error_for_reference")},
        "envelope_selfcheck": {k: env[k] for k in ("envelope_bbox", "calm_zone_intrusions", "speed")},
        "seconds": round(time.time() - T0, 2),
    }
    if not a.no_save:
        common.write_json(os.path.join(out_dir, "scene-manifest.json"), manifest)
        common.write_json(os.path.join(out_dir, "build-report.json"), report)
        if not a.no_review_copy:
            common.write_json(os.path.join(common.REVIEW_OUT, "scene-manifest.json"), manifest)
            common.write_json(os.path.join(common.REVIEW_OUT, "build-report.json"), report)
    print("FILM_BUILD", json_dump({"blend": blend, "sha": blend_sha, "fingerprint": fp_hash,
                                   "loop_transform_error": seam["loop_transform_error"],
                                   "envelope": bbox, "speed": env["speed"], "keyed": keyed,
                                   "seconds": report["seconds"]}))


def json_dump(o):
    import json
    return json.dumps(o, indent=1, default=float)


if __name__ == "__main__":
    main()
