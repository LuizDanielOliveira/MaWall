# Crítica independente: "O turno no mesmo pulso" (#visao)

16/10/2026. Sou um crítico de fora: não fiz o filme e não alterei nenhum arquivo dele. Este arquivo é a única
coisa que gravei. A régua é o filme do login, que o dono aprovou (`art/login-motion-flat/review/keyframes.png`),
e o padrão de estúdio (Mioe, Buck, Oddfellows). Versão julgada: `film.js` das 17:42, `cenas.mjs` das 17:27 e
`render/preview.mp4` das 17:44.

## O que olhei e o que medi

- **Li:**
  - `BRIEF.md`, `00-secoes.md` e `login-motion-flat/01-estilo.md`;
  - `01-storyboard.md`, `NOTAS.md`, `film.js` inteiro e `cenas.mjs` inteiro;
  - os storyboards de `jornada/` (a versão nova, com "a linha abre o restaurante"), `sinapse/` e `canais/`, e
    as críticas de `sinapse/` e `jornada/`;
  - no site (`siteMaWall`, `origin/main`, sem checkout), o herói, o ticker, o manifesto e a seção `#visao`
    inteira. Dois textos pesam aqui. O herói diz: "MaWall coordena salão, pedidos, cozinha, caixa e delivery
    **no mesmo ritmo**". O cartão atual da Sinapse em `#visao` diz: "Pico em ~40 min. Abra a Mesa 03 e
    reforce a grelha agora".
- **Olhei:**
  - `render/folha.png`, `render/poster/poster.png` e os compostos `render/secao/` (q0 e q264, em 1440×900 e
    390×844);
  - para comparar, `keyframes.png` do login.
- **Quadros do MP4**, extraídos com o FFmpeg para o scratchpad (fora do repositório):
  - 1 a cada 10 no filme inteiro (4 folhas);
  - a abertura (q0–34), com o cubo do gráfico recortado (q16–34);
  - uma batida inteira em quadro cheio (q44–72) e no centro a 1× (q44–66);
  - a esteira do KDS (q58–78);
  - a sequência da Sinapse (q212–318) em quadro cheio, e o salão e o mapa do salão a 2× (q0, 228, 264, 280,
    292, 300 e 330);
  - a entrada dos colchetes na borda do mapa (q258–266);
  - o fechamento (q418–479);
  - recortes a 2× do caixa, da cozinha, da moto, do mapa das entregas e da gerente;
  - o recorte do celular (x 180–1260, 700 px = 350 px CSS a 2×) nos quadros q54, q62, q264 e q300.
- **Não refiz o `validate`.** Confio no PASS do `NOTAS.md` (emenda, contrato, zonas). Nada do que vi o
  contradiz.

### Energia: o mesmo `review/energy.mjs` nos dois filmes

A métrica é a fração de pixels com Δluma > 6 entre quadros vizinhos, a 360 px de largura, somada por segundo.

- **Quadro inteiro:** o `energy.mjs` sem mudança (login em `login-motion-flat/render/frames`, pulso em
  `pulso/render/frames`).
- **Janela visível:** a mesma métrica, só no que aparece na página:
  - no herói, o login aparece pela janela x 230–1380, y 270–1080 (`00-secoes.md`);
  - em `#visao`, o pulso aparece em y 28–782.

  O quadro do login é quadrado e tem muito papel vazio, por isso a janela visível é a comparação justa.

| Segundo | Pulso, quadro inteiro | Login, quadro inteiro | Pulso, janela visível | Login, janela visível | O que acontece no pulso |
|---|---|---|---|---|---|
| 0 | 16,7 | 2,6 | 18,0 | 5,8 | o gráfico rola e zera |
| 1 | 15,5 | **83,0** | 16,7 | **181,0** | 1ª batida (o login: montagem) |
| 2 | 24,2 | 9,6 | 26,0 | 21,3 | resposta da 1ª, 2ª batida |
| 3 | 30,3 | 3,1 | 32,5 | 6,7 | resposta da 2ª |
| 4 | 29,6 | 4,1 | 31,8 | 8,6 | 3ª batida |
| 5 | 16,9 | 4,7 | 18,1 | 10,2 | 4ª batida |
| 6 | 23,1 | 5,4 | 24,8 | 11,8 | 4ª e 5ª |
| 7 | **33,4** | 4,5 | **35,9** | 9,3 | 5ª batida e a mesa C espera (o segundo mais agitado) |
| 8 | 16,2 | 4,7 | 17,4 | 10,3 | **a Sinapse aponta** |
| 9 | 14,8 | 5,8 | 15,9 | 13,3 | o garçom vai |
| 10 | **5,5** | 4,8 | **5,9** | 10,3 | **o ✓ (o desfecho da história, o segundo mais quieto)** |
| 11 | 31,2 | 4,1 | 33,5 | 9,0 | 6ª batida |
| 12 | 30,1 | 13,2 | 32,2 | 28,0 | 7ª |
| 13 | 17,3 | 8,2 | 18,5 | 18,2 | 8ª |
| 14 | 29,2 | **87,0** | 31,3 | **192,1** | 8ª e o garçom volta (o login: desmontagem) |
| 15 | 7,3 | 3,9 | 7,8 | 8,2 | parado |
| **Total** | 341,1 | 248,7 | 366,3 | 544,2 | |

O que a tabela mostra:

- **O login respira; o pulso vibra.** Na janela visível, 68 % da energia do login está em 2 segundos (a
  montagem e a desmontagem, 181 e 192). Os 12 segundos do meio dão em média 13,1 por segundo. O pulso não tem
  nenhum segundo acima de 36: o pico dele é cerca de 2× o seu próprio miolo, e o do login é 17×. No miolo, o
  pulso tem **1,9× a fração do login**.
- **A caixa do pulso é 3,2× maior que a do herói.** Em 1440×900 ela mede 1280 × 670,7, contra 614 × 432,5.
  Somando os dois fatores, **no miolo há cerca de 6× mais área de tela em movimento** que no herói.
