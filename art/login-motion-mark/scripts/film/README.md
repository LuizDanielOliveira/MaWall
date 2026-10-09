# Filme A · Giro: encanamento (06 §3, P2-8, P2-10 e P2-11)

Constrói a cena **uma vez**, anima por chaves LINEAR em todo quadro, audita sem tocar no `.blend`,
faz o animatic, renderiza retomando de onde parou e mede o peso do vídeo com o perfil do encoder.
Roteiro: 01 §3.6–3.7 (18 s, 30 fps, quadros 1–540, o 541 é o 1 por meia-volta). Arquitetura: 02 §3.

Pasta pesada: `art/login-motion-mark/render/film/` (ignorada pelo git). Recibos JSON pequenos são
copiados para `art/login-motion-mark/review/film/`. Animatic em `art/login-motion-mark/animatic/`
(ignorada pelo git).

## Arquivos

| Arquivo | O que faz |
| --- | --- |
| `motion.py` | Coreografia em Python puro (sem bpy): `motion_state`, poses, câmera, forma da luz, permutação. `python.exe motion.py` faz o autoteste. |
| `build.py` | Constrói a cena do zero (`--factory-startup`), grava as chaves de 0 a 542, aplica o look e a gradação, salva `giro.blend`, `scene-manifest.json` e `build-report.json` (impressão digital). |
| `look_stub.py` | Look provisório: materiais e luzes do `prancha_A_v2.py` atrás de `apply_look(scene, objs)`. |
| `grade.py` | Gradação no compositor (a conta do `grade()` numpy do v2: vinheta, sombras menos saturadas, piso `#120E0A`). |
| `checks.py` | Medidas na cena viva, usadas pelo build e pelo validate. |
| `validate.py` | Auditoria somente leitura: oito portões, `validation-report.json` no formato do encoder. |
| `animatic.py` | Animatic 512² (Cycles 16 amostras por padrão, ou EEVEE/Workbench), MP4, contact sheet, emenda e curva de brilho. |
| `render.py` | Render final retomável por quadro (sidecar JSON), trava da GPU por lote curto, `--finalize` no formato do helper e `--review` com máscara e régua. |
| `proxy_encode.py` | Proxy de 3 s com os filtros e flags do `encode-login-motion.mjs`, extrapolado para 18 s, mais cintilação e faixas. |
| `common.py` | Caminhos, trava da GPU, SHA, projeção, impressão digital. |
| `mask_pass.py` | Passe de máscara (pass_index + normais) e matrizes da câmera e das estações por quadro, no formato do `medir_A_v3`. Somente leitura. |
| `prova.py` | Provas em movimento: `encode` (perfil do encoder no tamanho nativo, lista de quadros livre), `flicker` (cintilação da casca sob a faixa, compensada pela homografia do topo), `encaixe` (curva da faixa voltando), `seam`. |
| `sf5_macro.py` | SF5: câmera macro de 200 mm a 45 cm da face interna do entalhe do sup-esq, pose aberta (quadro 181), sem motion blur. Somente leitura. |
| `style_frames.py` | SF1–SF6 a partir dos quadros do filme: copia para `prancha/film-SF*.png`, mede com o `medir_A_v5` (rodada 5), monta os compostos do login (SF6, nas faixas reais do `login.css` e no passe mobile) e as miniaturas. |
| `iter_r5.py` | Rodada 5: iteração de lookdev. Constrói a cena em memória (`build.py --fast`, ~8 s), renderiza quadros, grava a máscara e mede com o `medir_A_v5`. `--variants "a=1;a=2"` faz um build por variante, `--border` recorta, `--framing mobile` renderiza o passe 720×480. Nunca salva `.blend`. |
| `iter_show.py` | Resumo compacto dos `iter-report.json` (esmalte, cru, ponto, faixa, anel). |

## Comandos (Git Bash, a partir da raiz do repositório)

