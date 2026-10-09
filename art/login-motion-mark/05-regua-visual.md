# 05 — Régua visual de lookdev (por que os style frames parecem plástico e como consertar)

Data: 08/10/2026. Base: `BRIEF.md`, `01-direcao-de-arte.md` (§1 A, §3.3 paleta, §3.4 grading),
`03-referencias.md`, os PNGs de `prancha/` e as notas `A-notas.md` / `C-notas.md`.

Método:
- **15 referências vistas com os próprios olhos** no Chrome: screenshots e zoom em cada uma.
- **Medição de pixels** nas referências (canvas no navegador) e nos nossos PNGs (System.Drawing).
  Mesmas métricas dos dois lados, em luminância linear.
- Nenhum vídeo foi assistido quadro a quadro: o que está dito sobre luz vem de quadros parados.

Limites:
- O Dribbble pediu verificação humana e foi pulado, sem tentar contornar.
- O site da Tendril estava fora do ar. Usei a key art oficial da Maxon.
- A busca do Behance é ruidosa. Descartei uma peça com cara de imagem gerada por IA (Ithra).
- As referências medidas são JPEG/PNG da web (sRGB, comprimidos). Os números servem de **ordem de
  grandeza**, não de colorimetria fina.

---

## 0. Em uma tela

1. **O defeito não é a cor, é a falta de escala de valores.**
   - Na face superior do esmaltado, o valor varia só **±8%** de ponta a ponta (p95/p05 = 1,17).
     Nenhum pixel do quadro A passa de L 0,6 (0,000%), e o ponto mais claro da marca é `#DF8254`.
   - Uma terracota real sob luz de galeria (Met, Vishnu) vai de `#5c3013` a `#fec389`: razão
     12× contra 5,5× nos nossos.
   - Sem branco e sem preto **dentro** do objeto, o olho lê "tinta laranja", não "cerâmica".
2. **Saturação de brinquedo.**
   - Saturação média da marca: **0,92** no A, 0,84 no B e 0,76 no C.
   - Terracota real: ~0,50–0,62. O iPhone laranja da Apple, que é tinta anodizada, fica em 0,76.
   - No painel do login, **a face superior das estações tem o mesmo valor e a mesma cor do botão
     CTA chapado** (`#C33C18`): o cérebro classifica a escultura como UI.
3. **Nada para refletir.**
   - O esmalte (coat 0,07) reflete um mundo `#0E0B08` e um cartão fraco com spread de 30°, ou
     seja, reflete o vazio.
   - Em toda referência premium de material brilhante (Matiz, iPhone, Kinetic Rain, Netflix SF),
     **o material é desenhado pelas formas que ele reflete**: janelas, faixas, cartões.
   - Brilho sem reflexo desenhado = plástico.
4. **Um material só.**
   - Esmaltado e cru diferem só em valor, como duas demãos de tinta.
   - Nas referências, a mesma cor vive em 2–3 acabamentos que se leem **pelo reflexo**. No
     iPhone, a maçã brilhante fica *mais escura* que o vidro fosco ao redor, porque reflete o
     preto do estúdio.
   - Falta também uma **cor de apoio** neutra: marfim, osso, bronze ou preto fosco.
5. **Luz que não desenha a forma.**
   - O chanfro de 2,5 mm em 3 segmentos tem normais discretas. Nenhuma das luzes está no ângulo
     de espelho delas, e o fio de luz da aresta mede +10% em 1–2 px.
   - As faces laterais frontais caem a L 0,012, quase preto: são 3,7 stops abaixo do topo. A
     peça vira um recorte de duas tintas (topo laranja, lado preto).
6. **A receita (§3)**:
   - **galeria escura quente**;
   - key de topo "derramado" (a marca fica na queda do feixe);
   - **cartão emissivo com degradê** no ângulo de espelho das faces superiores;
   - recorte baixo atrás e fios de kicker nos chanfros arredondados;
   - nada de luz à esquerda;
   - terracota dessaturada (cru s≈0,6, esmalte s≈0,75) com reflexos branco-quentes;
   - **bronze escovado + osso** como apoio.
   - Alvo medido: 0,05–0,3% do quadro acima de L 0,6, tudo no centro, e face superior com
     p95/p05 ≥ 1,8.

---

## 1. Referências (15, todas vistas)

Convenção de luz: "key" = principal; "rim/recorte" = luz de trás que desenha a borda; "kicker" =
fio lateral/frontal rasante; "negativo" = área preta que cria contraste no reflexo.

