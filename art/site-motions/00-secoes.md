# As 4 seções do site que vão receber os filmes: medição (16/10/2026)

Dados de máquina: `secoes.json` (mesma pasta). Capturas: `render/secoes/<secao>-<W>x<H>.png` (a seção
inteira) e, na jornada no desktop, `render/secoes/jornada-<W>x<H>-palco.png` (a tela com o palco preso).

## Como medi

- **Site:** `C:\Users\Luiz\Documents\GitHub\siteMaWall`, servido por `node scripts/dev.mjs` com `PORT=4199`
  (CSS e JS montados das fontes na hora, em memória). Nada gravado no site: o `git status` do site ficou igual
  antes e depois (só o `?? .claude/` que já estava lá).
- **Navegador:** Chrome 155.0.8059.80, `--headless=new`, controlado por CDP com Node 24.16.0 (WebSocket nativo).
  Um navegador por vez, perfil temporário no scratchpad (apagado no fim). O lançador foi copiado de
  `art/login-motion-flat/capture.mjs` e o achador do executável vem de `restaurant-os/scripts/lib/headless-browser.mjs`.
- **Viewports:** 1440×900, 1920×1080 e 1366×768 (desktop, deviceScaleFactor 1); 834×1194 (tablet) e 390×844
  (celular), os dois com `mobile: true`, toque emulado e deviceScaleFactor 2 (as capturas deles saem em 2x;
  os retângulos estão sempre em px CSS). `prefers-reduced-motion: no-preference`.
- **Boot:** `sessionStorage['mw:boot'] = '1'` antes de a página carregar, para o site pular a cortina como numa
  visita repetida na sessão.
- **Passos:** carregar a página, esperar as fontes e mais 2,5 s; rolar a página inteira em passos de meia tela,
  para o navegador calcular as seções `content-visibility: auto` e disparar as entradas por rolagem; em cada
  seção, atravessar de novo, parar com o topo da seção no topo da janela e esperar 1,8 s; medir com
  `getBoundingClientRect()` + `scrollY`. Na jornada, antes de voltar ao topo, a etapa 01 é ativada para o palco
  mostrar o Salão.
- **Cores:** `getComputedStyle`, subindo pelos pais até achar um fundo opaco, com a cor translúcida composta
  sobre ele. As cores foram conferidas pelos pixels das capturas: histograma do respiro de baixo de cada seção e
  do retângulo da marca fantasma.
- **Capturas:** `Page.captureScreenshot` com `captureBeyondViewport` e recorte pelo retângulo da seção,
  arredondado para pixel inteiro (a captura começa no máximo 0,9 px abaixo do topo exato; o valor de cada uma está em `capturaComecaEmY` no JSON). O cabeçalho fixo
  (`.hdr`) e o botão do WhatsApp (`.wa`) ficam com `display: none` só durante a captura. A seção e o espaço foram
  medidos de novo depois de cada captura e deram os mesmos números, ou seja, a captura não mexeu no layout.
- **Variação do conteúdo vivo:** o `.ia` da Sinapse foi medido nas 3 abas (cenários) e o `.funnel` dos canais foi
  medido 20 vezes ao longo de 20 s, em 1440×900, 1366×768, 834×1194 e 390×844.
- Os scripts ficaram no scratchpad, fora do repositório: `measure.mjs`, `page.js`, `variance.mjs`, `build.mjs` e
  `png.mjs`.

## A régua: como o herói enquadra o filme do login

O herói não usa `object-fit`. Ele usa uma **janela fixa** recortada do master quadrado:

- `.hero__stage { aspect-ratio: 1150 / 810 }` (1,42) vale em todos os viewports.
- `.board` tem borda de 1 px, `overflow: hidden` e `contain: strict`. O fundo é `--paper-2` #fbf9f5 e o raio é
  34 px (24 px no celular), números lidos no CSS.
- Dentro dele, `.board__art` é um quadrado com `left: -20%; top: -33.333%; width: 125.217%; aspect-ratio: 1`.
- Cada camada do filme é um `<svg viewBox="0 0 1440 1440">` com `position: absolute; inset: 0; width: 100%;
  height: 100%` (`parts/10-film.js`, constante `VIEWBOX`).
