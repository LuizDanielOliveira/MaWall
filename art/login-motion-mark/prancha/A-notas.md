# A — Giro · notas do style frame

- **O que é:** SF2 (Abertura), quadro 181 = 6,0 s do roteiro de 18 s (01 §3.7). Salão, cozinha e entrega abertos 3,5 cm pela diagonal; o caixa em 3,40 cm (97%); giro horário em 4,8°; anel partido em quatro arcos com as pontas soltas nos vãos; lanterna no nível médio; câmera na respiração (órbita 3,75°, 61°, 2,14 m), 85 mm f/4,5 com foco no topo do ponto.
- **Arquivos:** `A-giro.png` (1440²), `A-giro-login.png` (1920×1080: cover 1268², `center 55%`, véu do `login.css`, zonas do HTML marcadas), `A-giro-repouso.png` (SF1, quadro 1, pôster), `A.blend` (SF2, imagens geradas empacotadas). Script: `scripts/prancha_A.py` (`--out --res --samples --frame`; exposição −0,7 calibrada como padrão).
- **Render medido (RTX 3070 Ti, OPTIX + OIDN na GPU, 256 spp adaptativo):** SF2 12,85 s de render puro (47,7 s com construção da cena, pós e composto); SF1 12,74 s. Iterações a 768²/64 spp: ~1,8 s cada.
- **Paleta medida no PNG final (ΔE76):** esmaltado sup-esq `#C03F0E` (4,1) e inf-dir (3,8) contra `#C33C18`; cru sup-dir `#8E2C0A` (3,8) contra `#933116`; anel no vão `#65250A` (19,6 contra `#432012`, ainda claro e saturado demais); piso do preto `#120E0A`; 0% de pixels em matiz 160–260° com saturação > 6%; 0% acima de `#FFE6D6`.
- **Composição:** centro do ponto em (0,580; 0,525). SF1 ocupa x 0,394–0,766 e y 0,372–0,713, conforme o 01 §3.2. Zonas calmas: luminância de 99,9% ≤ 0,095 no sup-esq e no sup-dir; o inf-esq chega a 0,167 por causa da língua das 6 h, coberta pelo véu de 70% do CSS.
- **Como foi feito:** os paths exatos do `markgeo.py` são extrudados; uma booleana EXACT corta a fenda do anel; o chanfro usa peso de aresta (2,5 mm no esmaltado, 3 mm no cru, 0,6 mm nas bordas da fenda). Os gêmeos de 180° compartilham a mesma malha. Distância 2D até a aresta: por vértice e numa imagem SDF por malha, que controlam a quebra do esmalte, o halo de esmalte fino e o menisco. A lanterna virou duas luzes com light linking: uma para as faces internas e o anel, outra para o vazamento, que só a pedra recebe, com perfil de luminária (queda 1/d e menos luz para baixo). Um cartão de reflexo só especular fica atrás e alto.
- **Armadilhas achadas (5.2):** o *Clamp Overlap* do Bevel é global (as arestas de 1 mm da fenda zeravam o chanfro da peça inteira); a booleana deixa um slot de material vazio; Volume Absorption + Volume Scatter estoura o limite de 64 closures (resolvido com um Principled Volume único); o `spread` da luz de área conserva a potência (a radiância sobe ~1/sen²(θ/2)).
- **Falta para a peça final:**
  - **Esmalte:** a quebra na aresta (~2 px) e a poça do entalhe mal aparecem; o craquelê não aparece porque nenhum reflexo com borda definida passa pelo topo; não há escorrido nem variação de espessura.
  - **Anel:** lê mais como acrílico âmbar do que como vidro fumê. A sombra âmbar da ponte quase não aparece. O reflexo contínuo do key (a base do clique do SF4) ainda não foi desenhado.
  - **Ponto:** ainda tem algo de botão aceso. A luz interna é emissão modulada, não um emissor dentro da casca. A cúpula não reflete as estações.
  - **Luz:** as línguas são lisas demais e o poço das 6 h é a área de pedra mais clara. O basalto tem pouca textura legível. O quadro ainda é quase monocromático.
  - **Selo e movimento:** o selo de 9 mm tem ~13 px e mal se lê. Falta o motion blur. A cintilação ainda não foi conferida em sequência.

## Rodada 2 (lookdev refeito pela régua `05-regua-visual.md`)

- **Arquivos:** `A-giro-v2.png` (SF2, quadro 181) e `A-giro-repouso-v2.png` (SF1, quadro 1, pôster), ambos 1440². Compostos do login pelo mesmo método da rodada 1: `A-giro-login-v2.png` (SF2) e `A-giro-repouso-login-v2.png` (SF1). Cena: `A-v2.blend` (SF2). Script: `scripts/prancha_A_v2.py` (cópia; o v1 ficou intacto), com as mesmas opções do v1 e mais `--el`, `--look` e `--lights chave=escala`. As 26 iterações estão em `render/A-v2/` (ignorada pelo git). Lá também está `comparativo-r1-r2-repouso.png`.
- **Mesma composição:** centro do ponto em (0,580; 0,525). A marca ocupa 37,1% da largura (x 0,394–0,765). Câmera de 85 mm a 64°, f/4,5.
- **Luz (galeria escura quente):**
  - Key "claraboia" com spread de 60°, mirando além da marca. Ficou em 4000 K em vez de 3600 K: a 3600 K a saturação não descia de 0,79.
  - Cartão emissivo no ângulo de espelho das faces de cima (az 90°, el 64°, 1 m), girado 15°. É uma faixa com degradê e borda nítida, mais um fio paralelo, mais um cartão macio grande e fraco atrás.
  - Recorte baixo a 4200 K, kicker frontal e fio lateral direito só no glossy. Rebatimento osso só no difuso. Nada pela esquerda. Mundo `#0B0907`.
  - O light linking divide o trabalho: o key acende só a cerâmica. Um spot fraco com o mesmo eixo faz a poça e a sombra longa na pedra. Um key fraco só para o bronze. O cartão só nos esmaltados e no ponto: o cru não mostra a faixa.
- **Materiais:**
  - Esmaltado: coat 1,0 com rugosidade de 0,05, tint (1; 0,94; 0,86) e casca de laranja de ~5 mm. O craquelê aparece no reflexo. Tem quebra do esmalte `#C98A63` no meio do chanfro de 3,8 mm (8 segmentos), poça no entalhe, escorrido e pé cru de 1,6 mm.
  - Cru brunido: sheen de 0,15, rugosidade de 0,62 com faixas brunidas, chamote de 1–1,6 mm, grog, manchas de queima e chanfro de 3 mm.
  - Ponto: esmalte "kaki" com manchas de ferro, coat de 0,05, torno discreto, quebra clara na borda e pé de porcelana biscoito (osso) com linha de mergulho e pingos.
  - Anel: faixa de bronze patinado, metálica, com anisotropia radial de 0,8 e topo abaulado. As juntas de 0,6 mm são os índices de relógio às 12, 3, 6 e 9 h.
  - Basalto `#19140F`–`#241E18` com AO de contato.
  - Na gradação, as sombras perdem até 20% de saturação (01 §3.4).
