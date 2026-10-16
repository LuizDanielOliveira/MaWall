# Notas — "Todos os canais, um padrão" (#canais)

16/10/2026. Filme da seção `#canais` do site, no motor, no kit e no contrato do ao vivo do login.

- Storyboard: `01-storyboard.md`
- Críticas independentes:
  - `CRITICA.md`: 6,0/10 na primeira versão;
  - `CRITICA-2.md`: 8,0/10, "mostrar ao dono".
- Prévia: `render/preview.mp4`

## O que tem nesta pasta

| Arquivo | O que é |
|---|---|
| `01-storyboard.md` | 15 quadros com timecodes, composição, zonas e emenda (versão da rodada da crítica) |
| `film.js` | o filme inteiro (detalhe abaixo); `LAYER_KEYS` (48) e `buildFilm` |
| `art/fichas.mjs` | as 4 fichas (r 16), o cartão-padrão e o chip da origem; a **tradução desenhada**: a ficha achata, o cartão abre da linha pela dobradiça, o chip cai e as barras se desenham |
| `art/comanda.mjs` | a comanda-padrão do KDS (84 × 152): origem, cliente, itens, pagamento e prazo; estados novo, pronto e destaque (75 %) |
| `art/cenas.mjs` | as 7 cenas: Salão, Site próprio, Delivery (o lado do cliente, com a motinho no app), Balcão, KDS, Passe (com o sino), Chapa |
| `CRITICA.md`, `CRITICA-2.md` | as críticas independentes (não editadas por mim) |
| `render/` | saídas das ferramentas (fora do git; refazem-se da fonte) |

O que `film.js` contém:
- a folha de tempo `T`: montagem, pedidos, liberações, clímax e desmontagem;
- o layout;
- as janelas com dobradiça e as camadas que entram e saem;
- o KDS de vagas fixas;
- fichas, tradução e cartão;
- rastros;
- fios e nós;
- a prensa, o palco e o anel;
- colchetes, constelação e gente.

Do kit do login entra por import, sem cópia:

| Arquivo | O que vem dele |
|---|---|
| `engine.js` | `windowSvg`, `cornerRectPath`, curvas, `strokeReveal`, contexto |
| `style.js` | paleta, traço, curvas, a marca |
| `layout-final.mjs` | `cantoPath`, `cornerOuterInMark`: a marca e o colchete em qualquer escala |
| `art/pessoa.mjs` | os bonequinhos, `juntas`, `OBJETOS` |
| `art/util.mjs` e `art/kit-b.mjs` | as primitivas e `roundedPolyline`/`pointAt`/`subD` |

Nada em `art/login-motion-flat/` nem em `restaurant-os/` foi editado.

## Como refazer (de `art/login-motion-flat/`)

```sh
$env:FFMPEG = "C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\.local\dev\tools\python\imageio_ffmpeg\binaries\ffmpeg-win-x86_64-v7.1.exe"
node capture.mjs --film canais [--jobs 2]                        # render/frames + render/preview.mp4
node validate.mjs --film canais --video render/preview.mp4       # emenda + contrato + ao vivo + zonas
node review/sheet.mjs --film canais --list chaves --cols 4 --w 480   # render/folha.png (12 quadros-chave)
node review/secao.mjs --film canais --frames q0,q140,q270,q402   # render/secao/: abertura, tradução, Balcão, pôster
node review/posters.mjs --film canais                            # render/poster/: poster.* (q 402, o clímax) e abertura.* (q 0)
node review/energy.mjs --film canais                             # ritmo por segundo
```

Com a máquina carregada, o Chrome sem cabeça às vezes não abre a porta de depuração a tempo
("127.0.0.1:undefined"). Nesse caso é só rodar de novo, ou usar `--jobs 2`.

---

## Rodada da 2ª crítica (16/10, noite)

A 2ª crítica deu **8,0/10, "mostrar ao dono"**. Ela não apontou nenhuma correção essencial. O
coordenador pediu três ajustes antes de mostrar, e eu acrescentei um quarto, barato.

