"""Medidas sobre a cena VIVA (dentro do Blender), usadas pelo build (auto-teste) e pelo validate.

Tudo aqui so le a cena: muda o quadro corrente e nada mais.
"""
import math

import bpy
import numpy as np
from bpy_extras import anim_utils

import common
import motion

SUBFRAMES = (0.0, 0.25, 0.5, 0.75)
# 01 sec. 0: zonas calmas e zona do sujeito (coordenadas normalizadas, origem no topo-esquerdo)
CALM_ZONES = {
    "brand_top_left": (0.0, 0.0, 0.40, 0.34),
    "copy_bottom_left": (0.0, 0.77, 0.52, 1.0),
    "control_top_right": (0.86, 0.0, 1.0, 0.16),
}
SUBJECT_ZONE = (0.30, 0.29, 0.85, 0.78)
MOBILE_BAND = (0.0, 0.20, 1.0, 0.81)          # recorte do encoder + cover 390x240 (01 sec. 0)
NARROW_821 = (0.20, 0.0, 0.70, 1.0)           # janela de 821 px (so informativo; P2-12)
SPEED_CAP_PX_S_2048 = 320.0                   # 01 sec. 3.6
ROT_CAP_DEG_S = 30.0
LUM_RATE_CAP = 0.10                           # 10 % por segundo
LUM_AREA_CAP = 0.02                           # em area > 2 % do quadro


# ----------------------------------------------------------------------------- achar as pecas
def collect(scene):
    st, rings, other = {}, {}, {}
    for ob in scene.objects:
        role = ob.get("role")
        if role == "MARK" and "key" in ob:
            st[ob["key"]] = ob
        elif role == "RING" and "quarter" in ob:
            rings[ob["quarter"]] = ob
        elif role == "TABLE":
            other["dot"] = ob
        elif role == "STATIC" and ob.type == "MESH":
            other["floor"] = ob
    anim_lights = {ob["anim"]: ob for ob in scene.objects if ob.type == "LIGHT" and "anim" in ob}
    return st, rings, other, anim_lights


def fcurves_of(idblock):
    ad = getattr(idblock, "animation_data", None)
    if ad is None or ad.action is None:
        return []
    cb = anim_utils.action_get_channelbag_for_slot(ad.action, ad.action_slot)
    return list(cb.fcurves) if cb else []


def animated_scalars(scene):
    """Valores animados que nao sao matrizes: energias, emissao do ponto, foco. (nome -> idblock, fcurve)."""
    out = {}
    for L in bpy.data.lights:
        for fc in fcurves_of(L):
            out["light:%s:%s" % (L.name, fc.data_path)] = (L, fc)
    for m in bpy.data.materials:
        if m.node_tree:
            for fc in fcurves_of(m.node_tree):
                out["mat:%s:%s" % (m.name, fc.data_path)] = (m.node_tree, fc)
    for c in bpy.data.cameras:
        for fc in fcurves_of(c):
            out["cam:%s:%s[%d]" % (c.name, fc.data_path, fc.array_index)] = (c, fc)
    if scene.world and scene.world.node_tree:
        for fc in fcurves_of(scene.world.node_tree):
            out["world:%s" % fc.data_path] = (scene.world.node_tree, fc)
    return out


def set_frame(scene, f):
    i = math.floor(f)
    scene.frame_set(int(i), subframe=float(f - i))


def snapshot(scene, st, rings, cam):
    d = {}
    for k, ob in st.items():
        d["st:" + k] = np.array(ob.matrix_world)
    for q, ob in rings.items():
        d["ring:" + q] = np.array(ob.matrix_world)
    d["camera"] = np.array(cam.matrix_world)
    return d


