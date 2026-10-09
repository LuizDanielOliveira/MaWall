"""Prancha C - Ponto de vista (anamorfose da marca na nevoa).

Constroi a cena do zero, renderiza um quadro e (opcional) compoe o mockup do login.

  blender --background --factory-startup --python prancha_C.py -- \
      --out prancha/C-ponto-de-vista.png --res 1440 --samples 256 --frame 1 \
      [--login prancha/C-ponto-de-vista-login.png] [--blend prancha/C.blend] [--overlay debug.png]

Quadro 1 = alinhamento (0 s, o poster). Quadro 271 = a planta (9 s, desvio maximo).

Geometria: cada peca da marca e a projecao exata, a partir do olho da camera no quadro 1,
do path do BrandMark.tsx (scripts/markgeo.py) para a sua distancia. Os blocos sao extrudados
AO LONGO DOS RAIOS do olho (tronco de piramide), entao as faces laterais somem no
alinhamento e a silhueta e o path exato; fora dele os blocos revelam volume.

Nevoa: passe Mist do Cycles (linear, 20 m -> 73,3 m) misturado NO COMPOSITOR em espaco de
display (depois do AgX), com a cor exata do painel #181610: a mesma conta que o navegador faz
ao compor o SVG com opacidade sobre o fundo. 34 m -> 26 %, 36 m -> 30 %, 60 m -> 75 %.
"""
import argparse
import json
import math
import os
import sys
import time

import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True  # nao deixar __pycache__ na pasta de scripts
import markgeo  # noqa: E402

LOCK = r"C:\Users\Luiz\Documents\GitHub\MaWall\art\login-motion-mark\.gpu.lock"

# ----------------------------------------------------------------------------- constantes
FPS = 30
S9 = 0.75 / 11.0  # m por unidade SVG no plano da esfera (9 m): esfera de 75 cm = 11 unidades
LENS = 50.0
SENSOR = 36.0
SHIFT_X = -0.08  # esfera em x 0,58 do quadro
SHIFT_Y = 0.03   # esfera em y 0,53 do quadro (a partir do topo)
DIST = {"dot": 9.0, "corner_tl": 12.0, "corner_br": 19.0, "corner_tr": 34.0, "corner_bl": 36.0, "ring": 60.0}
DEPTH_K = 0.11   # espessura do bloco ao longo do raio = 11 % da distancia
MIST_START = 20.0
MIST_DEPTH = 40.0 / 0.75  # 75 % aos 60 m -> 53,33 m
PANEL = (0x18, 0x16, 0x10)
GLOW = (0x3A, 0x24, 0x16)
STATION = {"corner_tl": "salao", "corner_tr": "cozinha", "corner_br": "entrega", "corner_bl": "caixa"}

EARTH = ["#6E2A14", "#7E2E14", "#8F3A1C", "#A4482A", "#B65A36"]


def srgb_to_lin(c):
    c = c / 255.0 if c > 1.0 else c
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hexlin(h, a=1.0):
    h = h.lstrip("#")
    return (srgb_to_lin(int(h[0:2], 16)), srgb_to_lin(int(h[2:4], 16)), srgb_to_lin(int(h[4:6], 16)), a)


# ----------------------------------------------------------------------------- trava GPU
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
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(ROOT, "prancha", "C-ponto-de-vista.png"))
    ap.add_argument("--res", type=int, default=1440)
    ap.add_argument("--samples", type=int, default=256)
    ap.add_argument("--frame", type=int, default=1)
    ap.add_argument("--login", default="")
    ap.add_argument("--blend", default="")
    ap.add_argument("--overlay", default="")
    ap.add_argument("--exposure", type=float, default=None)
    ap.add_argument("--no-render", action="store_true")
    ap.add_argument("--probe", action="store_true")
    return ap.parse_args(argv)


# ----------------------------------------------------------------------------- camera
def camera_state(frame):
    """Percurso fechado de 18 s (540 quadros). Quadro 1 = alinhamento; 271 = planta."""
    t = (frame - 1) / FPS
    tau = min(1.0, max(0.0, (t - 2.0) / 14.0))
    out = 0.5 * (1.0 - math.cos(2.0 * math.pi * tau))
    hump = 0.45 * math.sin(2.0 * math.pi * tau) ** 2 if tau > 0.5 else 0.0
    eye = Vector((1.6 * out, 0.6 * out, -0.5 * out + hump))
    focus = 14.0 + 21.0 * out
    fstop = 8.0 - 4.8 * out
    return eye, focus, fstop, out


def cam_rotation(eye):
    target = Vector((0.0, DIST["dot"], 0.0))
    return (target - eye).to_track_quat("-Z", "Y").to_matrix()


# ----------------------------------------------------------------------------- geometria
def proj(u, v, d):
    """Ponto (u, v) do SVG levado a distancia d pela projecao do olho (origem) olhando +Y."""
    k = d / 9.0
    return Vector(((u - 24.0) * S9 * k, d, (24.0 - v) * S9 * k))


def link(obj, coll=None):
    (coll or bpy.context.scene.collection).objects.link(obj)
    return obj


def sharp_corners(pts, min_turn_deg=30.0):
    out = []
    n = len(pts)
    for i in range(n):
        ax, ay = pts[i - 1]
        bx, by = pts[i]
        cx, cy = pts[(i + 1) % n]
        a1 = math.atan2(by - ay, bx - ax)
        a2 = math.atan2(cy - by, cx - bx)
        turn = abs((a2 - a1 + math.pi) % (2 * math.pi) - math.pi)
        if math.degrees(turn) > min_turn_deg:
            out.append((bx, by))
    return out


def seg_distance(px, py, pts):
    """Distancia (vetorizada) de N pontos ao contorno fechado pts (M segmentos)."""
    a = np.asarray(pts, dtype=np.float64)
    b = np.roll(a, -1, axis=0)
    best = np.full(px.shape, np.inf)
    for (ax, ay), (bx, by) in zip(a, b):
        vx, vy = bx - ax, by - ay
        L = vx * vx + vy * vy
        t = np.clip(((px - ax) * vx + (py - ay) * vy) / (L if L > 0 else 1.0), 0.0, 1.0)
        d = np.hypot(px - (ax + t * vx), py - (ay + t * vy))
        np.minimum(best, d, out=best)
    return best


def build_block(name, d_path, mat, res):
    D = DIST[name]
    T = DEPTH_K * D
    pts, _ = markgeo.outline(d_path)
    bm = bmesh.new()
    vf = [bm.verts.new(proj(u, v, D)) for u, v in pts]
    vb = [bm.verts.new(proj(u, v, D + T)) for u, v in pts]
    bm.faces.new(vf)
    bm.faces.new(list(reversed(vb)))
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((vf[i], vf[j], vb[j], vb[i]))
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    me = bpy.data.meshes.new(name + "_base")
    bm.to_mesh(me)
    bm.free()
    ob = link(bpy.data.objects.new(name, me))
    # malha uniforme para deslocamento real: remesh em voxel ~0,8 px na entrega
    px_m = D * (SENSOR / LENS) / res
    rm = ob.modifiers.new("remesh", "REMESH")
    rm.mode = "VOXEL"
    rm.voxel_size = max(0.0035, 0.8 * px_m)
    rm.adaptivity = 0.0
    rm.use_smooth_shade = True
    dg = bpy.context.evaluated_depsgraph_get()
    me2 = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    me2.name = name
    ob.modifiers.clear()
    ob.data = me2
    bpy.data.meshes.remove(me)
    # atributos por vertice: distancia as arestas vivas (m) e distancia ao topo (m)
    nv = len(me2.vertices)
    co = np.empty(nv * 3, dtype=np.float64)
    me2.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    x, y, z = co[:, 0], co[:, 1], co[:, 2]
    u = 24.0 + (x * 9.0 / y) / S9
    v = 24.0 - (z * 9.0 / y) / S9
    m_per_unit = S9 * y / 9.0
    d2 = seg_distance(u, v, pts) * m_per_unit
    dzf = np.abs(y - D)
    dzb = np.abs(D + T - y)
    e = np.minimum(np.hypot(d2, dzf), np.hypot(d2, dzb))
    for cx, cy in sharp_corners(pts):
        e = np.minimum(e, np.hypot(u - cx, v - cy) * m_per_unit)
    top = z.max() - z
    bot = z - z.min()
    for nm, arr in (("edge", e), ("top", top), ("bot", bot)):
        at = me2.attributes.new(nm, "FLOAT", "POINT")
        at.data.foreach_set("value", arr.astype(np.float32))
    me2.materials.append(mat)
    ob["svg_path_id"] = name
    ob["svg_opacity"] = markgeo.PATHS[name][1]
    ob["station"] = STATION[name]
    ob["distance_m"] = D
    ob["role"] = "MARK"
    return ob, nv


