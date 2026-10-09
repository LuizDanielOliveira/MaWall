"""Prancha de escolha, conceito A (Giro): style frame construído do zero e renderizado.

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --factory-startup \
      --python art/login-motion-mark/scripts/prancha_A.py -- \
      --out art/login-motion-mark/prancha/A-giro.png --res 1440 --samples 256 --frame 181

Quadro 181 = 6,0 s = SF2 (Abertura). Quadro 1 = SF1 (repouso / pôster).
Determinístico: sem aleatório solto, toda textura é procedural em coordenadas de objeto, gêmeos
180° compartilham a mesma malha (01 §3.10). Geometria exata de scripts/markgeo.py.
Escala: 1 unidade do SVG = 1 cm.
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
import markgeo  # noqa: E402

CM = 0.01
FPS = 30
LOCK = os.path.join(ROOT, ".gpu.lock")
LIGHT_SCALE = 2.0 ** -3.9   # potências calibradas para exposição 0 (topo do sup-esq ~ #C33C18 no SF1)


# ----------------------------------------------------------------------------- trava da GPU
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
    p.add_argument("--out", default=os.path.join(ROOT, "prancha", "A-giro.png"))
    p.add_argument("--res", type=int, default=1440)
    p.add_argument("--samples", type=int, default=256)
    p.add_argument("--frame", type=int, default=181)
    p.add_argument("--login", default=None, help="saída do composto do login (padrão: <out>-login.png)")
    p.add_argument("--no-login", action="store_true")
    p.add_argument("--blend", default=os.path.join(ROOT, "prancha", "A.blend"))
    p.add_argument("--no-blend", action="store_true")
    p.add_argument("--no-render", action="store_true")
    p.add_argument("--exposure", type=float, default=None)
    p.add_argument("--report", default=None, help="grava o recibo JSON (medições) neste caminho")
    p.add_argument("--look", default="AgX - Medium High Contrast")
    p.add_argument("--zoom", default="", help="câmera macro de inspeção (SF5): tl | tr")
    p.add_argument("--lights", default="", help="escalas de depuração, ex.: key=1,rim=0,lan=1,emit=1")
    return p.parse_args(argv)


# ----------------------------------------------------------------------------- cor
def srgb_to_lin(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def lin_to_srgb(c):
    c = np.clip(np.asarray(c, dtype=np.float64), 0.0, None)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)


def hexlin(h, a=1.0):
    h = h.lstrip("#")
    rgb = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    lin = srgb_to_lin(rgb)
    return (float(lin[0]), float(lin[1]), float(lin[2]), a)


def to_hex(rgb01):
    v = np.clip(np.round(np.asarray(rgb01) * 255), 0, 255).astype(int)
    return "#%02X%02X%02X" % tuple(v[:3])


# ----------------------------------------------------------------------------- movimento (01 §3.6-3.7)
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


OPEN_AT = {"tl": 2.5, "tr": 3.0, "br": 3.5, "bl": 4.0}       # salão, cozinha, entrega, caixa
CLOSE_AT = {"br": 13.0, "bl": 13.5, "tl": 14.0, "tr": 14.5}  # quem ocupa sup-esq, sup-dir, inf-dir, inf-esq


def motion_state(frame):
    t = (frame - 1) / FPS
    rot = 180.0 * ease_rot((t - 5.0) / 9.5)
    off = {}
    for k in OPEN_AT:
        off[k] = 3.5 * (ease_open((t - OPEN_AT[k]) / 2.5) - ease_close((t - CLOSE_AT[k]) / 2.5))
    lantern = 1.0 + 0.10 * math.sin(2 * math.pi * (t - 3.0) / 6.0)
    dev = (1 - math.cos(2 * math.pi * t / 18.0)) / 2
    return {"t": t, "rot_deg": rot, "offset_cm": off, "lantern": lantern, "cam_dev": dev}


# ----------------------------------------------------------------------------- geometria
STATIONS = {
    # chave: path do SVG, malha (gêmeos 180°), rotação base, diagonal de abertura, acabamento
    "tl": {"path": "corner_tl", "mesh": "tl", "rot": 0.0, "diag": (-1, 1), "glazed": True, "name": "salao"},
    "tr": {"path": "corner_tr", "mesh": "tr", "rot": 0.0, "diag": (1, 1), "glazed": False, "name": "cozinha"},
    "br": {"path": "corner_br", "mesh": "tl", "rot": math.pi, "diag": (1, -1), "glazed": True, "name": "entrega"},
    "bl": {"path": "corner_bl", "mesh": "tr", "rot": math.pi, "diag": (-1, -1), "glazed": False, "name": "caixa"},
}
H_ST = 3.5          # cm, altura das estações
H_DOT = 4.5         # cm
RING_R0, RING_R1 = 10.75, 12.25
RING_Z0, RING_Z1 = 1.5, 2.0
SLOT_CLEAR_R, SLOT_CLEAR_Z = 0.05, 0.03   # cm (0,5 mm radial, 0,3 mm vertical)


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
    """Setor de coroa (a0..a1 em rad, sentido anti-horário visto de cima). Fechado se a1-a0 == 2pi."""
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
            faces.append([i * 4 + k, j * 4 + k, j * 4 + k2, i * 4 + k2])   # normais para fora
    if not full:
        faces.append([0, 1, 2, 3])
        e = (m - 1) * 4
        faces.append([e, e + 3, e + 2, e + 1])
    me = mesh_from(name, verts, faces)
    return me


def apply_mod(obj, mod):
    with bpy.context.temp_override(object=obj, active_object=obj, selected_objects=[obj],
                                   selected_editable_objects=[obj]):
        bpy.ops.object.modifier_apply(modifier=mod.name)


def seg_dist(px, py, segs):
    ax, ay, bx, by = segs[:, 0], segs[:, 1], segs[:, 2], segs[:, 3]
    vx, vy = bx - ax, by - ay
    L = np.maximum(vx * vx + vy * vy, 1e-12)
    t = ((px[:, None] - ax) * vx + (py[:, None] - ay) * vy) / L
    t = np.clip(t, 0.0, 1.0)
    qx, qy = ax + t * vx, ay + t * vy
    return np.sqrt((px[:, None] - qx) ** 2 + (py[:, None] - qy) ** 2).min(axis=1)


def build_station_mesh(key, bevel_cm):
    d = markgeo.PATHS[STATIONS[key]["path"]][0]
    pts_svg, arcs = markgeo.outline(d, seg_big=32, seg_small=8)
    pts_w = [svg2w(x, y) for x, y in pts_svg]
    me = prism("st_" + key, pts_w, 0.0, H_ST * CM)
    ob = link(bpy.data.objects.new("tmp_" + key, me))
    # fenda exata por onde o anel corre (booleana aplicada no build, 02 §7.1)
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
    # pesos de chanfro: contorno 1, bordas da fenda 0,25
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(me)
    bw = bm.edges.layers.float.get("bevel_weight_edge") or bm.edges.layers.float.new("bevel_weight_edge")
    rs = (RING_R0 - 0.2, RING_R1 + 0.2)
    for e in bm.edges:
        if len(e.link_faces) != 2:
            continue
        ang = e.calc_face_angle(0.0)
        if ang < math.radians(30):
            continue
        in_slot = True
        for v in e.verts:
            z = v.co.z / CM
            r = math.hypot(v.co.x, v.co.y) / CM
            if not (RING_Z0 - 0.2 < z < RING_Z1 + 0.2 and rs[0] < r < rs[1]):
                in_slot = False
        e[bw] = 0.25 if in_slot else 1.0
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()
    bev = ob.modifiers.new("bevel", "BEVEL")
    bev.limit_method = "WEIGHT"
    bev.width = bevel_cm * CM
    bev.segments = 3
    bev.profile = 0.5
    bev.harden_normals = True
    bev.use_clamp_overlap = False  # o clamp é global: as arestas de 1 mm da fenda zeravam o chanfro
    bev.miter_outer = "MITER_ARC"
    apply_mod(ob, bev)
    # atributos para o shader: distância às arestas vivas originais (quebra do esmalte),
    # distância ao canto côncavo do entalhe (poça). Em cm.
    n = len(me.vertices)
    co = np.empty(n * 3)
    me.vertices.foreach_get("co", co)
    co = co.reshape(n, 3)
    sx = co[:, 0] / CM + 24.0
    sy = -co[:, 1] / CM + 24.0
    sz = co[:, 2] / CM
    P = np.array(pts_svg)
    segs = np.hstack([P, np.roll(P, -1, axis=0)])
    d2 = seg_dist(sx, sy, segs)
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
    me.materials.clear()   # a booleana deixa um slot vazio herdado do cortador
    for poly in me.polygons:
        poly.material_index = 0
    return me, {"corners": corners.tolist(), "notch_center": (cx, cy), "verts": n}


def build_ring_mesh(key):
    # quarto do anel que a estação carrega: tl 90°->180°, tr 0°->90° (y para cima)
    a0, a1 = {"tl": (math.pi / 2, math.pi), "tr": (0.0, math.pi / 2)}[key]
    half_joint = (0.0075 / 11.5)   # junta de 0,15 mm
    me = annulus("ring_" + key, RING_R0 * CM, RING_R1 * CM, RING_Z0 * CM, RING_Z1 * CM,
                 a0 + half_joint, a1 - half_joint, 160)
    ob = link(bpy.data.objects.new("tmpring_" + key, me))
    me.shade_smooth()
    bev = ob.modifiers.new("bevel", "BEVEL")
    bev.limit_method = "ANGLE"
    bev.angle_limit = math.radians(30)
    bev.width = 0.08 * CM
    bev.segments = 3
    bev.profile = 0.5
    bev.harden_normals = True
    bev.use_clamp_overlap = False  # o clamp é global: as arestas de 1 mm da fenda zeravam o chanfro
    apply_mod(ob, bev)
    bpy.data.objects.remove(ob)
    inset = 0.03 / 11.5
    fil = annulus("fil_" + key, 11.4 * CM, 11.6 * CM, 1.72 * CM, 1.78 * CM, a0 + inset, a1 - inset, 160)
    fil.shade_smooth()
    return me, fil


def build_dot_mesh():
    """Torneado: cúpula baixa 0,8 cm, borda r 1,2 cm, pé com arredondado de 1,5 mm (01 §1 A)."""
    R, H, h, rf, rfoot = 5.5, H_DOT, 0.8, 1.2, 0.15
    base = H - h

    def ztop(r):
        return base + h * (1 - (r / R) ** 2)

    cr = R - rf
    lo, hi = base - 3.0, base + 1.0
    rs = np.linspace(0, R, 4000)
    zs = base + h * (1 - (rs / R) ** 2)
    for _ in range(80):
        cz = (lo + hi) / 2
        dist = np.min(np.hypot(rs - cr, zs - cz))
        if dist > rf:
            lo = cz
        else:
            hi = cz
    cz = (lo + hi) / 2
    k = int(np.argmin(np.hypot(rs - cr, zs - cz)))
    rt = rs[k]
    prof = []
    for i in range(48):
        r = rt * i / 47
        prof.append((r, ztop(r)))
    a_start = math.atan2(ztop(rt) - cz, rt - cr)
    for i in range(1, 29):
        a = a_start + (0 - a_start) * i / 28
        prof.append((cr + rf * math.cos(a), cz + rf * math.sin(a)))
    for i in range(1, 15):
        z = cz + (rfoot - cz) * i / 14
        prof.append((R, z))
    for i in range(1, 9):
        a = -math.pi / 2 * i / 8
        prof.append((R - rfoot + rfoot * math.cos(a), rfoot + rfoot * math.sin(a)))
    prof.append((0.0, 0.0))
    seg = 192
    verts = [(0.0, 0.0, prof[0][1] * CM)]
    ring_profile = prof[1:-1]
    for j in range(seg):
        a = 2 * math.pi * j / seg
        c, s = math.cos(a), math.sin(a)
        for r, z in ring_profile:
            verts.append((r * c * CM, r * s * CM, z * CM))
    verts.append((0.0, 0.0, 0.0))
    nr = len(ring_profile)
    faces = []
    top, bot = 0, len(verts) - 1
    for j in range(seg):
        j2 = (j + 1) % seg
        a0, b0 = 1 + j * nr, 1 + j2 * nr
        faces.append([top, a0, b0])
        for i in range(nr - 1):
            faces.append([a0 + i, a0 + i + 1, b0 + i + 1, b0 + i])
        faces.append([a0 + nr - 1, bot, b0 + nr - 1])
    me = mesh_from("dot", verts, faces)
    me.shade_smooth()
    return me


# ----------------------------------------------------------------------------- imagens geradas (sem download)
def raster_polys(polys, x0, x1, y0, y1, w, h, ss=3):
    """Máscara anti-serrilhada (polígonos em coordenadas arbitrárias; linha 0 = y0)."""
    xs = x0 + (np.arange(w * ss) + 0.5) / (w * ss) * (x1 - x0)
    ys = y0 + (np.arange(h * ss) + 0.5) / (h * ss) * (y1 - y0)
    X, Y = np.meshgrid(xs, ys)
    inside = np.zeros(X.shape, dtype=bool)
    for pts in polys:
        P = np.asarray(pts)
        ins = np.zeros(X.shape, dtype=bool)
        n = len(P)
        for i in range(n):
            xa, ya = P[i]
            xb, yb = P[(i + 1) % n]
            if ya == yb:
                continue
            cond = (ya > Y) != (yb > Y)
            xi = xa + (Y - ya) * (xb - xa) / (yb - ya)
            ins ^= cond & (X < xi)
        inside |= ins
    return inside.reshape(h, ss, w, ss).mean(axis=(1, 3))


def blur(img, sigma):
    if sigma <= 0:
        return img
    r = int(math.ceil(sigma * 3))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    out = np.apply_along_axis(lambda m: np.convolve(np.pad(m, r, mode="edge"), k, mode="valid"), 0, img)
    out = np.apply_along_axis(lambda m: np.convolve(np.pad(m, r, mode="edge"), k, mode="valid"), 1, out)
    return out


def make_image(name, arr):
    h, w = arr.shape
    img = bpy.data.images.new(name, w, h, alpha=False, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"
    rgba = np.zeros((h, w, 4), dtype=np.float32)
    rgba[..., 0] = rgba[..., 1] = rgba[..., 2] = arr
    rgba[..., 3] = 1.0
    img.pixels.foreach_set(rgba.ravel())
    img.update()
    try:
        img.pack()
    except RuntimeError:
        pass
    return img


def make_stamp_image():
    """Selo de oleiro: a própria marca em baixo-relevo (cantos e ponto inteiros, anel raso)."""
    S = 256
    polys = [markgeo.outline(d)[0] for d, _ in markgeo.PATHS.values()]
    circ = [(24 + 5.5 * math.cos(a), 24 + 5.5 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 96, endpoint=False)]
    # imagem cobre x 5..43, y 5..43 (SVG); linha 0 da imagem = base = y SVG 43 (y para cima)
    full = raster_polys(polys + [circ], 5, 43, 43, 5, S, S)
    ro = [(24 + 12.25 * math.cos(a), 24 + 12.25 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 128, endpoint=False)]
    ri = [(24 + 10.75 * math.cos(a), 24 + 10.75 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 128, endpoint=False)]
    ring = raster_polys([ro], 5, 43, 43, 5, S, S) - raster_polys([ri], 5, 43, 43, 5, S, S)
    ring = np.clip(ring - full, 0, 1)
    arr = np.clip(full + 0.5 * ring, 0, 1)
    return make_image("stamp_mark", blur(arr, 1.6))


SDF_WIN = {"tl": (-0.175, 0.040), "tr": (0.035, 0.035)}   # canto (X0, Y0) da janela de 14 cm
SDF_SIZE = 0.14


def make_sdf_image(key):
    """Distância 2D ao contorno (cm) na janela local da malha; dá ao shader o menisco e o halo do esmalte
    dentro da tampa n-gon, onde atributo por vértice não varia."""
    S = 384
    pts = markgeo.outline(markgeo.PATHS[STATIONS[key]["path"]][0], seg_big=64, seg_small=16)[0]
    P = np.array([svg2w(x, y) for x, y in pts]) / CM          # em cm, coordenadas de objeto
    X0, Y0 = SDF_WIN[key]
    xs = (X0 + (np.arange(S) + 0.5) / S * SDF_SIZE) / CM
    ys = (Y0 + (np.arange(S) + 0.5) / S * SDF_SIZE) / CM
    GX, GY = np.meshgrid(xs, ys)
    segs = np.hstack([P, np.roll(P, -1, axis=0)])
    d = seg_dist(GX.ravel(), GY.ravel(), segs).reshape(S, S)
    inside = raster_polys([P.tolist()], xs[0] - 0.5 * (xs[1] - xs[0]), xs[-1] + 0.5 * (xs[1] - xs[0]),
                          ys[0] - 0.5 * (ys[1] - ys[0]), ys[-1] + 0.5 * (ys[1] - ys[0]), S, S, ss=1) > 0.5
    sd = np.where(inside, d, -d).astype(np.float32)
    h, w = sd.shape
    img = bpy.data.images.new("sdf_" + key, w, h, alpha=False, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"
    rgba = np.zeros((h, w, 4), dtype=np.float32)
    rgba[..., 0] = rgba[..., 1] = rgba[..., 2] = sd
    rgba[..., 3] = 1.0
    img.pixels.foreach_set(rgba.ravel())
    img.update()
    try:
        img.pack()
    except RuntimeError:
        pass
    return img


def sdf_lookup(g, img, key):
    x, y, z = g.sep(g.obj)
    X0, Y0 = SDF_WIN[key]
    uv = g.comb(g.mul(g.sub(x, X0), 1.0 / SDF_SIZE), g.mul(g.sub(y, Y0), 1.0 / SDF_SIZE), 0.0)
    n = g.node("ShaderNodeTexImage", image=img, interpolation="Linear", extension="EXTEND")
    g.set(n.inputs["Vector"], uv)
    return g.sep(n.outputs["Color"])[0]


def meniscus(g, d_in, rise_m, width_cm):
    """Altura do esmalte: sobe dos 2,5 mm do chanfro até o platô em ~width_cm (curva exponencial)."""
    dd = g.math("MAXIMUM", g.sub(d_in, 0.25), 0.0)
    return g.mul(g.sub(1.0, g.math("EXPONENT", g.mul(dd, -3.0 / width_cm))), rise_m)


FP_HALF = 0.24  # m: a imagem das pegadas cobre X,Y em [-0,24; 0,24]


def make_footprint_image():
    S = 1024
    polys = []
    for key, st in STATIONS.items():
        pts = markgeo.outline(markgeo.PATHS[st["path"]][0])[0]
        polys.append([svg2w(x, y) for x, y in pts])
    mask = np.zeros((S, S))
    for pts in polys:
        mask = np.maximum(mask, raster_polys([pts], -FP_HALF, FP_HALF, -FP_HALF, FP_HALF, S, S, ss=2))
    # borda macia (~0,6 mm) e um halo de pó levíssimo em volta (~4 mm)
    soft = blur(mask, 1.3)
    halo = np.clip(blur(mask, 9.0) - mask, 0, 1)
    return make_image("footprints", np.clip(soft, 0, 1)), make_image("footprint_halo", np.clip(halo * 2.0, 0, 1))


# ----------------------------------------------------------------------------- construtor de nós
class G:
    def __init__(self, mat):
        self.mat = mat
        self.nt = mat.node_tree
        for n in list(self.nt.nodes):
            self.nt.nodes.remove(n)
        self.out = self.nt.nodes.new("ShaderNodeOutputMaterial")
        tc = self.nt.nodes.new("ShaderNodeTexCoord")
        self.obj = tc.outputs["Object"]
        self.geo = self.nt.nodes.new("ShaderNodeNewGeometry")

    def node(self, t, **kw):
        n = self.nt.nodes.new(t)
        for k, v in kw.items():
            setattr(n, k, v)
        return n

    def set(self, sock, v):
        if isinstance(v, bpy.types.NodeSocket):
            self.nt.links.new(v, sock)
        elif v is not None:
            sock.default_value = v

    def math(self, op, a, b=0.0, c=0.0, clamp=False):
        n = self.node("ShaderNodeMath", operation=op, use_clamp=clamp)
        self.set(n.inputs[0], a)
        self.set(n.inputs[1], b)
        self.set(n.inputs[2], c)
        return n.outputs[0]

    def add(self, a, b, clamp=False):
        return self.math("ADD", a, b, clamp=clamp)

    def sub(self, a, b, clamp=False):
        return self.math("SUBTRACT", a, b, clamp=clamp)

    def mul(self, a, b, clamp=False):
        return self.math("MULTIPLY", a, b, clamp=clamp)

    def mr(self, v, a, b, c=0.0, d=1.0, smooth=False):
        n = self.node("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP" if smooth else "LINEAR", clamp=True)
        self.set(n.inputs[0], v)
        n.inputs[1].default_value = a
        n.inputs[2].default_value = b
        n.inputs[3].default_value = c
        n.inputs[4].default_value = d
        return n.outputs[0]

    def mixc(self, fac, a, b, blend="MIX"):
        n = self.node("ShaderNodeMix", data_type="RGBA", blend_type=blend, clamp_factor=True)
        self.set(n.inputs[0], fac)
        self.set(n.inputs[6], a)
        self.set(n.inputs[7], b)
        return n.outputs[2]

    def mixf(self, fac, a, b):
        n = self.node("ShaderNodeMix", data_type="FLOAT", clamp_factor=True)
        self.set(n.inputs[0], fac)
        self.set(n.inputs[2], a)
        self.set(n.inputs[3], b)
        return n.outputs[0]

    def mixv(self, fac, a, b):
        n = self.node("ShaderNodeMix", data_type="VECTOR", clamp_factor=True)
        n.factor_mode = "UNIFORM"
        self.set(n.inputs[0], fac)
        self.set(n.inputs[4], a)
        self.set(n.inputs[5], b)
        return n.outputs[1]

    def noise(self, vec, scale, detail=2.0, rough=0.5, dist=0.0):
        n = self.node("ShaderNodeTexNoise", noise_dimensions="3D")
        self.set(n.inputs["Vector"], vec)
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        n.inputs["Roughness"].default_value = rough
        n.inputs["Distortion"].default_value = dist
        return n.outputs["Fac"], n.outputs["Color"]

    def voronoi(self, vec, scale, feature="F1", rand=1.0):
        n = self.node("ShaderNodeTexVoronoi", feature=feature, voronoi_dimensions="3D")
        self.set(n.inputs["Vector"], vec)
        n.inputs["Scale"].default_value = scale
        n.inputs["Randomness"].default_value = rand
        return n

    def vmath(self, op, a, b=None, scale=None):
        n = self.node("ShaderNodeVectorMath", operation=op)
        self.set(n.inputs[0], a)
        if b is not None:
            self.set(n.inputs[1], b)
        if scale is not None:
            self.set(n.inputs[3], scale)
        if op in ("DOT_PRODUCT", "LENGTH", "DISTANCE"):
            return n.outputs[1]
        return n.outputs[0]

    def sep(self, v):
        n = self.node("ShaderNodeSeparateXYZ")
        self.set(n.inputs[0], v)
        return n.outputs

    def comb(self, x, y, z):
        n = self.node("ShaderNodeCombineXYZ")
        self.set(n.inputs[0], x)
        self.set(n.inputs[1], y)
        self.set(n.inputs[2], z)
        return n.outputs[0]

    def attr(self, name):
        n = self.node("ShaderNodeAttribute", attribute_name=name, attribute_type="GEOMETRY")
        return n.outputs["Fac"]

    def bump(self, h, strength, distance, normal=None, invert=False):
        n = self.node("ShaderNodeBump", invert=invert)
        self.set(n.inputs["Height"], h)
        n.inputs["Strength"].default_value = strength
        n.inputs["Distance"].default_value = distance
        if normal is not None:
            self.set(n.inputs["Normal"], normal)
        return n.outputs[0]

    def image(self, img, vec, interp="Cubic"):
        n = self.node("ShaderNodeTexImage", image=img, interpolation=interp, extension="CLIP")
        self.set(n.inputs["Vector"], vec)
        return n.outputs["Color"]

    def rgb(self, col):
        n = self.node("ShaderNodeRGB")
        n.outputs[0].default_value = col
        return n.outputs[0]


def stamp_height(g, img, face_y, xc, zc, size):
    """Selo de 9 mm na face interna do entalhe (face plana Y = face_y, normal -Y)."""
    x, y, z = g.sep(g.obj)
    u = g.add(g.mul(g.sub(x, xc), 1.0 / size), 0.5)
    v = g.add(g.mul(g.sub(z, zc), 1.0 / size), 0.5)
    col = g.image(img, g.comb(u, v, 0.0))
    s = g.sep(col)[0]
    near = g.mr(g.math("ABSOLUTE", g.sub(y, face_y)), 0.0004, 0.0008, 1.0, 0.0)
    return g.mul(s, near)


# ----------------------------------------------------------------------------- materiais
def mat_glazed(stamp_img, sdf_img):
    """Salão e entrega (opacidade 1): barro vermelho sob esmalte transparente cor de mel."""
    m = bpy.data.materials.new("ceramica_esmaltada")
    g = G(m)
    P = g.obj
    x, y, z = g.sep(P)
    zc = g.mul(z, 100.0)
    edge = g.attr("edge_d")
    notch = g.attr("notch_d")
    n_mid, _ = g.noise(P, 160.0, 4.0, 0.55)
    n_big, _ = g.noise(P, 9.0, 1.0, 0.5)
    n_fine, _ = g.noise(P, 700.0, 2.0, 0.5)
    # quebra do esmalte: faixa de ~1-1,5 mm no meio de cada chanfro convexo, irregular
    wear0 = g.mr(edge, 0.110, 0.215, 1.0, 0.0, smooth=True)
    wear = g.mul(wear0, g.mr(n_mid, 0.30, 0.70, 0.45, 1.30), clamp=True)
    # pé cru (sem esmalte) com linha de esmalte irregular
    foot_line = g.add(0.22, g.mul(g.sub(n_mid, 0.5), 0.16))
    foot = g.mr(g.sub(zc, foot_line), -0.03, 0.03, 1.0, 0.0, smooth=True)
    # esmalte escorre e engrossa logo acima do pé
    roll = g.mul(g.mr(zc, 0.25, 0.85, 1.0, 0.0, smooth=True), g.sub(1.0, foot))
    side = g.mr(g.math("ABSOLUTE", g.sep(g.geo.outputs["Normal"])[2]), 0.5, 0.9, 1.0, 0.0, smooth=True)
    pool = g.mul(g.mul(g.mr(notch, 0.04, 0.42, 1.0, 0.0, smooth=True), g.sub(1.0, foot)), side)
    stamp = stamp_height(g, stamp_img, 0.09, (19.05 - 24.0) * CM, 1.75 * CM, 0.0101)
    # craquelê: bordas de Voronoi em células de 3-7 mm, domínio torcido (só no reflexo)
    _, warp = g.noise(P, 60.0, 2.0, 0.5)
    Pw = g.vmath("ADD", P, g.vmath("SCALE", g.vmath("SUBTRACT", warp, (0.5, 0.5, 0.5)), scale=0.006))
    vor = g.voronoi(Pw, 190.0, "DISTANCE_TO_EDGE")
    crack = g.mr(vor.outputs["Distance"], 0.0, 0.045, 1.0, 0.0, smooth=True)
    vor2 = g.voronoi(Pw, 75.0, "DISTANCE_TO_EDGE")
    crack2 = g.mr(vor2.outputs["Distance"], 0.0, 0.03, 1.0, 0.0, smooth=True)
    crack = g.math("MAXIMUM", crack, crack2)
    # cor
    body = g.rgb(hexlin("#D2372E"))
    body_dark = g.rgb(hexlin("#C4332A"))
    c = g.mixc(g.mr(n_big, 0.25, 0.75), body_dark, body)
    c = g.mixc(g.mr(n_fine, 0.35, 0.65, 0.0, 0.035), c, g.rgb(hexlin("#8E2C12")))
    c = g.mixc(g.math("MINIMUM", g.add(g.mul(pool, 0.9), g.add(g.mul(roll, 0.30), g.mul(stamp, 0.55))), 1.0),
               c, g.rgb(hexlin("#7A2410")))
    # halo: o esmalte afina 2-6 mm antes de cada aresta e deixa o barro aparecer mais claro
    d_in = sdf_lookup(g, sdf_img, "tl")
    halo = g.mul(g.mr(d_in, 0.22, 0.75, 1.0, 0.0, smooth=True), g.mr(n_mid, 0.2, 0.8, 0.55, 1.0))
    c = g.mixc(g.mul(halo, 0.40), c, g.rgb(hexlin("#D4552C")))
    # pintas de ferro do barro sangrando pelo esmalte (0,6-1,3 mm, esparsas, bordas macias)
    vi = g.voronoi(P, 120.0, "F1")
    ri = g.sep(vi.outputs["Color"])
    iron = g.mul(g.mr(vi.outputs["Distance"], 0.05, 0.12, 1.0, 0.0, smooth=True), g.mr(ri[0], 0.62, 0.66, 0.0, 1.0))
    iron = g.mul(iron, g.mr(ri[1], 0.0, 1.0, 0.55, 1.0))
    c = g.mixc(g.mul(iron, 0.85), c, g.rgb(hexlin("#4A1608")))
    c = g.mixc(wear, c, g.rgb(hexlin("#E08A5E")))
    c = g.mixc(foot, c, g.rgb(hexlin("#8E3216")))
    rough = g.mixf(wear, 0.34, 0.62)
    rough = g.mixf(foot, rough, 0.80)
    coat = g.mul(g.sub(1.0, g.mul(wear, 0.92)), g.sub(1.0, foot))
    coat_r = g.add(0.072, g.add(g.mul(g.sub(n_big, 0.5), 0.016), g.mul(crack, 0.012)))
    coat_r = g.mixf(g.math("MAXIMUM", pool, g.mul(stamp, 0.8)), coat_r, 0.035)
    # relevos
    peel, _ = g.noise(P, 150.0, 2.0, 0.45)
    und, _ = g.noise(P, 28.0, 0.0, 0.5)
    n_base = g.bump(und, 1.0, 0.00015)
    n_base = g.bump(stamp, 1.0, 0.0005, normal=n_base, invert=True)
    men = meniscus(g, d_in, 1.0, 0.55)
    n_men = g.bump(men, 1.0, 0.00045, normal=n_base)
    n_coat = g.bump(g.add(g.mul(peel, 1.0), g.mul(crack, -0.10)), 1.0, 0.00002, normal=n_men)
    bs = g.node("ShaderNodeBsdfPrincipled")
    g.set(bs.inputs["Base Color"], c)
    g.set(bs.inputs["Roughness"], rough)
    g.set(bs.inputs["Normal"], n_men)
    bs.inputs["Subsurface Weight"].default_value = 0.05
    bs.inputs["Subsurface Radius"].default_value = (1.0, 0.45, 0.25)
    bs.inputs["Subsurface Scale"].default_value = 0.001
    g.set(bs.inputs["Coat Weight"], coat)
    g.set(bs.inputs["Coat Roughness"], coat_r)
    bs.inputs["Coat IOR"].default_value = 1.52
    bs.inputs["Coat Tint"].default_value = (1.0, 0.86, 0.66, 1.0)
    # sob o esmalte a interface barro/vidro quase não reflete; onde o esmalte quebra, volta o 4% do barro
    g.set(bs.inputs["Specular IOR Level"], g.mixf(g.math("MAXIMUM", wear, foot), 0.12, 0.42))
    g.set(bs.inputs["Coat Normal"], n_coat)
    g.set(g.out.inputs["Surface"], bs.outputs[0])
    return m


def mat_raw(stamp_img, sdf_img):
    """Cozinha e caixa (.72): terracota biscoito brunida, chamote, riscos de brunidor."""
    m = bpy.data.materials.new("terracota_brunida")
    g = G(m)
    P = g.obj
    x, y, z = g.sep(P)
    zc = g.mul(z, 100.0)
    edge = g.attr("edge_d")
    # campo de tangente: ao longo de cada braço (local do sup-dir; o inf-esq é o gêmeo 180°)
    s = g.mr(g.sub(x, y), -0.025, 0.025, 0.0, 1.0, smooth=True)
    tan = g.vmath("NORMALIZE", g.mixv(s, (1.0, 0.0, 0.0), (0.0, -1.0, 0.0)))
    # riscos de brunidor: ruído esticado ao longo do braço
    qa = g.vmath("MULTIPLY", P, (35.0, 900.0, 900.0))
    qb = g.vmath("MULTIPLY", P, (900.0, 35.0, 900.0))
    sa, _ = g.noise(qa, 1.0, 3.0, 0.6)
    sb, _ = g.noise(qb, 1.0, 3.0, 0.6)
    streak = g.mixf(s, sa, sb)
    n_big, _ = g.noise(P, 18.0, 3.0, 0.5)
    n_mid, _ = g.noise(P, 120.0, 3.0, 0.5)
    # chamote escuro (~1 mm, ~1/cm²) e grãos claros raros
    v1 = g.voronoi(P, 170.0, "F1")
    r1 = g.sep(v1.outputs["Color"])[0]
    speck = g.mul(g.mr(v1.outputs["Distance"], 0.06, 0.12, 1.0, 0.0, smooth=True), g.mr(r1, 0.62, 0.66, 0.0, 1.0))
    v2 = g.voronoi(P, 140.0, "F1")
    r2 = g.sep(v2.outputs["Color"])[1]
    grain = g.mul(g.mr(v2.outputs["Distance"], 0.04, 0.085, 1.0, 0.0, smooth=True), g.mr(r2, 0.93, 0.94, 0.0, 1.0))
    # microlascas (2-3 por peça) só nas arestas
    v3 = g.voronoi(P, 55.0, "F1")
    r3 = g.sep(v3.outputs["Color"])[2]
    edge_zone = g.mr(edge, 0.10, 0.30, 1.0, 0.0, smooth=True)
    chip = g.mul(g.mul(g.mr(v3.outputs["Distance"], 0.07, 0.10, 1.0, 0.0, smooth=True), g.mr(r3, 0.955, 0.96, 0.0, 1.0)), edge_zone)
    wear = g.mr(edge, 0.12, 0.26, 1.0, 0.0, smooth=True)
    foot = g.mr(zc, 0.18, 0.30, 1.0, 0.0, smooth=True)
    stamp = stamp_height(g, stamp_img, 0.09, (29.06 - 24.0) * CM, 1.75 * CM, 0.0101)
    base = g.rgb(hexlin("#952E19"))
    base_l = g.rgb(hexlin("#A2371F"))
    c = g.mixc(g.mr(n_big, 0.3, 0.7), base, base_l)
    c = g.mixc(g.mr(streak, 0.3, 0.7, 0.0, 0.35), c, g.rgb(hexlin("#7F2911")))
    c = g.mixc(g.mul(wear, 0.35), c, g.rgb(hexlin("#A2401F")))      # aresta mais polida e clara
    c = g.mixc(foot, c, g.rgb(hexlin("#A0472A")))                     # pé sem brunir
    c = g.mixc(speck, c, g.rgb(hexlin("#3A1408")))
    c = g.mixc(grain, c, g.rgb(hexlin("#E8B898")))
    c = g.mixc(chip, c, g.rgb(hexlin("#C2643E")))
    rough = g.add(0.50, g.mul(g.sub(streak, 0.5), 0.20))
    rough = g.mixf(g.mul(wear, 0.6), rough, 0.42)
    rough = g.mixf(foot, rough, 0.80)
    rough = g.mixf(chip, rough, 0.88)
    und, _ = g.noise(P, 26.0, 0.0, 0.5)
    hgt = g.add(g.mul(und, 0.25), g.add(g.mul(streak, 0.03), g.mul(chip, -1.0)))
    nb = g.bump(hgt, 1.0, 0.0006)
    nb = g.bump(meniscus(g, sdf_lookup(g, sdf_img, "tr"), 1.0, 0.45), 1.0, 0.00025, normal=nb)
    nb = g.bump(stamp, 1.0, 0.0005, normal=nb, invert=True)
    nb = g.bump(g.mul(n_mid, 1.0), 0.25, 0.0001, normal=nb)
    bs = g.node("ShaderNodeBsdfPrincipled")
    g.set(bs.inputs["Base Color"], c)
    g.set(bs.inputs["Roughness"], rough)
    g.set(bs.inputs["Normal"], nb)
    bs.inputs["Anisotropic"].default_value = 0.45
    g.set(bs.inputs["Tangent"], tan)
    bs.inputs["Subsurface Weight"].default_value = 0.05
    bs.inputs["Subsurface Radius"].default_value = (1.0, 0.45, 0.25)
    bs.inputs["Subsurface Scale"].default_value = 0.001
    bs.inputs["Specular IOR Level"].default_value = 0.30
    g.set(g.out.inputs["Surface"], bs.outputs[0])
    return m


def mat_glass():
    """Anel (.25): vidro fumê âmbar; a cor vem da absorção de volume, não da superfície."""
    m = bpy.data.materials.new("vidro_fume_ambar")
    g = G(m)
    nz = g.math("ABSOLUTE", g.sep(g.geo.outputs["Normal"])[2])
    rough = g.mixf(g.mr(nz, 0.75, 0.97, 0.0, 1.0, smooth=True), 0.08, 0.02)
    gl = g.node("ShaderNodeBsdfGlass", distribution="MULTI_GGX")
    gl.inputs["IOR"].default_value = 1.50
    g.set(gl.inputs["Roughness"], rough)
    tr = g.node("ShaderNodeBsdfTransparent")
    tr.inputs["Color"].default_value = (1.0, 0.92, 0.80, 1.0)
    lp = g.node("ShaderNodeLightPath")
    mx = g.node("ShaderNodeMixShader")
    g.set(mx.inputs[0], lp.outputs["Is Shadow Ray"])
    g.set(mx.inputs[1], gl.outputs[0])
    g.set(mx.inputs[2], tr.outputs[0])
    g.set(g.out.inputs["Surface"], mx.outputs[0])
    # um único Principled Volume (absorção + espalhamento somados estouravam o limite de 64 closures)
    # sigma_a ~ (119, 270, 450) /m -> T(5 mm) ~ (0,55; 0,26; 0,10): fumê âmbar #7A3A1A
    # sigma_s ~ (12; 6,6; 3) /m: um véu leve que acende âmbar onde a lanterna atravessa
    pv = g.node("ShaderNodeVolumePrincipled")
    D = 460.0
    pv.inputs["Density"].default_value = D
    pv.inputs["Color"].default_value = (40.0 / D, 20.0 / D, 8.0 / D, 1.0)
    pv.inputs["Absorption Color"].default_value = (0.736, 0.40, 0.0, 1.0)
    pv.inputs["Anisotropy"].default_value = 0.35
    g.set(g.out.inputs["Volume"], pv.outputs[0])
    return m


def mat_bronze():
    m = bpy.data.materials.new("bronze_escovado")
    g = G(m)
    tn = g.node("ShaderNodeTangent", direction_type="RADIAL", axis="Z")
    n1, _ = g.noise(g.vmath("MULTIPLY", g.obj, (900.0, 900.0, 60.0)), 1.0, 3.0, 0.6)
    bs = g.node("ShaderNodeBsdfPrincipled")
    bs.inputs["Base Color"].default_value = hexlin("#B07A52")
    bs.inputs["Metallic"].default_value = 1.0
    g.set(bs.inputs["Roughness"], g.add(0.24, g.mul(n1, 0.08)))
    bs.inputs["Anisotropic"].default_value = 0.8
    g.set(bs.inputs["Tangent"], tn.outputs[0])
    bs.inputs["Specular Tint"].default_value = hexlin("#E8B48C")
    g.set(g.out.inputs["Surface"], bs.outputs[0])
    return m


def mat_dot():
    """Ponto: porcelana translúcida tingida, marcas de torno descentradas, luz interna discreta."""
    m = bpy.data.materials.new("porcelana_ponto")
    m.cycles.emission_sampling = "NONE"
    g = G(m)
    P = g.obj
    x, y, z = g.sep(P)
    # torno: anéis concêntricos com centro levemente fora (mão do oleiro)
    cx = g.add(x, -0.0007)
    cy = g.add(y, 0.0004)
    rr = g.vmath("LENGTH", g.comb(cx, g.mul(cy, 1.015), 0.0))
    wob, _ = g.noise(P, 40.0, 2.0, 0.5)
    phase = g.add(g.mul(rr, 2 * math.pi / 0.0013), g.mul(wob, 3.0))
    fine = g.math("SINE", phase)
    phase2 = g.add(g.mul(rr, 2 * math.pi / 0.0052), g.mul(wob, 1.5))
    broad = g.math("SINE", phase2)
    top = g.mr(z, 0.036, 0.040, 0.0, 1.0, smooth=True)
    wall = g.math("SINE", g.add(g.mul(z, 2 * math.pi / 0.0047), g.mul(wob, 2.0)))
    h = g.add(g.mul(g.add(g.mul(fine, 0.10), g.mul(broad, 0.5)), top), g.mul(g.mul(wall, 0.4), g.sub(1.0, top)))
    nb = g.bump(h, 1.0, 0.000008)
    n_big, _ = g.noise(P, 30.0, 1.0, 0.5)
    base = g.mixc(g.mr(n_big, 0.3, 0.7), g.rgb(hexlin("#B5331A")), g.rgb(hexlin("#C23B1C")))
    # luz interna: atravessa melhor a parede vista de frente e onde o sulco do torno a afina
    lw = g.node("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.5
    face = g.add(0.45, g.mul(g.math("POWER", g.sub(1.0, lw.outputs["Facing"]), 1.4), 0.55))
    thin = g.add(0.95, g.mul(g.mul(g.add(broad, 1.0), 0.04), top))
    glow = g.mul(face, thin)
    glow_col = g.mixc(g.mr(face, 0.45, 1.0), g.rgb(hexlin("#D2401C")), g.rgb(hexlin("#FF7444")))
    emv = g.node("ShaderNodeValue")
    emv.name = "lanterna_forca"
    emv.outputs[0].default_value = 0.0  # ajustado por quadro (lanterna)
    bs = g.node("ShaderNodeBsdfPrincipled", subsurface_method="RANDOM_WALK")
    g.set(bs.inputs["Base Color"], base)
    bs.inputs["Roughness"].default_value = 0.36
    g.set(bs.inputs["Normal"], nb)
    bs.inputs["Subsurface Weight"].default_value = 0.40
    bs.inputs["Subsurface Radius"].default_value = (1.0, 0.35, 0.15)
    bs.inputs["Subsurface Scale"].default_value = 0.006
    bs.inputs["Coat Weight"].default_value = 0.30
    bs.inputs["Coat Roughness"].default_value = 0.16
    g.set(bs.inputs["Coat Normal"], nb)
    g.set(bs.inputs["Emission Color"], glow_col)
    g.set(bs.inputs["Emission Strength"], g.mul(glow, emv.outputs[0]))
    g.set(g.out.inputs["Surface"], bs.outputs[0])
    m["emission_node"] = emv.name
    return m


def mat_floor(fp_img, halo_img):
    """Basalto levigado quente; pegadas mais polidas onde cada estação mora."""
    m = bpy.data.materials.new("basalto_levigado")
    g = G(m)
    P = g.obj
    x, y, z = g.sep(P)
    uv = g.comb(g.add(g.mul(x, 0.5 / FP_HALF), 0.5), g.add(g.mul(y, 0.5 / FP_HALF), 0.5), 0.0)
    fp = g.sep(g.image(fp_img, uv, "Linear"))[0]
    halo = g.sep(g.image(halo_img, uv, "Linear"))[0]
    s1, _ = g.noise(P, 3.2, 4.0, 0.55)
    s2, _ = g.noise(P, 11.0, 3.0, 0.5)
    gr, _ = g.noise(P, 380.0, 3.0, 0.65)
    val = g.add(1.0, g.add(g.mul(g.sub(s1, 0.5), 0.14), g.add(g.mul(g.sub(s2, 0.5), 0.07), g.mul(g.sub(gr, 0.5), 0.34))))
    base = g.mixc(g.mr(val, 0.85, 1.15), g.rgb(hexlin("#1A1A19")), g.rgb(hexlin("#242322")))
    vs = g.voronoi(P, 230.0, "F1")
    rs = g.sep(vs.outputs["Color"])[0]
    sp = g.mul(g.mr(vs.outputs["Distance"], 0.07, 0.15, 1.0, 0.0, smooth=True), g.mr(rs, 0.80, 0.82, 0.0, 1.0))
    base = g.mixc(g.mul(sp, 0.7), base, g.rgb(hexlin("#45403A")))
    rr = g.vmath("LENGTH", g.comb(x, y, 0.0))
    contact = g.mr(rr, 0.055, 0.075, 0.45, 1.0, smooth=True)
    base = g.mixc(g.sub(1.0, contact), base, g.rgb(hexlin("#0A0908")))
    base = g.mixc(g.mul(fp, 0.22), base, g.rgb(hexlin("#17120D")))
    base = g.mixc(g.mul(halo, 0.25), base, g.rgb(hexlin("#2B251E")))
    rough = g.add(0.38, g.mul(g.sub(s2, 0.5), 0.06))
    rough = g.mixf(fp, rough, 0.335)
    rough = g.add(rough, g.mul(sp, -0.12))
    rough = g.mixf(g.mul(halo, 0.6), rough, 0.46)
    nb = g.bump(g.noise(P, 70.0, 3.0, 0.5)[0], 0.04, 0.0004)
    bs = g.node("ShaderNodeBsdfPrincipled")
    g.set(bs.inputs["Base Color"], base)
    g.set(bs.inputs["Roughness"], rough)
    g.set(bs.inputs["Normal"], nb)
    bs.inputs["Specular IOR Level"].default_value = 0.5
    g.set(g.out.inputs["Surface"], bs.outputs[0])
    return m


# ----------------------------------------------------------------------------- cena
def build_scene(frame, ls=None):
    ls = ls or {}
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.unit_settings.system = "METRIC"
    sc.unit_settings.scale_length = 1.0
    sc.render.fps = FPS
    sc.frame_start, sc.frame_end = 1, 540
    sc.frame_current = frame
    st = motion_state(frame)

    stamp_img = make_stamp_image()
    fp_img, halo_img = make_footprint_image()
    M = {
        "glazed": mat_glazed(stamp_img, make_sdf_image("tl")),
        "raw": mat_raw(stamp_img, make_sdf_image("tr")),
        "glass": mat_glass(),
        "bronze": mat_bronze(),
        "dot": mat_dot(),
        "floor": mat_floor(fp_img, halo_img),
    }

    meshes, rings, info = {}, {}, {}
    for key in ("tl", "tr"):
        me, inf = build_station_mesh(key, 0.25 if STATIONS[key]["glazed"] else 0.30)
        me.materials.append(M["glazed"] if STATIONS[key]["glazed"] else M["raw"])
        meshes[key] = me
        info[key] = inf
        rme, fme = build_ring_mesh(key)
        rme.materials.append(M["glass"])
        fme.materials.append(M["bronze"])
        rings[key] = (rme, fme)

    th = math.radians(st["rot_deg"])
    Rz = Matrix.Rotation(-th, 4, "Z")
    objs = {}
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
        rme, fme = rings[sd["mesh"]]
        r = link(bpy.data.objects.new("anel_" + sd["name"], rme))
        r.parent = ob
        r["role"] = "RING"
        f = link(bpy.data.objects.new("filamento_" + sd["name"], fme))
        f.parent = ob
        f["role"] = "RING"
        objs[key] = (ob, r, f)

    dot = link(bpy.data.objects.new("ponto_mesa", build_dot_mesh()))
    dot.data.materials.append(M["dot"])
    dot["role"] = "TABLE"
    em = M["dot"].node_tree.nodes[M["dot"]["emission_node"]]
    em.outputs[0].default_value = 0.36 * LIGHT_SCALE * 16.0 * st["lantern"] * ls.get("emit", 1.0)

    fl_me = mesh_from("piso", [(-4, -4, 0), (4, -4, 0), (4, 4, 0), (-4, 4, 0)], [[0, 1, 2, 3]])
    floor = link(bpy.data.objects.new("basalto", fl_me))
    floor.data.materials.append(M["floor"])
    floor["role"] = "STATIC"

    # ---- luzes (01 §1 A, Luz): key alto à direita e atrás, recorte atrás, lanterna = o ponto
    def area(name, size, size_y, dist, az, el, power, temp, spread=None):
        L = bpy.data.lights.new(name, "AREA")
        L.shape = "RECTANGLE"
        L.size, L.size_y = size, size_y
        L.energy = power
        L.use_temperature = True
        L.temperature = temp
        if spread is not None:
            L.spread = math.radians(spread)
        o = link(bpy.data.objects.new(name, L))
        tgt = Vector((0, 0, 0.02))
        pos = tgt + dist * Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)))
        o.location = pos
        o.rotation_euler = (tgt - pos).to_track_quat("-Z", "Y").to_euler()
        o.visible_camera = False
        o["role"] = "LIGHT"
        return o

    K = LIGHT_SCALE
    key_l = area("key", 1.2, 0.6, 1.15, math.radians(38), math.radians(35), 52.0 * 0.83 * K * ls.get("key", 1.0), 3200,
                 spread=ls.get("spread", 30.0))
    rim_l = area("recorte", 2.0, 0.06, 1.3, math.radians(92), math.radians(26), 22.0 * K * ls.get("rim", 1.0), 3800)
    card = area("cartao_reflexo", 1.4, 1.0, 1.5, math.radians(86), math.radians(61), 4.6 * K * ls.get("card", 1.0), 3400,
                spread=ls.get("cspread", 30.0))
    card.visible_diffuse = False
    card.visible_transmission = False
    card.visible_volume_scatter = False
    gcard = area("cartao_vidro", 1.4, 1.0, 1.5, math.radians(86), math.radians(61), 0.7 * K * ls.get("gcard", 1.0), 3400,
                 spread=30.0)
    gcard.visible_diffuse = False
    gcard.visible_transmission = False
    gcard.visible_volume_scatter = False

    def point(name, z, radius, power):
        Lp = bpy.data.lights.new(name, "POINT")
        Lp.shadow_soft_size = radius
        Lp.energy = power
        Lp.use_temperature = True
        Lp.temperature = 2000
        o = link(bpy.data.objects.new(name, Lp))
        o.location = (0, 0, z)
        o["role"] = "LIGHT"
        return o

    # lanterna (o ponto): acende as faces internas, o anel e o filamento
    lan = point("lanterna", 0.022, 0.028, 2.2 * K * st["lantern"] * ls.get("lan", 1.0))
    # vazamento: a mesma lanterna vista pela pedra; só o chão recebe, as estações e o anel bloqueiam
    leak = point("lanterna_vazamento", 0.080, 0.030, 1.0)
    leak_profile(leak.data, 640.0 * K * st["lantern"] * ls.get("leak", 1.0))
    recv = bpy.data.collections.new("lanterna_recebe")
    block = bpy.data.collections.new("lanterna_bloqueia")
    rim_recv = bpy.data.collections.new("recorte_recebe")
    floor_only = bpy.data.collections.new("so_pedra")
    for ob, r, f in objs.values():
        for o in (ob, r, f):
            recv.objects.link(o)
            block.objects.link(o)
            rim_recv.objects.link(o)
    floor_only.objects.link(floor)
    rim_recv.objects.link(dot)
    leak_block = bpy.data.collections.new("vazamento_bloqueia")
    for ob, r, f in objs.values():
        for o in (ob, r, f):
            leak_block.objects.link(o)
    lan.light_linking.receiver_collection = recv
    lan.light_linking.blocker_collection = block
    leak.light_linking.receiver_collection = floor_only
    leak.light_linking.blocker_collection = leak_block
    rim_l.light_linking.receiver_collection = rim_recv
    card_recv = bpy.data.collections.new("cartao_recebe")   # o reflexo mora na cerâmica e no ponto
    for ob, r, f in objs.values():
        card_recv.objects.link(ob)
    card_recv.objects.link(dot)
    card.light_linking.receiver_collection = card_recv
    glass_recv = bpy.data.collections.new("cartao_vidro_recebe")
    for ob, r, f in objs.values():
        glass_recv.objects.link(r)
        glass_recv.objects.link(f)
    gcard.light_linking.receiver_collection = glass_recv

    w = bpy.data.worlds.new("mundo")
    sc.world = w
    bg = w.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = hexlin("#0E0B08")
    bg.inputs["Strength"].default_value = 0.35 * K * 16.0

    # ---- câmera: 85 mm, ~2,2 m, 64°, respiração de 18 s (órbita 5°, -4°, -8 cm)
    cd = bpy.data.cameras.new("cam")
    cd.lens = 85.0
    cd.sensor_width = 36.0
    cd.sensor_fit = "HORIZONTAL"
    cd.shift_x = -0.08
    cd.shift_y = 0.03
    cd.clip_start = 0.05
    cd.clip_end = 20.0
    cam = link(bpy.data.objects.new("camera", cd))
    dev = st["cam_dev"]
    az = math.radians(-90.0 - 5.0 * dev)
    el = math.radians(64.0 - 4.0 * dev)
    dist = 2.2 - 0.08 * dev
    tgt = Vector((0.0, 0.0, H_ST * CM))
    cam.location = tgt + dist * Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)))
    cam.rotation_euler = (tgt - cam.location).to_track_quat("-Z", "Y").to_euler()
    cd.dof.use_dof = True
    cd.dof.focus_distance = (Vector((0, 0, H_DOT * CM)) - cam.location).length
    cd.dof.aperture_fstop = 4.5
    cd.dof.aperture_blades = 9
    cam["role"] = "CAMERA"
    sc.camera = cam
    return {"state": st, "objs": objs, "dot": dot, "floor": floor, "cam": cam, "info": info,
            "lights": {"key": key_l, "rim": rim_l, "card": card, "lantern": lan, "leak": leak}}


def zoom_camera(info, which):
    """SF5: 200 mm, f/8, ~45 cm do entalhe (só para inspeção de material)."""
    cam = info["cam"]
    cd = cam.data
    key = which or "tl"
    ob = info["objs"][key][0]
    nx, ny = {"tl": (16.6, 16.6), "tr": (31.4, 16.6)}[key]
    tgt = ob.matrix_world @ Vector((*svg2w(nx, ny), 1.75 * CM))
    az = math.radians({"tl": -62.0, "tr": -118.0}[key])
    el = math.radians(34.0)
    cam.location = tgt + 0.45 * Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)))
    cam.rotation_euler = (tgt - cam.location).to_track_quat("-Z", "Y").to_euler()
    cd.lens = 200.0
    cd.shift_x = cd.shift_y = 0.0
    cd.dof.focus_distance = (tgt - cam.location).length
    cd.dof.aperture_fstop = 8.0


def leak_profile(light, power):
    """Perfil da lanterna vista pela pedra: queda linear (1/d) e pouca luz para baixo, mais para os lados.
    Achata o poço junto ao ponto e deixa as línguas deitarem na pedra (light linking só no chão)."""
    light.energy = power
    light.use_nodes = True
    nt = light.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputLight")
    em = nt.nodes.new("ShaderNodeEmission")
    lf = nt.nodes.new("ShaderNodeLightFalloff")
    lf.inputs["Strength"].default_value = 1.0
    lf.inputs["Smooth"].default_value = 0.0
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["Normal"], sep.inputs[0])
    neg = nt.nodes.new("ShaderNodeMath")
    neg.operation = "MULTIPLY"
    nt.links.new(sep.outputs[2], neg.inputs[0])
    neg.inputs[1].default_value = -1.0
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.interpolation_type = "SMOOTHSTEP"
    nt.links.new(neg.outputs[0], mr.inputs[0])
    mr.inputs[1].default_value = 0.35
    mr.inputs[2].default_value = 0.88
    mr.inputs[3].default_value = 1.0
    mr.inputs[4].default_value = 0.12
    mul = nt.nodes.new("ShaderNodeMath")
    mul.operation = "MULTIPLY"
    nt.links.new(lf.outputs["Linear"], mul.inputs[0])
    nt.links.new(mr.outputs[0], mul.inputs[1])
    nt.links.new(mul.outputs[0], em.inputs["Strength"])
    nt.links.new(em.outputs[0], out.inputs["Surface"])


def configure_render(sc, res, samples, exposure, look="AgX - Medium High Contrast"):
    sc.render.engine = "CYCLES"
    sc.render.resolution_x = sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.render.use_persistent_data = False
    cy = sc.cycles
    cy.samples = samples
    cy.use_adaptive_sampling = True
    cy.adaptive_threshold = 0.01
    cy.use_denoising = True
    cy.denoiser = "OPENIMAGEDENOISE"
    cy.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    cy.denoising_prefilter = "ACCURATE"
    cy.denoising_quality = "HIGH"
    cy.seed = 0
    cy.use_animated_seed = False
    cy.use_light_tree = True
    cy.max_bounces = 12
    cy.diffuse_bounces = 4
    cy.glossy_bounces = 6
    cy.transmission_bounces = 12
    cy.transparent_max_bounces = 16
    cy.volume_bounces = 1
    cy.sample_clamp_indirect = 10.0
    cy.blur_glossy = 0.5
    cy.caustics_reflective = False
    cy.caustics_refractive = False
    vs = sc.view_settings
    vs.view_transform = "AgX"
    vs.look = look
    vs.exposure = -0.7 if exposure is None else exposure   # calibrada: topo do sup-esq ~ #C33C18 (ΔE <= 4)
    vs.gamma = 1.0
    sc.display_settings.display_device = "sRGB"
    sc.render.dither_intensity = 1.0
    ims = sc.render.image_settings
    ims.file_format = "PNG"
    ims.color_mode = "RGB"
    ims.color_depth = "16"
    # GPU (como restaurant-os/scripts/design/render-login-motion.py, sem salvar preferências)
    prefs = bpy.context.preferences.addons["cycles"].preferences
    dev_info = {"backend": "CPU"}
    for backend in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = backend
            prefs.refresh_devices()
            devs = [d for d in prefs.devices if d.type == backend]
            for d in prefs.devices:
                d.use = d in devs
            if not devs:
                continue
            cy.device = "GPU"
            if prefs.has_oidn_gpu_devices():
                cy.denoising_use_gpu = True
            dev_info = {"backend": backend, "devices": [d.name for d in devs], "oidn_gpu": bool(cy.denoising_use_gpu)}
            break
        except (TypeError, RuntimeError, AttributeError) as e:
            dev_info["err_" + backend] = str(e)
    return dev_info


# ----------------------------------------------------------------------------- pós (vinheta, piso do preto)
def load_png(path):
    img = bpy.data.images.load(path, check_existing=False)
    img.colorspace_settings.name = "Non-Color"
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return a.reshape(h, w, 4)[::-1, :, :3].astype(np.float64)  # linha 0 = topo


def save_png(path, rgb, seed=7):
    h, w, _ = rgb.shape
    rng = np.random.default_rng(seed)
    dith = (rng.random((h, w, 3)) - rng.random((h, w, 3))) / 255.0
    q = np.clip(np.round((np.clip(rgb, 0, 1) + dith) * 255.0) / 255.0, 0, 1)
    img = bpy.data.images.new("out", w, h, alpha=False, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[..., :3] = q[::-1]
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    sc = bpy.context.scene
    old = sc.render.image_settings.color_depth
    sc.render.image_settings.color_depth = "8"
    img.save()
    sc.render.image_settings.color_depth = old
    bpy.data.images.remove(img)


def grade(rgb):
    """01 §3.4: vinheta -0,35 EV nos cantos e -0,5 EV na borda esquerda; piso do preto em #120E0A."""
    h, w, _ = rgb.shape
    yy, xx = np.mgrid[0:h, 0:w]
    u = (xx + 0.5) / w
    v = (yy + 0.5) / h
    rx, ry = (u - 0.58) / 0.62, (v - 0.53) / 0.62
    rad = np.clip(np.sqrt(rx * rx + ry * ry), 0, 1.5)
    ev = -0.35 * np.clip((rad - 0.45) / 0.55, 0, 1) ** 1.6
    ev += -0.5 * np.clip(1 - u / 0.38, 0, 1) ** 1.5
    lin = srgb_to_lin(rgb) * (2.0 ** ev)[..., None]
    floor = srgb_to_lin([0x12 / 255, 0x0E / 255, 0x0A / 255])
    lin = lin * (1 - floor) + floor
    return lin_to_srgb(lin)