### O que mudou

1. **O ao vivo começa em q 0, na abertura** (`START_FRAME = 0`; era 402). Antes, o filme entrava na
   tela no clímax e desmontava 0,4 s depois. Agora a seção recebe o visitante com a marca e as
   fichas, a rede brotando em 1 s e a primeira ficha correndo em cerca de 3 s.
   - O clímax (q 402) ficou só como pôster do modo parado (movimento reduzido, Save-Data).
   - `render/poster/abertura.*` é exportado como na jornada: svg 4,0 KiB, @2x.webp 13,4 KiB,
     png 17,8 KiB.
   - A abertura do ao vivo caiu de 67,5 para 3,9 KiB, porque o quadro inicial é só a marca.
2. **O canal D é o Balcão** (o telefone saiu). O site lista "Salão · Balcão" como módulo ativo, e o
   parágrafo da seção fala em "caixa"; "Caixa · Pagamentos" está "em desenho" na letra miúda.
   - Por isso, nada de cobrança: sem maquininha aprovando, sem gaveta, sem pagamento.
   - A cena (216 × 120):
     - a cliente **em pé no balcão**, de boné, ergue a mão aberta e pede;
     - a operadora (a mesma personagem da antiga atendente do telefone) a olha, estende o braço e toca o terminal;
     - o pedido sobe na tela e vira o check;
     - o tíquete do pedido sai da impressora para o lado da cliente;
     - ela o pega e segura no peito.

     O gesto é inteiro, com causa e efeito, como pediu o coordenador.
   - O que separa do Salão: a cliente está em pé num balcão com terminal de mesa, o garçom está na
     mesa com a Smart na mão.
   - O balcão tem portas de armário no lugar da gaveta.
   - Ficha: losango **salvia800** (era terracota900), com o chip e o rastro na mesma cor.
3. **Montagem concentrada** (desejável D5 da 2ª crítica). A marca respira sozinha (q 14–24) e depois
   **lança** o cacho num gesto só, em q 28–59 (antes ia de q 16 a q 79).
   - Os cantos mordem 9 px e soltam quando os fios saem.
   - As janelas abrem quase juntas, 8 q cada.
   - O conteúdo entra em 6–9 q, o monitor desce em 10 q e as comandas caem em q 46–59.
   - Seguem 0,5 s de respiro até o primeiro pedido.
4. **Delivery que lê como delivery** (desejável D1 da 2ª crítica). O celular da cliente cresceu
   (1,6 × 2,6 cabeças) e o app tem:
   - a sacola térmica no cabeçalho mostarda;
   - o mapinha com a rota tracejada até a casa;
   - **a motinho** (rodas, baú terracota900, capacete mostarda), que anda um trecho da rota depois
     do "pedir".
5. **Sem micro-espera na prensa dupla** (D7 da 2ª crítica, extra). Atrasar a saída da losango,
   como a crítica sugeria, não bastava: a curva `mover` desacelera no fim do funil e a ficha
   continuava quase parada na porta. Agora a 2ª ficha da prensa dupla **acelera** no funil (curva
   `sair`) e só desacelera no passo para dentro do palco. A prensa dela foi para q 326, quando o
   cartão do delivery já está saindo. Além disso, o palco fica aberto entre duas prensas seguidas
   (antes ele piscava rosa entre elas).

Mantive tudo o que a crítica pede em "o que manter": a composição, a prensa inteira, a aceleração
24 / 16 / 12 / 10, o "pronto" durante a corrida com a vaga tracejada e a impressão, os rastros, o
clímax mostarda com os chips, o sino no passe, a chapa e o garçom só com a Smart. A atuação da
atendente virou a da operadora do balcão.

### Energia da montagem, antes e depois

A janela visível é y 62–748, a caixa de 2,1:1 do desktop. Medi com o mesmo critério do
`energy.mjs`, com um script meu no scratchpad.

