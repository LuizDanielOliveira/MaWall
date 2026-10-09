# B — Mutirão · notas do style frame

- **Momento:** 7,9 s do roteiro (quadro 238 de 540, a 30 fps), no meio do "Mutirão". A onda saiu do ponto às 4,0 s e anda a 9 cm/s. A frente está a 35 cm do centro. A faixa que está virando (1,2 s por pastilha) atravessa os quatro cantos pelo meio dos braços. Para dentro da faixa, as pastilhas já assentaram: o ponto, o anel e as pontas dos braços junto aos vãos. Para fora, os cotovelos externos ainda esperam a vez.
- **O que se vê:** cerca de 11,3 mil pastilhas de 18 mm com junta de 2 mm, cantos de 1,2 mm e topo almofadado (+0,3 mm). Cada pastilha tem o seu jitter determinístico: tamanho ±0,3 mm, altura ±0,4 mm, inclinação ±1,2° (±2° no campo) e giro ±2°. Cada estação tem o seu andamento: grade ortogonal (salão), espinha de peixe com tijolinho de 18×38 (cozinha), diagonal de 45° (entrega), juntas amarradas (caixa), coroas concêntricas no ponto e fila única de 72 pastilhas fumê no anel, que só aparece nos vãos e nos entalhes. Os pares têm acabamentos diferentes: vítreo nos cantos de opacidade 1 e no ponto, acetinado nos de 0,72. O campo é tenmoku escuro e o rejunte é arenoso.
- **A virada:** cada pastilha gira 360° dentro do próprio alvéolo, que fica aberto enquanto ela gira. O eixo é o da grade da estação mais próximo da tangente da frente, e é por isso que a onda vira degrau nas juntas amarradas e zigue-zague na espinha de peixe. A curva de giro demora no meio da volta. Assim, o verso de barro cru (`#6A3420`, com chamote) forma o anel mais escuro, e as fases de perfil passam rápido. No campo as pastilhas só se inclinam, no máximo 14°, e a amplitude cai até zero entre 18 e 34 cm do centro.
- **Decisão de direção:** as peças cortadas no contorno (meias-pastilhas, triângulos da diagonal) não viram. Elas são a moldura que segura o desenho, e por isso a silhueta da marca continua exata enquanto a onda passa. Quando giravam, criavam pontas para fora do contorno. A dona de cada pastilha é decidida por `markgeo` (`point_in_poly` e `dist_to_outline`). O corte nas curvas segue o contorno de distância assinada exata, conferido contra o `markgeo` no autoteste, e o perfil de cada peça cortada é igual ao da pastilha inteira.
- **Luz:**
  - key de área de 3200 K pela direita, a 30°, que desenha as juntas;
  - "sol" de 12°;
  - cartão de brilho só no reflexo.

  As três acendem só a marca, por light linking. O campo só é lido por reflexo: um cartão grande atrás e acima, cujo ponto-espelho cai à direita da marca, faz uma poça de brilho que morre antes das bordas. Nada vem da esquerda.
- **Medido no PNG final** (AgX Base Contrast, exposição −3, vinheta de −0,35 EV nos cantos e −0,5 EV na borda esquerda, piso de preto `#120E0A`):

  | Medida | Valor |
  | --- | --- |
  | Topo do salão | `#C13B11`, ΔE2000 = 1,2 contra `#C33C18` |
  | Acetinado sup-dir | `#A9401D` |
  | Acetinado inf-esq | `#811F0A` |
  | Vítreo inf-dir | `#D15533` |
  | Zonas calmas (média) | `#120E0A`, com p99 abaixo de 17/255 |
  | Pixels azuis | 0 |
  | Área acima de `#FFE6D6` | 0 |
  | Borda do quadro | `#120E0A` |
- **Tempo:** render final de 1440² a 256 spp, OptiX com OIDN na GPU, em **5,8 s**. A construção da cena por script leva 47–55 s (marching squares, CDT e 380 peças cortadas). Foram 11 iterações de revisão, de 768² com 64 spp até 1440² com 128 spp.
- **Arquivos:** `scripts/prancha_B.py` (`--out`, `--res`, `--samples`, `--frame`, mais os ajustes de luz), `prancha/B.blend`, `B-mutirao.png` e `B-mutirao-login.png`. Na composição do login, o reamostrador é Lanczos-3: com bilinear, aparecia um moiré que o navegador não faria.

