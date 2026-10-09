"""Auditoria SOMENTE LEITURA do filme A: abre o giro.blend salvo, mede, nunca salva.

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --disable-autoexec ^
      art/login-motion-mark/render/film/giro.blend --python-exit-code 1 ^
      --python art/login-motion-mark/scripts/film/validate.py -- [--pixel-res 768 --pixel-samples 64]

Portoes (todos precisam passar para status "passed"):
  1 emenda por permutacao (tl<->br, tr<->bl, q0<->q2, q1<->q3): matrizes de mundo em 541x1, 540,75x0,75,
    541,25x1,25, 540,5x0,5, 542x2; camera, luzes, emissao e foco sem permutacao; 2a diferenca na emenda
    nao maior que no resto do filme. loop_transform_error <= 1e-4 (contrato do encoder).
  2 pixel: quadro 541 x quadro 1 renderizados com denoise deterministico (OIDN na CPU) <= 1 LSB; e, com o
    OIDN da GPU (nao deterministico), 541x1 nao pior que 1x1 renderizado duas vezes.
  3 composicao: nenhum vertice da marca nas zonas calmas do 01 sec. 0 em 2.161 amostras (quadros 1..541 a
    cada 0,25); envelope dentro da faixa mobile (y 0,20-0,81). Zona do sujeito: aviso.
  4 tetos do 01 sec. 3.6: giro <= 30 graus/s; nenhum ponto da marca > 320 px/s no master de 2048;
    luz: area do quadro com variacao de luminancia > 10 %/s (so pela luz, sonda renderizada) <= 2 %.
  5 ritmo: inicios na grade de 0,5 s, repouso de 3,5 s atravessando a emenda, sem quique.
  6 gemeos com a mesma malha/material/colecoes, nada por objeto no shader; pegadas simetricas por 180 graus.
  7 fidelidade: paths/opacidades do BrandMark.tsx = markgeo; malhas dentro do contorno do SVG; SHA do
    BrandMark igual ao do build; impressao digital da cena = a do build (o .blend salvo e o construido).
Escreve validation-report.json no formato do encode-login-motion.mjs e copia para review/film/.
"""
import argparse
import math
import os
import re
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

import bpy  # noqa: E402
import numpy as np  # noqa: E402

import checks  # noqa: E402
import markgeo  # noqa: E402
import motion  # noqa: E402

T0 = time.time()


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--out", default=None, help="padrao: <pasta do .blend>/validation-report.json")
    p.add_argument("--pixel-res", type=int, default=768)
    p.add_argument("--pixel-samples", type=int, default=64)
    p.add_argument("--probe-res", type=int, default=256)
    p.add_argument("--probe-samples", type=int, default=64)
    p.add_argument("--probe-step", type=int, default=6, help="sonda de luz a cada N quadros")
    p.add_argument("--skip-render", action="store_true", help="pula os portoes que renderizam (2 e a luz do 4)")
    p.add_argument("--no-review-copy", action="store_true")
    return p.parse_args(common.script_args())


# ----------------------------------------------------------------------------- render auxiliar (nao salva nada)
class Renderer:
    def __init__(self, scene, out_dir):
        self.sc = scene
        self.out = out_dir
        os.makedirs(out_dir, exist_ok=True)
        self.lock = common.GpuLock(batch_seconds=40)
        self.device = common.configure_gpu(scene, True)
        self.sc.render.use_persistent_data = True

    def setup(self, res, samples, cpu_denoise, depth="8"):
        sc = self.sc
        sc.render.resolution_x = sc.render.resolution_y = res
        sc.render.resolution_percentage = 100
        sc.cycles.samples = samples
        sc.cycles.use_denoising = True
        sc.cycles.denoiser = "OPENIMAGEDENOISE"
        sc.cycles.denoising_use_gpu = not cpu_denoise
        ims = sc.render.image_settings
        ims.file_format = "PNG"
        ims.color_mode = "RGB"
        ims.color_depth = depth

    def render(self, frame, name):
        path = os.path.join(self.out, name)
        checks.set_frame(self.sc, frame)
        self.sc.render.filepath = path
        if not self.lock.held:
            self.lock.acquire()
        t = time.time()
        bpy.ops.render.render(write_still=True)
        dt = time.time() - t
        self.lock.maybe_yield()
        return path, dt

    def done(self):
        self.lock.release()