- **Repouso:** no miolo do login (q60–420), 70 % dos quadros ficam abaixo de 0,2 % de mudança (253 de 360),
  e há 5 trechos de 20 quadros ou mais assim. No miolo do pulso (q46–440) são 25 % (97 de 394) e **nenhum
  trecho** de 20 quadros calmos. O storyboard promete "~20 q de repouso" por batida, mas a medida dá cerca
  de 10: a rua da moto ainda anda até ~q80 numa batida em q48.
- **O número de 3,2 %.** Não é "ocupação". É o **pico por quadro** da fração de pixels que mudam (Δluma > 6,
  a 360 px, no quadro inteiro), medido na chegada das faíscas (q59, q99, q139…). O `NOTAS.md` compara com
  "1,57 % no login". Esse 1,57 % é o q360 do login, a batida "Pessoas no centro", **o único clímax da história
  do login**. Na janela visível, as batidas de rotina do pulso dão 3,30–3,59 % e o clímax do login dá 3,34 %:
  **cada batida de rotina tem a força do clímax do login, e acontece 8 vezes.**
- **O pico não é o problema; o problema é o resto.**
  - Faltam silêncio e hierarquia. A mediana por quadro é 0,56 %, contra 0,137 % no login (4×).
  - O clímax está invertido. A batida da Sinapse (q248) chega a 1,41 % e soma 23,2 em 40 quadros. As batidas
    de rotina chegam a 3,3–3,6 % e somam 35–39. O desfecho, o ✓ (q300–330), é o segundo mais quieto do filme.
  - **Resposta: sim, é agitado demais**, e agitado do jeito errado.

### Contraste e tamanho no tamanho real

Escala da seção: ×0,87 no desktop (1440×900) e ×0,324 no celular (`00-secoes.md`).

