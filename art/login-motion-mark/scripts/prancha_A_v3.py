"""Prancha do conceito A (Giro) - RODADA 3. Geometria + pose + render; o LOOK inteiro vem de look_A.py.

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --factory-startup \
      --python art/login-motion-mark/scripts/prancha_A_v3.py -- \
      --out art/login-motion-mark/prancha/A-giro-repouso-v3.png --res 1440 --samples 256 --frame 1

Quadro 1 = SF1 (repouso / poster). Quadro 181 = 6,0 s = SF2 (abertura).
O que mudou em relacao ao v2 (06-julgamento-v2.md sec. 3): P0-1 ponto torneado (--dot a|b|c|d),
P0-2 tira de reflexo a 45 graus, P0-3 cru + key a 70 graus, P0-4 esmalte, P1-5 fios, P1-6 pedra e poca,
P1-7 bronze, P2-9 lanterna. Materiais/luzes/mundo/chao/grading: look_A.apply_look (reutilizado pelo filme).
Saidas: <out>.png (graded), <out>.mask.npz (passe de indice + normais + meta, para o medidor
medir_A_v3.py), <out>.json (recibo), e os compostos do login (folhas_A_v3.login_*).
As funcoes de geometria (build_station_mesh, build_ring_mesh, motion_state) podem ser importadas.
"""
import argparse
import json
import math
import os
import sys
import time

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
import look_A  # noqa: E402
import markgeo  # noqa: E402

CM = 0.01
FPS = 30
LOCK = os.path.join(ROOT, ".gpu.lock")