| # | Referência | Link | O que se vê (luz · valores · materiais · paleta · fundo · DOF) | O que tirar para nós |
|---|---|---|---|---|
| 1 | **Apple — iPhone 17 Pro, close da câmera, Cosmic Orange** (2025) | <https://www.apple.com/newsroom/2025/09/apple-unveils-iphone-17-pro-and-iphone-17-pro-max/> (imagem `Apple-iPhone-17-Pro-camera-close-up-250909_big.jpg.large.jpg`) | Fundo preto puro, ~30% do quadro abaixo de L 0,02. **Uma cor em três acabamentos**: alumínio jateado (acetinado, mais claro), vidro fosco (mais pálido e menos saturado) e a maçã polida, **mais escura** porque reflete o preto. A softbox grande do alto à esquerda gera degradê de ~1 stop na face traseira. **Fio quase branco** (2–3 px) em cada chanfro dos anéis e do platô, com o lado de baixo do chanfro escuro. Medido: saturação 0,76; laranja mediano `#d06e31`; p99,8 `#fbb884`; 0,27% do quadro acima de L 0,6 (só as arestas). | É a referência-mãe: **laranja sobre preto que não é chapado**. A peça se lê por (a) degradê de softbox na face grande, (b) fio claro em todo chanfro, (c) contraste de acabamento dentro da mesma cor. Brilho = escuro + reflexo; fosco = claro e pálido. |
| 2 | **Apple — iPhone 17 Pro frente e verso, Cosmic Orange** | mesma página (`Apple-iPhone-17-Pro-cosmic-orange-250909_inline.jpg.large.jpg`) | O papel de parede da tela é feito **só de luz nas bordas**: faixas dobradas, miolo quase preto e linhas laranja-claras nas cristas. O verso tem o mesmo jogo de três acabamentos. | "A luz mora na borda", visto. Num objeto escuro (ou de cor escura) sobre preto, **o volume vem das cristas acesas**, não da face. |
| 3 | **Yasser Salah — Matiz ceramic studio** (Behance, 2026) | <https://www.behance.net/gallery/255387287/Matiz-ceramic-studio-Branding-Design> | Cerâmicas artesanais flutuando no preto (73,5% do quadro abaixo de L 0,02). **Duas softboxes** (grande no alto à esquerda, menor à direita) aparecem como **janelas de borda definida** no esmalte, entortadas pelas mossas da peça. A caneca preta é lida só pelos reflexos: faixa contínua na alça e lábio mais claro onde o esmalte afina e mostra o barro. O pé fica cru, num anel bege fosco. Há esmalte mosqueado, pintas e acúmulo na base. | **Receita do esmalte crível**: reflexo com borda (rugosidade baixa) + superfície ondulada (normal) + esmalte que afina nas arestas + pé cru. Preto entre os reflexos = negativo. |
| 4 | **Netflix \| MLB — SF Giants** (Behance, vários) | <https://www.behance.net/gallery/254980343/NETFLIX-MLB> | Logo laranja **sobre fundo laranja**. Funciona porque (a) o **chanfro é escalonado** (3 níveis), cada nível com um valor (topos quase brancos de uma softbox alta, laterais vermelho-escuras), e (b) **a matiz desliza com o valor**: luz vai para amarelo/creme, sombra vai para vermelho-carmim. O fundo é um tecido trançado com textura fina e degradê (claro no alto à direita). Medido: saturação 0,87; p99,8 `#fecb82`; 5,6% acima de L 0,6. | **Mais facetas = mais valores**. A matiz não é constante: luz → creme, sombra → vermelho profundo. Fundo com microtextura evita o "chapado". (Não copiar o excesso de brilho: é um key art de esporte.) |
| 5 | **Six N. Five (Ezequiel Pini) — still life vermelho** | <https://sixnfive.com/> (`wp-content/uploads/2019/12/st_rojo_4_3.jpg`) | Monocromia vermelho-laranja. O **ambiente é da mesma matiz, mais escuro e menos saturado** (vinho `#5c1d18`→`#7c2c25`); os objetos ficam com o croma alto. Contraste de materiais: cilindro acetinado com **faixa vertical de reflexo de strip light**, tigela metálica com linha de horizonte nítida, jarra de vidro fumê (escura, com fios claros nas bordas), **tricô preto neutro** e **frasco translúcido verde-sálvia** (~3% da área). Key grande e suave pela esquerda. Medido: saturação 0,71; quase sem especular (0,003% acima de 0,6). | Prova de que monocromia funciona **se os materiais forem diferentes** e houver **neutro preto** e **um acento pequeno fora da matiz**. O croma alto fica reservado ao herói. |
| 6 | **Six N. Five — arcos rosados** | `https://sixnfive.com/wp-content/uploads/2018/12/pink_arch-1-1280x1645.jpg` | Interior monocromático rosa-terracota. **Uma luz motivada** (janela fora de quadro, à direita) deita uma poça no chão. O arco do primeiro plano está na sombra, mais escuro e mais saturado; as áreas iluminadas dessaturam para rosa-pálido. Gesso com manchas de baixa frequência (±5–8%). **Massa escura à esquerda**, luz no centro-direita. Acento: tapete preto com fio amarelo. | É o **nosso mapa de zonas** já resolvido: esquerda escura e calma, poça de luz no centro-direita, profundidade por camadas de valor. Sombra satura, luz dessatura. |
| 7 | **Six N. Five — escultura cor de ferrugem no arenito branco** | `https://sixnfive.com/wp-content/uploads/2017/12/bush_th.jpg` | Blocos geométricos de pedra granulada cor de ferrugem (`~#8a4a35`) sobre rocha quase branca, sob céu encoberto (fonte enorme e suave). A forma vem de **degraus de valor entre faces** (topos claros, laterais escuras), sem especular. O material tem **grãos de 3–4 tons** (marrom, laranja, branco). | Para o **cru**: verdade vem do grão multitonal e do degrau topo/lateral, não do brilho. Terracota contra **neutro claro (osso)** separa sem precisar de outra cor. |
| 8 | **Andreas Wannerstedt — H&M Home × Pantone 2024** | <https://andreaswannerstedt.se/hm-home-x-pantone-2024> | Loops monocromáticos (verde; e "Spicy & Sweet" vermelho/laranja/rosa). **Sol duro com gobo de folhagem** (luz manchada) do alto à direita. Parede de fundo quase preta-verde em ~30% do quadro, mesa fosca aveludada, maçãs e limões com especular nítido, **cerâmica branca com faixa de cor**: o neutro que separa. | Monocromia com **amplitude total de valores** (do quase preto ao quase branco). O **neutro branco** é obrigatório. O gobo dá vida sem mexer na geometria (para nós, só se for estático ou muito lento). |
| 9 | **Andreas Wannerstedt — Oddly Satisfying vol. 9** (2020) | <https://andreaswannerstedt.se/oddly-satisfying-vol9> (imagem de capa) | Cilindro de lamelas cor de terracota-rosada, material de argila acetinada (brilho largo e fraco). Fonte enorme à esquerda e fundo cinza-quente claro que rebate. **O detalhe é geometria repetida**: cada lamela tem a aresta arredondada acesa e o sulco ocluído, num ritmo de linhas claro/escuro. A sombra é mais escura e mais saturada que a luz. Acento: esfera azul-petróleo (no nosso caso, proibido). | Para o **modo claro**: detalhe = **aresta arredondada × oclusão**, repetidas. É a versão "cerâmica de estúdio" que não precisa de especular. |
| 10 | **ManvsMachine — Nike Air Max Day '16** | <https://mvsm.com/project/air-max-day-16> | Esculturas cinéticas num sweep pastel com vinheta (fundo colorido, nunca neutro). Key grande e suave, sombras de contato macias e ancoradas. **Cada peça "de uma cor" tem três valores**: face, aresta arredondada acesa e lado de sombra, mais microtextura de 1–2%. Materiais: madeira pintada acetinada, corda trançada, translúcido fosco e pinos metálicos. Paleta de 3 cores mais o fundo. | Mesmo objeto chapado precisa de **3 valores + microtextura**. Contato e sombra ancorada dão **peso**. O fundo tem cor e degradê, não é vazio. |
| 11 | **ART+COM — Kinetic Rain** (Changi, 2012) | <https://artcom.de/en/?project=kinetic-rain> | Gotas de alumínio com acabamento de cobre. **A cor e o volume vêm 100% do reflexo do ambiente**: lâmpadas fluorescentes do teto viram traços brancos em cada gota. No close, DOF raso e bokeh quente. | **Metal sem ambiente estruturado fica preto ou plástico.** O nosso anel e o filamento só existem se houver faixas para refletir. |
| 12 | **Tendril × Maxon — key art da identidade** | <https://www.maxon.net/en/article/maxon-unveils-a-new-corporate-identity> (imagem `Maxon_Logo_PR.jpg`) | O vermelho da marca é **luz e ambiente**: paredes vermelhas e volumes pretos em blocos gráficos, com sombras duras. Mais de 60% do quadro é preto/vinho. Uma face com recorte frio contrasta (no nosso caso, proibido: trocar por branco-quente). | A cor da marca pode entrar como **luz que banha** (o vazamento da lanterna), e não só como tinta do objeto. Massas de preto são design, não falta de luz. |
| 13 | **The Met — caco ático de figuras vermelhas, 2011.604.1.8051** (foto com alvo de cor AIC) | `https://images.metmuseum.org/CRDImages/gr/original/DVB06914_2_ff.jpg` | Terracota real e verniz negro, fotografados com carta de cor. Medido: terracota `#865540`–`#8a5544` contra o branco do alvo `#f8f4f0` dá **albedo linear ≈ (0,25; 0,10; 0,055)**, ou seja, cor-base ≈ **`#8A5A44`** (HSV 18°; 0,51; 0,54). O verniz negro é brilhante e quase preto (`#1c1816`), com pontinhos de reflexo. | **Calibração de verdade**: terracota crua tem saturação ~0,5, não 0,85. Fosco × brilhante dentro da mesma peça (barro × engobe). |
| 14 | **The Met — tigela Shino "Bridge and Shrine"** (2015.300.271) | `https://images.metmuseum.org/CRDImages/as/original/LC-2015_300_271_001.jpg` | Fundo de museu em degradê (carvão no alto, cinza médio embaixo) e key suave pela esquerda. O lado direito cai na sombra, mas se separa do fundo, e há sombra de contato apertada. O esmalte é espesso e cheio de furinhos. **Onde o esmalte afina (lábio, quinas), aparece o barro laranja**. Há uma mancha de barro cru e pintas de ferro. | É **a "quebra do esmalte" fotografada**: faixa clara e quente nas arestas convexas. E o sweep em degradê com sombra de contato dá peso sem cenário. |
| 15 | **The Met — busto de Vishnu em terracota** (Bengala, 2000.82) | `https://images.metmuseum.org/CRDImages/as/original/2000_82.jpg` | Foto de galeria: spot quente de cima, um pouco à esquerda, e parede taupe `#806e57`. **Nenhum especular**, mas o valor vai de `#5c3013` (p02) a `#efb880` (p98): topos acesos, planos de baixo escuros, lascas e erosão pegando luz. Medido: saturação 0,62; razão p98/p02 **12,2**; 2,7% acima de L 0,6. | **Luz de topo** basta para dar verdade à terracota fosca, *desde que* a peça tenha planos voltados para baixo e microrrelevo. Saturação real ~0,6. |

