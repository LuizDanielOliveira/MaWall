# 01 — Estilo: a gramática da referência e a tradução para o Restaurant OS

Data: 09/10/2026. Pedido do dono: um motion para o fundo do login "assim" (Mioe Studio para
UCL, *Rethinking Food Systems for a Changing Climate*), "porém com a logo, com algumas coisas
sobre o sistema, mudando o tema". Este documento é a lei visual das etapas seguintes. Os
valores numéricos vivem em `src/style.js` (fonte única); aqui fica o porquê.

## 0. O que foi estudado e como

- Página do Behance aberta numa aba própria do Chrome do dono, rolada inteira: capa (1400×788),
  o vídeo final (player Vimeo, 1:43, sem som), o storyboard (GIF de esboços a traço), 2 style
  frames (1200×675) e os 7 GIFs da seção Animation (1919×1080). Aba fechada no fim.
- Vídeo: assistido inteiro e de novo nos trechos perdidos, com ~70 capturas; tempos lidos no
  relógio do player (±0,5 s). GIFs: ampliados 3–5× sobre fundo neutro para ver traço e
  construção, e capturados em sequência para ver o meio das transições.
- Medidas de cor e espessura: amostragem de pixel das capturas (ffmpeg → PPM, média 5×5 em
  área chapada; varredura de perfil para traço). Espessuras convertidas para um quadro de
  1440 de largura; erro esperado ±0,3 px. Cores com erro de JPEG de ±2 por canal.

## 1. Gramática VISUAL da referência

### 1.1 Fundo e paleta (medidos)

| Papel | Hex medido | Onde aparece |
|---|---|---|
| fundo creme | `#fffef2` | o quadro inteiro; nunca muda |
| verde médio | `#51c252` | cor dominante: janelas cheias, roupas, peles, segmentos |
| verde escuro | `#28622a` | chão, sombras chapadas, folhas, cabelo |
| verde claro | `#caeccb` (névoa `#e7f8e8`) | fundos de janela, apoios |
| amarelo | `#fecf45` | acento quente: janelas, peles, pontos terminais dos conectores |
| creme de janela | `#fff0c8` / `#fff6cc` | fundos de janela quentes |
| marinho | `#002249` (`#081f44`) | o escuro: traço, cabelos, ladrilhos-acento, barras |
| branco | `#ffffff` | objetos e janelas neutras |

Proporção de área numa composição montada: ~45–55 % fundo creme; família verde ~25 %;
família amarela ~12 %; branco ~8 %; marinho ≤5 % (fora o traço). Uma família dominante
(verde), um acento claro (amarelo), um escuro só para pontuar (marinho). Nenhum gradiente,
nenhuma sombra, nenhuma textura.

### 1.2 Grade e janelas

- **Módulo** ≈ 2,5 % da largura do quadro (≈ 48 px a 1920, ≈ 36 px a 1440). Medidas de
  janelas da composição de Londres, em módulos: ladrilho de ícone 1u; árvores 3,75u; janela
  da seta 6u; ônibus 6u; prédio 8u; torre 3u × 7,3u. Tudo encaixa em u ou u/2.
- **Cantos retos** em tudo (janelas, ladrilhos, barras). Arredondado só dentro dos desenhos.
- **Encaixe**: as janelas formam um mosaico — ou dividem a borda (sem vão, a borda é uma linha
  só), ou se sobrepõem por um canto, ou ficam separadas por exatamente 1u. Silhueta do
  conjunto em degraus, nunca um retângulo fechado. Há janelas em L / com dente (um retângulo
  com um canto recortado) — eco perfeito dos cantos em L da nossa marca.
- **Dentro da janela**: um fundo chapado claro; quase sempre uma **faixa de chão** (12–18 %
  da altura, tom mais escuro da mesma família) onde pessoas e objetos pousam; às vezes uma
  sub-grade 2×2 de ícones pequenos. Um ponto de vista por janela (elevação frontal para cenas
  com gente; vista de cima para prato/mapa/tabuleiro).
- **Moldura**: fina, mais clara que o traço dos desenhos (marinho a ~50 %, lida como cinza).
- **Composições-tipo** observadas: (a) grade 8×8 de ladrilhos com pessoas olhando, no chão,
  dos dois lados; (b) mosaico de janelas em cacho; (c) rosca central com janelas em raio;
  (d) quadrado de 4 janelas ligadas por linhas em volta de um símbolo; (e) janela única
  grande com ícone que se transforma; (f) pilha de tijolos (barras) que vira base de cena.

