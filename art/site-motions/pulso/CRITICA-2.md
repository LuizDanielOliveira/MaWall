# Segunda crítica — "O turno no mesmo pulso" (#visao), 16/10/2026

Crítico independente, padrão de estúdio (Mioe, Buck, Oddfellows). Não fiz este filme e não alterei
nenhum arquivo dele. Este arquivo é a única coisa que gravei no repositório. A régua é o filme do login
aprovado pelo dono (`art/login-motion-flat/review/keyframes.png`).

**Versão julgada:** `film.js` (19:12:29), `cenas.mjs` (19:13:07), `render/frames` (19:13:40–19:14:04),
`render/preview.mp4` (19:14:08) e `render/validate/report.json` (19:15). Os quadros são posteriores às duas
fontes. Não refiz o render nem o validate; o relatório diz PASS (emenda com 0 nível, 26 quadros parados,
contrato com 34 camadas, ao vivo 480/480, zonas calmas com 0 %).

## Nota: **7,5 / 10** (a 1ª crítica deu 5,5)

## Veredito: **mostrar ao dono.**

As oito essenciais estão resolvidas. Não achei nenhum defeito de quebra (nada como as duas bandejas da
jornada) nem quebra de regra do dono. O filme mudou de natureza: agora monta e desmonta com um gesto que é
só dele, a causa vai da estação para o painel, a Sinapse antecipa e conta exatamente o cartão que o site já
mostra ("Pico em ~40 min. Abra a Mesa 03"), e a marca compacta saiu.

O que separa o pulso dos 8,0 do canais e da Sinapse é acabamento de ritmo, não de ideia:

- os quatro eventos de cada batida acontecem em 4 quadros seguidos, "em bloco", e a frase "cada estação no
  seu tempo" não aparece;
- a Sinapse só empata com a rotina em energia;
- a diástole fecha num estalo.

São três desejáveis baratas (D1–D3). Se houver uma rodada curta antes do dono, são essas; nenhuma bloqueia.

| Eixo | 1ª crítica | Agora |
|---|---|---|
| engenharia | 9 | 9 (p95 de 44 setAttribute por quadro, contra 96) |
| acabamento | 7,5 | 8 |
| leitura da história | 5 | 8 |
| encanto (montagem, gesto) | 4 | 7,5 |
| ritmo | 4 | 7 |
| diferença na página | 3,5 | 8 |
| regras do dono | 5 | 8,5 |
| celular | — | 7,5 |

---

## O que olhei e o que medi

- **Li:**
  - `BRIEF.md`, `00-secoes.md` e `login-motion-flat/01-estilo.md` (inteiro);
  - `CRITICA.md` (a 1ª), `01-storyboard.md` e `NOTAS.md`, inclusive a "Rodada da crítica" e a autocrítica;
  - `film.js` inteiro e `cenas.mjs` inteiro;
  - para comparar a maquininha, `canais/art/cenas.mjs:65–94` (o modelo comum);
  - no site (`siteMaWall`, `git show origin/main:index.html`, commit 652ab50, sem checkout): o herói, o
    ticker, a `#visao` inteira (cabeça, os 5 cartões e o cartão da Sinapse) e a abertura da `#sinapse`;
  - as segundas críticas do canais, da Sinapse e da jornada.
- **Olhei:**
  - a régua `keyframes.png`;
  - `render/folha.png`, `render/poster/poster.png` (q428) e `abertura.png` (q0);
  - os compostos `render/secao/` (as folhas q222 e q428 nos 5 tamanhos; 1440×900 e 390×844 em tamanho cheio);
  - `_comparativo/lado-a-lado.png`.
- **Quadros do `preview.mp4`**, extraídos com o FFmpeg do checkout principal. Tudo está em
  `…/scratchpad/critica2-pulso/`:
  - 1 a cada 10, no filme inteiro (`sheets/sheet10_1..3.png`);
  - a montagem de 2 em 2: q14–36, q40–62 e q64–86 (`monta1/2/3`);
  - uma batida de rotina inteira, q104–138, de 3 em 3, recortada no cacho (`rotina124`);
  - a Sinapse: q206–250 de 3 em 3 (`sin1`), q252–334 de 5 em 5 (`sin2`) e q228–239 **quadro a quadro**
    no mapa do salão (`sin_abre`);
  - a diástole: q430–469 de 2 em 2 (`diastole`) e q440–449 e q456–463 quadro a quadro (`fold`);
  - a batida de rotina contra a da Sinapse, lado a lado no centro (q127 e q219, `crops/beat_vs_sin.png`).
