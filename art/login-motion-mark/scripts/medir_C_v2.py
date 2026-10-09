"""Regua de medicao da prancha C (rodada 2) - numpy puro, sem bpy, sem PIL.

  python.exe medir_C_v2.py <png> [--planta] [--json out.json]

Mede contra 05-regua-visual.md §1.1/§3.1:
  - "marca" = pixels quentes e saturados (R > 90, S > 0,45, R > G >= B-5): saturacao media,
    mediana, p99,8, razao p98/p02 (L linear Rec.709)
  - % do quadro com L > 0,6 e com L > L(#FFE6D6), e onde caem
  - por peca (mascara do SVG projetado, so no alinhamento): p05/p50/p95, p95/p05, terco
    iluminado (mediana acima do p67) e Delta E 2000 contra a ancora
  - zonas calmas (sup-esq, inf-esq, sup-dir): media e maximo
  - saturacao dos realces (L > 0,30): realce claro, nao laranja
"""
import json
import math
import os
import struct
import sys
import zlib

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
import markgeo  # noqa: E402

LENS, SENSOR, S9 = 50.0, 36.0, 0.75 / 11.0
SHIFT_X, SHIFT_Y = -0.08, 0.03


# ----------------------------------------------------------------------------- PNG
def read_png(path):
    try:
        import bpy  # dentro do Blender: leitor nativo (rapido)
        img = bpy.data.images.load(path, check_existing=False)
        img.colorspace_settings.name = "Non-Color"
        w, h = img.size
        a = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(a)
        bpy.data.images.remove(img)
        return a.reshape(h, w, 4)[::-1, :, :3].astype(np.float64)
    except ImportError:
        return read_png_numpy(path)


def read_png_numpy(path):
    with open(path, "rb") as fh:
        data = fh.read()
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    pos, idat, w = 8, [], None
    while pos < len(data):
        ln = struct.unpack(">I", data[pos:pos + 4])[0]
        typ = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + ln]
        if typ == b"IHDR":
            w, h, depth, ctype, _, _, inter = struct.unpack(">IIBBBBB", body)
            assert inter == 0
        elif typ == b"IDAT":
            idat.append(body)
        elif typ == b"IEND":
            break
        pos += 12 + ln
    ch = {2: 3, 6: 4, 0: 1, 4: 2}[ctype]
    bpp_b = depth // 8
    raw = np.frombuffer(zlib.decompress(b"".join(idat)), dtype=np.uint8)
    stride = w * ch * bpp_b
    raw = raw.reshape(h, stride + 1)
    out = np.zeros((h, stride), dtype=np.int32)
    bpp = ch * bpp_b
    prev = np.zeros(stride, dtype=np.int32)
    for y in range(h):
        f = raw[y, 0]
        line = raw[y, 1:].astype(np.int32)
        if f == 0:
            cur = line
        elif f == 1:
            cur = line.copy()
            for i in range(bpp, stride, bpp):
                cur[i:i + bpp] = (cur[i:i + bpp] + cur[i - bpp:i]) & 255
            # vetorizacao do Sub e lenta por bytes; o loop acima anda de pixel em pixel
        elif f == 2:
            cur = (line + prev) & 255
        elif f == 3:
            cur = line.copy()
            for i in range(stride):
                a = cur[i - bpp] if i >= bpp else 0
                cur[i] = (cur[i] + ((a + prev[i]) >> 1)) & 255
        elif f == 4:
            cur = line.copy()
            for i in range(stride):
                a = cur[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                cur[i] = (cur[i] + pr) & 255
        else:
            raise ValueError("filtro %d" % f)
        out[y] = cur
        prev = cur
    if bpp_b == 2:
        out = out.reshape(h, w * ch, 1)
        o16 = (out[:, 0::2, 0] << 8) | out[:, 1::2, 0]
        img = o16.reshape(h, w, ch).astype(np.float64) / 65535.0
    else:
        img = out.reshape(h, w, ch).astype(np.float64) / 255.0
    if ch == 1:
        img = np.repeat(img, 3, axis=2)
    return img[..., :3]


def s2l(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def lum(img):
    lin = s2l(img)
    return 0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2]


def hsv_s(img):
    mx = img.max(-1)
    mn = img.min(-1)
    return np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-9), 0.0)


def hue(img):
    r, g, b = img[..., 0], img[..., 1], img[..., 2]
    mx = img.max(-1)
    mn = img.min(-1)
    d = np.maximum(mx - mn, 1e-9)
    h = np.where(mx == r, ((g - b) / d) % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4))
    return h * 60.0


def hexc(c):
    c = np.clip(np.asarray(c) * 255.0, 0, 255)
    return "#%02X%02X%02X" % tuple(int(round(x)) for x in c)


def lab(c):
    lin = s2l(np.asarray(c, dtype=np.float64))
    M = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]])
    xyz = M @ lin / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 216 / 24389, np.cbrt(xyz), (24389 / 27 * xyz + 16) / 116)
    return np.array([116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])])


