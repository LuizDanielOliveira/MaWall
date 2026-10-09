"""Coreografia do filme A (Giro) - Python puro, sem bpy (testavel fora do Blender).

Fonte: 01-direcao-de-arte.md sec. 3.6-3.7 e scripts/prancha_A_v2.py (motion_state). Esta e a
copia que o encanamento usa; o build.py confere, quadro a quadro, que ela e identica a do v2 em
tudo menos no giro: o bezier (0.37,0,0.63,1) do v2 passa do teto de 30 graus/s (30,08); aqui o giro e a
senoide exata que o 01 descreve (29,76 graus/s), a no maximo 0,35 grau do bezier.

  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\5.2\\python\\bin\\python.exe" motion.py

Linha do tempo: 30 fps, quadros uteis 1..540, endpoint exclusivo 541 (= quadro 1 por meia-volta).
As chaves do filme sao gravadas de 0 a 542 para o motion blur (obturador 0,5 CENTER le f-0,25..f+0,25).
"""
import math

FPS = 30
FRAMES = 540
ENDPOINT = FRAMES + 1
KEY_FIRST, KEY_LAST = 0, FRAMES + 2      # chaves LINEAR por quadro, inclusive
GRID_FRAMES = 15                          # grade de 0,5 s (01 sec. 3.6)
CM = 0.01

# ----------------------------------------------------------------------------- curvas (01 sec. 3.6)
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


def ease_rot_bezier(t):
    """O que o 01 sec. 3.6 escreveu e o prancha_A_v2 usa: a aproximacao CSS de easeInOutSine.
    Pico medido 30,08 graus/s em 9,5 s -> ACIMA do teto de 30 graus/s do mesmo 01."""
    return cubic_bezier(0.37, 0.0, 0.63, 1.0, t)


def ease_rot(t):
    """Senoide exata (1 - cos(pi t))/2: e a curva que o 01 descreve ('senoidal', pico 29,8 graus/s aos
    9,75 s). Difere do bezier acima em no maximo 0,35 grau de giro; fica dentro do teto (29,76 graus/s)."""
    t = min(1.0, max(0.0, t))
    return (1.0 - math.cos(math.pi * t)) / 2.0


def ease_close(t):
    return cubic_bezier(0.30, 0.0, 0.10, 1.0, t)


OPEN_AT = {"tl": 2.5, "tr": 3.0, "br": 3.5, "bl": 4.0}       # salao, cozinha, entrega, caixa
CLOSE_AT = {"br": 13.0, "bl": 13.5, "tl": 14.0, "tr": 14.5}  # quem ocupa sup-esq, sup-dir, inf-dir, inf-esq
ROT_START, ROT_DUR, ROT_DEG = 5.0, 9.5, 180.0
OPEN_DUR = CLOSE_DUR = 2.5
OPEN_CM = 3.5
LANTERN_AMP, LANTERN_PERIOD, LANTERN_PHASE = 0.10, 6.0, 3.0
CAM_ORBIT_DEG, CAM_DROP_DEG, CAM_DOLLY_M = 5.0, 4.0, 0.08
CAM_EL_BASE = 64.0
# Enquadramento. O v2 (style frames) usa 2,2 m e centro (0,58; 0,53): marca a 37,3 % da largura, e no
# giro a quina do inf-dir entra 42 px (a 1920) na zona do texto (x < 0,52, y > 0,77), duas vezes, por
# ~2,5 s (medido pelo validate). Padrao do filme = os numeros do proprio 01: largura 36 % (sec. 1 A e
# 3.2) e centro y 0,51 (abaixo do teto 0,53 da sec. 3.2); orbita, descida e aproximacao de 8 cm mantidas.
# Folga medida: texto +5,5 px, marca do HTML +11,7 px. Voltar ao v2: build.py --framing v2.
FRAMING = {
    "film": {"dist": 2.2 * 0.3726 / 0.36, "shift_x": -0.08, "shift_y": 0.01},
    "v2": {"dist": 2.2, "shift_x": -0.08, "shift_y": 0.03},
    # rodada 5 (lente login: o recorte 720x480 do mestre poe o sup-esq embaixo da marca do HTML nas faixas de 200 e
    # 140 px). Passe MOBILE proprio, 720x480 nativo: marca a ~26 % da largura com centro em x 0,62 e y 0,537, para o
    # envelope do giro caber nas faixas de 200 e 140 px (object-position 58 %) sem tocar a marca do HTML (x <= 0,405).
    # Mesma cena, mesma luz e mesmo roteiro; so a camera (distancia x 36/26 e shift).
    "mobile": {"dist": 2.2 * 0.3726 / 0.36 * (0.36 / 0.26), "shift_x": -0.12, "shift_y": 0.017, "res": (720, 480)},
}
CAM_DIST = FRAMING["film"]["dist"]


