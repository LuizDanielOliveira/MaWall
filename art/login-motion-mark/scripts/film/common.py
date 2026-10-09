"""Pecas compartilhadas do encanamento do filme A (build / validate / animatic / render / proxy).

Nada aqui importa bpy no topo: o modulo tambem roda no python.exe do Blender (proxy_encode.py).
"""
import atexit
import hashlib
import importlib.util
import json
import math
import os
import sys
import time

FILM = os.path.dirname(os.path.abspath(__file__))           # .../scripts/film
SCRIPTS = os.path.dirname(FILM)                              # .../scripts
ROOT = os.path.dirname(SCRIPTS)                              # .../art/login-motion-mark
REPO = os.path.dirname(os.path.dirname(ROOT))                # .../MaWall
WORK = os.path.join(ROOT, "render", "film")                  # pasta pesada (ignorada pelo git: render/)
ANIMATIC_OUT = os.path.join(ROOT, "animatic")                # ignorada pelo git
REVIEW_OUT = os.path.join(ROOT, "review", "film")            # recibos JSON pequenos
BLEND_NAME = "giro.blend"
LOCK = os.path.join(ROOT, ".gpu.lock")
BLENDER = r"C:\Program Files\Blender Foundation\Blender 5.2\blender.exe"
BLENDER_PY = r"C:\Program Files\Blender Foundation\Blender 5.2\5.2\python\bin\python.exe"
FFMPEG = os.path.join(REPO, "restaurant-os", ".local", "dev", "tools", "python", "imageio_ffmpeg", "binaries",
                      "ffmpeg-win-x86_64-v7.1.exe")
HELPER = os.path.join(REPO, "restaurant-os", "scripts", "design", "render-login-motion.py")
ENCODER = os.path.join(REPO, "restaurant-os", "scripts", "design", "encode-login-motion.mjs")
BRANDMARK = os.path.join(REPO, "restaurant-os", "apps", "web", "src", "design-system", "v2", "BrandMark.tsx")

for p in (FILM, SCRIPTS):
    if p not in sys.path:
        sys.path.insert(0, p)
sys.dont_write_bytecode = True


def script_args():
    if "--" in sys.argv:
        return sys.argv[sys.argv.index("--") + 1:]
    exe = os.path.basename(sys.argv[0]).lower() if sys.argv else ""
    return [] if exe.startswith("blender") else sys.argv[1:]


# ----------------------------------------------------------------------------- trava da GPU (04-prancha-regras)
class GpuLock:
    """A trava do 04, com duas protecoes a mais: so apaga o arquivo se ele ainda for desta pid (uma
    trava considerada orfa e retomada por outro agente nao e apagada por engano) e cede a vez a cada
    `batch_seconds` (lote curto) para os outros agentes renderizarem entre os nossos quadros."""

    def __init__(self, path=LOCK, batch_seconds=45.0, verbose=True):
        self.path = path
        self.batch = batch_seconds
        self.verbose = verbose
        self.held = False
        self.t_acq = 0.0
        self.waited = 0.0
        self.token = "%d:%d" % (os.getpid(), int(time.time() * 1000))
        atexit.register(self.release)

    def acquire(self):
        t0 = time.time()
        said = False
        while True:
            try:
                fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.write(fd, self.token.encode())
                os.close(fd)
                self.held = True
                self.t_acq = time.time()
                self.waited += self.t_acq - t0
                return
            except FileExistsError:
                try:
                    if time.time() - os.path.getmtime(self.path) > 900:
                        os.remove(self.path)   # trava orfa > 15 min (regra do 04)
                except OSError:
                    pass
                if self.verbose and not said and time.time() - t0 > 5:
                    print("[gpu-lock] esperando a trava da GPU...", flush=True)
                    said = True
                time.sleep(3)

    def release(self):
        if not self.held:
            return
        self.held = False
        try:
            with open(self.path, "r", encoding="ascii", errors="ignore") as fh:
                mine = fh.read().strip() == self.token
            if mine:
                os.remove(self.path)
        except OSError:
            pass

    def maybe_yield(self):
        """Chamado entre quadros: se o lote passou do tempo, solta, deixa outro pegar, e retoma."""
        if self.held and time.time() - self.t_acq >= self.batch:
            self.release()
            time.sleep(1.5)
            self.acquire()

    def __enter__(self):
        self.acquire()
        return self

    def __exit__(self, *exc):
        self.release()
        return False