def de2000(c1, c2):
    L1, a1, b1 = lab(c1)
    L2, a2, b2 = lab(c2)
    C1, C2 = math.hypot(a1, b1), math.hypot(a2, b2)
    Cb = (C1 + C2) / 2
    G = 0.5 * (1 - math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)))
    a1p, a2p = (1 + G) * a1, (1 + G) * a2
    C1p, C2p = math.hypot(a1p, b1), math.hypot(a2p, b2)
    h1p = math.degrees(math.atan2(b1, a1p)) % 360
    h2p = math.degrees(math.atan2(b2, a2p)) % 360
    dLp, dCp = L2 - L1, C2p - C1p
    dh = h2p - h1p
    if C1p * C2p == 0:
        dh = 0
    elif dh > 180:
        dh -= 360
    elif dh < -180:
        dh += 360
    dHp = 2 * math.sqrt(C1p * C2p) * math.sin(math.radians(dh / 2))
    Lbp, Cbp = (L1 + L2) / 2, (C1p + C2p) / 2
    if C1p * C2p == 0:
        hbp = h1p + h2p
    elif abs(h1p - h2p) <= 180:
        hbp = (h1p + h2p) / 2
    else:
        hbp = (h1p + h2p + 360) / 2 if h1p + h2p < 360 else (h1p + h2p - 360) / 2
    T = 1 - 0.17 * math.cos(math.radians(hbp - 30)) + 0.24 * math.cos(math.radians(2 * hbp)) + 0.32 * math.cos(math.radians(3 * hbp + 6)) - 0.20 * math.cos(math.radians(4 * hbp - 63))
    dth = 30 * math.exp(-(((hbp - 275) / 25) ** 2))
    Rc = 2 * math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7))
    SL = 1 + 0.015 * (Lbp - 50) ** 2 / math.sqrt(20 + (Lbp - 50) ** 2)
    SC = 1 + 0.045 * Cbp
    SH = 1 + 0.015 * Cbp * T
    RT = -math.sin(math.radians(2 * dth)) * Rc
    return math.sqrt((dLp / SL) ** 2 + (dCp / SC) ** 2 + (dHp / SH) ** 2 + RT * (dCp / SC) * (dHp / SH))


def h2c(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)])


# ----------------------------------------------------------------------------- mascaras do SVG
def svg_px(u, v, S):
    k = (LENS / SENSOR) * S9 / 9.0
    xn = (u - 24.0) * k - SHIFT_X
    yn = (24.0 - v) * k - SHIFT_Y
    return (xn + 0.5) * S, (0.5 - yn) * S


def poly_mask(S, pts):
    P = np.array([svg_px(u, v, S) for u, v in pts])
    x0, y0 = np.floor(P.min(0)).astype(int) - 2
    x1, y1 = np.ceil(P.max(0)).astype(int) + 2
    yy, xx = np.mgrid[y0:y1, x0:x1] + 0.5
    inside = np.zeros(xx.shape, dtype=bool)
    for i in range(len(P)):
        xa, ya = P[i]
        xb, yb = P[(i + 1) % len(P)]
        cond = (ya > yy) != (yb > yy)
        xi = xa + (yy - ya) * (xb - xa) / ((yb - ya) if yb != ya else 1e-9)
        inside ^= cond & (xx < xi)
    m = np.zeros((S, S), dtype=bool)
    m[y0:y1, x0:x1] = inside
    return m


def disk_mask(S, r_in, r_out):
    cx, cy = svg_px(24.0, 24.0, S)
    k = (LENS / SENSOR) * S9 / 9.0 * S
    yy, xx = np.mgrid[0:S, 0:S] + 0.5
    d = np.hypot(xx - cx, yy - cy)
    return (d >= r_in * k) & (d <= r_out * k)


def erode(m, n):
    out = m.copy()
    for _ in range(n):
        o = out.copy()
        o[1:] &= out[:-1]
        o[:-1] &= out[1:]
        o[:, 1:] &= out[:, :-1]
        o[:, :-1] &= out[:, 1:]
        out = o
    return out


# ----------------------------------------------------------------------------- medidas
def stats(img, L, m):
    if m.sum() == 0:
        return {}
    Lm = L[m]
    p = np.percentile(Lm, [2, 5, 50, 95, 98])
    lit = m & (L >= np.percentile(Lm, 67))
    med = np.median(img[m], axis=0)
    litc = np.median(img[lit], axis=0)
    return {"p05": round(float(p[1]), 4), "p50": round(float(p[2]), 4), "p95": round(float(p[3]), 4),
            "p95_p05": round(float(p[3] / max(p[1], 1e-6)), 2), "p98_p02": round(float(p[4] / max(p[0], 1e-6)), 2),
            "median": hexc(med), "lit_third": hexc(litc), "sat_mean": round(float(hsv_s(img[m]).mean()), 3),
            "max_L": round(float(Lm.max()), 3), "lit_third_rgb": litc.tolist()}


