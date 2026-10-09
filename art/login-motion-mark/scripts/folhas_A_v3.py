"""Folhas da rodada 3 do A: compostos do login, trio do ponto, contact sheet, regua lado a lado e prova
de sombras x7 no H.264. numpy + OpenImageIO (vem no Python do Blender), sem bpy.

  py = "C:\\Program Files\\Blender Foundation\\Blender 5.2\\5.2\\python\\bin\\python.exe"
  py folhas_A_v3.py trio      <a.png> <b.png> <c.png> [<d.png>] --out prancha/A-v3-ponto-trio.png
  py folhas_A_v3.py mini      <sf1.png> <sf2.png> <sf1.npz> <sf2.npz> --out prancha/A-v3-miniaturas.png
  py folhas_A_v3.py regua     <sf1.png> <sf1.json> <v2.png> --out prancha/A-v3-regua.png
  py folhas_A_v3.py sombras   <png> [<png v2>] --out render/A-v3/sombras-x7.png
  py folhas_A_v3.py login     <png> --sizes 1920x1080,1440x900,390x240 --prefix <prefixo>
"""
import json
import math
import os
import subprocess
import sys
import tempfile

import numpy as np
import OpenImageIO as oiio

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
REPO = os.path.abspath(os.path.join(ROOT, "..", ".."))
FFMPEG = os.path.join(REPO, "restaurant-os", ".local", "dev", "tools", "python", "imageio_ffmpeg", "binaries",
                      "ffmpeg-win-x86_64-v7.1.exe")
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
import markgeo  # noqa: E402

LUMW = np.array([0.2126, 0.7152, 0.0722])


# ----------------------------------------------------------------------------- E/S e cor
def read(path):
    return oiio.ImageBuf(path).get_pixels(oiio.FLOAT)[..., :3].astype(np.float64)


def write(path, rgb01, seed=11):
    rng = np.random.default_rng(seed)
    h, w, _ = rgb01.shape
    q = np.clip(np.round((np.clip(rgb01, 0, 1) + (rng.random((h, w, 3)) - rng.random((h, w, 3))) / 255.0) * 255.0), 0, 255).astype(np.uint8)
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    b = oiio.ImageBuf(oiio.ImageSpec(w, h, 3, oiio.UINT8))
    b.set_pixels(oiio.ROI(), q)
    b.write(path)


def s2l(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def l2s(c):
    c = np.clip(np.asarray(c, dtype=np.float64), 0.0, None)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)


def h2c(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)])


def resize(rgb01, w, h, filt="lanczos3"):
    """Reamostragem em luz linear (como o navegador deveria), lanczos."""
    src = oiio.ImageBuf(oiio.ImageSpec(rgb01.shape[1], rgb01.shape[0], 3, oiio.FLOAT))
    src.set_pixels(oiio.ROI(), s2l(rgb01).astype(np.float32))
    dst = oiio.ImageBufAlgo.resize(src, filtername=filt, roi=oiio.ROI(0, w, 0, h, 0, 1, 0, 3))
    return l2s(np.clip(dst.get_pixels(oiio.FLOAT)[..., :3].astype(np.float64), 0, None))


def nearest(rgb, k):
    return np.repeat(np.repeat(rgb, k, axis=0), k, axis=1)


def over(dst, color, alpha):
    a = np.clip(alpha, 0, 1)[..., None]
    return dst * (1 - a) + np.asarray(color)[None, None, :] * a


def rrect_mask(h, w, x0, y0, x1, y1, r):
    yy, xx = np.mgrid[0:h, 0:w]
    px, py = xx + 0.5, yy + 0.5
    cx = np.clip(px, x0 + r, x1 - r)
    cy = np.clip(py, y0 + r, y1 - r)
    d = np.sqrt((px - cx) ** 2 + (py - cy) ** 2) - r
    return np.clip(0.5 - d, 0, 1)


def outline_mask(h, w, x0, y0, x1, y1, r, t=1.0):
    return np.clip(rrect_mask(h, w, x0, y0, x1, y1, r) - rrect_mask(h, w, x0 + t, y0 + t, x1 - t, y1 - t, max(0, r - t)), 0, 1)