| Peça que precisa ser lida | Contraste | Desktop (px CSS) | Celular (px CSS) |
|---|---|---|---|
| a marca no centro | — | **146–151** (no herói: 140–145) | 55 (no herói: 85) |
| faísca (terracota500 sobre #f3efe7) | 3,34 : 1 | Ø 11,3 | **Ø 4,2** |
| faísca da Sinapse × faísca comum (terracota × terracota500) | **1,38 : 1** | Ø 13 × Ø 11,3 | iguais |
| fio (carvão 40 %) | 2,43 : 1 | 1,3 de espessura | **0,49 (some)** |
| eco (carvão 45 %) | 2,76 : 1 | 1,7 | 0,65 |
| moldura em repouso → acesa | 3,70 → 8,19 : 1 | 1,5 → 2,0 | 0,57 → 0,75 |
| mesa C "esperando" × "ocupada" (terracota500 × terracota) | **1,38 : 1** | ponto Ø 9,7 | Ø 3,6 |
| halo da espera sobre o tampo | 1,58 : 1 | Ø 20 | Ø 7,5 |
| mesa livre (pedra) / paga (sálvia) sobre o tampo | 1,29 / 2,70 : 1 | Ø 9,7 | Ø 3,6 |
| selo ✓ (sálvia800 sobre papel) | 6,59 : 1 | Ø 13,9 | Ø 5,2 |
| medidor mostarda sobre o trilho pedra | **1,49 : 1** | 5,2 de espessura | 1,9 |
| colchetes (terracota / 72 % sobre papel) | 5,02 / 3,19 : 1 | ~82 × 50 | ~30 × 19 |
| cliente visto de cima | — | 19 × 10 | 7 × 4 |
| maquininha na mão do garçom | 12,7 : 1 (tela/corpo) | **9 × 15,5** | **3,4 × 5,8** |

---

## Nota: **5,5 / 10**

## Veredito: **NÃO mostrar ao dono ainda.**

A engenharia é a melhor da família: o contrato do ao vivo, a geometria que faz as quatro faíscas chegarem juntas
"sem truque" e os laços que fecham por construção. A ideia do cata-vento ("o ladrilho de sistema encostado no
centro, a cena na ponta") é boa e nova. Mas o filme ainda não é do nível do login, por cinco motivos que o dono
vê no primeiro play:

1. **Não monta nem desmonta.** Era a lição explícita da primeira rodada. O primeiro acontecimento visível é o
   gráfico da receita **zerando**.
2. **Repete o herói.** É a mesma marca, no mesmo tamanho de tela (148 contra 145 px), no centro de quatro
   estações com fios e uma gerente olhando. O herói já diz "no mesmo ritmo".
3. **Causa invertida.** O coração bate, as faíscas saem, e então o cozinheiro joga a frigideira, a moto
   arranca e o cliente encosta o cartão. A imagem diz "o sistema manda e o restaurante obedece".
4. **Ritmo plano e clímax invertido.** São 8 batidas iguais com a força do clímax do login, e a Sinapse é a
   batida mais fraca.
5. **A regra do dono quebra na imagem.** No código, o garçom leva só a maquininha. Na tela, ele segura um
   retângulo escuro de 9 × 15 px na altura do rosto: **lê como celular**, inclusive no pôster.

Notas por eixo: engenharia 9; acabamento 7,5; leitura da história 5; encanto 4; ritmo 4; diferença na página
3,5; regras do dono 5.

---

## O que já funciona (e tem de ficar)

- **O par "sistema × mundo" em cada braço.** O mapa do salão fica ao lado do salão, o KDS ao lado da cozinha,
  o mapa das entregas ao lado da moto e o caixa ao lado do gráfico do turno. É a melhor ideia do filme e diz
  "no mesmo painel" sem texto. O momento em que o garçom anda na cena **e**, visto de cima, no mapa
  (q262–288) é o melhor lance conceitual de toda a família: "o painel espelha o salão".
- **A mecânica do coração.** Ele inspira (6 q), bate (3 q) e decai (13 q). Os fios saem pelos vãos entre os L.
  Os quatro nós ficam à mesma distância (R1 = 144), e por isso as faíscas chegam no mesmo quadro sem
  trapaça. O eco passa por baixo das janelas.
- **O ladrilho do KDS.** É a peça nova mais forte e lê em todos os tamanhos (comandas de 38 × 88 px no
  desktop, 14 × 33 no celular).
- **O ladrilho do caixa:** a maquininha com teclado, a bobina e o QR, e a alternância cartão/Pix.
- **A cozinha (C2) e a moto (E4) do login**, reaproveitadas na escala certa. Estão no nível do login.
- **O ponto "agora" do gráfico é o ponto da marca e bate junto com o coração.** É uma rima bonita.
- **Os colchetes da marca enquadrando a mesa e virando sálvia.** A ideia é boa; a execução precisa de ajuste
  (E6).
- **O feedback no próprio elemento** no KDS, na tela da maquininha e no QR, sem toast.
- **Os laços que fecham por construção:** os ciclos das mesas A e B, as 8 vagas da esteira, a rua em múltiplos
  do período, as 8 voltas exatas da roda e o vapor em 11 voltas. Mantenha o método e ajuste os números às
  correções.

---

## As 7 perguntas

### 1. Repetição da marca na página: o pulso repete o herói?

**Repete, e mais do que parece.**

- **Medido:** a marca do pulso tem escala 5 (170 px no master) e aparece com **146–151 px** em 1440×900. A do
  herói tem escala 8 e aparece com 140–145 px. É o mesmo símbolo, no mesmo tamanho de tela e no centro da
  caixa.
- **A composição é a do login montado, girada e compactada:**

  | | Login montado (q100–382) | Pulso |
  |---|---|---|
  | centro | a rosca | a marca |
  | em volta | 4 estações, cada uma com cena e ladrilhos | 4 braços de ladrilho + cena |
  | ligação | conectores com nós | fios com nós |
  | fora do cacho | a gerente e um cliente olhando | a gerente olhando |

  E o herói já diz "no mesmo ritmo".
- **Na página, a marca aparece no centro de 4 dos 5 filmes:** herói, `#visao`, `#sinapse` (que vai mudar) e
  `#canais`. Pior: `#visao`, `#sinapse` e `#canais` são **três seções seguidas**.
- **Aqui os L ficam mudos.** No login, cada L é uma estação: TL Salão, TR Cozinha, BR Entrega, BL Caixa. A
  Sinapse e os canais mantêm esse mapa. No pulso, os fios passam **entre** os L, e as estações ficam giradas
  um quadrante: salão em cima e à direita, cozinha a leste e embaixo à direita, entregas ao sul e embaixo à
  esquerda, caixa a oeste e em cima à esquerda. A marca está lá, mas não significa nada deste filme.
- **O que faz a marca ser deste filme hoje: só a batida.** O ponto cresce 16 % e os L se afastam 4 px, o que dá
  3,5 px na tela. É sutil demais para justificar o símbolo inteiro parado no centro por 16 s.
- **O que deveria fazer:** neste filme a marca é **o coração**, e o coração é o **ponto**. No centro ficam só o
  ponto e o anel. Os quatro L vão para os quatro cantos de fora do cata-vento: os cantos-memória r48 já
  existem (`WIN.grafico` tl, `salao` tr, `cozinha` br, `moto` bl), só falta o colchete. Eles batem junto com o
  ponto. "O turno inteiro" vira a marca aberta sobre o painel inteiro, com o coração no meio. A marca compacta
  não aparece nunca no pulso, e assim ele deixa de repetir o herói (correção E3).

### 2. Montagem própria: o pulso abre e fecha montando, com um gesto próprio?

**Não.**

- **A abertura** é o painel já montado. O único acontecimento até q48 é o cubo do gráfico (q16–34), dentro
  de uma janela que tem 5 % do quadro: a face cheia rola e entra uma face **vazia**. Na primeira visita, o que
  se lê é "a receita do turno zerou" (recortes q16–34). Depois o gráfico fica vazio até q58.
- **O fechamento** é o garçom deslizando de volta, **de costas** (q432–458, `lado: 1` fixo em
  `cenas.mjs:379`).
- **Energia:** 16,7 no 1º segundo, contra 83,0 do login (181 contra 16,7 na janela visível). Não há pico de
  abertura nem de fechamento.

**O gesto que combina com "o mesmo pulso" é a simultaneidade.** O login monta em cascata, uma estação por vez,
com os L puxando os painéis pela diagonal. O pulso deveria montar **quatro de cada vez, a cada batida**:

- a 1ª sístole dispara os 4 fios e acende os 4 nós no mesmo quadro;
- a 2ª abre os 4 ladrilhos de sistema juntos, presos à borda do nó;
- a 3ª abre as 4 cenas juntas a partir dos ladrilhos. Como cada cena tem a dobradiça na borda que divide com o
  seu ladrilho, as quatro desdobram no sentido horário ao mesmo tempo, e o cata-vento parece girar sem que
  nada gire.

No fim vem a **diástole**: um eco que **converge** de fora para o coração dobra as cenas para os ladrilhos; o
segundo dobra os ladrilhos para os nós; os fios recolhem e o coração dá a última batida forte. É um gesto que o
login não tem. Ele diz "mesmo pulso" na própria construção (correção E2).

### 3. "O mesmo pulso" lê em 3 segundos de olhar?

**Lê "algo pulsa a partir da marca"; não lê "as quatro áreas batem juntas porque o sistema é um só".** O que se
vê em 3 s, a 1440×900: uma marca grande no meio de 8 cartões ilustrados, um anel cinza que se abre, 4 pontinhos
vermelhos de 11 px e várias coisas piscando nos cartões. Na folha de 10 quadros-chave, os 10 parecem o mesmo
desenho. Três razões:

1. **Cada estação responde com uma coisa diferente, de tamanho diferente e de contraste baixo:**
   - um ponto de mesa muda de cor (Ø 9,7 px; 1,29–2,7 : 1);
   - a esteira do KDS anda em três sentidos ao mesmo tempo: a nova sobe de baixo, as outras andam para a
     direita e a pronta sai por cima (q62–68);
   - uma moto de 20 px anda um quarteirão no mapa;
   - uma mão encosta um cartão.

   Coisas diferentes em lugares diferentes não leem como "a mesma". A única forma repetida nas quatro é a
   moldura acesa, que passa de 1,5 para 2,0 px no desktop e de 0,57 para 0,75 px no celular.
2. **Pessoas também batem:** a frigideira e a rua da moto. Aí "tudo junto" lê como "tudo treme".
3. **Os 3 primeiros segundos de um visitante** são o gráfico zerando, uma batida e uma resposta espalhada. A
   abertura não ensina o que olhar.

**Falta uma rima de forma.** Na mesma batida, o mesmo sinal tem de aparecer nos quatro ladrilhos: o ponto
terracota, o mesmo ponto do coração e do "agora" do gráfico. Ele aparece onde a coisa mudou e vira a faísca que
corre para o coração (E4).

### 4. Regras do dono

- **O garçom só com a maquininha: cumprida no código, quebrada na imagem.** `cenas.mjs:311–321`
  (`maquininhaMao`) desenha uma maquininha de 0,62H × 1,05H (H 17), ou seja, 10,5 × 17,9 px no master.
  - Na tela isso dá **9 × 15,5 px no desktop e 3,4 × 5,8 px no celular**.
  - O teclado não aparece: só três quadradinhos de 2 px.
  - O garçom a segura na **altura do rosto**, com o antebraço erguido (`peito = { a1: 14, a2: 112 }`,
    `cenas.mjs:373`).
  - Resultado: no pôster (q0) e em toda a espera, a imagem é **um garçom olhando o celular no canto do
    salão**. No recorte a 2× (q0, 228, 264, 280) continua lendo como celular. É o "regresso" que o dono
    proíbe.
  - **Bloqueia** (E1).
- **Nada de toast nem de cartão flutuante empilhado: quase cumprida.**
  - Não há toast nem pilha. O KDS, a maquininha do caixa e o QR dão o feedback no próprio elemento.
  - A exceção é o **✓ da cena do salão**: um disco sálvia **flutuando no ar**, ao lado da luminária, longe da
    mesa e da maquininha (`cenas.mjs:385`, `selo(m.cx + 18, m.topo − 68, …)`, q298–322). Ele tem de ir para a
    plaquinha da mesa (correção E9).
  - Os ✓ das casas e da mesa no mapa ficam encostados no elemento. Passam.

### 5. Lógica de restaurante

- **Causa invertida (o mais grave).** A cada batida o coração manda as faíscas **para fora** e, na chegada:
  - o cozinheiro joga a frigideira (`cozinhaEstado`, `film.js:301–314`);
  - a rua da moto arranca 96 px (`ruaDe`, `film.js:357–361`);
  - a mão do cliente encosta o cartão no caixa (`caixaEstado`, `film.js:278–293`);
  - aparecem clientes numa mesa.

  Quem conhece restaurante lê: "o sistema faz o cozinheiro cozinhar e o cliente pagar". O produto promete o
  contrário: o que acontece no salão, na cozinha, no caixa e na rua chega **ao mesmo painel**, e a equipe vê e
  decide. O sentido certo é: evento na estação → sinal para o painel → o painel bate → todos veem.
- **Fila parada na moto.** A rua anda 96 px e para, 8 vezes em 16 s, e a moto anda aos trancos. Pior, na
  seção seguinte (`#sinapse`) "a moto para" é **o sinal de problema**. Na página, o pulso ensina "a moto
  parada é normal" e a Sinapse diz "a moto parada é problema", uma seção depois.
- **Pagamento que some.** A mesa C paga na maquininha (q290–304), aparece o ✓, e a mesa **continua
  "ocupada"**, com o ponto terracota (q330, recorte do mapa).
  - O próprio filme ensinou com as mesas A e B que sálvia = paga e que, depois, a mesa é liberada.
  - O pagamento não manda faísca ao coração, o gráfico não ganha ponto e o caixa não reage.
  - O pagamento some do painel justamente no filme sobre "tudo no mesmo painel".
- **A receita zera na abertura.** O primeiro acontecimento do filme é a curva da receita indo a zero
  (q16–34). Com a montagem (E2) isso desaparece.
- **A Sinapse reage a uma mão erguida, que é o chamado mais antigo do salão.** A IA não acrescenta nada que o
  garçom não veja. O site promete o oposto: "a Sinapse apontando **o próximo passo**", e o cartão atual diz
  "Pico em ~40 min. Abra a Mesa 03…". Além disso, `#sinapse`, a seção seguinte, usa "a mesa espera → o garçom
  vai → ✓" (a crítica dela já apontou a repetição). Quem rola a página vê a mesma historinha duas vezes
  seguidas (E6).
- **O que está certo:**
  - as mesas A e B fazem o ciclo livre → ocupada → servida → paga → livre;
  - na esteira, a nova entra vermelha, esfria e a pronta sai sálvia;
  - a moto sai da loja e os ✓ chegam às casas;
  - o caixa alterna cartão e Pix.

### 6. Qualidade de arte comparada ao login

- **No nível do login:**
  - a cozinha (C2) e a moto (E4), que vêm do kit;
  - o caixa (maquininha com teclado, bobina, QR e moedas);
  - o KDS;
  - a cena do salão: a janela, o quadro, a luminária, o cliente e o gesto de chamar.
- **Abaixo do login:**
  - **Clientes vistos de cima:** continuam "feijões". São elipses partidas ao meio em duas cores, com
    contorno. Leem como joaninhas ou grãos de café, não como pessoas (recorte do mapa a 2×, q0). O login
    resolve o mapa do salão sem gente: mesas e cadeiras, com o ponto de estado.
  - **O garçom visto de cima** lê como um "Saturno" (elipse escura com uma bola terracota).
  - **A maquininha do garçom** lê como celular (pergunta 4). No pagamento, **o cliente não tem cartão**: a mão
    amarela encosta na maquininha vazia (q292–300) e lê como "toca o celular dele".
  - **A gerente "aponta" para o alto** (`cenas.mjs:611`, `a1: 132`). Lê como acenar ou pedir a vez, não como
    apontar a mesa C, que está a 400 px dela, para cima e para a esquerda.
  - **Os colchetes entram em cima da borda da janela.** Em q258–264 o L de cima à direita fica sobre a divisa
    entre o mapa e o salão, porque `hx` começa em 70 e põe o canto em x 864, além da borda em 840, e `hy` 50
    põe o L de cima em y 69, na borda de cima (`film.js:504–505`). E esse é o quadro-chave "a Sinapse
    aponta".
  - **O garçom anda de costas** na volta (q432–458): é o mesmo defeito que a crítica da Sinapse apontou.
- **Composição:**
  - O cata-vento é um **retângulo fechado** de 864 × 672 com quatro cantos r48. Os degraus de 24 px somem a
    0,87. O `01-estilo.md` §1.2 diz "silhueta em degraus, nunca um retângulo fechado".
  - Ocupa 89 % da altura visível no desktop. Lê como um grande cartão de app com um furo, e o filme passa a
    ser "outra grade de cartões" no lugar da grade de cartões que a seção já tem.
- **Tipografia:** não há texto no filme, como pede a gramática. Os títulos e chips da seção ficam acima, com
  64 px de folga (36 px no celular), e nada encosta.

### 7. Celular (390×844, ×0,324): o recorte continua lendo?

**Lê como painel; o pulso só meio lê.** No recorte de 4:3 (simulado a 2× nos quadros q54, q62, q264 e q300):

- **Lê:** a marca (55 px), o KDS, a moto, o gráfico com o ponto "agora", o anel cinza do eco (o melhor sinal
  da batida no celular), os colchetes da Sinapse e o braço erguido do cliente.
- **Não lê:**
  - as faíscas (Ø 4,2 px);
  - os fios (0,49 px: somem);
  - a moldura acesa (0,75 px);
  - o ✓ do mapa (Ø 5,2);
  - os clientes vistos de cima (7 × 4: viram contas de colar);
  - o estado das mesas (pontos de Ø 3,6 com 1,29–2,7 : 1);
  - a maquininha do garçom (3,4 × 5,8).
- **Conclusão:** no celular, "o mesmo pulso" vira "um anel cinza sai da marca de tempos em tempos". As quatro
  respostas viram textura, como o próprio `NOTAS.md` admite.
- **Composição no recorte:** a faixa sempre visível está respeitada. A gerente fica no limite direito (x
  1166–1250 dentro de 180–1260) e a barra terracota da esquerda aparece pela metade (x 196–288). Passa.

---

## Correções priorizadas

Os números de linha são de `film.js` (17:42) e `cenas.mjs` (17:27).

### Essenciais (antes de mostrar ao dono)

**E1. A maquininha do garçom tem de ler como maquininha.** É regra do dono: bloqueia, e é barato.

- *Onde:* `cenas.mjs:311–321` (`maquininhaMao`) e `cenas.mjs:373–383` (as poses `peito` e `estende` do
  garçom).
- *Como:*
  - **Tamanho:** de 0,62H × 1,05H para cerca de **0,95H × 1,7H** (16 × 29 px no master; ~14 × 25 px CSS no
    desktop).
  - **Desenho:** a mesma maquininha do caixa em miniatura (`caixaCena`, `cenas.mjs:137–166`):
    - o teclado 3 × 3 de pontos marfim;
    - as três teclas de cor;
    - a **bobina serrilhada** saindo do topo, o sinal que nenhum celular tem.

    Assim o olho associa a mão do garçom ao caixa.
  - **Repouso na cintura**, não no rosto: `peito ≈ { a1: 8, a2: 70 }`, com o antebraço na altura do avental.
    Ele não pode "olhar o celular".
  - **Ao apresentar,** a tela vira para o cliente.
- *Pronto quando:*
  - no composto de 1440×900, em q0, q280 e q300, três pessoas de fora dizem "maquininha" e nenhuma diz
    "celular";
  - no recorte a 2×, o teclado e a bobina aparecem.

**E2. A montagem e a desmontagem próprias: a batida monta o painel (sístole) e recolhe (diástole).**

- *Problema:* o filme começa montado, abre com o gráfico zerando e fecha com o garçom de costas. A energia no
  1º segundo é 16,7, contra 83,0 do login.
- *Gesto:* quatro de cada vez, em cada batida (pergunta 2). Não é a cascata diagonal do login.
- *Folha de tempo sugerida:*

  | Quadros | O que acontece |
  |---|---|
  | q0–13 | **pôster:** só o coração (ponto + anel a 25 %), as 6 peças da periferia nos seus lugares, a gerente olhando o coração; nada de fio, nó ou janela |
  | q14–40 | **1ª sístole:** inspira (6 q) e bate; os 4 fios **disparam juntos** do anel (`strokeReveal` "start", `desenhar`, 8 q) e os 4 nós surgem no mesmo quadro (`ponto`) |
  | q42–68 | **2ª sístole:** os 4 ladrilhos de sistema **abrem juntos**, cada um preso à borda do seu nó (mapa pela borda de baixo, KDS pela esquerda, entregas pela de cima, caixa pela direita; `entrar`, 14 q); o conteúdo escala com a dobradiça, como os painéis do login |
  | q70–100 | **3ª sístole:** as 4 cenas **abrem juntas** a partir dos ladrilhos, com a dobradiça na borda comum (salão pela esquerda, cozinha pela de cima, moto pela direita, gráfico pela de baixo); o cata-vento "gira" sem girar; os 4 L chegam aos cantos de fora (E3); a gente desliza 18 px da borda mais próxima |
  | q100–196 | 2 batidas de rotina (E4, E5) |
  | q196–330 | a Sinapse (E6) |
  | q330–410 | 2 batidas de rotina |
  | q414–462 | **diástole:** um eco que **converge** de r 420 até o anel (q414–426) dobra as cenas para os ladrilhos, todas juntas (`sair`, 10 q); o 2º eco (q430–442) dobra os ladrilhos para os nós e os fios recolhem para o anel; os L somem com as cenas; o coração dá a última batida forte (q452) e repousa |
  | q468–479 | pôster (26 quadros parados com q0–13) |

- *Onde:*
  - `janela()` (`film.js:524–534`) ganha um progresso de dobradiça por janela: o `rect` cresce a partir da
    borda presa, e o `local` fica do tamanho cheio para o conteúdo escalar junto (é o que o `windowSvg` do
    motor faz com o painel puxado pelo L);
  - `T` (`film.js:117–136`) ganha `monta` e `recolhe` por janela;
  - `fiosSvg()` (`film.js:431–443`) passa a depender do quadro;
  - **o cubo "o turno vira" sai:** `graficoSvg()` (`film.js:536–544`) e `T.vira`. O gráfico abre vazio com a
    janela e fecha cheio;
  - `POSTER` (`film.js:45`) continua q0, e entra um `POSTER_ALT` com o clímax para o modo parado e o
    Save-Data, como no login (decisão de 09/10).
- *Pronto quando:*
  - (`energy.mjs`) os segundos 1–3 e 13–15 têm, cada um, um pico de **pelo menos 4×** a mediana do miolo;
  - na folha, q0, q30, q60 e q90 são visivelmente diferentes;
  - o `validate` continua PASS.

**E3. A marca deste filme é o coração: no centro, só o ponto e o anel; os L nos cantos de fora.**

- *Problema:* a marca compacta fica parada no centro com o mesmo tamanho de tela do herói, os L não significam
  nada neste filme, e a marca está no centro de 4 dos 5 filmes da página (pergunta 1).
- *Como:*
  - `cantosSvg()` (`film.js:374–391`) deixa de desenhar os L no centro. Eles viram **colchetes terracota** nos
    cantos de fora das quatro cenas: os cantos r48 já existem em `WIN` (`film.js:68–77`). Use a regra do login:
    braços de 2u, `STROKE.colchete` 9, TL e BR a 1 e TR e BL a 0,72.
  - Nos cantos, os L **batem junto com o ponto**: +4 px para fora na diagonal a cada batida cheia, usando o
    mesmo `batida(f)`. O painel inteiro respira como a marca.
  - No centro ficam `pontoSvg()` e `anelSvg()`. Com o centro mais leve, o ponto pode crescer de r 27,5 para
    ~r 34, para continuar como a maior massa saturada.
- *Pronto quando:*
  - em nenhum quadro do pulso aparece a marca compacta (os 4 L juntos em volta do ponto);
  - na batida, o ponto do centro e os 4 L dos cantos se mexem no mesmo quadro.

**E4. A causa no lugar certo: o evento da estação vai ao painel, e o coração não comanda as pessoas.**

Esta correção inclui a rima de forma da pergunta 3.

- *Problema:* hoje as faíscas saem do coração e as pessoas obedecem: a frigideira, a rua e a mão com o cartão
  (pergunta 5).
- *Como, numa batida de 48 q:*
  1. **b − 14 … b − 6:** o evento acontece no ladrilho, em escalonamento horário de 2–3 q:
     - o mapa: uma mesa muda de estado;
     - o KDS: a comanda pronta sobe;
     - as entregas: a moto chega a uma casa;
     - o caixa: o cartão encosta ou o Pix aprova.

     No lugar exato da mudança surge **o ponto terracota** (o ponto da marca em miniatura, r 8). A mesma forma
     aparece nos quatro ladrilhos: é a rima.
  2. **O ponto vira a faísca e corre para dentro**, do nó até o anel. As partidas são escalonadas e as
     velocidades são ajustadas para **as quatro chegarem ao anel no mesmo quadro b**: "cada estação no seu
     tempo, o painel no mesmo pulso".
  3. **b:** o coração bate (ponto +16 %, os L dos cantos +4 px) e o gráfico ganha o ponto. É a única resposta
     do painel.
  4. **b + 1 … b + 16:** um eco para fora (`ecoSvg`, como hoje) e as molduras dos 4 ladrilhos de sistema
     acendem no mesmo quadro (`molduraDe`, `film.js:199–212`): "todo mundo vê o mesmo".
- *Onde:*
  - `faiscaSvg()` (`film.js:477–491`): o sentido inverte (u vai de R1 até R0 + 4) e a partida vira um número
    por direção;
  - `noSvg()` e `cliqueSvg()` (`film.js:455–474`): o nó bate na **partida** ("manda"), não na chegada;
  - `chegada(b)` (`film.js:115`) deixa de ser `b + VIAGEM` e passa a ser `b`; `giroDe()`, `mapaEstado()`,
    `kdsEstado()`, `entregasEstado()` e `caixaEstado()` passam a contar a partir do evento (b − deslocamento
    da estação).
- *As pessoas saem do compasso:*
  - **a rua anda em velocidade constante:** `ruaDe(f) = 768 · f / 480`. Ela continua fechando o laço (16
    faixas; as copas a 0,5 andam 384, um período), e a moto **nunca para**;
  - **o cozinheiro** joga a frigideira no ciclo dele, no máximo a cada 120 q, fora das batidas
    (`cozinhaEstado`).
- *Pronto quando:*
  - em cada batida, nos quadros b − 10, b − 4, b e b + 6, o evento do ladrilho acontece **antes** de a
    faísca sair do nó;
  - nenhuma pessoa se mexe no quadro em que o eco passa;
  - a velocidade da rua é maior que zero em q14–454.

**E5. Ritmo: menos batidas, repouso de verdade, e o clímax mais forte que a rotina.**

- *Problema (medido):*
  - o miolo tem 1,9× a fração do login e cerca de 6× a área em movimento na tela;
  - não há nenhum trecho de 20 quadros calmos;
  - as 8 batidas de rotina são tão fortes quanto o clímax do login;
  - a Sinapse, que é a história, tem menos da metade da força de uma batida de rotina.
- *Como:*
  - **4 batidas de rotina** (q120, 168, 348, 396, com tempo de 48 q) + a Sinapse. Hoje são 8 + Sinapse + 2
    leves (`BATIDAS`, `LEVES`, `film.js:110–113`). O gráfico (`VAL`, `cenas.mjs:46`) passa a ter os pontos
    correspondentes.
  - **Por batida, no máximo 1 ação principal + 4 secundárias** (`01-estilo.md` §2.6). Ficam a rima e as
    faíscas (E4), a batida, o eco e as molduras.
  - **Saem:**
    - o anel fino dos nós (`cliqueSvg`), que repete o pulo do nó;
    - o passo dos três medidores (`graficoEstado`, `film.js:220`): fica só o ponto da curva;
    - o comprovante que sobe no caixa (`e.papel`, `film.js:290`);
    - a frigideira e a rua no compasso (E4).
  - **KDS, um movimento por batida, não três:** a pronta sobe e as outras andam. A nova entra **parada**, com
    um fade na vaga 1, depois que as outras assentam (`kdsTela`, `cenas.mjs:446–469`).
  - **A Sinapse é a batida mais forte do filme:**
    - a faísca ✦ maior (E6);
    - o coração na batida mais forte (`bate(…, 18)` com amplitude 0,22 em vez de 0,14, `film.js:411`);
    - os colchetes enquadram a mesa inteira com as cadeiras;
    - todo o resto parado.
- *Pronto quando* (`review/energy.mjs`):
  - a mediana por quadro fica **≤ 0,25 %** (hoje 0,56 %);
  - o miolo tem **pelo menos 3 trechos de ≥ 20 q** abaixo de 0,2 %;
  - o segundo da Sinapse é o mais alto do miolo.

**E6. A Sinapse aponta o próximo passo (antecipa), não responde a uma mão erguida; e o efeito chega ao painel.**

- *Problema:*
  - a Sinapse é reativa e repete `#sinapse` (pergunta 5);
  - a faísca da Sinapse só difere da comum por 1,38 : 1 de cor;
  - a mesa "esperando" só difere da "ocupada" por 1,38 : 1;
  - a mesa paga continua ocupada;
  - os colchetes entram sobre a borda da janela.
- *Proposta (A, recomendada): "abrir a mesa antes do pico"*, como o próprio site diz ("Pico em ~40 min. Abra
  a Mesa 03…").
  1. **~q196–210, no gráfico:** uma **projeção tracejada** sobe à frente do ponto "agora" (terracota500, 2
     segmentos, `graficoFace`, `cenas.mjs:74–111`). O pico está vindo.
  2. **~q212–222, a faísca da Sinapse:** um **✦** (estrela de 4 pontas) sai do coração para o norte; o arco de
     cima do anel acende e o nó bate. O ✦ é o glifo da Sinapse no próprio site (o "✦ Sinapse" do ticker e o
     do cartão de `#visao`) e é forma, não cor: cabe na regra "sem azul". Use r ≈ 12, e a forma o separa da
     faísca comum (hoje `faiscaSvg` só troca a cor, `film.js:489`).
  3. **~q222–236:** os colchetes fecham sobre uma **mesa livre** (pedra) do mapa, **por dentro da janela**:
     comece com `hx` 56 e `hy` 40 em vez de 70 e 50 (`film.js:504–505`) e recorte com `ctx.clipRect` em
     `WIN.mapa`.
  4. **~q236–270:** o garçom (só com a maquininha, E1) vai até a mesa vazia da cena e a prepara. A plaquinha
     da mesa passa de pedra a sálvia, **com o ✓ nela** (`cenas.mjs:355–357`). No mapa, o ✓ fica dentro do
     ponto da mesa.
  5. **Na batida seguinte:** dois clientes deslizam 18 px da borda e sentam naquela mesa; no mapa, eles
     aparecem; a projeção tracejada vira linha cheia. É "o próximo passo deu certo".
  6. **Saída:** os colchetes viram sálvia e saem; o garçom **vira** (`lado: −1`) e volta.

  A cena precisa de uma mesa vazia. Pode ser a mesa atual sem o cliente no início, ou uma segunda mesa à
  esquerda da luminária.
- *Alternativa (B), só se a `#sinapse` tirar "a mesa espera" dos sintomas dela:*
  - a mesa C continua, mas a espera vira **tempo**: um anel de relógio mostarda enche em volta do ponto da
    mesa, com ≥ 3 : 1 sobre o papel, e **o cliente não ergue a mão**;
  - o garçom chega antes do chamado;
  - o cliente segura um cartão (mostarda, o mesmo do caixa) ao pagar;
  - depois do ✓, a mesa vira **sálvia (paga)** e uma faísca volta ao coração (o gráfico ganha o ponto).
- *Pronto quando:*
  - alguém de fora descreve a cena como "o sistema previu e a equipe se adiantou";
  - `#visao` e `#sinapse` não mostram a mesma história de "mesa + garçom";
  - no composto de 390×844, o ✦ se distingue das faíscas comuns;
  - em nenhum quadro os colchetes passam da borda da janela do mapa.

**E7. O pulso tem de sobreviver ao celular (×0,324), e o mapa do salão sem "feijões".**

- *Onde e como:*
  - **faísca:** r 6,5 para **10** (`faiscaSvg`, `film.js:488`), ou seja, Ø 6,5 px CSS no celular;
  - **fio:** de 1,5 a 40 % para **2,5 a 55 %** (`FIO`, `film.js:102`; `fiosSvg`, `film.js:436`), ou seja,
    0,8 px no celular e 2,2 no desktop;
  - **eco:** traço de 2 para 3 (`ecoSvg`, `film.js:423`);
  - **moldura acesa:** de 2,3 para 3,5 (`molduraDe`, `film.js:211`);
  - **ponto da rima (E4):** r ≥ 8;
  - **mapa do salão** (`MESAS`, `cenas.mjs:212–219`; `pessoaTopo`/`clienteTopo`/`garcomTopo`,
    `cenas.mjs:236–264`):
    - de 6 para **4 mesas**, em 2 × 2, a 1,3×;
    - **sem pessoas vistas de cima**: a ocupação aparece nas cadeiras, que ficam terracota200 cheias quando
      ocupadas e vazadas quando livres, mais o prato, como no mapa do salão do login;
    - o garçom no mapa vira um ponto carvão com o coque, ou sai;
  - **estado das mesas:** a "ocupada" sai do terracota cheio da marca (`COR_ESTADO`, `cenas.mjs:221`) e passa
    a terracota900.
- *Pronto quando:* no recorte de 350 × 262,5 (`review/secao.mjs`, 390×844), numa batida, a faísca, o fio, a
  moldura acesa e o ponto da rima aparecem, e o estado das mesas se distingue.

**E8. O ✓ no elemento, não no ar.** É barato e é regra do dono ("feedback no próprio elemento").

- *Onde:* `cenas.mjs:385`, `selo(m.cx + 18, m.topo − 68, …)`, que flutua ao lado da luminária.
- *Como:* o ✓ vai para a **plaquinha da mesa** (`cenas.mjs:355–357`): o ponto vira um disco sálvia800 com o
  check branco. Se houver pagamento na mesa (variante B), o ✓ também aparece na **tela da maquininha do
  garçom**, como no caixa.
- *Pronto quando:* em nenhum quadro há ✓ sem um objeto embaixo.

### Desejáveis (depois das essenciais, em ordem)

**D1. Girar o cata-vento um quadrante para respeitar o mapa da marca.**

- O mapa é TL Salão, TR Cozinha, BR Entregas, BL Caixa, o mesmo do herói, da Sinapse e dos canais. Isso
  importa ainda mais com os L nos cantos (E3).
- A ordem horária de hoje é mantida, só deslocada. As cenas trocam de tamanho: TL e BR têm 288 × 216; TR e BL
  têm 312 × 192 (`WIN`, `film.js:68–77`).

**D2. Silhueta em degraus.** Desloque dois braços em 24 px (por exemplo, salão −24 em y e moto +24 em y) para o
cacho deixar de ser um retângulo arredondado fechado (`01-estilo.md` §1.2). As peças da periferia passam a
morar nos dentes.

**D3. O garçom com peso:**

- a perna troca a cada 5 q (`passo` alternando);
- ele inclina 3° na direção do movimento;
- ele vira na volta (a cabeça 2 q antes do corpo; `salaoCena`, `cenas.mjs:375–383`).

**D4. A gerente aponta para algo:**

- `aponta ≈ { a1: 105, a2: 10 }`, com a mão na altura do ombro, a cabeça virada para o painel e o braço na
  direção do alvo (`cenas.mjs:611`);
- ou, melhor: ela **ergue o tablet**, e o tablet mostra o mesmo ✦. É feedback no elemento.

**D5. Os medidores do gráfico:** o mostarda sobre o trilho pedra dá 1,49 : 1 (`cenas.mjs:55–60, 80–82`). Use
um trilho `tintaSobre(0.12, branco)`, ou tire os medidores, o que também baixa a energia (E5).

**D6. As motos do mapa não saem cortadas pela borda.** A rua de baixo (`RUA_Y` 177) fica a 15 px da borda; em
q160 a moto aparece pela metade. Use paradas só nas ruas internas, ou janela com 8 px de margem.

**D7. Os compostos de `render/secao/`** mostram linhas finas sob a caixa do filme (as bordas dos cartões
antigos, inclusive a azul do cartão da Sinapse). É um artefato do `secao.mjs`, não do filme. Fica para a
integração.

---

## Decisões para o dono (não são correções)

1. **A Sinapse no filme: a marca ou o ✦?** No site, a Sinapse é o ✦ e o azul (`--ai-night`, o cartão
   `#e3eefc`). No filme ela é terracota, a marca. A crítica da `#sinapse` levantou a mesma dúvida. O ✦ em
   terracota (E6) resolve sem azul e vale para os dois filmes; o dono decide se a Sinapse "fala" com o glifo
   ou com a marca.
2. **O pôster do modo parado.** Com a montagem (E2), o q0 passa a ser só o coração. Ele é bonito, mas não
   mostra o painel. Como no login, o modo parado e o Save-Data podem usar um `POSTER_ALT` do clímax.

## O que manter, custe o que custar

- O par "ladrilho de sistema × cena" em cada braço, e o garçom que anda na cena **e** no mapa ao mesmo tempo.
- A mecânica do coração (inspira, bate, decai), os fios pelos vãos e os nós equidistantes, que fazem as
  faíscas chegarem juntas pela geometria.
- O KDS, o caixa (teclado, bobina, QR, a alternância cartão/Pix), a cozinha C2 e a moto E4.
- O ponto "agora" do gráfico como o ponto da marca.
- Os colchetes da marca que enquadram e viram sálvia.
- O feedback no próprio elemento (KDS, telas, QR) e nenhum toast.
- Os laços que fecham por construção, a emenda provada sem o atalho, as zonas calmas limpas e o custo do ao
  vivo (p95 96 setAttribute por quadro).