def measure(path, planta=False):
    img = read_png(path)
    S = img.shape[0]
    L = lum(img)
    sat = hsv_s(img)
    R, G, B = img[..., 0] * 255, img[..., 1] * 255, img[..., 2] * 255
    brand = (R > 90) & (sat > 0.45) & (R > G) & (G >= B - 5)
    out = {"file": os.path.basename(path), "res": S}
    if brand.sum():
        Lb = L[brand]
        p = np.percentile(Lb, [2, 98, 99.8])
        idx998 = np.argsort(Lb)[int(0.998 * (len(Lb) - 1))]
        out["brand"] = {"px_pct": round(100 * brand.mean(), 2), "sat_mean": round(float(sat[brand].mean()), 3),
                        "median": hexc(np.median(img[brand], axis=0)), "p99_8": hexc(img[brand][idx998]),
                        "p98_p02": round(float(p[1] / max(p[0], 1e-6)), 2)}
    yy, xx = (np.mgrid[0:S, 0:S] + 0.5) / S
    hi = L > 0.6
    white = L > 0.81  # luminancia de #FFE6D6
    calm = {"sup_esq": (xx < 0.40) & (yy < 0.34), "inf_esq": (xx < 0.52) & (yy > 0.77), "sup_dir": (xx > 0.86) & (yy < 0.16)}
    ell = ((xx - 0.58) / 0.34) ** 2 + ((yy - 0.53) / 0.30) ** 2 <= 1.0
    out["hi_L06_pct"] = round(100 * hi.mean(), 3)
    out["hi_L06_in_center_pct"] = round(100 * (hi & ell).sum() / max(hi.sum(), 1), 1)
    out["above_FFE6D6_pct"] = round(100 * white.mean(), 3)
    hl = L > 0.30
    out["highlights_L03"] = {"pct": round(100 * hl.mean(), 3), "sat_mean": round(float(sat[hl].mean()), 3) if hl.any() else None,
                             "median": hexc(np.median(img[hl], axis=0)) if hl.any() else None}
    out["calm"] = {}
    for k, m in calm.items():
        out["calm"][k] = {"mean": hexc(img[m].mean(0)), "max8": int(round(img[m].max() * 255)), "p99_L": round(float(np.percentile(L[m], 99)), 4),
                          "hi": int((hi & m).sum())}
    out["frame_dark_L002_pct"] = round(100 * (L < 0.02).mean(), 1)
    out["blue_px"] = int(((hue(img) > 160) & (hue(img) < 260) & (sat > 0.06) & (img.max(-1) > 0.08)).sum())
    if not planta:
        pieces = {}
        for name, (d, _) in markgeo.PATHS.items():
            pts, _ = markgeo.outline(d)
            m = poly_mask(S, pts)
            pieces[name] = {"face": stats(img, L, erode(m, max(2, S // 160))),
                            "rim": {"p99_L": round(float(np.percentile(L[m & ~erode(m, max(2, S // 200))], 99)), 3)}}
        pieces["dot"] = {"face": stats(img, L, disk_mask(S, 0, 5.2))}
        pieces["ring"] = {"face": stats(img, L, disk_mask(S, 11.0, 12.0) & ~np.any([poly_mask(S, markgeo.outline(d)[0]) for d, _ in markgeo.PATHS.values()], axis=0))}
        anchors = {"corner_tl": "#C33C18", "corner_br": "#C33C18", "corner_tr": "#933116", "corner_bl": "#933116", "ring": "#432012"}
        for k, a in anchors.items():
            f = pieces[k]["face"]
            if f:
                f["dE2000_lit_vs_" + a] = round(de2000(np.array(f["lit_third_rgb"]), h2c(a)), 1)
                f["dE2000_median_vs_" + a] = round(de2000(h2c(f["median"]), h2c(a)), 1)
        for k in pieces:
            pieces[k]["face"].pop("lit_third_rgb", None)
        out["pieces"] = pieces
        nearL = np.mean([pieces[k]["face"]["p50"] for k in ("corner_tl", "corner_br")])
        out["dot_vs_near_EV"] = round(math.log2(pieces["dot"]["face"]["p50"] / nearL), 2)
        out["far_vs_near_L"] = round(np.mean([pieces[k]["face"]["p50"] for k in ("corner_tr", "corner_bl")]) / nearL, 3)
    # borda do quadro (piso/vazio): faixa de 3 % nas quatro bordas
    edge = (xx < 0.03) | (xx > 0.97) | (yy < 0.03) | (yy > 0.97)
    out["frame_edge"] = {"mean": hexc(img[edge].mean(0)), "max8": int(round(img[edge].max() * 255))}
    # piso: faixa inferior fora da marca
    floor = (yy > 0.72) & (xx > 0.30) & (xx < 0.95)
    out["floor_band"] = {"p50": hexc(np.median(img[floor], axis=0)), "p99_L": round(float(np.percentile(L[floor], 99)), 4),
                         "max_hex": hexc(img[floor][np.argmax(L[floor])]), "sat_mean": round(float(sat[floor].mean()), 3)}
    return out


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    js = None
    if "--json" in args:
        js = args[args.index("--json") + 1]
    res = measure(os.path.abspath(args[0]), planta="--planta" in args)
    txt = json.dumps(res, indent=1, ensure_ascii=False)
    print(txt)
    if js:
        with open(js, "w", encoding="utf-8") as fh:
            fh.write(txt)