- **Medido (SF1 / SF2, régua §1.1 e §3.1):**
  - Saturação média da marca: 0,748 / 0,755 (rodada 1: 0,92).
  - Quadro com L > 0,6: 0,072% / 0,119%, todo no centro (rodada 1: 0%). Isso dá 0,9% / 1,4% dos pixels do objeto. Nada acima de `#FFE6D6` e nada de azul.
  - Topo do esmaltado: p95/p05 = 4,5 / 4,4 (rodada 1: 1,17). A faixa do cartão ocupa 28% / 31% da face, com pico em L 0,63.
  - Chanfro do esmaltado acima de L 0,35: 19% / 32%.
  - Âncora no terço iluminado do sup-esq: `#C1441F`, ΔE76 4,8 / `#C4441D`, ΔE 3,3 contra `#C33C18`.
  - Cru: `#8E5033`, ΔE 5,7 contra o `#8E4630` terroso da régua (ΔE 20 contra `#933116`).
  - Ponto: −0,23 / −0,16 EV abaixo do esmaltado.
  - Bronze: mediana `#6A431F`, matiz ~32°, 0% de brilho acima de 0,6. A cor de apoio ocupa 7,5% / 5,8% da caixa da marca.
  - Pedra: borda `#120E0A`. Poça com p99,5 em 0,032 / 0,060.
- **Render** (RTX 3070 Ti, OPTIX + OIDN, 256 spp): 9,3 s / 10,2 s de render puro e 41–56 s no total, com construção, passe de máscara e composto. Cada iteração a 768² / 64 spp leva ~2 s de render.
- **Ainda fora da régua / falta:**
  - Razão p98/p02 da marca em 6,3–7,1 (meta ≥ 9).
  - Laterais frontais esmaltadas no SF1 com L p50 0,022 e p05 0,015 (a régua pede ≥ 0,02).
  - SF2 com saturação 0,755, um fio acima de 0,75.
  - O sup-esq no SF2 não pega a faixa do cartão (só os chanfros).
  - O ponto ainda é o elemento que mais lembra "botão".
  - O grão do basalto quase não aparece na entrega.
  - No SF2, a sombra dos arcos flutuantes faz retângulos escuros na pedra.
  - Cintilação da casca de laranja e do craquelê e motion blur ainda não foram conferidos em sequência.

## Rodada 3 (plano do 06-julgamento-v2.md §3: P0-1, P0-2, P0-3, P0-4, P1-5, P1-6, P1-7, P2-9)

- **Arquivos (1440², 256 spp):**
  - Quadros: `A-giro-repouso-v3.png` (SF1, quadro 1) e `A-giro-v3.png` (SF2, quadro 181).
  - Compostos do SF1: `A-giro-repouso-login-v3.png` (1920×1080), `A-giro-repouso-login-v3-1440x900.png` e `A-giro-repouso-login-v3-390x240.png` (faixa mobile: recorte do encoder y 1/6–5/6, depois cover a 58%). Composto do SF2: `A-giro-login-v3.png`.
  - Folhas: `A-v3-ponto-trio.png` (P0-1), `A-v3-miniaturas.png` (32/64/128 px), `A-v3-regua-lado-a-lado.png` e `A-v3-sombras-x7.png` (prova do H.264).
  - Cena: `A-v3.blend` (SF2).
  - Recibos e máscaras em `render/A-v3/` (ignorado pelo git): `A-giro-*-v3.json`, `final-sf1.m.json`, `final-sf2.m.json` e `final-leak-6h.json`.
- **Estrutura (para o filme):**
  - Todo o look está em `scripts/look_A.py`: `apply_look(scene, objs)`, `drive(look, aberto, respiração)`, `configure_render`, `grade_srgb` + `quantize8` e `build_dot_mesh`.
  - O topo do arquivo documenta a interface: nomes de objetos, pass_index 0–6, o que cada luz recebe pelo light linking e os keyframes.
  - `scripts/prancha_A_v3.py` só monta geometria e pose e renderiza; as funções são importáveis.
  - `scripts/medir_A_v3.py` é o medidor por pass_index: lê o PNG + `.mask.npz` e marca cada "Pronto quando".
  - `scripts/folhas_A_v3.py` faz os compostos e as folhas.
  - O smoke test do uso de filme (construir uma vez, `drive` e keyframes nos quadros 1/181/293/541) rodou sem erro.
- **Render:**
  - Render puro de 9,0 s (SF1) e 9,5 s (SF2); ~26 s no total, com construção, máscara, medição e compostos.
  - Iteração a 768²/64 spp: ~2 s de render. A 1440²/128 spp: ~6,7 s.
  - 49 iterações e 3 trios, em `render/A-v3/`.
- **Placar do medidor:**
  - SF1: **22/27** checagens. Falham P0-4a, P1-5a, P1-5b, P1-5d e P1-6b (detalhes abaixo).
  - SF2: os três critérios do P2-9 passam. Os demais critérios valem para o pôster.

**O que foi feito e o que mediu (SF1, salvo indicação):**

- **P0-1 · ponto.**
  - **Trio a/b/c/d:** em 768², dentro do composto, julgado na miniatura com a marca a 64 px ao lado da CTA.
    - B lê como "disco de dama".
    - C lê como "olho/lente" e estoura o brilho (0,040%).
    - D lê como botão claro (mediana 1,31× a do esmaltado).
  - **Escolhido: A**, o perfil do 06:
    - 3,6 cm de altura, cúpula de 0,35, ombro de 1,4, saída de 8°;
    - malha de 384 × 176 anéis;
    - corpo escuro sob coat 0,08;
    - 9 sulcos de 2,5 mm, descentrados 0,4 mm;
    - casca de 8 mm;
    - sem pé osso, sem linha de mergulho, sem pingos.
  - **Brilho:** L > 0,6 em **0,0168%** do quadro. A 768² o mesmo ponto mede 0,021%, ou seja, o critério depende da resolução.
  - **Valor:** mediana **0,29×** a do topo esmaltado (−1,78 EV).
  - **Ajuste:** o ombro ganhou +0,06 de rugosidade no coat, para tirar 2 px que chegavam a 255.

