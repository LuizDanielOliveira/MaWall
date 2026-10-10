# 02 — Storyboard: a logo como grade modular

Data: 09/10/2026. Ângulo: **a marca vira uma grade modular**. Os 4 cantos da logo crescem e se
dividem em janelas, cada estação vira um bloco de janelas com cenas, e a câmera não se mexe. O
espetáculo é a grade se montando e se reorganizando em volta do centro. Segue a lei visual de
`01-estilo.md` e os tokens de `src/style.js` (cores, traços, curvas `EASE`, durações `DUR`).
Master **1440×1440, 30 fps, 16,0 s = 480 quadros** (`FRAME`). Tempo escrito como `ss:qq`
(segundos:quadros) e `f` = quadro absoluto.

## Logline

A marca do Restaurant OS se desdobra numa grade. Cada canto puxa do centro um bloco de janelas
(salão, cozinha, entrega, caixa), o anel engorda e vira rosca, e um pedido dá a volta acendendo
o ritmo da operação. No fim, a grade se enrola de volta e vira de novo a marca.

## A ideia que segura tudo

1. **O L da marca já é uma "janela com dente"**, o recorte de canto que a referência usa.
   Quatro Ls viram quatro blocos com o dente voltado para o centro. Montado, o quadro **é a
   própria marca ampliada, feita de janelas**: o canal em cruz entre os cantos fica vazio, a
   rosca ocupa o lugar do anel e o ponto continua sendo o ponto. A primeira leitura de quem
   olha é a logo. A segunda é o sistema.
2. **A grade nasce da marca.** O módulo é `m = 54 px` (1,5u, encaixa no passo de 18), ancorado
   no centro da marca (760, 650). As linhas ficam em x = 706 − 54k e 814 + 54k, e em
   y = 596 − 54k e 704 + 54k. O canal em cruz mede 108 px (2m) e é o vão entre os cantos da
   logo, ampliado.
3. **Câmera fixa.** Quem se move é a grade: ladrilhos chegam puxados pelo L, se fundem em
   janelas, respiram juntos e se enrolam de volta. Nada de reenquadrar.
4. **O que importa fica perto do centro.** Cada bloco tem um **ladrilho-porta** de 2×2m
   encostado no dente (S3, C3, E2, K2). É por ali que o pedido entra e sai, e é a parte que
   continua visível no mobile e nas larguras estreitas.

## A composição montada (quadro de referência f156–f360)

### Blocos

| Bloco | Retângulo (px) | Módulos | Dente (vazio, voltado ao centro) | Canto-memória (colchete 9 px, raio 18) | Nó do dente |
|---|---|---|---|---|---|
| **Salão** (TL) | x 274–706 · y 326–596 | 8×5 | x 598–706 · y 488–596 | (274, 326), opacidade 1 | (598, 488) |
| **Cozinha** (TR) | x 814–1246 · y 326–596 | 8×5 | x 814–922 · y 488–596 | (1246, 326), opacidade .72 | (922, 488) |
| **Entrega** (BR) | x 814–1300 · y 704–1028 | 9×6 | x 814–922 · y 704–812 | (1300, 1028), opacidade 1 | (922, 812) |
| **Caixa** (BL) | x 436–706 · y 704–920 | 5×4 | x 598–706 · y 704–812 | (436, 920), opacidade .72 | (598, 812) |

A silhueta fica em degraus, como pede a referência: os topos se alinham, mas embaixo a Entrega
(a maior) desce até 1028 e o Caixa (o menor) para em 920, acima da zona do texto. O peso
fica à direita, longe do texto e a favor do `object-position: 60%` das larguras de 821 a 1100 px.
Somando, são **138 ladrilhos** (36 + 36 + 50 + 16). A folga entre a rosca (r 124) e o canto de
cada porta é de 47 px.

> Este layout de blocos substitui, só neste ângulo, os retângulos de `LAYOUT.janelas`. O centro
> (760, 650) e todas as zonas continuam os mesmos. Os tokens só mudam se o ângulo for escolhido.

### Janelas (◆ = ladrilho-porta)

