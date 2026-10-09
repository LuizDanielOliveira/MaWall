"""Prancha B - Mutirao: mosaico vivo de pastilhas ceramicas (style frame, ~8 s).

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --factory-startup \
      --python art/login-motion-mark/scripts/prancha_B.py -- \
      --out art/login-motion-mark/prancha/B-mutirao.png --res 1440 --samples 256 --frame 238

Constroi a cena do zero (deterministico: nenhum aleatorio sem semente), salva prancha/B.blend,
renderiza na GPU sob a trava compartilhada, aplica a gradacao (vinheta + piso de preto) e
compoe a versao do painel do login (1920x1080, veu do CSS, zonas do HTML).

Escala: 1 unidade do SVG = 1 pastilha = 20 mm de passo (18 mm de pastilha + 2 mm de junta).
A marca (7..41) mede 68 cm. Cada estacao tem o seu andamento; o anel so aparece nos vaos e
nos entalhes; o campo e esmalte tenmoku. A dona de cada pastilha e decidida por markgeo
(point_in_poly / dist_to_outline); o recorte nas curvas usa a distancia assinada exata do
mesmo contorno (versao numpy, conferida contra markgeo no autoteste).
"""
import argparse
import math
import os
import struct
import sys
import time
import zlib

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import markgeo as mg  # noqa: E402

try:
    import bpy
    from mathutils import Matrix, Quaternion, Vector
    from mathutils.geometry import delaunay_2d_cdt
    HAVE_BPY = True
except ImportError:  # pure-python self test
    HAVE_BPY = False

LOCK = os.path.join(ROOT, ".gpu.lock")

# ----------------------------------------------------------------------------- constants
U = 0.02            # metres per SVG unit (tile pitch)
HALFJ = 0.05        # half joint, units (1 mm)
TS = 0.45           # tile half size, units (18 mm tile)
RC = 0.06           # tile corner radius, units (1.2 mm)
H_TILE = 0.006      # tile thickness, m
RB_MM = 0.7         # top-edge round, mm
CUSH_MM = 0.3       # cushion of the top, mm
T_FIELD = 0.001     # field tile tops (grout at 0, 1 mm below)
T_MARK = 0.004      # mark tiles 3 mm above the field
T_RING = 0.003      # ring tiles 2 mm above the field
DOT_R = 5.5
RING_R, RING_HW = 11.5, 0.75
FPS = 30
T_WAVE0 = 4.0       # wave is born at the dot
V_WAVE = 0.09       # m/s  (= 4.5 units/s)
FLIP_DUR = 1.2      # s per 360 turn
FIELD_DUR = 1.6     # s per field tilt
FIELD_TILT = math.radians(14.0)

ELEM = {"field": 0, "tl": 1, "tr": 2, "br": 3, "bl": 4, "ring": 5, "dot": 6}
# finish: 0 tenmoku, 1 terracota vitrea (par 1 + ponto), 2 terracota acetinada (par .72), 3 fume
FIN = {0: 0, 1: 1, 2: 2, 3: 1, 4: 2, 5: 3, 6: 1}
CORNERS = ["tl", "tr", "br", "bl"]
PATHKEY = {"tl": "corner_tl", "tr": "corner_tr", "br": "corner_br", "bl": "corner_bl"}
POLY_L = {k: mg.outline(mg.PATHS[PATHKEY[k]][0])[0] for k in CORNERS}
POLY = {k: np.array(v, dtype=float) for k, v in POLY_L.items()}


