"""Render final retomavel do filme A, com o mesmo recibo do helper render-login-motion.py.

  B="C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe"
  "%B%" --background --disable-autoexec art/login-motion-mark/render/film/giro.blend --python-exit-code 1 ^
      --python art/login-motion-mark/scripts/film/render.py -- --frames 1-540 --resume --finalize

  --frames 1-540 | 241-330 | 1,91,181     quadros (1..540; 541 so para teste)
  --resume        pula quadro cujo sidecar frames/frame_####.json bate com o .blend, o helper, os ajustes
                  e o SHA do PNG (cair no quadro 400 e rodar de novo continua do 400)
  --finalize      quando os 540 sidecars batem, escreve render-report.json no formato EXATO do helper
                  (status complete, mode animation, frameStart 1, frameEnd 540, framesRequested 1..540,
                  frames[] em ordem, sourceSHA256, sourceUnchanged) + sessions[] das retomadas
  --review        quadros de revisao em review/: render + passe de mascara (pass_index) + regua numpy do
                  prancha_A_v2.measure + composto do login; recibo review/review-report.json
  --denoise cpu   OIDN na CPU (deterministico; mais lento). Padrao gpu (o do helper com --gpu-denoise).
  --batch-seconds trava da GPU por lote curto (padrao 30 s: solta e retoma entre quadros)

Nunca salva o .blend. Configura a GPU pelo configure_device do helper (OPTIX -> CUDA). Mantem o PC
acordado so enquanto o processo roda (SetThreadExecutionState, escopo do processo).
"""
import argparse
import ctypes
import json
import os
import sys
import time
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

import bpy  # noqa: E402
import numpy as np  # noqa: E402

import motion  # noqa: E402

SCRIPT_T0 = time.perf_counter()
REVIEW_DEFAULT = "1,91,181,271,361,451,540"


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--frames", default=None)
    p.add_argument("--resume", action="store_true")
    p.add_argument("--finalize", action="store_true")
    p.add_argument("--review", action="store_true")
    p.add_argument("--denoise", choices=["gpu", "cpu"], default="gpu")
    p.add_argument("--batch-seconds", type=float, default=30.0)
    p.add_argument("--out-dir", default=None, help="padrao: <pasta do .blend>/frames (ou review/ no --review)")
    p.add_argument("--res", type=int, default=None, help="so para medir: muda a resolucao (o sidecar registra)")
    p.add_argument("--samples", type=int, default=None, help="so para medir: muda as amostras")
    p.add_argument("--no-persistent", action="store_true")
    return p.parse_args(common.script_args())


def keep_awake(on):
    if os.name != "nt":
        return
    ES_CONTINUOUS, ES_SYSTEM_REQUIRED = 0x80000000, 0x00000001
    try:
        ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS | (ES_SYSTEM_REQUIRED if on else 0))
    except (AttributeError, OSError):
        pass


def settings_snapshot(sc, denoise):
    r, cy, vs = sc.render, sc.cycles, sc.view_settings
    comp = common.nodetree_signature(sc.compositing_node_group) if sc.compositing_node_group else None
    d = {
        "engine": r.engine, "res": [r.resolution_x, r.resolution_y, r.resolution_percentage],
        "samples": cy.samples, "adaptive": [cy.use_adaptive_sampling, round(cy.adaptive_threshold, 6), cy.adaptive_min_samples],
        "denoise": [cy.use_denoising, cy.denoiser, denoise, cy.denoising_input_passes, cy.denoising_prefilter, cy.denoising_quality],
        "seed": [cy.seed, cy.use_animated_seed], "bounces": [cy.max_bounces, cy.diffuse_bounces, cy.glossy_bounces,
                                                             cy.transmission_bounces, cy.transparent_max_bounces],
        "clamp": [round(cy.sample_clamp_direct, 4), round(cy.sample_clamp_indirect, 4)], "filter": round(cy.filter_width, 4),
        "light_tree": cy.use_light_tree, "blur_glossy": round(cy.blur_glossy, 4),
        "motion_blur": [r.use_motion_blur, round(r.motion_blur_shutter, 4), r.motion_blur_position],
        "view": [vs.view_transform, vs.look, round(vs.exposure, 4), sc.display_settings.display_device],
        "dither": round(r.dither_intensity, 4),
        "image": [r.image_settings.file_format, r.image_settings.color_mode, r.image_settings.color_depth, r.image_settings.compression],
        "compositor": common.sha256_bytes(json.dumps(comp, sort_keys=True).encode()) if comp else None,
    }
    return d, common.sha256_bytes(json.dumps(d, sort_keys=True).encode())


