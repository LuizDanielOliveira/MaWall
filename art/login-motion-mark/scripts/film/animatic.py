"""Animatic rapido do filme A + contact sheet (aprovar o ritmo antes do material, 01 sec. 3.10).

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --disable-autoexec ^
      art/login-motion-mark/render/film/giro.blend --python-exit-code 1 ^
      --python art/login-motion-mark/scripts/film/animatic.py -- [--engine cycles|eevee|workbench] [--size 512]

Nunca salva o .blend (motor, resolucao e amostras mudam so na memoria).
Saidas:
  render/film/animatic/<motor>/frame_####.png + animatic-report.json (tempos, SHA do .blend)
  animatic/giro-animatic.mp4 (cycles, padrao) ou giro-animatic-<motor>.mp4 - H.264, 30 fps
  animatic/giro-animatic[-<motor>]-contact.png  - 18 quadros, 1 por segundo (6x3)
  animatic/giro-animatic[-<motor>]-seam.png     - quadros 531..540 | 1..10 (a emenda)
  animatic/giro-animatic[-<motor>]-seam.mp4     - 481..540 + 1..60 (4 s atravessando a emenda)
Trava da GPU por lote curto (--batch-seconds), como manda o 04.
"""
import argparse
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

import bpy  # noqa: E402
import numpy as np  # noqa: E402

import motion  # noqa: E402

# Padrao = Cycles 512 / 16 amostras: medido 0,19 s/quadro (mais rapido que o EEVEE, 0,26 s) e fiel a luz do
# filme (o EEVEE ignora light linking e o no de queda da lanterna: a pedra vira um disco laranja).
DEFAULT_ENGINE = "cycles"
BEATS = {1: "repouso", 76: "abre", 151: "gira", 181: "SF2", 293: "90", 391: "encaixa", 436: "180", 481: "12h",
         511: "respira", 540: "fim"}


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--engine", default=DEFAULT_ENGINE, choices=["eevee", "workbench", "cycles"])
    p.add_argument("--size", type=int, default=512)
    p.add_argument("--samples", type=int, default=16)
    p.add_argument("--frames", default="1-540")
    p.add_argument("--with-541", action="store_true", help="renderiza tambem o 541 e compara com o 1")
    p.add_argument("--out-dir", default=None)
    p.add_argument("--mp4", default=None)
    p.add_argument("--crf", type=int, default=20)
    p.add_argument("--batch-seconds", type=float, default=45.0)
    p.add_argument("--resume", action="store_true", help="pula quadros ja feitos com o mesmo .blend e ajustes")
    p.add_argument("--no-encode", action="store_true")
    p.add_argument("--motion-blur", choices=["on", "off"], default=None, help="padrao: on no cycles, off no eevee/workbench")
    return p.parse_args(common.script_args())


# ----------------------------------------------------------------------------- motores (so na memoria)
WB_COLORS = {"MARK_glazed": "#C33C18", "MARK_raw": "#933116", "RING": "#432012", "TABLE": "#E4502A", "STATIC": "#1F1A14"}


def _hex(h):
    h = h.lstrip("#")
    return [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]


def setup_engine(sc, a):
    r = sc.render
    r.resolution_x = r.resolution_y = a.size
    r.resolution_percentage = 100
    mb = a.motion_blur or ("on" if a.engine == "cycles" else "off")
    r.use_motion_blur = mb == "on"
    info = {"engine": a.engine, "size": a.size, "motion_blur": mb}
    if a.engine == "eevee":
        r.engine = "BLENDER_EEVEE"
        ee = sc.eevee
        ee.taa_render_samples = a.samples
        ee.use_raytracing = True
        info["samples"] = a.samples
    elif a.engine == "workbench":
        r.engine = "BLENDER_WORKBENCH"
        sh = sc.display.shading
        sh.light = "STUDIO"
        sh.color_type = "OBJECT"
        sh.show_shadows = True
        sh.show_cavity = False
        sc.display.render_aa = "8"
        for ob in sc.objects:
            role = ob.get("role")
            if role == "MARK":
                key = "MARK_glazed" if motion.STATIONS[ob["key"]]["glazed"] else "MARK_raw"
            else:
                key = role
            if key in WB_COLORS:
                ob.color = _hex(WB_COLORS[key]) + [1.0]
    else:
        r.engine = "CYCLES"
        info["device"] = common.configure_gpu(sc, True)
        sc.cycles.samples = a.samples
        sc.cycles.use_adaptive_sampling = False
        info["samples"] = a.samples
    ims = r.image_settings
    ims.file_format = "PNG"
    ims.color_mode = "RGB"
    ims.color_depth = "8"
    return info


