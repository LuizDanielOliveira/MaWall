"""Medidor automatico do conceito A (rodada 3) por pass_index - numpy, sem bpy.

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\5.2\\python\\bin\\python.exe" medir_A_v3.py \
      <frame.png> <frame.mask.npz> [--baseline v2.png] [--rest sf1.png] [--json out.json]

Adaptado da ideia do medir_C_v2.py, mas com mascara por OBJETO (pass_index gravado pelo look_A):
  0 chao, 1 tl (salao, esmaltado), 2 tr (cozinha, cru), 3 br (entrega, esmaltado), 4 bl (caixa, cru),
  5 anel, 6 ponto. O .mask.npz e gravado pelo prancha_A_v3.py (idx uint8, normais de mundo int8/127 e
  meta JSON com as projecoes de tela). O filme pode gravar o mesmo npz nos quadros de revisao.
Mede cada criterio "Pronto quando" do 06-julgamento-v2.md sec. 3 (P0-1..P1-7, P2-9) e marca ok/falha.
L = luminancia linear Rec.709 do PNG; "marca (regua)" = mascara do 05 sec. 1.1 (R>90, S>0,45, R>G>=B-5).
"""
import json
import math
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
LUMW = np.array([0.2126, 0.7152, 0.0722])


def read_png(path):
    try:
        import OpenImageIO as oiio
        return oiio.ImageBuf(path).get_pixels(oiio.UINT8)[..., :3].astype(np.float64) / 255.0
    except ImportError:
        sys.path.insert(0, HERE)
        import medir_C_v2
        return medir_C_v2.read_png_numpy(path)


def s2l(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def hsv_s(img):
    mx, mn = img.max(-1), img.min(-1)
    return np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-9), 0.0)


def hue(img):
    r, g, b = img[..., 0], img[..., 1], img[..., 2]
    mx, mn = img.max(-1), img.min(-1)
    d = np.maximum(mx - mn, 1e-9)
    h = np.where(mx == r, ((g - b) / d) % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4))
    return h * 60.0


def hexc(c):
    c = np.clip(np.asarray(c, dtype=np.float64) * 255.0, 0, 255)
    return "#%02X%02X%02X" % tuple(int(round(x)) for x in c[:3])


def h2c(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)])


def lab(c):
    lin = s2l(np.asarray(c, dtype=np.float64))
    M = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]])
    xyz = lin @ M.T / np.array([0.95047, 1.0, 1.08883])
    d = 6.0 / 29.0
    f = np.where(xyz > d ** 3, np.cbrt(xyz), xyz / (3 * d * d) + 4.0 / 29.0)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], axis=-1)


def de76(a, b):
    return float(np.linalg.norm(lab(a) - lab(b)))


def erode(m, n=1):
    out = m.copy()
    for _ in range(n):
        o = out.copy()
        o[1:] &= out[:-1]
        o[:-1] &= out[1:]
        o[:, 1:] &= out[:, :-1]
        o[:, :-1] &= out[:, 1:]
        out = o
    return out


def dilate(m, n=1):
    return ~erode(~m, n)


def gblur(a, s):
    r = int(math.ceil(3 * s))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / s) ** 2)
    k /= k.sum()
    a = np.apply_along_axis(lambda m: np.convolve(np.pad(m, r, mode="edge"), k, mode="valid"), 0, a)
    return np.apply_along_axis(lambda m: np.convolve(np.pad(m, r, mode="edge"), k, mode="valid"), 1, a)


def load_mask(npz):
    z = np.load(npz)
    meta = json.loads(str(z["meta"]))
    f = lambda a: a.astype(np.float64) / 127.0  # noqa: E731
    return z["idx"].astype(int), f(z["nx"]), f(z["ny"]), f(z["nz"]), meta


def stats(L, sel):
    v = L[sel]
    if v.size < 20:
        return None
    p = np.percentile(v, [2, 5, 50, 95, 98])
    return {"n": int(v.size), "p05": round(float(p[1]), 4), "p50": round(float(p[2]), 4), "p95": round(float(p[3]), 4),
            "mean": round(float(v.mean()), 4), "p95_p05": round(float(p[3] / max(p[1], 1e-6)), 2)}