| Janela | Retângulo (px) | Fundo / chão | Conteúdo no repouso | Evento do pedido | O que mostra do sistema |
|---|---|---|---|---|---|
| S1 | 274–490 × 326–596 (4×5m) | `terracota100` / `terracota200` | garçom de pé, bandeja erguida (copo + prato); cliente sentado numa mesa de dois; luminária pendente `mostarda` | ENTREGUE: o garçom pousa a bandeja | atendimento no salão |
| S2 | 490–706 × 326–488 (4×3m) | `marfim` | **mapa do salão** visto de cima: 4 mesas (2 redondas, 2 quadradas) com cadeiras `terracota200` e um pontinho de status em cada | CHEGA: o ponto de uma mesa acende `terracota500` | Mapa do salão (as mesas em 2×2 rimam com a própria grade) |
| S3 ◆ | 490–598 × 488–596 (2×2m) | `branco` | tablet do garçom: moldura carvão r8, tela `salvia200` com 3 barras na metade de baixo | CHEGA: um cartão `terracota500` entra na tela e vira a ficha | app do garçom |
| C1 | 814–1030 × 326–488 (4×3m) | `mostarda100` | **tela do KDS**: moldura carvão r8, 3 colunas, 2 cartões brancos com barras e 1 vaga | COZINHA: cartão `terracota500` sobe para a vaga. PRONTO: ganha check e sai por cima | KDS |
| C2 | 1030–1246 × 326–596 (4×5m) | `mostarda100` / `mostarda200` | cozinheiro(a) de dólmã branca com pontos, touca e avental `terracota`, com frigideira; fogão de 2 bocas, chama `mostarda`; coifa `marfim` no alto; vapor | COZINHA: ergue a frigideira | produção |
| C3 ◆ | 922–1030 × 488–596 (2×2m) | `mostarda200` | face A: timer (círculo branco com ponteiro). Face B: sino do passe | COZINHA: o ponteiro dá uma volta. PRONTO: rola para o sino e toca | passe e tempo de preparo |
| E1 | 1030–1300 × 704–1028 (5×6m) | `salvia100` | mapa visto de cima: quarteirões `salvia`/`salvia200` em grade e casa de destino com telhado `terracota900` | ENTREGUE: a rota (cápsulas chapadas `terracota500`, sem traço) se desenha até a casa e o pino pousa | Central de rotas |
| E2 ◆ | 922–1030 × 704–866 (2×3m) | `salvia200` | celular: moldura carvão r8, tela branca vazia | ENTREGUE: a notificação desce na tela | pedido no celular / loja online |
| E5 | 814–922 × 812–866 (2×1m) | `branco` | etiqueta do pedido: lacre `terracota500` e faixa de hachura ainda vazia | PRONTO: as listras se imprimem uma a uma | etiqueta de entrega |
| E4 | 814–1030 × 866–1028 (4×3m) | `salvia100` / rua `salvia200` | motoboy de perfil indo para a direita (capacete `mostarda`, jaqueta `terracota`, bag `terracota900` com faixa `mostarda200`); faixas da rua correndo para a esquerda | laço contínuo | entrega |
| K1 | 436–598 × 704–920 (3×4m) | `branco` / `pedra` | maquininha no balcão (corpo carvão, tela `salvia200`, teclado de pontos); mão em luva com cartão `mostarda` na borda esquerda | PAGO: o cartão encosta e 3 arcos pulsam | maquininha |
| K2 ◆ | 598–706 × 812–920 (2×2m) | `pedra` | face A: celular com QR do Pix (padrão abstrato, ilegível). Face B: comprovante serrilhado com 2 barras | PAGO: rola para o comprovante e aparece o check `salvia800` | Pix e comprovante |

Dentro das janelas: chão = 16 % da altura, pessoas de cena com H 22 (motoboy H 18), traço e
cores como manda o §3 do estilo. Nenhum texto, número ou "R$".

### Centro, ligações, decoração e gente

- **Rosca** r 78–124 em (760, 650), com os 5 segmentos de `RING` e o ponto r 44. A **ficha**
  tem r 11, cor `terracota500`, contorno carvão e um ponto branco no meio. Anda no raio médio
  (r 101) a uns 380 px/s.
- **Raios** (conector carvão 40 %, 1,5 px): 4 diagonais da borda da rosca até o nó de cada
  dente. Ficam em −135°, −45°, 45° e 135°, e cada um cai dentro do segmento da sua estação. Nó
  vazado branco na borda da rosca e nó `marfim` no canto do dente.
- **Conector do "pronto"** (ortogonal): (884, 650) → (976, 650) → (976, 596), terminando na
  base de C3. Tem nó vazado na rosca e nó `marfim` na quebra.
- **Pontas livres** com ponto `mostarda`: (652, 326) → (652, 290) sobre S2; (1246, 380) →
  (1282, 380) à direita de C2; (868, 1028) → (868, 1064) sob E4.
- **As 4 tampas do canal em cruz** (ficam o filme inteiro, inclusive no pôster). Topo: barra
  `terracota200` 2×0,75u com tampa carvão, em x 715–814 · y 299–326, com **▷▷ vazados**
  (Recebe → Conecta, a única seta do filme). Esquerda: quadrado `terracota200` 1u em
  x 274–310 · y 632–668. Direita: quadrado `mostarda` 1u em x 1264–1300 · y 632–668.
  Baixo: barra `terracota200` 2×0,5u com tampa `terracota`, em x 724–814 · y 902–920, presa
  à borda de E4.
- **Abas presas aos blocos** (entram e saem com eles): aba `salvia` com tampa `salvia800`
  (0,75×3u) na borda direita de C2, em x 1246–1273 · y 452–560; barra `terracota200` 5×0,75u
  com tampa `terracota` sob E1, em x 1093–1300 · y 1028–1055; hachura "código de barras"
  0,75×2,5u na borda esquerda de S1, em x 247–274 · y 434–524. Total: 7 barras e 3 pontos.
- **Figurantes** (H 13). Na linha de chão x 1066–1336 · y 1188: o **gerente** (camisa
  `salvia800`, tablet com mini gráfico de barras) em x 1150 e um **cliente** (camisa
  `terracota`, calça `salvia200`) em x 1222, os dois olhando a grade. Na linha de chão
  x 320–436 · y 920, que prolonga o balcão do caixa: uma **cliente esperando para pagar**
  (camiseta `salvia`, celular na mão) em x ≈ 395.
- **Zonas calmas conferidas.** Marca (x 0–420, y 0–250), pausar (x 1280–1440, y 0–250) e
  texto (x 0–800, y 980–1440) ficam só com papel. Os pontos mais próximos são o ponto (652, 290),
  40 px abaixo da zona da marca, e o pé da cliente do caixa (y 920), 60 px acima da zona do
  texto. Tudo o que conta a história está na faixa sempre visível (x 190–1310, y 290–1200).

## Mapa de tempo