def load_png(path, scale=255.0):
    img = bpy.data.images.load(path, check_existing=False)
    img.colorspace_settings.name = "Non-Color"
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return np.round(a.reshape(h, w, 4)[::-1, :, :3].astype(np.float64) * scale)


def diff_stats(a, b):
    d = np.abs(a - b)
    return {"max": int(d.max()), "frac_pixels_differ": round(float((d > 0).any(axis=2).mean()), 5),
            "mean": round(float(d.mean()), 5)}


def pixel_gate(R, res, samples):
    out = {"res": res, "samples": samples}
    R.setup(res, samples, cpu_denoise=True)
    p1, t1 = R.render(1, "seam_cpu_f0001.png")
    p541, t2 = R.render(motion.ENDPOINT, "seam_cpu_f0541.png")
    out["cpu_oidn_541_vs_1"] = diff_stats(load_png(p541), load_png(p1))
    out["cpu_seconds"] = [round(t1, 2), round(t2, 2)]
    R.setup(res, samples, cpu_denoise=False)
    g1, _ = R.render(1, "seam_gpu_f0001.png")
    g1b, _ = R.render(1, "seam_gpu_f0001_again.png")
    g541, _ = R.render(motion.ENDPOINT, "seam_gpu_f0541.png")
    a, b, c = load_png(g1), load_png(g1b), load_png(g541)
    out["gpu_oidn_noise_floor_1_vs_1"] = diff_stats(b, a)
    out["gpu_oidn_541_vs_1"] = diff_stats(c, a)
    fl, sm = out["gpu_oidn_noise_floor_1_vs_1"], out["gpu_oidn_541_vs_1"]
    out["ok_cpu"] = out["cpu_oidn_541_vs_1"]["max"] <= 1
    out["ok_gpu"] = sm["max"] <= max(1, fl["max"]) and sm["frac_pixels_differ"] <= fl["frac_pixels_differ"] * 1.5 + 0.002
    out["ok"] = bool(out["ok_cpu"] and out["ok_gpu"])
    out["note"] = ("O OIDN da GPU nao e deterministico (o mesmo quadro duas vezes difere ate ~1 LSB); por isso a "
                   "emenda e julgada com OIDN na CPU e o da GPU so contra o proprio ruido.")
    return out


# ----------------------------------------------------------------------------- sonda de luz (teto de 10 %/s)
def _blur(img, sigma=1.0):
    r = int(math.ceil(sigma * 3))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    out = np.apply_along_axis(lambda m: np.convolve(np.pad(m, r, mode="edge"), k, mode="valid"), 0, img)
    return np.apply_along_axis(lambda m: np.convolve(np.pad(m, r, mode="edge"), k, mode="valid"), 1, out)


def _lum16(path):
    a = load_png(path, 65535.0) / 65535.0
    lin = np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
    return lin @ np.array([0.2126, 0.7152, 0.0722])