### 1.1 Números medidos: nós × régua

Métrica "marca": pixels quentes e saturados (R > 90, S > 0,45, R > G ≥ B−5). L = luminância
linear (Rec.709). "Razão" = L do p98 ÷ L do p02 da marca (amplitude de valores dentro do objeto).

| Imagem | Sat. média da marca | Mediana da marca | p99,8 da marca | % do quadro com L > 0,6 | Razão p98/p02 |
|---|---|---|---|---|---|
| **A-giro** | **0,92** | `#952E0A` (0,084) | `#DE8058` (0,317) | **0,000%** | 5,5 |
| **A-giro-repouso** | **0,92** | `#83410A` (0,086) | `#DF8254` (0,323) | **0,000%** | 5,4 |
| **B-mutirao** | 0,84 | `#AA350F` (0,111) | `#DB9076` (0,363) | **0,000%** | 8,4 |
| **C-ponto-de-vista** | 0,76 | `#AC401E` (0,125) | `#E29473` (0,386) | 0,015% | 5,6 |
| **C-planta** | 0,76 | `#AC4423` (0,130) | `#E29978` (0,403) | 0,019% | 6,5 |
| Met Vishnu (terracota real) | 0,62 | `#955a2e` (0,139) | `#fec389` (0,619) | 2,7% | **12,2** |
| iPhone 17 Pro laranja | 0,76 | `#d06e31` (0,248) | `#fbb884` (0,565) | 0,27% | 6,5 |
| Six N. Five vermelho | 0,71 | `#7c2c25` (0,062) | `#f5806b` (0,359) | 0,003% | 7,3 |
| Netflix SF | 0,87 | `#e75910` (0,242) | `#fecb82` (0,654) | 5,6% | 7,2 |
| Matiz (quadro inteiro) | — | — | p99 = 0,948 | 3,0% (inclui o letreiro branco) | — |

Medições locais nos nossos quadros:
- Face superior do esmaltado sup-esq no A-repouso: L p05 0,141 / p50 0,153 / p95 0,164, ou
  seja, **p95/p05 = 1,17**.