### 1.3 Traço (medido, em px de um quadro de 1440 de largura)

| Traço | Espessura | Cor |
|---|---|---|
| contorno de ícone e pessoa | ≈ 1,5 px | marinho cheio |
| moldura de janela | ≈ 1,1–1,2 px | marinho ~50 % (≈ cinza `#8a9592`) |
| conector | ≈ 0,9–1,1 px | marinho ~35 % (≈ `#bcc3b8` no creme) |
| detalhe interno (contorno paralelo, listras) | ≈ 1–1,2 px | marinho |

Espessura constante (nada caligráfico), pontas e junções arredondadas nos desenhos, retas
nas janelas. Toda forma relevante tem contorno; detalhes internos pequenos (cogumelo, folha
pequena, sementes) podem ser chapados sem contorno.

### 1.4 Como os ícones são construídos

- Primitivas geométricas simples, quase sempre simétricas: círculo, semicírculo, pílula
  (retângulo com pontas inteiras), triângulo, retângulo. Ex.: pera = círculo + gota; banana =
  duas meias-luas concêntricas; tigela = semicírculo com 3 listras; árvore = pílula sobre
  haste.
- **1 cor dominante + 1 secundária + marinho** por ícone, sobre o fundo do ladrilho (outra
  cor da paleta). O contraste vem de ladrilho × ícone (verde no amarelo, amarelo no verde,
  branco no marinho).
- Detalhe por **contorno paralelo interno** (um segundo traço a ~70 % da forma: abacate,
  banana, laranja em gomos), **pontos** (r 2–4 px: sementes, poros) e **listras** paralelas.
- O ícone ocupa ~60–70 % do ladrilho, centrado, com respiro igual dos lados.

### 1.5 Os bonequinhos

- Corpo alongado (~8 cabeças), cabeça pequena **sem nenhum traço de rosto** (círculo chapado
  com a cor da pele), cabelo como silhueta separada (coque, cachos em festão, rabo, boné,
  turbante, véu) que cobre a nuca.
- **Peles são cores da paleta** (amarelo, verde médio, verde escuro, creme) — estilização, não
  realismo. Cabelo marinho, verde-escuro ou amarelo.
- Tronco em trapézio; braços como **tubos longos de largura constante** (~0,4 cabeça) que
  dobram em curva suave; mãos em **luva sem dedos** (bolha), de outra cor; pernas como calça
  comprida em trapézio fino com uma linha central separando as pernas; pés em blocos
  arredondados apontados para a frente.
- Poses: em pé, de perfil ou 3/4, um gesto só (apontar, erguer a mão, segurar algo junto ao
  peito). Em janelas aparecem em **busto** (cortados na cintura), maiores.
- Escala: figurantes no chão ≈ 105 px de altura a 1440 (7,5 % da largura); bustos com cabeça
  de ≈ 45 px.

### 1.6 A rosca central

- Anel grosso: raio externo ≈ 75 px a 1440 (100 a 1920); interno/externo ≈ 0,56; furo creme
  com um **círculo pequeno vazado** no centro (r ≈ 10 px).
- 6–8 segmentos de tamanhos desiguais, cada um de uma cor (amarelo, marinho, creme, verde
  escuro, verde claro, verde médio, branco), separados só pelo traço — sem vão.
- Raios finos (conectores) saem da borda externa até janelas dispostas em volta, a distâncias
  diferentes; janelas pequenas (3–5u) com uma cena cada.
- Variação vista no vídeo: anel de **arcos soltos** (segmentos separados, claro com faixa
  externa mais escura) ligados por raios a um símbolo central — monta girando.

### 1.7 Conectores e nós

- Linhas finas **ortogonais** (horizontal/vertical, quebra em 90°) ou radiais retas a partir
  da rosca. Nunca curvas.
- Nós: **círculo vazado branco** (r ≈ 6,75 px a 1440) onde a linha encosta no símbolo
  central; **círculo creme** nas junções; **ponto amarelo cheio** na ponta livre.
- Conectores entram por trás das janelas (a janela cobre a linha).

### 1.8 Barras decorativas e hachuras

