"""Medidor da rodada 5 do conceito A (Giro): o medir_A_v4 + as metas do painel critico da rodada 4.

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\5.2\\python\\bin\\python.exe" medir_A_v5.py \
      <frame.png> <frame.mask.npz> [--json out.json]

measure(png, npz) devolve o dicionario do medir_A_v4 com mais "r5" (numeros) e "checks_r5" (metas do painel da rodada 4).
Onde as tres lentes divergiam, o alvo e a intersecao (ou o meio-termo anotado no "target"):
  esmalte  - corpo FORA da faixa (topo nz > 0,92, L borrado < 0,25): mediana S 0,74-0,80 e V 0,62-0,68 (lente 1),
             dE76 >= 8 contra o CTA #C33C18 na mediana do corpo, S > 0,85 em < 5 % do topo, p95/p05 do corpo >= 1,8;
             ancora #C33C18 so no terco iluminado do corpo (dE76 <= 4: o terco mais claro fora da faixa).
  hierarquia 1/.72 - p50 do topo cru 0,085-0,10 (lente 1) e <= 0,75 x o p50 do corpo esmaltado (lente 1; a lente 2
             pede <= 0,9); matiz do cru 14-17 e S 0,64-0,74 (intersecao 15-18/0,62-0,70 x 13-16/0,70-0,76);
             dL* por peca (media com a faixa) esmaltado - cru 9-13 (lente 2: 9-11); e na miniatura de 64 px da marca a
             diagonal 100 % mais clara que a .72 (razao das medias >= 1,25).
  ponto    - topo sem barra: contraste p99/p50 no topo <= 1,5 e nenhuma reta clara cruzando > 50 % do disco (lente 2);
             brilho do ombro p99,5 0,30-0,42 (lente 1: 0,33-0,40, so nos dois brilhos); media >= 0,8 x o corpo esmaltado
             (lente 2) e mediana <= 0,81 x (lente 1: >= 0,3 EV abaixo); lateral p50 >= 0,02 (lente 1); L > 0,6 <= 0,02 %.
  faixa    - eixo menor/maior <= 0,30 em cada esmaltado (lente 2); as duas bordas nitidas: subida e queda (10-90 %) <=
             0,45 x a largura da faixa (lente 1, traduzido para a imagem).
  anel     - matiz 30-36, S <= 0,55 (lente 2); estria (anel com L > 0,30) 0,05-0,10 % do quadro no repouso (lente 1
             >= 0,05 no f511, <= 0,1; lente 2 0,02-0,06).
  quadro   - L > 0,6 em 0,10-0,30 % (iPhone 0,27 %), nada a 255.
"""
import json
import math
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import medir_A_v3 as m3  # noqa: E402
import medir_A_v4 as m4  # noqa: E402

CTA = "#C33C18"


def lstar(Y):
    Y = np.asarray(Y, dtype=np.float64)
    return np.where(Y > (6 / 29) ** 3, 116 * np.cbrt(Y) - 16, Y * (29 / 3) ** 3)


def band_profile(Lb, sel, xx, yy):
    """Perfil da faixa ao longo do eixo menor: devolve (largura a 50 %, subida 10-90 %, queda 10-90 %) em px."""
    if sel.sum() < 40:
        return None
    X = np.stack([xx[sel], yy[sel]], 1)
    c = X.mean(0)
    C = np.cov((X - c).T)
    ev, evec = np.linalg.eigh(C)
    minor = evec[:, 0]
    return minor, c


