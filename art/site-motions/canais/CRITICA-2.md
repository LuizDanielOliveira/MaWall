# Segunda crítica — "Todos os canais, um padrão" (#canais), 16/10/2026

Crítico independente, padrão de estúdio (Mioe, Buck, Oddfellows). Não fiz este filme e não alterei
nenhum arquivo dele. A régua é o filme do login aprovado pelo dono.

## Nota: **8,0 / 10** (a 1ª crítica deu 6)

## Veredito: **mostrar ao dono.**

As seis essenciais da 1ª crítica foram resolvidas, e quatro delas foram além do pedido.

- A tradução virou **o acontecimento do filme**: o ponto abre um palco, os cantos fecham como prensa, o
  anel lê na cor do canal e escreve em terracota, e o cartão abre pela dobradiça.
- O ritmo acelera de verdade.
- A cozinha agora libera a vaga **antes** de o pedido chegar.
- O clímax das 4 comandas mostarda é o quadro mais claro da página inteira para a frase da seção.

O que falta é desejável e não muda a ideia. O ponto que eu levaria ao dono como pergunta, e não como
defeito, é o canal D: o filme mostra "Telefone", e o site fala em "caixa" (D3).

---

## O que olhei e o que medi

- **Li:**
  - `BRIEF.md`, `00-secoes.md` e `login-motion-flat/01-estilo.md`;
  - `CRITICA.md`, `01-storyboard.md`, `NOTAS.md` (inclusive a autocrítica);
  - de `film.js`: `PEDIDOS`, `PORTA`, `POSTER`, `START_FRAME` e a escala da marca;
  - os índices de `art/cenas.mjs`;
  - o texto da `#canais` no site (`git show origin/main:index.html`): os canais, a fila e a letra miúda;
  - a ordem das seções: herói, manifesto, jornada, visão, sinapse, canais;
  - para julgar a página, `pulso/CRITICA.md` e `sinapse/CRITICA.md`.
- **Olhei:**
  - `render/folha.png`, `render/poster/` (q402) e os stills;
  - os compostos de `render/secao/` nos 5 tamanhos (as folhas q0, q140 e q402, com 1440×900 e 390×844 em
    tamanho cheio);
  - como régua, `login-motion-flat/review/keyframes.png` e o `preview.mp4` do login.
- **Quadros extraídos do `preview.mp4`** (tudo em `scratchpad/critica2/canais/`):
  - 1 a cada 10, no filme inteiro;
  - montagem q12–87 e desmontagem q406–475, de 3 em 3;
  - a 1ª prensa q120–166 e a 2ª q210–246, de 2 em 2, ampliadas;
  - a prensa dupla q290–344 de 2 em 2, e a porta do palco q270–329 **quadro a quadro**;
  - o KDS (a vaga 1 em q92–188 e as vagas 3 e 4 em q326–386);
  - o clímax q354–416;
  - recortes ampliados do Salão, do Site, do Delivery, do Telefone, do Passe e da Chapa.
- **No tamanho real:** o celular a 0,324, na caixa de 350 × 263, a 1× e a 2×, nos quadros q0, q104, q140,
  q180, q316 e q402.
- **Folha lado a lado** com o login e a jornada, o pedido da 1ª crítica:
  `art/site-motions/_comparativo/lado-a-lado.png` (cópia no scratchpad).

### Energia de movimento

Fração dos pixels que mudam (Δluma > 6) entre quadros vizinhos, somada por segundo.

- **Quadro inteiro:** `art/login-motion-flat/review/energy.mjs`, rodado por mim.
- **Janela visível:** o mesmo critério, só no que a página mostra:
  - login: x 230–1380, y 270–1080, a janela do herói;
  - jornada: y 9–1071;
  - canais: y 62–748, a caixa de 2,1:1 do desktop.

  O script é `scratchpad/critica2/energy-win.mjs`.

**Quadro inteiro**

