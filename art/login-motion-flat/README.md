# Motion chapado do login — motor, palco e captura

Fundo animado do login do Restaurant OS: a marca se abre nas quatro estações
(salão, cozinha, entrega, caixa), o anel vira a rosca, um pedido percorre o
anel e tudo volta a ser a marca. Lei visual em `01-estilo.md`; roteiro
executável em `03-storyboard-final.md`; números em `src/style.js` e
`src/layout-final.mjs`.

Master 1440 × 1440, 30 fps, **16,0 s (480 quadros)**, laço sem corte (q 480 ≡ q 0).

**O filme é `src/film.js`**; toda deixa mora na tabela `T` do topo do arquivo
(o `03-storyboard-final.md` está superado no mapa de tempo: ver a nota no topo dele).
`src/score.js` é uma versão antiga (17 s), mantida só como histórico.

> **Fonte única (revisão d).** O motor e a arte moram no app do login:
> `restaurant-os/apps/web/src/auth/brand-motion/` (`engine.js`, `film.js`, `style.js`,
> `layout-final.mjs`, `art-loader.js`, `placeholders.js`, `art/*.mjs`). Onde este README
> (inclusive o histórico das revisões) diz `src/film.js`, `src/art/…` etc., é lá. Ficam nesta
> pasta só as ferramentas e o que é delas: `src/server.mjs`, `src/mobile-boxes.mjs`, as
> pranchas e o `src/score.js` histórico. Todas importam do app pelo caminho relativo
> `../../restaurant-os/apps/web/src/auth/brand-motion/…` (`MOTION_REL` em `src/server.mjs`).

### Revisão 09/10/2026 d (o login roda o filme ao vivo, em vetor)

- **Sem vídeo.** O login não toca mais MP4: um worker roda este mesmo filme e manda, por quadro,
  só as operações de DOM que mudaram; o thread principal aplica (comportamento, arquitetura e
  números em `restaurant-os/docs/design/login-motion.md`). Os dois MP4 e o pôster recortado do
  celular saíram de `public/assets/brand`; fica um pôster SVG (q 382), que é o LCP.
- **`film.js` em camadas.** `buildFilm()` expõe `LAYER_KEYS` (52 camadas estáveis, na ordem de
  desenho) e `layers(f, ctxFor)`; `draw(f, ctx)` virou `layers(f, () => ctx).join("")` e devolve
  o mesmo quadro de antes byte a byte (comparado nos 481 quadros dos modos normal, `raw`,
  `isolate: "cantos"` e `"sem-cantos"`). `engine.js` ganhou `createContext(ns)` e
  `renderer.renderLayers(t)` (cada camada com os próprios recortes, ids `lm<camada>-k<n>`).
- **`export-login.mjs` só exporta o pôster** (o quadro `--start`, padrão 382) e reescreve
  `login-motion-assets.ts` (`poster`, `frame`, `size`, `viewBox`); com `--install` apaga os
  arquivos da era do vídeo. Não precisa mais de `render/frames`.
- **O palco** é servido da raiz do repositório, mas só esta pasta e a do motor são entregues;
  `${url}/stage.html` continua sendo o palco (`/` redireciona). As listas de arte vêm de
  `listArt(ROOT)` (`src/server.mjs`).
- **Prova da igualdade**: `restaurant-os/apps/web/scripts/bench-login-motion.mjs` desenha os
  quadros 0, 100, 140, 226, 324, 362 e 382 com o worker de produção e compara com
  `render/frames` (2880 px): diferença só de antisserrilhado (média ≤ 0,009 nível).

### Revisão 09/10/2026 c (crítico de estilo: a batida cobria gente)

- **Defeito**: na batida "Pessoas no centro" (q 358–372, pior em q 362–366) os colchetes
  engordavam 16 → 36 px PARA DENTRO e recuavam 9 px para o centro: o L do Salão cobria a cabeça e
  o ombro do garçom, o da Cozinha a coifa, o do Caixa a mão com o cartão e o balcão, o da Entrega
  o mapa. Medido antes da correção (`review/colchetes.mjs`): até 1.038 px de traço escuro e
  ~14 mil px de conteúdo novos sob os L em q 362–363.
