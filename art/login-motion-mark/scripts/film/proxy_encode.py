"""Proxy de encode (06 P2-11): 3 s de quadros finais com o perfil do encode-login-motion.mjs, extrapolado p/ 18 s.

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\5.2\\python\\bin\\python.exe" ^
      art/login-motion-mark/scripts/film/proxy_encode.py --range 241-330

Mesmos filtros e flags do encoder (lanczos, BT.709 faixa limitada, setparams, setsar=1, preset slow,
High->Main, nivel 4.0 / 3.1, GOP de 2 s, keyint_min 1 s, yuv420p, faststart, sem audio) e o mesmo
metodo de SSIM (referencia filtrada x video decodificado). O recorte mobile e o do encoder (2/3 do meio).
Variantes: desktop 1440 CRF 20 e 22 (perfil proposto no 02 sec. 3.7), desktop 1080 CRF 20 (perfil de
hoje a <= 30 fps) e mobile 720x480 CRF 22 e 23. Metas do 06: <= 3,2 MB desktop e <= 0,8 MB mobile em 18 s.
A janela padrao 241-330 (8,0-11,0 s) e o pico do giro: a extrapolacao x6 e um teto, nao uma media.
Tambem mede cintilacao (|dY| medio entre quadros vizinhos num recorte parado da zona calma) e grava um
quadro decodificado com ganho x7 nas sombras para procurar faixas (06 P1-6).
"""
import argparse
import json
import os
import struct
import subprocess
import sys
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

import numpy as np  # noqa: E402

TARGET_DESKTOP = 3_200_000
TARGET_MOBILE = 800_000
COLOR = "setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709"


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--frames-dir", default=os.path.join(common.WORK, "frames"))
    p.add_argument("--range", default="241-330")
    p.add_argument("--out-dir", default=os.path.join(common.WORK, "proxy"))
    p.add_argument("--x264-params", default=None, help="extra, ex.: aq-mode=3:deadzone-inter=6:deadzone-intra=6")
    p.add_argument("--tag", default="")
    p.add_argument("--variants", default="d1440c20,d1440c22,d1080c20,m720c22,m720c23")
    p.add_argument("--calibrate-with", default=os.path.join(common.WORK, "animatic", "cycles"),
                   help="quadros 1..540 do animatic: mede bytes(18 s inteiros) / bytes(janela x 6) e corrige a extrapolacao")
    return p.parse_args(common.script_args())


def run(args, capture=True):
    r = subprocess.run([common.FFMPEG] + args, stdout=subprocess.PIPE if capture else None,
                       stderr=subprocess.PIPE, check=False)
    if r.returncode != 0:
        raise RuntimeError("ffmpeg %d: %s" % (r.returncode, r.stderr.decode(errors="ignore")[-2000:]))
    return r


def probe_size(png):
    with open(png, "rb") as fh:
        head = fh.read(32)
    w, h = struct.unpack(">II", head[16:24])
    return w, h


def variant_spec(code, src):
    kind, size, crf = code[0], int(code[1:code.index("c")]), int(code[code.index("c") + 1:])
    if kind == "d":
        vf = "scale=%d:%d:flags=lanczos:out_color_matrix=bt709:out_range=tv,setsar=1,%s" % (size, size, COLOR)
        return {"name": code, "kind": "desktop", "w": size, "h": size, "crf": crf, "level": "4.0", "vf": vf,
                "target": TARGET_DESKTOP}
    crop_h = round(src * 2 / 3 / 2) * 2
    crop_y = round((src - crop_h) / 2)
    vf = "crop=%d:%d:0:%d,scale=720:480:flags=lanczos:out_color_matrix=bt709:out_range=tv,setsar=1,%s" % (src, crop_h, crop_y, COLOR)
    return {"name": code, "kind": "mobile", "w": 720, "h": 480, "crf": crf, "level": "3.1", "vf": vf,
            "target": TARGET_MOBILE, "crop": [crop_y, crop_h]}


def encode(frames_dir, first, n, spec, out, x264_params):
    args = ["-hide_banner", "-loglevel", "error", "-y", "-framerate", "30", "-start_number", str(first),
            "-i", os.path.join(frames_dir, "frame_%04d.png"), "-frames:v", str(n), "-vf", spec["vf"],
            "-c:v", "libx264", "-preset", "slow", "-crf", str(spec["crf"]), "-profile:v", "main",
            "-level:v", spec["level"], "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709",
            "-color_trc", "bt709", "-color_range", "tv", "-g", "60", "-keyint_min", "30"]
    if x264_params:
        args += ["-x264-params", x264_params]
    args += ["-movflags", "+faststart", "-an", out]
    run(args)
    return os.path.getsize(out)