def hex_lin(h):
    out = []
    for i in (1, 3, 5):
        c = int(h[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


def kelvin_rgb(k):
    """Tanner Helland blackbody approximation -> linear RGB (normalised to max 1)."""
    t = k / 100.0
    r = 255.0
    g = 99.4708025861 * math.log(t) - 161.1195681661
    b = 0.0 if t <= 19 else 138.5177312231 * math.log(t - 10) - 305.0447927307
    rgb = [max(0.0, min(255.0, v)) / 255.0 for v in (r, g, b)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    m = max(lin)
    return tuple(c / m for c in lin)


# ----------------------------------------------------------------------------- hashing
_M64 = (1 << 64) - 1


def h01(*vals):
    x = 0x9E3779B97F4A7C15
    for v in vals:
        x ^= (int(v) & _M64) + 0x9E3779B97F4A7C15 + ((x << 6) & _M64) + (x >> 2)
        x &= _M64
    x ^= x >> 30
    x = (x * 0xBF58476D1CE4E5B9) & _M64
    x ^= x >> 27
    x = (x * 0x94D049BB133111EB) & _M64
    x ^= x >> 31
    return x / float(1 << 64)


# ----------------------------------------------------------------------------- SDFs (SVG units)
def poly_sdf(P, poly):
    """Signed distance to a closed polygon, vectorised; same rules as markgeo."""
    A = poly
    B = np.roll(poly, -1, axis=0)
    AB = B - A
    L2 = (AB * AB).sum(1)
    out = np.empty(len(P))
    inside = np.zeros(len(P), dtype=bool)
    step = 4096
    for s in range(0, len(P), step):
        Q = P[s:s + step]
        AP = Q[:, None, :] - A[None]
        t = np.clip((AP * AB[None]).sum(-1) / L2[None], 0.0, 1.0)
        D = AP - t[..., None] * AB[None]
        d = np.sqrt((D * D).sum(-1).min(1))
        py = Q[:, 1:2]
        px = Q[:, 0:1]
        y1 = A[None, :, 1]
        y2 = B[None, :, 1]
        cond = (y1 > py) != (y2 > py)
        dy = np.where(y2 - y1 == 0, 1.0, y2 - y1)
        xi = A[None, :, 0] + (py - y1) * (B[None, :, 0] - A[None, :, 0]) / dy
        cross = cond & (px < xi)
        ins = (cross.sum(1) % 2) == 1
        out[s:s + step] = np.where(ins, -d, d)
        inside[s:s + step] = ins
    return out


def sd_corner(P, k):
    return poly_sdf(P, POLY[k])


def sd_corners(P):
    return np.min(np.stack([sd_corner(P, k) for k in CORNERS]), axis=0)


def sd_dot(P):
    return np.hypot(P[:, 0] - 24.0, P[:, 1] - 24.0) - DOT_R


def sd_ann(P):
    return np.abs(np.hypot(P[:, 0] - 24.0, P[:, 1] - 24.0) - RING_R) - RING_HW


def region_sdf(elem, P):
    if elem in (1, 2, 3, 4):
        return sd_corner(P, CORNERS[elem - 1])
    if elem == 6:
        return sd_dot(P)
    if elem == 5:
        return np.maximum(sd_ann(P), -sd_corners(P))
    return -np.minimum(np.minimum(sd_corners(P), sd_dot(P)), sd_ann(P))


def mg_corner_sd(x, y, k):
    d = mg.dist_to_outline(x, y, POLY_L[k])
    return -d if mg.point_in_poly(x, y, POLY_L[k]) else d


def mg_region_sd(elem, x, y):
    """Ownership test at a tile centre, straight from markgeo."""
    r = math.hypot(x - 24.0, y - 24.0)
    if elem in (1, 2, 3, 4):
        return mg_corner_sd(x, y, CORNERS[elem - 1])
    if elem == 6:
        return r - DOT_R
    ann = abs(r - RING_R) - RING_HW
    cmin = min(mg_corner_sd(x, y, k) for k in CORNERS)
    if elem == 5:
        return max(ann, -cmin)
    return -min(cmin, r - DOT_R, ann)


def box_sdf(P, c, hx, hy, ang, rc=RC):
    ca, sa = math.cos(ang), math.sin(ang)
    dx = P[:, 0] - c[0]
    dy = P[:, 1] - c[1]
    lx = dx * ca + dy * sa
    ly = -dx * sa + dy * ca
    qx = np.abs(lx) - (hx - rc)
    qy = np.abs(ly) - (hy - rc)
    return np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - rc


def key_sdf(P, ri, ro, a1, a2):
    """Annular sector tile (keystone) with half joints on the radial cuts."""
    dx = P[:, 0] - 24.0
    dy = P[:, 1] - 24.0
    r = np.hypot(dx, dy)
    rm, hw = 0.5 * (ri + ro), 0.5 * (ro - ri)
    s_r = np.abs(r - rm) - hw
    u1 = (math.cos(a1), math.sin(a1))
    u2 = (math.cos(a2), math.sin(a2))
    c1 = u1[0] * dy - u1[1] * dx      # >0 : counter-clockwise (svg) of u1
    c2 = u2[0] * dy - u2[1] * dx
    s1 = HALFJ - c1
    s2 = HALFJ + c2
    return np.maximum(s_r, np.maximum(s1, s2))


def disc_sdf(P, r):
    return np.hypot(P[:, 0] - 24.0, P[:, 1] - 24.0) - r


# ----------------------------------------------------------------------------- layouts
def layouts(field_bbox):
    """Candidate tiles for every element, each in its own andamento."""
    C = []

    def box(elem, cx, cy, hx, hy, ang):
        C.append(dict(elem=elem, c=(cx, cy), kind="box", hx=hx, hy=hy, ang=ang))

    # field: ortho grid on the integer lattice
    x0, y0, x1, y1 = field_bbox
    for i in range(int(math.floor(x0)), int(math.ceil(x1))):
        for j in range(int(math.floor(y0)), int(math.ceil(y1))):
            box(0, i + 0.5, j + 0.5, TS, TS, 0.0)
    # salao (tl): grade ortogonal
    for i in range(6, 21):
        for j in range(6, 20):
            box(1, i + 0.5, j + 0.5, TS, TS, 0.0)
    # cozinha (tr): espinha de peixe, tijolinhos 18x38
    for m in range(-12, 13):
        for n in range(0, 50):
            ox, oy = n + 2 * m, n - 2 * m
            for (cx, cy, hx, hy) in ((ox + 1.0, oy + 0.5, 0.95, TS), (ox + 0.5, oy + 2.0, TS, 0.95)):
                if 26.0 < cx < 43.0 and 5.0 < cy < 22.0:
                    box(2, cx, cy, hx, hy, 0.0)
    # entrega (br): diagonal 45
    s2 = 1.0 / math.sqrt(2.0)
    for i in range(-14, 15):
        for j in range(-14, 15):
            cx = 34.5 + (i - j) * s2
            cy = 34.5 + (i + j) * s2
            if 26.0 < cx < 43.0 and 26.0 < cy < 43.0:
                box(3, cx, cy, TS, TS, math.pi / 4)
    # caixa (bl): juntas amarradas, como as linhas de um livro-caixa
    for j in range(27, 42):
        off = 0.5 * (j % 2)
        for i in range(5, 22):
            box(4, i + 0.5 + off, j + 0.5, TS, TS, 0.0)
    # ponto: circulos concentricos
    C.append(dict(elem=6, c=(24.0, 24.0), kind="disc", r=0.45))
    edges = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5]
    for b in range(5):
        ri, ro = edges[b], edges[b + 1]
        n = int(round(2 * math.pi * 0.5 * (ri + ro) / 1.0))
        da = 2 * math.pi / n
        a0 = 0.5 * da * (b % 2) + 0.37 * b
        for k in range(n):
            a1 = a0 + k * da
            a2 = a1 + da
            am = 0.5 * (a1 + a2)
            rm = 0.5 * (ri + ro)
            C.append(dict(elem=6, c=(24 + rm * math.cos(am), 24 + rm * math.sin(am)), kind="key",
                          ri=ri + HALFJ, ro=ro - HALFJ, a1=a1, a2=a2))
    # anel: fila unica que segue a curva (72 pastilhas, uma centrada em cada hora "cheia")
    n = 72
    da = 2 * math.pi / n
    for k in range(n):
        am = -math.pi / 2 + k * da
        a1, a2 = am - da / 2, am + da / 2
        C.append(dict(elem=5, c=(24 + RING_R * math.cos(am), 24 + RING_R * math.sin(am)), kind="key",
                      ri=RING_R - RING_HW + HALFJ, ro=RING_R + RING_HW - HALFJ, a1=a1, a2=a2))
    return C


def full_area(c):
    if c["kind"] == "box":
        return 4 * c["hx"] * c["hy"] - (4 - math.pi) * RC * RC
    if c["kind"] == "disc":
        return math.pi * c["r"] ** 2
    rm = 0.5 * (c["ri"] + c["ro"])
    return (c["ro"] - c["ri"]) * (rm * (c["a2"] - c["a1"]) - 2 * HALFJ)


def tile_sdf_fn(c):
    if c["kind"] == "box":
        return lambda P: box_sdf(P, c["c"], c["hx"], c["hy"], c["ang"])
    if c["kind"] == "disc":
        return lambda P: disc_sdf(P, c["r"])
    return lambda P: key_sdf(P, c["ri"], c["ro"], c["a1"], c["a2"])


def tile_extent(c):
    """Half diagonal (bounding radius) and bbox of a candidate."""
    if c["kind"] == "box":
        r = math.hypot(c["hx"], c["hy"])
    elif c["kind"] == "disc":
        r = c["r"]
    else:
        pts = []
        for a in (c["a1"], c["a2"], 0.5 * (c["a1"] + c["a2"])):
            for rr in (c["ri"], c["ro"]):
                pts.append((24 + rr * math.cos(a), 24 + rr * math.sin(a)))
        r = max(math.hypot(px - c["c"][0], py - c["c"][1]) for px, py in pts) + 0.02
    cx, cy = c["c"]
    return r, (cx - r, cy - r, cx + r, cy + r)


def box_boundary(c, n=9):
    ca, sa = math.cos(c["ang"]), math.sin(c["ang"])
    hx, hy = c["hx"] - 1e-4, c["hy"] - 1e-4
    pts = []
    for t in np.linspace(-1, 1, n):
        for (lx, ly) in ((t * hx, -hy), (t * hx, hy), (-hx, t * hy), (hx, t * hy)):
            pts.append((c["c"][0] + lx * ca - ly * sa, c["c"][1] + lx * sa + ly * ca))
    return np.array(pts)


def classify(cands):
    """whole / cut / skip, ownership from markgeo at the centre, contour test with numpy."""
    whole, cut = [], []
    stats = {"whole": 0, "cut": 0, "skip": 0}
    for c in cands:
        e = c["elem"]
        cx, cy = c["c"]
        r, _ = tile_extent(c)
        if e == 0 and math.hypot(cx - 24, cy - 24) > 26.0:
            whole.append(c)
            stats["whole"] += 1
            continue
        sdc = mg_region_sd(e, cx, cy) + HALFJ
        if sdc > r + 1e-6:
            stats["skip"] += 1
            continue
        if c["kind"] == "box":
            if sdc < -r:
                whole.append(c)
                stats["whole"] += 1
                continue
            b = box_boundary(c)
            if np.max(region_sdf(e, b) + HALFJ) <= 2e-3:
                whole.append(c)
                stats["whole"] += 1
                continue
        c = dict(c)
        c["needs_clip"] = sdc > -r
        cut.append(c)
        stats["cut"] += 1
    return whole, cut, stats


# ----------------------------------------------------------------------------- marching squares
MS_H = 0.025  # 0.5 mm


def marching_squares(V, xs, ys):
    inside = V < 0
    bl = inside[:-1, :-1]
    br = inside[:-1, 1:]
    tr = inside[1:, 1:]
    tl = inside[1:, :-1]
    case = bl * 1 + br * 2 + tr * 4 + tl * 8
    cells = np.argwhere((case > 0) & (case < 15))
    adj = {}

    def link(a, b):
        adj.setdefault(a, []).append(b)
        adj.setdefault(b, []).append(a)

    for j, i in cells:
        k = int(case[j, i])
        B, R, T, L = ("h", i, j), ("v", i + 1, j), ("h", i, j + 1), ("v", i, j)
        if k == 5 or k == 10:
            centre = 0.25 * (V[j, i] + V[j, i + 1] + V[j + 1, i + 1] + V[j + 1, i]) < 0
            if (k == 5) == centre:
                segs = ((B, R), (T, L))
            else:
                segs = ((L, B), (R, T))
        else:
            segs = {1: ((L, B),), 2: ((B, R),), 3: ((L, R),), 4: ((R, T),), 6: ((B, T),), 7: ((L, T),),
                    8: ((T, L),), 9: ((B, T),), 11: ((R, T),), 12: ((L, R),), 13: ((B, R),),
                    14: ((L, B),)}[k]
        for a, b in segs:
            link(a, b)

    def pt(key):
        kind, i, j = key
        if kind == "h":
            v0, v1 = V[j, i], V[j, i + 1]
            t = v0 / (v0 - v1)
            return (xs[i] + t * (xs[i + 1] - xs[i]), ys[j])
        v0, v1 = V[j, i], V[j + 1, i]
        t = v0 / (v0 - v1)
        return (xs[i], ys[j] + t * (ys[j + 1] - ys[j]))

    loops = []
    seen = set()
    for start in adj:
        if start in seen:
            continue
        loop = [start]
        seen.add(start)
        prev, cur = None, start
        while True:
            nb = adj[cur]
            nxt = nb[0] if nb[0] != prev else (nb[1] if len(nb) > 1 else nb[0])
            if nxt == start or nxt in seen:
                break
            loop.append(nxt)
            seen.add(nxt)
            prev, cur = cur, nxt
        if len(loop) >= 6:
            loops.append(np.array([pt(k) for k in loop]))
    return loops


def signed_area(P):
    x, y = P[:, 0], P[:, 1]
    return 0.5 * float(np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y))


def resample_closed(P, step):
    Q = np.roll(P, -1, axis=0)
    seg = np.hypot(*(Q - P).T)
    keep = seg > 1e-9
    P, Q, seg = P[keep], Q[keep], seg[keep]
    L = seg.sum()
    n = max(10, int(round(L / step)))
    cum = np.concatenate([[0.0], np.cumsum(seg)])
    s = np.linspace(0.0, L, n, endpoint=False)
    idx = np.clip(np.searchsorted(cum, s, side="right") - 1, 0, len(P) - 1)
    t = (s - cum[idx]) / seg[idx]
    return P[idx] + (Q[idx] - P[idx]) * t[:, None]


def grad(S, P, eps=0.002):
    ex = np.array([eps, 0.0])
    ey = np.array([0.0, eps])
    g = np.stack([S(P + ex) - S(P - ex), S(P + ey) - S(P - ey)], 1) / (2 * eps)
    return g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)


def profile_mm(e):
    """Height (mm, relative to the tile top plane) from the distance to the edge e (mm)."""
    e = np.asarray(e, dtype=float)
    z = np.empty_like(e)
    a = e < RB_MM
    ea = np.clip(e[a], 0.0, RB_MM)
    z[a] = -RB_MM + np.sqrt(np.maximum(0.0, RB_MM ** 2 - (RB_MM - ea) ** 2))
    u = np.clip((e[~a] - RB_MM) / 6.0, 0.0, 1.0)
    z[~a] = CUSH_MM * (1.0 - (1.0 - u) ** 2)
    return z


RINGS_MM = (0.15, 0.4, 0.75, 1.3, 2.2)


def build_piece_mesh(S, loop, step):
    """Watertight tile solid from the zero contour of S (SVG units) -> local metres.

    Returns dict(verts (N,3) local m, tris top, quads side, bottom ngon, edg, area, pivot, wr dir).
    """
    B = resample_closed(loop, step)
    if signed_area(B) < 0:
        B = B[::-1].copy()
    pts = [B]
    # inset rings, projected onto the exact offset curve of S
    for dmm in RINGS_MM:
        d = dmm / 20.0
        Q = B - d * grad(S, B)
        for _ in range(3):
            Q = Q - (S(Q) + d)[:, None] * grad(S, Q)
        ok = np.abs(S(Q) + d) < 0.12 * d + 2e-5
        pts.append(Q[ok])
    dlast = RINGS_MM[-1] / 20.0
    x0, y0 = B.min(0)
    x1, y1 = B.max(0)
    sp = 0.075
    gx = np.arange(x0 + 0.031, x1, sp)
    gy = np.arange(y0 + 0.017, y1, sp)
    if len(gx) and len(gy):
        G = np.stack(np.meshgrid(gx, gy), -1).reshape(-1, 2)
        G = G[S(G) < -(dlast + 0.035)]
        pts.append(G)
    # dedupe (grid hash), boundary always kept
    cell = 0.4 * step
    keep = [B]
    occ = set()
    for p in B:
        occ.add((int(math.floor(p[0] / cell)), int(math.floor(p[1] / cell))))
    for arr in pts[1:]:
        sel = []
        for p in arr:
            k = (int(math.floor(p[0] / cell)), int(math.floor(p[1] / cell)))
            clash = False
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    if (k[0] + dx, k[1] + dy) in occ:
                        clash = True
                        break
                if clash:
                    break
            if not clash:
                occ.add(k)
                sel.append(p)
        if sel:
            keep.append(np.array(sel))
    allp = np.concatenate(keep, 0)
    nb = len(B)
    vin = [Vector((float(p[0]), float(p[1]))) for p in allp]
    edges = [(i, (i + 1) % nb) for i in range(nb)]
    res = delaunay_2d_cdt(vin, edges, [list(range(nb))], 1, 1e-7)
    ov, of, oorig = res[0], res[2], res[3]
    V2 = np.array([[v.x, v.y] for v in ov])
    in2out = {}
    for oi, origs in enumerate(oorig):
        for ii in origs:
            in2out[ii] = oi
    bidx = [in2out[i] for i in range(nb)]
    Sv = S(V2)
    e_mm = np.clip(-Sv * 20.0, 0.0, None)
    e_mm[bidx] = 0.0
    zt = profile_mm(e_mm) * 1e-3
    return dict(V2=V2, z=zt, e_mm=e_mm, tris=[list(f) for f in of], bidx=bidx, area=abs(signed_area(B)))