```sh
B="C:/Program Files/Blender Foundation/Blender 5.2/blender.exe"
PY="C:/Program Files/Blender Foundation/Blender 5.2/5.2/python/bin/python.exe"
S=art/login-motion-mark/scripts/film
W=art/login-motion-mark/render/film

# 0. autoteste da coreografia (sem Blender)
"$PY" $S/motion.py

# 1. build (padrão: look_A da rodada 3; --look look_stub volta ao da rodada 2; --look-cfg sobrepõe chaves do look)
"$B" --background --factory-startup --python-exit-code 1 --python $S/build.py -- [--look look_A] [--framing film|v2] [--look-cfg craq=0.03]

# 2. auditoria (somente leitura; ~100 s, inclui renders curtos com a trava da GPU)
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/validate.py
#    para o portão final antes da noite: --pixel-res 1920 --pixel-samples 256

# 3. animatic 512² + contact sheet + emenda (Cycles ~2 min; --engine eevee ~2,5 min; --engine workbench)
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/animatic.py -- --with-541

# 4. quadros de revisão em qualidade final, com máscara e régua do v2 (review/review-report.json)
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/render.py -- --review

# 5. janela de medida (pico do giro) e proxy de encode
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/render.py -- --frames 241-330 --resume
"$PY" $S/proxy_encode.py --range 241-330

# 6. noite: render completo (repetir o MESMO comando depois de uma queda: retoma pelos sidecars)
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/render.py -- --frames 1-540 --resume --finalize

# 6b. provas em movimento (768²/64 spp, com motion blur) e style frames 1440²/256
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/render.py -- --frames 1-30,250-280,391-541 --res 768 --samples 64 --out-dir $W/prova768
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/mask_pass.py -- --frames 1,250-280,391-541 --res 768 --out-dir $W/prova768/masks
"$PY" $S/prova.py flicker --frames-dir $W/prova768 --masks $W/prova768/masks --range 250-280 --out $W/prova768/flicker.json --sheet $W/prova768/flicker-crops.png
"$PY" $S/prova.py encaixe --frames-dir $W/prova768 --masks $W/prova768/masks --range 391-541 --out $W/prova768/encaixe.json
"$PY" $S/prova.py encode --frames-dir $W/prova768 --frames 250-280 --out art/login-motion-mark/animatic/prova-giro.mp4
"$PY" $S/prova.py encode --frames-dir $W/prova768 --frames 470-541 --out art/login-motion-mark/animatic/prova-encaixe.mp4
"$PY" $S/prova.py encode --frames-dir $W/prova768 --frames 490-540,1-30 --out art/login-motion-mark/animatic/prova-emenda.mp4
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/render.py -- --frames 1,181,293,496 --res 1440 --samples 256 --out-dir $W/sf1440
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/mask_pass.py -- --frames 1,181,293,496 --res 1440 --out-dir $W/sf1440/masks
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/sf5_macro.py -- --out $W/sf1440/sf5.png --el 38 --az 30 --tx 17.0
"$PY" $S/style_frames.py --frames-dir $W/sf1440 --masks $W/sf1440/masks --sf5 $W/sf1440/sf5.png

# 6c. rodada 4 (o que rodou em 09/10): SF + quadros de revisao do giro, SF5 no selo novo, provas, piscada, curvas, peso
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/render.py -- --frames 1,181,241,293,330,391,496 --res 1440 --samples 256 --out-dir $W/sf1440_r4
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/mask_pass.py -- --frames 1,181,241,293,330,391,496 --res 1440 --out-dir $W/sf1440_r4/masks
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/sf5_macro.py -- --out $W/sf1440_r4/sf5.png --frame 293 --face x15 --el 24 --az 4 --tz 0.90
"$PY" $S/style_frames.py --frames-dir $W/sf1440_r4 --masks $W/sf1440_r4/masks --sf5 $W/sf1440_r4/sf5.png      # mede com o medir_A_v4
"$PY" $S/prova.py curve --frames-dir $W/animatic/cycles --range 1-540 --out art/login-motion-mark/review/film/curvas-animatic-r4.json
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/render.py -- --frames 470-541 --res 1920 --samples 256 --out-dir $W/frames_r4
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/mask_pass.py -- --frames 470-541 --res 1920 --out-dir $W/frames_r4/masks
"$PY" $S/prova.py blink --frames-dir $W/frames_r4 --masks $W/frames_r4/masks --range 500-541 --out art/login-motion-mark/review/film/prova-piscada-500-541-r4.json
"$PY" $S/prova.py encode --frames-dir $W/frames_r4 --frames 470-541 --size 1440 --out art/login-motion-mark/animatic/prova-encaixe-1440-final.mp4
"$PY" $S/proxy_encode.py --frames-dir $W/frames_r4 --range 241-330 --tag _giro_r4_g540 --x264-params keyint=540:min-keyint=540:scenecut=0

# 6d. rodada 5 (09/10): iteracao, quadros de prova, passe mobile, emenda no video decodificado, teto por janela de 2 %
"$B" --background --factory-startup --python-exit-code 1 --python $S/iter_r5.py -- --out-dir render/film_r5/itNN --frames 1,293 --res 768 --samples 64 [--variants "k=v;k=v"] [--border x0,y0,x1,y1]
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/render.py -- --frames 1,181,241,293,330,391,470,496,511 --res 1440 --samples 256 --out-dir $W/sf1440_r5
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/mask_pass.py -- --frames 1,181,241,293,330,391,470,496,511 --res 1440 --out-dir $W/sf1440_r5/masks
"$B" --background --factory-startup --python-exit-code 1 --python $S/iter_r5.py -- --out-dir render/film_r5/mobile --framing mobile --frames 1,241,263,293,345,470,496 --res 720 --samples 256 --no-measure
"$PY" $S/style_frames.py --frames-dir $W/sf1440_r5 --masks $W/sf1440_r5/masks --sf5 $W/sf1440_r5/sf5.png --mobile-dir art/login-motion-mark/render/film_r5/mobile
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/render.py -- --frames 470-541,241-330 --res 1920 --samples 256 --out-dir $W/frames_r5
"$B" --background --disable-autoexec $W/giro.blend --python-exit-code 1 --python $S/mask_pass.py -- --frames 470-541,283-303 --res 1920 --out-dir $W/frames_r5/masks
"$PY" $S/prova.py clique --frames-dir $W/frames_r5 --masks $W/frames_r5/masks --range 470-541 --out art/login-motion-mark/review/film/prova-clique-r5.json
"$PY" $S/prova.py ringflicker --frames-dir $W/frames_r5 --masks $W/frames_r5/masks --range 283-303 --out art/login-motion-mark/review/film/prova-estria-283-303-r5.json
"$PY" $S/prova.py seamgop --frames-dir $W/frames_r5 --range 471-540 --loop-frame 541 --size 1440 --out art/login-motion-mark/review/film/prova-emenda-gop-r5.json
"$PY" $S/prova.py ceiling --frames-dir $W/animatic/cycles --range 1-525 --out art/login-motion-mark/review/film/teto-janela-2pct-animatic-r5.json
"$PY" $S/prova.py encode --frames-dir $W/frames_r5 --frames 470-541 --size 1440 --gop 540 --out art/login-motion-mark/animatic/prova-encaixe-1440-final.mp4

# 7. encode (só depois do perfil mark-30fps-18s no encoder, 02 §3.7; hoje ele recusa 18 s)
node restaurant-os/scripts/design/encode-login-motion.mjs --work ../art/login-motion-mark/render/film \
  --validation validation-report.json --ffmpeg "restaurant-os/.local/dev/tools/python/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v7.1.exe"
```