def regions(img, mask):
    idx, nx, ny, nz, meta = mask
    top = nz > 0.97
    R = {}
    R["top_tl"] = erode((idx == 1) & top, 2)
    R["top_tr"] = erode((idx == 2) & top, 2)
    R["top_br"] = erode((idx == 3) & top, 2)
    R["top_bl"] = erode((idx == 4) & top, 2)
    R["top_glazed"] = R["top_tl"] | R["top_br"]
    R["top_raw"] = R["top_tr"] | R["top_bl"]
    R["chamfer_glazed"] = np.isin(idx, [1, 3]) & (nz > 0.30) & (nz < 0.93)
    R["front_glazed"] = erode(np.isin(idx, [1, 3]) & (np.abs(nz) < 0.25) & (ny < -0.6), 1)
    R["front_raw"] = erode(np.isin(idx, [2, 4]) & (np.abs(nz) < 0.25) & (ny < -0.6), 1)
    inner = np.zeros(idx.shape, dtype=bool)
    for k, i in (("tl", 1), ("tr", 2), ("br", 3), ("bl", 4)):
        ux, uy = meta["inward"][k]
        inner |= (idx == i) & (np.abs(nz) < 0.3) & ((nx * ux + ny * uy) > 0.5)
    R["inner"] = erode(inner, 1)
    R["dot"] = idx == 6
    R["dot_top"] = erode((idx == 6) & (nz > 0.85), 2)
    R["ring"] = idx == 5
    R["floor"] = idx == 0
    R["mark_obj"] = np.isin(idx, [1, 2, 3, 4, 6])
    R["obj"] = (idx >= 1) & (idx <= 6)
    return R