## O que falta para a peça final

1. **O movimento ainda não vive no Geometry Nodes.** A virada é função pura de `t` e dos atributos de cada pastilha, mas hoje é calculada em Python e assada nas instâncias. Para 540 quadros é preciso levá-la para um grupo GN guiado pelo tempo, ou reconstruir a cena a cada quadro (cerca de 50 s por quadro).
2. **Faltam a ola do anel e a cúpula do ponto.** Os dois existem, mas são sutis demais para ler num still. O travelling lateral de 3% e o motion blur também ficaram fora.
3. **O risco de bytes e de moiré no H.264 continua sem medida.** A grade do campo é o pior caso: é preciso testar 3 s codificados antes de aprovar o conceito.
4. **O ruído do campo ainda não foi visto em movimento.** A ondulação do campo quase não aparece, o que é bom para a calma e ruim para mostrar que o anel continua nos vãos. A cintilação também precisa ser conferida em sequência, não em quadro parado.

## Rodada 2 — lookdev refeito pela régua 05 (08/10)

- **Arquivos:** `scripts/prancha_B_v2.py` (cópia; o v1 ficou intocado), `B-mutirao-v2.png` (onda, quadro 238 = 7,9 s), `B-mutirao-repouso-v2.png` (quadro 1, pôster), `B-mutirao-login-v2.png` e `B-mutirao-repouso-login-v2.png` (mesmo composto da rodada 1: cover 1268², `center 55%`, véu do CSS, Lanczos-3), `B-v2.blend` (cena da onda). Comando: `blender --background --factory-startup --python art/login-motion-mark/scripts/prancha_B_v2.py -- --out ... --res 1440 --samples 256 --frame 238`. Todos os valores finais são os padrões do script.
- **Composição:** a mesma da rodada 1 (50 mm, 72°, centro em (0,58; 0,53), marca com 36% da largura, cantos esquerdos calmos).
- **Luz ("galeria escura quente"):**
  - **Key "claraboia":** área de 1,2 × 0,8 m a 3700 K, spread de 55°, em az 30° / el 40° / 1,25 m. Mira além da marca (feathering), então o sup-dir e o inf-dir recebem luz e o inf-esq cai na sombra. Fica só na marca, por light linking.
  - **Cartão emissivo no ângulo de espelho dos topos** (o "desenho"): 1,31 × 0,41 m, a 4300 K. Degradê com borda nítida de um lado e cauda de 0,12 do outro. Só glossy (câmera, difuso e sombra desligados). Atinge as pastilhas, o ponto e o bronze, não o anel. A faixa corta o salão, o ponto e a entrega pela diagonal dos dois cantos de opacidade 1.
  - **Fios (recorte baixo a 5200 K, kicker frontal, fio direito):** só no filete de bronze. Nas pastilhas, eles desenhavam uma grade de linhas claras, a assinatura de CG.
  - **Poça do chão:** spot de galeria (cone de 46°, 650 W, só difuso) mais um disco emissivo cujo reflexo borra no tenmoku acetinado. Nada vem da esquerda.
- **Materiais:**
  - **Vítreo (salão, entrega):** base `#B4422A`, coat 1,0 com rugosidade 0,05 (±30% por pastilha) e tint mel claro, SSS 0,08. Quebra do esmalte cor de osso (`#C98A63`) só no 0,9 mm de fora do redondo.
  - **Acetinado (cozinha, caixa):** `#5C2E24`, rugosidade 0,62, coat 0,25/0,36, sheen 0,15.
  - **Ponto:** a mesma argila vítrea, mais escura (`#8E2818`), coat 0,02 e assentamento mais calmo (×0,35 de inclinação). O cartão vira uma janela na cúpula.
  - **Anel:** esmalte fumê escuro `#6E3424`. O vidro de verdade com absorção foi testado e lia como "zíper" branco.
  - **Campo:** tenmoku `#1B1815` (s 0,21), coat 0,6/0,09, juntas rasas (1,1 mm) para a grade ficar quieta.
  - **Variação de feitio:** 5 variantes "cortadas à mão" de cada pastilha (cantos puxados até 1 mm), ±0,5 mm de tamanho, ±2,5° de giro, empeno de 0,12 mm por peça no topo (o reflexo entorta peça a peça). Cerca de 9% de pastilhas oxblood e 6% ocre claro, como num lote misturado.
