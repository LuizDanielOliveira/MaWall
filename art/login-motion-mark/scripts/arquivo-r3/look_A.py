"""look_A.py - lookdev do conceito A (Giro), RODADA 3. Modulo reutilizavel: prancha (prancha_A_v3.py) e filme.

Tudo o que e "look" mora aqui: materiais, luzes (com light linking), mundo, chao, perfil do ponto
(P0-1 e decisao de lookdev), configuracao do Cycles/AgX e o grading (numpy). A geometria das
estacoes e do anel continua em prancha_A_v3.py (build_station_mesh / build_ring_mesh), que pode ser
importado sem rodar nada (main() so roda como script).

=====================================================================================================
INTERFACE (estavel - o encanamento do filme em scripts/film/ importa isto)
=====================================================================================================
    import look_A
    dot_me = look_A.build_dot_mesh("a")                 # malha do ponto (perfil escolhido no trio)
    look   = look_A.apply_look(scene, objs, cfg=None)   # materiais, luzes, mundo, chao, pass_index
    look_A.drive(look, open_frac, breath)               # por quadro: lanterna, vazamento, emissao do ponto
    look_A.configure_render(scene, res, samples)        # Cycles OPTIX + OIDN, AgX MHC, exposicao
    rgb8 = look_A.grade_srgb(rgb)                       # grading numpy no PNG do AgX (float 0..1, HxWx3)

objs (dict) que apply_look espera:
    "stations": {"tl": Object, "tr": Object, "br": Object, "bl": Object}
        tl = salao (esmaltado, opac. 1)   tr = cozinha (cru, .72)
        br = entrega (esmaltado, opac. 1) bl = caixa (cru, .72)
        - gemeos de 180 graus COMPARTILHAM a malha (tl/br uma malha, tr/bl outra); texturas em
          coordenadas de OBJETO e nenhum aleatorio por objeto -> quadro 541 == quadro 1.
        - cada malha precisa dos atributos de ponto FLOAT "edge_d" e "notch_d" (cm), como os que
          prancha_A_v3.build_station_mesh() grava; origem do objeto = centro da marca em repouso, z=0.
    "rings":  {"tl": Object, ...}   quartos do anel de bronze (filhos das estacoes)
    "dot":    Object                ponto_mesa (malha de build_dot_mesh), parado na origem
    "camera": Object                (so para referencia; o cartao e calculado da POSE DE REPOUSO)
    "floor":  Object ou None        se None, apply_look cria o plano "basalto" 8 x 8 m
    "rest":   dict opcional {"cam_az", "cam_el" (radianos), "target"}: pose de repouso da camera para
              posicionar o cartao no angulo de espelho (sem ele: camera_pose(0, el_base), az -90, el 64)
Devolve tambem "grade" (parametros com os nomes do scripts/film/grade.py: look, exposure, left_ev,
corner_ev, desat, desat_below, floor_hex) e "notes".

O que apply_look grava:
    pass_index: 0 chao, 1 tl, 2 tr, 3 br, 4 bl, 5 anel, 6 ponto (o medidor medir_A_v3.py depende disso)
    Luzes (nomes fixos; o filme so anima energia de "lanterna", "lanterna_vazamento" e o no
    "lanterna_forca" do material do ponto, via drive(); todo o resto e fixo no mundo):
        key_claraboia            area 0,9x0,6, az 70, el 50, spread 60, 4000 K, SO DIFUSO -> estacoes + ponto
        key_claraboia_brilho_cru o mesmo key, SO GLOSSY                              -> so as cruas (lustro)
            (a 70 graus o reflexo do key caia no angulo de espelho dos topos e lavava o esmalte de rosa)
        key_bronze               mesma posicao, 1,4x1,0 m (P1-7)                     -> aneis
        key_pedra                spot no eixo do key (sombra longa na pedra)         -> chao
        poca_spot                spot de galeria 30 graus, raio 0,15, so difuso      -> chao
        pedra_ambiente           area 1,5x1,5 baixa a direita, so difusa (degrade)   -> chao
        recorte_baixo            area 2,0x0,08 atras, 4200 K, so glossy              -> estacoes, aneis, ponto
        kicker_frontal           area 0,8x0,04 frente baixa, so glossy               -> idem
        fio_lateral_dir          area vertical a direita, so glossy                  -> idem
        rebatimento_osso         area osso frente-direita, so difuso                 -> idem
        rebatimento_cru          area quente frente-esquerda, so difuso              -> so as cruas (P0-3)
        preenche_esmalte         area 2400 K frente-direita, so difuso               -> so os esmaltados
            (rebatedor dourado: o key da 1,28x mais luz no topo do salao que no da entrega; iguala o par)
        cartao_faixa             MALHA emissiva 1,2x0,35 girada 45 graus no angulo de espelho do centro
                                 da marca na pose de REPOUSO (fixa no mundo)  -> esmaltados + ponto
        cartao_macio             malha emissiva grande e fraca (desligada na rodada 3) -> esmaltados + ponto
        faixa_bronze             malha emissiva estreita                     -> aneis
        lanterna                 ponto dentro do ponto (0,0,2,2 cm) -> recebe e bloqueia: estacoes + aneis
                                 (o ponto NAO bloqueia: a luz atravessa a casca e acende as faces internas)
        lanterna_vazamento       ponto baixo, perfil de luminaria -> recebe: chao; bloqueia: estacoes + aneis
    Colecoes de light linking: criadas em bpy.data (nao ligadas a cena), nomes em look["collections"].
    Mundo: "mundo" #0B0907 (o negativo que o esmalte reflete).

Por quadro (filme): drive(look, open_frac, breath) com open_frac = soma dos afastamentos / (4 x 3,5 cm)
e breath = respiracao da lanterna (1 +- 0,10). Formulas do P2-9 (teto de calma):
    lanterna = K_lan x (0,45 + 0,5 x aberto) x breath
    vazamento = K_leak x (0,30 + 0,25 x aberto) x breath
Keyframes no filme (LINEAR), depois de drive() em cada quadro:
    look["lights"]["lantern"].data.keyframe_insert("energy", frame=f)
    look["lights"]["leak"].data.keyframe_insert("energy", frame=f)
    look["dot_emission_node"].outputs[0].keyframe_insert("default_value", frame=f)   # 0 com emit=0
Grading: grade_srgb() trabalha no PNG do AgX (display-referred, 16 bits do Cycles lido como float);
quantize8(rgb, seed) faz o dither de 1 LSB com semente fixa e nunca desce de #120E0A. No filme, aplicar
os dois em todo quadro com a MESMA semente (o dither nao ferve entre quadros).
Medicao nos quadros de revisao: prancha_A_v3.render_mask() + screen_meta() + save_mask_npz() gravam o
.mask.npz; medir_A_v3.measure(png, npz) devolve as checagens do 06 sec. 3 (ver o topo do medidor).
Smoke test (rodada 3): construir uma vez + drive() + keyframes nos quadros 1/181/293/541 roda sem erro;
energias da lanterna 0,225 -> 0,473 -> 0,508 -> 0,225 e do vazamento 3,3 -> 6,03 -> 6,47 -> 3,3.
"""
import math
import os
import sys

import numpy as np

try:
    import bpy
    from mathutils import Quaternion, Vector
except ImportError:  # grade_srgb e utilitarios de cor funcionam fora do Blender
    bpy = None

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import markgeo  # noqa: E402

CM = 0.01
H_ST = 3.5          # cm, altura das estacoes
RING_R0, RING_R1 = 10.75, 12.25
IDX = {"floor": 0, "tl": 1, "tr": 2, "br": 3, "bl": 4, "ring": 5, "dot": 6}
GLAZED = {"tl": True, "tr": False, "br": True, "bl": False}
CAM_TGT_Z = H_ST * CM
DOT_R = 5.5          # raio do circulo do SVG (na base do ponto)

