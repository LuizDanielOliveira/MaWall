# Login motion — a marca · 02 · Plano técnico

Data: 08/10/2026. Papel: direção técnica (TD) de Blender. Base: `BRIEF.md` desta pasta.
Escopo deste documento: medir a máquina de verdade, dizer como construir a marca em 3D com
fidelidade ao SVG, desenhar o encanamento de scripts até o MP4 do login e fixar fps, resolução,
samples, orçamento de bytes e de render. Não decide a história criativa — onde precisa de uma
hipótese de movimento para estimar custo, ela está marcada como hipótese.

Tudo o que aparece como "medido" foi executado nesta máquina em 08/10/2026, Blender em
`--background --factory-startup`, sem abrir janela do usuário. Os scripts de sonda e os
renders de bancada ficaram no scratch da sessão; o recibo com os números está em
`review/maquina-2026-10-08.json`; o módulo de geometria exata testado está em
`scripts/markgeo.py`.

---

## 0. Decisões numa tela

| Item | Decisão | Por quê (resumo; detalhe nas seções) |
| --- | --- | --- |
| Duração | **18 s = 540 quadros a 30 fps**, úteis 1–540, endpoint exclusivo 541 | cabe no pedido (15–20 s), divide 60/120 Hz sem judder, metade do custo de 60 fps |
| Master | **1920² PNG 8 bit** (cai para 1600² se os quadros de revisão medirem > 30 s/quadro, i.e. > 4,5 h no total) | Retina de 1440×900 pede ~1800 px reais; 1920→1440 ainda superamostra |
| Entrega | desktop **1440² H.264 CRF 20–22**; mobile **720×480 CRF 22–23** | QP 6 do perfil atual explode com câmera em movimento (medido: 7,5 MB/s) |
| Orçamento | desktop **≤ 4,5 MB**, mobile **≤ 1,2 MB** (perfil novo; SSIM ≥ 0,97 mantido) | medido no pior caso (órbita de câmera): 3,1–4,2 MB e 0,7–0,9 MB em 18 s |
| Motor final | **Cycles OPTIX, 256 spp adaptativo 0,01, OIDN GPU HIGH + albedo/normal** | vidro, metal escovado e cerâmica com coat pedem traçado de raio |
| Animatic | **EEVEE 720², 16 amostras, ray tracing** (0,25 s/quadro medido) | 540 quadros em ~3 min |
| Geometria | **paths exatos por código** (`markgeo.py`), extrusão bmesh + Bevel modifier | o importador SVG perde espessura do anel e opacidades (medido) |
| Escala | **1 unidade SVG = 1 cm**: marca de 34 cm, peças de 2,5–3,5 cm de altura | DOF, SSS, bump e queda de luz ficam fisicamente coerentes |
| Loop | tudo é função periódica de φ = (f−1)/540; chaves em 1 e 541 + modificador CYCLES | emenda medida em 1,7e-7 (matriz) e 6e-8 m (partículas GN) |
| Meia-volta (conceito A do 01) | gêmeos 180° compartilham a malha; validador compara **por permutação** | gêmeos congruentes a 7e-15; emenda por permutação 4,2e-8 m (objeto a objeto daria 0,48 m) |
| Render final | ~3,4 h estimadas (1920², motion blur, sem volume) | cabe na noite de ≤ 5 h; volume real dobra o custo (medido 2,3×) |
| Encoder | **precisa de ajuste** para 18 s (lista linha a linha na §3.7) | hoje aceita só 8 s (≤30 fps) ou 8/10 s (60 fps) e o check reprova vídeo > 12 s |

---

## 1. A máquina, medida

### 1.1 Hardware e software

| Item | Medido |
| --- | --- |
| Blender | **5.2.2 LTS**, build 2026-09-15, hash `d13f752e3b9c`, branch `blender-v5.2-release` |
| Python embutido | **3.13.13** (MSC v.1944); numpy **2.3.4** embutido |
| Python do sistema | **não existe** (`python` cai no alias da Microsoft Store). Para utilitários puros use `C:\Program Files\Blender Foundation\Blender 5.2\5.2\python\bin\python.exe` |
| GPU | RTX 3070 Ti 8 GB, driver 616.92; em repouso já havia 1,8 GB de VRAM e 32 % de uso por outros processos |
| CPU / RAM | Ryzen 7 5700G 8C/16T, 16 GB (15 GiB visíveis) |
| Cycles | enxerga **OPTIX** e **CUDA** na 3070 Ti; HIP/oneAPI vazios; `METAL` não existe no enum do Windows. O aviso `HIPEW initialization failed` em todo log é inofensivo |
| OIDN na GPU | `has_oidn_gpu_devices()` = **False** com o tipo de dispositivo padrão e **True** depois de escolher OPTIX + `refresh_devices()` |
| Denoisers | `OPTIX`, `OPENIMAGEDENOISE`; qualidade `HIGH/BALANCED/FAST`; prefiltro `NONE/FAST/ACCURATE`; passes `RGB/RGB_ALBEDO/RGB_ALBEDO_NORMAL` |
| Motores | `BLENDER_EEVEE`, `BLENDER_WORKBENCH`, `CYCLES`. **`BLENDER_EEVEE_NEXT` levanta TypeError** no 5.2; o padrão da factory é `BLENDER_EEVEE` |
| EEVEE em background | roda pelo backend **OpenGL** (`preferences.system.gpu_backend = 'OPENGL'`, renderer "NVIDIA GeForce RTX 3070 Ti/PCIe/SSE2") |
| Gestão de cor | view transform padrão **`AgX`**, look `None`, display `sRGB`. Válidos: `Standard`, `ACES 1.3`, `ACES 2.0`, `Khronos PBR Neutral`, `AgX`, `Filmic`, `Filmic Log`, `False Color`, `Raw`. Looks do AgX: `AgX - Punchy`, `AgX - Base Contrast`, `AgX - Medium High Contrast`, `AgX - High Contrast` etc. "AgX Base" **não** é view transform — é o colorspace `AgX Base sRGB` |
| Displays | `sRGB`, `Display P3`, `Rec.1886`, `Rec.2020`, `Rec.2100-PQ`, `Rec.2100-HLG` |
| Saída de imagem | campo novo `image_settings.media_type` (`IMAGE`, `MULTI_LAYER_IMAGE`, `VIDEO`); PNG 8/16 bit; EXR com `DWAA/DWAB/HTJ2K/ZIP/PIZ…`; AVIF, WebP, FFMPEG |
| Compositor | `scene.node_tree` **não existe mais**; usa-se `scene.compositing_node_group = bpy.data.node_groups.new(nome, "CompositorNodeTree")`. Há Glare, Lens Distortion, Defocus, Denoise, Kuwahara |
| Defaults do Cycles | 4096 spp, adaptativo 0,01, light tree ligado, 12 rebotes (difuso 4, glossy 4, transmissão 12), clamp indireto 10, `use_animated_seed` False |
| Auto-exec | `use_scripts_auto_execute` = False; drivers de **expressão simples** (`frame/540`) avaliam com `--disable-autoexec` (medido: 0,49999994 no quadro 270); **driver Python falha calado** e vale 0 |