- **Correção — cada braço engorda para onde há papel livre** (`GROW` em `src/film.js`,
  `cantoForaPath` em `src/layout-final.mjs`): o contorno de dentro do colchete fica onde está o
  colchete em repouso; o de fora recua para fora da janela (raio externo 48 px, o do L da marca);
  as pontas recolhem ao engordar (o colchete se fecha no canto). No pico (q 362):
  - **Salão e Caixa**: os dois braços 34 px para fora (16 → 50 px).
  - **Entrega**: o braço deitado 34 px para fora; o de pé só 6 px (a sacola da cliente está 16 px à
    direita e por dentro é o mapa).
  - **Cozinha**: para fora não dá (o pausar do celular de 390–430 px fica logo acima e à direita) e
    por baixo pende a coifa: o braço deitado sobe só 7,5 px (com o canto r 48, o máximo que não
    entra na caixa do pausar de 412 px) e o de pé engorda 28 px para DENTRO, na parede vazia entre a
    coifa e a panela; a ponta recolhe cedo para passar acima do vapor (eco do clique, fogo ligado).
  - O **eco do clique** de cada estação (+7 px) usa a mesma regra (antes também engordava para dentro).
- **A hachura** desceu 30 px (topo em y 464, era 434): continua colada à janela do Salão, logo
  abaixo da ponta do colchete, que agora engorda para fora por cima dela. Muda o q 382, por isso o
  `poster-climax` foi refeito.
- **Força da batida mantida, medida**: sem recuar e com o contorno de dentro parado, a energia de
  movimento da batida (`review/energy.mjs`, q 344–372) caía de 15,2 para 13,6. Com o crescimento
  acima, o ponto +16 % (era +12), os nós da borda +50 % (eram +35) e o anel de papel de 6 px (era 5)
  ela voltou a **soma 15,2, pico 1,57 %** (antes: 15,2 e 1,60 %, medidos com a mesma ferramenta nos
  quadros da versão antiga reconstruída byte a byte); continua o maior lance do pedido (a janela
  seguinte de 28 q soma 6,8). Os nós de porta ficaram em +20 % (a +28 % o da Entrega encostaria na
  etiqueta E5).
- **Prova**: `review/colchetes.mjs` (novo) — com o cacho montado (q 56–415), nenhum quadro em que a
  batida ou o eco cubram algo além do que o colchete em repouso já cobre (traço escuro nem conteúdo);
  stills q 350–380 olhados um a um; varredura de 1 quadro a cada 10 do laço inteiro: nenhum L ou
  colchete sobre cabeça ou rosto (na viagem o L passa só sobre molduras, nós e o pino que afunda,
  como já era); `validate.mjs` PASSA com o pausar e a marca do celular em 0,00 % nos 13 tamanhos.

### Revisão 09/10/2026 b (segundo painel de 3 lentes) — superada pela revisão c na batida

- **Abertura e volta sem lascas**: o painel em voo deixou de ser uma máscara. As janelas do bloco
  **escalam juntas** da dobradiça (o canto de dentro) até o L, cada uma inteira, com cor e moldura;
  perto da marca (abertura < 30 %) a grade vira **uma silhueta lisa** (as cores convergem para a do
  bloco e as linhas internas somem): um L claro que sai de baixo do L da marca e, na volta, entra
  debaixo dele. O conteúdo que já entrou escala com a janela (`windowSvg` ganhou `local`).
- **O L não fica carimbado**: na volta o colchete viaja fino e só engrossa entre 40 % e 94 % do
  empurrão (curva `mover`); vira o L no pouso.
- **Painel vazio quase não existe**: as cenas entram a ~2/3 da viagem do L (`T.scene` 39/43/46/48)
  e, na volta, afundam DENTRO do painel que encolhe; um empurrão por vez (Caixa → Entrega → Cozinha
  → Salão, no máximo dois andando juntos). Energia (`review/energy.mjs`): pico da montagem 4,73 %,
  do rebobinar 4,67 % (somas 95 e 99).
- **Rosca na volta**: o contorno some, os vãos fecham e as cores convergem (q 408–416); depois a
  faixa lisa afina numa varredura anti-horária contínua, colada ao anel (q 416–434). Nada boia.
- **"Pronto" aceso = terracota900** (o branco era mais claro que o apagado terracota200: a barra
  invertia e o segmento lia como buraco).
- **Batida "Pessoas no centro"** é o lance mais forte do pedido: colchetes 16 → 36 px recuando 9 px
  para o centro, ponto +12 %, nós +20 %, nós da borda +35 %, e dois anéis (papel 5 px e carvão
  55 % 2,5 px) nascem do ponto e passam da rosca (r 46 → 132). *(Revisão c: os colchetes passaram
  a engordar só onde há papel livre e sem recuar; ponto +16 %, nós da borda +50 %, papel 6 px.)*
- **Gente** (`pessoa.mjs`, `figurantes.mjs`): braços 0,52 cabeça (eram 0,42), tronco e quadril 15 %
  mais largos, pernas mais cheias; luva aberta (`pose.maoAberta`). A gerente aponta com o cotovelo
  dobrado e o antebraço em diagonal para a marca; a cadeirante ergue a cabeça e a mão.