| Medida | Antes (2ª crítica) | Agora | Login |
|---|---|---|---|
| Montagem s1, quadro inteiro | 84,9 (e s2 44,7) | **112,0** (e s2 **2,3**) | 83,0 (s2 9,6) |
| Montagem s1, janela visível | 99,8 (medido pela crítica) | **133,0** | 181,0 |
| Montagem ÷ mediana do miolo, janela visível | 6,5× | **8,6×** | 17,7× |
| Desmontagem s14, quadro inteiro / janela | 90,5 / 106,7 | 91,8 / 109,0 | 87,0 / 192,1 |

A montagem agora é um soco de 1 s, seguido de quase nada (s2: 2,3, contra 9,6 no login). Ficou
**33 % mais forte** na parte visível, mas continua abaixo do login (133 contra 181). O login
desmancha a marca inteira e a voa em painéis grandes; aqui a marca fica inteira, porque precisa
estar lá para a prensa.

### Rodadas de stills nos pontos mudados

1. **Balcão** (q 240–300): a 1ª versão tinha a mão da cliente esticada até a tela ao pedir, e no fim
   a mão subia ao boné sem o tíquete (lia como coçar a cabeça). Refeito com alvos de IK: a mão
   aberta à altura do ombro, a pega na impressora e o tíquete seguro no peito, sempre visível.
2. **Delivery** (q 250–300, e o celular ampliado): a sacola, a rota, a casa e a motinho andando leem.
3. **Montagem** (q 20–72): o lançamento, as janelas em rajada e as comandas caindo por q 58.
4. **Prensa dupla** (q 300–332): achei a parada da losango na porta, a troca de curva resolveu, e
   achei também o palco piscando rosa entre as duas prensas, que corrigi.
5. **Balcão sem cobrança** (depois da correção do coordenador): portas de armário no lugar da gaveta.
6. **Compostos da seção** em q 0, q 140, q 270 (Balcão) e q 402, nos 5 tamanhos.

### Medidas (fonte final)

**validate — Veredito: PASS**

| Item | Resultado |
|---|---|
| emenda SVG | sem o atalho, q 468–480 e q 0–13 idênticos à abertura: 26 quadros parados |
| contrato do ao vivo | 48 camadas, 481 quadros, q 480 ≡ q 0 por camada; **abertura q 0** e pôster q 402 — PASSA |
| player em Node | **480/480** quadros reproduzidos a partir de **q 0** — PASSA; abertura do ao vivo 3,9 KiB; 12.812 setAttribute (p95 53 por quadro); markup novo p95 1,70 KiB por quadro (máx. 15,3); 108 trocas de camada inteira |
| emenda no pixel | 0 nível |
| zonas calmas | 0 % |

**Prévia**: `render/preview.mp4`, 1440 × 810, 16,00 s, 1,08 MB.

**Pôster** (q 402): svg 72,5 KiB, @2x.webp 102,6 KiB, png 101,7 KiB. **Abertura** (q 0): svg
4,0 KiB, @2x.webp 13,4 KiB, png 17,8 KiB.

**Energia, quadro inteiro, por segundo**:

| Segundo | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Energia | 4,6 | **112,0** | 2,3 | 10,4 | 10,6 | 9,1 | 15,5 | 12,1 | 12,2 | 20,6 | 17,9 | 12,7 | 20,5 | **32,4** | **91,8** | 23,0 |

- As chegadas continuam ≤ 22, e o clímax continua sendo o pico da parte central.
- Na janela visível: 5,5 / **133** / 2,8 / 12,4 / 12,5 / 10,8 / 18,4 / 14,4 / 14,5 / 24,4 / 21,2 /
  15,0 / 24,3 / **38,5** / **109** / 27,3.

### Autocrítica (depois da 2ª crítica)

- A montagem subiu de 100 para 133 na parte visível, mas não chega ao soco do login (181). O resto
  só viria desmontando a marca, e aí ela não estaria inteira para a prensa.
- O Balcão é novo e foi revisado em duas rodadas. A cliente de boné e a operadora leem, mas a
  operadora ainda aparece pouco acima do balcão (busto curto). A impressora e o tíquete são
  pequenos: no celular, o tíquete é um traço.