| Filme | s0 | s1 | s2 | s3 | s4 | s5 | s6 | s7 | s8 | s9 | s10 | s11 | s12 | s13 | s14 | s15 | Total |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Login (aprovado) | 2,6 | **83,0** | 9,6 | 3,1 | 4,1 | 4,7 | 5,4 | 4,5 | 4,7 | 5,8 | 4,8 | 4,1 | 13,2 | 8,2 | **87,0** | 3,9 | 249 |
| Jornada | 42,0 | **82,5** | 8,4 | 16,3 | 4,2 | 4,9 | 11,2 | 16,2 | 4,9 | 17,0 | 6,0 | 19,3 | 17,4 | 12,3 | 55,3 | **74,6** | 393 |
| **Canais** | 5,3 | **84,9** | 44,7 | 10,4 | 10,6 | 9,1 | 15,5 | 12,1 | 12,6 | 21,6 | 18,3 | 13,0 | 21,1 | 32,1 | **90,5** | 23,0 | 425 |
| Canais, 1ª versão (da 1ª crítica) | 2,2 | 6,2 | 31,0 | 18,3 | 5,0 | 9,0 | 38,6 | 11,0 | 8,1 | 34,4 | 39,4 | 26,9 | 13,6 | 14,4 | 6,3 | 0,0 | — |

**Janela visível**

| Filme | s0 | s1 | s2 | s3 | s4 | s5 | s6 | s7 | s8 | s9 | s10 | s11 | s12 | s13 | s14 | s15 | Total |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Login | 5,8 | **181,0** | 21,3 | 6,7 | 8,6 | 10,2 | 11,8 | 9,3 | 10,3 | 13,3 | 10,3 | 9,0 | 28,0 | 18,2 | **192,1** | 8,2 | 544 |
| Jornada | 43,4 | **84,9** | 8,3 | 16,3 | 4,2 | 5,0 | 11,5 | 16,4 | 5,0 | 17,4 | 5,9 | 19,4 | 17,6 | 12,5 | 57,2 | **76,4** | 401 |
| **Canais** | 6,5 | **99,8** | 52,7 | 12,4 | 12,7 | 11,0 | 18,9 | 14,2 | 15,2 | 25,8 | 21,8 | 15,6 | 25,7 | **39,3** | **106,7** | 26,7 | 505 |

**Leitura**

| Filme | Mediana do miolo (s3–s12), quadro inteiro | Mediana do miolo, janela visível | Montagem ÷ mediana | Desmontagem ÷ mediana |
|---|---|---|---|---|
| Login | 4,7 | 10,3 | **17,7×** | **18,7×** |
| Jornada | 13,7 | 13,9 | 6,1× | 5,5× |
| Canais | 12,8 | 15,4 | 6,5× | 6,9× |

- **A forma da curva agora é a do login.** Há um pico na montagem (s1) e outro na desmontagem (s14). O
  clímax (s13: 32,1, e 39,3 na janela visível) é maior que qualquer chegada, cujo máximo é 21,6 (25,8 na
  janela).
- As chegadas caíram de 31–39 para 15,5 / 21,6 / 18,3. A meta era ≤ 22, e está cumprida.
- **O que ainda separa do login é o contraste.** Na parte visível, a montagem do login é cerca de 1,8×
  mais forte (181 contra 100), e o miolo do canais é cerca de 1,5× mais agitado. O login "respira"; o
  canais trabalha o tempo todo. Faz sentido para um filme de fluxo (4 pedidos em 10 s) e não reprova
  (D5, D6).
- **Trechos parados de 6 q ou mais:** q0–14 e q464–479, a emenda, com 31 q (o login tem 30).

---

## A primeira crítica, item por item