# ----------------------------------------------------------------------------- imagens (numpy + bpy, sem PIL)
def load_rgb(path):
    img = bpy.data.images.load(path, check_existing=False)
    img.colorspace_settings.name = "Non-Color"
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return a.reshape(h, w, 4)[::-1, :, :3].astype(np.float64)


def save_rgb(path, rgb):
    h, w, _ = rgb.shape
    img = bpy.data.images.new("sheet", w, h, alpha=False, float_buffer=False)
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[..., :3] = np.clip(rgb[::-1], 0, 1)
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def shrink(rgb, f):
    h, w, _ = rgb.shape
    lin = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    lin = lin[:h // f * f, :w // f * f].reshape(h // f, f, w // f, f, 3).mean(axis=(1, 3))
    return np.where(lin <= 0.0031308, lin * 12.92, 1.055 * np.power(lin, 1 / 2.4) - 0.055)


FONT = {  # 3x5
    "0": "111101101101111", "1": "010110010010111", "2": "111001111100111", "3": "111001111001111",
    "4": "101101111001001", "5": "111100111001111", "6": "111100111101111", "7": "111001010010010",
    "8": "111101111101111", "9": "111101111001111", "f": "011100110100100", "s": "011100010001110",
    ".": "000000000000010", " ": "000000000000000", "|": "010010010010010", "-": "000000111000000",
    "a": "000011101101011", "b": "100100111101111", "e": "000111111100111", "g": "000111101011111",
    "h": "100100111101101", "i": "010000010010010", "m": "000111111101101", "n": "000110101101101",
    "o": "000111101101111", "p": "000111101111100", "r": "000111100100100", "u": "000101101101111",
    "v": "000101101101010", "x": "000101010101101", "c": "000111100100111", "d": "001001111101111",
    "t": "010111010010011", "l": "110010010010111", "F": "111100110100100", "S": "011100010001110",
    "y": "000101101011110", "w": "000101101111111", "z": "000111011110111", "j": "001000001001110",
    "+": "000010111010000", "=": "000111000111000", "k": "100101110101101", "q": "000111101111001",
}


def draw_text(img, x, y, text, scale=2, color=(1.0, 0.92, 0.85)):
    cx = x
    for ch in text:
        g = FONT.get(ch, FONT[" "])
        if not g:
            continue
        for i, bit in enumerate(g):
            if bit == "1":
                r, c = divmod(i, 3)
                y0, x0 = y + r * scale, cx + c * scale
                img[y0:y0 + scale, x0:x0 + scale] = color
        cx += 4 * scale


def label_for(f):
    t = (f - 1) / motion.FPS
    beat = BEATS.get(f, "")
    return "f%03d %.2fs %s" % (f, t, beat)


def sheet(paths_frames, cols, tile, out, title=None):
    rows = (len(paths_frames) + cols - 1) // cols
    pad, lab = 6, 16
    H = rows * (tile + lab + pad) + pad + (18 if title else 0)
    W = cols * (tile + pad) + pad
    canvas = np.zeros((H, W, 3)) + np.array([0x0E, 0x0C, 0x09]) / 255.0
    y_off = 18 if title else 0
    if title:
        draw_text(canvas, pad, 4, title, 2)
    for i, (p, f) in enumerate(paths_frames):
        r, c = divmod(i, cols)
        rgb = load_rgb(p)
        k = max(1, rgb.shape[0] // tile)
        im = shrink(rgb, k) if k > 1 else rgb
        im = im[:tile, :tile]
        y0 = y_off + pad + r * (tile + lab + pad)
        x0 = pad + c * (tile + pad)
        canvas[y0:y0 + im.shape[0], x0:x0 + im.shape[1]] = im
        draw_text(canvas, x0, y0 + tile + 3, label_for(f), 2)
    save_rgb(out, canvas)
    return out


L_FFE6D6 = 0.2126 * 1.0 + 0.7152 * 0.7913 + 0.0722 * 0.6724   # luminancia linear de #FFE6D6 (01 sec. 3.4)


def brightness_curve(out_dir, frames):
    """Por quadro: luminancia media, % do quadro com L > 0,6 e acima de #FFE6D6, e a mesma conta so na
    caixa da marca. Mostra 'flash' de reflexo (01 sec. 3.9: nada de brilho varrendo a marca)."""
    rows = []
    for f in frames:
        rgb = load_rgb(os.path.join(out_dir, "frame_%04d.png" % f))
        lin = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
        L = lin @ np.array([0.2126, 0.7152, 0.0722])
        h, w = L.shape
        box = L[int(0.28 * h):int(0.80 * h), int(0.29 * w):int(0.87 * w)]
        rows.append([f, float(L.mean()), float((L > 0.6).mean()), float((L > L_FFE6D6).mean()), float(box.mean())])
    a = np.array(rows)
    i06, iw, ib = int(np.argmax(a[:, 2])), int(np.argmax(a[:, 3])), int(np.argmax(a[:, 4]))
    rest = a[0]
    dm = np.abs(np.diff(a[:, 4])) / np.maximum(a[:-1, 4], 1e-6) * motion.FPS
    return {
        "rest_frame1": {"mean_L": round(rest[1], 5), "pct_L_over_0.6": round(rest[2] * 100, 4), "pct_over_FFE6D6": round(rest[3] * 100, 4)},
        "max_pct_L_over_0.6": {"frame": int(a[i06, 0]), "pct": round(a[i06, 2] * 100, 4)},
        "max_pct_over_FFE6D6": {"frame": int(a[iw, 0]), "pct": round(a[iw, 3] * 100, 4), "cap_pct": 0.1},
        "frames_over_cap_FFE6D6": int((a[:, 3] > 0.001).sum()),
        "max_markbox_mean_L": {"frame": int(a[ib, 0]), "value": round(a[ib, 4], 5), "x_rest": round(a[ib, 4] / max(rest[4], 1e-6), 3)},
        "max_markbox_rel_change_per_s": round(float(dm.max()), 4),
        "every_15": [[int(r[0]), round(r[1], 5), round(r[2] * 100, 3), round(r[3] * 100, 4), round(r[4], 5)] for r in a[::15]],
        "columns": ["frame", "mean_L", "pct_L>0.6", "pct>#FFE6D6", "markbox_mean_L"],
    }


def ffmpeg_encode(frames_dir, frame_list, out_mp4, crf, fps=30):
    """Lista explicita de quadros (concat), H.264 yuv420p 30 fps, faststart."""
    lst = out_mp4 + ".txt"
    with open(lst, "w", encoding="utf-8") as fh:
        for f in frame_list:
            fh.write("file '%s'\nduration %.6f\n" % (os.path.join(frames_dir, "frame_%04d.png" % f).replace("\\", "/"), 1.0 / fps))
        fh.write("file '%s'\n" % os.path.join(frames_dir, "frame_%04d.png" % frame_list[-1]).replace("\\", "/"))
    cmd = [common.FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst,
           "-frames:v", str(len(frame_list)), "-vf", "fps=%d,format=yuv420p" % fps, "-r", str(fps), "-c:v", "libx264",
           "-preset", "slow", "-crf", str(crf), "-profile:v", "main", "-pix_fmt", "yuv420p", "-g", str(fps * 2),
           "-movflags", "+faststart", "-an", out_mp4]
    subprocess.run(cmd, check=True)
    os.remove(lst)
    return os.path.getsize(out_mp4)


def main():
    a = parse_args()
    blend = bpy.data.filepath
    if not blend:
        raise SystemExit("abra o giro.blend (somente leitura)")
    sha = common.sha256_file(blend)
    sc = bpy.context.scene
    info = setup_engine(sc, a)
    out_dir = os.path.abspath(a.out_dir or os.path.join(os.path.dirname(blend), "animatic", a.engine))
    os.makedirs(out_dir, exist_ok=True)
    frames = common.parse_frames(a.frames, 1, motion.ENDPOINT)
    if a.with_541 and motion.ENDPOINT not in frames:
        frames.append(motion.ENDPOINT)
    run_key = {"blend_sha256": sha, **{k: v for k, v in info.items() if k != "device"}}
    run_json = os.path.join(out_dir, "animatic-run.json")
    prev = common.read_json(run_json) if os.path.isfile(run_json) else None
    resume_ok = a.resume and prev == run_key
    common.write_json(run_json, run_key)
    lock = common.GpuLock(batch_seconds=a.batch_seconds)
    times = {}
    t_all = time.time()
    try:
        for f in frames:
            path = os.path.join(out_dir, "frame_%04d.png" % f)
            if resume_ok and os.path.isfile(path) and os.path.getsize(path) > 1000:
                continue
            sc.frame_set(f)
            sc.render.filepath = path
            if not lock.held:
                lock.acquire()
            t = time.time()
            bpy.ops.render.render(write_still=True)
            times[f] = round(time.time() - t, 3)
            lock.maybe_yield()
            if len(times) % 60 == 0:
                print("[animatic] %d/%d quadros, ultimo %.2f s" % (len(times), len(frames), times[f]), flush=True)
    finally:
        lock.release()
    wall = time.time() - t_all
    tag = "" if a.engine == DEFAULT_ENGINE else "-" + a.engine
    os.makedirs(common.ANIMATIC_OUT, exist_ok=True)
    mp4 = a.mp4 or os.path.join(common.ANIMATIC_OUT, "giro-animatic%s.mp4" % tag)
    report = {"blend": blend, "blend_sha256": sha, **info, "frames": [frames[0], frames[-1]], "count": len(frames),
              "rendered_now": len(times), "wall_seconds": round(wall, 1), "lock_wait_seconds": round(lock.waited, 1)}
    if times:
        tv = np.array(list(times.values()))
        report["seconds_per_frame"] = {"median": round(float(np.median(tv)), 3), "first": tv[0], "max": round(float(tv.max()), 3),
                                       "mean_after_first": round(float(tv[1:].mean()), 3) if tv.size > 1 else None}
    full = [f for f in range(1, motion.ENDPOINT)]
    have = all(os.path.isfile(os.path.join(out_dir, "frame_%04d.png" % f)) for f in full)
    if have and not a.no_encode:
        report["mp4"] = mp4
        report["mp4_bytes"] = ffmpeg_encode(out_dir, full, mp4, a.crf)
        seam_list = list(range(481, motion.ENDPOINT)) + list(range(1, 61))
        sm = mp4.replace(".mp4", "-seam.mp4")
        report["seam_mp4"] = sm
        report["seam_mp4_bytes"] = ffmpeg_encode(out_dir, seam_list, sm, a.crf)
        cs = mp4.replace(".mp4", "-contact.png")
        sheet([(os.path.join(out_dir, "frame_%04d.png" % f), f) for f in range(1, motion.ENDPOINT, 30)], 6, 256, cs,
              "giro %s %dpx - 1 quadro por segundo" % (a.engine, a.size))
        report["contact_sheet"] = cs
        ss = mp4.replace(".mp4", "-seam.png")
        sheet([(os.path.join(out_dir, "frame_%04d.png" % f), f) for f in list(range(531, motion.ENDPOINT)) + list(range(1, 11))],
              10, 160, ss, "emenda 531-540 | 1-10")
        report["seam_sheet"] = ss
    if have:
        report["brightness"] = brightness_curve(out_dir, full)
    p541 = os.path.join(out_dir, "frame_%04d.png" % motion.ENDPOINT)
    if os.path.isfile(p541) and os.path.isfile(os.path.join(out_dir, "frame_0001.png")):
        d = np.abs(np.round(load_rgb(p541) * 255) - np.round(load_rgb(os.path.join(out_dir, "frame_0001.png")) * 255))
        report["seam_541_vs_1"] = {"max": int(d.max()), "frac_pixels_differ": round(float((d > 0).any(axis=2).mean()), 5)}
    common.write_json(os.path.join(out_dir, "animatic-report.json"), report)
    common.write_json(os.path.join(common.REVIEW_OUT, "animatic-%s-report.json" % a.engine), report)
    print("FILM_ANIMATIC", json.dumps(report, default=float))


if __name__ == "__main__":
    main()