# ----------------------------------------------------------------------------- emenda por permutacao
def seam_report(scene, pairs=((541.0, 1.0), (540.75, 0.75), (541.25, 1.25), (540.5, 0.5), (542.0, 2.0))):
    st, rings, other, _ = collect(scene)
    cam = scene.camera
    scal = animated_scalars(scene)
    keep = scene.frame_current
    rows = []
    worst = 0.0
    worst_same_object = 0.0
    for fe, fs in pairs:
        set_frame(scene, fe)
        A = snapshot(scene, st, rings, cam)
        sa = {k: fc.evaluate(fe) for k, (_, fc) in scal.items()}
        set_frame(scene, fs)
        B = snapshot(scene, st, rings, cam)
        sb = {k: fc.evaluate(fs) for k, (_, fc) in scal.items()}
        e_st = max(np.abs(A["st:" + k] - B["st:" + motion.PERMUTATION[k]]).max() for k in st)
        e_ring = max(np.abs(A["ring:" + q] - B["ring:" + motion.RING_PERMUTATION[q]]).max() for q in rings)
        e_cam = np.abs(A["camera"] - B["camera"]).max()
        e_scal = {k: abs(sa[k] - sb[k]) / max(abs(sb[k]), 1e-9) for k in sa}
        same = max(np.abs(A["st:" + k] - B["st:" + k]).max() for k in st)
        e = max(e_st, e_ring, e_cam)
        worst = max(worst, e)
        worst_same_object = max(worst_same_object, same)
        rows.append({"end": fe, "start": fs, "stations_perm": float(e_st), "rings_perm": float(e_ring),
                     "camera": float(e_cam), "scalars_rel_max": float(max(e_scal.values()) if e_scal else 0.0),
                     "stations_same_object_for_reference": float(same)})
    # continuidade de velocidade: 2a diferenca atravessando a emenda x a maior 2a diferenca interna
    seq = {}
    for f in range(0, motion.KEY_LAST + 1):
        set_frame(scene, f)
        s = snapshot(scene, st, rings, cam)
        for k, v in s.items():
            seq.setdefault(k, {})[f] = v
    def second(name, f0, f1, f2, n0=None, n2=None):
        a = seq[n0 or name][f0]
        b = seq[name][f1]
        c = seq[n2 or name][f2]
        return float(np.abs(c - 2 * b + a).max())
    jumps = {}
    for name in seq:
        interior = max(second(name, f - 1, f, f + 1) for f in range(2, motion.FRAMES))
        if name.startswith("st:"):
            k = name[3:]
            nxt = "st:" + motion.PERMUTATION[k]
        elif name.startswith("ring:"):
            q = name[5:]
            nxt = "ring:" + motion.RING_PERMUTATION[q]
        else:
            nxt = name
        at_seam = second(name, motion.FRAMES, motion.ENDPOINT, 2, n2=nxt)
        jumps[name] = {"seam": at_seam, "interior_max": interior}
    scene.frame_set(keep)
    seam_vel_ok = all(v["seam"] <= max(v["interior_max"] * 1.5, 1e-7) for v in jumps.values())
    return {"loop_transform_error": float(worst), "pairs": rows, "velocity_second_difference": jumps,
            "velocity_continuous": bool(seam_vel_ok),
            "same_object_error_for_reference": float(worst_same_object)}


# ----------------------------------------------------------------------------- envelope e velocidade
def _verts_cache(st, rings, other, ring_stride=3):
    cache = {}
    for k, ob in st.items():
        cache["st:" + k] = (ob, common.mesh_local_verts(ob.data))
    for q, ob in rings.items():
        cache["ring:" + q] = (ob, common.mesh_local_verts(ob.data)[::ring_stride])
    if "dot" in other:
        cache["dot"] = (other["dot"], common.mesh_local_verts(other["dot"].data)[::2])
    return cache


def _floor_grid():
    xs = np.linspace(-1.2, 1.2, 49)
    X, Y = np.meshgrid(xs, xs)
    return np.stack([X.ravel(), Y.ravel(), np.zeros(X.size)], axis=1)


