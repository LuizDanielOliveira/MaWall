"""Prancha de escolha, conceito A (Giro) - RODADA 2: lookdev refeito pela regua 05 (galeria escura quente).

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --factory-startup \
      --python art/login-motion-mark/scripts/prancha_A_v2.py -- \
      --out art/login-motion-mark/prancha/A-giro-v2.png --res 1440 --samples 256 --frame 181

Quadro 181 = 6,0 s = SF2 (Abertura). Quadro 1 = SF1 (repouso / poster).
Mesma geometria exata (scripts/markgeo.py), mesma coreografia e composicao da rodada 1
(prancha_A.py). O que muda (05 sec. 3):
  - luz: key "claraboia" derramado (feathering), CARTAO EMISSIVO com degrade no angulo de espelho
    das faces superiores, recorte baixo, kicker frontal e fio lateral so-glossy, rebatimento osso,
    nada pela esquerda, mundo quase preto (o negativo que o esmalte reflete);
  - chanfro arredondado de 8 segmentos (esmaltado 3,8 mm, cru 2,5 mm/6 seg), barriga nas faces;
  - materiais pelos valores da regua: esmalte com coat claro (realce branco-quente), quebra do
    esmalte osso-argila, cru brunido com sheen, ponto espelhado com pe de porcelana biscoito,
    anel de bronze escovado em circulo, basalto com grao e poca de luz, sombra de contato por AO;
  - medicao por mascara (passe de indice/normal) contra as metas da regua sec. 3.1.
Deterministico: sem aleatorio solto, texturas em coordenadas de objeto, gemeos 180 graus com a mesma malha.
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
from mathutils import Matrix, Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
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
    p.add_argument("--out", default=os.path.join(ROOT, "prancha", "A-giro-v2.png"))
    p.add_argument("--res", type=int, default=1440)
    p.add_argument("--samples", type=int, default=256)
    p.add_argument("--frame", type=int, default=181)
    p.add_argument("--login", default=None, help="saida do composto do login (padrao: <out>-login.png)")
    p.add_argument("--no-login", action="store_true")
    p.add_argument("--blend", default=None, help="salva o .blend aqui (so no final)")
    p.add_argument("--no-render", action="store_true")
    p.add_argument("--no-mask", action="store_true")
    p.add_argument("--exposure", type=float, default=None)
    p.add_argument("--report", default=None, help="grava o recibo JSON (medicoes) neste caminho")
    p.add_argument("--look", default="AgX - Medium High Contrast")
    p.add_argument("--el", type=float, default=64.0, help="elevacao base da camera (graus)")
    p.add_argument("--lights", default="", help="escalas, ex.: key=1,card=1,rim=1,kick=1,side=1,bounce=1,lan=1,leak=1")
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


def hex01(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)])


def to_hex(rgb01):
    v = np.clip(np.round(np.asarray(rgb01) * 255), 0, 255).astype(int)
    return "#%02X%02X%02X" % tuple(v[:3])


def srgb_to_lab(c):
    lin = srgb_to_lin(np.asarray(c, dtype=np.float64))
    M = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750],
                  [0.0193339, 0.1191920, 0.9503041]])
    xyz = lin @ M.T / np.array([0.95047, 1.0, 1.08883])
    d = 6.0 / 29.0
    f = np.where(xyz > d ** 3, np.cbrt(xyz), xyz / (3 * d * d) + 4.0 / 29.0)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], axis=-1)


def delta_e(c1, c2):
    return float(np.linalg.norm(srgb_to_lab(c1) - srgb_to_lab(c2)))


def hsv_sat(rgb):
    mx, mn = rgb.max(axis=-1), rgb.min(axis=-1)
    return np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0.0)


LUMW = np.array([0.2126, 0.7152, 0.0722])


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


OPEN_AT = {"tl": 2.5, "tr": 3.0, "br": 3.5, "bl": 4.0}       # salao, cozinha, entrega, caixa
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
    "tl": {"path": "corner_tl", "mesh": "tl", "rot": 0.0, "diag": (-1, 1), "glazed": True, "name": "salao", "idx": 1},
    "tr": {"path": "corner_tr", "mesh": "tr", "rot": 0.0, "diag": (1, 1), "glazed": False, "name": "cozinha", "idx": 2},
    "br": {"path": "corner_br", "mesh": "tl", "rot": math.pi, "diag": (1, -1), "glazed": True, "name": "entrega", "idx": 3},
    "bl": {"path": "corner_bl", "mesh": "tr", "rot": math.pi, "diag": (-1, -1), "glazed": False, "name": "caixa", "idx": 4},
}
IDX_RING, IDX_DOT, IDX_FLOOR = 5, 6, 0
H_ST = 3.5          # cm, altura das estacoes
H_DOT = 4.5         # cm
RING_R0, RING_R1 = 10.75, 12.25
RING_Z0, RING_Z1 = 1.5, 2.0
SLOT_CLEAR_R, SLOT_CLEAR_Z = 0.05, 0.03   # cm (0,5 mm radial, 0,3 mm vertical)
BEVEL = {True: (0.38, 8, 0.5), False: (0.30, 6, 0.5)}   # esmaltado / cru: largura cm, segmentos, perfil (05 sec. 3.3)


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
    """Revolve um perfil fechado (r, z) em cm entre os angulos a0..a1, com tampas."""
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


def seg_dist(px, py, segs):
    ax, ay, bx, by = segs[:, 0], segs[:, 1], segs[:, 2], segs[:, 3]
    vx, vy = bx - ax, by - ay
    L = np.maximum(vx * vx + vy * vy, 1e-12)
    t = ((px[:, None] - ax) * vx + (py[:, None] - ay) * vy) / L
    t = np.clip(t, 0.0, 1.0)
    qx, qy = ax + t * vx, ay + t * vy
    return np.sqrt((px[:, None] - qx) ** 2 + (py[:, None] - qy) ** 2).min(axis=1)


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
        # contorno de cima e quinas verticais: raio cheio; pe: 1,1 mm (o esmalte nao arredonda o pe); fenda: ~1 mm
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
    bev.use_clamp_overlap = False  # o clamp e global: as arestas de 1 mm da fenda zeravam o chanfro (rodada 1)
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
    me.materials.clear()
    for poly in me.polygons:
        poly.material_index = 0
    return me, {"corners": corners.tolist(), "notch_center": (cx, cy), "verts": n}


RING_CROWN = 0.10   # cm (rodada 4; rodada 3: 0,025)


def ring_profile():
    """Faixa de bronze 1,5 cm x 5 mm (o traco 1,5 do SVG): cantos de 0,3 mm, topo abaulado (+0,25 mm no meio)
    para a estria correr pela faixa e nao so pelas bordas, e um friso central fino (o 'filamento' virou gravacao)."""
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
    half_joint = 0.03 / 11.5   # junta de 0,6 mm: o indice do relogio (>= 0,7 px na entrega, 02 sec. 7.2)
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


def build_dot_mesh():
    """Torneado: cupula baixa 0,8 cm, borda r 1,2 cm, pe com arredondado de 1,5 mm (01 sec. 1 A)."""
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
    for i in range(56):
        r = rt * i / 55
        prof.append((r, ztop(r)))
    a_start = math.atan2(ztop(rt) - cz, rt - cr)
    for i in range(1, 33):
        a = a_start + (0 - a_start) * i / 32
        prof.append((cr + rf * math.cos(a), cz + rf * math.sin(a)))
    for i in range(1, 25):
        z = cz + (rfoot - cz) * i / 24
        prof.append((R, z))
    for i in range(1, 9):
        a = -math.pi / 2 * i / 8
        prof.append((R - rfoot + rfoot * math.cos(a), rfoot + rfoot * math.sin(a)))
    prof.append((0.0, 0.0))
    seg = 256
    verts = [(0.0, 0.0, prof[0][1] * CM)]
    ring_profile_ = prof[1:-1]
    for j in range(seg):
        a = 2 * math.pi * j / seg
        c, s = math.cos(a), math.sin(a)
        for r, z in ring_profile_:
            verts.append((r * c * CM, r * s * CM, z * CM))
    verts.append((0.0, 0.0, 0.0))
    nr = len(ring_profile_)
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
    S = 256
    polys = [markgeo.outline(d)[0] for d, _ in markgeo.PATHS.values()]
    circ = [(24 + 5.5 * math.cos(a), 24 + 5.5 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 96, endpoint=False)]
    full = raster_polys(polys + [circ], 5, 43, 43, 5, S, S)
    ro = [(24 + 12.25 * math.cos(a), 24 + 12.25 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 128, endpoint=False)]
    ri = [(24 + 10.75 * math.cos(a), 24 + 10.75 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 128, endpoint=False)]
    ring = raster_polys([ro], 5, 43, 43, 5, S, S) - raster_polys([ri], 5, 43, 43, 5, S, S)
    ring = np.clip(ring - full, 0, 1)
    arr = np.clip(full + 0.5 * ring, 0, 1)
    return make_image("stamp_mark", blur(arr, 1.6))


SDF_WIN = {"tl": (-0.175, 0.040), "tr": (0.035, 0.035)}
SDF_SIZE = 0.14


def make_sdf_image(key):
    S = 384
    pts = markgeo.outline(markgeo.PATHS[STATIONS[key]["path"]][0], seg_big=64, seg_small=16)[0]
    P = np.array([svg2w(x, y) for x, y in pts]) / CM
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


FP_HALF = 0.24


def make_footprint_image():
    S = 1024
    polys = []
    for key, st in STATIONS.items():
        pts = markgeo.outline(markgeo.PATHS[st["path"]][0])[0]
        polys.append([svg2w(x, y) for x, y in pts])
    mask = np.zeros((S, S))
    for pts in polys:
        mask = np.maximum(mask, raster_polys([pts], -FP_HALF, FP_HALF, -FP_HALF, FP_HALF, S, S, ss=2))
    soft = blur(mask, 1.3)
    halo = np.clip(blur(mask, 9.0) - mask, 0, 1)
    return make_image("footprints", np.clip(soft, 0, 1)), make_image("footprint_halo", np.clip(halo * 2.0, 0, 1))


# ----------------------------------------------------------------------------- construtor de nos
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

    def speck(self, vec, scale, radius, prob, channel=0, soft=0.35):
        """Pintas esparsas: celulas de Voronoi (1/scale m), raio relativo, probabilidade por celula."""
        v = self.voronoi(vec, scale, "F1")
        r = self.sep(v.outputs["Color"])[channel]
        dot = self.mr(v.outputs["Distance"], radius * (1 - soft), radius, 1.0, 0.0, smooth=True)
        return self.mul(dot, self.mr(r, 1.0 - prob, 1.0 - prob + 0.005, 0.0, 1.0))


def sdf_lookup(g, img, key):
    x, y, z = g.sep(g.obj)
    X0, Y0 = SDF_WIN[key]
    uv = g.comb(g.mul(g.sub(x, X0), 1.0 / SDF_SIZE), g.mul(g.sub(y, Y0), 1.0 / SDF_SIZE), 0.0)
    n = g.node("ShaderNodeTexImage", image=img, interpolation="Linear", extension="EXTEND")
    g.set(n.inputs["Vector"], uv)
    return g.sep(n.outputs["Color"])[0]


def stamp_height(g, img, face_y, xc, zc, size):
    x, y, z = g.sep(g.obj)
    u = g.add(g.mul(g.sub(x, xc), 1.0 / size), 0.5)
    v = g.add(g.mul(g.sub(z, zc), 1.0 / size), 0.5)
    col = g.image(img, g.comb(u, v, 0.0))
    s = g.sep(col)[0]
    near = g.mr(g.math("ABSOLUTE", g.sub(y, face_y)), 0.0004, 0.0008, 1.0, 0.0)
    return g.mul(s, near)


def pillow(g, d_in, edge_cm, width_cm):
    """Barriga da face (0..1): sobe da borda do chanfro ate o plato em ~width_cm (05 sec. 3.3)."""
    dd = g.math("MAXIMUM", g.sub(d_in, edge_cm), 0.0)
    return g.sub(1.0, g.math("EXPONENT", g.mul(dd, -2.2 / width_cm)))


# ----------------------------------------------------------------------------- materiais (05 sec. 3.5)
def mat_glazed(stamp_img, sdf_img):
    """Salao e entrega (opacidade 1): barro sob esmalte transparente claro."""
    m = bpy.data.materials.new("ceramica_esmaltada")
    g = G(m)
    P = g.obj
    x, y, z = g.sep(P)
    zc = g.mul(z, 100.0)
    nz = g.sep(g.geo.outputs["Normal"])[2]
    topm = g.mr(nz, 0.80, 0.97, 0.0, 1.0, smooth=True)
    side = g.mr(g.math("ABSOLUTE", nz), 0.5, 0.9, 1.0, 0.0, smooth=True)
    edge = g.attr("edge_d")
    notch = g.attr("notch_d")
    d_in = sdf_lookup(g, sdf_img, "tl")
    n_big, _ = g.noise(P, 6.0, 2.0, 0.5)
    n_mid, _ = g.noise(P, 90.0, 3.0, 0.55)
    n_cr, _ = g.noise(P, 40.0, 2.0, 0.5)
    # quebra do esmalte: os ~2 mm centrais do chanfro arredondado de 3,8 mm (edge_d 0,157 no meio do arco)
    brk = g.mul(g.mr(edge, 0.168, 0.212, 1.0, 0.0, smooth=True), g.mr(n_mid, 0.25, 0.75, 0.5, 1.35), clamp=True)
    # pe cru de ~2 mm com linha de esmalte irregular; esmalte engrossa logo acima (escorrido)
    foot_line = g.add(0.16, g.mul(g.sub(n_mid, 0.5), 0.10))
    foot = g.mr(g.sub(zc, foot_line), -0.025, 0.025, 1.0, 0.0, smooth=True)
    roll = g.mul(g.mr(g.sub(zc, foot_line), 0.0, 0.55, 1.0, 0.0, smooth=True), g.sub(1.0, foot))
    pool = g.mul(g.mul(g.mr(notch, 0.03, 0.45, 1.0, 0.0, smooth=True), g.sub(1.0, foot)), side)
    stamp = stamp_height(g, stamp_img, 0.09, (19.05 - 24.0) * CM, 1.75 * CM, 0.0101)
    # o esmalte afina nos 2-6 mm antes de cada aresta do topo: o barro clareia (halo)
    halo = g.mul(g.mul(g.mr(d_in, 0.40, 0.95, 1.0, 0.0, smooth=True), g.mr(n_mid, 0.2, 0.8, 0.55, 1.0)), topm)
    # crazing (celulas 3-7 mm, dominio torcido): linhas finas que so o reflexo desenha
    _, warp = g.noise(P, 60.0, 2.0, 0.5)
    Pw = g.vmath("ADD", P, g.vmath("SCALE", g.vmath("SUBTRACT", warp, (0.5, 0.5, 0.5)), scale=0.006))
    vor = g.voronoi(Pw, 190.0, "DISTANCE_TO_EDGE")
    crack = g.mr(vor.outputs["Distance"], 0.0, 0.03, 1.0, 0.0, smooth=True)
    vor2 = g.voronoi(Pw, 70.0, "DISTANCE_TO_EDGE")
    crack2 = g.mr(vor2.outputs["Distance"], 0.0, 0.02, 1.0, 0.0, smooth=True)
    crack = g.math("MAXIMUM", g.mul(crack, 0.55), crack2)
    # pintas de ferro do barro sangrando pelo esmalte (1-1,6 mm, esparsas) e furinhos raros
    iron = g.speck(P, 95.0, 0.075, 0.30, 0)
    iron = g.add(iron, g.mul(g.speck(P, 210.0, 0.10, 0.18, 1), 0.7), clamp=True)
    pin = g.speck(P, 130.0, 0.05, 0.05, 2)
    # cor
    body = g.mixc(g.mr(n_big, 0.25, 0.75), g.rgb(hexlin("#8E2E26")), g.rgb(hexlin("#A43830")))
    mott, _ = g.noise(P, 26.0, 3.0, 0.55)
    c = g.mixc(g.mr(n_cr, 0.3, 0.7, 0.0, 0.18), body, g.rgb(hexlin("#8A3018")))
    c = g.mixc(g.mr(mott, 0.30, 0.70, 0.0, 0.55), c, g.rgb(hexlin("#74221A")))
    c = g.mixc(g.math("MINIMUM", g.add(g.mul(pool, 0.95), g.add(g.mul(roll, 0.45), g.mul(stamp, 0.55))), 1.0),
               c, g.rgb(hexlin("#6E2412")))
    c = g.mixc(g.mul(halo, 0.45), c, g.rgb(hexlin("#B4552F")))
    c = g.mixc(g.mul(crack, 0.10), c, g.rgb(hexlin("#5A1E0C")))
    c = g.mixc(g.mul(iron, 0.85), c, g.rgb(hexlin("#3A1206")))
    c = g.mixc(g.mul(pin, 0.8), c, g.rgb(hexlin("#2A0E06")))
    c = g.mixc(brk, c, g.rgb(hexlin("#C98A63")))
    c = g.mixc(foot, c, g.rgb(hexlin("#6E4535")))
    rough = g.mixf(brk, 0.45, 0.55)
    rough = g.mixf(foot, rough, 0.80)
    coat = g.mul(g.sub(1.0, g.mul(brk, 0.75)), g.sub(1.0, foot))
    n_cv, _ = g.noise(P, 40.0, 1.0, 0.5)
    coat_r = g.add(0.05, g.add(g.mul(g.sub(n_cv, 0.5), 0.03), g.mul(crack, 0.02)))
    coat_r = g.add(coat_r, g.mul(pin, 0.25))
    coat_r = g.mixf(g.math("MAXIMUM", pool, g.mul(stamp, 0.8)), coat_r, 0.035)
    tint = g.mixc(pool, g.rgb((1.0, 0.94, 0.86, 1.0)), g.rgb((1.0, 0.82, 0.70, 1.0)))
    # relevos: ondulacao larga + barriga + selo; no coat: casca de laranja (4-6 mm) + crazing
    und, _ = g.noise(P, 22.0, 0.0, 0.5)
    n_base = g.bump(und, 1.0, 0.00022)
    n_base = g.bump(pillow(g, d_in, 0.38, 1.6), 1.0, 0.00045, normal=n_base)
    n_base = g.bump(stamp, 1.0, 0.0005, normal=n_base, invert=True)
    peel, _ = g.noise(P, 200.0, 2.0, 0.45)
    n_coat = g.bump(peel, 0.15, 0.0002, normal=n_base)
    n_coat = g.bump(g.math("MAXIMUM", crack, pin), 0.018, 0.0002, normal=n_coat, invert=True)
    bs = g.node("ShaderNodeBsdfPrincipled", subsurface_method="RANDOM_WALK")
    g.set(bs.inputs["Base Color"], c)
    g.set(bs.inputs["Roughness"], rough)
    g.set(bs.inputs["Normal"], n_base)
    bs.inputs["Subsurface Weight"].default_value = 0.08
    bs.inputs["Subsurface Radius"].default_value = (1.0, 0.45, 0.25)
    bs.inputs["Subsurface Scale"].default_value = 0.0015
    g.set(bs.inputs["Coat Weight"], coat)
    g.set(bs.inputs["Coat Roughness"], coat_r)
    bs.inputs["Coat IOR"].default_value = 1.52
    g.set(bs.inputs["Coat Tint"], tint)
    g.set(bs.inputs["Specular IOR Level"], g.mixf(g.math("MAXIMUM", brk, foot), 0.15, 0.45))
    g.set(bs.inputs["Coat Normal"], n_coat)
    g.set(g.out.inputs["Surface"], bs.outputs[0])
    return m


def mat_raw(stamp_img, sdf_img):
    """Cozinha e caixa (.72): terracota crua brunida, sheen de po, chamote, riscos de brunidor."""
    m = bpy.data.materials.new("terracota_brunida")
    g = G(m)
    P = g.obj
    x, y, z = g.sep(P)
    zc = g.mul(z, 100.0)
    edge = g.attr("edge_d")
    s = g.mr(g.sub(x, y), -0.025, 0.025, 0.0, 1.0, smooth=True)
    tan = g.vmath("NORMALIZE", g.mixv(s, (1.0, 0.0, 0.0), (0.0, -1.0, 0.0)))
    qa = g.vmath("MULTIPLY", P, (15.0, 120.0, 120.0))
    qb = g.vmath("MULTIPLY", P, (120.0, 15.0, 120.0))
    sa, _ = g.noise(qa, 1.0, 3.0, 0.6)
    sb, _ = g.noise(qb, 1.0, 3.0, 0.6)
    streak = g.mixf(s, sa, sb)
    burn = g.mr(streak, 0.52, 0.68, 0.0, 1.0, smooth=True)      # faixas brunidas (mais lisas)
    n_big, _ = g.noise(P, 9.0, 3.0, 0.5)
    n_mid, _ = g.noise(P, 120.0, 3.0, 0.5)
    speck = g.speck(P, 80.0, 0.09, 0.75, 0)
    speck = g.add(speck, g.mul(g.speck(P, 190.0, 0.10, 0.30, 1), 0.8), clamp=True)
    grain = g.speck(P, 75.0, 0.06, 0.07, 2)
    v3 = g.voronoi(P, 55.0, "F1")
    r3 = g.sep(v3.outputs["Color"])[2]
    edge_zone = g.mr(edge, 0.10, 0.25, 1.0, 0.0, smooth=True)
    chip = g.mul(g.mul(g.mr(v3.outputs["Distance"], 0.07, 0.10, 1.0, 0.0, smooth=True), g.mr(r3, 0.955, 0.96, 0.0, 1.0)), edge_zone)
    wear = g.mr(edge, 0.10, 0.24, 1.0, 0.0, smooth=True)
    foot = g.mr(zc, 0.16, 0.28, 1.0, 0.0, smooth=True)
    stamp = stamp_height(g, stamp_img, 0.09, (29.06 - 24.0) * CM, 1.75 * CM, 0.0101)
    base = g.mixc(g.mr(n_big, 0.3, 0.7), g.rgb(hexlin("#4A2826")), g.rgb(hexlin("#583430")))
    c = g.mixc(g.mul(burn, 0.16), base, g.rgb(hexlin("#42201B")))
    c = g.mixc(g.mul(wear, 0.55), c, g.rgb(hexlin("#7A4436")))
    c = g.mixc(g.mul(foot, 0.6), c, g.rgb(hexlin("#5A362C")))
    c = g.mixc(speck, c, g.rgb(hexlin("#2A1006")))
    c = g.mixc(grain, c, g.rgb(hexlin("#E8B898")))
    grog = g.speck(P, 130.0, 0.10, 0.22, 1)
    c = g.mixc(g.mul(grog, 0.8), c, g.rgb(hexlin("#9A5A44")))
    fire, _ = g.noise(P, 14.0, 3.0, 0.55)
    c = g.mixc(g.mr(fire, 0.35, 0.70, 0.0, 0.45), c, g.rgb(hexlin("#3C1610")))
    c = g.mixc(chip, c, g.rgb(hexlin("#B9714F")))
    rough = g.add(0.62, g.mul(g.sub(n_mid, 0.5), 0.16))
    rough = g.mixf(burn, rough, 0.50)
    rough = g.mixf(g.mul(wear, 0.6), rough, 0.48)
    rough = g.mixf(foot, rough, 0.82)
    rough = g.mixf(chip, rough, 0.88)
    und, _ = g.noise(P, 24.0, 0.0, 0.5)
    hgt = g.add(g.mul(und, 0.25), g.add(g.mul(streak, 0.04), g.mul(chip, -1.0)))
    nb = g.bump(hgt, 1.0, 0.0006)
    nb = g.bump(pillow(g, sdf_lookup(g, sdf_img, "tr"), 0.25, 1.4), 1.0, 0.0003, normal=nb)
    nb = g.bump(stamp, 1.0, 0.0005, normal=nb, invert=True)
    gr, _ = g.noise(P, 1400.0, 2.0, 0.5)
    nb = g.bump(gr, 0.05, 0.0001, normal=nb)
    bs = g.node("ShaderNodeBsdfPrincipled", subsurface_method="RANDOM_WALK")
    g.set(bs.inputs["Base Color"], c)
    g.set(bs.inputs["Roughness"], rough)
    g.set(bs.inputs["Normal"], nb)
    bs.inputs["Anisotropic"].default_value = 0.3
    g.set(bs.inputs["Tangent"], tan)
    bs.inputs["Subsurface Weight"].default_value = 0.05
    bs.inputs["Subsurface Radius"].default_value = (1.0, 0.45, 0.25)
    bs.inputs["Subsurface Scale"].default_value = 0.001
    bs.inputs["Specular IOR Level"].default_value = 0.25
    bs.inputs["Sheen Weight"].default_value = 0.15
    bs.inputs["Sheen Roughness"].default_value = 0.5
    bs.inputs["Sheen Tint"].default_value = (1.0, 1.0, 1.0, 1.0)
    g.set(g.out.inputs["Surface"], bs.outputs[0])
    return m


def mat_bronze():
    """Anel: faixa de bronze patinado escovado em circulo (05 sec. 3.5, opcao recomendada)."""
    m = bpy.data.materials.new("bronze_escovado")
    g = G(m)
    P = g.obj
    x, y, z = g.sep(P)
    rr = g.vmath("LENGTH", g.comb(x, y, 0.0))
    th = g.math("ARCTAN2", y, x)
    tn = g.node("ShaderNodeTangent", direction_type="RADIAL", axis="Z")
    # escovado em circulo: ruido fino no raio, lento ao longo da volta
    br, _ = g.noise(g.comb(g.mul(rr, 5000.0), g.mul(z, 5000.0), g.mul(th, 3.0)), 1.0, 3.0, 0.6)
    pat, _ = g.noise(P, 45.0, 3.0, 0.55)
    groove = g.mr(g.math("ABSOLUTE", g.sub(rr, 0.115)), 0.0004, 0.0009, 1.0, 0.0, smooth=True)
    patina = g.math("MAXIMUM", g.mr(pat, 0.45, 0.75, 0.0, 0.85), groove)
    base = g.mixc(patina, g.rgb(hexlin("#584A36")), g.rgb(hexlin("#2F2A22")))
    base = g.mixc(g.mul(g.mr(br, 0.3, 0.7), 0.25), base, g.rgb(hexlin("#5A3E2A")))
    rough = g.add(0.20, g.add(g.mul(g.sub(br, 0.5), 0.08), g.mul(patina, 0.12)))
    bs = g.node("ShaderNodeBsdfPrincipled")
    g.set(bs.inputs["Base Color"], base)
    bs.inputs["Metallic"].default_value = 1.0
    g.set(bs.inputs["Roughness"], rough)
    bs.inputs["Anisotropic"].default_value = 0.8
    g.set(bs.inputs["Tangent"], tn.outputs[0])
    bs.inputs["Specular Tint"].default_value = hexlin("#E8D8B8")
    g.set(g.out.inputs["Surface"], bs.outputs[0])
    return m


def mat_dot():
    """Ponto: o objeto mais espelhado. Porcelana biscoito (osso) mergulhada no esmalte terracota;
    a linha de mergulho com pingos, o pe cru e translucido deixa passar a lanterna (abajur)."""
    m = bpy.data.materials.new("porcelana_ponto")
    m.cycles.emission_sampling = "NONE"
    g = G(m)
    P = g.obj
    x, y, z = g.sep(P)
    zc = g.mul(z, 100.0)
    rr = g.vmath("LENGTH", g.comb(x, y, 0.0))
    circ = g.vmath("NORMALIZE", g.comb(x, y, 0.0))
    wob, _ = g.noise(P, 40.0, 2.0, 0.5)
    # torno: aneis concentricos descentrados (so no coat), paredes com cordoes de torno no biscoito
    cx = g.add(x, -0.0007)
    cy = g.add(y, 0.0004)
    r2 = g.vmath("LENGTH", g.comb(cx, g.mul(cy, 1.015), 0.0))
    fine = g.math("SINE", g.add(g.mul(r2, 2 * math.pi / 0.0013), g.mul(wob, 3.0)))
    broad = g.math("SINE", g.add(g.mul(r2, 2 * math.pi / 0.0052), g.mul(wob, 1.5)))
    top = g.mr(z, 0.036, 0.040, 0.0, 1.0, smooth=True)
    wall = g.math("SINE", g.add(g.mul(z, 2 * math.pi / 0.0042), g.mul(wob, 2.0)))
    # linha de mergulho: ondula com a mao, pingos esparsos descem 2-4 mm
    n_dip, _ = g.noise(g.vmath("SCALE", circ, scale=2.2), 1.0, 2.0, 0.5)
    n_drip, _ = g.noise(g.vmath("SCALE", circ, scale=9.0), 1.0, 1.0, 0.5)
    drip = g.mr(n_drip, 0.60, 0.70, 0.0, 1.0, smooth=True)
    dip_z = g.sub(g.add(0.72, g.mul(g.sub(n_dip, 0.5), 0.36)), g.mul(drip, 0.30))
    glz = g.mr(g.sub(zc, dip_z), -0.02, 0.02, 0.0, 1.0, smooth=True)
    bead = g.mul(g.mr(g.sub(zc, dip_z), 0.0, 0.16, 1.0, 0.0, smooth=True), glz)
    n_big, _ = g.noise(P, 30.0, 1.0, 0.5)
    glaze_c = g.mixc(g.mr(n_big, 0.3, 0.7), g.rgb(hexlin("#80301E")), g.rgb(hexlin("#903420")))
    glaze_c = g.mixc(g.mul(g.speck(P, 120.0, 0.09, 0.30, 1), 0.75), glaze_c, g.rgb(hexlin("#3A1206")))
    kaki, _ = g.noise(P, 60.0, 4.0, 0.6)
    glaze_c = g.mixc(g.mr(kaki, 0.40, 0.75, 0.0, 0.40), glaze_c, g.rgb(hexlin("#4E1A0C")))
    glaze_c = g.mixc(g.mul(bead, 0.8), glaze_c, g.rgb(hexlin("#6E2410")))
    bis = g.mixc(g.mr(n_big, 0.3, 0.7), g.rgb(hexlin("#D2C4AF")), g.rgb(hexlin("#DDD1BF")))
    bis = g.mixc(g.speck(P, 160.0, 0.08, 0.12, 0), bis, g.rgb(hexlin("#8A6A50")))
    # quebra do esmalte na borda arredondada (aresta convexa, normal ~50 graus): o barro claro aparece
    nzd = g.sep(g.geo.outputs["Normal"])[2]
    rimb = g.mul(g.mul(g.mr(nzd, 0.42, 0.58, 0.0, 1.0, smooth=True), g.mr(nzd, 0.72, 0.88, 1.0, 0.0, smooth=True)),
                 g.mr(wob, 0.25, 0.75, 0.55, 1.0))
    glaze_c = g.mixc(g.mul(rimb, 0.55), glaze_c, g.rgb(hexlin("#C27A54")))
    c = g.mixc(glz, bis, glaze_c)
    h_coat = g.mul(g.add(g.mul(fine, 0.10), g.mul(broad, 0.5)), top)
    n_coat = g.bump(h_coat, 1.0, 0.000012)
    n_base = g.bump(g.mul(g.mul(wall, 0.5), g.sub(1.0, top)), 1.0, 0.00004)
    n_base = g.bump(bead, 1.0, 0.0003, normal=n_base)
    emv = g.node("ShaderNodeValue")
    emv.name = "lanterna_forca"
    emv.outputs[0].default_value = 0.0
    lw = g.node("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.5
    thin = g.add(0.75, g.mul(g.mr(zc, 0.0, 1.2, 1.0, 0.0), 0.35))   # mais luz perto da fonte
    glow = g.mul(g.mul(g.sub(1.0, glz), thin), emv.outputs[0])
    bs = g.node("ShaderNodeBsdfPrincipled", subsurface_method="RANDOM_WALK")
    g.set(bs.inputs["Base Color"], c)
    g.set(bs.inputs["Roughness"], g.mixf(glz, 0.72, 0.30))
    g.set(bs.inputs["Normal"], n_base)
    g.set(bs.inputs["Subsurface Weight"], g.mixf(glz, 0.30, 0.35))
    bs.inputs["Subsurface Radius"].default_value = (1.0, 0.5, 0.3)
    bs.inputs["Subsurface Scale"].default_value = 0.004
    g.set(bs.inputs["Coat Weight"], g.mul(glz, g.sub(1.0, g.mul(rimb, 0.5))))
    bs.inputs["Coat Roughness"].default_value = 0.05
    bs.inputs["Coat IOR"].default_value = 1.52
    bs.inputs["Coat Tint"].default_value = (1.0, 0.92, 0.84, 1.0)
    g.set(bs.inputs["Coat Normal"], n_coat)
    g.set(bs.inputs["Specular IOR Level"], g.mixf(glz, 0.45, 0.2))
    g.set(bs.inputs["Sheen Weight"], g.mul(g.sub(1.0, glz), 0.15))
    bs.inputs["Emission Color"].default_value = hexlin("#FFC08A")
    g.set(bs.inputs["Emission Strength"], glow)
    g.set(g.out.inputs["Surface"], bs.outputs[0])
    m["emission_node"] = emv.name
    return m


def mat_floor(fp_img, halo_img):
    """Basalto levigado quente (s ~0,33), grao legivel, polimento em manchas, sombra de contato por AO."""
    m = bpy.data.materials.new("basalto_levigado")
    g = G(m)
    P = g.obj
    x, y, z = g.sep(P)
    uv = g.comb(g.add(g.mul(x, 0.5 / FP_HALF), 0.5), g.add(g.mul(y, 0.5 / FP_HALF), 0.5), 0.0)
    fp = g.sep(g.image(fp_img, uv, "Linear"))[0]
    halo = g.sep(g.image(halo_img, uv, "Linear"))[0]
    s1, _ = g.noise(P, 3.0, 4.0, 0.55)
    s2, _ = g.noise(P, 1.6, 3.0, 0.5)
    gr, _ = g.noise(P, 1300.0, 2.0, 0.6)
    gr2, _ = g.noise(P, 420.0, 3.0, 0.6)
    val = g.add(1.0, g.add(g.mul(g.sub(s1, 0.5), 0.16), g.add(g.mul(g.sub(s2, 0.5), 0.10),
                                                               g.add(g.mul(g.sub(gr, 0.5), 0.10), g.mul(g.sub(gr2, 0.5), 0.10)))))
    base = g.mixc(g.mr(val, 0.86, 1.14), g.rgb(hexlin("#19140F")), g.rgb(hexlin("#241E18")))
    xt = g.speck(P, 260.0, 0.10, 0.20, 0)                     # cristais claros (feldspato) ~0,8 mm
    base = g.mixc(g.mul(xt, 0.55), base, g.rgb(hexlin("#4A4238")))

    ao = g.node("ShaderNodeAmbientOcclusion", samples=12, only_local=False)
    ao.inputs["Distance"].default_value = 0.009
    base = g.mixc(g.sub(1.0, ao.outputs["AO"]), base, g.rgb(hexlin("#0C0A08")))
    pol, _ = g.noise(P, 4.5, 3.0, 0.5)
    rough = g.add(0.42, g.mul(g.sub(pol, 0.5), 0.12))
    rough = g.mixf(fp, rough, 0.395)
    rough = g.add(rough, g.mul(xt, -0.15))
    rough = g.mixf(g.mul(halo, 0.35), rough, 0.47)
    nb = g.bump(g.noise(P, 70.0, 3.0, 0.5)[0], 0.03, 0.0004)
    nb = g.bump(gr2, 0.02, 0.0002, normal=nb)
    bs = g.node("ShaderNodeBsdfPrincipled")
    g.set(bs.inputs["Base Color"], base)
    g.set(bs.inputs["Roughness"], rough)
    g.set(bs.inputs["Normal"], nb)
    bs.inputs["Specular IOR Level"].default_value = 0.5
    g.set(g.out.inputs["Surface"], bs.outputs[0])
    return m


def mat_card(name, w, h, strength, col_hex, mode="band", lo=0.25, feather=0.08):
    """Cartao emissivo (o 'desenho' do esmalte). mode 'band': faixa com degrade lo -> 1 no lado curto e
    bordas definidas (feather pequeno = janela de borda nitida, 05 sec. 3.2); 'line': fio uniforme."""
    m = bpy.data.materials.new(name)
    m.cycles.emission_sampling = "FRONT"
    g = G(m)
    x, y, z = g.sep(g.obj)
    u = g.add(g.mul(x, 1.0 / w), 0.5)
    v = g.add(g.mul(y, 1.0 / h), 0.5)
    if mode == "band":
        prof = g.mr(v, 0.0, 1.0, lo, 1.0, smooth=False)
        prof = g.mul(prof, g.mul(g.mr(v, 0.0, feather, 0.0, 1.0, smooth=True), g.mr(v, 1.0 - feather, 1.0, 1.0, 0.0, smooth=True)))
    else:
        prof = g.mul(g.mr(v, 0.0, 0.3, 0.0, 1.0, smooth=True), g.mr(v, 0.7, 1.0, 1.0, 0.0, smooth=True))
    fu = g.mul(g.mr(u, 0.0, 0.10, 0.0, 1.0, smooth=True), g.mr(u, 0.90, 1.0, 1.0, 0.0, smooth=True))
    em = g.node("ShaderNodeEmission")
    em.inputs["Color"].default_value = hexlin(col_hex)
    g.set(em.inputs["Strength"], g.mul(g.mul(prof, fu), strength))
    g.set(g.out.inputs["Surface"], em.outputs[0])
    return m

def mat_mask():
    """Passe de medicao: R = indice + normal x, G = normal z, B = normal y (mundo)."""
    m = bpy.data.materials.new("mascara_medicao")
    g = G(m)
    oi = g.node("ShaderNodeObjectInfo")
    nx, ny, nz = g.sep(g.geo.outputs["Normal"])
    r = g.add(oi.outputs["Object Index"], g.add(0.25, g.mul(g.add(g.mul(nx, 0.5), 0.5), 0.5)))
    col = g.comb(r, g.add(g.mul(nz, 0.5), 0.5), g.add(g.mul(ny, 0.5), 0.5))
    em = g.node("ShaderNodeEmission")
    g.set(em.inputs["Color"], col)
    em.inputs["Strength"].default_value = 1.0
    g.set(g.out.inputs["Surface"], em.outputs[0])
    return m


# ----------------------------------------------------------------------------- cena
CAM_TGT_Z = H_ST * CM


def camera_pose(dev, el_base):
    az = math.radians(-90.0 - 5.0 * dev)
    el = math.radians(el_base - 4.0 * dev)
    dist = 2.2 - 0.08 * dev
    return az, el, dist


def sph(az, el, d, tgt=(0.0, 0.0, 0.0)):
    return Vector(tgt) + d * Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)))


def build_scene(frame, ls=None, el_base=64.0):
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
        "bronze": mat_bronze(),
        "dot": mat_dot(),
        "floor": mat_floor(fp_img, halo_img),
    }

    meshes, rings, info = {}, {}, {}
    for key in ("tl", "tr"):
        me, inf = build_station_mesh(key)
        me.materials.append(M["glazed"] if STATIONS[key]["glazed"] else M["raw"])
        meshes[key] = me
        info[key] = inf
        rme = build_ring_mesh(key)
        rme.materials.append(M["bronze"])
        rings[key] = rme

    th = math.radians(st["rot_deg"])
    Rz = Matrix.Rotation(-th, 4, "Z")
    objs = {}
    for key, sd in STATIONS.items():
        ob = link(bpy.data.objects.new("estacao_" + sd["name"], meshes[sd["mesh"]]))
        d = Vector((sd["diag"][0], sd["diag"][1], 0.0)).normalized() * (st["offset_cm"][key] * CM)
        loc = Rz @ d
        ob.location = (loc.x, loc.y, 0.00005)
        ob.rotation_euler = (0.0, 0.0, sd["rot"] - th)
        ob.pass_index = sd["idx"]
        ob["svg_path_id"] = sd["path"]
        ob["svg_opacity"] = markgeo.PATHS[sd["path"]][1]
        ob["station"] = sd["name"]
        ob["role"] = "MARK"
        r = link(bpy.data.objects.new("anel_" + sd["name"], rings[sd["mesh"]]))
        r.parent = ob
        r.pass_index = IDX_RING
        r["role"] = "RING"
        objs[key] = (ob, r)

    dot = link(bpy.data.objects.new("ponto_mesa", build_dot_mesh()))
    dot.data.materials.append(M["dot"])
    dot.pass_index = IDX_DOT
    dot["role"] = "TABLE"
    em = M["dot"].node_tree.nodes[M["dot"]["emission_node"]]
    em.outputs[0].default_value = 0.08 * st["lantern"] * ls.get("emit", 1.0)

    fl_me = mesh_from("piso", [(-4, -4, 0), (4, -4, 0), (4, 4, 0), (-4, 4, 0)], [[0, 1, 2, 3]])
    floor = link(bpy.data.objects.new("basalto", fl_me))
    floor.data.materials.append(M["floor"])
    floor.pass_index = IDX_FLOOR
    floor["role"] = "STATIC"

    stations = [o for o, _ in objs.values()]
    ringobs = [r for _, r in objs.values()]

    def coll(name, items):
        c = bpy.data.collections.new(name)
        for o in items:
            c.objects.link(o)
        return c

    # ---- luzes: galeria escura quente (05 sec. 3.2). Coordenadas em metros, +Y = atras, +X = direita.
    def area(name, sx, sy, pos, aim, power, temp, spread=None, vis="all"):
        L = bpy.data.lights.new(name, "AREA")
        L.shape = "RECTANGLE"
        L.size, L.size_y = sx, sy
        L.energy = power
        if temp is None:
            L.use_temperature = False
        else:
            L.use_temperature = True
            L.temperature = temp
        if spread is not None:
            L.spread = math.radians(spread)
        o = link(bpy.data.objects.new(name, L))
        pos, aim = Vector(pos), Vector(aim)
        o.location = pos
        o.rotation_euler = (aim - pos).to_track_quat("-Z", "Y").to_euler()
        o.visible_camera = False
        if vis == "glossy":
            o.visible_diffuse = False
            o.visible_transmission = False
            o.visible_volume_scatter = False
        elif vis == "diffuse":
            o.visible_glossy = False
            o.visible_transmission = False
            o.visible_volume_scatter = False
        o["role"] = "LIGHT"
        return o

    lights = {}
    # 1. key "claraboia": mira ALEM da marca (feathering), a marca fica na queda do feixe
    lights["key"] = area("key_claraboia", 0.9, 0.6, (0.45, 0.55, 0.85), (ls.get("kax", 0.18), ls.get("kay", 0.20), 0.0),
                         ls.get("key", 1.0) * 3.6, ls.get("ktemp", 4000.0), spread=ls.get("spread", 60.0))
    # o mesmo key, mais fraco, so para o bronze (o corpo patinado le a ~25 %, como o anel do SVG)
    lights["ringkey"] = area("key_bronze", 0.9, 0.6, (0.45, 0.55, 0.85), (ls.get("kax", 0.18), ls.get("kay", 0.20), 0.0),
                             ls.get("ringkey", 1.0) * 1.1, 3800, spread=ls.get("spread", 60.0))
    # o key tambem cai na pedra, fraco: poca atras-direita e sombra longa e macia para a frente-esquerda (o texto)
    Lf = bpy.data.lights.new("key_pedra", "SPOT")
    Lf.energy = ls.get("floorkey", 1.0) * 42.0
    Lf.spot_size = math.radians(ls.get("fcone", 27.0))
    Lf.spot_blend = 1.0
    Lf.shadow_soft_size = 0.20
    Lf.use_temperature = True
    Lf.temperature = 3600
    fo = link(bpy.data.objects.new("key_pedra", Lf))
    fo.location = (0.45, 0.55, 0.85)
    fo.rotation_euler = (Vector((ls.get("fax", -0.04), ls.get("fay", -0.03), 0.0)) - fo.location).to_track_quat("-Z", "Y").to_euler()
    fo.visible_camera = False
    fo["role"] = "LIGHT"
    lights["floorkey"] = fo
    # poca de luz no chao (M1 com a poca do M3): spot de galeria alto, borda muito macia, so na pedra
    Ls = bpy.data.lights.new("poca_spot", "SPOT")
    Ls.energy = ls.get("pool", 1.0) * 2.0
    Ls.spot_size = math.radians(ls.get("pcone", 42.0))
    Ls.spot_blend = 1.0
    Ls.shadow_soft_size = 0.12
    Ls.use_temperature = True
    Ls.temperature = 3500
    so = link(bpy.data.objects.new("poca_spot", Ls))
    so.location = sph(math.radians(55.0), math.radians(76.0), 1.3, (0.0, 0.0, 0.0))
    so.rotation_euler = (Vector((0.0, 0.0, 0.0)) - so.location).to_track_quat("-Z", "Y").to_euler()
    so.visible_camera = False
    so["role"] = "LIGHT"
    lights["pool"] = so
    # 3. recorte baixo atras (4200 K): fio na aresta de tras dos chanfros
    lights["rim"] = area("recorte_baixo", 1.6, 0.05, (0.30, 1.05, 0.28), (0.0, 0.0, 0.02),
                         ls.get("rim", 1.0) * 7.5, 4200)
    # 4. kicker frontal baixo, so glossy: o "fio Apple" na aresta de baixo de cada estacao
    lights["kick"] = area("kicker_frontal", 0.8, 0.04, (0.25, -1.20, 0.55), (0.0, 0.0, 0.02),
                          ls.get("kick", 1.0) * 3.0, 3800, vis="glossy")
    # 5. fio lateral direito, vertical, so glossy (do lado esquerdo, nada: negativo)
    lights["side"] = area("fio_lateral_dir", 0.05, 0.5, (1.10, 0.45, 0.10), (0.0, 0.0, 0.02),
                          ls.get("side", 1.0) * 1.8, 3800, vis="glossy")
    # 7. rebatimento osso (substitui o fill): so difuso, da frente-direita, baixo
    lights["bounce"] = area("rebatimento_osso", 1.2, 0.5, (0.85, -0.95, 0.30), (0.0, 0.0, 0.02),
                            ls.get("bounce", 1.0) * 12.0, None, vis="diffuse")
    lights["bounce"].data.color = hexlin("#E9DFCF")[:3]

    # 2. cartao emissivo no ANGULO DE ESPELHO das faces superiores (elevacao da camera, lado oposto),
    #    calculado na pose de repouso; girado ~15 graus no proprio plano para a faixa cruzar na diagonal
    az0, el0, _ = camera_pose(0.0, el_base)
    tgt_top = Vector((0.0, 0.0, CAM_TGT_Z))
    card_pos = sph(az0 + math.pi, el0, 1.0, tgt_top)

    def card(name, w, h, pos, roll_deg, mat, receivers, offset_v=0.0):
        me = mesh_from(name, [(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [[0, 1, 2, 3]])
        ob = link(bpy.data.objects.new(name, me))
        q = (tgt_top - pos).to_track_quat("Z", "Y") @ Quaternion((0.0, 0.0, 1.0), math.radians(roll_deg))
        ob.rotation_euler = q.to_euler()
        ob.location = pos + q @ Vector((0.0, offset_v, 0.0))
        me.materials.append(mat)
        ob.visible_camera = False
        ob.visible_diffuse = False
        ob.visible_shadow = False
        ob.visible_transmission = False
        ob.visible_volume_scatter = False
        ob.light_linking.receiver_collection = receivers
        ob["role"] = "LIGHT"
        return ob

    card_recv = coll("cartao_recebe", [o for k, (o, _) in objs.items() if STATIONS[k]["glazed"]] + [dot])
    croll = ls.get("croll", 15.0)
    ls.setdefault("coff", 0.05)
    cw = ls.get("cw", 0.15)
    lights["card"] = card("cartao_faixa", 0.80, cw, card_pos, croll,
                          mat_card("cartao_faixa_em", 0.80, cw, ls.get("card", 1.0) * 20.0, "#FFE6CC", "band",
                                   lo=ls.get("clo", 0.25)),
                          card_recv, offset_v=ls.get("coff", 0.0))
    lights["line"] = card("cartao_fio", 0.80, 0.024, card_pos, croll,
                          mat_card("cartao_fio_em", 0.80, 0.024, ls.get("line", 1.0) * 24.0, "#FFE9D4", "line"),
                          card_recv, offset_v=ls.get("coff", 0.0) + ls.get("loff", 0.17))
    soft_mat = mat_card("cartao_macio_em", 1.0, 0.75, ls.get("soft", 1.0) * 0.8, "#FFE2C8", "band", lo=0.0, feather=0.35)
    lights["soft"] = card("cartao_macio", 1.0, 0.75, sph(az0 + math.pi, el0, 1.12, tgt_top), croll, soft_mat, card_recv)
    # faixa estreita so para o bronze: a estria anisotropica sem acender o corpo patinado
    strip_recv = coll("faixa_recebe", ringobs)
    lights["strip"] = card("faixa_bronze", 0.60, 0.12, card_pos, croll,
                           mat_card("faixa_emissao", 0.60, 0.12, ls.get("strip", 1.0) * 8.0, "#FFE6CC", "line"),
                           strip_recv)
    edge_recv = coll("fios_recebem", stations + ringobs + [dot])
    for k in ("rim", "kick", "side"):
        lights[k].light_linking.receiver_collection = edge_recv
    lights["bounce"].light_linking.receiver_collection = coll("rebatimento_recebe", stations + ringobs + [dot])
    lights["key"].light_linking.receiver_collection = coll("key_recebe", stations + [dot])
    lights["pool"].light_linking.receiver_collection = coll("poca_recebe", [floor])
    lights["ringkey"].light_linking.receiver_collection = coll("key_bronze_recebe", ringobs)
    lights["floorkey"].light_linking.receiver_collection = coll("key_pedra_recebe", [floor])

    # 6. lanterna (o ponto): faces internas e anel; vazamento so na pedra, curto (sem X de luz)
    def point(name, loc, radius, power, temp=2100):
        Lp = bpy.data.lights.new(name, "POINT")
        Lp.shadow_soft_size = radius
        Lp.energy = power
        Lp.use_temperature = True
        Lp.temperature = temp
        o = link(bpy.data.objects.new(name, Lp))
        o.location = loc
        o["role"] = "LIGHT"
        return o

    opened = sum(st["offset_cm"].values()) / (4 * 3.5)
    lights["lantern"] = point("lanterna", (0, 0, 0.022), 0.028, (0.45 + 1.4 * opened) * st["lantern"] * ls.get("lan", 1.0))
    lights["leak"] = point("lanterna_vazamento", (0, 0, 0.012), 0.035, 1.0)
    leak_profile(lights["leak"].data, ls.get("leakk", 14.0) * (0.30 + 1.0 * opened) * st["lantern"] * ls.get("leak", 1.0))
    lights["lantern"].light_linking.receiver_collection = coll("lanterna_recebe", stations + ringobs)
    lights["lantern"].light_linking.blocker_collection = coll("lanterna_bloqueia", stations + ringobs)
    lights["leak"].light_linking.receiver_collection = coll("so_pedra", [floor])
    lights["leak"].light_linking.blocker_collection = coll("vazamento_bloqueia", stations + ringobs)

    w = bpy.data.worlds.new("mundo")
    sc.world = w
    bg = w.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = hexlin("#0B0907")
    bg.inputs["Strength"].default_value = 0.25 * ls.get("world", 1.0)

    # ---- camera: 85 mm, ~2,2 m, 64 graus, respiracao de 18 s (orbita 5, -4, -8 cm) (01 sec. 1 A)
    cd = bpy.data.cameras.new("cam")
    cd.lens = 85.0
    cd.sensor_width = 36.0
    cd.sensor_fit = "HORIZONTAL"
    cd.shift_x = -0.08
    cd.shift_y = 0.03
    cd.clip_start = 0.05
    cd.clip_end = 20.0
    cam = link(bpy.data.objects.new("camera", cd))
    az, el, dist = camera_pose(st["cam_dev"], el_base)
    cam.location = sph(az, el, dist, tgt_top)
    cam.rotation_euler = (tgt_top - cam.location).to_track_quat("-Z", "Y").to_euler()
    cd.dof.use_dof = True
    cd.dof.focus_distance = (Vector((0, 0, H_DOT * CM)) - cam.location).length
    cd.dof.aperture_fstop = 4.5
    cd.dof.aperture_blades = 9
    cam["role"] = "CAMERA"
    sc.camera = cam
    return {"state": st, "objs": objs, "dot": dot, "floor": floor, "cam": cam, "info": info, "lights": lights,
            "card_pos": list(card_pos)}


def leak_profile(light, power):
    """Lanterna vista pela pedra: queda 1/d, pouca luz para baixo. Curta: so a poca em volta do ponto."""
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


def configure_render(sc, res, samples, exposure, look):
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
    cy.transmission_bounces = 8
    cy.transparent_max_bounces = 8
    cy.volume_bounces = 0
    cy.sample_clamp_indirect = 10.0
    cy.blur_glossy = 0.5
    cy.caustics_reflective = False
    cy.caustics_refractive = False
    cy.filter_width = 1.5
    vs = sc.view_settings
    vs.view_transform = "AgX"
    vs.look = look.replace("_", " ")
    vs.exposure = 0.0 if exposure is None else exposure
    vs.gamma = 1.0
    sc.display_settings.display_device = "sRGB"
    sc.render.dither_intensity = 1.0
    ims = sc.render.image_settings
    ims.file_format = "PNG"
    ims.color_mode = "RGB"
    ims.color_depth = "16"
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


def render_mask(sc, info, path):
    """Passe de medicao (indice + normais), 1 amostra por pixel, filtro caixa, sem DOF, EXR linear."""
    vl = sc.view_layers[0]
    vl.material_override = mat_mask()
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


# ----------------------------------------------------------------------------- pos (vinheta, piso do preto)
def load_png(path):
    img = bpy.data.images.load(path, check_existing=False)
    img.colorspace_settings.name = "Non-Color"
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return a.reshape(h, w, 4)[::-1, :, :3].astype(np.float64)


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
    old_fmt = sc.render.image_settings.file_format
    sc.render.image_settings.file_format = "PNG"
    old = sc.render.image_settings.color_depth
    sc.render.image_settings.color_depth = "8"
    img.save()
    sc.render.image_settings.color_depth = old
    sc.render.image_settings.file_format = old_fmt
    bpy.data.images.remove(img)


def grade(rgb):
    """01 sec. 3.4: vinheta -0,35 EV nos cantos e -0,5 EV na borda esquerda; piso do preto em #120E0A."""
    h, w, _ = rgb.shape
    yy, xx = np.mgrid[0:h, 0:w]
    u = (xx + 0.5) / w
    v = (yy + 0.5) / h
    rx, ry = (u - 0.58) / 0.62, (v - 0.53) / 0.62
    rad = np.clip(np.sqrt(rx * rx + ry * ry), 0, 1.5)
    ev = -0.35 * np.clip((rad - 0.45) / 0.55, 0, 1) ** 1.6
    ev += -0.5 * np.clip(1 - u / 0.38, 0, 1) ** 1.5
    lin = srgb_to_lin(rgb) * (2.0 ** ev)[..., None]
    # sombras ~15 % menos saturadas que os meios-tons (01 sec. 3.4), so abaixo de L ~0,08
    L = lin @ LUMW
    k = 0.20 * np.clip(1.0 - L / 0.08, 0.0, 1.0)[..., None]
    lin = lin * (1 - k) + L[..., None] * k
    floor = srgb_to_lin([0x12 / 255, 0x0E / 255, 0x0A / 255])
    lin = lin * (1 - floor) + floor
    return lin_to_srgb(lin)