def build_sphere(mat):
    D = DIST["dot"]
    ang = math.atan(5.5 * S9 / 9.0)  # raio angular do ponto do SVG
    r = D * math.sin(ang)            # silhueta da esfera = circulo exato
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=192, v_segments=96, radius=r)
    for f in bm.faces:
        f.smooth = True
    me = bpy.data.meshes.new("dot")
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    ob = link(bpy.data.objects.new("dot", me))
    ob.location = (0.0, D, 0.0)
    ob["role"] = "TABLE"
    ob["svg_opacity"] = 1.0
    ob["distance_m"] = D
    return ob


def build_ring(mat):
    D = DIST["ring"]
    k = D / 9.0
    R = 11.5 * S9 * k
    a = 0.75 * S9 * k        # meia largura radial -> coroa 10,75..12,25 no alinhamento
    b = 0.62 * a             # meia espessura em profundidade (aro achatado)
    nM, nm = 720, 40
    bm = bmesh.new()
    rows = []
    for i in range(nM):
        th = 2 * math.pi * i / nM
        ring = []
        for j in range(nm):
            ph = 2 * math.pi * j / nm
            # perfil em "pilula" achatada: superelipse leve para a face frontal pegar luz larga
            c, s = math.cos(ph), math.sin(ph)
            cr = math.copysign(abs(c) ** 0.8, c)
            sr = math.copysign(abs(s) ** 0.8, s)
            rad = R + a * cr
            ring.append(bm.verts.new((rad * math.cos(th), D + b * sr, rad * math.sin(th))))
        rows.append(ring)
    for i in range(nM):
        i2 = (i + 1) % nM
        for j in range(nm):
            j2 = (j + 1) % nm
            f = bm.faces.new((rows[i][j], rows[i2][j], rows[i2][j2], rows[i][j2]))
            f.smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    me = bpy.data.meshes.new("ring")
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    ob = link(bpy.data.objects.new("ring", me))
    ob["role"] = "RING"
    ob["svg_opacity"] = 0.25
    ob["distance_m"] = D
    return ob


# ----------------------------------------------------------------------------- nos
class NB:
    def __init__(self, tree):
        self.t = tree
        self.nodes = tree.nodes
        self.links = tree.links

    def node(self, kind, **props):
        n = self.nodes.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def put(self, sock, v):
        if isinstance(v, bpy.types.NodeSocket):
            self.links.new(v, sock)
        elif v is not None:
            sock.default_value = v

    def math(self, op, a, b=None, c=None, clamp=False):
        n = self.node("ShaderNodeMath", operation=op, use_clamp=clamp)
        self.put(n.inputs[0], a)
        if b is not None:
            self.put(n.inputs[1], b)
        if c is not None:
            self.put(n.inputs[2], c)
        return n.outputs[0]

    def add(self, *xs):
        acc = xs[0]
        for x in xs[1:]:
            acc = self.math("ADD", acc, x)
        return acc

    def mul(self, a, b):
        return self.math("MULTIPLY", a, b)

    def madd(self, a, b, c):
        return self.math("MULTIPLY_ADD", a, b, c)

    def sstep(self, x, e0, e1):
        n = self.node("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP", clamp=True)
        self.put(n.inputs[0], x)
        self.put(n.inputs[1], e0)
        self.put(n.inputs[2], e1)
        n.inputs[3].default_value = 0.0
        n.inputs[4].default_value = 1.0
        return n.outputs[0]

    def remap(self, x, a0, a1, b0, b1):
        n = self.node("ShaderNodeMapRange", interpolation_type="LINEAR", clamp=True)
        self.put(n.inputs[0], x)
        n.inputs[1].default_value = a0
        n.inputs[2].default_value = a1
        n.inputs[3].default_value = b0
        n.inputs[4].default_value = b1
        return n.outputs[0]

    def mixc(self, fac, a, b, blend="MIX"):
        n = self.node("ShaderNodeMix", data_type="RGBA", blend_type=blend, clamp_factor=True)
        self.put(n.inputs[0], fac)
        self.put(n.inputs[6], a)
        self.put(n.inputs[7], b)
        return n.outputs[2]

    def mixf(self, fac, a, b):
        n = self.node("ShaderNodeMix", data_type="FLOAT", clamp_factor=True)
        self.put(n.inputs[0], fac)
        self.put(n.inputs[2], a)
        self.put(n.inputs[3], b)
        return n.outputs[0]

    def cmul(self, col, f):
        """cor * escalar (ou cor * cor)."""
        n = self.node("ShaderNodeMix", data_type="RGBA", blend_type="MULTIPLY", clamp_factor=True)
        n.inputs[0].default_value = 1.0
        self.put(n.inputs[6], col)
        if isinstance(f, (int, float)):
            n.inputs[7].default_value = (f, f, f, 1.0)
        elif isinstance(f, tuple):
            n.inputs[7].default_value = f
        elif f.type == "VALUE":
            cc = self.node("ShaderNodeCombineColor")
            for i in range(3):
                self.links.new(f, cc.inputs[i])
            self.links.new(cc.outputs[0], n.inputs[7])
        else:
            self.links.new(f, n.inputs[7])
        return n.outputs[2]

    def vmul(self, vec, s):
        n = self.node("ShaderNodeVectorMath", operation="MULTIPLY")
        self.put(n.inputs[0], vec)
        n.inputs[1].default_value = s
        return n.outputs[0]

    def vadd(self, vec, s):
        n = self.node("ShaderNodeVectorMath", operation="ADD")
        self.put(n.inputs[0], vec)
        n.inputs[1].default_value = s
        return n.outputs[0]

    def sep(self, vec):
        n = self.node("ShaderNodeSeparateXYZ")
        self.put(n.inputs[0], vec)
        return n.outputs

    def sepc(self, col):
        n = self.node("ShaderNodeSeparateColor")
        self.put(n.inputs[0], col)
        return n.outputs

    def noise(self, vec, scale, detail=2.0, rough=0.5, distortion=0.0, dims="3D", w=None):
        n = self.node("ShaderNodeTexNoise", noise_dimensions=dims)
        if dims != "1D":
            self.put(n.inputs["Vector"], vec)
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        n.inputs["Roughness"].default_value = rough
        n.inputs["Distortion"].default_value = distortion
        if w is not None:
            self.put(n.inputs["W"], w)
        return n.outputs["Factor"]

    def voronoi(self, vec, scale, randomness=1.0, feature="F1"):
        n = self.node("ShaderNodeTexVoronoi", voronoi_dimensions="3D", feature=feature)
        self.put(n.inputs["Vector"], vec)
        n.inputs["Scale"].default_value = scale
        n.inputs["Randomness"].default_value = randomness
        return n

    def white1(self, w):
        n = self.node("ShaderNodeTexWhiteNoise", noise_dimensions="1D")
        self.put(n.inputs["W"], w)
        return n.outputs["Value"]

    def ramp(self, fac, stops, interp="LINEAR"):
        n = self.node("ShaderNodeValToRGB")
        self.put(n.inputs[0], fac)
        cr = n.color_ramp
        cr.interpolation = interp
        while len(cr.elements) < len(stops):
            cr.elements.new(0.5)
        for el, (pos, col) in zip(cr.elements, stops):
            el.position = pos
            el.color = col
        return n.outputs["Color"]


def new_material(name):
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
    return m, NB(nt), bsdf, out