def sidecar_ok(side, png, src_sha, helper_sha, settings_hash):
    if not (os.path.isfile(side) and os.path.isfile(png)) or os.path.getsize(png) < 1000:
        return False
    try:
        s = common.read_json(side)
    except (OSError, ValueError):
        return False
    return (s.get("sourceSHA256") == src_sha and s.get("helperSHA256") == helper_sha
            and s.get("settingsHash") == settings_hash and s.get("pngSHA256") == common.sha256_file(png))


# ----------------------------------------------------------------------------- revisao (mascara + regua)
def review_measure(sc, frame, png, out_dir):
    import prancha_A_v2 as v2
    cy = sc.cycles
    keep = {"samples": cy.samples, "adapt": cy.use_adaptive_sampling, "den": cy.use_denoising, "mb": cy.max_bounces,
            "fw": cy.filter_width, "dof": sc.camera.data.dof.use_dof, "fmt": sc.render.image_settings.file_format,
            "depth": sc.render.image_settings.color_depth, "mode": sc.render.image_settings.color_mode,
            "blur": sc.render.use_motion_blur, "comp": sc.render.use_compositing, "view": sc.view_settings.view_transform}
    vl = sc.view_layers[0]
    vl.material_override = v2.mat_mask()
    cy.samples, cy.use_adaptive_sampling, cy.use_denoising, cy.max_bounces, cy.filter_width = 1, False, False, 0, 0.01
    sc.camera.data.dof.use_dof = False
    sc.render.use_motion_blur = False
    sc.render.use_compositing = False
    sc.view_settings.view_transform = "Raw"
    ims = sc.render.image_settings
    ims.file_format, ims.color_depth, ims.color_mode = "OPEN_EXR", "32", "RGB"
    exr = os.path.join(out_dir, "mask_%04d.exr" % frame)
    sc.render.filepath = exr
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(exr, check_existing=False)
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    os.remove(exr)
    a = a.reshape(h, w, 4)[::-1, :, :3].astype(np.float64)
    idx = np.floor(a[..., 0]).astype(int)
    frac = a[..., 0] - idx
    mask = (idx, np.clip((frac - 0.25) / 0.5, 0, 1) * 2 - 1, a[..., 2] * 2 - 1, a[..., 1] * 2 - 1)
    # restaura
    m = vl.material_override
    vl.material_override = None
    bpy.data.materials.remove(m)
    cy.samples, cy.use_adaptive_sampling, cy.use_denoising, cy.max_bounces, cy.filter_width = (
        keep["samples"], keep["adapt"], keep["den"], keep["mb"], keep["fw"])
    sc.camera.data.dof.use_dof = keep["dof"]
    sc.render.use_motion_blur = keep["blur"]
    sc.render.use_compositing = keep["comp"]
    sc.view_settings.view_transform = keep["view"]
    ims.file_format, ims.color_depth, ims.color_mode = keep["fmt"], keep["depth"], keep["mode"]
    rgb = v2.load_png(png)
    npz = png[:-4] + ".mask.npz"
    meta = screen_meta(sc, frame, w)
    for ob in sc.objects:                         # energias do quadro (P2-9 do medir_A_v3)
        if ob.type == "LIGHT" and ob.get("anim") in ("lantern", "leak"):
            meta[ob["anim"] + "_energy"] = float(ob.data.energy)
    meta["breath"] = float(motion.motion_state(frame)["lantern"])
    save_mask_npz(npz, mask, meta)
    medir = os.path.join(common.SCRIPTS, "medir_A_v3.py")
    if os.path.isfile(medir):                     # regua da rodada 3 (por pass_index, 06 sec. 3)
        mod = common.load_module_from(medir, "medir_A_v3")
        meas = {"ruler": "medir_A_v3", "result": mod.measure(png, npz)}
    else:                                         # regua do v2
        meas = {"ruler": "prancha_A_v2.measure", "result": v2.measure({"cam": sc.camera}, rgb, mask)}
    login = os.path.join(out_dir, "frame-%04d-login.png" % frame)
    try:                                          # composto da rodada 3 (login.css atual); o do v2 se faltar
        import folhas_A_v3
        folhas_A_v3.login_composite(rgb, login, 1920, 1080)
    except ImportError:
        v2.login_composite(rgb, login)
    return meas, login


