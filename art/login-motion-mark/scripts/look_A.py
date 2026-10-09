"""look_A.py - lookdev do conceito A (Giro), RODADA 5 (bloco R5 sobre a rodada 4; ver o comentario do R5). Modulo reutilizavel: prancha e filme.

RODADA 4 (painel critico da rodada 3, "caixa de bombons"): ver o bloco R4 logo abaixo do DEFAULTS. Interface nova:
    drive(look, open_frac, breath, state=None)  # com state (motion_state do filme) grava tambem o CUE da faixa
    look["card_cue_node"]                        # no Value "cartao_cue" do material da faixa (o build.py grava chaves)
    luzes novas: cartao_ponto (faixa constante so no ponto, 6 mm atras da faixa dos esmaltados), cartao_macio em
    "janela" (panos + fresta escura na diagonal da faixa, so esmaltados), cartao_lustro_cru (degrade, so cruas),
    preenche_cru (sudoeste, so cruas), key_bronze pequeno e rasante, faixa_bronze horizontal (estria do anel).
    Todo cartao e emissao + transparente (coplanar/estreito tapava o cartao de tras para quem nao era receptor).
    Geometria (prancha_A_v2/v3): chanfro proprio da fenda (sem rebarba), normais do topo fixas em +Z (o n-gono
    torcia a faixa), coroa de 1 mm no anel (estria fina).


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

# --------------------------------------------------------------------------------------------- rodada 4
# Painel critico da rodada 3 (tres lentes, 5,5 / 5,5 / 6,0): "caixa de bombons". O que muda (e por que):
#   cru      : marrom-chocolate liso -> terracota seca e mais clara (+0,4 EV), sem veludo (sheen 0,20 -> 0,04),
#              rugosidade 0,80 com faixas brunidas anisotropicas, grog claro de 1,5-2,5 mm (>= 2,5 px a 1440),
#              pintas de ferro, manchas de queima +-12 % em 1-3 cm; luz propria do par cru (gemeos >= 0,85).
#   ponto    : bombom/parafuso -> mesa plana (cupula 0) em terracota esmaltada escura, sem sulcos no topo; a faixa
#              passa nele com a mesma largura das estacoes, por um cartao proprio e constante ("pessoas sempre acesas").
#   faixa    : tira 0,35 -> 0,18 m com borda definida e sem cauda (a "nevoa de algodao"); normal do verniz em duas
#              escalas (ondulacao de ~22 mm + casca de ~5 mm, no lugar da casca unica de 5,5 mm a 0,22).
#   clique   : a faixa dos esmaltados acende de vez quando o ULTIMO vao fecha (cue pela maior abertura, ~f482-500);
#              o anel ganha estria de bronze que so fecha num traco continuo com as juntas fechadas.
#   giro     : cartao macio grande (1,8 x 1,3 m, degrade) cobre o envelope: o esmalte nunca fica laranja chapado.
#   laterais : rebatedor dourado 2400 K / 9 -> 3200 K / 4,5 (laterais neon).
#   anel     : key do bronze pequeno e rasante; corpo escuro, so a estria acende (caramelo -> bronze).
#   pedra    : grao de 1-2 mm (que o H.264 come e que pesa no quadro-chave) -> manchas de 3-15 cm e veios de
#              polimento; luz da pedra menos quente (carvao, nao bandeja marrom).
#   esmalte  : escorrido claro e vitreo (sem traco escuro); selo prensado na face do entalhe que so aparece aberta.
R4 = {
    "dot": "e",
    # cru (P0-3 da rodada 4)
    "raw_lo": "#5E3428", "raw_hi": "#683B2E", "raw_sheen": 0.04, "raw_rough": 0.80, "scr_rough": 0.44,
    "burnish_rough": 0.45, "burnish_frac": 0.32, "raw_aniso": 0.15, "burnish_spec": 0.5, "burnish_scale": 22.0,
    "grog_col": "#D49C78", "grog_mix": 0.6, "grog_prob": 0.22, "grog_r": 0.20, "iron_prob": 0.20, "fire_amp": 0.12,
    "lustre": 1.0, "lustre_power": 2.0,
    "fill_raw": 6.0, "fr_az": 225.0, "fr_el": 50.0, "fr_dist": 1.15, "fr_temp": 4000.0,
    # esmaltado
    "und_str": 0.08, "und_scale": 45.0, "und_dist": 0.0010, "peel": 0.02, "peel_scale": 200.0,
    "glz_coat_r": 0.03, "glz_coat_rv": 0.015, "glz_base_spec": 0.03,
    "fill_glz": 4.5, "fg_temp": 3200.0, "slot_coat_r": 0.20, "side_desat": 0.30,
    # cartao da faixa (estreito, borda definida, sem cauda) + cue do clique
    # tira de 0,18 m com o miolo claro em ~27 % dela (~4,9 cm no cartao = ~2,5 cm no topo); croll 42 (e nao 45):
    # medido pelo mapa de espelho, a diagonal da marca cai num v constante do cartao; coff centra o miolo nela
    "card_h": 0.18, "cpeak": 0.06, "cplat": 0.20, "cfall": 0.08, "clo": 0.0, "cfeather": 0.12, "croll": 42.0, "coff": 0.060,
    "card_w": 1.2, "card_power": 24.0, "cue_lo": 0.40, "cue_g0": 0.02, "cue_g1": 0.60,
    # cartao do ponto (mesma tira, constante)
    "dcard": 1.0, "dcard_power": 14.0, "dot_coat_r": 0.03,
    # cartao macio grande (esmalte vivo no giro)
    "soft": 1.0, "soft_power": 1.0, "soft_w": 1.8, "soft_h": 1.3, "soft_dist": 1.15, "soft_lo": 0.0,
    # anel
    # bronze: o polido e METAL claro (F0 de bronze); o corpo escuro vem do que ele reflete e da patina (dieletrica,
    # rugosa). So assim a estria acende: com F0 #4E3C2C o metal refletia 5 % e nada passava de L 0,30.
    "bronze_lo": "#B08A64", "bronze_hi": "#2E241B", "bronze_rough": 0.26, "patina_rough": 0.35, "patina_cov": 0.45,
    "ringkey_power": 1.6, "ringkey_w": 0.30, "ringkey_h": 0.30, "rk_az": 40.0, "rk_el": 24.0, "rk_dist": 1.0,
    # estria: tira horizontal no angulo de espelho -> arcos no anel as 3 h e as 9 h, que so ficam continuos com as
    # juntas fechadas (01 sec. 3.8 item 3: "quatro pedacos desalinhados -> linha continua")
    "strip_power": 14.0, "strip_roll": 0.0, "strip_w": 0.9, "strip_h": 0.10,
    # pedra
    "fgrain": 0.25, "fspeck": 0.25, "fbump": 0.06, "fblot": 0.09, "fvein": 1.0,
    "floor_lo": "#1D1C1A", "floor_hi": "#292724", "amb_temp": 5200.0, "pool_temp": 4600.0, "fk_temp": 4400.0,
    "world_hex": "#0A0908",
    # render
    "clamp_indirect": 4.0,
}
# calibracao da rodada 4 (iteracoes it01-it12 a 768/64 e provas a 1440, render/film_r4/): sobrepoe o R4 acima
R4.update({
    "amb_temp": 5600.0, "und_str": 0.045, "und_scale": 38.0, "und_detail": 0.0, "peel": 0.008,
    "pillow_d": 0.00025, "cpeak": 0.03, "cplat": 0.18, "cfall": 0.04, "coff": 0.069, "glz_coat_r": 0.025,
    "card_power": 24.0, "bronze_lo": "#7A6046", "bronze_hi": "#2B261F", "patina_cov": 0.55, "patina_scale": 90.0,
    "patina_soft": 0.25, "strip_power": 12.0, "dcard_power": 7.0, "lustre_power": 20.0, "burnish_spec": 0.35,
    "burnish_rough": 0.60, "side_desat": 0.6, "lan_temp": 3000.0, "fill_raw": 7.0,
    "soft_power": 3.0, "soft_mode": "panes", "soft_lo": 0.7, "gap0": 0.10, "gap1": 0.24,
    "patina_cov": 0.12, "patina_scale": 300.0, "raw_lo": "#573024", "raw_hi": "#613628", "lus_col": "#FFC69A",
    "fvein": 0.5,
    "bronze_lo": "#7A6A58", "fg_temp": 4200.0, "dcard_power": 9.0, "glz_lo": "#9C3424", "glz_hi": "#A43827",
    "card_power": 23.0, "lustre_power": 40.0, "side_desat": 0.8, "soft_lo": 1.0, "soft_power": 3.2,
    "dcard_power": 4.0, "bronze_lo": "#766A5C",
    "cue_mode": "time", "rim_power": 100.0, "kick_power": 55.0, "card_power": 22.5,
    # cru mais calmo (a 1:1 as placas brunidas e o grog branco liam "marmore rosa / granulado de acucar")
    "burnish_spec": 0.30, "burnish_rough": 0.70, "lus_col": "#FFB27A", "grog_prob": 0.16, "grog_mix": 0.45,
    "grog_col": "#CF946C", "raw_lo": "#5C2F1F", "raw_hi": "#66341F",
    # bronze mais quente: com F0 #766A5C a estria saia prateada ("cromado", proibido no 01 sec. 3.9)
    "bronze_lo": "#82684C",
    # medido a 1440 (it19-it20): com F0 #82684C o anel ia a S 0,67 e 0,48x o topo esmaltado, e o recorte a 100 punha o
    # fio do chanfro em 0,77 (teto 0,72). Patina dieletrica neutra em 30 % (bronze envelhecido), F0 menos saturado.
    "bronze_lo": "#7C6A56", "bronze_hi": "#2B2720", "patina_cov": 0.30, "rim_power": 75.0, "kick_power": 42.0,
    # SF5: a patina de 3 mm virava "camuflagem" no macro; oxidacao fina e macia
    "patina_scale": 700.0, "patina_soft": 0.35, "peel_side": 0.06,
    # piscada (medida a 1920, f515-517, camera respirando ~0,05 px/quadro): a estria fina do anel com patina em pintas
    # cintilava (283 px com |d luma| > 12, max 66). Rugosidade 0,26 -> 0,42 e patina mais macia e larga: 7 px, max 26
    # (o resto sao os fios dos chanfros andando subpixel com a camera, nao piscada). Filter Glossy nao muda nada (e luz direta).
    "bronze_rough": 0.42, "patina_soft": 0.8, "patina_scale": 350.0,
})
DEFAULTS.update(R4)

# --------------------------------------------------------------------------------------------- rodada 5
# Painel critico da rodada 4 (tres lentes 5 / 5 / 5,5): o que mudou e por que (bloqueios citados por mais de uma lente
# primeiro). Cada chave volta ao valor da rodada 4 tirando-a deste bloco (o codigo novo fica atras de chaves com padrao 0).
#   hierarquia 1/.72 (2 lentes): o cru estava +0,58 EV MAIS CLARO que o corpo esmaltado. Topo cru -1 EV, mais vermelho
#              (matiz ~15, S ~0,72): fugir do chocolate pela textura (chamote angular, poros, sheen rasante), nao pela claridade.
#   esmalte    (2 lentes): corpo fora da faixa com S 0,93 = tinta do botao. Albedo menos vermelho; a ancora #C33C18 so no
#              terco iluminado (key mirando alem da marca, spread 50 -> degrade no corpo).
#   bandeja    (2 lentes): quebra de largura variavel so nas arestas de fora, poca no canto do entalhe, barriga sem o vinco
#              do eixo medial, chanfro direcional (sem o kicker de frente nos esmaltados).
#   janela     : montantes de bordas duras.
#   faixa      (2 lentes): mais estreita e com as duas bordas duras (linha, nao borrao).
#   ponto      (3 lentes): sem barra no topo (placa de "proibido"): a linha so no ombro; topo espelho escuro; ombro de 0,9 cm;
#              presenca por valor (corpo mais claro), borda translucida fraca e lateral acesa; selo de 9 mm nas 12 h.
#   anel       (2 lentes): bronze (matiz ~32, S <= 0,55), coroa polida 0,30 sem mosqueado, patina so nas laterais, tira
#              baixa so no anel para a estria aparecer nos arcos girando, estria do repouso mais forte (o clique).
#   clique     (3 lentes): cue da faixa 0,4 -> 0,85 (quase imperceptivel); o clique mora no vazamento que apaga em tres
#              degraus com as juntas e na estria do anel que fecha num traco.
R5 = {
    # esmalte: albedo menos vermelho (o AgX + luz quente levavam #9C3424 a S 0,93), verniz sem tinta, sem SSS no corpo;
    # key proprio perto (0,45 m, az 45, el 40, 4400 K) -> degrade no corpo (p95/p05 ~2,2)
    "glz_lo": "#8E4846", "glz_hi": "#964C4A", "coat_tint_g": 1.0, "coat_tint_b": 1.0, "glz_sss": 0.0,
    "kg_power": 0.95, "kg_dist": 0.45, "kg_az": 45.0, "kg_el": 40.0, "kg_w": 0.30, "kg_h": 0.20, "kg_temp": 4400.0,
    "fill_glz": 1.5,
    "brk_var": 1.0, "brk_col": "#CF8A60", "brk_w0": 0.04, "brk_w1": 0.15, "brk_c": 0.205, "brk_n0": 2.0, "brk_n1": 5.0,
    "pool_top": 1.0, "pool_col": "#7A2410", "pillow_blur": 0.7, "pillow_d": 0.00015, "peel": 0.05, "kick_glazed": 0.0,
    "drip_mix": 0.18,   # o escorrido claro virava mancha laranja na lateral da frente do sup-esq
    # cru: -1 EV, matiz ~16, chamote angular, poros, sheen rasante avermelhado; luz do par equilibrada pelo lado do inf-esq
    "raw_lo": "#4C1A12", "raw_hi": "#561E15", "grog_angular": 1.0, "raw_sheen": 0.25, "raw_sheen_r": 0.30,
    "raw_sheen_col": "#E09080", "key": 0.5, "fill_raw": 5.5, "bounce_raw_power": 6.0, "braw_col": "#E0D4C8",
    "lustre_power": 12.0, "lus_col": "#FFBFA0",
    # ponto: (g) ombro 0,9; terracota media com mosqueado, topo acetinado (0,14), ombro espelho (0,02); a linha so no
    # ombro (cartao de 3,2 m com o meio apagado); reflexo macio fraco no topo; lateral acesa so por difuso; selo nas 12 h
    "dot": "g", "dot_body_lo": "#662A19", "dot_body_hi": "#6E2E1C", "dot_kaki": 0.5, "dot_break": 0.0,
    "dot_coat_r": 0.02, "dot_top_coat_r": 0.14, "dot_rim_rough": 0.0, "dot_seal": 0.25, "dot_rim": 0.0,
    "dcard_power": 0.0, "dglint_power": 60.0, "dglint_w": 0.15, "dglint_h": 0.15, "dglint_tilt": 28.0, "edges_dot": 0.0,
    "dsoft_power": 4.0, "dsoft_lo": 0.5, "dkick_power": 16.0, "dkick_vis": "diffuse", "kick_dot": 0.0,
    # faixa (linha estreita de bordas duras, croll 45: sem a dobra no entalhe) e janela (montantes duros, panos de 15 cm)
    "cpeak": 0.015, "cplat": 0.11, "cfall": 0.015, "croll": 45.0, "pane": 0.15, "pane_sharp": 0.006, "soft_power": 2.0,
    # anel: bronze escuro (patina nas laterais, coroa oxidada 55 % mas polida 0,10), sem kicker/fio lateral nem key
    # proprio; a estria e uma linha fina da tira de tras (repouso, fecha com as juntas) e da tira baixa (arcos girando)
    "bronze_lo": "#5C5444", "bronze_hi": "#221F19", "bronze_rough": 0.10, "bronze_aniso": 0.2, "patina_sides": 0.55,
    "crown_ox": 0.55, "ringkey_power": 0.0, "fios_ring": 0.0, "rk_temp": 4600.0,
    "strip_power": 130.0, "strip_h": 0.025, "rstrip_power": 75.0, "rstrip_h": 0.025,
    # clique
    "cue_lo": 0.85, "leak_step": 0.12, "leak_base": 0.30, "leakk": 6.65,
}
DEFAULTS.update(R5)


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


def make_pillow_image(key, edge_cm=0.38, width_cm=1.6, sigma_cm=0.7):
    """Rodada 5: altura da barriga (0..1) a partir da SDF, SUAVIZADA (gaussiana de ~7 mm). A barriga direta da SDF tem
    vinco no eixo medial (a 45 graus no canto do entalhe): no espelho do verniz ele virava uma dobra de "forma"."""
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
    dd = np.where(inside, np.maximum(d - edge_cm, 0.0), 0.0)
    hgt = np.where(inside, 1.0 - np.exp(-dd * 2.2 / width_cm), 0.0)
    px_per_cm = S / (SDF_SIZE / CM)
    hgt = blur(hgt, sigma_cm * px_per_cm)
    return _image("pillow_" + key, hgt.astype(np.float32))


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
        self.set(n.inputs["Strength"], strength)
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


def stamp_height_x(g, img, face_x, yc, zc, size, sign=1.0):
    """Selo prensado numa face de normal +-x do objeto (rodada 4: a face do entalhe que fica de perfil no
    repouso e so vira para a camera com as estacoes abertas/girando). u corre ao longo de y."""
    x, y, z = g.sep(g.obj)
    u = g.add(g.mul(g.sub(y, yc), sign / size), 0.5)
    v = g.add(g.mul(g.sub(z, zc), 1.0 / size), 0.5)
    s = g.sep(g.image(img, g.comb(u, v, 0.0)))[0]
    near = g.mr(g.math("ABSOLUTE", g.sub(x, face_x)), 0.0004, 0.0008, 1.0, 0.0)
    return g.mul(s, near)


def slot_zone(g):
    """1 dentro da fenda do anel (r 10,6-12,4 cm, z 1,40-2,10 cm em coordenadas do objeto)."""
    x, y, z = g.sep(g.obj)
    r = g.mul(g.vmath("LENGTH", g.comb(x, y, 0.0)), 100.0)
    zc = g.mul(z, 100.0)
    a = g.mul(g.mr(r, 10.5, 10.65, 0.0, 1.0), g.mr(r, 12.35, 12.5, 1.0, 0.0))
    return g.mul(a, g.mul(g.mr(zc, 1.35, 1.42, 0.0, 1.0), g.mr(zc, 2.08, 2.15, 1.0, 0.0)))


def pillow(g, d_in, edge_cm, width_cm):
    """Barriga da face (0..1): sobe da borda do chanfro ate o plato em ~width_cm (05 sec. 3.3)."""
    dd = g.math("MAXIMUM", g.sub(d_in, edge_cm), 0.0)
    return g.sub(1.0, g.math("EXPONENT", g.mul(dd, -2.2 / width_cm)))


# --------------------------------------------------------------------------------------------- materiais
def mat_glazed(stamp_img, sdf_img, c, pillow_img=None):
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
    foot_line = g.add(0.16, g.mul(g.sub(n_mid, 0.5), 0.10))
    foot = g.mr(g.sub(zc, foot_line), -0.025, 0.025, 1.0, 0.0, smooth=True)
    if c.get("brk_var", 0.0) > 0:
        # rodada 5 (painel: "bandeja"): a quebra de largura CONSTANTE em todo o chanfro lia como borda levantada. Agora a
        # largura varia de ~1 a ~3 mm ao longo da aresta (ruido de ~3 cm), so nas arestas convexas de FORA: some perto do
        # entalhe (notch_d < 2-5 cm), onde o esmalte empoca em vez de afinar; e nunca no pe.
        n_e, _ = g.noise(P, c.get("brk_scale", 32.0), 2.0, 0.55)
        hw = g.mr(n_e, 0.30, 0.72, c.get("brk_w0", 0.04), c.get("brk_w1", 0.15), smooth=True)     # meia largura (cm)
        dcb = g.math("ABSOLUTE", g.sub(edge, c.get("brk_c", 0.205)))
        brk = g.mr(g.sub(dcb, hw), -0.012, 0.012, 1.0, 0.0, smooth=True)
        brk = g.mul(brk, g.mr(notch, c.get("brk_n0", 2.0), c.get("brk_n1", 5.0), 0.0, 1.0, smooth=True))
        brk = g.mul(g.mul(brk, g.sub(1.0, foot)), g.mr(n_mid, 0.25, 0.75, 0.75, 1.0))
    else:
        # quebra do esmalte: ~2-2,5 mm centrais do chanfro arredondado de 3,8 mm (P0-4: >= 3 px no painel)
        brk = g.mul(g.mr(edge, 0.190, 0.235, 1.0, 0.0, smooth=True), g.mr(n_mid, 0.25, 0.75, 0.6, 1.35), clamp=True)
    roll = g.mul(g.mr(g.sub(zc, foot_line), 0.0, 0.55, 1.0, 0.0, smooth=True), g.sub(1.0, foot))
    pool = g.mul(g.mul(g.mr(notch, 0.03, 0.45, 1.0, 0.0, smooth=True), g.sub(1.0, foot)), side)
    if c.get("pool_top", 0.0) > 0:
        # rodada 5: no canto interno do entalhe o esmalte empoca tambem no TOPO (#7A2410, mais vitreo), sem quebra
        ptop = g.mul(g.mr(notch, c.get("pool_top_r0", 0.10), c.get("pool_top_r1", 0.85), 1.0, 0.0, smooth=True), topm)
        pool = g.math("MAXIMUM", pool, g.mul(ptop, c["pool_top"]))
    # rodada 4: o selo saiu da face y = 15 (de frente para a camera no repouso, lia como "IO:O" no poster) para a
    # face x = 15 do entalhe, abaixo da fenda (z 0,4-1,3 cm): de perfil no repouso, de frente aos 90 graus.
    stamp = stamp_height_x(g, stamp_img, (15.0 - 24.0) * CM, -(17.3 - 24.0) * CM, 0.85 * CM, 0.0095, 1.0)
    halo = g.mul(g.mul(g.mr(d_in, 0.40, 0.95, 1.0, 0.0, smooth=True), g.mr(n_mid, 0.2, 0.8, 0.55, 1.0)), topm)
    # escorridos ao longo dos bracos (faces laterais): filetes verticais que descem do topo
    #   comprimento por filete 3-16 mm; mesmos nos dois gemeos (malha compartilhada, coords de objeto)
    pd = g.vmath("MULTIPLY", P, (170.0, 170.0, 8.0))
    dr, _ = g.noise(pd, 1.0, 1.0, 0.5)
    lane = g.mr(dr, 0.56, 0.70, 0.0, 1.0, smooth=True)       # rodada 4: espessamento de 3-6 mm, degrade macio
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
    col = g.mixc(g.math("MINIMUM", g.add(g.mul(pool, 0.95), g.add(g.mul(roll, 0.45), g.mul(stamp, 0.55))), 1.0),
                 col, g.rgb(hexlin(c.get("pool_col", "#6E2412"))))
    col = g.mixc(g.mul(drip, c.get("drip_mix", 0.35)), col, g.rgb(hexlin("#C9592F")))      # rodada 4: escorrido claro e vitreo
    if c.get("side_desat", 0.0) > 0:
        col = g.mixc(g.mul(side, c["side_desat"]), col, g.rgb(hexlin("#8A3A2A")))
    col = g.mixc(g.mul(halo, 0.45), col, g.rgb(hexlin("#B4552F")))
    col = g.mixc(g.mul(crack, 0.10), col, g.rgb(hexlin("#5A1E0C")))
    col = g.mixc(g.mul(iron, 0.85), col, g.rgb(hexlin("#3A1206")))
    col = g.mixc(g.mul(pin, 0.8), col, g.rgb(hexlin("#2A0E06")))
    col = g.mixc(g.mul(brk, c.get("brk_amt", 1.0)), col, g.rgb(hexlin(c.get("brk_col", "#C98A63"))))
    col = g.mixc(foot, col, g.rgb(hexlin("#6E4535")))
    rough = g.mixf(brk, 0.45, 0.55)
    rough = g.mixf(foot, rough, 0.80)
    coat = g.mul(g.sub(1.0, g.mul(brk, 0.75)), g.sub(1.0, foot))
    n_cv, _ = g.noise(P, 40.0, 1.0, 0.5)
    coat_r = g.add(c.get("glz_coat_r", 0.05), g.add(g.mul(g.sub(n_cv, 0.5), c.get("glz_coat_rv", 0.03)), g.mul(crack, 0.02)))
    coat_r = g.add(coat_r, g.mul(pin, 0.25))
    coat_r = g.mixf(g.math("MAXIMUM", g.math("MAXIMUM", pool, drip), g.mul(stamp, 0.8)), coat_r, 0.035)
    coat_r = g.math("MAXIMUM", coat_r, g.mul(slot_zone(g), c.get("slot_coat_r", 0.20)))
    tint = g.mixc(g.math("MAXIMUM", pool, g.mul(drip, 0.6)), g.rgb((1.0, c.get("coat_tint_g", 0.96), c.get("coat_tint_b", 0.90), 1.0)),
                  g.rgb((1.0, 0.82, 0.70, 1.0)))
    und, _ = g.noise(P, 22.0, 0.0, 0.5)
    n_base = g.bump(und, 1.0, 0.00022)
    if pillow_img is not None:
        # rodada 5: barriga por imagem SUAVIZADA (sem o vinco a 45 graus do eixo medial da SDF no canto do entalhe, que
        # lia como "canto de forma"/bandeja)
        n_base = g.bump(sdf_lookup(g, pillow_img, "tl"), 1.0, c.get("pillow_d", 0.00045), normal=n_base)
    else:
        n_base = g.bump(pillow(g, d_in, 0.38, c.get("pillow_w", 1.6)), 1.0, c.get("pillow_d", 0.00045), normal=n_base)
    n_base = g.bump(stamp, 1.0, 0.0005, normal=n_base, invert=True)
    # casca de laranja (5-6 mm, P0-4: 0,20-0,24) + crazing (0,03) + escorrido em relevo
    # rodada 4: normal do verniz em DUAS escalas. A casca unica de 5,5 mm a 0,22 era toda alta frequencia e
    # esfarelava a borda da faixa numa nevoa ("algodao/celofane"). Ondulacao de ~22 mm entorta a janela inteira
    # (como na Matiz) e a casca de ~5 mm, fraca, so texturiza por dentro dela.
    und2, _ = g.noise(P, c.get("und_scale", 45.0), c.get("und_detail", 0.0), 0.5)
    n_coat = g.bump(und2, c.get("und_str", 0.15), c.get("und_dist", 0.0010), normal=n_base)
    peel, _ = g.noise(P, c.get("peel_scale", 200.0), 2.0, 0.45)
    # casca forte so nas LATERAIS (rodada 4, SF5): no topo ela quebrava a faixa; de perto, a lateral lisa lia como
    # plastico laqueado. A faixa so aparece nos topos, entao a casca de verdade pode morar nas faces verticais.
    n_coat = g.bump(peel, g.mixf(side, c["peel"], c.get("peel_side", 0.06)), 0.0002, normal=n_coat)
    if c["craq"] > 0:
        n_coat = g.bump(g.math("MAXIMUM", crack, pin), c["craq"], 0.0002, normal=n_coat, invert=True)
    n_coat = g.bump(drip, 0.25, 0.00012, normal=n_coat)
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
    # rodada 4: o brilho do esmalte mora no VERNIZ. A especular da base (rugosidade 0,45-0,55, nivel 0,15) refletia o
    # cartao como um borrao largo: a "nevoa leitosa rosada" em volta da faixa. Base quase sem especular no corpo.
    g.set(bs.inputs["Specular IOR Level"], g.mixf(g.math("MAXIMUM", brk, foot), c.get("glz_base_spec", 0.03), 0.45))
    g.set(bs.inputs["Coat Normal"], n_coat)
    g.set(g.out.inputs["Surface"], bs.outputs[0])
    return m


def mat_raw(stamp_img, sdf_img, c):
    """Cozinha e caixa (.72): terracota crua brunida, RODADA 4 (o "chocolate ao leite" da rodada 3 acabou).
    O que separa barro de chocolate, na ordem em que o olho le:
      valor e matiz - mais clara (+0,4 EV no topo iluminado) e laranja-tijolo, sem o rosado do veludo;
      superficie    - seca e porosa (rugosidade 0,80, sheen 0,04): o acetinado liso e que imitava a florada;
      textura       - grog claro de 1,5-2,5 mm (>= 2,5 px a 1440, sobrevive ao H.264), pintas de ferro de ~1,2 mm,
                      manchas de queima de +-12 % em 1-3 cm e um flash maior de 6-8 cm;
      lustro        - faixas largas brunidas (rugosidade 0,42, anisotropia 0,5 ao longo do braco) onde o key
                      especular desenha um brilho largo e quebrado, como barro polido com seixo.
    Riscos/faixas na direcao do braco: a malha e compartilhada pelo par, entao a direcao muda por PAR, nunca por
    estacao (emenda do loop). Nada por objeto."""
    m = bpy.data.materials.new("terracota_brunida")
    g = G(m)
    P = g.obj
    x, y, z = g.sep(P)
    zc = g.mul(z, 100.0)
    edge = g.attr("edge_d")
    s = g.mr(g.sub(x, y), -0.025, 0.025, 0.0, 1.0, smooth=True)
    tan = g.vmath("NORMALIZE", g.mixv(s, (1.0, 0.0, 0.0), (0.0, -1.0, 0.0)))
    # riscos finos do brunidor (~1-1,5 mm) e faixas largas brunidas (6-12 mm) ao longo do braco
    qa = g.vmath("MULTIPLY", P, (12.0, 700.0, 700.0))
    qb = g.vmath("MULTIPLY", P, (700.0, 12.0, 700.0))
    sa, _ = g.noise(qa, 1.0, 2.0, 0.55)
    sb, _ = g.noise(qb, 1.0, 2.0, 0.55)
    scratch = g.mr(g.mixf(s, sa, sb), c.get("scr_lo", 0.60), c.get("scr_lo", 0.60) + 0.06, 0.0, 1.0, smooth=True)
    qa2 = g.vmath("MULTIPLY", P, (10.0, 110.0, 110.0))
    qb2 = g.vmath("MULTIPLY", P, (110.0, 10.0, 110.0))
    wa, _ = g.noise(qa2, 1.0, 3.0, 0.6)
    wb, _ = g.noise(qb2, 1.0, 3.0, 0.6)
    bf = c.get("burnish_frac", 0.32)
    # rodada 4 (it07): faixas lineares ao longo do braco liam como VEIO DE MADEIRA assim que acendiam. O brunido de
    # seixo deixa placas largas e irregulares (3-5 cm), nao listras: mascara isotropica de baixa frequencia.
    bn, _ = g.noise(g.vmath("ADD", P, (0.31, 0.17, 0.05)), c.get("burnish_scale", 22.0), 2.0, 0.5)
    burn = g.mr(bn, 0.58 - bf * 0.35, 0.68 - bf * 0.35, 0.0, 1.0, smooth=True)
    n_big, _ = g.noise(P, 9.0, 3.0, 0.5)
    n_mid, _ = g.noise(P, 120.0, 3.0, 0.5)
    # grog claro (chamote) 1,5-2,5 mm em ~2,5 % da area: celulas de 5 mm, raio 0,20 +- 25 %
    grog = g.speck(P, 200.0, c.get("grog_r", 0.20), c.get("grog_prob", 0.22), 0, soft=0.30, rvar=0.25)
    grog2 = g.speck(g.vmath("ADD", P, (0.13, 0.41, 0.27)), 340.0, 0.16, 0.18, 2, soft=0.35, rvar=0.3)   # grao fino
    # pintas de ferro ~1,2 mm em ~1,6 %
    iron = g.speck(g.vmath("ADD", P, (0.37, 0.11, 0.53)), 260.0, 0.16, c.get("iron_prob", 0.20), 1, soft=0.35, rvar=0.3)
    v3 = g.voronoi(P, 55.0, "F1")
    r3 = g.sep(v3.outputs["Color"])[2]
    edge_zone = g.mr(edge, 0.10, 0.25, 1.0, 0.0, smooth=True)
    chip = g.mul(g.mul(g.mr(v3.outputs["Distance"], 0.07, 0.10, 1.0, 0.0, smooth=True), g.mr(r3, 0.955, 0.96, 0.0, 1.0)), edge_zone)
    wear = g.mr(edge, 0.10, 0.24, 1.0, 0.0, smooth=True)
    foot = g.mr(zc, 0.16, 0.28, 1.0, 0.0, smooth=True)
    stamp = stamp_height_x(g, stamp_img, (33.0 - 24.0) * CM, -(17.75 - 24.0) * CM, 0.85 * CM, 0.0095, -1.0)
    base = g.mixc(g.mr(n_big, 0.3, 0.7), g.rgb(hexlin(c["raw_lo"])), g.rgb(hexlin(c["raw_hi"])))
    # manchas de queima +-12 % em 1-3 cm e flash de 6-8 cm (+-6 %)
    fa = c.get("fire_amp", 0.12)
    fire, _ = g.noise(P, 55.0, 2.0, 0.55)
    base = g.mixc(1.0, base, g.gray(g.mr(fire, 0.3, 0.7, 1.0 - fa, 1.0 + fa)), blend="MULTIPLY")
    flash, _ = g.noise(P, 14.0, 1.0, 0.5)
    base = g.mixc(g.mr(flash, 0.45, 0.75, 0.0, 0.30), base, g.rgb(hexlin("#5E2414")))     # sombra de fogo (reducao)
    col = g.mixc(g.mul(wear, 0.45), base, g.rgb(hexlin("#A55A3E")))                     # quina gasta, mais clara
    col = g.mixc(g.mul(foot, 0.6), col, g.rgb(hexlin("#5A362C")))
    col = g.mixc(g.mul(iron, 0.85), col, g.rgb(hexlin("#2E1208")))
    pores = None
    if c.get("grog_angular", 0.0) > 0:
        # rodada 5 (painel: "pate de salmao com granulado"): o grog redondo, claro e macio (com halo) virou chamote
        # ANGULAR de 0,6-1,5 mm (Voronoi Minkowski 0,55 = lascas), 70 % escuro #3A1408 e 30 % claro #D8A888, borda dura;
        # os pontos brancos caem ~60 %. Poros de 0,3-0,6 mm so na normal (acesos pelo recorte baixo, rasante).
        def chips(vec, scale, rad, prob, ch):
            v = g.node("ShaderNodeTexVoronoi", feature="F1", voronoi_dimensions="3D", distance="MINKOWSKI")
            g.set(v.inputs["Vector"], vec)
            v.inputs["Scale"].default_value = scale
            v.inputs["Exponent"].default_value = 0.55
            v.inputs["Randomness"].default_value = 1.0
            cc = g.sep(v.outputs["Color"])
            rr = g.add(rad * 0.55, g.mul(cc[(ch + 1) % 3], rad * 0.9))
            m_ = g.node("ShaderNodeMapRange", interpolation_type="LINEAR", clamp=True)
            g.set(m_.inputs[0], v.outputs["Distance"])
            g.set(m_.inputs[1], g.mul(rr, 0.88))
            g.set(m_.inputs[2], rr)
            m_.inputs[3].default_value = 1.0
            m_.inputs[4].default_value = 0.0
            return g.mul(m_.outputs[0], g.mr(cc[ch], 1.0 - prob, 1.0 - prob + 0.004, 0.0, 1.0))
        g_dark = chips(g.vmath("ADD", P, (0.21, 0.07, 0.33)), c.get("grog_scale", 420.0), 0.22, c.get("grog_dark_p", 0.30), 0)
        g_lite = chips(g.vmath("ADD", P, (0.47, 0.29, 0.11)), c.get("grog_scale", 420.0) * 0.9, 0.22, c.get("grog_lite_p", 0.12), 1)
        col = g.mixc(g.mul(g_dark, 0.85), col, g.rgb(hexlin("#3A1408")))
        col = g.mixc(g.mul(g_lite, c.get("grog_lite_mix", 0.75)), col, g.rgb(hexlin("#D8A888")))
        grog = g.math("MAXIMUM", g_dark, g_lite)
        pv = g.voronoi(g.vmath("ADD", P, (0.05, 0.61, 0.19)), c.get("pore_scale", 1100.0), "F1")
        pc = g.sep(pv.outputs["Color"])[2]
        pores = g.mul(g.mr(pv.outputs["Distance"], 0.10, 0.24, 1.0, 0.0, smooth=True), g.mr(pc, 0.55, 0.56, 0.0, 1.0))
    else:
        col = g.mixc(g.mul(grog2, 0.45), col, g.rgb(hexlin("#C99272")))
        col = g.mixc(g.mul(grog, c.get("grog_mix", 0.6)), col, g.rgb(hexlin(c.get("grog_col", "#E3B48E"))))
    col = g.mixc(chip, col, g.rgb(hexlin("#C27A56")))
    col = g.mixc(g.mul(stamp, 0.45), col, g.rgb(hexlin("#4A1E12")))
    rough = g.add(c["raw_rough"], g.mul(g.sub(n_mid, 0.5), 0.10))
    rough = g.mixf(burn, rough, c.get("burnish_rough", 0.42))
    rough = g.mixf(g.mul(scratch, c.get("scr_mix", 0.3)), rough, c.get("scr_rough", 0.44))
    rough = g.mixf(g.mul(wear, 0.5), rough, 0.50)
    rough = g.mixf(foot, rough, 0.88)
    rough = g.mixf(g.math("MAXIMUM", chip, grog), rough, 0.90)
    und, _ = g.noise(P, 24.0, 0.0, 0.5)
    hgt = g.add(g.mul(und, 0.25), g.add(g.mul(scratch, -0.02), g.mul(chip, -1.0)))
    nb = g.bump(hgt, 1.0, 0.0006)
    nb = g.bump(pillow(g, sdf_lookup(g, sdf_img, "tr"), 0.25, 1.4), 1.0, 0.0003, normal=nb)
    nb = g.bump(stamp, 1.0, 0.0005, normal=nb, invert=True)
    gr, _ = g.noise(P, 1400.0, 2.0, 0.5)
    nb = g.bump(g.add(gr, g.add(g.mul(grog, 0.8), g.mul(iron, -0.4))), 0.08, 0.0001, normal=nb)
    if pores is not None:
        nb = g.bump(pores, c.get("pore_str", 0.08), 0.0003, normal=nb, invert=True)
    bs = g.node("ShaderNodeBsdfPrincipled", subsurface_method="RANDOM_WALK")
    g.set(bs.inputs["Base Color"], col)
    g.set(bs.inputs["Roughness"], rough)
    g.set(bs.inputs["Normal"], nb)
    g.set(bs.inputs["Anisotropic"], g.mul(burn, c.get("raw_aniso", 0.5)))
    g.set(bs.inputs["Tangent"], tan)
    bs.inputs["Subsurface Weight"].default_value = 0.04
    bs.inputs["Subsurface Radius"].default_value = (1.0, 0.45, 0.25)
    bs.inputs["Subsurface Scale"].default_value = 0.001
    g.set(bs.inputs["Specular IOR Level"], g.mixf(burn, 0.25, c.get("burnish_spec", 0.55)))
    bs.inputs["Sheen Weight"].default_value = c["raw_sheen"]
    bs.inputs["Sheen Roughness"].default_value = c.get("raw_sheen_r", 0.5)
    bs.inputs["Sheen Tint"].default_value = hexlin(c["raw_sheen_col"]) if c.get("raw_sheen_col") else (1.0, 0.86, 0.76, 1.0)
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
    pat, _ = g.noise(P, c.get("patina_scale", 45.0), 3.0, 0.55)
    groove = g.mr(g.math("ABSOLUTE", g.sub(rr, 0.115)), 0.0004, 0.0009, 1.0, 0.0, smooth=True)
    pc = c.get("patina_cov", 0.45)
    pw = c.get("patina_soft", 0.10)
    patina = g.math("MAXIMUM", g.mr(pat, 0.75 - pc * 0.5 - pw * 0.5, 0.75 - pc * 0.5 + pw * 0.5, 0.0, 0.9), groove)
    if c.get("patina_sides", 0.0) > 0:
        # rodada 5 (painel: "palitos de canela / cortica"): a coroa e metal polido, sem mosqueado; a patina mora so nas
        # laterais (onde a mao nao poliu), quase uniforme
        nzr = g.math("ABSOLUTE", g.sep(g.geo.outputs["Normal"])[2])
        crown = g.mr(nzr, 0.55, 0.85, 0.0, 1.0, smooth=True)
        patina = g.mixf(crown, g.math("MAXIMUM", patina, c["patina_sides"]),
                        g.math("MAXIMUM", g.mul(groove, 0.6), c.get("crown_ox", 0.0)))
    base = g.mixc(patina, g.rgb(hexlin(c["bronze_lo"])), g.rgb(hexlin(c["bronze_hi"])))
    base = g.mixc(g.mul(g.mr(br, 0.3, 0.7), 0.20), base, g.rgb(hexlin("#8A6A4C")))
    r0 = c["bronze_rough"]
    rough = g.add(r0 - 0.05, g.add(g.mul(g.sub(br, 0.5), 0.08), g.mul(patina, c.get("patina_rough", 0.12))))
    bs = g.node("ShaderNodeBsdfPrincipled")
    g.set(bs.inputs["Base Color"], base)
    g.set(bs.inputs["Metallic"], g.sub(1.0, g.mul(patina, 0.85)))      # patina = oxido (dieletrico), polido = metal
    g.set(bs.inputs["Roughness"], rough)
    bs.inputs["Anisotropic"].default_value = c.get("bronze_aniso", 0.8)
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
    # rodada 4 (painel: "bombom / cabeca de parafuso"): (e) mesa de topo PLANO em terracota esmaltada escura,
    # ~-1 EV do esmaltado, SEM sulcos no topo (torno so na parede, fino); a faixa passa com a largura das estacoes.
    "e": {"H": 3.6, "dome": 0.0, "shoulder": 0.50, "draft": 8.0, "coat_r": 0.03, "peel": 0.02,
          "body_lo": "#6A2C16", "body_hi": "#743018", "top_grooves": False, "wall_grooves": True, "lip": 0.0},
    # (f) = (e) com labio osso de 2-3 mm no ombro (teste do painel)
    "f": {"H": 3.6, "dome": 0.0, "shoulder": 0.50, "draft": 8.0, "coat_r": 0.03, "peel": 0.02,
          "body_lo": "#6A2414", "body_hi": "#742816", "top_grooves": False, "wall_grooves": True, "lip": 1.0},
    # rodada 5 (painel: "placa de PROIBIDO" + "buraco escuro"): (g) = (e) com ombro mais largo (0,9 cm), onde a linha
    # de luz entra e sai em dois brilhos curtos (10h30 e 4h30) em vez de uma barra pelo topo; topo plano = espelho
    # escuro; ombro com verniz de 0,02 (as estacoes passam refletidas nele no giro: o centro nao gira).
    "g": {"H": 3.6, "dome": 0.0, "shoulder": 0.90, "draft": 8.0, "coat_r": 0.03, "peel": 0.02,
          "body_lo": "#7A3420", "body_hi": "#843A22", "top_grooves": False, "wall_grooves": True, "lip": 0.0},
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


def mat_dot(c, seal_img=None):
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
    if not v.get("top_grooves", True):
        groove = g.mul(groove, 0.0)
    # torno na parede (rodada 4): linhas horizontais de 2,5 mm, rasas, so na parede com saida
    wallm = g.mr(nzd, 0.10, 0.35, 1.0, 0.0, smooth=True)
    wph = g.math("FRACT", g.add(g.mul(zc, 4.0), g.mul(g.sub(wob, 0.5), 0.12)))
    wgr = g.mul(g.mr(g.math("ABSOLUTE", g.sub(wph, 0.5)), 0.0, 0.22, 1.0, 0.0, smooth=True), wallm)
    if not v.get("wall_grooves", False):
        wgr = g.mul(wgr, 0.0)
    fine = g.math("SINE", g.add(g.mul(r2, 2 * math.pi / 0.0006), g.mul(wob, 4.0)))   # estrias finissimas do torno
    n_big, _ = g.noise(P, 30.0, 1.0, 0.5)
    body = g.mixc(g.mr(n_big, 0.3, 0.7), g.rgb(hexlin(c.get("dot_body_lo", v["body_lo"]))), g.rgb(hexlin(c.get("dot_body_hi", v["body_hi"]))))
    body = g.mixc(g.mul(g.speck(P, 120.0, 0.08, 0.25, 1), 0.7), body, g.rgb(hexlin("#2A0C05")))
    kaki, _ = g.noise(P, 60.0, 4.0, 0.6)
    body = g.mixc(g.mr(kaki, 0.40, 0.75, 0.0, c.get("dot_kaki", 0.30)), body, g.rgb(hexlin("#3A1408")))
    body = g.mixc(g.mul(groove, 0.35), body, g.rgb(hexlin("#2E0E06")))        # esmalte empoca no sulco
    # quebra do esmalte no ombro (aresta convexa), sutil: o barro claro aparece
    rimb = g.mul(g.mul(g.mr(nzd, 0.42, 0.58, 0.0, 1.0, smooth=True), g.mr(nzd, 0.74, 0.88, 1.0, 0.0, smooth=True)),
                 g.mr(wob, 0.25, 0.75, 0.5, 1.0))
    body = g.mixc(g.mul(rimb, c.get("dot_break", 0.22)), body, g.rgb(hexlin("#A85A3A")))
    if v.get("lip", 0.0) > 0:
        body = g.mixc(g.mul(rimb, v["lip"]), body, g.rgb(hexlin("#E9DFCF")))         # (f) labio osso
    body = g.mixc(g.mul(wgr, 0.25), body, g.rgb(hexlin("#3A0E06")))
    seal = None
    if c.get("dot_seal", 0.0) > 0:
        # rodada 5: selo de 9 mm prensado no topo do ponto, voltado para as 12 h (a excecao do 01 sec. 3.9): referencia
        # PARADA da propria marca no centro - no giro as estacoes andam e o selo nao, entao se ve que o centro nao gira.
        # O esmalte empoca nas linhas do relevo (mais escuro) e afina nas bordas (barro claro): le pelo valor, nao so pelo
        # reflexo. Coordenadas de objeto do ponto (que nunca gira).
        sz = c.get("dot_seal_size", 0.0095)
        su = g.add(g.mul(x, 1.0 / sz), 0.5)
        sv = g.add(g.mul(g.sub(y, c.get("dot_seal_y", 0.024)), 1.0 / sz), 0.5)
        seal = g.mul(g.sep(g.image(seal_img, g.comb(su, sv, 0.0)))[0], topm)
        body = g.mixc(g.mul(seal, c["dot_seal"]), body, g.rgb(hexlin("#B4633E")))
    peel, _ = g.noise(P, 125.0, 2.0, 0.45)                                     # casca de 8 mm
    n_coat = g.bump(peel, v["peel"], 0.0002)
    n_coat = g.bump(groove, 0.15, c.get("groove_d", 0.00025), normal=n_coat, invert=True)
    n_coat = g.bump(g.mul(fine, topm), 0.02 if v.get("top_grooves", True) else 0.0, 0.00002, normal=n_coat)
    n_coat = g.bump(wgr, 0.05, 0.00025, normal=n_coat, invert=True)
    n_base = g.bump(groove, 0.15, c.get("groove_d", 0.00025), invert=True)
    if seal is not None:
        n_coat = g.bump(seal, 1.0, 0.0004, normal=n_coat, invert=True)
        n_base = g.bump(seal, 1.0, 0.0004, normal=n_base, invert=True)
    emv = g.node("ShaderNodeValue")
    emv.name = "lanterna_forca"
    emv.outputs[0].default_value = 0.0
    if c.get("dot_rim", 0.0) > 0:
        # rodada 5: borda translucida acesa pela lanterna (o esmalte afina no ombro convexo e o barro deixa passar a luz
        # de dentro): um anel quente estreito no ombro, quebrado pelo ruido do esmalte. A forca vem do drive() (respiracao).
        rim_m = g.mul(g.mul(g.mr(nzd, c.get("rim_n0", 0.30), c.get("rim_n1", 0.55), 0.0, 1.0, smooth=True),
                            g.mr(nzd, c.get("rim_n2", 0.80), c.get("rim_n3", 0.95), 1.0, 0.0, smooth=True)),
                      g.mr(wob, 0.2, 0.8, 0.55, 1.0))
        glow = g.mul(rim_m, emv.outputs[0])
    else:
        glow = g.mul(g.mr(zc, 0.0, 0.5, 1.0, 0.0, smooth=True), emv.outputs[0])   # so a base da parede
    bs = g.node("ShaderNodeBsdfPrincipled", subsurface_method="RANDOM_WALK")
    g.set(bs.inputs["Base Color"], body)
    bs.inputs["Roughness"].default_value = 0.30
    g.set(bs.inputs["Normal"], n_base)
    bs.inputs["Subsurface Weight"].default_value = c.get("dot_sss", 0.08)
    bs.inputs["Subsurface Radius"].default_value = (1.0, 0.5, 0.3)
    bs.inputs["Subsurface Scale"].default_value = 0.003
    g.set(bs.inputs["Coat Weight"], g.sub(1.0, g.mul(rimb, 0.4)))
    n_cr, _ = g.noise(P, 50.0, 1.0, 0.5)
    # no ombro convexo o esmalte e um pouco menos espelhado (o fio lateral fazia um ponto a 255 ali)
    ccr = g.add(g.add(c.get("dot_coat_r", v["coat_r"]), g.mul(g.sub(n_cr, 0.5), 0.02)), g.mul(rimb, c.get("dot_rim_rough", 0.06)))
    if c.get("dot_top_coat_r") is not None:
        # rodada 5: topo acetinado (verniz do topo mais aspero que o do ombro): a mesa nao espelha a linha como barra
        ccr = g.mixf(topm, ccr, c["dot_top_coat_r"])
    g.set(bs.inputs["Coat Roughness"], ccr)
    bs.inputs["Coat IOR"].default_value = c.get("dot_ior", 1.47) if v.get("top_grooves", True) else c.get("dot_ior4", 1.45)
    bs.inputs["Coat Tint"].default_value = (1.0, 0.95, 0.88, 1.0)
    g.set(bs.inputs["Coat Normal"], n_coat)
    # rodada 4: a base (rugosidade 0,30) refletia o cartao do ponto pelo topo inteiro (disco branco); brilho so no verniz
    bs.inputs["Specular IOR Level"].default_value = 0.3 if v.get("top_grooves", True) else 0.0
    bs.inputs["Emission Color"].default_value = hexlin(c.get("dot_rim_col", "#FFB27A"))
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
    # rodada 4: manchas de baixa frequencia +-8-10 % em 3-15 cm (sobrevivem ao H.264 e nao pesam no quadro-chave)
    # no lugar do grao de 1-2 mm (que o encode comia: passa-alta 1,12 -> 0,91, correlacao 0,43, e pulsava a cada I)
    b1_, _ = g.noise(P, 11.0, 2.0, 0.5)     # ~9 cm
    b2_, _ = g.noise(P, 24.0, 2.0, 0.5)     # ~4 cm
    fb = c.get("fblot", 0.0)
    val = g.mul(val, g.add(1.0, g.add(g.mul(g.sub(b1_, 0.5), 2.0 * fb), g.mul(g.sub(b2_, 0.5), 1.1 * fb))))
    # veios de polimento: linhas finas e sinuosas, mais claras e mais polidas
    vn = g.node("ShaderNodeTexNoise", noise_dimensions="3D")
    g.set(vn.inputs["Vector"], g.vmath("MULTIPLY", P, (2.2, 7.0, 2.2)))
    vn.inputs["Scale"].default_value = 1.0
    vn.inputs["Detail"].default_value = 4.0
    vn.inputs["Roughness"].default_value = 0.55
    vn.inputs["Distortion"].default_value = 1.6
    vein = g.mul(g.mr(g.math("ABSOLUTE", g.sub(vn.outputs["Fac"], 0.5)), 0.0, 0.018, 1.0, 0.0, smooth=True), c.get("fvein", 0.0))
    val = g.mul(val, g.add(1.0, g.mul(vein, 0.10)))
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
    rough = g.add(rough, g.mul(vein, -0.12))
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


def mat_card(name, w, h, strength, col_hex, mode="band", lo=0.35, feather=0.15, peak=0.42, plateau=0.0, fall=None,
             cue=None, ugap=None):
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
        if ugap:
            # rodada 5: tira com o MEIO apagado (|x| < ugap0 m): o topo plano do ponto (que reflete o meio) fica espelho
            # escuro, e so o ombro (normal inclinada, reflete as pontas) mostra a linha - dois brilhos curtos na diagonal
            prof = g.mul(prof, g.mr(g.math("ABSOLUTE", x), ugap[0], ugap[1], 0.0, 1.0, smooth=True))
    elif mode == "panes":
        # rodada 4: janela de estudio (varios panos macios separados por montantes escuros) com degrade 1 -> lo.
        # Num topo de 13 cm cabe ~1 montante em qualquer pose do giro: o esmalte sempre mostra uma borda de reflexo
        # (p95/p05 alto) e a casca de laranja aparece nela, em vez do laranja chapado.
        cu, cv = PANE[0] / w, PANE[0] / h
        fu_ = g.math("FRACT", g.add(g.mul(u, 1.0 / cu), PANE[2]))
        fv_ = g.math("FRACT", g.add(g.mul(v, 1.0 / cv), PANE[3]))
        lw = PANE[1] / PANE[0]
        if PANE_SHARP > 0:
            # rodada 5 (painel: "a janela virou um degrade macio"): montante escuro de largura PANE[1] com bordas DURAS
            # (transicao de PANE_SHARP m): no esmalte a janela le como janela, formas nitidas passando no giro
            tu, tv = 0.5 * PANE_SHARP / PANE[0], 0.5 * PANE_SHARP / PANE[0]
            mu = g.mul(g.mr(fu_, 0.5 * lw - tu, 0.5 * lw + tu, 0.0, 1.0), g.mr(fu_, 1.0 - 0.5 * lw - tu, 1.0 - 0.5 * lw + tu, 1.0, 0.0))
            mv = g.mul(g.mr(fv_, 0.5 * lw - tv, 0.5 * lw + tv, 0.0, 1.0), g.mr(fv_, 1.0 - 0.5 * lw - tv, 1.0 - 0.5 * lw + tv, 1.0, 0.0))
        else:
            mu = g.mul(g.mr(fu_, 0.0, lw, 0.0, 1.0, smooth=True), g.mr(fu_, 1.0 - lw, 1.0, 1.0, 0.0, smooth=True))
            mv = g.mul(g.mr(fv_, 0.0, lw, 0.0, 1.0, smooth=True), g.mr(fv_, 1.0 - lw, 1.0, 1.0, 0.0, smooth=True))
        prof = g.mul(g.mr(v, 0.0, 1.0, 1.0, lo, smooth=True), g.mul(mu, mv))
        if PANE_GAP[1] > 0:
            # fresta escura ao longo da diagonal da faixa: onde os esmaltados MORAM no repouso o pano nao reflete
            # (o poster fica com a faixa e a ancora #C33C18 limpas); no giro eles passam pelos panos dos lados
            a = math.radians(PANE_GAP[2])
            perp = g.math("ABSOLUTE", g.sub(g.mul(x, math.sin(a)), g.mul(y, math.cos(a))))
            prof = g.mul(prof, g.mr(perp, PANE_GAP[0], PANE_GAP[1], 0.0, 1.0, smooth=True))
        prof = g.mul(prof, g.mul(g.mr(v, 0.0, feather, 0.0, 1.0, smooth=True), g.mr(v, 1.0 - feather, 1.0, 1.0, 0.0, smooth=True)))
    elif mode == "grad":
        # rodada 4: cartao macio grande, degrade 1 -> lo ao longo do lado curto, bordas macias
        prof = g.mr(v, 0.0, 1.0, 1.0, lo, smooth=True)
        prof = g.mul(prof, g.mul(g.mr(v, 0.0, feather, 0.0, 1.0, smooth=True), g.mr(v, 1.0 - feather, 1.0, 1.0, 0.0, smooth=True)))
    elif mode == "soft":
        prof = g.mr(v, 0.0, 1.0, lo, 1.0)
        prof = g.mul(prof, g.mul(g.mr(v, 0.0, feather, 0.0, 1.0, smooth=True), g.mr(v, 1.0 - feather, 1.0, 1.0, 0.0, smooth=True)))
    else:
        prof = g.mul(g.mr(v, 0.0, 0.3, 0.0, 1.0, smooth=True), g.mr(v, 0.7, 1.0, 1.0, 0.0, smooth=True))
    fu = g.mul(g.mr(u, 0.0, feather, 0.0, 1.0, smooth=True), g.mr(u, 1.0 - feather, 1.0, 1.0, 0.0, smooth=True))
    em = g.node("ShaderNodeEmission")
    em.inputs["Color"].default_value = hexlin(col_hex)
    st = g.mul(g.mul(prof, fu), strength)
    if cue:
        cv = g.node("ShaderNodeValue")
        cv.name = cue
        cv.outputs[0].default_value = 1.0
        st = g.mul(st, cv.outputs[0])
        m["cue_node"] = cue
    g.set(em.inputs["Strength"], st)
    # rodada 4: cartao = emissao + transparente. Superficie so de emissao TERMINA o raio de quem nao e receptor
    # (light linking so tira a emissao): a faixa dos esmaltados e a do ponto, no mesmo plano, se tapavam uma a outra
    # (faixa em manchas, ponto sem faixa) e as bordas escuras do cartao estreito tapavam o cartao macio atras dele.
    if TRANSPARENT_CARDS:
        tr = g.node("ShaderNodeBsdfTransparent")
        add = g.node("ShaderNodeAddShader")
        g.set(add.inputs[0], em.outputs[0])
        g.set(add.inputs[1], tr.outputs[0])
        g.set(g.out.inputs["Surface"], add.outputs[0])
    else:
        g.set(g.out.inputs["Surface"], em.outputs[0])
    return m


TRANSPARENT_CARDS = True
PANE = (0.30, 0.06, 0.0, 0.0)   # tamanho do pano (m), largura do montante (m), fase u, fase v
PANE_GAP = (0.10, 0.0, 41.8)    # fresta: distancia (m) em que comeca e termina a rampa, angulo da diagonal no cartao
PANE_SHARP = 0.0                # rodada 5: largura da borda do montante (m); 0 = degrade da rodada 4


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
    # rodada 4: key do bronze pequeno e rasante (o grande de 1,4 x 1,0 iluminava o anel por igual: "caramelo")
    rkpos = sph(math.radians(c.get("rk_az", 70.0)), math.radians(c.get("rk_el", 50.0)), c.get("rk_dist", 1.108))
    L["ringkey"] = _area(scene, "key_bronze", c["ringkey_w"], c["ringkey_h"], rkpos, (0.0, 0.0, 0.017),
                         c["ringkey"] * c["ringkey_power"], c.get("rk_temp", 3800.0))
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
    # rodada 4: luz propria do par cru, alta, frente-esquerda (sudoeste), so difusa: o key de tras-direita da
    # 1,5x mais luz no sup-dir que no inf-esq (gemeos a 0,64); esta, mais perto do inf-esq, iguala o par (>= 0,85)
    frpos = sph(math.radians(c.get("fr_az", 225.0)), math.radians(c.get("fr_el", 50.0)), c.get("fr_dist", 1.15))
    L["fill_raw"] = _area(scene, "preenche_cru", 0.9, 0.9, frpos, (0.0, 0.0, 0.0), c.get("fill_raw", 0.0),
                          c.get("fr_temp", 4000.0), spread=90.0, vis="diffuse")

    az0, el0, _ = camera_pose(0.0, el_base)
    tgt_top = Vector((0.0, 0.0, CAM_TGT_Z))
    rest = objs.get("rest")
    if rest:   # pose de repouso vinda do encanamento do filme (radianos, como camera_pose devolve)
        az0, el0 = float(rest.get("cam_az", az0)), float(rest.get("cam_el", el0))
        if rest.get("target") is not None:
            tgt_top = Vector(rest["target"])
    card_pos = sph(az0 + math.pi, el0, 1.0, tgt_top)

    def card(name, w, h, pos, roll_deg, mat, receivers, offset_v=0.0, offset_n=0.0):
        me = bpy.data.meshes.new(name)
        me.from_pydata([(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [], [[0, 1, 2, 3]])
        me.update()
        ob = _link(scene, bpy.data.objects.new(name, me))
        q = (tgt_top - pos).to_track_quat("Z", "Y") @ Quaternion((0.0, 0.0, 1.0), math.radians(roll_deg))
        ob.rotation_euler = q.to_euler()
        ob.location = pos + q @ Vector((0.0, offset_v, -offset_n))   # offset_n: para tras (longe do alvo)
        me.materials.append(mat)
        ob.visible_camera = False
        ob.visible_diffuse = False
        ob.visible_shadow = False
        ob.visible_transmission = False
        ob.visible_volume_scatter = False
        ob.light_linking.receiver_collection = receivers
        ob["role"] = "LIGHT"
        return ob

    # rodada 4: a faixa dos esmaltados (estreita, com cue do clique) e a do ponto (mesma tira, constante) sao dois
    # cartoes no MESMO lugar: a linha continua passa pelo centro o filme inteiro, e so os trechos das estacoes
    # se apagam e voltam ("a luz sempre cruza o centro; as estacoes voltam para ela")
    C["card"] = _coll("cartao_recebe", glazed)
    band_kw = dict(lo=c["clo"], feather=c["cfeather"], peak=c["cpeak"], plateau=c["cplat"],
                   fall=c["cfall"] if c["cfall"] > 0 else None)
    L["card"] = card("cartao_faixa", c["card_w"], c["card_h"], card_pos, c["croll"],
                     mat_card("cartao_faixa_em", c["card_w"], c["card_h"], c["card"] * c["card_power"], c["card_col"], "band",
                              cue="cartao_cue", **band_kw),
                     C["card"], offset_v=c["coff"])
    C["dcard"] = _coll("cartao_ponto_recebe", [dot])
    dw, dh = c.get("dcard_w", c["card_w"]), c.get("dcard_h", c["card_h"])
    dug = (c["dcard_gap0"], c["dcard_gap1"]) if c.get("dcard_gap0") else None
    dband = dict(band_kw)
    if c.get("dcard_plat") is not None:
        dband["plateau"] = c["dcard_plat"]
    L["dcard"] = card("cartao_ponto", dw, dh, card_pos, c.get("dcard_roll", c["croll"]),
                      mat_card("cartao_ponto_em", dw, dh, c.get("dcard", 1.0) * c.get("dcard_power", 0.0),
                               c["card_col"], "band", ugap=dug, **dband),
                      C["dcard"], offset_v=c.get("dcard_off_v", c["coff"]), offset_n=c.get("dcard_off_n", 0.006))   # 6 mm atras: coplanar, o raio pulava um dos dois
    if c.get("dglint_power", 0.0) > 0:
        # rodada 5 (painel: "placa de proibido" x "a linha tem de passar pelo centro"): a linha de luz entra e sai do ponto
        # em DOIS brilhos curtos no ombro, as 10h30 e as 4h30 (na diagonal da marca), e o topo fica sem barra. Um cartao
        # pequeno por brilho, no angulo de espelho da normal do ombro (inclinada dglint_tilt graus) vista da camera de
        # repouso; so o ponto recebe. O ponto nunca gira e a camera orbita 5 graus: o brilho anda pouco pelo ombro.
        C["dglint"] = _coll("brilho_ombro_recebe", [dot])
        cv = Vector((math.cos(el0) * math.cos(az0), math.cos(el0) * math.sin(az0), math.sin(el0)))
        top = Vector((0.0, 0.0, c.get("dglint_z", 0.034)))
        tilt = math.radians(c.get("dglint_tilt", 28.0))
        gw, gh = c.get("dglint_w", 0.10), c.get("dglint_h", 0.05)
        for nm, (dx, dy) in (("1030", (-1.0, 1.0)), ("0430", (1.0, -1.0))):
            hx, hy = dx / math.sqrt(2.0), dy / math.sqrt(2.0)
            nrm = Vector((hx * math.sin(tilt), hy * math.sin(tilt), math.cos(tilt)))
            r = 2.0 * nrm.dot(cv) * nrm - cv
            pos = top + r.normalized() * c.get("dglint_dist", 1.0)
            me = bpy.data.meshes.new("brilho_ombro_" + nm)
            me.from_pydata([(-gw / 2, -gh / 2, 0), (gw / 2, -gh / 2, 0), (gw / 2, gh / 2, 0), (-gw / 2, gh / 2, 0)], [], [[0, 1, 2, 3]])
            me.update()
            ob = _link(scene, bpy.data.objects.new("brilho_ombro_" + nm, me))
            ob.rotation_euler = (top - pos).to_track_quat("Z", "Y").to_euler()
            ob.location = pos
            me.materials.append(mat_card("brilho_ombro_em_" + nm, gw, gh, c["dglint_power"], c.get("card_col", "#FFE6CC"),
                                         "line", feather=0.30))
            for attr in ("visible_camera", "visible_diffuse", "visible_shadow", "visible_transmission", "visible_volume_scatter"):
                setattr(ob, attr, False)
            ob.light_linking.receiver_collection = C["dglint"]
            ob["role"] = "LIGHT"
            L["dglint_" + nm] = ob
    if c.get("dsoft_power", 0.0) > 0:
        # rodada 5 (painel: o ponto virou "buraco" e "placa de proibido"): o topo do ponto reflete um degrade macio e fraco
        # proprio (sem a barra): espelho escuro com volume, como objeto preto brilhante de estudio; a linha fica no ombro
        C["dsoft"] = _coll("cartao_ponto_macio_recebe", [dot])
        dsw, dsh = c.get("dsoft_w", 1.2), c.get("dsoft_h", 1.0)
        L["dsoft"] = card("cartao_ponto_macio", dsw, dsh, sph(az0 + math.pi + math.radians(c.get("dsoft_daz", 0.0)),
                                                              el0 + math.radians(c.get("dsoft_del", 0.0)), c.get("dsoft_dist", 1.1), tgt_top),
                          c.get("dsoft_roll", 0.0),
                          mat_card("cartao_ponto_macio_em", dsw, dsh, c["dsoft_power"], c.get("dsoft_col", "#FFE2C8"), "grad",
                                   lo=c.get("dsoft_lo", 0.15), feather=0.2),
                          C["dsoft"], offset_n=0.02)
    # o ponto fica fora do cartao macio: com verniz de 0,03 ele virava um espelho claro (mediana 1,5x a do esmaltado)
    C["soft"] = _coll("cartao_macio_recebe", glazed)
    L["soft"] = card("cartao_macio", c.get("soft_w", 1.0), c.get("soft_h", 0.75),
                     sph(az0 + math.pi, el0, c.get("soft_dist", 1.12), tgt_top), c.get("soft_roll", 0.0),
                     mat_card("cartao_macio_em", c.get("soft_w", 1.0), c.get("soft_h", 0.75), c["soft"] * c["soft_power"],
                              "#FFE2C8", c.get("soft_mode", "grad"), lo=c.get("soft_lo", 0.0), feather=0.18),
                     C["soft"])
    C["strip"] = _coll("faixa_recebe", rings)
    sw, sh = c.get("strip_w", 0.60), c.get("strip_h", 0.12)
    L["strip"] = card("faixa_bronze", sw, sh, card_pos, c.get("strip_roll", 15.0),
                      mat_card("faixa_emissao", sw, sh, c["strip"] * c["strip_power"], "#FFE6CC", "line", feather=0.10),
                      C["strip"], offset_n=0.012)
    # lustro do cru brunido (rodada 4): cartao grande no angulo de espelho, so especular, so nas cruas -> as faixas
    # brunidas (rugosidade 0,42, anisotropia ao longo do braco) acendem um brilho largo; o seco (0,80) quase nao
    C["lustre"] = _coll("lustro_cru_recebe", raw)
    # degrade ao longo da diagonal da faixa (roll -48): o sup-dir e o inf-esq (no anti-diagonal) recebem o mesmo
    # nivel no centro (gemeos iguais), e cada topo cru ganha um degrade de lustro de uma ponta a outra
    lw_, lh_ = c.get("lus_w", 1.2), c.get("lus_h", 0.5)
    L["lustre"] = card("cartao_lustro_cru", lw_, lh_,
                       sph(az0 + math.pi, el0, c.get("soft_dist", 1.15) + 0.02, tgt_top), c.get("lus_roll", -48.2),
                       mat_card("cartao_lustro_em", lw_, lh_, c.get("lustre", 1.0) * c.get("lustre_power", 0.0),
                                c.get("lus_col", "#FFD2AE"), "grad", lo=c.get("lus_lo", 0.05), feather=0.12),
                       C["lustre"])
    # rodada 5: o recorte de tras (tira de 2 m) desenhava um arco longo no ombro de tras do ponto ("borda de tampa") e
    # escondia os dois brilhos da linha; o ponto sai dos fios (edges_dot 0) e fica com os brilhos proprios
    C["edges"] = _coll("fios_recebem", stations + rings + ([dot] if c.get("edges_dot", 1.0) else []))
    for k in ("rim", "kick", "side"):
        L[k].light_linking.receiver_collection = C["edges"]
    if not c.get("fios_ring", 1.0):
        # rodada 5: no bronze polido (0,16) o kicker e o fio lateral viravam brilho largo no anel inteiro (anel claro, "osso");
        # o anel fica so com o recorte de tras + as duas tiras dele
        C["edges_nr"] = _coll("fios_sem_anel", stations + ([dot] if c.get("edges_dot", 1.0) else []))
        L["side"].light_linking.receiver_collection = C["edges_nr"]
    if not c.get("kick_glazed", 1.0) or not c.get("kick_dot", 1.0):
        # rodada 5 (painel: "bandeja"): o fio do kicker de frente acendia o chanfro dos esmaltados voltado para a camera e o
        # contorno claro ficava com largura constante em volta do topo. Chanfro direcional: aceso atras e a direita
        # (recorte + fio lateral), escuro na frente e a esquerda.
        C["kick"] = _coll("kicker_recebe", (glazed if c.get("kick_glazed", 1.0) else []) + raw
                          + (rings if c.get("fios_ring", 1.0) else []) + ([dot] if c.get("kick_dot", 1.0) else []))
        L["kick"].light_linking.receiver_collection = C["kick"]
    if c.get("dkick_power", 0.0) > 0:
        # rodada 5: kicker baixo so do ponto (light linking): a lateral do ponto saia quase preta (L p50 0,009)
        L["dkick"] = _area(scene, "kicker_ponto", c.get("dkick_w", 0.5), c.get("dkick_h", 0.12),
                           (c.get("dkick_x", 0.35), c.get("dkick_y", -0.95), c.get("dkick_z", 0.10)), (0.0, 0.0, 0.015),
                           c["dkick_power"], c.get("dkick_temp", 3600.0), vis=c.get("dkick_vis", "all"))
        C["dkick"] = _coll("kicker_ponto_recebe", [dot])
        L["dkick"].light_linking.receiver_collection = C["dkick"]
    if c.get("rstrip_power", 0.0) > 0:
        # rodada 5 (painel: arcos abertos = "palitos de canela", sem resposta metalica): tira horizontal so glossy, baixa
        # (az -30, el 13), so no anel: a coroa anisotropica dos arcos girando passa por ela e acende a estria de metal
        rpos = sph(math.radians(c.get("rstrip_az", -30.0)), math.radians(c.get("rstrip_el", 13.0)), c.get("rstrip_dist", 1.0), tgt_top)
        rw_, rh_ = c.get("rstrip_w", 0.9), c.get("rstrip_h", 0.05)
        L["rstrip"] = card("faixa_bronze_giro", rw_, rh_, rpos, 0.0,
                           mat_card("faixa_bronze_giro_em", rw_, rh_, c["rstrip_power"], "#FFE6CC", "line", feather=0.10),
                           C["strip"])
    C["bounce"] = _coll("rebatimento_recebe", stations + rings + [dot])
    L["bounce"].light_linking.receiver_collection = C["bounce"]
    C["fill_glz"] = _coll("preenche_esmalte_recebe", glazed)
    L["fill_glz"].light_linking.receiver_collection = C["fill_glz"]
    C["bounce_raw"] = _coll("rebatimento_cru_recebe", raw)
    L["bounce_raw"].light_linking.receiver_collection = C["bounce_raw"]
    C["fill_raw"] = _coll("preenche_cru_recebe", raw)
    L["fill_raw"].light_linking.receiver_collection = C["fill_raw"]
    if c.get("kg_power", 0.0) > 0:
        # rodada 5 (painel: "ancora aplicada a face inteira", corpo do esmalte chapado S 0,93): key PROPRIO dos
        # esmaltados, perto (0,65 m) e no eixo da diagonal oposta (az 45: os gemeos tl/br na mesma distancia), so difuso.
        # A queda 1/d^2 + spread faz o degrade dentro de cada topo: o terco voltado ao key chega na ancora #C33C18, o
        # resto cai mais escuro e menos saturado (rebatedor osso + janela). O key principal fica so nas cruas e no ponto.
        kgpos = sph(math.radians(c.get("kg_az", 45.0)), math.radians(c.get("kg_el", 50.0)), c.get("kg_dist", 0.65))
        L["key_glz"] = _area(scene, "key_esmalte", c.get("kg_w", 0.5), c.get("kg_h", 0.35), kgpos,
                             (c.get("kgx", 0.0), c.get("kgy", 0.0), 0.0), c["kg_power"], c.get("kg_temp", 3800.0),
                             spread=c.get("kg_spread", 60.0), vis="diffuse")
        C["key_glz"] = _coll("key_esmalte_recebe", glazed)
        L["key_glz"].light_linking.receiver_collection = C["key_glz"]
        C["key"] = _coll("key_recebe", raw + [dot])
    else:
        C["key"] = _coll("key_recebe", stations + [dot])
    L["key"].light_linking.receiver_collection = C["key"]
    C["key_spec"] = _coll("key_brilho_recebe", raw)
    L["key_spec"].light_linking.receiver_collection = C["key_spec"]
    C["floor"] = _coll("pedra_recebe", [floor])
    for k in ("pool", "floorkey", "amb"):
        L[k].light_linking.receiver_collection = C["floor"]
    C["ringkey"] = _coll("key_bronze_recebe", rings)
    L["ringkey"].light_linking.receiver_collection = C["ringkey"]

    L["lantern"] = _point(scene, "lanterna", (0, 0, 0.022), 0.028, 0.0, temp=c.get("lan_temp", 2100))
    L["leak"] = _point(scene, "lanterna_vazamento", (0, 0, 0.012), 0.035, 1.0)
    leak_profile(L["leak"].data, 1.0)
    C["lantern"] = _coll("lanterna_recebe", stations + rings)
    L["lantern"].light_linking.receiver_collection = C["lantern"]
    L["lantern"].light_linking.blocker_collection = _coll("lanterna_bloqueia", stations + rings)
    L["leak"].light_linking.receiver_collection = _coll("so_pedra", [floor])
    L["leak"].light_linking.blocker_collection = _coll("vazamento_bloqueia", stations + (rings if c.get("leak_ring_shadow", 1.0) else []))
    return L, C, card_pos


def _ss(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3.0 - 2.0 * x)


def card_cue_time(c, t):
    """Clique por TEMPO (rodada 4, depois do animatic): a rampa pela abertura caia ~100 % em 15 quadros e a caixa da
    marca variava 14 %/s (teto 10 %/s). Agora: 1 -> cue_lo enquanto o salao sai (cue_open), e cue_lo -> 1 em 1,2 s
    terminando quando a ULTIMA junta fecha (17,0 s = f511): ~63 % da subida em 0,5 s (>= 30 % pedidos), < 50 % no
    f481 e 100 % no f511, caixa da marca ~9 %/s."""
    lo = c.get("cue_lo", 1.0)
    o0, o1 = c.get("cue_open", (2.6, 3.8))
    k0, k1 = c.get("cue_close", (15.8, 17.0))
    down = _ss((t - o0) / (o1 - o0))
    up = _ss((t - k0) / (k1 - k0))
    return 1.0 - (1.0 - lo) * (down - up)


def card_cue(c, max_gap_cm):
    """Clique de luz (rodada 4): nivel da faixa dos esmaltados pela MAIOR abertura entre as quatro estacoes.
    1 com tudo encaixado; cue_lo com qualquer estacao a mais de cue_g1 cm. A rampa (smoothstep) cai em ~f478-500,
    quando o ultimo vao (o das 6/9 h) fecha; na abertura, quando o salao sai (~f80-100)."""
    g0, g1, lo = c.get("cue_g0", 0.02), c.get("cue_g1", 0.6), c.get("cue_lo", 1.0)
    t = min(1.0, max(0.0, (max_gap_cm - g0) / max(g1 - g0, 1e-6)))
    ss = t * t * (3.0 - 2.0 * t)
    return lo + (1.0 - lo) * (1.0 - ss)


def leak_steps(c, t):
    """Rodada 5 (painel: "o clique e um dimmer"): o vazamento da lanterna pela abertura de cada junta. Sobe em tres degraus
    quando as juntas abrem (2,5 / 3,0 / 3,5 s) e apaga em tres degraus quando fecham (16,0 / 16,5 / 17,0 s = f481/496/511):
    o clique e a luz que deixa de passar, nao a faixa acendendo."""
    a, w = c.get("leak_step", 0.0), c.get("leak_step_w", 0.35)
    if a <= 0:
        return 0.0
    tot = 0.0
    for o_, k_ in zip(c.get("leak_open", (2.5, 3.0, 3.5)), c.get("leak_close", (16.0, 16.5, 17.0))):
        tot += _ss((t - o_) / w) - _ss((t - (k_ - w)) / w)
    return a * tot


def drive(look, open_frac, breath=1.0, state=None):
    """Por quadro (P2-9): lanterna = K (0,45 + 0,5 aberto) L; vazamento = K (0,30 + 0,25 aberto) L.
    K_lan = 0,5 (P0-4: -1 EV nas faces internas). Emissao do ponto so com as estacoes abertas.
    Rodada 4: com `state` (motion_state do filme), o cue do cartao da faixa segue a maior abertura."""
    c, L = look["cfg"], look["lights"]
    cue_node = look.get("card_cue_node")
    if cue_node is not None:
        if state is not None and "t" in state and c.get("cue_mode", "time") == "time":
            cue_node.outputs[0].default_value = card_cue_time(c, state["t"])
        else:
            gap = max(state["offset_cm"].values()) if state is not None else 3.5 * open_frac
            cue_node.outputs[0].default_value = card_cue(c, gap)
    L["lantern"].data.energy = c["lan_k"] * (0.45 + 0.5 * open_frac) * breath * c["lan"]
    steps = leak_steps(c, state["t"]) if (state is not None and "t" in state) else 0.0
    leak_profile(L["leak"].data, c["leakk"] * (c.get("leak_base", 0.30) + 0.25 * open_frac + steps) * breath * c["leak"])
    em = look["dot_emission_node"]
    if em is not None:
        if c.get("dot_rim", 0.0) > 0:
            em.outputs[0].default_value = c["dot_rim"] * breath * (1.0 + c.get("dot_rim_open", 0.0) * open_frac)
        else:
            em.outputs[0].default_value = c["emit"] * open_frac * breath
    return {"lantern": L["lantern"].data.energy, "leak": L["leak"].data.energy,
            "dot_emit": em.outputs[0].default_value if em is not None else 0.0,
            "card_cue": cue_node.outputs[0].default_value if cue_node is not None else 1.0}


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
    global TRANSPARENT_CARDS
    TRANSPARENT_CARDS = bool(float(c.get("card_transp", 1)))
    global PANE
    PANE = (c.get("pane", 0.30), c.get("pane_frame", 0.06), c.get("pane_pu", 0.0), c.get("pane_pv", 0.0))
    global PANE_GAP
    PANE_GAP = (c.get("gap0", 0.10), c.get("gap1", 0.0), c.get("gap_ang", 41.8))
    global PANE_SHARP
    PANE_SHARP = float(c.get("pane_sharp", 0.0))
    stamp = make_stamp_image()
    fp, halo = make_footprint_image()
    pil = make_pillow_image("tl", sigma_cm=c["pillow_blur"]) if c.get("pillow_blur", 0.0) > 0 else None
    M = {"glazed": mat_glazed(stamp, make_sdf_image("tl"), c, pil),
         "raw": mat_raw(stamp, make_sdf_image("tr"), c),
         "bronze": mat_bronze(c), "dot": mat_dot(c, stamp), "floor": mat_floor(fp, halo, c)}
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
    bg.inputs["Color"].default_value = hexlin(c.get("world_hex", "#0B0907"))
    bg.inputs["Strength"].default_value = 0.25 * c["world"]
    em = M["dot"].node_tree.nodes[M["dot"]["emission_node"]]
    cm = L["card"].data.materials[0]
    cue_node = cm.node_tree.nodes.get(cm["cue_node"]) if "cue_node" in cm else None
    grade = {"look": c["look"], "exposure": c["exposure"], "left_ev": VIG_LEFT_EV, "corner_ev": -0.35,
             "desat": 0.20, "desat_below": SHADOW_L, "floor_hex": FLOOR_HEX}   # nomes do scripts/film/grade.py
    return {"cfg": c, "materials": M, "lights": L, "collections": C, "card_pos": list(card_pos),
            "dot_emission_node": em, "card_cue_node": cue_node, "objs": objs, "grade": grade,
            "notes": "look_A rodada 5 (painel da rodada 4: hierarquia 1/.72, corpo do esmalte S 0,76, ponto sem barra com brilhos no "
                     "ombro e selo, anel de bronze, clique por vazamento + cue 0,85); ponto variante %s" % c["dot"]}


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
    cy.sample_clamp_indirect = DEFAULTS.get("clamp_indirect", 10.0)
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