- **Geometria que pega luz:** quarto-de-redondo de 1,0 mm em 8 segmentos na aresta de toda pastilha, mais o Bevel do shader (0,6 mm). Almofada reduzida a 0,12 mm, porque com 0,35 mm cada peça refletia o cartão inteiro e virava "travesseiro de cobre".
- **Medido no PNG final (1440², régua 05 §1.1 e §3.1):**

  | Medida | Onda (238) | Repouso (1) | Alvo |
  | --- | --- | --- | --- |
  | Saturação média da marca | 0,721 | 0,658 | 0,6–0,75 |
  | Razão p98/p02 da marca | 9,28 | 8,68 | ≥ 9 |
  | Pixels com L > 0,6 | 0,37% (100% na elipse central) | 0,64% | 0,3–5% |
  | Mediana do realce | `#E7D0C4` (s 0,15) | `#E8D1C5` (s 0,15) | claro, não laranja |
  | Acima de `#FFE6D6` | 0% | 0% | — |
  | Topo do salão, terço iluminado | `#A95537`, ΔE2000 7,3 | `#B06042`, ΔE2000 9,1 | contra `#C33C18` |
  | Topo da entrega, terço iluminado | `#BF5E3D`, ΔE2000 7,9 | `#C36848`, ΔE2000 10,8 | contra `#C33C18` |
  | p95/p05 do topo (salão / entrega) | 5,5 / 6,6 | 5,2 / 5,9 | ≥ 1,8 |
  | Anel no vão das 12 h | `#401E0B` | `#3C1D0B` | `#432012` |
  | Zonas calmas | média `#120E0A`, p99 ≤ 19/255, 0 realces | idem | — |
  | Borda do quadro | `#120E0A` | `#120E0A` | — |
  | Azul | 0% | 0% | 0% |
  | Bronze (área do topo do filete) | 2,4% da caixa da marca | idem | 3–8% |

- **Tempo:** render de 1440² a 256 spp em 7,9 s (OptiX + OIDN). Construção da cena em 85–92 s, por causa da CDT das 380 peças cortadas com os anéis de 8 segmentos e das 10 bases. Parede inteira de cerca de 2 min por quadro. Foram ~24 rodadas de iteração (~50 renders de 768²–1024² a 64–96 spp, com crops 2–3× lidos um a um) e 4 rodadas de final de prova a 1440².

### Decisões de lookdev que mudam o conceito (aprovar ou reverter)

1. **Estações 10 mm acima do campo** (o conceito pedia 3 mm), dentro de uma bandeja com **filete de bronze escovado de 2,4 mm** no contorno exato de cada estação e do ponto. O filete fica dentro da junta de 2 mm, e a silhueta não muda. É a cor de apoio metálica e o que dá parede, sombra e "fio" ao objeto. Como lembra traço de contorno (01 §3.9), está atrás de `--strips 0` e `--mark-rise 0.003`.
2. **Inclinação de assentamento de 1,6°** (o conceito pedia 1,2°) e tesselas irregulares, para quebrar a "cartela de pastilha de banheiro".
3. **Anel em esmalte fumê, não em vidro.**

### O que ainda falta

- **Leitura literal:** em quadro inteiro, a grade ainda pode ler como revestimento. O bronze, a irregularidade e a poça atenuam, mas não eliminam.
- **Hierarquia de valor:** a cozinha (acetinado, .72) é a estação mais clara, porque está na boca do key. A cor dela é mais pálida e fosca que a do par 1, mas o valor fica acima.
- **Ponto:** fica de 0,6 a 0,9 EV acima do vítreo, porque a janela domina a mediana. O corpo fora da janela é mais escuro, como pede a régua.
- **Abaixo da régua:** cor de apoio em 2–2,4%, contra 3–8%. Razão p98/p02 de 8,7 no repouso, contra ≥ 9.
- **Movimento ainda não visto:**
  - cintilação em sequência (faixa do cartão × inclinação das tesselas);
  - aliasing do filete de bronze (~1,8 px a 1440, menos de 1 px no recorte mobile de 720);
  - bytes e moiré da grade do campo no H.264;
  - a ola do anel e a cúpula do ponto continuam sutis;
  - a virada ainda é assada em Python a cada quadro (cerca de 90 s por quadro só de construção).