- Face superior do cru sup-dir: **1,33**.
- Face lateral frontal: L 0,012.
- Topo do ponto: 0,159, **igual ao topo das estações** (0,153).
- Piso: L 0,008, com saturação 0,68, um piso "marrom tingido" e não pedra.

Leitura honesta: o Six N. Five também quase não tem especular e funciona. Funciona porque compensa
com **contraste de materiais** (tricô preto, vidro fumê, frasco sálvia), com **ambiente dessaturado
da mesma matiz** e com **reflexo largo de strip light** no cilindro. Nós não temos nenhuma dessas
três coisas.

---

## 2. Diagnóstico frame a frame (impiedoso)

### 2.1 O que os três têm em comum

1. **Valor achatado.**
   - O quadro inteiro vive entre L 0,005 e 0,21, cerca de 5 stops, e não existe ponto branco.
   - No A, a exposição −0,7 e o look *Medium High Contrast* foram calibrados para a face superior
     medir `#C33C18`. Assim a face inteira é a âncora e **nada sobe acima dela**.
   - A âncora da marca virou a cor de 70% da área visível, em vez do meio-tom de uma rampa.
2. **Saturação somada em cadeia.**
   - Cor-base já saturada (`#8E3216`, s 0,85), vezes Coat Tint mel (1; 0,86; 0,66), vezes key a
     3200 K, vezes AgX com contraste: chega a **s 0,92**.
   - Até os realces saem laranja (`#DE8058`). Num esmalte real, **o realce tem a cor da fonte**
     (branco-quente), não a cor do barro. Realce laranja é a assinatura do plástico tingido na massa.
3. **Esmalte que reflete o nada.**
   - Coat 0,07 com IOR 1,52 reflete ~4–5% do que está no ângulo de espelho.
   - O ângulo de espelho das faces superiores, com a câmera a 64° vinda da frente, é **az 90°,
     el 64°, atrás da marca**. Ali está o `cartao_reflexo`, mas com potência baixa, spread de 30° e
     tamanho que não desenha borda.
   - Resultado: a camada de esmalte é invisível e o esmaltado parece pintado.
4. **Chanfro que não pega luz.**
   - 2,5 mm a 1440² dão ~3–4 px. Com 3 segmentos, as normais ficam em degraus de ~30°.
   - O recorte (el 26°) só acende a aresta distante numa inclinação de ~19°, e o kicker frontal
     não existe.
   - Medido: o fio da aresta tem +10% de valor em 1–2 px. A Apple tem fio **quase branco** em
     todo chanfro.
5. **Faces laterais pretas.**
   - L 0,012 contra 0,153 no topo: 3,7 stops.
   - Não há rebatimento do piso (piso a L 0,008), nem kicker baixo, nem fill.
   - A peça vira **duas tintas**, topo laranja e lado preto, igual a ícone 3D de app.
6. **Monocromia sem apoio.**
   - Piso marrom-alaranjado (s 0,68), estações laranja, anel âmbar-laranja, ponto laranja e luz da
     lanterna 2000 K laranja.
   - Não existe um único neutro (osso, marfim, preto fosco ou metal) para o laranja se medir contra.
   - Todas as referências que funcionam têm um: branco na Pantone e no Netflix, tricô preto no Six
     N. Five, tigela branca e fundo preto na Matiz, preto e especular branco no iPhone.
7. **Material sem imperfeição legível.**
   - Variação de albedo, rugosidade e normal existe nos shaders (`prancha_A.py`), mas **some** na
     entrega: com nenhum reflexo de borda definida passando pelo topo, craquelê e casca de laranja
     não têm onde aparecer.
   - A própria nota A já admite: "o craquelê não aparece porque nenhum reflexo com borda definida
     passa pelo topo".
8. **A marca 3D é o botão.**
   - No `A-giro-login.png`, o topo das estações e o CTA do formulário (`#C33C18` chapado) têm o
     mesmo matiz, valor e croma.
   - Com a marca HTML no canto, são três laranjas iguais na tela. A escultura perde o status de
     objeto.

### 2.2 A — Giro (SF1 repouso, SF2 aberto)

- **Topo uniforme.** O glazed mede ±8% na face, o que equivale a uma luz que não cai. O key de
  1,2 × 0,6 m a 1,15 m cobre a marca de 34 cm por igual: falta *feathering* (mirar o feixe além
  da marca para ela ficar na borda da queda).
