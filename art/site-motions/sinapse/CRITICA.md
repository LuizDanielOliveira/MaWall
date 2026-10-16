# Crítica independente: "A Sinapse liga os pontos" (#sinapse, fundo escuro)

16/10/2026. Sou um crítico de fora: não fiz o filme e não alterei nenhum arquivo dele. A régua é o filme do
login aprovado pelo dono (`art/login-motion-flat/review/keyframes.png`) e o padrão de estúdio (Mioe, Buck,
Oddfellows).

## O que olhei e o que medi

- **Li:** `BRIEF.md`, `00-secoes.md`, `login-motion-flat/01-estilo.md`, `style-noturno.js`, `01-storyboard.md`,
  `NOTAS.md`, `film.js`, `cartao.mjs` e partes de `cenas.mjs`. Li também o texto da seção no site
  (`siteMaWall` em `origin/main`, de `id="sinapse"` a `id="canais"`), inclusive o cenário do painel `.ia`:
  "grelha 108 %", "Rafa encerra o turno", "realoque Julia para a grelha", "sem ação 17 min × com ação 6 min".
  E li os storyboards e as folhas de `#visao` (pulso) e `#canais`, que ficam colados nesta seção na página.
- **Olhei:** `render/folha.png`; os compostos de `render/secao/` (q0 e q300, nos 5 tamanhos); o quadro q0 em
  tamanho real; quadros extraídos do `render/preview.mp4` com o FFmpeg. Extraí 1 a cada 10 no filme inteiro e
  amostras densas nas transições: abertura do cartão q196–234 a cada 2; toque q300–345 a cada 3; volta e
  fechamento q330–426 a cada 4 e q384–441 a cada 3, recortados no centro; o garçom em q346–379 e q422–455 a
  cada 3; os sinais em q44–168 a cada 4.
- **Medi:**
  - a energia de movimento por segundo dos dois filmes, com o mesmo `review/energy.mjs` (360 px, Δluma > 6);
    no login rodei o script sobre `login-motion-flat/render/frames`;
  - os contrastes com o `contrast()` da própria paleta noturna.

| Segundo | Sinapse (soma por segundo) | Login (soma por segundo) |
|---|---|---|
| 0–1 | 2,3 | 2,6 |
| 1–2 | 8,1 | **83,0** (montagem) |
| 2–6 | 7,5 / 8,4 / 10,9 / 4,3 | 9,6 / 3,1 / 4,1 / 4,7 |
| 6–8 | 7,5 / **19,2** (cartão abre) | 5,4 / 4,5 |
| 8–11 | 2,3 / 1,2 / 2,3 (leitura e toque) | 4,7 / 5,8 / 4,8 |
| 11–12 | 7,8 | 4,1 |
| 12–13 | **17,7** (a volta) | 13,2 |
| 13–14 | **31,6** ("acalma") | 8,2 |
| 14–15 | 10,2 | **87,0** (desmontagem) |
| 15–16 | 0,3 | 3,9 |

O login respira em dois picos enormes, a montagem e a desmontagem, com a história calma no meio. A Sinapse
não tem montagem nenhuma, e **o segundo mais agitado do filme é o "acalma"** (q390–419). Média do filme:
0,295 por quadro. Em q330–426 a média é 0,61 (2,1×), e em q384–426 é 0,84 (2,85×).

---

## Nota: **6,0 / 10**

## Veredito: **NÃO mostrar ao dono ainda.**

O acabamento é de alto nível: as cenas da noite são lindas, a paleta noturna tem método e o motor, a emenda
e o contrato do ao vivo estão impecáveis. Mas o filme ainda não tem a qualidade do login, por quatro motivos:

- **não tem o encanto do login:** não existe montagem, e a marca fica parada no centro por 7 s;
- **não conta o que a seção promete:** não há hipótese. Há uma ação e um gráfico, e um toque conserta quatro
  problemas sem relação entre si;
- **repete a página:** `#visao`, logo antes, já mostra "a Sinapse aponta a mesa que espera, o garçom resolve
  ✓", com a marca no centro de 4 janelas, e `#canais`, logo depois, também tem a marca no centro;