def packet_sizes(mp4):
    """Tamanho de cada pacote (ordem de decodificacao) e se e quadro-chave, pelo framecrc do ffmpeg (sem ffprobe):
    a linha do quadro-chave nao traz 'F=0x0'."""
    out = run(["-hide_banner", "-loglevel", "error", "-i", mp4, "-c", "copy", "-f", "framecrc", "-"]).stdout.decode()
    rows = []
    for line in out.splitlines():
        if not line or line.startswith("#"):
            continue
        parts = [x.strip() for x in line.split(",")]
        rows.append((int(parts[4]), not any(x.startswith("F=") for x in parts[6:])))
    return rows


def gop_aware(rows, total_frames=540, gop=60):
    """Extrapolacao que respeita o GOP: a janela curta tem quadros-chave demais (2 em 70 contra 9 em 540); com o
    grao da pedra o quadro-chave pesa 40-100x um P/B, entao o x(540/n) superestima. Estimativa = n_I(540) x media
    dos I da janela + o resto x media dos P/B da janela (os I do filme caem em 1, 61, ..., 481)."""
    I = [b for b, k in rows if k]
    P = [b for b, k in rows if not k]
    n_i = -(-total_frames // gop)
    est = n_i * (sum(I) / len(I)) + (total_frames - n_i) * (sum(P) / max(len(P), 1))
    return {"iframes_in_window": len(I), "iframe_bytes": I, "pb_mean_bytes": int(round(sum(P) / max(len(P), 1))),
            "pb_max_bytes": max(P) if P else 0, "iframes_18s": n_i, "bytes_18s_gop_aware": int(round(est)),
            "iframe_share_window": round(sum(I) / max(sum(I) + sum(P), 1), 3)}


def ssim(frames_dir, first, n, spec, mp4):
    r = run(["-hide_banner", "-loglevel", "info", "-framerate", "30", "-start_number", str(first), "-i",
             os.path.join(frames_dir, "frame_%04d.png"), "-i", mp4, "-filter_complex",
             "[0:v]%s,format=yuv420p[reference];[reference][1:v]ssim=shortest=1" % spec["vf"],
             "-frames:v", str(n), "-an", "-f", "null", "-"])
    txt = r.stderr.decode(errors="ignore")
    import re
    m = re.search(r"All:([\d.]+)", txt)
    return float(m.group(1)) if m else None


def decode_gray(mp4_or_pattern, w, h, first=None, n=None, vf=None):
    """Luma (Y 8 bit) de cada quadro, via ffmpeg rawvideo gray (sem PIL)."""
    if first is None:
        args = ["-hide_banner", "-loglevel", "error", "-i", mp4_or_pattern]
    else:
        args = ["-hide_banner", "-loglevel", "error", "-framerate", "30", "-start_number", str(first), "-i", mp4_or_pattern,
                "-frames:v", str(n)]
    chain = (vf + "," if vf else "") + "format=gray"
    args += ["-vf", chain, "-f", "rawvideo", "-pix_fmt", "gray", "-"]
    raw = run(args).stdout
    return np.frombuffer(raw, dtype=np.uint8).reshape(-1, h, w).astype(np.float64)


def decode_rgb_frame(mp4, w, h, index):
    raw = run(["-hide_banner", "-loglevel", "error", "-i", mp4, "-vf", "select=eq(n\\,%d)" % index, "-vframes", "1",
               "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).stdout
    return np.frombuffer(raw, dtype=np.uint8).reshape(h, w, 3)


def write_png(path, rgb8):
    h, w, _ = rgb8.shape
    raw = b"".join(b"\x00" + rgb8[y].tobytes() for y in range(h))

    def chunk(t, d):
        c = struct.pack(">I", len(d)) + t + d
        return c + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")
    with open(path, "wb") as fh:
        fh.write(png)


def flicker(Y, box):
    """|dY| medio entre quadros vizinhos num recorte (x0,y0,x1,y1 normalizados)."""
    n, h, w = Y.shape
    x0, y0, x1, y1 = box
    c = Y[:, int(y0 * h):int(y1 * h), int(x0 * w):int(x1 * w)]
    return float(np.abs(np.diff(c, axis=0)).mean()), float(c.mean())


def calibrate(anim_dir, first, n, crfs, out_dir):
    """Razao bytes(540 quadros) / (bytes(janela) x 540/n) no animatic (mesma coreografia, mesma camera):
    corrige o teto da janela de pico para uma estimativa do filme inteiro."""
    if not all(os.path.isfile(os.path.join(anim_dir, "frame_%04d.png" % f)) for f in range(1, 541)):
        return None
    w, _ = probe_size(os.path.join(anim_dir, "frame_0001.png"))
    vf = "scale=%d:%d:flags=lanczos:out_color_matrix=bt709:out_range=tv,setsar=1,%s" % (w, w, COLOR)
    out = {"source": anim_dir, "size": w}
    for crf in sorted(set(crfs)):
        spec = {"vf": vf, "crf": crf, "level": "4.0"}
        full = encode(anim_dir, 1, 540, spec, os.path.join(out_dir, "calib-full-c%d.mp4" % crf), None)
        win = encode(anim_dir, first, n, spec, os.path.join(out_dir, "calib-win-c%d.mp4" % crf), None)
        out["crf%d" % crf] = {"full_540": full, "window_x_scale": int(win * 540 / n), "ratio": round(full / (win * 540 / n), 4)}
    return out


def main():
    a = parse_args()
    fr = common.parse_frames(a.range)
    first, n = fr[0], len(fr)
    if fr != list(range(first, first + n)):
        raise SystemExit("a janela precisa ser continua")
    missing = [f for f in fr if not os.path.isfile(os.path.join(a.frames_dir, "frame_%04d.png" % f))]
    if missing:
        raise SystemExit("faltam quadros: %s..." % missing[:5])
    src_w, src_h = probe_size(os.path.join(a.frames_dir, "frame_%04d.png" % first))
    os.makedirs(a.out_dir, exist_ok=True)
    scale = 540.0 / n
    rows = []
    # cintilacao na fonte (PNG), recorte parado na zona calma sup-esq (a pedra escura)
    calm = (0.04, 0.06, 0.30, 0.28)
    Ysrc = decode_gray(os.path.join(a.frames_dir, "frame_%04d.png"), src_w, src_h, first, n)
    src_flicker = flicker(Ysrc, calm)
    del Ysrc
    for code in a.variants.split(","):
        spec = variant_spec(code.strip(), src_w)
        out = os.path.join(a.out_dir, "proxy-%s%s.mp4" % (code, a.tag))
        b = encode(a.frames_dir, first, n, spec, out, a.x264_params)
        s = ssim(a.frames_dir, first, n, spec, out)
        Ydec = decode_gray(out, spec["w"], spec["h"])
        decoded = int(Ydec.shape[0])
        fl = flicker(Ydec, calm) if spec["kind"] == "desktop" else None
        ext = b * scale
        row = {"variant": code, "kind": spec["kind"], "size": [spec["w"], spec["h"]], "crf": spec["crf"], "level": spec["level"],
               "bytes_window": b, "seconds_window": n / 30.0, "bytes_18s_extrapolated": int(round(ext)),
               "mb_18s": round(ext / 1e6, 3), "target_bytes": spec["target"], "within_target": ext <= spec["target"],
               "ssim": s, "ssim_ok": s is not None and s >= 0.97, "decoded_frames": decoded, "decode_ok": decoded == n,
               "kbps": round(b * 8 / (n / 30.0) / 1000, 1)}
        row["gop"] = gop_aware(packet_sizes(out))
        row["mb_18s_gop_aware"] = round(row["gop"]["bytes_18s_gop_aware"] / 1e6, 3)
        row["within_target_gop_aware"] = row["gop"]["bytes_18s_gop_aware"] <= spec["target"]
        if fl:
            row["flicker_calm_crop"] = {"mean_abs_dY": round(fl[0], 4), "mean_Y": round(fl[1], 2)}
        if spec["kind"] == "mobile":
            row["crop_y_h"] = spec["crop"]
        rows.append(row)
        print("%-9s %8d B/%.1fs -> %.3f MB/18s x%.1f, %.3f MB/18s pelo GOP (I %s, P/B %d B) (meta %.1f) SSIM %.4f decod %d/%d" % (
            code, b, n / 30.0, ext / 1e6, scale, row["mb_18s_gop_aware"], row["gop"]["iframe_bytes"], row["gop"]["pb_mean_bytes"],
            spec["target"] / 1e6, s or -1, decoded, n), flush=True)
        if code.startswith("d1440c20"):
            # faixas: fonte (PNG redimensionado pelo mesmo filtro) x decodificado, so o escuro esticado
            # ((nivel - 14) x 7: cada degrau de 8 bit vira 7 niveis), lado a lado
            mid = n // 2
            W, H = spec["w"], spec["h"]

            def yplane(args):
                raw = run(["-hide_banner", "-loglevel", "error"] + args + ["-f", "rawvideo", "-pix_fmt", "yuv420p", "-"]).stdout
                return np.frombuffer(raw[:W * H], dtype=np.uint8).reshape(H, W).astype(np.float64)
            ydec = yplane(["-i", out, "-vf", "select=eq(n\\,%d)" % mid, "-vframes", "1"])
            ysrc = yplane(["-i", os.path.join(a.frames_dir, "frame_%04d.png" % (first + mid)), "-vf", spec["vf"] + ",format=yuv420p"])
            # Y em faixa limitada; #120E0A da Y ~28. Esticar (Y - 24) x 7: cada degrau vira 7 niveis
            st = lambda y: np.repeat(np.clip((y - 24.0) * 7.0, 0, 255).astype(np.uint8)[..., None], 3, axis=2)  # noqa: E731
            sep = np.full((H, 8, 3), 255, np.uint8)
            write_png(os.path.join(a.out_dir, "banding-x7-%s-f%04d%s.png" % (code, first + mid, a.tag)),
                      np.concatenate([st(ysrc), sep, st(ydec)], axis=1))
            dy = np.abs(ysrc - ydec)
            dark = ysrc < 60
            row["banding_luma_dark"] = {"mean_abs_dY": round(float(dy[dark].mean()), 3), "p99_abs_dY": round(float(np.percentile(dy[dark], 99)), 2),
                                        "unique_levels_src_dark": int(np.unique(ysrc[dark]).size),
                                        "unique_levels_dec_dark": int(np.unique(ydec[dark]).size)}
            row["banding_note"] = "luma Y: esquerda fonte (cadeia do encoder), direita decodificado; (Y-24)x7"
    cal = calibrate(a.calibrate_with, first, n, [r["crf"] for r in rows], a.out_dir) if a.calibrate_with else None
    if cal:
        for r in rows:
            key = "crf%d" % r["crf"]
            ratio = cal[key]["ratio"] if key in cal else min(v["ratio"] for k, v in cal.items() if k.startswith("crf"))
            r["bytes_18s_calibrated"] = int(round(r["bytes_18s_extrapolated"] * ratio))
            r["mb_18s_calibrated"] = round(r["bytes_18s_calibrated"] / 1e6, 3)
            r["within_target_calibrated"] = r["bytes_18s_calibrated"] <= r["target_bytes"]
            print("%-9s calibrado (razao %.3f do animatic): %.3f MB/18s" % (r["variant"], ratio, r["mb_18s_calibrated"]))
    best_d = min((r for r in rows if r["kind"] == "desktop" and r["size"][0] == 1440), key=lambda r: r["crf"], default=None)
    best_m = min((r for r in rows if r["kind"] == "mobile"), key=lambda r: r["crf"], default=None)
    report = {"frames_dir": a.frames_dir, "window": [first, first + n - 1], "window_seconds": n / 30.0,
              "source_size": [src_w, src_h], "extrapolation": "bytes x %.1f (540/%d); janela = pico do giro -> teto" % (scale, n),
              "x264_params_extra": a.x264_params, "encoder_flags": "slow, Main, CRF, level 4.0/3.1, -g 60, -keyint_min 30, yuv420p, BT.709 tv, faststart",
              "targets": {"desktop_18s": TARGET_DESKTOP, "mobile_18s": TARGET_MOBILE},
              "source_flicker_calm_crop": {"mean_abs_dY": round(src_flicker[0], 4), "mean_Y": round(src_flicker[1], 2), "box": calm},
              "calibration": cal,
              "variants": rows,
              "summary": {"desktop_1440_crf20": best_d and {"mb_18s_upper": best_d["mb_18s"], "ok_upper": best_d["within_target"],
                                                            "mb_18s_gop_aware": best_d.get("mb_18s_gop_aware"),
                                                            "mb_18s_calibrated": best_d.get("mb_18s_calibrated"),
                                                            "ok_calibrated": best_d.get("within_target_calibrated")},
                          "mobile_crf22": best_m and {"mb_18s_upper": best_m["mb_18s"], "ok_upper": best_m["within_target"],
                                                      "mb_18s_gop_aware": best_m.get("mb_18s_gop_aware"),
                                                      "mb_18s_calibrated": best_m.get("mb_18s_calibrated"),
                                                      "ok_calibrated": best_m.get("within_target_calibrated")}}}
    common.write_json(os.path.join(a.out_dir, "proxy-report%s.json" % a.tag), report)
    common.write_json(os.path.join(common.REVIEW_OUT, "proxy-report%s.json" % a.tag), report)
    print("FILM_PROXY", json.dumps(report["summary"]))


if __name__ == "__main__":
    main()