def motion_state(frame):
    """Igual a prancha_A_v2.motion_state, exceto o giro (senoide exata, ver ease_rot); aceita quadro
    fracionario (subquadro do motion blur)."""
    t = (frame - 1) / FPS
    rot = ROT_DEG * ease_rot((t - ROT_START) / ROT_DUR)
    off = {}
    for k in OPEN_AT:
        off[k] = OPEN_CM * (ease_open((t - OPEN_AT[k]) / OPEN_DUR) - ease_close((t - CLOSE_AT[k]) / CLOSE_DUR))
    lantern = 1.0 + LANTERN_AMP * math.sin(2 * math.pi * (t - LANTERN_PHASE) / LANTERN_PERIOD)
    dev = (1 - math.cos(2 * math.pi * t / (FRAMES / FPS))) / 2
    return {"t": t, "rot_deg": rot, "offset_cm": off, "lantern": lantern, "cam_dev": dev}


def open_fraction(state):
    """Abertura media das quatro estacoes, 0 (encaixada) .. 1 (aberta 3,5 cm)."""
    return sum(state["offset_cm"].values()) / (4 * OPEN_CM)


# ----------------------------------------------------------------------------- luz animada
# Forma no tempo da lanterna (06 sec. 3, P2-9): lanterna = (0,45 + 0,5*aberto)*L; vazamento =
# (0,30 + 0,25*aberto)*L; emissao do ponto = L. O look da a intensidade de base (energia com nivel 1);
# o build grava energia(f) = base * nivel(f).
LIGHT_SHAPE = {
    "lantern": (0.45, 0.50),
    "leak": (0.30, 0.25),
}


def light_levels(state, shape=None):
    shape = shape or LIGHT_SHAPE
    op = open_fraction(state)
    L = state["lantern"]
    out = {k: (a + b * op) * L for k, (a, b) in shape.items()}
    out["dot_emission"] = L
    return out


# ----------------------------------------------------------------------------- pose das pecas
# Gemeos de 180 graus: inf-dir usa a malha do sup-esq girada; inf-esq, a do sup-dir.
# A rotacao vai em QUATERNIAO, nao em Euler: pi nao e um float, entao em Euler o quadro 541 tem o
# inf-dir em -2pi (float32) = 1,75e-7 rad longe do 0 do sup-esq no quadro 1, e o path tracing amplifica
# isso (mesma semente, caminhos glossy divergem): medido 25 LSB em 1.975 px a 384 px. Em quaterniao
# 0 e 180 graus sao exatos ((1,0,0,0) e (0,0,0,+-1)), e os dois pares da emenda ficam identicos bit a bit.
STATIONS = {
    "tl": {"path": "corner_tl", "mesh": "tl", "rest_rot": 0.0, "diag": (-1, 1), "glazed": True, "name": "salao", "idx": 1},
    "tr": {"path": "corner_tr", "mesh": "tr", "rest_rot": 0.0, "diag": (1, 1), "glazed": False, "name": "cozinha", "idx": 2},
    "br": {"path": "corner_br", "mesh": "tl", "rest_rot": math.pi, "diag": (1, -1), "glazed": True, "name": "entrega", "idx": 3},
    "bl": {"path": "corner_bl", "mesh": "tr", "rest_rot": math.pi, "diag": (-1, -1), "glazed": False, "name": "caixa", "idx": 4},
}
RING_QUARTER = {"tl": "q0", "tr": "q1", "br": "q2", "bl": "q3"}   # quarto do anel carregado por cada estacao
PERMUTATION = {"tl": "br", "br": "tl", "tr": "bl", "bl": "tr"}     # quem ocupa o lugar de quem apos 180 graus
RING_PERMUTATION = {"q0": "q2", "q2": "q0", "q1": "q3", "q3": "q1"}
STATION_Z = 0.00005


