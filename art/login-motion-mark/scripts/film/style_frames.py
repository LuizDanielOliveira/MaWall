"""Style frames do filme (01 sec. 4) a partir do giro.blend: copia, mede e monta o SF6 - numpy + OpenImageIO.

  py = "C:\\Program Files\\Blender Foundation\\Blender 5.2\\5.2\\python\\bin\\python.exe"
  py style_frames.py --frames-dir render/film/sf1440 --masks render/film/sf1440/masks --sf5 render/film/sf1440/sf5.png
                     [--trail render/film/animatic/cycles] [--out-dir prancha]

Entradas: quadros 1, 181, 293, 496 do filme (render.py --frames 1,181,293,496 --res 1440 --samples 256, com motion
blur e a gradacao do compositor), as mascaras do mask_pass.py no mesmo tamanho e o SF5 do sf5_macro.py.
Saidas (prancha/): film-SF1..SF5.png, film-SF6-*.png (compostos do login: 1920x1080, 1440x900, 1000x800 a 40 % e
60 %, mobile 390x240 / 375x200 / faixa de 140 px, o SF3 com o rastro do giro e as zonas calmas), film-SF6.png
(a prancha do SF6), film-SF-miniaturas.png (32/64/128 px) e film-SF-medidas.json (medir_A_v3 em SF1..SF4).
"""
import argparse
import json
import math
import os
import shutil
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

import folhas_A_v3 as fo  # noqa: E402
try:                                    # rodada 5: o medidor do painel da rodada 4 (v4 + metas da rodada 5)
    import medir_A_v5 as medir_A_v3     # noqa: E402
except ImportError:
    import medir_A_v4 as medir_A_v3     # noqa: E402

SF = {"SF1": 1, "SF2": 181, "SF3": 293, "SF4": 496}
EXTRA = (241, 330, 391, 470, 511)       # quadros de revisao do giro e do encaixe (rodada 5: antes e depois do clique)
COPY = "v5"                             # caixa de texto do login V5 atual (so o h2)
LINE = np.array([0xFF, 0x9A, 0x72]) / 255.0
CALM = {"sup-esq (marca do HTML)": (0.0, 0.0, 0.40, 0.34), "inf-esq (texto)": (0.0, 0.77, 0.52, 1.0),
        "sup-dir (pausa)": (0.86, 0.0, 1.0, 0.16)}


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--frames-dir", required=True)
    p.add_argument("--masks", required=True)
    p.add_argument("--sf5", default=None)
    p.add_argument("--trail", default=os.path.join(common.WORK, "animatic", "cycles"))
    p.add_argument("--out-dir", default=os.path.join(common.ROOT, "prancha"))
    p.add_argument("--mobile-dir", default=None, help="rodada 5: quadros do passe mobile 720x480 (iter_r5.py --framing mobile)")
    return p.parse_args(common.script_args())


def trail_overlay(sf3, trail_dir, step=3, obj_L=0.06):
    """Rastro do giro: uniao das silhuetas da marca (L linear > obj_L: a pedra fica abaixo de 0,03, as pecas acima
    de 0,1) nos quadros 1..540 do animatic (a cada `step`), pintada a 12 % (contorno a 85 %) no tom da linha onde o SF3
    nao tem peca, mais o contorno das zonas calmas do 01 sec. 0 - o envelope do giro passando junto delas."""
    N = sf3.shape[0]
    uni = None
    for f in range(1, 541, step):
        p = os.path.join(trail_dir, "frame_%04d.png" % f)
        if not os.path.isfile(p):
            continue
        m = (fo.s2l(fo.read(p)) @ fo.LUMW > obj_L).astype(np.float64)
        uni = m if uni is None else np.maximum(uni, m)
    out = sf3.copy()
    if uni is not None:
        big = np.clip(fo.resize(np.repeat(uni[..., None], 3, axis=2), N, N)[..., 0], 0, 1)
        cur = (fo.s2l(sf3) @ fo.LUMW > obj_L).astype(np.float64)
        ghost = np.clip(big - cur, 0, 1)
        gy, gx = np.gradient(big)
        edge = np.clip(np.hypot(gx, gy) * 2.5, 0, 1)            # contorno do envelope
        out = fo.over(out, LINE, ghost * 0.12)
        out = fo.over(out, LINE, edge * 0.85)
    for (x0, y0, x1, y1) in CALM.values():
        out = fo.over(out, np.array([0.55, 0.85, 0.65]), fo.outline_mask(N, N, x0 * N + 2, y0 * N + 2, x1 * N - 2, y1 * N - 2, 4, 2.0) * 0.8)
    return out