| Item | Resolvido? | Evidência |
|---|---|---|
| **E1 Batidas separadas, causa no sentido certo** | **Sim** | Durante a corrida da ficha redonda saem o selo sálvia e o sino, e a comanda enrola para cima (q96–108). A vaga fica **tracejada esperando** (q108–170). O KDS fica parado durante toda a prensa (q128–152). O cartão chega e é impresso na vaga livre (q164–182). O mesmo vale para as outras: a vaga 2 se libera em q182–190 e as vagas 3 e 4 com um "pronto" duplo. Energia das chegadas: 15,5 / 21,6 / 18,3. A esteira saiu, e foi uma boa decisão (veja "Lógica"). |
| **E2 Tradução grande, desenhada e que acelera** | **Sim** | As traduções duram 24, 16, 12 e 10 q. Na 1ª: o palco branco r46 abre em q126; os cantos fecham 19 px e o anel varre em q132–138; a ficha achata em q136–138; o cartão abre pela dobradiça em q140; o chip cai em q142; as barras se desenham em q146–150. O anel lê na cor do canal: sálvia na 2ª (q220–228), mostarda no delivery (q306–308), terracota900 no telefone (q324–326). Depois escreve em terracota. O cartão nasce 1,5× e encolhe na viagem. A bolha polar não existe mais. |
| **E3 Montagem de volta** | **Sim** | Em q0 aparecem a marca, a constelação e as 4 fichas em coluna. Em q24–33 os fios saem das frestas. Em q33–55 as janelas abrem pela dobradiça. Em q60–69 as comandas caem. A desmontagem vem em q414–466. O pôster e o início do ao vivo são q402, como o `START_FRAME` 382 do login. |
| **E4 Sem fila na junção** | **Sim, com ressalva** | Não há mais `espera`. Medi quadro a quadro: a ficha hexagonal desacelera ao chegar à porta do palco (q290–300, curva `mover`), o que lê como chegada. A losango fica quase parada na porta em q314–320 (6 q, 0,2 s), encostada no canto de baixo à esquerda, enquanto o cartão do delivery sai. Lê como "a próxima", não como gargalo. Ainda há uma sobreposição de 2 q (q321–322) em que a losango entra com o cartão ainda no palco. Aceitável. |
| **E5 Bustos e cozinha no nível do login** | **Sim** | **Telefone** (q244–296): o fone toca no balcão, ela estica o braço, atende, prende no ombro e anota. É a melhor atuação nova do filme. **Maquininha** com cerca de 1 × 1,5 cabeça, e o feedback na própria tela, do vermelho ao ✓ (q72–93). **Passe:** o cozinheiro ergue a mão e bate no sino que está à frente dele (q97–109); causa e efeito. **Chapa:** a frigideira sobe a cada comanda nova (q178–184). **Delivery:** virou o lado do cliente (q240–270). |
| **E6 Clímax como pico** | **Sim** | Em q388–412 as 4 comandas sobem juntas e acendem em mostarda a 75 %. O trilho acende de uma vez, cada chip pulsa com a ficha da mesma cor, e a gerente aponta. A energia vai a 32,1, contra no máximo 21,6 numa chegada. |
| D1 fechar o buraco (chapa) | Sim | Janela da chapa colada ao passe; o cacho deixou de ser haltere. |
| D2 fios em 90°, nós creme, ponto mostarda | Sim | — |
| D3 colchete terracota | Sim | Salão no canto de cima à esquerda; KDS no de cima à direita. |
| D4 delivery sem tablet no restaurante | Sim, com ressalva de leitura | Ver D1 desta crítica. |
| D5 canal D coerente com o site | Parcial | O telefone de mesa virou fone sem fio, mas continua "Telefone" (ver D3). |
| D6 chão no Site e no KDS | Sim | — |
| D7 celular | Sim | Chip a 0,6 e ficha r16. O palco e o cartão leem a 0,324 (q140). |
| D8 convenção do KDS | Sim | A mais antiga fica à esquerda; as vagas seguem o sentido do funil. |
| Revisão com folha lado a lado | Feita | `_comparativo/lado-a-lado.png`. |

---

## As perguntas

### Montagem e desmontagem: têm a força e o gesto próprio do login?

**O gesto é próprio e coerente com a ideia. A força é boa, abaixo da do login.**

- **"A marca tece a rede":**
  - os fios saem das frestas;
  - as fichas descem e sobem o tronco até os seus nós;
  - as janelas abrem a partir dos nós, primeiro como painéis vazios e depois com o conteúdo (o login faz o
    mesmo: em q38 os painéis dele estão vazios);
  - o monitor desce do teto e as comandas caem.
- **A desmontagem é o espelho exato** (q424–466): as comandas sobem, o conteúdo afunda, as janelas fecham
  e os fios recolhem para a marca.
- **Diferença de gesto:** no login a marca se desfaz e vira o sistema; aqui a marca fica inteira e a rede
  brota dela. É o certo para este filme, porque a marca precisa estar lá para a prensa. Mas é um gesto
  menos espetacular.
- A montagem se espalha por cerca de 1,5 s (q24–69). Concentrada em cerca de 1,1 s, chega perto do soco
  do login (D5).

### Leitura em 3 segundos de olhar