def paste(canvas, img, x, y):
    h, w = img.shape[:2]
    H, W = canvas.shape[:2]
    x0, y0, x1, y1 = max(0, x), max(0, y), min(W, x + w), min(H, y + h)
    if x1 > x0 and y1 > y0:
        canvas[y0:y1, x0:x1] = img[y0 - y:y1 - y, x0 - x:x1 - x]
    return canvas


# ----------------------------------------------------------------------------- fonte 5x7 (rotulos)
_F = {
    "A": "01110 10001 10001 11111 10001 10001 10001", "B": "11110 10001 10001 11110 10001 10001 11110",
    "C": "01110 10001 10000 10000 10000 10001 01110", "D": "11110 10001 10001 10001 10001 10001 11110",
    "E": "11111 10000 10000 11110 10000 10000 11111", "F": "11111 10000 10000 11110 10000 10000 10000",
    "G": "01110 10001 10000 10111 10001 10001 01111", "H": "10001 10001 10001 11111 10001 10001 10001",
    "I": "01110 00100 00100 00100 00100 00100 01110", "J": "00111 00010 00010 00010 00010 10010 01100",
    "K": "10001 10010 10100 11000 10100 10010 10001", "L": "10000 10000 10000 10000 10000 10000 11111",
    "M": "10001 11011 10101 10101 10001 10001 10001", "N": "10001 10001 11001 10101 10011 10001 10001",
    "O": "01110 10001 10001 10001 10001 10001 01110", "P": "11110 10001 10001 11110 10000 10000 10000",
    "Q": "01110 10001 10001 10001 10101 10010 01101", "R": "11110 10001 10001 11110 10100 10010 10001",
    "S": "01111 10000 10000 01110 00001 00001 11110", "T": "11111 00100 00100 00100 00100 00100 00100",
    "U": "10001 10001 10001 10001 10001 10001 01110", "V": "10001 10001 10001 10001 10001 01010 00100",
    "W": "10001 10001 10001 10101 10101 10101 01010", "X": "10001 10001 01010 00100 01010 10001 10001",
    "Y": "10001 10001 01010 00100 00100 00100 00100", "Z": "11111 00001 00010 00100 01000 10000 11111",
    "0": "01110 10001 10011 10101 11001 10001 01110", "1": "00100 01100 00100 00100 00100 00100 01110",
    "2": "01110 10001 00001 00010 00100 01000 11111", "3": "11111 00010 00100 00010 00001 10001 01110",
    "4": "00010 00110 01010 10010 11111 00010 00010", "5": "11111 10000 11110 00001 00001 10001 01110",
    "6": "00110 01000 10000 11110 10001 10001 01110", "7": "11111 00001 00010 00100 01000 01000 01000",
    "8": "01110 10001 10001 01110 10001 10001 01110", "9": "01110 10001 10001 01111 00001 00010 01100",
    " ": "00000 00000 00000 00000 00000 00000 00000", ".": "00000 00000 00000 00000 00000 01100 01100",
    ",": "00000 00000 00000 00000 01100 00100 01000", "-": "00000 00000 00000 11111 00000 00000 00000",
    "/": "00001 00010 00010 00100 01000 01000 10000", "%": "11001 11010 00010 00100 01000 01011 10011",
    ":": "00000 01100 01100 00000 01100 01100 00000", "(": "00010 00100 01000 01000 01000 00100 00010",
    ")": "01000 00100 00010 00010 00010 00100 01000", "=": "00000 00000 11111 00000 11111 00000 00000",
    "<": "00010 00100 01000 10000 01000 00100 00010", ">": "01000 00100 00010 00001 00010 00100 01000",
    "+": "00000 00100 00100 11111 00100 00100 00000", "#": "01010 01010 11111 01010 11111 01010 01010",
    "*": "00000 10101 01110 11111 01110 10101 00000", "|": "00100 00100 00100 00100 00100 00100 00100",
}
FONT = {k: np.array([[c == "1" for c in row] for row in v.split()], dtype=float) for k, v in _F.items()}