- **P0-2 · faixa.**
  - **Cartão:** tira de 1,2 × 0,35 m no ângulo de espelho do centro da marca (az 90°, el 64°, 1 m).
  - **Giro:** o certo é **+45°**, conferido por traçado de raio. A −45°, a faixa só cruza uma peça.
  - **Medidas:**
    - sup-esq: **37,3%** da face na faixa, pico **0,619**;
    - inf-dir: **31,7%**, pico 0,615;
    - centróides colineares a 3,7°;
    - a faixa passa pelo ponto (10,6% do topo);
    - p95/p05 do sup-esq: **3,94**.
  - **Desvio no perfil:**
    - subida em 6%, que dá uma borda definida e a casca de laranja quebra;
    - patamar de 2% e queda em 18%;
    - **cauda de 0,04 em vez de 0,35**, porque a tira de 0,35 m a 1 m cobre ~70% da largura da marca. Com cauda de 0,35, metade de cada face lavava de rosa (67% e 56%, it09c) e a meta de 25–40% ficava impossível.

- **Achado de luz.** Com o key a 70°, o reflexo dele caía no ângulo de espelho dos topos e lavava todo o esmalte de rosa-pálido. O key virou dois:
  - **só difuso**, em toda a cerâmica;
  - o mesmo key **só especular**, nas cruas (é o lustro do brunido).

  O desenho do esmalte ficou só com o cartão.

- **P0-3 · cru.**
  - **Luz:**
    - key a 70°, mira em (0,02; 0,02);
    - rebatimento quente `#ECC6A2`, só nas cruas.
  - **Material:**
    - albedo `#5A2624–#662E2B`. O `#8C3F28` do plano renderiza a ~29° (chocolate) sob 4000 K + AgX; o albedo precisa de matiz ~3°;
    - rugosidade 0,68 ± 0,08;
    - sheen 0,20 com tinta de barro;
    - chamote de ~6%, em grãos de 0,6–1,2 mm;
    - manchas de queima de ±10% em 3 cm;
    - riscos de brunidor finos (lustro 0,52), que aparecem quase só no rasante. Mais fortes, liam como madeira.
  - **Medidas:**
    - inf-esq/sup-dir: **0,636**;
    - inf-esq p50: **0,074**;
    - p95/p05: **1,91**;
    - matiz **15,9°**, saturação **0,637**;
    - esmaltados a **0,13 EV** um do outro.

- **P0-4 · esmalte.**
  - **Material:**
    - albedo `#9A211B–#A2231D` (o `#8E3A22` do plano renderiza a 17°);
    - SSS 0,04;
    - casca de 0,22 em 5,5 mm;
    - craquelê 0,03;
    - quebra `#C98A63` em 2–2,5 mm;
    - manchas de espessura de ±8% em 3 cm;
    - escorridos de 3–16 mm nas laterais, iguais nos gêmeos (a malha é compartilhada);
    - coat tint (1; 0,96; 0,90).
  - **Luz:**
    - lanterna a 0,5×;
    - rebatedor dourado de 2400 K, só nos esmaltados. Ele compensa o key, que dá 1,28× mais luz no salão que na entrega.
  - **Medidas:**
    - âncora `#C44221`, **ΔE 3,69** ✓;
    - faces internas p50 **0,054** ✓;
    - saturação média **0,685** ✓;
    - **pixels com saturação > 0,85: 6,9% (objeto) / 10,3% (máscara da régua) ✗** (no v2: 25,6%).
  - **Por que o P0-4a não fecha:** é um conflito medido, não um ajuste pendente.
    - Qualquer cor a ΔE76 ≤ 4 de `#C33C18` tem saturação ≥ 0,84 (`#C2431E` tem 0,845, com ΔE 3,73).
    - O corpo iluminado dos dois gêmeos fica em cima da linha de 0,85.
    - A troca, medida:
      - corpo lavado pelo recorte: 0,8% / ΔE 17 (it24b);
      - 2,9% / ΔE 6,8 (it38a);
      - 7,0% / ΔE 3,8 (it41a).
  - **Escolha:** fiquei com a âncora, a regra de exposição do 01 §3.4. Para cumprir o P0-4a basta deixar `glz_lo`/`glz_hi` menos saturados no `look_A.DEFAULTS`, ao custo de ΔE ~6–7. **A decisão é do dono.**

- **P1-5 · fios.**
  - **Luzes:**
    - recorte 2,0 × 0,08 **só glossy**, potência 60. Com difuso, ele lavava os topos e mexia na âncora;
    - kicker a 34 (no v2: 3);
    - fio lateral a 12;
    - rebatimento a 16.
  - **Medidas que passam:**
    - fio do chanfro p99,5 **0,652** ✓;
    - laterais frontais p05 **0,030** (v2: 0,015);
    - acima de `#FFE6D6`: 0,005% ✓;
    - nenhum pixel a 255 ✓.
  - **L > 0,6 em 0,131% do quadro** (alvo 0,15–0,30%) ✗ por pouco, todo na elipse central.
    - Com a faixa a 25,5 chega a 0,21%, mas o pico passa de 0,62 (P0-2). Os dois critérios se apertam.
  - **p98/p02 e p99,8:**
    - pela máscara da régua: **5,97 e 0,406** ✗;
    - pela máscara de objeto: **68 e 0,678**.
    - A máscara da régua (S > 0,45) exclui os realces branco-quentes, e o nosso p99,8 é a faixa, que tem a cor da fonte (05 §3.9).
    - Aquecer o cartão sobe a régua, mas leva o P0-4a a 12% (it20–21).

- **P1-6 · pedra.**
  - **Grão:** o grão de albedo não aparecia porque, com albedo ~1%, o lobo especular domina o difuso. Agora o grão modula albedo, rugosidade, nível especular e normal (cristal claro polido, piroxênio fosco).
  - **Cor:** albedo neutro `#1F1C19–#2B2723`. O piso do v2 saía com saturação 0,63, marrom-chocolate, e deixava o cru rosado.
  - **Luz:**
    - luz própria da pedra: área de 1,5 m, baixa, à direita, só difusa, 4800 K. Faz o degradê da esquerda escura para o centro-direita;
    - poça de galeria de 30°, raio de 0,15 m, só difusa. O especular dela no piso polido fazia uma meia-lua clara no inf-dir.
  - **Acabamento:** piso polido só à direita (rugosidade de 0,30 a 0,60).
  - **Medidas:**
    - desvio de alta frequência **0,836** (esquerda: 0,771; v2: 0,33) ✓;
    - níveis de cinza à esquerda (x < 0,30, cada um com ≥ 0,1% dos pixels): **14** ✗. Contando todos são 20, na faixa 17–38;
    - nunca abaixo de `#120E0A` ✓ (0%). Pixels presos no piso do preto: 0,26%, contra 54% no v2;
    - poça p99,5 **0,027** ✓;
    - H.264 CRF 20 decodificado com ganho ×7: sem anéis (`A-v3-sombras-x7.png`) ✓.
  - **Custo:** com grão, o quadro parado pesa 2,1× no H.264 (186 contra 87 KB em 2 s). O P2-11 precisa medir.

