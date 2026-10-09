"""Folhas da rodada 4 do conceito A (Giro) - numpy + OpenImageIO, sem bpy.

  py = "C:\\Program Files\\Blender Foundation\\Blender 5.2\\5.2\\python\\bin\\python.exe"
  py folhas_A_v4.py trio  --frames e.png,f.png,a.png --masks e.npz,f.npz,a.npz --labels E,F,A --out prancha/A-r4-ponto-trio.png
  py folhas_A_v4.py regua --sf1 prancha/film-SF1.png --sf3 prancha/film-SF3.png --out prancha/A-r4-regua-lado-a-lado.png
  py folhas_A_v4.py antes-depois --a <png r3> --b <png r4> --out <png> [--crop x0,y0,x1,y1]

trio : o composto 1920x1080 de cada variante do ponto, a marca a 64 px ao lado da CTA (1:1 e x2) e o ponto 1:1
       (mascaras do filme: mask_pass.py; o folhas_A_v3.sheet_trio le as do render/A-v3).
regua: SF1 e SF3 na MESMA escala ao lado das imagens reais da ref. 1 (iPhone 17 Pro laranja) e da ref. 3 (Matiz),
       como pede o 05 sec. 3.8 passo 7 / 06 sec. 3 portao item 3. As referencias moram SO em review/refs/ (nunca na
       cena): ref1-iphone-laranja.(png|jpg) e ref3-matiz.(png|jpg). Sem o arquivo, o quadro da ref fica vazio com o
       aviso de que a imagem precisa ser colocada ali pelo dono (baixar arquivo pede o aval dele).
"""
import argparse
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import folhas_A_v3 as fo  # noqa: E402
import medir_A_v3 as m3  # noqa: E402

BG = fo.BG
REFS = os.path.join(ROOT, "review", "refs")


def mark_box_npz(npz):
    idx = np.load(npz)["idx"].astype(int)
    ys, xs = np.nonzero((idx >= 1) & (idx <= 6))
    return xs.min(), xs.max(), ys.min(), ys.max()


def trio(frames, masks, labels, out, captions=None, title=None):
    rows = []
    for f, z, lab in zip(frames, masks, labels):
        fr = fo.read(f)
        tmp = os.path.join(os.path.dirname(os.path.abspath(out)), "_trio_%s.png" % lab)
        vis = fo.login_composite(fr, tmp, 1920, 1080, zones=False)
        comp = fo.read(tmp)
        os.remove(tmp)
        big = fo.resize(comp, 640, 360)
        x0, x1, y0, y1 = mark_box_npz(z)
        N = fr.shape[0]
        mark_w_screen = (x1 - x0) / N * 1268
        k = 64.0 / max(mark_w_screen, 1)
        sw, sh = int(round(1920 * k)), int(round(1080 * k))
        mini = fo.resize(comp, sw, sh)
        cxp, cyp = int((x0 + x1) / 2), int((y0 + y1) / 2)
        r = int(0.11 * N)
        dot = fo.resize(fr[max(0, cyp - r):cyp + r, max(0, cxp - r):cxp + r], 300, 300)
        rows.append((lab, big, mini, dot))
    rh = 380
    sw, sh = rows[0][2].shape[1], rows[0][2].shape[0]
    W = 30 + 640 + 24 + sw + 24 + sw * 2 + 24 + 300 + 24
    canvas = np.ones((60 + rh * len(rows), W, 3)) * BG
    fo.text(canvas, 30, 18, title or "RODADA 4 - PONTO: COMPOSTO 1920X1080 / MARCA A 64 PX AO LADO DA CTA (1:1 E X2) / PONTO 1:1", 2)
    for i, (lab, big, mini, dot) in enumerate(rows):
        y = 60 + i * rh
        fo.text(canvas, 6, y + 4, lab, 3, (1.0, 0.6, 0.45))
        fo.paste(canvas, big, 30, y)
        x = 30 + 640 + 24
        fo.paste(canvas, mini, x, y)
        fo.text(canvas, x, y + sh + 8, "1:1", 2)
        x += sw + 24
        fo.paste(canvas, fo.nearest(mini, 2), x, y)
        fo.text(canvas, x, y + 2 * sh + 8, "X2", 2)
        x += 2 * sw + 24
        fo.paste(canvas, dot, x, y)
        if captions:
            fo.text(canvas, 30 + 640 + 24, y + 2 * sh + 34, captions[i], 2, (1.0, 0.75, 0.6))
    fo.write(out, canvas)
    return {"rows": len(rows), "mini_px": [sw, sh]}