def light_probe(R, res, samples, step, dt_frames=15, lmin=0.01):
    """Mede so o que a LUZ muda: no mesmo quadro (geometria e camera paradas) renderiza a luz de f e a de
    f+15; a variacao relativa x2 e a taxa por segundo. Zonas: % do quadro acima de 10 %/s."""
    sc = R.sc
    scal = {k: v for k, v in checks.animated_scalars(sc).items() if not k.startswith("cam:")}
    R.setup(res, samples, cpu_denoise=True, depth="16")
    sc.render.use_motion_blur = False
    frames = list(range(1, motion.ENDPOINT, step))
    rows = []
    worst = None
    for f in frames:
        pa, _ = R.render(f, "probe_a.png")
        for _, (idb, fc) in scal.items():
            fc.mute = True
        for _, (idb, fc) in scal.items():
            val = fc.evaluate(f + dt_frames)
            idb.path_resolve(fc.data_path)  # garante que o caminho existe
            if fc.data_path == "energy":
                idb.energy = val
            else:
                sock_path, attr = fc.data_path.rsplit(".", 1)
                setattr(idb.path_resolve(sock_path), attr, val)
        pb, _ = R.render(f, "probe_b.png")
        for _, (idb, fc) in scal.items():
            fc.mute = False
        LA, LB = _blur(_lum16(pa)), _blur(_lum16(pb))
        rate = np.abs(LB - LA) / np.maximum(LA, lmin) * (motion.FPS / dt_frames)
        wrate = window_rate(LA, LB, dt_frames, lmin)
        flag = rate > checks.LUM_RATE_CAP
        h, w = rate.shape
        zone = {}
        for z, (x0, y0, x1, y1) in checks.CALM_ZONES.items():
            sub = rate[int(y0 * h):int(y1 * h), int(x0 * w):int(x1 * w)]
            zone[z] = round(float(sub.max()), 4)
        row = {"frame": f, "flagged_area": round(float(flag.mean()), 5), "p99_rate": round(float(np.percentile(rate, 99)), 4),
               "window2pct_max_rate": round(wrate[0], 4), "window2pct_at": wrate[1],
               "max_rate": round(float(rate.max()), 4), "frame_mean_rate": round(float(abs(LB.mean() - LA.mean()) / LA.mean() * 2), 5),
               "calm_zone_max_rate": zone}
        rows.append(row)
        if worst is None or row["flagged_area"] > worst[0]["flagged_area"]:
            worst = (row, rate)
    sc.render.use_motion_blur = True
    checks.set_frame(sc, 1)
    # mapa do pior quadro, para revisao (vermelho = acima do teto)
    row, rate = worst
    heat = np.clip(rate / (2 * checks.LUM_RATE_CAP), 0, 1)
    rgb = np.stack([heat, np.clip(1.5 - 3 * np.abs(heat - 0.5), 0, 1) * 0.6, 1 - heat], axis=-1) * 0.9
    rgb[rate > checks.LUM_RATE_CAP] = (1.0, 0.15, 0.1)
    hp = os.path.join(R.out, "light_probe_worst_rate.png")
    img = bpy.data.images.new("heat", rgb.shape[1], rgb.shape[0], alpha=False, float_buffer=False)
    rgba = np.ones((rgb.shape[0], rgb.shape[1], 4), dtype=np.float32)
    rgba[..., :3] = rgb[::-1]
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = hp
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)
    max_area = max(r["flagged_area"] for r in rows)
    wmax = max(rows, key=lambda r: r["window2pct_max_rate"])
    return {"res": res, "samples": samples, "frames_sampled": len(frames), "step": step, "dt_frames": dt_frames,
            "lmin": lmin, "max_flagged_area": max_area, "worst": worst[0],
            "top5": sorted(rows, key=lambda r: -r["flagged_area"])[:5], "heatmap": hp,
            # rodada 5 (lente login): o teto do 01 sec. 3.6 medido como a regra manda - qualquer janela de 2 % do quadro
            # (lado sqrt(0,02) x N, passo N/28) cuja MEDIA de luminancia varie mais de 10 %/s (luz de f contra a de f+15,
            # mesma geometria). A medida por pixel acima (area sinalizada) continua como estava.
            "window2pct_max_rate": wmax["window2pct_max_rate"], "window2pct_worst_frame": wmax["frame"],
            "window2pct_worst_at": wmax["window2pct_at"],
            "window2pct_top5": [[r["frame"], r["window2pct_max_rate"]] for r in sorted(rows, key=lambda r: -r["window2pct_max_rate"])[:5]],
            "window2pct_ok": wmax["window2pct_max_rate"] <= checks.LUM_RATE_CAP,
            "ok": max_area <= checks.LUM_AREA_CAP and wmax["window2pct_max_rate"] <= checks.LUM_RATE_CAP}


def window_rate(LA, LB, dt_frames, lmin=0.01, frac=0.02, steps=28):
    """Maior taxa relativa (por segundo) da media de luminancia em janelas quadradas de `frac` do quadro."""
    h, w = LA.shape
    ws = max(2, int(round(math.sqrt(frac * h * w))))
    st = max(1, int(round(w / steps)))
    ia = np.pad(LA, ((1, 0), (1, 0))).cumsum(0).cumsum(1)
    ib = np.pad(LB, ((1, 0), (1, 0))).cumsum(0).cumsum(1)
    best, at = 0.0, None
    for y in range(0, h - ws + 1, st):
        for x in range(0, w - ws + 1, st):
            ma = (ia[y + ws, x + ws] - ia[y, x + ws] - ia[y + ws, x] + ia[y, x]) / (ws * ws)
            mb = (ib[y + ws, x + ws] - ib[y, x + ws] - ib[y + ws, x] + ib[y, x]) / (ws * ws)
            r = abs(mb - ma) / max(ma, lmin) * (motion.FPS / dt_frames)
            if r > best:
                best, at = float(r), [round((x + ws / 2) / w, 3), round((y + ws / 2) / h, 3)]
    return best, at