- A motinho do app tem cerca de 10 px CSS no desktop. Lê como "moto na rota" de perto; de longe, o
  que diz "delivery" é o conjunto: a casa, o sofá, o app mostarda e a sacola.
- O losango do Balcão em salvia800 e o quadrado do Site em sálvia são dois verdes. As formas e o
  valor (claro e escuro) separam os dois, mas a paleta dos chips ficou com dois frios e dois quentes.

---

## Rodada da crítica (16/10, tarde)

> Histórico. Nesta rodada o canal D ainda era o Telefone e o ao vivo começava no clímax; na rodada
> da 2ª crítica, acima, o canal virou Balcão e o ao vivo passou a começar em q 0.

A crítica deu 6,0/10: "não mostrar ao dono ainda". Apliquei todas as essenciais, na ordem pedida.
Primeiro E1 + E4 (tempo), depois E2 (tradução), depois E5 + D1 (cenas e composição), depois E6
(clímax) e, por último, E3 (montagem). Das desejáveis, fiz as três pedidas (D1, D2 + D3, D4) e
mais D6, D7 e D8.

### Item por item

| Item | Estado | Como ficou |
|---|---|---|
| **E1** batidas separadas, causa certa | feito | O "pronto" sai **durante a corrida da ficha no funil**: selo sálvia, o cozinheiro bate no sino e a comanda enrola para cima. A vaga fica **vazia e tracejada esperando**; o KDS fica **parado durante a tradução**; o cartão chega numa vaga livre, vivo, e esfria. Fui além da letra da crítica: tirei a esteira (ver "Decisões"). Pico de energia das chegadas: **10,4 / 15,5 / 21,6** (era 31,0 / 38,6 / 34,4 / 39,4; meta ≤ 22). |
| **E2** tradução grande, desenhada, que acelera | feito | 24 / 16 / 12 / 10 q. O ponto abre num **palco branco r 46** e os cantos fecham **19 px** (`sair` para fechar, `entrar` para soltar). O anel varre **na cor do canal** (lendo) e depois **em terracota** (escrevendo). A ficha **achata** (y → 0,15) e o cartão **abre da linha pela dobradiça**; o chip cai no cabeçalho e as barras se desenham. O cartão nasce **1,5×** (45 × 57) e encolhe para 30 × 38 no caminho. O morph polar saiu. |
| **E3** montagem de volta | feito | q 0 = a marca, a constelação em órbita e as 4 fichas em coluna. Os fios saem das frestas, as janelas abrem pela dobradiça em cascata (canais pela esquerda; KDS, passe e chapa pela direita), o monitor desce do teto e as comandas caem. No fim desmonta, um empurrão por vez. **POSTER = START_FRAME = q 402 (o clímax)**, como o pôster alternativo do login. |
| **E4** sem fila na junção | feito | `espera` saiu. A rota termina na **porta do palco**; delivery e telefone chegam com **20 q de diferença** e a marca **morde duas vezes seguidas** (prensas a 304–316 e 324–334). Os dois cartões vão ao KDS em fila indiana e são impressos nas vagas 3 e 4, liberadas por um "pronto" duplo. Ressalva honesta: a losango para 4–6 q na porta do palco enquanto o cartão anterior sai. Não é na junção e se lê como "a próxima", mas é uma micro-espera. |
| **E5** bonequinhos e cozinha no nível do login | feito | **Delivery:** virou o lado do cliente (D4, abaixo). **Telefone:** um só ícone, o fone de mão; ela atende quando toca, leva à orelha, prende no ombro e anota, com o bloco e o fone perto dela (o braço dobra, nenhum alcance passa de ~2,9 cabeças). **Maquininha:** 1,02 × 1,5 cabeça (era 1,38 × 2,1). **Passe:** cozinheiro no centro e **o sino em cima do passe, na frente dele**; ele ergue a mão e bate (causa e efeito); passe subiu para piso 162, então a faixa de pedra morta caiu de 72 para 46 px. A parede ganhou luminária de calor e prateleira de panelas. |
| **E6** clímax como pico | feito | **Uma** passada de 24 q: as 4 comandas **sobem 6 px juntas** e acendem inteiras em mostarda a **75 %** (era 45 %); o **trilho mostarda acende de uma vez** na linha da origem. **Cada chip pulsa junto com a ficha da mesma cor** no nó da esquerda. A marca respira 10 px e 1,08; a gerente aponta. Energia **32,1**, maior que qualquer chegada (máx. 21,6). |
| **D1** fechar o buraco embaixo da marca | feito | Janela nova **Chapa** (680, 540, 268 × 180), com a segunda cozinheira, frigideira, chama, vapor e coifa. Ela divide a borda com o passe e joga a frigideira a cada comanda nova. A janela do sino saiu (o sino foi para o passe) e a barrinha foi para a periferia. Os blocos se aproximaram da marca: canais até x 470, KDS a partir de x 790. O cacho deixou de ser haltere. |
| **D2 + D3** fios em 90°, nós creme, colchetes | feito | Raio 0 em todas as rotas e fios; nós creme nas 4 quebras e na junção (que clica quando uma ficha passa); pontas livres com o ponto mostarda. Os dois cantos de fora do cacho (Salão em cima à esquerda, KDS em cima à direita) têm **canto-memória r 36 com o colchete terracota**, na opacidade do canto de origem (1 e 0,72). Os colchetes crescem no fim da montagem. |
| **D4** delivery sem tablet no restaurante | feito | O pedido nasce **do lado do cliente**: em casa, no sofá, com o app de faixa mostarda e o mapinha da rota; ela toca "pedir", o botão vira check e a ficha sai. Não há aparelho de aceite no restaurante. |
| D5 canal D coerente com o site | parcial | Continua "Telefone", mas com fone de mão moderno no lugar do telefone de mesa datado. Não virei "Balcão / PDV" nem conversa no celular: fica para o dono decidir junto com o texto da seção (que fala em "caixa"). |
| D6 faixa de chão no Site e no KDS | feito | mesinha de café sob o celular da cliente; bancada com potes sob o monitor |
| D7 celular | feito | chip da comanda 0,46 → 0,6; ficha r 14 → 16. Conferido no composto `390x844` num quadro de tradução (q 140): palco branco e cartão leem. |
| D8 convenção do KDS | feito | A mais antiga fica à esquerda. As vagas esvaziam da esquerda para a direita (Salão, Site, Delivery, Telefone), no sentido do funil. |

