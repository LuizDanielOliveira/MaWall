# Segunda crítica independente: "A Sinapse liga os pontos" (#sinapse, fundo escuro)

16/10/2026. Sou um crítico de fora: não fiz este filme e não alterei nenhum arquivo dele. Este arquivo é a única
coisa que gravei no repositório. A régua é a mesma da primeira crítica: o filme do login aprovado pelo dono
(`art/login-motion-flat/review/keyframes.png`) e o padrão de estúdio (Mioe, Buck, Oddfellows).

**Versão julgada:**

- `film.js` das 18:39, `cenas.mjs` das 18:36, `cartao.mjs` das 18:12 e `pessoa.mjs` das 18:10;
- `render/frames` e `render/preview.mp4` das 18:37;
- `render/validate/report.json` das 18:43.

O `film.js` é 2 minutos mais novo que os quadros. Pelo `NOTAS.md` (iteração D), a última mudança foi o rótulo de
um quadro-chave (q236 → q248). O validate das 18:43 rodou sobre o `film.js` atual e deu PASS, com 480 de 480
quadros iguais no ao vivo. Não refiz o render.

---

## Nota: **8,0 / 10** (a 1ª crítica deu 6,0)

## Veredito: **mostrar ao dono**, depois de uma correção barata (E1: a maquininha do garçom)

A E1 se confere em três quadros e não precisa de outra crítica.

O filme mudou de patamar. Agora ele tem:

- um gesto próprio na página: os sinais **montam** a marca, o inverso do login;
- uma história com causa, evidência e escolha;
- um cartão que lê sozinho no desktop;
- um fim calmo que fecha o laço.

O pôster com o ponto sozinho é o quadro parado mais elegante da família.

Sobra uma quebra de regra do dono que é só de imagem: no tamanho real, a maquininha do garçom lê como celular.
Sobra também um defeito de forma, que eu não cobro antes do dono: a maior transição do filme, o cartão acendendo
e apagando, é um dissolve que passa por um cinza chapado.

| Eixo | 1ª crítica | Agora |
|---|---|---|
| acabamento | 8 | 8,5 |
| noite (paleta, contraste) | 7,5 | 8,5 |
| leitura da história | 5 | 8 |
| encanto (montagem, gesto) | 4,5 | 7,5 |
| ritmo | 5 | 7,5 |
| diferença na página | 4 | 8,5 |
| regras do dono | — | 7 (a maquininha) |

---

## O que olhei e o que medi

- **Li:**
  - `BRIEF.md`, `00-secoes.md`, `login-motion-flat/01-estilo.md` e `style-noturno.js`;
  - `CRITICA.md`, `01-storyboard.md` e `NOTAS.md` (inclusive a "Rodada da crítica");
  - `film.js` inteiro e `cartao.mjs` inteiro;
  - em `cenas.mjs`: o Salão, a maquininha do garçom e a do caixa, os potes e `COR_GENTE`;
  - em `pessoa.mjs`: `POSES` e o mecanismo de segurar objetos;
  - no site (`siteMaWall`, `origin/main`, por `git show`, sem checkout): a seção `id="sinapse"` inteira (cabeça,
    mascote, `.ia-bar` e o painel `.ia` com o cenário "grelha 108 %, Rafa encerra o turno, realoque Julia") e o
    cabeçalho de `assets/css/parts/40-sinapse.css`;
  - `pulso/CRITICA.md`, `canais/CRITICA.md` e `canais/CRITICA-2.md`, que ficou pronta durante esta crítica;
  - a maquininha do canais, em `canais/art/cenas.mjs:65–94`.
- **Olhei:**
  - `keyframes.png` do login;
  - `render/folha.png` e `render/poster/poster.png`;
  - os compostos `render/secao/`: q0, q176 e q300 em 1440×900, e q0, q176 e q300 em 390×844 a 2×.
- **Extraí do MP4** com o FFmpeg, para `…/scratchpad/critica2-sinapse/` (fora do repositório):
  - **1 quadro a cada 10** no filme inteiro (`sheet10_0..2.png`);
  - **amostras densas:**
    - na montagem: o 1º sintoma, q28–62 (`mont1.png`); a volta e a causa, q118–180 a cada 4–6 (`mont2.png`);
      a volta a 1×, q121–149 (`volta.png`);
    - na abertura do cartão: q180–232 a cada 3 (`abre.png`) e q182–190 quadro a quadro a 1× (`abre2.png`);
    - no toque: q294–340 (`toque.png`);
    - na saída: q380–479 (`saida.png`) e as portas, q444–464 (`afunda.png`);
  - **recortes a 2×:**
    - o garçom em q0–460 (`garcom.png`);
    - a maquininha do garçom ao lado da do caixa, a 4× (`maq_comparacao.png`);
    - o garçom e o cartão no composto de 1440×900, a 2× e a 3× (`sec1440_garcom_2x.png`, `sec1440_cartao_3x.png`);
    - o pote em q0–470 (`pote.png`);
    - o gerente e o cozinheiro (`gerente.png`, `cozinheiro.png`);
  - **o celular:** o cartão a 3× (`mob_q300_3x.png`) e os três compostos lado a lado (`mob_tres.png`).