- **Recortes ampliados**, dos PNG do render:
  - o garçom a 2× em q100, 250, 264, 274, 278, 284, 300 e 428 (`crops/garcom2x_1.png`);
  - a maquininha a 4× em q100, 280 e 428 (`crops/maq4x.png`);
  - o mapa do salão a 2× em q108, 240, 284 e 300;
  - o mapa das entregas e a gerente a 2× (`crops/ent_ger2x.png`).
- **O celular:** o recorte 4:3 (x 180–1260) a 2× (700 px, tela retina) e a 1× (350 px) nos quadros q0, 113,
  119, 125, 218/219, 224, 240, 278, 300, 316, 428 e 448 (`mob/`).
- **A folha lado a lado** do login e do pulso, na parte que a página mostra (`lado/login-pulso.png`).
- **Energia:** o `review/energy.mjs` sem mudança, nos dois filmes. A mesma métrica por janela e por região
  está em `energy-win.mjs` (no scratchpad):
  - a janela visível do desktop: y 28–782;
  - a do celular: x 180–1260;
  - a do herói: x 230–1380, y 270–1080;
  - cada uma das 8 janelas, o centro e a gerente.

---

## Energia de movimento

A métrica é a fração de pixels com Δluma > 6 entre quadros vizinhos, a 360 px de largura, somada por
segundo. Na janela, a fração é medida só dentro dela. A minha janela do herói dá 185,6/194,5, contra
181/192 das outras críticas: é arredondamento da borda.

### Por segundo

| s | Pulso, quadro inteiro | Login, quadro inteiro | **Pulso, desktop (y 28–782)** | **Login, herói** | Pulso, celular (x 180–1260) | Pulso 1ª versão, desktop | O que acontece no pulso |
|---|---|---|---|---|---|---|---|
| 0 | 3,2 | 2,6 | 3,4 | 5,9 | 4,2 | 18,0 | abertura; inspira (q14–20); os fios disparam (q21–28) |
| 1 | **51,6** | **83,0** | **55,4** | **185,6** | 68,7 | 16,7 | 2ª sístole: os 4 ladrilhos (q45–56) |
| 2 | **54,4** | 9,6 | **58,4** | 21,4 | 72,5 | 26,0 | 3ª sístole: as 4 cenas e os L (q69–80) |
| 3 | 11,8 | 3,1 | 12,6 | 6,8 | 15,7 | 32,5 | repouso; os eventos da 1ª rotina começam (q105) |
| 4 | 19,9 | 4,1 | 21,4 | 9,2 | 26,5 | 31,8 | 1ª rotina (b 124) |
| 5 | 20,0 | 4,7 | 21,5 | 10,5 | 26,6 | 18,1 | 2ª rotina (b 176) |
| 6 | 9,8 | 5,4 | 10,5 | 12,1 | 13,1 | 24,8 | repouso; a projeção do pico (q196–208) |
| 7 | **25,1** | 4,5 | **26,9** | 10,0 | 33,4 | 35,9 | **a Sinapse** (q214), o ✦, os colchetes |
| 8 | 7,1 | 4,7 | 7,6 | 10,5 | 9,4 | 17,4 | leitura; o garçom vai (q254) |
| 9 | 5,4 | 5,8 | 5,8 | 13,1 | 7,2 | 15,9 | o garçom abre a mesa (✓) |
| 10 | 19,1 | 4,8 | 20,5 | 10,8 | 25,5 | 5,9 | os clientes chegam; a consequência (q312) |
| 11 | 8,9 | 4,1 | 9,6 | 9,1 | 11,9 | 33,5 | repouso; eventos da 3ª rotina |
| 12 | 24,9 | 13,2 | 26,8 | 29,4 | 33,2 | 32,2 | 3ª rotina (b 370) |
| 13 | 24,1 | 8,2 | 25,9 | 18,4 | 32,2 | 18,5 | 4ª rotina (b 412) e a frigideira |
| 14 | **63,1** | **87,0** | **66,2** | **194,5** | 84,2 | 31,3 | diástole: o eco converge, as cenas dobram |
| 15 | **43,6** | 3,9 | **46,6** | 8,6 | 58,1 | 7,8 | os ladrilhos dobram, os fios voltam; parado |
| **Total** | 391,9 | 248,7 | 419,1 | 556,0 | 522,5 | 366,3 | |

### Leitura