### Decisões que não estavam na crítica

- **Sem esteira no KDS.** A crítica pedia "as 3 andam em L+12…L+34". Medi três versões:

  | Versão do KDS | Energia das chegadas |
  |---|---|
  | esteira com as 3 comandas andando juntas | 35,5 / 40,7 / 51,0 |
  | esteira em cascata | 29,3 / 35,8 / 48,6 |
  | sem esteira | 10,4 / 15,5 / 21,6 |

  O que pesa é a comanda **inteira se mexendo**: cada uma repinta 1,1 % do quadro por quadro. Então
  cada comanda mora na sua vaga. A pronta sai **como persiana** (a borda de baixo do papel sobe, o
  conteúdo fica parado, 10 q) e a nova **é impressa** do cabeçalho para baixo (14 q), como um
  tíquete. É a mesma gramática de máscara da referência (§2.4) e é mais KDS. A queda e a subida de
  placa ficaram para a montagem e a desmontagem, onde a energia pode ser alta.
- **Esfriar em 42 q.** Uma comanda viva que esfria em 14 q mudava cada pixel dela por quadro e
  somava ~4 pontos em cada batida. Em 42 q o vivo dura mais e a mudança fica abaixo do limiar.
- **Porta do palco.** Na primeira montagem da prensa dupla, a losango chegava ao centro com o cartão
  do delivery ainda lá. Agora a rota termina na borda do palco e o último passo leva 6 q.