# --------------------------------------------------------------------------------------------- calibracao
# Valores finais da rodada 3 (medidos pela regua do 06 sec. 3). cfg em apply_look sobrepoe qualquer chave.
DEFAULTS = {
    # ponto (P0-1): variante do perfil escolhida no trio (render/A-v3/trio-*, prancha/A-v3-ponto-trio.png)
    "dot": "a", "dot_ior": 1.47, "dot_break": 0.22, "groove_d": 0.00025,
    # key "claraboia" (P0-3: az 51 -> 70); difuso em toda a ceramica, especular so nas cruas
    "key": 0.76, "key_power": 3.6, "key_az": 70.0, "key_el": 50.0, "key_dist": 1.108,
    "kax": 0.02, "kay": 0.02, "spread": 60.0, "ktemp": 4000.0, "key_spec": 1.0,
    "ringkey": 1.0, "ringkey_power": 5.5, "ringkey_w": 1.4, "ringkey_h": 1.0,       # P1-7: 1,4 x 1,0 m
    "floorkey": 1.0, "floorkey_power": 4.5, "fax": -0.04, "fay": -0.03, "fcone": 27.0, "fk_temp": 4000.0,
    # pedra (P1-6): poca de galeria de 30 graus com borda definida e macia, so difusa; ambiente da pedra
    "pool": 1.0, "pool_power": 11.5, "pcone": 30.0, "pblend": 0.30, "pradius": 0.15, "pool_temp": 4200.0,
    "pool_az": 55.0, "pool_el": 76.0, "pool_dist": 0.95, "pax": 0.01, "pay": 0.02, "pool_glossy": 0,
    "amb": 1.0, "amb_power": 36.0, "amb_x": 1.2, "amb_y": 0.3, "amb_z": 1.0, "amb_w": 1.5, "amb_temp": 4800.0,
    # fios (P1-5): recorte 2,0 x 0,08 so glossy, kicker +1 EV e mais, fio lateral direito
    "rim": 1.0, "rim_power": 60.0, "rim_w": 2.0, "rim_h": 0.08,
    "kick": 1.0, "kick_power": 34.0,
    "side": 1.0, "side_power": 12.0,
    "bounce": 1.0, "bounce_power": 16.0,
    "bounce_raw": 1.0, "bounce_raw_power": 13.0, "braw_col": "#ECC6A2",
    "fill_glz": 9.0, "fg_temp": 2400.0, "fg_x": 0.7, "fg_y": -0.9, "fg_z": 0.6,
    # cartao (P0-2): tira 1,2 x 0,35 a 45 graus no angulo de espelho do centro da marca; degrade com borda
    # definida (subida em 6 %), patamar curto, queda em 18 % ate a cauda (0,04) e feather de 15 %
    # integracao do filme (08/10): card_power 24,4 -> 24,0 junto com craq 0 (abaixo); o pico da faixa voltou a 0,618
    "card": 1.0, "card_power": 24.0, "card_col": "#FFE6CC", "card_w": 1.2, "card_h": 0.35, "croll": 45.0,
    "coff": 0.144, "cpeak": 0.06, "cplat": 0.02, "cfall": 0.18, "clo": 0.04, "cfeather": 0.15,
    "soft": 1.0, "soft_power": 0.0,
    "strip": 1.0, "strip_power": 8.0,
    # lanterna (P0-4 -1 EV nas faces internas, P2-9 formulas)
    "lan": 1.0, "lan_k": 0.5, "leak": 1.0, "leakk": 11.0, "emit": 0.0,
    "world": 1.0,
    # materiais
    # craq = relevo do craquele no VERNIZ (coat normal). Integracao do filme (08/10): 0,03 -> 0. O craquele de
    # verdade e uma rede de trincas DENTRO do esmalte, sob uma superficie lisa: ele aparece na cor (mantida, 10 %),
    # nao no reflexo. Em relevo, cada aresta de celula quebrava a faixa do cartao em veios brancos ("papel-aluminio
    # amassado" no SF1). Medido no SF1 1440/256: regua 22/27 -> 23/27 (P1-5d passa: 0,19 %), pico da faixa 0,618,
    # ancora dE 3,49; em movimento a casca continua presa a peca (residuo compensado 25 % do sinal; craq 0,02 = 0,03).
    "glz_lo": "#9A211B", "glz_hi": "#A2231D", "glz_sss": 0.04, "peel": 0.22, "craq": 0.0,
    "raw_lo": "#5A2624", "raw_hi": "#662E2B", "raw_sheen": 0.20, "raw_rough": 0.68, "scr_lo": 0.60, "scr_rough": 0.52,
    "bronze_lo": "#4A3424", "bronze_hi": "#2C241B", "bronze_rough": 0.35,
    "floor_lo": "#1F1C19", "floor_hi": "#2B2723", "fgrain": 1.0, "fgrain2": 0.3, "fsgrain": 0.7, "frgrain": 0.45,
    "fbump": 0.2, "fspeck": 0.7, "fspec": 0.40,
    "exposure": 0.0, "look": "AgX - Medium High Contrast",
}


def cfg_merge(cfg=None):
    c = dict(DEFAULTS)
    if cfg:
        c.update({k: v for k, v in cfg.items() if v is not None})
    return c


# --------------------------------------------------------------------------------------------- cor
LUMW = np.array([0.2126, 0.7152, 0.0722])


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


# --------------------------------------------------------------------------------------------- camera (pose canonica)
def camera_pose(dev, el_base=64.0):
    """Respiracao de 18 s do 01 sec. 1 A: orbita 5 graus, -4 graus de elevacao, -8 cm. dev 0 = repouso."""
    az = math.radians(-90.0 - 5.0 * dev)
    el = math.radians(el_base - 4.0 * dev)
    dist = 2.2 - 0.08 * dev
    return az, el, dist


def sph(az, el, d, tgt=(0.0, 0.0, 0.0)):
    return Vector(tgt) + d * Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)))


# --------------------------------------------------------------------------------------------- imagens geradas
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


def svg2w(x, y):
    return ((x - 24.0) * CM, -(y - 24.0) * CM)


def seg_dist(px, py, segs):
    ax, ay, bx, by = segs[:, 0], segs[:, 1], segs[:, 2], segs[:, 3]
    vx, vy = bx - ax, by - ay
    L = np.maximum(vx * vx + vy * vy, 1e-12)
    t = ((px[:, None] - ax) * vx + (py[:, None] - ay) * vy) / L
    t = np.clip(t, 0.0, 1.0)
    qx, qy = ax + t * vx, ay + t * vy
    return np.sqrt((px[:, None] - qx) ** 2 + (py[:, None] - qy) ** 2).min(axis=1)


def _image(name, arr):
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
    return _image("stamp_mark", blur(arr, 1.6))


SDF_WIN = {"tl": (-0.175, 0.040), "tr": (0.035, 0.035)}
SDF_SIZE = 0.14
SDF_PATH = {"tl": "corner_tl", "tr": "corner_tr"}


def make_sdf_image(key):
    S = 384
    pts = markgeo.outline(markgeo.PATHS[SDF_PATH[key]][0], seg_big=64, seg_small=16)[0]
    P = np.array([svg2w(x, y) for x, y in pts]) / CM
    X0, Y0 = SDF_WIN[key]
    xs = (X0 + (np.arange(S) + 0.5) / S * SDF_SIZE) / CM
    ys = (Y0 + (np.arange(S) + 0.5) / S * SDF_SIZE) / CM
    GX, GY = np.meshgrid(xs, ys)
    segs = np.hstack([P, np.roll(P, -1, axis=0)])
    d = seg_dist(GX.ravel(), GY.ravel(), segs).reshape(S, S)
    inside = raster_polys([P.tolist()], xs[0] - 0.5 * (xs[1] - xs[0]), xs[-1] + 0.5 * (xs[1] - xs[0]),
                          ys[0] - 0.5 * (ys[1] - ys[0]), ys[-1] + 0.5 * (ys[1] - ys[0]), S, S, ss=1) > 0.5
    return _image("sdf_" + key, np.where(inside, d, -d).astype(np.float32))


FP_HALF = 0.24


def make_footprint_image():
    S = 1024
    mask = np.zeros((S, S))
    for key in ("corner_tl", "corner_tr", "corner_br", "corner_bl"):
        pts = [svg2w(x, y) for x, y in markgeo.outline(markgeo.PATHS[key][0])[0]]
        mask = np.maximum(mask, raster_polys([pts], -FP_HALF, FP_HALF, -FP_HALF, FP_HALF, S, S, ss=2))
    soft = blur(mask, 1.3)
    halo = np.clip(blur(mask, 9.0) - mask, 0, 1)
    return _image("footprints", np.clip(soft, 0, 1)), _image("footprint_halo", np.clip(halo * 2.0, 0, 1))


# --------------------------------------------------------------------------------------------- construtor de nos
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

    def gray(self, f):
        """fator escalar -> cor cinza (para multiplicar valor)"""
        n = self.node("ShaderNodeCombineColor")
        self.set(n.inputs[0], f)
        self.set(n.inputs[1], f)
        self.set(n.inputs[2], f)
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

    def image(self, img, vec, interp="Cubic", ext="CLIP"):
        n = self.node("ShaderNodeTexImage", image=img, interpolation=interp, extension=ext)
        self.set(n.inputs["Vector"], vec)
        return n.outputs["Color"]

    def rgb(self, col):
        n = self.node("ShaderNodeRGB")
        n.outputs[0].default_value = col
        return n.outputs[0]

    def speck(self, vec, scale, radius, prob, channel=0, soft=0.35, rvar=0.0):
        """Pintas esparsas: celulas de Voronoi (1/scale m), raio relativo (+- rvar por celula), probabilidade."""
        v = self.voronoi(vec, scale, "F1")
        col = self.sep(v.outputs["Color"])
        r = col[channel]
        rad = radius if rvar <= 0 else self.add(radius * (1 - rvar), self.mul(col[(channel + 1) % 3], 2 * radius * rvar))
        lo = self.mul(rad, 1 - soft) if rvar > 0 else radius * (1 - soft)
        n = self.node("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP", clamp=True)
        self.set(n.inputs[0], v.outputs["Distance"])
        self.set(n.inputs[1], lo)
        self.set(n.inputs[2], rad)
        n.inputs[3].default_value = 1.0
        n.inputs[4].default_value = 0.0
        return self.mul(n.outputs[0], self.mr(r, 1.0 - prob, 1.0 - prob + 0.005, 0.0, 1.0))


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
    s = g.sep(g.image(img, g.comb(u, v, 0.0)))[0]
    near = g.mr(g.math("ABSOLUTE", g.sub(y, face_y)), 0.0004, 0.0008, 1.0, 0.0)
    return g.mul(s, near)