No PowerShell, troque `$B` por `& "C:\Program Files\Blender Foundation\Blender 5.2\blender.exe"`.

## Contrato do look (`apply_look(scene, objs)`)

`objs`: `stations` {tl, tr, br, bl}, `rings` {tl, tr, br, bl} (quartos q0–q3, filhos das estações),
`dot`, `floor`, `camera`, `station_info` e `rest` (pose de repouso da câmera, para os cartões). Os
gêmeos tl/br e tr/bl compartilham a malha. O look não anima nada. O build aceita duas formas:

- **stub:** devolve `{"anim": {"lantern": (luz, base), "leak": (luz, base), "dot_emission": (socket, base)}}`.
  O build grava `energia(f) = base × nível(f)`, com o nível de `motion.light_levels` (fórmulas do P2-9).
- **look_A:** tem `drive(look, aberto, respiração)`. O build chama o `drive` do próprio look em cada
  quadro e grava o resultado como chaves. Também usa `look.build_dot_mesh(DEFAULTS["dot"])` para o
  ponto e traduz `SHADOW_L`, `FLOOR_HEX` e `cfg["look"/"exposure"]` para o `grade.py`.

O padrão do build é o `look_A`; `--look look_stub` volta ao look da rodada 2. `--look-cfg chave=valor,...` sobrepõe o `DEFAULTS` do look_A sem editar o arquivo (A/B).