def text(canvas, x, y, s, scale=2, color=(0.93, 0.90, 0.84), alpha=1.0):
    s = s.upper()
    cx = x
    for ch in s:
        g = FONT.get(ch, FONT["*"])
        gg = nearest(g, scale)
        h, w = gg.shape
        H, W = canvas.shape[:2]
        if 0 <= y and y + h <= H and 0 <= cx and cx + w <= W:
            reg = canvas[y:y + h, cx:cx + w]
            canvas[y:y + h, cx:cx + w] = over(reg, np.array(color), gg * alpha)
        cx += (5 + 1) * scale
    return canvas


def text_w(s, scale=2):
    return len(s) * 6 * scale


# ----------------------------------------------------------------------------- composto do login
def _brand_icon(S):
    polys = [markgeo.outline(d)[0] for d, _ in markgeo.PATHS.values()]
    import look_A  # so pelo raster (puro numpy)
    mk = np.zeros((S, S))
    for (d, op), pts in zip(markgeo.PATHS.values(), polys):
        mk = np.maximum(mk, look_A.raster_polys([pts], 0, 48, 0, 48, S, S, ss=4) * op)
    circ = [(24 + 5.5 * math.cos(a), 24 + 5.5 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 64, endpoint=False)]
    return np.maximum(mk, look_A.raster_polys([circ], 0, 48, 0, 48, S, S, ss=4))


def _veil(panel):
    H, PW = panel.shape[:2]
    yy = (np.arange(H) + 0.5) / H
    stops = [(0.0, 0.48), (0.34, 0.06), (0.56, 0.08), (1.0, 0.70)]
    av = np.interp(yy, [s[0] for s in stops], [s[1] for s in stops])
    panel = over(panel, np.array([17, 12, 8]) / 255.0, np.repeat(av[:, None], PW, axis=1))
    xx = (np.arange(PW) + 0.5) / PW
    ah = np.interp(xx, [0.0, 0.55, 1.0], [0.24, 0.0, 0.0])
    return over(panel, np.array([14, 12, 8]) / 255.0, np.repeat(ah[None, :], H, axis=0))