def save_mask_npz(path, mask, meta):
    """Mesmo formato do prancha_A_v3.save_mask_npz (idx uint8, normais int8/127, meta JSON)."""
    idx, nx, ny, nz = mask
    q = lambda a: np.clip(np.round(a * 127), -127, 127).astype(np.int8)  # noqa: E731
    np.savez_compressed(path, idx=idx.astype(np.uint8), nx=q(nx), ny=q(ny), nz=q(nz), meta=json.dumps(meta))


def screen_meta(sc, frame, res):
    """As projecoes de tela que o medir_A_v3 le, calculadas da cena (sem depender do cfg do look)."""
    import math as _m
    from bpy_extras.object_utils import world_to_camera_view
    from mathutils import Matrix, Vector
    cam = sc.camera

    def scr(wp):
        co = world_to_camera_view(sc, cam, Vector(wp))
        return [co.x * res, (1 - co.y) * res]
    z = motion.CAM_TGT[2]
    key = next((o for o in sc.objects if o.type == "LIGHT" and o.name.startswith("key_claraboia")), None)
    kpos = key.matrix_world.translation if key else Vector((0.45, 0.55, 0.85))
    k0, k1 = np.array(scr((0, 0, z))), np.array(scr((kpos.x, kpos.y, z)))
    kd = (k1 - k0) / max(np.linalg.norm(k1 - k0), 1e-9)
    stt = motion.motion_state(frame)
    th = _m.radians(stt["rot_deg"])
    Rz = Matrix.Rotation(-th, 4, "Z")
    six = Rz @ Vector((0.0, -0.135, 0.0))
    six_px = scr((six.x, six.y, 0.0))
    six_r = abs(scr((six.x + 0.012, six.y, 0.0))[0] - six_px[0])
    inward = {}
    for k, sd in motion.STATIONS.items():
        dv = Rz @ Vector((-sd["diag"][0], -sd["diag"][1], 0.0)).normalized()
        inward[k] = [dv.x, dv.y]
    dot = next(o for o in sc.objects if o.get("role") == "TABLE")
    dz = float(common.mesh_local_verts(dot.data)[:, 2].max())
    return {"res": res, "key_dir_px": kd.tolist(), "dot_center_px": scr((0, 0, dz)), "mark_center_px": scr((0, 0, z)),
            "six_oclock_px": six_px, "six_oclock_r_px": six_r, "inward": inward, "rot_deg": stt["rot_deg"],
            "open_frac": motion.open_fraction(stt), "frame": frame, "dot_variant": sc.get("dot_variant", "?")}