- Retângulos chapados com moldura fina, em pares ou trios encostados: barra longa + bloco
  pequeno de outra cor na ponta ("tampa"); quadrado marinho solto; quadrado branco vazado.
  Proporção típica 3,5 : 1 (≈ 125×35 px a 1440); quadrados de ≈ 27–36 px.
- **Hachura "código de barras"**: retângulo pequeno com 6–10 listras finas marinho.
- Vivem na **periferia** do cacho, presas a cantos de janela como abas, ou soltas a 1–2u de
  distância. 8–14 por composição. Nunca cobrem conteúdo.

### 1.9 Setas

- Chevrons vazados brancos em par (▷▷) dentro de uma janela; seta cheia marinho grande numa
  janela clara (passagem de cena); chevrons nas bordas de janelas laterais apontando para o
  centro; setas pequenas dentro de ícones (subir/descer). Conectores **não** têm ponta de seta.

### 1.10 Densidade e respiro

O cacho ocupa ~55–65 % da largura e fica centrado; o resto é creme limpo. Dentro das
janelas a densidade é alta (cena completa), fora é baixíssima (só barras e linhas). Esse
contraste — **cheio dentro, vazio fora** — é o que deixa a peça "limpa" mesmo com muito
desenho.

## 2. Gramática de MOVIMENTO da referência

### 2.1 Curvas

Entradas com desaceleração longa (perfil expo-out: rápido no começo, pousa macio); saídas
curtas aceleradas (expo-in); reenquadramentos e viagens em in-out suave. **Sem bounce** nas
janelas e ladrilhos; no máximo um mínimo exagero em pontos pequenos. Nada de elástico.

### 2.2 Durações e ritmo

- O filme tem ~20 composições em 103 s: **uma composição a cada ~5 s** (montagem 1,5–2,5 s,
  repouso 1,5–3 s, saída 0,5–1 s).
- Grade 8×8: 64 ladrilhos chegam em ~3,5 s (cada um ~0,35 s, defasagem ~0,04 s), de baixo
  para cima, colunas em ordem embaralhada.
- Janela abrindo: 0,4–0,6 s, defasagem 0,2–0,3 s entre janelas.
- Linha se desenhando: 0,3–0,5 s; nó/ponto surgindo: ~0,15 s.
- Rosca/anel de arcos: segmentos um a um em ~1 s no total, o conjunto girando ~30° e pousando.
- Troca de ícone na mesma silhueta (laranja → gomos → globo): ~0,4 s cada, com ~1 s parado.

### 2.3 Escalonamento

Tudo entra em cascata, nunca em bloco. Ordem com lógica espacial (de baixo para cima, de
dentro para fora, no sentido horário) com uma pitada de aleatório na ordem de vizinhos.

### 2.4 Máscaras e aberturas (o vocabulário)

1. **Abrir pela borda (dobradiça)**: a janela nasce com escala 0 num eixo, presa à borda que
   ela divide com a vizinha, e cresce até 1 — como uma aba que desdobra. Visto em quase todo
   cacho (há um quadro com a janela ainda como fita fininha).
2. **Sair de trás**: a janela nova desliza de baixo de uma janela existente, mascarada por ela.
3. **Cubo chapado que rola**: o ladrilho gira 90° como um cubo (faces chapadas, sem luz; a face
   seguinte aparece em perspectiva) para trocar de conteúdo, ou cai já rolando ao entrar.
4. **Limpar dentro da silhueta**: um contorno fica e o conteúdo é trocado por uma borda reta
   que varre o círculo (gomos → globo).
5. **Desenhar a linha** (conector, gráfico de linha, contorno) do nó de origem até o destino; o
   ponto terminal surge quando a linha chega.
6. **Crescer barra**: barras e colunas crescem pelo eixo longo a partir da base.
7. **Empilhar**: barras horizontais caem e empilham sobre uma linha de chão, depois ganham
   padrão interno (sóis, zigue-zague, setas).

### 2.5 Como uma composição vira outra

- **Mergulho**: a câmera entra num ladrilho, que vira o palco da próxima cena (2×2 → globo).
- **Abrir a grade**: uma fileira se descola e sobe, abrindo espaço.
- **Rima de forma**: a silhueta se mantém e o conteúdo muda (círculo → círculo).
- **Recolher e reconstruir**: o cacho se desfaz para o centro e o próximo cresce do mesmo ponto.
- **Panorâmica**: a pilha de tijolos vira base e a câmera sobe para a cena de cima.
- **Desenho na grade**: ladrilhos viram marinho formando uma seta/cruz que aponta a saída.
- Durante a montagem de um cacho o grupo **se reenquadra** sozinho (desliza para manter o
  centro de massa no centro), devagar e sem parar — isso dá a sensação de câmera viva sem
  câmera.

