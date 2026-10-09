"""Prancha B - Mutirao, RODADA 2 (lookdev): mosaico vivo de pastilhas ceramicas (~7,9 s).

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --factory-startup \
      --python art/login-motion-mark/scripts/prancha_B_v2.py -- \
      --out art/login-motion-mark/prancha/B-mutirao-v2.png --res 1440 --samples 256 --frame 238

Copia da rodada 1 (prancha_B.py, intocada) com o lookdev refeito pela regua 05 §3:
galeria escura quente; key "claraboia" derramado (3700 K, so na marca); cartao EMISSIVO com
degrade no angulo de espelho dos topos (so glossy, 4300 K); recorte baixo, kicker frontal e fio
lateral so no bronze; spot de galeria para a poca do chao + disco emissivo borrado no campo;
quarto-de-redondo de 8 segmentos na aresta de cada pastilha + tesselas cortadas a mao (5
variantes), empeno por peca e pastilhas de lote misturado; terracota dessaturada com realce
branco-quente; cor de apoio = filete de bronze escovado no contorno das estacoes e do ponto
(bandeja 10 mm acima do campo; --strips 0 / --mark-rise 0.003 voltam ao conceito) + quebra do
esmalte cor de osso; anel em esmalte fume escuro (--ring-mat glass = vidro com absorcao);
campo tenmoku acetinado de juntas rasas. Tom: AgX Medium High Contrast, exposicao +0,15.
Todos os valores finais sao os padroes dos argumentos.

Constroi a cena do zero (deterministico: nenhum aleatorio sem semente), salva prancha/B-v2.blend,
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
RC = 0.07           # tile corner radius, units (1.4 mm)
H_TILE = 0.006      # tile thickness, m
RB_MM = 1.0         # top-edge quarter round, mm (8 segments, regua 05 §3.3)
CUSH_MM = 0.12      # cushion of the top, mm (flat enough for the card to draw a band)
BED_DROP = 0.0019   # grout sits 1.9 mm below the tile top plane (below the round)
T_FIELD = 0.0011    # field tile tops (grout at 0): shallow joints, the field grid stays quiet
T_MARK = T_FIELD + 0.003   # mark tiles 3 mm above the field
T_RING = T_FIELD + 0.002   # ring tiles 2 mm above the field
THREAD_RECEIVERS = ("strips",)   # set from --threads
NVAR = 5            # hand-cut variants per base tessera
HANDCUT = 0.05      # units: up to 1 mm of corner pulled in per variant
TILT_MARK = 3.5     # deg, max rest tilt of the mark tesserae (set from --tilt)
TILT_FIELD = 2.5    # deg, field tesserae
STRIP_W = 0.12      # bronze divider strip on the outline, units (1.6 mm, inside the 2 mm joint)
DOT_R = 5.5
RING_R, RING_HW = 11.5, 0.75
FPS = 30
T_WAVE0 = 4.0       # wave is born at the dot
V_WAVE = 0.09       # m/s  (= 4.5 units/s)
FLIP_DUR = 1.2      # s per 360 turn
FIELD_DUR = 1.6     # s per field tilt
FIELD_TILT = math.radians(7.0)

ELEM = {"field": 0, "tl": 1, "tr": 2, "br": 3, "bl": 4, "ring": 5, "dot": 6}
# finish: 0 tenmoku, 1 terracota vitrea (par 1), 2 terracota acetinada (par .72), 3 fume (vidro,
# material proprio), 4 ponto (o mais espelhado: mesma argila vitrea, corpo mais escuro)
FIN = {0: 0, 1: 1, 2: 2, 3: 1, 4: 2, 5: 3, 6: 4}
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


# inset rings: the 8 segments of the quarter round (k = 2..8; k = 1 sits 0.03 mm from the edge,
# below the chord sagitta of the resampled outline) and then the cushion
RINGS_MM = tuple(RB_MM * (1.0 - math.cos(k * math.pi / 16.0)) for k in range(2, 9)) + (2.3, 3.3, 4.6, 6.2)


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
    # the rings are exact offset curves at distinct distances, so they are kept whole (that is
    # what gives the quarter round its 8 segments); each ring is only thinned along itself where
    # the offset converges (convex corners). The interior grid already keeps clear of the rings.
    keep = [B]
    nring = len(RINGS_MM)
    for ri_, arr in enumerate(pts[1:]):
        if len(arr) == 0:
            continue
        if ri_ < nring:
            sel = [arr[0]]
            for p in arr[1:]:
                if math.hypot(p[0] - sel[-1][0], p[1] - sel[-1][1]) >= 0.3 * step:
                    sel.append(p)
            if len(sel) > 2 and math.hypot(sel[-1][0] - sel[0][0], sel[-1][1] - sel[0][1]) < 0.3 * step:
                sel.pop()
            keep.append(np.array(sel))
        else:
            keep.append(np.asarray(arr))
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
    edg = np.concatenate([np.clip(piece["e_mm"] / 2.4, 0, 1), np.zeros(2 * m)])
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
    twist = math.radians((2 * r[0] - 1) * (1.5 if field else 2.5))
    # lookdev: the mark tesserae are set with a looser hand (TILT_MARK, default 3.5 deg) than the
    # concept's 1.2 deg, so each one catches a different piece of the card: Byzantine shimmer
    tilt = math.radians((TILT_FIELD if field else TILT_MARK) * math.sqrt(r[1]))
    if elem == 6:      # the table (dot) is set calmer, so the card reads as one window on the dome
        tilt *= 0.35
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
        s = (2 * r[4] - 1) * 0.0005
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
    if size_jitter:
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
            try:
                setattr(n, k, v)
            except (AttributeError, TypeError):
                # 5.x turned some node properties into menu sockets
                label = {"feature": "Feature", "interpolation_type": "Interpolation Type"}.get(k, k)
                try:
                    sock = n.inputs[label]
                    sock.default_value = {"DISTANCE_TO_EDGE": "Distance to Edge", "SMOOTHSTEP": "Smooth Step"}.get(v, v)
                except (KeyError, TypeError, AttributeError) as err:
                    print("node prop", t, k, v, err)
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


WARP_DIST = 0.00012   # m, per-tessera warp of the top (set from --warp)
VIT_BASE = "#A8341E"
DOT_BASE = "#82261A"
FIELD_BASE = "#1B1815"
FIELD_COAT = 0.35
FIELD_COAT_R = 0.22
BRK_E0 = 0.62   # glaze break only on the outer ~0.9 mm of the round

FINISH = {
    # regua 05 §3.5, adapted to tesserae. base = clay/body under the glaze (linear from hex),
    # rough = base roughness, coat/coat_r = glaze layer, brk = colour where the glaze thins on the
    # round (bone-clay), tint = coat tint (honey-pale: highlights stay warm white, not orange),
    # spec = Specular IOR Level, sheen = velvet of the satin pair, sss = subsurface weight,
    # vj = tile-to-tile value jitter (full range)
    0: dict(base=FIELD_BASE, rough=0.60, coat=FIELD_COAT, coat_r=FIELD_COAT_R, brk="#3A2A20", brk_a=0.50,
            tint=(1.0, 0.98, 0.96), spec=0.40, sheen=0.0, sss=0.0, vj=0.30),
    1: dict(base=VIT_BASE, rough=0.45, coat=1.00, coat_r=0.05, brk="#C98A63", brk_a=0.30,
            tint=(1.0, 0.95, 0.90), spec=0.50, sheen=0.0, sss=0.08, vj=0.26),
    2: dict(base="#5C2E24", rough=0.62, coat=0.25, coat_r=0.36, brk="#A0705A", brk_a=0.20,
            tint=(1.0, 0.98, 0.95), spec=0.40, sheen=0.15, sss=0.05, vj=0.24),
    4: dict(base=DOT_BASE, rough=0.32, coat=1.00, coat_r=0.02, brk="#C98A63", brk_a=0.25,
            tint=(1.0, 0.94, 0.88), spec=0.50, sheen=0.0, sss=0.12, vj=0.10),
    # the ring at 25 %: smoked dark glaze, deep amber body, glassy coat (reads dark + reflections)
    3: dict(base="#6E3424", rough=0.30, coat=0.45, coat_r=0.26, brk="#6A3A22", brk_a=0.30,
            tint=(1.0, 0.86, 0.72), spec=0.50, sheen=0.0, sss=0.20, vj=0.12),
}


def smoothstep_node(s, a, b, x):
    n = s.node("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP", clamp=True)
    nsock(s.N, s.L, n, "Value", x)
    n.inputs["From Min"].default_value = a
    n.inputs["From Max"].default_value = b
    n.inputs["To Min"].default_value = 0.0
    n.inputs["To Max"].default_value = 1.0
    return n.outputs["Result"]


def make_glaze(bevel_r=0.0006):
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

    def pick_v(key):
        acc = None
        for k, f in FINISH.items():
            val = f[key]
            col = hex_lin(val) if isinstance(val, str) else val
            term = s.v("SCALE", col, scale=oh[k])
            acc = term if acc is None else s.v("ADD", acc, term)
        return acc

    def pick_f(key):
        acc = None
        for k, f in FINISH.items():
            term = s.m("MULTIPLY", oh[k], float(f[key]))
            acc = term if acc is None else s.m("ADD", acc, term)
        return acc

    vit = s.m("ADD", oh[1], oh[4])
    r2 = s.m("FRACT", s.m("MULTIPLY", rnd, 91.73))
    r3 = s.m("FRACT", s.m("MULTIPLY", rnd, 317.31))
    r4 = s.m("FRACT", s.m("MULTIPLY", rnd, 53.17))
    base = pick_v("base")
    # tile-to-tile: value jitter and two hue drifts (ochre / red), like a hand-fired batch
    base = s.v("SCALE", base, scale=s.m("ADD", s.m("MULTIPLY", s.m("SUBTRACT", rnd, 0.5), pick_f("vj")), 1.0))
    base = s.mixv(base, s.v("MULTIPLY", base, (1.06, 1.05, 0.84)), s.m("MULTIPLY", r2, 0.85))
    base = s.mixv(base, s.v("MULTIPLY", base, (1.0, 0.84, 0.80)), s.m("MULTIPLY", r4, 0.65))
    # accent tesserae, as in a hand-mixed batch: ~9 % deep oxblood, ~6 % pale ochre (not on the
    # ring, the dot or the field)
    r5 = s.m("FRACT", s.m("MULTIPLY", rnd, 7.771))
    acc_ok = s.m("ADD", s.m("ADD", oh[1], oh[2]), s.m("MULTIPLY", oh[4], 0.0))
    dark_acc = s.m("MULTIPLY", s.m("LESS_THAN", r5, 0.09), acc_ok)
    light_acc = s.m("MULTIPLY", s.m("GREATER_THAN", r5, 0.94), acc_ok)
    base = s.mixv(base, s.v("MULTIPLY", base, (0.60, 0.50, 0.52)), dark_acc)
    base = s.mixv(base, s.v("MULTIPLY", base, (1.22, 1.30, 1.18)), s.m("MULTIPLY", light_acc, 0.85))
    # tenmoku streaks ("hare's fur"), only on the field
    st = s.node("ShaderNodeTexNoise", noise_dimensions="3D")
    st.inputs["Scale"].default_value = 1.0
    st.inputs["Detail"].default_value = 3.0
    s.link(s.v("MULTIPLY_ADD", lco, (1500.0, 260.0, 260.0), s.v("SCALE", (13.1, 7.7, 3.3), scale=rnd)),
           st.inputs["Vector"])
    fur = s.m("POWER", st.outputs["Fac"], 4.0)
    fur = s.m("MULTIPLY", s.m("MULTIPLY", fur, 1.6, clamp=True), oh[0])
    base = s.mixv(base, hex_lin("#3A2214"), s.m("MULTIPLY", fur, 0.55))
    # glaze thickness: thicker on the flat of the cushion (deeper colour), thin on the round
    deep = s.m("MULTIPLY", s.m("POWER", edg, 2.0), 0.12)
    base = s.v("SCALE", base, scale=s.m("SUBTRACT", 1.0, deep))
    mot = s.node("ShaderNodeTexNoise", noise_dimensions="3D")
    mot.inputs["Scale"].default_value = 1.0
    mot.inputs["Detail"].default_value = 2.0
    s.link(s.v("MULTIPLY_ADD", lco, (160.0, 160.0, 160.0), s.v("SCALE", (5.3, 9.1, 2.9), scale=rnd)),
           mot.inputs["Vector"])
    base = s.v("SCALE", base, scale=s.m("MULTIPLY_ADD", mot.outputs["Fac"], 0.18, 0.91))
    # glaze break on the edge round: the glaze thins and shows the pale clay (bone) under it
    e = s.m("SUBTRACT", 1.0, edg)
    brk = smoothstep_node(s, BRK_E0, 0.99, e)
    brk = s.m("MULTIPLY", brk, pick_f("brk_a"))
    base = s.mixv(base, pick_v("brk"), brk)
    rough = s.mixf(pick_f("rough"), 0.62, s.m("MULTIPLY", brk, 0.8))
    coat = s.m("MULTIPLY", pick_f("coat"), s.m("SUBTRACT", 1.0, s.m("MULTIPLY", brk, 0.7)))
    coat_r = s.m("MULTIPLY", pick_f("coat_r"), s.m("MULTIPLY_ADD", r3, 0.6, 0.7))
    # normals: shader bevel rounds the tessellation, orange peel + per-tile waviness, crackle
    bev = s.node("ShaderNodeBevel", samples=8)
    bev.inputs["Radius"].default_value = bevel_r
    nz = s.node("ShaderNodeTexNoise", noise_dimensions="3D")
    nz.inputs["Scale"].default_value = 1.0
    nz.inputs["Detail"].default_value = 2.0
    s.link(s.v("MULTIPLY_ADD", lco, (210.0, 210.0, 210.0), s.v("SCALE", (37.1, 11.3, 5.7), scale=rnd)),
           nz.inputs["Vector"])
    # hand-made tessera: the top is not a plane but a slight warp (~12 mm features, 0.1 mm),
    # different in every piece, so each one bends the card's reflection its own way
    wp = s.node("ShaderNodeTexNoise", noise_dimensions="3D")
    wp.inputs["Scale"].default_value = 1.0
    wp.inputs["Detail"].default_value = 1.0
    s.link(s.v("MULTIPLY_ADD", lco, (75.0, 75.0, 75.0), s.v("SCALE", (31.7, 17.3, 9.1), scale=rnd)),
           wp.inputs["Vector"])
    warp = s.node("ShaderNodeBump")
    warp.inputs["Strength"].default_value = 1.0
    warp.inputs["Distance"].default_value = WARP_DIST
    s.link(wp.outputs["Fac"], warp.inputs["Height"])
    s.link(bev.outputs["Normal"], warp.inputs["Normal"])
    bump = s.node("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.20
    bump.inputs["Distance"].default_value = 0.00005
    s.link(nz.outputs["Fac"], bump.inputs["Height"])
    s.link(warp.outputs["Normal"], bump.inputs["Normal"])
    vor = s.node("ShaderNodeTexVoronoi", feature="DISTANCE_TO_EDGE")
    vor.inputs["Scale"].default_value = 1.0
    s.link(s.v("MULTIPLY_ADD", lco, (190.0, 190.0, 190.0), s.v("SCALE", (3.7, 1.9, 0.7), scale=rnd)),
           vor.inputs["Vector"])
    crk = s.m("SUBTRACT", 1.0, smoothstep_node(s, 0.0, 0.05, vor.outputs["Distance"]))
    crk = s.m("MULTIPLY", crk, vit)
    bump2 = s.node("ShaderNodeBump", invert=True)
    bump2.inputs["Strength"].default_value = 0.10
    bump2.inputs["Distance"].default_value = 0.00003
    s.link(crk, bump2.inputs["Height"])
    s.link(bump.outputs["Normal"], bump2.inputs["Normal"])
    s.link(base, bsdf.inputs["Base Color"])
    s.link(rough, bsdf.inputs["Roughness"])
    s.link(coat, bsdf.inputs["Coat Weight"])
    s.link(coat_r, bsdf.inputs["Coat Roughness"])
    s.link(pick_v("tint"), bsdf.inputs["Coat Tint"])
    bsdf.inputs["Coat IOR"].default_value = 1.52
    s.link(pick_f("spec"), bsdf.inputs["Specular IOR Level"])
    s.link(pick_f("sheen"), bsdf.inputs["Sheen Weight"])
    bsdf.inputs["Sheen Roughness"].default_value = 0.5
    s.link(pick_f("sss"), bsdf.inputs["Subsurface Weight"])
    bsdf.inputs["Subsurface Radius"].default_value = (1.0, 0.45, 0.25)
    bsdf.inputs["Subsurface Scale"].default_value = 0.0015
    s.link(bump2.outputs["Normal"], bsdf.inputs["Coat Normal"])
    s.link(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_glass():
    """Smoked glass tessera (the ring at 25 %): dark amber body, light only at the edges."""
    mat = bpy.data.materials.new("B_vidro_fume")
    s = SB(mat)
    out = s.node("ShaderNodeOutputMaterial")
    bsdf = s.node("ShaderNodeBsdfPrincipled")
    s.link(bsdf.outputs[0], out.inputs["Surface"])
    rnd = s.both("rnd")
    lco = s.attr("lco", out="Vector")
    bsdf.inputs["Base Color"].default_value = (1.0, 0.90, 0.80, 1.0)
    bsdf.inputs["Transmission Weight"].default_value = 1.0
    bsdf.inputs["IOR"].default_value = 1.52
    s.link(s.m("MULTIPLY_ADD", rnd, 0.03, 0.025), bsdf.inputs["Roughness"])
    bev = s.node("ShaderNodeBevel", samples=8)
    bev.inputs["Radius"].default_value = 0.0006
    nz = s.node("ShaderNodeTexNoise", noise_dimensions="3D")
    nz.inputs["Scale"].default_value = 1.0
    nz.inputs["Detail"].default_value = 2.0
    s.link(s.v("MULTIPLY_ADD", lco, (120.0, 120.0, 120.0), s.v("SCALE", (17.0, 5.0, 3.0), scale=rnd)),
           nz.inputs["Vector"])
    bump = s.node("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.25
    bump.inputs["Distance"].default_value = 0.00008
    s.link(nz.outputs["Fac"], bump.inputs["Height"])
    s.link(bev.outputs["Normal"], bump.inputs["Normal"])
    s.link(bump.outputs["Normal"], bsdf.inputs["Normal"])
    vol = s.node("ShaderNodeVolumeAbsorption")
    vol.inputs["Color"].default_value = (0.62, 0.30, 0.10, 1.0)
    vol.inputs["Density"].default_value = GLASS_DENSITY
    s.link(vol.outputs[0], out.inputs["Volume"])
    return mat


GLASS_DENSITY = 220.0


def make_bronze():
    """Brushed, lightly patinated bronze divider strip (terrazzo-style), brushed along the strip."""
    mat = bpy.data.materials.new("B_bronze")
    s = SB(mat)
    out = s.node("ShaderNodeOutputMaterial")
    bsdf = s.node("ShaderNodeBsdfPrincipled")
    s.link(bsdf.outputs[0], out.inputs["Surface"])
    geo = s.node("ShaderNodeNewGeometry")
    tan = s.attr("tan", out="Vector")
    su = s.attr("su")
    pat = s.node("ShaderNodeTexNoise", noise_dimensions="3D")
    pat.inputs["Scale"].default_value = 1.0 / 0.03
    pat.inputs["Detail"].default_value = 4.0
    s.link(geo.outputs["Position"], pat.inputs["Vector"])
    pm = smoothstep_node(s, 0.50, 0.68, pat.outputs["Fac"])
    base = s.mixv(hex_lin("#A8885A"), hex_lin("#5A4430"), s.m("MULTIPLY", pm, 0.75))
    s.link(base, bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 1.0
    bsdf.inputs["Specular Tint"].default_value = hex_lin("#F4E2C0") + (1.0,)
    s.link(s.m("MULTIPLY_ADD", pm, 0.18, 0.24), bsdf.inputs["Roughness"])
    bsdf.inputs["Anisotropic"].default_value = 0.65
    s.link(s.v("NORMALIZE", tan), bsdf.inputs["Tangent"])
    # brushing streaks along the strip (read only in the highlight)
    br = s.node("ShaderNodeTexNoise", noise_dimensions="2D")
    br.inputs["Scale"].default_value = 1.0
    br.inputs["Detail"].default_value = 3.0
    cmb = s.node("ShaderNodeCombineXYZ")
    s.link(s.m("MULTIPLY", su, 30.0), cmb.inputs[0])
    s.link(s.m("MULTIPLY", s.attr("sv"), 900.0), cmb.inputs[1])
    s.link(cmb.outputs[0], br.inputs["Vector"])
    bump = s.node("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.15
    bump.inputs["Distance"].default_value = 0.00002
    s.link(br.outputs["Fac"], bump.inputs["Height"])
    s.link(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_bone():
    """Pale lime mortar (osso) under the smoked-glass ring: what the glass glows against."""
    mat = bpy.data.materials.new("B_argamassa_osso")
    s = SB(mat)
    out = s.node("ShaderNodeOutputMaterial")
    bsdf = s.node("ShaderNodeBsdfPrincipled")
    s.link(bsdf.outputs[0], out.inputs["Surface"])
    geo = s.node("ShaderNodeNewGeometry")
    n1 = s.node("ShaderNodeTexNoise")
    n1.inputs["Scale"].default_value = 1.0 / 0.02
    n1.inputs["Detail"].default_value = 3.0
    s.link(geo.outputs["Position"], n1.inputs["Vector"])
    base = s.v("SCALE", hex_lin(BONE_HEX), scale=s.m("MULTIPLY_ADD", n1.outputs["Fac"], 0.30, 0.85))
    s.link(base, bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.85
    n2 = s.node("ShaderNodeTexNoise")
    n2.inputs["Scale"].default_value = 1.0 / 0.0006
    s.link(geo.outputs["Position"], n2.inputs["Vector"])
    bump = s.node("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.4
    bump.inputs["Distance"].default_value = 0.0002
    s.link(n2.outputs["Fac"], bump.inputs["Height"])
    s.link(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


BONE_HEX = "#B9A78F"


def make_card_mat(name, strength, kel, mode="band", crisp=0.08, tail=0.35):
    """Emissive softbox seen only in reflections. band: crisp rise on one long edge, decaying to
    `tail` on the other, feathered ends. radial: soft disc for the floor pool."""
    mat = bpy.data.materials.new(name)
    s = SB(mat)
    out = s.node("ShaderNodeOutputMaterial")
    em = s.node("ShaderNodeEmission")
    s.link(em.outputs[0], out.inputs["Surface"])
    tc = s.node("ShaderNodeTexCoord")
    sep = s.node("ShaderNodeSeparateXYZ")
    s.link(tc.outputs["Generated"], sep.inputs[0])
    u, v = sep.outputs[0], sep.outputs[1]
    if mode == "band":
        rise = smoothstep_node(s, 0.0, crisp, v)
        fall = s.m("SUBTRACT", 1.0, s.m("MULTIPLY", smoothstep_node(s, crisp, 1.0, v), 1.0 - tail))
        endf = smoothstep_node(s, 1.0, 0.86, v)
        side = s.m("MULTIPLY", smoothstep_node(s, 0.0, 0.16, u), smoothstep_node(s, 1.0, 0.84, u))
        f = s.m("MULTIPLY", s.m("MULTIPLY", rise, fall), s.m("MULTIPLY", endf, side))
    else:
        cu = s.m("MULTIPLY", s.m("SUBTRACT", u, 0.5), 2.0)
        cv = s.m("MULTIPLY", s.m("SUBTRACT", v, 0.5), 2.0)
        rr = s.m("SQRT", s.m("ADD", s.m("MULTIPLY", cu, cu), s.m("MULTIPLY", cv, cv)))
        f = s.m("SUBTRACT", 1.0, smoothstep_node(s, 0.15, 1.0, rr))
        f = s.m("MULTIPLY", f, f)
    em.inputs["Color"].default_value = kelvin_rgb(kel) + (1.0,)
    s.link(s.m("MULTIPLY", f, strength), em.inputs["Strength"])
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
    base = s.v("SCALE", hex_lin("#7A4C3A"), scale=s.m("MULTIPLY_ADD", nz.outputs["Fac"], 0.35, 0.80))
    base = s.mixv(base, hex_lin("#3A1408"), dark)
    base = s.mixv(base, hex_lin("#E8B898"), s.m("MULTIPLY", light, 0.8))
    s.link(base, bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.86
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


def make_grout(hexcol="#15110C", name="B_rejunte"):
    mat = bpy.data.materials.new(name)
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
    base = s.v("SCALE", hex_lin(hexcol), scale=s.m("MULTIPLY_ADD", n1.outputs["Fac"], 0.5, 0.75))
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
    bsdf.inputs["Base Color"].default_value = hex_lin("#3A2E24") + (1.0,)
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


def strip_solid(poly_svg, w_units, z0, z1, nround=8):
    """Closed divider strip centred on a closed outline (SVG units) -> world solid with a
    half-round top (nround segments), mitred corners. Returns verts, faces, tangent per vertex,
    length param (m) per vertex, cross param per vertex, loop length (m)."""
    P = np.array([svg2w(x, y) for x, y in poly_svg], dtype=float)
    if signed_area(P) < 0:
        P = P[::-1].copy()
    n = len(P)
    hw = 0.5 * w_units * U
    prev = np.roll(P, 1, axis=0)
    nxt = np.roll(P, -1, axis=0)
    t1 = P - prev
    t1 /= np.maximum(np.linalg.norm(t1, axis=1, keepdims=True), 1e-12)
    t2 = nxt - P
    t2 /= np.maximum(np.linalg.norm(t2, axis=1, keepdims=True), 1e-12)
    n1 = np.stack([t1[:, 1], -t1[:, 0]], 1)
    n2 = np.stack([t2[:, 1], -t2[:, 0]], 1)
    nm = n1 + n2
    nm /= np.maximum(np.linalg.norm(nm, axis=1, keepdims=True), 1e-12)
    sc = 1.0 / np.maximum(0.35, (nm * n1).sum(1))
    off = nm * sc[:, None]
    tg = t1 + t2
    tg /= np.maximum(np.linalg.norm(tg, axis=1, keepdims=True), 1e-12)
    seg = np.linalg.norm(np.roll(P, -1, axis=0) - P, axis=1)
    cum = np.concatenate([[0.0], np.cumsum(seg)[:-1]])
    r = hw
    prof = [(1.0, z0), (1.0, z1 - r)]
    for a in np.linspace(0.0, math.pi, nround + 1)[1:-1]:
        prof.append((math.cos(a), z1 - r + r * math.sin(a)))
    prof += [(-1.0, z1 - r), (-1.0, z0)]
    m = len(prof)
    verts, tan, su, sv = [], [], [], []
    for i in range(n):
        for (k, z) in prof:
            verts.append((P[i, 0] + off[i, 0] * k * hw, P[i, 1] + off[i, 1] * k * hw, z))
            tan.append((tg[i, 0], tg[i, 1], 0.0))
            su.append(cum[i])
            sv.append(k * hw)
    faces = []
    for i in range(n):
        i2 = (i + 1) % n
        for j in range(m):
            j2 = (j + 1) % m        # j = m-1 -> 0 closes the bottom
            faces.append((i * m + j, i2 * m + j, i2 * m + j2, i * m + j2))
    return verts, faces, tan, su, sv, float(seg.sum())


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
    focus.location = (0.0, 0.0, T_MARK + 0.003)
    cam_d.dof.use_dof = True
    cam_d.dof.focus_object = focus
    cam_d.dof.aperture_fstop = args.fstop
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
    mat_g, mat_c, mat_r = make_glaze(args.bevel), make_clay(), make_grout()
    mat_rm = make_grout("#2C2119", "B_rejunte_marca")   # bed of the mark: warm dark sand
    mat_glass, mat_bronze, mat_bone = make_glass(), make_bronze(), make_bone()
    bases = []
    base_info = {}
    # hand-cut tesserae: NVAR variants of each base, corners pulled inward (0-1 mm) and slid
    # sideways a little, so no two neighbours are the same machine-made square
    base_list = []
    for b_, (hx, hy) in enumerate(((TS, TS), (0.95, TS))):
        for v_ in range(NVAR):
            base_list.append((b_ * NVAR + v_, hx, hy, v_))
    for k, hx, hy, v_ in base_list:
        c = dict(kind="box", c=(0.0, 0.0), hx=hx, hy=hy, ang=0.0)
        if v_ == 0:
            S = tile_sdf_fn(c)
        else:
            quad = []
            for ci, (sx_, sy_) in enumerate(((-1, -1), (1, -1), (1, 1), (-1, 1))):
                din = HANDCUT * h01(k, ci, 1)
                dt = HANDCUT * 0.6 * (2 * h01(k, ci, 2) - 1)
                # inward along the diagonal + a slide along one edge
                qx = sx_ * (hx - RC - din * 0.7071) + (dt if ci % 2 == 0 else 0.0)
                qy = sy_ * (hy - RC - din * 0.7071) + (dt if ci % 2 == 1 else 0.0)
                quad.append((qx, qy))
            quad = np.array(quad)
            S = (lambda quad=quad: (lambda P: poly_sdf(P, quad) - RC))()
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
    print("base meshes", len(bases))

    ng = instancer_group(bases)

    def rid_of(c, extra=0):
        return (c["elem"] * 1000003 + int(round(c["c"][0] * 1000)) * 7919 + int(round(c["c"][1] * 1000)) * 104729
                + extra)

    # whole tiles -> instances
    recs = {"field": [], "mark": []}
    sockets = []   # cells left open by the tiles that are turning right now
    for c in whole:
        shape0 = 0 if abs(c["hx"] - c["hy"]) < 1e-6 else 1
        ang = c["ang"]
        if shape0 == 1 and c["hy"] > c["hx"]:
            ang += math.pi / 2
        hx, hy = (0.95, TS) if shape0 == 1 else (TS, TS)
        shape = shape0 * NVAR + int(h01(rid_of(c), 41) * NVAR) % NVAR
        # footprint in world-local (rotated) for the radial extent
        info = dict(ang=ang, axis_ang=ang, hx=hx, hy=hy, bxy=base_info[shape]["bxy"][::7])
        mo = tile_motion(c["elem"], c["c"], info, rid_of(c), T)
        q = mo["q"]
        recs["field" if c["elem"] == 0 else "mark"].append(
            dict(o=tuple(mo["o"]), q=(q.w, q.x, q.y, q.z), s=mo["s"], shape=shape, elem=c["elem"], rnd=mo["rnd"]))
        if c["elem"] != 0 and 0.0 < mo["p"] < 1.0:
            sockets.append((c["c"], mo["phi"], base_info[shape]["bxy"], mo["top"]))

    # cut / custom tiles -> real meshes
    groups = {nm_: dict(v=[], f=[], m=[], edg=[], lco=[], elem=[], rnd=[], fin=[], n=0)
              for nm_ in ("field", "mark", "ring")}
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
            g = groups["field" if e == 0 else ("ring" if e == 5 else "mark")]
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
    for name in ("field", "mark", "ring"):
        g = groups[name]
        if not g["v"]:
            continue
        me = mesh_from("B_cut_" + name, np.concatenate(g["v"]), g["f"], g["m"], {
            "edg": ("FLOAT", np.concatenate(g["edg"])),
            "lco": ("FLOAT_VECTOR", np.concatenate(g["lco"])),
            "elem": ("FLOAT", np.concatenate(g["elem"])),
            "fin": ("FLOAT", np.concatenate(g["fin"])),
            "rnd": ("FLOAT", np.concatenate(g["rnd"]))})
        if name == "ring" and args.ring_mat == "glass":   # smoked glass all round (no clay back)
            me.materials.append(mat_glass)
            me.materials.append(mat_glass)
        else:
            me.materials.append(mat_g)
            me.materials.append(mat_c)
        ob = bpy.data.objects.new("B_cut_" + name, me)
        (fld if name == "field" else ll).objects.link(ob)
        objs["cut_" + name] = ob
    if sockets:
        sv, sf = [], []
        for (pc_, phi, bxy, top) in sockets:
            wx, wy = svg2w(*pc_)
            cph, sph = math.cos(phi), math.sin(phi)
            base_i = len(sv)
            for px, py in bxy:
                sv.append((wx + px * cph - py * sph, wy + px * sph + py * cph, top - BED_DROP + 0.00012))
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
        add_solid(*extrude_poly(pw, -0.004, T_MARK - BED_DROP))
    n_corner_faces = len(ff)
    # ring bed (annulus), hidden under the corners where they cross: pale lime mortar (osso),
    # what the smoked glass glows against
    nseg = 288
    ri, ro = RING_R - RING_HW, RING_R + RING_HW
    base = len(vv)
    for z in (-0.004, T_RING - BED_DROP):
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
    n_ring_faces = len(ff)
    # dot bed: dome minus the bed drop
    nr, na = 14, 160
    base = len(vv)
    vv.append((0, 0, dot_dome(0, T)[0] - BED_DROP))
    for i in range(1, nr + 1):
        rr_ = DOT_R * i / nr
        for s_ in range(na):
            a = 2 * math.pi * s_ / na
            vv.append((rr_ * U * math.cos(a), rr_ * U * math.sin(a), dot_dome(rr_, T)[0] - BED_DROP))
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
    fm = [0] * n_corner_faces + [1] * (n_ring_faces - n_corner_faces) + [0] * (len(ff) - n_ring_faces)
    me = mesh_from("B_rejunte_marca", vv, ff, fm, smooth=False)
    me.materials.append(mat_bone if args.mark_grout == "bone" else mat_rm)
    me.materials.append(mat_bone if args.ring_bed == "bone" else mat_rm)
    ob = bpy.data.objects.new("B_rejunte_marca", me)
    ll.objects.link(ob)
    bev = ob.modifiers.new("canto", "BEVEL")
    bev.width = 0.0007
    bev.segments = 2
    bev.limit_method = "ANGLE"
    bev.angle_limit = math.radians(40)
    bev.use_clamp_overlap = True

    # bronze divider strips on the exact outline of the four stations and of the dot (the support
    # metal of the regua 05 §3.4: hue ~32 deg against the terracotta's ~15 deg)
    sv_, sf_, stan, ssu, ssv = [], [], [], [], []
    strip_len = 0.0
    loops = [POLY_L[k] for k in CORNERS]
    loops.append([(24.0 + DOT_R * math.cos(2 * math.pi * i / 320), 24.0 + DOT_R * math.sin(2 * math.pi * i / 320))
                  for i in range(320)])
    for lp in loops:
        V_, F_, tan_, su_, svv_, L_ = strip_solid(lp, STRIP_W, T_FIELD - 0.0014, T_MARK + args.strip_rise)
        b0 = len(sv_)
        sv_.extend(V_)
        sf_.extend([tuple(i + b0 for i in f) for f in F_])
        stan.extend(tan_)
        ssu.extend(su_)
        ssv.extend(svv_)
        strip_len += L_
    if args.strips:
        me = mesh_from("B_filete_bronze", sv_, sf_, None, {"tan": ("FLOAT_VECTOR", np.array(stan)),
                                                          "su": ("FLOAT", np.array(ssu)),
                                                          "sv": ("FLOAT", np.array(ssv))})
        me.materials.append(mat_bronze)
        ob = bpy.data.objects.new("B_filete_bronze", me)
        ll.objects.link(ob)
        objs["strips"] = ob
    # receivers of the edge threads (rim / kicker / side): mark tesserae, dot and bronze, NOT the
    # smoked-glass ring (its edges flashing white read as a zipper)
    thr = bpy.data.collections.new("B_fios_luz")
    for k_ in THREAD_RECEIVERS:
        if k_ in objs:
            thr.objects.link(objs[k_])
    print("bronze strip: length %.2f m, top area %.4f m2 = %.1f %% of the mark box"
          % (strip_len, strip_len * STRIP_W * U, 100.0 * strip_len * STRIP_W * U / (0.68 * 0.68)))

    # ------------------------------------------------------------------ light: galeria escura quente
    def place(o_, loc, target):
        o_.location = loc
        o_.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()

    def area_light(name, sx, sy, energy, kel, loc, target, spread=None, recv=None, glossy_only=False):
        L = bpy.data.lights.new(name, "AREA")
        L.shape = "RECTANGLE"
        L.size, L.size_y = sx, sy
        L.energy = max(energy, 0.0)
        L.color = kelvin_rgb(kel)
        if spread is not None:
            L.spread = spread
        o_ = bpy.data.objects.new(name, L)
        coll.objects.link(o_)
        place(o_, loc, target)
        o_.visible_camera = False
        if glossy_only:
            o_.visible_diffuse = False
            o_.visible_transmission = False
            o_.visible_volume_scatter = False
        if recv is not None:
            o_.light_linking.receiver_collection = recv
        if energy <= 0:
            o_.hide_render = True
        return o_

    def polar(az, el, d):
        az, el = math.radians(az), math.radians(el)
        return (d * math.cos(el) * math.cos(az), d * math.cos(el) * math.sin(az), d * math.sin(el))

    # 1 key "claraboia": big, spread 70, aimed BEYOND the mark (feathering) so the mark sits in the
    #   fall-off: back-right lit, front-left ~1 stop down. Lights mark and field (the pool).
    key = area_light("B_key", args.key_sx, args.key_sy, args.key_w, args.key_k,
                     polar(args.key_az, args.key_el, args.key_d), (args.key_tx, args.key_ty, 0.0),
                     math.radians(args.key_spread), recv=(ll if args.key_link == "mark" else None))
    if not args.key_glossy:
        key.visible_glossy = False
    # the same claraboia for the floor, diffuse only (its mirror image on the satin field would
    # be a hot blob beside the mark); the floor's sheen comes from the pool card instead
    if args.key_link == "mark" and args.field_w > 0 and args.fl_type == "area":
        kf = area_light("B_key_campo", args.key_sx, args.key_sy, args.field_w, args.fl_k,
                        polar(args.fl_az, args.fl_el, args.fl_d), (args.fl_tx, args.fl_ty, 0.0),
                        math.radians(args.fl_spread), recv=fld)
        kf.visible_glossy = False
    elif args.key_link == "mark" and args.field_w > 0:
        # gallery spot (regua 05 §3.7 M3): a defined pool on the floor around the mark, falling
        # to the frame's black well before the calm corners; diffuse only (no hot dot in the glaze)
        sd = bpy.data.lights.new("B_poca_spot", "SPOT")
        sd.energy = args.field_w
        sd.color = kelvin_rgb(args.fl_k)
        sd.shadow_soft_size = 0.22
        sd.spot_size = math.radians(args.fl_cone)
        sd.spot_blend = args.fl_blend
        kf = bpy.data.objects.new("B_poca_spot", sd)
        coll.objects.link(kf)
        place(kf, polar(args.fl_az, args.fl_el, args.fl_d), (args.fl_tx, args.fl_ty, 0.0))
        kf.visible_glossy = False
        kf.light_linking.receiver_collection = fld
    # 3 low rim from behind: the back round of every tessera (and the bronze) gets a thread
    area_light("B_recorte", args.rim_sx, args.rim_sy, args.rim_w, args.rim_k, polar(args.rim_az, args.rim_el, args.rim_d),
               (0.0, 0.02, 0.0), recv=thr)
    # 4 front kicker, glossy only: the front round of every tessera -> the "Apple thread"
    area_light("B_kicker", 1.6, 0.06, args.kick_w, args.thread_k, polar(-82.0, args.kick_el, 2.0), (0.0, 0.0, 0.0),
               recv=thr, glossy_only=True)
    # 5 right edge thread, glossy only. Nothing from the left: the edges facing the copy stay dark.
    area_light("B_fio_direito", 0.08, 1.2, args.side_w, args.thread_k, polar(16.0, 6.0, 2.3), (0.0, 0.0, 0.0),
               recv=thr, glossy_only=True)
    # soft front-right fill for the faces of the standing tesserae (keeps them out of black)
    area_light("B_preenchimento", 1.6, 1.6, args.fill_w, 3400, polar(-35.0, 38.0, 2.6), (0.0, 0.0, 0.0),
               recv=ll)
    # crisp low "sun" from the right (concept: micro-shadows of the relief), mark only
    if args.sun > 0:
        sd = bpy.data.lights.new("B_sol", "SPOT")
        sd.energy = args.sun
        sd.color = kelvin_rgb(3600)
        sd.shadow_soft_size = 0.01
        sd.spot_size = math.radians(22.0)
        sd.spot_blend = 0.6
        so = bpy.data.objects.new("B_sol", sd)
        coll.objects.link(so)
        place(so, polar(6.0, 12.0, 3.0), (0.0, 0.0, 0.0))
        so.light_linking.receiver_collection = ll

    # 2 the reflection card (the "drawing"): emissive plane at the mirror angle of the tops,
    #   gradient across, crisp on one long edge; camera/diffuse/shadow off -> seen only in glossy.
    C = cam.location.copy()

    def card(name, P, R, axis_deg, length, width, mat, recv, zt=T_MARK, flip=False):
        Pv = Vector((P[0], P[1], zt))

        def refl(G):
            dg = (G - C).normalized()
            return Vector((dg.x, dg.y, -dg.z))

        r = refl(Pv)
        Q = Pv + r * R
        nrm = -r

        def hit(G):
            rg = refl(G)
            t = (Q - G).dot(nrm) / rg.dot(nrm)
            return G + rg * t

        ax = Vector((math.cos(math.radians(axis_deg)), math.sin(math.radians(axis_deg)), 0.0))
        perp = Vector((-ax.y, ax.x, 0.0))
        if flip:
            perp = -perp
        e1 = hit(Pv + ax * 0.05) - hit(Pv - ax * 0.05)
        L1 = e1.length / 0.1 * length
        e1.normalize()
        d2 = hit(Pv + perp * 0.05) - hit(Pv - perp * 0.05)
        L2 = d2.length / 0.1 * width
        e2 = nrm.cross(e1).normalized()
        if e2.dot(d2) < 0:
            e2 = -e2
        e3 = e1.cross(e2)
        me = mesh_from(name, [(-L1 / 2, -L2 / 2, 0), (L1 / 2, -L2 / 2, 0), (L1 / 2, L2 / 2, 0), (-L1 / 2, L2 / 2, 0)],
                       [(0, 1, 2, 3)], smooth=False)
        me.materials.append(mat)
        o_ = bpy.data.objects.new(name, me)
        coll.objects.link(o_)
        M = Matrix((e1, e2, e3)).transposed().to_4x4()
        M.translation = Q
        o_.matrix_world = M
        o_.visible_camera = False
        o_.visible_diffuse = False
        o_.visible_shadow = False
        o_.visible_transmission = False
        o_.visible_volume_scatter = False
        if recv is not None:
            o_.light_linking.receiver_collection = recv
        print("card", name, "size %.2f x %.2f m at" % (L1, L2), tuple(round(v, 3) for v in Q))
        return o_

    # the card draws on the vitreous/satin tesserae, the dot and the bronze; the ring (25 %) is
    # kept out so it stays a dark smoked band instead of a row of white tiles
    crec = bpy.data.collections.new("B_cartao_luz")
    for k_ in ("pts_mark", "cut_mark", "strips") + (("cut_ring",) if args.card_ring else ()):
        if k_ in objs:
            crec.objects.link(objs[k_])
    if args.card_w > 0:
        card("B_cartao", (args.card_cx, args.card_cy), args.card_R, args.card_ang, args.card_len, args.card_wid,
             make_card_mat("B_cartao_em", args.card_w, args.card_k, "band", args.card_crisp, args.card_tail),
             crec, flip=args.card_flip)
    # the floor reads by reflection: a large soft disc whose blurred image on the satin tenmoku
    # makes the pool the mark sits in (field only; dies well before the calm corners)
    if args.pool_w > 0:
        card("B_cartao_poca", (args.pool_x, args.pool_y), args.pool_R, 0.0, args.pool_size, args.pool_size,
             make_card_mat("B_cartao_poca_em", args.pool_w, args.fl_k, "radial"), fld, zt=T_FIELD)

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
    cy.transmission_bounces = 8
    cy.volume_bounces = 0
    cy.transparent_max_bounces = 4
    cy.caustics_reflective = False
    cy.caustics_refractive = False
    cy.sample_clamp_indirect = 4.0
    vs = scene.view_settings
    try:
        vs.view_transform = args.view
    except TypeError as err:
        print("view", err)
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


def hexc(c):
    return "#%02X%02X%02X" % tuple(int(round(v)) for v in c)


def poly_mask(h, w, pts):
    """Pixel-centre point-in-polygon (crossing number), pts in pixel coords."""
    P = np.asarray(pts, dtype=float)
    x0, y0 = np.floor(P.min(0)).astype(int)
    x1, y1 = np.ceil(P.max(0)).astype(int)
    x0, y0 = max(x0, 0), max(y0, 0)
    x1, y1 = min(x1, w - 1), min(y1, h - 1)
    m = np.zeros((h, w), dtype=bool)
    if x1 <= x0 or y1 <= y0:
        return m
    yy, xx = np.mgrid[y0:y1 + 1, x0:x1 + 1]
    px, py = xx + 0.5, yy + 0.5
    ins = np.zeros(px.shape, dtype=bool)
    A = P
    B = np.roll(P, -1, axis=0)
    for (ax_, ay_), (bx_, by_) in zip(A, B):
        cond = (ay_ > py) != (by_ > py)
        xi = ax_ + (py - ay_) * (bx_ - ax_) / ((by_ - ay_) if by_ != ay_ else 1e-12)
        ins ^= cond & (px < xi)
    m[y0:y1 + 1, x0:x1 + 1] = ins
    return m


def measure(scene, cam, img8):
    """Regua 05 metrics on the graded frame (same definitions as the regua's table 1.1)."""
    from bpy_extras.object_utils import world_to_camera_view
    h, w, _ = img8.shape
    f = img8.astype(float)
    lin = s2l(f / 255.0)
    L = lin @ np.array([0.2126, 0.7152, 0.0722])
    mx, mn = f.max(-1), f.min(-1)
    S = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1), 0)
    R_, G_, B_ = f[..., 0], f[..., 1], f[..., 2]
    hue = (np.degrees(np.arctan2(np.sqrt(3) * (G_ - B_), 2 * R_ - G_ - B_)) % 360)
    yy, xx = np.mgrid[0:h, 0:w]
    xn, yn = (xx + 0.5) / w, (yy + 0.5) / h

    def proj(x, y, z=T_MARK):
        wx, wy = svg2w(x, y)
        p = world_to_camera_view(scene, cam, Vector((wx, wy, z)))
        return (p.x * w, (1 - p.y) * h)

    rep = {}
    mark = (R_ > 90) & (S > 0.45) & (R_ > G_) & (G_ >= B_ - 5)
    rep["mark_px_pct"] = round(100.0 * float(mark.mean()), 2)
    rep["mark_sat_mean"] = round(float(S[mark].mean()), 3) if mark.any() else None
    if mark.any():
        rep["mark_median"] = hexc(np.median(f[mark], axis=0))
        lm = L[mark]
        p98, p02, p998 = np.percentile(lm, [98, 2, 99.8])
        rep["mark_p998"] = hexc(np.median(f[mark & (L >= p998)], axis=0))
        rep["mark_ratio_p98_p02"] = round(float(p98 / max(p02, 1e-6)), 2)
    hi = L > 0.6
    rep["pct_L_gt_0.6"] = round(100.0 * float(hi.mean()), 3)
    ell = ((xn - 0.58) / 0.27) ** 2 + ((yn - 0.53) / 0.27) ** 2 <= 1.0
    rep["hi_inside_centre_ellipse_pct"] = round(100.0 * float((hi & ell).sum()) / max(1, int(hi.sum())), 1)
    if hi.any():
        hm = np.median(f[hi], axis=0)
        rep["highlight_median"] = hexc(hm)
        rep["highlight_sat"] = round(float((hm.max() - hm.min()) / max(hm.max(), 1)), 3)
    rep["pct_above_FFE6D6"] = round(100.0 * float(np.mean((R_ >= 255) & (G_ >= 0xE6) & (B_ >= 0xD6))), 4)
    calm = {"calm_top_left": (xn < 0.40) & (yn < 0.34), "calm_bottom_left": (xn < 0.52) & (yn > 0.77),
            "calm_top_right": (xn > 0.86) & (yn < 0.16)}
    for name, m in calm.items():
        luma8 = f[m] @ np.array([0.2126, 0.7152, 0.0722])
        rep[name] = dict(mean=hexc(f[m].mean(0)), p99=round(float(np.percentile(luma8, 99)), 1),
                         max=round(float(luma8.max()), 1), hi_pct=round(100.0 * float(hi[m].mean()), 4))
    # per element (polygon of each station projected at the tile top, cut with the colour mask)
    cols = {"tl": "#C33C18", "tr": "#933116", "br": "#C33C18", "bl": "#933116"}
    vit_L = None
    for k in CORNERS:
        pm = poly_mask(h, w, [proj(x, y) for x, y in POLY_L[k]])
        sel = pm & mark & (hue <= 26.0)
        if sel.sum() < 50:
            continue
        lk = L[sel]
        p05, p33, p66, p95 = np.percentile(lk, [5, 33, 66, 95])
        lit = sel & (L >= p66) & (L <= p95)
        med_lit = np.median(f[lit], axis=0)
        med_all = np.median(f[sel], axis=0)
        d = dict(median=hexc(med_all), lit_third=hexc(med_lit),
                 dE_lit_vs=round(de2000(srgb8_to_lab(med_lit)[0], srgb8_to_lab(hex8(cols[k]))[0]), 2),
                 dE_med_vs=round(de2000(srgb8_to_lab(med_all)[0], srgb8_to_lab(hex8(cols[k]))[0]), 2),
                 sat=round(float(S[sel].mean()), 3), p95_p05=round(float(p95 / max(p05, 1e-6)), 2),
                 hi_pct=round(100.0 * float(hi[pm].mean()), 2))
        # side / dark value of the station: p05 of all its pixels (joints included)
        d["L_p05_all"] = round(float(np.percentile(L[pm], 5)), 4)
        rep["st_" + k] = d
        if k == "tl":
            vit_L = float(np.median(L[sel]))
    # dot body vs vitreous
    cx, cy = proj(24.0, 24.0)
    rx_ = abs(proj(24.0 + 4.5, 24.0)[0] - cx)
    dm = ((xx + 0.5 - cx) ** 2 + (yy + 0.5 - cy) ** 2 <= rx_ ** 2)
    if dm.any():
        rep["dot_median"] = hexc(np.median(f[dm], axis=0))
        if vit_L:
            rep["dot_vs_vitreous_EV"] = round(math.log2(max(float(np.median(L[dm])), 1e-6) / vit_L), 2)
        rep["dot_hi_pct"] = round(100.0 * float(hi[dm].mean()), 2)
    # ring in the gaps (12 o'clock gap)
    gp = poly_mask(h, w, [proj(22.5, 11.0), proj(25.5, 11.0), proj(25.5, 13.0), proj(22.5, 13.0)])
    if gp.any():
        rep["ring_gap_median"] = hexc(np.median(f[gp], axis=0))
    # support colour (bronze/bone hues 26-48 deg) inside the mark box
    box = poly_mask(h, w, [proj(7, 7), proj(41, 7), proj(41, 41), proj(7, 41)])
    sup = box & (hue > 26) & (hue < 48) & (S > 0.22) & (S < 0.80) & (L > 0.012)
    rep["support_hue_pct_of_mark_box"] = round(100.0 * float(sup.sum()) / max(1, int(box.sum())), 2)
    # floor: pool vs edge
    ring_out = ((xn - 0.58) ** 2 + (yn - 0.53) ** 2 > 0.30 ** 2) & ((xn - 0.58) ** 2 + (yn - 0.53) ** 2 < 0.36 ** 2)
    rep["floor_pool_ring_mean"] = hexc(f[ring_out].mean(0))
    rep["blue_pixels_pct"] = round(100.0 * float(np.mean((hue > 160) & (hue < 260) & (S > 0.06) & (mx > 40))), 4)
    edge = np.concatenate([f[0], f[-1], f[:, 0], f[:, -1]])
    rep["frame_edge_mean"] = hexc(edge.mean(0))
    return rep