# ----------------------------------------------------------------------------- medição
def measure(scene_info, rgb):
    sc = bpy.context.scene
    cam = scene_info["cam"]
    h, w, _ = rgb.shape
    out = {}

    def patch(name, wp, r=4):
        co = world_to_camera_view(sc, cam, Vector(wp))
        px, py = co.x * w, (1 - co.y) * h
        x0, x1 = int(max(0, px - r)), int(min(w, px + r + 1))
        y0, y1 = int(max(0, py - r)), int(min(h, py + r + 1))
        c = rgb[y0:y1, x0:x1].reshape(-1, 3).mean(axis=0)
        out[name] = {"frame_xy": [round(co.x, 4), round(1 - co.y, 4)], "hex": to_hex(c)}

    for key in ("tl", "tr", "br", "bl"):
        ob = scene_info["objs"][key][0]
        lx, ly = {"tl": (11.0, 10.0), "tr": (37.0, 10.0), "br": (37.0, 38.0), "bl": (11.0, 38.0)}[key]
        if key in ("br", "bl"):
            # o gêmeo usa a malha girada: o ponto local equivalente é o do par girado 180°
            lx, ly = 48 - lx, 48 - ly
        p = ob.matrix_world @ Vector((*svg2w(lx, ly), H_ST * CM))
        patch("top_" + key, p)
    patch("dot_top", (0, 0, H_DOT * CM))
    ob = scene_info["objs"]["tl"][1]
    a = math.radians(100)
    patch("ring_gap_12h", ob.matrix_world @ Vector((11.5 * CM * math.cos(a), 11.5 * CM * math.sin(a), RING_Z1 * CM)), r=2)
    th = math.radians(scene_info["state"]["rot_deg"])
    for name, (ang, rr) in {"floor_gap12_r15": (90, 15), "floor_gap12_r25": (90, 25), "floor_gap9_r16": (180, 16),
                            "floor_pool_r7": (45, 7.5), "floor_behind_r32": (45, 32), "floor_front_r30": (-90, 30)}.items():
        a = math.radians(ang) - th
        patch(name, (rr * CM * math.cos(a), rr * CM * math.sin(a), 0.0), r=3)
    for name, (fx, fy) in {"corner_tl": (0.05, 0.05), "corner_bl": (0.05, 0.95), "corner_tr": (0.95, 0.05),
                           "corner_br": (0.95, 0.95), "left_mid": (0.08, 0.5)}.items():
        x, y = int(fx * w), int(fy * h)
        c = rgb[y - 6:y + 6, x - 6:x + 6].reshape(-1, 3).mean(axis=0)
        out[name] = {"hex": to_hex(c)}
    # zonas calmas: máximo de luminância
    zones = {"brand_top_left": (0, 0, 0.40, 0.34), "copy_bottom_left": (0, 0.77, 0.52, 1.0),
             "control_top_right": (0.86, 0, 1.0, 0.16)}
    lum = rgb @ np.array([0.2126, 0.7152, 0.0722])
    for name, (x0, y0, x1, y1) in zones.items():
        sub = lum[int(y0 * h):int(y1 * h), int(x0 * w):int(x1 * w)]
        out["zone_" + name] = {"max": round(float(np.percentile(sub, 99.9)), 4), "mean": round(float(sub.mean()), 4)}
    # proibições verificáveis (01 §3.3-3.4): nada de azul/ciano; branco acima de #FFE6D6 em <= 0,1% do quadro
    mx, mn = rgb.max(axis=2), rgb.min(axis=2)
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0)
    r_, g_, b_ = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    hue = np.degrees(np.arctan2(np.sqrt(3) * (g_ - b_), 2 * r_ - g_ - b_)) % 360
    out["forbidden_hue_frac"] = float(((hue > 160) & (hue < 260) & (sat > 0.06) & (mx > 0.08)).mean())
    out["over_white_frac"] = float(((r_ > 0xFF / 255 - 1e-6) & (g_ >= 0xE6 / 255) & (b_ >= 0xD6 / 255)).mean())
    out["min_hex"] = to_hex(rgb.reshape(-1, 3).min(axis=0))
    # extensão da marca no quadro
    xs, ys = [], []
    for key in ("tl", "tr", "br", "bl"):
        ob = scene_info["objs"][key][0]
        for v in list(ob.data.vertices)[::7]:
            co = world_to_camera_view(sc, cam, ob.matrix_world @ v.co)
            xs.append(co.x)
            ys.append(1 - co.y)
    out["mark_extent"] = {"x": [round(min(xs), 4), round(max(xs), 4)], "y": [round(min(ys), 4), round(max(ys), 4)],
                          "width_frac": round(max(xs) - min(xs), 4)}
    return out