### 2.6 Quantos elementos se movem ao mesmo tempo

- Montagem: 1 ação principal + até 4–6 secundárias em cascata (ou dezenas de ladrilhos
  pequenos, que contam como uma ação só).
- Repouso: 1–3 micro-laços pequenos, nunca mais.
- O olho sempre sabe onde olhar.

### 2.7 Micro-laços de repouso

Barras de gráfico subindo/descendo, esteira andando, DNA girando, células de uma grade
trocando de cor em sequência, luzes piscando em ritmo lento, pessoas erguendo/baixando o
braço, anéis concêntricos pulsando (radar), barras decorativas derivando alguns px.

### 2.8 O que a referência NÃO faz

Não gira câmera, não treme, não usa desfoque de movimento, não tem luz/sombra, não deforma
janelas (sem squash & stretch), não gira janela no plano, não muda a cor do fundo, não usa
texto dentro do quadro (só a assinatura no fim).

## 3. TRADUÇÃO para o Restaurant OS

### 3.1 Paleta final

O papel da referência vira o nosso: **uma família dominante (terracota), um frio que dá
respiro (sálvia), um acento claro (mostarda), um escuro que pontua (carvão)**. O marinho
some — nada de azul. Prancha: `prancha/00-paleta.png`.

| Token | Hex | Regra de uso |
|---|---|---|
| `papel` | `#fbf9f5` | fundo do quadro inteiro, sempre (igual ao `--auth-paper` do login) |
| `marfim` | `#f3efe7` | chão neutro, tampos, janelas grandes neutras |
| `pedra` | `#e8e2d6` | segmento apagado do caixa, detalhe neutro, faixa de chão do caixa |
| `branco` | `#ffffff` | objetos: prato, papel, nota, dólmã, cartão do KDS; janela do caixa |
| `carvao` | `#211b1c` | **todo traço**; cabelo, pneu, tela apagada, calça escura. Área ≤ 5 % |
| `terracota900` | `#933116` | escuro da marca: avental, bag térmica, pele/cabelo, tampa de barra |
| `terracota` | `#c33c18` | **a marca**: logo, colchetes das janelas-estação, segmento "chega" |
| `terracota500` | `#e4502a` | **o pedido**: a ficha que viaja, o cartão novo, o segmento "pronto" |
| `terracota200` | `#f3d2c4` | pele, chão do salão, segmento apagado "pronto", barras claras |
| `terracota100` | `#f9e6dd` | fundo da janela do Salão, segmento apagado "chega" |
| `salvia800` | `#46604a` | escuro frio: segmento "pago", check, folhagem, roupa do gerente |
| `salvia` | `#8aa57f` | roupa, plantas, quarteirão do mapa, segmento "entregue" |
| `salvia200` | `#d6e3cc` | rua do mapa, telas acesas, apoio frio |
| `salvia100` | `#e9f0e1` | fundo da janela da Entrega, segmento apagado "entregue" |
| `mostarda` | `#e9b23a` | chama, capacete, luminária, segmento "cozinha", ponto terminal |
| `mostarda200` | `#f6e3b0` | chão da cozinha, papel de comanda, luz |
| `mostarda100` | `#fbf0d4` | fundo da janela da Cozinha, segmento apagado "cozinha" |

Regras:
- **Proporção-alvo** num quadro montado: papel 50–55 %; família terracota ~15 %; sálvia
  ~12 %; mostarda ~8 %; branco/marfim/pedra ~10 %; carvão ≤ 5 % (+ traço).
- **Terracota cheio (`#c33c18`) é raro e significa marca**; o vivo (`#e4502a`) significa
  **pedido**. Se tudo é terracota, nada é. Áreas grandes de terracota só em tons 100/200.
- Contraste de vizinhança como na referência: ícone de uma família sobre ladrilho de outra.
- Traço é **sempre carvão** (cheio em desenho, com alfa em moldura e conector). O único traço
  colorido permitido é o colchete terracota da janela-estação.