| Medida | Pulso (desktop) | Login (herói) | Jornada | Canais |
|---|---|---|---|---|
| mediana do miolo por segundo (s3–s12) | 16,6 | 10,5 | 13,9 | 15,4 |
| melhor segundo da montagem ÷ mediana | **3,5×** | 17,7× | 6,1× | 6,5× |
| melhor segundo do fecho ÷ mediana | **4,0×** | 18,5× | 5,5× | 6,9× |
| energia da montagem inteira (q14–90 / q20–90) | 117 | 212 | — | — |
| pico por quadro da montagem / do fecho | 10,1 % (q46) / 13,3 % (q462) | 10,5 % (q45) | — | — |
| mediana por quadro no miolo (q90–420) | 0,354 % | 0,274 % | — | — |
| repousos de ≥ 20 q abaixo de 0,2 % no miolo | 3 (q137–159, 189–212, 235–254) | 1 (q375–396) | — | — |

| Medida, quadro inteiro (o critério da 1ª crítica) | Pulso agora | Pulso 1ª versão | Login |
|---|---|---|---|
| mediana por quadro, filme inteiro | **0,222 %** (meta ≤ 0,25 %) | 0,56 % | 0,137 % |
| repousos de ≥ 20 q no miolo | **3** (meta ≥ 3) | 0 | 5 |
| emenda parada | 31 q (q468–479 + q0–18) | — | 30 q |

**A batida contra a batida** (quadro inteiro; mesma janela de 37 q, de b − 20 a b + 16):

| Batida | Soma | Pico por quadro |
|---|---|---|
| rotina q124 / q176 / q370 / q412 | 30,2 / 28,6 / 31,1 / 30,2 | 3,48 / 3,46 / 3,55 / 3,55 % |
| **Sinapse** (q208–244) | **25,3** | **4,06 %** (q216) |
| a consequência (q286–330, 45 q) | 22,3 | 3,77 % (q314) |

**Quem mexe numa batida de rotina** (por região, em fração do quadro inteiro):

- o KDS dá cerca de 8,7 dos ~30, ou 29 %; é o maior motor da rotina;
- o centro (os pontos, o eco, o coração) dá cerca de 7,2;
- o mapa, as entregas e o caixa dão de 1,6 a 3,2 cada;
- o resto vem dos L dos cantos batendo, da rua e do gráfico.

Na Sinapse, o KDS fica parado (12,8 contra 146 na janela dele), como pedido.

**O que os números dizem:**

1. **O critério da 1ª crítica passou**: a mediana é 0,222 % e há 3 repousos. A mediana por quadro no
   miolo, na janela visível, ficou só 1,3× a do login, contra 4× antes. O miolo continua o mais ocupado da
   família por segundo (16,6), mas com repousos de verdade. Para um filme cuja ideia é "tudo bate junto",
   aceito.
2. **A montagem tem a força do login por quadro, não por segundo.** O pico de cada sístole (10,1 % e 9,0 %)
   iguala o pico do login (10,5 %), mas cada uma dura cerca de 10 q e há silêncio entre elas. Por isso o
   melhor segundo dá só 3,5× a mediana, o contraste mais fraco da família. É a consequência direta do gesto
   ("tum… tum… tum"), e o gesto está certo. Não cobro.
3. **A Sinapse supera a rotina por quadro, não por batida.** O 25,1 contra 24,9 do `NOTAS.md` é
   alinhamento de segundo. Numa janela igual, a batida da Sinapse soma **menos** que uma de rotina (25,3
   contra 28,6–31,1). O que a destaca é a forma (o ✦ que sai, em vez de quatro pontos que chegam), o eco
   largo (r 236) e o pico por quadro mais alto do miolo. Lê como diferente, não como mais forte (D3).
4. **O fecho é um estalo.** As cenas dobram em q445–448 e os ladrilhos em q459–462: o pico é de 11,2 % e
   13,3 % e para de uma vez no quadro seguinte (2,3 %). No login, o fecho é uma onda de cerca de 1 s acima
   de 7 % (D2).

---

## A primeira crítica, item por item