def edge_widths(L, top, band, xx, yy):
    pr = band_profile(L, band, xx, yy)
    if pr is None:
        return None
    minor, c = pr
    t = (xx - c[0]) * minor[0] + (yy - c[1]) * minor[1]
    sel = top
    tv, lv = t[sel], L[sel]
    lo_, hi_ = np.percentile(tv, 1), np.percentile(tv, 99)
    nb = int(max(8, (hi_ - lo_)))
    bins = np.linspace(lo_, hi_, nb + 1)
    ib = np.clip(np.digitize(tv, bins) - 1, 0, nb - 1)
    prof = np.array([np.median(lv[ib == i]) if (ib == i).sum() > 3 else np.nan for i in range(nb)])
    ok = ~np.isnan(prof)
    if ok.sum() < 6:
        return None
    centers = 0.5 * (bins[:-1] + bins[1:])
    prof = np.interp(centers, centers[ok], prof[ok])
    pk = int(np.argmax(prof))
    base_l = np.percentile(prof[:pk + 1], 10) if pk > 0 else prof[0]
    base_r = np.percentile(prof[pk:], 10) if pk < nb - 1 else prof[-1]
    top_v = prof[pk]

    def cross(side, base, frac):
        lvl = base + frac * (top_v - base)
        rng = range(pk, -1, -1) if side < 0 else range(pk, nb)
        for i in rng:
            if prof[i] < lvl:
                return centers[i]
        return centers[0] if side < 0 else centers[-1]
    rise = abs(cross(-1, base_l, 0.9) - cross(-1, base_l, 0.1))
    fall = abs(cross(1, base_r, 0.1) - cross(1, base_r, 0.9))
    w50 = abs(cross(1, base_r, 0.5) - cross(-1, base_l, 0.5))
    return {"w50_px": round(float(w50), 1), "rise_px": round(float(rise), 1), "fall_px": round(float(fall), 1),
            "rise_rel": round(float(rise / max(w50, 1e-6)), 2), "fall_rel": round(float(fall / max(w50, 1e-6)), 2),
            "peak": round(float(top_v), 3)}


def dot_bar(L, Lb, dot_top, xx, yy, center, k):
    """Barra clara no topo do ponto: maior fracao do diametro, ao longo de 36 retas pelo centro, com L borrado > 1,5 x a
    mediana do topo (a placa de 'proibido' e uma reta clara atravessando o disco)."""
    if dot_top.sum() < 50:
        return None
    med = float(np.median(L[dot_top]))
    p99 = float(np.percentile(L[dot_top], 99))
    ys, xs = np.nonzero(dot_top)
    r = 0.5 * max(xs.max() - xs.min(), ys.max() - ys.min())
    cx, cy = xs.mean(), ys.mean()
    best = 0.0
    best_ang = None
    h, w = L.shape
    for ang in np.arange(0, 180, 5):
        a = math.radians(ang)
        ts = np.linspace(-r, r, int(2 * r) + 1)
        px = np.clip((cx + ts * math.cos(a)).astype(int), 0, w - 1)
        py = np.clip((cy + ts * math.sin(a)).astype(int), 0, h - 1)
        inside = dot_top[py, px]
        if inside.sum() < 10:
            continue
        frac = float((Lb[py, px][inside] > 1.5 * med).mean())
        if frac > best:
            best, best_ang = frac, ang
    return {"top_p50": round(med, 4), "top_p99": round(p99, 4), "contrast_p99_p50": round(p99 / max(med, 1e-6), 2),
            "bar_frac": round(best, 3), "bar_angle_deg": None if best_ang is None else int(best_ang)}


