"""Provas em movimento do filme A com o look da rodada 3 (06 P2-10 / P2-11) - numpy + OpenImageIO + ffmpeg.

  py = "C:\\Program Files\\Blender Foundation\\Blender 5.2\\5.2\\python\\bin\\python.exe"
  py prova.py encode   --frames-dir <dir> --frames 250-280 --out animatic/prova-giro.mp4 [--crf 20]
  py prova.py flicker  --frames-dir <dir> --masks <dir> --range 250-280 --out <json> [--sheet <png>]
  py prova.py encaixe  --frames-dir <dir> --masks <dir> --range 470-541 --out <json> [--sheet <png>]
  py prova.py seam     --frames-dir <dir> --a 541 --b 1

encode: perfil do encode-login-motion.mjs (lanczos, BT.709 faixa limitada + setparams, setsar=1, libx264
  preset slow, CRF 20, Main, nivel 4.0, yuv420p, GOP de 2 s, keyint_min 1 s, faststart, sem audio) no tamanho
  nativo dos quadros. Lista de quadros arbitraria (ex.: 490-540,1-30 para o loop da emenda): copia para uma
  pasta temporaria numerada e codifica a sequencia.
flicker (cintilacao da casca de laranja / craquele sob a faixa fixa): para cada par (f, f+1), leva cada pixel
  do TOPO de uma estacao esmaltada do quadro f para o f+1 pela homografia exata do plano do topo (matrizes do
  mask_pass.py) e compara o passa-alta (Y - blur gaussiano de 2,5 px) nos dois quadros. Se a textura
  andar com a peca, o residuo compensado dentro da faixa fica perto do residuo fora dela e do ruido de render
  (o piso parado, compensado pela homografia do plano z = 0). Se a faixa "rastejar" pela casca, o residuo
  dentro dela sobe. Tambem mede a mudanca de valor medio (passa-baixa) por quadro dentro da faixa.
encaixe: por quadro, a fracao do topo esmaltado dentro da faixa (L > limiar), a luminancia media da caixa
  da marca e a do topo esmaltado, normalizadas pelo quadro 541 (= repouso): a curva do "clique" de luz.
seam: diferenca de pixel entre dois PNGs (541 x 1).
"""
import argparse
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile

import numpy as np
import OpenImageIO as oiio

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

LUMW = np.array([0.2126, 0.7152, 0.0722])
COLOR = "setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709"


def read8(path):
    return oiio.ImageBuf(path).get_pixels(oiio.UINT8)[..., :3].astype(np.float64)


def s2l(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def write8(path, rgb01):
    h, w, _ = rgb01.shape
    q = np.clip(np.round(np.clip(rgb01, 0, 1) * 255.0), 0, 255).astype(np.uint8)
    b = oiio.ImageBuf(oiio.ImageSpec(w, h, 3, oiio.UINT8))
    b.set_pixels(oiio.ROI(), q)
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    b.write(path)


def gblur(a, s):
    r = int(math.ceil(3 * s))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / s) ** 2)
    k /= k.sum()
    out = np.apply_along_axis(lambda m: np.convolve(np.pad(m, r, mode="edge"), k, mode="valid"), 0, a)
    return np.apply_along_axis(lambda m: np.convolve(np.pad(m, r, mode="edge"), k, mode="valid"), 1, out)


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


# ----------------------------------------------------------------------------- encode (perfil do encoder)
def encode(frames_dir, frames, out, crf=20, level="4.0", fps=30, size=None, gop=None, x264=None):
    first = os.path.join(frames_dir, "frame_%04d.png" % frames[0])
    size = size or oiio.ImageBuf(first).spec().width
    tmp = tempfile.mkdtemp(prefix="prova_")
    try:
        for i, f in enumerate(frames, start=1):
            shutil.copyfile(os.path.join(frames_dir, "frame_%04d.png" % f), os.path.join(tmp, "frame_%04d.png" % i))
        vf = "scale=%d:%d:flags=lanczos:out_color_matrix=bt709:out_range=tv,setsar=1,%s" % (size, size, COLOR)
        os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
        cmd = [common.FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-framerate", str(fps), "-start_number", "1",
               "-i", os.path.join(tmp, "frame_%04d.png"), "-frames:v", str(len(frames)), "-vf", vf, "-c:v", "libx264",
               "-preset", "slow", "-crf", str(crf), "-profile:v", "main", "-level:v", level, "-pix_fmt", "yuv420p",
               "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
               "-g", str(gop or fps * 2), "-keyint_min", str(gop or fps)]
        if gop and gop >= 540:
            # rodada 5 (painel: o quadro-chave do GOP de 60 caia no f530, dentro do repouso, e "re-encaixava" a textura):
            # GOP de 540 sem scenecut = nenhum quadro-chave dentro do filme
            x264 = ":".join(x for x in ("keyint=%d:min-keyint=%d:scenecut=0" % (gop, gop), x264) if x)
        if x264:
            cmd += ["-x264-params", x264]
        cmd += ["-movflags", "+faststart", "-an", out]
        subprocess.run(cmd, check=True)
        # decodifica tudo (a mesma conferencia do encoder: GOP corrompido nao passa)
        r = subprocess.run([common.FFMPEG, "-hide_banner", "-loglevel", "error", "-i", out, "-f", "null", "-"],
                           stderr=subprocess.PIPE, check=False)
        n = subprocess.run([common.FFMPEG, "-hide_banner", "-i", out, "-map", "0:v:0", "-c", "copy", "-f", "null", "-"],
                           stderr=subprocess.PIPE, check=False).stderr.decode(errors="ignore")
        import re
        m = re.findall(r"frame=\s*(\d+)", n)
        return {"file": out, "bytes": os.path.getsize(out), "frames": len(frames), "decoded": int(m[-1]) if m else None,
                "decode_errors": r.stderr.decode(errors="ignore").strip()[:400], "size": size, "crf": crf,
                "seconds": round(len(frames) / fps, 3), "list": [frames[0], frames[-1]] if frames == list(range(frames[0], frames[-1] + 1)) else
                "%s" % compact(frames)}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def compact(fr):
    out, s = [], fr[0]
    for a, b in zip(fr, fr[1:] + [None]):
        if b != a + 1:
            out.append("%d-%d" % (s, a) if a != s else "%d" % s)
            s = b
    return ",".join(out)


# ----------------------------------------------------------------------------- homografia do plano do topo
def plane_h(PV, M, z0, w, h):
    """(x, y) no plano z = z0 do objeto (metros) -> pixel (col, lin) da saida, com centro do pixel em +0,5."""
    A = np.asarray(PV) @ np.asarray(M)
    Hc = np.stack([A[:, 0], A[:, 1], A[:, 2] * z0 + A[:, 3]], axis=1)[[0, 1, 3], :]
    S = np.array([[w / 2.0, 0, w / 2.0], [0, -h / 2.0, h / 2.0], [0, 0, 1.0]])
    return S @ Hc