### 1.2 Geometry Nodes e shaders disponíveis (medido)

- **274 tipos** de nó de geometria. Presentes e úteis: Curve to Mesh, Fillet Curve, Fill Curve,
  Resample Curve, String to Curves, Extrude Mesh, **Mesh Bevel (novo, `GeometryNodeMeshBevel`;
  entradas Offset, Segments, Profile, Miter, Spread, Shape)**, Subdivision Surface, Instance on
  Points, Realize Instances, Distribute Points on Faces / in Volume / in Grid, zonas **Repeat**,
  **For Each Element**, **Simulation** e nó **Bake**, Mesh to Volume, Volume to Mesh, Volume Cube,
  família de grids SDF (Mesh to SDF Grid, SDF Grid Boolean/Fillet/Offset, Grid to Mesh, Field to
  Grid, Grid Advect/Curl), listas (Field to List, List Get Item, Sort List), Camera Info /
  Active Camera, Import OBJ/PLY/STL/CSV/VDB/Text.
- **Não existe** nó de importação de SVG em GN, nem `GeometryNodeBevel` (o nome é Mesh Bevel).
- **102 tipos** de nó de shader. Principled no 5.2 tem: Base Color, Metallic, Roughness, IOR,
  Alpha, **Thin Wall**, Normal, **Diffuse Roughness**, Subsurface (Weight/Radius/Scale/IOR/
  Anisotropy; métodos BURLEY/RANDOM_WALK/RANDOM_WALK_SKIN), Specular IOR Level/Tint,
  Anisotropic/Rotation/Tangent, Transmission, **Coat** (Weight/Roughness/IOR/Tint/Normal), Sheen,
  Emission, **Thin Film** (Thickness/IOR). Distribuições GGX/MULTI_GGX.
- **Não há entrada "Dispersion"** nem no Principled nem no Glass BSDF do 5.2 (o exportador glTF
  lê dispersão de um grupo "glTF Material Output"). Dispersão tem de ser montada à mão (§6.1).
- Também presentes: **Metallic BSDF** (Physical Conductor e **F82** com Edge Tint, Anisotropy,
  Thin Film), **Gabor Texture**, **Raycast** (Is Hit, Hit Distance, Hit Normal…), **Radial
  Tiling**, **Volume Coefficients**, Bevel (shader), AOV Output, Ray Portal BSDF, Sheen BSDF.

### 1.3 Tempos de render medidos

Todos com OPTIX, OIDN na GPU (HIGH/ACCURATE, albedo+normal), persistent data, PNG 8 bit.

**Cubo chanfrado, Principled com coat, 512², 64 spp** (o teste pedido):

| Caso | Segundos |
| --- | ---: |
| Cycles, primeiro render do processo (carrega kernel/BVH) | **1,170** |
| Cycles, quente | **0,085** |
| Cycles, quente, denoiser OptiX | 0,184 |
| Cycles, quente, sem denoise | 0,060 |
| Cycles, quente, 256 spp | 0,211 |
| EEVEE 64 amostras, frio / quente | 1,570 / 0,239 |
| EEVEE 64 amostras com ray tracing, primeiro render (compila shaders) | **20,813** |

**A marca de verdade** (construída dos paths exatos; 4 cantos de cerâmica com coat e craquelado
procedural, ponto de metal escovado anisotrópico, anel de vidro com dispersão RGB, 3 luzes de
área, DOF f/4, 18.542 triângulos avaliados; adaptativo 0,01; quadro 16):

| Caso | Segundos |
| --- | ---: |
| Cycles 720², 16 spp (animatic), frio / quente | 0,841 / **0,536** |
| Cycles 1080², 128 spp | 2,660 |
| Cycles 1440², 128 spp | 4,604 |
| Cycles **1440², 256 spp** | **7,514** |
| Cycles 1440², 256 spp sem adaptativo | 8,479 |
| Cycles 1440², 256 spp com motion blur (obturador 0,5) | 9,088 (+21 %) |
| Cycles 1440², 256 spp com vidro simples no lugar do RGB-split | 7,626 (o split não custa) |
| Cycles **2048², 256 spp** | **14,924** |
| EEVEE 1440², 64 amostras: frio (compila) / quente | 10,554 / **0,952** |
| EEVEE 1440², 64 amostras com ray tracing, quente | 1,191 |
| EEVEE 720², 16 amostras com ray tracing (animatic) | **0,254** |

**Cena pesada** (a mesma, exposição corrigida, + 2.500 partículas de poeira GN instanciadas com
movimento periódico, + caixa de névoa Principled Volume densidade 0,08):

| Caso | Segundos |
| --- | ---: |
| Cycles 1440², 256 spp, sem névoa | 6,750 |
| Cycles 1440², 256 spp, **com névoa** | **15,847** (×2,3) |
| Cycles 2048², 256 spp, com névoa | **32,063** |
| Cycles 1440², 256 spp, névoa com `volume_biased` | 16,322 (sem ganho) |
| Cycles 1440², 256 spp, névoa + motion blur | 17,783 (+12 %) |
| EEVEE 1440² com ray tracing, 64 / 128 amostras | 1,307 / 2,260 |

**Sequência animada** (120 quadros, órbita lenta de câmera, 1440², 128 spp, inclui gravar PNG):
mediana **3,867 s/quadro**, mín 3,751, máx 4,539 (o primeiro), total 466,7 s. Ou seja: o
render por quadro em sequência bate com o render avulso; persistent data funciona.

Referência histórica: a cozinha v3 (Blender **4.5.14**, não 5.2) fez 600 quadros 2048² a 256 spp
em 13.061,7 s, mediana 21,4 s/quadro, com 729 objetos e vapor volumétrico.

### 1.4 FFmpeg

- `where ffmpeg`: nada no PATH; `FFMPEG_BIN` vazio.
- Encontrado: `restaurant-os/.local/dev/tools/python/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v7.1.exe`
  (87,6 MB, **gyan.dev 7.1 essentials**, ignorado pelo git via `/restaurant-os/.local/dev/`).
  Tem **libx264**, libx265, libaom, libvpx-vp9, **libwebp**, h264/hevc/av1_nvenc, filtros
  **ssim**, libvmaf, zscale, **showinfo**, **setparams** — tudo o que o encoder e o
  `check-loop-continuity.mjs` usam.
- Uso: `--ffmpeg "C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\.local\dev\tools\python\imageio_ffmpeg\binaries\ffmpeg-win-x86_64-v7.1.exe"`
  ou exportar `FFMPEG_BIN` com esse caminho na sessão. Se sumir: `pip install imageio-ffmpeg`
  num Python qualquer devolve o mesmo binário (ou baixar o essentials da gyan.dev).

### 1.5 Bytes medidos (encode real dos 120 quadros da órbita)

Mesmos filtros e flags do `encode-login-motion.mjs` (lanczos, BT.709 limitado, `setparams`,
preset slow, Main, GOP de 2 s, faststart). 2 s de vídeo extrapolados ×9 para 18 s; SSIM contra os
PNGs na resolução de entrega, como o encoder mede.