## Decisões do encanamento (precisam do aval do diretor de arte)

1. **Giro = senoide exata.** O bezier `(0.37, 0, 0.63, 1)` do 01 §3.6 e do v2 chega a **30,08°/s**,
   acima do teto de 30°/s do próprio 01. A senoide exata `(1 − cos πt)/2`, que é a curva que o 01
   descreve ("senoidal", "29,8°/s"), dá **29,76°/s**. A diferença máxima é de 0,35° de giro.
2. **Enquadramento do filme = os números do 01.** Com o enquadramento dos style frames (2,2 m, centro
   y 0,53, marca a 37,3%), a quina do inf-dir entra **42 px** (a 1920) na zona do texto (x < 0,52,
   y > 0,77), duas vezes, aos 45° e aos 135° do giro. Padrão do filme: **36% de largura** (01 §1 A e
   §3.2) e **centro y 0,51** (abaixo do teto de 0,53 do 01 §3.2). Órbita, descida e aproximação de
   8 cm ficam iguais. Folga medida: texto +5,5 px, marca do HTML +11,7 px. Na faixa de 140 px do
   mobile, o repouso agora cabe inteiro. `--framing v2` volta ao enquadramento dos style frames (e o
   validate reprova).
3. **Rotação das estações em quaternião.** Em Euler, π não é um float: no quadro 541 o inf-dir fica
   em −2π, a 1,75e-7 rad do 0 do sup-esq no quadro 1. O path tracing amplifica isso (a mesma semente
   leva os caminhos glossy para outro lugar): eram 25 LSB em 1.975 px. Em quaternião, 0° e 180° são
   exatos. O `loop_transform_error` medido é **0,0** e 541 × 1 difere em no máximo 1 LSB (0,002% dos px).
4. **Gradação no compositor** (Convert to Display AgX + look → linear → as contas do v2 → view
   Standard). Comparada ao `grade()` numpy do v2 no mesmo render: no máximo 2 LSB, média 0,24 (a
   diferença é o dither do Blender, que é fixo por pixel).
5. **OIDN da GPU não é determinístico** (medido: o mesmo quadro duas vezes difere até 1,2 LSB em
   ~19% dos px; o Cycles sem denoise e o OIDN na CPU repetem bit a bit). Por isso a emenda é julgada com
   OIDN na CPU, e o render final usa a GPU por velocidade (`render.py --denoise cpu` se o dono preferir
   quadros bit a bit, a um custo de segundos por quadro).

6. **Look padrão = `look_A` (rodada 3)**, com uma mudança feita na integração e medida: o relevo do craquelê no
   verniz (`craq`) foi de 0,03 para **0** e o cartão de 24,4 para **24,0**. O craquelê de verdade é uma rede de
   trincas dentro do esmalte, sob uma superfície lisa: aparece na cor (mantida), não no reflexo. Em relevo, cada
   aresta de célula quebrava a faixa em veios brancos ("papel-alumínio amassado" no pôster). Régua no SF1 do filme:
   22/27 → **23/27** (P1-5d passa). Volta com `--look-cfg craq=0.03,card_power=24.4`.
7. **GOP e peso.** Com o grão da pedra (P1-6), o quadro-chave pesa 40–100× um P/B: na janela do encaixe a 1440
   CRF 20, os dois I somam metade dos bytes. O `proxy_encode.py` agora extrapola também pelo GOP (9 quadros-chave em
   18 s × média dos I + o resto × média dos P/B), além do ×(540/n), que conta I demais numa janela curta.