def login_composite(frame_rgb, out_path, W=1920, H=1080, zones=True, posx=None, copy="v3", posy=None, brand_box=None):
    """Quadro mestre (quadrado, sRGB 0..1) como o painel do login o mostraria (login.css):
    desktop: colunas minmax(0,1fr) / minmax(420px, 34%), cover center 55% (40% 55% em 821-1100), veu ::after;
    mobile (<= 820): recorte do encoder y 1/6-5/6 (720x480), cover center 58% na faixa W x H, sem o texto."""
    N = frame_rgb.shape[0]
    line = np.array([0xFF, 0x9A, 0x72]) / 255.0
    ivory = np.array([0xF8, 0xF5, 0xEF]) / 255.0
    ink = np.array([0x2A, 0x24, 0x1E]) / 255.0
    if W > 820:
        right = max(420, int(round(0.34 * W)))
        PW = W - right
        side = max(PW, H)
        scaled = resize(frame_rgb, side, side)
        if posx is None:
            posx = 0.40 if W <= 1100 else 0.5
        ox, oy = int(round((side - PW) * posx)), int(round((side - H) * 0.55))
        panel = scaled[oy:oy + H, ox:ox + PW].copy()
        vis = {"panel": [PW, H], "master_x": [ox / side, (ox + PW) / side], "master_y": [oy / side, (oy + H) / side]}
        panel = _veil(panel)
        canvas = np.zeros((H, W, 3))
        canvas[:, :PW] = panel
        canvas[:, PW:] = np.array([0xFB, 0xF9, 0xF5]) / 255.0
        pad = int(round(min(44, max(24, 0.035 * W))))
        S = 30
        mk = _brand_icon(S)
        reg = canvas[pad:pad + S, pad:pad + S]
        canvas[pad:pad + S, pad:pad + S] = over(reg, np.array([0xFF, 0x8D, 0x6B]) / 255.0, mk)
        canvas = over(canvas, ivory, rrect_mask(H, W, pad + S + 10, pad + 10, pad + S + 10 + 112, pad + 21, 3) * 0.85)
        if zones:
            canvas = over(canvas, line, outline_mask(H, W, pad - 8, pad - 8, pad + S + 132, pad + S + 8, 6) * 0.55)
        bx0, by1 = pad, H - pad
        fs = min(34, max(24, 0.024 * W))
        rows = [(fs, 0.95, 400), (fs, 0.95, 300), (0, 0, 0), (15, 0.62, 440), (15, 0.62, 410), (15, 0.62, 250)]
        if copy == "v5":   # rodada 4: o login V5 de hoje so tem o h2 (2 linhas, clamp(24px, 2,4vw, 34px)/1,08)
            rows = [(fs, 0.95, 400), (fs, 0.95, 300)]
        yb = by1
        blocks = []
        for hgt, al, wid in reversed(rows):
            if hgt == 0:
                yb -= 14
                continue
            lh = int(hgt * 1.45)
            y0 = yb - lh + int((lh - hgt * 0.72) / 2)
            blocks.append((y0, wid, hgt, al))
            yb -= lh
        for y0, wid, hgt, al in blocks:
            canvas = over(canvas, ivory, rrect_mask(H, W, bx0, y0, bx0 + wid, y0 + int(hgt * 0.72), 3) * al)
        if zones:
            canvas = over(canvas, line, outline_mask(H, W, bx0 - 8, yb - 8, bx0 + 448, by1 + 8, 6) * 0.55)
        cx, cy = PW - 24 - 22, 24 + 22
        ax0 = PW + (right - 420) // 2
        fy = H // 2 - 210
        canvas = over(canvas, ink, rrect_mask(H, W, ax0, fy + 0, ax0 + 260, fy + 26, 4) * 0.85)
        canvas = over(canvas, ink, rrect_mask(H, W, ax0, fy + 42, ax0 + 340, fy + 56, 4) * 0.35)
        for yy0 in (fy + 110, fy + 200):
            canvas = over(canvas, ink, rrect_mask(H, W, ax0, yy0 - 22, ax0 + 90, yy0 - 12, 3) * 0.45)
            canvas = over(canvas, ink, outline_mask(H, W, ax0, yy0, ax0 + 420, yy0 + 52, 10, 1.2) * 0.25)
        cta = (ax0, fy + 290, ax0 + 420, fy + 342)
        canvas = over(canvas, np.array([0xC3, 0x3C, 0x18]) / 255.0, rrect_mask(H, W, *cta, 10))
        canvas = over(canvas, np.array([1.0, 1.0, 1.0]), rrect_mask(H, W, ax0 + 170, cta[1] + 21, ax0 + 250, cta[1] + 31, 3) * 0.9)
        vis["cta"] = list(cta)
    else:
        if frame_rgb.shape[0] != frame_rgb.shape[1]:
            # rodada 5: quadro do passe MOBILE proprio (720x480 nativo), sem o recorte do encoder
            crop0, crop1 = 0, frame_rgb.shape[0]
        else:
            crop0, crop1 = int(round(N / 6)), int(round(5 * N / 6))
        src = frame_rgb[crop0:crop1]
        sh, sw = src.shape[:2]
        s = max(W / sw, H / sh)
        dw, dh = int(math.ceil(sw * s)), int(math.ceil(sh * s))
        scaled = resize(src, dw, dh)
        ox, oy = int(round((dw - W) * 0.5)), int(round((dh - H) * (0.58 if posy is None else posy)))
        canvas = _veil(scaled[oy:oy + H, ox:ox + W].copy())
        PW = W
        pad = 24
        S = 22
        mk = _brand_icon(S)
        reg = canvas[pad:pad + S, pad:pad + S]
        canvas[pad:pad + S, pad:pad + S] = over(reg, np.array([0xFF, 0x8D, 0x6B]) / 255.0, mk)
        canvas = over(canvas, ivory, rrect_mask(H, W, pad + S + 8, pad + 7, pad + S + 8 + 98, pad + 16, 3) * 0.85)
        if zones:
            canvas = over(canvas, line, outline_mask(H, W, pad - 6, pad - 6, pad + S + 112, pad + S + 6, 5) * 0.55)
        cx, cy = W - 24 - 22, 24 + 22
        vis = {"strip": [W, H], "master_y": [(crop0 + oy / s) / N, (crop0 + (oy + H) / s) / N],
               "master_x": [ox / s / N, (ox + W) / s / N],
               # caixa da marca do HTML (contorno desenhado) em pixels da faixa e no quadro de origem (0..1)
               "brand_box_px": [pad - 6, pad - 6, pad + S + 112, pad + S + 6],
               "brand_box_src": [(ox + pad - 6) / s / src.shape[1], (crop0 + (oy + pad - 6) / s) / frame_rgb.shape[0],
                                 (ox + pad + S + 112) / s / src.shape[1], (crop0 + (oy + pad + S + 6) / s) / frame_rgb.shape[0]]}
    yy2, xx2 = np.mgrid[0:H, 0:W]
    dd = np.sqrt((xx2 + 0.5 - cx) ** 2 + (yy2 + 0.5 - cy) ** 2)
    canvas = over(canvas, np.array([18, 15, 11]) / 255.0, np.clip(22.5 - dd, 0, 1) * 0.7)
    canvas = over(canvas, ivory, np.clip(1 - np.abs(dd - 21.5), 0, 1) * 0.32)
    for bx in (cx - 5, cx + 2):
        canvas = over(canvas, ivory, rrect_mask(H, W, bx, cy - 7, bx + 3.5, cy + 7, 1) * 0.95)
    if zones:
        canvas = over(canvas, line, outline_mask(H, W, cx - 30, cy - 30, cx + 30, cy + 30, 6) * 0.55)
    write(out_path, canvas)
    vis["file"] = os.path.basename(out_path)
    return vis