| Item | Resolvido? | Evidência |
|---|---|---|
| **E1** A maquininha lê como maquininha | **Sim** | O modelo comum dos filmes (o mesmo código do canais), com 1,02 × 1,5 cabeça: 17 × 25,5 px no master, cerca de 15 × 22 px CSS no desktop. A bobina branca sai pelo topo, e a tela é grande. **Em repouso fica na cintura**, na altura do começo do avental (q100, q250, q264, q300 e o pôster q428, `garcom2x_1.png`). Na mesa, sobe ao peito com a tela para nós, e o cartão vira ✓ (q274–284). Ressalva: a luva cobre a fileira de três teclas de cor, e só a sálvia aparece (`maq4x.png`). É idêntico no canais, que passou: é desejável da família (D6). |
| **E2** Montagem e desmontagem próprias | **Sim** | q0 tem só o coração e a gerente. q21–32: os 4 fios e os 4 nós de uma vez. q45–56: os 4 ladrilhos abrem juntos pelo nó, com o conteúdo escalando na dobradiça (`monta2`). q69–80: as 4 cenas desdobram juntas, os L chegam aos cantos, as peças crescem e as pontas se desenham (`monta3`). Na folha, q0, q30, q60 e q90 são desenhos diferentes: o ponto, a cruz, o "+" e o cata-vento. O fecho: o eco converge (q430–440), as cenas dobram (q440–448), o 2º eco (q446–456), os ladrilhos dobram (q456–462) e os fios voltam (q458–464). O cubo "o turno vira" saiu. `POSTER` = 428 e `START_FRAME` = 0. Pico por quadro 28× e 38× a mediana do miolo. Ressalvas: o estalo (D2) e o contraste por segundo (acima). |
| **E3** A marca é o coração | **Sim** | Nenhum quadro tem a marca compacta. No centro ficam só o ponto r 34 e o anel r 62. Os 4 L estão nos cantos de fora (TL salão, TR cozinha, BR moto, BL gráfico; 1/0,72; 16 px, raio 48). Batem no quadro do coração (`batida(f)`, `film.js:569`). Ressalva: o passo é de 3,5 px na diagonal, ou 3 px CSS, e ninguém vê a 1440 (D5). |
| **E4** A causa no lugar certo | **Sim** | Na batida de q124: a mesa C ocupa, a pronta sobe no KDS, a moto chega à casa e o cartão encosta (q108–111). O ponto nasce em cada lugar (q113), passa pelos nós (q119) e chega ao anel junto (q124). Só então o coração bate, o eco sai e as molduras acendem (q125–131, `rotina124`). A rua anda a 0,6 px/q sempre, e a frigideira vem em q268 e q392. Nenhuma pessoa se mexe sob um eco (conferi as deixas de `T`). Ressalva: os quatro eventos ficam em 4 quadros seguidos (b − 16 … b − 13). A 1ª crítica pedia 2–3 q por estação: hoje lê "tudo ao mesmo tempo", não "cada uma no seu tempo" (D1). |
| **E5** Ritmo e clímax | **Sim no critério, com margem mínima** | Há 4 rotinas, a Sinapse e a consequência. Saíram o anel dos nós, os medidores, o comprovante e a frigideira e a rua no compasso. O KDS tem um movimento só e a nova acende parada (q119). A mediana é 0,222 % e há 3 repousos. O segundo da Sinapse é o maior do miolo (25,1 contra 24,9), mas na janela de batida ela soma menos que a rotina (tabela acima). O pico por quadro é o mais alto do miolo (D3). |
| **E6** A Sinapse antecipa | **Sim** | A projeção tracejada sobe no gráfico (q196–208). A batida mais forte vem em q214. O ✦ sai do anel ao norte, o arco de cima acende e o fio fica firme (q215–224). O ✦ chega à **mesa A, livre** (q230) e abre nos colchetes, que ficam por dentro da janela o tempo todo (q233–330, `sin_abre`, `mapa2x`). O garçom anda, abre a mesa, e o ✓ aparece na maquininha, na plaquinha e no mapa (q272–284). Os clientes chegam e as cadeiras enchem (q288–298). O ponto nasce na mesa A, o coração bate em q312 e a projeção vira linha cheia. É o cartão do site e o "✦ Sinapse · pico em ~40 min" do ticker, e não é a história da `#sinapse`. Ressalva: o ✦ (q228–229) e o ponto da volta (q300–303) cortam na diagonal por cima da cadeira da mesa C (D4). |
| **E7** O celular | **Sim** | Faísca r 10, fio 2,5 a 55 %, eco 3, moldura acesa 3,5. O mapa tem 4 mesas a 1,3× e nenhuma pessoa vista de cima. No recorte a 2×, a rima (os 4 pontos), os fios, a moldura acesa, o ✦ (pela forma) e os colchetes aparecem (`mob2x_beats.png`). A 1×, o ponto lê pela cor e pelo movimento (Ø 6,5 px), e o estado das mesas lê pelas cadeiras. |
| **E8** O ✓ no elemento | **Sim** | O ✓ aparece na tela da maquininha do garçom, na plaquinha da mesa, no ponto da mesa do mapa, no canto do telhado das casas, no QR e na tela da maquininha do caixa. Nenhum ✓ no ar. |
| D1 o mapa da marca | Sim | TL salão, TR cozinha, BR entregas, BL caixa/gráfico, como no herói, na Sinapse e no canais. |
| D2 degraus | Sim | As cenas TL e BR saem 24 px. O cacho ainda lê como bloco, o que serve a um "painel". |
| D3 o garçom com peso | Sim | A perna troca, ele inclina 3° e não volta de costas: fica com a mesa até a dobra. |
| D4 a gerente aponta | Sim | Ela ergue o tablet com o ✦ (q256–268) e o baixa (q334–348). Em repouso, o tablet mostra o ponto da marca. |
| D5 os medidores | Sim | Saíram. |
| D6 as motos do mapa | Sim | Só usam as ruas internas; nenhuma sai cortada. |
| D7 os compostos | Fase 2 | A linha azul do cartão antigo da Sinapse ainda aparece sob a caixa no composto de 390×844. É do `secao.mjs`. |