## O que o validate mede (todos precisam passar)

0 contrato do manifesto com o encoder (avisa que o encoder de hoje só aceita 8 s a 30 fps) ·
1 emenda por permutação tl↔br, tr↔bl, q0↔q2, q1↔q3 em 541×1, 540,75×0,75, 541,25×1,25, 540,5×0,5 e
542×2, com câmera, luzes, emissão e foco sem permutação, e segunda diferença na emenda não maior que no
resto do filme · 2 pixel 541×1 ≤ 1 LSB (OIDN na CPU) e, na GPU, não pior que o próprio ruído ·
3 nenhum vértice da marca nas zonas calmas em 2.161 amostras, e envelope dentro da faixa mobile ·
4 giro ≤ 30°/s, ponto ≤ 320 px/s no master de 2048, luz: área com variação > 10%/s ≤ 2% (sonda que
renderiza o mesmo quadro com a luz de f e a de f+15) · 5 inícios na grade de 0,5 s, 3,5 s parados
atravessando a emenda, sem quique · 6 gêmeos com a mesma malha, material e coleções, nada por objeto
no shader, pegadas simétricas por 180° · 7 paths do `BrandMark.tsx` iguais ao `markgeo`, IoU da
silhueta ≥ 0,995 por canto e do círculo do ponto (centro < 0,05 un.), raios do anel, e impressão
digital do `.blend` igual à do build.

## Rodada 5, medida em 09/10/2026 (mesma máquina)

| Prova | Resultado |
| --- | --- |
| Build + validate | Build ~30 s (`--fast` da iteração: ~8 s); **validate 8/8**; emenda 541×1 = 1 LSB (OIDN na CPU); sonda de luz 1,8 % de área (f103) e, novo, **pior janela de 2 % do quadro = 5,2 %/s** (teto 10 %/s). |
| Style frames 1440/256 | SF1 **12/19** no `medir_A_v5` (rodada 4 no mesmo medidor: 4/19). Detalhe em `prancha/A-notas.md` (Rodada 5). |
| Render final 1920²/256 + motion blur | **18,4 s/quadro** (mediana de 192 quadros: 1–30, 241–330, 470–541) → filme ≈ 2,8 h. |
| Clique | cue 0,85→1 (miolo da faixa +11 %), vazamento dentro da marca −11 % em três patamares (f481/496/511), juntas do anel alinham no f511. Sutil. |
| Emenda no vídeo | GOP 540 sem scenecut nos clipes; o salto P(540)→I(1) continua (chão \|dY\|>=2 em 2,9 %, bordas p99,9 18,8); nenhuma variante de x264 fecha (`prova-emenda-gop*-r5.json`, `prova-emenda-codec-r5.json`). |
| Passe mobile | `--framing mobile` 720×480: 0 px na marca do HTML, envelope dentro das faixas de 200 e 140 px. O recorte do mestre colide (390×200: 2.136 px; 375×140: 12.861). |
| Peso | 1440 CRF 20 GOP 540: 2,35–2,51 MB; mobile CRF 22: 0,49–0,53 MB (`review/film/film-bytes-r5.json`). |

## Rodada 4, medida em 09/10/2026 (mesma máquina)

| Prova | Resultado |
| --- | --- |
| Build + validate | Build ~33 s; **validate 8/8** (emenda 1 LSB com OIDN na CPU; sonda de luz **1,8 %** do quadro no f103, o *cue* da abertura; 0 vértices nas zonas calmas; giro 29,76°/s; ponto 291,5 px/s; **sem o aviso da rebarba**). |
| Render final 1920² 256 spp + motion blur | **17,3 s/quadro** (mediana, 470–541) e 18,0 s (241–330, pico do giro): filme ≈ 540 × 17,7 s = **2,6 h**. |
| Style frames 1440/256 | SF1 v3 18/27, rodada 4 8/11 (`prancha/film-SF-medidas.json`). p95/p05 do topo esmaltado ≥ 1,92 em 181/241/293/330/391. |
| Clique | Miolo da faixa (L > 0,5): 0,034 % (f481) → 0,39 % (f491) → 0,55 % (f511); caixa da marca no máximo 9,5 %/s (0,5 s). |
| Piscada (1920, 500–541) | |Δ luma| máx 39 (rodada 3: 119); o pixel da boca da fenda fica em 42–55. O resto é subpixel da câmera e some no f539–540. |
| Cintilação (768, 250–280) | 12 % do detalhe fino muda sob a faixa (rodada 3: 24 %), seguindo a peça. |
| Peso | 1440 CRF 20 GOP 60: 2,79–2,93 MB; GOP 540: 2,35–2,51; mobile CRF 22: 0,59–0,63 (`review/film/film-bytes-r4.json`). |