# ----------------------------------------------------------------------------- composto do login
def resample_matrix(n_in, n_out):
    scale = n_in / n_out
    support = max(1.0, scale)
    M = np.zeros((n_out, n_in))
    for i in range(n_out):
        c = (i + 0.5) * scale
        j0, j1 = int(math.floor(c - 2 * support)), int(math.ceil(c + 2 * support))
        js = np.arange(max(0, j0), min(n_in, j1))
        x = (js + 0.5 - c) / support
        wgt = np.where(np.abs(x) < 2, np.sinc(x) * np.sinc(x / 2), 0.0)
        M[i, js] = wgt / wgt.sum()
    return M


def over(dst, color, alpha):
    a = np.clip(alpha, 0, 1)[..., None]
    return dst * (1 - a) + np.asarray(color)[None, None, :] * a


def rrect_mask(h, w, x0, y0, x1, y1, r):
    yy, xx = np.mgrid[0:h, 0:w]
    px, py = xx + 0.5, yy + 0.5
    cx = np.clip(px, x0 + r, x1 - r)
    cy = np.clip(py, y0 + r, y1 - r)
    d = np.sqrt((px - cx) ** 2 + (py - cy) ** 2) - r
    return np.clip(0.5 - d, 0, 1)


def outline_mask(h, w, x0, y0, x1, y1, r, t=1.0):
    return np.clip(rrect_mask(h, w, x0, y0, x1, y1, r) - rrect_mask(h, w, x0 + t, y0 + t, x1 - t, y1 - t, max(0, r - t)), 0, 1)