- **P1-7 · bronze.**
  - **Material:** corpo `#4A3424`, rugosidade 0,35, anisotropia radial 0,8.
  - **Luz:** key do bronze de 1,4 × 1,0 m.
  - **Medidas:**
    - anel/topo: **0,251** ✓;
    - estria: 0% ✓;
    - bronze + osso: **6,3%** ✓.
  - **Sombras retangulares dos arcos no SF2:** vinham do vazamento da lanterna (os anéis o bloqueiam), não da luz do bronze, que só ilumina os anéis. Com o vazamento a −1,6 EV, elas sumiram.

- **P2-9 · lanterna (SF2).**
  - **Fórmulas:**
    - lanterna = 0,5 × (0,45 + 0,5·aberto)·L;
    - vazamento = 11 × (0,30 + 0,25·aberto)·L. O K caiu de 14 para 11 para a poça aberta caber.
  - **Medidas:**
    - poça aberta p99,5 **0,0335** ✓;
    - faces internas abertas: **1,11×** o repouso ✓;
    - vazamento: **−1,59 EV** em energia ✓.
  - **Linearidade:** mesma geometria e mesmo bloqueio, conferida com render com e sem vazamento. O piso inteiro às 6 h fica a −0,79 EV do v2, porque a pedra agora tem luz própria.

**Comparação com a régua** (`A-v3-regua-lado-a-lado.png`). As imagens do iPhone e da Matiz não foram baixadas. Entram pelos números do 05 §1.1, com as mesmas métricas aplicadas aos nossos quadros.
- **Já aguenta o lado a lado:**
  - o ponto deixou de ser o botão vermelho do v2: é uma peça torneada escura com a linha de luz;
  - a faixa contínua conta a diagonal parada;
  - o cru deixou de ser chocolate e lê como terracota fosca;
  - a pedra tem grão e degradê.
- **Ainda não aguenta:**
  - a Matiz tem duas janelas de reflexo e mossas; nós temos uma janela;
  - os fios do iPhone são mais finos e mais claros; os nossos ficam em 0,65;
  - a razão de valores pela máscara da régua (6,0) segue abaixo do iPhone (6,5) e do Vishnu (12,2).

**Ainda fora / riscos:**
- os 5 critérios que falham (P0-4a, P1-5a, P1-5b, P1-5d, P1-6b);
- a âncora é sensível: varia ±1,5 ΔE com mudanças pequenas de fio ou de rebatimento, por isso foi calibrada no fim;
- os sulcos do ponto podem lembrar disco ou botão de rádio a 1:1. A 64 px não aparecem;
- no SF2 a faixa cobre 18–23% (os critérios de faixa são do pôster);
- nada foi visto em movimento (P2-10): a cintilação da casca de 5,5 mm sob a faixa fixa e a faixa se recompondo no encaixe;
- o canto sup-dir chega a `#291F18` (~0,7 stop acima de `#181610`), por causa da luz da pedra que vem da direita.

**Desvios que pedem aval:**
- key dividido em difuso e especular;
- cauda do cartão em 0,04;
- rebatedor dourado de 2400 K, só nos esmaltados;
- recorte só glossy;
- poça só difusa;
- K do vazamento em 11;
- piso neutro (s ≈ 0,3);
- continuam os desvios do 06 §5: key a 4000 K e sombras até 20% menos saturadas, agora abaixo de L 0,12.

## Integração no filme (08/10, TD de integração)

O `look_A` agora é o look padrão do `scripts/film/build.py`. Duas chaves do `DEFAULTS` mudaram na junção, medidas:
- **`craq` 0,03 → 0** (relevo do craquelê no verniz). O craquelê de verdade fica dentro do esmalte, sob uma superfície lisa: aparece na cor (que continua), não no reflexo. Em relevo, as arestas das células quebravam a faixa do cartão em veios brancos, o "papel-alumínio amassado" do pôster. A/B a 1440/256 em `render/film/abtest/` (`craq-ab-full.png`, `foil-ab.png`): sem o relevo, a faixa lê como reflexo ondulado na casca de laranja.
- **`card_power` 24,4 → 24,0**, para o pico da faixa voltar a 0,618 (com craq 0 ele ia a 0,621 e reprovava o P0-2 por 0,001).
- Régua no SF1 do filme (`prancha/film-SF1.png`): **23/27** (antes 22/27). Agora o P1-5d passa (0,175%). P0-4d: ΔE 3,49. Continuam falhando P0-4a (7,5%), P1-5a, P1-5b e P1-6b.
- Os PNGs `A-*-v3.png` desta pasta e o `A-v3.blend` são da rodada 3 com craq 0,03. Os quadros do filme (`film-SF*.png`) já saem com o look novo. Para voltar ao look antigo: `build.py -- --look-cfg craq=0.03,card_power=24.4` (ou `prancha_A_v3.py --lights craq=0.03,card_power=24.4`).

## Rodada 4 (painel crítico da rodada 3: 5,5 · 5,5 · 6,0, "caixa de bombons")

Lookdev e TD em 08–09/10. Todos os quadros saem do filme (`scripts/film/build.py` com o `look_A` da rodada 4), a 1440² /
256 spp com motion blur, e são medidos pelo `scripts/medir_A_v4.py` (o v3 + as metas dos três pareceres). Validate do filme:
**8/8** no `.blend` final (emenda 541×1 = 1 LSB; sonda de luz 1,8 % do quadro, teto 2 %; aviso da rebarba sumiu).

**Arquivos (prancha/):** `film-SF1..SF5.png`; `film-SF6-*.png` (1920×1080 e 1440×900 com a caixa de texto do V5 de hoje,
só o h2; 1000×800 a 40/60 %; 821×800 a 40/65 %; 390×240, 375×200, 390×140; e 390×240/375×200 com object-position 45 %, a
proposta da lente login); `film-SF6.png`, `film-SF-miniaturas.png`, `film-SF-medidas.json` (SF1–SF4 + quadros 241/330/391);
`A-r4-ponto-trio.png`, `A-r4-regua-lado-a-lado.png`, `A-r4-antes-depois-{SF1,SF3,login}.png`, `A-r4-sombras-x7.png`.
Animatic e provas em `animatic/` (ignorada pelo git); recibos em `review/film/*-r4.json`. Iterações: `render/film_r4/`.
Cópia dos scripts da rodada 3: `scripts/arquivo-r3/`.