- O resultado é sempre a mesma janela do master: x 230–1380, y 270–1080 (1150×810). Dá o mesmo efeito de um
  *cover* com foco fixo, e o filme só escala pela largura.

| Viewport | Palco do herói (px CSS) | Proporção | Escala (px CSS por px do master) |
|---|---|---|---|
| 1440×900 | 614,1 × 432,5 | 1,42 | 0,532 |
| 1920×1080 | 610,0 × 429,6 | 1,42 | 0,529 |
| 1366×768 | 595,6 × 419,5 | 1,42 | 0,516 |
| 834×1194 | 757,3 × 533,4 | 1,42 | 0,657 |
| 390×844 | 362,0 × 255,0 | 1,42 | 0,313 |

**Para os filmes novos, "o mesmo jeito" quer dizer:**

- uma caixa com `aspect-ratio` fixo e uma `<svg>` por camada com o viewBox do master, dimensionada pela largura;
- quando a caixa não tem a proporção do master, aparece uma janela centrada dele (`preserveAspectRatio="xMidYMid
  slice"`, o mesmo que `object-fit: cover`);
- no celular, a escala do herói (0,313) é a referência aprovada de legibilidade.

O player do site tem `VIEWBOX = "0 0 1440 1440"` fixo. Um master que não seja quadrado precisa que o viewBox
venha do filme.

## Fundos e textos, em resumo

| Seção | Fundo real | Origem | Título | Parágrafo (lead) | Kicker |
|---|---|---|---|---|---|
| #jornada | **#f3efe7** | `body` (`--paper`); a seção é transparente, sem pseudo-elemento nem textura | #201c18 | #4c4142 | #6f6566 |
| #visao | **#f3efe7** | `body`; idem | #201c18 | #4c4142 | #6f6566 |
| #sinapse | **#171719** | a própria seção (`--night`), com grade e marca fantasma por cima | **#f5f1eb** | rgba(245,241,235,.66), que dá #aaa7a4 sobre o fundo | rgba(245,241,235,.66), que dá #aaa7a4 |
| #canais | **#f3efe7** | `body`; idem | #201c18 | #4c4142 | #6f6566 |

Nos pixels das capturas, o respiro de baixo das seções claras é 100% #f3efe7 nos 5 viewports.

---

## 1. #jornada: "A jornada do #128"

**Visual atual:** `.jornada__stage`, o palco preso. Ele só existe com JS e largura ≥ 1024 px (`.jornada.is-pin`)
e junta duas peças:

- `.jr-app`: a janela do sistema, com a barra lateral de ícones e as 5 telas que trocam no "cubo" (Salão,
  Cozinha, Passe, Caixa, Delivery);
- `.jornada__rail`: o trilho com as 5 paradas e o tíquete "#128" que viaja entre elas.

À esquerda ficam os textos das 5 etapas (`.jornada__steps`), e cada etapa tem a altura do palco. Abaixo de
1024 px a seção vira `.is-cards`: o palco recebe `display: none` e cada etapa vira um cartão, com a própria tela
(`.jornada__step > .jr-scr`) em cima do texto.

**Espaço do filme:** no desktop, `.jornada__stage` inteiro (janela + trilho). No tablet e no celular não existe
um espaço único, então a tabela traz a tela do 1º cartão.

| Viewport | Modo | Seção (largura × altura; y na página) | Espaço (x, y na seção; largura × altura) | Proporção | Fração |
|---|---|---|---|---|---|
| 1440×900 | palco preso | 1440 × 3473,9; y 3476 | `.jornada__stage` 577,7, 458,6; **782,3 × 576,7** | 1,357 | 4:3 |
| 1920×1080 | palco preso | 1920 × 3511; y 4160 | 821,8, 496; **778,3 × 574,1** | 1,356 | 4:3 |
| 1366×768 | palco preso | 1366 × 3360,8; y 2974,4 | 544,3, 430,1; **758,8 × 561,6** | 1,351 | 4:3 |
| 834×1194 | cartões | 834 × 3629; y 4694,7 | tela do 1º cartão 39,4, 361,1; **755,3 × 411,5** | 1,835 | 16:9 |
| 390×844 | cartões | 390 × 3758,9; y 3012,6 | tela do 1º cartão 21, 347; **348 × 419,7** | 0,829 | 4:5 |