| Perfil | Bytes em 2 s | **18 s (extrap.)** | SSIM |
| --- | ---: | ---: | ---: |
| 1080²/30 CRF 20 (perfil atual ≤ 30 fps) | 288.613 | **2,60 MB** (orçamento atual 2,0 MB: estoura) | 0,9948 |
| 1440²/30 CRF 20, nível 4.0 | 467.652 | **4,21 MB** | 0,9947 |
| 1440²/30 CRF 22 | 341.961 | **3,08 MB** | 0,9942 |
| 1440²/30 CRF 24 | 259.073 | 2,33 MB | 0,9936 |
| 1440²/60 **QP 6** (perfil atual de 60 fps) | 15.056.059 | **135,5 MB** | 0,9973 |
| 1440²/60 CRF 20 | 549.645 | 4,95 MB | 0,9943 |
| 720×480/30 CRF 22 | 99.900 | **0,90 MB** (orçamento atual 0,7 MB: estoura) | 0,9925 |
| 720×480/30 CRF 24 | 77.506 | 0,70 MB | 0,9911 |
| 720×480/60 QP 4 (perfil atual de 60 fps) | 5.382.980 | 48,4 MB | 0,9987 |

Leitura: o perfil QP 6/4 só coube na cozinha porque a câmera era fixa e 95 % dos pixels eram
estáticos; com qualquer movimento de câmera ele vira ~7,5 MB por segundo. Para a marca o
controle tem de ser CRF. Com CRF, 60 fps custa só ~1,2× os bytes de 30 fps (quadros vizinhos
mais parecidos) — o custo real do 60 fps é o dobro de render, não de download. 1440² a 30 fps
cabe no nível 4.0 (8.100 macroblocos ≤ 8.192; 243.000 MB/s ≤ 245.760) e o x264 já limitou as
referências ao DPB do nível sozinho (bytes idênticos com e sem `-refs 4`).

Ressalva honesta: a bancada é lisa (pouca textura) e foi renderizada a 128 spp (mais ruído que o
final). Textura de craquelado e bokeh de poeira sobem os bytes; 256 spp e câmera mais calma
descem. Os números acima são ordem de grandeza do pior caso de movimento, não promessa.

Teste de semente e samples (40 quadros 1080², mesma órbita, CRF 20, 60 fps; "cintilação" = média
de |Δ| de luminância entre quadros vizinhos num recorte escuro de 300² do canto superior esquerdo):

| Variante | s/quadro (mediana) | Bytes | Cintilação |
| --- | ---: | ---: | ---: |
| 128 spp, semente animada | 2,213 | 135.741 | 0,038 |
| 128 spp, **semente fixa** | 2,212 | 126.288 (−7 %) | **0,027** (−29 %) |
| 256 spp, semente animada | 3,328 | 125.945 (−7 %) | 0,040 |

Semente fixa custa zero e reduz bytes e cintilação no fundo escuro tanto quanto dobrar os samples
reduz bytes. Padrão proposto: `use_animated_seed = False` com 256 spp; conferir no GIF da emenda
se algum resíduo "gruda na lente" com a câmera em movimento.

---

## 2. A marca em 3D com fidelidade ao SVG

### 2.1 O que o SVG realmente diz (medido com `scripts/markgeo.py`)

| Fato | Valor medido | Consequência |
| --- | --- | --- |
| Cantos de opacidade 1 (sup-esq, inf-dir) | bbox **13 × 12**, área **128,318** | — |
| Cantos de opacidade .72 (sup-dir, inf-esq) | bbox **13 × 13**, área **136,318** | os dois pares **não são iguais** |
| Simetria | **rotação de 180°** leva a marca nela mesma (inclusive opacidades): Hausdorff bilateral sup-esq girado × inf-dir = **7e-15**, sup-dir girado × inf-esq = **8e-15**; **90° erra por exatamente 1,0 unidade** | não espelhar nem girar 90° um canto para fazer os outros — cada canto sai do seu próprio path (ou do gêmeo girado 180°) |
| Vãos entre cantos | horizontais **8** (x 20→28); verticais **9**, deslocados: esquerda y 19→28, direita y 20→29 | é o "cata-vento" sutil que dá direção à marca; preservar |
| Raios | externo **6** (centros em (13,13), (35,13), (35,35), (13,35)); interno côncavo **0,5** (centros (15,5;15,5), (32,5;15,5), (32,5;32,5), (15,5;32,5)) | arcos amostrados exatos, não bezier aproximado |
| Ponto | círculo r **5,5** | folga até os cantos: 9,849 − 5,5 = **4,35** |
| Anel | traço 1,5 em r 11,5 → **coroa 10,75–12,25**, opacidade .25 | — |
| Anel × cantos | **37,2 %** da linha central do anel cai **dentro** dos cantos; a ponta mais próxima de um canto está a **9,849** do centro (< 10,75) | no plano, anel e cantos se cruzam: em 3D o anel **tem de viver noutra camada de Z** (acima, como aro de vidro/luz, ou rebaixado como sulco) — coplanar dá interpenetração |

Também: rotação global de 180° fecha a silhueta, mas troca os cantos de lugar; se cada canto tiver
textura própria (craquelado em coordenadas do objeto) a emenda pula. A meia-volta só fecha de
verdade se os gêmeos forem **a mesma malha** girada 180° (receita na §7.1); caso contrário, a
rotação de loop da marca inteira tem de ser de 360°.

### 2.2 Construção: código a partir dos paths (recomendado) × importar SVG (medido)

**Importar** (`bpy.ops.import_curve.svg`, addon `io_curve_svg` presente e funcionando em
background) — medido: escala **0,000282 m por unidade** (90 dpi), cada canto vira 1 spline bezier
com desvio máximo de **0,0017–0,0072 unidades** do path exato, ponto com raio 5,495–5,504. Mas:
o anel vem como **curva 3D sem preenchimento de raio 11,5 — a espessura 1,5 do traço é
ignorada**, e as opacidades somem (um material `SVGMat` para tudo). Serve como prova cruzada, não
como fonte.

**Código** (recomendado): `scripts/markgeo.py` (Python puro, sem `bpy`, já testado) tokeniza os
paths do `BrandMark.tsx` (inclui a sintaxe compacta `a.5.5 0 0 0-.5.5`), converte cada arco pelo
algoritmo endpoint→centro do SVG 1.1 (F.6.5) e amostra círculos exatos: 32 segmentos por quarto
no raio 6, 8 no raio 0,5 → 46 vértices por canto, extremos dos arcos cravados no valor exato.
Fonte única: copiar os 4 `d=` literalmente do componente; o build grava o SHA-256 do
`BrandMark.tsx` lido no manifesto, e a validação reprova se o componente mudar.

### 2.3 Extrusão, chanfro, topologia

1. Contorno → **bmesh**: uma face n-gon plana por canto, `extrude_face_region` em +Z, normais
   recalculadas. Tampas planas em n-gon são corretas para render (o Cycles triangula planar sem
   artefato); **não usar subsurf** nessas peças.