**Quatro defeitos de técnica explicavam metade do que o painel viu** (não eram ajuste de material):
1. **Normais do topo.** O topo de cada estação é um n-gono de ~315 vértices. O `harden_normals` deixava as normais de canto
   da borda tortas 3,4–4,6°, e o Cycles interpolava isso em leques que atravessam a face. Num espelho, 1° de normal = 3,5 cm no
   cartão: a faixa virava a mancha vertical em "algodão/geleia". Agora as normais de canto do topo e do pé são ±Z exatos
   (`flatten_top_normals`, prancha_A_v2/v3): desvio p99 0,00°. Com isso a faixa corre na diagonal.
2. **Especular da base do esmalte** (rugosidade 0,45–0,55, nível 0,15) refletia o cartão como um borrão largo: era a "névoa
   leitosa rosada" na borda da faixa. O brilho do esmalte agora mora só no verniz (base 0,03); no ponto, base 0.
3. **Cartões.** Superfície só de emissão termina o raio de quem não é receptor do light linking: cartões no mesmo plano se
   tapavam (faixa em manchas, ponto sem faixa). Todo cartão agora é emissão + transparente; o do ponto fica 6 mm atrás.
4. **Rebarba da fenda.** Chanfro próprio da fenda (passe 1, clamp ligado, 0,95 mm, 3 segmentos) antes do chanfro geral:
   0 vértices fora do contorno do SVG (antes 32–36 a 0,58 mm em r 12,2–12,29).

**Bloqueio por bloqueio (rodada 3 → rodada 4, SF1 a 1440 salvo indicação):**
- **Cru = chocolate** (3/3 lentes). Topo #8C4D34 / #743B28 → **#B76137** (matiz 19,7°, S 0,70, V 0,72); dE76 contra chocolate ao
  leite 7,1 → **25,7**; sheen 0,20 → 0,04; rugosidade 0,80 com placas brunidas suaves; grog de 1,5–2,5 mm, pintas de ferro,
  manchas de queima ±12 %; lustro por um cartão próprio em degradê ao longo da diagonal. Passa-alta do topo 1,15 → **2,58**
  níveis; gêmeos L(inf-esq)/L(sup-dir) 0,638 → **0,898** (luz própria do par cru, a sudoeste). p95/p05 do topo: 1,91 → **1,40**
  (meta 1,8 **não** cumprida: com placas brunidas fortes chegava a 1,9, mas a 1:1 lia como mármore rosa e granulado de açúcar;
  escolhi a placa calma).
- **Ponto = bombom / parafuso** (3/3). Trio a 64 px ao lado da CTA (`A-r4-ponto-trio.png`): **E** = mesa de topo plano (cúpula 0),
  sem sulcos no topo, torno fino só na parede, terracota esmaltada escura. Mediana #5D3423 (17,6°, S 0,62) → **#6F2817** (11,6°,
  S 0,79; dE choc 16,6). A faixa passa no ponto por um cartão próprio e **constante** (pessoas sempre acesas), em intensidade 4:
  com 9 o disco vermelho com a barra clara lia como placa de "proibido"; F (lábio osso) lia como botão; A (controle) é o bombom.
- **Faixa = algodão/celofane** (2/3). Cartão 0,35 → 0,18 m com o miolo em 27 % dele e sem cauda; `croll` 45 → 42 (pelo mapa de
  espelho, assim a diagonal da marca cai num v constante do cartão); normal do verniz em duas escalas (ondulação ~26 mm a 0,045 +
  casca 5 mm a 0,008 no topo; casca forte 0,06 só nas laterais). Eixo menor/maior da faixa 0,61 → **0,46**; pico 0,612; 31 % / 29 %
  da face; colinear com o ponto.
- **Esmalte chapado no giro** (3/3). O cartão macio virou uma **janela de estúdio** 1,8 × 1,3 m (panos de 30 cm, montantes de 6 cm),
  com uma **fresta escura ao longo da diagonal da faixa**: onde os esmaltados moram no repouso o pano não reflete (âncora do
  pôster limpa, dE **3,65**), e no giro eles passam pelos panos. p95/p05 do topo esmaltado: SF3 1,45 → **1,92 / 1,98**; mínimo em
  181/241/293/330/391 = **1,92**. Caixa da marca no filme inteiro entre **0,90× e 1,00×** o repouso (rodada 3: 0,64× no f286).
- **Clique de luz que não existia** (3/3). Faixa dos esmaltados com *cue* por tempo: 1 → 0,4 enquanto o salão sai (2,6–3,8 s) e
  0,4 → 1 em 1,2 s terminando quando a última junta fecha (f475 → f511). No f481 o nível é 0,44; 59 % da subida cabe em 15
  quadros; a caixa da marca varia no máximo **9,5 %/s** (janela de 0,5 s, f478–493; teto 10 %/s). No anel, a coroa de 1 mm faz
  uma **estria fina** que só vira traço contínuo com as juntas fechadas.
- **Laterais néon** (1/3). Rebatedor 2400 K / 9 → 4200 K / 4,5 e 80 % da cor lateral puxada para #8A3A2A. S > 0,85: 54,5 % → **0 %**;
  S média 0,849 → **0,795** (meta 0,78: falta um pouco).
- **Anel caramelo** (1/3). #6F3D16 (S 0,80) → **#513620** (matiz 27°, S 0,61; anel/topo esmaltado **0,25×**, P1-7a passa): metal de
  F0 bronze sob patina dielétrica macia (30 %), key do bronze pequeno e rasante, faixa horizontal no ângulo de espelho, coroa de
  1 mm. Estria 0 → 0,009 % do quadro no repouso e 0,02–0,04 % no giro (meta 0,02–0,10 no repouso: abaixo). A rugosidade subiu de
  0,26 para 0,42 porque a estria fina cintilava com a câmera respirando (ver "Provas em movimento"); a S ≤ 0,55 não fechou.
- **Pedra** (1/3). Grão 1,0 → 0,25 + manchas de 4–9 cm (±9 %) + veios de polimento; luz da pedra 4800 → 5600 K. Saturação do piso
  0,431 → **0,312**; borda direita #2F241C (S 0,40) → **#2B2520** (S 0,26).
- **Escorrido e selo** (1/3). Escorrido claro e vítreo, sem traço escuro. O selo saiu da face y = 15 (de frente no repouso, o
  "IO:O") para a face x = 15 do entalhe, abaixo da fenda: de perfil no repouso, de frente aos 90°. SF5 refeito no quadro 293.