def login_composite(frame_rgb, out_path):
    W, H = 1920, 1080
    PW = 1268                      # painel visual em 1920×1080 (grid 1fr | max(420px, 34%))
    N = frame_rgb.shape[0]
    side = PW                      # cover: 1440² -> 1268² (largura manda)
    R = resample_matrix(N, side)
    lin = srgb_to_lin(frame_rgb)
    scaled = np.stack([R @ lin[..., c] @ R.T for c in range(3)], axis=-1)
    scaled = lin_to_srgb(scaled)
    oy = int(round((side - H) * 0.55))  # object-position: center 55%
    panel = scaled[oy:oy + H, :PW].copy()
    # véu do CSS (.login-motion-scene::after), composto em sRGB como o navegador
    yy = (np.arange(H) + 0.5) / H
    stops = [(0.0, 0.48), (0.34, 0.06), (0.56, 0.08), (1.0, 0.70)]
    av = np.interp(yy, [s[0] for s in stops], [s[1] for s in stops])
    panel = over(panel, np.array([17, 12, 8]) / 255.0, np.repeat(av[:, None], PW, axis=1))
    xx = (np.arange(PW) + 0.5) / PW
    ah = np.interp(xx, [0.0, 0.55, 1.0], [0.24, 0.0, 0.0])
    panel = over(panel, np.array([14, 12, 8]) / 255.0, np.repeat(ah[None, :], H, axis=0))
    canvas = np.zeros((H, W, 3))
    canvas[:, :PW] = panel
    canvas[:, PW:] = np.array([0xFB, 0xF9, 0xF5]) / 255.0
    # marcações das zonas do HTML
    pad = 44
    line = np.array([0xFF, 0x9A, 0x72]) / 255.0
    ivory = np.array([0xF8, 0xF5, 0xEF]) / 255.0
    # marca + "Restaurant OS" (sup-esq)
    S = 30
    polys = [markgeo.outline(d)[0] for d, _ in markgeo.PATHS.values()]
    mk = np.zeros((S, S))
    for (d, op), pts in zip(markgeo.PATHS.values(), polys):
        mk = np.maximum(mk, raster_polys([pts], 0, 48, 0, 48, S, S, ss=4) * op)
    circ = [(24 + 5.5 * math.cos(a), 24 + 5.5 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 64, endpoint=False)]
    mk = np.maximum(mk, raster_polys([circ], 0, 48, 0, 48, S, S, ss=4))
    reg = canvas[pad:pad + S, pad:pad + S]
    canvas[pad:pad + S, pad:pad + S] = over(reg, np.array([0xFF, 0x8D, 0x6B]) / 255.0, mk)
    canvas = over(canvas, ivory, rrect_mask(H, W, pad + S + 10, pad + 10, pad + S + 10 + 112, pad + 21, 3) * 0.85)
    canvas = over(canvas, line, outline_mask(H, W, pad - 8, pad - 8, pad + S + 132, pad + S + 8, 6) * 0.55)
    # título + texto (inf-esq, max-width 440)
    bx0, by1 = pad, H - pad
    rows = [(34, 0.95, 400), (34, 0.95, 300), (0, 0, 0), (15, 0.62, 440), (15, 0.62, 410), (15, 0.62, 250)]
    yb = by1
    blocks = []
    for hgt, al, wid in reversed(rows):
        if hgt == 0:
            yb -= 14
            continue
        lh = int(hgt * 1.45)
        y0 = yb - lh + int((lh - hgt * 0.72) / 2)
        blocks.append((y0, wid, hgt, al))
        yb -= lh
    for y0, wid, hgt, al in blocks:
        canvas = over(canvas, ivory, rrect_mask(H, W, bx0, y0, bx0 + wid, y0 + int(hgt * 0.72), 3) * al)
    canvas = over(canvas, line, outline_mask(H, W, bx0 - 8, yb - 8, bx0 + 448, by1 + 8, 6) * 0.55)
    # botão de pausa 44 px (sup-dir do painel visual, 24 px das bordas)
    cx, cy = PW - 24 - 22, 24 + 22
    yy2, xx2 = np.mgrid[0:H, 0:W]
    dd = np.sqrt((xx2 + 0.5 - cx) ** 2 + (yy2 + 0.5 - cy) ** 2)
    canvas = over(canvas, np.array([18, 15, 11]) / 255.0, np.clip(22.5 - dd, 0, 1) * 0.7)
    canvas = over(canvas, ivory, np.clip(1 - np.abs(dd - 21.5), 0, 1) * 0.32)
    for bx in (cx - 5, cx + 2):
        canvas = over(canvas, ivory, rrect_mask(H, W, bx, cy - 7, bx + 3.5, cy + 7, 1) * 0.95)
    canvas = over(canvas, line, outline_mask(H, W, cx - 30, cy - 30, cx + 30, cy + 30, 6) * 0.55)
    # painel de acesso (direita): só blocos neutros
    ax0 = PW + 116
    ink = np.array([0x2A, 0x24, 0x1E]) / 255.0
    canvas = over(canvas, ink, rrect_mask(H, W, ax0, 330, ax0 + 260, 356, 4) * 0.85)
    canvas = over(canvas, ink, rrect_mask(H, W, ax0, 372, ax0 + 340, 386, 4) * 0.35)
    for yy0 in (440, 530):
        canvas = over(canvas, ink, rrect_mask(H, W, ax0, yy0 - 22, ax0 + 90, yy0 - 12, 3) * 0.45)
        canvas = over(canvas, ink, outline_mask(H, W, ax0, yy0, ax0 + 420, yy0 + 52, 10, 1.2) * 0.25)
    canvas = over(canvas, np.array([0xC3, 0x3C, 0x18]) / 255.0, rrect_mask(H, W, ax0, 620, ax0 + 420, 672, 10))
    canvas = over(canvas, np.array([1.0, 1.0, 1.0]), rrect_mask(H, W, ax0 + 170, 641, ax0 + 250, 651, 3) * 0.9)
    save_png(out_path, canvas, seed=11)
    return {"panel": [PW, H], "cover_side": side, "visible_master_y": [oy / side, (oy + H) / side]}