def pillow(g, d_in, edge_cm, width_cm):
    """Barriga da face (0..1): sobe da borda do chanfro ate o plato em ~width_cm (05 sec. 3.3)."""
    dd = g.math("MAXIMUM", g.sub(d_in, edge_cm), 0.0)
    return g.sub(1.0, g.math("EXPONENT", g.mul(dd, -2.2 / width_cm)))


# --------------------------------------------------------------------------------------------- materiais
def mat_glazed(stamp_img, sdf_img, c):
    """Salao e entrega (opac. 1): barro sob esmalte transparente claro (P0-4)."""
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
    # quebra do esmalte: ~2-2,5 mm centrais do chanfro arredondado de 3,8 mm (P0-4: >= 3 px no painel)
    brk = g.mul(g.mr(edge, 0.190, 0.235, 1.0, 0.0, smooth=True), g.mr(n_mid, 0.25, 0.75, 0.6, 1.35), clamp=True)
    foot_line = g.add(0.16, g.mul(g.sub(n_mid, 0.5), 0.10))
    foot = g.mr(g.sub(zc, foot_line), -0.025, 0.025, 1.0, 0.0, smooth=True)
    roll = g.mul(g.mr(g.sub(zc, foot_line), 0.0, 0.55, 1.0, 0.0, smooth=True), g.sub(1.0, foot))
    pool = g.mul(g.mul(g.mr(notch, 0.03, 0.45, 1.0, 0.0, smooth=True), g.sub(1.0, foot)), side)
    stamp = stamp_height(g, stamp_img, 0.09, (19.05 - 24.0) * CM, 1.75 * CM, 0.0101)
    halo = g.mul(g.mul(g.mr(d_in, 0.40, 0.95, 1.0, 0.0, smooth=True), g.mr(n_mid, 0.2, 0.8, 0.55, 1.0)), topm)
    # escorridos ao longo dos bracos (faces laterais): filetes verticais que descem do topo
    #   comprimento por filete 3-16 mm; mesmos nos dois gemeos (malha compartilhada, coords de objeto)
    pd = g.vmath("MULTIPLY", P, (260.0, 260.0, 9.0))
    dr, _ = g.noise(pd, 1.0, 1.0, 0.5)
    lane = g.mr(dr, 0.60, 0.68, 0.0, 1.0, smooth=True)
    dlen_n, _ = g.noise(g.vmath("MULTIPLY", P, (70.0, 70.0, 0.0)), 1.0, 1.0, 0.5)
    dlen = g.add(0.30, g.mul(dlen_n, 1.30))                 # cm abaixo do topo
    depth = g.sub(H_ST, zc)
    drip = g.mul(g.mul(lane, g.mr(g.sub(depth, dlen), -0.15, 0.0, 1.0, 0.0, smooth=True)), side)
    # crazing (celulas 3-7 mm, dominio torcido)
    _, warp = g.noise(P, 60.0, 2.0, 0.5)
    Pw = g.vmath("ADD", P, g.vmath("SCALE", g.vmath("SUBTRACT", warp, (0.5, 0.5, 0.5)), scale=0.006))
    vor = g.voronoi(Pw, 190.0, "DISTANCE_TO_EDGE")
    crack = g.mr(vor.outputs["Distance"], 0.0, 0.03, 1.0, 0.0, smooth=True)
    vor2 = g.voronoi(Pw, 70.0, "DISTANCE_TO_EDGE")
    crack2 = g.mr(vor2.outputs["Distance"], 0.0, 0.02, 1.0, 0.0, smooth=True)
    crack = g.math("MAXIMUM", g.mul(crack, 0.55), crack2)
    iron = g.speck(P, 95.0, 0.075, 0.30, 0)
    iron = g.add(iron, g.mul(g.speck(P, 210.0, 0.10, 0.18, 1), 0.7), clamp=True)
    pin = g.speck(P, 130.0, 0.05, 0.05, 2)
    # cor: base #8E3A22 (P0-4) +- 4 %, manchas de espessura do esmalte +- 8 % em 2-4 cm
    body = g.mixc(g.mr(n_big, 0.25, 0.75), g.rgb(hexlin(c["glz_lo"])), g.rgb(hexlin(c["glz_hi"])))
    thick, _ = g.noise(P, 30.0, 2.0, 0.5)
    body = g.mixc(1.0, body, g.gray(g.mr(thick, 0.3, 0.7, 0.92, 1.08)), blend="MULTIPLY")
    mott, _ = g.noise(P, 26.0, 3.0, 0.55)
    # variacao de cor: so valor (espessura +-8 %) e um mosqueado escuro leve; a saturacao fica estreita
    col = g.mixc(g.mr(n_cr, 0.3, 0.7, 0.0, 0.10), body, g.rgb(hexlin("#7E2E22")))
    col = g.mixc(g.mr(mott, 0.30, 0.70, 0.0, 0.25), col, g.rgb(hexlin("#6E2A20")))
    col = g.mixc(g.math("MINIMUM", g.add(g.mul(pool, 0.95), g.add(g.mul(roll, 0.45), g.add(g.mul(stamp, 0.55), g.mul(drip, 0.6)))), 1.0),
                 col, g.rgb(hexlin("#6E2412")))
    col = g.mixc(g.mul(halo, 0.45), col, g.rgb(hexlin("#B4552F")))
    col = g.mixc(g.mul(crack, 0.10), col, g.rgb(hexlin("#5A1E0C")))
    col = g.mixc(g.mul(iron, 0.85), col, g.rgb(hexlin("#3A1206")))
    col = g.mixc(g.mul(pin, 0.8), col, g.rgb(hexlin("#2A0E06")))
    col = g.mixc(brk, col, g.rgb(hexlin("#C98A63")))
    col = g.mixc(foot, col, g.rgb(hexlin("#6E4535")))
    rough = g.mixf(brk, 0.45, 0.55)
    rough = g.mixf(foot, rough, 0.80)
    coat = g.mul(g.sub(1.0, g.mul(brk, 0.75)), g.sub(1.0, foot))
    n_cv, _ = g.noise(P, 40.0, 1.0, 0.5)
    coat_r = g.add(0.05, g.add(g.mul(g.sub(n_cv, 0.5), 0.03), g.mul(crack, 0.02)))
    coat_r = g.add(coat_r, g.mul(pin, 0.25))
    coat_r = g.mixf(g.math("MAXIMUM", g.math("MAXIMUM", pool, drip), g.mul(stamp, 0.8)), coat_r, 0.035)
    tint = g.mixc(g.math("MAXIMUM", pool, g.mul(drip, 0.6)), g.rgb((1.0, 0.96, 0.90, 1.0)), g.rgb((1.0, 0.82, 0.70, 1.0)))
    und, _ = g.noise(P, 22.0, 0.0, 0.5)
    n_base = g.bump(und, 1.0, 0.00022)
    n_base = g.bump(pillow(g, d_in, 0.38, 1.6), 1.0, 0.00045, normal=n_base)
    n_base = g.bump(stamp, 1.0, 0.0005, normal=n_base, invert=True)
    # casca de laranja (5-6 mm, P0-4: 0,20-0,24) + crazing (0,03) + escorrido em relevo
    peel, _ = g.noise(P, 180.0, 2.0, 0.45)
    n_coat = g.bump(peel, c["peel"], 0.0002, normal=n_base)
    n_coat = g.bump(g.math("MAXIMUM", crack, pin), c["craq"], 0.0002, normal=n_coat, invert=True)
    n_coat = g.bump(drip, 0.35, 0.00012, normal=n_coat)
    bs = g.node("ShaderNodeBsdfPrincipled", subsurface_method="RANDOM_WALK")
    g.set(bs.inputs["Base Color"], col)
    g.set(bs.inputs["Roughness"], rough)
    g.set(bs.inputs["Normal"], n_base)
    bs.inputs["Subsurface Weight"].default_value = c["glz_sss"]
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


