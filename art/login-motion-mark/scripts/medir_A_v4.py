"""Medidor da rodada 4 do conceito A (Giro): o medir_A_v3 + as metas do painel critico da rodada 3.

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\5.2\\python\\bin\\python.exe" medir_A_v4.py \
      <frame.png> <frame.mask.npz> [--json out.json]

measure(png, npz, ...) devolve o dicionario do medir_A_v3 com mais "r4" (numeros) e "checks_r4" (metas do painel):
  cru     - topo (nz > 0,92) mediana/matiz/saturacao/valor, p95/p05, passa-alta (sigma 2 px) em niveis de 8 bits,
            razao dos gemeos L(inf-esq)/L(sup-dir), dE76 contra chocolate ao leite (#7B4A35);
  ponto   - mediana, matiz, saturacao, dE76 contra chocolate, largura da faixa no ponto contra a das estacoes;
  esmalte - p95/p05 do topo esmaltado (todo quadro de revisao), mediana do topo fora da faixa, laterais (mediana,
            saturacao media, % com S > 0,85);
  anel    - mediana, matiz, saturacao, estria (% do quadro com L > 0,30 no anel);
  pedra   - saturacao do piso, borda direita e canto sup-dir;
  linha   - fracao clara (L > 0,30, blur 2 px) na reta do centroide do topo sup-esq ao do inf-dir;
  quadro  - L > 0,6 (% do quadro), media da caixa da marca.
Metas: as de cada parecer (ver checks_r4[*]["target"]); onde os tres divergiam, o meio-termo anotado no alvo.
"""
import json
import math
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import medir_A_v3 as m3  # noqa: E402

CHOC = "#7B4A35"


def hsv(c):
    c = np.asarray(c, dtype=np.float64)
    mx, mn = c.max(-1), c.min(-1)
    s = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-9), 0.0)
    return m3.hue(c), s, mx


def med_info(img, sel):
    if sel.sum() < 20:
        return None
    med = np.median(img[sel], axis=0)
    h, s, v = hsv(med[None])
    return {"hex": m3.hexc(med), "hue": round(float(h[0]), 1), "sat": round(float(s[0]), 3), "val": round(float(v[0]), 3),
            "dE_choc": round(m3.de76(med, m3.h2c(CHOC)), 1)}


def axes(xx, yy, sel):
    """Eixos (maior, menor) em px da mancha `sel` (2 x desvio padrao nos autovetores x 2)."""
    if sel.sum() < 30:
        return None
    X = np.stack([xx[sel], yy[sel]], 1)
    C = np.cov(X.T)
    ev = np.sort(np.linalg.eigvalsh(C))[::-1]
    return [round(float(4 * math.sqrt(max(ev[0], 0))), 1), round(float(4 * math.sqrt(max(ev[1], 0))), 1)]