| Quadro | Tempo (`ss:qq`) | f | Duração | Ação principal |
|---|---|---|---|---|
| Q01 | 00:00 → 00:21 | 0–21 | 0,70 s | pôster parado |
| Q02 | 00:21 → 01:06 | 21–36 | 0,50 s | o anel respira; 4 nós e trilhos |
| Q03 | 01:06 → 02:18 | 36–78 | 1,40 s | **a marca puxa a grade**: os Ls viajam e deixam ladrilhos |
| Q04 | 02:18 → 03:06 | 78–96 | 0,60 s | **a grade vira janelas**: as linhas internas somem |
| Q05 | 03:06 → 04:12 | 96–132 | 1,20 s | o anel vira rosca; as cenas entram |
| Q06 | 04:12 → 05:06 | 132–156 | 0,80 s | conectores, abas e gente; montado |
| Q07 | 05:06 → 06:17 | 156–197 | 1,37 s | pedido: **CHEGA** (Salão) |
| Q08 | 06:17 → 07:28 | 197–238 | 1,37 s | pedido: **COZINHA** |
| Q09 | 07:28 → 09:09 | 238–279 | 1,37 s | pedido: **PRONTO** (passe) |
| Q10 | 09:09 → 10:20 | 279–320 | 1,37 s | pedido: **ENTREGUE** |
| Q11 | 10:20 → 12:00 | 320–360 | 1,33 s | pedido: **PAGO** |
| Q12 | 12:00 → 12:24 | 360–384 | 0,80 s | **mesmo ritmo**: a ficha volta ao centro e a grade respira junta |
| Q13 | 12:24 → 13:24 | 384–414 | 1,00 s | rebobinar: rosca vira anel, cenas afundam, janelas viram ladrilhos |
| Q14 | 13:24 → 16:00 | 414–480 | 2,20 s | **a grade se enrola de volta na marca**; repouso ≡ Q01 |

Arco: montagem 4,5 s · pedido 6,8 s · desmontagem 3,1 s · repouso total na emenda 1,57 s
(f454 → f480 ≡ f0 → f21).

## Quadros

### Q01 · Pôster — 00:00 → 00:21 · f0–21 · 0,70 s

**Composição.** Papel `#fbf9f5`. A marca em (760, 650), escala 8 (272 px, paths exatos de
`BrandMark.tsx`, cantos TL/BR a 1 e TR/BL a .72), o ponto r 44 e o anel r 92 com traço 12 a
25 %. Em volta, só as **4 tampas do canal em cruz**, paradas, a 260–520 px do centro: uma cruz
calma e assimétrica que promete a grade sem mostrá-la. Nada nas zonas calmas.
**Entra / sai.** Nada. Este quadro é o pôster do modo leve do Mac e é idêntico a f454–479.
**Transição.** Corte seco para a respiração do Q02 (as duas pontas são repouso, então não há
salto de velocidade).

### Q02 · Trilhos — 00:21 → 01:06 · f21–36 · 0,50 s

**Composição.** A mesma, mais 4 nós vazados nos futuros cantos de dente: (598, 488),
(922, 488), (922, 812) e (598, 812).
**Entra / sai.**
- O anel respira 1 → 1,04 → 1 (`mover`, 0,5 s; pico em f28).
- Os nós surgem no sentido horário: TL f22, TR f24, BR f26, BL f28 (`ponto`, 0,18 s, overshoot 4 %).
- De cada nó, um trilho fino (conector 40 %) se desenha até o anel, 2 quadros depois do nó
  (`desenhar`, 0,3 s): TL f24–33, TR f26–35, BR f28–37, BL f30–39. Os trilhos passam por trás
  dos Ls (o canto arredondado do L chega a r ≈ 172), então só aparecem uns 55 px de cada um:
  dicas de para onde os cantos vão.
**Transição.** Os trilhos terminam enquanto os Ls já começam a andar.

### Q03 · A marca puxa a grade — 01:06 → 02:18 · f36–78 · 1,40 s

**Composição.** O momento-espetáculo. Cada L sai da marca em linha reta até o canto externo do
seu bloco, passando por cima do nó. Atrás dele, a grade de ladrilhos de 54 px vai se
assentando em onda, do nó para fora. O ponto e o anel fino ficam sozinhos no centro, com os 4
trilhos. Diagrama M2.
**Entra / sai.**
- **Os Ls viajam** (`mover`), com saída no sentido horário: Salão f36–57 (0,7 s, de (624, 514)
  até (274, 326)), Cozinha f41–62 (0,7 s), Entrega f46–70 (0,8 s, o caminho mais longo), Caixa
  f51–66 (0,5 s).
- **Morfose L → colchete.** Nos primeiros 40 % da viagem o L fica intacto: ainda é pedaço da
  logo. Do meio para o fim (`entrar`), o braço afina de 64 para 9 px, o comprimento vai de
  104/96 para 72 px e o raio de 48 para 18. Chega como o colchete do canto-memória. A opacidade
  (1 ou .72) não muda.
- **Ladrilhos.** Cada ladrilho só nasce depois que o L passou por cima dele (pela projeção na
  direção da viagem; nenhum aparece à frente do L). Cresce de 0 a 1 a partir do canto voltado
  para o nó, como dobradiça nos dois eixos, com o horizontal 2 quadros antes do vertical
  (`entrar`, 0,3 s). Já nasce com a cor de fundo da janela a que vai pertencer, e a moldura é
  a de janela (carvão 55 %, 1,75 px). O último ladrilho de cada bloco pousa até 3 quadros
  depois do seu L. O último de todos, na Entrega, pousa em f73.
- **f73–78: as 4 grades completas ficam paradas por 0,17 s.** É a primeira vez que a logo
  aparece inteira em ladrilhos.
**Transição.** Sem pausa longa (para não parecer planilha), as linhas internas começam a sumir.

### Q04 · A grade vira janelas — 02:18 → 03:06 · f78–96 · 0,60 s