- **Dois chãos, presos ao desenho**: a dupla do pôster fica **à esquerda da marca, no chão da base
  dos L (y 786)** e, na abertura, anda 152 px para a esquerda com o canto do Caixa (fica ao lado do
  balcão K1); a cliente com a criança fica no prolongamento da base do cacho (y 986, à direita do
  mapa). A cliente do Caixa saiu.
- **Respiro**: saíram a ponta livre da Cozinha e a aba do E1; a aba sálvia assenta na base da
  Cozinha (y 602); a barra terracota foi para a direita da marca no pôster (equilibra a dupla) e
  desce com a Entrega até debaixo do mapa, passando por baixo do braço do L.
- **Nós**: "feito" é um ponto sálvia no miolo branco (os quatro discos cheios liam como checklist).
  O KDS pende de um suporte de teto (o pé pousava no nó da Cozinha) e o busto do E2 andou 14 px
  (o nó cobria o ombro); os dois ficam ≥ 8 px dos nós.
- **O pedido mais legível**: halo de papel da ficha 6 px (era 4); o celular do E2 não acende mais no
  CHEGA (dividia o olho); o ENTREGUE é escalonado: rota → pino (q 270) → aviso no celular (271) →
  sacola (274) → bandeja do garçom (282). A rota entregue esfria para o terracota da marca (no
  terracota200 sumia e o mapa virava planilha).
- **Rebobinar em ordem**: o pino afunda com o mapa; a rua (com as árvores) desce logo atrás da moto.
- **Celular medido onde acontece** (ver "Fora desta pasta" e `src/mobile-boxes.mjs`).

### Revisão 09/10/2026 (painel crítico de 3 lentes) — superada pela revisão b onde divergir

- **Pôster (q 0)**: sem as 4 tampas e sem os chevrons (liam como "avançar" de player). A marca
  com uma constelação assimétrica de 6 peças (hachura, quadrado carvão, barra com tampa, aba
  sálvia, quadrado mostarda, quadrado vazado) e duas pessoas numa linha de chão olhando a marca:
  a gerente aponta, uma cliente em cadeira de rodas olha para cima. Na abertura cada peça viaja
  com o seu bloco até a periferia do cacho; no fim volta. **Pôster alternativo** para o modo leve
  (o Mac do dono): q 380, o clímax parado (`review/poster-climax.png`, `POSTER_CLIMAX` em film.js).
- **Sem ladrilhos**: cada bloco é UM painel com dobradiça que o L da marca puxa aberto (a máscara
  vai do canto de dentro do bloco até o canto do L, com o arco r 48 do L e moldura enquanto anda)
  e empurra de volta no fim. Acabaram o confete, as lascas, a planilha vazia e o campo de miras.
- **A marca não leva adesivo**: os nós de porta são desenhados por baixo dos L em viagem.
- **O pedido legível**: ficha r 14 (era 11) com halo de papel e contorno 2,5; nós r 17; a moldura
  da estação ativa acende (carvão 55 % → 92 %, 1,75 → 2,6 px) do clique até a resposta assentar.
- **Colchetes de 16 px** em repouso (eram 9): os quatro cantos ainda leem como os L da logo.
  Batida final: colchetes 16 → 28 px, ponto +9 %, e um anel fino nasce no ponto e abre até a rosca.
- **Rosca**: infla segmento por segmento do anel fino (sem a faixa rosa); na volta o contorno some
  antes de a cor convergir. Contorno 1,75; o segmento "pronto" acende em BRANCO (a rosca toda
  acesa estava pesada, com cara de gráfico de KPI).
- **Gente** (`src/art/pessoa.mjs`): braços com cotovelo, calça em duas pernas com passo (postura
  em S), tronco que inclina, cabelos novos (black power, comprido, lenço, boné, raspado),
  cadeira de rodas. Elenco de fora (`figurantes.mjs`): gerente e cliente cadeirante no centro
  (estão no pôster; na batida ela aponta mais alto e a cliente acena), cliente do Caixa de boné
  (estende o celular no PAGO), cliente com a sacola de mãos dadas com uma criança (ergue a sacola
  no ENTREGUE, a criança pula). **E2 virou busto** da cliente com o celular (o tubo rosa saiu); o
  celular também acende no CHEGA (o pedido chega pelo salão OU pelo app).
- **Vocabulário de entrada variado**: a moto entra andando e vai embora pela direita, a prateleira
  do KDS cresce como barra e o monitor desce nela, a porta do Salão (S3) rola como cubo (como C3/K2).