- **Medi:**
  - a energia por segundo dos dois filmes com o `review/energy.mjs` sem mudança;
  - a mesma métrica na janela visível de cada um (`energia-janela.mjs`);
  - a mesma métrica por região do quadro (`energia-regiao.mjs`): a rua, o palco do cartão, o centro com as portas;
  - o contraste das teclas da maquininha do garçom.

---

## Energia: o mesmo `review/energy.mjs` nos dois filmes

A métrica é a fração de pixels com Δluma > 6 entre quadros vizinhos, a 360 px de largura, somada por segundo.

Na página, a Sinapse aparece quase inteira (1436 × 900 de 1440 × 900), e a janela visível dela mede o mesmo:
246,2, com o mesmo perfil. O login aparece pela janela 1150 × 810 do master quadrado, por isso a tabela traz as
duas colunas do login.

| Segundo | Sinapse, 1ª versão | **Sinapse, agora** | Login, quadro inteiro | Login, janela do herói | O que acontece agora na Sinapse |
|---|---|---|---|---|---|
| 0 | 2,3 | 4,5 | 2,6 | 5,8 | pôster; o ponto respira; a rua arranca (q16–32) |
| 1 | 8,1 | **15,1** | **83,0** | **181,0** | sintoma 1: a mão, o pulso, o 1º L viaja (q46–60) |
| 2 | 7,5 | 12,9 | 9,6 | 21,3 | sintoma 2: o KDS atrasa, o 2º L |
| 3 | 8,4 | 10,6 | 3,1 | 6,7 | sintoma 3: a moto freia (q90–104), o 3º L |
| 4 | 10,9 | **2,2** | 4,1 | 8,6 | a volta desenha o anel (q120–138); a linha sai até o Caixa (q138–150) |
| 5 | 4,3 | 13,7 | 4,7 | 10,2 | a faísca acha o pote; o 4º L entra; a marca fecha (q172) |
| 6 | 7,5 | **44,0** | 5,4 | 11,8 | o ponto desce, a mira, o cartão abre escuro, os selos entram |
| 7 | 19,2 | **71,8** | 4,5 | 9,3 | o cartão acende (q204–222); a hipótese, a ação |
| 8 | 2,3 | 1,8 | 4,7 | 10,3 | o gráfico se desenha |
| 9 | 1,2 | 1,4 | 5,8 | 13,3 | leitura; o braço sobe (q298) |
| 10 | 2,3 | 3,2 | 4,8 | 10,3 | o toque (q314) e a escolha (q316–330) |
| 11 | 7,8 | 8,4 | 4,1 | 9,0 | o pote enche (q332), a cozinha limpa (q346) |
| 12 | 17,7 | 8,8 | 13,2 | 28,0 | a mesa recebe (q364), a moto sai (q374) |
| 13 | 31,6 | 18,1 | 8,2 | 18,2 | os ✓ saem juntos, a luz baixa, o cartão fecha |
| 14 | 10,2 | 19,7 | **87,0** | **192,1** | a mira; os colchetes voltam às portas; o anel se apaga; a moto para |
| 15 | 0,3 | 4,9 | 3,9 | 8,2 | os colchetes afundam nas portas; pôster |
| **Total** | 141,6 | **241,1** | 248,7 | 544,1 | |

Outros números (Sinapse na janela × login na janela do herói):

| Medida | Sinapse | Login |
|---|---|---|
| mediana por quadro | 0,270 % | 0,304 % |
| quadros abaixo de 0,2 % | 212 | 155 |
| pico por quadro | 5,65 % (q205, o cartão) | 10,67 % |

**A energia por região**, em fração do quadro inteiro:

- **2º segundo:** a rua dá 6,6 dos 15,1, e o centro com as portas (onde viajam os L) dá 5,4.
- **7º e 8º segundos:** o palco do cartão dá 41,4 dos 44,0 e 71,1 dos 71,8, ou seja, quase tudo.