def mat_raw(stamp_img, sdf_img, c):
    """Cozinha e caixa (.72): terracota crua brunida (P0-3). Riscos de brunidor na direcao do braco:
    a malha e compartilhada pelo par, entao a direcao muda por PAR, nunca por estacao (emenda do loop)."""
    m = bpy.data.materials.new("terracota_brunida")
    g = G(m)
    P = g.obj
    x, y, z = g.sep(P)
    zc = g.mul(z, 100.0)
    edge = g.attr("edge_d")
    s = g.mr(g.sub(x, y), -0.025, 0.025, 0.0, 1.0, smooth=True)
    tan = g.vmath("NORMALIZE", g.mixv(s, (1.0, 0.0, 0.0), (0.0, -1.0, 0.0)))
    # riscos de brunidor: linhas finas (~1-1,5 mm) ao longo do braco, lustro so no rasante
    qa = g.vmath("MULTIPLY", P, (12.0, 700.0, 700.0))
    qb = g.vmath("MULTIPLY", P, (700.0, 12.0, 700.0))
    sa, _ = g.noise(qa, 1.0, 2.0, 0.55)
    sb, _ = g.noise(qb, 1.0, 2.0, 0.55)
    streak = g.mixf(s, sa, sb)
    scratch = g.mr(streak, c.get("scr_lo", 0.60), c.get("scr_lo", 0.60) + 0.06, 0.0, 1.0, smooth=True)
    qa2 = g.vmath("MULTIPLY", P, (15.0, 120.0, 120.0))
    qb2 = g.vmath("MULTIPLY", P, (120.0, 15.0, 120.0))
    wa, _ = g.noise(qa2, 1.0, 3.0, 0.6)
    wb, _ = g.noise(qb2, 1.0, 3.0, 0.6)
    burn = g.mr(g.mixf(s, wa, wb), 0.52, 0.68, 0.0, 1.0, smooth=True)   # faixas largas brunidas
    n_big, _ = g.noise(P, 9.0, 3.0, 0.5)
    n_mid, _ = g.noise(P, 120.0, 3.0, 0.5)
    # chamote 5-6 % em graos de 0,6-1,2 mm (celulas de 3,3 mm, raio 0,09-0,18 da celula)
    cham = g.speck(P, 300.0, 0.135, 0.85, 0, rvar=0.33)
    cham2 = g.speck(g.vmath("ADD", P, (0.37, 0.11, 0.53)), 260.0, 0.12, 0.45, 1, rvar=0.33)
    grain = g.speck(P, 210.0, 0.10, 0.12, 2, rvar=0.3)
    v3 = g.voronoi(P, 55.0, "F1")
    r3 = g.sep(v3.outputs["Color"])[2]
    edge_zone = g.mr(edge, 0.10, 0.25, 1.0, 0.0, smooth=True)
    chip = g.mul(g.mul(g.mr(v3.outputs["Distance"], 0.07, 0.10, 1.0, 0.0, smooth=True), g.mr(r3, 0.955, 0.96, 0.0, 1.0)), edge_zone)
    wear = g.mr(edge, 0.10, 0.24, 1.0, 0.0, smooth=True)
    foot = g.mr(zc, 0.16, 0.28, 1.0, 0.0, smooth=True)
    stamp = stamp_height(g, stamp_img, 0.09, (29.06 - 24.0) * CM, 1.75 * CM, 0.0101)
    base = g.mixc(g.mr(n_big, 0.3, 0.7), g.rgb(hexlin(c["raw_lo"])), g.rgb(hexlin(c["raw_hi"])))
    # manchas de queima +- 10 % de valor em 2-4 cm
    fire, _ = g.noise(P, 32.0, 2.0, 0.5)
    base = g.mixc(1.0, base, g.gray(g.mr(fire, 0.3, 0.7, 0.90, 1.10)), blend="MULTIPLY")
    col = g.mixc(g.mul(burn, 0.12), base, g.rgb(hexlin("#46201C")))
    col = g.mixc(g.mul(wear, 0.50), col, g.rgb(hexlin("#7E4034")))
    col = g.mixc(g.mul(foot, 0.6), col, g.rgb(hexlin("#5A362C")))
    col = g.mixc(g.mul(cham, 0.9), col, g.rgb(hexlin("#2A1006")))
    col = g.mixc(g.mul(cham2, 0.8), col, g.rgb(hexlin("#3A1A10")))
    col = g.mixc(grain, col, g.rgb(hexlin("#E0B094")))
    grog = g.speck(P, 130.0, 0.10, 0.22, 1)
    col = g.mixc(g.mul(grog, 0.7), col, g.rgb(hexlin("#9A5A44")))
    col = g.mixc(chip, col, g.rgb(hexlin("#B9714F")))
    rough = g.add(c["raw_rough"], g.mul(g.sub(n_mid, 0.5), 0.16))
    rough = g.mixf(g.mul(burn, 0.6), rough, 0.56)
    rough = g.mixf(scratch, rough, c.get("scr_rough", 0.52))
    rough = g.mixf(g.mul(wear, 0.6), rough, 0.50)
    rough = g.mixf(foot, rough, 0.84)
    rough = g.mixf(chip, rough, 0.88)
    und, _ = g.noise(P, 24.0, 0.0, 0.5)
    hgt = g.add(g.mul(und, 0.25), g.add(g.mul(scratch, -0.02), g.mul(chip, -1.0)))
    nb = g.bump(hgt, 1.0, 0.0006)
    nb = g.bump(pillow(g, sdf_lookup(g, sdf_img, "tr"), 0.25, 1.4), 1.0, 0.0003, normal=nb)
    nb = g.bump(stamp, 1.0, 0.0005, normal=nb, invert=True)
    gr, _ = g.noise(P, 1400.0, 2.0, 0.5)
    nb = g.bump(g.add(gr, g.mul(g.math("MAXIMUM", cham, cham2), -0.6)), 0.06, 0.0001, normal=nb)
    bs = g.node("ShaderNodeBsdfPrincipled", subsurface_method="RANDOM_WALK")
    g.set(bs.inputs["Base Color"], col)
    g.set(bs.inputs["Roughness"], rough)
    g.set(bs.inputs["Normal"], nb)
    bs.inputs["Anisotropic"].default_value = 0.3
    g.set(bs.inputs["Tangent"], tan)
    bs.inputs["Subsurface Weight"].default_value = 0.05
    bs.inputs["Subsurface Radius"].default_value = (1.0, 0.45, 0.25)
    bs.inputs["Subsurface Scale"].default_value = 0.001
    bs.inputs["Specular IOR Level"].default_value = 0.25
    bs.inputs["Sheen Weight"].default_value = c["raw_sheen"]
    bs.inputs["Sheen Roughness"].default_value = 0.5
    bs.inputs["Sheen Tint"].default_value = (1.0, 0.86, 0.76, 1.0)   # po de barro, nao veu branco
    g.set(g.out.inputs["Surface"], bs.outputs[0])
    return m


def mat_bronze(c):
    """Anel: bronze patinado escovado em circulo (P1-7: corpo #4A3424, rugosidade 0,35, aniso radial 0,8)."""
    m = bpy.data.materials.new("bronze_escovado")
    g = G(m)
    P = g.obj
    x, y, z = g.sep(P)
    rr = g.vmath("LENGTH", g.comb(x, y, 0.0))
    th = g.math("ARCTAN2", y, x)
    tn = g.node("ShaderNodeTangent", direction_type="RADIAL", axis="Z")
    br, _ = g.noise(g.comb(g.mul(rr, 5000.0), g.mul(z, 5000.0), g.mul(th, 3.0)), 1.0, 3.0, 0.6)
    pat, _ = g.noise(P, 45.0, 3.0, 0.55)
    groove = g.mr(g.math("ABSOLUTE", g.sub(rr, 0.115)), 0.0004, 0.0009, 1.0, 0.0, smooth=True)
    patina = g.math("MAXIMUM", g.mr(pat, 0.45, 0.75, 0.0, 0.85), groove)
    base = g.mixc(patina, g.rgb(hexlin(c["bronze_lo"])), g.rgb(hexlin(c["bronze_hi"])))
    base = g.mixc(g.mul(g.mr(br, 0.3, 0.7), 0.25), base, g.rgb(hexlin("#4E3826")))
    r0 = c["bronze_rough"]
    rough = g.add(r0 - 0.05, g.add(g.mul(g.sub(br, 0.5), 0.08), g.mul(patina, 0.12)))
    bs = g.node("ShaderNodeBsdfPrincipled")
    g.set(bs.inputs["Base Color"], base)
    bs.inputs["Metallic"].default_value = 1.0
    g.set(bs.inputs["Roughness"], rough)
    bs.inputs["Anisotropic"].default_value = 0.8
    g.set(bs.inputs["Tangent"], tn.outputs[0])
    bs.inputs["Specular Tint"].default_value = hexlin("#E8D8B8")
    g.set(g.out.inputs["Surface"], bs.outputs[0])
    return m