# ----------------------------------------------------------------------------- medicao (05 sec. 1.1 e 3.1)
def erode(m, r=1):
    out = m.copy()
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            out &= np.roll(np.roll(m, dy, axis=0), dx, axis=1)
    return out


def stats_L(lum, sel):
    v = lum[sel]
    if v.size < 20:
        return None
    p = np.percentile(v, [2, 5, 50, 95, 98])
    return {"n": int(v.size), "p02": round(float(p[0]), 4), "p05": round(float(p[1]), 4), "p50": round(float(p[2]), 4),
            "p95": round(float(p[3]), 4), "p98": round(float(p[4]), 4), "p95_p05": round(float(p[3] / max(p[1], 1e-6)), 2)}


def measure(scene_info, rgb, mask):
    sc = bpy.context.scene
    cam = scene_info["cam"]
    h, w, _ = rgb.shape
    out = {}
    lin = srgb_to_lin(rgb)
    lum = lin @ LUMW
    sat = hsv_sat(rgb)
    yy, xx = np.mgrid[0:h, 0:w]
    u, v = (xx + 0.5) / w, (yy + 0.5) / h
    # --- regua 05 sec. 1.1: mascara "marca" (pixels quentes e saturados)
    R8, G8, B8 = rgb[..., 0] * 255, rgb[..., 1] * 255, rgb[..., 2] * 255
    brand = (R8 > 90) & (sat > 0.45) & (R8 > G8) & (G8 >= B8 - 5)
    if brand.sum() > 50:
        bl = lum[brand]
        order = np.argsort(bl)
        cols = rgb[brand][order]
        out["brand"] = {"sat_mean": round(float(sat[brand].mean()), 3), "median_hex": to_hex(cols[len(cols) // 2]),
                        "p998_hex": to_hex(cols[int(len(cols) * 0.998)]),
                        "ratio_p98_p02": round(float(np.percentile(bl, 98) / max(np.percentile(bl, 2), 1e-6)), 2),
                        "frac_frame": round(float(brand.mean()), 4)}
    hi = lum > 0.6
    out["frac_L_over_0.6"] = round(float(hi.mean()) * 100, 3)   # em %
    ell = ((u - 0.58) / 0.30) ** 2 + ((v - 0.53) / 0.28) ** 2 <= 1.0
    out["frac_L_over_0.6_outside_center_pct"] = round(float((hi & ~ell).mean()) * 100, 4)
    if mask is not None:
        idx, nx, ny, nz = mask
        objm = (idx >= 1) & (idx <= 6)
        out["frac_L_over_0.6_of_object_pct"] = round(float((hi & objm).sum() / max(objm.sum(), 1)) * 100, 3)
        rmask = {}
        top = nz > 0.97
        rmask["top_glazed"] = erode(np.isin(idx, [1, 3]) & top, 2)
        rmask["top_raw"] = erode(np.isin(idx, [2, 4]) & top, 2)
        rmask["top_tl"] = erode((idx == 1) & top, 2)
        rmask["top_tr"] = erode((idx == 2) & top, 2)
        rmask["front_glazed"] = erode(np.isin(idx, [1, 3]) & (np.abs(nz) < 0.25) & (ny < -0.6), 1)
        rmask["front_raw"] = erode(np.isin(idx, [2, 4]) & (np.abs(nz) < 0.25) & (ny < -0.6), 1)
        rmask["right_side"] = erode(np.isin(idx, [1, 2, 3, 4]) & (np.abs(nz) < 0.25) & (nx > 0.6), 1)
        rmask["chamfer_glazed"] = np.isin(idx, [1, 3]) & (nz > 0.30) & (nz < 0.93)
        rmask["dot_top"] = erode((idx == IDX_DOT) & (nz > 0.9), 2)
        rmask["dot_wall"] = erode((idx == IDX_DOT) & (np.abs(nz) < 0.3), 1)
        rmask["ring"] = idx == IDX_RING
        rmask["floor"] = idx == IDX_FLOOR
        for k, sel in rmask.items():
            s = stats_L(lum, sel)
            if s is not None:
                s["median_hex"] = to_hex(np.median(rgb[sel], axis=0))
                s["sat_median"] = round(float(np.median(sat[sel])), 3)
            out["L_" + k] = s
        # banda do cartao no topo do esmaltado: fracao com L > 0,40 (meta 25-40 %), pico
        tg = rmask["top_glazed"]
        if tg.sum() > 50:
            out["band_frac_top_glazed"] = round(float((lum[tg] > 0.40).mean()), 3)
            out["band_peak_top_glazed"] = round(float(np.percentile(lum[tg], 99.5)), 3)
        # fios dos chanfros: fracao do chanfro acima de L 0,35
        cg = rmask["chamfer_glazed"]
        if cg.sum() > 50:
            out["chamfer_frac_over_0.35"] = round(float((lum[cg] > 0.35).mean()), 3)
            out["chamfer_p99"] = round(float(np.percentile(lum[cg], 99)), 3)

        # ancora: terco iluminado (o mais perto do key, em espaco de tela) do topo do sup-esq e do sup-dir
        def screen(wp):
            co = world_to_camera_view(sc, cam, Vector(wp))
            return np.array([co.x * w, (1 - co.y) * h])

        kdir = screen((0.45, 0.55, H_ST * CM)) - screen((0.0, 0.0, H_ST * CM))
        kdir /= np.linalg.norm(kdir)
        for key, sel, target in (("tl", rmask["top_tl"], "#C33C18"), ("tr", rmask["top_tr"], "#933116")):
            if sel.sum() < 60:
                continue
            proj = xx[sel] * kdir[0] + yy[sel] * kdir[1]
            third = proj >= np.percentile(proj, 66.7)
            cols = rgb[sel][third]
            ls_ = lum[sel][third]
            base_cols = cols[ls_ < 0.30] if (ls_ < 0.30).sum() > 20 else cols
            med = np.median(base_cols, axis=0)
            out["anchor_" + key] = {"hex": to_hex(med), "target": target, "dE76": round(delta_e(med, hex01(target)), 2),
                                    "sat": round(float(hsv_sat(med[None])[0]), 3)}
            far = proj <= np.percentile(proj, 33.3)
            out["anchor_" + key]["far_third_hex"] = to_hex(np.median(rgb[sel][far], axis=0))
            if key == "tr":
                out["anchor_tr"]["dE76_alt_8E4630"] = round(delta_e(med, hex01("#8E4630")), 2)
        # ponto x esmaltado: diferenca em EV do corpo (mediana) e do realce (p99)
        if out.get("L_dot_top") and out.get("L_top_glazed"):
            out["dot_vs_glazed_EV"] = round(math.log2(out["L_dot_top"]["p50"] / out["L_top_glazed"]["p50"]), 2)
            out["dot_highlight_p99"] = round(float(np.percentile(lum[rmask["dot_top"]], 99)), 3)
        # bronze: brilho do anel no quadro
        out["ring_bright_frac_frame_pct"] = round(float((rmask["ring"] & hi).mean()) * 100, 4)
        # cor de apoio na caixa da marca: bronze (anel) + osso (pe do ponto, s < 0,4) + quebra clara
        ys_, xs_ = np.nonzero(objm)
        if xs_.size:
            box = (slice(ys_.min(), ys_.max() + 1), slice(xs_.min(), xs_.max() + 1))
            area_box = (ys_.max() - ys_.min() + 1) * (xs_.max() - xs_.min() + 1)
            bone = (idx == IDX_DOT) & (sat < 0.40) & (lum > 0.05)
            support = (rmask["ring"] | bone)[box].sum() / area_box
            out["support_frac_markbox"] = round(float(support), 4)
            out["mark_box_frac"] = {"x": [round(xs_.min() / w, 4), round(xs_.max() / w, 4)],
                                    "y": [round(ys_.min() / h, 4), round(ys_.max() / h, 4)],
                                    "width_frac": round((xs_.max() - xs_.min()) / w, 4)}
        fl = rmask["floor"]
        out["floor_pool_p995"] = round(float(np.percentile(lum[fl], 99.5)), 4)
        out["floor_pool_p995_hex"] = to_hex(np.percentile(rgb[fl], 99.5, axis=0))
    for name, (fx, fy) in {"corner_tl": (0.05, 0.05), "corner_bl": (0.05, 0.95), "corner_tr": (0.95, 0.05),
                           "corner_br": (0.95, 0.95), "left_mid": (0.08, 0.5)}.items():
        x, y = int(fx * w), int(fy * h)
        c = rgb[y - 6:y + 6, x - 6:x + 6].reshape(-1, 3).mean(axis=0)
        out[name] = to_hex(c)
    zones = {"brand_top_left": (0, 0, 0.40, 0.34), "copy_bottom_left": (0, 0.77, 0.52, 1.0),
             "control_top_right": (0.86, 0, 1.0, 0.16)}
    for name, (x0, y0, x1, y1) in zones.items():
        sub = rgb[int(y0 * h):int(y1 * h), int(x0 * w):int(x1 * w)] @ LUMW
        out["zone_" + name] = {"p999": round(float(np.percentile(sub, 99.9)), 4), "mean": round(float(sub.mean()), 4)}
    mx = rgb.max(axis=2)
    r_, g_, b_ = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    hue = np.degrees(np.arctan2(np.sqrt(3) * (g_ - b_), 2 * r_ - g_ - b_)) % 360
    out["forbidden_hue_frac"] = float(((hue > 160) & (hue < 260) & (sat > 0.06) & (mx > 0.08)).mean())
    out["over_white_frac"] = float(((r_ > 0xFF / 255 - 1e-6) & (g_ >= 0xE6 / 255) & (b_ >= 0xD6 / 255)).mean())
    out["min_hex"] = to_hex(rgb.reshape(-1, 3).min(axis=0))
    co = world_to_camera_view(sc, cam, Vector((0, 0, H_DOT * CM)))
    out["dot_center_frame"] = [round(co.x, 4), round(1 - co.y, 4)]
    return out


# ----------------------------------------------------------------------------- composto do login (metodo da rodada 1)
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
    PW = 1268
    N = frame_rgb.shape[0]
    side = PW
    R = resample_matrix(N, side)
    lin = srgb_to_lin(frame_rgb)
    scaled = np.stack([R @ lin[..., c] @ R.T for c in range(3)], axis=-1)
    scaled = lin_to_srgb(scaled)
    oy = int(round((side - H) * 0.55))
    panel = scaled[oy:oy + H, :PW].copy()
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
    pad = 44
    line = np.array([0xFF, 0x9A, 0x72]) / 255.0
    ivory = np.array([0xF8, 0xF5, 0xEF]) / 255.0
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
    cx, cy = PW - 24 - 22, 24 + 22
    yy2, xx2 = np.mgrid[0:H, 0:W]
    dd = np.sqrt((xx2 + 0.5 - cx) ** 2 + (yy2 + 0.5 - cy) ** 2)
    canvas = over(canvas, np.array([18, 15, 11]) / 255.0, np.clip(22.5 - dd, 0, 1) * 0.7)
    canvas = over(canvas, ivory, np.clip(1 - np.abs(dd - 21.5), 0, 1) * 0.32)
    for bx in (cx - 5, cx + 2):
        canvas = over(canvas, ivory, rrect_mask(H, W, bx, cy - 7, bx + 3.5, cy + 7, 1) * 0.95)
    canvas = over(canvas, line, outline_mask(H, W, cx - 30, cy - 30, cx + 30, cy + 30, 6) * 0.55)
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
    info = build_scene(a.frame, ls, a.el)
    sc = bpy.context.scene
    dev = configure_render(sc, a.res, a.samples, a.exposure, a.look)
    build_s = time.time() - t0
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    if a.blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(a.blend), compress=True)
    report = {"frame": a.frame, "state": info["state"], "device": dev, "build_s": round(build_s, 2),
              "res": a.res, "samples": a.samples, "look": a.look, "exposure": sc.view_settings.exposure,
              "el": a.el, "lights": ls, "card_pos": [round(c, 3) for c in info["card_pos"]],
              "stations_verts": {k: v["verts"] for k, v in info["info"].items()}}
    if a.no_render:
        print("PRANCHA_A2", json.dumps(report, indent=1))
        return
    base = os.path.splitext(os.path.abspath(a.out))[0]
    raw = base + ".raw16.png"
    sc.render.filepath = raw
    mask = None
    acquire()
    try:
        tr = time.time()
        bpy.ops.render.render(write_still=True)
        render_s = time.time() - tr
        if not a.no_mask:
            mask = render_mask(sc, info, base + ".mask.exr")
    finally:
        release()
    rgb = load_png(raw)
    graded = grade(rgb)
    save_png(os.path.abspath(a.out), graded)
    for p in (raw, base + ".mask.exr"):
        try:
            os.remove(p)
        except OSError:
            pass
    report["render_s"] = round(render_s, 2)
    report["measure"] = measure(info, graded, mask)
    if not a.no_login:
        lp = a.login or base + "-login.png"
        report["login"] = login_composite(graded, lp)
    report["total_s"] = round(time.time() - t0, 2)
    print("PRANCHA_A2", json.dumps(report, indent=1))
    if a.report:
        with open(os.path.abspath(a.report), "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=1)


if __name__ == "__main__":
    main()