2. **Bevel modifier** (testado): `limit_method='ANGLE'` 30° (os segmentos dos arcos têm 2,8° e
   11,25°, então só as arestas de tampa e as quinas vivas recebem chanfro), `segments` 4–6,
   `profile` 0,6, `harden_normals=True`, `use_clamp_overlap=True`, `miter_outer='MITER_ARC'`,
   largura **0,20–0,35 unidade (2–3,5 mm)**. Sombreamento smooth em todas as faces;
   `mesh.use_auto_smooth` não existe mais — harden normals resolve sem o modificador "Smooth by
   Angle" (que `shade_auto_smooth` adiciona como GN e o validador teria de aceitar).
3. Peças: cantos com 2,5–3,5 cm de altura; ponto como disco r 5,5 cm (ou cúpula — decisão
   criativa) com chanfro 0,5–0,8 cm; anel como **toro** de raio maior 11,5 e menor 0,75 (dá a
   espessura 1,5 vista de cima) numa camada de Z própria.
4. Se a direção pedir volumes "macios" (cerâmica inflada), a rota limpa é GN: Mesh to SDF Grid →
   SDF Grid Fillet/Offset → Grid to Mesh — perde a quina viva, então só para peças secundárias.
5. **Mesh Bevel em GN** existe no 5.2 e permite animar o chanfro, mas o caminho bmesh+modificador é
   mais transparente para o validador (BEVEL e WEIGHTED_NORMAL já estão na lista de modificadores
   seguros do validador da cozinha).
6. Etiquetas como propriedades customizadas em cada objeto: `svg_path_id`, `svg_opacity`,
   `station` (salão / cozinha / caixa / entrega), `role` (`MARK`, `RING`, `TABLE`, `DUST`,
   `CAMERA`, `LIGHT`, `STATIC`). O validador e o manifesto leem daí.
7. Opacidade 1 × .72 vira **contraste de acabamento**, nunca transparência: p.ex. esmalte
   terracota `#c33c18` brilhante × biscoito/acetinado `#e4502a`, ou mesmo esmalte com valor ~0,72.

### 2.4 Escala

`unit_settings.system='METRIC'`, `scale_length=1.0`, **1 unidade SVG = 0,01 m**: a marca mede
34 cm (7→41), o ponto 11 cm de diâmetro. É escala de objeto de mesa: DOF a f/2,8–5,6 com 85–100 mm
fica crível, raio de subsurface em milímetros, bump em décimos de milímetro, luz de área de
30–80 cm a 0,5–1 m. Mudar de escala depois obriga a recalibrar tudo isso — fixar no build.

### 2.5 Prova de fidelidade (automática)

No `validate.py`: câmera ortográfica de topo, material emissão chapada, render 1024² do quadro de
repouso (quadro 1) só com as peças `MARK`, e comparação com o raster dos mesmos polígonos de
`markgeo.py` feito com numpy (bundled). Critério: **IoU ≥ 0,995 por canto** e centroide do
ponto a < 0,05 unidade do (24,24). Isso pega canto espelhado, raio errado ou peça deslocada antes
de qualquer render bonito.

---

## 3. Arquitetura dos scripts

### 3.1 Pastas

```
art/login-motion-mark/
  BRIEF.md · 01-…(criativo) · 02-plano-tecnico.md
  scripts/
    markgeo.py        geometria exata do SVG (puro Python, testável fora do Blender)
    build.py          gera o .blend do zero (factory-startup), escreve scene-manifest.json
    materials.py      shaders procedurais (cerâmica, metal, vidro, piso, poeira)
    motion.py         todas as curvas/funções periódicas e o mapa de tempo (φ)
    validate.py       auditoria somente-leitura → validation-report.json
    preview.py        animatic EEVEE/Cycles baixo + contact sheet
    render.py         render final retomável → frames/ + render-report.json
  review/             recibos JSON pequenos, contact sheets, quadros de revisão (versionados)
  .gitignore          frames/ encoded/ .local/ *.blend1 __pycache__/
```

Pasta de trabalho pesada (o `--work` do encoder): `restaurant-os/.local/dev/design/login-motion-mark/`
(já ignorada pelo git), com o `.blend`, `scene-manifest.json`, `frames/`, `render-report.json`,
`validation-report.json`, `encoded/`. O encoder resolve `--work` relativo a `restaurant-os/`.

### 3.2 `build.py` — determinístico

- Roda sempre com `--factory-startup --python-exit-code 1`; apaga tudo da cena default.
- Sem aleatoriedade solta: `random.Random(semente)` fixa, sementes explícitas em todo Random
  Value de GN, nada de relógio, iteração em ordem ordenada.
- **Medido: dois builds idênticos geram `.blend` com SHA diferente** (585.666 bytes nos dois, hashes
  `ca0dbe34…` × `9b2c98a3…`; idem comprimido), mas a **impressão digital da geometria avaliada é
  idêntica** (`d8756928…`). Logo: determinismo se prova pela impressão digital da cena (vértices
  avaliados, matrizes, grafos de material, configurações de render), gravada em
  `build-report.json`; os recibos de render e validação continuam presos ao SHA do **único**
  `.blend` salvo (build uma vez, depois só ler).
- Grava `scene-manifest.json` (formato na §3.6) e `build-report.json` (versão do Blender,
  SHA do `BrandMark.tsx`, SHA dos scripts, impressão digital, contagem de objetos/tris, tempo).
- Flags: `--output-dir`, `--resolution`, `--samples`, `--fps`, `--frames`, `--preview-only`.

### 3.3 `validate.py` — somente leitura

Abre o `.blend` com `--disable-autoexec`, SHA antes e depois, nunca salva. Verifica:

1. **Emenda**: amostra quadros 1…540 nas subquadros 0, .25, .5, .75 (2.160 amostras) mais o
   endpoint 541; compara quadro 1 × 541 em todas as matrizes avaliadas, câmera (lente, foco,
   f-stop), luzes, entradas animadas de material/mundo e **posições das instâncias GN**
   (`depsgraph.object_instances`) — tolerância 2e-6 relativa, como o validador da cozinha;
   continuidade de velocidade por derivada unilateral de 3ª ordem com h = 0,25 quadro (método já
   provado na v3). Também 0,75 × 540,75 e 1,25 × 541,25, que é o que o motion blur enxerga.
   `loop_transform_error` do manifesto = o máximo medido aqui.
2. **Composição**: projeta o bbox das peças `MARK` com `world_to_camera_view` em cada amostra e
   reprova se invadir as zonas reservadas (marca+texto no canto superior esquerdo, título no
   inferior esquerdo, botão no superior direito) ou sair da faixa mobile (y 1/6→5/6 do master).
3. **Fidelidade** (§2.5) e **SHA do `BrandMark.tsx`** igual ao do build.
4. Escreve `validation-report.json` no formato que o encoder exige (§3.6).

### 3.4 `preview.py` — animatic e contact sheet

- EEVEE com ray tracing, 720², 16 amostras: **0,254 s/quadro medido** → 540 quadros ≈ 2,3 min +
  ~10–20 s de compilação de shader no primeiro quadro (descartar do cronômetro).