# ---- ponto (P0-1): mesa torneada, nao botao
DOT_VARIANTS = {
    # (a) perfil do 06: 3,6 cm, cupula 0,35, ombro 1,4, saida de 8 graus, coat 0,08
    "a": {"H": 3.6, "dome": 0.35, "shoulder": 1.4, "draft": 8.0, "coat_r": 0.08, "peel": 0.05,
          "body_lo": "#4A1E15", "body_hi": "#542318"},
    # (b) lente marca: ombro 0,6, cupula 0,3, rugosidade 0,14
    "b": {"H": 3.6, "dome": 0.30, "shoulder": 0.6, "draft": 8.0, "coat_r": 0.14, "peel": 0.05,
          "body_lo": "#4A1E15", "body_hi": "#542318"},
    # (c) lente oficio: cupula 1,4, espelho escuro
    "c": {"H": 3.6, "dome": 1.40, "shoulder": 0.9, "draft": 8.0, "coat_r": 0.03, "peel": 0.03,
          "body_lo": "#2E120C", "body_hi": "#36160F"},
    # (d) plano B: topo plano torneado (cupula 0), so os sulcos e a faixa passando
    "d": {"H": 3.6, "dome": 0.0, "shoulder": 0.55, "draft": 8.0, "coat_r": 0.08, "peel": 0.05,
          "body_lo": "#4A1E15", "body_hi": "#542318"},
}


def dot_profile(v):
    """Perfil (r, z) em cm do ponto torneado: cupula parabolica + ombro (filete) + parede com saida."""
    Rb, H, dome, rf = DOT_R, v["H"], v["dome"], v["shoulder"]
    t = math.tan(math.radians(v["draft"]))
    sq = math.sqrt(1 + t * t)
    rfoot = 0.08
    rs = np.linspace(0.0, Rb, 8000)
    k = dome / max((Rb - rf) ** 2, 1e-6)
    cr = cz = rt = zt = 0.0
    for _ in range(40):
        zs = H - k * rs ** 2
        lo, hi = 0.0, H
        for _ in range(90):
            cz = (lo + hi) / 2
            cr = Rb - cz * t - rf * sq
            d = np.min(np.hypot(rs - cr, zs - cz))
            if d > rf:
                lo = cz
            else:
                hi = cz
        cz = (lo + hi) / 2
        cr = Rb - cz * t - rf * sq
        j = int(np.argmin(np.hypot(rs - cr, zs - cz)))
        rt, zt = rs[j], zs[j]
        rise = H - zt
        if dome <= 1e-6 or abs(rise - dome) < 2e-4:
            break
        k *= dome / max(rise, 1e-6)
    prof = []
    for i in range(96):                                  # >= 64 aneis no topo
        r = rt * (i / 95.0) ** 0.9
        prof.append((r, H - k * r * r))
    a0 = math.atan2(zt - cz, rt - cr)
    a1 = math.atan2(t, 1.0)
    for i in range(1, 49):
        a = a0 + (a1 - a0) * i / 48
        prof.append((cr + rf * math.cos(a), cz + rf * math.sin(a)))
    zw = cz + rf * math.sin(a1)
    for i in range(1, 25):
        zz = zw + (rfoot - zw) * i / 24
        prof.append((Rb - zz * t, zz))
    rb0 = Rb - rfoot * t
    for i in range(1, 9):
        a = -math.pi / 2 * i / 8
        prof.append((rb0 - rfoot + rfoot * math.cos(a), rfoot + rfoot * math.sin(a)))
    return prof, {"top_r": rt, "shoulder_c": (cr, cz), "wall_top_z": zw, "k": k}


def build_dot_mesh(variant="a", seg=384):
    """Malha do ponto: >= 256 segmentos radiais e >= 64 aneis no topo, shade smooth (P0-1: sem serrilhado)."""
    v = DOT_VARIANTS[variant] if isinstance(variant, str) else variant
    prof, meta = dot_profile(v)
    ring = prof[1:]
    verts = [(0.0, 0.0, prof[0][1] * CM)]
    for j in range(seg):
        a = 2 * math.pi * j / seg
        ca, sa = math.cos(a), math.sin(a)
        for r, z in ring:
            verts.append((r * ca * CM, r * sa * CM, z * CM))
    verts.append((0.0, 0.0, 0.0))
    nr = len(ring)
    faces = []
    top, bot = 0, len(verts) - 1
    for j in range(seg):
        j2 = (j + 1) % seg
        a0, b0 = 1 + j * nr, 1 + j2 * nr
        faces.append([top, a0, b0])
        for i in range(nr - 1):
            faces.append([a0 + i, a0 + i + 1, b0 + i + 1, b0 + i])
        faces.append([a0 + nr - 1, bot, b0 + nr - 1])
    me = bpy.data.meshes.new("dot_" + (variant if isinstance(variant, str) else "x"))
    me.from_pydata(verts, [], faces)
    me.validate(clean_customdata=False)
    me.update()
    me.shade_smooth()
    me["dot_variant"] = variant if isinstance(variant, str) else "custom"
    me["top_r_cm"] = meta["top_r"]
    return me


def mat_dot(c):
    """Ponto: mesa torneada em barro escuro sob esmalte espelhado (o objeto mais escuro e mais brilhante:
    a janela de reflexo vira reflexo num objeto escuro, como a maca do iPhone). Sem pe osso, sem linha de
    mergulho, sem pingos (louca proibida, 01 sec. 3.9). Sulcos de torno 2,5 mm, descentrados 0,4 mm."""
    v = DOT_VARIANTS[c["dot"]]
    m = bpy.data.materials.new("ponto_torneado")
    m.cycles.emission_sampling = "NONE"
    g = G(m)
    P = g.obj
    x, y, z = g.sep(P)
    zc = g.mul(z, 100.0)
    wob, _ = g.noise(P, 40.0, 2.0, 0.5)
    # torno: centro de giro descentrado 0,4 mm, aneis levemente elipticos (mao)
    cx = g.add(x, -0.00028)
    cy = g.add(y, 0.00028)
    r2 = g.vmath("LENGTH", g.comb(cx, g.mul(cy, 1.006), 0.0))
    rcm = g.mul(r2, 100.0)
    nzd = g.sep(g.geo.outputs["Normal"])[2]
    topm = g.mr(nzd, 0.90, 0.985, 0.0, 1.0, smooth=True)
    # 9 sulcos de passo 2,5 mm entre r 1,3 e 3,55 cm: sulco arredondado de ~0,8 mm, terraco de ~1,7 mm
    ph = g.math("FRACT", g.add(g.mul(rcm, 4.0), g.mul(g.sub(wob, 0.5), 0.10)))
    dg = g.math("ABSOLUTE", g.sub(ph, 0.5))
    groove = g.mr(dg, 0.0, 0.17, 1.0, 0.0, smooth=True)
    band = g.mul(g.mr(rcm, 1.20, 1.32, 0.0, 1.0, smooth=True), g.mr(rcm, 3.50, 3.62, 1.0, 0.0, smooth=True))
    groove = g.mul(g.mul(groove, band), topm)
    fine = g.math("SINE", g.add(g.mul(r2, 2 * math.pi / 0.0006), g.mul(wob, 4.0)))   # estrias finissimas do torno
    n_big, _ = g.noise(P, 30.0, 1.0, 0.5)
    body = g.mixc(g.mr(n_big, 0.3, 0.7), g.rgb(hexlin(v["body_lo"])), g.rgb(hexlin(v["body_hi"])))
    body = g.mixc(g.mul(g.speck(P, 120.0, 0.08, 0.25, 1), 0.7), body, g.rgb(hexlin("#2A0C05")))
    kaki, _ = g.noise(P, 60.0, 4.0, 0.6)
    body = g.mixc(g.mr(kaki, 0.40, 0.75, 0.0, 0.30), body, g.rgb(hexlin("#3A1408")))
    body = g.mixc(g.mul(groove, 0.35), body, g.rgb(hexlin("#2E0E06")))        # esmalte empoca no sulco
    # quebra do esmalte no ombro (aresta convexa), sutil: o barro claro aparece
    rimb = g.mul(g.mul(g.mr(nzd, 0.42, 0.58, 0.0, 1.0, smooth=True), g.mr(nzd, 0.74, 0.88, 1.0, 0.0, smooth=True)),
                 g.mr(wob, 0.25, 0.75, 0.5, 1.0))
    body = g.mixc(g.mul(rimb, c.get("dot_break", 0.22)), body, g.rgb(hexlin("#A85A3A")))
    peel, _ = g.noise(P, 125.0, 2.0, 0.45)                                     # casca de 8 mm
    n_coat = g.bump(peel, v["peel"], 0.0002)
    n_coat = g.bump(groove, 0.15, c.get("groove_d", 0.00025), normal=n_coat, invert=True)
    n_coat = g.bump(g.mul(fine, topm), 0.02, 0.00002, normal=n_coat)
    n_base = g.bump(groove, 0.15, c.get("groove_d", 0.00025), invert=True)
    emv = g.node("ShaderNodeValue")
    emv.name = "lanterna_forca"
    emv.outputs[0].default_value = 0.0
    glow = g.mul(g.mr(zc, 0.0, 0.5, 1.0, 0.0, smooth=True), emv.outputs[0])   # so a base da parede
    bs = g.node("ShaderNodeBsdfPrincipled", subsurface_method="RANDOM_WALK")
    g.set(bs.inputs["Base Color"], body)
    bs.inputs["Roughness"].default_value = 0.30
    g.set(bs.inputs["Normal"], n_base)
    bs.inputs["Subsurface Weight"].default_value = 0.08
    bs.inputs["Subsurface Radius"].default_value = (1.0, 0.5, 0.3)
    bs.inputs["Subsurface Scale"].default_value = 0.003
    g.set(bs.inputs["Coat Weight"], g.sub(1.0, g.mul(rimb, 0.4)))
    n_cr, _ = g.noise(P, 50.0, 1.0, 0.5)
    # no ombro convexo o esmalte e um pouco menos espelhado (o fio lateral fazia um ponto a 255 ali)
    g.set(bs.inputs["Coat Roughness"], g.add(g.add(v["coat_r"], g.mul(g.sub(n_cr, 0.5), 0.02)), g.mul(rimb, 0.06)))
    bs.inputs["Coat IOR"].default_value = c.get("dot_ior", 1.47)
    bs.inputs["Coat Tint"].default_value = (1.0, 0.95, 0.88, 1.0)
    g.set(bs.inputs["Coat Normal"], n_coat)
    bs.inputs["Specular IOR Level"].default_value = 0.3
    bs.inputs["Emission Color"].default_value = hexlin("#FFB27A")
    g.set(bs.inputs["Emission Strength"], glow)
    g.set(g.out.inputs["Surface"], bs.outputs[0])
    m["emission_node"] = emv.name
    return m