---

## As perguntas

### 2. Montagem: força e gesto próprios?

**Gesto próprio, sim; é o segundo mais original da família, depois da Sinapse.**

- **O que é:** três sístoles, cada uma com as quatro estações de uma vez. A imagem vai do ponto à cruz
  (os fios), da cruz ao "+" (os ladrilhos de sistema) e do "+" ao cata-vento (as cenas). Lê como "o painel
  cresce a partir do coração, por batidas" sem nenhuma explicação. O "+" de q50 é um quadro novo e bonito.
- **Contra os vizinhos:**
  - o login monta em cascata diagonal, com os L puxando os painéis;
  - a jornada é o livro pop-up que abre da linha, em cascata;
  - o canais é a rede que brota da marca, com as janelas abrindo dos nós em cascata;
  - a Sinapse são os L trazidos pelas linhas para formar a marca.

  O pulso divide com o canais o vocabulário "fios do centro, janelas dos nós". O que o separa é a
  simultaneidade e a batida: no canais é fluxo, aqui é pulso. Basta para não ler como repetição.
- **Força:** por quadro, igual à do login (10,1 contra 10,5 %); por segundo, um terço. As sístoles são
  curtas de propósito. Eu não esticaria a montagem: perderia o "tum".
- **O fecho é o elo fraco:** o espelho está certo (as cenas e depois os ladrilhos, com o eco convergindo),
  mas a curva não. As cenas ficam quase inteiras até q444 e somem em q445–448, 5 quadros depois de o eco
  chegar ao anel. Os ladrilhos somem em dois quadros (q460–462). Lê como "apagou", não como "dobrou", e o
  eco perde o papel de causa (D2).

### 3. Leitura em 3 segundos

**"O mesmo pulso" lê.** Em qualquer janela de 3 s do miolo, o visitante vê:

- quatro coisas acontecerem nas quatro estações;
- um ponto vermelho, igual nas quatro, nascer em cada uma;
- os quatro correrem pelos fios e chegarem juntos ao centro;
- o centro bater em resposta, o eco sair e as quatro molduras de sistema acenderem juntas.

É "o restaurante faz, o painel sente junto", com a causa no lugar certo. A rima de forma, o ponto da marca
nos quatro ladrilhos, foi o que faltava na 1ª versão, e agora existe.

- **O que ainda não lê:** "cada estação no seu tempo". Os eventos caem em 4 quadros seguidos (0,13 s), e o
  olho vê um bloco. O `01-estilo.md` §2.3 diz "tudo entra em cascata, nunca em bloco". Uma defasagem de
  2 q, no sentido horário, vira uma volta rápida em torno do painel antes de convergir (D1).
- **A Sinapse em 3 s:** lê "algo diferente sai do centro e aponta uma mesa", e depois "a mesa enche e o
  gráfico chega ao pico previsto". Quem lê o cartão do site ao lado reconhece a frase.

### 4. Regras do dono

- **Na mesa, o garçom leva só a maquininha: cumprida.**
  - Em todos os quadros, o garçom segura só a Smart do modelo comum, na cintura em repouso e erguida ao
    peito só para abrir a mesa.
  - Nenhum tablet ou celular na mão dele.
  - O tablet da gerente fica fora do painel, longe de qualquer mesa, como no login.
  - No pôster q428, a imagem é "garçom com a maquininha ao lado dos clientes que ele recebeu": a regra
    vira o quadro parado.
- **Sem toast e sem cartão flutuante empilhado: cumprida.**
  - Todo feedback fica no próprio elemento: o KDS, as telas das duas maquininhas, o QR, a plaquinha, as
    casas e o mapa.
  - Os colchetes da Sinapse ficam presos à mesa, recortados pela janela.
  - Nada entra pela borda, nada empilha.

### 5. Lógica de restaurante e de produto

- **Certo:**
  - O mapa do salão conta um turno coerente:
    - C livre → ocupada;
    - D servida → paga → livre;
    - B ocupada → servida;
    - A livre → aberta → ocupada.
  - A esteira do KDS: a pronta sai por cima, a nova entra vermelha e esfria.
  - As 4 entregas com ✓ nas casas.
  - O caixa alterna cartão e Pix.
  - A moto nunca para, e por isso não contradiz a `#sinapse`, onde "a moto parada" é o problema.
  - A causa vai da estação para o painel.