- **Repouso vivo**: três peças derivam 3–5 px e o indicador "ao vivo" do KDS pisca devagar.
- **Rebobinar sequencial e mais lento** (q 392–468): ligações, abas e figurantes saem (as linhas de
  chão recolhem junto), o rastro drena sozinho, as cenas afundam um bloco por vez, a rosca murcha
  no anti-horário e só então os L empurram os painéis. Pico 3,2 % de pixels/quadro, igual ao da
  montagem (3,05 %); antes era o dobro.
- **Detalhes que sumiam a 0,66**: mapa de mesas maior (S2), etiqueta maior com 7 listras (E5),
  tablet da gerente com um ícone só; a rota do E1 começa num marcador INTEIRO dentro do mapa.
- **Celular**: recorte de largura inteira 1440 × 960 em y 8 (`style.js FRAME.mobileCrop`), escolhido
  por `review/mobile.mjs` (ver as medidas).

### Integração no login (feita em 09/10/2026)

Desde a revisão d o login roda o filme **ao vivo em vetor** e `export-login.mjs` só gera e instala o pôster SVG; o comportamento e o enquadramento finais estão em `restaurant-os/docs/design/login-motion.md` (o desktop centraliza o cacho a 51 % da altura, por unidades de container, em vez do `object-position`). A lista abaixo é o registro histórico das decisões medidas da era do vídeo; continuam valendo a regra do celular (linha 830 na borda da faixa), a marca em disco, a faixa de 140 px parada e o painel em papel.

Os compostos de `review/login-*.png` já simulam exatamente isto.

1. **Modo leve (decidido)**: o modo leve mostra `review/poster-climax.svg` (q 382, o cacho montado
   com a rosca toda acesa, parado) — no Mac do dono ele vê as estações, não só a marca. O modo com
   vídeo usa `review/poster.svg` (q 0, a marca) e o vídeo começa em t = 0: o pôster é o primeiro
   quadro, sem salto. (Se a integração preferir um pôster só para os dois modos: q 382 e
   `video.currentTime = 382 / 30` antes do play.)
2. **Pôster nítido no Retina**: servir o pôster como **SVG** (`review/poster.svg` 11 KiB,
   `poster-climax.svg` 72 KiB; usar como `<img src>`, os ids de `clipPath` ficam isolados no
   arquivo). Alternativa em bitmap: `review/poster@2x.webp` (25 KiB) e `poster-climax@2x.webp`
   (126 KiB), 2880² sem perdas. O PNG de 1440 esticado a ~1900 px de tela amolecia o traço.
3. **Celular — enquadramento por regra** (`src/mobile-boxes.mjs`): o MP4 do celular continua o
   recorte de largura inteira em y 8 (`encode-login-motion.mjs --crop-y 8`), mas o
   `object-position` deixa de ser `center 58%` (que cortava a marca na faixa de 240 px, 641–820 px de
   largura, e escondia ENTREGUE e PAGO). A borda de baixo da faixa passa a mostrar sempre a linha
   y 830 do master:
   ```css
   @media (max-width: 820px) {
     .login-motion-poster, .login-motion-video { object-position: 50% calc(240px - 57.08vw); }
   }
   @media (max-width: 640px) {
     .login-motion-poster, .login-motion-video { object-position: 50% calc(200px - 57.08vw); }
   }
   @media (max-width: 820px) and (max-height: 700px) {
     .login-motion-poster, .login-motion-video { object-position: 50% calc(140px - 57.08vw); }
   }
   ```
   Medido em `validate.mjs` em 13 tamanhos reais (360, 375, 390, 393, 412, 414, 430, 600 e 640 × 200;
   744 e 820 × 240; 375 e 390 × 140): a marca, os nós de porta e a dupla do pôster ficam inteiros em
   todos, e nada do pedido se esconde atrás da marca ou do pausar. Até ~394 px o pausar fica acima
   do cacho; daí para cima ele fica à direita do colchete da Cozinha.
4. **Marca no celular**: um **círculo de papel de 44 px só com o símbolo**, gêmeo do pausar (24 px
   das bordas). A pílula com "Restaurant OS" só fica sobre papel até ~393 px; em 412–414 px já
   encosta no colchete do Salão e de 430 a 820 px cobre parte dele (`validate.mjs`, linhas "pílula").
5. **Faixa de 140 px (telas baixas: iPhone SE, Androids com barras)**: mostrar **o pôster parado**
   (q 0), sem vídeo e sem pausar. Com vídeo, o pausar cobriria o canto direito da Cozinha (o fogão e
   o colchete, 16–19 % de tinta debaixo dele); parado, não há movimento a pausar e a marca do
   celular fica sobre papel (validate: PASSA).