def envelope_and_speed(scene, master=2048.0):
    st, rings, other, _ = collect(scene)
    cache = _verts_cache(st, rings, other)
    floor = _floor_grid()
    keep = scene.frame_current
    samples = [f + s for f in range(1, motion.ENDPOINT) for s in SUBFRAMES] + [float(motion.ENDPOINT)]
    zone_hits = {z: {"max_frac": 0.0, "frames": []} for z in CALM_ZONES}
    bbox = [1e9, 1e9, -1e9, -1e9]
    outside_subject = {"count": 0, "worst": 0.0, "frames": []}
    outside_mobile = {"count": 0, "frames": []}
    narrow = [1e9, -1e9]
    prev = None
    speed = {"mark_px_s_2048": 0.0, "at": None, "floor_px_s_2048": 0.0, "floor_at": None}
    per_frame_bbox = []
    for f in samples:
        set_frame(scene, f)
        proj = common.camera_projector(scene)
        pts = [common.world_verts(ob, loc) for ob, loc in cache.values()]
        P = np.vstack(pts)
        uv, w = proj(P)
        fv = proj(floor)[0]
        x0, y0 = uv.min(axis=0)
        x1, y1 = uv.max(axis=0)
        per_frame_bbox.append([f, float(x0), float(y0), float(x1), float(y1)])
        bbox = [min(bbox[0], x0), min(bbox[1], y0), max(bbox[2], x1), max(bbox[3], y1)]
        for z, (a, b, c, d) in CALM_ZONES.items():
            inside = (uv[:, 0] > a) & (uv[:, 0] < c) & (uv[:, 1] > b) & (uv[:, 1] < d)
            frac = float(inside.mean())
            if frac > 0:
                zone_hits[z]["frames"].append(f)
                zone_hits[z]["max_frac"] = max(zone_hits[z]["max_frac"], frac)
        sx0, sy0, sx1, sy1 = SUBJECT_ZONE
        out_s = (uv[:, 0] < sx0) | (uv[:, 0] > sx1) | (uv[:, 1] < sy0) | (uv[:, 1] > sy1)
        if out_s.any():
            outside_subject["count"] += 1
            outside_subject["frames"].append(f)
            d = max(sx0 - x0, x1 - sx1, sy0 - y0, y1 - sy1)
            outside_subject["worst"] = max(outside_subject["worst"], float(d))
        my0, my1 = MOBILE_BAND[1], MOBILE_BAND[3]
        if (uv[:, 1] < my0).any() or (uv[:, 1] > my1).any():
            outside_mobile["count"] += 1
            outside_mobile["frames"].append(f)
        narrow = [min(narrow[0], x0), max(narrow[1], x1)]
        if prev is not None:
            dt = (f - prev[0]) / motion.FPS
            v = np.linalg.norm(uv - prev[1], axis=1) * master / dt
            vf = np.linalg.norm(fv - prev[2], axis=1) * master / dt
            i = int(np.argmax(v))
            if v[i] > speed["mark_px_s_2048"]:
                speed["mark_px_s_2048"] = float(v[i])
                speed["at"] = f
            if vf.max() > speed["floor_px_s_2048"]:
                speed["floor_px_s_2048"] = float(vf.max())
                speed["floor_at"] = f
        prev = (f, uv, fv)
    scene.frame_set(keep)
    for z in zone_hits:
        fr = zone_hits[z]["frames"]
        zone_hits[z]["n_samples"] = len(fr)
        zone_hits[z]["frames"] = fr[:12]
    outside_subject["frames"] = outside_subject["frames"][:12]
    outside_mobile["frames"] = outside_mobile["frames"][:12]
    return {
        "samples": len(samples),
        "envelope_bbox": [round(float(v), 4) for v in bbox],
        "calm_zone_intrusions": zone_hits,
        "subject_zone": {"zone": SUBJECT_ZONE, **outside_subject},
        "mobile_band": {"band": MOBILE_BAND, **outside_mobile},
        "narrow_821_info": {"window_x": [NARROW_821[0], NARROW_821[2]], "envelope_x": [round(narrow[0], 4), round(narrow[1], 4)]},
        "speed": speed,
        "per_frame_bbox_every_30": [b for b in per_frame_bbox if abs((b[0] - 1) % 30) < 1e-9],
    }