**Composição.** Os 138 ladrilhos viram 12 janelas e cada bloco vira mosaico. Entre janelas fica
uma borda só, sem vão, como na referência. Diagrama M3, ainda sem conteúdo.
**Entra / sai.**
- Cada linha interna a uma janela (entre dois ladrilhos da mesma janela) se apaga do meio para
  as pontas (`desenhar` invertido, 8 quadros). A onda sai do nó para fora, a 1 quadro por
  módulo. Começa no Salão em f78, na Cozinha em f80, na Entrega em f82 e no Caixa em f84, e
  termina por volta de f94.
- O canto externo de cada bloco ganha o raio de 18 px por baixo do colchete (f86–94).
**Transição.** Janelas vazias e coloridas por 2 quadros. Logo depois o anel começa a engordar.

### Q05 · O anel vira rosca; as cenas entram — 03:06 → 04:12 · f96–132 · 1,20 s

**Composição.** Ação principal no centro, cascata secundária nas janelas.
**Entra / sai.**
- **Rosca (principal).** De f96 a f108 o traço engorda de 12 para 46 px (r 78–124, `mover`) e
  a opacidade sobe para 1. Os 5 segmentos se separam (vãos de 4°), ganham contorno carvão e a
  cor apagada, um por um no sentido horário: chega f98, cozinha f100, pronto f103, entregue
  f105, pago f108 (`entrar`, 0,35 s; defasagem 0,08 s). Nascem girados −24° e pousam em 0° em
  f120 (`mover`, 0,8 s). O ponto r 44 não se mexe. A rosca cobre a parte interna dos trilhos,
  que viram os raios.
- **Cenas (secundária)**, bloco a bloco no sentido horário: Salão f100–118, Cozinha f104–122,
  Entrega f108–128, Caixa f112–130. Em cada janela, o chão sobe da borda de baixo (0,3 s). Os
  objetos sobem mascarados pelo chão (0,4 s, defasagem 0,08 s), as pessoas deslizam 18 px a
  partir da borda mais próxima (0,4 s), a luminária e a coifa descem da borda de cima, e os
  quarteirões do mapa entram em cascata de ladrilhos. **O conteúdo da porta entra por último
  em cada bloco**, para o olho terminar perto da rosca.
- Começam os 2 micro-laços fixos: vapor em C2 e rua e rodas em E4.
**Transição.** Rosca pousada, cenas no lugar. Faltam as ligações.

### Q06 · Conectores, abas e gente — 04:12 → 05:06 · f132–156 · 0,80 s

**Composição.** Chega ao quadro montado (diagrama M3, segmentos apagados e sem ficha).
**Entra / sai.**
- Os nós vazados da borda da rosca surgem: −135° f132, −45° f134, 45° f136, 135° f138, e o
  nó leste (884, 650) em f136 (`ponto`).
- O conector do "pronto" se desenha da rosca até a base de C3 (f134–147, `desenhar` 0,45 s).
  O nó `marfim` da quebra surge em f141.
- As 3 pontas livres se desenham para fora das janelas (f136–145, f139–148, f142–151; 0,3 s),
  e o ponto `mostarda` surge quando a linha chega.
- As abas crescem pelo eixo longo, a partir da borda onde ficam presas (`entrar`, 0,35 s): a
  hachura de S1 em f134–145, a aba de C2 em f137–148 e a barra sob E1 em f140–151.
- As linhas de chão dos figurantes se desenham (f138–151). Os figurantes deslizam 18 px
  (`entrar`, 0,4 s): a cliente do caixa vem da esquerda (f140–152), o gerente (f142–154) e o
  cliente (f145–156) vêm da direita.
**Transição.** Em f156 o quadro montado está completo: a logo gigante feita de janelas. O
pedido começa sem pausa.

### Q07 · Pedido: CHEGA — 05:06 → 06:17 · f156–197 · 1,37 s

**Composição.** Montado. A ação acontece no Salão e no raio de −135°. Micro-laço da estação: a
luminária de S1 balança ±2° (um período de 1,37 s).
**Entra / sai.**
- f156–165: em S1, o cliente sentado ergue a mão (`entrar`, 0,3 s).
- f160–168: em S3, um cartão `terracota500` desce para dentro da tela do tablet (`entrar`, 0,25 s).
- f162–167: em S2, o ponto de status de uma mesa acende `terracota500` (`ponto`).
- f168–173: o cartão se descola e vira a **ficha** (retângulo 36×24 → círculo r 11, 0,15 s).
  Sai pelo canto de S3 até o nó (598, 488).
- f173–183: a ficha desce pelo raio até o raio médio, em −135° (`mover`, 0,33 s).
- f183–194: o segmento **chega** acende a partir do ponto de toque, para os dois lados, de
  `terracota100` para `terracota` (`desenhar`, 0,35 s). Esta é a regra dos 5 passos: *a ficha
  toca, o segmento acende dali para as pontas*.
- f188–197: o cliente baixa a mão.
**Transição.** A ficha já está saindo pelo anel no sentido horário.

### Q08 · Pedido: COZINHA — 06:17 → 07:28 · f197–238 · 1,37 s

**Entra / sai.**
- f194–207: a ficha anda pelo anel de −135° a −45° (`mover`, 0,43 s; passa por cima do vão).
- f207–217: sobe pelo raio de −45° até o nó (922, 488) e some sob a borda de baixo de C1, que
  cobre a ficha.
- f214–223: no KDS (C1), um cartão `terracota500` sobe para a vaga da 1ª coluna, mascarado pela
  tela (`entrar`, 0,3 s).
- f217–228: o segmento **cozinha** acende a partir de −45°, de `mostarda100` para `mostarda`.
- f220–238: em C3, o ponteiro do timer dá uma volta (`linear`, 0,6 s). Em C2, o cozinheiro
  ergue a frigideira 6 px e volta (0,4 s), a chama alterna 2 formas a cada 4 quadros e o vapor
  engrossa. Micro-laços ativos: fogão (vapor e chama), ponteiro e rua de E4. São 3, o máximo.