- Alternativa fiel ao look final: Cycles 720² 16 spp, **0,536 s/quadro** → ≈ 5 min.
- Saída: PNGs em `.local/…/preview/`, um MP4 rápido (CRF 28) e um **contact sheet** de 18
  quadros (1 por segundo) via `ffmpeg -vf "select=not(mod(n\,30)),scale=320:-1,tile=6x3"`. O
  contact sheet e um GIF curto da emenda (quadros 531…540,1…10) vão para `review/`.
- Revisão em qualidade final: 7 quadros (1, 91, 181, 271, 361, 451, 540) em Cycles final ≈ 3 min.

### 3.5 `render.py` — retomável, mesmo recibo

O helper existente `restaurant-os/scripts/design/render-login-motion.py` é reaproveitável (carrega
o `.blend` salvo, escolhe OPTIX→CUDA sem salvar preferências, força denoise, escreve
`frames/frame_####.png` ao lado do `.blend` e `render-report.json` com SHA). Duas lacunas para
uma noite de 3–4 h: **não retoma** (recomeça e sobrescreve tudo se cair no quadro 400) e o
`--review` só pega 0/2/5 s. Proposta, sem tocar no helper compartilhado:

- `render.py` importa o helper por `importlib.util.spec_from_file_location` (nome com hífen) e
  reutiliza `configure_device`, `sha256`, `write_report`.
- `--frames 1-540` (ou lista) e `--resume`: cada quadro concluído grava
  `frames/frame_0001.json` = {sourceSHA256, helperSHA256, settingsHash, seconds, bytes,
  pngSHA256}. Na retomada, pula quadros cujo sidecar bate com o SHA e as configurações atuais.
- `--finalize`: só quando os 540 sidecars batem, monta `render-report.json` **idêntico ao
  formato do helper** (`status: "complete"`, `mode: "animation"`, `frameStart: 1`, `frameEnd: 540`,
  `framesRequested: [1..540]`, `frames[]` em ordem, `fps`, `resolution`, `sourceSHA256`,
  `sourceUnchanged: true`) mais `sessions[]` com as retomadas.
- Mantém o PC acordado só durante o processo com `SetThreadExecutionState(ES_CONTINUOUS |
  ES_SYSTEM_REQUIRED)` via ctypes (escopo do processo; não mexe em configuração do Windows).
- Um processo por vez na GPU; aquecimento (render descartado de 64² para carregar kernel/BVH).

### 3.6 Contrato exato com `encode-login-motion.mjs`

Lido do código (linhas citadas são do arquivo atual):

**`<work>/scene-manifest.json`** (l. 44–76):
- `fps`: inteiro em {24, 30, 60}. `frames`: inteiro. `frames / fps` tem de estar na lista
  aprovada (**hoje: 60 fps → 8 ou 10 s; demais → só 8 s**, l. 56).
- `resolution: [w, h]` com **w = h**, w ≥ tamanho desktop (1440 se 60 fps, **1080 nos outros**),
  w ≤ 2160.
- `loop_transform_error`: número finito ≤ **1e-4** (obrigatório).
- `endpoint` opcional; se existir, = frames + 1. `seconds` / `duration_seconds` /
  `durationSeconds` opcionais; se existirem, = frames/fps exatamente.
- `editable_project`: caminho **relativo ao work** do `.blend`; o SHA dele tem de bater com o
  render e a validação.
- `motion_rois` / `composition_rois` opcionais (`[x0,y0,x1,y1]` normalizados 0–1, área positiva;
  o check valida) — sugestão: `mark`, `ring`, `dust_field`, e as zonas reservadas
  `brand_top_left`, `copy_bottom_left`, `control_top_right`.

**`<work>/render-report.json`** (l. 77–118): `status: "complete"`, `mode: "animation"`,
`sourceSHA256` = SHA do `editable_project`, `sourceUnchanged: true`, `frames[]` com N entradas e
`frames[i].frame === i+1`, `fps` igual, `resolution` igual; `frameStart: 1`, `frameEnd: N`,
`framesRequested: [1..N]` (exigidos sempre em 10 s e, nas outras durações, sempre que
presentes — e o helper atual sempre os grava, então na prática são obrigatórios).

**validation report** (`--validation`, relativo ao work; l. 119–146): `status: "passed"`,
`blend_sha256` e `blend_sha256_after_audit` = SHA do projeto, `source_file_stable_during_audit:
true`, `sampling.useful_frames: [1, N]`, `sampling.exclusive_endpoint: N+1`, `sampling.fps`,
`sampling.duration_seconds`; em 60 fps (e 10 s) também `full_cycle_samples: 4N` e
`subframes: [0, .25, .5, .75]` — o `validate.py` grava os quatro campos sempre.

**`<work>/frames/frame_0001.png … frame_NNNN.png`** (≥ 1.000 bytes cada, l. 155–160).

Saídas: `encoded/` (recusa escrever em `apps/web/public`), `login-motion.mp4`,
`login-motion-mobile.mp4` (recorte central de 2/3 da altura, `--crop-y` ajusta, → 720×480),
dois posters WebP tirados do **quadro 0 decodificado** de cada MP4, `login-motion-assets.ts`
com URLs versionadas por SHA, e `encoding-report.json` no work.

### 3.7 O que muda no encoder e no check para 18 s a 30 fps

O encoder e o check são de propósito estreitos (cada perfil foi aprovado explicitamente). Proposta
de um perfil novo, explícito, sem afrouxar os antigos — de preferência escolhido por um campo do
manifesto (`delivery_profile: "mark-30fps-18s"`) e não só por fps:

`restaurant-os/scripts/design/encode-login-motion.mjs`
- l. 50–56: `highFrameRate`/`desktopSize`/`approvedDurations` → perfil `mark-30fps-18s` com
  `desktopSize = 1440` e duração aprovada **18** (com 30 fps hoje o desktop sai 1080²).
- l. 81–92 e 132–141: os gatilhos `durationSeconds === 10` (faixa salva, sequência pedida e
  amostragem de 4 subquadros) → exigir também no perfil novo.
- l. 248–262: desktop do perfil novo **CRF 20** (subir para 22 só se estourar), nível **4.0**,
  `maxBytes 4_500_000`; l. 264–275: mobile **CRF 22**, nível 3.1, `maxBytes 1_200_000`. Manter
  SSIM ≥ 0,97 e o aviso de 90 %.
- O comentário de "quantização I/P/B uniforme para não resetar textura na emenda" vale para QP;
  com CRF, conferir a emenda com o `check-loop-continuity.mjs` da v3 (copiar para `scripts/`).

`restaurant-os/scripts/design/check-login-motion.mjs`
- l. 24–39 `deliveryProfile`: perfil novo (desktop 1440 exato, 4,5 MB / 1,2 MB).
- l. 100–103: durações aprovadas por perfil (incluir 18).
- l. 113, 128, 148, 195: gatilhos `=== 10` → perfil novo também.
- l. 284–295: larguras exatas por perfil.
- **l. 1606: `state.video.duration >= 4 && state.video.duration <= 12`** — um vídeo de 18 s
  reprova aqui mesmo com tudo certo; subir o teto para 20 dentro do perfil novo.