def rotation_and_rest(scene):
    """Teto de rotacao pelas chaves, inicio dos movimentos na grade de 0,5 s, repouso de 3,5 s na emenda,
    nada de quique (aberturas em 0..3,5 cm, giro monotono 0..180)."""
    st, rings, other, _ = collect(scene)
    keep = scene.frame_current
    rot = {k: [] for k in st}
    loc = {k: [] for k in st}
    for f in range(motion.KEY_FIRST, motion.KEY_LAST + 1):
        scene.frame_set(f)
        for k, ob in st.items():
            M = ob.matrix_world
            rot[k].append(math.atan2(M[1][0], M[0][0]))       # angulo real em Z, qualquer representacao
            loc[k].append(np.array(M.translation[:2]))
    scene.frame_set(keep)
    out = {}
    rates = []
    ths = {}
    for k in st:
        r = np.unwrap(np.array(rot[k]))
        ths[k] = -(r - r[0]) * 180 / math.pi                    # giro horario acumulado, graus
        rates.append(float(np.abs(np.diff(r)).max() * motion.FPS * 180 / math.pi))
    out["rotation_peak_deg_s"] = max(rates)
    out["rotation_ok"] = out["rotation_peak_deg_s"] <= ROT_CAP_DEG_S
    # quique: giro monotono e dentro de 0..180; afastamento dentro de 0..3,5 cm. As chaves sao float32
    # (3,5 cm vira 3,5000002), por isso as folgas de 1e-4.
    th = ths["tl"]
    out["rotation_all_stations_equal"] = float(max(np.abs(ths[k] - th).max() for k in ths))
    out["rotation_range_deg"] = [float(th.min()), float(th.max())]
    out["rotation_monotonic"] = bool((np.diff(th) >= -1e-4).all())
    rad = {k: np.linalg.norm(np.array(loc[k]), axis=1) / motion.CM for k in st}
    out["offset_range_cm"] = [float(min(v.min() for v in rad.values())), float(max(v.max() for v in rad.values()))]
    out["no_overshoot"] = bool(out["rotation_monotonic"] and out["rotation_range_deg"][0] >= -1e-4
                               and out["rotation_range_deg"][1] <= 180 + 1e-4 and out["offset_range_cm"][1] <= motion.OPEN_CM + 1e-4
                               and out["rotation_all_stations_equal"] < 1e-3)
    # inicio dos movimentos (ultimo quadro ainda parado) na grade de 15 quadros
    frames = np.arange(motion.KEY_FIRST, motion.KEY_LAST + 1)
    onsets = {}
    for k in st:
        moving = rad[k] > 1e-5
        idx = np.nonzero(moving)[0]
        onsets["open_" + k] = int(frames[idx[0]] - 1) if idx.size else None
        # fechamento: primeiro quadro em que o afastamento comeca a diminuir
        dr = np.diff(rad[k])
        dec = np.nonzero(dr < -1e-5)[0]
        onsets["close_" + k] = int(frames[dec[0]]) if dec.size else None
    th_moving = np.nonzero(np.abs(th) > 1e-4)[0]
    onsets["rotation"] = int(frames[th_moving[0]] - 1) if th_moving.size else None
    out["onsets"] = onsets
    out["onsets_on_half_second_grid"] = all(v is not None and (v - 1) % motion.GRID_FRAMES == 0 for v in onsets.values())
    # repouso atravessando a emenda: 511..541 e 0..76 (01 sec. 3.6/3.7)
    still = [f for f in list(range(511, motion.KEY_LAST + 1)) + list(range(motion.KEY_FIRST, 77))]
    worst = 0.0
    for f in still:
        i = f - motion.KEY_FIRST
        for k in st:
            worst = max(worst, float(rad[k][i]))
    rot_still = max(float(np.abs(np.diff(th[[f - motion.KEY_FIRST for f in range(511, motion.KEY_LAST + 1)]])).max()),
                    float(np.abs(np.diff(th[[f - motion.KEY_FIRST for f in range(motion.KEY_FIRST, 77)]])).max()))
    out["rest_window"] = {"frames": "511..542 e 0..76 (3,5 s atravessando a emenda)", "max_offset_cm": worst,
                          "max_rotation_step_deg": rot_still}
    out["rest_ok"] = worst < 1e-6 and rot_still < 1e-6
    return out