def warp_pts(H, xs, ys):
    p = H @ np.vstack([xs, ys, np.ones_like(xs)])
    return p[0] / p[2], p[1] / p[2]


def bilinear(img, x, y):
    """img[lin, col] amostrada em coordenadas de pixel continuas (centro do pixel em +0,5)."""
    h, w = img.shape
    x = np.clip(x - 0.5, 0, w - 1.001)
    y = np.clip(y - 0.5, 0, h - 1.001)
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - x0, y - y0
    return (img[y0, x0] * (1 - fx) * (1 - fy) + img[y0, x0 + 1] * fx * (1 - fy)
            + img[y0 + 1, x0] * (1 - fx) * fy + img[y0 + 1, x0 + 1] * fx * fy)


def load_mask(path):
    z = np.load(path)
    f = lambda a: a.astype(np.float64) / 127.0  # noqa: E731
    return z["idx"].astype(int), f(z["nx"]), f(z["ny"]), f(z["nz"]), json.loads(str(z["meta"]))


def flicker(frames_dir, masks_dir, frames, sheet=None, band_thr=0.30, out_thr=0.20, hp_sigma=2.5):
    mats = common.read_json(os.path.join(masks_dir, "matrices.json"))
    z0 = mats["top_z_local"]
    rows = []
    crops = []
    for f in frames[:-1]:
        g = f + 1
        A = read8(os.path.join(frames_dir, "frame_%04d.png" % f))
        B = read8(os.path.join(frames_dir, "frame_%04d.png" % g))
        h, w, _ = A.shape
        YA, YB = A @ LUMW, B @ LUMW                       # luma em niveis de 8 bit (0..255)
        LA = s2l(A / 255.0) @ LUMW
        hpA, hpB = YA - gblur(YA, hp_sigma), YB - gblur(YB, hp_sigma)
        lpA, lpB = gblur(YA, hp_sigma), gblur(YB, hp_sigma)
        idx, nx, ny, nz, meta = load_mask(os.path.join(masks_dir, "mask_%04d.npz" % f))
        idxB = load_mask(os.path.join(masks_dir, "mask_%04d.npz" % g))[0]
        MA, MB = mats["frames"][str(f)], mats["frames"][str(g)]
        row = {"frame": f}
        acc = {"band": [], "out": [], "band_lp": [], "out_lp": [], "band_naive": [], "sig_band": [], "sig_out": [],
               "raw": [], "sig_raw": []}
        best = None
        for key, pid in (("tl", 1), ("br", 3), ("tr", 2), ("bl", 4)):
            top = erode((idx == pid) & (nz > 0.97), 3)
            if top.sum() < 50:
                continue
            raw = pid in (2, 4)   # controle: textura presa a superficie (chamote), sem a faixa
            HA = plane_h(MA["PV"], MA["stations"][key], z0, w, h)
            HB = plane_h(MB["PV"], MB["stations"][key], z0, w, h)
            W = HB @ np.linalg.inv(HA)
            ys, xs = np.nonzero(top)
            qx, qy = warp_pts(W, xs + 0.5, ys + 0.5)
            inside = (qx > 2) & (qx < w - 2) & (qy > 2) & (qy < h - 2)
            qi, qj = np.clip(np.round(qx - 0.5).astype(int), 0, w - 1), np.clip(np.round(qy - 0.5).astype(int), 0, h - 1)
            inside &= erode(idxB == pid, 3)[qj, qi]          # o ponto continua no topo da mesma peca no f+1
            xs, ys, qx, qy = xs[inside], ys[inside], qx[inside], qy[inside]
            Lb = gblur(LA, 2.0)[ys, xs]
            r_hp = bilinear(hpB, qx, qy) - hpA[ys, xs]
            if raw:
                acc["raw"].append(r_hp)
                acc["sig_raw"].append(hpA[ys, xs])
                continue
            r_lp = bilinear(lpB, qx, qy) - lpA[ys, xs]
            r_nv = YB[ys, xs] - YA[ys, xs]
            band, outb = Lb > band_thr, Lb < out_thr
            acc["band"].append(r_hp[band])
            acc["out"].append(r_hp[outb])
            acc["band_lp"].append(r_lp[band])
            acc["out_lp"].append(r_lp[outb])
            acc["band_naive"].append(r_nv[band])
            acc["sig_band"].append(hpA[ys, xs][band])
            acc["sig_out"].append(hpA[ys, xs][outb])
            if band.sum() > 30 and (best is None or band.sum() > best[0]):
                best = (int(band.sum()), key, int(np.median(xs[band])), int(np.median(ys[band])))
            row["band_px_" + key] = int(band.sum())
            row["shift_px_" + key] = round(float(np.median(np.hypot(qx - xs - 0.5, qy - ys - 0.5))), 2)
        # piso parado (camera anda pouco): homografia do plano z = 0 com M = identidade -> ruido de render
        I4 = np.eye(4)
        HA = plane_h(MA["PV"], I4, 0.0, w, h)
        HB = plane_h(MB["PV"], I4, 0.0, w, h)
        Wf = HB @ np.linalg.inv(HA)
        fl = erode(idx == 0, 2)
        fl[:, :int(0.55 * w)] = False                    # so a metade direita (pedra iluminada, grao visivel)
        ys, xs = np.nonzero(fl)
        sel = np.random.default_rng(1).choice(len(xs), size=min(60000, len(xs)), replace=False)
        ys, xs = ys[sel], xs[sel]
        qx, qy = warp_pts(Wf, xs + 0.5, ys + 0.5)
        r_floor = bilinear(hpB, qx, qy) - hpA[ys, xs]
        cat = {k: np.concatenate(v) if v else np.zeros(0) for k, v in acc.items()}
        if best is not None and not crops:
            crops.append((f, best[2], best[3], best[1]))

        def st(v):
            return None if v.size < 30 else {"n": int(v.size), "rms": round(float(np.sqrt(np.mean(v ** 2))), 3),
                                              "p95_abs": round(float(np.percentile(np.abs(v), 95)), 3)}
        row.update({"hp_band": st(cat["band"]), "hp_out_of_band": st(cat["out"]), "lp_band": st(cat["band_lp"]),
                    "lp_out_of_band": st(cat["out_lp"]), "naive_band": st(cat["band_naive"]),
                    "hp_floor_noise": st(r_floor), "hp_signal_band": st(cat["sig_band"]), "hp_signal_out": st(cat["sig_out"]),
                    "hp_raw_control": st(cat["raw"]), "hp_signal_raw": st(cat["sig_raw"])})
        if row["hp_raw_control"] and row["hp_signal_raw"]:
            row["raw_change_fraction"] = round(row["hp_raw_control"]["rms"] / max(row["hp_signal_raw"]["rms"], 1e-6), 3)
        if row["hp_band"] and row["hp_signal_band"]:
            row["band_change_fraction"] = round(row["hp_band"]["rms"] / max(row["hp_signal_band"]["rms"], 1e-6), 3)
        if row["hp_out_of_band"] and row["hp_signal_out"]:
            row["out_change_fraction"] = round(row["hp_out_of_band"]["rms"] / max(row["hp_signal_out"]["rms"], 1e-6), 3)
        if row["hp_band"] and row["hp_out_of_band"]:
            row["crawl_ratio_band_vs_out"] = round(row["hp_band"]["rms"] / max(row["hp_out_of_band"]["rms"], 1e-6), 3)
        if row["hp_band"] and row["hp_floor_noise"]:
            row["band_vs_render_noise"] = round(row["hp_band"]["rms"] / max(row["hp_floor_noise"]["rms"], 1e-6), 3)
        rows.append(row)
    def agg(key, sub="rms"):
        v = [r[key][sub] for r in rows if r.get(key)]
        return {"median": round(float(np.median(v)), 3), "max": round(float(np.max(v)), 3)} if v else None
    summ = {"pairs": len(rows), "hp_sigma_px": hp_sigma, "band_L_gt": band_thr, "out_L_lt": out_thr,
            "hp_band_rms": agg("hp_band"), "hp_out_of_band_rms": agg("hp_out_of_band"), "hp_floor_noise_rms": agg("hp_floor_noise"),
            "lp_band_rms": agg("lp_band"), "naive_band_rms": agg("naive_band"),
            "hp_signal_band_rms": agg("hp_signal_band"), "hp_signal_out_rms": agg("hp_signal_out"),
            "band_change_fraction": {"median": round(float(np.median([r["band_change_fraction"] for r in rows if "band_change_fraction" in r])), 3)}
            if any("band_change_fraction" in r for r in rows) else None,
            "raw_control_change_fraction": {"median": round(float(np.median([r["raw_change_fraction"] for r in rows if "raw_change_fraction" in r])), 3)}
            if any("raw_change_fraction" in r for r in rows) else None,
            "hp_raw_control_rms": agg("hp_raw_control"), "hp_signal_raw_rms": agg("hp_signal_raw"),
            "out_change_fraction": {"median": round(float(np.median([r["out_change_fraction"] for r in rows if "out_change_fraction" in r])), 3)}
            if any("out_change_fraction" in r for r in rows) else None,
            "crawl_ratio_band_vs_out": {"median": round(float(np.median([r["crawl_ratio_band_vs_out"] for r in rows if "crawl_ratio_band_vs_out" in r])), 3),
                                        "max": round(float(np.max([r["crawl_ratio_band_vs_out"] for r in rows if "crawl_ratio_band_vs_out" in r])), 3)}
            if any("crawl_ratio_band_vs_out" in r for r in rows) else None,
            "shift_px_median": round(float(np.median([r["shift_px_tl"] for r in rows if "shift_px_tl" in r])), 2)
            if any("shift_px_tl" in r for r in rows) else None}
    if sheet and crops:
        make_crop_sheet(frames_dir, masks_dir, mats, crops[:1], frames, sheet)
    return {"summary": summ, "rows": rows}