Sem essas mudanças o encoder recusa o manifesto ("Invalid scene timing…") antes do primeiro
byte. Elas ficam fora desta pasta e precisam de aprovação do dono.

### 3.8 Sequência de comandos (do zero ao login)

```sh
B="C:/Program Files/Blender Foundation/Blender 5.2/blender.exe"
W=restaurant-os/.local/dev/design/login-motion-mark
FF="C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/.local/dev/tools/python/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v7.1.exe"
# 1. teste puro da geometria (sem Blender)
"C:/Program Files/Blender Foundation/Blender 5.2/5.2/python/bin/python.exe" art/login-motion-mark/scripts/markgeo.py
# 2. build
"$B" --background --factory-startup --python-exit-code 1 --python art/login-motion-mark/scripts/build.py -- --output-dir $W
# 3. auditoria (emenda, composição, fidelidade)
"$B" --background --disable-autoexec $W/mawall-login-mark.blend --python-exit-code 1 --python art/login-motion-mark/scripts/validate.py -- --out $W/validation-report.json
# 4. animatic + contact sheet
"$B" --background --disable-autoexec $W/mawall-login-mark.blend --python-exit-code 1 --python art/login-motion-mark/scripts/preview.py -- --engine eevee --size 720 --ffmpeg "$FF"
# 5. quadros de revisão em qualidade final
"$B" --background --disable-autoexec $W/mawall-login-mark.blend --python-exit-code 1 --python art/login-motion-mark/scripts/render.py -- --frames 1,91,181,271,361,451,540 --review
# 6. noite: render completo retomável (repetir o mesmo comando após queda)
"$B" --background --disable-autoexec $W/mawall-login-mark.blend --python-exit-code 1 --python art/login-motion-mark/scripts/render.py -- --frames 1-540 --resume --finalize
# 7. encode (após o ajuste da §3.7) e diagnóstico de emenda
node restaurant-os/scripts/design/encode-login-motion.mjs --work .local/dev/design/login-motion-mark --validation validation-report.json --ffmpeg "$FF"
```

---

## 4. fps, duração, resolução, samples e bytes

**fps: 30.** O movimento de marca é lento e deliberado ("operação no mesmo ritmo"); a 30 fps com
motion blur de 180° ele lê como cinema. 30 divide 60 Hz e 120 Hz (ProMotion) sem cadência
irregular; 24 fps em tela de 60 Hz entra em 3:2 e treme em panorâmicas lentas. 60 fps dobra o
render (1.080 quadros) para ganho visível só em movimento rápido — e a marca não deve se mover
rápido. Regra de projeto que acompanha: nenhum elemento grande cruza mais de ~2 % da largura do
quadro por quadro (evita judder a 30 fps).

**Duração: 18 s = 540 quadros** (úteis 1–540, endpoint 541). Dá três frases de 6 s (p.ex.
receber → conectar → cuidar, se o criativo seguir o fluxo do painel), divisível por 2, 3, 4, 5, 6,
9, 10, 12 — facilita ritmos periódicos que fecham no loop (pulsos de 2 s, 3 s, 6 s, 9 s). Se o
criativo pedir 15 s: 450 quadros, mesmas regras.

**Resolução.** Master **1920²** (o encoder aceita 1080–2160 quadrado). Entrega desktop **1440²**:
em 1920×1080 o painel tem ~1268×1080 CSS px; num MacBook 1440×900 com DPR 2 tem ~1900×1800 px
reais — 1080² ficaria esticado 1,7×; 1440² estica 1,3× e a marca é o protagonista de detalhe.
Mobile 720×480 do recorte central (faixa y 1/6→5/6 do master), exibido em ~390×240.

**Samples.** Cycles 256 spp, adaptativo 0,01 (medido 11 % mais rápido que sem adaptativo),
OIDN GPU HIGH/ACCURATE com albedo+normal, clamp indireto 10, cáusticas desligadas, semente fixa
(§1.5). 256 spp custou 1,5× o tempo de 128 spp em sequência (3,33 × 2,21 s em 1080²). Ruído
residual vira bits no CRF e cintilação na tela: se a revisão mostrar cintilação em fundo escuro,
subir para 384 spp antes de mexer no denoiser.

**Bytes — o que é melhor para um login.** A tela é primeira carga, mas o componente só pede o MP4
depois do poster e de `requestIdleCallback`, e respeita movimento reduzido, economia de dados e
modo leve — então o vídeo não atrasa o formulário, só consome banda depois. Medido no pior caso
(câmera orbitando, tudo mudando): 1440²/30 fps/18 s = **3,1 MB (CRF 22) a 4,2 MB (CRF 20)**;
mobile **0,7–0,9 MB**. Comparação: a cozinha v3 entregue tinha 8,6 MB + 3,0 MB para 10 s. O perfil
proposto (≤ 4,5 MB desktop, ≤ 1,2 MB mobile, SSIM ≥ 0,97) entrega quase o dobro de duração com
metade do peso. O perfil atual de ≤ 30 fps (2,0 MB / 0,7 MB em 1080²) **não cabe** 18 s com
câmera móvel sem cair para CRF 24+ (2,33 MB em 1440², ainda acima) — por isso o ajuste de limites
da §3.7 é necessário, não opcional.

Alavanca de projeto mais barata que qualquer CRF: fundo escuro limpo e câmera calma (dolly curto
ou órbita ≤ 8° no ciclo) — pixels que não mudam saem quase de graça no H.264.

Banding: fundo `#181610` em 8 bit + yuv420p pode criar degraus. Manter `render.dither_intensity`
= 1,0 (padrão medido) e uma textura sutil no piso/fundo; conferir no quadro decodificado.

---

## 5. Tempo de render e plano para caber numa noite

Base medida: 1440²/256 spp = 7,5 s; 2048²/256 spp = 14,9 s; motion blur +12–21 %; névoa
volumétrica ×2,3. Fator de complexidade da cena final assumido **1,5×** a bancada (mais peças,
ambiente, poeira, luzes) — hipótese a confirmar com os 7 quadros de revisão.

| Opção | s/quadro (estim.) | Quadros | Total |
| --- | ---: | ---: | ---: |
| **A. 30 fps, master 1920², 256 spp, motion blur, sem volume** | 13,1 × 1,5 × 1,15 ≈ **22,6** | 540 | **≈ 3,4 h** |
| A'. idem em 2048² | 25,7 | 540 | 3,9 h |
| A''. idem em 1600² | ≈ 15,7 | 540 | 2,4 h |
| B. idem 2048² **com névoa volumétrica** | ≈ 47,8 | 540 | 7,2 h (não cabe) |
| C. 60 fps, 1440², 256 spp, motion blur | 12,9 | 1.080 | 3,9 h |
| D. EEVEE final 1920², 128 amostras, ray tracing | ≈ 4 | 540 | ≈ 36 min |
| Animatic EEVEE 720²/16 | 0,25 | 540 | ≈ 2,3 min |
| Animatic Cycles 720²/16 | 0,54 | 540 | ≈ 5 min |

