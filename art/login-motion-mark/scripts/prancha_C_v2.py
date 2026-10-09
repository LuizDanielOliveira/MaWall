"""Prancha C v2 - Ponto de vista, rodada 2 (lookdev de peca premiada).

Mesmo conceito e mesma composicao da rodada 1 (prancha_C.py): as seis pecas da marca ficam a
distancias diferentes e so se alinham do olho da camera no quadro 1; a nevoa (passe Mist misturado
no compositor com a cor do painel #181610) faz a conta da opacidade. O que muda e a luz e o
material, pela receita de 05-regua-visual.md §3:

  - ANAMORFOSE DA LUZ. Cada peca recebe uma copia do MESMO rig de estudio (key derramado,
    recorte, kicker, rebatimento osso) escalada pela distancia da peca em torno do olho
    (posicao x k, tamanho x k, potencia x k^2) e ligada so a ela (light linking). No alinhamento
    a marca inteira fica iluminada como UM objeto a 9 m, com um degrade continuo (sup-dir aceso,
    inf-esq na queda do feixe); fora dele cada peca mostra a sua luz verdadeira.
  - chanfro arredondado de 8 segmentos no contorno: pega o recorte e desenha o fio de luz.
  - taipa com relevo de verdade: estratos que sobressaem, freios de erosao de cal (osso)
    salientes, cascalho, erosao so nas quinas e no topo.
  - esfera de terracota esmaltada: cartao emissivo com degrade no angulo de espelho (janela com
    borda), casca de laranja que entorta o reflexo, borda translucida.
  - aro de bronze escovado em circulo: so a estria do especular atravessa a nevoa.
  - chao de basalto levigado com poca de luz e reflexo borrado; o aro pousa nele.

  blender --background --factory-startup --python prancha_C_v2.py -- \
      --out prancha/C-ponto-de-vista-v2.png --res 1440 --samples 256 --frame 1 \
      [--login prancha/C-ponto-de-vista-login-v2.png] [--blend prancha/C-v2.blend] [--overlay x.png]

Quadro 1 = alinhamento (0 s, o poster). Quadro 271 = a planta (9 s, desvio maximo).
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
RING_OUT = 12.25 * S9 * DIST["ring"] / 9.0   # raio externo do aro (m)
FLOOR_Z = -(RING_OUT + 0.004)                 # o aro pousa no chao (4 mm de folga)
CENTER9 = Vector((0.0, 9.0, 0.0))            # centro da marca no plano de referencia
PASS = {"corner_tl": 1, "corner_br": 2, "corner_tr": 3, "corner_bl": 4, "dot": 5, "ring": 6, "floor": 7}


def bevel_r(D):
    """Raio do chanfro arredondado (m): fisico (cresce devagar com o tamanho do bloco)."""
    return 0.035 * math.sqrt(D / 12.0)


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
    ap.add_argument("--out", default=os.path.join(ROOT, "prancha", "C-ponto-de-vista-v2.png"))
    ap.add_argument("--res", type=int, default=1440)
    ap.add_argument("--samples", type=int, default=256)
    ap.add_argument("--frame", type=int, default=1)
    ap.add_argument("--login", default="")
    ap.add_argument("--blend", default="")
    ap.add_argument("--overlay", default="")
    ap.add_argument("--exposure", type=float, default=None)
    ap.add_argument("--no-render", action="store_true")
    ap.add_argument("--set", action="append", default=[],
                    help="afinacao rapida: NOME=valor (ex.: gain.key=0.3, POOL.power=2e4, EXPOSURE=0.2)")
    return ap.parse_args(argv)


def apply_sets(sets):
    """--set gain.key=0.5 (todas as pecas) | gain.block.key=0.5 | DICT.campo=valor | NOME=valor."""
    g = globals()
    for kv in sets:
        k, v = kv.split("=", 1)
        val = json.loads(v) if v[:1] in "[{" else float(v) if v.replace(".", "", 1).replace("-", "", 1).replace("e", "", 1).isdigit() else v
        parts = k.split(".")
        if parts[0] == "gain":
            targets = ["block", "dot", "ring"] if len(parts) == 2 else [parts[1]]
            for t in targets:
                RIG_GAIN.setdefault(t, {})[parts[-1]] = float(val)
        elif len(parts) == 2:
            g[parts[0]][parts[1]] = tuple(val) if isinstance(val, list) else val
        else:
            g[parts[0]] = val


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
    """Bloco extrudado AO LONGO DOS RAIOS do olho, com chanfro arredondado de 8 segmentos.

    O chanfro mora dentro da silhueta (o lado do bloco e tangente ao raio), entao o contorno
    no alinhamento continua o path exato; o que aparece e uma faixa de normais continuas que
    sempre tem um trecho no angulo de espelho do recorte ou do kicker.
    """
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
    r = bevel_r(D)
    bev = ob.modifiers.new("chanfro", "BEVEL")
    bev.width = r
    bev.segments = 8
    bev.profile = 0.5
    bev.limit_method = "ANGLE"
    bev.angle_limit = math.radians(30.0)
    bev.use_clamp_overlap = True
    dg = bpy.context.evaluated_depsgraph_get()
    me_bev = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    target = link(bpy.data.objects.new(name + "_alvo", me_bev))
    ob.modifiers.clear()
    ob.data = me_bev.copy()
    # malha uniforme para deslocamento real: remesh em voxel <= 0,8 px e <= r/5 (o chanfro sobrevive)
    # e depois shrinkwrap de volta na superficie exata: sem degraus de voxel nos lados, que no
    # alinhamento ficam de quina para o olho e piscavam o recorte em pontinhos na silhueta
    px_m = D * (SENSOR / LENS) / res
    rm = ob.modifiers.new("remesh", "REMESH")
    rm.mode = "VOXEL"
    rm.voxel_size = max(0.0035, min(0.8 * px_m, r / 5.0))
    rm.adaptivity = 0.0
    rm.use_smooth_shade = True
    sw = ob.modifiers.new("encosta", "SHRINKWRAP")
    sw.target = target
    sw.wrap_method = "NEAREST_SURFACEPOINT"
    dg = bpy.context.evaluated_depsgraph_get()
    me2 = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    me2.name = name
    old = ob.data
    ob.modifiers.clear()
    ob.data = me2
    bpy.data.objects.remove(target)
    for mm in (me, old, me_bev):
        bpy.data.meshes.remove(mm)
    # atributos por vertice (m): distancia a aresta viva, ao topo, a base, profundidade atras da
    # face e distancia as quinas vivas (as arestas ao longo do raio)
    nv = len(me2.vertices)
    co = np.empty(nv * 3, dtype=np.float64)
    me2.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    x, y, z = co[:, 0], co[:, 1], co[:, 2]
    u = 24.0 + (x * 9.0 / y) / S9
    v = 24.0 - (z * 9.0 / y) / S9
    m_per_unit = S9 * y / 9.0
    d2 = seg_distance(u, v, pts) * m_per_unit
    dzf = np.clip(y - D, 0.0, None)
    dzb = np.clip(D + T - y, 0.0, None)
    e = np.minimum(np.hypot(d2, dzf), np.hypot(d2, dzb))
    corner = np.full(nv, 1e3)
    for cx, cy in sharp_corners(pts):
        corner = np.minimum(corner, np.hypot(u - cx, v - cy) * m_per_unit)
    e = np.minimum(e, corner)
    top = z.max() - z
    bot = z - z.min()
    for nm, arr in (("edge", e), ("top", top), ("bot", bot), ("front", dzf), ("corner", corner)):
        at = me2.attributes.new(nm, "FLOAT", "POINT")
        at.data.foreach_set("value", arr.astype(np.float32))
    me2.materials.append(mat)
    ob.pass_index = PASS[name]
    ob["svg_path_id"] = name
    ob["svg_opacity"] = markgeo.PATHS[name][1]
    ob["station"] = STATION[name]
    ob["distance_m"] = D
    ob["bevel_m"] = r
    ob["role"] = "MARK"
    return ob, nv


def build_sphere(mat):
    D = DIST["dot"]
    ang = math.atan(5.5 * S9 / 9.0)  # raio angular do ponto do SVG
    r = D * math.sin(ang)            # silhueta da esfera = circulo exato
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=256, v_segments=128, radius=r)
    for f in bm.faces:
        f.smooth = True
    me = bpy.data.meshes.new("dot")
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    ob = link(bpy.data.objects.new("dot", me))
    ob.location = (0.0, D, 0.0)
    ob.pass_index = PASS["dot"]
    ob["role"] = "TABLE"
    ob["svg_opacity"] = 1.0
    ob["distance_m"] = D
    ob["radius_m"] = r
    return ob


def build_ring(mat):
    D = DIST["ring"]
    k = D / 9.0
    R = 11.5 * S9 * k
    a = 0.75 * S9 * k        # meia largura radial -> coroa 10,75..12,25 no alinhamento
    b = 0.62 * a             # meia espessura em profundidade (faixa achatada)
    nM, nm = 960, 40
    bm = bmesh.new()
    rows = []
    for i in range(nM):
        th = 2 * math.pi * i / nM
        ring = []
        for j in range(nm):
            ph = 2 * math.pi * j / nm
            # perfil de faixa: superelipse (face larga + borda arredondada que pega o fio)
            c, s = math.cos(ph), math.sin(ph)
            cr = math.copysign(abs(c) ** 0.55, c)
            sr = math.copysign(abs(s) ** 0.55, s)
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
    ob.pass_index = PASS["ring"]
    # o aro nao aparece no reflexo do chao: o Mist do compositor e medido no ponto do chao, e o
    # reflexo de algo a 60 m sairia menos velado que o proprio aro (conta errada da opacidade)
    ob.visible_glossy = False
    ob["role"] = "RING"
    ob["svg_opacity"] = 0.25
    ob["distance_m"] = D
    return ob


def build_floor(mat):
    me = bpy.data.meshes.new("floor")
    z = FLOOR_Z
    me.from_pydata([(-160.0, -40.0, z), (160.0, -40.0, z), (160.0, 320.0, z), (-160.0, 320.0, z)], [], [(0, 1, 2, 3)])
    me.polygons[0].use_smooth = True
    me.materials.append(mat)
    ob = link(bpy.data.objects.new("floor", me))
    ob.pass_index = PASS["floor"]
    ob["role"] = "FLOOR"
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



# ----------------------------------------------------------------------------- materiais v2
LOOK = {
    # taipa: terracota real (Met: albedo ~#8A5A44, s ~0,5) em seis lances + um lance de areia clara
    "taipa_pal": ["#7E4433", "#88493A", "#8E5240", "#96543E", "#9C5E48", "#874030", "#A0786A"],
    "stones": ["#3A2A22", "#4E3A30", "#5E4A3E", "#6A3828", "#7A5440", "#7E756A", "#A89A86"],
    "stone_stops": [0.0, 0.24, 0.46, 0.64, 0.84, 0.95, 0.99],
    "taipa_stops": [0.0, 0.16, 0.34, 0.52, 0.70, 0.86, 0.95],
    "lift_recess_m": 0.010,  # o pe de cada lance (menos compactado) recua; o topo fica na face
    "pol_rough": 0.28,       # face lixada: acetinada por baixo da cera
    "wax": 0.90,             # cera/laca: o reflexo nitido (janela com borda) mora nela
    "wax_rough": 0.045,
    "pol_spec": 0.30,        # especular da base sob a cera (brilho largo, fraco)
    "lift_m": 0.12,          # lance de compactacao
    "bed_m": 0.52,           # camada (conjunto de lances do mesmo solo)
    "ec_m": 0.86,            # passo dos freios de erosao (cal)
    "ec_half_m": 0.010,      # meia espessura do freio
    "ec_nose_m": 0.007,      # quanto o freio sobressai
    "lime": "#A19282",       # osso (cal com areia), longe do branco
    "sphere_clay": ("#74301B", "#843820"),
    "sphere_coat_rough": 0.028,
    "floor": "#1B1B1A",
}


def mat_taipa():
    """Taipa de pilao: face da frente LIXADA e encerada, lados crus de forma.

    Face polida: estratos ondulados com cunhas, laminacao fina dentro de cada lance, manchas de
    ferro, cascalho FATIADO (cor nitida, contorno limpo), freios de cal que afinam e somem,
    brilho acetinado que recebe o cartao de reflexo; chanfro polido e limpo (lasca so nas quinas).
    Lados crus: lances em serra (o pe recua), freio de cal saliente, cascalho em domo e
    empoeirado, ravinas abaixo do topo.
    """
    m, b, bsdf, out = new_material("taipa_v2")
    m.displacement_method = "BOTH"
    p = b.node("ShaderNodeTexCoord").outputs["Object"]  # objetos sem transformacao: metros de mundo
    px, py, pz = b.sep(p)
    geo = b.node("ShaderNodeNewGeometry")
    nz = b.math("ABSOLUTE", b.sep(geo.outputs["Normal"])[2])
    vert = b.math("SUBTRACT", 1.0, b.sstep(nz, 0.40, 0.70))

    def attr(nm):
        return b.node("ShaderNodeAttribute", attribute_type="GEOMETRY", attribute_name=nm).outputs["Factor"]

    edge, topa, bota, corna, fronta = attr("edge"), attr("top"), attr("bot"), attr("corner"), attr("front")
    bevm = b.node("ShaderNodeAttribute", attribute_type="OBJECT", attribute_name="bevel_m").outputs["Factor"]
    pol = b.math("SUBTRACT", 1.0, b.sstep(fronta, b.mul(bevm, 1.6), b.mul(bevm, 2.6)))
    raw = b.math("SUBTRACT", 1.0, pol)
    pal = [hexlin(h) for h in LOOK["taipa_pal"]]
    stops = list(zip(LOOK["taipa_stops"], pal))

    # --- estratos: lances de ~10 cm, ondulados, com cunhas; cada lance com tom e dureza proprios
    warp = b.add(b.mul(b.math("SUBTRACT", b.noise(p, 0.45, 3.0), 0.5), 0.10),
                 b.mul(b.math("SUBTRACT", b.noise(p, 2.4, 3.0), 0.5), 0.022))
    zz = b.add(pz, warp)
    f = b.add(b.math("DIVIDE", zz, LOOK["lift_m"]),
              b.mul(b.math("SUBTRACT", b.noise(None, 1.0, 2.0, 0.5, dims="1D", w=b.mul(zz, 1.1)), 0.5), 2.8))
    idx = b.math("FLOOR", f)
    fr = b.math("SUBTRACT", f, idx)
    tone = b.white1(idx)
    hard = b.white1(b.add(idx, 41.9))
    dens = b.white1(b.add(idx, 17.3))
    # hierarquia: camadas grossas (40-70 cm) com tom proprio; dentro delas os lances so variam
    # pouco. Listras finas de contraste igual leem como veio de madeira; camadas, como pedra.
    fb = b.add(b.math("DIVIDE", zz, LOOK["bed_m"]),
               b.mul(b.math("SUBTRACT", b.noise(None, 1.0, 2.0, 0.5, dims="1D", w=b.add(b.mul(zz, 0.7), 11.0)), 0.5), 1.4))
    bidx = b.math("FLOOR", fb)
    bfr = b.math("SUBTRACT", fb, bidx)
    strata = b.ramp(b.white1(b.add(bidx, 3.3)), stops, "CONSTANT")
    strata_prev = b.ramp(b.white1(b.add(bidx, 2.3)), stops, "CONSTANT")
    bleed = b.mul(b.math("SUBTRACT", 1.0, b.sstep(bfr, 0.0, 0.22)), 0.6)
    strata = b.mixc(bleed, strata, strata_prev)
    strata = b.cmul(strata, b.remap(tone, 0.0, 1.0, 0.94, 1.06))
    lat = b.noise(b.vmul(p, (1.0, 1.0, 0.35)), 2.0, 3.0, 0.55, dims="4D", w=b.mul(idx, 1.73))
    col = b.cmul(strata, b.remap(lat, 0.28, 0.72, 0.92, 1.07))
    col = b.cmul(col, b.remap(fr, 0.0, 1.0, 0.96, 1.02))  # compactacao: o pe do lance e mais escuro
    lens = b.sstep(b.noise(b.vmul(p, (1.4, 1.4, 0.5)), 1.0, 3.0, 0.5, dims="4D", w=b.add(b.mul(bidx, 2.31), 5.0)), 0.60, 0.74)
    col = b.mixc(b.mul(lens, 0.6), col, b.cmul(strata_prev, 0.96))  # cunha: a camada afina e some
    seam = b.mul(b.math("SUBTRACT", 1.0, b.sstep(fr, 0.0, 0.06)), b.sstep(b.noise(p, 12.0, 3.0, 0.6), 0.35, 0.55))
    col = b.cmul(col, b.math("SUBTRACT", 1.0, b.mul(seam, 0.08)))
    # laminacao fina (1-2 cm) dentro do lance: o que a lixa revela
    lam = b.noise(None, 1.0, 3.0, 0.55, dims="1D", w=b.mul(b.add(zz, b.mul(b.noise(p, 6.0, 2.0), 0.01)), 48.0))
    col = b.cmul(col, b.remap(lam, 0.3, 0.7, 0.975, 1.025))
    # manchas de ferro e de ocre (baixa frequencia, nao listradas)
    iron = b.sstep(b.noise(b.vmul(p, (1.0, 1.0, 1.6)), 1.7, 4.0, 0.6, distortion=0.8), 0.55, 0.76)
    col = b.mixc(b.mul(iron, 0.50), col, b.cmul(col, (0.86, 0.70, 0.64, 1.0)))
    iron2 = b.sstep(b.noise(b.vadd(p, (4.4, 1.9, 7.3)), 5.5, 4.0, 0.62, distortion=1.2), 0.58, 0.74)
    col = b.mixc(b.mul(iron2, 0.30), col, b.cmul(col, (1.05, 0.90, 0.84, 1.0)))
    och = b.sstep(b.noise(b.vadd(p, (2.2, 5.1, 0.7)), 1.3, 3.0, 0.55, distortion=0.5), 0.52, 0.72)
    col = b.mixc(b.mul(och, 0.30), col, b.cmul(col, (1.06, 1.08, 1.0, 1.0)))
    umb = b.sstep(b.noise(b.vadd(p, (7.1, 3.3, 1.9)), 0.8, 2.0), 0.56, 0.72)
    col = b.mixc(b.mul(umb, 0.30), col, b.cmul(col, (0.84, 0.80, 0.78, 1.0)))
    col = b.cmul(col, b.remap(b.noise(p, 1.1, 3.0, 0.55), 0.3, 0.7, 0.92, 1.06))

    # --- freios de erosao (cal com areia, osso): afinam e somem (cunha), nariz redondo saliente
    EC = LOOK["ec_m"]
    ecz = b.math("DIVIDE", b.add(zz, 0.21), EC)
    eci = b.math("FLOOR", ecz)
    ecc = b.add(eci, b.add(0.5, b.mul(b.math("SUBTRACT", b.white1(b.add(eci, 7.7)), 0.5), 0.36)))
    ecd = b.math("ABSOLUTE", b.math("SUBTRACT", ecz, ecc))
    wedge = b.remap(b.noise(b.vmul(p, (1.0, 1.0, 0.2)), 1.6, 2.0), 0.35, 0.62, 0.0, 1.25)
    hwv = b.mul(LOOK["ec_half_m"] / EC, wedge)
    tl = b.math("DIVIDE", ecd, b.math("MAXIMUM", hwv, 1e-5))
    lime = b.mul(b.math("SUBTRACT", 1.0, b.sstep(tl, 0.82, 1.0)), b.mul(vert, b.math("GREATER_THAN", hwv, 0.002)))
    nose = b.math("SQRT", b.math("MAXIMUM", b.math("SUBTRACT", 1.0, b.mul(tl, tl)), 0.0))
    hlime = b.mul(b.mul(b.mul(nose, lime), raw), LOOK["ec_nose_m"])
    limecol = b.cmul(hexlin(LOOK["lime"]), b.remap(b.noise(p, 45.0, 2.0), 0.3, 0.7, 0.88, 1.06))
    vlg = b.voronoi(p, 300.0)
    lgr = b.mul(b.math("LESS_THAN", b.sepc(vlg.outputs["Color"])[0], 0.22), b.math("LESS_THAN", vlg.outputs["Distance"], 0.25))
    limecol = b.mixc(b.mul(lgr, 0.5), limecol, hexlin("#6E5A48"))

    # --- ravinas de chuva so abaixo do topo (lados crus)
    nr = b.noise(b.vmul(p, (9.0, 9.0, 0.9)), 1.0, 3.0, 0.5)
    groove = b.math("SUBTRACT", 1.0, b.sstep(b.math("ABSOLUTE", b.math("SUBTRACT", nr, 0.5)), 0.0, 0.13))
    sel = b.sstep(b.noise(b.vmul(p, (2.0, 2.0, 0.3)), 1.0, 2.0), 0.55, 0.68)
    topf = b.math("SUBTRACT", 1.0, b.sstep(topa, 0.0, 0.9))
    rav = b.mul(b.mul(b.mul(groove, sel), b.mul(vert, topf)), raw)

    # --- grao e poros
    coarse = b.remap(b.white1(b.add(idx, 63.1)), 0.0, 1.0, 0.45, 1.25)
    vg = b.voronoi(p, 240.0)
    grain = b.math("SUBTRACT", 1.0, b.sstep(vg.outputs["Distance"], 0.0, 0.55))
    col = b.cmul(col, b.remap(b.sepc(vg.outputs["Color"])[0], 0.0, 1.0, 0.92, 1.07))
    vp = b.voronoi(b.vadd(p, (0.37, 0.11, 0.73)), 380.0)
    pore = b.mul(b.math("LESS_THAN", b.sepc(vp.outputs["Color"])[1], 0.14), b.math("SUBTRACT", 1.0, b.sstep(vp.outputs["Distance"], 0.0, 0.32)))
    col = b.cmul(col, b.math("SUBTRACT", 1.0, b.mul(b.mul(pore, raw), 0.22)))
    rough_n = b.noise(p, 110.0, 4.0, 0.6)

    # --- cascalho: densidade por lance, mais no pe do lance, nunca no freio
    dbed = b.math("POWER", b.white1(b.add(bidx, 9.1)), 2.2)
    clus = b.remap(b.noise(b.vmul(p, (1.0, 1.0, 1.8)), 3.5, 3.0, 0.55), 0.35, 0.65, 0.25, 1.5)
    dens_g = b.add(b.mul(b.mul(b.remap(dbed, 0.0, 1.0, 0.10, 1.9), clus), b.remap(fr, 0.0, 1.0, 1.3, 0.7)), b.mul(rav, 0.8))
    dens_g = b.mul(dens_g, b.math("SUBTRACT", 1.0, lime))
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
        present = b.math("LESS_THAN", cr, b.mul(dens_g, frac))
        rad = b.remap(cg, 0.0, 1.0, rmin, rmax)
        t = b.math("DIVIDE", vo.outputs["Distance"], rad)
        t = b.mul(t, b.remap(b.noise(vec, scale * 2.3, 2.0, 0.5), 0.3, 0.7, 0.75, 1.30))
        inside = b.math("SUBTRACT", 1.0, b.sstep(t, 0.84, 1.0))
        dome = b.math("POWER", b.math("SQRT", b.math("MAXIMUM", b.math("SUBTRACT", 1.0, b.mul(t, t)), 0.0)), 0.6)
        prot = b.add(lift, b.mul(b.math("LESS_THAN", cb, protrude_frac), 0.45))
        h = b.mul(b.mul(b.mul(present, dome), b.math("DIVIDE", rad, scale)), prot)
        return h, b.mul(present, inside), cb, cg

    stones = [hexlin(h) for h in LOOK["stones"]]
    sstops = list(zip(LOOK["stone_stops"], stones))
    # crus: domos empoeirados
    hb, sb, cbb, _ = gravel(pq, 26.0, 0.26, 0.20, 0.40, 0.30, 0.22)
    hs, ss, _, cgs = gravel(pq, 80.0, 0.36, 0.20, 0.42, 0.16, 0.06)
    dust = b.remap(b.noise(p, 40.0, 2.0), 0.3, 0.7, 0.25, 0.55)
    sc_b = b.cmul(b.ramp(cbb, sstops, "CONSTANT"), b.remap(b.noise(pq, 220.0, 2.0), 0.3, 0.7, 0.82, 1.10))
    sc_s = b.ramp(cgs, sstops, "CONSTANT")
    col_raw = b.mixc(sb, col, b.mixc(dust, sc_b, col))
    col_raw = b.mixc(ss, col_raw, b.mixc(b.add(dust, 0.25), sc_s, col_raw))
    # polida: fatias nitidas, mais densas, de 0,6 a 3 cm (>= 1,5 px no bloco perto)
    _, sbp, cbp, _ = gravel(pq, 26.0, 0.32, 0.18, 0.40, 0.0, 0.0)
    _, ssp, _, cgp = gravel(b.vadd(pq, (0.41, 0.0, 0.27)), 58.0, 0.30, 0.22, 0.44, 0.0, 0.0)
    scp_b = b.cmul(b.ramp(cbp, sstops, "CONSTANT"), b.remap(b.noise(pq, 160.0, 3.0), 0.3, 0.7, 0.80, 1.12))
    scp_s = b.cmul(b.ramp(cgp, sstops, "CONSTANT"), 0.92)
    col_pol = b.mixc(b.mul(sbp, 0.85), col, scp_b)
    col_pol = b.mixc(b.mul(ssp, 0.70), col_pol, scp_s)
    col_pol = b.cmul(col_pol, (0.98, 0.97, 0.97, 1.0))  # encerado: um pouco mais fundo
    col = b.mixc(pol, col_raw, col_pol)
    smask = b.mixf(pol, b.math("MAXIMUM", sb, ss), b.math("MAXIMUM", sbp, ssp))
    col = b.mixc(lime, col, limecol)  # freio de cal por cima de tudo

    # --- aresta: chanfro polido e limpo; lasca SO perto do topo e das quinas vivas
    arris = b.math("SUBTRACT", 1.0, b.sstep(edge, 0.012, 0.055))
    col = b.mixc(b.mul(b.mul(arris, raw), 0.35), col, b.cmul(col, (1.10, 1.06, 1.02, 1.0)))
    em = b.math("SUBTRACT", 1.0, b.sstep(edge, 0.0, 0.07))
    em2 = b.mul(em, em)
    topn = b.math("SUBTRACT", 1.0, b.sstep(topa, 0.0, 0.5))
    corn = b.math("SUBTRACT", 1.0, b.sstep(corna, 0.0, 0.30))
    where = b.math("MAXIMUM", b.mul(topn, 0.10), corn)
    chips = b.sstep(b.noise(p, 7.0, 5.0, 0.62), 0.60, 0.76)
    erode = b.mul(b.mul(em2, where), b.add(b.mul(chips, 0.024), b.mul(b.mul(b.noise(p, 55.0, 2.0, 0.5), raw), 0.004)))
    erode = b.mul(erode, b.math("SUBTRACT", 1.0, b.mul(smask, 0.75)))
    chipm = b.mul(b.mul(b.mul(em, where), chips), 1.0)
    col = b.mixc(b.mul(chipm, 0.45), col, b.cmul(col_raw, 0.92))  # lasca: aparece o miolo cru, fosco
    # quebra da cera na aresta polida: o miolo mais claro aparece numa linha fina (osso quente)
    col = b.mixc(b.mul(b.mul(arris, pol), 0.45), col, b.cmul(col, (1.20, 1.13, 1.06, 1.0)))

    # escorrimento (lados) e respingo na base
    stain = b.sstep(b.noise(b.vmul(p, (8.0, 8.0, 0.55)), 1.0, 2.0), 0.55, 0.75)
    stain = b.mul(b.mul(stain, vert), b.add(0.25, b.mul(b.math("SUBTRACT", 1.0, b.sstep(topa, 0.0, 1.4)), 0.75)))
    col = b.cmul(col, b.math("SUBTRACT", 1.0, b.mul(b.add(b.mul(stain, 0.10), b.mul(rav, 0.10)), raw)))
    botn = b.noise(b.vmul(p, (5.0, 5.0, 2.0)), 1.0, 3.0, 0.55)
    botf = b.mul(b.mul(b.math("SUBTRACT", 1.0, b.sstep(bota, 0.03, b.add(0.10, b.mul(botn, 0.12)))), vert), raw)
    col = b.cmul(col, b.math("SUBTRACT", 1.0, b.mul(botf, 0.10)))

    # --- altura (m)
    soft = b.remap(hard, 0.0, 1.0, 1.35, 0.45)  # lance mole recua mais
    saw = b.math("POWER", b.math("SUBTRACT", 1.0, b.sstep(fr, 0.0, 0.96)), 1.6)
    relief = b.add(b.mul(b.math("SUBTRACT", hard, 0.5), 0.003),
                   b.mul(b.mul(saw, soft), -LOOK["lift_recess_m"]),
                   b.mul(seam, -0.0015))
    und = b.add(b.mul(b.math("SUBTRACT", b.noise(p, 0.8, 2.0), 0.5), 0.02), b.mul(b.math("SUBTRACT", b.noise(p, 3.0, 2.0), 0.5), 0.005))
    gr = b.mul(b.add(b.mul(grain, 0.001), b.mul(b.math("SUBTRACT", rough_n, 0.5), 0.0022)), coarse)
    h_raw = b.add(relief, hlime, hb, hs, und, gr, b.mul(pore, -0.001), b.mul(b.math("MAXIMUM", sb, ss), b.mul(em, 0.004)))
    h_raw = b.math("SUBTRACT", h_raw, b.mul(rav, 0.007))
    h_raw = b.math("SUBTRACT", h_raw, b.mul(b.mul(botf, b.math("SUBTRACT", 1.0, smask)), b.add(0.002, b.mul(botn, 0.005))))
    # no alinhamento todo lado fica de quina para o olho: qualquer relevo PARA FORA vira farelo na
    # silhueta. O lado cru so recua (seixo e nariz do freio aparados no plano, o resto erodido)
    h_raw = b.math("MINIMUM", b.math("SUBTRACT", h_raw, 0.004), 0.0)
    vpit = b.voronoi(b.vadd(p, (3.1, 0.7, 1.3)), 140.0)
    pit = b.mul(b.math("LESS_THAN", b.sepc(vpit.outputs["Color"])[2], b.mul(dens_g, 0.05)),
                b.math("SUBTRACT", 1.0, b.sstep(vpit.outputs["Distance"], 0.0, 0.30)))
    smooth_arris = b.math("SUBTRACT", 1.0, b.sstep(edge, 0.0, 0.09))  # o chanfro polido e liso: fio continuo
    pit = b.mul(b.mul(pit, pol), b.math("SUBTRACT", 1.0, smooth_arris))
    h_pol = b.add(b.mul(und, 0.30), b.mul(pit, -0.0025))
    erode = b.mul(erode, b.math("SUBTRACT", 1.0, b.mul(b.mul(smooth_arris, pol), b.math("SUBTRACT", 1.0, corn))))
    h = b.math("SUBTRACT", b.mixf(pol, h_raw, h_pol), erode)
    disp = b.node("ShaderNodeDisplacement", space="OBJECT")
    b.put(disp.inputs["Height"], h)
    disp.inputs["Midlevel"].default_value = 0.0
    disp.inputs["Scale"].default_value = 1.0
    b.links.new(disp.outputs[0], out.inputs["Displacement"])

    col = b.mixc(pit, col, b.cmul(col, 0.35))
    rough = b.mixf(smask, 0.88, 0.62)
    rough = b.mixf(b.mul(arris, 0.8), rough, 0.56)
    rough = b.mixf(lime, rough, 0.80)
    rough_pol = b.add(LOOK["pol_rough"], b.mul(b.math("SUBTRACT", 1.0, hard), 0.03),
                      b.mul(b.math("SUBTRACT", b.noise(p, 9.0, 3.0), 0.5), 0.03), b.mul(pit, 0.5), b.mul(lime, 0.10),
                      b.mul(chipm, 0.6))
    rough = b.mixf(pol, rough, rough_pol)
    b.put(bsdf.inputs["Base Color"], col)
    b.put(bsdf.inputs["Roughness"], rough)
    bsdf.inputs["Diffuse Roughness"].default_value = 0.7
    b.put(bsdf.inputs["Specular IOR Level"], b.mixf(pol, 0.34, LOOK["pol_spec"]))
    b.put(bsdf.inputs["Coat Weight"], b.mul(b.mul(pol, b.math("SUBTRACT", 1.0, chipm)), LOOK["wax"]))
    bsdf.inputs["Coat Roughness"].default_value = LOOK["wax_rough"]
    bsdf.inputs["Coat IOR"].default_value = 1.45
    b.put(bsdf.inputs["Sheen Weight"], b.mixf(pol, 0.20, 0.0))
    bsdf.inputs["Sheen Roughness"].default_value = 0.5
    bsdf.inputs["Sheen Tint"].default_value = hexlin("#E6D3BC")
    return m


def mat_sphere(r):
    """Terracota esmaltada: barro sob vidrado espesso; vidrado fino no alto, empocado embaixo."""
    m, b, bsdf, out = new_material("terracota_esmaltada")
    p = b.node("ShaderNodeTexCoord").outputs["Object"]
    px, py, pz = b.sep(p)
    zn = b.math("DIVIDE", pz, r)
    thin = b.sstep(zn, 0.25, 1.0)
    thick = b.math("SUBTRACT", 1.0, b.sstep(zn, -1.0, 0.05))
    c0, c1 = LOOK["sphere_clay"]
    clay = b.mixc(b.noise(p, 3.0, 3.0, 0.55), hexlin(c0), hexlin(c1))
    clay = b.cmul(clay, b.remap(b.noise(b.vadd(p, (4.0, 4.0, 4.0)), 9.0, 4.0, 0.6), 0.3, 0.7, 0.93, 1.06))
    col = b.mixc(b.mul(thick, 0.55), clay, hexlin("#4E1A0C"))
    col = b.mixc(b.mul(thin, 0.38), col, hexlin("#B0603F"))
    vk = b.voronoi(p, 70.0)
    speck = b.mul(b.math("LESS_THAN", b.sepc(vk.outputs["Color"])[0], 0.10), b.math("LESS_THAN", vk.outputs["Distance"], 0.16))
    col = b.mixc(b.mul(speck, 0.7), col, hexlin("#3A160A"))
    vp = b.voronoi(b.vadd(p, (1.7, 0.3, 2.9)), 120.0)
    pin = b.mul(b.math("LESS_THAN", b.sepc(vp.outputs["Color"])[0], 0.05), b.math("LESS_THAN", vp.outputs["Distance"], 0.13))
    col = b.mixc(b.mul(pin, 0.5), col, hexlin("#4A1A0C"))
    lw = b.node("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.35
    col = b.mixc(b.mul(lw.outputs["Facing"], 0.55), col, b.cmul(col, (0.55, 0.42, 0.38, 1.0)))
    b.put(bsdf.inputs["Base Color"], col)
    bsdf.inputs["Roughness"].default_value = 0.42
    bsdf.inputs["Subsurface Weight"].default_value = 0.22
    bsdf.inputs["Subsurface Radius"].default_value = (1.0, 0.45, 0.25)
    bsdf.inputs["Subsurface Scale"].default_value = 0.012
    bsdf.inputs["Specular IOR Level"].default_value = 0.5
    bsdf.inputs["Coat Weight"].default_value = 1.0
    b.put(bsdf.inputs["Coat Roughness"], b.add(LOOK["sphere_coat_rough"], b.mul(b.math("SUBTRACT", b.noise(p, 30.0, 3.0), 0.5), 0.024), b.mul(pin, 0.25)))
    bsdf.inputs["Coat IOR"].default_value = 1.52
    bsdf.inputs["Coat Tint"].default_value = (1.0, 0.93, 0.85, 1.0)
    # casca de laranja (celulas de ~1 cm) + aneis de torno quase invisiveis: entortam a janela
    peel = b.noise(p, 60.0, 3.0, 0.55)
    rings = b.mul(b.math("SINE", b.mul(pz, 2.0 * math.pi / 0.021)), b.remap(b.noise(p, 4.0, 2.0), 0.3, 0.7, 0.0, 0.35))
    bump = b.node("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.07
    bump.inputs["Distance"].default_value = 0.0008
    b.put(bump.inputs["Height"], b.add(peel, b.mul(rings, 0.25), b.mul(pin, -0.6)))
    b.links.new(bump.outputs[0], bsdf.inputs["Coat Normal"])
    return m


def mat_bronze():
    """Faixa de bronze patinado, escovada em circulo (so a estria anisotropica brilha)."""
    m = bpy.data.materials.new("bronze_escovado")
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    b = NB(nt)
    out = b.node("ShaderNodeOutputMaterial")
    met = b.node("ShaderNodeBsdfMetallic", fresnel_type="F82")
    nt.links.new(met.outputs[0], out.inputs["Surface"])
    p = b.node("ShaderNodeTexCoord").outputs["Object"]
    x, y, z = b.sep(p)
    rr = b.math("SQRT", b.add(b.mul(x, x), b.mul(z, z)))
    ang = b.math("ARCTAN2", z, x)
    cc = b.node("ShaderNodeCombineXYZ")
    b.put(cc.inputs[0], b.mul(rr, 260.0))
    b.put(cc.inputs[1], b.mul(ang, 2.0))
    b.put(cc.inputs[2], b.mul(y, 260.0))
    brush = b.noise(cc.outputs[0], 1.0, 3.0, 0.6)
    col = b.mixc(b.noise(p, 0.35, 3.0, 0.55), hexlin("#6B4A33"), hexlin("#7E5B3F"))
    pat = b.sstep(b.noise(b.vadd(p, (5.0, 0.0, 9.0)), 0.5, 3.0), 0.50, 0.68)
    col = b.mixc(b.mul(pat, 0.55), col, hexlin("#3E2C20"))
    b.put(met.inputs["Base Color"], col)
    met.inputs["Edge Tint"].default_value = hexlin("#F2D2A8")
    b.put(met.inputs["Roughness"], b.add(0.22, b.mul(b.math("SUBTRACT", brush, 0.5), 0.10), b.mul(pat, 0.14)))
    met.inputs["Anisotropy"].default_value = 0.78
    tg = b.node("ShaderNodeTangent", direction_type="RADIAL", axis="Y")
    nt.links.new(tg.outputs[0], met.inputs["Tangent"])
    return m


FLOOR_POLISH = (-1.5, 6.0)   # x (m) onde o chao passa de levigado a polido
FLOOR_ROUGH = (0.62, 0.30)


def mat_floor():
    """Basalto levigado: preto quente (s <= 0,35), manchas de polimento, grao que quebra faixas."""
    m, b, bsdf, out = new_material("basalto_levigado")
    p = b.node("ShaderNodeTexCoord").outputs["Object"]
    col = b.cmul(hexlin(LOOK["floor"]), b.remap(b.noise(p, 0.35, 3.0, 0.55), 0.3, 0.7, 0.88, 1.08))
    col = b.cmul(col, b.remap(b.noise(p, 2.6, 3.0, 0.55), 0.3, 0.7, 0.93, 1.06))
    col = b.cmul(col, b.remap(b.noise(p, 70.0, 2.0, 0.5), 0.3, 0.7, 0.95, 1.05))
    vc = b.voronoi(p, 160.0)
    cry = b.mul(b.math("LESS_THAN", b.sepc(vc.outputs["Color"])[0], 0.05), b.math("LESS_THAN", vc.outputs["Distance"], 0.2))
    col = b.mixc(b.mul(cry, 0.6), col, hexlin("#3A3229"))
    b.put(bsdf.inputs["Base Color"], col)
    px_, py_, pz_ = b.sep(p)
    polish = b.sstep(px_, FLOOR_POLISH[0], FLOOR_POLISH[1])  # a direita (sob a poca) mais polido
    b.put(bsdf.inputs["Roughness"], b.add(b.remap(polish, 0.0, 1.0, FLOOR_ROUGH[0], FLOOR_ROUGH[1]),
                                          b.mul(b.math("SUBTRACT", b.noise(p, 1.2, 3.0), 0.5), 0.14)))
    bsdf.inputs["Specular IOR Level"].default_value = 0.5
    bump = b.node("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.025
    bump.inputs["Distance"].default_value = 0.002
    b.put(bump.inputs["Height"], b.noise(p, 25.0, 3.0, 0.55))
    b.links.new(bump.outputs[0], bsdf.inputs["Normal"])
    return m


# ----------------------------------------------------------------------------- mundo
def build_world(fog_lin):
    w = bpy.data.worlds.new("galeria")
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
    # galeria escura quente: horizonte baixo, mais forte a direita (o que o esmalte e o chao refletem)
    gel = b.math("EXPONENT", b.mul(b.math("POWER", b.math("DIVIDE", b.math("SUBTRACT", el, -0.02), 0.12), 2.0), -0.5))
    gaz = b.sstep(az, -0.45, 0.55)
    glow = b.mul(gel, b.add(0.08, b.mul(gaz, 0.92)))
    base = hexlin("#0B0907")
    env = b.node("ShaderNodeMix", data_type="RGBA", blend_type="ADD", clamp_factor=False)
    b.put(env.inputs[0], b.mul(glow, WORLD_GLOW))
    env.inputs[6].default_value = (base[0] * 0.35, base[1] * 0.35, base[2] * 0.35, 1.0)
    env.inputs[7].default_value = hexlin("#4A3A2C")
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


WORLD_GLOW = 12.0


# ----------------------------------------------------------------------------- luzes
def make_light(name, kind, loc, aim, power, kelvin=None, color=None, size=(1.0, 1.0), spread_deg=None,
               shape="RECTANGLE", soft=0.0, spot=None, spec=1.0, diff=1.0):
    L = bpy.data.lights.new(name, kind)
    L.energy = power
    if kelvin:
        L.use_temperature = True
        L.temperature = kelvin
    if color is not None:
        L.color = color[:3]
    if kind == "AREA":
        L.shape = shape
        L.size, L.size_y = size
        if spread_deg:
            L.spread = math.radians(spread_deg)
    elif kind in ("POINT", "SPOT"):
        L.shadow_soft_size = soft
        if kind == "SPOT":
            L.spot_size = math.radians(spot[0])
            L.spot_blend = spot[1]
    L.specular_factor = spec
    L.diffuse_factor = diff
    ob = link(bpy.data.objects.new(name, L))
    ob.location = loc
    ob.rotation_euler = (Vector(aim) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    ob.visible_camera = False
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


# o rig de estudio no plano de referencia (marca inteira a 9 m, centro CENTER9). Cada peca recebe
# uma copia escalada por k = distancia/9 em torno do olho: posicao e tamanho x k, potencia x k^2.
# (nome, tamanho m, deslocamento a partir do centro, mira a partir do centro, W, K, cor, spread)
RIG = [
    # key: spot alto a direita, mirado ALEM da marca -> a marca fica na queda do feixe
    dict(nm="key", kind="SPOT", O=(3.4, -3.4, 4.4), A=(1.1, 0.0, 1.0), P=1500.0, K=4300, spot=(58.0, 0.85), soft=0.45),
    # fio de cima: alto e atras -> meia-direcao cai no chanfro superior (28 graus da vertical)
    dict(nm="rim", kind="AREA", O=(0.8, 4.0, 6.0), A=(0.0, 0.0, 0.0), P=680.0, K=4600, size=(6.0, 0.35), spread=120.0),
    # fio lateral direito (do lado esquerdo, nada)
    dict(nm="rimr", kind="AREA", O=(6.0, 4.0, 0.8), A=(0.0, 0.0, 0.0), P=440.0, K=4600, size=(0.35, 6.0), spread=120.0),
    # kicker baixo na frente: o fio da aresta de baixo
    dict(nm="kick", kind="AREA", O=(0.6, -6.0, -3.0), A=(0.0, 0.0, 0.0), P=90.0, K=4200, size=(6.0, 0.18), spread=120.0),
    # rebatimento osso (substitui o fill): tira a lateral do preto sem acender a esquerda
    dict(nm="fill", kind="AREA", O=(5.6, -6.0, -2.2), A=(0.0, 0.0, 0.0), P=40.0, color="#E9DFCF", size=(5.0, 3.0), spread=180.0),
]
RIG_GAIN = {}  # ganho por (alvo, luz) para afinar sem quebrar a anamorfose


def rig(target, k, spec=None, gain=None, noglossy=()):
    obs = []
    for d in RIG:
        nm = d["nm"]
        g = (gain or {}).get(nm, 1.0)
        if g <= 0.0:
            continue
        loc = (CENTER9 + Vector(d["O"])) * k
        aim = (CENTER9 + Vector(d["A"])) * k
        colh = d.get("color")
        size = d.get("size", (1.0, 1.0))
        ob = make_light("%s_%s" % (nm, target.name), d["kind"], loc, aim, d["P"] * k * k * g, kelvin=d.get("K"),
                        color=hexlin(colh) if colh else None, size=(size[0] * k, size[1] * k),
                        spread_deg=d.get("spread"), soft=d.get("soft", 0.0) * k, spot=d.get("spot"))
        if nm in noglossy:
            ob.visible_glossy = False
        light_link(ob, [target], [target])
        obs.append(ob)
    return obs


def emissive_card(name, center, target, w, h, strength, color_hex, roll_deg, profile, feather=0.14, axis="u"):
    """Plano emissivo (o 'desenho' do reflexo): degrade no lado longo, bordas com feather.

    So aparece no glossy (camera, difuso e sombra desligados) e so para quem estiver ligado a ele.
    """
    me = bpy.data.meshes.new(name)
    me.from_pydata([(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new(name="UVMap")
    for i, li in enumerate(me.loops):
        uv.data[i].uv = [(0, 0), (1, 0), (1, 1), (0, 1)][li.vertex_index]
    ob = link(bpy.data.objects.new(name, me))
    ob.location = center
    q = (Vector(target) - Vector(center)).to_track_quat("Z", "Y")
    ob.rotation_euler = (q.to_matrix() @ Matrix.Rotation(math.radians(roll_deg), 3, "Z")).to_euler()
    m = bpy.data.materials.new(name + "_emit")
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    b = NB(nt)
    out = b.node("ShaderNodeOutputMaterial")
    em = b.node("ShaderNodeEmission")
    # transparente + emissivo: para quem nao esta ligado ao cartao ele nao existe (sem isso o
    # cartao mais perto do olho tapa, preto, o reflexo de todos os outros: as copias escaladas
    # ficam quase coplanares atras da camera)
    tr = b.node("ShaderNodeBsdfTransparent")
    add = b.node("ShaderNodeAddShader")
    nt.links.new(tr.outputs[0], add.inputs[0])
    nt.links.new(em.outputs[0], add.inputs[1])
    nt.links.new(add.outputs[0], out.inputs["Surface"])
    uvn = b.node("ShaderNodeUVMap")
    uu, vv, _ = b.sep(uvn.outputs["UV"])
    edge_u = b.mul(b.sstep(uu, 0.0, feather), b.math("SUBTRACT", 1.0, b.sstep(uu, 1.0 - feather, 1.0)))
    edge_v = b.mul(b.sstep(vv, 0.0, feather * 1.6), b.math("SUBTRACT", 1.0, b.sstep(vv, 1.0 - feather * 1.6, 1.0)))
    prof = b.ramp(uu if axis == "u" else vv, [(0.0, (profile[0],) * 3 + (1.0,)), (0.42, (profile[1],) * 3 + (1.0,)), (1.0, (profile[2],) * 3 + (1.0,))], "EASE")
    lum_ = b.mul(b.mul(edge_u, edge_v), b.sepc(prof)[0])
    b.put(em.inputs["Strength"], b.mul(lum_, strength))
    em.inputs["Color"].default_value = hexlin(color_hex)
    me.materials.append(m)
    ob.visible_camera = False
    ob.visible_diffuse = False
    ob.visible_shadow = False
    ob.visible_transmission = False
    ob["role"] = "CARD"
    return ob


# ----------------------------------------------------------------------------- AgX (OCIO)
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


HALO = (0.66, 0.50, 0.17, (11.0, 7.5, 4.0))  # centro x, y, sigma, cor somada (8 bit)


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
    # luz da poca e dos spots espalhada no ar atras da marca: ~+1 stop no centro, nada nos cantos
    i = (np.arange(res) + 0.5) / res
    fx, fy = np.meshgrid(i, i)
    halo = np.exp(-0.5 * (((fx - HALO[0]) / HALO[2]) ** 2 + ((fy - HALO[1]) / (HALO[2] * 1.15)) ** 2))
    col = col + halo[..., None] * (np.array(HALO[3]) / 255.0)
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
RING_HL_PASS = 0.45  # quanto da nevoa a estria do bronze atravessa (0 = nevoa inteira)


def rl_out(rl, *names):
    for nm in names:
        if nm in rl.outputs:
            return rl.outputs[nm]
    raise KeyError("saida nao encontrada %s em %s" % (names, [s.name for s in rl.outputs]))


def build_compositor(scene, fog_img, vig_img, exposure):
    ng = bpy.data.node_groups.new("C_v2_compositor", "CompositorNodeTree")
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
    c.points.new(0.20, 0.180)
    c.points.new(0.72, 0.765)
    cm.update()
    b.links.new(agx.outputs[0], curve.inputs["Image"])
    # nevoa: a estria do bronze (so o especular) atravessa parte da nevoa; o corpo nao
    idm = b.node("CompositorNodeIDMask")
    b.links.new(rl_out(rl, "IndexOB", "Object Index", "Index OB"), idm.inputs["ID value"])
    idm.inputs["Index"].default_value = PASS["ring"]
    try:
        idm.inputs["Anti-Alias"].default_value = True
    except (KeyError, TypeError):
        pass
    bw = b.node("CompositorNodeRGBToBW")
    b.links.new(curve.outputs[0], bw.inputs[0])
    hl = b.sstep(bw.outputs[0], 0.13, 0.42)
    cut = b.math("SUBTRACT", 1.0, b.mul(b.mul(idm.outputs[0], hl), RING_HL_PASS))
    mist = b.mul(rl_out(rl, "Mist"), cut)
    fog = b.node("CompositorNodeImage")
    fog.image = fog_img
    mix = b.node("ShaderNodeMix", data_type="RGBA", blend_type="MIX", clamp_factor=True)
    b.links.new(mist, mix.inputs[0])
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



# ----------------------------------------------------------------------------- cena
HORIZON_CARD = 0.0
HORIZON_STRIP = {"center": (6.0, -30.0, -4.6), "size": (110.0, 1.6), "strength": 9.0, "color": "#F2D2B0",
                 "profile": (0.0, 1.0, 0.0)}
FLOOR_AMB = 4000.0
BLOCK_CARD = {"center": (0.25, -1.5, 0.25), "size": (11.0, 0.8), "strength": 6.2, "roll": 45.0,
              "profile": (0.0, 1.0, 0.25), "color": "#FFE6CC", "feather": 0.10, "axis": "v"}
SPHERE_CARD = {"dist": 3.2, "dir": (0.476, -0.714, 0.516), "size": (5.0, 2.6), "strength": 160.0, "roll": 16.0,
               "profile": (0.0, 1.0, 0.35), "color": "#FFE6CC"}
RING_CARD = {"center": (24.0, -40.0, 30.0), "size": (26.0, 3.0), "strength": 30.0, "roll": -12.0,
             "profile": (0.15, 1.0, 0.2), "color": "#FFE2C4"}
POOL = {"loc": (10.5, 24.0, 14.0), "aim": (5.6, 31.0), "power": 52000.0, "size_deg": 30.0, "blend": 0.6,
        "soft": 1.2, "kelvin": 5600}
EXPOSURE = 0.40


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
    cy.max_bounces = 8
    cy.diffuse_bounces = 3
    cy.glossy_bounces = 4
    cy.transmission_bounces = 2
    cy.transparent_max_bounces = 24
    cy.volume_bounces = 0
    cy.sample_clamp_indirect = 6.0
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
    vl = scene.view_layers[0]
    vl.use_pass_mist = True
    vl.use_pass_object_index = True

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
    r_dot = DIST["dot"] * math.sin(math.atan(5.5 * S9 / 9.0))
    sphere = build_sphere(mat_sphere(r_dot))
    ring = build_ring(mat_bronze())
    floor = build_floor(mat_floor())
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

    # --- luz: o mesmo rig para todas as pecas, escalado pela distancia (anamorfose da luz)
    for ob in blocks:
        rig(ob, ob["distance_m"] / 9.0, gain=RIG_GAIN.get("block"))
    rig(sphere, 1.0, gain=RIG_GAIN.get("dot", {"key": 0.8}), noglossy=("key", "kick", "fill", "rimr"))
    # o "desenho" da taipa polida: um cartao por bloco, escalado como o bloco -> no alinhamento o
    # reflexo corre continuo pela marca inteira, como se fosse uma peca so; fora dele, se parte
    bc = BLOCK_CARD
    for ob in blocks:
        k = ob["distance_m"] / 9.0
        c = Vector(bc["center"]) * k
        bcard = emissive_card("cartao_" + ob.name, c, c + Vector((0.0, 1.0, 0.0)), bc["size"][0] * k, bc["size"][1] * k,
                              bc["strength"], bc["color"], bc["roll"], bc["profile"], feather=bc["feather"], axis=bc["axis"])
        light_link(bcard, [ob])
    if HORIZON_CARD > 0:
      hz = emissive_card("chao_no_esmalte", (1.5, 3.0, FLOOR_Z + 0.01), (1.5, 3.0, 10.0), 26.0, 18.0,
                       HORIZON_CARD, "#E8C9A8", 0.0, (0.6, 1.0, 0.25), feather=0.35)
      light_link(hz, [sphere])
    rig(ring, DIST["ring"] / 9.0, gain=RIG_GAIN.get("ring"))
    # o "desenho" do esmalte: cartao com degrade no angulo de espelho da esfera
    sc = SPHERE_CARD
    cpos = Vector((0.0, DIST["dot"], 0.0)) + Vector(sc["dir"]).normalized() * sc["dist"]
    card = emissive_card("cartao_esfera", cpos, (0.0, DIST["dot"], 0.0), sc["size"][0], sc["size"][1],
                         sc["strength"], sc["color"], sc["roll"], sc["profile"], feather=0.06)
    light_link(card, [sphere])
    hc = HORIZON_STRIP
    hstrip = emissive_card("horizonte_esfera", hc["center"], (hc["center"][0], 9.0, hc["center"][2]), hc["size"][0], hc["size"][1],
                           hc["strength"], hc["color"], 0.0, hc["profile"], feather=0.2, axis="v")
    light_link(hstrip, [sphere])
    rc = RING_CARD
    rcard = emissive_card("cartao_aro", rc["center"], (0.0, DIST["ring"], 0.0), rc["size"][0], rc["size"][1],
                          rc["strength"], rc["color"], rc["roll"], rc["profile"])
    light_link(rcard, [ring])
    # a poca de luz no chao: spot alto a direita; os blocos e o aro projetam sombra macia
    pl = POOL
    pool = make_light("poca", "SPOT", pl["loc"], (pl["aim"][0], pl["aim"][1], FLOOR_Z), pl["power"],
                      kelvin=pl["kelvin"], soft=pl["soft"], spot=(pl["size_deg"], pl["blend"]))
    light_link(pool, [floor])
    # ambiente do chao: o basalto fora da poca fica em #120E0A, nunca preto
    amb = make_light("chao_ambiente", "AREA", (0.0, 40.0, 30.0), (0.0, 40.0, FLOOR_Z), FLOOR_AMB, kelvin=5600,
                     size=(80.0, 80.0))
    amb.data.shadow_soft_size = 0.0
    light_link(amb, [floor])

    exposure = args.exposure if args.exposure is not None else EXPOSURE
    fog_img = np_to_image("fog_plate", fog_plate(args.res, rot))
    vig_img = np_to_image("vignette", np.repeat(vignette(args.res)[..., None], 3, axis=2))
    build_compositor(scene, fog_img, vig_img, exposure)
    return {"geometry_s": round(t_geo, 2), "verts": counts, "eye": list(eye), "focus_m": focus,
            "fstop": fstop, "path_out": out, "fog_lin": fog_lin, "exposure": exposure, "floor_z": FLOOR_Z,
            "bevel_m": {ob.name: round(ob["bevel_m"], 4) for ob in blocks}}


def main():
    args = parse_args()
    apply_sets(args.set)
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
        if args.login:
            compose_login(args.out, os.path.abspath(args.login))
        if args.overlay:
            overlay_svg(args.out, os.path.abspath(args.overlay))
    rec = os.path.splitext(args.out)[0] + ".json"
    with open(rec, "w", encoding="utf-8") as fh:
        json.dump(info, fh, indent=2)
    print("PRANCHA_C_V2", json.dumps(info))


if __name__ == "__main__":
    main()