- **Peças do palco no desktop:** a janela `.jr-app` mede 782,3 × 500,7, 778,3 × 498,1 e 758,8 × 485,6. Nos 3
  desktops a proporção é 1,5625 (25:16). O trilho mede 76 px de altura.
- **Palco preso:** o `top` sticky vale 163,7 px em 1440×900, 255,0 px em 1920×1080 e 105,2 px em 1366×768. O
  palco fica preso por 2306,7, 2296,2 e 2246,6 px de rolagem, nessa ordem. Preso em 1440×900, ele ocupa na tela
  x 577,7–1360, y 163,6–740,3.
- **Coluna de texto:** tem 440,1 px de largura e fica a 57,6 px do palco (64 px em 1920 e 54,7 px em 1366).
- **Telas dos cartões:** no tablet, 755,3 de largura por 411,5 / 463,4 / 386,6 / 484,8 / 477,4 de altura
  (proporções 1,558–1,954). No celular, 348 por 419,7 / 336,3 / 423,9 / 492,9 / 566,3 (0,615–1,035). A altura
  depende do conteúdo e do estado da animação naquele instante.
- **Fórmula do CSS, não medida em outra altura de janela:** `--jr-app = min(100svh − hdr − 96 − 76,
  max(400px, 0,64·jr-w))`. Nos 3 desktops medidos vence o termo 0,64·jr-w, por isso a janela é sempre 25:16.
  Em janelas baixas (altura menor que cerca de 0,64·jr-w + 248, ou seja, perto de 749 px a 1440 de largura) a
  janela encolhe e o palco fica mais largo que 1,36.

**Fundo:** #f3efe7. Dentro do palco, a janela é #f3efe7 com barras #fbf9f5. **Texto:** título #201c18; título da
etapa #201c18 e texto da etapa #4c4142 (sobre #fbf9f5 nos cartões).

**Zonas calmas:**

- Nenhum texto de fora encosta (24 px ou menos) no palco: o cabeçalho da seção fica acima do corpo e a coluna de
  texto fica a 54,7–64 px.
- Dentro do palco, caso o trilho seja mantido, ele ocupa a faixa y 0,868–1,0 do espaço. As paradas com rótulo
  ocupam y 0,939–1,0 na largura toda. O tíquete #128 fica em x 0,042 com 0,116 de largura e y 0,875–0,924 na
  etapa 01; pelo CSS (`translateX(i·0,2·largura)`), ele anda até centrar em x ≈ 0,9 na etapa 05.
- Nos cartões, o texto da etapa fica colado embaixo da tela, no mesmo cartão (y = 1,0), não por cima dela.

**Celular e tablet:** o palco some e ficam 5 cartões empilhados na largura do `.wrap` (757,3 no tablet, 350 no
celular). Um filme só pede um bloco único: no topo dos cartões, ou no lugar da tela do 1º cartão.

**Master recomendado: 1440 × 1080 (4:3).**

| Onde | Caixa | Enquadramento | Janela do master que aparece | Escala |
|---|---|---|---|---|
| Desktop (palco inteiro) | o espaço medido (1,351–1,357) | cover | 1440 × 1061,5–1065,8 (corta no máximo 9,2 px em cima e embaixo) | 0,527–0,543, igual ao herói (0,516–0,532) |
| Desktop, variante "só a janela" (trilho mantido) | 25:16 | cover | 1440 × 921,6 (y 79,2–1000,8) | 0,527–0,543 |
| Tablet | 757,3 × 568 (4:3) | contain, o master inteiro | 1440 × 1080 | 0,526 |
| Celular | 350 × 350 (1:1) | cover | x 180–1260 (1080 × 1080) | 0,324, perto do herói no celular (0,313) |