**É o filme mais legível dos que vi para a página.** A composição da esquerda para a direita diz a frase
sem movimento:
- à esquerda, quatro lugares diferentes de onde vêm pedidos;
- no meio, a marca;
- à direita, a tela da cozinha com comandas iguais.

Em 3 s o visitante entende: **"pedidos de vários lugares passam pela MaWall e viram a mesma comanda na
cozinha".** O pôster q402, com as 4 comandas mostarda e os chips de cores diferentes, diz "um só padrão,
origem preservada" parado.

### Regras do dono

- **O garçom só com a maquininha: cumprida.** O garçom do Salão segura só a Smart, e a tela dela muda do
  pedido para o ✓ (q72–93). As outras pessoas com aparelho são clientes (o celular do Site e o do
  Delivery) ou a atendente no balcão (o fone), nenhuma na mesa.
- **Sem toast nem cartão flutuante empilhado: cumprida.**
  - O cartão que corre do palco ao KDS é a ficha-token do pedido, como a ficha do login.
  - As comandas moram nas vagas do monitor.
  - Os ✓ ficam no próprio elemento: na Smart, no botão da loja, no botão do app e no selo da comanda
    pronta.

### Lógica de restaurante e de produto (as dúvidas dos próprios agentes)

- **A esteira retirada, com o cartão entrando à esquerda e a comanda impressa longe: aceitável.**
  - O cartão encosta no nó, o nó dá o clique e, **no mesmo quadro**, a vaga tracejada começa a imprimir
    (q338 para a vaga 3, q356 para a vaga 4).
  - A vaga vazia esperando desde a corrida faz a ponte de causa.
  - Num KDS real a comanda aparece onde há lugar na tela, e é isso que se lê.
  - A distância de 200–280 px entre o nó e a vaga 4 é um salto pequeno. Um traço de luz na faixa de cima
    do monitor resolveria (D4).
  - A regra "uma vaga por canal" não é como um KDS ordena, mas ninguém vai ler isso. O que se lê é "a
    pronta sai, a nova entra". E é ela que faz o clímax terminar com uma comanda de cada canal.
- **A micro-espera da ficha na prensa dupla: aceitável.** São 6 q (q314–320) da losango quase parada na
  porta, já com o fio do funil livre atrás dela. Não é a fila na junção que a 1ª crítica condenou. Se
  quiser zero, veja D7.
- **O delivery do cliente em casa lido como "pessoa no celular": em parte, sim.**
  - Na escala da seção, o Site (busto com o celular da loja, 2 × 2 produtos) e o Delivery (sofá, celular
    com faixa mostarda e o mapinha) são **duas mulheres com celular**, uma em cima da outra.
  - O que separa os dois é a casa (sofá, abajur) e o mapinha da rota, que a 0,87 é um borrão de 10 px.
  - Em movimento, a ficha hexagonal mostarda ajuda a ler "outro canal". "Delivery" especificamente ainda
    lê fraco (D1).
- **Fila parada e causa invertida: não encontrei.** A causa invertida da 1ª versão (o pedido novo fazendo
  o velho ficar pronto) acabou: o "pronto" vem do cozinheiro batendo no sino durante a corrida, antes de
  o cartão existir.

### Qualidade de arte contra o login

- **No nível do kit do login:**
  - a atendente do telefone, com uma atuação inteira e legível;
  - o cozinheiro do passe com o sino;
  - a cozinheira da chapa com a coifa;
  - a cliente no sofá, uma cena com charme (o abajur, a mesinha, o quadro);
  - o KDS, limpo, com as comandas de 5 campos.
- **A prensa é o melhor desenho de movimento novo dos quatro filmes:** uma transformação em vocabulário
  da referência (achatar e dobradiça), sem tween de contorno.
- **Abaixo do login:**
  - o celular do Site é grande demais para o busto, cerca de 1,3 cabeça. É estilização, mas destoa da
    Smart, que foi corrigida para a escala real;
  - o cacho ainda é um funil de três blocos, e não o mosaico em volta de um centro do login. É coerente
    com a mensagem.

### Celular (390×844, caixa de 350 × 263)

- A história inteira cabe no recorte x 180–1260, com 12 px de master de folga de cada lado (3,9 px CSS).
- A marca tem 66 px, e o palco e o cartão da prensa leem (q140, q316).
- Na tela 2× os chips das comandas se distinguem: círculo, quadrado, hexágono e losango.
- As barras das comandas viram textura, o que está certo, porque o que se lê é a repetição.
- O clímax mostarda lê de longe.