**Transição.** O timer termina e o passe vai tocar.

### Q09 · Pedido: PRONTO — 07:28 → 09:09 · f238–279 · 1,37 s

**Entra / sai.**
- f238–247: o cartão do KDS ganha um check `salvia800` (`ponto`) e sai por cima da tela (0,3 s).
- f243–258: **C3 rola como cubo chapado** (`girar`, 0,5 s). A face do timer achata para baixo
  e a do sino entra por cima, as duas chapadas e sem luz.
- f256–262: o sino toca: 3 tracinhos carvão surgem em volta (`ponto`) e o botão desce 3 px.
- f258–271: a ficha sai pela base de C3 em (976, 596), desce até a quebra (976, 650), dobra
  para oeste e entra na rosca em 0° (`mover`, 0,43 s; 169 px, curva fechada na quebra).
- f269–279: o segmento **pronto** acende a partir de 0°, de `terracota200` para `terracota500`.
- f270–279 (secundária): em E5, as listras da etiqueta se imprimem uma a uma (0,3 s). A
  Entrega já sabe que o pedido vem.
**Transição.** A ficha segue pelo anel para 45°.

### Q10 · Pedido: ENTREGUE — 09:09 → 10:20 · f279–320 · 1,37 s

**Entra / sai.**
- f277–287: a ficha anda pelo anel de 0° a 45° (0,33 s).
- f287–297: desce pelo raio de 45° até o nó (922, 812) e entra em E2 pela borda esquerda.
- f293–301: no celular (E2), a notificação desce na tela: um cartão branco com ponto
  `terracota500` e 2 barras (`entrar`, 0,25 s).
- f295–310: no mapa (E1), a rota em cápsulas `terracota500` se desenha da borda esquerda até a
  casa (`desenhar`, 0,5 s). Em f308–314 o pino cai na casa (`ponto`, overshoot 4 %).
- f299–310: o segmento **entregue** acende a partir de 45°, de `salvia100` para `salvia`.
- f301–313 (secundária, pequena): em S1, o garçom pousa a bandeja na mesa. É o mesmo evento
  no outro canal ("entregue" vale para a mesa e para a casa).
**Transição.** A ficha volta para o anel.

### Q11 · Pedido: PAGO — 10:20 → 12:00 · f320–360 · 1,33 s

**Entra / sai.**
- f317–325: a ficha sai de E2 e volta ao anel em 45° (0,27 s).
- f325–338: anda pelo anel de 45° a 135° (0,43 s), por cima do "entregue" já aceso.
- f333–343: em K1, a mão encosta o cartão na maquininha (18 px, 0,3 s) e os 3 arcos de
  aproximação pulsam (`ponto`, defasagem 2 quadros).
- f338–346: a ficha desce pelo raio de 135° até o nó (598, 812) e some no canto de K2.
- f344–359: **K2 rola como cubo**: o QR do Pix vira o comprovante (`girar`, 0,5 s). O Pix é o
  estado de espera ("aceita Pix também"); o pagamento que se vê é o do cartão.
- f344–355: o segmento **pago** acende a partir de 135°, de `pedra` para `salvia800`.
- f355–360: o check `salvia800` surge no comprovante (`ponto`).
**Transição.** Os 5 segmentos estão acesos.

### Q12 · Mesmo ritmo — 12:00 → 12:24 · f360–384 · 0,80 s

**Composição.** O quadro do dinheiro: rosca toda acesa, 4 portas no estado final. "Pessoas no
centro. Operação no mesmo ritmo."
**Entra / sai.**
- f360–374: a ficha sai do nó (598, 812) e vai em linha reta pela diagonal até o centro,
  passando por cima da rosca (`mover`, 0,45 s). Nos últimos 3 quadros encolhe para dentro do
  ponto.
- f372–384: o ponto pulsa 1 → 1,04 → 1 (0,4 s).
- f372–384: **os 4 blocos respiram juntos**: andam 9 px pela própria diagonal em direção ao
  centro e voltam (`mover`, 0,2 s + 0,2 s), levando colchetes, abas e nós de canto. Os raios
  encurtam e voltam. A rosca e os figurantes ficam parados. É a única reorganização da grade
  inteira de uma vez: todas as estações no mesmo compasso.
- f374–384: o gerente ergue o tablet na direção do centro (0,35 s) e mantém.
**Transição.** O ritmo fechou. Começa a rebobinar.

### Q13 · Rebobinar — 12:24 → 13:24 · f384–414 · 1,00 s

**Composição.** O olho vai da periferia ao centro e de volta. Todas as saídas usam `sair`
(curtas, aceleradas).
**Entra / sai.**
- f384–393: os pontos `mostarda` encolhem (`ponto` invertido) e as pontas livres se apagam de
  volta para dentro das janelas. O conector do "pronto" se apaga da rosca para C3. Os nós da
  borda somem. As abas encolhem para dentro das bordas. Os figurantes afundam atrás das linhas
  de chão (defasagem 2 quadros), e as linhas de chão se apagam (f390–399).
- f388–402: **a rosca rebobina**. Os segmentos apagam no sentido anti-horário: pago f388,
  entregue f390, pronto f392, cozinha f394, chega f396 (0,2 s cada).
- f400–414: **a rosca emagrece até o anel** (`mover`, 0,47 s): espessura 46 → 12, cor →
  terracota a 25 %, os vãos fecham e o contorno some. Gira de 0° a +24°, o que não se vê no
  fim porque o anel é uniforme.
- f390–404 (secundária): as cenas afundam no chão, bloco a bloco no anti-horário: Caixa f390,
  Entrega f392, Cozinha f394, Salão f396 (0,27 s cada). No fim, as faixas de chão descem.