## Junção com o look_A, medida em 08/10/2026 (RTX 3070 Ti, Blender 5.2.2)

| Prova | Resultado |
| --- | --- |
| Junção fiel | Build com `--framing v2` e quadro 1 a 1440/256 contra o `prancha/A-giro-repouso-v3.png` do lookdev: média 0,47 LSB, p99 3 LSB, máx 16 em 0,004% dos px (ruído do OIDN da GPU). No objeto, o filme fica 0,8 LSB mais baixo em G e 0,6 em B (Convert to Display x PNG de 16 bits). Régua do SF1 do filme = a do lookdev em todos os 27 itens antes da mudança do craquelê. |
| Build + validate | Build 28 s; **validate 8/8** (emenda 0,0; pixel 541×1 = 1 LSB em 0,005% dos px com OIDN na CPU; GPU 2,47% contra 2,46% de ruído próprio; 0 vértices nas zonas calmas; giro 29,76°/s; ponto 291,5 px/s; luz no máximo **1,0%** do quadro acima de 10%/s). |
| Animatic Cycles 512² 16 spp | 0,214 s/quadro, 495 KB. O clarão do stub sumiu: a caixa da marca chega a **1,02×** o repouso (stub: 1,37×). Ela escurece quando a faixa sai dos esmaltados (0,87× aos 90°): queda de 12–13%/s em janela de 0,5 s nos quadros 227–234. |
| Cintilação (P2-10), 768²/64 spp, 250–280 | Seguindo cada ponto do topo pela homografia exata do plano: dentro da faixa, **76% do detalhe fino** (passa-alta, σ 2,5 px) continua no mesmo ponto da peça no quadro seguinte. Resíduo 4,7 níveis RMS contra 20,5 de sinal; sem compensar, 34,6. A casca anda com a peça, sem rastejo. craq 0,02 ou 0 muda pouco (24,9% / 23,9% de mudança contra 25,9% com 0,03). |
| Encaixe (P2-10), 391–541 | A faixa no topo dos esmaltados vai de **65%** do repouso no quadro 391 a 95% no 482 e 100% no ~531, sem passar do repouso (caixa da marca no máximo 1,001×). O último pedaço depende da câmera voltar ao repouso: o cartão está no ângulo de espelho dela. |
| Emenda (P2-10) | 541×1 a 768²/64 spp, GPU: máx 1 LSB em 2,48% dos px (= ruído). Diferença 540→1 igual à de quadros vizinhos (média 0,025–0,031). |
| Render final 1920² 256 spp + motion blur | **15,0 s/quadro** de mediana em 73 quadros (1, 293 e 470–540), máx 15,9 s. Quadro 1: 15,6 s; 293 (pico do giro): 15,9 s; 496: 15,1 s. Filme inteiro ≈ 540 × 15 s = **2,25 h**. |
| Style frames 1440²/256 | SF1–SF4 a 8,7–9,1 s cada; SF5 (macro, sem motion blur) 23,4 s. Régua: SF1 **23/27**, SF4 23/27 (os critérios de faixa e âncora são do pôster; SF2 21/30, SF3 17/30 por desenho). SF2: P2-9 3/3 (poça 0,033; faces internas 1,11× o repouso; vazamento −1,59 EV). |
| Peso (P2-11), duas janelas em qualidade final | Encaixe 470–540 (calma) e pico do giro 241–330, codificados no perfil do encoder. Filme inteiro estimado por GOP (9 quadros-chave × média dos I + quadros calmos × P/B do encaixe + 76–480 × P/B do giro, que é teto): desktop 1440 CRF 20 **3,83 MB** (meio) a **4,28 MB** (teto), acima da meta de 3,2; CRF 22: 2,54–2,94 MB; mobile CRF 22: 0,46–0,60 MB (meta 0,8). Pelo ×(540/n) simples: encaixe 4,26 MB, giro 4,89 MB. A calibração pelo animatic não serve aqui: dá 5,62 MB pelo encaixe e 3,60 MB pelo giro (o ruído de 16 amostras domina os bytes do animatic). Recibos: `review/film/film-bytes-lookA.json`, `proxy-report_encaixe.json`, `proxy-report_giro.json`. |
| Pulso do quadro-chave (P2-11) | Com o grão da pedra, cada quadro-chave do GOP de 2 s "re-encaixa" a textura: no piso iluminado, a luma muda 1,32 nível de um quadro para o outro no I contra 0,18 nos demais (7×); na zona calma sup-esq, 0,37 contra 0,007. Com GOP de 6 s ou 18 s o pulso some da janela (0,41 no piso) e os bytes caem: CRF 20 GOP 540 = 2,93–3,38 MB, GOP 180 = 3,10–3,55 MB, com o mesmo SSIM (0,9887 x 0,9892). `ipratio=1` não resolve. Decisão do perfil `mark-30fps-18s` do encoder (fora desta pasta). |
| Faixas | x264 não cria degrau no escuro: luma decodificada a 0,71 nível da fonte em média (p99 3); 46 níveis únicos no escuro decodificado contra 36 na fonte. |