6. **Desktop**: `center 55%` como hoje; entre 821 e 1100 px de largura, **`70% 55%`** (era 60 %: o
   cacho agora vai de x 262 a 1336 e fica centrado a 1024 px); com a tela em pé (largura ≤ altura,
   iPad em pé no layout de desktop) **`50% 55%`**. Compostos em 1920×1080, 1440×900, 1366×650,
   1280×560, 1024×768, 834×1194 e 1024×1366.
7. **Painel**: fundo `#fbf9f5` no `.login-visual[data-auth-visual]` (hoje `#181610`, piscaria escuro
   antes do pôster), sem o véu `::after`, texto `#211b1c` e botão pausar em papel, como nos compostos.

## Comandos

Tudo roda a partir desta pasta com o Node do sistema (sem dependências).

```sh
node serve.mjs                         # prévia: http://127.0.0.1:8790/art/login-motion-flat/stage.html (/ redireciona)
node capture.mjs                       # laço inteiro → render/frames/*.png + render/preview.mp4
node capture.mjs --from 0 --to 5 --placeholders --out render/engine-test.mp4
node capture.mjs --stills 0,q185,8.2   # quadros soltos → render/stills/q0185.png … (número solto = SEGUNDOS: q382 é o quadro 382)
node validate.mjs --video render/preview.mp4
node export-login.mjs --install        # pôster vetorial do login (q 382) + login-motion-assets.ts

# o login ao vivo (depois de pnpm --dir restaurant-os/apps/web run build)
node ../../restaurant-os/apps/web/scripts/bench-login-motion.mjs --out render/bench   # custo, enquadramento e igualdade com render/frames

# revisão (review/)
node review/svgcheck.mjs               # todos os quadros no Node: NaN/undefined, erros de arte
node review/energy.mjs                 # energia de movimento por quadro (ritmo) e trechos parados
node review/energy.mjs --json x.json   # idem, gravando os números (render/energy.json NÃO é atualizado sem --json)
node review/colchetes.mjs              # tinta e conteúdo debaixo dos L/colchetes, quadro a quadro (sai 1 se a batida/eco cobrir algo)
node review/colchetes.mjs --list 362 --png 362   # sobreposição em render/colchetes/q0362.png
node review/sheet.mjs --list 0,40,68 --cols 3 --w 480 --out review/x.png   # folha de contato
node review/login.mjs --frame render/frames/f00376.png   # compostos do login (1920, 1440, 1024, celular)
node review/encode-test.mjs            # (era do vídeo) tamanho com o perfil do encoder (CRF 20 / 22)
node review/mobile.mjs                 # celular nos tamanhos reais: quanto do pedido se vê / fica sob a marca e o pausar
node review/login.mjs --frame render/frames/f00382.png              # compostos (7 desktops + 7 celulares)
node review/login.mjs --frame render/frames/f00000.png --tag poster # os mesmos com o pôster
node review/login.mjs --frame render/frames/f00382.png --pill --set mobile --tag pilula   # marca com texto
node review/mobile-seq.mjs             # sequência do pedido em 390×200 e 820×240
node review/posters.mjs                # pôsteres em SVG, @2x WebP e PNG
```

### Outros filmes (`--film`, 16/10/2026)

As ferramentas servem a qualquer módulo de filme. Os filmes das seções do site moram em
`art/site-motions/<filme>/film.js`; o modelo, a paleta noturna e o passo a passo estão em
`art/site-motions/README.md`. Sem `--film`, tudo roda o filme do login como antes. A prova
está nesse README: 486 arquivos com o mesmo SHA-256 antes e depois, e a mesma saída do
`validate`.

```sh
node capture.mjs --film jornada --stills 0,q240     # nome de art/site-motions, ou caminho (relativo à pasta atual ou à raiz)
node capture.mjs --film jornada                     # → art/site-motions/jornada/render/frames + preview.mp4
node validate.mjs --film jornada --video render/preview.mp4   # + contrato do ao vivo e o player em Node
node validate.mjs --contrato                        # o login pelo verificador de contrato (opcional; o padrão não muda)
node review/sheet.mjs --film jornada --list chaves  # folha de quadros-chave (KEYFRAMES; "cenas" = SCENES)
node review/secao.mjs --film jornada --frames q0    # compostos da seção (secoes.json) nos 5 tamanhos medidos
node review/energy.mjs --film jornada               # e svgcheck.mjs, posters.mjs: todos aceitam --film
node serve.mjs --film jornada                       # palco: stage.html?film=art/site-motions/jornada/film.js
```