# ----------------------------------------------------------------------------- principal
def main():
    a = parse_args()
    blend = bpy.data.filepath
    if not blend:
        raise SystemExit("abra o giro.blend antes (o render nunca cria cena)")
    work = os.path.dirname(blend)
    sc = bpy.context.scene
    src_sha = common.sha256_file(blend)
    helper = common.load_helper()
    helper_sha = common.sha256_file(common.HELPER)
    script_sha = common.sha256_file(os.path.abspath(__file__))
    if a.res:
        sc.render.resolution_x = sc.render.resolution_y = a.res
    if a.samples:
        sc.cycles.samples = a.samples
    device = helper.configure_device(sc, a.denoise == "gpu")
    if a.denoise == "cpu":
        sc.cycles.denoising_use_gpu = False
    if a.no_persistent:
        sc.render.use_persistent_data = False
    settings, settings_hash = settings_snapshot(sc, a.denoise)
    spec = a.frames or (REVIEW_DEFAULT if a.review else "%d-%d" % (sc.frame_start, sc.frame_end))
    frames = common.parse_frames(spec, 1, motion.ENDPOINT)
    out_dir = os.path.abspath(a.out_dir or os.path.join(work, "review" if a.review else "frames"))
    os.makedirs(out_dir, exist_ok=True)
    session = {"startedAt": utc_now(), "frames": spec, "rendered": [], "skipped": 0, "denoise": a.denoise,
               "settingsHash": settings_hash, "device": device.get("backend"), "pid": os.getpid()}
    lock = common.GpuLock(batch_seconds=a.batch_seconds)
    keep_awake(True)
    reviews = {}
    t_render = time.perf_counter()
    try:
        for f in frames:
            name = ("frame-%04d.png" if a.review else "frame_%04d.png") % f
            png = os.path.join(out_dir, name)
            side = png[:-4] + ".json"
            if a.resume and not a.review and sidecar_ok(side, png, src_sha, helper_sha, settings_hash):
                session["skipped"] += 1
                continue
            sc.frame_set(f)
            sc.render.filepath = png
            if not lock.held:
                lock.acquire()
            t0 = time.perf_counter()
            res = bpy.ops.render.render(write_still=True)
            secs = time.perf_counter() - t0
            if res != {"FINISHED"} or not os.path.isfile(png) or os.path.getsize(png) < 1000:
                raise RuntimeError("quadro %d nao terminou: %s" % (f, res))
            entry = {"frame": f, "file": png, "bytes": os.path.getsize(png), "seconds": round(secs, 3),
                     "sourceSHA256": src_sha, "helperSHA256": helper_sha, "scriptSHA256": script_sha,
                     "settingsHash": settings_hash, "pngSHA256": common.sha256_file(png), "renderedAt": utc_now(),
                     "backend": device.get("backend"), "denoise": a.denoise}
            if a.review:
                t1 = time.perf_counter()
                meas, login = review_measure(sc, f, png, out_dir)
                entry["measure_seconds"] = round(time.perf_counter() - t1, 2)
                reviews[f] = {"seconds": entry["seconds"], "measure": meas, "login": login}
            common.write_json(side, entry)
            session["rendered"].append({"frame": f, "seconds": entry["seconds"]})
            lock.maybe_yield()
            done = len(session["rendered"])
            print(json.dumps({"event": "frame-rendered", "frame": f, "seconds": entry["seconds"], "done": done,
                              "total": len(frames), "lock_wait_s": round(lock.waited, 1)}), flush=True)
    finally:
        lock.release()
        keep_awake(False)
    session["endedAt"] = utc_now()
    session["renderSeconds"] = round(time.perf_counter() - t_render, 2)
    session["lockWaitSeconds"] = round(lock.waited, 2)
    secs = [r["seconds"] for r in session["rendered"]]
    if secs:
        session["secondsPerFrame"] = {"median": round(float(np.median(secs)), 3), "mean": round(float(np.mean(secs)), 3),
                                      "first": secs[0], "max": round(float(max(secs)), 3),
                                      "median_after_first": round(float(np.median(secs[1:])), 3) if len(secs) > 1 else None}
    sess_path = os.path.join(out_dir, "render-sessions.json")
    sessions = common.read_json(sess_path) if os.path.isfile(sess_path) else []
    sessions.append(session)
    common.write_json(sess_path, sessions)

    if a.review:
        rep = {"source": blend, "sourceSHA256": src_sha, "settings": settings, "device": device, "frames": reviews,
               "session": session}
        common.write_json(os.path.join(out_dir, "review-report.json"), rep)
        common.write_json(os.path.join(common.REVIEW_OUT, "review-report.json"),
                          {k: v for k, v in rep.items() if k != "frames"} | {"frames": {f: {"seconds": r["seconds"], "measure": r["measure"]} for f, r in reviews.items()}})
        print("FILM_REVIEW", json.dumps({f: r["seconds"] for f, r in reviews.items()}))
        return

    full = list(range(1, motion.FRAMES + 1))
    have = [f for f in full if sidecar_ok(os.path.join(out_dir, "frame_%04d.json" % f), os.path.join(out_dir, "frame_%04d.png" % f),
                                          src_sha, helper_sha, settings_hash)]
    progress = {"status": "complete" if len(have) == len(full) else "partial", "framesValid": len(have),
                "framesTotal": len(full), "missing_first": [f for f in full if f not in set(have)][:20],
                "sourceSHA256": src_sha, "settingsHash": settings_hash, "updatedAt": utc_now(), "lastSession": session}
    default_out = os.path.abspath(os.path.join(work, "frames")) == out_dir
    common.write_json(os.path.join(work if default_out else out_dir, "render-progress.json"), progress)
    if a.finalize:
        if len(have) != len(full):
            raise SystemExit("finalize recusado: %d/%d quadros validos (render-progress.json)" % (len(have), len(full)))
        entries = [common.read_json(os.path.join(out_dir, "frame_%04d.json" % f)) for f in full]
        pct = sc.render.resolution_percentage / 100
        report = {
            "status": "complete", "mode": "animation",
            "startedAt": sessions[0]["startedAt"], "completedAt": utc_now(),
            "source": blend, "sourceSHA256": src_sha, "helperSHA256": helper_sha, "scriptSHA256": script_sha,
            "blenderVersion": bpy.app.version_string, "renderEngine": sc.render.engine, "samples": sc.cycles.samples,
            "device": device, "persistentData": sc.render.use_persistent_data,
            "resolution": [int(sc.render.resolution_x * pct), int(sc.render.resolution_y * pct)],
            "resolutionPercentage": sc.render.resolution_percentage,
            "fps": sc.render.fps / sc.render.fps_base, "fpsBase": sc.render.fps_base,
            "frameStart": 1, "frameEnd": motion.FRAMES, "framesRequested": full,
            "frames": [{"frame": e["frame"], "file": e["file"], "bytes": e["bytes"], "seconds": e["seconds"]} for e in entries],
            "durationSeconds": motion.FRAMES / motion.FPS,
            "overwritesExistingFrames": False, "outputDirectory": out_dir,
            "settingsHash": settings_hash, "settings": settings,
            "renderSecondsSum": round(sum(e["seconds"] for e in entries), 2),
            "sessions": [{k: v for k, v in s.items() if k != "rendered"} for s in sessions],
            "sourceUnchanged": common.sha256_file(blend) == src_sha,
        }
        common.write_json(os.path.join(work, "render-report.json"), report)
        print("FILM_RENDER_FINALIZED", report["renderSecondsSum"])
    print("FILM_RENDER", json.dumps({"rendered": len(session["rendered"]), "skipped": session["skipped"],
                                     "secondsPerFrame": session.get("secondsPerFrame"), "valid": len(have),
                                     "lockWait": session["lockWaitSeconds"]}))


if __name__ == "__main__":
    main()
