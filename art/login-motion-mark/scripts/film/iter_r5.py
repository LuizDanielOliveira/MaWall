"""Iteracao de lookdev da rodada 5 (painel da rodada 4): constroi a cena do filme EM MEMORIA (build.py --no-save) com
um --look-cfg, renderiza quadros escolhidos (com motion blur e a gradacao do compositor, como o render.py), grava a
mascara de pass_index no mesmo instante e mede cada quadro com o medir_A_v5. Nunca salva .blend.

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --factory-startup --python-exit-code 1 ^
      --python art/login-motion-mark/scripts/film/iter_r5.py -- --out-dir render/film_r5/it01 --frames 1,293 ^
      --res 768 --samples 64 [--look-cfg chave=valor,...] [--border x0,y0,x1,y1] [--no-mask]

--border recorta o render (coordenadas de tela 0..1, y para cima como no Blender): 1:1 de um pedaco a 1920/2880
sem pagar o quadro inteiro. Trava da GPU do 04 em volta de cada render.
"""
import argparse
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

import bpy  # noqa: E402
import numpy as np  # noqa: E402


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--out-dir", required=True)
    p.add_argument("--frames", default="1")
    p.add_argument("--res", type=int, default=768)
    p.add_argument("--samples", type=int, default=64)
    p.add_argument("--look-cfg", default="")
    p.add_argument("--border", default="")
    p.add_argument("--no-mask", action="store_true")
    p.add_argument("--no-mb", action="store_true")
    p.add_argument("--no-measure", action="store_true")
    p.add_argument("--prefix", default="f")
    p.add_argument("--framing", default="", help="enquadramento do build (film | v2 | mobile); mobile renderiza 720x480")
    p.add_argument("--variants", default="", help="lista separada por ';' de --look-cfg extras: um build e uma pasta vNN cada")
    return p.parse_args(common.script_args())


def build_in_memory(look_cfg, out_dir, framing=""):
    import build
    argv = ["--out-dir", out_dir, "--no-save", "--no-review-copy", "--fast"]
    if framing:
        argv += ["--framing", framing]
    if look_cfg:
        argv += ["--look-cfg", look_cfg]
    old = sys.argv
    sys.argv = [old[0], "--"] + argv
    try:
        build.main()
    finally:
        sys.argv = old
    return bpy.context.scene


def mask_render(sc, f, out_dir, res, film_render, v2, motion, anim):
    keep = {"samples": sc.cycles.samples, "adapt": sc.cycles.use_adaptive_sampling, "den": sc.cycles.use_denoising,
            "mb": sc.cycles.max_bounces, "fw": sc.cycles.filter_width, "dof": sc.camera.data.dof.use_dof,
            "blur": sc.render.use_motion_blur, "comp": sc.render.use_compositing, "view": sc.view_settings.view_transform,
            "fmt": sc.render.image_settings.file_format, "depth": sc.render.image_settings.color_depth,
            "mode": sc.render.image_settings.color_mode, "border": sc.render.use_border}
    vl = sc.view_layers[0]
    vl.material_override = v2.mat_mask()
    cy = sc.cycles
    cy.samples, cy.use_adaptive_sampling, cy.use_denoising, cy.max_bounces, cy.filter_width = 1, False, False, 0, 0.01
    sc.camera.data.dof.use_dof = False
    sc.render.use_motion_blur = False
    sc.render.use_compositing = False
    sc.render.use_border = False
    sc.view_settings.view_transform = "Raw"
    ims = sc.render.image_settings
    ims.file_format, ims.color_depth, ims.color_mode = "OPEN_EXR", "32", "RGB"
    exr = os.path.join(out_dir, "mask_%04d.exr" % f)
    sc.render.filepath = exr
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(exr, check_existing=False)
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    os.remove(exr)
    px = px.reshape(h, w, 4)[::-1, :, :3].astype(np.float64)
    idx = np.floor(px[..., 0]).astype(int)
    frac = px[..., 0] - idx
    mask = (idx, np.clip((frac - 0.25) / 0.5, 0, 1) * 2 - 1, px[..., 2] * 2 - 1, px[..., 1] * 2 - 1)
    meta = film_render.screen_meta(sc, f, w)
    for name, ob in anim.items():
        meta[name + "_energy"] = float(ob.data.energy)
    meta["breath"] = float(motion.motion_state(f)["lantern"])
    npz = os.path.join(out_dir, "%s%04d.mask.npz" % ("f", f))
    film_render.save_mask_npz(npz, mask, meta)
    m = vl.material_override
    vl.material_override = None
    bpy.data.materials.remove(m)
    cy.samples, cy.use_adaptive_sampling, cy.use_denoising, cy.max_bounces, cy.filter_width = (
        keep["samples"], keep["adapt"], keep["den"], keep["mb"], keep["fw"])
    sc.camera.data.dof.use_dof = keep["dof"]
    sc.render.use_motion_blur = keep["blur"]
    sc.render.use_compositing = keep["comp"]
    sc.render.use_border = keep["border"]
    sc.view_settings.view_transform = keep["view"]
    ims.file_format, ims.color_depth, ims.color_mode = keep["fmt"], keep["depth"], keep["mode"]
    return npz


