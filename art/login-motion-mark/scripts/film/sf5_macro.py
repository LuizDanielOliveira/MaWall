"""SF5 (01 sec. 4): macro de material, fora do filme, na pose aberta de 6,0 s (quadro 181).

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --disable-autoexec ^
      art/login-motion-mark/render/film/giro.blend --python-exit-code 1 ^
      --python art/login-motion-mark/scripts/film/sf5_macro.py -- --out prancha/film-SF5.png [--res 1440 --samples 256]

Somente leitura (nunca salva o .blend): cria na memoria uma camera de 200 mm a ~45 cm da face interna do
entalhe do sup-esq (salao), mirando entre a fenda de entrada do anel (x 15,7-18,1 do SVG) e o selo prensado
(x 18,5-19,6, z 1,75 cm), com o canto de raio 0,5 do entalhe no quadro. A cena, a luz e a gradacao (compositor)
sao as do filme; sem motion blur (o macro e um quadro parado, 01 sec. 4). DOF f/8 pedido pelo 01; com --fstop
outro valor (a 45 cm e 200 mm, f/8 da ~2,4 mm de profundidade de campo).
"""
import argparse
import math
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402

import checks  # noqa: E402
import motion  # noqa: E402


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    p.add_argument("--res", type=int, default=1440)
    p.add_argument("--samples", type=int, default=256)
    p.add_argument("--frame", type=int, default=181)
    p.add_argument("--lens", type=float, default=200.0)
    p.add_argument("--dist", type=float, default=0.45)
    p.add_argument("--fstop", type=float, default=8.0)
    p.add_argument("--az", type=float, default=28.0, help="graus a partir da normal da face interna, para o lado do entalhe")
    p.add_argument("--el", type=float, default=26.0, help="elevacao da camera (graus)")
    p.add_argument("--tx", type=float, default=17.6, help="alvo no SVG: x (a face interna fica em y 15)")
    p.add_argument("--tz", type=float, default=1.55, help="alvo: altura em cm")
    p.add_argument("--focus-x", type=float, default=None, help="ponto de foco no SVG (x), padrao = alvo")
    p.add_argument("--face", default="x15", choices=["y15", "x15"],
                   help="rodada 4: o selo mudou para a face x = 15 do entalhe (abaixo da fenda, z 0,4-1,3 cm), que fica de "
                        "perfil no repouso; y15 = a face da rodada 3")
    p.add_argument("--ty", type=float, default=17.3, help="alvo na face x15: y do SVG")
    return p.parse_args(common.script_args())


def main():
    a = parse_args()
    sc = bpy.context.scene
    st, _, _, _ = checks.collect(sc)
    sc.frame_set(a.frame)
    tl = st["tl"]
    M = tl.matrix_world.copy()
    CM = motion.CM
    face_y = (24.0 - 15.0) * CM                       # face interna y = 15 do SVG (normal -y no objeto)
    if a.face == "y15":
        tgt = M @ Vector(((a.tx - 24.0) * CM, face_y, a.tz * CM))
        n = (M.to_3x3() @ Vector((0.0, -1.0, 0.0))).normalized()
        side = (M.to_3x3() @ Vector((1.0, 0.0, 0.0))).normalized()   # +x do objeto: normal da outra face do entalhe (x 15)
    else:
        # face x = 15 do SVG (normal +x no objeto); o lado e o -y do objeto (para a fenda e o canto do entalhe)
        tgt = M @ Vector(((15.0 - 24.0) * CM, -(a.ty - 24.0) * CM, a.tz * CM))
        n = (M.to_3x3() @ Vector((1.0, 0.0, 0.0))).normalized()
        side = (M.to_3x3() @ Vector((0.0, 1.0, 0.0))).normalized()
    az, el = math.radians(a.az), math.radians(a.el)
    hor = (n * math.cos(az) + side * math.sin(az)).normalized()   # do lado +x: ve as duas faces do canto concavo
    d = (hor * math.cos(el) + Vector((0.0, 0.0, 1.0)) * math.sin(el)).normalized()
    cd = bpy.data.cameras.new("macro")
    cd.lens = a.lens
    cd.sensor_width = 36.0
    cd.sensor_fit = "HORIZONTAL"
    cd.clip_start = 0.01
    cd.clip_end = 5.0
    cd.dof.use_dof = a.fstop > 0
    cd.dof.aperture_fstop = max(a.fstop, 0.1)
    cd.dof.aperture_blades = 9
    cam = bpy.data.objects.new("macro", cd)
    sc.collection.objects.link(cam)
    cam.location = tgt + d * a.dist
    cam.rotation_euler = (tgt - cam.location).to_track_quat("-Z", "Y").to_euler()
    if a.face == "y15":
        fx = a.focus_x if a.focus_x is not None else a.tx
        fpt = M @ Vector(((fx - 24.0) * CM, face_y, a.tz * CM))
    else:
        fpt = tgt
    cd.dof.focus_distance = (fpt - cam.location).length
    sc.camera = cam
    sc.render.use_motion_blur = False
    sc.render.resolution_x = sc.render.resolution_y = a.res
    sc.cycles.samples = a.samples
    dev = common.configure_gpu(sc, True)
    out = os.path.abspath(a.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    sc.render.filepath = out
    lock = common.GpuLock(batch_seconds=600)
    with lock:
        t = time.time()
        bpy.ops.render.render(write_still=True)
        secs = time.time() - t
    fov_w = 36.0 / a.lens * a.dist * 100
    print("FILM_SF5", {"out": out, "seconds": round(secs, 2), "device": dev.get("backend"), "frame": a.frame,
                       "lens": a.lens, "dist_m": a.dist, "fstop": a.fstop, "field_width_cm": round(fov_w, 2),
                       "px_per_mm": round(a.res / (fov_w * 10), 1),
                       "dof_total_mm_coc_1px": round(2 * a.fstop * (36.0 / a.res) * (a.dist * 1000) ** 2 / a.lens ** 2, 2),
                       "cam": [round(v, 4) for v in cam.location], "target": [round(v, 4) for v in tgt]})


if __name__ == "__main__":
    main()