### Rodadas de stills nesta rodada

1. **Montagem** (q 0–80): a primeira folha veio com janelas "vazias". Era o meu ajudante de zoom
   juntando vários SVG numa página só, com ids de recorte (`k0`…) colidindo; consertado com um
   prefixo de id por quadro. Na folha certa, a montagem funcionou.
2. **Tradução** em tamanho real (q 126–154): o palco, a varredura em duas cores, a prensa, o
   achatar, a dobradiça, o chip e as barras leem. Defeito: o halo bege do cartão aparecia sobre o
   palco branco; agora o halo nasce só depois que o cartão sai do palco.
3. **KDS** (q 90–186): o "pronto" durante a corrida, a vaga tracejada esperando e o KDS parado na
   tradução leem.
4. **Prensa dupla** (q 244–340): achei a colisão da losango com o cartão do delivery e criei a porta
   do palco. Refeito: duas mordidas limpas, sem fila na junção.
5. **Clímax e desmontagem** (q 380–456) e **pôster** (q 398 → 402: o pôster passou para depois do
   pulso dos chips). Defeitos: no q 0 a hachura encostava no canto de cima à direita (andou); a
   frente do passe ainda estava alta (piso 150 → 162).
6. **Atuação** (telefone, delivery, sino, chapa): o alcance do fone esticava o braço no limite e
   aproximei o fone e o bloco. A batida no sino (ergue, bate, toca) e o lance da frigideira leem.
7. **Retomada**:
   - folha de 14 quadros da prévia capturada, conferindo E1, E3 e E4 no vídeo;
   - compostos da seção em q 0, q 140 (tradução) e q 402 (pôster), nos 5 tamanhos;
   - detalhe do pôster em alta resolução.

   Nenhum defeito novo.

### Medidas (fonte final)

**validate — Veredito: PASS** (`render/validate/report.json`)

| Item | Resultado |
|---|---|
| emenda SVG | `render(0) === render(16)`; sem o atalho (`raw: true`), q 468–480 e q 0–13 idênticos ao quadro de abertura: **26 quadros parados** |
| contrato do ao vivo | **48 camadas**, 481 quadros, `draw = layers().join("")`, q 480 ≡ q 0 por camada, abertura e pôster em q 402 — PASSA; maior quadro 68,3 KiB, maior camada `janela.salao` 10,2 KiB |
| o player em Node | **480/480** quadros reproduzidos pelos remendos de `motion-frames.js` a partir de q 402 — PASSA. Abertura do ao vivo 67,5 KiB. Custo: 12.942 setAttribute (p95 51 por quadro), markup novo p95 **1,92 KiB por quadro** (máx. 9,58), 105 trocas de camada inteira no laço |
| emenda no pixel | q 480 × q 0 e q 479 × q 0: **0 nível** |
| zonas calmas | `corte.topo` e `corte.base`: 0 % de tinta e de movimento |

Custo comparado:

| Filme | setAttribute | markup p95 por quadro | Observação |
|---|---|---|---|
| login | 10.935 | 0,78 KiB | — |
| este, primeira versão (sem montagem) | 8.414 | 0,34 KiB | — |
| este, agora | 12.942 | 1,92 KiB | ~18 % mais setAttribute e 2,5× o markup do login |

A diferença vem das janelas que nascem e somem com conteúdo na montagem e na desmontagem. Continua
na casa de poucos KiB por quadro.

**Prévia**: `render/preview.mp4`, H.264 Main, yuv420p, 1440 × 810, 30 fps, 16,00 s, 1,06 MB.

**Pôster** (`render/poster/`, q 402, o clímax):

| Arquivo | Tamanho |
|---|---|
| `poster.svg` | 67,5 KiB |
| `poster@2x.webp` | 97,9 KiB |
| `poster.png` | 97,6 KiB |

**Compostos** (`render/secao/`): q 0 (abertura), q 140 (tradução) e q 402 (pôster), nos 5 tamanhos.
No celular (350 × 263, x 180–1260) a história inteira cabe, com margens simétricas de 12 px do
master; o palco branco da prensa lê a 0,324.