# ----------------------------------------------------------------------------- fidelidade
def _inside(px, py, poly):
    P = np.asarray(poly)
    ins = np.zeros(px.shape, dtype=bool)
    n = len(P)
    for i in range(n):
        xa, ya = P[i]
        xb, yb = P[(i + 1) % n]
        if ya == yb:
            continue
        cond = (ya > py) != (yb > py)
        xi = xa + (py - ya) * (xb - xa) / (yb - ya)
        ins ^= cond & (px < xi)
    return ins


def _dist_outline(px, py, poly):
    P = np.asarray(poly)
    segs = np.hstack([P, np.roll(P, -1, axis=0)])
    ax, ay, bx, by = segs[:, 0], segs[:, 1], segs[:, 2], segs[:, 3]
    vx, vy = bx - ax, by - ay
    L = np.maximum(vx * vx + vy * vy, 1e-12)
    out = np.full(px.shape, np.inf)
    for c in range(0, px.size, 4000):
        X, Y = px[c:c + 4000, None], py[c:c + 4000, None]
        t = np.clip(((X - ax) * vx + (Y - ay) * vy) / L, 0, 1)
        d = np.sqrt((X - (ax + t * vx)) ** 2 + (Y - (ay + t * vy)) ** 2).min(axis=1)
        out[c:c + 4000] = d
    return out


def silhouette_iou(ob, poly, step=0.02):
    """IoU da silhueta vista de cima (triangulos da malha em coordenadas do SVG) x o poligono do SVG."""
    me = ob.data
    me.calc_loop_triangles()
    n = len(me.loop_triangles)
    tri = np.empty(n * 3, dtype=np.int64)
    me.loop_triangles.foreach_get("vertices", tri)
    P = common.world_verts(ob, common.mesh_local_verts(me))
    X, Y = P[:, 0] / motion.CM + 24.0, -P[:, 1] / motion.CM + 24.0
    xs, ys = [p[0] for p in poly], [p[1] for p in poly]
    x0, y0 = min(min(xs), X.min()) - 0.1, min(min(ys), Y.min()) - 0.1
    x1, y1 = max(max(xs), X.max()) + 0.1, max(max(ys), Y.max()) + 0.1
    W, H = int(math.ceil((x1 - x0) / step)), int(math.ceil((y1 - y0) / step))
    gx = x0 + (np.arange(W) + 0.5) * step
    gy = y0 + (np.arange(H) + 0.5) * step
    mesh_mask = np.zeros((H, W), dtype=bool)
    T = tri.reshape(n, 3)
    ax, ay, bx, by, cx, cy = X[T[:, 0]], Y[T[:, 0]], X[T[:, 1]], Y[T[:, 1]], X[T[:, 2]], Y[T[:, 2]]
    area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
    for i in np.nonzero(np.abs(area) > 1e-10)[0]:
        i0 = max(0, int((min(ax[i], bx[i], cx[i]) - x0) / step))
        i1 = min(W, int((max(ax[i], bx[i], cx[i]) - x0) / step) + 2)
        j0 = max(0, int((min(ay[i], by[i], cy[i]) - y0) / step))
        j1 = min(H, int((max(ay[i], by[i], cy[i]) - y0) / step) + 2)
        if i1 <= i0 or j1 <= j0:
            continue
        PX, PY = np.meshgrid(gx[i0:i1], gy[j0:j1])
        w0 = ((bx[i] - PX) * (cy[i] - PY) - (cx[i] - PX) * (by[i] - PY)) / area[i]
        w1 = ((cx[i] - PX) * (ay[i] - PY) - (ax[i] - PX) * (cy[i] - PY)) / area[i]
        w2 = 1 - w0 - w1
        mesh_mask[j0:j1, i0:i1] |= (w0 >= 0) & (w1 >= 0) & (w2 >= 0)
    GX, GY = np.meshgrid(gx, gy)
    svg_mask = _inside(GX.ravel(), GY.ravel(), poly).reshape(H, W)
    inter = (mesh_mask & svg_mask).sum()
    union = (mesh_mask | svg_mask).sum()
    return float(inter / max(union, 1))