def board(tiles, out, title, pad=24, bg=fo.BG):
    """tiles: lista de linhas; cada linha = lista de (rotulo, imagem). Escala cada linha para caber em 2400 px."""
    W = 2400
    rows = []
    for line in tiles:
        gap = pad * (len(line) - 1)
        tot = sum(im.shape[1] for _, im in line)
        k = min(1.0, (W - 2 * pad - gap) / tot)
        rows.append([(lab, fo.resize(im, int(im.shape[1] * k), int(im.shape[0] * k)) if k < 1 else im) for lab, im in line])
    H = 70 + sum(max(im.shape[0] for _, im in r) + 50 for r in rows)
    canvas = np.ones((H, W, 3)) * bg
    fo.text(canvas, pad, 22, title, 2)
    y = 70
    for r in rows:
        x = pad
        for lab, im in r:
            fo.paste(canvas, im, x, y)
            fo.text(canvas, x, y + im.shape[0] + 10, lab, 2)
            x += im.shape[1] + pad
        y += max(im.shape[0] for _, im in r) + 50
    fo.write(out, canvas)


def main():
    a = parse_args()
    od = os.path.abspath(a.out_dir)
    rep = {"frames": {}, "files": []}
    paths = {}
    for name, f in SF.items():
        src = os.path.join(a.frames_dir, "frame_%04d.png" % f)
        dst = os.path.join(od, "film-%s.png" % name)
        shutil.copyfile(src, dst)
        paths[name] = dst
        rep["files"].append(dst)
    if a.sf5 and os.path.isfile(a.sf5):
        shutil.copyfile(a.sf5, os.path.join(od, "film-SF5.png"))
        rep["files"].append(os.path.join(od, "film-SF5.png"))
    npz = {n: os.path.join(a.masks, "mask_%04d.npz" % f) for n, f in SF.items()}
    for name in SF:
        kw = {}
        if name != "SF1":
            kw = {"rest": paths["SF1"], "rest_npz": npz["SF1"]}
        m = medir_A_v3.measure(paths[name], npz[name], **kw)
        rep["frames"][name] = {"frame": SF[name], "passed": m["passed"], "passed_r4": m.get("passed_r4"), "r4": m.get("r4"),
                               "passed_r5": m.get("passed_r5"), "r5": m.get("r5"),
                               "checks_r5": [{k: c[k] for k in ("id", "value", "target", "ok")} for c in m.get("checks_r5", [])],
                               "checks_r4": [{k: c[k] for k in ("id", "value", "target", "ok")} for c in m.get("checks_r4", [])],
                               "checks": [{k: c[k] for k in ("id", "value", "target", "ok")} for c in m["checks"]],
                               "calm": m.get("calm"), "corners": {k: m.get(k) for k in ("corner_tl", "corner_bl", "corner_tr", "corner_br", "left_mid")},
                               "blue_px": m.get("blue_px"), "mark_box": m.get("mark_box")}
    for f in EXTRA:
        p = os.path.join(a.frames_dir, "frame_%04d.png" % f)
        z = os.path.join(a.masks, "mask_%04d.npz" % f)
        if os.path.isfile(p) and os.path.isfile(z):
            m = medir_A_v3.measure(p, z, rest=paths["SF1"], rest_npz=npz["SF1"])
            rep["frames"]["F%d" % f] = {"frame": f, "passed": m["passed"], "passed_r4": m.get("passed_r4"), "r4": m.get("r4"),
                                         "passed_r5": m.get("passed_r5"), "r5": m.get("r5"),
                                         "checks_r5": [{k: c[k] for k in ("id", "value", "target", "ok")} for c in m.get("checks_r5", [])],
                                         "checks_r4": [{k: c[k] for k in ("id", "value", "target", "ok")} for c in m.get("checks_r4", [])]}
    # ---------------- SF6
    sf1 = fo.read(paths["SF1"])
    sf3 = fo.read(paths["SF3"])
    vis = {}
    big = {}
    # rodada 5 (lente login): as faixas REAIS do login.css (<= 640 px: 200 px; altura <= 700: 140 px; 240 px so em
    # 641-820), 821 px a 40 % (hoje) e a 62 % (proposta), 1000 px a 60 %
    for W, H, posx, tag in ((1920, 1080, None, "1920x1080"), (1440, 900, None, "1440x900"),
                            (1000, 800, 0.40, "1000x800-pos40"), (1000, 800, 0.60, "1000x800-pos60"),
                            (821, 800, 0.40, "821x800-pos40"), (821, 800, 0.62, "821x800-pos62"),
                            (390, 200, None, "390x200"), (430, 200, None, "430x200"), (375, 140, None, "375x140"),
                            (700, 240, None, "700x240")):
        p = os.path.join(od, "film-SF6-%s.png" % tag)
        if posx == "y45":    # proposta da lente login (CSS fora desta pasta): object-position center 45% em <= 640 px
            vis[tag] = fo.login_composite(sf1, p, W, H, zones=True, copy=COPY, posy=0.45)
        else:
            vis[tag] = fo.login_composite(sf1, p, W, H, zones=True, posx=posx, copy=COPY)
        big[tag] = fo.read(p)
        rep["files"].append(p)
    # colisao com a marca do HTML nas faixas mobile: uniao das mascaras dos quadros de revisao (repouso + giro + encaixe)
    union = None
    for f in [1, 181, 241, 293, 330, 391, 470, 496, 511]:
        z = os.path.join(a.masks, "mask_%04d.npz" % f)
        if os.path.isfile(z):
            idx = np.load(z)["idx"]
            m_ = (idx >= 1) & (idx <= 6)
            union = m_ if union is None else (union | m_)
    rep["mobile_collision_master_crop"] = {}
    for tag in ("390x200", "430x200", "375x140", "700x240"):
        bb = vis[tag].get("brand_box_src")
        if union is not None and bb:
            hh, ww = union.shape
            sub = union[int(bb[1] * hh):int(np.ceil(bb[3] * hh)), int(bb[0] * ww):int(np.ceil(bb[2] * ww))]
            rep["mobile_collision_master_crop"][tag] = {"object_px_in_brand_box_master": int(sub.sum()), "brand_box_src": bb}
    mob = {}
    if a.mobile_dir and os.path.isdir(a.mobile_dir):
        mf = {}
        for f in (1, 241, 263, 293, 345, 470, 496):
            pth = os.path.join(a.mobile_dir, "f%04d.png" % f)
            if os.path.isfile(pth):
                mf[f] = pth
        if 1 in mf:
            m1 = fo.read(mf[1])
            munion = None
            for f in mf:
                z = mf[f][:-4] + ".mask.npz"
                if os.path.isfile(z):
                    idx = np.load(z)["idx"]
                    mm = (idx >= 1) & (idx <= 6)
                    munion = mm if munion is None else (munion | mm)
            rep["mobile_pass"] = {"frames": sorted(mf)}
            for W, H, tag in ((390, 200, "mobile-390x200"), (430, 200, "mobile-430x200"), (375, 140, "mobile-375x140"),
                              (390, 140, "mobile-390x140")):
                p = os.path.join(od, "film-SF6-%s.png" % tag)
                vis[tag] = fo.login_composite(m1, p, W, H, zones=True, copy=COPY)
                big[tag] = fo.read(p)
                rep["files"].append(p)
                bb = vis[tag].get("brand_box_src")
                if munion is not None and bb:
                    hh, ww = munion.shape
                    sub = munion[int(bb[1] * hh):int(np.ceil(bb[3] * hh)), int(bb[0] * ww):int(np.ceil(bb[2] * ww))]
                    ys_, xs_ = np.nonzero(munion)
                    vy0, vy1 = vis[tag]["master_y"]
                    rep["mobile_pass"][tag] = {"object_px_in_brand_box": int(sub.sum()), "brand_box_src": bb,
                                               "envelope_src": [round(xs_.min() / ww, 3), round(ys_.min() / hh, 3),
                                                                round((xs_.max() + 1) / ww, 3), round((ys_.max() + 1) / hh, 3)],
                                               "visible_src_y": [round(vy0, 3), round(vy1, 3)],
                                               "envelope_inside_strip": bool(ys_.min() / hh >= vy0 and (ys_.max() + 1) / hh <= vy1)}
            if 293 in mf:
                p = os.path.join(od, "film-SF6-mobile-390x200-f293.png")
                fo.login_composite(fo.read(mf[293]), p, 390, 200, zones=True, copy=COPY)
                big["mobile-390x200-f293"] = fo.read(p)
                rep["files"].append(p)
            mob = big
    env = trail_overlay(sf3, a.trail)
    p = os.path.join(od, "film-SF6-SF3-envelope-1920x1080.png")
    vis["SF3-envelope"] = fo.login_composite(env, p, 1920, 1080, zones=True, copy=COPY)
    big["SF3-envelope"] = fo.read(p)
    rep["files"].append(p)
    rep["login_visible"] = vis
    board([[("1920X1080 - SF1", big["1920x1080"]), ("1440X900 - SF1", big["1440x900"])],
           [("1000X800 OBJECT-POSITION 40%", big["1000x800-pos40"]), ("1000X800 OBJECT-POSITION 60%", big["1000x800-pos60"]),
            ("SF3 + RASTRO DO GIRO + ZONAS CALMAS", big["SF3-envelope"])],
           [("RECORTE DO MESTRE 390X200 (HOJE)", fo.nearest(big["390x200"], 2)), ("430X200", fo.nearest(big["430x200"], 2)),
            ("375X140 (ALTURA <= 700)", fo.nearest(big["375x140"], 2))]]
          + ([[("PASSE MOBILE 390X200", fo.nearest(mob["mobile-390x200"], 2)), ("PASSE MOBILE 430X200", fo.nearest(mob["mobile-430x200"], 2)),
               ("PASSE MOBILE 375X140", fo.nearest(mob["mobile-375x140"], 2))]] if "mobile-390x200" in mob else []),
          os.path.join(od, "film-SF6.png"), "SF6 - O POSTER DO FILME (QUADRO 1) NO LOGIN, EM TODOS OS TAMANHOS (MOBILE AMPLIADO 2X)")
    rep["files"].append(os.path.join(od, "film-SF6.png"))
    mini = os.path.join(od, "film-SF-miniaturas.png")
    fo.sheet_mini(paths["SF1"], paths["SF2"], npz["SF1"], npz["SF2"], mini, os.path.join(od, "film-SF6-1920x1080.png"))
    rep["files"].append(mini)
    common.write_json(os.path.join(od, "film-SF-medidas.json"), rep)
    common.write_json(os.path.join(common.REVIEW_OUT, "film-SF-medidas.json"), rep)
    for n, r in rep["frames"].items():
        print(n, r["passed"], r.get("passed_r4"), r.get("passed_r5"), [c["id"] for c in r.get("checks_r5", []) if not c["ok"]])
    print("mobile_collision_master_crop", json.dumps(rep.get("mobile_collision_master_crop")))
    print("mobile_pass", json.dumps(rep.get("mobile_pass")))


if __name__ == "__main__":
    main()