- **Esmaltado × cru indistinguíveis por acabamento.** O cru (`#8E2C0A`) só é mais escuro, e nenhum
  reflexo marca a diferença. Era para ser o ponto alto do conceito ("mesma argila, dois
  acabamentos").
- **Ponto = tampa de borracha.**
  - Mesmo valor e saturação das estações. Os sulcos de torno aparecem, mas a cúpula não reflete
    nada, e o brilho interno é emissão modulada que acende a peça inteira.
  - É a "cara de reator" que o 01 §3.9 proíbe, mesmo que fraca.
- **Línguas de luz em X no piso.**
  - Quatro lobos lisos saindo do centro leem como *radial blur* e *god rays*, um efeito de template.
  - O poço das 6 h é a pedra mais clara do quadro (a nota A confirma) e compete com a marca,
    bem na direção do texto.
- **Anel = tubo de acrílico âmbar.**
  - Arcos finos, translúcidos e saturados, sem borda escura de vidro nem fio de luz.
  - O filamento de bronze não lê: a 1440² ele tem ~3 px e reflete o escuro.
- **Piso.**
  - O basalto não tem textura legível na entrega. É um degradê liso marrom, o que custa faixas no
    H.264 e lê como "fundo de render".
  - Saturação 0,68: pedra real fica em 0,15–0,35.
- **Sombras.** São macias e corretas na direção, mas não há sombra de contato apertada (linha
  escura de 1–2 px) no pé das estações. As peças "pousam" mal.

### 2.3 B — Mutirão (mosaico)

- **Repetição de CG.**
  - São ~3.000 pastilhas idênticas, com o mesmo brilho no mesmo lugar e a mesma cor, rejunte e
    altura.
  - Pastilha real varia ±5–10% em valor, matiz e rugosidade, e assenta torta.
  - O olho reconhece o padrão em meio segundo.
- **Pastilhas deslocadas = glitch.** As faixas diagonais de peças afundadas parecem pixels
  corrompidos. É o clichê de "glitch" que o 03 §5.2 lista.
- **Literalidade perigosa.** Pastilha cerâmica laranja lê como **revestimento de cozinha ou
  banheiro**, justamente o território que o dono reprovou.
- **Fundo de grade.**
  - O campo de pinos a L ≈ 0,005 é uma grade fina e regular: moiré, faixas e bitrate gasto no que
    ninguém deve olhar.
  - É 94% do quadro abaixo de L 0,02 com textura de alta frequência, o pior caso para o encoder.
- **Ponto e anel.** O ponto de pastilhas radiais com um traço de brilho cada lê como girassol ou
  bola de discoteca. O anel de segmentos marrons brilhantes lê como chocolate.
- **O que se salva.** É o único quadro em que a marca tem microestrutura de luz (cada pastilha com
  aresta). A ideia de "muitas peças, um ritmo" pede variação dirigida, não grade.

### 2.4 C — Ponto de vista (anamorfose)

- **Luz frontal = sem modelado.**
  - Sol pela frente/direita, alto, mais um refletor por bloco escalado pela distância: **todos os
    blocos recebem a mesma irradiância e o mesmo degradê**. A face que olha a câmera é um cartão
    iluminado por igual.
  - Foi uma decisão de método (só a névoa diferencia), mas visualmente mata volume e profundidade.
- **Taipa impressa.**
  - Estratos perfeitamente horizontais, de espessura regular, paralelos ao quadro, com o mesmo
    brilho em toda faixa: leem como **adesivo de tijolo**.
  - Estrato real tem ondulação, cunhas e relevo (a faixa mais dura sobressai). Hoje é só albedo.
- **Aresta de açúcar.** O esfarelado é deslocamento de ruído uniforme em todo o contorno, como
  biscoito ou açúcar cristal. Erosão real se concentra nas quinas e no topo, e escorre.
- **Esfera = bola de bilhar.**
  - Um único hotspot redondo e estourado (fonte pequena) sobre corpo laranja marmorizado, que lê
    como planeta Marte.
  - É o especular "Phong" clássico de CG. Precisava de reflexo de janela com borda, ou de
    rugosidade maior com reflexo largo.
- **Cobre afogado.**
  - Com 75% de névoa, o aro vira uma linha marrom sem reflexo.
  - A névoa é a conta certa para a opacidade de 25%, mas o material some junto. Seria melhor
    escurecer o material e deixar só o especular passar.
- **Sem chão, sem peso.**
  - Nenhuma sombra projetada, nenhum contato, nenhuma oclusão entre peças.
  - Fundo `#1B1811` chapado, 91% do quadro abaixo de L 0,02, sem estrutura.
  - Na planta, os blocos parecem cenário de papelão: as laterais recebem a mesma luz do topo.

---

## 3. Receita de lookdev (Blender 5.2 · Cycles · OPTIX)

Vale para a cena A (escala do 01: 1 unidade do SVG = 1 cm, marca de 34 cm, estações de 3,5 cm,
câmera de 85 mm a 2,2 m, elevação de 64°, vinda de az −90°, a frente). Coordenadas em metros,
origem no centro da marca no chão. "Atrás" = +Y (az 90°), "direita" = +X (az 0°). Ângulos medidos
como no `prancha_A.py`.

### 3.1 A régua de valores (o que medir no PNG antes de aprovar)

Valores de tela (sRGB, depois do AgX):

| Lugar | Esmaltado (opac. 1) | Cru (opac. .72) |
|---|---|---|
| Sombra própria (faces laterais frontais, lado oposto ao key) | `#4A1A0C`–`#5C1D0B` (L 0,025–0,035, **nunca < 0,02**) | `#2E140A`–`#3E170B` |
| Meio-tom (face superior, lado longe do key) | `#9A3416` | `#7A3A26` (s ≈ 0,65) |
| **Âncora da marca** | **`#C33C18` no terço iluminado da face** (não na face toda) | **`#933116`**, idem, ou mais terroso, `#8E4630` |
| Luz (face superior, junto do key) | `#D9592C` | `#A8583D` |
| Reflexo do cartão (faixa) | `#EE9A72` → `#FFD2B8` (L 0,40–0,62), **25–40% da face**, ondulado | — (fosco: sem faixa; só um lustro largo ≤ L 0,25) |
| Fio do chanfro (recorte/kicker) | `#FFD9C7`–`#FFE6D6`, 1–3 px | `#C9876A`, macio (sheen) |
| Quebra do esmalte (aresta convexa) | `#C98A63` (barro claro, s ≈ 0,5), 1–2 px | — |

Metas numéricas:
- **Face superior: p95/p05 ≥ 1,8** (hoje 1,17).
- **Marca: razão p98/p02 ≥ 9** (hoje 5,5).
- **Saturação média da marca: 0,68–0,78** (hoje 0,92).
- **0,05–0,3% do quadro acima de L 0,6**, todo dentro da elipse central (zero nos cantos
  esquerdos e no sup-dir).
- **Nada acima de `#FFE6D6` em mais de 0,1%** (regra do 01 §3.4, mantida).
- **Cor de apoio** (bronze + osso, ver §3.4): 3–8% da área da caixa da marca.
- **Ponto ≠ estações**: o corpo do ponto fica ~0,3 EV **abaixo** do esmaltado, porque é mais
  brilhante e reflete o escuro, e o realce dele fica acima.
- O piso não pode ter nenhuma área mais clara que o meio-tom do cru.

### 3.2 Luzes: setup "galeria escura quente" (o recomendado)

Princípio: **uma luz que cai, um cartão que se reflete, fios nas arestas, nada à esquerda**.
Mundo quase preto (`#0B0907`, força para dar L ≤ 0,004 no reflexo). O preto que o esmalte reflete
é o **negativo** que dá contraste.

| # | Luz | Tipo / tamanho | Posição (m) → az / el / dist | Mira | Temp. | Visibilidade | Papel e calibração |
|---|---|---|---|---|---|---|---|
| 1 | **Key "claraboia"** | Área retangular 0,9 × 0,6 m, spread 70° | (0,45; 0,55; 0,85) → 51° / 50° / 1,11 | **além da marca**, em (0,12; 0,10; 0): *feathering* | **3600 K** | tudo | A marca fica na **queda do feixe**: canto de trás à direita aceso, frente à esquerda ~1–1,3 EV abaixo. A sombra longa cai para a frente e para a esquerda, no texto, o que é bom. Calibrar com ela sozinha: topo do esmaltado iluminado L 0,19–0,22, lado oposto 0,09–0,11. |
| 2 | **Cartão de reflexo (o "desenho")** | **Plano emissivo** (malha, não lâmpada) 0,70 × 0,45 m | (0,00; 0,44; 0,90), ou seja, **az 90° / el 64° / 1,0 m** (ângulo de espelho exato das faces superiores) | normal apontada para o centro; **girado 12–18° no próprio plano** para a faixa cruzar as faces na diagonal | ~3800 K (emissão `#FFE6CC`) | câmera **off**, difuso **off**, transmissão off, só glossy; light linking: só estações + ponto | Emissão = **Gradient Texture** no lado curto: 0 → 1 → 0,35 (smoothstep), bordas com 15% de feather. Força inicial **8–14** (exposição 0). Calibrar até a faixa no topo do esmaltado medir L 0,40–0,62 no pico, cobrindo 25–40% da face. O cru não mostra a faixa, e a diferença de acabamento aparece sozinha. No ponto, vira uma "janela" nítida. |
| 3 | **Recorte baixo** | Área 1,6 × 0,05 m | (0,30; 1,05; 0,28) → 74° / 14,5° / 1,13 | centro | **4200 K** (mais branco que o key, sem azul) | tudo, ou só glossy se acender demais o piso | Acende a **aresta de trás** onde o chanfro arredondado passa por ~25–30° de inclinação (meia-direção calculada para el 10–15°). Meta: fio de 1–3 px a L 0,35–0,55 no topo de trás das estações e na borda do vidro/bronze. |
| 4 | **Kicker frontal baixo** | Área 0,8 × 0,04 m | (0,25; −1,20; 0,55) → −78° / 24° / 1,34 | centro | 3800 K | **só glossy** | Ângulo de espelho do **chanfro de 45° voltado para a câmera** (≈ el 26° à frente). Desenha o "fio Apple" na aresta de baixo de cada estação e na borda frontal do ponto. Potência ~−0,5 EV do recorte. |
| 5 | **Fio lateral direito** | Área vertical 0,05 × 0,5 m | (1,10; 0,45; 0,10) → 22° / 5° / 1,19 | centro | 3800 K | só glossy | Espelho dos chanfros laterais direitos (≈ horizonte, az ~26°). **Do lado esquerdo, nada**: os chanfros que olham para o texto ficam escuros (negativo). |
| 6 | **Lanterna** (o ponto) | Pontual de raio 2,8 cm dentro de uma **casca** (não emissão no shader da face) | como hoje | — | 2000–2200 K | light linking: faces internas, anel e piso só no estado aberto | **No pôster, o vazamento no piso é mínimo**: língua ≤ 1,2× o raio da marca, pico do piso ≤ L 0,02. Nada de X de luz. A lanterna acende a borda translúcida do ponto (SSS), não a face inteira. |
| 7 | **Rebatimento** (substitui o fill) | Plano difuso osso `#E9DFCF` 1,2 × 0,3 m, emissão 0 | no chão, à direita e atrás, fora de quadro: (0,9; 0,3; 0) | — | — | só difuso | Rebate o key nas faces laterais **da direita e da frente** até L 0,025–0,035. Tira o "lado preto" sem acender a esquerda. |

Razões em EV (radiância vista na peça), para conferir:

| Elemento | EV |
|---|---|
| key no topo | 0 |
| faixa do cartão | +1,5 a +2 |
| fios de chanfro | +1 a +1,5 (área mínima) |
| lateral frontal | −2,5 a −3 (hoje −3,7) |
| piso na poça | −3 |
| piso na borda | −4,5 a −5 |

Notas de ofício:
- **O tamanho da softbox desenha o reflexo.** Um cartão de 0,7 m a 1 m dá uma janela com borda
  macia, que é o que faz o craquelê e a casca de laranja aparecerem. Uma lâmpada pequena dá o
  hotspot redondo de bilhar (a esfera do C).
- O spread estreito (30°) concentra a radiância e faz a luz "ver" só uma direção. Para o key, use
  70–90°. Para o cartão, use malha emissiva: o reflexo dela é exatamente a forma e o degradê do
  plano.
- **Feathering** é o truque de estúdio de produto: a peça fica na borda do feixe, não no meio.
  É o que cria o degradê de ~1 stop numa face plana (iPhone, ref. 1).
- **Luz se move, geometria não**: no giro do A, a faixa do cartão vai correr pelas faces. Isso é
  "luz andando sobre superfície" (03 §3.3), bom. Mantenha a casca de laranja em células de ≥ 3 mm
  para a faixa não cintilar. Teste 10 quadros em sequência.

### 3.3 Geometria que pega luz

- **Chanfro arredondado de verdade.**
  - Esmaltado: raio 3,5–4 mm, **8 segmentos**, perfil 0,5 (redondo). Esmalte arredonda toda
    aresta ao fundir.
  - Cru: raio 2,5 mm, 6 segmentos, perfil 0,6.
  - Com normais contínuas, *alguma* faixa do chanfro sempre cai no ângulo de espelho do recorte,
    do kicker ou do fio lateral.
  - Alternativa barata: nó **Bevel** no shader (raio 1,5 mm, 8 amostras) só na normal do Coat.
- **Barriga de 0,3–0,5 mm nas faces planas.** Já está no 01: confirme que entrou. Face plana
  perfeita reflete o cartão como um retângulo de CG. Com barriga, o reflexo se curva.
- **Sombra de contato.** Pé de 0,3 mm de folga zero com o piso, mais um anel de AO no piso
  (Ambient Occlusion node, distância 6–10 mm, multiplicando a cor do piso em 0,55) para a linha
  escura de 1–2 px.

### 3.4 Paleta: a cor de apoio (dentro de "sem azul")

Quatro famílias, nunca mais que isso:

| Papel | Material | Valores | Área |
|---|---|---|---|
| Herói | terracota em 2 acabamentos | §3.1 | ~85–90% da marca |
| **Apoio metálico: bronze escovado** | anel (faixa visível) + filamento + pequenos insertos nas fendas | corpo patinado escuro `#4A3424`; faixa anisotrópica `#E8C49A` → `#FFE6D0` | 2–5% da marca; o brilho ≤ 0,1% do quadro |
| **Apoio neutro: osso/marfim** | quebra do esmalte (barro claro), lábio interno do ponto (borda translúcida) | `#C98A63` (quebra) · `#E9DFCF` (borda do ponto acesa) | 1–3% |
| **Preto quente fosco** | piso de basalto e frestas | `#120E0A` → `#2A231B`, **s ≤ 0,35** | o resto |

Matiz do bronze: 30–38°, contra 12–16° da terracota. É o que separa sem sair do quente. O osso
fica perto dos `#f3efe7`/`#fbf9f5` do sistema, e o laranja ganha uma régua de branco.

### 3.5 Materiais (Principled BSDF, valores de partida)

**Esmaltado (sup-esq, inf-dir)**

| Parâmetro | Valor |
|---|---|
| Base Color (barro sob o esmalte) | `#9C3F22` (HSV 14°; 0,78; 0,61); variação de baixa frequência ±5% de valor (Noise 4D, escala ~6/m) |
| Roughness (base) | 0,45 (fica quase todo sob o coat) |
| Subsurface | Weight 0,08 · Radius (1,0; 0,45; 0,25) · Scale 1,5 mm · Random Walk (aquece a borda e amacia o terminador) |
| **Coat** | Weight 1,0 · Roughness **0,04–0,06** ± 0,015 (ruído de 2–3 cm) · IOR 1,52 · **Tint (1,00; 0,94; 0,86)**, mel claro: realce branco-quente, não laranja |
| **Coat Normal** | casca de laranja com Noise de células de 4–6 mm, Bump strength 0,12–0,18, distance 0,2 mm, **mais** craquelê (Voronoi F1-F2 de células de 3–7 mm, strength 0,04). É isso que **entorta o reflexo do cartão** como na Matiz. |
| Quebra do esmalte | máscara de aresta convexa (atributo de distância às arestas já calculado no `prancha_A.py`, ou Bevel node − normal geométrica) em 1–1,5 mm: Coat Weight → 0,25, Base → `#C98A63`, Roughness → 0,55 |
| Poça | concavidades (entalhe de raio 0,5): Coat Tint (1,0; 0,82; 0,70), Base `#6E2412` |
| Pé | 2 mm sem coat, Base `#8A5A44` (a terracota real do Met), Roughness 0,8 |

**Cru brunido (sup-dir, inf-esq)**

| Parâmetro | Valor |
|---|---|
| Base Color | **`#8A4A34`** (HSV 15°; 0,62; 0,54); manchas de ±6% em 8–15 cm; chamote `#3A1408` (0,2–0,6 mm, ~2% da área) e raros grãos `#E8B898` |
| Roughness | 0,62 ± 0,08; **riscos de brunidor** como faixas de rugosidade 0,45 ao longo dos braços (anisotropia 0,3, tangente ao longo do braço) |
| Specular IOR Level | 0,4 (F0 mais baixo que o esmalte) |
| **Sheen** | Weight 0,2 · Roughness 0,5 · Tint branco: o "pó" aveludado no rasante, que separa o cru do esmalte nas bordas |
| Subsurface | 0,05 · 1 mm (só para a aresta não parecer pintada) |
| Normal | grão de 0,5–1 mm (strength 0,05) + 2–3 microlascas por peça |

**Ponto (a mesa)**: o objeto **mais espelhado** da cena.
- Base `#A8381A`, Roughness 0,3, Coat 1,0 com Roughness **0,02** e Tint (1; 0,92; 0,84).
- O cartão aparece como janela nítida e **as quatro estações aparecem em miniatura** na cúpula.
- Subsurface 0,35, raio (1; 0,5; 0,3) × 5 mm, para a lanterna acender a **borda** em `#FF8D6B`
  sem acender a face.
- Sulcos de torno só na Coat Normal (amplitude mínima).
- Corpo ~0,3 EV abaixo do esmaltado, realce acima dele.

**Anel**: troque o acrílico âmbar.
- Opção recomendada: **faixa de bronze patinado** de 6 mm × 3 mm.
  - Metallic 1, Base `#6B4A33`, Specular Tint (F82) `#F2D2A8`, Roughness 0,30.
  - **Anisotropic 0,75 com tangente radial** (escovado em círculo).
  - Lê a 25% porque o corpo é escuro, e só a estria anisotrópica brilha.
- Alternativa: manter o vidro, mas **fumê escuro**: absorção de volume `#3A1E12`, densidade alta.
  Ele vira escuro com fios claros nas bordas, como a jarra do Six N. Five e o papel de parede da
  Apple.

**Piso (basalto levigado)**

| Parâmetro | Valor |
|---|---|
| Base Color | `#1E1914` (s ≈ 0,33) |
| Variação de valor | ±8% em manchas de 20–40 cm + grão de 0,5–1 mm (±4%), visível em 1–2 px a 1440². O grão estático ajuda a quebrar as faixas. |
| Roughness | 0,42 ± 0,06 (manchas de polimento) |
| Normal | 0,03 |
| Pegadas | mais polidas (0,30) sob cada estação, como no 01 |

**Não** tingir o piso de laranja: a luz quente já faz isso.

### 3.6 Câmera, DOF, cor

- **Câmera**: manter 85 mm f/4–4,5 a 2,2 m, com foco no topo do ponto. A f/4, a profundidade de
  campo é de ±8 cm, e a marca (±7,5 cm) fica toda nítida.
  - Opcional a testar: **elevação 56–60°** em vez de 64°. Mostra mais face lateral e mais chanfro
    frontal (mais estrutura de luz), com escorço ainda leve.
  - Se mudar, recalcule a posição do cartão: ele fica sempre no **ângulo de espelho**, que é a
    elevação da câmera do lado oposto.
- **Gestão de cor**: AgX, look **Base Contrast** com curva leve, ou **Medium High Contrast**.
  - A exposição se calibra pela âncora **no terço iluminado** da face. Assim a faixa do cartão e os
    fios chegam a `#FFD9C7` sem estourar.
  - O AgX levar realce saturado para pêssego/creme é **desejável** aqui: é o que um esmalte faz.
  - Teste A/B com **Khronos PBR Neutral** (disponível no 5.2) se a âncora precisar de matiz mais
    fiel no meio-tom.
- **Temperaturas**: key 3600 K, cartão e fios 3800–4200 K, lanterna 2000–2200 K. Sair dos 3200 K
  libera o realce para branco-quente. O calor vem dos materiais e da lanterna, não de tingir tudo.
- **Compositor**:
  - sem glare nem bloom;
  - vinheta −0,35 EV nos cantos e −0,5 EV à esquerda (01 §3.4);
  - dither 1,0;
  - nenhum "aquecimento" global: a saturação já mora nos materiais.

### 3.7 Três moods, e qual vai no login

| | **M1 · Galeria escura quente** (recomendado) | M2 · Estúdio cerâmico claro | M3 · Meio-tom terroso |
|---|---|---|---|
| Fundo/piso | basalto `#120E0A` (borda) → `#2A231B` (poça sob a marca) | sweep infinito de papel `#fbf9f5` (Base `#E9E3DA`, rugosidade 0,9), curva de 40 cm | piso/pedestal taupe-argila `#3A2E25` → `#5A4636` na poça, caindo para `#120E0A` na borda |
| Luz | §3.2 completo: key derramado, cartão, recorte, fios, nada à esquerda | softbox enorme (2 × 2 m) alta, à direita e na frente, mais rebatedor osso; sombras de contato macias; detalhe por aresta e oclusão (Wannerstedt vol. 9) | **spot de galeria** (cone de 25–35°, área de 0,3 m de diâmetro, el 70°) deitando uma poça definida (Met Vishnu, Six N. Five arcos); recorte baixo mantido |
| Quadro | 75–85% escuro, especular ≤ 0,3% | 70% claro; terracota contra osso; quase sem especular | ~50% médio, 30% escuro; a peça se separa por valor e croma |
| Referências | iPhone laranja, Matiz, Apple papel de parede, Shino | Wannerstedt vol. 9, Six N. Five "bush", Air Max | Met Vishnu, Six N. Five arcos e vermelho |
| Login | **Combina.** O vídeo encontra o painel `#181610` sem emenda. O texto HTML claro à esquerda fica sobre escuro. O CTA chapado e a escultura passam a ser coisas diferentes: a escultura tem realce, faixa e fio, o botão não. | **Não serve para o login.** O texto do painel é claro e o véu do CSS escurece. Ficaria a 2 px do painel direito `#fbf9f5`, e a divisão some. Bom para site, imprensa e rede social. | Funciona **se** a vinheta física levar a borda a `#120E0A`–`#1A160F` (regra do BRIEF). É a alternativa caso o M1 fique escuro demais nas telas do Mac do dono. |

**Escolha: M1 com a poça do M3.** É galeria escura quente, mas com o piso sob a marca subindo
~1,5–2 stops sobre a borda. O lado escuro das estações então se separa do chão e o centro do quadro
ganha meio-tom. Nos cantos esquerdos e no sup-dir, nada passa de ~1 stop acima de `#181610`.

### 3.8 Ordem de trabalho (barata, na 768² / 64 spp)

1. Trocar só as **cores-base e o Coat Tint** (§3.5) e baixar a saturação. Medir: saturação da
   marca 0,68–0,78.
2. Ligar o **cartão de reflexo** sozinho sobre o key. Medir: faixa a L 0,40–0,62 em 25–40% do
   topo do esmaltado, e o cru sem faixa.
3. **Chanfro de 8 segmentos** + recorte + kicker + fio lateral. Medir: fio de 1–3 px acima de
   L 0,35 nas arestas de trás e de baixo.
4. Rebatimento osso e sombra de contato. Medir: laterais frontais a L 0,025–0,035; linha de
   contato visível.
5. Ponto espelhado e anel de bronze. Medir: ponto ~0,3 EV abaixo do esmaltado, com realce;
   estria do bronze ≤ 0,1% do quadro.
6. Piso com grão, poça e sem X de luz. Medir: borda do quadro `#120E0A`–`#1A160F` e zonas calmas.
7. Só então 1440² / 256 spp, o `-login.png` e a comparação lado a lado com a ref. 1 (iPhone) e a
   ref. 3 (Matiz) na mesma tela. Se a nossa não aguentar ao lado delas, não está pronta.

### 3.9 Nunca mais (tirado da régua)

- Realce laranja. O realce tem a cor da fonte.
- Lâmpada pequena como única fonte de brilho (dá hotspot de bilhar).
- Spread estreito no key.
- Face plana perfeita sob reflexo.
- Chanfro de 3 segmentos.
- Lateral preta (L < 0,02) numa peça que é o herói.
- Piso tingido de laranja.
- Um material só.
- Nenhum neutro.
- Grade regular de peças idênticas.
- Luz em X saindo do centro.
- Âncora da marca aplicada à face inteira.