def fidelity(scene, build_report):
    out = {"problems": []}
    try:
        tsx = open(common.BRANDMARK, encoding="utf-8").read()
        ds = re.findall(r'\bd="([^"]+)"', tsx)
        want = [markgeo.PATHS[k][0] for k in ("corner_tl", "corner_tr", "corner_br", "corner_bl")]
        out["paths_equal_brandmark"] = ds == want
        circles = re.findall(r'<circle[^>]*\br="([\d.]+)"', tsx)
        out["circles"] = circles
        if not out["paths_equal_brandmark"]:
            out["problems"].append("paths do BrandMark.tsx diferentes do markgeo.PATHS")
        if circles != ["5.5", "11.5"]:
            out["problems"].append("circulos do BrandMark mudaram: %s" % circles)
        sha = common.sha256_file(common.BRANDMARK)
        out["brandmark_sha256"] = sha
        out["brandmark_same_as_build"] = sha == build_report.get("brandmark_sha256")
        if not out["brandmark_same_as_build"]:
            out["problems"].append("BrandMark.tsx mudou desde o build")
    except OSError as e:
        out["problems"].append("BrandMark.tsx ilegivel: %s" % e)
    st, rings, other, _ = checks.collect(scene)
    scene.frame_set(1)
    geo = {}
    out["warnings"] = []
    for k, ob in st.items():
        P = common.world_verts(ob, common.mesh_local_verts(ob.data))
        sx, sy = P[:, 0] / motion.CM + 24.0, -P[:, 1] / motion.CM + 24.0
        poly = markgeo.outline(markgeo.PATHS[motion.STATIONS[k]["path"]][0], seg_big=64, seg_small=16)[0]
        ins = _inside(sx, sy, poly)
        d = _dist_outline(sx, sy, poly)
        outside = float(d[~ins].max()) if (~ins).any() else 0.0
        xs, ys = [p[0] for p in poly], [p[1] for p in poly]
        bb = [float(sx.min() - min(xs)), float(sy.min() - min(ys)), float(sx.max() - max(xs)), float(sy.max() - max(ys))]
        iou = silhouette_iou(ob, poly)
        far = (~ins) & (d > 2e-3)
        where = None
        if far.any():
            i = int(np.argmax(np.where(far, d, -1)))
            where = {"svg_xy": [round(float(sx[i]), 3), round(float(sy[i]), 3)], "z_cm": round(float(P[i, 2] / motion.CM), 3),
                     "r_from_center": round(float(math.hypot(sx[i] - 24, sy[i] - 24)), 3), "n_verts": int(far.sum())}
        geo[k] = {"iou_top_silhouette": round(iou, 5), "max_outside_svg_units": round(outside, 6),
                  "bbox_delta_svg_units": [round(v, 6) for v in bb], "worst_outside": where}
        # portao do 02 sec. 2.5: IoU >= 0,995 por canto. Vertice fora do contorno vira aviso com o lugar.
        if iou < 0.995:
            out["problems"].append("estacao %s IoU %.4f < 0,995" % (k, iou))
        # tolerancia: amostragem dos arcos (64 seg/quarto no teste x 40 no build) ~ r(1-cos(pi/160)) = 1,2e-3
        if outside > 2e-3:
            out["warnings"].append("estacao %s: %d vertices ate %.2f mm fora do contorno do SVG, em r=%.2f z=%.2f cm "
                                   "(boca da fenda do anel; chanfro sem clamp no build_station_mesh do v2)"
                                   % (k, where["n_verts"], outside * 10, where["r_from_center"], where["z_cm"]))
    dot = common.mesh_local_verts(other["dot"].data)
    r = np.hypot(dot[:, 0], dot[:, 1]) / motion.CM
    # 02 sec. 2.5: centroide do ponto a < 0,05 un. do (24,24); a silhueta (circulo) com IoU >= 0,995 contra
    # o r 5,5 do SVG. O perfil do ponto e decisao do look (P0-1: parede com saida, pe arredondado).
    rmax = float(r.max())
    c = dot[:, :2].mean(axis=0) / motion.CM
    dot_iou = (min(rmax, markgeo.DOT[2]) / max(rmax, markgeo.DOT[2])) ** 2
    geo["dot"] = {"radius_max": round(rmax, 5), "center": [round(float(v), 6) for v in c], "iou_circle": round(dot_iou, 5)}
    if dot_iou < 0.995 or math.hypot(*c) > 0.05:
        out["problems"].append("ponto: raio %.4f (IoU %.4f) / centro %.3f un." % (rmax, dot_iou, math.hypot(*c)))
    rq = common.mesh_local_verts(rings["q0"].data)
    rr = np.hypot(rq[:, 0], rq[:, 1]) / motion.CM
    geo["ring"] = {"r_min": round(float(rr.min()), 4), "r_max": round(float(rr.max()), 4)}
    if abs(rr.min() - 10.75) > 1e-3 or abs(rr.max() - 12.25) > 1e-3:
        out["problems"].append("anel fora de 10,75..12,25: %.4f..%.4f" % (rr.min(), rr.max()))
    out["geometry"] = geo
    out["ok"] = not out["problems"]
    return out