# ----------------------------------------------------------------------------- trio do ponto (P0-1)
BG = np.array([0x16, 0x13, 0x0F]) / 255.0


def mark_box(png_frame, npz):
    z = np.load(npz)
    idx = z["idx"]
    ys, xs = np.nonzero((idx >= 1) & (idx <= 6))
    return xs.min(), xs.max(), ys.min(), ys.max()


def sheet_trio(frames, out, labels=None, captions=None, title=None):
    """frames: lista de PNGs 768 (o mestre) de cada variante. Mostra: o composto 1920x1080 reduzido,
    o mesmo composto na escala em que a marca tem 64 px (a CTA ao lado) em 1:1 e x2, e o ponto 1:1."""
    labels = labels or ["A", "B", "C", "D"][:len(frames)]
    rows = []
    for f, lab in zip(frames, labels):
        fr = read(f)
        tmp = os.path.join(tempfile.gettempdir(), "trio_%s.png" % lab)
        vis = login_composite(fr, tmp, 1920, 1080, zones=False)
        comp = read(tmp)
        os.remove(tmp)
        big = resize(comp, 640, 360)
        npz = os.path.join(ROOT, "render", "A-v3", os.path.splitext(os.path.basename(f))[0] + ".mask.npz")
        x0, x1, y0, y1 = mark_box(fr, npz)
        N = fr.shape[0]
        mark_w_screen = (x1 - x0) / N * vis["panel"][0] * (1268 / vis["panel"][0])
        k = 64.0 / max(mark_w_screen, 1)
        sw, sh = int(round(1920 * k)), int(round(1080 * k))
        mini = resize(comp, sw, sh)
        cxp = int((x0 + x1) / 2)
        cyp = int((y0 + y1) / 2)
        r = int(0.11 * N)
        dot = fr[max(0, cyp - r):cyp + r, max(0, cxp - r):cxp + r]
        dot = resize(dot, 300, 300)
        rows.append((lab, big, mini, dot))
    rh = 380
    sw = rows[0][2].shape[1]
    sh = rows[0][2].shape[0]
    W = 30 + 640 + 24 + sw + 24 + sw * 2 + 24 + 300 + 24
    Hh = 60 + rh * len(rows)
    canvas = np.ones((Hh, W, 3)) * BG
    text(canvas, 30, 18, title or "P0-1 TRIO DO PONTO - COMPOSTO DO LOGIN 1920X1080 / MARCA A 64 PX AO LADO DA CTA (1:1 E X2) / PONTO 1:1", 2)
    for i, (lab, big, mini, dot) in enumerate(rows):
        y = 60 + i * rh
        text(canvas, 6, y + 4, lab, 3, (1.0, 0.6, 0.45))
        paste(canvas, big, 30, y)
        x = 30 + 640 + 24
        paste(canvas, mini, x, y)
        text(canvas, x, y + sh + 8, "1:1", 2)
        x += sw + 24
        paste(canvas, nearest(mini, 2), x, y)
        text(canvas, x, y + 2 * sh + 8, "X2", 2)
        x += 2 * sw + 24
        paste(canvas, dot, x, y)
        if captions:
            text(canvas, 30 + 640 + 24, y + 2 * sh + 34, captions[i], 2, (1.0, 0.75, 0.6))
    write(out, canvas)
    return {"rows": len(rows), "mini_px": [sw, sh]}