def mat_floor(fp_img, halo_img, c):
    """Basalto levigado (P1-6): grao de albedo +-4-6 % em 1-2 mm, manchas +-8-10 % em 20-40 cm,
    rugosidade 0,42 +- 0,08, polido so a direita (0,30 sob a poca -> 0,60 ate x 0,5 do quadro).
    Rodada 3: com albedo ~1 % o lobo especular domina o difuso e o grao de albedo nao aparecia (o "degrade
    liso"). O mesmo grao agora modula albedo, rugosidade, nivel especular e normal: cristal claro mais
    polido e mais refletivo, piroxenio escuro e fosco - o grao aparece na luz, que e o que o olho le."""
    m = bpy.data.materials.new("basalto_levigado")
    g = G(m)
    P = g.obj
    x, y, z = g.sep(P)
    uv = g.comb(g.add(g.mul(x, 0.5 / FP_HALF), 0.5), g.add(g.mul(y, 0.5 / FP_HALF), 0.5), 0.0)
    fp = g.sep(g.image(fp_img, uv, "Linear"))[0]
    halo = g.sep(g.image(halo_img, uv, "Linear"))[0]
    s1, _ = g.noise(P, 3.0, 3.0, 0.5)
    s2, _ = g.noise(P, 4.6, 2.0, 0.5)
    g1, _ = g.noise(P, 820.0, 1.0, 0.5)     # ~1,2 mm
    g2, _ = g.noise(P, 1500.0, 0.0, 0.5)    # ~0,7 mm
    g3, _ = g.noise(P, 420.0, 2.0, 0.6)     # ~2,4 mm
    gc = g.add(g.mul(g.sub(g1, 0.5), 1.0), g.add(g.mul(g.sub(g2, 0.5), 0.6), g.mul(g.sub(g3, 0.5), 0.4)))  # grao centrado
    val = g.add(1.0, g.add(g.mul(g.sub(s1, 0.5), 0.36), g.mul(g.sub(s2, 0.5), 0.22)))
    val = g.mul(val, g.add(1.0, g.mul(gc, c.get("fgrain", 0.5))))
    base = g.mixc(g.mr(val, 0.80, 1.20), g.rgb(hexlin(c["floor_lo"])), g.rgb(hexlin(c["floor_hi"])))
    xt = g.speck(P, 300.0, 0.11, c.get("fspeck", 0.30), 0, rvar=0.3)          # cristais claros ~0,7 mm
    base = g.mixc(g.mul(xt, 0.55), base, g.rgb(hexlin("#4A4238")))
    xd = g.speck(g.vmath("ADD", P, (0.2, 0.7, 0.1)), 260.0, 0.12, c.get("fspeck", 0.30) * 0.8, 1, rvar=0.3)  # piroxenio
    base = g.mixc(g.mul(xd, 0.6), base, g.rgb(hexlin("#0E0B08")))
    ao = g.node("ShaderNodeAmbientOcclusion", samples=12, only_local=False)
    ao.inputs["Distance"].default_value = 0.009
    base = g.mixc(g.sub(1.0, ao.outputs["AO"]), base, g.rgb(hexlin("#0A0806")))
    pol, _ = g.noise(P, 4.5, 3.0, 0.5)
    side = g.mr(x, -0.075, 0.06, 0.60, 0.30, smooth=True)                      # polido so a direita
    rough = g.add(side, g.mul(g.sub(pol, 0.5), 0.16))
    rough = g.mixf(g.mul(fp, 0.8), rough, g.math("MINIMUM", rough, 0.33))
    rough = g.add(rough, g.add(g.mul(xt, -0.15), g.add(g.mul(xd, 0.12), g.mul(gc, -c.get("frgrain", 0.25)))))
    rough = g.mixf(g.mul(halo, 0.30), rough, 0.47)
    spec = g.add(c.get("fspec", 0.40), g.add(g.mul(gc, c.get("fsgrain", 0.35)), g.add(g.mul(xt, 0.25), g.mul(xd, -0.2))))
    nb = g.bump(g.noise(P, 70.0, 3.0, 0.5)[0], 0.03, 0.0004)
    nb = g.bump(gc, c.get("fbump", 0.10), 0.00015, normal=nb)
    nb = g.bump(g.math("MAXIMUM", xt, xd), 0.08, 0.0001, normal=nb, invert=True)
    bs = g.node("ShaderNodeBsdfPrincipled")
    g.set(bs.inputs["Base Color"], base)
    g.set(bs.inputs["Roughness"], g.math("MAXIMUM", rough, 0.12))
    g.set(bs.inputs["Normal"], nb)
    g.set(bs.inputs["Specular IOR Level"], g.math("MAXIMUM", spec, 0.05))
    g.set(g.out.inputs["Surface"], bs.outputs[0])
    return m


def mat_card(name, w, h, strength, col_hex, mode="band", lo=0.35, feather=0.15, peak=0.42, plateau=0.0, fall=None):
    """Cartao emissivo. 'band': degrade no lado curto 0 -> 1 (em 'peak', patamar de 'plateau') -> lo, com
    feather nas bordas (P0-2); 'line': fio uniforme; 'soft': degrade lo -> 1 macio."""
    m = bpy.data.materials.new(name)
    m.cycles.emission_sampling = "FRONT"
    g = G(m)
    x, y, z = g.sep(g.obj)
    u = g.add(g.mul(x, 1.0 / w), 0.5)
    v = g.add(g.mul(y, 1.0 / h), 0.5)
    if mode == "band":
        rise = g.mr(v, 0.0, peak, 0.0, 1.0, smooth=True)
        v1 = min(peak + plateau, 0.99)
        v2 = 1.0 if fall is None else min(v1 + fall, 1.0)
        fall = g.mr(v, v1, v2, 1.0, lo, smooth=fall is not None)
        prof = g.math("MINIMUM", rise, fall)
        prof = g.mul(prof, g.mr(v, 1.0 - feather, 1.0, 1.0, 0.0, smooth=True))
    elif mode == "soft":
        prof = g.mr(v, 0.0, 1.0, lo, 1.0)
        prof = g.mul(prof, g.mul(g.mr(v, 0.0, feather, 0.0, 1.0, smooth=True), g.mr(v, 1.0 - feather, 1.0, 1.0, 0.0, smooth=True)))
    else:
        prof = g.mul(g.mr(v, 0.0, 0.3, 0.0, 1.0, smooth=True), g.mr(v, 0.7, 1.0, 1.0, 0.0, smooth=True))
    fu = g.mul(g.mr(u, 0.0, feather, 0.0, 1.0, smooth=True), g.mr(u, 1.0 - feather, 1.0, 1.0, 0.0, smooth=True))
    em = g.node("ShaderNodeEmission")
    em.inputs["Color"].default_value = hexlin(col_hex)
    g.set(em.inputs["Strength"], g.mul(g.mul(prof, fu), strength))
    g.set(g.out.inputs["Surface"], em.outputs[0])
    return m