- Peles: `terracota200`, `mostarda`, `terracota900` e, no máximo uma por cena, `salvia`.
  Cabelos: `carvao`, `terracota900`, `salvia800`, `mostarda`.

### 3.2 Traço e cantos

Master 1440×1440 visto a ~950 px num notebook e a ~1270 px num monitor 1920: o traço é um
pouco mais grosso que o da referência para sobreviver à redução e à compressão.

| Token | px no master | Equivale na tela 1440×900 | Regra |
|---|---|---|---|
| `STROKE.contorno` | 2,25 | ~1,5 px | ícone, pessoa, objeto; cap/join redondos |
| `STROKE.detalhe` | 1,5 | ~1 px | contorno paralelo, hachura, vapor, raios de roda |
| `STROKE.janela` | 1,75 | ~1,15 px | moldura, carvão 55 %; cap butt, join miter |
| `STROKE.conector` | 1,5 | ~1 px | carvão 40 % |
| `STROKE.colchete` | 9 | ~6 px | o L terracota no canto externo da janela-estação |

Cantos: janelas, ladrilhos e barras **retos** (`RADIUS.janela = 0`). Exceção única e
proposital — o **canto-memória**: a janela de cada estação mantém arredondado (18 px) só o
canto externo, aquele de onde nasceu o L da marca, e carrega ali um **colchete terracota**
(braços de 2u) na opacidade do canto de origem (1 ou .72). Assim, com tudo aberto, a marca
continua visível nos quatro cantos do cacho. Telas (KDS, celular, maquininha) 8 px; objetos 4 px.

### 3.3 Quadro, grade e zonas

- Master **1440×1440, 30 fps, 16 s (480 quadros)**; alvo 15–18 s; loop sem emenda.
- Grade: `u = 36 px` (40 colunas), snap em 18 px. Janelas de 3u a 10u. Ladrilho de ícone 2u.
- **Zonas calmas** (o HTML do login cobre; medidas com o CSS atual em 1440×900 e 1920×1080):

| Zona | Retângulo no master | O que pode |
|---|---|---|
| marca + "Restaurant OS" (sup. esq.) | x 0–420, y 0–250 | só papel |
| botão pausar 44 px (sup. dir.) | x 1280–1440, y 0–250 | só papel |
| título + texto (inf. esq., até 440 px) | x 0–800, y 980–1440 | papel; no máx. 1 barra parada |

- **Faixa sempre visível** (o cover corta topo/base em telas largas; até 21:9): x 190–1310,
  y 290–1200. Tudo que conta a história mora aqui. Entre 821 e 1100 px de largura o CSS usa
  `object-position: 60% 55%` (corta mais a esquerda) — o peso à direita ajuda.
- **Mobile** (≤ 820 px): faixa de 200–240 px usando o recorte 720×480 central (x 360–1080,
  y 480–960). A rosca e os cantos internos das quatro janelas cabem nele; tem de ler sozinho.
- **Layout-base** (`LAYOUT`, refinável no animatic): centro da marca/rosca em **(760, 650)**
  — um pouco acima e à direita do meio, longe do texto; Salão x 330–630 / y 290–550;
  Cozinha x 900–1224 / y 270–558; Entrega (a maior, o canto inferior direito está livre)
  x 906–1266 / y 756–1062; Caixa (a menor, acima do texto) x 402–654 / y 768–966. Esboço
  conferido contra as zonas: `prancha/00-montado-esboco.png`.

### 3.4 A marca no vídeo

- Paths exatos de `BrandMark.tsx` (em `MARK`), terracota `#c33c18`, cantos TL/BR a 1 e TR/BL a
  .72, ponto r 5.5, anel r 11.5 a 25 %. Escala 8 px/unidade: desenho de 272 px, anel r 92,
  ponto r 44. Nunca redesenhar, distorcer ou recolorir fora dessa regra.
- **Cantos → estações** (sentido horário, que é o sentido do pedido): **TL Salão**,
  **TR Cozinha**, **BR Entrega**, **BL Caixa**.
- **Ponto central → a mesa compartilhada / as pessoas no centro**: nunca some; é para onde
  o pedido volta no fim.
- **Anel → a rosca** (o ritmo que coordena): engorda de traço 12 px a 25 % até a rosca de
  r 78–124 com 5 segmentos, e emagrece de volta no fim.