---

## Correções essenciais restantes

**Nenhuma.**

## Desejáveis (em ordem)

- **D1. O Delivery precisa de uma pista de "entrega", não só de "celular".**
  - Onde: `art/cenas.mjs:214–240` (o celular do app) e `:241` (`delivery`).
  - Como:
    - no mapinha, uma motinho no lugar do pino, ou a sacola térmica no topo da tela do app;
    - depois do "pedir", a motinho anda um passo na rota;
    - se couber, a porta da casa no canto da janela.
  - Meta: na escala da seção, o Delivery não pode ser confundido com o Site.
- **D2. Começar o ao vivo pela abertura, como a jornada.**
  - Hoje `START_FRAME = 402` (`film.js:203`): o filme entra na tela no clímax e **começa a desmontar
    0,4 s depois** (q414). Quem chega à seção vê o cacho se desfazer e se refazer, e a história só
    começa cerca de 5 s depois de o filme aparecer (de q402 ao fim são 78 q; de q0 ao primeiro pedido, em q76,
    são mais 76).
  - O login faz igual, mas lá o visitante fica parado digitando a senha; numa seção que se rola, ele
    passa em poucos segundos.
  - Com `START_FRAME = 0`, a seção recebe o visitante com a marca e as fichas, a rede brotando, e a
    primeira ficha correndo em 3 s.
  - O pôster continua q402 no modo parado. Exportar `abertura.*` como na jornada (`review/posters.mjs`).
  - É decisão da integração, para os quatro filmes juntos (veja "A página inteira").
- **D3. Canal D: perguntar ao dono.**
  - "Telefone · balcão" não existe na lista do site (Salão · Balcão, Site próprio, iFood · Delivery,
    Caixa · Pagamentos em desenho).
  - O parágrafo diz "salão, site próprio, delivery **e caixa**".
  - Se o dono quiser os quatro canais iguais aos do parágrafo, o D vira **balcão/caixa**: um cliente no
    balcão e a atendente registrando o pedido no caixa, sem pagamento, que a letra miúda diz que está "em
    desenho".
  - Se preferir o telefone, como está (a atuação é boa), o texto da seção é que muda na fase 2.
- **D4. O caminho do nó até a vaga.** A faixa de cima do monitor acende do nó até a vaga, em 4–6 q, antes
  da impressão, para as vagas 3 e 4 (q338 e q356). Isso apaga o salto de 200–280 px.
- **D5. Concentrar a montagem.** As janelas abrem em q33–55 e as comandas caem em q60–69. Comprimir para
  cerca de q24–58 sobe o pico na janela visível de 100 para algo perto de 140. O login tem 181.
- **D6. Respiro nas prensas.** A mediana do miolo é 1,5× a do login na parte visível. Durante cada
  prensa, parar a deriva da constelação e o pisca do "ao vivo" do KDS: são dois micro-laços a menos
  enquanto acontece o momento principal.
- **D7. Zerar a micro-espera da losango.** Atrasar 4 q a corrida dela (`PEDIDOS.balcao.parte` de 286
  para cerca de 290, `film.js:146`) ou adiantar 4 q a saída do cartão do delivery, para ela chegar à
  porta com o palco já livre.
- **D8. Integração.** Os compostos de desktop mostram por trás do KDS a sombra do cartão da fila atual do
  site (`.funnel__queue`). Ela tem de sair quando o filme entrar.

## O que manter

- A composição da esquerda para a direita, que diz a frase parada.
- A prensa inteira: o palco branco, os cantos que fecham, o anel que lê na cor do canal e escreve em
  terracota, a ficha que achata, o cartão que abre pela dobradiça.
- A aceleração 24 / 16 / 12 / 10.
- O "pronto" durante a corrida, a vaga tracejada esperando e a impressão de cima para baixo.
- Os rastros: quatro cores entram, uma sai.
- O clímax mostarda com os chips pulsando junto com as fichas.
- A atendente do telefone, o sino no passe e a chapa.
- O garçom só com a Smart.
- A engenharia: 48 camadas, a emenda provada, o ao vivo 480/480.

---