- **quebra uma regra de produto do dono:** o garçom vai à mesa com um tablet.

Notas por eixo: acabamento 8, noite 7,5, história 5, encanto 4,5, ritmo 5, diferença na página 4.

---

## O que já funciona (e tem de ficar)

- **A noite tem método.** O fundo é igual ao da seção (#171719), e a borda do filme some na página. O traço é
  creme e as janelas usam os tons 100 da noite. Os acesos são os mesmos do dia, e a moldura tem a mesma
  paridade de contraste do dia (3,7 : 1). Nada de inversão pura.
- **As telas acesas na paleta do dia:** KDS, maquininha e o próprio cartão. É a melhor ideia de cor do filme.
- **O ponto da marca vira o botão da decisão.** A ideia "o centro da Sinapse é a decisão humana" é forte e
  original.
- **O quadro da mira, em q411–414:** os 4 colchetes em volta do ponto, com o anel fraco. É a imagem mais
  bonita do filme e não aparece em nenhum outro filme da família (ver a correção E4).
- **A geometria das portas a 45°:** a linha de cada sinal entra por baixo do L do mesmo canto e passa pela
  quina do cartão. É um sistema só para os três atos.
- **A rua do motoboy:** o deslocamento é a integral da velocidade, as rodas fecham o laço e os postes ficam
  fora do capacete. Acabamento de estúdio.
- **O toque:** é o lance mais quieto do filme (0,076 por quadro), com tudo parado em volta. Certo.

---

## As 7 perguntas

### 1. A história se entende sozinha, sem texto? O gráfico é legível?

**Em parte.** Quem assiste lê três coisas: problemas acendem pelo restaurante, alguma coisa junta tudo no
centro, uma pessoa aprova e tudo fica verde. Isso é "um sistema que sugere e a pessoa aprova". Não é o que a
seção diz ("organiza os sinais, apresenta uma **hipótese**, mostra o **efeito** antes, a equipe vê a
**evidência** e decide"). Quatro furos:

1. **Não há hipótese no cartão.** A linha de cima mostra uma ação ([garçom → mesa] [comanda ‖]), não uma
   causa. Os glifos dos sinais (relógio, ampulheta, seta para baixo, pausa) não aparecem no cartão. O olho
   não vê que os pontos foram ligados: as faíscas entram na marca e somem.
2. **Os 4 sinais não têm causa comum, e um toque resolve todos.** Realocar um garçom e segurar uma comanda
   não enchem o pote do estoque nem fazem a moto andar. O dono, que cobra verdade de produto, vai perguntar.
   Isso também vende uma "IA mágica", o oposto do tom da seção ("comparação simulada; a equipe vê a evidência
   e decide").
3. **O toque não mexe no gráfico.** A única mudança no cartão é o ponto da mesa no ícone, que fica sálvia
   (q322–328) e tem 5 px. O "efeito antes de acontecer" não vira "o efeito escolhido acontece".
4. **No Salão, a resolução repete `#visao`.** O pulso já faz "a mesa C espera → a Sinapse aponta → o garçom
   vai → ✓" (folha do pulso, q228–300). Na página, o visitante vê a mesma historinha duas vezes seguidas.

**O gráfico** fica em nota 6. As convenções seguram a leitura: vermelho tracejado (pior, projeção), sálvia
cheio (melhor), a linha vertical do "agora" e a área do ganho. Já "subir = pior" depende do relógio de 7 px no
eixo y. Num site de negócio, linha que sobe costuma ser coisa boa. Falta pôr os glifos nas pontas: o relógio do
sinal na ponta vermelha e o ✓ na ponta sálvia. E o toque precisa escolher o ramo (correção E3).

### 2. Abertura e fechamento: montagem como no login, ou começa montado?

**Começa montado e termina montado.** O pôster é o restaurante inteiro, e o primeiro 1,6 s é quase parado
(soma 2,3 e depois 8,1; o login dá 83,0 no 2º segundo). A única "montagem" é a do cartão: os L afinam e viram
colchetes (q206–227), e no fim o caminho volta (q399–424). Ela é rápida e boa, mas é um detalhe no centro, não
o encanto que o dono aprovou: no login, "os L puxam os painéis" e no fim "cada painel volta para o seu L". Na
página, o filme começa a tocar quando entra na tela, e o visitante vê uma ilustração parada com uma mão
subindo de 20 px.

### 3. A versão noturna: coerência, contraste e o cartão claro

- **Coerência:** boa. Ver "O que já funciona".
- **Contraste:** há três problemas.
  1. **A cara e a dólmã do cozinheiro somem:** a pele noturna `terracota200` (#512419) contra o fundo da
     cozinha dá **1,12 : 1**, e a dólmã `branco` noturno (#433b36) dá **1,33 : 1**. Os outros personagens
     leem pela silhueta (garçom 5,8 : 1, cliente 4,1 : 1, gerente 10,6 : 1); o cozinheiro lê só pelo traço
     creme. É o boneco mais fraco do quadro.
  2. **O anel fraco da marca quase some à noite:** dá 1,24 : 1, contra 1,45 : 1 de dia. A marca do pôster lê
     como "4 blocos e um ponto" (uma engrenagem), não como a marca com anel. O próprio `style-noturno.js` já
     resolve isso para o traço com a paridade de contraste: à noite, o anel com alfa ≈ 0,38 dá 1,44 : 1.
  3. Os cantos a 0,72 ficam marrons (2,3 : 1). Isso é regra da marca e eu aceito.
- **O cartão "luz da noite": a ideia funciona; a execução destoa.** É coerente com as telas acesas (o KDS e a
  maquininha também usam o dia) e faz do cartão o foco. Três problemas:
  1. **Clarão:** um quadrado quase branco de 288 px (6,4 % do quadro) passa de L 0,009 a 0,95 em cerca de 10
     quadros (q213–223). No escuro, isso é um flash, e a gramática proíbe flash.
  2. **Cartão vazio:** fica branco e vazio em q220–226 e de novo em q399–404. Na saída aparecem ainda dois
     intermediários feios: o ponto entra pela borda de baixo do cartão (q402, parece uma aba) e depois vem um
     quadradinho branco com um ponto vermelho no meio (q405–408, parece um botão de gravar).
  3. **Mais branco que a própria página:** o papel do dia (#fbf9f5, 17,0 : 1) é mais claro que o título da
     seção (#f5f1eb, 15,9 : 1). O cartão vira o objeto mais claro da seção inteira, e os cartões de UI do
     próprio site, nessa seção, são escuros (#1f1f23).

  Mantenho o cartão claro, com a correção E5.

### 4. Composição e escala no 16:10 (desktop e celular)

- **Desktop** (escala 0,88): bem resolvido. O cacho fica em x 165–1300, nada sai da faixa e as abas do site
  ficam acima sem encostar. O cartão aparece com cerca de 253 px na tela e lê bem.
- **Tablet** (0,53): bem.
- **Celular** (0,29): o cartão vira cerca de 84 px e o gráfico cerca de 60 px. Ainda dá para ler "vermelho
  sobe, verde desce". O pulso (28 px) vira cerca de 8 px, e o glifo dentro dele não lê. As linhas (2 px a
  0,55) quase somem.
- **O defeito de composição é outro:** a marca de 238 px no centro é a maior massa saturada do quadro durante
  os 7 primeiros segundos. Na leitura pequena (a folha a 360 px), os 4 sinais são pontinhos de 1 % do quadro e
  o olho fica preso na marca parada. O protagonista dos atos 3 a 6 (os sinais) perde para um objeto que não
  faz nada.
- A cruz simétrica 2×2 em volta do centro é menos viva que o cacho assimétrico do login. Isso é aceitável se o
  centro mudar (E4).

### 5. Acabamento dos bonequinhos e das cenas

- **O garçom:** desliza 74 px em 20 q (q350–370) como recorte de papelão no trilho: sem troca de peso, sem
  inclinação, sem antecipação. Depois **volta de costas** por 24 q (q426–450), andando para trás. É o
  movimento mais mecânico do filme. E ele **carrega um tablet** (`cenas.mjs:86–95`, `tabletPeito`). A regra
  do dono de 15/10 é que o garçom vai à mesa **só com a maquininha** e que outro aparelho na mão é regresso.
  Os filmes `#visao` e `#canais` já seguem essa regra, na mesma página.
- **O cozinheiro:** veste uma dólmã escura. Lê como "jaleco preto" e some no fundo (ver o item 3). A touca e o
  pano usam o branco do dia, e a dólmã não, então a regra fica pela metade.
- **O gerente:** o tablet fica preso na mão de trás (`film.js:592`, `segura.tras`) e não aparece. Sem ele, o
  gerente é "uma pessoa em pé", não quem decide com o sistema. O gesto do toque (subir, apertar, descer
  dobrando) está bom.
- **As cenas** (a janela com estrelas, a luminária, o KDS, a rua com a lua, o caixa com potes e banquetas) têm
  o nível do login. O motoboy é o melhor desenho do filme.

### 6. Ritmo: q330–424 é congestionado?

**Sim, e é o pior trecho do filme.**

- **Medido:** em q330–426 o filme anda 2,1× a sua média, e o segundo q390–419 (31,6) é o mais agitado de
  todo o filme. Ele passa a abertura do cartão (19,2) e é o oposto do que o nome "acalma" promete.
- **Contei:** em 40 quadros (q384–424) correm 10 trilhas separadas: ✓ some, selos saem, linhas recolhem,
  portas fecham, borda varre, cartão encolhe, anel do botão sai, ponto sobe, L voltam e a moto para de novo.
  Cada uma tem a sua vez, mas juntas não formam um gesto. É ruído.
- **A volta** (q350–368) resolve 4 sinais em cascata de 6 q (0,2 s). O olho não acompanha 4 cantos em 0,6 s,
  e as 4 resoluções viram um cintilar.
- **Do outro lado:** q240–329 (8–11 s) é quase parado (1,2 a 2,3 por segundo). E entre o gráfico completo
  (q300) e o braço do gerente (q306) sobram só 0,2 s de leitura.

### 7. A marca no centro também em #canais e #visao: repete demais?

**Repete, e a vizinhança piora.** Na página (1440×900), `#visao` (y 6950), `#sinapse` (y 8055) e `#canais`
(y 9493) são **três seções seguidas**, e as três trazem a marca no centro de janelas com fios. A própria
`#sinapse` ainda tem a marca fantasma na cabeça da seção e o mascote azul ao lado do título. O pulso diz no
seu storyboard que fugiu do "quadrado de 4 janelas" com um cata-vento. Para o visitante a diferença é sutil:
nos dois há 4 janelas em volta da marca, faíscas pelos fios, um garçom que resolve e uma gerente olhando.

**Como diferenciar este filme:** a marca não fica no centro; ela **se forma**. O pôster é o restaurante à
noite com **só o ponto terracota** no meio, uma semente. Cada linha de sinal **traz o seu L** até o centro. O
anel se fecha na volta ("liga os pontos"). A marca completa existe só por cerca de 1 s, no clímax, e logo se
abre no cartão. No fim, o caminho volta. Assim a `#sinapse` vira o único filme em que a marca é **o resultado
de ligar os pontos**, não um eixo fixo, e ganha a montagem que falta (correção E4). Uma alternativa mais barata
é usar a mira (os 4 colchetes finos da q411) como forma de repouso, no lugar da marca cheia.

---

## Correções priorizadas

### Essenciais (antes de mostrar ao dono)

**E1. O garçom leva a maquininha, não o tablet** (regra do dono de 15/10: bloqueia e é barato)

- *Onde:* `cenas.mjs:86–95` (`tabletPeito`) e `cenas.mjs:139` (`segura: { frente: tabletPeito }`).
- *Como:* troque o tablet por uma maquininha na mão (a mesma arte de `maquininha()` em `cenas.mjs:385`, a cerca
  de 35 %, em pé, com a tela acesa `D.salvia200`), junto ao peito, com a luva por cima. O comentário de
  `salaoCena` também passa a dizer maquininha.
- *Pronto quando:* em q0, q300 e q370, o único aparelho na mão do garçom é a maquininha.

**E2. Contar a hipótese: sinais com uma causa comum, a evidência no cartão e a resolução em ordem causal**

- *Por quê:* hoje são 4 problemas sem relação, uma ação que explica 2 deles e um toque que resolve os 4 (ver
  a pergunta 1). A seção promete hipótese e evidência.
- *Proposta, que reaproveita todas as cenas:* três **sintomas** e uma **causa**.
  1. A mesa espera (Salão, TL), o prato atrasa (Cozinha, TR) e o motoboy fica parado esperando o pedido
     (Entrega, BR) acendem nessa ordem, que é o sentido horário da marca.
  2. Na volta do anel, ao passar pelo canto vazio (BL), **a Sinapse manda uma linha para fora**, até o Caixa:
     o pote do estoque acende. A causa estava escondida. "Liga os pontos" vira literal.
  3. Tudo isso é coerente com o próprio cenário do site (a grelha estoura, a espera sobe). Se o dono preferir
     o texto exato do painel, a causa pode ser "falta gente na grelha" com a ação [pessoa → fogo], e a
     cozinha ganha um segundo cozinheiro, que entra deslizando pela borda.
- *Onde:*
  - `film.js:114` (`SIG`: salão, cozinha, entrega, e o caixa por último, disparado pela volta);
  - `sinalT()` em `film.js:173` (no caixa a linha anda do L até a porta, não ao contrário; troque a faísca
    de `linhaSvg`/`sinalSvg` de sentido);
  - `T.sweep` (a volta tem de passar pelo BL na hora do 4º sinal).
- *O cartão* (`cartao.mjs:119–125`): a linha de cima deixa de ser ação e vira **evidência e causa**.
  - Um mini-mapa 2×2 com os 4 selos, com os mesmos glifos e cores de `glifo()` (`film.js:320`; exporte a
    função ou copie para o cartão). Cada selo chega pela quina do cartão de onde vem a sua linha.
  - Uma linha carvão liga os 3 sintomas ao selo da causa (a hipótese).
  - Uma seta leva a **um** ladrilho de ação: [pote ↑], repor ou liberar o insumo.
  - Some o [comanda ‖]: uma ação só, legível.
- *A resolução* (`RES`, `film.js:116`) segue a causa, com 14 q entre cada uma e não 6: o caixa (o pote enche)
  → a cozinha (o cartão do KDS limpa) → o salão (o prato chega e a mão baixa) → a entrega (a moto sai com a
  sacola).
- *Pronto quando:* com o som desligado e sem o texto, uma pessoa de fora descreve "achou a causa de três
  problemas e propôs uma ação". Teste com 3 pessoas antes de mostrar ao dono.

**E3. O toque escolhe o futuro no gráfico**

- *Onde:* `cartao.mjs:127–149` (o gráfico) e `cartaoState` em `film.js:508`, que ganha `escolha` e `anda`.
- *Como:*
  - A partir de `T.tap` (q320–334), o tracejado "sem ação" cai para 25 % de opacidade e a linha "com ação"
    engrossa de 3,5 para 4,5.
  - Durante a resolução (q336–378), um ponto carvão, o "agora", anda sobre a linha sálvia e chega ao fim no
    quadro em que o último sinal se resolve: o previsto acontece.
  - Nas pontas, o relógio terracota do sinal fica no fim do tracejado e um ✓ sálvia no fim da linha cheia.
    Isso tira a dúvida "subir = pior?".
  - Apague o relógio genérico do eixo y (sobra) ou troque-o pelo mesmo glifo.
- *Pronto quando:* em q330 e em q378 o gráfico é visivelmente diferente de q300.

**E4. Uma montagem própria: o pôster só com o ponto, cada linha traz o seu L, e no fim os L voltam**
(responde às perguntas 2 e 7)

- *Onde:*
  - `cantoSvg` (`film.js:484`): a posição do L vai de `PORTA[b]` até `cornerOuterInMark(...)`, com
    `prog(f, s.linha[0], s.linha[1], "mover")`, e `k` vai de 3 a 8. Antes de `s.porta[0]` o L não existe. O
    `eco` vira o encaixe.
  - `anelSvg` (`film.js:461`): no pôster não há anel. A volta (`T.sweep`) **desenha** o anel do zero, e
    depois do fechamento do cartão ele fica a 25 % (ver D3) até a desmontagem.
  - `pontoSvg`: o ponto está sempre lá; é o pôster.
- *Fechamento como um gesto só:* depois que o cartão volta à marca, os 4 L voltam pelas linhas até as portas
  e afundam nelas. As portas fecham e o anel se apaga para trás. No mesmo gesto e na mesma curva (como a
  desmontagem do login, q420–450), o mundo volta ao pôster: o garçom, a mesa, e a moto, que para.
- *Tempo sugerido (16 s):*

  | Quadros | O que acontece |
  |---|---|
  | q0–13 | pôster |
  | q14–30 | micro-laços; o ponto respira |
  | q30–120 | 3 sintomas de 30 q cada, e cada um traz o seu L |
  | q120–160 | a volta acha a causa (BL), o 4º L entra e a marca se completa; os 4 pulsos batem juntos |
  | q160–200 | o cartão abre |
  | q200–270 | o conteúdo do cartão |
  | q270–300 | leitura |
  | q300–316 | o toque |
  | q316–334 | a escolha no gráfico |
  | q336–378 | a resolução causal |
  | q384–420 | o cartão se apaga e fecha na marca |
  | q420–462 | a desmontagem coletiva |
  | q462–479 | parado |

- *Pronto quando:* o 2º segundo tem energia ≥ 25 (hoje 8,1). O pôster é o restaurante com o ponto, sem a
  marca cheia. A marca cheia aparece em menos de 2 s do filme. O `validate` continua PASS (q0 ≡ q480,
  26 quadros parados).

**E5. O cartão sem clarão e sem ficar vazio**

- *Onde:* `cartaoSvg` (`film.js:526–549`) e `T.open`, `T.limpa`, `T.close`, `T.rise` (`film.js:135–164`).
- *Como:*
  - O cartão abre **escuro**: `N.marfim` com contorno creme, como uma tela desligada. Só **acende** depois de
    aberto, em 8–10 q, como uma tela que liga, misturando `N.marfim` com o branco final.
  - O branco final é **#f5f1eb** (o `--night-ink` da seção), não `D.papel`.
  - A primeira linha de conteúdo (os selos do E2) já está lá quando a luz chega; nada de cartão branco vazio.
  - Na saída é o inverso: o conteúdo escurece com a luz e o cartão, já escuro, fecha.
  - O ponto sobe **por trás** e só aparece quando o cartão fica menor que ele. Isso elimina a "aba" (q402) e o
    "botão de gravar" (q405–408). A varredura pode ficar, mas sobre o cartão já escuro.
- *Pronto quando:* em nenhum quadro há cartão claro sem conteúdo. A maior variação de luminância média do
  cartão entre dois quadros vizinhos fica abaixo de 15 %.

**E6. Descongestionar q330–424**

- *Onde:* `RES`, `T.badgeOut`, `T.checkOff`, `T.erase`, `T.nodeOut`, `T.limpa`, `T.close`, `T.unframe`,
  `T.road.c/d` (`film.js:116–169`).
- *Como:*
  - A resolução tem 14 q entre sinais, em ordem causal (E2).
  - ✓, selos, linhas e portas saem **juntos**, numa curva só de 12 q (um "suspiro", não 5 cascatas).
  - A segunda parada da moto (`T.road.d`, q398–422) sai do fechamento e vai para a desmontagem coletiva (E4).
    Antes disso a rua pode seguir andando em velocidade constante.
  - O cartão fecha num gesto só (E5).
- *Pronto quando* (`review/energy.mjs`): nenhum segundo depois do toque passa de 20 (hoje 31,6), o pico do
  fim fica na desmontagem e não no "acalma", e q336–378 mostra 4 eventos separados por pelo menos 0,4 s.

**E7. O cozinheiro visível** (barato)

- *Onde:* `cenas.mjs:48` (`COR_GENTE.cozinheiro`).
- *Como:*
  - Pele `N.terracota900` ou `N.mostarda`, no lugar de `N.terracota200` (1,12 : 1).
  - Dólmã clara, no lugar de `N.branco` noturno: `D.pedra` (#e8e2d6, 11,3 : 1 sobre o fundo da cozinha) ou o
    mesmo branco do dia da touca. Os botões e o detalhe interno vão em `TRACO_SOBRE_CLARO`, como pede
    `style-noturno.js`.
  - Confira que a dólmã não puxa o olho mais que o cartão: use `D.pedra`, não `D.branco`.
- *Pronto quando:* a silhueta do cozinheiro dá ≥ 3 : 1 sobre a cozinha, como a dos outros.

### Desejáveis (depois dos essenciais, em ordem)

**D1. O garçom com peso, ou parado.**

- Se ele ainda viajar: troque de perna com `passo` alternado 0,5 ↔ −0,5 a cada 5 q, incline 3° na direção,
  faça um vaivém vertical de 2 px por passo e uma antecipação de 2 q antes de sair e de chegar
  (`salaoState`, `film.js:246`; `salaoCena`).
- Na volta, **ele vira** (`lado: -1`): a cabeça gira 1–2 q antes do corpo, em vez de andar de costas.
- Melhor ainda: como `#visao` já faz "o garçom vai à mesa", ele começa perto da mesa e resolve com um gesto
  (pousar a bandeja, `OBJETOS.bandeja`, ou `ergueObjeto`), sem viagem nenhuma.

**D2. O tablet do gerente:** passe para a mão da frente, aceso na paleta do dia, junto ao peito
(`film.js:591–592`). O toque passa para a outra mão. Se não couber, tire o tablet e assuma que o cartão é a
tela dele.

**D3. O anel fraco com paridade de contraste:** `ANEL_FRACO = mix(N.papel, N.terracota, 0.38)`
(`film.js:105`) dá 1,44 : 1, igual ao dia (1,45). Hoje dá 1,24. Com isso a marca volta a ter anel à noite.

**D4. O celular (escala 0,29):**

- pulso `r` 14 → 18 e traço do glifo 2,4 → 3 (`sinalSvg`, `glifo`);
- faíscas `r` 5,5 → 7;
- linha 2 → 2,5 px com `tinta(0.65)` (`LINHA`, `film.js:412`);
- os selos do cartão (E2) com pelo menos 20 px no master.

Refazer `review/secao.mjs` em 390×844 e conferir que o glifo lê.

**D5. Leitura antes do toque:** de 0,2 s (q300 → q306) para cerca de 0,6 s. Com a tabela do E4, isso já vem.

**D6. Assimetria na periferia:** a decoração e as pontas livres em constelação menos espelhada, como no pôster
do login. Isso tira a cara de "emblema" da cruz 2×2.

---

## Decisão para o dono (não é correção)

**A cor da Sinapse.** No site, a Sinapse é **azul**: o mascote ao lado do título e o token `--ai-night`
#7cb4ff da seção. No filme, a Sinapse é a marca terracota, porque o briefing diz "sem azul". Lado a lado, o
visitante vê um bicho azul no título e uma marca vermelha "ligando os pontos". Vale perguntar ao dono se as
faíscas e as linhas da Sinapse (e só elas) podem usar o azul noturno da seção, ou se a Sinapse no filme é
mesmo a marca. Hoje o filme diz "quem liga os pontos é a MaWall", não "é a Sinapse".

## O que manter, custe o que custar

- a paleta noturna e o método de paridade;
- as telas acesas na paleta do dia;
- o ponto que vira o botão da decisão;
- a mira dos colchetes;
- a geometria das portas a 45°;
- a rua do motoboy;
- o toque quieto;
- o contrato do ao vivo e a emenda (validate PASS, 0 nível na emenda).