- Como o canto vira janela: o L desliza pela diagonal até a posição do canto externo da sua
  janela (`mover`), afina até virar colchete, e a janela abre **a partir dele** (dobradiça nos
  dois eixos, horizontal 0,06 s antes do vertical). No fim, o caminho inverso.

### 3.5 Estações: cenas e ícones

Cada janela tem uma cena principal (elevação frontal, com chão) e até 2 ladrilhos de apoio
2u presos à borda, mais 1–2 barras. Uma estação "fala" por vez (micro-laço só na ativa).

**Salão** (TL · fundo `terracota100`, chão `terracota200`)
- Cena: mesa de pé central com dois clientes (um sentado, um em pé), luminária pendente
  mostarda, **garçom com bandeja erguida** (copo + prato) e comanda/tablet no avental.
- Apoio: sino de chamada; plaquinha de mesa (só um ponto/forma, sem número); copo; cadeira.
- Micro-laço: luminária balança 2°; cliente ergue a mão; o status da mesa (ponto) acende.
- Evento do pedido (**chega**): o garçom toca o tablet → a ficha terracota-vivo nasce sobre a
  mesa e corre pelo conector até a rosca.

**Cozinha** (TR · fundo `mostarda100`, chão `mostarda200`)
- Cena: **tela do KDS** (moldura carvão, 3 cartões brancos com barras de "texto"), bancada
  com fogão de 2 bocas, panela com vapor, **cozinheiro(a)** de dólmã branca, touca e avental
  terracota.
- Apoio: comanda presa no trilho; timer (círculo com ponteiro); frigideira; sino do passe.
- Micro-laço: vapor sobe (linhas se desenham e se apagam), chama alterna 2 formas, barra de
  tempo do cartão cresce.
- Eventos do pedido (**cozinha → pronto**): um cartão novo desliza para a coluna do KDS e fica
  `terracota500`; ao ficar pronto, ele sobe para a borda e o sino do passe bate.

**Entrega** (BR · fundo `salvia100`)
- Cena (vista de cima + elevação): **mapa** em quarteirões `salvia`/`salvia200` com a **rota**
  tracejada terracota e o **pino**; num ladrilho em elevação, **motoboy** de capacete
  mostarda, jaqueta terracota e bag térmica `terracota900`; celular com a notificação do
  pedido (cartão com barras, sem texto).
- Apoio: sacola de entrega com alça e lacre; casa de destino; relógio de chegada.
- Micro-laço: pino quica 6 px; rodas giram (raios); notificação desliza no celular.
- Evento (**entregue**): a rota se desenha até a casa, o pino pousa; em paralelo, no Salão o
  garçom pousa o prato na mesa (o mesmo evento em dois canais).

**Caixa** (BL · fundo `branco`, chão `pedra`)
- Cena: **maquininha** (corpo carvão, tela `salvia200`, teclado de pontos), cartão
  aproximando (3 arcos), **celular com QR do Pix** (padrão abstrato de quadradinhos, não
  legível), **nota** saindo com borda serrilhada e barras de texto.
- Apoio: cédula/moeda; gráfico de barras do fechamento; check.
- Micro-laço: os 3 arcos de aproximação pulsam; a nota desenrola; uma barra do gráfico sobe.
- Evento (**pago**): cartão encosta → check `salvia800` aparece na nota → a ficha volta pela
  rosca até o ponto central e some dentro dele (o ponto pulsa uma vez, 4 %).

**Gente em volta** (como os figurantes da capa da referência): numa linha de chão fina à
direita, embaixo (x ~1000–1340, y ~1170 — fora das zonas calmas), **gerente** e um cliente
olhando para as janelas, gesto lento de apontar.

### 3.6 O centro: a rosca e o pedido

| Segmento | Arco (0° = leste, horário) | Apagado | Aceso | Estação |
|---|---|---|---|---|
| chega | −170° → −100° | `terracota100` | `terracota` | Salão |
| cozinha | −96° → −16° | `mostarda100` | `mostarda` | Cozinha |
| pronto | −12° → 28° | `terracota200` | `terracota500` | Cozinha (passe) |
| entregue | 32° → 112° | `salvia100` | `salvia` | Entrega / Salão |
| pago | 116° → 186° | `pedra` | `salvia800` | Caixa |