## Medido em 08/10/2026 com o look_stub (rodada 2, histórico)

| Prova | Resultado |
| --- | --- |
| Build | 24 s; dois builds dão a mesma impressão digital (`3612207a…`); o `.blend` salvo bate com ela. |
| Emenda (matrizes) | `loop_transform_error` = **0,0** nos 5 pares; segunda diferença contínua. |
| Emenda (pixel, 768² 64 spp) | 541 × 1 com OIDN na CPU: máx **1 LSB** em 0,003% dos px. Com OIDN na GPU: 1,252% dos px a 1 LSB, igual ao ruído de 1 × 1 (1,251%). |
| Composição | Envelope x 0,311–0,849, y 0,290–0,773; **0** vértices nas três zonas calmas em 2.161 amostras; faixa mobile ok. |
| Tetos | Giro **29,76°/s**; ponto mais rápido **291,5 px/s** (master 2048; teto 320); luz: no máximo **1,5%** do quadro passa de 10%/s (teto 2%), no quadro 109 (abertura). |
| Ritmo | Inícios em 76/91/106/121 (abre), 151 (gira), 391/406/421/436 (encaixa): todos na grade de 15 quadros; 3,5 s parados na emenda. |
| Animatic Cycles 512² 16 spp | **0,19 s/quadro**, 540 quadros em 1 min 56 s; `giro-animatic.mp4` 515 KB. EEVEE: 0,24 s/quadro. |
| Render final 1920² 256 spp + motion blur | Quadros 241–330 (pico do giro): mediana **15,6 s**, máx 16,2 s (alvo ≤ 20 s). Filme inteiro ≈ 540 × 15,6 s = **2,3 h**. Com `--denoise cpu`: ~25 s/quadro. |
| Proxy de encode (241–330, perfil do encoder) | Teto (janela de pico × 6): desktop 1440 CRF 20 **3,97 MB**, CRF 22 2,83 MB, 1080 CRF 20 2,20 MB, mobile CRF 22 **0,76 MB**. Corrigido pela razão do animatic (0,736/0,725): desktop CRF 20 **2,92 MB**, CRF 22 2,05 MB, mobile CRF 22 **0,55 MB**. SSIM 0,993–0,996, 90/90 decodificados. Metas: 3,2 MB / 0,8 MB. |
| Faixas | Luma decodificada = fonte a 0,26 nível em média (p99 1 nível) no escuro; o x264 não cria degrau. |
| Swap de look | `--look look_A` (o da rodada 3, hoje): build e validate passam; luz no máximo 1,1% do quadro. |
| Contrato com o encoder, ponta a ponta | Cena de teste 1080² 16 spp (`render/film_contract/`): build → validate → `render.py --frames 1-540 --resume --finalize` (0,76 s/quadro) → **cópia no scratch** do `encode-login-motion.mjs` com uma única linha mudada (`approvedDurations` aceita 18). Passou tudo: `savedRangeVerified`, `requestedSequenceVerified`, validação, 540/540 decodificados, BT.709, SSIM 0,997 / 0,995. Filme inteiro: 1,38 MB (1080 CRF 20) e **0,554 MB** no mobile, igual à estimativa corrigida do proxy. Recibo: `review/film/contrato-encoder-1080.json`. O encoder do repositório não foi tocado. |