- **"Abrir a mesa antes de os clientes chegarem":** num restaurante, "abrir mesa" costuma ser no sentar.
  Aqui lê como "deixar a mesa pronta", e é literalmente o que o site sugere ("Abra a Mesa 03"). Aceito.
- **O gráfico sobe quando a mesa enche, não quando paga.** Não há rótulo, e lê como "movimento do turno".
  Aceito.
- **Sintético:** os quatro eventos simultâneos, quatro vezes. Quem conhece restaurante vê coreografia. A
  defasagem de D1 resolve isso também.
- **Fila parada e causa invertida:** não encontrei.

### 6. Qualidade de arte contra o login

- **No nível do login:**
  - a cozinha (C2) e a moto (E4) do kit;
  - o caixa, com a maquininha, a bobina, o QR e a mão com o cartão;
  - o KDS;
  - a cena do salão, com a janela, o quadro, a luminária, a mesa e o casal que senta;
  - o mapa do salão sem "feijões", agora limpo e legível: a cadeira cheia quer dizer ocupada;
  - o mapa das entregas, com a loja de toldo e a moto vista de cima;
  - a gerente.
- **Abaixo do login:**
  1. **O centro é a peça mais pobre do quadro montado.** Um anel fino e um ponto num losango de papel
     vazio. No login, a rosca conta o pedido em cor; aqui, o que acumula cor é o gráfico, pequeno, no canto.
     Está coerente com "o coração", e eu não peço rosca, mas o pulso não tem um momento de cor só seu, como
     as quatro comandas mostarda do canais ou a faixa mostarda e sálvia da jornada. O candidato natural é o
     quadro em que as quatro molduras acendem juntas: hoje acendem em carvão 80 %. É uma ideia, não uma
     correção.
  2. **O garçom no mapa** (um disco carvão com coque e ponto terracota, `cenas.mjs:220–222`) lê como uma
     bombinha a 2× (`mapa2x.png`) (D7).
  3. **O fecho em estalo** (D2).
- **Composição:**
  - o cata-vento é mais rígido que o cacho do login: lê como painel, o que é o assunto da seção;
  - "cheio dentro, vazio fora" está respeitado;
  - a periferia (6 peças, 2 pontas livres, a gerente) dá a escala do login;
  - nenhum texto no filme.

### 7. Celular (390×844, caixa 350 × 262,5, escala 0,324)

**Lê, no limite aceito pelas outras críticas.** O cacho inteiro cabe em x 180–1260, com a gerente na borda
esquerda.

- **A 2× (tela retina, `mob2x_beats.png`):**
  - os 4 pontos nascendo, correndo e chegando;
  - o eco;
  - as molduras acesas (1,1 px CSS);
  - o ✦, distinto pela forma (Ø 9,7 px CSS);
  - os colchetes na mesa (30 × 20 px);
  - o garçom com a maquininha;
  - os clientes que chegam;
  - o estado das mesas pelas cadeiras.
- **A 1× (`mob1x.png`):** os pontos leem pela cor e pelo movimento, não pela forma. O próprio agente
  admitiu, e confirmo. O que carrega "o pulso" no celular é o coração (Ø 43 px CSS no anel) com o eco e os
  pontos convergindo. Já não é "um anel cinza que sai da marca": as quatro estações participam.
- **Não lê:** o passo dos L (1,1 px) e as barras das comandas, que viram textura, como deve ser.

### 8. A página inteira

**A repetição com o topo acabou.**

- **Onde a marca compacta aparece agora:**
  - no herói, na abertura e no fecho do login;
  - na Sinapse, cerca de 1 s, no clímax;
  - no canais, os 16 s, trabalhando como prensa.

  No pulso não aparece em nenhum quadro.
- **As aberturas da página formam uma progressão:**
  - o herói, com a marca, a constelação e duas pessoas;
  - a jornada, com a linha e os nós;
  - o pulso, com o ponto, o anel e a gerente;
  - a Sinapse, com o ponto sozinho, no escuro;
  - o canais, com a marca e as fichas.

  O anel do pulso está visível desde o q0, como a crítica da Sinapse pediu: a Sinapse continua sendo a
  única com o ponto sozinho.
- **O que o pulso ainda divide com o herói** é a composição-tipo da família (um centro, quatro estações e
  conectores), não o símbolo. O centro é outro: um anel fino e um ponto, contra a rosca colorida. O gesto
  é outro: batidas simultâneas, contra a cascata pelos L. E o pulso mostra o que o herói não mostra, o
  ladrilho de sistema ao lado da cena. Na folha lado a lado (`lado/login-pulso.png`), os dois são
  claramente filmes diferentes da mesma casa.