# ----------------------------------------------------------------------------- contact sheet
def sheet_mini(sf1, sf2, npz1, npz2, out, login1=None):
    items = []
    for nm, f, z in (("SF1 QUADRO", sf1, None), ("SF2 QUADRO", sf2, None), ("SF1 MARCA", sf1, npz1), ("SF2 MARCA", sf2, npz2)):
        im = read(f)
        if z:
            x0, x1, y0, y1 = mark_box(im, z)
            cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
            r = int(max(x1 - x0, y1 - y0) * 0.56)
            im = im[max(0, cy - r):cy + r, max(0, cx - r):cx + r]
        items.append((nm, im))
    if login1:
        im = read(login1)
        items.append(("LOGIN", im[:, :int(im.shape[1] * 0.66)]))
    sizes = (32, 64, 128)
    colw = [s * 4 + 30 if s < 128 else s * 2 + 30 for s in sizes]
    rowh = 128 * 2 + 50
    W = 170 + sum(c + s + 20 for c, s in zip(colw, sizes))
    H = 70 + rowh * len(items)
    canvas = np.ones((H, W, 3)) * BG
    text(canvas, 20, 20, "MINIATURAS 32 / 64 / 128 PX (1:1 E AMPLIADA SEM SUAVIZAR)", 2)
    for i, (nm, im) in enumerate(items):
        y = 70 + i * rowh
        text(canvas, 14, y + 6, nm, 2)
        x = 170
        for s, cw in zip(sizes, colw):
            ar = im.shape[1] / im.shape[0]
            tw, th = int(round(s * ar)), s
            if tw > s * 2:
                tw, th = s * 2, int(round(s * 2 / ar))
            t = resize(im, tw, th)
            paste(canvas, t, x, y)
            text(canvas, x, y + th + 6, "%d" % s, 1)
            k = 4 if s < 128 else 2
            big = nearest(t, k)
            paste(canvas, big, x + tw + 10, y)
            x += tw + 10 + big.shape[1] + 24
    canvas = canvas[:, :max(W, 10)]
    write(out, canvas)


# ----------------------------------------------------------------------------- regua lado a lado (numerica)
REF = [  # 05-regua-visual.md sec. 1.1 (medidas nas referencias reais, vistas no navegador)
    ("IPHONE 17 PRO LARANJA (REF 1)", {"sat": 0.76, "median": "#D06E31", "p998": "#FBB884", "hi": 0.27, "ratio": 6.5}),
    ("MATIZ CERAMICA (REF 3)", {"sat": None, "median": None, "p998": "#F2EFEA", "hi": 3.0, "ratio": None}),
    ("MET VISHNU TERRACOTA", {"sat": 0.62, "median": "#955A2E", "p998": "#FEC389", "hi": 2.7, "ratio": 12.2}),
    ("SIX N FIVE VERMELHO", {"sat": 0.71, "median": "#7C2C25", "p998": "#F5806B", "hi": 0.003, "ratio": 7.3}),
]