def mini_ratio(img, idx, size=64):
    """Miniatura da marca a `size` px (caixa da marca, filtro caixa): razao das medias de L da diagonal 100 % (tl+br)
    contra a .72 (tr+bl), com as mascaras reduzidas pelo mesmo filtro (so pixels >= 90 % de cada peca)."""
    ys, xs = np.nonzero((idx >= 1) & (idx <= 6))
    if xs.size < 100:
        return None
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    s = max(y1 - y0, x1 - x0)
    cy, cx = (y0 + y1) // 2, (x0 + x1) // 2
    h, w = idx.shape
    y0, x0 = max(0, cy - s // 2), max(0, cx - s // 2)
    y1, x1 = min(h, y0 + s), min(w, x0 + s)
    L = m3.s2l(img[y0:y1, x0:x1]) @ m3.LUMW
    sub = idx[y0:y1, x0:x1]
    f = max(1, (y1 - y0) // size)
    hh, ww = (L.shape[0] // f) * f, (L.shape[1] // f) * f

    def red(a):
        return a[:hh, :ww].reshape(hh // f, f, ww // f, f).mean(axis=(1, 3))
    Lr = red(L)
    g = red(np.isin(sub, [1, 3]).astype(float)) >= 0.9
    r_ = red(np.isin(sub, [2, 4]).astype(float)) >= 0.9
    if g.sum() < 5 or r_.sum() < 5:
        return None
    return round(float(Lr[g].mean() / max(Lr[r_].mean(), 1e-6)), 3)


def measure(png, npz, **kw):
    out = m4.measure(png, npz, **kw)
    img = m3.read_png(png)
    idx, nx, ny, nz, meta = m3.load_mask(npz)
    h, w, _ = img.shape
    L = m3.s2l(img) @ m3.LUMW
    sat = m3.hsv_s(img)
    yy, xx = (np.mgrid[0:h, 0:w] + 0.5)
    k = w / 1440.0
    Lb = m3.gblur(L, 2.0 * k)
    r5, C = {}, []

    def chk(cid, desc, val, ok, target):
        C.append({"id": cid, "desc": desc, "value": val, "target": target, "ok": bool(ok)})

    top92 = nz > 0.92
    er = max(2, int(round(2 * k)))
    tops = {key: m3.erode((idx == pid) & top92, er) for key, pid in (("tl", 1), ("tr", 2), ("br", 3), ("bl", 4))}
    glz = tops["tl"] | tops["br"]
    raw = tops["tr"] | tops["bl"]
    # ---------------- esmalte: corpo fora da faixa
    body = glz & (Lb < 0.25)
    gb = None
    if body.sum() > 50:
        med = np.median(img[body], axis=0)
        hh_, ss_, vv_ = m4.hsv(med[None])
        Lbody = L[body]
        p67 = np.percentile(Lbody, 67)
        lit = body & (L >= p67)
        med_lit = np.median(img[lit], axis=0)
        gb = {"hex": m3.hexc(med), "hue": round(float(hh_[0]), 1), "sat": round(float(ss_[0]), 3), "val": round(float(vv_[0]), 3),
              "L_p50": round(float(np.median(Lbody)), 4), "dE_cta": round(m3.de76(med, m3.h2c(CTA)), 2),
              "p95_p05": round(float(np.percentile(Lbody, 95) / max(np.percentile(Lbody, 5), 1e-6)), 2),
              "lit_third_hex": m3.hexc(med_lit), "lit_third_dE_cta": round(m3.de76(med_lit, m3.h2c(CTA)), 2),
              "top_sat_gt085_pct": round(100 * float((sat[glz] > 0.85).mean()), 1),
              "body_frac_of_top": round(float(body.sum() / max(glz.sum(), 1)), 3)}
        r5["glazed_body"] = gb
        chk("R5-esm-a", "corpo esmaltado fora da faixa: S 0,74-0,80 e V 0,62-0,68 (#A84528-#B04A2A)", [gb["hex"], gb["sat"], gb["val"]],
            0.74 <= gb["sat"] <= 0.80 and 0.62 <= gb["val"] <= 0.68, "S 0,74-0,80 / V 0,62-0,68")
        chk("R5-esm-b", "corpo esmaltado: dE76 >= 8 contra o CTA (mediana)", gb["dE_cta"], gb["dE_cta"] >= 8, ">= 8")
        chk("R5-esm-c", "topo esmaltado: S > 0,85 em < 5 %", gb["top_sat_gt085_pct"], gb["top_sat_gt085_pct"] < 5, "< 5 %")
        chk("R5-esm-d", "corpo esmaltado: p95/p05 >= 1,8", gb["p95_p05"], gb["p95_p05"] >= 1.8, ">= 1,8")
        chk("R5-esm-e", "ancora so no terco iluminado: dE76 <= 4 contra #C33C18", gb["lit_third_dE_cta"], gb["lit_third_dE_cta"] <= 4.0, "<= 4")
    # ---------------- hierarquia 1/.72
    if raw.sum() > 50:
        ri = m4.med_info(img, raw)
        ri["L_p50"] = round(float(np.median(L[raw])), 4)
        ri["L_p95_p05"] = round(float(np.percentile(L[raw], 95) / max(np.percentile(L[raw], 5), 1e-6)), 2)
        r5["raw_top"] = ri
        chk("R5-cru-a", "topo cru: L p50 0,085-0,10", ri["L_p50"], 0.085 <= ri["L_p50"] <= 0.10, "0,085-0,10")
        chk("R5-cru-b", "topo cru: matiz 14-17 e S 0,64-0,74", [ri["hex"], ri["hue"], ri["sat"]],
            14 <= ri["hue"] <= 17 and 0.64 <= ri["sat"] <= 0.74, "14-17 / 0,64-0,74")
        if gb:
            ratio = round(ri["L_p50"] / max(gb["L_p50"], 1e-6), 3)
            r5["raw_over_glazed_body"] = ratio
            chk("R5-hier-a", "p50 do cru <= 0,75 x o p50 do corpo esmaltado (lente 2: <= 0,9)", ratio, ratio <= 0.75, "<= 0,75")
        gm = {key: float(L[tops[key]].mean()) for key in tops if tops[key].sum() > 30}
        if all(kk in gm for kk in ("tl", "br", "tr", "bl")):
            dl = float(np.mean([lstar(gm["tl"]), lstar(gm["br"])]) - np.mean([lstar(gm["tr"]), lstar(gm["bl"])]))
            r5["dLstar_piece_mean"] = round(dl, 1)
            r5["Lstar_pieces"] = {kk: round(float(lstar(v)), 1) for kk, v in gm.items()}
            chk("R5-hier-b", "dL* por peca (media com a faixa) esmaltado - cru 9-13", round(dl, 1), 9 <= dl <= 13, "9-13 (lente 2: 9-11)")
    mr = mini_ratio(img, idx, 64)
    if mr is not None:
        r5["mini64_glazed_over_raw"] = mr
        chk("R5-hier-c", "miniatura 64 px: diagonal 100 % mais clara que a .72 (razao >= 1,25)", mr, mr >= 1.25, ">= 1,25")
    # ---------------- ponto
    dot_all = m3.erode(idx == 6, 1)
    dot_top = m3.erode((idx == 6) & (nz > 0.92), er)
    dot_side = m3.erode((idx == 6) & (nz < 0.35), 1)
    if dot_all.sum() > 50:
        di = {"mean": round(float(L[dot_all].mean()), 4), "p50": round(float(np.median(L[dot_all])), 4),
              "p995": round(float(np.percentile(L[dot_all], 99.5)), 3),
              "side_p50": round(float(np.median(L[dot_side])), 4) if dot_side.sum() > 20 else None,
              "frame_L06_pct": round(100 * float(((idx == 6) & (L > 0.6)).mean()), 4),
              "hex": m3.hexc(np.median(img[dot_all], axis=0))}
        bar = dot_bar(L, Lb, dot_top, xx, yy, meta.get("dot_center_px"), k)
        di["bar"] = bar
        if gb:
            di["mean_over_body"] = round(di["mean"] / max(gb["L_p50"], 1e-6), 3)
            di["p50_over_body"] = round(di["p50"] / max(gb["L_p50"], 1e-6), 3)
        r5["dot"] = di
        if bar:
            chk("R5-ponto-a", "topo do ponto sem barra: p99/p50 <= 1,5 e reta clara <= 50 % do disco",
                [bar["contrast_p99_p50"], bar["bar_frac"]], bar["contrast_p99_p50"] <= 1.5 and bar["bar_frac"] <= 0.5, "<= 1,5 / <= 0,5")
        chk("R5-ponto-b", "brilho do ombro do ponto p99,5 0,30-0,42", di["p995"], 0.30 <= di["p995"] <= 0.42, "0,30-0,42 (lente 1 0,33-0,40)")
        if gb:
            chk("R5-ponto-c", "ponto: media >= 0,8 x o corpo esmaltado e mediana <= 0,81 x", [di["mean_over_body"], di["p50_over_body"]],
                di["mean_over_body"] >= 0.8 and di["p50_over_body"] <= 0.81, ">= 0,8 / <= 0,81")
        if di["side_p50"] is not None:
            chk("R5-ponto-d", "lateral do ponto p50 >= 0,02", di["side_p50"], di["side_p50"] >= 0.02, ">= 0,02")
        chk("R5-ponto-e", "ponto: L > 0,6 <= 0,02 % do quadro", di["frame_L06_pct"], di["frame_L06_pct"] <= 0.02, "<= 0,02 %")
    # ---------------- faixa
    shapes = {}
    for key in ("tl", "br"):
        if tops[key].sum() < 50:
            continue
        band = tops[key] & (Lb > 0.30)
        a_ = m4.axes(xx, yy, band)
        ew = edge_widths(Lb, tops[key], band, xx, yy) if band.sum() > 40 else None
        if a_ and a_[0] > 0:
            shapes[key] = {"axes": a_, "minor_over_major": round(a_[1] / a_[0], 2), "edges": ew}
    if shapes:
        r5["band"] = shapes
        mm = max(v["minor_over_major"] for v in shapes.values())
        chk("R5-faixa-a", "faixa e linha: eixo menor/maior <= 0,30 em cada esmaltado", mm, mm <= 0.30, "<= 0,30")
        ews = [v["edges"] for v in shapes.values() if v.get("edges")]
        if ews:
            worst = max(max(e["rise_rel"], e["fall_rel"]) for e in ews)
            chk("R5-faixa-b", "as duas bordas da faixa nitidas: 10-90 % <= 0,45 x a largura", worst, worst <= 0.45, "<= 0,45")
    # ---------------- anel
    ring = m3.erode(idx == 5, 1)
    if ring.sum() > 50:
        gi_ = m4.med_info(img, ring)
        gi_["streak_pct_frame"] = round(100 * float(((idx == 5) & (L > 0.30)).mean()), 4)
        r5["ring"] = gi_
        chk("R5-anel", "anel bronze: matiz 30-36, S <= 0,55; estria 0,05-0,10 % (repouso)",
            [gi_["hex"], gi_["hue"], gi_["sat"], gi_["streak_pct_frame"]],
            30 <= gi_["hue"] <= 36 and gi_["sat"] <= 0.55 and 0.05 <= gi_["streak_pct_frame"] <= 0.10, "30-36 / <= 0,55 / 0,05-0,10 %")
    # ---------------- quadro
    l06 = round(100 * float((L > 0.6).mean()), 3)
    n255 = int((img.max(-1) >= 254.5 / 255).sum())
    r5["frame"] = {"L06_pct": l06, "px_255": n255}
    chk("R5-quadro", "quadro: L > 0,6 em 0,10-0,30 % e nada a 255", [l06, n255], 0.10 <= l06 <= 0.30 and n255 == 0, "0,10-0,30 % / 0")
    out["r5"] = r5
    out["checks_r5"] = C
    out["passed_r5"] = "%d/%d" % (sum(c["ok"] for c in C), len(C))
    return out


def summary(res):
    lines = ["%s  v3 %s  r4 %s  r5 %s" % (res["file"], res["passed"], res["passed_r4"], res["passed_r5"])]
    for c in res["checks_r5"]:
        lines.append("  [%s] %-11s %s = %s (alvo %s)" % ("ok" if c["ok"] else "--", c["id"], c["desc"][:58], c["value"], c["target"]))
    return "\n".join(lines)


if __name__ == "__main__":
    import argparse
    p = argparse.ArgumentParser()
    p.add_argument("png")
    p.add_argument("npz")
    p.add_argument("--json")
    a = p.parse_args()
    r = measure(a.png, a.npz)
    print(summary(r))
    print(json.dumps(r["r5"], indent=1, ensure_ascii=False, default=float))
    if a.json:
        with open(a.json, "w", encoding="utf-8") as fh:
            json.dump(r, fh, indent=1, ensure_ascii=False, default=float)