- f404–412: as linhas internas voltam a se desenhar e as janelas viram ladrilhos de novo
  (0,27 s, todos os blocos juntos). Os cantos arredondados voltam a ser retos (f406–412).
**Transição.** Ficam 4 grades de ladrilhos, os colchetes, os trilhos e o anel fino. A rosca
já virou anel antes de qualquer L voltar, para nenhum L passar por cima dela.

### Q14 · A grade se enrola de volta na marca — 13:24 → 16:00 · f414–480 · 2,20 s

**Composição.** O inverso do Q03 (diagrama M4), terminando idêntico ao Q01.
**Entra / sai.**
- **Cada colchete engorda e volta a ser L, viajando até seu lugar na marca** (`mover`). A
  ordem é a inversa da montagem: Caixa f414–429 (0,5 s), Entrega f418–442 (0,8 s), Cozinha
  f422–443 (0,7 s), Salão f426–447 (0,7 s). Nos primeiros 60 % da volta o braço engrossa de 9
  para 64 px. Nos 40 % finais é o L intacto, que pousa macio na posição exata, com a opacidade
  certa. Por onde o L passa, os ladrilhos somem por baixo dele, encolhendo para o canto do nó
  (`sair`, 0,2 s): o L enrola a grade como um tapete, do canto externo para o nó e depois para
  a marca.
- f446–454: os trilhos se apagam dos nós para o anel (0,27 s) e os 4 nós somem (`ponto`
  invertido), no anti-horário: BL, BR, TR, TL, com 1 quadro de defasagem.
- **f454–479: imobilidade total, quadro a quadro igual a f0.**
**Transição.** f480 = f0 do próximo ciclo.

## O caminho do pedido (resumo)

| Passo | Por onde a ficha anda | Segmento | A estação responde |
|---|---|---|---|
| CHEGA | tablet S3 → nó (598, 488) → raio −135° | chega (−170°…−100°) | mesa acende em S2, cliente ergue a mão |
| COZINHA | anel −135° → −45° → raio → nó (922, 488) → C1 | cozinha (−96°…−16°) | cartão no KDS, timer gira, frigideira |
| PRONTO | C3 → (976, 650) → rosca em 0° | pronto (−12°…28°) | C3 rola para o sino, etiqueta imprime |
| ENTREGUE | anel 0° → 45° → raio → nó (922, 812) → E2 | entregue (32°…112°) | notificação, rota, pino, bandeja na mesa |
| PAGO | E2 → anel 45° → 135° → raio → nó (598, 812) | pago (116°…186°) | cartão na maquininha, K2 vira comprovante |
| (centro) | nó (598, 812) → diagonal → ponto central | todos acesos | ponto pulsa, a grade respira |

Recebe (chega, cozinha) → Conecta (pronto, entregue) → Cuida (pago e a volta ao centro).

## A emenda do loop

- **f454–479 é idêntico a f0 pixel a pixel:** marca nos paths exatos, cantos a 1/.72, ponto
  r 44, anel r 92 com traço 12 a 25 % e as 4 tampas. As tampas nunca se movem.
- Tudo o que não está no pôster some até f454: nós, trilhos, colchetes, ladrilhos, abas,
  pontos, figurantes, ficha.
- As únicas escalas que mexem em elementos do pôster são a respiração do anel (Q02) e o pulso
  do ponto (Q12). As duas terminam exatamente em 1,0.
- Os 2 micro-laços contínuos (vapor e rua) vivem dentro de janelas que afundam no Q13 e
  renascem do zero no Q05. Não há fase para casar.
- Os dois lados da emenda são repouso (26 + 21 quadros), então não há salto de velocidade.
- Guarda sugerida para o render: a diferença entre f479 e f0 tem de dar 0. Os estados iniciais
  das portas (timer, QR, tela vazia, rota vazia) estão de volta em f156 do ciclo seguinte.

## Mobile (≤ 820 px)

**No recorte 720×480 central pedido** (x 360–1080, y 480–960, sem escala) cabem a rosca
inteira, o ponto, os 4 raios e nós, o conector do "pronto", as **4 portas inteiras** (S3, C3,
E2, K2), o bloco do Caixa inteiro, E5, a metade de cima de E4, o chão de S1 e de C2, uma tira
de E1 e a cliente do caixa (na borda esquerda). Visto inteiro, o recorte conta a história toda:
centro, quatro portas e a ficha dando a volta.

**O que o CSS deixa ver de fato.** A faixa do login usa `object-fit: cover` com
`object-position: center 58%`. Em quase todo aparelho a faixa é mais larga que 3:2, então as
720 colunas aparecem, mas a altura é cortada:

| Faixa | y visível no master |
|---|---|
| 360×240 | 480–960 (inteiro) |
| 390×240 | 501–944 |
| 390×200 | 544–913 |
| 640×200 | 628–853 |
| 820×240 | 636–847 |
| 390×140 (tela baixa) | 609–867 |

A **faixa que sobrevive em todos** é y ≈ 636–847. Nela aparecem a metade de baixo da rosca
(pronto, entregue e pago), o ponto, o conector do "pronto", os 2 raios de baixo, a tela da
maquininha, o celular E2 e o topo da etiqueta. Somem as portas de cima (S3, C3) e a metade
CHEGA/COZINHA da viagem. Ainda é bonito, mas conta metade.

**Recomendação (decisão do dono, fora desta pasta).** Centralizar o recorte na rosca:
**720×480 em x 400–1120, y 390–870** (`crop=720:480:400:390`). Com o mesmo CSS de 58 %, a faixa
visível fica: 820×240 → y 546–757 (rosca quase inteira, ponto inteiro, metade de baixo de S3 e
C3); 390×240 → y 411–854 (tudo); 390×140 → y 518–777 (rosca inteira). O pôster do mobile
também mostra a marca inteira (y 514–786) no celular comum. A cliente do caixa fica fora; é só
figurante.