# ----------------------------------------------------------------------------- materiais
def mat_taipa():
    m, b, bsdf, out = new_material("taipa_de_pilao")
    m.displacement_method = "BOTH"
    tc = b.node("ShaderNodeTexCoord")
    p = tc.outputs["Object"]  # objetos sem transformacao: objeto = mundo (metros)
    px, py, pz = b.sep(p)
    geo = b.node("ShaderNodeNewGeometry")
    nz = b.math("ABSOLUTE", b.sep(geo.outputs["Normal"])[2])
    vert = b.math("SUBTRACT", 1.0, b.sstep(nz, 0.40, 0.70))
    # paleta da direcao, dessaturada 18 % para que a luz quente + AgX devolvam terra, nao laranja
    earth = []
    for h in EARTH:
        r, g, bb, _ = hexlin(h)
        y = 0.2126 * r + 0.7152 * g + 0.0722 * bb
        earth.append((r + (y - r) * 0.18, g + (y - g) * 0.18, bb + (y - bb) * 0.18, 1.0))

    # --- ravinas verticais de chuva (calculadas antes: expoem cascalho)
    topa = b.node("ShaderNodeAttribute", attribute_type="GEOMETRY", attribute_name="top").outputs["Factor"]
    nr = b.noise(b.vmul(p, (9.0, 9.0, 0.9)), 1.0, 3.0, 0.5)
    gd = b.math("ABSOLUTE", b.math("SUBTRACT", nr, 0.5))
    groove = b.math("SUBTRACT", 1.0, b.sstep(gd, 0.0, 0.15))
    sel = b.sstep(b.noise(b.vmul(p, (2.0, 2.0, 0.3)), 1.0, 2.0), 0.52, 0.66)
    topf = b.math("SUBTRACT", 1.0, b.sstep(topa, 0.0, 0.75))
    rav = b.mul(b.mul(groove, sel), b.mul(vert, b.add(0.2, b.mul(topf, 0.8))))

    # --- estratos (6-12 cm): ondulados, espessura variavel, cada camada com o seu tom
    warp = b.add(b.mul(b.math("SUBTRACT", b.noise(p, 1.3, 3.0), 0.5), 0.05),
                 b.mul(b.math("SUBTRACT", b.noise(p, 6.5, 3.0), 0.5), 0.012))
    zz = b.add(pz, warp)
    f = b.add(b.math("DIVIDE", zz, 0.092),
              b.mul(b.math("SUBTRACT", b.noise(p, 1.0, 1.0, 0.5, dims="1D", w=b.mul(zz, 1.7)), 0.5), 2.0))
    idx = b.math("FLOOR", f)
    # taipal: a forma sobe a cada ~55 cm e deixa uma junta mais marcada, com degrau de plano
    fz = b.math("DIVIDE", zz, 0.55)
    course = b.math("FLOOR", fz)
    cfr = b.math("SUBTRACT", fz, course)
    joint = b.math("SUBTRACT", 1.0, b.sstep(cfr, 0.0, 0.018))
    joint = b.mul(joint, b.sstep(b.noise(p, 6.0, 2.0), 0.35, 0.55))
    course_off = b.mul(b.math("SUBTRACT", b.white1(b.add(course, 3.7)), 0.5), 0.010)
    fr = b.math("SUBTRACT", f, idx)
    tone = b.white1(idx)
    tone_prev = b.white1(b.math("SUBTRACT", idx, 1.0))
    tone2 = b.white1(b.add(idx, 17.3))  # densidade de cascalho da camada
    tone3 = b.white1(b.add(idx, 41.9))  # granulometria da camada (fina x grossa)
    stops = [(0.0, earth[0]), (0.10, earth[1]), (0.34, earth[2]), (0.64, earth[3]), (0.88, earth[4])]
    strata = b.ramp(tone, stops, "CONSTANT")
    strata_prev = b.ramp(tone_prev, stops, "CONSTANT")
    bleed = b.mul(b.math("SUBTRACT", 1.0, b.sstep(fr, 0.0, 0.22)), 0.55)
    strata = b.mixc(bleed, strata, strata_prev)
    strata = b.mixc(0.34, strata, earth[2])
    lat = b.noise(b.vmul(p, (1.0, 1.0, 0.35)), 2.2, 3.0, 0.55, dims="4D", w=b.mul(idx, 1.73))
    col = b.cmul(strata, b.remap(lat, 0.28, 0.72, 0.86, 1.12))
    # ocre/umbra: a terra nao e uma cor so
    och = b.sstep(b.noise(b.vadd(p, (2.2, 5.1, 0.7)), 1.6, 3.0), 0.50, 0.70)
    col = b.mixc(b.mul(och, 0.30), col, b.cmul(col, (1.06, 1.12, 1.10, 1.0)))
    lens = b.sstep(b.noise(b.vmul(p, (1.4, 1.4, 0.5)), 1.0, 3.0, 0.5, dims="4D", w=b.add(b.mul(idx, 2.31), 5.0)), 0.56, 0.70)
    col = b.mixc(b.mul(lens, 0.55), col, b.cmul(strata_prev, 0.92))
    col = b.cmul(col, b.remap(fr, 0.0, 1.0, 0.95, 1.03))
    seam = b.math("SUBTRACT", 1.0, b.sstep(fr, 0.0, 0.05))
    seam = b.mul(seam, b.sstep(b.noise(p, 12.0, 3.0, 0.6), 0.38, 0.58))
    col = b.cmul(col, b.math("SUBTRACT", 1.0, b.mul(seam, 0.24)))
    col = b.cmul(col, b.math("SUBTRACT", 1.0, b.mul(joint, 0.30)))
    col = b.cmul(col, b.remap(b.noise(p, 1.1, 3.0, 0.55), 0.3, 0.7, 0.90, 1.07))
    umb = b.sstep(b.noise(b.vadd(p, (7.1, 3.3, 1.9)), 0.8, 2.0), 0.56, 0.72)
    col = b.mixc(b.mul(umb, 0.40), col, b.cmul(col, (0.82, 0.76, 0.72, 1.0)))

    # --- grao: areia grossa e poros (3-6 mm), quase todo lido pela luz rasante
    coarse = b.remap(tone3, 0.0, 1.0, 0.45, 1.25)
    vg = b.voronoi(p, 240.0)
    grain = b.math("SUBTRACT", 1.0, b.sstep(vg.outputs["Distance"], 0.0, 0.55))
    gcol = b.sepc(vg.outputs["Color"])
    col = b.cmul(col, b.remap(gcol[0], 0.0, 1.0, 0.90, 1.09))
    vp = b.voronoi(b.vadd(p, (0.37, 0.11, 0.73)), 380.0)
    pore = b.mul(b.math("LESS_THAN", b.sepc(vp.outputs["Color"])[1], 0.16), b.math("SUBTRACT", 1.0, b.sstep(vp.outputs["Distance"], 0.0, 0.32)))
    col = b.cmul(col, b.math("SUBTRACT", 1.0, b.mul(pore, 0.22)))
    rough_n = b.noise(p, 110.0, 4.0, 0.6)

    bota = b.node("ShaderNodeAttribute", attribute_type="GEOMETRY", attribute_name="bot").outputs["Factor"]
    botn = b.noise(b.vmul(p, (5.0, 5.0, 2.0)), 1.0, 3.0, 0.55)
    botf = b.math("SUBTRACT", 1.0, b.sstep(bota, 0.03, b.add(0.10, b.mul(botn, 0.12))))
    botf = b.mul(botf, vert)

    # --- cascalho embutido (0,5-3 cm), contorno irregular, quase todo rente; cada camada com a sua densidade
    dens = b.add(b.mul(botf, 0.9), b.add(b.mul(b.remap(tone2, 0.0, 1.0, 0.30, 1.50), b.remap(fr, 0.0, 1.0, 1.45, 0.55)), b.mul(rav, 0.8)))
    nd = b.node("ShaderNodeTexNoise")
    nd.inputs["Scale"].default_value = 45.0
    nd.inputs["Detail"].default_value = 2.0
    b.put(nd.inputs["Vector"], p)
    q = b.node("ShaderNodeVectorMath", operation="MULTIPLY_ADD")
    b.links.new(nd.outputs["Color"], q.inputs[0])
    q.inputs[1].default_value = (0.018, 0.018, 0.018)
    b.put(q.inputs[2], b.vadd(p, (-0.009, -0.009, -0.009)))
    pq = q.outputs[0]

    def gravel(vec, scale, frac, rmin, rmax, lift, protrude_frac):
        vo = b.voronoi(vec, scale)
        cr, cg, cb = b.sepc(vo.outputs["Color"])
        present = b.math("LESS_THAN", cr, b.mul(dens, frac))
        rad = b.remap(cg, 0.0, 1.0, rmin, rmax)
        t = b.math("DIVIDE", vo.outputs["Distance"], rad)
        t = b.mul(t, b.remap(b.noise(vec, scale * 2.3, 2.0, 0.5), 0.3, 0.7, 0.72, 1.32))  # contorno de seixo
        inside = b.math("SUBTRACT", 1.0, b.sstep(t, 0.80, 1.0))
        dome = b.math("SQRT", b.math("MAXIMUM", b.math("SUBTRACT", 1.0, b.mul(t, t)), 0.0))
        dome = b.math("POWER", dome, 0.6)  # seixo achatado
        prot = b.add(lift, b.mul(b.math("LESS_THAN", cb, protrude_frac), 0.55))
        h = b.mul(b.mul(b.mul(present, dome), b.math("DIVIDE", rad, scale)), prot)
        stone = b.mul(present, inside)
        return h, stone, cb, cg

    hb, sb, cbb, cgb = gravel(pq, 26.0, 0.30, 0.20, 0.40, 0.34, 0.26)
    hs, ss, cbs, cgs = gravel(pq, 80.0, 0.40, 0.20, 0.42, 0.18, 0.08)
    stones = [hexlin("#3E332C"), hexlin("#6E6052"), hexlin("#86664A"), hexlin("#9A8A76"), hexlin("#6E3826"), hexlin("#544438")]
    sc_b = b.ramp(cbb, [(0.0, stones[0]), (0.20, stones[1]), (0.42, stones[2]), (0.62, stones[3]), (0.74, stones[4]), (0.88, stones[5])], "CONSTANT")
    sc_s = b.ramp(cgs, [(0.0, stones[1]), (0.3, stones[5]), (0.55, stones[0]), (0.8, stones[2])], "CONSTANT")
    sc_b = b.cmul(sc_b, b.remap(b.noise(pq, 220.0, 2.0), 0.3, 0.7, 0.82, 1.14))
    dust = b.remap(b.noise(p, 40.0, 2.0), 0.3, 0.7, 0.22, 0.55)
    sc_b = b.mixc(dust, sc_b, col)
    sc_s = b.mixc(b.add(dust, 0.28), sc_s, col)
    col = b.mixc(sb, col, sc_b)
    col = b.mixc(ss, col, sc_s)
    smask = b.math("MAXIMUM", sb, ss)

    # --- arestas esfareladas (atributo "edge" = distancia as arestas vivas, em metros)
    edge = b.node("ShaderNodeAttribute", attribute_type="GEOMETRY", attribute_name="edge").outputs["Factor"]
    em = b.math("SUBTRACT", 1.0, b.sstep(edge, 0.0, 0.075))
    em2 = b.mul(em, em)
    chips = b.sstep(b.noise(p, 9.0, 5.0, 0.62), 0.40, 0.66)
    crumbs = b.noise(p, 55.0, 2.0, 0.5)
    erode = b.mul(em2, b.add(0.004, b.mul(chips, 0.034), b.mul(crumbs, 0.006)))
    erode = b.mul(erode, b.math("SUBTRACT", 1.0, b.mul(smask, 0.75)))
    col = b.cmul(col, b.add(1.0, b.mul(b.mul(em, chips), 0.08)))

    # --- escorrimento: faixas mais escuras descendo do topo, mais fortes nas ravinas
    stain = b.sstep(b.noise(b.vmul(p, (8.0, 8.0, 0.55)), 1.0, 2.0), 0.52, 0.74)
    stain = b.mul(b.mul(stain, vert), b.add(0.3, b.mul(b.math("SUBTRACT", 1.0, b.sstep(topa, 0.0, 1.2)), 0.7)))
    col = b.cmul(col, b.math("SUBTRACT", 1.0, b.add(b.mul(stain, 0.14), b.mul(rav, 0.12))))
    col = b.cmul(col, b.math("SUBTRACT", 1.0, b.mul(botf, 0.12)))
    eff = b.mul(b.mul(seam, b.sstep(b.noise(b.vadd(p, (1.3, 8.8, 2.2)), 3.0, 3.0), 0.60, 0.74)),
                b.math("SUBTRACT", 1.0, b.sstep(bota, 0.0, 0.6)))
    col = b.mixc(b.mul(eff, 0.40), col, hexlin("#BFAE9C"))

    # --- altura total (metros) -> deslocamento real + bump fino
    relief = b.add(b.mul(b.math("SUBTRACT", tone, 0.5), 0.003), b.mul(seam, -0.0022))
    und = b.add(b.mul(b.math("SUBTRACT", b.noise(p, 0.8, 2.0), 0.5), 0.022), b.mul(b.math("SUBTRACT", b.noise(p, 3.0, 2.0), 0.5), 0.006))
    gr = b.mul(b.add(b.mul(grain, 0.0011), b.mul(b.math("SUBTRACT", rough_n, 0.5), 0.0024)), coarse)
    h = b.add(relief, hb, hs, und, gr, b.mul(pore, -0.0010), b.mul(smask, b.mul(em, 0.005)), course_off, b.mul(joint, -0.004))
    h = b.math("SUBTRACT", h, erode)
    h = b.math("SUBTRACT", h, b.mul(rav, 0.009))
    h = b.math("SUBTRACT", h, b.mul(b.mul(botf, b.math("SUBTRACT", 1.0, smask)), b.add(0.002, b.mul(botn, 0.006))))
    disp = b.node("ShaderNodeDisplacement", space="OBJECT")
    b.put(disp.inputs["Height"], h)
    disp.inputs["Midlevel"].default_value = 0.0
    disp.inputs["Scale"].default_value = 1.0
    b.links.new(disp.outputs[0], out.inputs["Displacement"])

    b.put(bsdf.inputs["Base Color"], col)
    b.put(bsdf.inputs["Roughness"], b.mixf(smask, 0.90, 0.64))
    bsdf.inputs["Diffuse Roughness"].default_value = 0.8
    bsdf.inputs["Specular IOR Level"].default_value = 0.30
    bsdf.inputs["Sheen Weight"].default_value = 0.16
    bsdf.inputs["Sheen Roughness"].default_value = 0.55
    bsdf.inputs["Sheen Tint"].default_value = hexlin("#E0B494")
    return m