def assemble_local(piece, pivot):
    """Local metric solid (y flipped to world), top tris mat 0, sides+bottom mat 1."""
    V2, z = piece["V2"], piece["z"]
    lx = (V2[:, 0] - pivot[0]) * U
    ly = -(V2[:, 1] - pivot[1]) * U
    top = np.stack([lx, ly, z], 1)
    nv = len(top)
    tris = []
    for f in piece["tris"]:
        a, b, c = f[:3]
        area = (lx[b] - lx[a]) * (ly[c] - ly[a]) - (lx[c] - lx[a]) * (ly[b] - ly[a])
        tris.append((a, b, c) if area > 0 else (a, c, b))
    bl = list(piece["bidx"])
    bxy = np.stack([lx[bl], ly[bl]], 1)
    if signed_area(bxy) < 0:
        bl = bl[::-1]
    m = len(bl)
    bot = np.stack([lx[bl], ly[bl], np.full(m, -H_TILE)], 1)
    verts = np.concatenate([top, bot, bot], 0)
    faces, mats = [], []
    for t in tris:
        faces.append(t)
        mats.append(0)
    for i in range(m):
        j = (i + 1) % m
        faces.append((nv + i, nv + j, bl[j], bl[i]))
        mats.append(1)
    faces.append(tuple(nv + m + i for i in range(m - 1, -1, -1)))
    mats.append(1)
    edg = np.concatenate([np.clip(piece["e_mm"] / 1.6, 0, 1), np.zeros(2 * m)])
    return dict(verts=verts, faces=faces, mats=mats, edg=edg, bxy=bxy)