def light_rates_analytic(scene):
    """|d ln E/dt| maximo de cada valor animado de luz/emissao (so informativo: o teto do 01 e de
    luminancia na imagem, medido pela sonda de luz do validate)."""
    out = {}
    for name, (_, fc) in animated_scalars(scene).items():
        if name.startswith("cam:"):
            continue
        vals = np.array([fc.evaluate(f) for f in np.arange(1, motion.ENDPOINT + 0.001, 0.25)])
        if (vals <= 0).any():
            out[name] = {"min": float(vals.min()), "max": float(vals.max())}
            continue
        r = np.abs(np.diff(np.log(vals))) * motion.FPS * 4
        out[name] = {"peak_dlnE_dt": round(float(r.max()), 4), "min": round(float(vals.min()), 5),
                     "max": round(float(vals.max()), 5)}
    return out


# ----------------------------------------------------------------------------- gemeos, pegadas
FORBIDDEN_OBJECT_OUTPUTS = {"Random", "Object Index", "Material Index"}


def twins_report(scene):
    st, rings, other, _ = collect(scene)
    problems = []
    for a, b in (("tl", "br"), ("tr", "bl")):
        if st[a].data != st[b].data:
            problems.append("estacoes %s/%s nao compartilham a malha" % (a, b))
        qa, qb = motion.RING_QUARTER[a], motion.RING_QUARTER[b]
        if rings[qa].data != rings[qb].data:
            problems.append("quartos %s/%s nao compartilham a malha" % (qa, qb))
        ma = [s.material for s in st[a].material_slots]
        mb = [s.material for s in st[b].material_slots]
        if ma != mb:
            problems.append("materiais diferentes em %s/%s" % (a, b))
        if st[a].modifiers or st[b].modifiers:
            problems.append("modificador vivo em estacao (%s/%s)" % (a, b))
    # nos que dariam valor diferente por objeto
    for m in bpy.data.materials:
        if not m.node_tree:
            continue
        for n in m.node_tree.nodes:
            if n.bl_idname == "ShaderNodeObjectInfo":
                for o in n.outputs:
                    if o.is_linked and o.name in FORBIDDEN_OBJECT_OUTPUTS:
                        problems.append("material %s usa Object Info/%s" % (m.name, o.name))
            if n.bl_idname == "ShaderNodeAttribute" and n.attribute_type in ("OBJECT", "INSTANCER") and any(o.is_linked for o in n.outputs):
                problems.append("material %s le atributo de objeto %s" % (m.name, n.attribute_name))
    # light linking: cada colecao contem os dois gemeos ou nenhum
    pairs = [(st["tl"], st["br"]), (st["tr"], st["bl"]), (rings["q0"], rings["q2"]), (rings["q1"], rings["q3"])]
    for c in bpy.data.collections:
        names = set(o.name for o in c.objects)
        for a, b in pairs:
            if (a.name in names) != (b.name in names):
                problems.append("colecao %s tem %s sem o gemeo %s" % (c.name, a.name, b.name))
    for k, ob in st.items():
        ll = ob.light_linking
        if ll.receiver_collection or ll.blocker_collection:
            pass
    return {"ok": not problems, "problems": problems}


def footprint_symmetry():
    out = {}
    for name in ("footprints", "footprint_halo"):
        img = bpy.data.images.get(name)
        if img is None:
            out[name] = None
            continue
        w, h = img.size
        a = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(a)
        a = a.reshape(h, w, 4)[..., 0]
        out[name] = {"size": [w, h], "max_abs_diff_rot180": float(np.abs(a - a[::-1, ::-1]).max()),
                     "max": float(a.max())}
    ok = all(v is not None and v["max_abs_diff_rot180"] <= 1e-5 for v in out.values()) if out else False
    return {"ok": ok, "images": out}