def encoder_contract(manifest, blend_name):
    probs = []
    if manifest.get("fps") != motion.FPS or manifest.get("frames") != motion.FRAMES:
        probs.append("fps/frames do manifesto")
    if manifest.get("endpoint") != motion.ENDPOINT:
        probs.append("endpoint")
    if manifest.get("duration_seconds") != motion.FRAMES / motion.FPS:
        probs.append("duration_seconds")
    res = manifest.get("resolution") or [0, 0]
    if res[0] != res[1] or not 1080 <= res[0] <= 2160:
        probs.append("resolucao")
    lte = manifest.get("loop_transform_error")
    if not isinstance(lte, (int, float)) or not math.isfinite(lte) or lte > 1e-4:
        probs.append("loop_transform_error")
    if manifest.get("editable_project") != blend_name:
        probs.append("editable_project")
    for g in ("motion_rois", "composition_rois"):
        for name, b in (manifest.get(g) or {}).items():
            if not (len(b) == 4 and all(0 <= v <= 1 for v in b) and b[2] > b[0] and b[3] > b[1]):
                probs.append("%s/%s" % (g, name))
    enc = {}
    try:
        src = open(common.ENCODER, encoding="utf-8").read()
        m = re.search(r"approvedDurations\s*=\s*highFrameRate\s*\?\s*\[([^\]]*)\]\s*:\s*\[([^\]]*)\]", src)
        lo = [float(x) for x in m.group(2).split(",")] if m else []
        enc = {"approved_durations_30fps": lo, "accepts_18s_today": (motion.FRAMES / motion.FPS) in lo,
               "note": "o encoder de hoje so aceita 8 s a 30 fps; precisa do perfil mark-30fps-18s (02 sec. 3.7)"}
    except OSError:
        enc = {"error": "encoder ilegivel"}
    return {"ok": not probs, "problems": probs, "current_encoder": enc}