### O 2º segundo em 15,1 (meta ≥ 25): é número, não é problema para o olho

1. **O gesto existe e é o mais saliente do quadro.** A métrica conta área com Δluma > 6 e não pesa o contraste.
   Um L terracota sobre #171719, viajando 200 px na diagonal e engrossando de 3 para 8, é a coisa mais forte que
   se move na tela, mesmo com pouca área.
2. **O arco deste filme é outro, e está certo.** O login explode no começo porque "a marca vira o sistema". Aqui
   a frase é "o turno deixa sinais": os sinais se acumulam, um por segundo, e o clímax é a marca se formando e
   se abrindo no cartão (6–8 s). Uma explosão no 2º segundo contradiria a história.
3. **O problema real de ritmo está no 5º segundo, não no 2º.** A volta do anel e a linha que sai para achar a
   causa formam o momento "liga os pontos", e ele é o tempo mais quieto da primeira metade (2,2). O conceito do
   filme é o lance com menos ênfase (D2).

### O cartão acendendo, o maior evento (44 e 72): é real e é de propósito; o defeito é de forma, não de dose

- É uma rampa linear de 18 q, com no máximo 5,65 % do quadro mudando por quadro. Não é um flash.
- Na tela, o cartão mede 256 px CSS, cerca de metade da área que a montagem do login move.
- O olho vai para lá, e deve ir: é o produto.