- **A repetição que sobra é de texto, fora do filme:** o herói diz "no mesmo ritmo" e a seção diz "no mesmo
  pulso".
- **Coerência com a `#sinapse`:** o pulso diz "Sinapse" com o ✦ terracota, e o filme da Sinapse diz com a
  marca, com uma ponte possível de ✦ azul no cartão (a 2ª crítica dela). Os dois filmes precisam usar o
  mesmo ✦: ou terracota nos dois, ou azul nos dois (decisão do dono, abaixo).

---

## As dúvidas que o próprio agente admitiu

| Dúvida | O que medi ou vi | Peso |
|---|---|---|
| A Sinapse supera a rotina só por pouco (25,1 × 24,9) | É verdade, e um pouco pior: na mesma janela de batida ela soma 25,3 contra ~30. Vence no pico por quadro (4,06 contra 3,55 %) e na forma. | desejável (D3) |
| O miolo sozinho tem mediana de 0,33 % | Na janela visível dá 0,354 %, 1,3× o herói (0,274 %). Por segundo, 16,6, perto do canais (15,4). | aceito |
| O quadro de abertura é muito vazio | Fica 0,47 s parado e, em 2,7 s, vira o cata-vento. O anel o separa da Sinapse. Acrescentar a constelação o aproximaria do q0 do herói. | aceito; não mexer |
| No celular, o ponto lê pela cor | Confirmado a 1×. A 2× a forma aparece, e o ✦ distingue pela forma. | aceito |
| As dobras em expo-in leem como estalo | Confirmado: q445–448 e q459–462, picos de 11,2 % e 13,3 %, com parada seca. | desejável (D2) |

---

## Correções essenciais restantes

**Nenhuma.**

---

## Desejáveis (em ordem de valor)

As três primeiras fazem o filme passar de 7,5 para perto de 8,5 e custam poucas linhas. Se houver uma rodada
curta antes do dono, são elas. Depois de qualquer uma, refazer `capture` + `validate` + `energy`.

**D1. Cada estação no seu tempo: os eventos em cascata horária de 2 q.**

- *Onde:* `DUR` (`film.js:225`). Todo o resto deriva de `evento()`: `mesasEm`, `kdsEstado`, `caixaEstado`,
  `motoMapa` e `entregasEstado`.