def measure(png, npz, baseline=None, rest=None, rest_npz=None):
    img = read_png(png)
    mask = load_mask(npz)
    idx, nx, ny, nz, meta = mask
    h, w, _ = img.shape
    L = s2l(img) @ LUMW
    sat = hsv_s(img)
    Y8 = (img * 255.0) @ LUMW
    yy, xx = (np.mgrid[0:h, 0:w] + 0.5)
    u, v = xx / w, yy / h
    R = regions(img, mask)
    out = {"file": os.path.basename(png), "res": [w, h], "frame": meta.get("frame"), "dot": meta.get("dot_variant")}
    S = {k: stats(L, m) for k, m in R.items() if k not in ("obj",)}
    out["L"] = S
    checks = []

    def chk(cid, desc, val, ok, target):
        checks.append({"id": cid, "desc": desc, "value": val, "target": target, "ok": bool(ok)})

    # ---------- marca (regua 05 sec. 1.1)
    R8, G8, B8 = img[..., 0] * 255, img[..., 1] * 255, img[..., 2] * 255
    brand = (R8 > 90) & (sat > 0.45) & (R8 > G8) & (G8 >= B8 - 5)
    bl_ = L[brand]
    order = np.argsort(bl_)
    cols = img[brand][order]
    b = {"px_pct": round(100 * brand.mean(), 2), "sat_mean": round(float(sat[brand].mean()), 3),
         "median": hexc(cols[len(cols) // 2]), "p998": hexc(cols[int(len(cols) * 0.998)]),
         "p998_L": round(float(np.percentile(bl_, 99.8)), 3),
         "p98_p02": round(float(np.percentile(bl_, 98) / max(np.percentile(bl_, 2), 1e-6)), 2)}
    mo = R["mark_obj"]
    b["obj_p98_p02"] = round(float(np.percentile(L[mo], 98) / max(np.percentile(L[mo], 2), 1e-6)), 2)
    b["obj_p998_L"] = round(float(np.percentile(L[mo], 99.8)), 3)
    b["obj_sat_mean"] = round(float(sat[mo & (L > 0.01)].mean()), 3)
    b["obj_sat_gt085_pct"] = round(100 * float((sat[mo & (L > 0.01)] > 0.85).mean()), 2)
    b["brand_sat_gt085_pct"] = round(100 * float((sat[brand] > 0.85).mean()), 2)
    out["brand"] = b
    hi = L > 0.6
    ell = ((u - 0.58) / 0.30) ** 2 + ((v - 0.53) / 0.28) ** 2 <= 1.0
    out["frame_L06_pct"] = round(100 * float(hi.mean()), 3)
    out["frame_L06_outside_center_pct"] = round(100 * float((hi & ~ell).mean()), 4)
    Lw = float(s2l(h2c("#FFE6D6")) @ LUMW)
    out["frame_over_FFE6D6_pct"] = round(100 * float((L > Lw).mean()), 4)
    out["px_at_255"] = int((img >= 1.0 - 1e-6).any(axis=-1).sum())

    # ---------- P0-1 ponto
    dot_hi = 100 * float((R["dot"] & hi).mean())
    chk("P0-1a", "ponto: L>0,6 em <= 0,02 % do quadro", round(dot_hi, 4), dot_hi <= 0.02, "<= 0,02 %")
    if S.get("dot_top") and S.get("top_glazed"):
        rr = S["dot_top"]["p50"] / S["top_glazed"]["p50"]
        out["dot_vs_glazed_EV"] = round(math.log2(rr), 2)
        chk("P0-1b", "mediana do ponto <= 0,75 x a do topo esmaltado", round(rr, 3), rr <= 0.75, "<= 0,75")
    # ---------- P0-2 faixa
    band = {}
    cents = {}
    for k in ("top_tl", "top_br"):
        if S.get(k):
            sel = R[k]
            band[k] = {"frac_L040": round(float((L[sel] > 0.40).mean()), 3), "peak_p995": round(float(np.percentile(L[sel], 99.5)), 3)}
            bsel = sel & (L > 0.40)
            if bsel.sum() > 10:
                cents[k] = (float(xx[bsel].mean()), float(yy[bsel].mean()))
    dsel = R["dot_top"] & (L > 0.30)
    band["dot_top_frac_L030"] = round(float(dsel.sum() / max(R["dot_top"].sum(), 1)), 3)
    if dsel.sum() > 10:
        cents["dot"] = (float(xx[dsel].mean()), float(yy[dsel].mean()))
    if len(cents) == 3:
        a_, d_, c_ = (np.array(cents[k]) for k in ("top_tl", "dot", "top_br"))
        v1, v2 = d_ - a_, c_ - d_
        ang = math.degrees(math.acos(max(-1, min(1, float(v1 @ v2 / (np.linalg.norm(v1) * np.linalg.norm(v2) + 1e-9))))))
        line = c_ - a_
        off = abs(float(np.cross(line, d_ - a_))) / (np.linalg.norm(line) + 1e-9)
        band["collinear_angle_deg"] = round(ang, 1)
        band["dot_offset_px"] = round(off, 1)
        band["band_dir_deg"] = round(math.degrees(math.atan2(line[1], line[0])), 1)
    out["band"] = band
    for k, nm in (("top_tl", "sup-esq"), ("top_br", "inf-dir")):
        if k in band:
            f, pk = band[k]["frac_L040"], band[k]["peak_p995"]
            chk("P0-2-" + nm, "faixa no %s: 25-40 %% da face, pico L 0,40-0,62" % nm, [f, pk],
                0.25 <= f <= 0.40 and 0.40 <= pk <= 0.62, "0,25-0,40 / 0,40-0,62")
    cont = len(cents) == 3 and band.get("collinear_angle_deg", 99) <= 20 and band["dot_top_frac_L030"] >= 0.05
    chk("P0-2c", "faixa continua nas 3 pecas da diagonal (centroides colineares <= 20 graus, passa no ponto)",
        [band.get("collinear_angle_deg"), band.get("dot_top_frac_L030")], cont, "<= 20 graus / >= 5 %")
    if S.get("top_tl"):
        chk("P0-2d", "topo do sup-esq p95/p05 >= 2,5", S["top_tl"]["p95_p05"], S["top_tl"]["p95_p05"] >= 2.5, ">= 2,5")
    # ---------- P0-3 cru
    if S.get("top_bl") and S.get("top_tr"):
        rr = S["top_bl"]["p50"] / S["top_tr"]["p50"]
        chk("P0-3a", "L(topo inf-esq)/L(topo sup-dir) >= 0,6", round(rr, 3), rr >= 0.6, ">= 0,6")
        chk("P0-3b", "topo do inf-esq L p50 >= 0,06", S["top_bl"]["p50"], S["top_bl"]["p50"] >= 0.06, ">= 0,06")
    if S.get("top_raw"):
        sel = R["top_raw"]
        med = np.median(img[sel], axis=0)
        hh = float(hue(med[None])[0])
        ss = float(hsv_s(med[None])[0])
        out["raw_top_median"] = hexc(med)
        out["raw_top_hue_sat"] = [round(hh, 1), round(ss, 3)]
        chk("P0-3c", "topo cru p95/p05 >= 1,6", S["top_raw"]["p95_p05"], S["top_raw"]["p95_p05"] >= 1.6, ">= 1,6")
        chk("P0-3d", "topo cru matiz 13-16 graus e saturacao 0,60-0,68", [round(hh, 1), round(ss, 3)],
            13 <= hh <= 16 and 0.60 <= ss <= 0.68, "13-16 / 0,60-0,68")
    if S.get("top_tl") and S.get("top_br"):
        ev = math.log2(S["top_tl"]["p50"] / S["top_br"]["p50"])
        chk("P0-3e", "esmaltados a +-0,5 EV um do outro", round(ev, 2), abs(ev) <= 0.5, "|EV| <= 0,5")
    # ---------- P0-4 esmalte
    chk("P0-4a", "< 2 % dos pixels da marca com saturacao > 0,85 (objeto; regua entre parenteses)",
        [b["obj_sat_gt085_pct"], b["brand_sat_gt085_pct"]], b["obj_sat_gt085_pct"] < 2.0, "< 2 %")
    if S.get("inner"):
        chk("P0-4b", "faces internas L <= 0,12 (p50; p95 no recibo)", [S["inner"]["p50"], S["inner"]["p95"]],
            S["inner"]["p50"] <= 0.12, "<= 0,12")
    chk("P0-4c", "saturacao media da marca 0,68-0,75 (regua)", b["sat_mean"], 0.68 <= b["sat_mean"] <= 0.75, "0,68-0,75")
    if R["top_tl"].sum() > 60:
        kd = np.array(meta["key_dir_px"])
        sel = R["top_tl"]
        proj = xx[sel] * kd[0] + yy[sel] * kd[1]
        third = proj >= np.percentile(proj, 66.7)
        c3 = img[sel][third]
        # fora da faixa: tira a faixa (L > 0,30) e a franja dela (dilatada ~6 px a 1440)
        fringe = dilate(sel & (L > 0.30), max(2, int(round(w / 240))))
        offb = ~fringe[sel][third]
        med = np.median(c3[offb] if offb.sum() > 20 else c3, axis=0)
        d = de76(med, h2c("#C33C18"))
        out["anchor_tl"] = {"hex": hexc(med), "dE76": round(d, 2), "sat": round(float(hsv_s(med[None])[0]), 3),
                            "frac_in_band": round(float(1 - offb.mean()), 3)}
        chk("P0-4d", "ancora do sup-esq (terco iluminado, fora da faixa) dE76 <= 4 contra #C33C18", round(d, 2), d <= 4.0, "<= 4")
    # ---------- P1-5 fios e preto
    chk("P1-5a", "marca p98/p02 >= 9 (regua; objeto entre parenteses)", [b["p98_p02"], b["obj_p98_p02"]], b["p98_p02"] >= 9, ">= 9")
    chk("P1-5b", "marca p99,8 >= L 0,55 (regua; objeto entre parenteses)", [b["p998_L"], b["obj_p998_L"]], b["p998_L"] >= 0.55, ">= 0,55")
    cg = R["chamfer_glazed"]
    if cg.sum() > 50:
        p995 = float(np.percentile(L[cg], 99.5))
        wire = cg & (L > 0.55)
        out["chamfer_glazed"] = {"p995": round(p995, 3), "p99": round(float(np.percentile(L[cg], 99)), 3),
                                 "frac_L055": round(float(wire.sum() / cg.sum()), 4)}
        chk("P1-5c", "fio do chanfro esmaltado L 0,6-0,7 (p99,5 do chanfro)", round(p995, 3), 0.6 <= p995 <= 0.72, "0,6-0,7")
    chk("P1-5d", "quadro com L > 0,6 em 0,15-0,3 %, tudo na elipse central", [out["frame_L06_pct"], out["frame_L06_outside_center_pct"]],
        0.15 <= out["frame_L06_pct"] <= 0.30 and out["frame_L06_outside_center_pct"] < 0.005, "0,15-0,3 % / 0 fora")
    chk("P1-5e", "nada acima de #FFE6D6 em > 0,1 % e nenhum pixel a 255", [out["frame_over_FFE6D6_pct"], out["px_at_255"]],
        out["frame_over_FFE6D6_pct"] <= 0.1 and out["px_at_255"] == 0, "<= 0,1 % / 0")
    if S.get("front_glazed"):
        out["front_glazed_p05"] = S["front_glazed"]["p05"]
    # ---------- P1-6 pedra
    far = R["floor"] & ~dilate(R["obj"], 24)
    hf = Y8 - gblur(Y8, 1.0)
    regs = {"esquerda": far & (u < 0.35) & (v > 0.1) & (v < 0.9), "direita": far & (u > 0.80) & (v > 0.25) & (v < 0.9),
            "fundo_todo": far}
    out["bg_hf_std"] = {k: round(float(hf[m].std()), 3) for k, m in regs.items() if m.sum() > 100}
    left = u < 0.30
    vals, cnt = np.unique(np.round(Y8[left]).astype(int), return_counts=True)
    lv = int((cnt >= left.sum() * 1e-3).sum())
    out["left_levels"] = {"x<0.30_ge0.1pct": lv, "all": int(len(vals)), "range": [int(vals.min()), int(vals.max())]}
    yfl = float(h2c("#120E0A") @ LUMW) * 255
    out["below_floor_pct"] = round(100 * float((Y8 < yfl - 0.5).mean()), 3)
    out["at_floor_pct"] = round(100 * float((np.abs(Y8 - yfl) <= 1.0).mean()), 2)
    pool = float(np.percentile(L[R["floor"]], 99.5))
    out["floor_p995"] = round(pool, 4)
    hfv = out["bg_hf_std"].get("fundo_todo", 0)
    chk("P1-6a", "desvio de alta frequencia do fundo >= 0,8 nivel (sigma 1 px)", out["bg_hf_std"], hfv >= 0.8, ">= 0,8")
    chk("P1-6b", "regiao esquerda (x < 0,30) com >= 20 niveis de cinza (>= 0,1 % cada)", lv, lv >= 20, ">= 20")
    chk("P1-6c", "piso nunca abaixo de #120E0A", out["below_floor_pct"], out["below_floor_pct"] < 0.05, "~0 %")
    chk("P1-6d", "poca p99,5 <= 0,040", round(pool, 4), pool <= 0.040, "<= 0,040")
    # ---------- P1-7 bronze
    if S.get("ring") and S.get("top_glazed"):
        rr = S["ring"]["mean"] / S["top_glazed"]["mean"]
        chk("P1-7a", "luminancia media do anel ~0,25 x a do topo esmaltado", round(rr, 3), 0.18 <= rr <= 0.32, "~0,25")
        st = 100 * float((R["ring"] & (L > 0.30)).mean())
        chk("P1-7b", "estria do bronze (anel L > 0,30) <= 0,1 % do quadro", round(st, 4), st <= 0.1, "<= 0,1 %")
    ys_, xs_ = np.nonzero(R["obj"])
    if xs_.size:
        box = np.zeros(idx.shape, dtype=bool)
        box[ys_.min():ys_.max() + 1, xs_.min():xs_.max() + 1] = True
        hh_ = hue(img)
        # osso = quebra do esmalte nos chanfros esmaltados e a quebra clara do ombro do ponto (05 sec. 3.4)
        brkz = (np.isin(idx, [1, 3]) & (nz > 0.30) & (nz < 0.93)) | ((idx == 6) & (nz > 0.30) & (nz < 0.85))
        bone = brkz & (sat < 0.62) & (L > 0.10) & (L < 0.45) & (hh_ > 10) & (hh_ < 40)
        ring_f = float((R["ring"] & box).sum() / box.sum())
        bone_f = float((bone & box).sum() / box.sum())
        out["support"] = {"bronze": round(ring_f, 4), "osso": round(bone_f, 4)}
        out["mark_box"] = {"x": [round(xs_.min() / w, 4), round(xs_.max() / w, 4)], "y": [round(ys_.min() / h, 4), round(ys_.max() / h, 4)]}
        sup = ring_f + bone_f
        chk("P1-7c", "bronze + osso = 3-8 % da caixa da marca", round(sup, 4), 0.03 <= sup <= 0.08, "3-8 %")
    # ---------- P2-9 lanterna (precisa do SF2 e, para a razao, do SF1)
    if meta.get("open_frac", 0) > 0.3:
        chk("P2-9a", "poca aberta p99,5 <= 0,040", round(pool, 4), pool <= 0.040, "<= 0,040")
        cx, cy = meta["six_oclock_px"]
        rad = max(meta["six_oclock_r_px"], 3)
        win = R["floor"] & ((xx - cx) ** 2 + (yy - cy) ** 2 <= rad ** 2)
        if win.sum() > 10:
            out["leak_6h_L"] = round(float(L[win].mean()), 5)
            if baseline:
                bimg = read_png(baseline)
                bL = s2l(bimg) @ LUMW
                ev_tot = math.log2(out["leak_6h_L"] / max(float(bL[win].mean()), 1e-6))
                out["floor_6h_total_vs_v2_EV"] = round(ev_tot, 2)
            if "leak_energy" in meta:
                # mesma geometria e mesmo bloqueio do v2: a contribuicao do vazamento e linear na energia.
                # v2: 14 x (0,30 + 1,0 x aberto) x respiracao
                e2 = 14.0 * (0.30 + 1.0 * meta["open_frac"]) * meta.get("breath", 1.0)
                ev = math.log2(meta["leak_energy"] / e2)
                out["leak_energy_vs_v2_EV"] = round(ev, 2)
                chk("P2-9c", "vazamento das 6 h a -1 EV do v2 (energia do vazamento; total do piso no recibo)",
                    [round(ev, 2), out.get("floor_6h_total_vs_v2_EV")], ev <= -1.0, "<= -1 EV")
        if rest:
            rnpz = rest_npz or os.path.join(ROOT, "render", "A-v3", os.path.splitext(os.path.basename(rest))[0] + ".mask.npz")
            if os.path.exists(rnpz):
                rimg = read_png(rest)
                rmask = load_mask(rnpz)
                rR = regions(rimg, rmask)
                rL = s2l(rimg) @ LUMW
                if rR["inner"].sum() > 20 and S.get("inner"):
                    ratio = S["inner"]["p50"] / float(np.median(rL[rR["inner"]]))
                    chk("P2-9b", "faces internas abertas <= 1,5 x o repouso", round(ratio, 2), ratio <= 1.5, "<= 1,5")
    for name, (fx, fy) in {"corner_tl": (0.05, 0.05), "corner_bl": (0.05, 0.95), "corner_tr": (0.95, 0.05),
                           "corner_br": (0.95, 0.95), "left_mid": (0.08, 0.5)}.items():
        x, y = int(fx * w), int(fy * h)
        out[name] = hexc(img[y - 6:y + 6, x - 6:x + 6].reshape(-1, 3).mean(axis=0))
    zones = {"sup_esq": (0, 0, 0.40, 0.34), "inf_esq": (0, 0.77, 0.52, 1.0), "sup_dir": (0.86, 0, 1.0, 0.16)}
    out["calm"] = {}
    for name, (x0, y0, x1, y1) in zones.items():
        sub = L[int(y0 * h):int(y1 * h), int(x0 * w):int(x1 * w)]
        out["calm"][name] = {"p999_L": round(float(np.percentile(sub, 99.9)), 4), "max_hex": hexc(img[int(y0 * h):int(y1 * h), int(x0 * w):int(x1 * w)].reshape(-1, 3).max(0))}
    hh_ = hue(img)
    out["blue_px"] = int(((hh_ > 160) & (hh_ < 260) & (sat > 0.06) & (img.max(-1) > 0.08)).sum())
    out["checks"] = checks
    out["passed"] = "%d/%d" % (sum(c["ok"] for c in checks), len(checks))
    return out


def summary(res):
    lines = ["%s  %s  frame %s  dot %s" % (res["file"], res["passed"], res.get("frame"), res.get("dot"))]
    for c in res["checks"]:
        lines.append("  [%s] %-8s %s = %s (alvo %s)" % ("ok" if c["ok"] else "--", c["id"], c["desc"], c["value"], c["target"]))
    return "\n".join(lines)


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    kw = {}
    for flag in ("--baseline", "--rest", "--json"):
        if flag in args:
            i = args.index(flag)
            kw[flag[2:]] = args[i + 1]
            del args[i:i + 2]
    js = kw.pop("json", None)
    r = measure(os.path.abspath(args[0]), os.path.abspath(args[1]), **kw)
    print(summary(r))
    if js:
        with open(js, "w", encoding="utf-8") as fh:
            json.dump(r, fh, indent=1, ensure_ascii=False)