Peças novas em `src/`:

| Arquivo | O que faz |
|---|---|
| `film-host.mjs` | metadados do módulo e renderizador para qualquer master e fundo; o login continua no `createRenderer` do motor |
| `film-node.mjs` | resolve `--film` e diz onde ficam as saídas |
| `contract.mjs` | contrato do ao vivo e o player em Node |
| `secao-layout.mjs` | o filme dentro da seção medida |

O servidor passa a servir também `art/site-motions`. O `review/render.mjs` deixou de apontar
para o caminho fixo do checkout do dono e passou a usar o achador de navegador do próprio checkout.

Entregas desta etapa: `render/preview.mp4` (master), `review/keyframes.png`,
`review/poster.png|.svg|@2x.webp` (q 0, pôster do modo com vídeo),
`review/poster-climax.png|.svg|@2x.webp` (q 382, pôster do modo leve),
`review/login-<W>x<H>.png` (q 382) e `login-<W>x<H>-poster.png` (q 0) em 1920×1080, 1440×900,
1366×650, 1280×560, 1024×768, 834×1194 e 1024×1366; `review/login-mobile-<W>x<H>.png` e `-poster.png`
em 360×200, 390×200, 430×200, 640×200, 744×240, 820×240 e 375×140 (a de 140 sempre com o pôster
parado e sem pausar), e `login-mobile-sequencia.png` (pôster, CHEGA, COZINHA, PRONTO, ENTREGUE,
PAGO, a batida e o clímax em 390×200 e 820×240). Os compostos antigos de 390×240 (tamanho que não
existe) e 390×140 foram para `review/obsoleto/`.

### `capture.mjs`

| Opção | O que faz |
|---|---|
| `--res N` | lado do quadro em px (padrão 1440; o SVG escala pelo viewBox) |
| `--from S` `--to S` | trecho em segundos, ou `qN` em quadros (`--to` exclusivo) |
| `--out ARQ` | MP4 de saída (padrão `render/preview.mp4`) |
| `--frames DIR` | pasta dos PNG (padrão `render/frames`, ou `render/stills` com `--stills`) |
| `--stills t1,t2,…` | só os quadros pedidos, sem vídeo |
| `--jobs N` | navegadores em paralelo (padrão 4) |
| `--crf N` | qualidade do H.264 (padrão 18) |
| `--placeholders` | ignora `src/art` e usa só os marcadores |
| `--no-video` | só os PNG |

O MP4 sai H.264 `yuv420p`, BT.709 (matriz, primárias, transferência e faixa
limitada marcadas), perfil main, `preset slow`, `+faststart`, sem áudio. A
captura grava `render/frames/manifest.json` (trecho, resolução, fonte de cada
arte, tempos por quadro). Ambiente: `CHROME_BIN` escolhe o navegador
(`restaurant-os/scripts/lib/headless-browser.mjs`), `FFMPEG` o ffmpeg (padrão:
o do repositório em `restaurant-os/.local/dev/tools/python/imageio_ffmpeg`).

### `validate.mjs`

1. **Emenda no SVG**, no Node: `render(0) === render(16)` e q 474–480 iguais a
   q 0, byte a byte; e, sem o atalho "fim = pôster" (`buildFilm({ raw: true })`),
   q 468–480 e q 0–13 idênticos ao pôster (26 quadros parados na emenda).
2. **Emenda no pixel**: captura q 0, q 479 e t = 16 s e mede a maior diferença
   por canal (passa com ≤ 1 nível).
3. **Zonas calmas** sobre a última captura: tinta (pixels ≠ papel), fração
   escura, contraste do texto escuro do login sobre a cor média da zona e
   movimento entre quadros, nas zonas do login (sup-esq x < 0,40 y < 0,34;
   inf-esq x < 0,52 y > 0,77; sup-dir x > 0,86 y < 0,16) e nas zonas
   estritas de `style.js` (`CALM_ZONES`), e no celular, nos 13 tamanhos reais
   de `src/mobile-boxes.mjs` com a regra de `FRAME.mobile`: a marca (círculo
   de 44 px) e o pausar — FALHA se o pedido mexe debaixo deles ou se o pôster
   tem tinta ali; a pílula com texto sai como informação.
   3b. Geometria do celular: marca, nós de porta e dupla do pôster inteiros
   (a dupla pode também ficar inteira fora; cortada nunca).
4. `--video`: primeiro × último quadro do MP4 (informativo: compressão).

Relatório em `render/validate/report.json`; sai com código 1 se a emenda ou o
celular falharem (`--strict` também reprova tinta nas zonas estritas).