def find_ref(stem):
    for ext in (".png", ".jpg", ".jpeg", ".webp"):
        p = os.path.join(REFS, stem + ext)
        if os.path.isfile(p):
            return p
    return None


def read_any(path):
    import OpenImageIO as oiio
    a = oiio.ImageBuf(path).get_pixels(oiio.FLOAT)
    return np.clip(a[..., :3].astype(np.float64), 0, 1)


def fit(img, H):
    h, w, _ = img.shape
    return fo.resize(img, int(round(w * H / h)), H)


def regua(sf1, sf3, out, H=620):
    """SF1 e SF3 recortados na marca, na mesma altura das referencias."""
    tiles = []
    for nm, p in (("SF1 (POSTER, QUADRO 1)", sf1), ("SF3 (90 GRAUS, QUADRO 293)", sf3)):
        im = fo.read(p)
        n = im.shape[0]
        c = im[int(0.26 * n):int(0.80 * n), int(0.30 * n):int(0.86 * n)]
        tiles.append((nm, fit(c, H)))
    missing = []
    for nm, stem in (("REF 1 - IPHONE 17 PRO LARANJA", "ref1-iphone-laranja"), ("REF 3 - MATIZ CERAMICA", "ref3-matiz")):
        p = find_ref(stem)
        if p:
            tiles.append((nm, fit(read_any(p), H)))
        else:
            ph = np.ones((H, int(H * 0.8), 3)) * np.array([0.10, 0.09, 0.08])
            fo.text(ph, 20, H // 2 - 40, "IMAGEM NAO BAIXADA", 2, (1.0, 0.7, 0.55))
            fo.text(ph, 20, H // 2 - 10, "COLOCAR EM REVIEW/REFS/", 2)
            fo.text(ph, 20, H // 2 + 20, stem.upper(), 2)
            tiles.append((nm, ph))
            missing.append(stem)
    W = 24 + sum(t.shape[1] + 24 for _, t in tiles)
    canvas = np.ones((H + 110, W, 3)) * BG
    fo.text(canvas, 24, 18, "PORTAO ITEM 3 - SF1 E SF3 NA MESMA ALTURA DAS REFERENCIAS REAIS (05 SEC. 3.8 PASSO 7)", 2)
    x = 24
    for nm, t in tiles:
        fo.paste(canvas, t, x, 60)
        fo.text(canvas, x, 60 + H + 12, nm, 2)
        x += t.shape[1] + 24
    fo.write(out, canvas)
    return {"missing_refs": missing, "refs_dir": REFS}


def antes_depois(a, b, out, crop=None, labels=("RODADA 3", "RODADA 4")):
    A, B = fo.read(a), fo.read(b)
    if crop:
        x0, y0, x1, y1 = crop
        A = A[int(y0 * A.shape[0]):int(y1 * A.shape[0]), int(x0 * A.shape[1]):int(x1 * A.shape[1])]
        B = B[int(y0 * B.shape[0]):int(y1 * B.shape[0]), int(x0 * B.shape[1]):int(x1 * B.shape[1])]
    H = min(A.shape[0], B.shape[0], 900)
    A, B = fit(A, H), fit(B, H)
    canvas = np.ones((H + 70, A.shape[1] + B.shape[1] + 72, 3)) * BG
    fo.paste(canvas, A, 24, 20)
    fo.paste(canvas, B, 48 + A.shape[1], 20)
    fo.text(canvas, 24, H + 32, labels[0], 2)
    fo.text(canvas, 48 + A.shape[1], H + 32, labels[1], 2)
    fo.write(out, canvas)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("cmd", choices=["trio", "regua", "antes-depois"])
    p.add_argument("--frames")
    p.add_argument("--masks")
    p.add_argument("--labels")
    p.add_argument("--captions")
    p.add_argument("--sf1")
    p.add_argument("--sf3")
    p.add_argument("--a")
    p.add_argument("--b")
    p.add_argument("--crop")
    p.add_argument("--out", required=True)
    a = p.parse_args()
    if a.cmd == "trio":
        print(trio(a.frames.split(","), a.masks.split(","), a.labels.split(","), a.out,
                   a.captions.split("|") if a.captions else None))
    elif a.cmd == "regua":
        print(regua(a.sf1, a.sf3, a.out))
    else:
        antes_depois(a.a, a.b, a.out, [float(v) for v in a.crop.split(",")] if a.crop else None,
                     tuple(a.labels.split(",")) if a.labels else ("RODADA 3", "RODADA 4"))


if __name__ == "__main__":
    main()