def measure(png, npz, **kw):
    out = m3.measure(png, npz, **kw)
    img = m3.read_png(png)
    idx, nx, ny, nz, meta = m3.load_mask(npz)
    h, w, _ = img.shape
    L = m3.s2l(img) @ m3.LUMW
    Y8 = (img * 255.0) @ m3.LUMW
    sat = m3.hsv_s(img)
    yy, xx = (np.mgrid[0:h, 0:w] + 0.5)
    k = w / 1440.0                                      # escala para comparar com as metas medidas a 1440
    Lb = m3.gblur(L, 2.0 * k)
    hp = Y8 - m3.gblur(Y8, 2.0 * k)
    r4 = {}
    C = []

    def chk(cid, desc, val, ok, target):
        C.append({"id": cid, "desc": desc, "value": val, "target": target, "ok": bool(ok)})

    top92 = nz > 0.92
    tops = {key: m3.erode((idx == pid) & top92, max(2, int(round(2 * k)))) for key, pid in (("tl", 1), ("tr", 2), ("br", 3), ("bl", 4))}
    # ---------------- cru
    raw = tops["tr"] | tops["bl"]
    ri = med_info(img, raw)
    if ri:
        Lr = L[raw]
        p95, p05 = np.percentile(Lr, 95), np.percentile(Lr, 5)
        ri["p95_p05"] = round(float(p95 / max(p05, 1e-6)), 2)
        ri["hp_std"] = round(float(hp[raw].std()), 2)
        if tops["bl"].sum() > 20 and tops["tr"].sum() > 20:
            ri["twins_bl_tr"] = round(float(np.median(L[tops["bl"]]) / np.median(L[tops["tr"]])), 3)
        ri["tr"] = med_info(img, tops["tr"])
        ri["bl"] = med_info(img, tops["bl"])
        r4["raw_top"] = ri
        chk("R4-cru-a", "cru: topo iluminado laranja-tijolo (matiz 14-21, S 0,55-0,70, V >= 0,55)",
            [ri["hex"], ri["hue"], ri["sat"], ri["val"]], 14 <= ri["hue"] <= 21 and 0.55 <= ri["sat"] <= 0.70 and ri["val"] >= 0.55,
            "matiz 14-21 / S 0,55-0,70 / V >= 0,55 (meio-termo das tres lentes)")
        chk("R4-cru-b", "cru: dE76 >= 12 contra chocolate ao leite #7B4A35", ri["dE_choc"], ri["dE_choc"] >= 12, ">= 12")
        chk("R4-cru-c", "cru: p95/p05 do topo (nz > 0,92) >= 1,8", ri["p95_p05"], ri["p95_p05"] >= 1.8, ">= 1,8")
        chk("R4-cru-d", "cru: passa-alta (sigma 2 px a 1440) >= 2,5 niveis", ri["hp_std"], ri["hp_std"] >= 2.5, ">= 2,5")
        if "twins_bl_tr" in ri:
            chk("R4-cru-e", "gemeos crus L(inf-esq)/L(sup-dir) >= 0,85", ri["twins_bl_tr"], ri["twins_bl_tr"] >= 0.85, ">= 0,85")
    # ---------------- esmaltado
    glz = tops["tl"] | tops["br"]
    if glz.sum() > 50:
        gi = {}
        for key in ("tl", "br"):
            if tops[key].sum() > 30:
                v = L[tops[key]]
                gi[key] = {"p95_p05": round(float(np.percentile(v, 95) / max(np.percentile(v, 5), 1e-6)), 2),
                           "band_frac": round(float((Lb[tops[key]] > 0.30).mean()), 3),
                           "off_band_L_p50": round(float(np.median(v[Lb[tops[key]] < 0.25])), 4) if (Lb[tops[key]] < 0.25).sum() > 20 else None}
        r4["glazed_top"] = gi
        worst = min(v["p95_p05"] for v in gi.values())
        chk("R4-esm-a", "esmaltado: p95/p05 do topo >= 1,8 (pior dos dois)", worst, worst >= 1.8, ">= 1,8 em todo quadro")
    side = np.isin(idx, [1, 3]) & (np.abs(nz) < 0.25) & (L > 0.004)
    inner = np.zeros(idx.shape, dtype=bool)
    for key, pid in (("tl", 1), ("br", 3)):
        ux, uy = meta["inward"][key]
        inner |= (idx == pid) & ((nx * ux + ny * uy) > 0.3)
    # faces laterais EXTERNAS (o painel mediu as de fora; as internas sao da lanterna, de proposito)
    side = m3.erode(side & ~inner, 1)
    if side.sum() > 50:
        si = med_info(img, side)
        si["sat_mean"] = round(float(sat[side].mean()), 3)
        si["sat_gt085_pct"] = round(100 * float((sat[side] > 0.85).mean()), 1)
        r4["glazed_side"] = si
        chk("R4-lat", "laterais esmaltadas: S media <= 0,78 e <= 5 % com S > 0,85", [si["hex"], si["sat_mean"], si["sat_gt085_pct"]],
            si["sat_mean"] <= 0.78 and si["sat_gt085_pct"] <= 5.0, "<= 0,78 / <= 5 %")
    # ---------------- ponto
    dot_top = m3.erode((idx == 6) & (nz > 0.92), max(2, int(round(2 * k))))
    dot_all = m3.erode(idx == 6, 1)
    di = med_info(img, dot_all)
    if di:
        di["top"] = med_info(img, dot_top)
        bd = dot_top & (Lb > 0.30 * 0.6)                 # a faixa do ponto e mais fraca (cartao proprio)
        ax_dot = axes(xx, yy, bd)
        ax_st = [axes(xx, yy, tops[key] & (Lb > 0.30)) for key in ("tl", "br")]
        di["band_axes_dot"] = ax_dot
        di["band_axes_stations"] = ax_st
        widths = [a[1] for a in ax_st if a]
        if ax_dot and widths:
            di["band_width_ratio"] = round(ax_dot[1] / float(np.mean(widths)), 2)
        r4["dot"] = di
        chk("R4-ponto-a", "ponto: terracota escura (matiz 10-15, S >= 0,70) e dE76 >= 15 contra chocolate",
            [di["hex"], di["hue"], di["sat"], di["dE_choc"]], 10 <= di["hue"] <= 15 and di["sat"] >= 0.70 and di["dE_choc"] >= 15,
            "matiz 10-15 / S >= 0,70 / dE >= 15")
        if "band_width_ratio" in di:
            chk("R4-ponto-b", "faixa no ponto com a largura da faixa nas estacoes (+-25 %)", di["band_width_ratio"],
                0.75 <= di["band_width_ratio"] <= 1.25, "0,75-1,25")
    for key in ("tl", "br"):
        a_ = axes(xx, yy, tops[key] & (Lb > 0.30))
        if a_ and a_[0] > 0:
            r4.setdefault("band_shape", {})[key] = {"axes": a_, "minor_over_major": round(a_[1] / a_[0], 2)}
    if r4.get("band_shape"):
        mm = max(v["minor_over_major"] for v in r4["band_shape"].values())
        chk("R4-faixa", "faixa e faixa: eixo menor <= 0,5 x o maior em cada esmaltado", mm, mm <= 0.5, "<= 0,5")
    # ---------------- anel
    ring = m3.erode(idx == 5, 1)
    gi_ = med_info(img, ring)
    if gi_:
        gi_["streak_pct_frame"] = round(100 * float(((idx == 5) & (L > 0.30)).mean()), 4)
        r4["ring"] = gi_
        chk("R4-anel", "anel: bronze escuro (S <= 0,55, matiz 26-36) com estria 0,02-0,10 % do quadro",
            [gi_["hex"], gi_["hue"], gi_["sat"], gi_["streak_pct_frame"]],
            gi_["sat"] <= 0.55 and 26 <= gi_["hue"] <= 36 and 0.02 <= gi_["streak_pct_frame"] <= 0.10, "S <= 0,55 / 26-36 / 0,02-0,10 %")
    # ---------------- pedra
    floor = (idx == 0) & ~m3.dilate((idx >= 1) & (idx <= 6), int(24 * k))
    u = xx / w
    vv = yy / h
    fl_sat = float(np.median(sat[floor & (L > 0.003)]))
    right = floor & (u > 0.86) & (vv > 0.3) & (vv < 0.8)
    rmed = np.median(img[right], axis=0) if right.sum() > 50 else None
    tr_c = img[int(0.02 * h):int(0.08 * h), int(0.92 * w):int(0.98 * w)].reshape(-1, 3).mean(0)
    r4["floor"] = {"sat_median": round(fl_sat, 3), "right_edge": m3.hexc(rmed) if rmed is not None else None,
                   "right_edge_sat": round(float(hsv(rmed[None])[1][0]), 3) if rmed is not None else None,
                   "corner_tr": m3.hexc(tr_c)}
    chk("R4-pedra", "pedra: saturacao do piso <= 0,35 e borda direita <= 0,30", [r4["floor"]["sat_median"], r4["floor"]["right_edge_sat"]],
        fl_sat <= 0.35 and (r4["floor"]["right_edge_sat"] or 0) <= 0.30, "<= 0,35 / <= 0,30")
    # ---------------- linha (pôster)
    if tops["tl"].sum() > 50 and tops["br"].sum() > 50:
        a_ = np.array([xx[tops["tl"]].mean(), yy[tops["tl"]].mean()])
        b_ = np.array([xx[tops["br"]].mean(), yy[tops["br"]].mean()])
        n = 400
        ts = np.linspace(0, 1, n)
        px = a_[None] + (b_ - a_)[None] * ts[:, None]
        vals = Lb[np.clip(px[:, 1].astype(int), 0, h - 1), np.clip(px[:, 0].astype(int), 0, w - 1)]
        r4["line"] = {"bright_frac": round(float((vals > 0.30).mean()), 3), "bright_frac_020": round(float((vals > 0.20).mean()), 3)}
    r4["frame_L06_pct"] = out.get("frame_L06_pct")
    ys_, xs_ = np.nonzero((idx >= 1) & (idx <= 6))
    if xs_.size:
        r4["markbox_mean_L"] = round(float(L[ys_.min():ys_.max() + 1, xs_.min():xs_.max() + 1].mean()), 5)
    out["r4"] = r4
    out["checks_r4"] = C
    out["passed_r4"] = "%d/%d" % (sum(c["ok"] for c in C), len(C))
    return out


def summary(res):
    lines = ["%s  v3 %s  r4 %s" % (res["file"], res["passed"], res["passed_r4"])]
    for c in res["checks"] + res["checks_r4"]:
        lines.append("  [%s] %-10s %s = %s (alvo %s)" % ("ok" if c["ok"] else "--", c["id"], c["desc"][:60], c["value"], c["target"]))
    return "\n".join(lines)


if __name__ == "__main__":
    import argparse
    p = argparse.ArgumentParser()
    p.add_argument("png")
    p.add_argument("npz")
    p.add_argument("--json")
    p.add_argument("--rest")
    p.add_argument("--rest-npz")
    a = p.parse_args()
    kw = {}
    if a.rest:
        kw = {"rest": a.rest, "rest_npz": a.rest_npz}
    r = measure(a.png, a.npz, **kw)
    print(summary(r))
    print(json.dumps(r["r4"], indent=1, ensure_ascii=False))
    if a.json:
        with open(a.json, "w", encoding="utf-8") as fh:
            json.dump(r, fh, indent=1, ensure_ascii=False, default=float)