### Prévia (`stage.html`)

`node serve.mjs` e abrir o endereço. Espaço toca/pausa, ← → anda um quadro
(shift: 10), Home/End. "Vista" mostra o quadro dentro do login (1440 × 900,
1920 × 1080, 1024 × 768 com `70% 55%`, celular 390 × 200 com a regra de `FRAME.mobile`) e liga as zonas
calmas, a faixa sempre visível, os recortes do celular e a grade m = 48. O
painel "Arte" diz de onde veio cada janela (arquivo de `src/art` ou
marcador) e lista erros. A URL guarda o quadro (`#q=240`) e aceita
`?view=login1440&ov=zones,band,crop,grid` e `?art=placeholders`.

## Como o motor funciona

```
                M = restaurant-os/apps/web/src/auth/brand-motion   (fonte única)
stage.html ── importa ──> M/engine.js       ferramentas puras (curvas, SVG, revelações, janelas, render)
                          M/film.js         O FILME: a coreografia, com a folha de tempo T (tudo em quadros)
                          (src/score.js     versão anterior, 17 s, tempos literais do storyboard)
                          M/art-loader.js   acha a arte em M/art e completa com
                          M/placeholders.js os marcadores
capture.mjs ── CDP ─────> stage.html?capture=1   window.renderAt(i/30) + Page.captureScreenshot
validate.mjs ───────────> score no Node (emenda no SVG) + capture (emenda no pixel) + ffmpeg (zonas)
login (navegador) ──────> M/login-motion.worker.js  film.layers → M/motion-frames.js (remendos por árvore)
                          M/player.ts               aplica os remendos, um <svg> por camada numa shadow root
```

- `render(t)` é **puro**: devolve a string do `<svg>` do instante t sem
  relógio, `setTimeout`, `requestAnimationFrame` nem acaso. Por isso a captura
  roda em vários navegadores ao mesmo tempo sem mudar um pixel, e o laço pode
  ser provado comparando strings. Os ids de `clipPath` são sequenciais por
  quadro.
- `window.renderAt(t)` monta o quadro no palco; `window.DURATION` (16) e
  `window.FRAMES` (480) dizem o tamanho do laço; `window.svgAt(t)` devolve a
  string; `window.__artReport` e `window.__artErrors()` contam a origem da arte
  e as falhas por camada.
- `buildFilm({ art, raw, isolate })`: `isolate: "cantos"` desenha só os L/colchetes e
  `"sem-cantos"` tudo menos eles — só para medir (`review/colchetes.mjs`); o filme não usa.
- **Unidade de tempo do score: quadros** (`f = t × 30`), as deixas do
  storyboard, retimadas (`T`/`CUES` em `src/film.js`). Curvas pelos nomes de `style.js`
  (`entrar`, `sair`, `mover`, `desenhar`, `girar`, `ponto`, `linear`).

### Ferramentas do motor (`src/engine.js`)

| Peça | Para quê |
|---|---|
| `prog(f, a, b, curva)` | progresso com curva de um trecho; pontas exatas (0 e 1) |
| `pulse`, `wave`, `keys`, `stagger`, `invertEase` | 1 → pico → 1 que sempre fecha em 1, balanço, chaves, cascata, inversa da curva |
| `mix`, `mixColor`, `inkOver` | interpolação de número/cor/ponto; carvão com alfa já composto (bordas compartilhadas não escurecem em dobro) |
| `strokeReveal(d, p, modo)` | desenho de linha por `stroke-dasharray` com `pathLength="1"`: `start`, `end`, `middle` (apaga do meio / redesenha das pontas), `center` |
| `growRect`, `hingeRect`, `wipeRect` | barra que cresce pelo eixo, dobradiça a partir de um canto, máscara de varredura |
| `ctx.clipRect`, `ctx.clipPathD` | `clipPath` animado com id determinístico |
| `cubeRoll` | troca de face de cubo chapado (sem luz) |
| `tf.translate`, `tf.scaleAbout`, `tf.rotateAbout` | transformações; a identidade some do SVG |
| `windowSvg` + `layerMotion` | janela com fundo, canto-memória, conteúdo recortado e entrada/saída por camada (`subir`, `subirChao`, `subirBorda`, `descer`, `deslizar`, `crescer`, `afundar`, `recolher`, `descerChao`, `deslizarLonge`, `partir` (a moto sai pela direita), `propria`) |
| `createRenderer(score)` | `render(t, { wrap })`; a captura usa `wrap: false` para que `render(17)` prove o fim |

### Contrato da arte (`src/art/*.js|.mjs`)