Rosca r 78–124, vãos de 4°, contorno carvão 2,25 px. A **ficha do pedido** (r 11,
`terracota500`, contorno carvão, ponto branco no meio) anda no raio médio; quando passa, o
segmento acende com um preenchimento que varre o arco no sentido do movimento (`arco`,
0,35 s). Conectores ortogonais ligam a rosca a cada janela com nó vazado na saída da rosca,
nó creme na quebra e ponto mostarda nas pontas livres.

### 3.7 Os bonequinhos

Construção (`FIGURE`): 8 cabeças; tronco 2,6; pernas 3,9; ombro 1,5; braço tubo de 0,42 ×
3,2; luva 0,55 × 0,45; pé 0,9 × 0,25. Rosto liso, cabelo em silhueta separada, contorno
carvão 2,25 px, 3–4 cores por pessoa. Tamanhos: figurante H 13 px (≈105 px de altura), cena
H 22 px, busto H 44 px.

| Personagem | Receita |
|---|---|
| **Cliente** | camiseta `salvia`, calça `mostarda200` ou `carvao`; segura celular (tela `salvia200`) |
| **Garçom/garçonete** | camisa `branco`, avental longo `carvao`, calça `carvao`; bandeja erguida (elipse fina branca) com copo; coque |
| **Cozinheiro(a)** | dólmã `branco` com 2 colunas de pontos, avental `terracota`, touca branca em cúpula ou bandana `terracota900`; frigideira ou espátula |
| **Entregador(a)** | capacete `mostarda` com viseira `carvao`, jaqueta `terracota`, bag cúbica `terracota900` com faixa `mostarda200`; na moto de perfil (rodas com 4 raios) |
| **Gerente** | camisa `salvia800`, calça `carvao`; tablet com mini gráfico de barras; aponta para a rosca |

Gestos permitidos: erguer/baixar braço, apontar, segurar objeto junto ao corpo, inclinar a
cabeça 4°, trocar o peso de perna. Sem ciclo de caminhada (exceção: a moto anda dentro da
janela).

### 3.8 Decoração

- Barras (`DECOR.sizes`, em u): 1×1, 1,5×1, 2×0,5, 3×0,75, 4×0,75, 5×0,75, 0,75×2,5; cores
  da paleta com moldura de janela; tampa de outra cor numa ponta; hachura de listras carvão
  1,5 px com vão 3,5 px. 8–14 por composição, só na periferia do cacho e fora das zonas
  calmas (exceto 1 barra parada na zona de texto, se ajudar o pôster).
- Setas: o fluxo **Recebe → Conecta → Cuida** aparece como chevrons ▷▷ vazados num ladrilho
  entre Salão e Cozinha; conectores sem ponta.
- Durante o repouso, barras derivam até 6 px e voltam (precisam voltar ao lugar no quadro
  final).

### 3.9 Movimento traduzido para o roteiro-base (16 s · 30 fps)

| Tempo | Quadros | O que acontece (ação principal em **negrito**) |
|---|---|---|
| 0,0–0,8 | 0–24 | pôster parado (≡ último quadro) |
| 0,8–1,4 | 24–42 | o anel respira 1 → 1,04 → 1; **4 nós vazados** surgem nas diagonais (`ponto`, defasagem 0,06) |
| 1,4–3,2 | 42–96 | **cantos viram janelas**: L desliza (`mover` 0,6 s) e a janela abre pela dobradiça (`entrar` 0,5 s); ordem Salão → Cozinha → Entrega → Caixa, defasagem 0,22 s; o grupo se reenquadra |
| 2,4–4,6 | 72–138 | conteúdo entra por janela: chão sobe, objetos sobem mascarados pelo chão, pessoas deslizam 18 px da borda mais próxima (defasagem 0,08); **o anel engorda e vira rosca**, segmentos um a um no sentido horário com o conjunto girando −24° → 0° |
| 4,6–5,8 | 138–174 | **conectores se desenham** da rosca às janelas (`desenhar` 0,45 s, defasagem 0,1); nós e pontos surgem; barras crescem pelo eixo longo; figurantes entram |
| 5,8–12,6 | 174–378 | **o pedido** (5 passos de ~1,35 s): chega (Salão) → cozinha → pronto → entregue → pago; em cada passo: ficha anda (`mover`), segmento acende (`arco`), a estação ativa faz o seu evento; as outras ficam paradas |
| 12,6–14,4 | 378–432 | **recolhimento** em ordem inversa (`sair`): conectores se apagam para trás, barras encolhem, conteúdos descem ao chão, janelas fecham no L, L voltam à marca |
| 14,4–15,4 | 432–462 | **a rosca emagrece** até o anel: segmentos aceso → apagado → terracota 25 %, espessura 46 → 12 px |
| 15,4–16,0 | 462–480 | repouso idêntico ao quadro 1 |

