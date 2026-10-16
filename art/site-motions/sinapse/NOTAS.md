# A Sinapse liga os pontos: notas de produção (16/10/2026)

Filme da seção `#sinapse` do site, que tem fundo escuro.

- **Roteiro e porquê:** `01-storyboard.md`.
- **Críticas independentes**: a da primeira versão (6,0/10, "não mostrar ainda") em `CRITICA.md`; a da segunda (8,0/10, "mostrar ao dono" depois da E1) em `CRITICA-2.md`.
- **O filme:** `film.js`. Toda deixa de tempo mora na tabela `T`.
- **Motor e paleta:** o filme usa o motor do login (`restaurant-os/apps/web/src/auth/brand-motion/`,
  arquivos `engine.js` e `layout-final.mjs`) e a paleta noturna (`../style-noturno.js`).

## Arquivos

| Arquivo | O que é |
|---|---|
| `01-storyboard.md` | o storyboard (composição, cores da noite, 13 quadros, emenda, ritmo, rodada da crítica) |
| `film.js` | o filme e o contrato do ao vivo: 35 camadas (`LAYER_KEYS`), `layers()`/`draw()`, `T`, `SCENES`, `KEYFRAMES`, master, fundo, zonas |
| `cenas.mjs` | as 8 janelas: Salão (cena e mapa), Cozinha (KDS e cena), Caixa (cena e lista), Entrega (rua e mapa) |
| `cartao.mjs` | o cartão: o mini-mapa da evidência, a hipótese, a ação, o gráfico (com a escolha e o "agora" andando) e os selos |
| `kit.mjs` | cópia adaptada de `art/util.mjs` e `art/kit-b.mjs` do login, com traço creme; as duas paletas (N noite, D dia) |
| `pessoa.mjs` | cópia noturna de `art/pessoa.mjs`, com a mesma geometria. Muda o traço (creme), os padrões de cor, os objetos acesos e o detalhe escuro sobre roupa clara (`detalheCor`) |
| `CRITICA.md` | a crítica independente (não é minha) |
| `render/` | as saídas, fora do git: `preview.mp4`, `folha.png`, `frames/`, `stills/`, `secao/`, `poster/`, `validate/report.json`, `energy.json` |

Nada do kit do login foi editado: toda peça que mudou foi copiada para esta pasta.

## Como refazer (de `art/login-motion-flat/`)

```sh
$env:FFMPEG = "C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\.local\dev\tools\python\imageio_ffmpeg\binaries\ffmpeg-win-x86_64-v7.1.exe"
node capture.mjs --film sinapse --jobs 2                          # 480 quadros + render/preview.mp4
node validate.mjs --film sinapse --video render/preview.mp4       # emenda, contrato, ao vivo, zonas
node review/sheet.mjs --film sinapse --list chaves --cols 2 --w 720   # render/folha.png (10 quadros-chave)
node review/secao.mjs --film sinapse --frames q0,q176,q300         # compostos nos 5 tamanhos
node review/posters.mjs --film sinapse                            # pôster SVG / @2x WebP / PNG
node review/energy.mjs --film sinapse --json render/energy.json   # ritmo
node ../site-motions/noturno-contraste.mjs                        # a paleta noturna
```

## O filme, hoje

O restaurante à noite, em pleno turno. No pôster, no meio dele, só o ponto terracota: a semente.
1. Três sintomas acendem no sentido horário: a mesa espera (Salão), o prato atrasa (Cozinha) e a
   moto para (Entrega).
2. A linha de cada um traz o seu L até o ponto, e o anel se desenha na volta.
3. No canto vazio (BL), o anel manda uma linha para fora, até o Caixa. Ali o pote vinha esvaziando
   calado desde o primeiro sintoma: a causa.
4. O 4º L entra e a marca se completa. É a única vez que ela aparece inteira.
5. A marca vira a mira e abre um cartão escuro. Os quatro selos entram pelas quinas e o cartão
   acende. Ele mostra a hipótese (sintomas → causa), uma ação [pote ↑] e o gráfico do efeito.