# ----------------------------------------------------------------------------- hash / json
def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def sha256_bytes(b):
    return hashlib.sha256(b).hexdigest()


def write_json(path, obj):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, indent=2, ensure_ascii=False,
                  default=lambda o: o.item() if hasattr(o, "item") else (o.tolist() if hasattr(o, "tolist") else str(o)))
        fh.write("\n")
    os.replace(tmp, path)


def read_json(path):
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def scripts_sha():
    out = {}
    for name in ("motion.py", "common.py", "build.py", "look_stub.py", "grade.py", "checks.py", "validate.py", "animatic.py",
                 "render.py", "proxy_encode.py", "mask_pass.py", "prova.py", "sf5_macro.py", "style_frames.py"):
        p = os.path.join(FILM, name)
        if os.path.isfile(p):
            out["film/" + name] = sha256_file(p)
    for name in ("markgeo.py", "prancha_A_v2.py", "look_A.py", "medir_A_v3.py", "folhas_A_v3.py", "medir_A_v4.py", "folhas_A_v4.py"):
        p = os.path.join(SCRIPTS, name)
        if os.path.isfile(p):
            out[name] = sha256_file(p)
    return out


def load_module_from(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def load_helper():
    """O helper compartilhado tem hifen no nome: importlib (02 sec. 3.5)."""
    return load_module_from(HELPER, "render_login_motion_helper")


def parse_frames(spec, lo=1, hi=None):
    """'1-540', '1,91,181', '241-330,1' -> lista ordenada sem repeticao."""
    out = set()
    for part in str(spec).split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            a, b = part.split("-", 1)
            out.update(range(int(a), int(b) + 1))
        else:
            out.add(int(part))
    fr = sorted(out)
    if hi is not None and any(f < lo or f > hi for f in fr):
        raise ValueError("quadros fora de %d..%d: %s" % (lo, hi, spec))
    return fr


# ----------------------------------------------------------------------------- bpy: dispositivo, projecao, impressao digital
def configure_gpu(scene, gpu_denoise=True):
    """Usa o configure_device do helper (OPTIX -> CUDA, sem salvar preferencias)."""
    helper = load_helper()
    return helper.configure_device(scene, gpu_denoise)


def camera_projector(scene, cam=None, res=None):
    """Devolve f(P_world Nx3) -> Nx2 (u, v_topo) normalizados 0..1 + profundidade, com shift e sensor."""
    import numpy as np
    cam = cam or scene.camera
    depsgraph = None
    import bpy
    depsgraph = bpy.context.evaluated_depsgraph_get()
    rx = res or scene.render.resolution_x
    ry = res or scene.render.resolution_y
    P = np.array(cam.calc_matrix_camera(depsgraph, x=rx, y=ry, scale_x=1.0, scale_y=1.0))
    V = np.array(cam.matrix_world.inverted())
    M = P @ V

    def project(pts):
        pts = np.asarray(pts, dtype=np.float64)
        h = np.hstack([pts, np.ones((pts.shape[0], 1))]) @ M.T
        w = h[:, 3:4]
        ndc = h[:, :2] / w
        u = (ndc[:, 0] + 1.0) / 2.0
        v = 1.0 - (ndc[:, 1] + 1.0) / 2.0
        return np.stack([u, v], axis=1), w[:, 0]
    return project


def mesh_local_verts(me):
    import numpy as np
    n = len(me.vertices)
    co = np.empty(n * 3, dtype=np.float64)
    me.vertices.foreach_get("co", co)
    return co.reshape(n, 3)


def world_verts(ob, local):
    import numpy as np
    M = np.array(ob.matrix_world)
    return local @ M[:3, :3].T + M[:3, 3]


def _r(v, nd=6):
    try:
        if isinstance(v, (float, int)):
            return round(float(v), nd)
        if hasattr(v, "__len__") and not isinstance(v, str):
            return [_r(x, nd) for x in v]
    except TypeError:
        pass
    return str(v)


_SKIP_NODE_PROPS = {"rna_type", "name", "label", "location", "location_absolute", "width", "height", "dimensions",
                    "select", "show_options", "show_preview", "hide", "mute", "show_texture", "parent", "color",
                    "use_custom_color", "inputs", "outputs", "internal_links", "bl_idname", "bl_label",
                    "bl_description", "bl_icon", "bl_static_type", "bl_width_default", "bl_width_min",
                    "bl_width_max", "bl_height_default", "bl_height_min", "bl_height_max", "type", "warning_propagation",
                    "color_tag", "is_active_output", "node_tree", "debug_zone_body_lazy_function_graph",
                    "debug_zone_lazy_function_graph", "show_options"}


def nodetree_signature(nt):
    """Descricao deterministica de uma arvore de nos (tipos, valores, propriedades e ligacoes)."""
    if nt is None:
        return None
    nodes = []
    for n in sorted(nt.nodes, key=lambda x: x.name):
        props = {}
        for p in n.bl_rna.properties:
            k = p.identifier
            if k in _SKIP_NODE_PROPS or p.type in ("POINTER", "COLLECTION"):
                if k == "image" and getattr(n, "image", None) is not None:
                    props["image"] = n.image.name
                continue
            try:
                props[k] = _r(getattr(n, k))
            except Exception:  # noqa: BLE001
                pass
        if getattr(n, "image", None) is not None:
            props["image"] = n.image.name
        ins = []
        for s in n.inputs:
            dv = getattr(s, "default_value", None)
            ins.append([s.identifier, None if dv is None else _r(dv)])
        nodes.append([n.bl_idname, n.name, props, ins])
    links = sorted([l.from_node.name, l.from_socket.identifier, l.to_node.name, l.to_socket.identifier] for l in nt.links)
    return {"nodes": nodes, "links": links}


def anim_signature(idblock):
    """Chaves gravadas (data_path, indice, co) de um datablock, pelo channelbag do slot (5.x)."""
    ad = getattr(idblock, "animation_data", None)
    if ad is None or ad.action is None:
        return None
    from bpy_extras import anim_utils
    cb = anim_utils.action_get_channelbag_for_slot(ad.action, ad.action_slot)
    if cb is None:
        return None
    import numpy as np
    out = []
    for fc in sorted(cb.fcurves, key=lambda f: (f.data_path, f.array_index)):
        n = len(fc.keyframe_points)
        co = np.empty(n * 2)
        fc.keyframe_points.foreach_get("co", co)
        out.append([fc.data_path, fc.array_index, n, sha256_bytes(np.round(co, 7).tobytes()),
                    sorted({k.interpolation for k in fc.keyframe_points})])
    return out


def scene_fingerprint(scene, frames=(1, 151, 293, 436, 541)):
    """Impressao digital da cena avaliada (02 sec. 3.2): dois builds identicos dao o mesmo hash mesmo com
    .blend de SHA diferente. Inclui malhas, matrizes em quadros-chave, nos, chaves, imagens e render."""
    import bpy
    import numpy as np
    doc = {"objects": {}, "meshes": {}, "materials": {}, "lights": {}, "images": {}, "world": None, "render": {},
           "compositor": None}
    keep = scene.frame_current
    mats = {}
    for f in frames:
        scene.frame_set(f)
        for ob in scene.objects:
            mats.setdefault(ob.name, []).append(_r([list(r) for r in ob.matrix_world], 7))
    scene.frame_set(keep)
    for ob in sorted(scene.objects, key=lambda o: o.name):
        ll = getattr(ob, "light_linking", None)
        doc["objects"][ob.name] = {
            "type": ob.type, "data": ob.data.name if ob.data else None,
            "parent": ob.parent.name if ob.parent else None, "pass_index": ob.pass_index,
            "props": {k: _r(ob[k]) for k in sorted(ob.keys()) if not k.startswith("_")},
            "matrices": mats.get(ob.name), "anim": anim_signature(ob),
            "vis": [ob.visible_camera, ob.visible_diffuse, ob.visible_glossy, ob.visible_shadow,
                    ob.visible_transmission, ob.visible_volume_scatter],
            "materials": [s.material.name if s.material else None for s in ob.material_slots],
            "ll": None if ll is None else [ll.receiver_collection.name if ll.receiver_collection else None,
                                           ll.blocker_collection.name if ll.blocker_collection else None],
        }
    for me in sorted(bpy.data.meshes, key=lambda m: m.name):
        co = mesh_local_verts(me)
        doc["meshes"][me.name] = {"v": len(me.vertices), "p": len(me.polygons),
                                  "co": sha256_bytes(np.round(co, 7).tobytes()),
                                  "attrs": sorted(a.name for a in me.attributes),
                                  "mats": [m.name if m else None for m in me.materials]}
    for m in sorted(bpy.data.materials, key=lambda x: x.name):
        doc["materials"][m.name] = {"tree": nodetree_signature(m.node_tree),
                                    "anim": anim_signature(m.node_tree) if m.node_tree else None}
    for L in sorted(bpy.data.lights, key=lambda x: x.name):
        doc["lights"][L.name] = {"type": L.type, "energy": _r(L.energy), "color": _r(L.color),
                                 "temp": _r(getattr(L, "temperature", 0.0)), "anim": anim_signature(L),
                                 "tree": nodetree_signature(L.node_tree) if getattr(L, "node_tree", None) else None}
    for img in sorted(bpy.data.images, key=lambda x: x.name):
        if img.size[0] == 0:
            continue
        a = np.empty(img.size[0] * img.size[1] * 4, dtype=np.float32)
        img.pixels.foreach_get(a)
        doc["images"][img.name] = {"size": list(img.size), "px": sha256_bytes(np.round(a, 6).tobytes())}
    if scene.world:
        doc["world"] = nodetree_signature(scene.world.node_tree)
    if scene.compositing_node_group:
        doc["compositor"] = nodetree_signature(scene.compositing_node_group)
    r = scene.render
    cy = scene.cycles
    doc["render"] = {"engine": r.engine, "res": [r.resolution_x, r.resolution_y, r.resolution_percentage],
                     "fps": [r.fps, r.fps_base], "range": [scene.frame_start, scene.frame_end],
                     "mb": [r.use_motion_blur, _r(r.motion_blur_shutter), r.motion_blur_position],
                     "samples": cy.samples, "adaptive": [cy.use_adaptive_sampling, _r(cy.adaptive_threshold)],
                     "seed": [cy.seed, cy.use_animated_seed], "denoise": [cy.use_denoising, cy.denoiser],
                     "view": [scene.view_settings.view_transform, scene.view_settings.look,
                              _r(scene.view_settings.exposure), scene.display_settings.display_device],
                     "dither": _r(r.dither_intensity),
                     "img": [r.image_settings.file_format, r.image_settings.color_mode, r.image_settings.color_depth]}
    cam = scene.camera
    if cam:
        d = cam.data
        doc["camera"] = {"lens": _r(d.lens), "sensor": _r(d.sensor_width), "shift": _r([d.shift_x, d.shift_y]),
                         "dof": [d.dof.use_dof, _r(d.dof.aperture_fstop), d.dof.aperture_blades],
                         "anim": anim_signature(d)}
    blob = json.dumps(doc, sort_keys=True, separators=(",", ":")).encode()
    return sha256_bytes(blob), doc
