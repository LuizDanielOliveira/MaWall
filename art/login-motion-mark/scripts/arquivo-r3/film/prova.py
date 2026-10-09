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
def encode(frames_dir, frames, out, crf=20, level="4.0", fps=30):
    first = os.path.join(frames_dir, "frame_%04d.png" % frames[0])
    size = oiio.ImageBuf(first).spec().width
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
               "-g", str(fps * 2), "-keyint_min", str(fps), "-movflags", "+faststart", "-an", out]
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


def main():
    p = argparse.ArgumentParser()
    p.add_argument("cmd", choices=["encode", "flicker", "encaixe", "seam"])
    p.add_argument("--frames-dir")
    p.add_argument("--frames")
    p.add_argument("--range")
    p.add_argument("--masks")
    p.add_argument("--out")
    p.add_argument("--sheet")
    p.add_argument("--crf", type=int, default=20)
    p.add_argument("--a", type=int, default=541)
    p.add_argument("--b", type=int, default=1)
    p.add_argument("--band", type=float, default=0.30, help="L linear (blur 2 px) acima disto = dentro da faixa")
    p.add_argument("--off", type=float, default=0.20, help="L linear abaixo disto = topo esmaltado fora da faixa")
    a = p.parse_args(common.script_args())
    if a.cmd == "encode":
        fr = [int(x) for x in sum([[str(v) for v in common.parse_frames(part)] for part in a.frames.split(",")], [])]
        res = encode(a.frames_dir, fr, a.out, a.crf)
    elif a.cmd == "flicker":
        res = flicker(a.frames_dir, a.masks, common.parse_frames(a.range), a.sheet, a.band, a.off)
    elif a.cmd == "encaixe":
        res = encaixe(a.frames_dir, a.masks, common.parse_frames(a.range), band_thr=a.band, sheet=a.sheet)
    else:
        A = read8(os.path.join(a.frames_dir, "frame_%04d.png" % a.a))
        B = read8(os.path.join(a.frames_dir, "frame_%04d.png" % a.b))
        d = np.abs(A - B)
        res = {"a": a.a, "b": a.b, "max": int(d.max()), "frac_px_differ": round(float((d > 0).any(-1).mean()), 5),
               "mean": round(float(d.mean()), 5)}
    if a.out and a.cmd != "encode":
        common.write_json(a.out, res)
    print(json.dumps(res if a.cmd != "flicker" else res["summary"], indent=1, default=float))


if __name__ == "__main__":
    main()