**O que não está no nível do login é a forma.** A transição é um dissolve, e no meio dele o cartão fica num cinza
morno chapado (#8d8985 em q213, `abre.png`), que lê como "painel desabilitado". A saída repete o efeito em
40 q (q378–418): durante quase 1 s (q388–410), o cartão é um cinza com o conteúdo fantasma (`saida.png`). No
login, toda transição é um gesto gráfico (dobradiça, deslize, varredura); aqui, a maior transição é um fade
(D1, que ainda baixa a energia).

---

## As correções da 1ª crítica, item por item

| Correção | Feito? | Evidência |
|---|---|---|
| **E1** · o garçom só com a maquininha | **Parcial** | Ver abaixo da tabela. |
| **E2** · a hipótese com causa | **Sim** | Ver abaixo da tabela. |
| **E3** · o toque escolhe | **Sim** | Em `toque.png` (q300 × q326) e no `sheet10_2.png` (q366), o "sem ação" vai a 25 % e o "com ação" engrossa de 3,5 para 4,75. O ✓ entra no ladrilho da ação (q318–324). O "agora" anda pela linha sálvia (q332–374). O relógio fica na ponta vermelha e o ✓ na verde, e o relógio do eixo saiu. |
| **E4** · a montagem própria | **Sim no gesto.** A meta numérica (15,1 contra 25) não foi batida, e eu não a cobro (ver acima). | Em q0 há só o ponto. Cada linha traz o seu L (q44–60, q74–90 e q104–120; o 4º em q158–172; `mont1.png`, `mont2.png`). O anel se desenha na volta (q120–138) e fecha com o 4º L. A marca cheia aparece uma vez (q172–~181). No fim, os colchetes voltam às portas (q426–462). O validate dá PASS (26 quadros parados, emenda com 0 nível). |
| **E5** · o cartão sem clarão | **Sim** | O cartão abre escuro (q186–198), e os 4 selos entram nele assim (q196–213). A luz chega já com conteúdo (q204–222, `abre.png`). O branco é #f5f1eb. O maior degrau de luma entre quadros é 5,5 % pela medida do agente, coerente com o meu pico de 5,65 % em q205. Não há cartão claro vazio, nem "aba", nem "botão de gravar": o ponto sobe por trás e só aparece em q416 (`saida.png`). Sobra a forma do dissolve (D1). |
| **E6** · q330–424 calmo | **Sim** | Depois do toque, a energia por segundo é 3,2 / 8,4 / 8,8 / 18,1 / 19,7 / 4,9. O pico do fim fica no gesto final (19,7), não no "acalma" (18,1). Os quatro efeitos da resolução ficam a 14 q (0,47 s) um do outro, e os ✓ saem juntos (q382–394). |
| **E7** · o cozinheiro visível | **Sim** | Cara mostarda e dólmã pedra com os botões escuros (`cozinheiro.png`, q0/q60/q346/q352). Lê a 1×. |

**E1 · o garçom só com a maquininha: parcial**

- **No código, sim:** o `tabletPeito` saiu, entrou a `maquininhaMao` (`cenas.mjs:95–106`) e o garçom não viaja
  mais (q0, q300, q358 e q366 em `garcom.png`).
- **Na imagem, não.** No tamanho da seção, ela lê como **celular**:
  - as teclas são `N.pedra` sobre o corpo `N.papel`, com **1,32 : 1** de contraste: não aparecem
    (`cenas.mjs:103`);
  - falta a fileira de teclas coloridas, que é o que faz a maquininha do caixa ler (`cenas.mjs:418`);
  - a pose `seguraJuntoAoPeito` usa `POSES.peito = { a1: 8, a2: 118 }` (`pessoa.mjs:95`): o antebraço fica em
    pé e o aparelho fica na altura do ombro, ao lado do rosto, que é o gesto de quem olha o celular;
  - o aparelho mede 13 × 23 px no master.
- No pôster e no composto de 1440×900, a imagem é "um garçom olhando o celular ao lado da mesa"
  (`maq_comparacao.png`, `sec1440_garcom_2x.png`).
- A crítica do pulso achou o mesmo defeito no filme dela (é a E1 de lá). O canais resolveu com uma Smart de
  1,0 × 1,5 cabeça, com a bobina e as teclas de cor.
- → É a **E1 restante**.

**E2 · a hipótese com causa: sim**

- Três sintomas no sentido horário (q30, q60, q90).
- A causa é achada pela linha que **sai** do anel (q138–150) e pela faísca que segue até o pote (q150–156), que
  acende o pulso e a etiqueta terracota.
- O pote vinha esvaziando desde q30 (`pote.png`: 72 % em q0, 16 % em q126).
- O cartão (q222–250) mostra o mini-mapa 2×2 com os mesmos glifos, as três linhas convergindo no selo do
  estoque, que ganha um anel, e uma ação só [pote ↑].
- A resolução segue a ordem causal, a cada 14 q: o pote (q332), o KDS (q346), a mesa (q364) e a moto (q374).
- O teste com 3 pessoas que a 1ª crítica pediu não foi feito. Não bloqueio por isso (D8).

**As desejáveis da 1ª crítica:**

| Item | Feito? | Observação |
|---|---|---|
| D1 · o garçom parado | sim | ele não viaja; pousa o prato com a mão de lá |
| D2 · o tablet do gerente | sim | na mão da frente, aceso (`gerente.png`) |
| D3 · o anel a 0,38 | sim | a mira (q416–426) agora tem anel |
| D4 · o celular | sim nos números | pulso r 18, faísca r 7, linha 2,5 a 0,65, selos de 24 px; não basta para os glifos do cartão (pergunta 7) |
| D5 · a leitura antes do toque | sim | 0,67 s (q294 → q314) |
| D6 · a assimetria da periferia | não | já não importa: o centro deixou de ser emblema |

### A troca da volta dos L pelos colchetes finos: funciona

O agente trocou a volta dos L cheios pelos colchetes finos voltando às portas, para manter o fim abaixo de 20.
**A troca funciona, e para este filme é mais certa que a volta literal do login.**

- **"Cada painel volta para o seu L" não tem sentido aqui.** No login, os L puxam os painéis. Aqui as janelas
  sempre estiveram lá, e o que os L fizeram foi **chegar pelas linhas**. A volta que tem sentido é a mesma: as
  linhas os levam de volta, pelas mesmas diagonais. Os colchetes fazem isso, e as linhas recolhem atrás deles
  (`afunda.png`).
- **A mira segura um respiro antes de soltar.** A mira (os 4 colchetes, o anel fraco e o ponto, q416–426) é a
  imagem mais bonita do filme.
- **O fim lê como "soltar".** A moldura se abre para fora e se dissolve nas portas.
- **O que se perde é a rima de peso:**
  - os L chegam cheios (k 3 → 8) e saem finos (k 2 → 3), então a saída parece a chegada "sem a marca";
  - a marca cheia não volta no fim.

  O conserto é barato (D4) e cabe no orçamento de energia: o teto de 20 da 1ª crítica existia para o "acalma"
  deixar de ser o segundo mais agitado. Isso está cumprido, e a desmontagem é o lugar certo do pico.

---

## As perguntas

### 2. A história com causa lê em 3 segundos de olhar?

**Numa volta do laço, sim. Em 3 s, lê o capítulo que estiver na tela, e o capítulo mais provável lê sozinho.**

- **Numa volta**, quem assiste vê três coisas acenderem em três cenas diferentes, cada uma com o seu glifo. Vê
  uma quarta acender **no sentido contrário** (a linha sai, não chega), e depois o cartão:
  - a evidência: os 4 selos;
  - a hipótese: 3 linhas que convergem num selo com anel;
  - uma ação: o pote com a seta;
  - o efeito: "sem ação" sobe, "com ação" desce.

  Uma pessoa toca, o futuro bom é escolhido, e os efeitos voltam na ordem da causa. É o que a seção promete
  ("organiza os sinais, apresenta uma hipótese, mostra o efeito antes; a equipe vê a evidência e decide").
- **Em 3 s ao acaso:** o cartão fica na tela de q186 a q418, quase metade do laço, e lê sozinho no desktop
  (`sec1440_cartao_3x.png`). As cores dele têm a mesma semântica do painel do site: pressão em mostarda e
  vermelho, desfecho melhor em sálvia, "Sem ação × Com ação".
- **Ponto fraco: a diferença entre "4º sintoma" e "a causa" é contada quase só pelo cartão.**
  - Na cena, o pulso da causa é igual ao dos sintomas: disco mostarda, os mesmos anéis.
  - A única diferença é o sentido da linha, e a faísca que o carrega tem r 7.
  - No celular, a linha que sai some (0,7 px CSS), e a causa lê como "mais um alerta" (D2).
  - O "agora" que anda pela linha sálvia tem r 5: lê no desktop e some no celular.

### 3. A montagem própria tem força e gesto próprios?

**Tem. É o gesto mais original da família.**

- **O ponto sozinho no pôster** (`poster.png`) é o quadro parado mais elegante dos cinco filmes no escuro: promete
  sem contar, e é o único pôster que é um ponto solto.
  - **Na página, um cuidado:** o pulso vai deixar no centro só o coração (o ponto e o anel; E3 da crítica dele).
  - Para a Sinapse continuar a única "semente", o anel do pulso tem de aparecer no pôster dele, e o pôster da
    Sinapse tem de continuar sem anel, como está.
- **Os L chegando pelas linhas são o inverso do login.** No login, a marca se abre e vira o sistema; aqui, os
  sinais montam a marca.
  - Isso é diferente do canais, onde a marca fica inteira e a rede brota dela (`canais/CRITICA-2.md`), e do
    pulso, onde os L ficam presos nos cantos de fora do cata-vento.
  - A 2ª crítica do canais resumiu bem a página: "no login a marca abre, na Sinapse ela se forma, no canais ela
    trabalha". Concordo.
  - O detalhe que faz o gesto: o L nasce na porta com espessura 3, chega com 8 (`lState`, `film.js:361–381`), e
    a linha se desenha atrás dele. Lê como "a linha o traz".
- **Dois quadros novos que nenhum outro filme tem:**
  - o ponto que **atravessa o anel** e cai para virar o botão (q184–187, `abre2.png`);
  - a mira (q416–426).
- **A marca cheia por ~0,3–0,4 s é curta, mas funciona**, porque ela está quase montada há 2 s: três L e o anel
  aparecem desde q120. Duas ressalvas:
  1. o instante em que ela completa é dividido com o acorde dos 4 pulsos na periferia (q172–192), e o olho é
     puxado para fora justo quando o centro fecha;
  2. a marca se transforma logo: o ponto desce em q180 e os L afinam em q182.

  Segurar mais 6 q (D3) não custa nada: q240–300 tem folga (1,8 e 1,4 de energia).
- **A sugestão da 2ª crítica do canais (a marca da Sinapse em escala ≤ 6, para não ganhar do funil): não adoto.**
  - A marca cheia existe 0,3–0,4 s por volta, em outra seção (1438 px abaixo, em 1440×900), e só um filme
    toca por vez.
  - Diminuí-la enfraqueceria a chegada dos L, que é o gesto deste filme.

### 4. As regras do dono

- **Na mesa, o garçom leva só a maquininha: parcial.** Cumprida no código, quebrada na imagem (E1).
- **Nada de toast nem de cartão flutuante empilhado: cumprida.**
  - O cartão nasce da marca, fica emoldurado pelos colchetes dela, não sai do lugar, é um só e fecha de volta
    na marca (q408–420). É a tela do produto, não uma notificação: não entra pela borda, não empilha e não cobre
    nenhuma cena.
  - Os selos ficam presos aos elementos: o do KDS no monitor, o do pote em cima do pote, o da moto em cima do
    capacete. Saem juntos.
  - **A única coisa que flutua:** o ✓ do salão. Ele fica no ar onde estava a mão do cliente, no ponto (450, 246),
    por ~0,6 s depois que a mão desce (q372–394). Fica 44 px acima da plaquinha da mesa, que está no mesmo x
    (`cenas.mjs:40` e `:48`). Desejável D5: pousá-lo na plaquinha.

### 5. A lógica de restaurante e de produto

- **O que está certo:**
  - A cadeia estoque → grelha → prato → mesa e moto é plausível. É um caso real de "ligar os pontos": o sinal
    do estoque não parece ter relação com a mesa que espera.
  - A ação é uma só e explica os três sintomas.
  - A decisão é humana: o gerente, com o tablet aceso, toca o ✓.
  - A resolução segue a causa.
  - O gráfico diz "projeção", com a mesma semântica do painel do site.
- **A moto não conta a espera certa.**
  - Ela anda de q16 a q90, freia e para com o ‖ em q90–104.
  - O mini-mapa das entregas deixa o marcador no meio da rota o filme inteiro (`ENTREGA_MAPA.marcador` em
    (72, 72), `cenas.mjs:625`).
  - Lê como "parada na rua". Falta de insumo não para uma moto que já está na rua; para a causa explicar a
    parada, ela tem de ler "esperando o pedido na loja" (D6).
- **O prato aparece de trás do garçom** (q350–358). Aceito: é a abstração de 16 s.
- **O cliente fica com o braço erguido de q40 a q362 (11 s).** Como estado ("esperando"), funciona e lê em
  qualquer quadro parado. Eu manteria.
- **O cenário é diferente do painel do site.** Lá: grelha a 108 %, Rafa encerra o turno, "realoque Julia".
  Aqui: estoque.
  - Não é problema se o filme substituir o `.ia` (fase 2).
  - Se o dono quiser o painel clicável ao lado do filme, a ação pode virar [pessoa → fogo], como a 1ª crítica
    ofereceu, e os dois contam o mesmo caso.

### 6. A qualidade de arte contra o login, na versão noturna

- **Contraste.** O método da paridade continua.
  - Os números medidos pelo agente batem com o que eu vejo: traço creme × janelas 9,7–14 : 1; moldura
    3,74 : 1; pulso 4,1–7,5 : 1; cartão 15,9 : 1.
  - O anel fraco a 0,38 agora aparece.
  - Os cantos a 0,72 ficam marrons no escuro (2,3 : 1) e salmão sobre o cartão creme. É a regra da marca, e eu
    aceito.
- **Acabamento.** As cenas estão no nível do login:
  - a janela com estrelas, a luminária, o KDS, o cozinheiro;
  - a rua com a lua e os postes;
  - o caixa com os potes e as banquetas.

  O motoboy é o melhor desenho da família. O pôster está no nível do pôster do login, ou acima, num tom
  diferente.
- **Personagens:**
  - o cozinheiro está resolvido;
  - o gerente lê: o braço sobe reto e é duro, mas comunica;
  - o cliente é parado de propósito;
  - o garçom é o ponto fraco (E1).
- **Abaixo do login:** os dois dissolves do cartão (D1). O resto do filme fala a gramática do login: L que viaja,
  linha que se desenha, ponto que cai, anel que varre.

### 7. O celular (390×844, escala 0,292, caixa de 350 × 262,5)

**Lê o suficiente, no limite do que o herói aceitou (0,313).** Ver `mob_tres.png` e `mob_q300_3x.png`.

- **Lê:**
  - o pôster;
  - a marca (q176);
  - os pulsos nas cenas: discos coloridos de ~10 px com glifo, numa tela retina;
  - o cartão como estrutura e cor: "4 pontos ligados → pote", "vermelho tracejado sobe, verde desce".
- **Não lê:**
  - os glifos dos selos do cartão (24 px → 7 px CSS);
  - o "agora" (r 5 → 1,5 px);
  - a linha que sai para achar a causa (2,5 → 0,7 px);
  - as faíscas (r 7 → 2 px).
- **Se a fase 2 quiser mais, o ganho barato está na caixa, não na arte.** Uma caixa 1:1 no celular (350 × 350,
  cover) mostra x 270–1170 na escala 0,389 (+33 %).
  - Cabem os 4 sinais (x 344–1117), o cartão, o garçom e o gerente.
  - Perdem-se a borda esquerda do Salão (metade da janela com estrelas), a lua e o poste da direita.
  - É decisão da integração (D7).

### 8. A Sinapse é o ✦ e o azul no site, e terracota no filme

**O fato.** O CSS da seção declara a Sinapse "com o azul da Sinapse como único acento" (cabeçalho de
`40-sinapse.css`). O site mostra a Sinapse em três lugares:

- o mascote azul (3D, de pelúcia) ao lado do título;
- o ✦ em "✦ Sinapse propõe";
- o `--ai-night` #7cb4ff.

O filme diz que quem liga os pontos é a marca MaWall, em terracota. Lado a lado, o visitante vê um bicho azul no
título e uma marca vermelha fazendo o trabalho.

**A minha recomendação (a decisão é do dono):** manter o filme na paleta da marca e acrescentar **uma ponte só**.

- **A ponte:** o ✦ desenhado como forma, na gramática do filme (estrela de 4 pontas, sem texto), em #7cb4ff.
- **Onde:** num lugar só, no cartão, no momento "Sinapse propõe". Por exemplo, centrado na borda de cima, entre
  os dois colchetes de cima, de q222 a q408.
- **Tamanho:** menos de 0,3 % do quadro.

Por quê:

1. **O conceito do filme é que a marca é o resultado de ligar os pontos.** Pintar de azul a linha ou a volta
   partiria a marca (o anel faz parte dela) e quebraria o "nunca recolorir a marca".
2. **Os quatro filmes são uma família**, com "sem azul" como lei.
3. **O ✦ é o sinal que o site já usa para "Sinapse propõe".** A ponte é de sentido, não de enfeite.

O que eu desaconselho: azul nas linhas, nas faíscas ou na volta do anel.

Jeito barato de decidir: mostrar ao dono o quadro q248 com e sem o ✦ azul.

Isso é separado da cor: o mascote é um render 3D e o filme é chapado. É uma questão de estilo da página, que
nenhuma cor do filme resolve.

---

## Correções essenciais restantes

### E1. A maquininha do garçom tem de ler como maquininha

É regra do dono, é barato, e deixa o filme igual ao canais.

- **Onde:**
  - `cenas.mjs:95–106` (`maquininhaMao`);
  - `cenas.mjs:162` (a pose do garçom);
  - `pessoa.mjs:95` (`POSES.peito`). Ela vale também para o gerente: não mexa em `POSES`, troque a pose só no
    garçom.
- **Como:**
  - Use a mesma Smart do canais em miniatura (`canais/art/cenas.mjs:65–94`):
    - cerca de 1,0 × 1,5 cabeça (20 × 30 px no master; hoje são 13 × 23);
    - o corpo escuro;
    - a **bobina** de papel saindo pelo topo, o sinal que nenhum celular tem;
    - a tela acesa;
    - a **fileira de 3 teclas de cor** (terracota, mostarda e sálvia), como na maquininha do próprio caixa
      (`cenas.mjs:418`).
  - Se houver teclado, as teclas vão em tom claro (`tinta(0.55)` ou `D.pedra`), não em `N.pedra`, que dá
    1,32 : 1.
  - O garçom segura a maquininha **na cintura, não no rosto**. No garçom, troque `seguraJuntoAoPeito: 1` por
    `frente: { a1: 10, a2: 70 }` (o antebraço na altura do avental), como propôs a crítica do pulso. Mantenha o
    `maoSobreObjeto` e confira que a luva não cobre a fileira de cor.
  - Confira o `serve` (q350–372): a mão de lá continua passando por trás do tronco, e o aparelho não pode cobrir
    o prato.
- **Pronto quando:**
  - no composto de 1440×900 (q0 e q300) e no quadro q366, o aparelho mostra a bobina e as teclas de cor e fica
    abaixo do peito;
  - três pessoas de fora dizem "maquininha", e nenhuma diz "celular";
  - o validate continua PASS. A emenda não muda: o garçom é o mesmo em q0 e em q479.

Não vejo outra essencial. Tudo o que vem abaixo melhora o filme, mas nada impede mostrá-lo ao dono.

---

## Desejáveis (em ordem)

**D1. A luz do cartão como varredura, não como dissolve**

- *Onde:*
  - `cartaoSvg` (`film.js:578`);
  - `luzOf` e `papelCartao` (`film.js:388–392`);
  - `T.luz` e `T.apaga` (`film.js:146` e `:176`).
- *Como:*
  - **A entrada:** o creme entra com uma borda reta, de baixo para cima, dentro da silhueta do cartão: um
    `clipPath` com o `cartaoPath`, o vocabulário "limpar dentro da silhueta" de `01-estilo.md` §2.4.4. Leva
    12 q, em `entrar`, como se a luz subisse do botão. Os selos já estão lá e ficam.
  - **A saída:** a borda desce em 14 q, em `sair`, e o conteúdo sai junto com a luz, pelo mesmo recorte.
    Depois, o cartão escuro fecha.
- *O que se ganha:*
  - nenhum quadro de cinza chapado (q213 na entrada; q388–410 na saída);
  - a maior transição vira um gesto gráfico;
  - a energia cai, porque a cada quadro só muda a faixa da borda.
- *Pronto quando:* em nenhum quadro o cartão inteiro fica num cinza intermediário uniforme, e o 8º segundo fica
  bem abaixo de 72.

**D2. Um acento na descoberta**

Hoje o "liga os pontos" é o tempo mais quieto da primeira metade (2,2 no 5º segundo).

- *Como:*
  - 4 a 6 q de quietude depois que a volta fecha os 270° (q138), e só então a linha sai;
  - a faísca da causa passa de r 7 para r 10, com um rastro creme;
  - quando ela chega ao pote, a moldura da janela do Caixa acende por ~10 q (o "achou");
  - o pulso da causa ganha o anel duplo.

  No celular, é isso que separa "a causa" de "mais um alerta".
- *Onde:* `T.sai`; `sinalT("caixa")` (`film.js:190–206`); `linhaSvg` (`film.js:498`); `faisca` (`film.js:420`).

**D3. Segurar a marca cheia mais 6 q**

- Empurre em 6 q `T.chord`, `T.inhale`, `T.drop`, `T.frame` e `T.open` (`film.js:139–144`) e toda a sequência
  do cartão, tirando de q240–300 (1,8 e 1,4 de energia).
- Opcional: atrase o acorde em 4 q, para o centro completar sozinho e os 4 pulsos responderem.

**D4. Os colchetes voltam com um pouco do peso com que os L chegaram**

- Troque `k: lerp(2, 3, v)` por `lerp(2, 5, v)` (`film.js:380`), para a saída rimar com a chegada.
- O último segundo pode passar de 20 (até ~25): a desmontagem é o lugar do pico, e a do login dá 87.

**D5. O ✓ do salão pousa na plaquinha**

- Quando o sinal resolve, o selo desce de (450, 246) até a plaquinha (450, 290,5) e encolhe para dentro do ponto
  de estado, que já fica sálvia em q364–368.
- Assim o feedback fica no próprio elemento.

**D6. A moto espera o pedido; não para na rua.** Duas saídas:

- **(a)** O marcador do mapa das entregas fica no começo da rota (na loja) durante a espera e anda pelo tracejado
  quando a moto sai (q374–388). Na desmontagem, ele volta com um pulo, não deslizando para trás.
- **(b)** Corte a primeira corrida (`T.road.a` e `b`, `film.js:131`). A moto fica parada desde o pôster, com o ‖,
  sai em q374 e para em q428–460 (a próxima coleta).

A saída (a) mantém a vida da rua nos primeiros segundos; a (b) é mais simples.

**D7. O celular (fase 2):** testar a caixa 1:1 (escala 0,389) antes de diminuir qualquer coisa na arte.

**D8. O teste que a 1ª crítica pediu, antes do dono:** mostrar o filme sem som e sem texto a 3 pessoas e ouvir
algo como "achou a causa de três problemas e propôs uma ação". Não bloqueia.

**Nota para a fase 2 (não é defeito do filme):** os compostos ainda mostram as abas do site (Salão / Cozinha /
Delivery) e a nota "Cenário de exemplo" em cima do filme. Se o filme ocupar o lugar do `.ia`, esses controles
saem ou ganham outro papel.

---

## O que manter, custe o que custar

- **A montagem:**
  - o pôster com o ponto sozinho;
  - os L trazidos pelas linhas, engrossando de 3 para 8: é o gesto do filme;
  - o ponto que atravessa o anel e cai para virar o botão (q184–187);
  - a mira (q416–426) e os colchetes voltando pelas mesmas diagonais até as portas.
- **O cartão:**
  - abre escuro e acende, com os selos chegando cada um pela quina do seu bloco;
  - o creme #f5f1eb, nunca mais claro que a página;
  - o conteúdo: o mini-mapa com a convergência na causa, uma ação só, o gráfico com o relógio e o ✓ nas pontas;
  - a semântica de cor igual à do painel do site.
- **A decisão:**
  - o toque que escolhe o futuro e o "agora" andando pela linha sálvia;
  - a resolução em ordem causal, a cada 14 q, com os ✓ saindo juntos.
- **A arte:**
  - a paleta noturna com paridade de contraste;
  - as telas acesas na paleta do dia;
  - as cenas da noite e o motoboy;
  - o cozinheiro como está.
- **O técnico:** o contrato do ao vivo (validate PASS, 480 de 480 quadros iguais, zonas calmas com 0 %) e a
  emenda.