Cycles × EEVEE: EEVEE seria ~6× mais rápido, mas o anel de vidro (refração real, dispersão por
split RGB), o metal anisotrópico refletindo a cerâmica e o subsurface do esmalte são exatamente os
"detalhes" que o dono pediu e é onde o EEVEE simplifica (refração em espaço de tela, sem shader
Bevel). Recomendação: **Cycles opção A**; EEVEE só para animatic e look-dev.

Plano da noite (≤ 5 h):
1. De dia: build → validate → animatic → contact sheet → 7 quadros finais. O cronômetro desses
   7 quadros decide a resolução: média × 540 ≤ 4,5 h → 1920²; senão, nesta ordem: tirar volume
   real (névoa por passe de mist no compositor), baixar para 192 spp, master 1600².
2. À noite: um único `render.py --frames 1-540 --resume --finalize`, nada mais usando a GPU
   (fechar navegador/jogos: havia 1,8 GB de VRAM ocupados em repouso). Se cair, o mesmo comando
   retoma do último sidecar válido.
3. De manhã: `--finalize` → encode → `check-loop-continuity.mjs` → revisão no navegador.

---

## 6. Técnicas de detalhe e armadilhas do 5.x

### 6.1 Materiais (todos procedurais, sem textura externa)

- **Cerâmica esmaltada com craquelado**: Principled com base terracota, Roughness 0,25–0,35,
  **Coat** 1,0 / rugosidade 0,02–0,05 / IOR 1,5 (o esmalte), Subsurface 0,05–0,15 com raio em
  metros da cena (≈ 4/1,5/0,8 mm). Craquelado: Voronoi `DISTANCE_TO_EDGE` com domínio torcido por
  Noise (mistura 0,05–0,1), mapeado para linhas finas, alimentando (a) escurecimento da cor
  dentro do esmalte, (b) bump **no Coat Normal**, (c) variação de rugosidade. Na bancada, escala
  55 com bump de 0,4 mm ficou **invisível** a 1 m de câmera — calibrar em close (linhas de
  0,2–0,4 mm, contribuição de cor, não só bump). Acúmulo de esmalte nas bordas: gravar no build,
  por vértice, a distância 2D até o contorno (vem de `markgeo.dist_to_outline`) como atributo e
  usá-la no shader para engrossar/escurecer o esmalte junto às quinas — preciso e barato.
- **Metal escovado/torneado**: **Metallic BSDF** com F82 (Edge Tint), Anisotropy 0,7–0,9,
  Tangent `RADIAL` em Z para o ponto torneado (testado, leitura correta) ou UV linear para
  escovado reto; Noise esticado modulando a rugosidade (0,20–0,34 na bancada); Thin Film leve
  para tom de calor.
- **Vidro com dispersão**: sem socket Dispersion no 5.2 → três Glass BSDF (IOR 1,49/1,51/1,53,
  cores R/G/B) somados; medido **sem custo extra** num toro (7,51 × 7,63 s). Cáusticas
  desligadas, clamp indireto 10 contra vagalumes; Thin Film 300–600 nm para iridescência sutil.
- **Piso/fundo**: `#1a160f` a `#181610`, rugosidade 0,5 com variação, micro-textura para quebrar
  banding; luz de recorte com **light linking** (disponível) para acender a marca sem lavar o piso.

### 6.2 Geometria de detalhe

Micro-chanfro em tudo (0,2–0,35 cm, 4–6 segmentos, harden normals); shader Bevel (raio 0,5–1 mm)
para peças secundárias quando geometria não compensa (só Cycles; o EEVEE ignora). Nada de quina
infinitamente viva: é o que separa "render de logo" de objeto.

### 6.3 Partículas, DOF, motion blur, passes

- **Poeira**: GN — Points com posição aleatória (semente fixa) + deriva periódica
  `0,004 m × (sin φ', cos φ', sin φ')` com φ' = 2π·frame/540 + fase aleatória → instâncias de
  icosfera 0,6 mm. **Medido: 2.500 instâncias, quadro 1 × 541 = 5,96e-8 m.** Manter fora dos
  cantos esquerdos (apagar pontos por caixa em espaço de objeto ou por Camera Info).
- **DOF**: 85–100 mm, f/2,8–5,6, foco no ponto (objeto de foco) ou distância animada ciclicamente;
  7–9 lâminas para bokeh com forma.
- **Motion blur**: obturador 0,5, posição CENTER. Seguro na emenda **se** toda curva for cíclica em
  [0,75; 541,25] — medido com rotação 0→2π e modificador CYCLES `REPEAT_OFFSET`: 1,7e-7 em 1×541,
  0,75×540,75 e 1,25×541,25. Custo medido +12–21 %.
- **Passes/AOVs**: Mist/Z para "névoa" no compositor em vez de volume (volume real custou 2,3×);
  Cryptomatte/índice de objeto e AOV `station_id` para máscaras de revisão; EXR multicamada só no
  look-dev — os quadros finais são PNG 8 bit porque é o que o encoder lê.
- **Compositor 5.x**: Glare (fog glow) nos acentos, Lens Distortion com dispersão mínima, vinheta
  por máscara elíptica — sempre via `scene.compositing_node_group`.

### 6.4 Regras do loop (para quem escrever `motion.py`)

1. Toda animação é função de φ = (f−1)/540 ∈ [0,1): senos/cossenos de frequência inteira, ou
   chaves com valor igual em 1 e 541 + modificador CYCLES (rotações monotônicas: `REPEAT_OFFSET` e
   múltiplo de 360°).
2. Nada de simulação física não periódica (cloth, fluid, partículas de emissão): se precisar,
   bake + crossfade não é aceito pela auditoria de matriz; prefira GN determinístico de φ.
3. Quadro 1 = estado de repouso bonito (vira o poster): marca montada, luz de herói.
4. Sem driver Python (morre calado com `--disable-autoexec`); expressão simples pode.
5. `use_animated_seed = False` (teste da §1.5: −7 % bytes, −29 % cintilação); com semente fixa o
   ruído residual do quadro 540 e do quadro 1 tem o mesmo padrão, o que ajuda a emenda.

### 6.5 Armadilhas do Blender 5.2 em background (medidas aqui)