- **Piscada na fenda** (2/3) e **clique em movimento**: ver "Provas em movimento" abaixo.
- **Portão item 3** (3/3): `A-r4-regua-lado-a-lado.png` está montado com SF1 e SF3 na mesma altura, mas os quadros das
  referências estão **vazios**: baixar as imagens do iPhone 17 Pro (Apple Newsroom) e da Matiz (Behance) pede o aval do dono.
  Basta pôr `ref1-iphone-laranja.png` e `ref3-matiz.png` em `review/refs/` e rodar `folhas_A_v4.py regua` de novo.

**Placar do medidor no SF1:** v3 18/27 (rodada 3: 23/27 no critério antigo), rodada 4 8/11. Continuam vermelhos: P0-4a (pixels de S > 0,85 na marca, 22 %: o corpo do
esmalte e o ponto são vermelhos saturados), P0-4c (0,752, meta ≤ 0,75), P1-5a/b (régua de "marca" por S > 0,45), P1-6a/b
(grão do fundo: trocado de propósito por manchas, a pedido da lente ofício), P0-3c/P0-3d/R4-cru-c (o cru saiu da faixa antiga de
matiz 13–16° e tem p95/p05 1,40), R4-lat (0,795) e R4-anel (S 0,61; estria 0,009 %). O v3 caiu de 23 para 18 porque várias
metas dele (S do cru 0,60–0,68 e matiz 13–16°, grão do fundo, régua de "marca") foram trocadas pelas dos pareceres. P0-2c reprova porque a faixa do ponto (intensidade 4) fica
abaixo do limiar de L 0,30 do v3; ela está lá, mais quieta, de propósito.

**Desvios que pedem aval:** cue da faixa (luz animada, não reflexo puro: é um "acender" amarrado ao encaixe); janela de
estúdio com fresta (controle de estúdio); faixa do ponto mais fraca que a das estações (contra o "±25 % de largura" da lente
marca: largura igual, intensidade menor); pedra sem o grão fino (contra P1-6a/b da rodada 3).

**Provas em movimento (rodada 4, com o `.blend` final):**
- **Clique.** Faixa dos esmaltados (área com L > 0,30, contra o repouso): 0,47 no f391, 0,71 no f466, 0,79 no f481, 0,93 no f496,
  0,98 no f511 (`review/film/prova-encaixe-391-541-r4.json`). A área satura cedo porque o AgX comprime o alto: o que liga de
  verdade é o **miolo** da faixa. Pixels com L > 0,5: 0,034 % do quadro no f481 → **0,39 % no f491** → 0,55 % no f511; L > 0,6:
  0,005 % até o f501 → **0,26 % no f511** (`clique-nucleo-da-faixa-r4.json`, 768 e animatic iguais). A linha "acende" em ~15–20
  quadros, quando a última junta fecha. A meta da lente marca ("≤ 0,5 da área até o f466") pedia o cue em ~0,2, o que levava a
  caixa da marca a ~15 %/s; fiquei com o teto de 10 %/s da lente ofício (medido **9,5 %/s**, janela de 0,5 s, f480–495).
  Clipes: `animatic/prova-encaixe.mp4` (768, 470–541), `prova-encaixe-longo.mp4` (391–541) e `prova-encaixe-1440-final.mp4`
  (1920/256 → 1440, CRF 20, 308 KB).
- **Piscada no repouso.** O pixel apontado pelo painel (1000, 839 a 1920, boca da fenda) ficou entre 42 e 55 de luma nos quadros
  511–541 (rodada 3: 75 ↔ 194). Medida do painel, |Δ luma| nos pixels do objeto fora da silhueta, a 1920/256
  (`prova-piscada-*-r4.json`): máximo 39 em 500–541 e 37 em 511–541 (rodada 3: 119); pixels > 16 por par: 3 em média em 511–541,
  caindo a 0 em 539–540. O que sobra são os fios dos chanfros, a estria do anel e a borda da faixa do ponto andando subpixel com
  a câmera que respira (~0,05 px/quadro): some quando a câmera para na emenda. A estria fina do anel com patina em pintas
  cintilava (283 px > 12 num par); com rugosidade 0,42 e patina macia caiu para 7. **A meta "nenhum pixel > 12" não fechou**
  por causa desse movimento subpixel; o ponto que piscava (a rebarba) acabou.
- **Cintilação da casca sob a faixa** (768/64, 250–280): 12 % do detalhe fino muda de um quadro para o outro dentro da faixa,
  seguindo a peça (rodada 3: 24 %; controle cru 37 %). Emenda 541 × 1: máx 1 LSB (GPU, 768) e validate 1 LSB com OIDN na CPU.
- **Caixa da marca no filme inteiro** (animatic): 0,92× a 1,00× o repouso; L > 0,6 durante o giro ~0 (a meta de ≥ 0,05 % no giro
  não fechou: só a faixa e alguns fios passam de 0,6, e subir os fios estourava o teto de 0,72 deles no repouso).
- **Render:** 1920²/256 com motion blur a **17,3 s/quadro** (mediana, 72 quadros 470–541): filme inteiro ≈ 540 × 17,3 s = 2,6 h.
  SF a 1440/256: ~10 s. Animatic 512²/16: 0,24 s/quadro.
- **Peso** (duas janelas a 1920/256 codificadas no perfil do encoder, filme inteiro por GOP; `review/film/film-bytes-r4.json`):
  desktop 1440 CRF 20 **2,79–2,93 MB** (rodada 3: 3,83–4,28; meta 3,2); CRF 22 2,01–2,13 MB; mobile 720 CRF 22 **0,59–0,63 MB**
  (meta 0,8). Com GOP de 18 s (`keyint=540`, proposta do perfil `mark-30fps-18s`): 2,35–2,51 / 1,71–1,85 / 0,50–0,55 MB, mesmo SSIM
  (0,994). O quadro parado de 2 s pesa 108 KB (rodada 3: 186 KB): as manchas da pedra custam menos que o grão e, no decodificado
  com ganho ×7, não deixam anel (`A-r4-sombras-x7.png`). Clipes a 1440: `prova-giro-1440-final.mp4` (241–330, 574 KB).

**Fora desta pasta (precisa de outra mão ou do aval do dono):**
- **Refs do portão item 3**: colocar as imagens em `review/refs/` (não baixei: baixar arquivo pede o aval do dono).
- **Mobile** (CSS do `login.css`): na faixa de 240 px o sup-esq começa em x ≈ 158, colado na marca do HTML (que vai até ~158);
  `object-position` 45 % só desce a marca 3 px (`film-SF6-390x240-pos45.png`), porque o recorte 720×480 do encoder não tem folga
  vertical. O que resolve é horizontal: recorte mobile próprio, ou a marca menor/à direita no recorte do encoder.