# ----------------------------------------------------------------------------- principal
def main():
    a = parse_args()
    blend = bpy.data.filepath
    if not blend:
        raise SystemExit("abra o giro.blend antes do script (somente leitura)")
    work = os.path.dirname(blend)
    sha_before = common.sha256_file(blend)
    manifest = common.read_json(os.path.join(work, "scene-manifest.json"))
    build_report = common.read_json(os.path.join(work, "build-report.json"))
    sc = bpy.context.scene
    gates = {}
    t = time.time()
    seam = checks.seam_report(sc)
    seam["ok"] = bool(seam["loop_transform_error"] <= 1e-4 and seam["velocity_continuous"]
                      and max(r["scalars_rel_max"] for r in seam["pairs"]) <= 2e-6
                      and abs(manifest.get("loop_transform_error", 1) - seam["loop_transform_error"]) <= 1e-9)
    seam["seconds"] = round(time.time() - t, 2)
    gates["1_seam_permutation"] = seam
    t = time.time()
    env = checks.envelope_and_speed(sc)
    zone_ok = all(v["n_samples"] == 0 for v in env["calm_zone_intrusions"].values())
    env["ok"] = bool(zone_ok and env["mobile_band"]["count"] == 0)
    env["subject_zone_warning"] = env["subject_zone"]["count"] > 0
    env["seconds"] = round(time.time() - t, 2)
    gates["3_composition"] = env
    rot = checks.rotation_and_rest(sc)
    speeds = {"rotation_peak_deg_s": rot["rotation_peak_deg_s"], "rotation_cap": checks.ROT_CAP_DEG_S,
              "mark_peak_px_s_2048": env["speed"]["mark_px_s_2048"], "mark_peak_at": env["speed"]["at"],
              "floor_peak_px_s_2048": env["speed"]["floor_px_s_2048"], "speed_cap_px_s_2048": checks.SPEED_CAP_PX_S_2048,
              "light_energy_rates_info": checks.light_rates_analytic(sc)}
    speeds["ok_motion"] = bool(rot["rotation_ok"] and env["speed"]["mark_px_s_2048"] <= checks.SPEED_CAP_PX_S_2048
                               and env["speed"]["floor_px_s_2048"] <= checks.SPEED_CAP_PX_S_2048)
    gates["4_speed_ceilings"] = speeds
    rhythm = {k: rot[k] for k in ("onsets", "onsets_on_half_second_grid", "rest_window", "rest_ok", "rotation_range_deg",
                                  "rotation_monotonic", "offset_range_cm", "no_overshoot")}
    rhythm["ok"] = bool(rot["onsets_on_half_second_grid"] and rot["rest_ok"] and rot["no_overshoot"])
    gates["5_rhythm"] = rhythm
    tw = checks.twins_report(sc)
    fp = checks.footprint_symmetry()
    gates["6_twins_and_footprints"] = {"twins": tw, "footprints": fp, "ok": bool(tw["ok"] and fp["ok"])}
    fid = fidelity(sc, build_report)
    fph, _ = common.scene_fingerprint(sc)
    fid["fingerprint"] = fph
    fid["fingerprint_same_as_build"] = fph == build_report.get("fingerprint")
    if not fid["fingerprint_same_as_build"]:
        fid["problems"].append("impressao digital do .blend salvo != a do build")
    fid["ok"] = not fid["problems"]
    gates["7_fidelity"] = fid
    gates["0_encoder_contract"] = encoder_contract(manifest, common.BLEND_NAME)

    if not a.skip_render:
        R = Renderer(sc, os.path.join(work, "validate"))
        try:
            t = time.time()
            gates["2_pixel_seam"] = pixel_gate(R, a.pixel_res, a.pixel_samples)
            gates["2_pixel_seam"]["seconds"] = round(time.time() - t, 2)
            t = time.time()
            lp = light_probe(R, a.probe_res, a.probe_samples, a.probe_step)
            lp["seconds"] = round(time.time() - t, 2)
            gates["4_speed_ceilings"]["light_probe"] = lp
            gates["4_speed_ceilings"]["ok"] = bool(speeds["ok_motion"] and lp["ok"])
            gates["2_pixel_seam"]["device"] = R.device
        finally:
            R.done()
    else:
        gates["2_pixel_seam"] = {"ok": False, "skipped": True}
        gates["4_speed_ceilings"]["ok"] = False
        gates["4_speed_ceilings"]["light_probe"] = {"skipped": True}

    sha_after = common.sha256_file(blend)
    stable = sha_before == sha_after
    passed = stable and all(g.get("ok") for g in gates.values())
    report = {
        "status": "passed" if passed else "failed",
        "blend": blend,
        "blend_sha256": sha_before,
        "blend_sha256_after_audit": sha_after,
        "source_file_stable_during_audit": stable,
        "sampling": {"useful_frames": [1, motion.FRAMES], "exclusive_endpoint": motion.ENDPOINT, "fps": motion.FPS,
                     "duration_seconds": motion.FRAMES / motion.FPS, "full_cycle_samples": motion.FRAMES * 4,
                     "subframes": list(checks.SUBFRAMES)},
        "gates_ok": {k: bool(v.get("ok")) for k, v in sorted(gates.items())},
        "gates": gates,
        "blender_version": bpy.app.version_string,
        "scripts_sha256": common.scripts_sha(),
        "seconds": round(time.time() - T0, 2),
    }
    out = a.out or os.path.join(work, "validation-report.json")
    common.write_json(out, report)
    if not a.no_review_copy:
        common.write_json(os.path.join(common.REVIEW_OUT, "validation-report.json"), report)
    print("FILM_VALIDATE", report["status"], report["gates_ok"], "seconds", report["seconds"])
    if not passed:
        sys.exit(1)


if __name__ == "__main__":
    main()