6. O ponto desceu e virou o botão. O gerente o toca com a mão livre, segurando o tablet aceso com a
   outra. O toque escolhe o "com ação" no gráfico.
7. A decisão volta em ordem causal, a cada 14 q: o pote enche, o KDS limpa, o garçom pousa o prato
   (com a maquininha na outra mão), a moto sai. O ponto do "agora" anda pela linha sálvia até o fim.
8. A luz do cartão baixa, ele fecha escuro por trás do ponto e fica a mira.
9. Num gesto só, os colchetes voltam pelas linhas e afundam nas portas, e o anel se apaga para
   trás. Fica o ponto.

## Decisões que ficaram (e por quê)

- **A geometria das portas a 45°.** A linha de cada bloco é a mesma diagonal em todos os atos:
  - o L viaja da porta até a marca;
  - os cantos do cartão ficam nela;
  - o colchete volta por ela.
- **A marca é o resultado, não o eixo.** O pôster tem só o ponto. Assim a #sinapse deixa de repetir
  a "marca no centro de 4 janelas" das seções vizinhas (#visao e #canais) na página.
- **Hipótese de verdade.** Três sintomas, uma causa escondida, uma ação. A ação (repor o insumo) é a
  única que explica os três: a grelha para, o prato atrasa, a mesa e a moto esperam. Assim a
  resolução segue a causa.
- **Telas acesas na paleta do dia** (KDS, maquininha, tablets, o desenho do cartão). O papel do cartão
  aceso é o creme do texto da seção (#f5f1eb, 15,9:1), não mais claro que a página.
- **A marca em escala 7** (238 px; a do login é 8). Ela respira melhor num quadro de 900 de altura.
- **Gente**:
  - o garçom só com a maquininha (regra do dono);
  - o cozinheiro com cara mostarda (7,6:1) e dólmã clara (pedra do dia, 11,3:1) com botões escuros;
  - o gerente com o tablet aceso na mão da frente.

## Rodadas antes da crítica (a primeira versão, resumo)

1. **Primeira montagem.** A marca na escala 8 pesava demais, o tablet do garçom lia como um quadro e
   um poste ficava atrás do capacete.
2. **Ajustes**: marca 7, postes em fase, relógio no gráfico, linha mais firme.
3. **Coreografia do cartão**: a moldura abre primeiro e o braço do gerente desce dobrando.
4. **Ritmo medido**: rua mais lenta, conteúdo varrido e três vazamentos da emenda corrigidos (ordem
   dos postes, raios da roda, resíduo de ponto flutuante).
5. **Fechamento por trás do ponto**: faíscas contínuas pulso → porta → L e o ✓ do salão na chegada.

Validate PASS. A crítica deu 6,0, por quatro motivos:
- sem montagem;
- sem hipótese;
- repetia a página;
- garçom com tablet.

## Rodada da crítica

As 6 correções essenciais:

| Correção | Feito | Como conferi |
|---|---|---|
| **E1 · maquininha** | Tirei o `tabletPeito`. O garçom segura a maquininha (`maquininhaMao`, corpo escuro e tela acesa) junto ao peito, com a luva por cima. Ele não viaja: pousa o prato com a mão livre (`T.serve`). | stills q0, q300, q358 e q366: o único aparelho na mão dele é a maquininha |
| **E2 · hipótese com causa** | Os sintomas são Salão, Cozinha e Entrega, no horário (`SIG` 30/60/90). A causa é o Caixa: o pote esvazia calado (`T.dreno`, q 30–126). A volta do anel chega ao BL e a linha sai até a porta (`T.sai`, q 138–150); a faísca vai até o pote e acende o pulso (q 154); o 4º L entra. O cartão mostra o mini-mapa 2×2 com os mesmos selos (`glifoSelo`), cada um entrando pela quina do seu bloco, as linhas sintoma → causa, o anel na causa e uma ação [pote ↑]. A resolução segue a causa a cada 14 q: caixa q 332, cozinha 346, salão 360, entrega 374. | folha q156 (a causa), q248 (evidência → hipótese → ação), q364 (a ordem causal) |
| **E3 · o toque escolhe** | O "sem ação" vai a 25 % e o "com ação" engrossa 3,5 → 4,75 (q 316–330). O "agora" anda pela linha sálvia (q 332–374) e chega no último ✓. O selo do relógio fica na ponta vermelha e o ✓ na verde. Saiu o relógio do eixo. | q300 × q326 × q366: três gráficos diferentes |
| **E4 · montagem própria** | O pôster tem só o ponto. Cada sintoma traz o seu L, que nasce na porta e engrossa de k 3 a 8 pela linha. O anel se desenha do zero. A marca cheia aparece uma vez (q 172–184). O fim é um gesto só: os colchetes voltam pelas linhas, que recolhem atrás deles, afundam nas portas, e o anel se apaga para trás (q 426–462). | folha q0, q52, q128, q176, q438 |
| **E5 · cartão sem clarão** | O cartão abre escuro (`N.marfim` com contorno creme) e os selos entram nele assim. Acende linear em 18 q até #f5f1eb. Apaga em 40 q e fecha escuro, com o ponto subindo por trás (a camada `ponto` agora fica por baixo do `cartao`). Ele some quando fica menor que o ponto. | maior degrau de luma média do cartão entre dois quadros: **5,5 %** (q 413; critério < 15 %). Nenhum quadro de cartão claro vazio (q 186–232 e q 378–420 olhados) |
| **E6 · q 330–424 calmo** | Resolução a cada 14 q. Os ✓ saem juntos (`T.suspiro`). A segunda corrida da moto vai a meia velocidade e para no gesto final. A luz baixa em 40 q. Não há 4 L engrossando no fim: fica a mira. | `energy.mjs` por segundo depois do toque: 3,2 / 8,4 / 8,8 / 18,1 / **19,7** / 4,9 (todos ≤ 20; o pico do fim fica no gesto final) |

As correções baratas e as desejáveis:

| Item | Antes → depois | Contraste |
|---|---|---|
| E7 · o cozinheiro: cara | terracota200 noturno → mostarda | 1,12 → **7,6:1** |
| E7 · o cozinheiro: dólmã | branco noturno → pedra do dia, com botões escuros (13,9:1) | 1,33 → **11,3:1** |
| D3 · anel fraco | alfa 0,25 → 0,38 | 1,24 → **1,44:1**, igual ao dia (1,45) |
| D4 · celular: pulsos | r 14 → 18, glifo de 3 px | — |
| D4 · celular: faíscas | r 5,5 → 7 | — |
| D4 · celular: linhas | 2,5 px a 0,65 | 5,2:1; conectadas 9,1:1 |
| D4 · celular: selos do cartão | 24 px | — |
| D2 · tablet do gerente | na mão da frente, aceso; o toque vai com a outra mão | — |
| D5 · leitura antes do toque | 0,2 s → 0,7 s até a mão chegar (q 294 → q 314) | — |

**Iteração** (rodadas olhando stills):

- **A**:
  - stills de q0 a q440 para o pôster, a montagem, a causa e o cartão;
  - zoom no garçom e no gerente;
  - achado: as linhas da causa sumiam à frente do 4º L (corrigido).
- **B**:
  - a abertura e o fechamento quadro a quadro, a resolução e o toque a 1:1;
  - a energia medida: o fim passava de 20 (26,3 e 25,8);
  - correções:
    - segunda corrida a meia velocidade;
    - luz mais lenta;
    - a mira no lugar dos 4 L engrossando (o pico vinha de q 414–421);
    - luz linear.
- **C**:
  - a folha de quadros-chave e o celular (390×844);
  - o degrau de luma medido.
- **D**:
  - o pôster dentro da seção mostrava uma cúpula de poste solta na borda da rua: os postes ganharam
    outra fase (inteiros no pôster e na parada);
  - o quadro-chave da evidência passou de q236 para q248.

## Rodada da 2ª crítica

A 2ª crítica (`CRITICA-2.md`) deu **8,0/10, "mostrar ao dono"** depois da E1. Pedi então as desejáveis 1 a 6 nessa ordem, mais o ✦ azul como opção do filme (instrução do coordenador: o dono vai aplicar os filmes no site).

| Item | O que mudou | Onde | Como conferi |
|---|---|---|---|
| **E1 · maquininha** | A Smart da família, copiada do canais (`canais/art/cenas.mjs`, só leitura; nada importado de lá) e redesenhada na noite, a ~1,0 × 1,5 cabeça: bobina serrilhada saindo pelo topo, corpo escuro com contorno creme, tela acesa (cor do dia), 3 teclas de cor (terracota, mostarda e sálvia). O garçom a segura **na cintura** (`frente: { alvo: maoMaquininha }`, sem `seguraJuntoAoPeito`), com a luva na lateral esquerda, longe das teclas de cor. O prato foi 4 px para a direita, para não encostar nela. O gerente continua igual. | `cenas.mjs`: `maquininhaGarcom`, `SALAO.maoMaquininha`, a pose do garçom | stills q0 e q358 a 2× |
| **D1 · luz em varredura** | O cartão continua escuro. A luz é uma faixa que entra **de baixo para cima** dentro da silhueta (12 q, `entrar`, sobe do botão) e sai **de cima para baixo** (14 q, `mover`), levando o conteúdo. A borda reta aparece no trecho reto do cartão. Os cantos a 0,72 acompanham a mesma borda: creme só onde a luz passou. Não há mais dissolve. | `film.js`: `bordaLuz`, `cartaoSvg`, `cantoSvg` | nenhum quadro de cartão cinza chapado; o segundo da luz caiu de **71,8 para 8,7** de energia |
| **D2 · acento na descoberta** | A volta para 6 q no canto vazio (q 138–144) antes de a linha sair. A faísca da causa tem r 10 e um rastro creme de 46 px. A moldura da janela do Caixa acende quando a faísca chega ao pote ("achou", q 162–180, creme e 3 px). O pulso da causa ganha o anel duplo (r 25). | `T.pausa`, `T.sai`, `T.achou`, `molduraCaixa`, `linhaSvg`, `sinalSvg` | stills q141, q150 e q168 |
| **D3 · marca inteira por mais tempo** | A marca completa em q 178 e fica inteira e sozinha 4 q; os quatro pulsos respondem depois (q 182); o ponto desce em q 190. São ~0,47 s de marca cheia (eram ~0,3). | `T.chord`, `T.drop`, `T.frame`, `T.open` (+6 q) | still q182 |
| **D4 · colchetes com peso** | Na volta, o colchete engorda de k 2 para 5 (`lState`), rimando com a chegada dos L (3 → 8). | `lState` | still q444 |
| **D5 · o ✓ do salão pousa na plaquinha** | Quando resolve, o selo desce de (450, 246) até a plaquinha (450, 290,5) e encolhe até ficar igual ao ponto de estado: sálvia, r 2,8, traço fino (q 372–384). | `T.pousa`, `sinalSvg`, `PLAQUINHA` | stills q376–q384 a 2× |
| **D6 · a moto espera o pedido na loja** | A rua não anda mais. Desde o pôster a moto está parada **na porta da loja**: fachada, toldo em gomos, vitrine e porta acesas, um poste. O ‖ acende quando a espera passa do ponto. Quando a decisão chega (✓ em q 380), ela sai pela direita (q 382–390) e o selo sai com ela. Volta pela esquerda para a próxima coleta durante a mira (q 418–432). As rodas giram pelo caminho andado e fecham em quartos de volta. O marcador do mapa espera na loja, anda pela rota (q 382–410) e volta à loja com um pulo. | `cenas.mjs`: `loja`, `entregaCena`, `entregaMapa`, `naRota`; `film.js`: `MOTO`, `T.moto`, `T.mapa` | stills q0, q384, q412, q424 e q444 |
| **✦ azul (opção)** | `export const ESTRELA_AZUL = true` em `film.js`. Um ✦ em #7cb4ff (o `--ai-night` da seção), com contorno escuro, preso na borda de cima do cartão, entre os dois colchetes. Aparece com a luz do cartão (q 228–390) e sai com ela, sem clarão. Fica **dentro da camada `cartao`**: `LAYER_KEYS` e o contrato não mudam. | `ESTRELA_AZUL`, `estrelaSvg` | ligada: o ✦ aparece em 162 quadros e mede **0,012 %** do quadro (≈ 150 px²; o teto era 0,3 %). Desligada: **0 quadros** com #7cb4ff |

**Os quadros para a decisão do dono** (`render/decisao/`, q 248 no composto da seção em 1440×900):
- `q248-sem-estrela.png`;
- `q248-com-estrela.png`.

Os dois são idênticos, fora o ✦.

**Energia depois do toque** (por segundo): 2,3 / 7,6 / 16,4 / 18,2 / **20,5** (o gesto final) / 5,9. O "acalma" cabe em 20. O gesto final fica no teto que a 2ª crítica aceita para a desmontagem (até ~25).

Para chegar aí, a moto faz viagens curtas: um objeto cheio de detalhe custa a própria área a cada quadro, qualquer que seja a velocidade. A ida é um puxão de 8 q, e a volta cai na mira, que é quieta.

**Iteração** (rodadas olhando stills):

1. **Primeira rodada**: a maquininha e a loja a 2×; a descoberta (q141/150/168); a marca (q182); a varredura (q222/226); o cartão com o ✦ (q300); o ✓ pousando (q378); a varredura de saída (q392/398); a mira (q412); a volta (q444). A energia acusou a ida e a volta da moto (32,4 e 29,1).
2. **Segunda rodada**:
   - viagens da moto encurtadas e redistribuídas;
   - varredura de saída em `mover`, que tira o pico do fim;
   - o gesto final passou para q 432;
   - o ✓ do salão chegava com contorno escuro sobre a plaquinha: o traço afina e ele chega igual ao ponto;
   - o ✓ da entrega ficava no ar sobre a calçada vazia: agora sai com a moto;
   - stills q376–q386 conferidos.

**Validate nos dois estados:**

| Estado | Emenda (SVG e pixel) | Contrato | Ao vivo | Zonas calmas | Veredito |
|---|---|---|---|---|---|
| `ESTRELA_AZUL = true` | 26 quadros parados, 0 nível | 35 camadas | 480/480 | 0 % | **PASS** (`render/validate/report-estrela-ligada.json` = `report.json`) |
| `ESTRELA_AZUL = false` (temporário, voltou para `true`) | 26 quadros parados, 0 nível | 35 camadas | 480/480 | 0 % | **PASS** (`render/validate/report-estrela-desligada.json`) |

## Medidas (o filme final, com o ✦ ligado)

| Item | Resultado |
|---|---|
| validate | **PASS** nos dois estados do ✦: `render(0) === render(16)`; sem o atalho, q 468–480 e q 0–13 iguais ao pôster (26 quadros parados); emenda no pixel 0 nível |
| contrato do ao vivo | PASSA: 35 camadas, 481 quadros; maior quadro 60,2 KiB; maior camada `janela.salao` 11,2 KiB |
| ao vivo (player em Node) | 480/480 quadros iguais a `renderLayers`; abertura 50,1 KiB; 8.227 setAttribute (p95 31/quadro); markup novo p95 0,35 KiB/quadro (máx 5,02); 36 camadas trocadas inteiras |
| zonas calmas | `fora.esq` e `fora.dir` (x < 120 e x > 1320): 0,00 % de tinta e de movimento |
| prévia | `render/preview.mp4`: H.264 Main, yuv420p, BT.709, 1440 × 900, 30 fps, 16,00 s, 0,88 MB |
| pôster (q 0, a semente) | SVG 50,2 KiB · @2x WebP 87,0 KiB · PNG 87,9 KiB (`render/poster/`) |
| compostos | 5 tamanhos × 3 quadros (q 0 pôster, q 182 a marca completa, q 300 o cartão com o ✦) + 3 folhas (`render/secao/`) |
| decisão | `render/decisao/q248-sem-estrela.png` e `q248-com-estrela.png` |
| folha | `render/folha.png`, 10 quadros-chave com rótulos |

**Energia** (soma por segundo, a 360 px):

1,1 / 8,5 / 8,4 / 8,7 / 2,1 / 11,4 / 22,2 / 8,7 / 2,0 / 1,4 / 2,3 / 7,6 / 16,4 / 18,2 / 20,5 / 5,9

- Pico por quadro: 2,74 % (q 219, a borda da luz).
- A luz do cartão soma 7,7 (eram 102,5 no dissolve).

**Contraste** (`noturno-contraste.mjs` PASSA):

| Par | Contraste |
|---|---|
| traço creme × janelas | 9,7–14,0:1 |
| moldura × fundo | 3,74:1 |
| pulso × janela | 4,1–7,5:1 |
| cartão creme × fundo | 15,9:1 |
| carvão × cartão | 15,1:1 |
| cozinheiro: cara | 7,6:1 |
| cozinheiro: dólmã | 11,3:1 |
| anel fraco | 1,44:1 |
| cantos a 0,72 da marca | 2,3:1 (regra da marca) |
| ✦ #7cb4ff × fundo | ≈ 8:1 (o contorno escuro o separa do creme do cartão) |

## Autocrítica honesta

- **O começo ficou mais quieto.** Sem a rua andando, o 2º segundo caiu de 15,1 para 8,5. A montagem agora
  vive só dos L chegando, que a 2ª crítica considera o gesto certo para este filme ("os sinais se
  acumulam"). Mas quem queria "mais encanto de abertura" vai achar ainda menos.
- **A moto que sai e volta custa caro.** Para caber no orçamento, as viagens ficaram curtas:
  - a ida é um puxão de 8 q (rápido, quase um corte de saída);
  - a volta acontece durante a mira, e divide o olho com ela por meio segundo.
- **O ✦ azul é pequeno de propósito** (0,012 %). Na leitura pequena (celular), ele vira um ponto azul de
  ~4 px na borda do cartão. É uma ponte de sentido para quem conhece o site, não um elemento que o
  filme precise para se entender.
- **No celular** (escala 0,29), os glifos dentro dos selos do cartão continuam sem ler. A maquininha nova
  lê como "aparelho com tela e três teclas de cor", não em detalhe.
- **Ficou como estava**:
  - o prato vem da mão de lá, que passa por trás do tronco;
  - o gerente sobe o braço reto;
  - os perfis `.chrome-*` sem dono identificável em `art/login-motion-flat/render/` (não apaguei nenhum).

## Para a fase 2 (integração, quando os quatro fecharem)

- O filme ocupa o lugar do `.ia` e substitui a simulação clicável (abas e "Comparar cenário").
- `kit.mjs`, `pessoa.mjs`, `cenas.mjs` e `cartao.mjs` vão juntos para `siteMaWall/src/film/sinapse/`, e
  o prefixo do motor passa a ser o da cópia do site.
- `ESTRELA_AZUL` fica ligada por decisão do coordenador (a recomendação da 2ª crítica). Para tirar o azul,
  basta pôr `false`: o filme volta a ser só a paleta da marca, sem mudar mais nada.
- O viewBox vem do master (`0 0 1440 900`). O pôster parado e o movimento reduzido usam
  `render/poster/poster.svg` (q 0, a semente, sem o ✦: ele só existe com o cartão aceso).