def mat_sphere():
    m, b, bsdf, out = new_material("terracota_polida")
    p = b.node("ShaderNodeTexCoord").outputs["Object"]
    col = b.mixc(b.noise(p, 2.4, 3.0, 0.55), hexlin("#84301B"), hexlin("#A03A20"))
    col = b.cmul(col, b.remap(b.noise(b.vadd(p, (4.0, 4.0, 4.0)), 7.0, 4.0, 0.6), 0.3, 0.7, 0.86, 1.12))
    fc = b.sstep(b.noise(b.vadd(p, (3.0, 1.0, 2.0)), 1.3, 4.0, 0.55), 0.54, 0.76)
    col = b.mixc(b.mul(fc, 0.45), col, hexlin("#5A1E10"))
    # manchas de pedra: nuvens escuras e claras em escala media (5-15 cm na esfera de 75 cm)
    mm = b.noise(b.vadd(p, (9.0, 2.0, 4.0)), 4.2, 6.0, 0.62, distortion=1.4)
    dark = b.sstep(mm, 0.53, 0.68)
    light = b.math("SUBTRACT", 1.0, b.sstep(mm, 0.30, 0.42))
    col = b.mixc(b.mul(dark, 0.70), col, hexlin("#5A1E12"))
    col = b.mixc(b.mul(light, 0.22), col, hexlin("#B05230"))
    vk = b.voronoi(p, 120.0)
    kr = b.sepc(vk.outputs["Color"])[0]
    speck = b.mul(b.math("LESS_THAN", kr, 0.38), b.math("LESS_THAN", vk.outputs["Distance"], 0.19))
    col = b.mixc(b.mul(speck, 0.85), col, hexlin("#2E1208"))
    vk2 = b.voronoi(p, 64.0)
    k2 = b.sepc(vk2.outputs["Color"])[0]
    grain = b.mul(b.math("LESS_THAN", k2, 0.05), b.math("LESS_THAN", vk2.outputs["Distance"], 0.13))
    col = b.mixc(b.mul(grain, 0.7), col, hexlin("#D8A888"))
    # polimento desigual: as manchas escuras sao mais foscas, o realce quebra em ilhas
    rough = b.add(0.19, b.mul(b.math("SUBTRACT", b.noise(p, 6.0, 3.0), 0.5), 0.10), b.mul(speck, 0.2), b.mul(dark, 0.10))
    bump = b.node("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.06
    bump.inputs["Distance"].default_value = 0.001
    strokes = b.noise(b.vmul(p, (2.0, 2.0, 16.0)), 1.0, 3.0, 0.55, distortion=0.6)
    b.put(bump.inputs["Height"], b.add(b.mul(strokes, 0.7), b.mul(b.noise(p, 14.0, 3.0, 0.55), 0.3)))
    b.put(bsdf.inputs["Base Color"], col)
    b.put(bsdf.inputs["Roughness"], rough)
    b.links.new(bump.outputs[0], bsdf.inputs["Normal"])
    bsdf.inputs["Specular IOR Level"].default_value = 0.5
    return m


def mat_copper():
    m = bpy.data.materials.new("cobre_recozido")
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    b = NB(nt)
    out = b.node("ShaderNodeOutputMaterial")
    met = b.node("ShaderNodeBsdfMetallic", fresnel_type="F82")
    nt.links.new(met.outputs[0], out.inputs["Surface"])
    p = b.node("ShaderNodeTexCoord").outputs["Object"]
    col = b.mixc(b.noise(p, 0.35, 3.0, 0.55), hexlin("#8A4A2E"), hexlin("#C27A50"))
    heat = b.sstep(b.noise(b.vadd(p, (5.0, 0.0, 9.0)), 0.6, 2.0), 0.52, 0.70)
    col = b.mixc(b.mul(heat, 0.45), col, hexlin("#7A3A2A"))
    b.put(met.inputs["Base Color"], col)
    met.inputs["Edge Tint"].default_value = hexlin("#EDBE98")
    b.put(met.inputs["Roughness"], b.add(0.28, b.mul(b.math("SUBTRACT", b.noise(p, 2.0, 3.0), 0.5), 0.10)))
    met.inputs["Anisotropy"].default_value = 0.8
    tg = b.node("ShaderNodeTangent", direction_type="RADIAL", axis="Y")
    nt.links.new(tg.outputs[0], met.inputs["Tangent"])
    return m


# ----------------------------------------------------------------------------- mundo, luz
def ocio_processor():
    import PyOpenColorIO as OCIO
    cfg_path = os.path.join(bpy.utils.resource_path("LOCAL"), "datafiles", "colormanagement", "config.ocio")
    cfg = OCIO.Config.CreateFromFile(cfg_path)
    return cfg.getProcessor("Linear Rec.709", "AgX Base sRGB").getDefaultCPUProcessor()


def agx_inverse(target_srgb):
    """Valor linear cujo AgX (base) exibe target_srgb (0..255)."""
    proc = ocio_processor()
    tgt = np.array([srgb_to_lin(c) for c in target_srgb])
    x = tgt.copy() * 0.5 + 1e-4
    for _ in range(60):
        y = np.array(proc.applyRGB([float(v) for v in x]))
        yl = np.array([srgb_to_lin(max(0.0, c)) for c in y])
        x = x * (tgt / np.maximum(yl, 1e-7)) ** 0.8
    return tuple(float(v) for v in x)


def build_world(fog_lin):
    w = bpy.data.worlds.new("nevoa")
    bpy.context.scene.world = w
    w.mist_settings.start = MIST_START
    w.mist_settings.depth = MIST_DEPTH
    w.mist_settings.falloff = "LINEAR"
    if w.node_tree is None:
        w.use_nodes = True
    nt = w.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    b = NB(nt)
    out = b.node("ShaderNodeOutputWorld")
    d = b.node("ShaderNodeTexCoord").outputs["Generated"]
    dx, dy, dz = b.sep(d)
    el = b.math("ARCSINE", b.math("MINIMUM", b.math("MAXIMUM", dz, -1.0), 1.0))
    az = b.math("ARCTAN2", dx, dy)
    # horizonte quente baixo, mais forte a direita; resto quase preto e quente
    gel = b.math("EXPONENT", b.mul(b.math("POWER", b.math("DIVIDE", b.math("SUBTRACT", el, -0.10), 0.15), 2.0), -0.5))
    gaz = b.sstep(az, -0.45, 0.45)
    glow = b.mul(gel, b.add(0.15, b.mul(gaz, 0.85)))
    base = hexlin("#0F0C09")
    gl = hexlin("#5A3420")
    env = b.node("ShaderNodeMix", data_type="RGBA", blend_type="ADD", clamp_factor=False)
    b.put(env.inputs[0], b.mul(glow, 18.0))
    env.inputs[6].default_value = (base[0] * 0.5, base[1] * 0.5, base[2] * 0.5, 1.0)
    env.inputs[7].default_value = gl
    bg_env = b.node("ShaderNodeBackground")
    b.links.new(env.outputs[2], bg_env.inputs["Color"])
    bg_env.inputs["Strength"].default_value = 1.0
    bg_cam = b.node("ShaderNodeBackground")
    bg_cam.inputs["Color"].default_value = (fog_lin[0], fog_lin[1], fog_lin[2], 1.0)
    bg_cam.inputs["Strength"].default_value = 1.0
    lp = b.node("ShaderNodeLightPath")
    mx = b.node("ShaderNodeMixShader")
    b.links.new(lp.outputs["Is Camera Ray"], mx.inputs[0])
    b.links.new(bg_env.outputs[0], mx.inputs[1])
    b.links.new(bg_cam.outputs[0], mx.inputs[2])
    b.links.new(mx.outputs[0], out.inputs["Surface"])
    return w


def sun(name, toward_light, strength, kelvin, angle_deg):
    L = bpy.data.lights.new(name, "SUN")
    L.energy = strength
    L.angle = math.radians(angle_deg)
    try:
        L.use_temperature = True
        L.temperature = kelvin
    except AttributeError:
        pass
    ob = link(bpy.data.objects.new(name, L))
    d = -Vector(toward_light).normalized()
    ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    ob["role"] = "LIGHT"
    return ob


def area(name, loc, look_at, size, strength, kelvin):
    L = bpy.data.lights.new(name, "AREA")
    L.shape = "RECTANGLE"
    L.size, L.size_y = size
    L.energy = strength
    try:
        L.use_temperature = True
        L.temperature = kelvin
    except AttributeError:
        pass
    ob = link(bpy.data.objects.new(name, L))
    ob.location = loc
    ob.rotation_euler = (Vector(look_at) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    ob["role"] = "LIGHT"
    return ob


def light_link(light_ob, receivers, blockers=None):
    rc = bpy.data.collections.new(light_ob.name + "_recv")
    for r in receivers:
        rc.objects.link(r)
    light_ob.light_linking.receiver_collection = rc
    if blockers is not None:
        bc = bpy.data.collections.new(light_ob.name + "_block")
        for r in blockers:
            bc.objects.link(r)
        light_ob.light_linking.blocker_collection = bc


# ----------------------------------------------------------------------------- placa de nevoa
def frame_dirs(res, rot):
    i = (np.arange(res) + 0.5) / res - 0.5
    xn, yn = np.meshgrid(i, -i)  # yn: topo positivo
    k = SENSOR / LENS
    cam = np.stack([(xn + SHIFT_X) * k, (yn + SHIFT_Y) * k, -np.ones_like(xn)], axis=-1)
    R = np.array(rot)
    w = cam @ R.T
    w /= np.linalg.norm(w, axis=-1, keepdims=True)
    return w  # [linha do topo .. base, coluna esq .. dir, 3]


def fog_plate(res, rot):
    """Cor da nevoa EM DISPLAY (sRGB 0..1): #181610 com horizonte quente baixo a direita."""
    w = frame_dirs(res, rot)
    el = np.arcsin(np.clip(w[..., 2], -1, 1))
    az = np.arctan2(w[..., 0], w[..., 1])
    base = np.array(PANEL, dtype=np.float64) / 255.0
    glow = np.array(GLOW, dtype=np.float64) / 255.0
    g_el = np.exp(-0.5 * ((el + 0.125) / 0.065) ** 2)
    g_az = 1.0 / (1.0 + np.exp(-(az - 0.17) / 0.08))
    g = (g_el * g_az)[..., None]
    # ar com corpo: variacao muito larga (+-1,2/255), fixa no mundo
    breath = (np.sin(az * 5.1 + 1.3) * np.sin(el * 6.3 + 0.4) + 0.6 * np.sin(az * 2.3 - el * 3.7)) * (1.2 / 255.0)
    lowband = np.exp(-0.5 * ((el + 0.06) / 0.16) ** 2)[..., None] * (np.array((3, 2, 1)) / 255.0)
    haze = (np.exp(-0.5 * (el / 0.11) ** 2) * (0.25 + 0.75 / (1.0 + np.exp(-(az - 0.02) / 0.16))))[..., None]
    haze_col = np.array((9.0, 6.0, 3.5)) / 255.0
    col = base + (glow - base) * g + lowband + haze * haze_col + breath[..., None] * np.array((1.0, 0.85, 0.6))
    return np.clip(col, 0, 1)


def vignette(res):
    i = (np.arange(res) + 0.5) / res
    x, y = np.meshgrid(i, i)
    r = np.hypot((x - 0.56) / 0.62, (y - 0.52) / 0.62)
    ev = -0.32 * np.clip((r - 0.55) / 0.55, 0, 1) ** 1.5
    ev += -0.42 * (1.0 - np.clip(x / 0.42, 0, 1)) ** 1.6
    return 2.0 ** ev


def np_to_image(name, arr):
    """arr [linha do topo, coluna, 3] -> imagem float Non-Color (pixels de baixo p/ cima)."""
    h, wd = arr.shape[:2]
    img = bpy.data.images.new(name, wd, h, alpha=True, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"
    rgba = np.ones((h, wd, 4), dtype=np.float32)
    rgba[..., :3] = arr[::-1]
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


# ----------------------------------------------------------------------------- compositor
def build_compositor(scene, fog_img, vig_img, exposure):
    ng = bpy.data.node_groups.new("C_compositor", "CompositorNodeTree")
    scene.compositing_node_group = ng
    ng.interface.new_socket(name="Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    b = NB(ng)
    rl = b.node("CompositorNodeRLayers")
    rl.scene = scene
    ex = b.node("CompositorNodeExposure")
    b.links.new(rl.outputs["Image"], ex.inputs["Image"])
    ex.inputs["Exposure"].default_value = exposure
    agx = b.node("CompositorNodeConvertColorSpace")
    agx.from_color_space = "Linear Rec.709"
    agx.to_color_space = "AgX Base sRGB"
    b.links.new(ex.outputs[0], agx.inputs[0])
    curve = b.node("CompositorNodeCurveRGB")
    cm = curve.mapping
    c = cm.curves[3]
    c.points[0].location = (0.0, 0.0)
    c.points[1].location = (1.0, 1.0)
    c.points.new(0.22, 0.195)
    c.points.new(0.70, 0.745)
    cm.update()
    b.links.new(agx.outputs[0], curve.inputs["Image"])
    fog = b.node("CompositorNodeImage")
    fog.image = fog_img
    mix = b.node("ShaderNodeMix", data_type="RGBA", blend_type="MIX", clamp_factor=True)
    b.links.new(rl.outputs["Mist"], mix.inputs[0])
    b.links.new(curve.outputs[0], mix.inputs[6])
    b.links.new(fog.outputs["Image"], mix.inputs[7])
    lin = b.node("CompositorNodeConvertColorSpace")
    lin.from_color_space = "sRGB"
    lin.to_color_space = "Linear Rec.709"
    b.links.new(mix.outputs[2], lin.inputs[0])
    vig = b.node("CompositorNodeImage")
    vig.image = vig_img
    mul = b.node("ShaderNodeMix", data_type="RGBA", blend_type="MULTIPLY", clamp_factor=True)
    mul.inputs[0].default_value = 1.0
    b.links.new(lin.outputs[0], mul.inputs[6])
    b.links.new(vig.outputs["Image"], mul.inputs[7])
    go = b.node("NodeGroupOutput")
    b.links.new(mul.outputs[2], go.inputs[0])
    vw = b.node("CompositorNodeViewer")  # leitura do Mist para a sonda (--probe)
    b.links.new(rl.outputs["Mist"], vw.inputs[0])
    return ng


# ----------------------------------------------------------------------------- GPU
def configure_device(scene):
    scene.render.use_persistent_data = True
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for backend in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = backend
            prefs.refresh_devices()
            devs = [d for d in prefs.devices if d.type == backend]
            for d in prefs.devices:
                d.use = d in devs
            if devs:
                scene.cycles.device = "GPU"
                if prefs.has_oidn_gpu_devices():
                    scene.cycles.denoising_use_gpu = True
                return backend, [d.name for d in devs]
        except (TypeError, RuntimeError, AttributeError, ValueError):
            continue
    scene.cycles.device = "CPU"
    return "CPU", []


# ----------------------------------------------------------------------------- mockup do login
def load_png(path):
    img = bpy.data.images.load(path, check_existing=False)
    img.colorspace_settings.name = "Non-Color"  # valores do arquivo, sem linearizar (PNG 16 bit)
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    a = a.reshape(h, w, 4)[::-1, :, :3].astype(np.float64)
    bpy.data.images.remove(img)
    return a


def save_png(path, arr):
    h, w = arr.shape[:2]
    img = bpy.data.images.new("save_" + os.path.basename(path), w, h, alpha=False)
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[..., :3] = np.clip(arr[::-1], 0, 1)
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def resample(src, out_w, out_h, x0, y0, scale):
    """Amostragem bilinear: pixel de saida (i, j) <- src em ((i+.5)/scale + x0, ...)."""
    h, w = src.shape[:2]
    xs = (np.arange(out_w) + 0.5) / scale + x0 - 0.5
    ys = (np.arange(out_h) + 0.5) / scale + y0 - 0.5
    x0i = np.clip(np.floor(xs).astype(int), 0, w - 2)
    y0i = np.clip(np.floor(ys).astype(int), 0, h - 2)
    fx = np.clip(xs - x0i, 0, 1)[None, :, None]
    fy = np.clip(ys - y0i, 0, 1)[:, None, None]
    a = src[y0i][:, x0i]
    bq = src[y0i][:, x0i + 1]
    c = src[y0i + 1][:, x0i]
    d = src[y0i + 1][:, x0i + 1]
    return (a * (1 - fx) + bq * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def over(dst, color, alpha):
    col = np.array(color, dtype=np.float64) / 255.0
    a = np.clip(alpha, 0, 1)[..., None]
    return dst * (1 - a) + col * a


def rect_alpha(h, w, x0, y0, x1, y1, radius=0.0, ss=3):
    yy, xx = np.mgrid[0:h, 0:w]
    acc = np.zeros((h, w))
    for sy in range(ss):
        for sx in range(ss):
            px = xx + (sx + 0.5) / ss
            py = yy + (sy + 0.5) / ss
            qx = np.clip(px, x0 + radius, x1 - radius)
            qy = np.clip(py, y0 + radius, y1 - radius)
            inside = (np.hypot(px - qx, py - qy) <= radius) & (px >= x0) & (px <= x1) & (py >= y0) & (py <= y1)
            acc += inside
    return acc / (ss * ss)


def ring_alpha(h, w, cx, cy, r0, r1, ss=4):
    yy, xx = np.mgrid[0:h, 0:w]
    acc = np.zeros((h, w))
    for sy in range(ss):
        for sx in range(ss):
            d = np.hypot(xx + (sx + 0.5) / ss - cx, yy + (sy + 0.5) / ss - cy)
            acc += (d >= r0) & (d <= r1)
    return acc / (ss * ss)


def poly_alpha(h, w, pts, ss=4):
    yy, xx = np.mgrid[0:h, 0:w]
    acc = np.zeros((h, w))
    P = np.asarray(pts)
    for sy in range(ss):
        for sx in range(ss):
            px = xx + (sx + 0.5) / ss
            py = yy + (sy + 0.5) / ss
            inside = np.zeros((h, w), dtype=bool)
            for i in range(len(P)):
                x1, y1 = P[i]
                x2, y2 = P[(i + 1) % len(P)]
                cond = (y1 > py) != (y2 > py)
                xi = x1 + (py - y1) * (x2 - x1) / ((y2 - y1) if y2 != y1 else 1e-9)
                inside ^= cond & (px < xi)
            acc += inside
    return acc / (ss * ss)


def draw_brandmark(img, x0, y0, size, color):
    """BrandMark.tsx em 'size' px (viewBox 48), com as opacidades oficiais."""
    k = size / 48.0
    h, w = img.shape[:2]
    pad = 2
    sub = img[y0 - pad:y0 + int(size) + pad, x0 - pad:x0 + int(size) + pad]
    sh, sw = sub.shape[:2]
    for d, op in markgeo.PATHS.values():
        pts, _ = markgeo.outline(d)
        al = poly_alpha(sh, sw, [(u * k + pad, v * k + pad) for u, v in pts])
        sub = over(sub, color, al * op)
    sub = over(sub, color, ring_alpha(sh, sw, 24 * k + pad, 24 * k + pad, 10.75 * k, 12.25 * k) * 0.25)
    sub = over(sub, color, ring_alpha(sh, sw, 24 * k + pad, 24 * k + pad, 0, 5.5 * k))
    img[y0 - pad:y0 + int(size) + pad, x0 - pad:x0 + int(size) + pad] = sub
    return img


def compose_login(frame_png, out_png):
    src = load_png(frame_png)
    S = src.shape[0]
    W, H, PW = 1920, 1080, 1268
    canvas = np.ones((H, W, 3)) * (np.array((0xFB, 0xF9, 0xF5)) / 255.0)
    # painel: object-fit cover (largura manda), object-position center 55 %
    scale = PW / S
    off_y = 0.55 * (S * scale - H)
    panel = resample(src, PW, H, 0.0, off_y / scale, scale)
    # veu do CSS (.login-motion-scene::after): o vertical por baixo, o horizontal por cima
    yy = (np.arange(H) + 0.5) / H
    stops = [(0.0, 0.48), (0.34, 0.06), (0.56, 0.08), (1.0, 0.70)]
    av = np.interp(yy, [s[0] for s in stops], [s[1] for s in stops])[:, None] * np.ones((1, PW))
    panel = over(panel, (17, 12, 8), av)
    xx = (np.arange(PW) + 0.5) / PW
    ah = (0.24 * np.clip(1.0 - xx / 0.55, 0, 1))[None, :] * np.ones((H, 1))
    panel = over(panel, (14, 12, 8), ah)
    # marcacoes simples das zonas do HTML
    pad = 44
    panel = draw_brandmark(panel, pad, pad, 28, (0xFF, 0x9A, 0x72))
    panel = over(panel, (248, 245, 239), rect_alpha(H, PW, pad + 38, pad + 8, pad + 38 + 112, pad + 20, 3) * 0.85)
    # titulo + texto (max 440 px) no inferior esquerdo
    ty = H - pad - 150
    panel = over(panel, (248, 245, 239), rect_alpha(H, PW, pad, ty, pad + 360, ty + 30, 6) * 0.9)
    panel = over(panel, (255, 154, 114), rect_alpha(H, PW, pad, ty + 40, pad + 270, ty + 70, 6) * 0.9)
    for i, wl in enumerate((440, 420, 300)):
        panel = over(panel, (248, 245, 239), rect_alpha(H, PW, pad, ty + 96 + i * 20, pad + wl, ty + 106 + i * 20, 4) * 0.55)
    # botao de pausa 44 px (top 24, right 24)
    bx, by = PW - 24 - 22, 24 + 22
    panel = over(panel, (18, 15, 11), ring_alpha(H, PW, bx, by, 0, 22) * 0.7)
    panel = over(panel, (248, 245, 239), ring_alpha(H, PW, bx, by, 21, 22) * 0.32)
    panel = over(panel, (248, 245, 239), rect_alpha(H, PW, bx - 6, by - 7, bx - 2, by + 7, 1) * 0.95)
    panel = over(panel, (248, 245, 239), rect_alpha(H, PW, bx + 2, by - 7, bx + 6, by + 7, 1) * 0.95)
    canvas[:, :PW] = panel
    # coluna do formulario (so blocos, sem texto)
    fx = PW + (W - PW - 380) // 2
    fy = 330
    canvas = over(canvas, (0x22, 0x1E, 0x18), rect_alpha(H, W, fx, fy, fx + 230, fy + 26, 5) * 0.85)
    canvas = over(canvas, (0x22, 0x1E, 0x18), rect_alpha(H, W, fx, fy + 44, fx + 330, fy + 56, 4) * 0.35)
    for i in range(2):
        yb = fy + 110 + i * 92
        canvas = over(canvas, (0x22, 0x1E, 0x18), rect_alpha(H, W, fx, yb, fx + 90, yb + 10, 3) * 0.45)
        canvas = over(canvas, (0xD9, 0xD2, 0xC6), rect_alpha(H, W, fx, yb + 22, fx + 380, yb + 70, 10))
        canvas = over(canvas, (0xFF, 0xFF, 0xFF), rect_alpha(H, W, fx + 1, yb + 23, fx + 379, yb + 69, 9))
    canvas = over(canvas, (0xC3, 0x3C, 0x18), rect_alpha(H, W, fx, fy + 316, fx + 380, fy + 368, 12))
    save_png(out_png, canvas)


def overlay_svg(frame_png, out_png):
    """Contorno exato do SVG por cima do quadro (prova do alinhamento)."""
    src = load_png(frame_png)
    S = src.shape[0]
    k = (LENS / SENSOR) * S9 / 9.0

    def to_px(u, v):
        xn = (u - 24.0) * k - SHIFT_X
        yn = (24.0 - v) * k - SHIFT_Y
        return (xn + 0.5) * S, (0.5 - yn) * S

    img = src.copy()
    for d, _ in markgeo.PATHS.values():
        pts, _ = markgeo.outline(d, seg_big=64, seg_small=16)
        P = [to_px(u, v) for u, v in pts]
        for i in range(len(P)):
            (x1, y1), (x2, y2) = P[i], P[(i + 1) % len(P)]
            n = int(max(abs(x2 - x1), abs(y2 - y1)) * 2) + 1
            for t in np.linspace(0, 1, n):
                xi, yi = int(x1 + (x2 - x1) * t), int(y1 + (y2 - y1) * t)
                if 0 <= xi < S and 0 <= yi < S:
                    img[yi, xi] = (0.2, 1.0, 0.3)
    for rr in (5.5, 10.75, 12.25):
        for t in np.linspace(0, 2 * math.pi, 4000):
            x, y = to_px(24 + rr * math.cos(t), 24 + rr * math.sin(t))
            if 0 <= int(x) < S and 0 <= int(y) < S:
                img[int(y), int(x)] = (0.2, 1.0, 0.3)
    save_png(out_png, img)


PROBES = {"corner_tl": (11.0, 11.0), "corner_br": (37.0, 37.0), "corner_tr": (31.0, 11.0),
          "corner_bl": (17.0, 37.0), "ring_12h": (24.0, 12.6), "ring_9h": (12.6, 24.0), "dot": (24.0, 24.0),
          "dot_lit": (26.5, 21.5), "fog_center": (24.0, 2.5), "fog_left_top": (-30.0, -30.0)}


def svg_to_px(u, v, S):
    k = (LENS / SENSOR) * S9 / 9.0
    xn = (u - 24.0) * k - SHIFT_X
    yn = (24.0 - v) * k - SHIFT_Y
    return int((xn + 0.5) * S), int((0.5 - yn) * S)


def render_mist(S):
    scene = bpy.context.scene
    ng = scene.compositing_node_group
    go = [n for n in ng.nodes if n.bl_idname == "NodeGroupOutput"][0]
    rl = [n for n in ng.nodes if n.bl_idname == "CompositorNodeRLayers"][0]
    old = go.inputs[0].links[0].from_socket
    ng.links.new(rl.outputs["Mist"], go.inputs[0])
    vs, smp, path = scene.view_settings.view_transform, scene.cycles.samples, scene.render.filepath
    depth = scene.render.image_settings.color_depth
    scene.view_settings.view_transform = "Raw"
    scene.cycles.samples = 8
    scene.render.image_settings.color_depth = "16"
    tmp = os.path.join(os.path.dirname(path), "_mist_probe.png")
    scene.render.filepath = tmp
    acquire()
    try:
        bpy.ops.render.render(write_still=True)
    finally:
        release()
    ng.links.new(old, go.inputs[0])
    scene.view_settings.view_transform, scene.cycles.samples, scene.render.filepath = vs, smp, path
    scene.render.image_settings.color_depth = depth
    m = load_png(tmp)[..., 0]
    os.remove(tmp)
    return m


def probe(png, S):
    img = load_png(png)
    mist = render_mist(S)
    out = {}
    r = max(1, S // 300)
    for nm, (u, v) in PROBES.items():
        x, y = svg_to_px(u, v, S)
        x = min(max(x, r), S - r - 1)
        y = min(max(y, r), S - r - 1)
        c = img[y - r:y + r + 1, x - r:x + r + 1].reshape(-1, 3).mean(0) * 255
        rec = {"px": [x, y], "srgb": "#%02X%02X%02X" % tuple(int(round(t)) for t in c)}
        if mist is not None:
            rec["mist"] = round(float(mist[y - r:y + r + 1, x - r:x + r + 1].mean()), 4)
        out[nm] = rec
    return out


# ----------------------------------------------------------------------------- cena
def build_scene(args):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.unit_settings.system = "METRIC"
    scene.render.resolution_x = args.res
    scene.render.resolution_y = args.res
    scene.render.resolution_percentage = 100
    scene.render.fps = FPS
    scene.frame_start, scene.frame_end = 1, 540
    scene.frame_set(args.frame)
    cy = scene.cycles
    cy.samples = args.samples
    cy.use_adaptive_sampling = True
    cy.adaptive_threshold = 0.01
    cy.use_denoising = True
    cy.denoiser = "OPENIMAGEDENOISE"
    cy.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    cy.denoising_prefilter = "ACCURATE"
    cy.denoising_quality = "HIGH"
    cy.seed = 7
    cy.use_animated_seed = False
    cy.max_bounces = 6
    cy.diffuse_bounces = 2
    cy.glossy_bounces = 3
    cy.transmission_bounces = 2
    cy.transparent_max_bounces = 4
    cy.volume_bounces = 0
    cy.sample_clamp_indirect = 4.0
    cy.caustics_reflective = False
    cy.caustics_refractive = False
    scene.render.film_transparent = False
    scene.render.dither_intensity = 1.25
    vs = scene.view_settings
    vs.view_transform = "Standard"  # o AgX e aplicado no compositor, antes da nevoa
    vs.look = "None"
    vs.exposure = 0.0
    vs.gamma = 1.0
    scene.display_settings.display_device = "sRGB"
    scene.sequencer_colorspace_settings.name = "sRGB"
    im = scene.render.image_settings
    im.file_format = "PNG"
    im.color_mode = "RGB"
    im.color_depth = "8"
    im.compression = 15
    scene.view_layers[0].use_pass_mist = True

    fog_lin = agx_inverse(PANEL)
    build_world(fog_lin)

    t_geo = time.time()
    taipa = mat_taipa()
    counts = {}
    blocks = []
    for name in ("corner_tl", "corner_br", "corner_tr", "corner_bl"):
        ob, nv = build_block(name, markgeo.PATHS[name][0], taipa, args.res)
        counts[name] = nv
        blocks.append(ob)
    sphere = build_sphere(mat_sphere())
    ring = build_ring(mat_copper())
    t_geo = time.time() - t_geo

    # camera
    eye, focus, fstop, out = camera_state(args.frame)
    camd = bpy.data.cameras.new("cam")
    camd.lens = LENS
    camd.sensor_fit = "HORIZONTAL"
    camd.sensor_width = SENSOR
    camd.shift_x = SHIFT_X
    camd.shift_y = SHIFT_Y
    camd.clip_start = 0.5
    camd.clip_end = 400.0
    camd.dof.use_dof = True
    camd.dof.focus_distance = focus
    camd.dof.aperture_fstop = fstop
    camd.dof.aperture_blades = 9
    cam = link(bpy.data.objects.new("cam", camd))
    rot = cam_rotation(eye)
    cam.matrix_world = Matrix.Translation(eye) @ rot.to_4x4()
    scene.camera = cam
    cam["role"] = "CAMERA"

    # luz: key quente pela frente/direita, alto (69 graus nas faces: revela estratos e cascalho),
    # so nos blocos e no aro; recorte por tras/direita; nada pela esquerda
    key = sun("key", (0.80, -0.36, 0.48), 6.2, 4300, 1.4)
    light_link(key, blocks + [ring])
    # + um refletor por bloco, escalado pela distancia como o proprio bloco (a anamorfose
    # aplicada a luz): mesma irradiancia e mesmo degrade em todos, so a nevoa os diferencia
    o9 = Vector((2.2, -1.1, 1.5))
    for ob in blocks:
        kd = ob["distance_m"] / 9.0
        pts, _ = markgeo.outline(markgeo.PATHS[ob.name][0])
        uc = sum(q[0] for q in pts) / len(pts)
        vc = sum(q[1] for q in pts) / len(pts)
        c = proj(uc, vc, ob["distance_m"])
        lk = area("key_" + ob.name, c + o9 * kd, c, (0.16 * kd, 0.16 * kd), 120.0 * kd * kd, 4300)
        lk.data.shape = "DISK"
        light_link(lk, [ob], [ob])
    # recorte por tras e pela direita: separa as pecas da nevoa (nunca silhueta contra o sol)
    rim = sun("rim", (0.78, 0.52, 0.36), 2.4, 3800, 1.0)
    light_link(rim, blocks + [ring, sphere])
    # janela grande atras da camera so para o cobre (sem sombras de outras pecas)
    soft = area("ring_soft", (8.0, -30.0, 14.0), (0.0, 60.0, 0.0), (40.0, 18.0), 10000.0, 3000)
    light_link(soft, [ring], [ring])
    # a esfera tem a sua propria luz: um softbox largo no alto a direita (um realce so, largo)
    sph = area("dot_key", (3.0, 5.0, 2.4), (0.0, 9.0, 0.0), (4.2, 3.0), 520.0, 3600)
    sph.data.shape = "ELLIPSE"
    sph.data.specular_factor = 0.30
    light_link(sph, [sphere], [sphere])

    exposure = args.exposure if args.exposure is not None else 0.40
    fog_img = np_to_image("fog_plate", fog_plate(args.res, rot))
    vig_img = np_to_image("vignette", np.repeat(vignette(args.res)[..., None], 3, axis=2))
    build_compositor(scene, fog_img, vig_img, exposure)
    return {"geometry_s": round(t_geo, 2), "verts": counts, "eye": list(eye), "focus_m": focus,
            "fstop": fstop, "path_out": out, "fog_lin": fog_lin, "exposure": exposure}


def main():
    args = parse_args()
    args.out = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    info = build_scene(args)
    backend, devs = configure_device(bpy.context.scene)
    info.update({"backend": backend, "devices": devs, "res": args.res, "samples": args.samples, "frame": args.frame})
    if args.blend:
        dst = os.path.abspath(args.blend)
        tmp = dst + ".tmp.blend"  # salvar ao lado e trocar: sem .blend1 de sobra
        bpy.ops.wm.save_as_mainfile(filepath=tmp, compress=True, copy=True)
        os.replace(tmp, dst)
    if not args.no_render:
        scene = bpy.context.scene
        scene.render.filepath = args.out
        acquire()
        try:
            t0 = time.time()
            bpy.ops.render.render(write_still=True)
            info["render_s"] = round(time.time() - t0, 2)
        finally:
            release()
        if args.probe:
            info["probe"] = probe(args.out, args.res)
        if args.login:
            compose_login(args.out, os.path.abspath(args.login))
        if args.overlay:
            overlay_svg(args.out, os.path.abspath(args.overlay))
    rec = os.path.splitext(args.out)[0] + ".json"
    with open(rec, "w", encoding="utf-8") as fh:
        json.dump(info, fh, indent=2)
    print("PRANCHA_C", json.dumps(info))


if __name__ == "__main__":
    main()