**Faixa sempre visível:** x 180–1260, y 9,3–1070,8 (1080 × 1061,5). Na variante "só a janela", x 180–1260,
y 79,2–1000,8.

---

## 2. #visao: "O turno no mesmo pulso"

**Visual atual:** `.visao__grid`, o painel "Visão geral" numa grade de 12 colunas com 5 cartões:

- Receita do dia, com o gráfico da curva;
- Salão, com a grade de mesas;
- Pedidos, com as barras por hora;
- Cozinha, com as barras por praça;
- Sinapse · sugestão, em azul.

Acima fica a cabeça: kicker e título à esquerda; lead e os chips "Ao vivo · Salão · Produção · Caixa · Delivery"
(`.visao__live`) à direita.

**Espaço do filme:** `.visao__grid`.

| Viewport | Seção (largura × altura; y na página) | Espaço (x, y na seção; largura × altura) | Proporção | Fração |
|---|---|---|---|---|
| 1440×900 | 1440 × 1104,8; y 6949,9 | 80, 317; **1280 × 670,7** | 1,908 | 2:1 |
| 1920×1080 | 1920 × 1166,5; y 7671 | 320, 339,8; **1280 × 686,3** | 1,865 | 16:9 |
| 1366×768 | 1366 × 1056,1; y 6335,1 | 62,8, 299,4; **1240,3 × 656,9** | 1,888 | 2:1 |
| 834×1194 | 834 × 1416,3; y 8323,7 | 38,4, 348,8; **757,3 × 912,2** | 0,830 | 4:5 |
| 390×844 | 390 × 1694,5; y 6771,5 | 20, 402,3; **350 × 1199,5** | 0,292 | cerca de 1:3,4 |

- **Cartões em 1440×900:** receita 739,2 × 345,9; salão 522,8 × 345,9; pedidos 306,5 × 306,9; cozinha
  522,8 × 306,9; Sinapse 414,7 × 306,9.
- **Tablet:** a grade passa a ter 6 colunas. Receita, cozinha e Sinapse ocupam a largura toda; salão e pedidos
  ficam lado a lado.
- **Celular:** 1 coluna, com os 5 cartões empilhados (216–252 px cada).

**Fundo:** #f3efe7. Dentro do espaço, os cartões são #ffffff e o da Sinapse é #e3eefc. **Texto:** título
#201c18, lead #4c4142, chips #4c4142 sobre #fbf9f5, kicker #6f6566.

**Zonas calmas:** nada encosta. A cabeça termina 64 px acima da grade em 1440×900 (253,0 contra 317); no
celular, os chips terminam em 366,3 e a grade começa em 402,3 (36 px).

**Master recomendado: 1440 × 810 (16:9).**

| Onde | Caixa | Enquadramento | Janela do master | Escala |
|---|---|---|---|---|
| Desktop | o espaço medido (1,865–1,908) | cover | 1440 × 754,5 (1440), 772,1 (1920), 762,7 (1366): corta 19–27,8 px em cima e embaixo | 0,861–0,889 |
| Tablet | 757,3 × 426 (16:9) | contain, o master inteiro | 1440 × 810 | 0,526 |
| Celular | 350 × 262,5 (4:3) | cover | x 180–1260 (1080 × 810) | 0,324 |

No desktop o painel aparece maior que o filme do herói (escala 0,86–0,89 contra 0,52–0,53). Um traço de
2,5 px do master vira cerca de 2,2 px na tela. Isso vale para a espessura das linhas.

**Faixa sempre visível:** x 180–1260, y 27,8–782,3 (1080 × 754,5).

---

## 3. #sinapse: "A Sinapse liga os pontos" (fundo escuro, `data-dark`)

**Visual atual:** o painel `.ia`, a simulação, com três partes:

- `.ia__time`: "agora × +40 min", com as grades de carga e a agulha;
- `.ia__why`: causa provável e risco;
- `.ia__act`: "Sinapse propõe", com o botão **Comparar cenário** e a comparação.

Logo acima ficam as abas `.ia-bar` (Salão / Cozinha / Delivery e "Cenário de exemplo · sexta, 20:04"). Na cabeça,
o mascote `.sinapse__mascot` fica à direita do título. No fundo há duas decorações:

- `.sinapse__grid`: grade de 72 px com linhas rgba(245,241,235,.07), opacidade .66, recortada na diagonal com
  `polygon(0 0, 72% 0, 55% 100%, 0 100%)`;
- `.sinapse__ghost`: a marca MaWall "fantasma", rgba(245,241,235,.027), girada −4° no canto de cima à direita.
  Nos pixels ela sai #1d1d1e / #1b1b1d.

**Espaço do filme:** `.ia`.

| Viewport | Seção (largura × altura; y na página) | Espaço (x, y na seção; largura × altura) | Proporção | Fração |
|---|---|---|---|---|
| 1440×900 | 1440 × 1438,6; y 8054,7 | 80, 519,6; **1280 × 802** | 1,596 | 16:10 |
| 1920×1080 | 1920 × 1499,4; y 8837,5 | 320, 557; **1280 × 802** | 1,596 | 16:10 |
| 1366×768 | 1366 × 1382,4; y 7391,2 | 62,8, 491,2; **1240,3 × 791,4** | 1,567 | 16:10 |
| 834×1194 | 834 × 1570,3; y 9740 | 38,4, 495,7; **757,3 × 919,3** | 0,824 | 4:5 |
| 390×844 | 390 × 2293,7; y 8466 | 20, 587,2; **350 × 1613,7** | 0,217 | cerca de 1:4,6 |

- **Variação por cenário:** no desktop e no tablet o `.ia` mede o mesmo nas 3 abas (802 / 791,4 / 919,3). No
  celular a altura vai de 1554,9 a 1613,7.
- **Tablet e celular:** as três partes ficam empilhadas. No tablet: tempo 437,7, causa 182,6, ação 267.