def main():
    a = parse_args()
    base = os.path.abspath(a.out_dir if os.path.isabs(a.out_dir) else os.path.join(common.ROOT, a.out_dir))
    if not a.variants:
        run_one(a, base, a.look_cfg)
        return
    for i, v in enumerate(a.variants.split(";")):
        cfg = ",".join(x for x in (a.look_cfg, v.strip()) if x)
        run_one(a, os.path.join(base, "v%02d" % i), cfg)


def run_one(a, out_dir, look_cfg):
    os.makedirs(out_dir, exist_ok=True)
    t0 = time.time()
    sc = build_in_memory(look_cfg, out_dir, a.framing)
    t_build = time.time() - t0
    import motion
    import prancha_A_v2 as v2
    import render as film_render
    common.configure_gpu(sc, True)
    sc.render.resolution_x = sc.render.resolution_y = a.res
    import motion as _m
    fr = _m.FRAMING.get(a.framing or "film", {})
    if fr.get("res"):
        sc.render.resolution_x, sc.render.resolution_y = fr["res"]
    sc.cycles.samples = a.samples
    if a.no_mb:
        sc.render.use_motion_blur = False
    if a.border:
        x0, y0, x1, y1 = [float(v) for v in a.border.split(",")]
        sc.render.use_border = True
        sc.render.use_crop_to_border = True
        sc.render.border_min_x, sc.render.border_min_y, sc.render.border_max_x, sc.render.border_max_y = x0, y0, x1, y1
    anim = {ob["anim"]: ob for ob in sc.objects if ob.type == "LIGHT" and ob.get("anim") in ("lantern", "leak")}
    frames = common.parse_frames(a.frames, 1, motion.ENDPOINT)
    lock = common.GpuLock(batch_seconds=120)
    rep = {"look_cfg": look_cfg, "res": a.res, "samples": a.samples, "build_s": round(t_build, 1), "frames": {}}
    try:
        for f in frames:
            sc.frame_set(f)
            png = os.path.join(out_dir, "%s%04d.png" % (a.prefix, f))
            sc.render.filepath = png
            if not lock.held:
                lock.acquire()
            t1 = time.time()
            bpy.ops.render.render(write_still=True)
            secs = time.time() - t1
            npz = None
            if not a.no_mask and not a.border:
                npz = mask_render(sc, f, out_dir, a.res, film_render, v2, motion, anim)
            lock.maybe_yield()
            rep["frames"][f] = {"png": png, "npz": npz, "seconds": round(secs, 2)}
            print(json.dumps({"event": "iter-frame", "frame": f, "seconds": round(secs, 2)}), flush=True)
    finally:
        lock.release()
    if not a.no_measure and not a.border and not a.no_mask:
        try:
            import medir_A_v5 as med
        except ImportError:
            import medir_A_v4 as med
        for f, r in rep["frames"].items():
            try:
                res = med.measure(r["png"], r["npz"])
                r["passed"] = res.get("passed_r5") or res.get("passed_r4")
                r["r5"] = res.get("r5") or res.get("r4")
                r["checks"] = [(c["id"], c["value"], c["ok"]) for c in (res.get("checks_r5") or res.get("checks_r4") or [])]
                print(med.summary(res), flush=True)
            except Exception as e:  # noqa: BLE001
                r["measure_error"] = repr(e)
                print("MEASURE_ERROR", f, repr(e), flush=True)
    common.write_json(os.path.join(out_dir, "iter-report.json"), rep)
    print("ITER_DONE", out_dir, "build %.1f s" % t_build, "total %.1f s" % (time.time() - t0), flush=True)


if __name__ == "__main__":
    main()