def station_pose(key, state):
    """(x, y, z) em metros e rotacao em Z (rad) da estacao `key` no estado dado."""
    sd = STATIONS[key]
    th = math.radians(state["rot_deg"])
    dx, dy = sd["diag"]
    n = math.hypot(dx, dy)
    r = state["offset_cm"][key] * CM
    ux, uy = dx / n * r, dy / n * r
    c, s = math.cos(-th), math.sin(-th)
    return (c * ux - s * uy, s * ux + c * uy, STATION_Z), sd["rest_rot"] - th


def _snap(c):
    if abs(c) < 1e-9:
        return 0.0
    if abs(abs(c) - 1.0) < 1e-12:
        return math.copysign(1.0, c)
    return c


def rot_quaternion(phi):
    """Quaterniao (w, x, y, z) da rotacao phi em Z, com 0 / +-1 cravados (0 e 180 graus exatos)."""
    return (_snap(math.cos(phi / 2)), 0.0, 0.0, _snap(math.sin(phi / 2)))


# ----------------------------------------------------------------------------- camera (01 sec. 1 A)
CAM_TGT = (0.0, 0.0, 3.5 * CM)      # topo das estacoes


def camera_pose(dev, el_base=CAM_EL_BASE):
    az = math.radians(-90.0 - CAM_ORBIT_DEG * dev)
    el = math.radians(el_base - CAM_DROP_DEG * dev)
    dist = CAM_DIST - CAM_DOLLY_M * dev
    return az, el, dist


def sph(az, el, d, tgt=(0.0, 0.0, 0.0)):
    return (tgt[0] + d * math.cos(el) * math.cos(az), tgt[1] + d * math.cos(el) * math.sin(az), tgt[2] + d * math.sin(el))


def camera_location(state, el_base=CAM_EL_BASE):
    az, el, dist = camera_pose(state["cam_dev"], el_base)
    return sph(az, el, dist, CAM_TGT)


# ----------------------------------------------------------------------------- auto-teste
def _self_test():
    s1, s541 = motion_state(1), motion_state(ENDPOINT)
    assert abs(s541["rot_deg"] - 180.0) < 1e-9 and abs(s1["rot_deg"]) < 1e-9
    for k in STATIONS:
        assert abs(s1["offset_cm"][k]) < 1e-12 and abs(s541["offset_cm"][k]) < 1e-12
    assert abs(s1["lantern"] - s541["lantern"]) < 1e-12 and abs(s1["cam_dev"] - s541["cam_dev"]) < 1e-12
    # poses por permutacao (541 x 1)
    worst = 0.0
    for k, k2 in PERMUTATION.items():
        (x, y, _), r = station_pose(k, s541)
        (x2, y2, _), r2 = station_pose(k2, s1)
        d = math.atan2(math.sin(r - r2), math.cos(r - r2))
        worst = max(worst, abs(x - x2), abs(y - y2), abs(d))
    print("seam (permutation) analytic max:", worst)
    # tetos
    rate = max(abs(motion_state(f + 0.25)["rot_deg"] - motion_state(f)["rot_deg"]) * FPS * 4 for f in [i * 0.25 for i in range(4, 4 * ENDPOINT)])
    print("peak rotation deg/s: %.3f (teto 30)" % rate)
    lv = [light_levels(motion_state(1 + i * 0.25)) for i in range(4 * FRAMES + 1)]
    for name in ("lantern", "leak", "dot_emission"):
        r = max(abs(math.log(lv[i + 1][name] / lv[i][name])) * FPS * 4 for i in range(len(lv) - 1))
        print("peak |dlnE/dt| %-12s %.4f /s  (min %.3f max %.3f)" % (name, r, min(v[name] for v in lv), max(v[name] for v in lv)))
    # inicio dos movimentos na grade de 0,5 s
    for k in STATIONS:
        f_open = 1 + round(OPEN_AT[k] * FPS)
        f_close = 1 + round(CLOSE_AT[k] * FPS)
        print("station %s opens at frame %d, closes from %d (grid ok: %s)" % (k, f_open, f_close, (f_open - 1) % GRID_FRAMES == 0 and (f_close - 1) % GRID_FRAMES == 0))
    print("rotation starts at frame %d, ends at %d" % (1 + round(ROT_START * FPS), 1 + round((ROT_START + ROT_DUR) * FPS)))


if __name__ == "__main__":
    _self_test()