Curvas e durações-padrão em `EASE_CURVES`, `DUR` e `STAGGER`; regra de simultaneidade em
`MOTION_RULES` (1 principal; até 4 secundárias na montagem; até 3 micro-laços em repouso).
Janelas só transladam ou abrem pela borda — nunca giram, nunca quicam.

### 3.10 O pôster (quadro 1)

É o que o Mac do dono vê parado no modo leve: tem de ser bonito sozinho. Proposta: a marca
em (760, 650) sobre o papel, os 4 nós vazados ainda invisíveis, e uma **órbita calma** de
5–7 barras decorativas paradas nas posições onde estarão no cacho (fora das zonas calmas).
Só a marca já é elegante (`prancha/00-poster-esboco.png`); a órbita dá escala e promete o que
vem. Decidir no animatic comparando os dois.

**Decisão 09/10 (painel crítico):** a órbita venceu, em constelação assimétrica (6 peças, cores
saturadas, hachura e quadrado vazado), mais duas pessoas numa linha de chão olhando a marca —
a gerente aponta, uma cliente em cadeira de rodas olha para cima ("Pessoas no centro"). Nada de
chevrons no pôster (liam como "avançar" de player). Como o pôster sozinho não mostra as estações,
existe um pôster alternativo do clímax (q 380) para o modo leve, decisão da integração.

## 4. NUNCA fazer

1. **Copiar a referência**: nenhum desenho dela (comidas da grade, prédio, globo, olho, DNA,
   microscópio, turbinas, pessoas), nem a grade 8×8 de comidas, nem a composição idêntica de
   qualquer quadro. A referência empresta gramática; os desenhos são nossos.
2. **Comida como protagonista sem contexto**: nada de prato gigante isolado, fruta em
   ladrilho, comida decorativa. Comida só dentro de uma ação operacional (prato na bandeja,
   panela no fogão, sacola lacrada).
3. **Azul** de qualquer tom (o marinho da referência é carvão aqui) e **verde vivo** saturado
   (só sálvia).
4. **Gradiente, sombra (projetada ou 3D), brilho, luz, textura, granulação, desfoque,
   glow** — tudo chapado. O cubo que rola tem faces chapadas, sem sombreamento.
5. **Texto legível** dentro do vídeo (nenhuma palavra, número, preço, "R$", nome de
   prato). Texto é barra; QR é padrão abstrato; o máximo permitido são ícones.
6. Rosto com feições; mão com dedos; traço de espessura variável; traço colorido (fora o
   colchete terracota); forma grande sem contorno.
7. Elemento importante ou movimento forte nas **zonas calmas**; qualquer coisa atrás do texto.
8. Mais de uma ação principal ao mesmo tempo; bounce elástico; janela girando no plano;
   câmera girando ou tremendo; desfoque de movimento; flash; mudar a cor do fundo.
9. Distorcer ou redesenhar a marca; cantos fora da regra de opacidade 1/.72.
10. Ícones de biblioteca pronta ou emoji — tudo desenhado nesta gramática.
11. Quadro final diferente do quadro 1 (o loop tem de ser invisível).

## 5. Arquivos

- `src/style.js` — tokens: `FRAME`, `PALETTE`, `INK_ALPHA`, `STATIONS`, `PEOPLE_COLORS`,
  `STROKE`, `RADIUS`, `GRID`, `CALM_ZONES`, `ALWAYS_VISIBLE`, `LAYOUT`, `MARK`, `RING`,
  `FIGURE`, `DECOR`, `EASE_CURVES`/`EASE`, `DUR`, `STAGGER`, `MOTION_RULES` e utilitários
  (`cubicBezier`, `span`, `lerp`, `clamp01`, `toFrames`, `ink`).
- `src/prancha-tokens.mjs` — gera `prancha/00-paleta.png`, `00-poster-esboco.png` e
  `00-montado-esboco.png` só com os tokens (Chrome headless). O esboço montado é prova de
  paleta e de zonas, **não** é arte: personagens e cenas ainda serão desenhados.