**Atenção:** o `scripts/design/encode-login-motion.mjs` de hoje não faz recorte 1:1. Ele pega
a largura inteira × 2/3 da altura e reduz para 720×480. No master de 1440 isso é a faixa
y 240–1200 a 50 %, e no celular a grade inteira caberia em 390 px (porta de 29 px, ficha de
6 px de diâmetro). A grade-logo se lê como silhueta, mas os detalhes somem. Para o mobile contar o pedido,
o encoder precisa do recorte 1:1 acima.

## Diagramas ASCII (1 coluna = 20 px, 1 linha = 40 px)

Legenda: `#` marca, L ou colchete terracota · `@` ponto central · `o` anel, nó ou trilho ·
`\ /` raios · `░` ladrilhos de 54 px já pousados · `<>` ladrilho-porta · segmentos `T` chega,
`M` cozinha, `V` pronto, `S` entregue, `P` pago · `=>>` tampa com ▷▷ · `[]` e `===` tampas ·
`*` ponto mostarda · `i` figurante · `:` e `.` limites das zonas calmas.

**M1 · Pôster (f0 = f454–480)**

```text
        0         200       400       600       800       1000      1200      1400
     0                       :                                          :
    40    marca + nome       :                                          : pausar
    80                       :                                          :
   120                       :                                          :
   160                       :                                          :
   200                       :                                          :
   240  .....................:                                          :.......
   280
   320                                      =>>
   360
   400
   440
   480
   520                                 #####    #####
   560                                 ###        ###
   600
   640                []                    @@@@                       []
   680                                 ###        ###
   720                                 #####    #####
   760                                 #####    #####
   800
   840
   880
   920                                      ===
   960
  1000  ........................................:
  1040    titulo + texto                        :
  1080                                          :
```

**M2 · A marca puxa a grade (≈ f62)**: Salão completo, Cozinha quase, Entrega no meio, Caixa
começando. Os Ls (`##`) viajam na frente da onda.

```text
        0         200       400       600       800       1000      1200      1400
   280
   320                ####░░░░░░░░░░░░░░░░░ =>>  ░░░░░░░░░░░░░░░░  ####
   360                #░░░░░░░░░░░░░░░░░░░░      ░░░░░░░░░░░░░░░░     #
   400                #░░░░░░░░░░░░░░░░░░░░      ░░░░░░░░░░░░░░░░░░░  #
   440                ░░░░░░░░░░░░░░░░░░░░░      ░░░░░░░░░░░░░░░░░░░░░
   480                ░░░░░░░░░░░░░░░░o               o░░░░░░░░░░░░░░░
   520                ░░░░░░░░░░░░░░░░ \\           //░░░░░░░░░░░░░░░░
   560                ░░░░░░░░░░░░░░░░   \\ooooooo//  ░░░░░░░░░░░░░░
   600                                    oo     oo
   640                []                 oo @@@@  oo                   []
   680                                   oo       oo
   720                                    oooo oooo   ░░░░░░░░░░░
   760                             ░░░  //   ooo   \\ ░░░░░░░░░░░░░░
   800                             ░░░o░░        ░░░░░o░░░░░░░░░░░░░
   840                             ░░░░░░        ░░░░░░░░░░░░░░░░░░░
   880                              ##           ░░░░░░░░░░░░#░░░
   920                                      ===  ░░░░░░░░░░##░
   960                                           ░░░░░░░░░░░
  1000  ........................................:░░░░░░░░░░░
  1040    titulo + texto                        :
```

**M3 · Montado (f156–f384; aqui com os 5 segmentos marcados)**

```text
        0         200       400       600       800       1000      1200      1400
     0                       :                                          :
    40    marca + nome       :                                          : pausar
    80                       :                                          :
   120                       :                                          :
   160                       :                                          :
   200                       :                                          :
   240  .....................:                                          :.......
   280                                   *
   320                ####-------+---------+=>>  +----------+------####
   360                #S1        |S2       |     |C1        |C2       #
   400                #garcom    |mesa     |     |KDS       |cozinheir# *
   440                |          |         |     |          |         |
   480                |          +----+----+     +----+-----+         |
   520                |          |S3  |\\  TTMMMMM  //|C3   |         |
   560                |          |<>  |  TTTTMMMMMMM  |<>   |         |
   600                +----------+----+ TTTTT   MMMMM +-----+---------+
   640                []                PPP @@@@  VVV----o             []
   680                                  PPPP     SSVV
   720                        +-------+ PPPPPSSSSSSSV +-----+------------+
   760                        |K1     | //PPPSSSSSS\\ |E2   |E1          |
   800                        |maquin.+----+     +----+<>   |mapa        |
   840                        #       |K2  |     |E5  |     |            |
   880                      i #       |<>  |     +----------|            |
   920                  ----  ####----+----+===  |E4        |            |
   960                                           |motoboy   |            #
  1000  ........................................:|          |            #
  1040    titulo + texto                        :+----------+---------####
  1080                                          :  *
  1120                                          :               i  i
  1160                                          :
  1200                                          :            -------------
```

**Recorte mobile central (x 360–1080, y 480–960)**. `>` marca as linhas da faixa que o CSS de
58 % deixa ver em todos os aparelhos (y ≈ 636–847).