def mat_mask():
    """Passe de medicao: R = indice + 0,25 + 0,5 x (nx*0,5+0,5), G = nz*0,5+0,5, B = ny*0,5+0,5 (mundo)."""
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


# --------------------------------------------------------------------------------------------- luzes
def _coll(name, items):
    c = bpy.data.collections.new(name)
    for o in items:
        c.objects.link(o)
    return c


def _link(scene, obj):
    scene.collection.objects.link(obj)
    return obj


def _area(scene, name, sx, sy, pos, aim, power, temp, spread=None, vis="all"):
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
    o = _link(scene, bpy.data.objects.new(name, L))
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


def _spot(scene, name, pos, aim, power, cone, blend, radius, temp):
    L = bpy.data.lights.new(name, "SPOT")
    L.energy = power
    L.spot_size = math.radians(cone)
    L.spot_blend = blend
    L.shadow_soft_size = radius
    L.use_temperature = True
    L.temperature = temp
    o = _link(scene, bpy.data.objects.new(name, L))
    o.location = Vector(pos)
    o.rotation_euler = (Vector(aim) - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
    o.visible_camera = False
    o["role"] = "LIGHT"
    return o


def _point(scene, name, loc, radius, power, temp=2100):
    Lp = bpy.data.lights.new(name, "POINT")
    Lp.shadow_soft_size = radius
    Lp.energy = power
    Lp.use_temperature = True
    Lp.temperature = temp
    o = _link(scene, bpy.data.objects.new(name, Lp))
    o.location = loc
    o["role"] = "LIGHT"
    return o


def leak_profile(light, power):
    """Lanterna vista pela pedra: queda 1/d, pouca luz para baixo. Curta: so a poca em volta do ponto."""
    light.energy = power
    if light.node_tree is not None and light.node_tree.nodes.get("lf_mr") is not None:
        return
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
    mr.name = "lf_mr"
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


def build_lights(scene, objs, c, el_base=64.0):
    st = objs["stations"]
    stations = [st[k] for k in ("tl", "tr", "br", "bl")]
    rings = [objs["rings"][k] for k in ("tl", "tr", "br", "bl") if objs["rings"].get(k) is not None]
    dot, floor = objs["dot"], objs["floor"]
    glazed = [st["tl"], st["br"]]
    raw = [st["tr"], st["bl"]]
    L, C = {}, {}
    kpos = sph(math.radians(c["key_az"]), math.radians(c["key_el"]), c["key_dist"])
    kaim = (c["kax"], c["kay"], 0.0)
    # o key a 70 graus caiu perto do angulo de espelho dos topos (az 90, el 64): o reflexo dele lavava a face
    # inteira de rosa-palido. Separado em dois: difuso para toda a ceramica e o ponto; especular so nas cruas
    # (o lustro rasante do brunido). O desenho do esmalte fica so com o cartao (P0-2).
    L["key"] = _area(scene, "key_claraboia", 0.9, 0.6, kpos, kaim, c["key"] * c["key_power"], c["ktemp"], spread=c["spread"],
                     vis="diffuse")
    L["key_spec"] = _area(scene, "key_claraboia_brilho_cru", 0.9, 0.6, kpos, kaim, c["key"] * c["key_power"] * c["key_spec"],
                          c["ktemp"], spread=c["spread"], vis="glossy")
    L["ringkey"] = _area(scene, "key_bronze", c["ringkey_w"], c["ringkey_h"], kpos, kaim,
                         c["ringkey"] * c["ringkey_power"], 3800, spread=c["spread"])
    L["floorkey"] = _spot(scene, "key_pedra", kpos, (c["fax"], c["fay"], 0.0), c["floorkey"] * c["floorkey_power"],
                          c["fcone"], 1.0, 0.20, c["fk_temp"])
    ppos = sph(math.radians(c["pool_az"]), math.radians(c["pool_el"]), c["pool_dist"])
    L["pool"] = _spot(scene, "poca_spot", ppos, (c["pax"], c["pay"], 0.0), c["pool"] * c["pool_power"],
                      c["pcone"], c["pblend"], c["pradius"], c["pool_temp"])
    # a poca e luz difusa na pedra: o brilho especular do spot no piso polido virava uma meia-lua clara
    # no inf-dir, a pedra mais clara do quadro competindo com a marca
    L["pool"].visible_glossy = bool(c.get("pool_glossy", 0))
    # luz de ambiente da pedra (so o chao): area grande alta atras-direita; a queda dela faz o degrade
    # esquerda-escura -> centro-direita, e o grao da pedra aparece no quadro todo (P1-6)
    L["amb"] = _area(scene, "pedra_ambiente", c.get("amb_w", 2.0), c.get("amb_w", 2.0),
                     (c.get("amb_x", 0.9), c.get("amb_y", 0.7), c.get("amb_z", 1.5)), (0.0, 0.0, 0.0),
                     c["amb"] * c["amb_power"], c["amb_temp"], spread=c.get("amb_spread", 120.0), vis="diffuse")
    # recorte so glossy (rodada 3): com 2,0 x 0,08 e potencia de fio, o difuso rasante lavava os topos
    L["rim"] = _area(scene, "recorte_baixo", c["rim_w"], c["rim_h"], (0.30, 1.05, 0.28), (0.0, 0.0, 0.02),
                     c["rim"] * c["rim_power"], 4200, vis=c.get("rim_vis", "glossy"))
    L["kick"] = _area(scene, "kicker_frontal", 0.8, 0.04, (0.25, -1.20, 0.55), (0.0, 0.0, 0.02),
                      c["kick"] * c["kick_power"], 3800, vis="glossy")
    L["side"] = _area(scene, "fio_lateral_dir", 0.05, 0.5, (1.10, 0.45, 0.10), (0.0, 0.0, 0.02),
                      c["side"] * c["side_power"], 3800, vis="glossy")
    L["bounce"] = _area(scene, "rebatimento_osso", 1.2, 0.5, (0.85, -0.95, 0.30), (0.0, 0.0, 0.02),
                        c["bounce"] * c["bounce_power"], None, vis="diffuse")
    L["bounce"].data.color = hexlin("#E9DFCF")[:3]
    L["bounce_raw"] = _area(scene, "rebatimento_cru", 1.0, 0.4, (-0.80, -0.85, 0.22), (0.0, 0.0, 0.02),
                            c["bounce_raw"] * c["bounce_raw_power"], None, vis="diffuse")
    L["bounce_raw"].data.color = hexlin(c.get("braw_col", "#E9DFCF"))[:3]
    # P0-3/P0-4: o key a 70 graus da 1,28x mais luz no topo do sup-esq que no do inf-dir; o corpo do inf-dir,
    # na queda, ficava mais escuro e mais saturado. Este preenchimento alto frente-direita, so difuso e so nos
    # esmaltados, iguala o par sem acender a pedra nem as cruas.
    L["fill_glz"] = _area(scene, "preenche_esmalte", 0.8, 0.8, (c.get("fg_x", 0.55), c.get("fg_y", -0.75), c.get("fg_z", 0.95)),
                          (0.0, 0.0, 0.0), c.get("fill_glz", 0.0), c.get("fg_temp", 4000.0), vis="diffuse")

    az0, el0, _ = camera_pose(0.0, el_base)
    tgt_top = Vector((0.0, 0.0, CAM_TGT_Z))
    rest = objs.get("rest")
    if rest:   # pose de repouso vinda do encanamento do filme (radianos, como camera_pose devolve)
        az0, el0 = float(rest.get("cam_az", az0)), float(rest.get("cam_el", el0))
        if rest.get("target") is not None:
            tgt_top = Vector(rest["target"])
    card_pos = sph(az0 + math.pi, el0, 1.0, tgt_top)

    def card(name, w, h, pos, roll_deg, mat, receivers, offset_v=0.0):
        me = bpy.data.meshes.new(name)
        me.from_pydata([(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [], [[0, 1, 2, 3]])
        me.update()
        ob = _link(scene, bpy.data.objects.new(name, me))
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

    C["card"] = _coll("cartao_recebe", glazed + [dot])
    L["card"] = card("cartao_faixa", c["card_w"], c["card_h"], card_pos, c["croll"],
                     mat_card("cartao_faixa_em", c["card_w"], c["card_h"], c["card"] * c["card_power"], c["card_col"], "band",
                              lo=c["clo"], feather=c["cfeather"], peak=c["cpeak"], plateau=c["cplat"],
                              fall=c["cfall"] if c["cfall"] > 0 else None),
                     C["card"], offset_v=c["coff"])
    L["soft"] = card("cartao_macio", 1.0, 0.75, sph(az0 + math.pi, el0, 1.12, tgt_top), c["croll"],
                     mat_card("cartao_macio_em", 1.0, 0.75, c["soft"] * c["soft_power"], "#FFE2C8", "soft", lo=0.0, feather=0.35),
                     C["card"])
    C["strip"] = _coll("faixa_recebe", rings)
    L["strip"] = card("faixa_bronze", 0.60, 0.12, card_pos, 15.0,
                      mat_card("faixa_emissao", 0.60, 0.12, c["strip"] * c["strip_power"], "#FFE6CC", "line", feather=0.10),
                      C["strip"])
    C["edges"] = _coll("fios_recebem", stations + rings + [dot])
    for k in ("rim", "kick", "side"):
        L[k].light_linking.receiver_collection = C["edges"]
    C["bounce"] = _coll("rebatimento_recebe", stations + rings + [dot])
    L["bounce"].light_linking.receiver_collection = C["bounce"]
    C["fill_glz"] = _coll("preenche_esmalte_recebe", glazed)
    L["fill_glz"].light_linking.receiver_collection = C["fill_glz"]
    C["bounce_raw"] = _coll("rebatimento_cru_recebe", raw)
    L["bounce_raw"].light_linking.receiver_collection = C["bounce_raw"]
    C["key"] = _coll("key_recebe", stations + [dot])
    L["key"].light_linking.receiver_collection = C["key"]
    C["key_spec"] = _coll("key_brilho_recebe", raw)
    L["key_spec"].light_linking.receiver_collection = C["key_spec"]
    C["floor"] = _coll("pedra_recebe", [floor])
    for k in ("pool", "floorkey", "amb"):
        L[k].light_linking.receiver_collection = C["floor"]
    C["ringkey"] = _coll("key_bronze_recebe", rings)
    L["ringkey"].light_linking.receiver_collection = C["ringkey"]

    L["lantern"] = _point(scene, "lanterna", (0, 0, 0.022), 0.028, 0.0)
    L["leak"] = _point(scene, "lanterna_vazamento", (0, 0, 0.012), 0.035, 1.0)
    leak_profile(L["leak"].data, 1.0)
    C["lantern"] = _coll("lanterna_recebe", stations + rings)
    L["lantern"].light_linking.receiver_collection = C["lantern"]
    L["lantern"].light_linking.blocker_collection = _coll("lanterna_bloqueia", stations + rings)
    L["leak"].light_linking.receiver_collection = _coll("so_pedra", [floor])
    L["leak"].light_linking.blocker_collection = _coll("vazamento_bloqueia", stations + (rings if c.get("leak_ring_shadow", 1.0) else []))
    return L, C, card_pos


def drive(look, open_frac, breath=1.0):
    """Por quadro (P2-9): lanterna = K (0,45 + 0,5 aberto) L; vazamento = K (0,30 + 0,25 aberto) L.
    K_lan = 0,5 (P0-4: -1 EV nas faces internas). Emissao do ponto so com as estacoes abertas."""
    c, L = look["cfg"], look["lights"]
    L["lantern"].data.energy = c["lan_k"] * (0.45 + 0.5 * open_frac) * breath * c["lan"]
    leak_profile(L["leak"].data, c["leakk"] * (0.30 + 0.25 * open_frac) * breath * c["leak"])
    em = look["dot_emission_node"]
    if em is not None:
        em.outputs[0].default_value = c["emit"] * open_frac * breath
    return {"lantern": L["lantern"].data.energy, "leak": L["leak"].data.energy,
            "dot_emit": em.outputs[0].default_value if em is not None else 0.0}


# --------------------------------------------------------------------------------------------- aplicar
def make_floor(scene):
    me = bpy.data.meshes.new("piso")
    me.from_pydata([(-4, -4, 0), (4, -4, 0), (4, 4, 0), (-4, 4, 0)], [], [[0, 1, 2, 3]])
    me.update()
    ob = _link(scene, bpy.data.objects.new("basalto", me))
    ob["role"] = "STATIC"
    return ob


def apply_look(scene, objs, cfg=None, el_base=64.0):
    """Aplica materiais, luzes, mundo e chao. Ver o topo do arquivo para a interface."""
    c = cfg_merge(cfg)
    stamp = make_stamp_image()
    fp, halo = make_footprint_image()
    M = {"glazed": mat_glazed(stamp, make_sdf_image("tl"), c),
         "raw": mat_raw(stamp, make_sdf_image("tr"), c),
         "bronze": mat_bronze(c), "dot": mat_dot(c), "floor": mat_floor(fp, halo, c)}
    st = objs["stations"]
    for k, ob in st.items():
        ob.data.materials.clear()
        ob.data.materials.append(M["glazed"] if GLAZED[k] else M["raw"])
        ob.pass_index = IDX[k]
    for k, r in objs["rings"].items():
        if r is None:
            continue
        r.data.materials.clear()
        r.data.materials.append(M["bronze"])
        r.pass_index = IDX["ring"]
    dot = objs["dot"]
    dot.data.materials.clear()
    dot.data.materials.append(M["dot"])
    dot.pass_index = IDX["dot"]
    if objs.get("floor") is None:
        objs["floor"] = make_floor(scene)
    fl = objs["floor"]
    fl.data.materials.clear()
    fl.data.materials.append(M["floor"])
    fl.pass_index = IDX["floor"]
    L, C, card_pos = build_lights(scene, objs, c, el_base)
    w = bpy.data.worlds.new("mundo")
    scene.world = w
    bg = w.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = hexlin("#0B0907")
    bg.inputs["Strength"].default_value = 0.25 * c["world"]
    em = M["dot"].node_tree.nodes[M["dot"]["emission_node"]]
    grade = {"look": c["look"], "exposure": c["exposure"], "left_ev": VIG_LEFT_EV, "corner_ev": -0.35,
             "desat": 0.20, "desat_below": SHADOW_L, "floor_hex": FLOOR_HEX}   # nomes do scripts/film/grade.py
    return {"cfg": c, "materials": M, "lights": L, "collections": C, "card_pos": list(card_pos),
            "dot_emission_node": em, "objs": objs, "grade": grade,
            "notes": "look_A rodada 3 (06 sec. 3: P0-1..P1-7, P2-9); ponto variante %s" % c["dot"]}


# --------------------------------------------------------------------------------------------- render
def configure_render(sc, res, samples, exposure=None, look=None):
    sc.render.engine = "CYCLES"
    if isinstance(res, (tuple, list)):
        sc.render.resolution_x, sc.render.resolution_y = res
    else:
        sc.render.resolution_x = sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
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
    vs.look = (look or DEFAULTS["look"]).replace("_", " ")
    vs.exposure = DEFAULTS["exposure"] if exposure is None else exposure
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


# --------------------------------------------------------------------------------------------- grading (numpy)
FLOOR_HEX = "#120E0A"
SHADOW_L = 0.12   # abaixo disto as sombras perdem ate 20 % de saturacao (01 sec. 3.4; rodada 2 usava 0,08)


VIG_LEFT_EV = -0.5   # 01 sec. 3.4


def grade_srgb(rgb, vig_left=None):
    """01 sec. 3.4 sobre o PNG do AgX (sRGB 0..1): vinheta -0,35 EV nos cantos e -0,5 EV na borda esquerda,
    sombras ate 20 % menos saturadas abaixo de L 0,12, piso do preto em #120E0A (nunca abaixo)."""
    h, w, _ = rgb.shape
    yy, xx = np.mgrid[0:h, 0:w]
    u = (xx + 0.5) / w
    v = (yy + 0.5) / h
    rx, ry = (u - 0.58) / 0.62, (v - 0.53) / 0.62
    rad = np.clip(np.sqrt(rx * rx + ry * ry), 0, 1.5)
    ev = -0.35 * np.clip((rad - 0.45) / 0.55, 0, 1) ** 1.6
    ev += (VIG_LEFT_EV if vig_left is None else vig_left) * np.clip(1 - u / 0.38, 0, 1) ** 1.5
    lin = srgb_to_lin(rgb) * (2.0 ** ev)[..., None]
    L = lin @ LUMW
    k = 0.20 * np.clip(1.0 - L / SHADOW_L, 0.0, 1.0)[..., None]
    lin = lin * (1 - k) + L[..., None] * k
    floor = srgb_to_lin(hex01(FLOOR_HEX))
    lin = lin * (1 - floor) + floor
    return lin_to_srgb(lin)


def quantize8(rgb, seed=7):
    """Dither triangular de 1 LSB com semente fixa; o dither nunca leva abaixo de #120E0A (P1-6)."""
    h, w, _ = rgb.shape
    rng = np.random.default_rng(seed)
    dith = (rng.random((h, w, 3)) - rng.random((h, w, 3))) / 255.0
    q = np.round((np.clip(rgb, 0, 1) + dith) * 255.0)
    q = np.maximum(q, np.round(hex01(FLOOR_HEX) * 255.0)[None, None, :])
    return np.clip(q, 0, 255).astype(np.uint8)
