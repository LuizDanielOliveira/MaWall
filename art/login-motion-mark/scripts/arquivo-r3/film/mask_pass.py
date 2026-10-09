"""Passe de mascara (pass_index + normais de mundo) e matrizes por quadro, para medir o filme em movimento.

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --disable-autoexec ^
      art/login-motion-mark/render/film/giro.blend --python-exit-code 1 ^
      --python art/login-motion-mark/scripts/film/mask_pass.py -- --frames 250-281,470-541 --res 768 --out-dir <dir>

Somente leitura (nunca salva o .blend). Para cada quadro grava <dir>/mask_####.npz no formato do
prancha_A_v3.save_mask_npz (idx uint8, normais int8/127, meta JSON com as projecoes de tela que o
medir_A_v3 le) e, em <dir>/matrices.json, a matriz de projecao x vista da camera (P.V, pixels de
saida) e a matriz de mundo de cada estacao no quadro: com elas o medidor de cintilacao (prova.py) leva um
ponto do topo de uma estacao do quadro f para o f+1 por homografia exata do plano do topo.
1 amostra, filtro caixa, sem DOF, sem motion blur: a mascara e a pose no instante do quadro (o centro do
obturador CENTER). Trava da GPU por lote, como manda o 04.
"""
import argparse
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

import bpy  # noqa: E402
import numpy as np  # noqa: E402

import checks  # noqa: E402
import motion  # noqa: E402
import prancha_A_v2 as v2  # noqa: E402
import render as film_render  # noqa: E402  (save_mask_npz, screen_meta)


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--frames", required=True)
    p.add_argument("--res", type=int, default=768)
    p.add_argument("--out-dir", required=True)
    return p.parse_args(common.script_args())


def main():
    a = parse_args()
    sc = bpy.context.scene
    if not bpy.data.filepath:
        raise SystemExit("abra o giro.blend (somente leitura)")
    common.configure_gpu(sc, False)
    out = os.path.abspath(a.out_dir)
    os.makedirs(out, exist_ok=True)
    sc.render.resolution_x = sc.render.resolution_y = a.res
    sc.render.resolution_percentage = 100
    vl = sc.view_layers[0]
    vl.material_override = v2.mat_mask()
    cy = sc.cycles
    cy.samples, cy.use_adaptive_sampling, cy.use_denoising, cy.max_bounces, cy.filter_width = 1, False, False, 0, 0.01
    sc.camera.data.dof.use_dof = False
    sc.render.use_motion_blur = False
    sc.render.use_compositing = False
    sc.view_settings.view_transform = "Raw"
    ims = sc.render.image_settings
    ims.file_format, ims.color_depth, ims.color_mode = "OPEN_EXR", "32", "RGB"
    st, _, _, anim = checks.collect(sc)
    frames = common.parse_frames(a.frames, 1, motion.ENDPOINT)
    mats = {"res": a.res, "frames": {}}
    lock = common.GpuLock(batch_seconds=40)
    try:
        for f in frames:
            sc.frame_set(f)
            exr = os.path.join(out, "mask_%04d.exr" % f)
            sc.render.filepath = exr
            if not lock.held:
                lock.acquire()
            bpy.ops.render.render(write_still=True)
            lock.maybe_yield()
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
            if "lantern" in anim:
                meta["lantern_energy"] = float(anim["lantern"].data.energy)
            if "leak" in anim:
                meta["leak_energy"] = float(anim["leak"].data.energy)
            meta["breath"] = float(motion.motion_state(f)["lantern"])
            film_render.save_mask_npz(os.path.join(out, "mask_%04d.npz" % f), mask, meta)
            dg = bpy.context.evaluated_depsgraph_get()
            P = np.array(sc.camera.calc_matrix_camera(dg, x=w, y=h, scale_x=1.0, scale_y=1.0))
            V = np.array(sc.camera.matrix_world.inverted())
            mats["frames"][str(f)] = {"PV": (P @ V).tolist(),
                                      "stations": {k: [list(r) for r in ob.matrix_world] for k, ob in st.items()}}
    finally:
        lock.release()
        m = vl.material_override
        vl.material_override = None
        bpy.data.materials.remove(m)
    mats["top_z_local"] = 3.5 * motion.CM          # topo das estacoes em coordenadas do objeto
    common.write_json(os.path.join(out, "matrices.json"), mats)
    print("FILM_MASKS", len(frames), out)


if __name__ == "__main__":
    main()