```text
        360               720               1080
   480         +----+----+     +----+-----+
   520         |S3  |\\  TTMMMMM  //|C3   |
   560         |<>  |  TTTTMMMMMMM  |<>   |
   600  -------+----+ TTTTT   MMMMM +-----+--
>  640                PPP @@@@  VVV----o
>  680                PPPP     SSVV
>  720      +-------+ PPPPPSSSSSSSV +-----+--
>  760      |K1     | //PPPSSSSSS\\ |E2   |E1
>  800      |maquin.+----+     +----+<>   |ma
>  840      #       |K2  |     |E5  |     |
   880    i #       |<>  |     +----------|
   920  --  ####----+----+===  |E4        |
   960                         |motoboy   |
```

**M4 · Recolher (≈ f425)**: a rosca já é anel, o Caixa já voltou para a marca, e os outros Ls
(`##`) enrolam a grade do canto externo para o nó.

```text
        0         200       400       600       800       1000      1200      1400
   280
   320                     ░░░░░░░░░░░░░░░░ =>>  ░░░░░░░░░░░
   360                     ░░░░░░░░░░░░░░░░      ░░░░░░░░░░░
   400                  ░##░░░░░░░░░░░░░░░░      ░░░░░░░░░░░░░
   440                ░░░░░░░░░░░░░░░░░░░░░      ░░░░░░░░░░░░░░░##
   480                ░░░░░░░░░░░░░░░░o               o░░░░░░░░░░
   520                ░░░░░░░░░░░░░░░░ \\           //░░░░░░░░░░░
   560                  ░░░░░░░░░░░░░░   \\ooooooo//  ░░░░░░░░
   600                                    oo     oo
   640                []                 oo @@@@  oo                   []
   680                                 ###o       oo
   720                                 #####oo oooo   ░░░░░░
   760                                 ##### ooo   \\ ░░░░░░░░
   800                                o/         ░░░░░o░░░░░░░
   840                                           ░░░░░░░░░░░░░
   880                                           ░░░░░░░░░░░##
   920                                      ===    ░░░░░░
   960
  1000  ........................................:
  1040    titulo + texto                        :
```

## Riscos

1. **Mobile.** Três coisas não batem entre si: o recorte pedido (720×480 central, 1:1), o
   encoder atual (largura inteira × 2/3 a 50 %) e o CSS (`center 58%`). Do jeito que está, as
   faixas largas mostram só y ≈ 636–847, metade da viagem. A cura é o recorte em x 400–1120,
   y 390–870. É uma linha no encoder, mas está fora desta pasta e depende de decisão.
2. **Peso de fundo.** A grade montada ocupa ~73 % da largura (x 247–1300), contra 55–65 % na
   referência. Atrás do título pode pesar. Mitigação: interiores só em tons 100/200, carvão
   ≤ 5 %, e julgar o quadro a ~950 px. Se pesar, a grade inteira escala por 0,89 em volta de
   (760, 650), sem refazer o desenho.
3. **Cara de planilha ou "esqueleto carregando"** no momento dos ladrilhos (Q03–Q04). Por isso
   o ladrilho nasce colorido pela janela, a onda sai em escada diagonal e a grade completa
   fica parada só 0,17 s. Se ainda parecer interface, os ladrilhos passam a ser de 2×2
   módulos (108 px) onde a janela permitir, com metade das linhas.
4. **Compressão.** 138 ladrilhos com linha fina dão ~1 s de alta frequência, risco de ruído
   em H.264 a 2 MB. Fazer um encode de teste cedo. Plano B: linha de ladrilho de 2 px a 45 %.
5. **A marca muda de forma** na morfose L → colchete. É o único lugar em que isso acontece. O
   L tem de sair e chegar exato (paths de `BrandMark.tsx`) e ficar intacto nos primeiros 40 %
   da viagem. Vale a revisão de quem cuida da marca.
6. **Legibilidade da ficha.** Ela entra e sai de 4 raios, faz um trecho ortogonal e percorre
   arcos, a ~1,37 s por passo (~380 px/s). Se o animatic mostrar vaivém, simplificar: a ficha
   só toca o nó, a estação reage e ela não mergulha na janela.
7. **Coerência do pedido.** O mesmo pedido é entregue pelo motoboy e pelo garçom (ENTREGUE em
   dois canais). É simbólico e cabe na leitura "Recebe → Conecta → Cuida". Se o dono
   estranhar, sai a bandeja do Q10.
8. **Promessa do produto.** O sistema não emite NFC-e, então K2 é um **comprovante** genérico,
   sem símbolo fiscal. Também não pode haver texto, número nem "R$" em lugar nenhum.
9. **Densidade no começo e no fim.** O Q05 (rosca + cenas) e o Q13 (rosca + cenas afundando +
   ladrilhos) concentram mais coisa. Conferir no animatic a regra de uma ação principal. Se
   embolar, separar as camadas com 0,3 s tirados do repouso final (1,57 s → 1,27 s).
10. **A respiração do Q12** pode parecer engasgo se não for perfeitamente sincronizada (9 px,
    os 4 blocos juntos, `mover`). Se ler como erro, cai para 6 px ou sai.
11. **Desktop estreito** (821–1100 px, `60% 55%`). Em 821×800 só aparece x ≈ 431–1152: S1 e E1
    cortam, mas rosca e portas ficam. É por isso que as portas estão nos cantos internos.
12. **Custo de desenho.** São 4 cenas grandes, 4 portas (duas com 2 faces), 2 janelas de
    apoio, mapa e 7 pessoas. Ladrilhos, fusão, rosca e ficha são procedurais e baratos; o custo
    está na ilustração. Desenhar primeiro as 4 portas, que carregam o pedido e o mobile.
13. **Não confundir com o roteiro-base.** Aqui as janelas nascem de ladrilhos, não de dobradiça
    a partir do colchete (§3.4). A janela continua só abrindo pela borda ou se compondo, nunca
    girando nem quicando. A diferença é proposital: é o que faz deste ângulo "grade modular".