- **821–1100 px**: `film-SF6-821x800-pos40/pos65.png` e `1000x800-pos40/pos60.png` para a decisão do `object-position`. A 821 px o
  painel mostra x 0,20–0,70 do mestre com 40 % e corta o lado direito da marca (que vai até 0,76); com 65 % mostra 0,32–0,83 e o
  repouso inteiro. A 1000 px os dois valores mostram a marca inteira.
- **Encoder**: o perfil `mark-30fps-18s` (18 s, GOP 540, teto ~3 MB desktop) continua a decidir; o de hoje recusa 18 s e tem teto de
  2,0 MB (só o CRF 22 com GOP 540 cabe nele).

## Rodada 5 (painel crítico da rodada 4: 5 · 5 · 5,5)

Lookdev e TD em 09/10. Tudo sai do filme (`build.py` com o `look_A` da rodada 5, bloco `R5` no topo do arquivo; cada chave
nova tem padrão neutro no código, então tirar uma chave do `R5` volta ao comportamento da rodada 4). Iteração nova:
`scripts/film/iter_r5.py` (cena em memória, ~8 s de build, ~11 s por variante a 768/64) e medidor novo `scripts/medir_A_v5.py`
(o v4 + as metas dos três pareceres; onde as lentes divergiam, a interseção está escrita no `target`). Foram 28 iterações em
`render/film_r5/` (ignorada pelo git). **Validate 8/8** no `.blend` final. Quadros: SF a 1440/256 e provas a 1920/256, com motion blur.

**Placar no SF1 (medir_A_v5, 19 metas):** rodada 4 = **4/19**, rodada 5 = **12/19**.

**Bloqueios citados por mais de uma lente:**
- **Hierarquia 1/.72 invertida (2 lentes): resolvida.**
  - Topo cru L p50 0,190 → **0,095** (meta 0,085–0,10), #8A4328, matiz 16,5, S 0,71.
  - Cru/corpo esmaltado 1,53× → **0,74×** (meta ≤ 0,75; a lente 2 pedia ≤ 0,9).
  - Miniatura de 64 px: a diagonal 100 % fica **1,95×** mais clara que a .72.
  - ΔL* por peça (média com a faixa) 6,8 → **13,4** (meta 9–13: passou 0,4 do teto; a lente 2 pedia 9–11).
  - No giro a hierarquia segue: miniatura 1,65× no SF3 e ≥ 1,41× nos f241/330/391.
  - Contra o chocolate pela textura: chamote ANGULAR de 0,6–1,5 mm (Voronoi Minkowski 0,55), 70 % escuro #3A1408 e 30 % claro
    #D8A888, sem halo; ~55 % menos pontos claros; poros de 0,3–0,6 mm na normal (0,08); sheen 0,25 rasante avermelhado.
- **Esmalte com a tinta do botão (2 lentes): resolvido no corpo.**
  - Corpo fora da faixa #B6330D, S 0,93 → **#AC422A, S 0,756, V 0,675** (dentro da faixa #A84528–#B04A2A da lente 1).
  - ΔE76 contra o CTA 3,9 → **16,8**. S > 0,85 em 64 % do topo → **1,6 %**. p95/p05 do corpo 1,46 → **2,22**.
  - Como: key próprio dos esmaltados a 0,45 m (az 45, el 40, 4400 K). Os gêmeos ficam na mesma distância e a queda 1/d² faz o
    degradê dentro de cada topo. Albedo #8E4846–#964C4A, verniz sem tinta, sem SSS no corpo.
- **Ponto = "placa de PROIBIDO" / "buraco" (3 lentes): a barra acabou.**
  - Topo sem barra: p99/p50 do topo **1,12** e nenhuma reta clara cruzando o disco (0 %).
  - A linha entra e sai em **dois brilhos curtos no ombro, às 10h30 e às 4h30**: dois cartões pequenos no ângulo de espelho da
    normal do ombro, só o ponto recebe (`A-r5-antes-depois-SF1.png`).
  - Perfil (g): ombro de 0,9 cm, topo acetinado (verniz 0,14), ombro espelho (0,02), terracota média mosqueada.
  - **Selo de 9 mm prensado no topo, voltado às 12 h**: no giro as estações andam e o selo não; é o que mostra que o centro não gira.
  - O recorte de trás saiu do ponto (desenhava uma "borda de tampa" e escondia os brilhos).
  - Valor: mediana **0,83×** o corpo esmaltado e média 0,64× (antes 0,40× e 0,62×).
- **Clique = dimmer (3 lentes): mudou, mas continua sutil.**
  - Cue da faixa 0,4 → **0,85**, quase parado: o miolo da faixa vai de 0,247 % a 0,275 % do quadro entre f470 e f541.
  - Vazamento da lanterna em degraus amarrados às juntas (f481/496/511): a pedra DENTRO da marca cai **−11 %** em três patamares
    (L média 0,0178 → 0,0159; `review/film/prova-clique-r5.json`).
  - Anel: as juntas das 3, 6 e 9 h aparecem desalinhadas no f478 e viram traço contínuo no f511 (`A-r5-clique-478-511.png`). A área da
    estria não muda (0,082–0,084 % de f470 a f541): no f470 só falta o último milímetro.
  - **A meta "L 0,03 → 0 na pedra" da lente 1 não foi alcançada**: o pôster mantém um vazamento fraco no repouso.
- **Anel = palitos de canela / cortiça (2 lentes): resolvido.**
  - Bronze escuro com coroa polida (rugosidade 0,10, aniso 0,2, oxidação uniforme de 55 %), pátina só nas laterais, sem mosqueado.
  - Sem kicker e sem fio lateral no anel. Tira de trás estreita (a estria do repouso) e tira baixa (az −30, el 13) só no anel: os
    arcos girando mostram metal.
  - Estria: 0,009 % → **0,083 %** no repouso (meta 0,05–0,10); 0,032 % no SF3; 0,055 % no f391.
  - Mediana #503A26, S 0,525 (meta ≤ 0,55). Matiz **28,6** (meta 30–36: ainda falta).
  - Cintilação da estria em 283–303, compensada pela homografia do plano da coroa: p95 |ΔY| de 5,9–6,4 nos pixels acesos, contra
    5,2 nos topos (controle); 14 px acima de 24 em 20 pares (`prova-estria-283-303-r5.json`). Não cintila.
- **Bandeja, janela e faixa (2 lentes): melhorado.**
  - Quebra do esmalte com largura variável de 1–3 mm (ruído de ~3 cm), só nas arestas de fora (some a 2–5 cm do entalhe), cor #CF8A60.
  - Poça #7A2410 no canto do entalhe, também no topo.
  - Barriga por SDF suavizada (7 mm): sumiu o vinco a 45° do eixo medial.
  - Kicker de frente fora dos esmaltados: o chanfro acende atrás e à direita.
  - Janela de estúdio com montantes de borda dura (6 mm de transição) e panos de 15 cm.
  - Faixa: tira de 11 % com subida e queda de 1,5 % do cartão, croll 45. Eixo menor/maior **0,26** no sup-esq e **0,42** no
    inf-dir (meta ≤ 0,30: o inf-dir ainda sobe no chanfro do entalhe). Bordas 10–90 % ≤ 0,45× a largura (passa).