## Achados para o look (não são do encanamento)

**Rodada 4 (09/10)** — o detalhe, por bloqueio do painel, está em `prancha/A-notas.md` ("Rodada 4"). No encanamento:
- `build.py` grava o *cue* da faixa (`look["card_cue_node"]`, nó `cartao_cue`) pelo `drive(..., state=)` do look; o validate
  já o pega na sonda de luz (material animado): 1,8 % do quadro, teto 2 %. `CLAMP_INDIRECT` vem do look (4).
- `prancha_A_v2.build_station_mesh` (a geometria do filme): chanfro próprio da fenda (sem a rebarba de 0,58 mm; o aviso do
  validate sumiu), normais do topo fixas em +Z (`flatten_top_normals`) e coroa de 1 mm no anel (`RING_CROWN`).
- `sf5_macro.py --face x15 --frame 293`: o selo mudou de face. `prova.py` ganhou `blink` (piscada no repouso, |Δ luma| nos
  pixels do objeto fora das bordas que se mexem), `curve` (caixa da marca e L > 0,6 no filme inteiro) e `encode --size --gop`.
- `style_frames.py` mede com o `medir_A_v4.py`, mede também 241/330/391, faz 821×800 a 40/65 % e os mobiles a 45 %, e desenha a
  caixa de texto do login V5 de hoje (só o h2).

Com o `look_A` da rodada 3 (08/10, depois da integração, histórico):
- **Clarão no giro: resolvido.** A caixa da marca chega a 1,02× o repouso (era 1,37× com o stub). No começo do
  giro ela escurece 12–13%/s (janela de 0,5 s, quadros 227–234), quando a faixa sai dos esmaltados.
- **Papel-alumínio na faixa: resolvido** com `craq` 0 (decisão 6). `prancha/film-craquele-ab.png` mostra antes e depois.
- **O ponto lê como cabeça de parafuso de fenda** na miniatura de 64 e de 128 px: disco escuro com uma linha clara na
  diagonal (a faixa do P0-2 passando nele). Ver `prancha/film-SF-miniaturas.png`.
- **SF5 (macro) lê como resina ou plástico laranja**, não como cerâmica feita à mão. A 17,8 px/mm não aparece
  casca de laranja no topo. Os escorridos parecem manchas verticais, e a quebra do esmalte parece aresta rosada de
  plástico. O selo de 9 mm e o grão da pedra são o melhor do quadro.
- **SF2: as "línguas de luz" da lanterna** na pedra entre as estações quase não aparecem. O P2-9 baixou o
  vazamento para caber no teto de calma.
- **As peças cruas** continuam marrom-chocolate de perto (hue 15,4°, saturação 0,66, dentro da régua).
- **Rebarba de 0,58 mm** na boca da fenda do anel (32–36 vértices por estação, r 12,2, z 1,5 cm): chanfro com
  `use_clamp_overlap=False` no `build_station_mesh` (v2 e v3, mesma função). Não aparece a 1920, mas o validate avisa.
- **Canto esquerdo:** P1-6b continua em 14 níveis (meta 20).
- **EEVEE não serve para julgar luz:** ignora light linking e o nó de queda da lanterna.

Com o look_stub (rodada 2, histórico): clarão de 1,37× no quadro 312; faixa com textura de papel-alumínio
amassado (`review/film/cintilacao-esmalte-f245-249.png`).