# ----------------------------------------------------------------------------- trava da GPU (04)
def acquire():
    while True:
        try:
            fd = os.open(LOCK, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            os.write(fd, str(os.getpid()).encode())
            os.close(fd)
            return
        except FileExistsError:
            try:
                if time.time() - os.path.getmtime(LOCK) > 900:
                    os.remove(LOCK)
            except OSError:
                pass
            time.sleep(3)


def release():
    try:
        os.remove(LOCK)
    except OSError:
        pass


# ----------------------------------------------------------------------------- argumentos
def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--out", default=os.path.join(ROOT, "prancha", "A-giro-repouso-v3.png"))
    p.add_argument("--res", type=int, default=1440)
    p.add_argument("--samples", type=int, default=256)
    p.add_argument("--frame", type=int, default=1)
    p.add_argument("--dot", default=None, help="variante do ponto: a | b | c | d")
    p.add_argument("--login", default=None, help="prefixo dos compostos do login (padrao: <out sem .png>-login)")
    p.add_argument("--no-login", action="store_true")
    p.add_argument("--login-sizes", default="1920x1080", help="ex.: 1920x1080,1440x900,390x240")
    p.add_argument("--blend", default=None)
    p.add_argument("--no-render", action="store_true")
    p.add_argument("--no-mask", action="store_true")
    p.add_argument("--exposure", type=float, default=None)
    p.add_argument("--look", default=None)
    p.add_argument("--el", type=float, default=64.0)
    p.add_argument("--lights", default="", help="sobrepoe chaves do look_A.DEFAULTS, ex.: card=1.2,croll=-45")
    p.add_argument("--baseline", default=None, help="PNG do v2 no mesmo quadro (vazamento das 6 h, P2-9)")
    p.add_argument("--rest-mask", default=None, help="mask.npz + png do SF1 para a razao das faces internas (P2-9)")
    return p.parse_args(argv)


# ----------------------------------------------------------------------------- movimento (01 sec. 3.6-3.7)
def cubic_bezier(x1, y1, x2, y2, t):
    t = min(1.0, max(0.0, t))
    lo, hi = 0.0, 1.0
    for _ in range(60):
        s = (lo + hi) / 2
        x = 3 * (1 - s) ** 2 * s * x1 + 3 * (1 - s) * s * s * x2 + s ** 3
        if x < t:
            lo = s
        else:
            hi = s
    s = (lo + hi) / 2
    return 3 * (1 - s) ** 2 * s * y1 + 3 * (1 - s) * s * s * y2 + s ** 3


def ease_open(t):
    return cubic_bezier(0.45, 0.0, 0.25, 1.0, t)


def ease_rot(t):
    return cubic_bezier(0.37, 0.0, 0.63, 1.0, t)


def ease_close(t):
    return cubic_bezier(0.30, 0.0, 0.10, 1.0, t)


OPEN_AT = {"tl": 2.5, "tr": 3.0, "br": 3.5, "bl": 4.0}
CLOSE_AT = {"br": 13.0, "bl": 13.5, "tl": 14.0, "tr": 14.5}


def motion_state(frame):
    t = (frame - 1) / FPS
    rot = 180.0 * ease_rot((t - 5.0) / 9.5)
    off = {}
    for k in OPEN_AT:
        off[k] = 3.5 * (ease_open((t - OPEN_AT[k]) / 2.5) - ease_close((t - CLOSE_AT[k]) / 2.5))
    lantern = 1.0 + 0.10 * math.sin(2 * math.pi * (t - 3.0) / 6.0)
    dev = (1 - math.cos(2 * math.pi * t / 18.0)) / 2
    return {"t": t, "rot_deg": rot, "offset_cm": off, "lantern": lantern, "cam_dev": dev,
            "open_frac": sum(off.values()) / (4 * 3.5)}


# ----------------------------------------------------------------------------- geometria (igual ao v2)
STATIONS = {
    "tl": {"path": "corner_tl", "mesh": "tl", "rot": 0.0, "diag": (-1, 1), "glazed": True, "name": "salao"},
    "tr": {"path": "corner_tr", "mesh": "tr", "rot": 0.0, "diag": (1, 1), "glazed": False, "name": "cozinha"},
    "br": {"path": "corner_br", "mesh": "tl", "rot": math.pi, "diag": (1, -1), "glazed": True, "name": "entrega"},
    "bl": {"path": "corner_bl", "mesh": "tr", "rot": math.pi, "diag": (-1, -1), "glazed": False, "name": "caixa"},
}
H_ST = look_A.H_ST
RING_R0, RING_R1 = look_A.RING_R0, look_A.RING_R1
RING_Z0, RING_Z1 = 1.5, 2.0
SLOT_CLEAR_R, SLOT_CLEAR_Z = 0.05, 0.03
BEVEL = {True: (0.38, 8, 0.5), False: (0.30, 6, 0.5)}


def svg2w(x, y):
    return ((x - 24.0) * CM, -(y - 24.0) * CM)


def polygon_ccw(pts):
    a = markgeo.signed_area(pts)
    return pts if a > 0 else list(reversed(pts))


def mesh_from(name, verts, faces):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.validate(clean_customdata=False)
    me.update()
    return me


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def prism(name, pts_w, z0, z1):
    pts = polygon_ccw(pts_w)
    n = len(pts)
    verts = [(x, y, z0) for x, y in pts] + [(x, y, z1) for x, y in pts]
    faces = [list(reversed(range(n))), list(range(n, 2 * n))]
    for i in range(n):
        j = (i + 1) % n
        faces.append([i, j, n + j, n + i])
    return mesh_from(name, verts, faces)


def annulus(name, r0, r1, z0, z1, a0, a1, seg):
    full = abs((a1 - a0) - 2 * math.pi) < 1e-9
    m = seg if full else seg + 1
    verts = []
    for i in range(m):
        a = a0 + (a1 - a0) * i / seg
        c, s = math.cos(a), math.sin(a)
        for r, z in ((r0, z0), (r1, z0), (r1, z1), (r0, z1)):
            verts.append((r * c, r * s, z))
    faces = []
    for i in range(seg):
        j = (i + 1) % m if full else i + 1
        for k in range(4):
            k2 = (k + 1) % 4
            faces.append([i * 4 + k, j * 4 + k, j * 4 + k2, i * 4 + k2])
    if not full:
        faces.append([0, 1, 2, 3])
        e = (m - 1) * 4
        faces.append([e, e + 3, e + 2, e + 1])
    return mesh_from(name, verts, faces)


def recalc_normals(me):
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()


def revolve(name, prof, a0, a1, seg):
    n = len(prof)
    verts = []
    for i in range(seg + 1):
        a = a0 + (a1 - a0) * i / seg
        c, s = math.cos(a), math.sin(a)
        for r, z in prof:
            verts.append((r * c * CM, r * s * CM, z * CM))
    faces = []
    for i in range(seg):
        for k in range(n):
            k2 = (k + 1) % n
            faces.append([i * n + k, (i + 1) * n + k, (i + 1) * n + k2, i * n + k2])
    faces.append(list(range(n)))
    e = seg * n
    faces.append([e + k for k in range(n)])
    me = mesh_from(name, verts, faces)
    recalc_normals(me)
    return me


def apply_mod(obj, mod):
    with bpy.context.temp_override(object=obj, active_object=obj, selected_objects=[obj],
                                   selected_editable_objects=[obj]):
        bpy.ops.object.modifier_apply(modifier=mod.name)


def flatten_top_normals(me, z_top=None):
    """Rodada 4: o topo e UM n-gono de ~315 vertices; o harden_normals deixa as normais dos cantos da borda tortas
    3-4,6 graus, e o Cycles interpola isso por leques de triangulos que cruzam a face inteira. Num espelho, 1 grau de
    normal = 3,5 cm no cartao a 1 m: era isso que entortava a faixa em "algodao" e mancha vertical. Fixa as normais
    de canto do topo (e do pe) em +-Z exatos; o resto das normais customizadas fica como o chanfro deixou."""
    n = len(me.loops)
    cn = np.empty(n * 3)
    me.corner_normals.foreach_get("vector", cn)
    cn = cn.reshape(n, 3)
    pn = np.empty(len(me.polygons) * 3)
    me.polygons.foreach_get("normal", pn)
    pn = pn.reshape(-1, 3)
    pc = np.empty(len(me.polygons) * 3)
    me.polygons.foreach_get("center", pc)
    pc = pc.reshape(-1, 3)
    zt = (H_ST * CM) if z_top is None else z_top
    for p in me.polygons:
        i = p.index
        if pn[i, 2] > 0.9999 and abs(pc[i, 2] - zt) < 1e-5:
            cn[p.loop_start:p.loop_start + p.loop_total] = (0.0, 0.0, 1.0)
        elif pn[i, 2] < -0.9999 and abs(pc[i, 2]) < 1e-5:
            cn[p.loop_start:p.loop_start + p.loop_total] = (0.0, 0.0, -1.0)
    me.normals_split_custom_set(cn.tolist())


def build_station_mesh(key):
    """Estacao extrudada do path exato, fenda booleana do anel, chanfro arredondado por peso de aresta,
    atributos de ponto edge_d / notch_d (cm) usados pelos materiais do look_A."""
    glazed = STATIONS[key]["glazed"]
    bevel_cm, segments, profile = BEVEL[glazed]
    d = markgeo.PATHS[STATIONS[key]["path"]][0]
    pts_svg, arcs = markgeo.outline(d, seg_big=40, seg_small=10)
    pts_w = [svg2w(x, y) for x, y in pts_svg]
    me = prism("st_" + key, pts_w, 0.0, H_ST * CM)
    ob = link(bpy.data.objects.new("tmp_" + key, me))
    cut_me = annulus("cut_" + key, (RING_R0 - SLOT_CLEAR_R) * CM, (RING_R1 + SLOT_CLEAR_R) * CM,
                     (RING_Z0 - SLOT_CLEAR_Z) * CM, (RING_Z1 + SLOT_CLEAR_Z) * CM, 0, 2 * math.pi, 512)
    cut = link(bpy.data.objects.new("cut_" + key, cut_me))
    mod = ob.modifiers.new("slot", "BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.solver = "EXACT"
    mod.object = cut
    apply_mod(ob, mod)
    bpy.data.objects.remove(cut)
    bpy.data.meshes.remove(cut_me)
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(me)
    bw = bm.edges.layers.float.get("bevel_weight_edge") or bm.edges.layers.float.new("bevel_weight_edge")
    bws = bm.edges.layers.float.get("bw_slot") or bm.edges.layers.float.new("bw_slot")
    rs = (RING_R0 - 0.2, RING_R1 + 0.2)
    for e in bm.edges:
        if len(e.link_faces) != 2:
            continue
        if e.calc_face_angle(0.0) < math.radians(30):
            continue
        in_slot = True
        bottom = True
        for v in e.verts:
            z = v.co.z / CM
            r = math.hypot(v.co.x, v.co.y) / CM
            if not (RING_Z0 - 0.2 < z < RING_Z1 + 0.2 and rs[0] < r < rs[1]):
                in_slot = False
            if z > 0.01:
                bottom = False
        # rodada 4: a fenda tem chanfro PROPRIO (passe 1, clamp ligado, 0,95 mm, 3 segmentos). No passe unico
        # sem clamp, as arestas de 1 mm da boca da fenda cruzavam o raio 0,5 do entalhe e deixavam uma rebarba de
        # 0,58 mm (32-36 vertices em r 12,2-12,29, z 1,47-2,03) que pegava especular e piscava no repouso.
        e[bw] = 0.0 if in_slot else ((1.1 / (bevel_cm * 10)) if bottom else 1.0)
        e[bws] = 1.0 if in_slot else 0.0
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()
    b1 = ob.modifiers.new("bevel_fenda", "BEVEL")
    b1.limit_method = "WEIGHT"
    b1.edge_weight = "bw_slot"
    b1.width = 0.095 * CM
    b1.segments = 3
    b1.profile = 0.5
    b1.harden_normals = True
    b1.use_clamp_overlap = True     # so a fenda: medido 0 vertices fora do contorno do SVG (antes 32-36 a 0,58 mm)
    b1.miter_outer = "MITER_ARC"
    apply_mod(ob, b1)
    bev = ob.modifiers.new("bevel", "BEVEL")
    bev.limit_method = "WEIGHT"
    bev.edge_weight = "bevel_weight_edge"
    bev.width = bevel_cm * CM
    bev.segments = segments
    bev.profile = profile
    bev.harden_normals = True
    bev.use_clamp_overlap = False
    bev.miter_outer = "MITER_ARC"
    apply_mod(ob, bev)
    flatten_top_normals(me)
    n = len(me.vertices)
    co = np.empty(n * 3)
    me.vertices.foreach_get("co", co)
    co = co.reshape(n, 3)
    sx = co[:, 0] / CM + 24.0
    sy = -co[:, 1] / CM + 24.0
    sz = co[:, 2] / CM
    P = np.array(pts_svg)
    segs = np.hstack([P, np.roll(P, -1, axis=0)])
    d2 = look_A.seg_dist(sx, sy, segs)
    area = markgeo.signed_area(pts_svg)
    corners = []
    m = len(pts_svg)
    for i in range(m):
        a, b, c = P[i - 1], P[i], P[(i + 1) % m]
        e1, e2 = b - a, c - b
        cr = e1[0] * e2[1] - e1[1] * e2[0]
        turn = math.atan2(cr, float(np.dot(e1, e2)))
        if abs(turn) > math.radians(30) and np.sign(cr) == np.sign(area):
            corners.append(b)
    corners = np.array(corners)
    dc = np.sqrt((sx[:, None] - corners[:, 0]) ** 2 + (sy[:, None] - corners[:, 1]) ** 2).min(axis=1)
    dtop = np.sqrt(d2 ** 2 + (H_ST - sz) ** 2)
    edge_d = np.minimum(dtop, dc)
    small = [a for a in arcs if a[2] < 1.0]
    cx, cy, r = small[0]
    notch_d = np.maximum(0.0, np.hypot(sx - cx, sy - cy) - r)
    for nm, arr in (("edge_d", edge_d), ("notch_d", notch_d)):
        at = me.attributes.new(nm, "FLOAT", "POINT")
        at.data.foreach_set("value", arr.astype(np.float32))
    bpy.data.objects.remove(ob)
    me.materials.clear()
    for poly in me.polygons:
        poly.material_index = 0
    return me, {"verts": n}


RING_CROWN = 0.10   # cm (rodada 4; rodada 3: 0,025)


def ring_profile():
    r0, r1, z0, z1 = RING_R0, RING_R1, RING_Z0, RING_Z1
    rc, crown, r_mid, gw, gd = 0.03, RING_CROWN, 11.5, 0.035, 0.0
    # rodada 4: coroa de 1 mm (era 0,25 mm) com o pico na MESMA altura (2,025 cm, abaixo do teto da fenda 2,03):
    # num topo quase plano a tira de espelho acendia a faixa INTEIRA (anel claro "de ouro"); com a coroa, so uma
    # linha fina da secao satisfaz o espelho -> estria de ~1-2 px que corre o anel e so fecha com as juntas fechadas
    z1 = z1 + 0.025 - crown
    pts = []

    def arc(cx, cz, a0, a1, n=4):
        for i in range(n + 1):
            a = math.radians(a0 + (a1 - a0) * i / n)
            pts.append((cx + rc * math.cos(a), cz + rc * math.sin(a)))

    arc(r0 + rc, z0 + rc, 180, 270)
    arc(r1 - rc, z0 + rc, 270, 360)
    arc(r1 - rc, z1 - rc, 0, 90)
    n = 96
    for i in range(1, n):
        rr = (r1 - rc) - ((r1 - rc) - (r0 + rc)) * i / n
        tt = ((r1 - rc) - rr) / ((r1 - rc) - (r0 + rc))
        zz = z1 + crown * math.sin(math.pi * tt)
        dg = abs(rr - r_mid)
        if dg < gw:
            zz -= gd * 0.5 * (1 + math.cos(math.pi * dg / gw))
        pts.append((rr, zz))
    arc(r0 + rc, z1 - rc, 90, 180)
    out = [pts[0]]
    for p in pts[1:]:
        if abs(p[0] - out[-1][0]) > 1e-7 or abs(p[1] - out[-1][1]) > 1e-7:
            out.append(p)
    if abs(out[0][0] - out[-1][0]) < 1e-7 and abs(out[0][1] - out[-1][1]) < 1e-7:
        out.pop()
    return out


def build_ring_mesh(key):
    a0, a1 = {"tl": (math.pi / 2, math.pi), "tr": (0.0, math.pi / 2)}[key]
    half_joint = 0.03 / 11.5
    me = revolve("ring_" + key, ring_profile(), a0 + half_joint, a1 - half_joint, 220)
    ob = link(bpy.data.objects.new("tmpring_" + key, me))
    me.shade_smooth()
    bev = ob.modifiers.new("bevel", "BEVEL")
    bev.limit_method = "ANGLE"
    bev.angle_limit = math.radians(60)
    bev.width = 0.035 * CM
    bev.segments = 2
    bev.harden_normals = True
    bev.use_clamp_overlap = False
    apply_mod(ob, bev)
    bpy.data.objects.remove(ob)
    return me


# ----------------------------------------------------------------------------- cena
def build_scene(frame, cfg, el_base=64.0):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.unit_settings.system = "METRIC"
    sc.unit_settings.scale_length = 1.0
    sc.render.fps = FPS
    sc.frame_start, sc.frame_end = 1, 540
    sc.frame_current = frame
    st = motion_state(frame)
    meshes, rings = {}, {}
    for key in ("tl", "tr"):
        meshes[key], _ = build_station_mesh(key)
        rings[key] = build_ring_mesh(key)
    th = math.radians(st["rot_deg"])
    Rz = Matrix.Rotation(-th, 4, "Z")
    stations, ringobs = {}, {}
    for key, sd in STATIONS.items():
        ob = link(bpy.data.objects.new("estacao_" + sd["name"], meshes[sd["mesh"]]))
        d = Vector((sd["diag"][0], sd["diag"][1], 0.0)).normalized() * (st["offset_cm"][key] * CM)
        loc = Rz @ d
        ob.location = (loc.x, loc.y, 0.00005)
        ob.rotation_euler = (0.0, 0.0, sd["rot"] - th)
        ob["svg_path_id"] = sd["path"]
        ob["svg_opacity"] = markgeo.PATHS[sd["path"]][1]
        ob["station"] = sd["name"]
        ob["role"] = "MARK"
        r = link(bpy.data.objects.new("anel_" + sd["name"], rings[sd["mesh"]]))
        r.parent = ob
        r["role"] = "RING"
        stations[key], ringobs[key] = ob, r
    c = look_A.cfg_merge(cfg)
    dot = link(bpy.data.objects.new("ponto_mesa", look_A.build_dot_mesh(c["dot"])))
    dot["role"] = "TABLE"
    cd = bpy.data.cameras.new("cam")
    cd.lens = 85.0
    cd.sensor_width = 36.0
    cd.sensor_fit = "HORIZONTAL"
    cd.shift_x = -0.08
    cd.shift_y = 0.03
    cd.clip_start = 0.05
    cd.clip_end = 20.0
    cam = link(bpy.data.objects.new("camera", cd))
    tgt_top = Vector((0.0, 0.0, look_A.CAM_TGT_Z))
    az, el, dist = look_A.camera_pose(st["cam_dev"], el_base)
    cam.location = look_A.sph(az, el, dist, tgt_top)
    cam.rotation_euler = (tgt_top - cam.location).to_track_quat("-Z", "Y").to_euler()
    cd.dof.use_dof = True
    H_DOT = look_A.DOT_VARIANTS[c["dot"]]["H"]
    cd.dof.focus_distance = (Vector((0, 0, H_DOT * CM)) - cam.location).length
    cd.dof.aperture_fstop = 4.5
    cd.dof.aperture_blades = 9
    cam["role"] = "CAMERA"
    sc.camera = cam
    objs = {"stations": stations, "rings": ringobs, "dot": dot, "camera": cam, "floor": None}
    look = look_A.apply_look(sc, objs, cfg, el_base)
    drv = look_A.drive(look, st["open_frac"], st["lantern"])
    return {"state": st, "objs": objs, "look": look, "cam": cam, "drive": drv, "dot_h": H_DOT}


def render_mask(sc, info, path):
    """Passe de medicao (indice + normais), 1 amostra, filtro caixa, sem DOF, EXR linear."""
    vl = sc.view_layers[0]
    vl.material_override = look_A.mat_mask()
    cy = sc.cycles
    cy.samples = 1
    cy.use_adaptive_sampling = False
    cy.use_denoising = False
    cy.max_bounces = 0
    cy.filter_width = 0.01
    info["cam"].data.dof.use_dof = False
    ims = sc.render.image_settings
    ims.file_format = "OPEN_EXR"
    ims.color_depth = "32"
    ims.color_mode = "RGB"
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    a = a.reshape(h, w, 4)[::-1, :, :3].astype(np.float64)
    idx = np.floor(a[..., 0]).astype(int)
    frac = a[..., 0] - idx
    nx = np.clip((frac - 0.25) / 0.5, 0, 1) * 2 - 1
    nz = a[..., 1] * 2 - 1
    ny = a[..., 2] * 2 - 1
    return idx, nx, ny, nz


def screen_meta(sc, info, res):
    """Projecoes de tela que o medidor usa (fora do Blender): direcao do key, centro do ponto,
    janela das 6 h (vazamento), direcoes para o centro por estacao."""
    cam = info["cam"]
    c = info["look"]["cfg"]
    st = info["state"]

    def scr(wp):
        co = world_to_camera_view(sc, cam, Vector(wp))
        return [co.x * res, (1 - co.y) * res]

    z = look_A.CAM_TGT_Z
    kpos = look_A.sph(math.radians(c["key_az"]), math.radians(c["key_el"]), c["key_dist"])
    k0, k1 = np.array(scr((0, 0, z))), np.array(scr((kpos.x, kpos.y, z)))
    kd = (k1 - k0) / max(np.linalg.norm(k1 - k0), 1e-9)
    th = math.radians(st["rot_deg"])
    Rz = Matrix.Rotation(-th, 4, "Z")
    six = Rz @ Vector((0.0, -0.135, 0.0))
    six_r = 0.012
    six_px = scr((six.x, six.y, 0.0))
    six_px_r = abs(scr((six.x + six_r, six.y, 0.0))[0] - six_px[0])
    inward = {}
    for k, sd in STATIONS.items():
        dvec = Rz @ Vector((-sd["diag"][0], -sd["diag"][1], 0.0)).normalized()
        inward[k] = [dvec.x, dvec.y]
    return {"res": res, "key_dir_px": kd.tolist(), "dot_center_px": scr((0, 0, info["dot_h"] * CM)),
            "mark_center_px": scr((0, 0, z)), "six_oclock_px": six_px, "six_oclock_r_px": six_px_r,
            "inward": inward, "rot_deg": st["rot_deg"], "open_frac": st["open_frac"], "frame": sc.frame_current,
            "dot_variant": c["dot"], "leak_energy": info["drive"]["leak"], "lantern_energy": info["drive"]["lantern"],
            "breath": st["lantern"]}


def save_mask_npz(path, mask, meta):
    idx, nx, ny, nz = mask
    q = lambda a: np.clip(np.round(a * 127), -127, 127).astype(np.int8)  # noqa: E731
    np.savez_compressed(path, idx=idx.astype(np.uint8), nx=q(nx), ny=q(ny), nz=q(nz), meta=json.dumps(meta))


# ----------------------------------------------------------------------------- principal
def main():
    a = parse_args()
    t0 = time.time()
    cfg = {}
    for kv in (s for s in a.lights.split(",") if s):
        k, v = kv.split("=")
        try:
            cfg[k] = float(v)
        except ValueError:
            cfg[k] = v
    if a.dot:
        cfg["dot"] = a.dot
    if a.exposure is not None:
        cfg["exposure"] = a.exposure
    if a.look:
        cfg["look"] = a.look
    info = build_scene(a.frame, cfg, a.el)
    sc = bpy.context.scene
    c = info["look"]["cfg"]
    dev = look_A.configure_render(sc, a.res, a.samples, c["exposure"], c["look"])
    if c.get("prefilter"):
        sc.cycles.denoising_prefilter = str(c["prefilter"])
    if float(c.get("denoise", 1)) == 0:
        sc.cycles.use_denoising = False
    if float(c.get("fstop", 0)) > 0:
        info["cam"].data.dof.aperture_fstop = float(c["fstop"])
    build_s = time.time() - t0
    out = os.path.abspath(a.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    if a.blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(a.blend), compress=True)
    report = {"frame": a.frame, "state": info["state"], "device": dev, "build_s": round(build_s, 2),
              "res": a.res, "samples": a.samples, "cfg_overrides": cfg, "drive": info["drive"],
              "card_pos": [round(v, 3) for v in info["look"]["card_pos"]], "dot": c["dot"]}
    if a.no_render:
        print("PRANCHA_A3", json.dumps(report, indent=1))
        return
    base = os.path.splitext(out)[0]
    aux_dir = os.path.join(ROOT, "render", "A-v3")
    os.makedirs(aux_dir, exist_ok=True)
    aux = os.path.join(aux_dir, os.path.basename(base))   # mascara e recibo ficam fora de prancha/
    raw = aux + ".raw16.png"
    sc.render.filepath = raw
    mask = None
    acquire()
    try:
        tr = time.time()
        bpy.ops.render.render(write_still=True)
        render_s = time.time() - tr
        if not a.no_mask:
            mask = render_mask(sc, info, aux + ".mask.exr")
    finally:
        release()
    import OpenImageIO as oiio
    rgb = oiio.ImageBuf(raw).get_pixels(oiio.FLOAT)[..., :3].astype(np.float64)
    graded = look_A.grade_srgb(rgb, vig_left=float(c["vig_left"]) if "vig_left" in c else None)
    q8 = look_A.quantize8(graded)
    spec = oiio.ImageSpec(q8.shape[1], q8.shape[0], 3, oiio.UINT8)
    ob = oiio.ImageBuf(spec)
    ob.set_pixels(oiio.ROI(), q8)
    ob.write(out)
    for p in (raw, aux + ".mask.exr"):
        try:
            os.remove(p)
        except OSError:
            pass
    report["render_s"] = round(render_s, 2)
    if mask is not None:
        meta = screen_meta(sc, info, a.res)
        save_mask_npz(aux + ".mask.npz", mask, meta)
        import medir_A_v3
        report["measure"] = medir_A_v3.measure(out, aux + ".mask.npz", baseline=a.baseline, rest=a.rest_mask)
    if not a.no_login:
        import folhas_A_v3
        pref = a.login or base + "-login"
        report["login"] = {}
        for sz in a.login_sizes.split(","):
            W, H = (int(v) for v in sz.lower().split("x"))
            p = pref + ("" if (W, H) == (1920, 1080) else "-%dx%d" % (W, H)) + ".png"
            report["login"][sz] = folhas_A_v3.login_composite(q8.astype(np.float64) / 255.0, p, W, H)
    report["total_s"] = round(time.time() - t0, 2)
    txt = json.dumps(report, indent=1, ensure_ascii=False)
    print("PRANCHA_A3", txt)
    with open(aux + ".json", "w", encoding="utf-8") as fh:
        fh.write(txt)


if __name__ == "__main__":
    main()