# ----------------------------------------------------------------------------- motion (pure functions of t)
def smooth(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


def flip_curve(p):
    """0..1 -> 0..1 turn: starts and lands with zero speed and lingers at half a turn,
    so the raw-clay back reads as a ring while the edge-on phases stay brief."""
    a, b = -0.25, 0.75
    return p + a * math.sin(2 * math.pi * p) / (2 * math.pi) - b * math.sin(4 * math.pi * p) / (4 * math.pi)


def svg2w(x, y):
    return ((x - 24.0) * U, -(y - 24.0) * U)


def inspiration(t):
    return smooth((t - 2.5) / 1.5) * (1.0 - smooth((t - 12.0) / 3.0))


def dot_dome(r_units, t):
    a = 0.003 + 0.004 * inspiration(t)
    rho2 = min(1.0, (r_units / DOT_R) ** 2)
    return T_MARK + a * (1.0 - rho2), a


def tile_motion(elem, pivot, wr_vec, rid, t, size_jitter=True, wave=True):
    """Return (quat, origin, scale) of a tile at time t (world)."""
    cx, cy = pivot
    wx, wy = svg2w(cx, cy)
    d = math.hypot(cx - 24.0, cy - 24.0)
    field = elem == 0
    r = [h01(rid, k) for k in range(8)]
    # rest pose
    twist = math.radians((2 * r[0] - 1) * (1.5 if field else 2.0))
    tilt = math.radians((2.0 if field else 1.2) * math.sqrt(r[1]))
    taz = 2 * math.pi * r[2]
    dz = (2 * r[3] - 1) * 0.0004
    q = Quaternion((0, 0, 1), -wr_vec["ang"] + twist)
    q = Quaternion((math.cos(taz), math.sin(taz), 0), tilt) @ q
    if elem == 0:
        top = T_FIELD
    elif elem == 5:
        top = T_RING
    elif elem == 6:
        top, a = dot_dome(d, t)
        if d > 1e-6:
            rm = d * U
            slope = 2 * a * rm / (DOT_R * U) ** 2
            ang = math.atan(slope)
            ux, uy = wx / math.hypot(wx, wy), wy / math.hypot(wx, wy)
            q = Quaternion((-uy, ux, 0), ang) @ q   # tilt outward, following the dome
    else:
        top = T_MARK
    top += dz
    q_rest = q
    scale = (1.0, 1.0, 1.0)
    if size_jitter:
        s = (2 * r[4] - 1) * 0.0003
        scale = (1 + s / (2 * wr_vec["hx"] * U), 1 + s / (2 * wr_vec["hy"] * U), 1.0)
    # the wave: each tile turns inside its own cell about the axis of ITS grid that is closest
    # to the tangent of the front (so the wave follows the andamento of each station)
    lift = 0.0
    theta = 0.0
    axis = None
    p = 0.0
    phi_rest = -wr_vec["ang"] + twist
    if d > 1e-6 and wave:
        rx, ry = wx / math.hypot(wx, wy), wy / math.hypot(wx, wy)
        tx, ty = -ry, rx                      # z x r : the inner edge lifts first
        if wr_vec.get("axis_ang") is not None:
            phi = -wr_vec["axis_ang"] + twist
            ux, uy = math.cos(phi), math.sin(phi)
            vx, vy = -uy, ux
            ax = (ux, uy) if abs(ux * tx + uy * ty) >= abs(vx * tx + vy * ty) else (vx, vy)
            sg = 1.0 if ax[0] * tx + ax[1] * ty >= 0 else -1.0
            axis = (sg * ax[0], sg * ax[1], 0.0)
        else:
            axis = (tx, ty, 0.0)
        t0 = T_WAVE0 + d * U / V_WAVE + (2 * r[5] - 1) * 0.04
        if field:
            cph, sph = math.cos(phi_rest), math.sin(phi_rest)
            wr = max(abs(axis[0] * (px * sph + py * cph) - axis[1] * (px * cph - py * sph))
                     for px, py in wr_vec["bxy"])
            amp = FIELD_TILT * (1.0 - smooth((d - 18.0) / 16.0))
            p = min(1.0, max(0.0, (t - t0) / FIELD_DUR))
            theta = amp * math.sin(math.pi * p) ** 1.5
            lift = wr * abs(math.sin(theta))  # hinge on the outer edge: scales lifting
        else:
            p = min(1.0, max(0.0, (t - t0) / FLIP_DUR))
            theta = 2 * math.pi * flip_curve(p)
            lift = 0.003 * math.sin(math.pi * p) ** 0.7
    q_all = q_rest
    if axis is not None and abs(theta) > 1e-7:
        q_all = Quaternion(axis, theta) @ q_rest
    # ring "ola": a hump travelling clockwise at 20 deg/s, at the 1 o'clock at t=0
    if elem == 5:
        psi = math.degrees(math.atan2(cx - 24.0, -(cy - 24.0)))
        dpsi = (psi - (30.0 + 20.0 * t) + 180.0) % 360.0 - 180.0
        g = math.exp(-(dpsi / 14.0) ** 2)
        lift += 0.0025 * g
        rx, ry = wx / max(1e-9, math.hypot(wx, wy)), wy / max(1e-9, math.hypot(wx, wy))
        q_all = Quaternion((rx, ry, 0), math.radians(10.0) * (dpsi / 14.0) * g) @ q_all
    # pivot at mid thickness
    m = Vector((wx, wy, top)) + (q_rest @ Vector((0, 0, -0.5 * H_TILE)))
    origin = m + (q_all @ Vector((0, 0, 0.5 * H_TILE))) + Vector((0, 0, lift))
    if field and size_jitter:
        origin += Vector(((2 * r[7] - 1) * 0.0003, (2 * h01(rid, 9) - 1) * 0.0003, 0.0))
    return dict(q=q_all, o=origin, s=scale, rnd=r[6], p=p, theta=theta, phi=phi_rest, top=top)


# ----------------------------------------------------------------------------- self test (no bpy)
def self_test():
    rng = np.random.default_rng(7)
    P = rng.uniform(4, 44, size=(400, 2))
    for k in CORNERS:
        a = poly_sdf(P, POLY[k])
        b = np.array([mg_corner_sd(x, y, k) for x, y in P])
        assert np.max(np.abs(a - b)) < 1e-9, k
    print("self-test: numpy SDF == markgeo on 1600 samples")


# ============================================================================= Blender
def nsock(N, L, node, idx, v):
    if v is None:
        return
    if isinstance(v, bpy.types.NodeSocket):
        L.new(v, node.inputs[idx])
    else:
        node.inputs[idx].default_value = v


class SB:
    """Tiny shader-graph builder."""

    def __init__(self, mat):
        self.nt = mat.node_tree
        self.N = self.nt.nodes
        self.L = self.nt.links
        for n in list(self.N):
            self.N.remove(n)

    def node(self, t, **kw):
        n = self.N.new(t)
        for k, v in kw.items():
            setattr(n, k, v)
        return n

    def m(self, op, a, b=0.0, c=None, clamp=False):
        n = self.node("ShaderNodeMath", operation=op, use_clamp=clamp)
        nsock(self.N, self.L, n, 0, a)
        nsock(self.N, self.L, n, 1, b)
        if c is not None:
            nsock(self.N, self.L, n, 2, c)
        return n.outputs[0]

    def v(self, op, a, b=None, c=None, scale=None, out=0):
        n = self.node("ShaderNodeVectorMath", operation=op)
        nsock(self.N, self.L, n, 0, a)
        if b is not None:
            nsock(self.N, self.L, n, 1, b)
        if c is not None:
            nsock(self.N, self.L, n, 2, c)
        if scale is not None:
            nsock(self.N, self.L, n, 3, scale)
        return n.outputs[out]

    def attr(self, name, typ="GEOMETRY", out="Fac"):
        a = self.node("ShaderNodeAttribute", attribute_name=name, attribute_type=typ)
        return a.outputs[out]

    def both(self, name):
        return self.m("ADD", self.attr(name, "GEOMETRY"), self.attr(name, "INSTANCER"))

    def mixv(self, a, b, f):
        return self.v("ADD", a, self.v("SCALE", self.v("SUBTRACT", b, a), scale=f))

    def mixf(self, a, b, f):
        return self.m("ADD", a, self.m("MULTIPLY", self.m("SUBTRACT", b, a), f))

    def link(self, a, b):
        self.L.new(a, b)


FINISH = {
    # base, roughness, coat, coat rough, break colour, break amount, coat tint, specular level
    0: ("#1A120C", 0.46, 0.12, 0.30, "#5A2A14", 0.75, (1.0, 1.0, 1.0), 0.25),
    1: ("#C33C18", 0.42, 1.00, 0.06, "#D9774E", 0.80, (1.0, 0.93, 0.86), 0.5),
    2: ("#7E2912", 0.30, 0.00, 0.28, "#A0401F", 0.55, (1.0, 1.0, 1.0), 0.25),
    3: ("#432012", 0.35, 1.00, 0.05, "#7A3A1A", 0.35, (0.80, 0.58, 0.42), 0.5),
}


def make_glaze():
    mat = bpy.data.materials.new("B_esmalte")
    s = SB(mat)
    out = s.node("ShaderNodeOutputMaterial")
    bsdf = s.node("ShaderNodeBsdfPrincipled")
    s.link(bsdf.outputs[0], out.inputs["Surface"])
    fin = s.both("fin")
    rnd = s.both("rnd")
    edg = s.attr("edg")
    lco = s.attr("lco", out="Vector")
    oh = {k: s.m("COMPARE", fin, float(k), 0.5) for k in FINISH}

    def pick_v(idx):
        acc = None
        for k, f in FINISH.items():
            val = f[idx]
            col = hex_lin(val) if isinstance(val, str) else val
            term = s.v("SCALE", col, scale=oh[k])
            acc = term if acc is None else s.v("ADD", acc, term)
        return acc

    def pick_f(idx):
        acc = None
        for k, f in FINISH.items():
            term = s.m("MULTIPLY", oh[k], f[idx])
            acc = term if acc is None else s.m("ADD", acc, term)
        return acc

    base = pick_v(0)
    # tile-to-tile variation (hand-made glaze): value +-8 %, warm drift
    base = s.v("SCALE", base, scale=s.m("MULTIPLY_ADD", rnd, 0.16, 0.92))
    rnd2 = s.m("FRACT", s.m("MULTIPLY", rnd, 91.73))
    base = s.mixv(base, s.v("MULTIPLY", base, (1.06, 0.95, 0.90)), s.m("MULTIPLY", rnd2, 0.7))
    # tenmoku streaks ("hare's fur"), only on the field
    st = s.node("ShaderNodeTexNoise", noise_dimensions="3D")
    st.inputs["Scale"].default_value = 1.0
    st.inputs["Detail"].default_value = 3.0
    s.link(s.v("MULTIPLY_ADD", lco, (1500.0, 260.0, 260.0), s.v("SCALE", (13.1, 7.7, 3.3), scale=rnd)),
           st.inputs["Vector"])
    fur = s.m("POWER", st.outputs["Fac"], 4.0)
    fur = s.m("MULTIPLY", s.m("MULTIPLY", fur, 1.6, clamp=True), oh[0])
    base = s.mixv(base, hex_lin("#3A2214"), s.m("MULTIPLY", fur, 0.55))
    # glaze thickness: a transparent glaze stays thicker on the flat of the cushion (deeper,
    # richer colour) and thins towards the round; plus slow mottling inside each tile
    deep = s.m("MULTIPLY", s.m("POWER", edg, 2.0), 0.10)
    base = s.v("SCALE", base, scale=s.m("SUBTRACT", 1.0, deep))
    mot = s.node("ShaderNodeTexNoise", noise_dimensions="3D")
    mot.inputs["Scale"].default_value = 1.0
    mot.inputs["Detail"].default_value = 2.0
    s.link(s.v("MULTIPLY_ADD", lco, (160.0, 160.0, 160.0), s.v("SCALE", (5.3, 9.1, 2.9), scale=rnd)),
           mot.inputs["Vector"])
    base = s.v("SCALE", base, scale=s.m("MULTIPLY_ADD", mot.outputs["Fac"], 0.16, 0.92))
    # glaze break on the edge round
    e = s.m("SUBTRACT", 1.0, edg)
    brk = s.m("DIVIDE", s.m("SUBTRACT", e, 0.35), 0.65, clamp=True)
    brk = s.m("MULTIPLY", s.m("MULTIPLY", brk, brk), pick_f(5))
    base = s.mixv(base, pick_v(4), brk)
    rough = s.mixf(pick_f(1), 0.62, s.m("MULTIPLY", brk, 0.8))
    coat = s.m("MULTIPLY", pick_f(2), s.m("SUBTRACT", 1.0, s.m("MULTIPLY", brk, 0.75)))
    # orange peel + per-tile waviness of the glaze (read only in reflections)
    nz = s.node("ShaderNodeTexNoise", noise_dimensions="3D")
    nz.inputs["Scale"].default_value = 1.0
    nz.inputs["Detail"].default_value = 2.0
    s.link(s.v("MULTIPLY_ADD", lco, (210.0, 210.0, 210.0), s.v("SCALE", (37.1, 11.3, 5.7), scale=rnd)),
           nz.inputs["Vector"])
    bump = s.node("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.22
    bump.inputs["Distance"].default_value = 0.00004
    s.link(nz.outputs["Fac"], bump.inputs["Height"])
    s.link(base, bsdf.inputs["Base Color"])
    s.link(rough, bsdf.inputs["Roughness"])
    s.link(coat, bsdf.inputs["Coat Weight"])
    s.link(pick_f(3), bsdf.inputs["Coat Roughness"])
    s.link(pick_v(6), bsdf.inputs["Coat Tint"])
    bsdf.inputs["Coat IOR"].default_value = 1.52
    s.link(pick_f(7), bsdf.inputs["Specular IOR Level"])
    s.link(bump.outputs["Normal"], bsdf.inputs["Coat Normal"])
    s.link(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_clay():
    mat = bpy.data.materials.new("B_barro_cru")
    s = SB(mat)
    out = s.node("ShaderNodeOutputMaterial")
    bsdf = s.node("ShaderNodeBsdfPrincipled")
    s.link(bsdf.outputs[0], out.inputs["Surface"])
    rnd = s.both("rnd")
    lco = s.attr("lco", out="Vector")
    p = s.v("ADD", lco, s.v("SCALE", (0.31, 0.17, 0.07), scale=rnd))
    vor = s.node("ShaderNodeTexVoronoi")
    vor.inputs["Scale"].default_value = 1.0 / 0.0011
    s.link(p, vor.inputs["Vector"])
    sep = s.node("ShaderNodeSeparateColor")
    s.link(vor.outputs["Color"], sep.inputs[0])
    cellr = sep.outputs[0]
    near = s.m("LESS_THAN", vor.outputs["Distance"], 0.42)
    dark = s.m("MULTIPLY", s.m("LESS_THAN", cellr, 0.07), near)
    light = s.m("MULTIPLY", s.m("GREATER_THAN", cellr, 0.975), s.m("LESS_THAN", vor.outputs["Distance"], 0.32))
    nz = s.node("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 1.0 / 0.004
    nz.inputs["Detail"].default_value = 4.0
    s.link(p, nz.inputs["Vector"])
    base = s.v("SCALE", hex_lin("#6A3420"), scale=s.m("MULTIPLY_ADD", nz.outputs["Fac"], 0.35, 0.80))
    base = s.mixv(base, hex_lin("#3A1408"), dark)
    base = s.mixv(base, hex_lin("#E8B898"), s.m("MULTIPLY", light, 0.8))
    s.link(base, bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.88
    bev = s.node("ShaderNodeBevel", samples=6)
    bev.inputs["Radius"].default_value = 0.0005
    nz2 = s.node("ShaderNodeTexNoise")
    nz2.inputs["Scale"].default_value = 1.0 / 0.0007
    s.link(p, nz2.inputs["Vector"])
    bump = s.node("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.35
    bump.inputs["Distance"].default_value = 0.00008
    s.link(nz2.outputs["Fac"], bump.inputs["Height"])
    s.link(bev.outputs["Normal"], bump.inputs["Normal"])
    s.link(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_grout():
    mat = bpy.data.materials.new("B_rejunte")
    s = SB(mat)
    out = s.node("ShaderNodeOutputMaterial")
    bsdf = s.node("ShaderNodeBsdfPrincipled")
    s.link(bsdf.outputs[0], out.inputs["Surface"])
    geo = s.node("ShaderNodeNewGeometry")
    n1 = s.node("ShaderNodeTexNoise")
    n1.inputs["Scale"].default_value = 1.0 / 0.035
    n1.inputs["Detail"].default_value = 3.0
    s.link(geo.outputs["Position"], n1.inputs["Vector"])
    n2 = s.node("ShaderNodeTexNoise")
    n2.inputs["Scale"].default_value = 1.0 / 0.00045
    n2.inputs["Detail"].default_value = 1.0
    s.link(geo.outputs["Position"], n2.inputs["Vector"])
    base = s.v("SCALE", hex_lin("#15110C"), scale=s.m("MULTIPLY_ADD", n1.outputs["Fac"], 0.5, 0.75))
    base = s.v("SCALE", base, scale=s.m("MULTIPLY_ADD", n2.outputs["Fac"], 0.5, 0.78))
    s.link(base, bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.95
    bump = s.node("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.45
    bump.inputs["Distance"].default_value = 0.0002
    s.link(n2.outputs["Fac"], bump.inputs["Height"])
    s.link(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_socket():
    """Bottom of an open cell: mortar bed in shadow."""
    mat = bpy.data.materials.new("B_alveolo")
    s = SB(mat)
    out = s.node("ShaderNodeOutputMaterial")
    bsdf = s.node("ShaderNodeBsdfPrincipled")
    s.link(bsdf.outputs[0], out.inputs["Surface"])
    bsdf.inputs["Base Color"].default_value = hex_lin("#2A2018") + (1.0,)
    bsdf.inputs["Roughness"].default_value = 0.95
    geo = s.node("ShaderNodeNewGeometry")
    nz = s.node("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 1.0 / 0.0006
    s.link(geo.outputs["Position"], nz.inputs["Vector"])
    bump = s.node("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.6
    bump.inputs["Distance"].default_value = 0.0003
    s.link(nz.outputs["Fac"], bump.inputs["Height"])
    s.link(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def mesh_from(name, verts, faces, mats=None, attrs=None, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces])
    if mats is not None:
        me.polygons.foreach_set("material_index", np.asarray(mats, dtype=np.int32))
    me.polygons.foreach_set("use_smooth", np.full(len(me.polygons), smooth, dtype=bool))
    for an, (kind, arr) in (attrs or {}).items():
        a = me.attributes.new(an, kind, "POINT")
        flat = np.ascontiguousarray(arr, dtype=np.float32).ravel()
        a.data.foreach_set("vector" if kind == "FLOAT_VECTOR" else "value", flat)
    me.update()
    return me


def instancer_group(bases):
    ng = bpy.data.node_groups.new("B_Mutirao_Instancer", "GeometryNodeTree")
    ng.interface.new_socket(name="Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
    ng.interface.new_socket(name="Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    N, L = ng.nodes, ng.links
    gi = N.new("NodeGroupInput")
    go = N.new("NodeGroupOutput")
    rot = N.new("GeometryNodeInputNamedAttribute")
    rot.data_type = "QUATERNION"
    rot.inputs["Name"].default_value = "rot"
    scl = N.new("GeometryNodeInputNamedAttribute")
    scl.data_type = "FLOAT_VECTOR"
    scl.inputs["Name"].default_value = "scl"
    shp = N.new("GeometryNodeInputNamedAttribute")
    shp.data_type = "INT"
    shp.inputs["Name"].default_value = "shape"
    join = N.new("GeometryNodeJoinGeometry")
    for k, base in enumerate(bases):
        oi = N.new("GeometryNodeObjectInfo")
        oi.inputs["Object"].default_value = base
        cmp_ = N.new("FunctionNodeCompare")
        cmp_.data_type = "INT"
        cmp_.operation = "EQUAL"
        L.new(shp.outputs["Attribute"], cmp_.inputs["A"])
        cmp_.inputs["B"].default_value = k
        iop = N.new("GeometryNodeInstanceOnPoints")
        L.new(gi.outputs["Geometry"], iop.inputs["Points"])
        L.new(cmp_.outputs[0], iop.inputs["Selection"])
        L.new(oi.outputs["Geometry"], iop.inputs["Instance"])
        L.new(rot.outputs["Attribute"], iop.inputs["Rotation"])
        L.new(scl.outputs["Attribute"], iop.inputs["Scale"])
        L.new(iop.outputs["Instances"], join.inputs["Geometry"])
    L.new(join.outputs["Geometry"], go.inputs["Geometry"])
    return ng


def points_object(name, recs, ng, coll):
    me = bpy.data.meshes.new(name)
    n = len(recs)
    me.vertices.add(n)
    me.vertices.foreach_set("co", np.array([r["o"] for r in recs], dtype=np.float32).ravel())
    def add(an, kind, arr, prop):
        a = me.attributes.new(an, kind, "POINT")
        a.data.foreach_set(prop, np.ascontiguousarray(arr, dtype=np.float32 if kind != "INT" else np.int32).ravel())
    add("rot", "QUATERNION", [r["q"] for r in recs], "value")
    add("scl", "FLOAT_VECTOR", [r["s"] for r in recs], "vector")
    add("shape", "INT", [r["shape"] for r in recs], "value")
    add("elem", "FLOAT", [r["elem"] for r in recs], "value")
    add("fin", "FLOAT", [FIN[r["elem"]] for r in recs], "value")
    add("rnd", "FLOAT", [r["rnd"] for r in recs], "value")
    me.update()
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    mod = ob.modifiers.new("Mutirao", "NODES")
    mod.node_group = ng
    return ob


def extrude_poly(poly_world, z0, z1):
    """Closed prism from a CCW polygon (world xy)."""
    n = len(poly_world)
    verts = [(x, y, z0) for x, y in poly_world] + [(x, y, z1) for x, y in poly_world]
    faces = [tuple(range(n - 1, -1, -1)), tuple(range(n, 2 * n))]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, n + j, n + i))
    return verts, faces


def configure_gpu(scene):
    prefs = bpy.context.preferences.addons["cycles"].preferences
    info = {"backend": "CPU"}
    for backend in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = backend
            prefs.refresh_devices()
            devs = [d for d in prefs.devices if d.type == backend]
            for d in prefs.devices:
                d.use = d in devs
            if not devs:
                continue
            scene.cycles.device = "GPU"
            if prefs.has_oidn_gpu_devices():
                scene.cycles.denoising_use_gpu = True
            info = {"backend": backend, "devices": [d.name for d in devs],
                    "oidn_gpu": bool(prefs.has_oidn_gpu_devices())}
            break
        except (TypeError, ValueError, RuntimeError, AttributeError) as err:
            info["err_" + backend] = str(err)
    return info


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


# ----------------------------------------------------------------------------- PNG io + grading
def write_png(path, rgb8):
    h, w, _ = rgb8.shape
    raw = b"".join(b"\x00" + rgb8[y].tobytes() for y in range(h))

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

    data = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))
    with open(path, "wb") as f:
        f.write(data)


def read_png_bpy(path):
    img = bpy.data.images.load(path, check_existing=False)
    img.colorspace_settings.name = "Non-Color"
    w, h = img.size
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    bpy.data.images.remove(img)
    return buf.reshape(h, w, 4)[::-1, :, :3].copy()


def s2l(v):
    return np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)


def l2s(v):
    v = np.clip(v, 0, 1)
    return np.where(v <= 0.0031308, v * 12.92, 1.055 * np.power(v, 1 / 2.4) - 0.055)


def smoothstep_np(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def grade(img):
    """AgX already applied by Blender; here: vignette (-0.35 EV corners, -0.5 EV left edge)
    and the black floor #120E0A, in linear light, then static dither."""
    h, w, _ = img.shape
    yy, xx = np.mgrid[0:h, 0:w]
    x = (xx + 0.5) / w
    y = (yy + 0.5) / h
    rr = np.hypot((x - 0.58) / 0.62, (y - 0.53) / 0.62)
    ev = -0.35 * smoothstep_np(0.55, 1.05, rr) - 0.5 * (1 - smoothstep_np(0.0, 0.40, x))
    lin = s2l(img) * np.power(2.0, ev)[..., None]
    floor = np.array(hex_lin("#120E0A"))
    lin = lin + floor * np.exp(-lin / np.maximum(floor, 1e-6))
    out = l2s(lin)
    rng = np.random.default_rng(1234)
    dith = (rng.random((h, w, 1)) - 0.5) / 255.0
    return np.clip(np.round((out + dith) * 255), 0, 255).astype(np.uint8)


def srgb8_to_lab(c):
    c = np.asarray(c, dtype=float) / 255.0
    lin = s2l(c)
    M = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750],
                  [0.0193339, 0.1191920, 0.9503041]])
    X, Y, Z = (M @ lin.reshape(-1, 3).T)
    Xn, Yn, Zn = 0.95047, 1.0, 1.08883

    def f(t):
        return np.where(t > (6 / 29) ** 3, np.cbrt(t), t / (3 * (6 / 29) ** 2) + 4 / 29)

    fx, fy, fz = f(X / Xn), f(Y / Yn), f(Z / Zn)
    return np.stack([116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)], -1)


def de2000(lab1, lab2):
    L1, a1, b1 = lab1
    L2, a2, b2 = lab2
    C1, C2 = math.hypot(a1, b1), math.hypot(a2, b2)
    Cm = 0.5 * (C1 + C2)
    G = 0.5 * (1 - math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)))
    a1p, a2p = (1 + G) * a1, (1 + G) * a2
    C1p, C2p = math.hypot(a1p, b1), math.hypot(a2p, b2)
    h1p = math.degrees(math.atan2(b1, a1p)) % 360
    h2p = math.degrees(math.atan2(b2, a2p)) % 360
    dLp = L2 - L1
    dCp = C2p - C1p
    dh = h2p - h1p
    if C1p * C2p == 0:
        dh = 0
    elif dh > 180:
        dh -= 360
    elif dh < -180:
        dh += 360
    dHp = 2 * math.sqrt(C1p * C2p) * math.sin(math.radians(dh / 2))
    Lpm = 0.5 * (L1 + L2)
    Cpm = 0.5 * (C1p + C2p)
    hs = h1p + h2p
    if C1p * C2p == 0:
        hpm = hs
    elif abs(h1p - h2p) <= 180:
        hpm = hs / 2
    else:
        hpm = (hs + 360) / 2 if hs < 360 else (hs - 360) / 2
    T = (1 - 0.17 * math.cos(math.radians(hpm - 30)) + 0.24 * math.cos(math.radians(2 * hpm))
         + 0.32 * math.cos(math.radians(3 * hpm + 6)) - 0.20 * math.cos(math.radians(4 * hpm - 63)))
    dtheta = 30 * math.exp(-((hpm - 275) / 25) ** 2)
    Rc = 2 * math.sqrt(Cpm ** 7 / (Cpm ** 7 + 25 ** 7))
    Sl = 1 + 0.015 * (Lpm - 50) ** 2 / math.sqrt(20 + (Lpm - 50) ** 2)
    Sc = 1 + 0.045 * Cpm
    Sh = 1 + 0.015 * Cpm * T
    Rt = -math.sin(math.radians(2 * dtheta)) * Rc
    return math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh))


# ----------------------------------------------------------------------------- login composite
def rasterize_mark(size, color, ss=8):
    n = size * ss
    yy, xx = np.mgrid[0:n, 0:n]
    P = np.stack([(xx.ravel() + 0.5) / n * 48.0, (yy.ravel() + 0.5) / n * 48.0], 1)
    a = np.zeros(n * n)
    for k, op in zip(CORNERS, (1.0, 0.72, 1.0, 0.72)):
        a = np.where(poly_sdf(P, POLY[k]) < 0, op, a)
    r = np.hypot(P[:, 0] - 24, P[:, 1] - 24)
    ring = (np.abs(r - 11.5) <= 0.75) * 0.25
    a = 1 - (1 - a) * (1 - ring)
    a = np.where(r <= 5.5, 1.0, a)
    a = a.reshape(n, n).reshape(size, ss, size, ss).mean((1, 3))
    return a


def over(dst, color, alpha):
    c = np.array(color, dtype=float)[None, None, :] / 255.0
    al = alpha[..., None] if np.ndim(alpha) == 2 else alpha
    return dst * (1 - al) + c * al


def rect_alpha(h, w, x0, y0, x1, y1, radius=0.0):
    yy, xx = np.mgrid[0:h, 0:w]
    cx, cy = 0.5 * (x0 + x1), 0.5 * (y0 + y1)
    hx, hy = 0.5 * (x1 - x0), 0.5 * (y1 - y0)
    qx = np.abs(xx + 0.5 - cx) - (hx - radius)
    qy = np.abs(yy + 0.5 - cy) - (hy - radius)
    d = np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - radius
    return np.clip(0.5 - d, 0, 1)


def dashed_outline(h, w, x0, y0, x1, y1, dash=6):
    yy, xx = np.mgrid[0:h, 0:w]
    edge = (((np.abs(xx - x0) < 0.6) | (np.abs(xx - x1) < 0.6)) & (yy >= y0) & (yy <= y1)) | \
           (((np.abs(yy - y0) < 0.6) | (np.abs(yy - y1) < 0.6)) & (xx >= x0) & (xx <= x1))
    on = ((xx + yy) // dash) % 2 == 0
    return (edge & on).astype(float)


def lanczos_matrix(n_out, n_in, scale, offset, a=3):
    """Rows: output pixels; columns: input pixels (filter widened by 1/scale when shrinking)."""
    centres = (np.arange(n_out) + 0.5 - offset) / scale - 0.5
    support = a / min(1.0, scale)
    j = np.arange(n_in)
    x = (j[None, :] - centres[:, None]) * min(1.0, scale)
    w = np.sinc(x) * np.sinc(x / a) * (np.abs(x) < a)
    w[:, :] *= (np.abs(j[None, :] - centres[:, None]) <= support)
    w /= np.maximum(w.sum(1, keepdims=True), 1e-9)
    return w


def login_composite(master8, path):
    W, Hh = 1920, 1080
    pw = 1268
    src = master8.astype(float) / 255.0
    S = src.shape[0]
    s = pw / S
    oy = (Hh - S * s) * 0.55
    Wx = lanczos_matrix(pw, S, s, 0.0)
    Wy = lanczos_matrix(Hh, S, s, oy)
    lin = s2l(src)
    panel = l2s(np.stack([Wy @ lin[..., ch] @ Wx.T for ch in range(3)], -1))
    yy, xx = np.mgrid[0:Hh, 0:pw]
    # CSS veil: vertical layer under, horizontal layer on top (first background is on top)
    ty = (yy + 0.5) / Hh
    av = np.interp(ty, [0, 0.34, 0.56, 1.0], [0.48, 0.06, 0.08, 0.70])
    panel = over(panel, (17, 12, 8), av)
    tx = (xx + 0.5) / pw
    ah = np.interp(tx, [0, 0.55, 1.0], [0.24, 0.0, 0.0])
    panel = over(panel, (14, 12, 8), ah)
    # HTML zones (simple markings): brand top-left, copy bottom-left, pause top-right
    pad = 44
    mark = rasterize_mark(22, None)
    sub = panel[pad:pad + 22, pad:pad + 22]
    panel[pad:pad + 22, pad:pad + 22] = over(sub, (0xFF, 0x8D, 0x6B), mark)
    panel = over(panel, (248, 245, 239), 0.85 * rect_alpha(Hh, pw, pad + 32, pad + 6, pad + 32 + 112, pad + 17, 2))
    lh = 36.7
    yb = Hh - pad
    panel = over(panel, (248, 245, 239), 0.85 * rect_alpha(Hh, pw, pad, yb - 2 * lh + 7, pad + 392, yb - lh - 7, 3))
    panel = over(panel, (248, 245, 239), 0.85 * rect_alpha(Hh, pw, pad, yb - lh + 7, pad + 300, yb - 7, 3))
    bx = pw - 24 - 44
    panel = over(panel, (18, 15, 11), 0.7 * rect_alpha(Hh, pw, bx, 24, bx + 44, 68, 22))
    ring_a = np.clip(rect_alpha(Hh, pw, bx, 24, bx + 44, 68, 22) - rect_alpha(Hh, pw, bx + 1, 25, bx + 43, 67, 21), 0, 1)
    panel = over(panel, (248, 245, 239), 0.32 * ring_a)
    panel = over(panel, (248, 245, 239), 0.9 * rect_alpha(Hh, pw, bx + 17, 39, bx + 20, 53))
    panel = over(panel, (248, 245, 239), 0.9 * rect_alpha(Hh, pw, bx + 24, 39, bx + 27, 53))
    for (x0, y0, x1, y1) in ((pad - 8, pad - 8, pad + 160, pad + 30), (pad - 8, yb - 2 * lh - 8, pad + 440, yb + 8),
                             (bx - 8, 16, bx + 52, 76)):
        panel = over(panel, (255, 154, 114), 0.55 * dashed_outline(Hh, pw, x0, y0, x1, y1))
    out = np.ones((Hh, W, 3)) * (np.array((0xFB, 0xF9, 0xF5)) / 255.0)
    out[:, :pw] = panel
    # access side (placeholder form)
    ax = pw + (W - pw - 360) // 2
    for (y0, y1, col, a) in ((330, 360, (0x1A, 0x16, 0x0F), 0.85), (380, 394, (0x1A, 0x16, 0x0F), 0.35),
                             (440, 492, (0xE9, 0xE4, 0xDA), 1.0), (512, 564, (0xE9, 0xE4, 0xDA), 1.0),
                             (600, 652, (0xC3, 0x3C, 0x18), 1.0)):
        out = over(out, col, a * rect_alpha(Hh, W, ax, y0, ax + 360 if y0 >= 440 else ax + 240, y1, 8 if y0 >= 440 else 3))
    write_png(path, np.clip(np.round(out * 255), 0, 255).astype(np.uint8))


# ----------------------------------------------------------------------------- scene
def build_scene(args):
    t_build = time.perf_counter()
    T = (args.frame - 1) / FPS if args.time is None else args.time
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.name = "B_Mutirao"
    scene.unit_settings.system = "METRIC"
    scene.render.fps = FPS
    scene.frame_set(args.frame)
    coll = scene.collection

    # camera: 50 mm, 72 deg elevation, dot centre at (0.58, 0.53), mark ~36 % of the width
    D = 0.68 / 0.36 * 50.0 / 36.0
    el = math.radians(72.0)
    cam_d = bpy.data.cameras.new("B_cam")
    cam_d.lens = 50.0
    cam_d.sensor_width = 36.0
    cam_d.sensor_fit = "HORIZONTAL"
    cam_d.shift_x = -0.08
    cam_d.shift_y = 0.03
    cam_d.clip_start = 0.05
    cam_d.clip_end = 30.0
    cam = bpy.data.objects.new("B_cam", cam_d)
    coll.objects.link(cam)
    cam.location = (0.0, -D * math.cos(el), D * math.sin(el))
    cam.rotation_euler = (math.radians(90.0) - el, 0.0, 0.0)
    scene.camera = cam
    focus = bpy.data.objects.new("B_foco", None)
    coll.objects.link(focus)
    focus.location = (0.0, 0.0, 0.009)
    cam_d.dof.use_dof = True
    cam_d.dof.focus_object = focus
    cam_d.dof.aperture_fstop = 5.6
    cam_d.dof.aperture_blades = 9
    scene.render.resolution_x = args.res
    scene.render.resolution_y = args.res
    scene.render.resolution_percentage = 100
    bpy.context.view_layer.update()

    # ground footprint of the frustum -> field extent (SVG units)
    mw = cam.matrix_world
    frame = [mw @ v for v in cam_d.view_frame(scene=scene)]
    o = cam.location
    gx, gy = [], []
    for fv in frame:
        dvec = fv - o
        k = -o.z / dvec.z
        gx.append(o.x + k * dvec.x)
        gy.append(o.y + k * dvec.y)
    sx0 = min(gx) / U + 24 - 3
    sx1 = max(gx) / U + 24 + 3
    sy0 = -max(gy) / U + 24 - 3
    sy1 = -min(gy) / U + 24 + 3
    print("field svg bbox", round(sx0, 1), round(sy0, 1), round(sx1, 1), round(sy1, 1))

    cands = layouts((sx0, sy0, sx1, sy1))
    # cull field candidates outside the view
    from bpy_extras.object_utils import world_to_camera_view
    keep = []
    for c in cands:
        if c["elem"] == 0:
            wx, wy = svg2w(*c["c"])
            p = world_to_camera_view(scene, cam, Vector((wx, wy, 0.0)))
            if not (-0.04 < p.x < 1.04 and -0.04 < p.y < 1.04):
                continue
        keep.append(c)
    whole, cut, stats = classify(keep)
    print("tiles", stats, "candidates", len(keep))

    # base meshes (instanced): square 18 mm and brick 38x18 mm
    mat_g, mat_c, mat_r = make_glaze(), make_clay(), make_grout()
    bases = []
    base_info = {}
    for k, (hx, hy) in enumerate(((TS, TS), (0.95, TS))):
        c = dict(kind="box", c=(0.0, 0.0), hx=hx, hy=hy, ang=0.0)
        S = tile_sdf_fn(c)
        _, bb = tile_extent(c)
        loops = piece_contours(S, bb)
        pc = build_piece_mesh(S, loops[0], 0.025)
        loc = assemble_local(pc, (0.0, 0.0))
        lco = loc["verts"].copy()
        me = mesh_from("B_base_%d" % k, loc["verts"], loc["faces"], loc["mats"],
                       {"edg": ("FLOAT", loc["edg"]), "lco": ("FLOAT_VECTOR", lco)})
        me.materials.append(mat_g)
        me.materials.append(mat_c)
        ob = bpy.data.objects.new("B_base_%d" % k, me)
        coll.objects.link(ob)
        ob.hide_render = True
        ob.location = (0, 0, -1.0)
        bases.append(ob)
        base_info[k] = dict(bxy=[(px, py) for px, py in loc["bxy"]])

    ng = instancer_group(bases)

    def rid_of(c, extra=0):
        return (c["elem"] * 1000003 + int(round(c["c"][0] * 1000)) * 7919 + int(round(c["c"][1] * 1000)) * 104729
                + extra)

    # whole tiles -> instances
    recs = {"field": [], "mark": []}
    sockets = []   # cells left open by the tiles that are turning right now
    for c in whole:
        shape = 0 if abs(c["hx"] - c["hy"]) < 1e-6 else 1
        ang = c["ang"]
        if shape == 1 and c["hy"] > c["hx"]:
            ang += math.pi / 2
        hx, hy = (0.95, TS) if shape == 1 else (TS, TS)
        # footprint in world-local (rotated) for the radial extent
        info = dict(ang=ang, axis_ang=ang, hx=hx, hy=hy, bxy=base_info[shape]["bxy"][::7])
        mo = tile_motion(c["elem"], c["c"], info, rid_of(c), T)
        q = mo["q"]
        recs["field" if c["elem"] == 0 else "mark"].append(
            dict(o=tuple(mo["o"]), q=(q.w, q.x, q.y, q.z), s=mo["s"], shape=shape, elem=c["elem"], rnd=mo["rnd"]))
        if c["elem"] != 0 and 0.0 < mo["p"] < 1.0:
            sockets.append((c["c"], mo["phi"], base_info[shape]["bxy"], mo["top"]))

    # cut / custom tiles -> real meshes
    groups = {"field": dict(v=[], f=[], m=[], edg=[], lco=[], elem=[], rnd=[], fin=[], n=0),
              "mark": dict(v=[], f=[], m=[], edg=[], lco=[], elem=[], rnd=[], fin=[], n=0)}
    n_pieces = 0
    for c in cut:
        e = c["elem"]
        St = tile_sdf_fn(c)
        if c.get("needs_clip", True) or c["kind"] == "box":
            S = (lambda St=St, e=e: (lambda P: np.maximum(St(P), region_sdf(e, P) + HALFJ)))()
        else:
            S = St
        _, bb = tile_extent(c)
        for loop in piece_contours(S, bb):
            area = abs(signed_area(loop))
            if area < 0.05:
                continue
            pc = build_piece_mesh(S, loop, 0.04)
            if float(np.max(pc["e_mm"])) < 1.4:   # sliver: leave it to the grout
                continue
            pivot = tuple(np.asarray(loop).mean(0))
            loc = assemble_local(pc, pivot)
            axis_ang = c["ang"] if c["kind"] == "box" else None
            info = dict(ang=0.0, axis_ang=axis_ang, hx=TS, hy=TS, bxy=[(px, py) for px, py in loc["bxy"][::3]])
            pc_id = dict(c)
            pc_id["c"] = pivot
            # pieces cut by the outline do not turn: they are the frame that holds the drawing,
            # so the silhouette of the mark stays exact while the wave crosses it
            static = e in (1, 2, 3, 4, 5) and area < 0.9 * full_area(c)
            mo = tile_motion(e, pivot, info, rid_of(pc_id, 17), T, size_jitter=False, wave=not static)
            rr = mo["rnd"]
            R = np.array(mo["q"].to_matrix())
            wv = loc["verts"] @ R.T + np.array(mo["o"])
            if e != 0 and 0.0 < mo["p"] < 1.0:
                sockets.append((pivot, mo["phi"], [tuple(v) for v in loc["bxy"]], mo["top"]))
            g = groups["field" if e == 0 else "mark"]
            g["f"].extend([tuple(i + g["n"] for i in f) for f in loc["faces"]])
            g["m"].extend(loc["mats"])
            g["v"].append(wv)
            g["lco"].append(loc["verts"])
            g["edg"].append(loc["edg"])
            nv = len(wv)
            g["elem"].append(np.full(nv, e))
            g["fin"].append(np.full(nv, FIN[e]))
            g["rnd"].append(np.full(nv, rr))
            g["n"] += nv
            n_pieces += 1
    print("custom pieces", n_pieces)

    ll = bpy.data.collections.new("B_marca_luz")   # light-linking receivers: the mark
    scene.collection.children.link(ll)
    fld = bpy.data.collections.new("B_campo_luz")  # light-linking receivers: the field
    scene.collection.children.link(fld)
    objs = {}
    for name in ("field", "mark"):
        g = groups[name]
        if not g["v"]:
            continue
        me = mesh_from("B_cut_" + name, np.concatenate(g["v"]), g["f"], g["m"], {
            "edg": ("FLOAT", np.concatenate(g["edg"])),
            "lco": ("FLOAT_VECTOR", np.concatenate(g["lco"])),
            "elem": ("FLOAT", np.concatenate(g["elem"])),
            "fin": ("FLOAT", np.concatenate(g["fin"])),
            "rnd": ("FLOAT", np.concatenate(g["rnd"]))})
        me.materials.append(mat_g)
        me.materials.append(mat_c)
        ob = bpy.data.objects.new("B_cut_" + name, me)
        (ll if name == "mark" else fld).objects.link(ob)
        objs["cut_" + name] = ob
    if sockets:
        sv, sf = [], []
        for (pc_, phi, bxy, top) in sockets:
            wx, wy = svg2w(*pc_)
            cph, sph = math.cos(phi), math.sin(phi)
            base_i = len(sv)
            for px, py in bxy:
                sv.append((wx + px * cph - py * sph, wy + px * sph + py * cph, top - 0.00088))
            sf.append(tuple(range(base_i, base_i + len(bxy))))
        me = mesh_from("B_alveolos", sv, sf, smooth=False)
        me.materials.append(make_socket())
        ob = bpy.data.objects.new("B_alveolos", me)
        ll.objects.link(ob)
    print("open cells", len(sockets))
    for name in ("field", "mark"):
        ob = points_object("B_pts_" + name, recs[name], ng, ll if name == "mark" else fld)
        objs["pts_" + name] = ob
    print("instances field", len(recs["field"]), "mark", len(recs["mark"]))

    # grout: field plane + raised beds of the mark (joint centred on the exact outline)
    fx0, fy0 = svg2w(sx0, sy1)
    fx1, fy1 = svg2w(sx1, sy0)
    me = mesh_from("B_rejunte_campo", [(fx0, fy0, 0), (fx1, fy0, 0), (fx1, fy1, 0), (fx0, fy1, 0)],
                   [(0, 1, 2, 3)], smooth=False)
    me.materials.append(mat_r)
    ob = bpy.data.objects.new("B_rejunte_campo", me)
    fld.objects.link(ob)
    vv, ff = [], []

    def add_solid(verts, faces):
        base = len(vv)
        vv.extend(verts)
        ff.extend([tuple(i + base for i in f) for f in faces])

    for k in CORNERS:
        pw = [svg2w(x, y) for x, y in POLY_L[k]]
        if signed_area(np.array(pw)) < 0:
            pw = pw[::-1]
        add_solid(*extrude_poly(pw, -0.004, T_MARK - 0.001))
    # ring bed (annulus), hidden under the corners where they cross
    nseg = 288
    ri, ro = RING_R - RING_HW, RING_R + RING_HW
    base = len(vv)
    for z in (-0.004, T_RING - 0.001):
        for rr_ in (ri, ro):
            for s_ in range(nseg):
                a = 2 * math.pi * s_ / nseg
                vv.append((rr_ * U * math.cos(a), rr_ * U * math.sin(a), z))
    def vi(level, ring, s_):
        return base + level * 2 * nseg + ring * nseg + (s_ % nseg)
    for s_ in range(nseg):
        ff.append((vi(1, 0, s_), vi(1, 1, s_), vi(1, 1, s_ + 1), vi(1, 0, s_ + 1)))
        ff.append((vi(0, 0, s_ + 1), vi(0, 1, s_ + 1), vi(0, 1, s_), vi(0, 0, s_)))
        ff.append((vi(0, 1, s_), vi(0, 1, s_ + 1), vi(1, 1, s_ + 1), vi(1, 1, s_)))
        ff.append((vi(0, 0, s_ + 1), vi(0, 0, s_), vi(1, 0, s_), vi(1, 0, s_ + 1)))
    # dot bed: dome minus 1 mm
    nr, na = 14, 160
    base = len(vv)
    vv.append((0, 0, dot_dome(0, T)[0] - 0.001))
    for i in range(1, nr + 1):
        rr_ = DOT_R * i / nr
        for s_ in range(na):
            a = 2 * math.pi * s_ / na
            vv.append((rr_ * U * math.cos(a), rr_ * U * math.sin(a), dot_dome(rr_, T)[0] - 0.001))
    for s_ in range(na):
        vv.append((DOT_R * U * math.cos(2 * math.pi * s_ / na), DOT_R * U * math.sin(2 * math.pi * s_ / na), -0.004))
    def dv(i, s_):
        return base + 1 + (i - 1) * na + (s_ % na)
    for s_ in range(na):
        ff.append((base, dv(1, s_), dv(1, s_ + 1)))
        for i in range(1, nr):
            ff.append((dv(i, s_), dv(i + 1, s_), dv(i + 1, s_ + 1), dv(i, s_ + 1)))
        b0 = base + 1 + nr * na
        ff.append((dv(nr, s_), b0 + s_, b0 + (s_ + 1) % na, dv(nr, s_ + 1)))
    ff.append(tuple(base + 1 + nr * na + s_ for s_ in range(na - 1, -1, -1)))
    me = mesh_from("B_rejunte_marca", vv, ff, smooth=False)
    me.materials.append(mat_r)
    ob = bpy.data.objects.new("B_rejunte_marca", me)
    ll.objects.link(ob)
    bev = ob.modifiers.new("canto", "BEVEL")
    bev.width = 0.0007
    bev.segments = 2
    bev.limit_method = "ANGLE"
    bev.angle_limit = math.radians(40)
    bev.use_clamp_overlap = True

    # lights: warm grazing key from the right, a small sharp "sun", nothing from the left
    def area_light(name, size, size_y, energy, kel, loc, target, spread=None):
        L = bpy.data.lights.new(name, "AREA")
        L.shape = "RECTANGLE"
        L.size, L.size_y = size, size_y
        L.energy = energy
        L.color = kelvin_rgb(kel)
        if spread is not None:
            L.spread = spread
        o_ = bpy.data.objects.new(name, L)
        coll.objects.link(o_)
        o_.location = loc
        dvec = Vector(target) - Vector(loc)
        o_.rotation_euler = dvec.to_track_quat("-Z", "Y").to_euler()
        return o_

    def polar(az, el, d):
        az, el = math.radians(az), math.radians(el)
        return (d * math.cos(el) * math.cos(az), d * math.cos(el) * math.sin(az), d * math.sin(el))

    key = area_light("B_key", 1.8, 0.9, args.key_w, 3200, polar(args.key_az, 30.0, args.key_d), (-0.10, 0.02, 0.0),
                     math.radians(args.key_spread))
    key.light_linking.receiver_collection = ll
    # field light: a soft spot from the front-right, high; its pool is centred on the mark and
    # its mirror point on the glaze falls below the frame (no hot spot on the field)
    fk_d = bpy.data.lights.new("B_key_campo", "SPOT")
    fk_d.energy = args.field_w
    fk_d.color = kelvin_rgb(3200)
    fk_d.shadow_soft_size = 0.30
    fk_d.spot_size = math.radians(args.field_cone)
    fk_d.spot_blend = 1.0
    fk = bpy.data.objects.new("B_key_campo", fk_d)
    coll.objects.link(fk)
    fk.location = polar(args.field_az, args.field_el, args.field_d)
    fk.rotation_euler = (Vector((0.03, 0.01, 0.0)) - Vector(fk.location)).to_track_quat("-Z", "Y").to_euler()
    fk.light_linking.receiver_collection = fld
    sun_d = bpy.data.lights.new("B_sol", "SUN")
    sun_d.energy = args.sun
    sun_d.angle = math.radians(0.8)
    sun_d.color = kelvin_rgb(3400)
    sun = bpy.data.objects.new("B_sol", sun_d)
    coll.objects.link(sun)
    saz, sel = math.radians(6.0), math.radians(12.0)
    sdir = Vector((math.cos(sel) * math.cos(saz), math.cos(sel) * math.sin(saz), math.sin(sel)))
    sun.rotation_euler = (-sdir).to_track_quat("-Z", "Y").to_euler()
    sun.light_linking.receiver_collection = ll
    # glaze sheen: a soft card behind-above, seen only in reflections, on the right half
    C = cam.location
    Pm = Vector((0.13, 0.0, 0.0))
    Cm = Vector((C.x, C.y, -C.z))
    sdir2 = Pm - Cm
    sc = (1.45 + C.z) / C.z
    card_loc = Cm + sdir2 * sc
    card = area_light("B_brilho", 0.22, 0.9, args.card_w, 3800, tuple(card_loc), tuple(Pm))
    card.visible_diffuse = False
    card.light_linking.receiver_collection = ll
    if args.card_w <= 0:
        card.hide_render = True
    # the field is a dark glaze: it reads by reflection. A large soft card whose mirror point
    # sits just right of the mark gives a sheen pool that dies before the frame edges.
    Pf = Vector((args.sheen_x, 0.03, 0.0))
    scf = (args.sheen_h + C.z) / C.z
    sheen_loc = Cm + (Pf - Cm) * scf
    sheen = area_light("B_brilho_campo", 1.3, 0.9, args.sheen_w, 3600, tuple(sheen_loc), tuple(Pf))
    sheen.visible_diffuse = False
    sheen.light_linking.receiver_collection = fld
    if args.sheen_w <= 0:
        sheen.hide_render = True
    if args.field_w <= 0:
        fk.hide_render = True

    world = bpy.data.worlds.new("B_mundo")
    scene.world = world
    if world.node_tree is None:
        try:
            world.use_nodes = True
        except AttributeError:
            pass
    bg = world.node_tree.nodes.get("Background") if world.node_tree else None
    if bg is not None:
        bg.inputs["Color"].default_value = (0.0016, 0.0012, 0.0009, 1.0)
        bg.inputs["Strength"].default_value = 1.0
    else:
        world.color = (0.0016, 0.0012, 0.0009)

    # render settings
    scene.render.engine = "CYCLES"
    gpu = configure_gpu(scene)
    cy = scene.cycles
    cy.samples = args.samples
    cy.use_adaptive_sampling = True
    cy.adaptive_threshold = 0.01
    cy.use_denoising = True
    cy.denoiser = "OPENIMAGEDENOISE"
    cy.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    cy.denoising_prefilter = "ACCURATE"
    cy.denoising_quality = "HIGH"
    cy.seed = 0
    cy.use_animated_seed = False
    cy.max_bounces = 8
    cy.diffuse_bounces = 3
    cy.glossy_bounces = 4
    cy.transmission_bounces = 4
    cy.transparent_max_bounces = 4
    cy.caustics_reflective = False
    cy.caustics_refractive = False
    cy.sample_clamp_indirect = 4.0
    vs = scene.view_settings
    vs.view_transform = "AgX"
    try:
        vs.look = args.look
    except TypeError as err:
        print("look", err)
    vs.exposure = args.exposure
    scene.display_settings.display_device = "sRGB"
    im = scene.render.image_settings
    im.file_format = "PNG"
    im.color_mode = "RGB"
    im.color_depth = "8"
    print("build %.1fs" % (time.perf_counter() - t_build), "gpu", gpu, "t=%.3fs" % T)
    return scene, cam


def piece_contours(S, bbox):
    x0, y0, x1, y1 = bbox
    xs = np.arange(x0 - 3 * MS_H + 0.00731, x1 + 3 * MS_H, MS_H)
    ys = np.arange(y0 - 3 * MS_H + 0.00419, y1 + 3 * MS_H, MS_H)
    X, Y = np.meshgrid(xs, ys)
    V = S(np.stack([X.ravel(), Y.ravel()], 1)).reshape(X.shape)
    V[0, :] = np.maximum(np.abs(V[0, :]), MS_H)
    V[-1, :] = np.maximum(np.abs(V[-1, :]), MS_H)
    V[:, 0] = np.maximum(np.abs(V[:, 0]), MS_H)
    V[:, -1] = np.maximum(np.abs(V[:, -1]), MS_H)
    V = np.where(V == 0, 1e-9, V)
    loops = marching_squares(V, xs, ys)
    out = []
    for lp in loops:
        if signed_area(lp) < 0:
            lp = lp[::-1].copy()
        out.append(lp)
    # drop holes (a loop contained in a bigger one)
    out.sort(key=lambda p: -abs(signed_area(p)))
    res = []
    for lp in out:
        if any(mg.point_in_poly(lp[0][0], lp[0][1], [tuple(q) for q in big]) for big in res):
            continue
        res.append(lp)
    return res


def measure(scene, cam, img8):
    """Palette checks on the graded frame."""
    from bpy_extras.object_utils import world_to_camera_view
    h, w, _ = img8.shape

    def proj(x, y, z=T_MARK):
        wx, wy = svg2w(x, y)
        p = world_to_camera_view(scene, cam, Vector((wx, wy, z)))
        return p.x * w, (1 - p.y) * h

    rep = {}
    # outer elbow of the salao corner (not yet reached by the wave)
    pts = [proj(x, y) for x, y in ((8.5, 8.5), (13.0, 8.5), (13.0, 13.0), (8.5, 13.0))]
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    reg = img8[int(min(ys)):int(max(ys)), int(min(xs)):int(max(xs))].reshape(-1, 3).astype(float)
    lum = reg @ np.array([0.2126, 0.7152, 0.0722])
    sel = reg[lum >= np.percentile(lum, 35)]
    med = np.median(sel, axis=0)
    rep["salao_top_median"] = "#%02X%02X%02X" % tuple(int(round(v)) for v in med)
    rep["salao_dE2000_vs_C33C18"] = round(de2000(srgb8_to_lab(med)[0], srgb8_to_lab([0xC3, 0x3C, 0x18])[0]), 2)
    for name, (a, b) in {"satin_tr": ((35.0, 9.0), (39.5, 12.5)), "entrega_br": ((35.5, 35.5), (39.5, 39.5)),
                         "caixa_bl": ((8.5, 35.5), (12.5, 39.5))}.items():
        p0, p1 = proj(*a), proj(*b)
        reg = img8[int(min(p0[1], p1[1])):int(max(p0[1], p1[1])), int(min(p0[0], p1[0])):int(max(p0[0], p1[0]))]
        reg = reg.reshape(-1, 3).astype(float)
        lum = reg @ np.array([0.2126, 0.7152, 0.0722])
        med = np.median(reg[lum >= np.percentile(lum, 35)], axis=0)
        rep[name] = "#%02X%02X%02X" % tuple(int(round(v)) for v in med)
    f = img8.astype(float)
    yy, xx = np.mgrid[0:h, 0:w]
    xn, yn = (xx + 0.5) / w, (yy + 0.5) / h
    for name, m in {"calm_top_left": (xn < 0.40) & (yn < 0.34), "calm_bottom_left": (xn < 0.52) & (yn > 0.77),
                    "calm_top_right": (xn > 0.86) & (yn < 0.16)}.items():
        reg = f[m]
        lum = reg @ np.array([0.2126, 0.7152, 0.0722])
        rep[name] = dict(mean="#%02X%02X%02X" % tuple(int(round(v)) for v in reg.mean(0)),
                         p99=round(float(np.percentile(lum, 99)), 1), max=round(float(lum.max()), 1))
    mx, mn = f.max(-1), f.min(-1)
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1), 0)
    r_, g_, b_ = f[..., 0], f[..., 1], f[..., 2]
    hue = (np.degrees(np.arctan2(np.sqrt(3) * (g_ - b_), 2 * r_ - g_ - b_)) % 360)
    rep["blue_pixels_pct"] = round(100.0 * float(np.mean((hue > 160) & (hue < 260) & (sat > 0.06) & (mx > 40))), 4)
    rep["above_FFE6D6_pct"] = round(100.0 * float(np.mean((f[..., 0] >= 255) & (f[..., 1] >= 0xE6) & (f[..., 2] >= 0xD6))), 4)
    edge = np.concatenate([f[0], f[-1], f[:, 0], f[:, -1]])
    rep["frame_edge_mean"] = "#%02X%02X%02X" % tuple(int(round(v)) for v in edge.mean(0))
    return rep


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(ROOT, "prancha", "B-mutirao.png"))
    ap.add_argument("--login", default=None)
    ap.add_argument("--blend", default=os.path.join(ROOT, "prancha", "B.blend"))
    ap.add_argument("--res", type=int, default=1440)
    ap.add_argument("--samples", type=int, default=256)
    ap.add_argument("--frame", type=int, default=238)
    ap.add_argument("--time", type=float, default=None)
    ap.add_argument("--exposure", type=float, default=-3.0)
    ap.add_argument("--look", default="AgX - Base Contrast")
    ap.add_argument("--key-w", dest="key_w", type=float, default=600.0)
    ap.add_argument("--key-d", dest="key_d", type=float, default=3.4)
    ap.add_argument("--key-az", dest="key_az", type=float, default=16.0)
    ap.add_argument("--key-spread", dest="key_spread", type=float, default=80.0)
    ap.add_argument("--sun", type=float, default=3.0)
    ap.add_argument("--field-w", dest="field_w", type=float, default=0.0)
    ap.add_argument("--sheen-w", dest="sheen_w", type=float, default=100.0)
    ap.add_argument("--sheen-x", dest="sheen_x", type=float, default=0.18)
    ap.add_argument("--sheen-h", dest="sheen_h", type=float, default=1.6)
    ap.add_argument("--field-d", dest="field_d", type=float, default=2.6)
    ap.add_argument("--field-el", dest="field_el", type=float, default=55.0)
    ap.add_argument("--field-az", dest="field_az", type=float, default=-25.0)
    ap.add_argument("--field-cone", dest="field_cone", type=float, default=50.0)
    ap.add_argument("--card-w", dest="card_w", type=float, default=90.0)
    ap.add_argument("--no-render", action="store_true")
    ap.add_argument("--selftest", action="store_true")
    args = ap.parse_args(argv)
    self_test()
    if args.selftest or not HAVE_BPY:
        return
    scene, cam = build_scene(args)
    os.makedirs(os.path.dirname(os.path.abspath(args.blend)), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(args.blend), compress=True)
    if args.no_render:
        return
    out = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    import tempfile
    raw = os.path.join(tempfile.gettempdir(), "prancha_B_raw_%d.png" % os.getpid())
    scene.render.filepath = raw
    acquire()
    try:
        t0 = time.perf_counter()
        bpy.ops.render.render(write_still=True)
        t_render = time.perf_counter() - t0
    finally:
        release()
    print("RENDER_SECONDS %.2f (%dx%d, %d spp)" % (t_render, args.res, args.res, args.samples))
    img = read_png_bpy(raw)
    g8 = grade(img)
    write_png(out, g8)
    rep = measure(scene, cam, g8)
    for k, v in rep.items():
        print("MEASURE", k, v)
    login = args.login or (out[:-4] + "-login.png")
    login_composite(g8, login)
    try:
        os.remove(raw)
    except OSError:
        pass
    print("WROTE", out, login)


if __name__ == "__main__":
    main()