**Fundo: #171719** (`--night`). O valor sai do cálculo na própria seção e confere com os pixels: é o tom dominante
no respiro de cima e no de baixo, nos 5 viewports. A variação de ±1 nos tons (#161618, #18181a) vem do pontilhado
do degradê da grade. As linhas da grade saem #212122 / #1b1b1d.

**Texto:**

- título **#f5f1eb** (`--night-ink`);
- itálico "A Sinapse liga os pontos.": rgba(245,241,235,.74), que dá #bbb8b4 sobre o fundo;
- parágrafo e kicker: rgba(245,241,235,.66), que dá #aaa7a4;
- cartões #1f1f23 (`--night-2`) e cartão da ação #22252d.

O azul da Sinapse na noite é `--ai-night` #7cb4ff (lido no CSS).

**Zonas calmas (em fração do espaço; valores negativos ficam acima dele):**

- **Abas** `.ia-tabs`, 18 px acima: x 0–0,338, y −0,090 a −0,023 (1440 e 1920); x 0–0,348 em 1366; x 0–0,570,
  y −0,078 a −0,019 no tablet. No celular as abas ocupam a largura toda, e a nota "Cenário de exemplo" fica a
  18 px do espaço: x 0–0,708, y −0,021 a −0,011.
- **Nota de cenário no desktop:** 37 px acima, à direita (x 0,806–1,0; y −0,066 a −0,046).
- **Mascote e marca fantasma:** ficam na cabeça e não encostam. Em 1440×900 o mascote está em 1096,6, 187,6
  (200 × 200) e a marca em 944,8, −63,2 (576,4²); a marca termina 6,4 px acima do `.ia`.

Duas observações sobre este espaço:

- Ele tem controles interativos: as abas que mandam no painel e o botão **Comparar cenário**. Trocar o painel pelo
  filme tira a simulação clicável; o que fazer com isso fica para a integração (fase 2).
- A alternativa "lado do título" é pequena demais para um filme: em 1440×900 sobram 321 × 270,6 entre o fim do
  `.sinapse__intro` (x 1039) e a borda do `.wrap` (x 1360), e é ali que fica o mascote.

**Master recomendado: 1440 × 900 (16:10)**, na versão noturna. O papel do filme deve ser #171719 para o quadro se
fundir com a seção; use #1f1f23 se ele for apresentado como cartão.

| Onde | Caixa | Enquadramento | Janela do master | Escala |
|---|---|---|---|---|
| Desktop | o espaço medido (1,567–1,596) | cover | 1436,4 × 900 (1440 e 1920); 1410,5 × 900 (1366), quase contain | 0,879–0,891 |
| Tablet | 757,3 × 473,3 (16:10) | contain, o master inteiro | 1440 × 900 | 0,526 |
| Celular | 350 × 262,5 (4:3) | cover | x 120–1320 (1200 × 900) | 0,292 |

**Faixa sempre visível:** x 120–1320, y 0–900 (1200 × 900).

---

## 4. #canais: "Todos os canais, um padrão"

**Visual atual:** `.funnel`, um funil em 3 colunas com fios SVG (`.funnel__wires`) por baixo:

- `.funnel__chans`: 6 canais, cada um com seu ponto de cor e sua maturidade: Salão · Balcão (módulo), Site
  próprio (módulo), iFood · Delivery (piloto), Caixa · Pagamentos (em desenho), KDS · Produção (módulo),
  Relatórios · Gestão (módulo);
- `.funnel__core`: a marca num hub de 112 px com órbita, e o rótulo "um padrão só";
- `.funnel__queue`: a fila operacional com 6 pedidos e o detalhe "de onde ele veio".

Abaixo do funil fica `.canais__fine`, a letra miúda sobre disponibilidade (iFood em piloto, Caixa · Pagamentos em
desenho). Ela continua na seção, e o filme não deve contradizê-la.

**Espaço do filme:** `.funnel`.

| Viewport | Seção (largura × altura; y na página) | Espaço (x, y na seção; largura × altura) | Proporção | Fração |
|---|---|---|---|---|
| 1440×900 | 1440 × 1252,4; y 9493,2 | 80, 457,3; **1280 × 609,8** | 2,099 | 2:1 |
| 1920×1080 | 1920 × 1389,5; y 10336,9 | 320, 571; **1280 × 609,8** | 2,099 | 2:1 |
| 1366×768 | 1366 × 1203,1; y 8773,6 | 62,8, 425,2; **1240,3 × 609,8** | 2,034 | 2:1 |
| 834×1194 | 834 × 1735,2; y 11310,2 | 38,4, 435,1; **757,3 × 1076,5** | 0,703 | 2:3 |
| 390×844 | 390 × 1830,1; y 10759,7 | 20, 446,4; **350 × 1182,3** | 0,296 | cerca de 1:3,4 |

- **Peças em 1440×900:** canais 300 × 398 (em 80, 563,2); marca 510 × 146 (em 380, 689,2); fila 470 × 609,8
  (em 890, 457,3). A altura do funil é a da fila.
- **A altura varia com o tempo:** o detalhe da fila quebra em 1 a 3 linhas. Em 20 s, o funil mediu 584–635,6 de
  altura no desktop (proporção 2,014–2,192 em 1440 e 1,951–2,124 em 1366) e 1156,5–1208,1 no celular. No tablet
  ficou fixo em 1076,5. Se o filme ocupar esse lugar, a caixa deve ter altura fixa.
- **Tablet e celular:** o funil fica em pé. Os canais viram uma grade 2×3 em cima (234,5 de altura no tablet), a
  marca vem no meio (146) e a fila embaixo (584).

**Fundo:** #f3efe7. Os cartões da fila e dos canais são #fbf9f5. **Texto:** título #201c18, lead #4c4142, letra
miúda rgba(32,28,24,.66), que dá #68645e.

**Zonas calmas:** nada encosta. A cabeça termina 84 px acima do funil em 1440×900 (373,3 contra 457,3). A letra
miúda fica 28 px abaixo (1067,1 contra 1095,1), também 28 px no celular.

**Master recomendado: 1440 × 810 (16:9).** A história corre da esquerda para a direita (canais, marca, fila), e o
16:9 deixa a faixa comum com 1080 de largura.

| Onde | Caixa | Enquadramento | Janela do master | Escala |
|---|---|---|---|---|
| Desktop | o espaço medido (2,034–2,099; 1,951–2,192 com a variação) | cover | 1440 × 686 (y 62–748) em 1440 e 1920; 1440 × 708 em 1366. Nos extremos medidos: 1440 × 657 a 1440 × 738 | 0,861–0,889 |
| Tablet | 757,3 × 426 (16:9) | contain, o master inteiro | 1440 × 810 | 0,526 |
| Celular | 350 × 262,5 (4:3) | cover | x 180–1260 (1080 × 810) | 0,324 |

**Faixa sempre visível:** x 180–1260, y 76,5–733,5 (1080 × 657), contando o pior caso da variação. Com a caixa de
desktop fixada em 2,1:1, ela vai a y 62–748 (1080 × 686).

---

## Regra que vale para os quatro

- **Desktop:** a caixa do filme é o espaço medido, com cover (`xMidYMid slice`).
- **Tablet:** a caixa tem a largura do `.wrap` e a proporção do master, e o master aparece inteiro.
- **Celular:** a caixa tem a largura do `.wrap` (350) e a altura escolhida para a escala ficar perto da do herói
  no celular (0,313): 1:1 na jornada (0,324), 4:3 na visão e nos canais (0,324) e 4:3 na Sinapse (0,292).
- **Faixa sempre visível:** é onde a ação principal precisa acontecer. Fora dela vai só cenário complementar,
  que alguns viewports cortam.

## Tabela-resumo

| Seção | Filme | Espaço em 1440×900 | Proporção medida | Master recomendado | Fundo |
|---|---|---|---|---|---|
| #jornada | A jornada do #128 | 782,3 × 576,7 (`.jornada__stage`) | 1,357 (4:3) | **1440 × 1080 (4:3)**, cover; faixa 1080 × 1061,5 | #f3efe7 |
| #visao | O turno no mesmo pulso | 1280 × 670,7 (`.visao__grid`) | 1,908 (2:1; 16:9 em 1920) | **1440 × 810 (16:9)**, cover; faixa 1080 × 754,5 | #f3efe7 |
| #sinapse | A Sinapse liga os pontos | 1280 × 802 (`.ia`) | 1,596 (16:10) | **1440 × 900 (16:10)**, cover; faixa 1200 × 900 | **#171719** (texto #f5f1eb) |
| #canais | Todos os canais, um padrão | 1280 × 609,8 (`.funnel`) | 2,099 (2:1); varia 2,01–2,19 | **1440 × 810 (16:9)**, cover; faixa 1080 × 657 | #f3efe7 |

O espaço medido em cada viewport, em px CSS:

| Seção | 1440×900 | 1920×1080 | 1366×768 | 834×1194 | 390×844 |
|---|---|---|---|---|---|
| #jornada | 782,3 × 576,7 (1,357) | 778,3 × 574,1 (1,356) | 758,8 × 561,6 (1,351) | 755,3 × 411,5 (1,835), 1º cartão | 348 × 419,7 (0,829), 1º cartão |
| #visao | 1280 × 670,7 (1,908) | 1280 × 686,3 (1,865) | 1240,3 × 656,9 (1,888) | 757,3 × 912,2 (0,830) | 350 × 1199,5 (0,292) |
| #sinapse | 1280 × 802 (1,596) | 1280 × 802 (1,596) | 1240,3 × 791,4 (1,567) | 757,3 × 919,3 (0,824) | 350 × 1613,7 (0,217) |
| #canais | 1280 × 609,8 (2,099) | 1280 × 609,8 (2,099) | 1240,3 × 609,8 (2,034) | 757,3 × 1076,5 (0,703) | 350 × 1182,3 (0,296) |

## Observação

As 23 capturas (`render/secoes/`, cerca de 6,5 MB) e as saídas dos filmes (`<filme>/render/`) ficam fora do git:
`art/site-motions/.gitignore` tem `render/` (criado depois desta medição; `git check-ignore` confirma).
O palco (`stage.html?film=…`, vistas "Seção …") e `review/secao.mjs` usam estas capturas e o `secoes.json`
para mostrar um quadro do filme dentro da seção (enquadramento em `art/login-motion-flat/src/secao-layout.mjs`).