- **Emenda no vídeo (2 lentes): medida, NÃO resolvida.**
  - `prova.py encode --gop 540` agora põe keyint=540:scenecut=0: nenhum I dentro do filme. Os clipes desta rodada saem assim.
  - A volta P(540) → I(1), emulada com o fim do filme + o 541 (`prova-emenda-gop-r5.json`, 1440, CRF 20): chão com |ΔY| ≥ 2 em
    **2,9 %**, bordas p99,9 de 18,8, marca a 18× os vizinhos.
  - Nenhuma variante de x264 fecha as metas (≤ 0,5 %, ≤ 6, ≤ 3×):
    - ipratio=1, aq-mode 3, deadzone 6 e a combinação: 2,6–3,3 % e 10–19;
    - grão estático: piora (15–18 %);
    - zonas q=14 nos 30 últimos quadros + I: bordas 5 e 6,7×, mas custa 2,6 MB em 71 quadros;
    - zonas q=16/17: não ajudam.
  - Truque de duas passadas (fonte dos quadros 1..8 misturada a partir do 540 decodificado, `prova-emenda-codec-r5.json`):
    1,55 % → 0,93 % e 16,6× → 15,8×. O salto é a requantização do próprio I.
- **Portão item 3 (3 lentes): NÃO feito.** `A-r5-regua-lado-a-lado.png` continua sem o iPhone e a Matiz. Baixar as duas imagens
  para `review/refs/` pede o aval do dono (`ref1-iphone-laranja.png`, `ref3-matiz.png`); depois, rodar `folhas_A_v4.py regua`.

**Bloqueios de uma lente:**
- **Celular (lente login): resolvido do lado da arte; falta o encoder e o CSS.**
  - Medido nas faixas reais do `login.css`, o recorte do mestre põe peça embaixo da marca do HTML: 390×200 (2.136 px do mestre),
    430×200 (342) e 375×140 (12.861).
  - **Passe mobile próprio** (`motion.FRAMING["mobile"]`, 720×480 nativo, marca a 26 % com centro em x 0,62; mesma cena, luz e
    roteiro): **0 px** na caixa da marca do HTML, e o envelope do giro (y 0,285–0,804 em 7 quadros) cabe em todas as faixas
    (390×200, 430×200, 375×140, 390×140).
  - Custo: 720×480 = 9 % dos pixels de 1920², ~2,5 s por quadro a 256 spp. Compostos em `film-SF6-mobile-*`.
  - O `encode-login-motion.mjs` precisa aceitar a sequência mobile separada (fora desta pasta).
- **Teto de luz por janela de 2 % (lente login): medido como a regra manda.**
  - No validate (luz de f contra f+15, mesma geometria, 90 quadros): a pior janela de 2 % fica em **5,2 %/s** (f103). Na rodada 4,
    a lente mediu 26 %/s.
  - Nos quadros renderizados, a janela mede também o movimento das peças (até 335 %/s no giro).
  - Nos repousos do animatic: 6,4 %/s (511–525), 8,9 %/s (490–510, as últimas juntas) e 16 %/s em 1–60 (a respiração do vazamento,
    ±10 %, no vão das 9 h, mais o ruído de 16 spp).
- **821–1100 px:** `film-SF6-821x800-pos62.png` (proposta de 62 %) e `-pos40` (hoje), para a decisão do CSS.

**Arquivos (prancha/):**
- Quadros: `film-SF1..SF5.png`.
- Compostos `film-SF6*.png`:
  - 1920×1080, 1440×900, 1000×800 a 40/60 % e 821×800 a 40/62/65 %;
  - mestre em 390×200, 430×200, 375×140, 700×240 e nos tamanhos antigos 390×240, 375×200 e 390×140;
  - passe mobile em 390×200, 430×200, 375×140, 390×140 e no f293.
- Folhas: `film-SF-miniaturas.png`, `film-SF-medidas.json`, `A-r5-antes-depois-{SF1,SF3,SF5,login}.png`, `A-r5-clique-478-511.png`,
  `A-r5-sombras-x7.png` (sem anéis no H.264 com ganho ×7) e `A-r5-regua-lado-a-lado.png` (refs vazias).
- Clipes (`animatic/`, GOP 540): `prova-encaixe-1440-final.mp4` (470–541, 225 KB), `prova-giro-1440-final.mp4` (241–330, 515 KB),
  `prova-emenda.mp4` (490–540 + 1–30, 215 KB) e `giro-animatic.mp4`.
- Recibos em `review/film/*-r5.json`.

**Render e peso:**
- 1920²/256 com motion blur a **18,4 s/quadro** (mediana de 192 quadros): filme ≈ 540 × 18,4 s = **2,8 h**.
- Emenda 541 × 1 a 1920: máximo de 1 LSB em 2,3 % dos px (GPU, igual ao ruído). No validate, com OIDN na CPU: 1 LSB.
- Peso por GOP (`film-bytes-r5.json`): 1440 CRF 20 GOP 540 **2,35–2,51 MB**; CRF 22 1,71–1,84; mobile 720 CRF 22 0,49–0,53 MB.

**Ainda fora / riscos:**
- Âncora #C33C18 no terço iluminado (ΔE 16,2): com S > 0,85 em < 5 % do topo e o corpo em S ≤ 0,80, ela não cabe. Toda cor a
  ΔE ≤ 4 de #C33C18 tem S ≥ 0,84. É um conflito medido; a decisão é do dono.
- Ponto:
  - os brilhos do ombro são pequenos (p99,5 do ponto 0,13, contra a meta de 0,33–0,40, escrita para a faixa);
  - lateral em 0,0165 (meta 0,02);
  - média em 0,64×: a lente 2 pede ≥ 0,8, a lente 1 pede mediana ≤ 0,81, e a mediana está em 0,83.
- L > 0,6 no pôster caiu para 0,108 % (rodada 4: 0,268 %, o número do iPhone). A faixa virou linha e o quadro ficou mais quieto.
- SF5 de perto ainda lê como laqueado (o craquelê aparece só na cor, a 0,10).
- O clique e a emenda continuam abertos (acima).
- Nenhum arquivo fora de `art/login-motion-mark/` foi tocado: o encoder e o CSS continuam com GOP 60, faixas de 200/140 px e
  object-position 40 % em 821–1100.