def hex8(h):
    return [int(h[i:i + 2], 16) for i in (1, 3, 5)]


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(ROOT, "prancha", "B-mutirao-v2.png"))
    ap.add_argument("--login", default=None)
    ap.add_argument("--no-login", dest="no_login", action="store_true")
    ap.add_argument("--blend", default=os.path.join(ROOT, "prancha", "B-v2.blend"))
    ap.add_argument("--res", type=int, default=1440)
    ap.add_argument("--samples", type=int, default=256)
    ap.add_argument("--frame", type=int, default=238)
    ap.add_argument("--time", type=float, default=None)
    ap.add_argument("--exposure", type=float, default=0.15)
    ap.add_argument("--look", default="AgX - Medium High Contrast")
    ap.add_argument("--view", default="AgX")
    ap.add_argument("--fstop", type=float, default=4.0)
    ap.add_argument("--bevel", type=float, default=0.0006)
    # key "claraboia"
    ap.add_argument("--key-w", dest="key_w", type=float, default=6.2)
    ap.add_argument("--key-k", dest="key_k", type=float, default=3700.0)
    ap.add_argument("--card-k", dest="card_k", type=float, default=4300.0)
    ap.add_argument("--rim-k", dest="rim_k", type=float, default=5200.0)
    ap.add_argument("--thread-k", dest="thread_k", type=float, default=4800.0)
    ap.add_argument("--key-sx", dest="key_sx", type=float, default=1.2)
    ap.add_argument("--key-sy", dest="key_sy", type=float, default=0.8)
    ap.add_argument("--key-d", dest="key_d", type=float, default=1.25)
    ap.add_argument("--key-az", dest="key_az", type=float, default=30.0)
    ap.add_argument("--key-el", dest="key_el", type=float, default=40.0)
    ap.add_argument("--key-tx", dest="key_tx", type=float, default=0.40)
    ap.add_argument("--key-ty", dest="key_ty", type=float, default=0.20)
    ap.add_argument("--key-spread", dest="key_spread", type=float, default=55.0)
    ap.add_argument("--key-glossy", dest="key_glossy", type=int, default=1)
    ap.add_argument("--key-link", dest="key_link", default="mark")
    ap.add_argument("--field-w", dest="field_w", type=float, default=650.0)
    ap.add_argument("--fl-k", dest="fl_k", type=float, default=4000.0)
    ap.add_argument("--fl-az", dest="fl_az", type=float, default=30.0)
    ap.add_argument("--fl-el", dest="fl_el", type=float, default=58.0)
    ap.add_argument("--fl-d", dest="fl_d", type=float, default=1.8)
    ap.add_argument("--fl-tx", dest="fl_tx", type=float, default=0.05)
    ap.add_argument("--fl-ty", dest="fl_ty", type=float, default=0.03)
    ap.add_argument("--fl-spread", dest="fl_spread", type=float, default=45.0)
    ap.add_argument("--fl-type", dest="fl_type", default="spot")
    ap.add_argument("--fl-cone", dest="fl_cone", type=float, default=46.0)
    ap.add_argument("--fl-blend", dest="fl_blend", type=float, default=1.0)
    ap.add_argument("--threads", default="strips")
    ap.add_argument("--ring-mat", dest="ring_mat", default="glaze")
    ap.add_argument("--tilt", type=float, default=1.6)
    ap.add_argument("--tilt-field", dest="tilt_field", type=float, default=2.5)
    ap.add_argument("--glass-density", dest="glass_density", type=float, default=140.0)
    # threads
    ap.add_argument("--rim-w", dest="rim_w", type=float, default=120.0)
    ap.add_argument("--rim-sx", dest="rim_sx", type=float, default=2.4)
    ap.add_argument("--rim-sy", dest="rim_sy", type=float, default=0.10)
    ap.add_argument("--rim-az", dest="rim_az", type=float, default=80.0)
    ap.add_argument("--rim-el", dest="rim_el", type=float, default=15.0)
    ap.add_argument("--rim-d", dest="rim_d", type=float, default=2.3)
    ap.add_argument("--kick-w", dest="kick_w", type=float, default=60.0)
    ap.add_argument("--kick-el", dest="kick_el", type=float, default=26.0)
    ap.add_argument("--side-w", dest="side_w", type=float, default=40.0)
    ap.add_argument("--fill-w", dest="fill_w", type=float, default=0.0)
    ap.add_argument("--sun", type=float, default=0.0)
    # reflection card
    ap.add_argument("--card-w", dest="card_w", type=float, default=32.0)
    ap.add_argument("--warp", type=float, default=0.00012)
    ap.add_argument("--mark-rise", dest="mark_rise", type=float, default=0.010)
    ap.add_argument("--card-cx", dest="card_cx", type=float, default=0.125)
    ap.add_argument("--card-cy", dest="card_cy", type=float, default=0.125)
    ap.add_argument("--card-R", dest="card_R", type=float, default=1.1)
    ap.add_argument("--card-ang", dest="card_ang", type=float, default=-45.0)
    ap.add_argument("--card-len", dest="card_len", type=float, default=0.95)
    ap.add_argument("--card-wid", dest="card_wid", type=float, default=0.30)
    ap.add_argument("--card-crisp", dest="card_crisp", type=float, default=0.06)
    ap.add_argument("--card-tail", dest="card_tail", type=float, default=0.12)
    ap.add_argument("--card-flip", dest="card_flip", type=int, default=0)
    ap.add_argument("--card-ring", dest="card_ring", type=int, default=0)
    # floor pool
    ap.add_argument("--pool-w", dest="pool_w", type=float, default=2.5)
    ap.add_argument("--pool-x", dest="pool_x", type=float, default=0.10)
    ap.add_argument("--pool-y", dest="pool_y", type=float, default=0.08)
    ap.add_argument("--pool-R", dest="pool_R", type=float, default=1.5)
    ap.add_argument("--pool-size", dest="pool_size", type=float, default=1.1)
    # supports
    ap.add_argument("--strips", type=int, default=1)
    ap.add_argument("--strip-rise", dest="strip_rise", type=float, default=0.0005)
    ap.add_argument("--ring-bed", dest="ring_bed", default="dark")
    ap.add_argument("--mark-grout", dest="mark_grout", default="dark")
    ap.add_argument("--vit-base", dest="vit_base", default="#B4422A")
    ap.add_argument("--dot-base", dest="dot_base", default="#8E2818")
    ap.add_argument("--field-coat", dest="field_coat", type=float, default=0.6)
    ap.add_argument("--field-coat-r", dest="field_coat_r", type=float, default=0.09)
    ap.add_argument("--no-render", action="store_true")
    ap.add_argument("--selftest", action="store_true")
    args = ap.parse_args(argv)
    global GLASS_DENSITY, TILT_MARK, TILT_FIELD, THREAD_RECEIVERS, WARP_DIST, T_MARK
    global FIELD_COAT, FIELD_COAT_R
    FINISH[1]["base"], FINISH[4]["base"] = args.vit_base, args.dot_base
    FIELD_COAT, FIELD_COAT_R = args.field_coat, args.field_coat_r
    FINISH[0]["coat"], FINISH[0]["coat_r"] = FIELD_COAT, FIELD_COAT_R
    # lookdev: the stations become bronze trays standing proud of the field (default 10 mm
    # instead of the concept's 3 mm): a wall that catches the threads and a shadow that gives weight
    T_MARK = T_FIELD + args.mark_rise
    WARP_DIST = args.warp
    GLASS_DENSITY = args.glass_density
    THREAD_RECEIVERS = tuple(args.threads.split(","))
    TILT_MARK, TILT_FIELD = args.tilt, args.tilt_field
    self_test()
    if args.selftest or not HAVE_BPY:
        return
    scene, cam = build_scene(args)
    if args.blend:
        os.makedirs(os.path.dirname(os.path.abspath(args.blend)), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(args.blend), compress=True)
    if args.no_render:
        return
    out = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    import tempfile
    raw = os.path.join(tempfile.gettempdir(), "prancha_B_v2_raw_%d.png" % os.getpid())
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
    if not args.no_login:
        login = args.login or (out[:-4] + "-login.png")
        login_composite(g8, login)
        print("WROTE", login)
    try:
        os.remove(raw)
    except OSError:
        pass
    print("WROTE", out)


if __name__ == "__main__":
    main()