def sheet_regua(sf1, rep_json, v2png, out, v2json=None):
    """SF1 v3 ao lado do v2 e da regua medida nas referencias (05 sec. 1.1). As imagens das referencias
    (iPhone 17 Pro laranja, Matiz) nao foram baixadas (sem download nesta rodada): entram pelos numeros
    medidos nelas, com as mesmas metricas aplicadas aos nossos quadros, mais amostras de cor."""
    im = read(sf1)
    N = im.shape[0]
    rep = json.load(open(rep_json, encoding="utf-8"))
    m = rep["measure"] if "measure" in rep else rep
    b = m["brand"]
    ours = ("A V3 (ESTE QUADRO)", {"sat": b["sat_mean"], "median": b["median"], "p998": b["p998"], "hi": m["frame_L06_pct"],
                                   "ratio": b["p98_p02"], "obj": (b["obj_p98_p02"], b["obj_p998_L"])})
    rows = list(REF)
    if v2json and os.path.exists(v2json):
        r2 = json.load(open(v2json, encoding="utf-8"))["measure"]
        rows.append(("A V2 (RODADA 2)", {"sat": r2["brand"]["sat_mean"], "median": r2["brand"]["median_hex"],
                                         "p998": r2["brand"]["p998_hex"], "hi": r2["frac_L_over_0.6"], "ratio": r2["brand"]["ratio_p98_p02"]}))
    rows.append(ours)
    box = (int(0.33 * N), int(0.83 * N), int(0.30 * N), int(0.80 * N))
    crop = resize(im[box[2]:box[3], box[0]:box[1]], 620, 620)
    W, H = 20 + 620 + 20 + 620 + 30 + 860 + 20, 760
    canvas = np.ones((H, W, 3)) * BG
    text(canvas, 20, 18, "SF1 V3 (RECORTE 1:1 DA MARCA)  |  SF1 V2  |  REGUA MEDIDA NAS REFERENCIAS (05 SEC. 1.1) E NOS QUADROS", 2)
    paste(canvas, crop, 20, 60)
    text(canvas, 20, 690, "A V3", 2, (1.0, 0.75, 0.6))
    if v2png and os.path.exists(v2png):
        i2 = read(v2png)
        n2 = i2.shape[0]
        c2 = resize(i2[int(box[2] / N * n2):int(box[3] / N * n2), int(box[0] / N * n2):int(box[1] / N * n2)], 620, 620)
        paste(canvas, c2, 660, 60)
        text(canvas, 660, 690, "A V2", 2)
    x0 = 20 + 620 + 20 + 620 + 30
    y = 64
    text(canvas, x0, y, "MEDIANA P99.8  SAT   %L>0.6  P98/P02 (MASCARA DA REGUA)", 2)
    y += 30
    for nm, d in rows:
        text(canvas, x0, y, nm, 2, (1.0, 0.75, 0.6) if nm.startswith("A V3") else (0.93, 0.90, 0.84))
        y += 20
        if d["median"]:
            canvas[y:y + 36, x0:x0 + 62] = h2c(d["median"])
        if d["p998"]:
            canvas[y:y + 36, x0 + 80:x0 + 142] = h2c(d["p998"])
        t = "%s  %s  %s" % ("%.2f" % d["sat"] if d["sat"] else " -- ", ("%.2f%%" % d["hi"]).rjust(6),
                            ("%.1f" % d["ratio"]) if d["ratio"] else "--")
        text(canvas, x0 + 160, y + 12, t, 2)
        if d["ratio"]:
            canvas[y + 30:y + 36, x0 + 160:x0 + 160 + int(min(d["ratio"], 13) / 13 * 520)] = np.array([0.85, 0.45, 0.30])
        if d.get("obj"):
            text(canvas, x0 + 160, y + 44, "MASCARA DE OBJETO: P98/P02 %.0f  P99.8 L %.2f" % d["obj"], 1, (1.0, 0.75, 0.6))
            y += 14
        y += 58
    text(canvas, x0, H - 52, "REFERENCIAS NAO BAIXADAS: ENTRAM PELOS NUMEROS MEDIDOS NO 05 (CANVAS NO NAVEGADOR).", 1)
    text(canvas, x0, H - 36, "A MASCARA DA REGUA (S>0,45) EXCLUI REALCES BRANCO-QUENTES: NO NOSSO ESMALTE O P99,8 E A FAIXA,", 1)
    text(canvas, x0, H - 22, "QUE TEM A COR DA FONTE (05 SEC. 3.9) - POR ISSO A MASCARA DE OBJETO VAI JUNTO.", 1)
    write(out, canvas)