- *Como:* `DUR = { n: 15, l: 13, s: 11, o: 9 }`. Os eventos passam a b − 19, b − 17, b − 15 e b − 13, e as
  chegadas continuam todas em b. Lê como uma volta rápida em torno do painel ("salão, cozinha, rua,
  caixa") que converge no coração.
- *Cuidado:* o 1º repouso cai de q137–159 para q137–156, ou seja, 20 q: no limite. Conferir com
  `energy.mjs`. Se não couber, use 2 q só entre o salão e a cozinha e 1 q no resto.
- *Pronto quando:* em q105, q107, q109 e q111 (batida de q124), cada quadro mostra um evento novo; os 4
  pontos chegam ao anel em q124; o `energy.mjs` continua com 3 repousos de ≥ 20 q no miolo.

**D2. A diástole dobra; não apaga.**

- *Onde:* `T.recolhe` (`film.js:146`) e `abertura()` (`film.js:199–205`), que usa `"sair"`.
- *Como:*
  - cenas: de `[440, 448]` em `sair` para `[437, 448]` em `mover`. A dobra visível começa quando o eco
    convergente chega ao anel (q440), e não 5 q depois;
  - ladrilhos: de `[456, 462]` em `sair` para `[451, 462]` em `mover`, junto com o 2º eco (q446–456);
  - os fios e os nós ficam como estão.
- *Pronto quando:*
  - quadro a quadro em q436–464, cada dobra se distribui por pelo menos 6 quadros e nenhum par de
    quadros leva mais da metade do curso;
  - o pico por quadro do fecho fica abaixo de cerca de 8 % (hoje 13,3 %);
  - o segundo 14 continua sendo o maior do filme.

**D3. Dar margem à Sinapse.** Hoje ela empata com a rotina em energia.

- *Onde:* o ✦ (`r = 15`, `film.js:543`); o KDS (`kdsEstado`, `film.js:358–371`, e `kdsTela`,
  `cenas.mjs:404–442`).
- *Como, do mais barato ao mais caro:*
  - o ✦ passa de r 15 para r 20;
  - o arco de cima do anel abre mais (`half = 34 * k` → 48, `film.js:429`);
  - na rotina, a esteira do KDS anda em 6 q em vez de 8 (`prog(f, A − 2, A + 6)` → `A − 1, A + 5`). Ela é
    29 % da energia de cada batida de rotina.
- *Pronto quando:* na janela de 37 q, a batida da Sinapse soma pelo menos 1,2× a maior de rotina, medida no
  `energy.mjs` ou no `energy-win.mjs` do scratchpad.

**D4. O ✦ e o ponto da volta pelo corredor do mapa, não por cima da mesa C.**

- *O problema:* a diagonal do nó (local 120, 192) até a mesa A (62, 52) passa exatamente pela cadeira da
  direita da mesa C (x 96 em y 134). Em q229 e em q301–303, o ✦ e o ponto parecem apontar a mesa C.
- *Onde:* `ESTRELA_PTS` (`film.js:531`) e `VIAGEM_CONSEQ` (`film.js:264`).
- *Como:*
  - subir pelo corredor do meio (x local 120, livre entre 104,5 e 133,5) e virar para a esquerda na altura
    da mesa A: `[anel, nó, abs("mapa", {x: 120, y: 52}), mesa A]`, e o inverso na volta;
  - conferir `noEm` (`film.js:260`), que supõe o nó em `pts[1]`;
  - conferir `L1` em `estrelaSvg` (`film.js:536`).

**D5. Os L dos cantos batem de um jeito que se veja.** Hoje são 3,5 px na diagonal (3 px CSS no desktop),
e ninguém percebe a "marca aberta respirando". Passar para 7 px (`film.js:569`) e conferir que o colchete
não encosta na periferia.

**D6. A luva não cobre a fileira de cor da maquininha** (da família, junto com o canais).

- Em `salaoCena` (`cenas.mjs:351–360`), a luva (`maoSobreObjeto`) cai sobre as três teclas: só a sálvia
  aparece (`maq4x.png`).
- Segurar pela lateral ou pela base, ou subir a fileira acima da luva.
- Como o desenho é o mesmo do canais, a correção vale para os dois, ou para nenhum: é decisão da
  coordenação.

**D7. O garçom no mapa não pode parecer uma bombinha.** Hoje é um disco carvão com coque e ponto
(`cenas.mjs:220–222`). Use um disco branco (a camisa) com o coque carvão por cima, ou o disco carvão com uma
gola branca. Assim ele lê como pessoa vista de cima, e o ponto terracota fica só para a marca.

**D8. Integração (fase 2):**

- o ao vivo começa em q0 (`abertura.svg`) e o modo parado usa `poster.svg` (q428), a política única que as
  outras críticas propuseram;
- a linha azul do cartão antigo da Sinapse sai de baixo da caixa.

---

## O que manter, custe o que custar

- **A montagem em três sístoles:** o ponto, a cruz, o "+" e o cata-vento. As quatro estações a cada batida,
  com a dobradiça a partir do nó e o conteúdo escalando junto.
- **A rotina com a causa certa:** o evento na estação, o ponto da marca nascendo no lugar exato (a mesma
  forma nos quatro), a corrida para dentro, a chegada junta, o coração em resposta e as quatro molduras de
  sistema acendendo juntas.
- **A Sinapse que antecipa:**
  - a projeção tracejada que vira linha cheia;
  - o ✦ que sai ao norte;
  - os colchetes recortados pela janela;
  - o garçom que abre a mesa (✓ na maquininha e na plaquinha);
  - os clientes que chegam;
  - a mesa que volta ao painel.

  É o cartão do site virado filme.
- **O par "ladrilho de sistema × cena"** em cada braço, no mapa da marca. O garçom que anda na cena e no
  mapa ao mesmo tempo.
- **A arte:** o mapa do salão sem gente vista de cima, a moto que nunca para, o KDS, o caixa, a cozinha C2,
  a moto E4 e a gerente com o ✦ no tablet.
- **As regras do dono:** a maquininha na cintura do garçom e nenhum toast.
- **O pôster q428** (o turno cheio, com o garçom e o casal) e o q0 com o anel.
- **A engenharia:** 34 camadas, a emenda provada, o ao vivo 480/480 com p95 de 44 setAttribute e as zonas
  calmas com 0 %.

## Decisões para o dono (não são correções)

1. **O ✦ da Sinapse:** terracota (como no pulso hoje) ou o azul do site (#7cb4ff, a ponte que a 2ª crítica
   da Sinapse propôs para o cartão dela)? Seja qual for, o mesmo ✦ nos dois filmes. O jeito barato de decidir
   é mostrar q222 do pulso e q248 da Sinapse com cada versão.
2. **O pôster do modo parado:** q428 (o painel cheio). O q0 (só o coração) fica como primeiro quadro do ao
   vivo.