def make_crop_sheet(frames_dir, masks_dir, mats, crops, frames, out, size=96, k=3, n=8):
    """Recorte 1:1 (x3, vizinho) da faixa sobre o sup-esq esmaltado em n quadros seguidos, SEGUINDO a peca
    (o centro do recorte anda pela homografia do topo): o que mudar entre os recortes e a casca contra a faixa."""
    f0, cx, cy, key = crops[0]
    z0 = mats["top_z_local"]
    seq = [f for f in frames if f >= f0][:n]
    tiles = []
    M0 = mats["frames"][str(f0)]
    A0 = read8(os.path.join(frames_dir, "frame_%04d.png" % f0))
    h, w, _ = A0.shape
    H0 = plane_h(M0["PV"], M0["stations"][key], z0, w, h)
    for f in seq:
        M = mats["frames"][str(f)]
        Hf = plane_h(M["PV"], M["stations"][key], z0, w, h)
        x, y = warp_pts(Hf @ np.linalg.inv(H0), np.array([cx + 0.5]), np.array([cy + 0.5]))
        x, y = int(round(x[0])), int(round(y[0]))
        img = read8(os.path.join(frames_dir, "frame_%04d.png" % f)) / 255.0
        c = img[max(0, y - size // 2):y + size // 2, max(0, x - size // 2):x + size // 2]
        c = np.pad(c, ((0, size - c.shape[0]), (0, size - c.shape[1]), (0, 0)))
        tiles.append(np.repeat(np.repeat(c, k, 0), k, 1))
    gap = np.full((size * k, 6, 3), 0.08)
    row = np.concatenate(sum([[t, gap] for t in tiles], [])[:-1], axis=1)
    write8(out, row)


# ----------------------------------------------------------------------------- encaixe
def encaixe(frames_dir, masks_dir, frames, ref=541, band_thr=0.30, sheet=None):
    rows = []
    for f in frames:
        img = read8(os.path.join(frames_dir, "frame_%04d.png" % f)) / 255.0
        L = s2l(img) @ LUMW
        idx, nx, ny, nz, meta = load_mask(os.path.join(masks_dir, "mask_%04d.npz" % f))
        h, w = L.shape
        top_glz = erode(np.isin(idx, [1, 3]) & (nz > 0.97), 2)
        Lb = gblur(L, 2.0)
        band = top_glz & (Lb > band_thr)
        ys, xs = np.nonzero((idx >= 1) & (idx <= 6))
        box = L[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        # continuidade: a faixa cruza sup-esq, ponto e inf-dir? fracao de cada esmaltado na faixa
        per = {}
        for key, pid in (("tl", 1), ("br", 3)):
            t = erode((idx == pid) & (nz > 0.97), 2)
            per[key] = round(float((t & (Lb > band_thr)).sum() / max(t.sum(), 1)), 4)
        dot_top = erode((idx == 6) & (nz > 0.85), 2)
        per["dot"] = round(float((dot_top & (Lb > band_thr)).sum() / max(dot_top.sum(), 1)), 4)
        rows.append({"frame": f, "band_frac_glazed_top": round(float(band.sum() / max(top_glz.sum(), 1)), 4),
                     "band_frac": per, "markbox_mean_L": round(float(box.mean()), 5),
                     "glazed_top_mean_L": round(float(L[top_glz].mean()), 5) if top_glz.any() else None,
                     "open_frac": round(float(meta.get("open_frac", 0)), 4), "rot_deg": round(float(meta.get("rot_deg", 0)), 3)})
    refrow = next((r for r in rows if r["frame"] == ref), rows[-1])
    for r in rows:
        r["band_vs_rest"] = round(r["band_frac_glazed_top"] / max(refrow["band_frac_glazed_top"], 1e-6), 3)
        r["markbox_vs_rest"] = round(r["markbox_mean_L"] / max(refrow["markbox_mean_L"], 1e-6), 3)
    mb = np.array([r["markbox_mean_L"] for r in rows])
    rate = np.abs(np.diff(mb)) / np.maximum(mb[:-1], 1e-6) * 30.0
    first_full = next((r["frame"] for r in rows if r["band_vs_rest"] >= 0.95 and all(
        rr["band_vs_rest"] >= 0.95 for rr in rows if rr["frame"] >= r["frame"])), None)
    out = {"ref_frame": ref, "band_L_gt": band_thr, "rows": rows,
           "band_back_to_95pct_rest_from_frame": first_full,
           "markbox_rel_change_per_s_max": round(float(rate.max()), 4),
           "markbox_rel_change_per_s_at": int(rows[int(np.argmax(rate))]["frame"])}
    if sheet:
        pick = [f for f in (470, 481, 491, 496, 501, 506, 511, 521, 541) if f in frames]
        tiles = []
        for f in pick:
            img = read8(os.path.join(frames_dir, "frame_%04d.png" % f)) / 255.0
            h, w, _ = img.shape
            c = img[int(0.30 * h):int(0.76 * h), int(0.34 * w):int(0.82 * w)]
            tiles.append(c)
        gap = np.full((tiles[0].shape[0], 6, 3), 0.08)
        write8(sheet, np.concatenate(sum([[t, gap] for t in tiles], [])[:-1], axis=1))
        out["sheet"] = sheet
        out["sheet_frames"] = pick
    return out


# ----------------------------------------------------------------------------- piscada (rodada 4)
def blink(frames_dir, masks_dir, frames, edge_px=3, thr=(12, 16), probe=(1000, 839)):
    """Ponto que pisca no repouso (painel da rodada 3: luma 75 <-> 194 na boca da fenda do sup-esq, f500-540).
    Para cada par (f, f+1): |delta luma| (niveis de 8 bits) nos pixels do OBJETO (idx 1-6) que nao estao a menos de
    `edge_px` de uma borda que se mexe (xor das mascaras dilatado) nem na borda da propria silhueta. Conta os pixels
    acima de 12 e de 16 niveis e da o maximo; `probe` e o pixel apontado pelo painel (a 1920)."""
    rows = []
    for f in frames[:-1]:
        g = f + 1
        A = read8(os.path.join(frames_dir, "frame_%04d.png" % f)) @ LUMW
        B = read8(os.path.join(frames_dir, "frame_%04d.png" % g)) @ LUMW
        ia = load_mask(os.path.join(masks_dir, "mask_%04d.npz" % f))[0]
        ib = load_mask(os.path.join(masks_dir, "mask_%04d.npz" % g))[0]
        obj = (ia >= 1) & (ia <= 6) & (ib >= 1) & (ib <= 6)
        moving = ia != ib
        bad = moving.copy()
        for _ in range(edge_px):
            b2 = bad.copy()
            b2[1:] |= bad[:-1]
            b2[:-1] |= bad[1:]
            b2[:, 1:] |= bad[:, :-1]
            b2[:, :-1] |= bad[:, 1:]
            bad = b2
        sil = erode(obj, edge_px)
        sel = sil & ~bad
        d = np.abs(B - A)
        v = d[sel]
        row = {"pair": [f, g], "n": int(sel.sum()), "max": round(float(v.max()), 1) if v.size else None,
               "p999": round(float(np.percentile(v, 99.9)), 2) if v.size else None,
               "gt12": int((v > thr[0]).sum()), "gt16": int((v > thr[1]).sum())}
        h, w = A.shape
        px, py = int(probe[0] * w / 1920), int(probe[1] * h / 1920)
        row["probe_luma"] = [round(float(A[py, px]), 1), round(float(B[py, px]), 1)]
        if v.size and v.max() > thr[0]:
            yy, xx = np.nonzero(sel & (d == d[sel].max()))
            row["worst_xy"] = [int(xx[0]), int(yy[0])]
            row["worst_idx"] = int(ia[yy[0], xx[0]])
        rows.append(row)
    mx = max((r["max"] or 0) for r in rows)
    return {"frames": [frames[0], frames[-1]], "edge_px": edge_px, "pairs": len(rows), "max_abs_dluma": mx,
            "pairs_with_gt12": sum(1 for r in rows if r["gt12"]), "pairs_with_gt16": sum(1 for r in rows if r["gt16"]),
            "px_gt12_total": sum(r["gt12"] for r in rows), "px_gt16_total": sum(r["gt16"] for r in rows),
            "probe_xy_1920": list(probe), "probe_luma_series": [r["probe_luma"][0] for r in rows] + [rows[-1]["probe_luma"][1]],
            "rows": rows}


def curve(frames_dir, frames):
    """Curvas do filme inteiro (animatic): media de L na caixa da marca (a mesma caixa do animatic.py), % do quadro
    com L > 0,6, e a taxa relativa da caixa por segundo em janela de 0,5 s (15 quadros) e quadro a quadro."""
    mb, hi = [], []
    for f in frames:
        a = read8(os.path.join(frames_dir, "frame_%04d.png" % f)) / 255.0
        L = s2l(a) @ LUMW
        h, w = L.shape
        mb.append(float(L[int(0.28 * h):int(0.80 * h), int(0.29 * w):int(0.87 * w)].mean()))
        hi.append(float((L > 0.6).mean() * 100))
    mb, hi = np.array(mb), np.array(hi)
    r15 = np.abs(mb[15:] - mb[:-15]) / mb[:-15] * 2.0
    r1 = np.abs(np.diff(mb)) / mb[:-1] * 30.0
    spin = [i for i, f in enumerate(frames) if 151 <= f <= 436]
    i15, i1 = int(np.argmax(r15)), int(np.argmax(r1))
    return {"frames": [frames[0], frames[-1]], "markbox_min_x_rest": round(float(mb.min() / mb[0]), 3),
            "markbox_max_x_rest": round(float(mb.max() / mb[0]), 3),
            "markbox_rate_0p5s_max": round(float(r15[i15]), 4), "markbox_rate_0p5s_at": [frames[i15], frames[i15 + 15]],
            "markbox_rate_1frame_max": round(float(r1[i1]), 4), "markbox_rate_1frame_at": frames[i1 + 1],
            "L06_rest_pct": round(float(hi[0]), 4), "L06_spin_min_pct": round(float(hi[spin].min()), 4) if spin else None,
            "L06_spin_median_pct": round(float(np.median(hi[spin])), 4) if spin else None,
            "frames_L06_below_0p05pct": int((hi < 0.05).sum()),
            "every_15": [[frames[i], round(float(mb[i] / mb[0]), 3), round(float(hi[i]), 3)] for i in range(0, len(frames), 15)],
            "columns": ["frame", "markbox_x_rest", "pct_L>0.6"]}


# ----------------------------------------------------------------------------- rodada 5: teto de luz por janela de 2 %
def ceiling(frames_dir, frames, frac=0.02, steps=28, dt=15, lmin=0.01, size=480):
    """Lente login (rodada 4): o teto do 01 sec. 3.6 medido como a regra manda - janela deslizante de 2 % do quadro
    (lado sqrt(0,02) x N, passo N/28), media de L linear em f e f+15 (0,5 s), taxa relativa por segundo. NOS QUADROS
    RENDERIZADOS (luz + movimento): onde as pecas andam, a janela mede tambem o movimento; o validate mede so a luz."""
    Ls = {}
    for f in sorted(set(frames) | {f + dt for f in frames}):
        pth = os.path.join(frames_dir, "frame_%04d.png" % f)
        if not os.path.isfile(pth):
            continue
        a = read8(pth) / 255.0
        k = max(1, a.shape[0] // size)
        a = a[:a.shape[0] // k * k, :a.shape[1] // k * k].reshape(a.shape[0] // k, k, a.shape[1] // k, k, 3).mean(axis=(1, 3))
        Ls[f] = np.pad(s2l(a) @ LUMW, ((1, 0), (1, 0))).cumsum(0).cumsum(1)
    rows = []
    for f in frames:
        if f not in Ls or f + dt not in Ls:
            continue
        ia, ib = Ls[f], Ls[f + dt]
        h, w = ia.shape[0] - 1, ia.shape[1] - 1
        ws = max(2, int(round(math.sqrt(frac * h * w))))
        st = max(1, int(round(w / steps)))
        ys = np.arange(0, h - ws + 1, st)
        xs = np.arange(0, w - ws + 1, st)
        Y, X = np.meshgrid(ys, xs, indexing="ij")
        ma = (ia[Y + ws, X + ws] - ia[Y, X + ws] - ia[Y + ws, X] + ia[Y, X]) / (ws * ws)
        mb = (ib[Y + ws, X + ws] - ib[Y, X + ws] - ib[Y + ws, X] + ib[Y, X]) / (ws * ws)
        r = np.abs(mb - ma) / np.maximum(ma, lmin) * (30.0 / dt)
        i = np.unravel_index(int(np.argmax(r)), r.shape)
        rows.append({"frame": f, "max_rate": round(float(r[i]), 4),
                     "at": [round(float((X[i] + ws / 2) / w), 3), round(float((Y[i] + ws / 2) / h), 3)],
                     "windows_over_10pct": int((r > 0.10).sum()), "windows": int(r.size)})
    worst = max(rows, key=lambda q: q["max_rate"]) if rows else None
    return {"frames": [frames[0], frames[-1]], "dt": dt, "window_frac": frac, "lmin": lmin, "size": size,
            "max_rate": worst["max_rate"] if worst else None, "worst": worst,
            "frames_over_10pct": sum(1 for q in rows if q["max_rate"] > 0.10),
            "top10": sorted(rows, key=lambda q: -q["max_rate"])[:10], "rows": rows}


# ----------------------------------------------------------------------------- rodada 5: emenda no video decodificado
def _grain(h, w, amp=1.5, sigma=0.9, seed=5):
    rng = np.random.default_rng(seed)
    g = gblur(rng.standard_normal((h, w)), sigma)
    return g / max(g.std(), 1e-9) * amp


def seamgop(frames_dir, first, last, loop_frame, size=1440, variants=None, out_dir=None):
    """Lentes oficio e login: a emenda de 1 LSB do PNG desmonta no H.264 se o quadro-chave da volta (P no 540 -> I no 1)
    'reencaixa' a textura. Emulacao: a cadeia first..last (o fim do filme) + loop_frame (o 541 = quadro 1 da volta),
    codificada SEM quadro-chave dentro e com I forcado no ultimo quadro. Mede, no decodificado, o salto 540 -> 1 contra
    a mediana dos saltos entre quadros vizinhos parados: no chao escuro (% de px com |dY| >= 2, media) e nas bordas da
    marca (p99,9 de |dY| nos 2 % de maior gradiente). Variantes de x264 e grao estatico no chao (mesmo em todo quadro)."""
    seq = list(range(first, last + 1)) + [loop_frame]
    n = len(seq)
    variants = variants or {}
    tmp = tempfile.mkdtemp(prefix="seamgop_")
    out = {"sequence": [first, last, loop_frame], "frames": n, "size": size, "variants": {}}
    lw = np.array([0.2126, 0.7152, 0.0722])
    try:
        src = [read8(os.path.join(frames_dir, "frame_%04d.png" % f)) for f in seq]
        h, w, _ = src[0].shape
        k = h // size if h >= size else 1
        ys = src[-1] @ lw
        if k > 1:
            ys = ys[:size * k, :size * k].reshape(size, k, size, k).mean(axis=(1, 3))
        elif h != size:
            ys = ys[:size, :size]
        yy, xx = np.mgrid[0:size, 0:size] / float(size)
        markbox = (xx > 0.28) & (xx < 0.86) & (yy > 0.25) & (yy < 0.80)
        floor = (ys < 45) & ~markbox
        gy, gx = np.gradient(ys)
        gm = np.hypot(gx, gy)
        edges = markbox & (gm >= np.percentile(gm[markbox], 98))
        for name, spec in variants.items():
            crf, x264, grain = spec.get("crf", 20), spec.get("x264", ""), spec.get("grain", 0.0)
            d = os.path.join(tmp, name)
            os.makedirs(d, exist_ok=True)
            G = _grain(h, w, grain) if grain > 0 else None
            for i, a in enumerate(src, start=1):
                b = a
                if G is not None:
                    dark = np.clip((40.0 - a.mean(-1)) / 20.0, 0, 1)[..., None]
                    b = np.clip(a + G[..., None] * dark, 0, 255)
                write8(os.path.join(d, "frame_%04d.png" % i), b / 255.0)
            mp4 = os.path.join(out_dir or tmp, "seamgop_%s.mp4" % name)
            if out_dir:
                os.makedirs(out_dir, exist_ok=True)
            params = "keyint=999:min-keyint=999:scenecut=0" + (":" + x264 if x264 else "")
            vf = "scale=%d:%d:flags=lanczos:out_color_matrix=bt709:out_range=tv,setsar=1,%s" % (size, size, COLOR)
            cmd = [common.FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-framerate", "30", "-start_number", "1",
                   "-i", os.path.join(d, "frame_%04d.png"), "-frames:v", str(n), "-vf", vf, "-c:v", "libx264", "-preset", "slow",
                   "-crf", str(crf), "-profile:v", "main", "-level:v", "4.0", "-pix_fmt", "yuv420p", "-force_key_frames",
                   "expr:eq(n,%d)" % (n - 1), "-x264-params", params, "-an", mp4]
            subprocess.run(cmd, check=True)
            raw = subprocess.run([common.FFMPEG, "-hide_banner", "-loglevel", "error", "-i", mp4, "-vf", "format=gray",
                                  "-f", "rawvideo", "-pix_fmt", "gray", "-"], stdout=subprocess.PIPE, check=True).stdout
            Y = np.frombuffer(raw, dtype=np.uint8).reshape(-1, size, size).astype(np.float64)
            dd = [np.abs(Y[i + 1] - Y[i]) for i in range(Y.shape[0] - 1)]
            calm = dd[max(0, len(dd) - 31):len(dd) - 1]       # vizinhos parados (repouso do fim do filme)
            seam = dd[-1]

            def stats(m):
                return {"floor_mean": round(float(m[floor].mean()), 3), "floor_ge2_pct": round(100 * float((m[floor] >= 2).mean()), 2),
                        "edges_p999": round(float(np.percentile(m[edges], 99.9)), 1), "mark_mean": round(float(m[markbox].mean()), 3)}
            cs = [stats(m) for m in calm]
            med = {kk: round(float(np.median([c[kk] for c in cs])), 3) for kk in cs[0]}
            ss = stats(seam)
            out["variants"][name] = {"crf": crf, "x264": x264, "grain": grain, "bytes_chain": os.path.getsize(mp4),
                                     "decoded": int(Y.shape[0]), "seam": ss, "calm_median": med,
                                     "seam_over_calm_mark_mean": round(ss["mark_mean"] / max(med["mark_mean"], 1e-6), 1),
                                     "ok_lens1": ss["floor_ge2_pct"] <= 0.5 and ss["edges_p999"] <= 6,
                                     "ok_lens3": ss["mark_mean"] <= 3 * max(med["mark_mean"], 1e-6)}
            print(name, json.dumps(out["variants"][name], default=float), flush=True)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return out


def clique(frames_dir, masks_dir, frames, strie_thr=0.30, band_thr=0.50):
    """Rodada 5 (painel: "o clique e um dimmer"): o que muda de verdade no encaixe, quadro a quadro.
      estria  - % do quadro com pixels do anel (pass_index 5) acima de L 0,30 (a coroa vira traco continuo quando as
                juntas fecham: meta >= 0,05 % no f511 e bem menos com as juntas abertas);
      vazamento - L media da pedra nos quatro vaos (12/3/6/9 h, setores de +-14 graus entre 1,05 e 1,45 x o raio da
                marca): a lanterna que deixa de passar pelas juntas, em tres degraus (f481/496/511);
      faixa   - % do quadro com o miolo da faixa nos topos esmaltados (L > 0,5): o cue de 0,85 -> 1 (quase parado)."""
    rows = []
    for f in frames:
        pth = os.path.join(frames_dir, "frame_%04d.png" % f)
        z = os.path.join(masks_dir, "mask_%04d.npz" % f)
        if not (os.path.isfile(pth) and os.path.isfile(z)):
            continue
        L = s2l(read8(pth) / 255.0) @ LUMW
        Z = np.load(z)
        idx = Z["idx"].astype(int)
        meta = json.loads(str(Z["meta"]))
        h, w = L.shape
        cx, cy = meta["mark_center_px"]
        ys_, xs_ = np.nonzero((idx >= 1) & (idx <= 4))
        R = 0.5 * max(xs_.max() - xs_.min(), ys_.max() - ys_.min())
        yy, xx = np.mgrid[0:h, 0:w]
        dx, dy = xx + 0.5 - cx, -(yy + 0.5 - cy)
        rr = np.hypot(dx, dy) / R
        ang = (np.degrees(np.arctan2(dy, dx)) + 360.0) % 360.0
        stone = idx == 0
        leak = {}
        for nm, a0 in (("12h", 90.0), ("3h", 0.0), ("6h", 270.0), ("9h", 180.0)):
            da = np.abs(((ang - a0 + 180.0) % 360.0) - 180.0)
            sel = stone & (da < 14.0) & (rr > 1.05) & (rr < 1.45)
            leak[nm] = round(float(L[sel].mean()), 5) if sel.sum() > 20 else None
        ring = idx == 5
        glz = np.isin(idx, [1, 3])
        inner = stone & (rr > 0.30) & (rr < 0.95)          # a pedra DENTRO da marca (entre o ponto e as estacoes)
        rows.append({"frame": f, "strie_pct": round(100 * float((ring & (L > strie_thr)).mean()), 4),
                     "leak_inner_mean": round(float(L[inner].mean()), 5) if inner.sum() > 50 else None,
                     "leak_inner_p99": round(float(np.percentile(L[inner], 99)), 4) if inner.sum() > 50 else None,
                     "inner_gt_0p012_pct_frame": round(100 * float((inner & (L > 0.012)).mean()), 4),
                     "band_core_pct": round(100 * float((glz & (L > band_thr)).mean()), 4),
                     "leak_L": leak, "leak_mean": round(float(np.mean([v for v in leak.values() if v is not None])), 5)})
    by = {r["frame"]: r for r in rows}
    def g(f, k):
        return by[f][k] if f in by else None
    return {"frames": [frames[0], frames[-1]], "strie_pct": {f: g(f, "strie_pct") for f in (470, 476, 481, 490, 496, 505, 511, 525, 541)},
            "leak_mean": {f: g(f, "leak_mean") for f in (470, 476, 481, 486, 490, 496, 501, 505, 511, 516, 525, 541)},
            "band_core_pct": {f: g(f, "band_core_pct") for f in (470, 476, 481, 490, 496, 505, 511, 525, 541)},
            "leak_inner_mean": {f: g(f, "leak_inner_mean") for f in (470, 476, 481, 486, 490, 496, 501, 505, 511, 516, 525, 541)},
            "inner_gt_0p012_pct_frame": {f: g(f, "inner_gt_0p012_pct_frame") for f in (470, 476, 481, 486, 490, 496, 501, 505, 511, 516, 525, 541)},
            "rows": rows}


def ring_flicker(frames_dir, masks_dir, frames, z_crown=0.0200, hi=150.0):
    """Lente oficio: 'conferir de novo a cintilacao da estria em 285-301'. Cada pixel do anel no quadro f e levado ao
    quadro f+1 pela homografia EXATA do plano da coroa (z = 2,0 cm) do quarto que o carrega (o anel e filho da estacao;
    matrizes do mask_pass.py). Se a estria andar com o metal, a luma compensada quase nao muda; se cintilar, muda.
    Mede |dY| (8 bits) nos pixels acesos (Y > 150 em f) do anel e, como controle, nos topos das estacoes (mesmo metodo,
    z = 3,5 cm), que nao tem estria fina."""
    mats = json.load(open(os.path.join(masks_dir, "matrices.json")))
    Y, IDX = {}, {}
    for f in frames:
        Y[f] = read8(os.path.join(frames_dir, "frame_%04d.png" % f)) @ LUMW
        IDX[f] = np.load(os.path.join(masks_dir, "mask_%04d.npz" % f))["idx"].astype(int)
    QUART = {"tl": (90.0, 180.0), "br": (90.0, 180.0), "tr": (0.0, 90.0), "bl": (0.0, 90.0)}
    PID = {"tl": 1, "tr": 2, "br": 3, "bl": 4}
    rows = []
    for f in frames[:-1]:
        g = f + 1
        if g not in Y:
            continue
        h, w = Y[f].shape
        ys, xs = np.nonzero(IDX[f] == 5)
        xc, yc = xs + 0.5, ys + 0.5
        dres, dctl = [], []
        for k in ("tl", "tr", "br", "bl"):
            Mf = np.array(mats["frames"][str(f)]["stations"][k])
            Mg = np.array(mats["frames"][str(g)]["stations"][k])
            Hf = plane_h(mats["frames"][str(f)]["PV"], Mf, z_crown, w, h)
            Hg = plane_h(mats["frames"][str(g)]["PV"], Mg, z_crown, w, h)
            ox, oy = warp_pts(np.linalg.inv(Hf), xc, yc)
            rr = np.hypot(ox, oy) * 100.0
            ang = (np.degrees(np.arctan2(oy, ox)) + 360.0) % 360.0
            a0_, a1_ = QUART[k]
            sel = (rr > 10.6) & (rr < 12.4) & (ang >= a0_) & (ang <= a1_)
            if sel.sum() < 10:
                continue
            gx, gy = warp_pts(Hg, ox[sel], oy[sel])
            yf = Y[f][ys[sel], xs[sel]]
            yg = bilinear(Y[g], gx, gy)
            lit = yf > hi
            if lit.sum():
                dres.append(np.abs(yg - yf)[lit])
            # controle: topo da estacao k (z = 3,5 cm)
            ts, tx = np.nonzero(IDX[f] == PID[k])
            if ts.size > 50:
                Hf2 = plane_h(mats["frames"][str(f)]["PV"], Mf, mats.get("top_z_local", 0.035), w, h)
                Hg2 = plane_h(mats["frames"][str(g)]["PV"], Mg, mats.get("top_z_local", 0.035), w, h)
                pick = np.linspace(0, ts.size - 1, min(ts.size, 4000)).astype(int)
                px, py = warp_pts(np.linalg.inv(Hf2), tx[pick] + 0.5, ts[pick] + 0.5)
                qx, qy = warp_pts(Hg2, px, py)
                dctl.append(np.abs(bilinear(Y[g], qx, qy) - Y[f][ts[pick], tx[pick]]))
        dr = np.concatenate(dres) if dres else np.zeros(1)
        dc = np.concatenate(dctl) if dctl else np.zeros(1)
        rows.append({"pair": [f, g], "ring_lit_px": int(dr.size), "ring_lit_d_p50": round(float(np.median(dr)), 1),
                     "ring_lit_d_p95": round(float(np.percentile(dr, 95)), 1), "ring_lit_gt24": int((dr > 24).sum()),
                     "tops_d_p95": round(float(np.percentile(dc, 95)), 1)})
    return {"frames": [frames[0], frames[-1]], "z_crown_m": z_crown, "hi": hi, "rows": rows,
            "ring_lit_d_p95_max": max(r["ring_lit_d_p95"] for r in rows),
            "ring_lit_d_p95_median": float(np.median([r["ring_lit_d_p95"] for r in rows])),
            "ring_lit_gt24_total": sum(r["ring_lit_gt24"] for r in rows),
            "ring_lit_px_mean": float(np.mean([r["ring_lit_px"] for r in rows])),
            "tops_d_p95_median": float(np.median([r["tops_d_p95"] for r in rows]))}


def seamblend(frames_dir, tail=(471, 540), head=(1, 30), size=1440, crf=20, ks=(0, 8), x264="", out_dir=None):
    """Rodada 5: a emenda no codec. O salto P(540) -> I(1) vem da deriva da cadeia de P (o PNG fecha em 1 LSB). Truque de
    duas passadas, proposto para o encoder (fora desta pasta): passada A codifica o fim + o comeco do filme com o I no
    quadro 1; decodifica o P do 540; passada B troca a FONTE dos quadros 1..K por uma mistura que vai do 540 decodificado
    (peso 1 no quadro 1) ao quadro verdadeiro (peso 1 no K): o I do quadro 1 nasce igual ao que o espectador acabou de ver
    e a cadeia seguinte corrige aos poucos (diferenca de fonte <= 1-2 niveis espalhada em K quadros). K = 0 e o controle.
    Mede os saltos 540 -> 1 e 1 -> 2 ... K+1 contra os vizinhos parados do fim (chao escuro e marca)."""
    seq = list(range(tail[0], tail[1] + 1)) + list(range(head[0], head[1] + 1))
    n_tail = tail[1] - tail[0] + 1
    tmp = tempfile.mkdtemp(prefix="seamblend_")
    lw = np.array([0.2126, 0.7152, 0.0722])
    res = {"tail": list(tail), "head": list(head), "size": size, "crf": crf, "x264": x264, "K": {}}
    try:
        src_dir = os.path.join(tmp, "src")
        os.makedirs(src_dir)
        for i, f in enumerate(seq, start=1):
            shutil.copyfile(os.path.join(frames_dir, "frame_%04d.png" % f), os.path.join(tmp, "in_%04d.png" % i))
        subprocess.run([common.FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-start_number", "1", "-i",
                        os.path.join(tmp, "in_%04d.png"), "-vf", "scale=%d:%d:flags=lanczos" % (size, size),
                        "-start_number", "1", os.path.join(src_dir, "frame_%04d.png")], check=True)
        S = [read8(os.path.join(src_dir, "frame_%04d.png" % i)) for i in range(1, len(seq) + 1)]
        ys = S[n_tail] @ lw
        yy, xx = np.mgrid[0:size, 0:size] / float(size)
        markbox = (xx > 0.28) & (xx < 0.86) & (yy > 0.25) & (yy < 0.80)
        floor = (ys < 45) & ~markbox

        def enc(srcs, name):
            d = os.path.join(tmp, name)
            os.makedirs(d, exist_ok=True)
            for i, a in enumerate(srcs, start=1):
                write8(os.path.join(d, "frame_%04d.png" % i), a / 255.0)
            mp4 = os.path.join(out_dir or tmp, "seamblend_%s.mp4" % name)
            if out_dir:
                os.makedirs(out_dir, exist_ok=True)
            params = "keyint=999:min-keyint=999:scenecut=0" + (":" + x264 if x264 else "")
            vf = "scale=%d:%d:flags=lanczos:out_color_matrix=bt709:out_range=tv,setsar=1,%s" % (size, size, COLOR)
            subprocess.run([common.FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-framerate", "30", "-start_number", "1",
                            "-i", os.path.join(d, "frame_%04d.png"), "-frames:v", str(len(srcs)), "-vf", vf, "-c:v", "libx264",
                            "-preset", "slow", "-crf", str(crf), "-profile:v", "main", "-level:v", "4.0", "-pix_fmt", "yuv420p",
                            "-force_key_frames", "expr:eq(n,%d)" % n_tail, "-x264-params", params, "-an", mp4], check=True)
            raw = subprocess.run([common.FFMPEG, "-hide_banner", "-loglevel", "error", "-i", mp4, "-vf",
                                  "scale=in_color_matrix=bt709:in_range=tv:out_range=pc:flags=accurate_rnd+full_chroma_int,format=rgb24",
                                  "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE, check=True).stdout
            R = np.frombuffer(raw, dtype=np.uint8).reshape(-1, size, size, 3).astype(np.float64)
            return R, os.path.getsize(mp4)

        base, _ = enc(S, "K0")
        D540 = base[n_tail - 1]
        for K in ks:
            if K == 0:
                R, nb = base, None
            else:
                S2 = list(S)
                for j in range(K):
                    w = j / float(K)                      # quadro 1: 0 (= o 540 decodificado) ... quadro K: (K-1)/K
                    S2[n_tail + j] = D540 * (1 - w) + S[n_tail + j] * w
                R, nb = enc(S2, "K%d" % K)
            Y = R @ lw
            dd = [np.abs(Y[i + 1] - Y[i]) for i in range(Y.shape[0] - 1)]
            calm = dd[n_tail - 31:n_tail - 1]

            def st(m):
                return {"floor_ge2_pct": round(100 * float((m[floor] >= 2).mean()), 2), "floor_mean": round(float(m[floor].mean()), 3),
                        "mark_mean": round(float(m[markbox].mean()), 3)}
            cm = {k: round(float(np.median([st(m)[k] for m in calm])), 3) for k in ("floor_ge2_pct", "floor_mean", "mark_mean")}
            steps = [st(dd[n_tail - 1 + j]) for j in range(0, max(K, 1) + 2)]
            worst = max(steps, key=lambda q: q["mark_mean"])
            fidelity = float(np.abs(Y[n_tail + max(K, 1) + 2] - (S[n_tail + max(K, 1) + 2] @ lw)).mean())
            res["K"][K] = {"calm_median": cm, "seam_540_to_1": steps[0], "next_steps": steps[1:], "worst_step": worst,
                           "worst_over_calm_mark": round(worst["mark_mean"] / max(cm["mark_mean"], 1e-6), 1),
                           "bytes": nb, "fidelity_after_K_meanabs": round(fidelity, 3)}
            print("K", K, json.dumps(res["K"][K], default=float)[:700], flush=True)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return res


SEAM_VARIANTS = {
    "crf20": {"crf": 20},
    "crf22": {"crf": 22},
    "crf20_ip1": {"crf": 20, "x264": "ipratio=1.0:pbratio=1.0"},
    "crf20_aq3": {"crf": 20, "x264": "aq-mode=3"},
    "crf20_dz6": {"crf": 20, "x264": "deadzone-inter=6:deadzone-intra=6"},
    "crf20_ip1_aq3_dz6": {"crf": 20, "x264": "ipratio=1.0:pbratio=1.0:aq-mode=3:deadzone-inter=6:deadzone-intra=6"},
    "crf20_zones": {"crf": 20, "x264": "zones=40,69,q=14/70,70,q=14"},
    "crf20_zones16": {"crf": 20, "x264": "zones=55,69,q=16/70,70,q=16"},
    "crf20_zones_i14": {"crf": 20, "x264": "zones=62,69,q=17/70,70,q=14"},
    "crf20_ionly14": {"crf": 20, "x264": "zones=70,70,q=14"},
    "crf20_grain": {"crf": 20, "grain": 1.5},
    "crf20_grain_ip1": {"crf": 20, "grain": 1.5, "x264": "ipratio=1.0:pbratio=1.0"},
}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("cmd", choices=["encode", "flicker", "encaixe", "seam", "blink", "curve", "ceiling", "seamgop", "clique",
                                   "ringflicker", "seamblend"])
    p.add_argument("--frames-dir")
    p.add_argument("--frames")
    p.add_argument("--range")
    p.add_argument("--masks")
    p.add_argument("--out")
    p.add_argument("--sheet")
    p.add_argument("--crf", type=int, default=20)
    p.add_argument("--size", type=int, default=None, help="encode: lado de saida (padrao = o dos quadros)")
    p.add_argument("--gop", type=int, default=None, help="encode: GOP (padrao 60 = o do encoder; 540 = proposta mark-30fps-18s)")
    p.add_argument("--a", type=int, default=541)
    p.add_argument("--b", type=int, default=1)
    p.add_argument("--band", type=float, default=0.30, help="L linear (blur 2 px) acima disto = dentro da faixa")
    p.add_argument("--off", type=float, default=0.20, help="L linear abaixo disto = topo esmaltado fora da faixa")
    p.add_argument("--x264", default="", help="encode: -x264-params extras")
    p.add_argument("--variants", default="", help="seamgop: nomes do SEAM_VARIANTS separados por virgula (padrao todos)")
    p.add_argument("--loop-frame", type=int, default=541)
    p.add_argument("--mp4-dir", default=None)
    a = p.parse_args(common.script_args())
    if a.cmd == "encode":
        fr = [int(x) for x in sum([[str(v) for v in common.parse_frames(part)] for part in a.frames.split(",")], [])]
        res = encode(a.frames_dir, fr, a.out, a.crf, size=a.size, gop=a.gop, x264=a.x264 or None)
    elif a.cmd == "flicker":
        res = flicker(a.frames_dir, a.masks, common.parse_frames(a.range), a.sheet, a.band, a.off)
    elif a.cmd == "encaixe":
        res = encaixe(a.frames_dir, a.masks, common.parse_frames(a.range), band_thr=a.band, sheet=a.sheet)
    elif a.cmd == "blink":
        res = blink(a.frames_dir, a.masks, common.parse_frames(a.range))
    elif a.cmd == "curve":
        res = curve(a.frames_dir, common.parse_frames(a.range))
    elif a.cmd == "ceiling":
        res = ceiling(a.frames_dir, common.parse_frames(a.range))
    elif a.cmd == "seamblend":
        res = seamblend(a.frames_dir, size=a.size or 1440, crf=a.crf, x264=a.x264, out_dir=a.mp4_dir)
    elif a.cmd == "clique":
        res = clique(a.frames_dir, a.masks, common.parse_frames(a.range))
    elif a.cmd == "ringflicker":
        res = ring_flicker(a.frames_dir, a.masks, common.parse_frames(a.range))
    elif a.cmd == "seamgop":
        r0, r1 = [int(x) for x in a.range.split("-")]
        names = [x for x in a.variants.split(",") if x] or list(SEAM_VARIANTS)
        res = seamgop(a.frames_dir, r0, r1, a.loop_frame, size=a.size or 1440, variants={k: SEAM_VARIANTS[k] for k in names},
                      out_dir=a.mp4_dir)
    else:
        A = read8(os.path.join(a.frames_dir, "frame_%04d.png" % a.a))
        B = read8(os.path.join(a.frames_dir, "frame_%04d.png" % a.b))
        d = np.abs(A - B)
        res = {"a": a.a, "b": a.b, "max": int(d.max()), "frac_px_differ": round(float((d > 0).any(-1).mean()), 5),
               "mean": round(float(d.mean()), 5)}
    if a.out and a.cmd != "encode":
        common.write_json(a.out, res)
    if a.cmd == "flicker":
        print(json.dumps(res["summary"], indent=1, default=float))
    elif a.cmd in ("blink", "ceiling", "clique", "ringflicker"):
        print(json.dumps({k: v for k, v in res.items() if k != "rows"}, indent=1, default=float))
    else:
        print(json.dumps(res, indent=1, default=float))


if __name__ == "__main__":
    main()