# ----------------------------------------------------------------------------- sombras x7 no H.264
def shadow_test(pngs, out, crf=20, size=1080):
    """Codifica o quadro como o encode-login-motion.mjs (libx264 slow/main, CRF 20, yuv420p bt709 tv, 30 fps,
    GOP 2 s), decodifica o quadro do meio (P/B) e aplica ganho x7 em luz linear nas sombras."""
    tiles = []
    tmpd = tempfile.mkdtemp(prefix="sombras_")
    for i, p in enumerate(pngs):
        mp4 = os.path.join(tmpd, "c%d.mp4" % i)
        dec = os.path.join(tmpd, "d%d.png" % i)
        vf = "scale=%d:%d:flags=lanczos:out_color_matrix=bt709:out_range=tv,setsar=1,setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709" % (size, size)
        subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-loop", "1", "-framerate", "30", "-i", p, "-frames:v", "60",
                        "-vf", vf, "-c:v", "libx264", "-preset", "slow", "-crf", str(crf), "-profile:v", "main", "-pix_fmt", "yuv420p",
                        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
                        "-g", "60", "-keyint_min", "30", mp4], check=True)
        subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-i", mp4, "-vf", "select=eq(n\\,37)",
                        "-vframes", "1", "-vf", "select=eq(n\\,37),scale=in_range=tv:out_range=pc:in_color_matrix=bt709:out_color_matrix=bt709",
                        "-pix_fmt", "rgb24", dec], check=True)
        d = read(dec)
        lin = s2l(d) * 7.0
        g = l2s(np.clip(lin, 0, 1))
        tiles.append((os.path.basename(p), g, os.path.getsize(mp4)))
    w = sum(t[1].shape[1] for t in tiles) + 20 * (len(tiles) + 1)
    h = tiles[0][1].shape[0] + 60
    canvas = np.ones((h, w, 3)) * BG
    x = 20
    info = []
    for nm, g, sz in tiles:
        paste(canvas, g, x, 50)
        text(canvas, x, 16, "%s  H.264 CRF %d  GANHO X7" % (nm[:28], crf), 2)
        x += g.shape[1] + 20
        info.append({"file": nm, "bytes_2s_still": sz})
    write(out, canvas)
    return info


if __name__ == "__main__":
    args = sys.argv[1:]
    cmd = args.pop(0)
    kw = {}
    for flag in ("--out", "--sizes", "--prefix", "--v2json", "--login"):
        if flag in args:
            i = args.index(flag)
            kw[flag[2:]] = args[i + 1]
            del args[i:i + 2]
    if cmd == "trio":
        caps = None
        if "--captions" in args:
            i = args.index("--captions")
            caps = args[i + 1].split("|")
            del args[i:i + 2]
        print(sheet_trio(args, kw["out"], captions=caps))
    elif cmd == "mini":
        sheet_mini(*args[:4], kw["out"], login1=kw.get("login"))
    elif cmd == "regua":
        sheet_regua(args[0], args[1], args[2] if len(args) > 2 else None, kw["out"], v2json=kw.get("v2json"))
    elif cmd == "sombras":
        print(json.dumps(shadow_test(args, kw["out"])))
    elif cmd == "login":
        fr = read(args[0])
        for sz in kw.get("sizes", "1920x1080").split(","):
            W, H = (int(v) for v in sz.split("x"))
            p = kw["prefix"] + ("" if (W, H) == (1920, 1080) else "-%dx%d" % (W, H)) + ".png"
            print(login_composite(fr, p, W, H))