Cada janela (S1, S2, S3, C1, C2, C3, E1, E2, E4, E5, K1, K2) é um módulo que
exporta `{ id, w, h, piso?, camadas: { chao, objetos, suspensos, pessoas,
porta } }` (como `export default`, como export nomeado com o id, ou com
`id`/`camadas` soltos). Cada camada é `(estado) => string`: um `<g>` SVG em
coordenadas **locais** da janela. O motor desenha fundo, moldura, recorte e a
entrada/saída de cada camada; a arte recebe em `estado` os parâmetros da cena
com os nomes do `PARAMS` de cada módulo (`windowState` em `src/score.js`:
`bandeja`, `mao`, `luminaria`, `status`, `mesas`, `cartao`/`cartaoFrio`,
`novo`/`novoFrio`/`novoSai`/`tempo`, `chama`/`chamaForma`/`vapor`/`vaporLiga`/
`frigideira`, `rolar` (C3: −1 vazia → 0 timer → 1 sino), `ponteiro`, `tiques`,
`botao`, `quarteirao(i, j)`/`casa`/`rota`/`rotaFria`/`pino`/`pinoFrio`,
`notif`/`notifFrio`, `entra`/`listras`, `faixas`/`rodas`/`vento`,
`tela` ("vazia" | "total" | "aprovado")/`barra`/`aprovado`/`encosta`/`arcos`/
`papel`, `check`), mais `estado.entrada[camada]` (progresso linear da
entrada), `estado.ctx` e `estado.cubeRoll`. Os figurantes vêm de um módulo
`figurantes.*` com `gerente/cadeirante/cliente/crianca/clienteCaixa(e, { ergue, acena, pulo, sobe })` (o motor
faz a subida atrás da linha de chão). O que faltar é completado pelos
marcadores de `src/placeholders.js`, que seguem o mesmo contrato. Só são
importados arquivos com nome de janela, `index.*`, `pessoa*`, `figurantes*`
e `salao|cozinha|entrega|caixa*` (scripts de prancha não rodam).

O centro (marca, colchetes, painéis com dobradiça, rosca, rastro, ficha, nós, raios,
conectores, a constelação de peças) é desenhado pelo próprio film.js, seguindo o
storyboard; os primitivos de `src/art/centro.mjs` e `decor.mjs` não são
chamados (o score já desenha o mesmo, com a onda e as fitas exatas do
storyboard).

## Medidas (09/10/2026, revisão c; Windows, Chrome headless, 4 navegadores)

- `node review/colchetes.mjs`: 480 quadros; com o cacho montado (q 56–415) nenhum quadro em que a
  batida ou o eco cubram traço escuro ou conteúdo além do colchete em repouso (antes da revisão c:
  q 358–372, até 1.038 px de traço e ~14 mil px de conteúdo). O colchete do Caixa em repouso cobre
  63 px das duas linhas do balcão (sempre foi assim, é chão).
- `node review/svgcheck.mjs`: 481 quadros sem NaN/undefined e sem erro de arte; ~1 ms por quadro
  no Node; maior SVG 74 KiB.
- Captura do laço inteiro ≈ 12 s (≈ 25 ms por quadro de parede); `preview.mp4` (CRF 18) 1,11 MB.
- Perfil do encoder do login (`review/encode-test.mjs`): desktop 1440² CRF 20 = **0,99 MB** (teto
  2 MB); celular 1440×960 em y 8 → 720×480 CRF 22 = **0,42 MB** (teto 0,70 MB).
- `validate.mjs` (**PASS**): emenda 0 nível no pixel (render(0) === render(16), 26 quadros parados
  na emenda); zonas estritas (marca, pausar, texto) só com papel nos 480 quadros; celular, 13
  tamanhos reais: 0 % de tinta e de movimento sob a marca (círculo) e o pausar nas faixas de 200 e
  240 px; marca, nós e dupla do pôster inteiros em todos; faixa de 140 px com o pôster parado: a
  marca sobre papel (o pausar com vídeo sai como informação: não passaria).
- `review/energy.mjs --json`: montagem (q 24–90) pico 4,70 %/quadro, soma 94; rebobinar (q 390–468)
  pico 4,67 %, soma 99; o pedido (q 104–372) fica entre 3 e 6 por segundo, e a batida (q 344–372) é o
  maior lance dele (soma 15,2, pico 1,57 %; a janela seguinte de 28 q soma 6,8).
- `review/mobile.mjs` (movimento do pedido q 104–372): as faixas veem 75–82 % do pedido (o que fica
  de fora é a rua da moto e a base do Caixa, abaixo do y 830), 0 % sob a marca e o pausar.