# ----------------------------------------------------------------------------- principal
def main():
    a = parse_args()
    t0 = time.time()
    ls = {k: float(v) for k, v in (kv.split("=") for kv in a.lights.split(",") if kv)}
    info = build_scene(a.frame, ls)
    sc = bpy.context.scene
    if a.zoom:
        zoom_camera(info, a.zoom)
    dev = configure_render(sc, a.res, a.samples, a.exposure, a.look)
    build_s = time.time() - t0
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    if not a.no_blend:
        os.makedirs(os.path.dirname(os.path.abspath(a.blend)), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(a.blend), compress=True)
    report = {"frame": a.frame, "state": info["state"], "device": dev, "build_s": round(build_s, 2),
              "res": a.res, "samples": a.samples, "stations": {k: v["verts"] for k, v in info["info"].items()}}
    if a.no_render:
        print("PRANCHA_A", json.dumps(report, indent=1))
        return
    raw = os.path.splitext(os.path.abspath(a.out))[0] + ".raw16.png"
    sc.render.filepath = raw
    acquire()
    try:
        tr = time.time()
        bpy.ops.render.render(write_still=True)
        render_s = time.time() - tr
    finally:
        release()
    rgb = load_png(raw)
    graded = rgb if a.zoom else grade(rgb)
    save_png(os.path.abspath(a.out), graded)
    try:
        os.remove(raw)
    except OSError:
        pass
    report["render_s"] = round(render_s, 2)
    report["measure"] = measure(info, graded)
    if not a.no_login and not a.zoom:
        lp = a.login or os.path.splitext(os.path.abspath(a.out))[0] + "-login.png"
        report["login"] = login_composite(graded, lp)
    report["total_s"] = round(time.time() - t0, 2)
    print("PRANCHA_A", json.dumps(report, indent=1))
    if a.report:
        with open(os.path.abspath(a.report), "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=1)


if __name__ == "__main__":
    main()