## A página inteira

Os quatro filmes ficam abaixo do herói, nesta ordem: herói (o login), manifesto, jornada, visão (pulso),
sinapse, canais. Em 1440×900, o herói está em y 0, a sinapse em y 8055 e o canais em y 9493, colado nela.

### Onde a marca compacta (os 4 L com o ponto) aparece, medido

| Filme | Quando aparece | Tamanho na tela (1440×900) | O que ela faz |
|---|---|---|---|
| Herói (login) | só na abertura e no fecho, cerca de 2 s por volta. O ao vivo começa no clímax (q382), que mostra a rosca e os colchetes, não a marca compacta | 145 px (272 × 0,532); 85 px no celular | **abre** e vira o sistema |
| Jornada | nunca; só os colchetes nas janelas | — | — |
| Pulso (depois da correção) | nunca; fica só o coração (ponto e anel) | — | — |
| Sinapse (depois da correção) | cerca de 1 s, no clímax, montada pelas linhas dos sinais | cerca de 212 px na escala atual (238 × 0,889) | é **o resultado** de ligar os pontos |
| Canais | os 16 s, no centro | **181 px** (204 × 0,889); 66 px no celular | **trabalha**: vira prensa e traduz |

### Isso cansa?

**Não, com duas condições.** As três aparições fazem três verbos diferentes: no login a marca abre, na
Sinapse ela se forma, no canais ela trabalha. Quem rola a página vê uma ideia evoluir, não um logotipo
repetido. O que cansaria é a mesma marca parada no centro de filmes vizinhos fazendo a mesma coisa. Era o
caso do pulso e da Sinapse antes das correções, e as duas críticas já tiraram isso.

### O canais justifica a marca no centro?

**Sim. É o único dos cinco filmes em que a marca tem função mecânica.**

- Ela é o funil: cada pedido entra por uma fresta e sai pela outra, traduzido.
- O próprio site já usa a marca nesse lugar, no hub da `.funnel__core` com "um padrão só". O filme herda
  o sentido que a seção já tem.
- Sem a marca no centro, a palavra "traduz" do parágrafo não teria corpo.
- **Eu manteria o tamanho.** A prensa precisa dele: a 0,324 do celular, a marca tem 66 px e o palco r46
  ainda lê. Com uma marca menor, a tradução volta a ser o detalhe que a 1ª crítica condenou.

### O que eu mudaria (para a página, não para este filme)

1. **A Sinapse não pode terminar parada na marca cheia.**
   - O pôster dela (modo parado, movimento reduzido, Save-Data) deve ser o restaurante com só o ponto,
     como a crítica dela propõe. Assim, com tudo parado, a marca compacta aparece **só no canais**.
   - A marca que se forma no clímax da Sinapse não deve ser maior que a do canais (escala ≤ 6, cerca de
     181 px), para a vizinha de cima não ganhar do funil.
2. **Uma política de início única para os quatro: o ao vivo começa na abertura de cada filme.**
   - O clímax fica só para o pôster parado. Hoje a jornada começa em q0 e o canais em q402.
   - Começando todos pela abertura, cada seção recebe o visitante com o seu gesto próprio:
     - a jornada, com o livro pop-up da linha;
     - o pulso, com o coração;
     - a Sinapse, com os sinais montando a marca;
     - o canais, com a marca tecendo a rede.

     Quatro aberturas diferentes são o melhor antídoto contra a repetição. Nenhuma seção abre se
     desmontando.
   - No canais, isso é o D2 (uma linha e a exportação de `abertura.*`).
3. **A abertura do canais rima com a do herói** (a marca com a constelação; o storyboard diz "mesmo
   quadro de entrada do login"). Eu aceito a rima: as 4 fichas em coluna e a ausência de gente a
   diferenciam, e ela dura 0,47 s. Só não acrescentaria pessoas ao lado da marca no q0, porque aí seria
   cópia.
4. **Fora da marca, o que mais se repete na página é o garçom com a maquininha e o KDS escuro:** aparecem
   nos cinco filmes. É o produto, e não peço para tirar. Mas isso reforça a regra de cada filme ter o seu
   momento de cor único. O canais tem o seu: as 4 comandas mostarda do clímax não aparecem em nenhum
   outro. A jornada tem o seu: a faixa mostarda e sálvia.