| Armadilha | Medido | Faça assim |
| --- | --- | --- |
| `BLENDER_EEVEE_NEXT` | TypeError | `BLENDER_EEVEE` |
| `action.fcurves` (slotted actions) | AttributeError | `bpy_extras.anim_utils.action_get_channelbag_for_slot(action, anim_data.action_slot).fcurves` (ou `action.layers[0].strips[0].channelbag(slot)`); `keyframe_insert` continua igual; padrão BEZIER/AUTO_CLAMPED |
| `scene.node_tree` | não existe | `scene.compositing_node_group` |
| `Scene.use_nodes`, `Material.use_nodes` | DeprecationWarning ("removido no 6.0") | material novo já nasce com árvore e Principled; não setar |
| Enums dinâmicos (`view_transform`, `denoiser`, `compute_device_type`) | `bl_rna…enum_items` devolve vazio | atribuir e tratar TypeError (a mensagem lista os válidos) |
| `has_oidn_gpu_devices()` | False antes de escolher OPTIX | escolher backend, `refresh_devices()`, depois perguntar |
| Propriedades de nó viraram **sockets Menu** | `FillCurve.mode` → AttributeError; valor `"NGONS"` recusado | `node.inputs["Mode"].default_value = "N-gons"` (nomes de exibição: `Triangles`, `N-gons`) |
| Random Value com `data_type` | só os sockets do tipo ativo existem (FLOAT: Min, Max, ID, Seed; saída `Value`) | acessar por nome + `type`, nunca por índice de tutorial antigo |
| `mesh.use_auto_smooth` | não existe | harden normals no Bevel; `shade_auto_smooth` funciona em background mas adiciona modificador GN "Smooth by Angle" |
| Dispersão | sem socket no Principled/Glass | split RGB (§6.1) |
| Importador SVG | ignora espessura de traço e opacidade; 90 dpi | construir por código (§2.2) |
| EEVEE primeiro quadro | 10,5–20,8 s de compilação | aquecer e descartar; não usar no cronômetro |
| módulo `gpu` em background | "requires the gpu module to be initialized" antes de renderizar | não depender dele no build |
| Driver Python | falha calado (vale 0) com `--disable-autoexec` | expressão simples ou keyframes/GN |
| `.blend` não reprodutível em bytes | SHA muda a cada save | prender recibos ao arquivo salvo; determinismo por impressão digital |
| Python do sistema | inexistente | usar o `python.exe` do Blender para scripts puros |
| Volume em caixa | a borda da caixa aparece como linha dura se a câmera enxergar a face | envolver a câmera ou usar mist |

---

## 7. Compatibilidade com `01-direcao-de-arte.md`

A direção de arte (escrita em paralelo) já assume 18 s, 1 unidade = 1 cm, 85 mm e o quadro 1 como
pôster — tudo coerente com este plano. O mapa de quadro dela está em coordenadas normalizadas de
um master 2048²; as mesmas coordenadas valem para o master de 1920² (se o dono preferir 2048²,
a estimativa sobe para ~3,9 h, opção A'). Pontos técnicos que cada conceito exige:

### 7.1 Conceito A (meia-volta) — a emenda por permutação

- **Gêmeos com a mesma malha.** Construir o canto sup-esq e usar **o mesmo datablock de malha**
  no inf-dir, girado 180° em torno do centro da marca (idem sup-dir/inf-esq). A congruência foi
  medida (Hausdorff 7e-15). Com coordenadas de textura `Object`, craquelado, microlascas,
  furinhos e chamote do gêmeo girado ficam idênticos aos do outro — sem isso a meia-volta pula
  na textura. Toda aleatoriedade por peça (sementes) tem de ser igual entre gêmeos; as "pegadas"
  polidas no chão e as fendas do anel também precisam ser simétricas por 180°.
- **O validador muda.** No quadro 541 cada estação está onde a gêmea estava no quadro 1: a
  comparação objeto a objeto **reprova** por construção. `validate.py` precisa de um mapa de
  permutação declarado no manifesto (`loop_permutation: {"corner_tl": "corner_br", …, quartos do
  anel q0↔q2, q1↔q3}`) e compara a geometria avaliada em espaço de mundo de A(541) com B(1)
  (e A(540,75) com B(0,75) para o motion blur). Câmera, luzes, ponto e chão comparam sem
  permutação. `loop_transform_error` = máximo dessa comparação.
- **Medido** (pivô com dois gêmeos de mesma malha, chave 0° no quadro 1 e 180° no 541, Bézier
  AUTO_CLAMPED, modificador CYCLES `REPEAT_OFFSET`): comparação do **mesmo objeto** 1 × 541 =
  **0,48 m** (reprova, como previsto); comparação **por permutação** sup-esq(541) × inf-dir(1) =
  **0,0**, inf-dir(541) × sup-esq(1) = **4,2e-8 m**, e nos subquadros do motion blur
  540,75 × 0,75 = 0,0 e 541,25 × 1,25 = **2,1e-8 m**. Ou seja: a meia-volta fecha, desde que o
  validador compare por permutação.
- **Anel em quartos entrando em fendas**: booleana exata **aplicada no build** (não modificador
  vivo), chanfro depois da booleana, e `use_clamp_overlap` para não estourar nas juntas.

### 7.2 Tamanho mínimo de detalhe que sobrevive à entrega

Com a marca a 36 % da largura (direção de arte): no desktop 1440² ela ocupa ~518 px → **0,66 mm
por pixel**; no master 1920², 0,49 mm/px; no mobile 720 px, ~1,3 mm/px. Logo:
- juntas de **0,15 mm** são ~1/4 de pixel na entrega — somem ou "rastejam" com o denoise; só
  aparecem como linha de reflexo. Se a junta tem de ser vista, ≥ 0,7–1 mm;
- chamote de 0,2–0,6 mm e furinhos ficam abaixo de 1 px: viram ruído cintilante, que o H.264
  transforma em bytes. Regra: **detalhe que deve ser lido ≥ 1,5 px na entrega ≈ 1 mm**; abaixo
  disso, só como variação de rugosidade/normal (lido pelo reflexo, que é o que a direção pede);
- craquelê em células de 3–7 mm dá 5–10 px: legível, mas as linhas finas são sub-pixel —
  colocar no Coat Normal/rugosidade e conferir cintilação nos quadros de revisão em sequência,
  não em still.

### 7.3 Custos específicos

- **Vidro fumê com absorção de volume** (`#7A3A1A`) e **ponto de porcelana translúcida com
  emissor interno**: absorção sem espalhamento num sólido fechado é barata, mas subsurface com
  luz interna é ruidoso — medir nos quadros de revisão; se passar de 30 s/quadro, trocar o
  emissor interno por Emission no shader + light linking para o vazamento nas frestas.
- **Conceito C (névoa por distância)**: volume real custou 2,3× e dá queda exponencial, não
  exata. Fazer a névoa no compositor com o passe **Mist** (falloff linear, cor exata `#181610`):
  dá para cravar "a névoa come 28 % do par .72 e 75 % do anel" por distância, determinístico e
  quase de graça. Distâncias de 1,6–20 m pedem `clip_end` e mist calibrados no build.
- **Conceito B (mosaico de milhares de pastilhas)**: instâncias de GN (não realizar), uma virada
  de 360° por pastilha fecha o loop sozinha; o BVH de dezenas de milhares de instâncias cabe com
  folga nos ~6 GB livres. Cuidado com o padrão fino das juntas do mosaico: é o pior caso de
  bytes (textura que se move com a câmera).

---

## 8. O que ainda não está provado

- Nenhum quadro da cena final existe; os tempos são de bancada com fator 1,5× assumido.
- Bytes medidos numa bancada lisa a 128 spp; a cena real com craquelado e bokeh pode subir.
- A emenda foi provada para rotação de 360° e meia-volta por permutação (com CYCLES) e para GN
  periódico; motion blur de deformação
  (GN com `motion steps`) e foco animado ainda precisam entrar no `validate.py`.
- O encoder/check para 18 s ainda é proposta (§3.7) — mexe fora desta pasta e pede aprovação.
- Evidência só de Windows/Chromium; Mac (Brave) e celular físico ficam para a revisão de entrega.