**Ritmo** (`review/energy.mjs`, soma por segundo da fração de pixels que mudam):

| Segundo | Antes | Agora | O que é agora |
|---|---|---|---|
| 0 | 2,2 | 5,3 | abertura → a marca abre os fios |
| 1 | 6,2 | **84,9** | as janelas abrem (login: 83) |
| 2 | 31,0 | 44,7 | conteúdo, comandas caem |
| 3 | 18,3 | 10,4 | Salão; a ficha corre, a vaga se abre |
| 4 | 5,0 | 10,6 | a prensa de 24 q |
| 5 | 9,0 | 9,1 | o cartão vai, é impresso |
| 6 | 38,6 | 15,5 | Site; vaga 2 |
| 7 | 11,0 | 12,1 | prensa de 16 q, impressão |
| 8 | 8,1 | 12,6 | telefone toca |
| 9 | 34,4 | 21,6 | delivery + telefone + "pronto" duplo |
| 10 | 39,4 | 18,3 | duas mordidas |
| 11 | 26,9 | 13,0 | dois cartões impressos |
| 12 | 13,6 | 21,1 | as fichas renascem; esfriam |
| 13 | 14,4 | **32,1** | **clímax** (o pico da parte central) |
| 14 | 6,3 | **90,5** | desmontagem (login: 87) |
| 15 | 0,0 | 23,0 | os fios recolhem; repouso |

Trechos parados (≥ 6 q): q 0–14 e q 464–479.

### Autocrítica honesta (depois da rodada)

- **O KDS sem esteira é uma decisão minha.** A crítica pedia esteira. Troquei para cumprir a meta de
  energia, e a leitura ficou melhor (vaga vazia esperando, tíquete impresso), mas foge da letra. A
  ligação entre o cartão que entra no nó e a comanda impressa na vaga 3 ou 4, longe do nó, é um
  salto de lógica pequeno.
- **A prensa dupla tem uma micro-espera** de 4–6 q da losango na porta do palco. Não é a fila na
  junção que a crítica condenou, mas ainda é uma espera.
- **O custo do ao vivo subiu**: markup p95 de 1,92 KiB por quadro, 2,5× o do login. A montagem e a
  desmontagem cobram isso. Ainda é barato, mas é o filme mais caro dos que medi.
- **O Delivery do lado do cliente** resolve "sem tablet", mas o celular dela é pequeno e a única
  pista de "delivery" é o app mostarda com o mapinha. Pode ler como "pessoa no celular" antes de
  ler "delivery". O canal D continua "Telefone" (D5 ficou parcial).
- **O pôster amarelo** (as 4 comandas acesas no clímax) diz "um só padrão" com força, mas é um
  quadro mais pesado que o pôster calmo do login. Se o dono preferir, q 413 é o mesmo cacho com as
  comandas brancas.
- **A crítica pediu uma nova revisão independente antes de mostrar ao dono**, com folha lado a lado
  contra `login-motion-flat/review/keyframes.png`. Essa revisão ainda não aconteceu.

---

## Histórico: a primeira versão (antes da crítica)

Laço de regime com o cacho sempre montado: 4 pedidos, uma esteira no KDS (a comanda nova entrava
pela esquerda e a mais velha saía pronta pela direita) e um morph polar de 12 q na marca. Seis
rodadas de stills levaram a:
- cenas refeitas;
- rastros coloridos;
- a marca de 170 → 204 px;
- margens simétricas no celular;
- clique na junção.

O validate passava (45 camadas, 480/480). A crítica apontou:
- não encantava (sem montagem);
- a tradução era pequena e amorfa;
- o KDS reagia antes de o cartão chegar, com 8 coisas em 0,93 s;
- a fila na junção dizia "gargalo";
- os bustos estavam fracos;
- o clímax era mais fraco que as batidas.

Tudo isso foi tratado na rodada acima.
