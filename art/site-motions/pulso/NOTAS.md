# O turno no mesmo pulso: notas de produção (16/10/2026)

Filme da seção `#visao` do site ("O turno inteiro, no mesmo pulso."). O roteiro e o porquê estão em
`01-storyboard.md`; a crítica independente que motivou a segunda versão está em `CRITICA.md` (5,5/10, "não
mostrar ao dono ainda"). O filme é `film.js` (toda deixa de tempo mora na tabela `T`). Ele usa o motor do
login (`restaurant-os/apps/web/src/auth/brand-motion/`: `engine.js`, `style.js`, `layout-final.mjs`) e, só
por import (sem copiar nem editar), as peças do kit `art/pessoa.mjs`, `art/util.mjs`, `art/kit-b.mjs`,
`art/C2.mjs` (o cozinheiro) e `art/E4.mjs` (a moto e o piloto).

## Arquivos

| Arquivo | O que é |
|---|---|
| `01-storyboard.md` | composição, a batida de rotina, 18 quadros com quadros/segundos, emenda, ritmo, cor |
| `film.js` | o filme e o contrato do ao vivo: 34 camadas (`LAYER_KEYS`), `layers()`/`draw()`, `T`, `SCENES`, `KEYFRAMES`, `POSTER` (q 428), `START_FRAME` (q 0), master, fundo, zonas; a montagem e a diástole, o coração, as faíscas, os colchetes |
| `cenas.mjs` | a arte das oito janelas, a gerente, o ✦; só estado → desenho |
| `CRITICA.md` | a crítica independente da primeira versão (não é minha) |
| `render/` | saídas (fora do git): `preview.mp4`, `folha.png`, `poster/` (`poster` = q 428, `abertura` = q 0), `secao/`, `validate/report.json`, `energy.json`, `frames/`, `stills/`, `stills-2x/`, `rodadas/` (as folhas de revisão de todas as rodadas) |

Nada fora desta pasta foi editado (`art/login-motion-flat/*`, `restaurant-os/*`, o site e as outras pastas
de filme ficaram como estavam).

## Como refazer (de `art/login-motion-flat/`)

```sh
$env:FFMPEG = "C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\.local\dev\tools\python\imageio_ffmpeg\binaries\ffmpeg-win-x86_64-v7.1.exe"
node capture.mjs --film pulso --jobs 2                          # 480 quadros + render/preview.mp4
node validate.mjs --film pulso --video render/preview.mp4       # emenda, contrato, ao vivo, zonas
node review/sheet.mjs --film pulso --list chaves --cols 2 --w 720   # render/folha.png (10 quadros-chave)
node review/secao.mjs --film pulso --frames q428,q222           # compostos nos 5 tamanhos medidos
node review/posters.mjs --film pulso                            # pôster (q 428) e abertura (q 0): SVG / @2x WebP / PNG
node review/energy.mjs --film pulso --json render/energy.json   # ritmo
node review/svgcheck.mjs --film pulso                           # NaN/undefined e erros de arte
```

A máquina está carregada (outras sessões do dono rodando testes; CPU a 96–100 %). O Chrome às vezes não abre
a porta de depuração a tempo ("o navegador não abriu a porta de depuração"): rodar de novo resolve, e
`--jobs 2` falha menos que 4 abas. Numa das vezes uma captura minha travou e deixou três Chromes órfãos com
perfis em `art/login-motion-flat/render/.chrome-*`: matei os processos e apaguei esses perfis. Essa pasta
acumula ~100 perfis `.chrome-*` das capturas de todos os agentes; ficam fora do git e não apaguei os outros
porque podem ser de capturas em andamento.

## O filme (segunda versão)

- **O coração**: no centro, só o ponto (r 34) e o anel (r 62) da marca. Os quatro L são colchetes
  terracota nos cantos de fora das cenas, no mapa da marca (TL salão, TR cozinha, BR entregas, BL caixa) e
  nas opacidades dela. A marca compacta nunca aparece; ela está aberta sobre o turno inteiro, e o ponto e
  os quatro L batem no mesmo quadro.
- **Monta por batidas, quatro de cada vez**: a 1ª sístole dispara os 4 fios; a 2ª abre os 4 ladrilhos de
  sistema presos ao nó; a 3ª desdobra as 4 cenas a partir dos ladrilhos e os L chegam aos cantos. É um
  gesto diferente da jornada (o livro pop-up que abre da linha) e da Sinapse (a marca que se monta com os L
  chegando pelas linhas). **Fecha por diástole**: dois ecos convergem para o coração e recolhem as cenas e
  depois os ladrilhos; os fios voltam ao anel.
- **A causa no lugar certo**: o evento acontece na estação (a mesa muda, a comanda pronta sobe, a moto
  chega à casa, o cliente paga). Ali nasce o ponto terracota, a mesma forma nas quatro, que vira faísca e
  corre para dentro. As quatro chegam ao anel no mesmo quadro e o coração bate **em resposta**; as
  molduras dos ladrilhos acendem juntas. As pessoas não batem no compasso: a rua anda sempre, e o
  cozinheiro joga a frigideira no tempo dele.
- **A Sinapse antecipa**:
  - a projeção tracejada do pico sobe no gráfico;
  - o coração dá a batida mais forte e manda o **✦** ao norte;
  - o ✦ abre nos colchetes em volta de uma **mesa livre**, por dentro da janela do mapa;
  - o garçom, só com a maquininha, abre a mesa: ✓ na tela da maquininha e na plaquinha;
  - os clientes chegam; a mesa ocupada volta ao painel como faísca e a projeção vira linha cheia.

  Não é a história de `#sinapse` (mesa que chama → garçom vai): aqui ninguém chamou.
- **Pôster**: `POSTER` = q 428, o painel cheio no fim do turno, para o modo parado e o Save-Data.
  `START_FRAME` = q 0, só o coração.

## Rodadas da primeira versão (resumo)

Fiz cinco rodadas de captura e correção na primeira versão (cata-vento girado, marca compacta no centro,
8 batidas no mesmo compasso, Sinapse reativa). Corrigi os clientes vistos de cima, que liam como
"feijões", a luminária, a loja escondida, a manga do cartão e o custo do ao vivo (p95 155 → 96). Mesmo
assim, a crítica independente reprovou a versão (5,5/10). Os números dela estão na tabela de energia abaixo.

## Rodada da crítica

### As 8 correções essenciais

| | O que a crítica pediu | O que fiz | Pronto quando (critério da crítica) |
|---|---|---|---|
| **E1** | a maquininha do garçom ler como maquininha | Primeiro, desenhei uma maquininha de 0,95H × 1,7H com bobina e teclado. Depois, a pedido da coordenação, troquei pelo **modelo comum dos filmes**, copiado (não importado) de `canais/art/cenas.mjs` na mesma escala (~1,0 × 1,5 H): bobina saindo pelo topo, tela grande, fileira de três teclas de cor. Ela fica **na cintura** (`a1 6, a2 50`); ao abrir a mesa, sobe, o cartão vivo aparece na tela e vira ✓ sálvia | no recorte a 2× (q 250 e q 280) lê como maquininha, e não como celular |
| **E2** | montagem e desmontagem próprias, por batidas | Três sístoles (fios → ladrilhos → cenas e L) e uma diástole com dois ecos convergentes. Saiu o cubo "o turno vira". `POSTER` = q 428 e `START_FRAME` = q 0 | picos de abertura 9,4 % e de fechamento 12,4 % contra a mediana do miolo de 0,33 % (28× e 38×); na folha, q 0, 76, 116 e 124 são outros desenhos |
| **E3** | a marca é o coração | No centro, só o ponto (r 27,5 → 34) e o anel. Os 4 L viraram colchetes nos cantos de fora, a 16 px com raio 48 (opacidades 1/0,72). Batem com o ponto: +3,5 px na diagonal, pela mesma `batida(f)` | nenhum quadro tem a marca compacta; o ponto e os 4 L mexem no mesmo quadro |
| **E4** | a causa no lugar certo | O evento acontece na estação (b − 16 … b − 13). O ponto nasce ali, corre ao nó (que pulsa na passagem) e ao anel, e as quatro faíscas chegam em b. A rua anda a 0,6 px/q constante, e o cozinheiro joga a frigideira em q 268 e q 392, fora das batidas | o evento precede a partida em cada batida (tabela abaixo); nenhuma pessoa se mexe enquanto um eco passa; a rua anda em todo quadro com a janela aberta |
| **E5** | ritmo: 4 rotinas + a Sinapse, repouso, clímax certo | 4 rotinas (q 124, 176, 370, 412), a Sinapse (q 214) e a consequência (q 312). Saíram o anel do clique nos nós, os medidores, o comprovante que subia e a frigideira e a rua no compasso. No KDS ficou um movimento por batida, e a nova comanda acende parada. As molduras acendem, seguram e apagam (o que segura não custa). A Sinapse é a batida mais forte | **mediana 0,222 %** (≤ 0,25 %); **3 repousos de ≥ 20 q** no miolo (q 137–159, 189–212, 235–254); a Sinapse é o segundo mais alto do miolo (25,1) |
| **E6** | a Sinapse antecipa, não reage | A projeção tracejada do pico sobe no gráfico. O ✦ (estrela de 4 pontas, r 15, terracota, sem azul; na 2ª crítica passou a r 20 e azul, por decisão do dono) sai do anel, passa pelo nó e abre nos colchetes de uma **mesa livre**, que começam em 56 × 40, terminam em 46 × 31 e ficam recortados pela janela. O garçom abre a mesa, os clientes chegam, a mesa ocupada volta ao painel e a projeção vira linha cheia. A mesa D, que pagou na 2ª rotina, é liberada na 4ª | os colchetes nunca passam da borda; no composto 390×844 o ✦ se distingue das faíscas pela forma; `#visao` e `#sinapse` contam histórias diferentes |
| **E7** | celular | Faísca r 10, fio 2,5 px a 55 %, eco 3 px, moldura acesa 3,5 px. O mapa do salão tem 4 mesas a 1,3× e nenhuma pessoa vista de cima: a cadeira cheia (terracota200) quer dizer ocupada, a vazada quer dizer livre. Ocupada = terracota900 | no recorte do celular (q 124, 127 e 222, `secao/visao-390x844-*`) aparecem a faísca, os fios, a moldura acesa, o ✦ e o estado das mesas |
| **E8** | o ✓ no elemento | O ✓ do salão está na plaquinha da mesa, que fica sálvia800 com o check, e na tela da maquininha do garçom | nenhum ✓ sem objeto embaixo |

### As desejáveis

| | O que fiz |
|---|---|
| **D1** | O cata-vento girou um quadrante para o mapa da marca (TL salão, TR cozinha, BR entregas, BL caixa); os braços giram no sentido anti-horário |
| **D2** | Degraus: as cenas TL e BR saem 24 px para fora |
| **D3** | O garçom anda com peso (a perna troca a cada 5 q e ele inclina 3°). Ele **não volta**: fica com os clientes que recebeu e dobra junto com a cena, sem andar de costas |
| **D4** | A gerente ergue o tablet e ele mostra o ✦, que é o feedback no elemento |
| **D5** | Os medidores saíram; o gráfico ficou mais alto |
| **D6** | A moto do mapa só usa as ruas internas (a de baixo ficou sem parada) |
| **D7** | Não é do filme (artefato do `secao.mjs`); fica para a integração |

**Quando cada estação manda** (q do evento → partida → passagem pelo nó → chegada ao anel):

| Batida | Salão (mapa) | KDS | Entregas | Caixa |
|---|---|---|---|---|
| q 124 | 108 → 112 → 118,3 → 124 | 109 → 113 → 121,3 → 124 | 110 → 114 → 119,6 → 124 | 111 → 115 → 121,3 → 124 |
| q 176 | 160 → 164 → 170,2 → 176 | 161 → 165 → 173,3 → 176 | 162 → 166 → 171,6 → 176 | 163 → 167 → 171,4 → 176 |
| q 370 | 354 → 358 → 366,0 → 370 | 355 → 359 → 367,3 → 370 | 356 → 360 → 366,9 → 370 | 357 → 361 → 367,3 → 370 |
| q 412 | 396 → 400 → 406,2 → 412 | 397 → 401 → 409,3 → 412 | 398 → 402 → 409,0 → 412 | 399 → 403 → 407,4 → 412 |

### As três rodadas da segunda versão (olhar e corrigir)

1. **Primeira montagem** (13 quadros, `rodadas/critica-r1.png`, e recortes a 2× da montagem e da Sinapse).
   A estrutura lê do começo ao fim. Corrigi:
   - o `POSTER` caía num quadro com o eco convergente visível: passou de 430 para 428;
   - no fim da Sinapse, a maquininha do garçom encostava na cabeça do cliente que sentava: o garçom para em
     x 120 e baixa a maquininha antes de os clientes chegarem;
   - as peças da periferia flutuavam soltas na abertura: passaram a chegar com a janela a que pertencem.
2. **Energia medida.** A primeira medida deu mediana 0,45 %, e a Sinapse (2,1 %) ficava abaixo das rotinas
   (4,1 %). Corrigi:
   - a rua constante a 1,6 px/q era a linha de base: ficou em 0,6 px/q e as copas em paralaxe 0,2 (base de
     ~0,07 % por quadro);
   - as molduras passaram a acender, segurar e apagar, em vez de decair;
   - o ponto e os L assentam em 12 q (eram 16);
   - as viagens das faíscas ficaram mais curtas e fixas (12/11/10/9 q);
   - o KDS e o cartão ficaram mais secos;
   - a Sinapse ganhou as molduras e um eco largo;
   - a 1ª sístole ficou só com os fios, sem eco;
   - os ecos convergentes duram 10 q;
   - o `sair` que concentrava a troca da moldura num quadro só (o "pop") virou `mover`.

   Resultado: mediana 0,45 → 0,21 % (0,222 % na versão final, depois da maquininha nova).
3. **Regras e celular.** Estas foram as correções:

   | Problema | Correção |
   |---|---|
   | a gerente erguia o tablet enquanto o eco da Sinapse passava, o que quebra "nenhuma pessoa se mexe no eco" | o gesto foi para depois do eco |
   | no gesto seguinte, ela quebrou o 3º repouso de 20 q | o gesto foi para junto da caminhada do garçom (q 256–268), que já é ação |

   Também conferi o celular nos compostos de 390×844 e a folha de 10 quadros-chave.

### Duas notas da coordenação (aplicadas)

1. **O começo do pulso é diferente do começo da Sinapse.** O q 0 do pulso já mostra o coração com o anel
   visível (ponto r 34 + anel r 62 a 25 %); o ponto nunca aparece sozinho. O pôster parado continua sendo o
   clímax (q 428).
2. **A maquininha é o modelo comum dos filmes.** O desenho veio de `canais/art/cenas.mjs`, copiado para
   `cenas.mjs` (`maquininhaMao`) na mesma escala em cabeças. Nada foi importado nem editado lá. O garçom a
   segura na cintura.

## Rodada da 2ª crítica

A 2ª crítica (`CRITICA-2.md`) deu 7,5/10, com o veredito "mostrar ao dono" e nenhuma correção essencial
restante. O dono mandou aplicar os filmes no site, então esta foi uma rodada curta, sem reabrir o que
funciona. O contrato do ao vivo não mudou: `LAYER_KEYS` (34), 480 quadros, `START_FRAME` 0, `POSTER` 428.

| Pedido | O que fiz |
|---|---|
| **1. Eventos em cascata de 2 q** (D1) | `DUR` = 15/13/11/9 q: os eventos saem em b − 19 (salão), b − 17 (cozinha), b − 15 (rua) e b − 13 (caixa), e os quatro chegam ao anel em b. Lê como uma volta rápida pelo painel. O 1º repouso ficou com 24 q (q 135–158) |
| **2. A diástole dobra, não apaga** (D2) | Cenas em q 437–448 e ladrilhos em q 451–462, com a curva `mover` (era `sair`). Cada dobra se espalha por uns 8 quadros. Pico do fecho: 13,3 % → 8,9 %; o segundo 14 continua sendo o maior do filme (71,1) |
| **3. Margem para a Sinapse** (D3) | ✦ r 15 → 20; arco do anel de 68° → 100°; esteira do KDS em 6 q (era 8). Isso não bastou, porque os L de 7 px também pesaram na rotina. Por isso, na batida da Sinapse **as oito molduras acendem** (as cenas 2 q depois dos ladrilhos: o painel inteiro presta atenção); o ponto bate +34 %, os L empurram 11 px e há dois ecos mais grossos, que terminam antes da leitura parada (q 235). Nas rotinas, as molduras apagam 2 q antes e o eco dura 10 q |
| **4. ✦ azul** (decisão do dono) | Só o glifo virou `#2f7fe8` (o `--ai` do site no fundo claro), com contorno carvão, no caminho e no tablet da gerente. Os colchetes, os fios, as faíscas e o anel continuam terracota. Contraste: 3,44:1 sobre o fundo #f3efe7, 3,75:1 sobre o papel do mapa, 2,95:1 sobre a tela do tablet (com o contorno carvão a 4,3:1). No celular (`secao/visao-390x844-q0222.png`, `rodadas/critica2-movel-q222.png`) o ✦ se separa das faíscas pela cor e pela forma |
| **5a. O ✦ pelo corredor** (D4) | Caminho anel → nó → corredor do meio do mapa (x local 120, livre entre as cadeiras de A e de B) → mesa A; a faísca da volta faz o inverso. `viagem()` ganhou o índice do nó, para `noEm` continuar certo. O ✦ não passa mais por cima da cadeira da mesa C |
| **5b. Os L batem 7 px** (D5) | 7 px na diagonal em cada batida (11 px na Sinapse), com recuo de 9 q. A hachura desceu para y 152 e a gerente recuou 10 px, para nada encostar no colchete batendo |
| **5c. A luva** (D6) | A luva do garçom fica atrás da maquininha (`maoSobreObjeto: false`): as três teclas de cor aparecem (`rodadas/critica2-r2-garcom.png`). Só no pulso; o desenho do canais não foi tocado |
| **Extra: o garçom no mapa** (D7) | Era um disco carvão com ponto, que lia como bombinha e depois como olho. Agora são os ombros brancos com a cabeça carvão na borda de cima, um busto visto de cima |

**Duas rodadas de stills nos pontos mudados** (`render/rodadas/critica2-*`):
1. A cascata (q 105–111), a Sinapse (q 218–302) e a diástole (q 438–462, de 3 em 3 quadros). A cascata, o ✦
   azul pelo corredor e a dobra em onda leram certo. O garçom no mapa ainda lia como olho, e corrigi.
2. A Sinapse com as oito molduras, a diástole, a luva a 2× e o celular.

**A Sinapse contra a rotina** (`review/energy.mjs`; a mesma janela de 37 q da crítica, b − 20 a b + 16;
a Sinapse em q 208–244):

| Batida | Antes desta rodada | Depois |
|---|---|---|
| rotina q 124 / 176 / 370 / 412 | 30,2 / 28,6 / 31,1 / 30,2 | 31,0 / 29,4 / 32,0 / 31,0 |
| **Sinapse** | 25,3 (0,81× a maior rotina) | **36,2 (1,13× a maior rotina)** |
| pico por quadro da Sinapse | 4,06 % | 4,60 % (o maior do miolo) |
| segundo da Sinapse (s7) | 25,1 | 35,9 (o maior do miolo; a maior rotina dá 25,7) |

A meta da coordenação era a Sinapse somar mais que qualquer rotina na mesma janela, e foi cumprida. A meta
da crítica (1,2×) não chegou: a Sinapse ficou em 1,13×.

## Medidas (o filme final)

| Item | Resultado |
|---|---|
| validate | **PASS**: `render(0) === render(16)`; sem o atalho, q 468–480 e q 0–13 idênticos ao q 0 (26 quadros parados); emenda no pixel 0 nível |
| contrato do ao vivo | PASSA: 34 camadas, 481 quadros, abertura q 0 e pôster q 428 no laço; maior quadro 60,6 KiB; maior camada `janela.salao` 14,5 KiB |
| ao vivo (player em Node) | 480/480 quadros iguais a `renderLayers`; abertura 3,4 KiB; **10.684 setAttribute (p95 45 por quadro)**, contra 18.137 e p95 96 na primeira versão; markup novo p95 0,41 KiB por quadro (máx. 27,2 KiB, no quadro em que as janelas nascem); 113 camadas trocadas inteiras |
| zonas calmas | `fora.esq` e `fora.dir`: 0,00 % de tinta e de movimento em todos os quadros |
| svgcheck | 481 quadros, nenhum NaN/undefined, nenhum erro de arte |
| prévia | `render/preview.mp4`: H.264, 1440 × 810, 30 fps, 16,00 s, 1,13 MB |
| pôster | `poster` (q 428): SVG 59,2 KiB · @2x WebP 95,4 KiB · PNG 99,5 KiB; `abertura` (q 0): SVG 3,5 KiB · @2x WebP 12,0 KiB · PNG 15,8 KiB |
| compostos | 5 tamanhos × 2 quadros (q 428 o pôster e q 222 a Sinapse) + 2 folhas (`render/secao/`) |
| folha | `render/folha.png`, 10 quadros-chave |

**Energia, antes e depois** (`review/energy.mjs`: fração de pixels com Δluma > 6 entre quadros vizinhos, a
360 px; "antes" é a versão julgada pela crítica, com os números dela e os meus da época):

| Medida | Antes | Depois | Login (régua) |
|---|---|---|---|
| mediana por quadro | 0,56 % (crítica) / 0,37 % (meu cálculo) | **0,200 %** | 0,137 % |
| mediana no miolo (q 90–420) | — | 0,26 % | — |
| repousos de ≥ 20 q abaixo de 0,2 % no miolo | 0 | **3** (q 135–158, 187–212, 235–254) | 5 |
| 1º segundo (montagem) | 15,5 | **51,6** (2º: 54,3) | 83,0 |
| 14º e 15º segundos (fechamento) | 29,2 / 7,3 | **71,1 / 56,2** | 87,0 / 3,9 |
| pico da montagem / do fechamento | — / — | 9,4 % / 8,9 % (em onda) | — |
| pico de uma batida de rotina | 3,1–3,3 % (8 batidas) | 3,8–3,9 % (4 batidas) | — |
| pico da Sinapse | 1,41 % (a mais fraca) | **4,60 %** (a mais forte do miolo) | — |
| segundo da Sinapse × maior segundo de rotina | 16,2 × 33,4 | **35,9 × 25,7** | — |
| total | 341,1 | 428,7 | 248,7 |

O total subiu porque agora há montagem e desmontagem, como no login. O miolo ficou mais quieto e tem
hierarquia.

## Autocrítica honesta

- **A Sinapse ganha da rotina, mas sem folga.** Na mesma janela de 37 q ela soma 1,13× a maior rotina (a 2ª
  crítica pedia 1,2×). O que a destaca é o painel inteiro acendendo, o ✦ azul e os ecos largos. A leitura
  que ela dispara (os colchetes parados e a caminhada) é quieta de propósito.
- **A mediana do filme passa no critério (0,200 %), e a do miolo é 0,26 %.** A montagem e a diástole
  têm muitos quadros quietos entre as sístoles e puxam a mediana para baixo. Em cada batida de rotina, o
  KDS e o cartão ainda movem área grande por uns 15 quadros.
- **A abertura (q 0) é quase vazia**: só o coração e a gerente. Ela dura 0,5 s no ao vivo, e o modo
  parado usa o q 428. Mesmo assim, um visitante que pare no primeiro quadro vê pouco.
- **No celular, a rima lê pela cor e pelo lugar, não pela forma.** O ponto que nasce na mesa ou na casa
  tem Ø 6,5 px. O mapa do salão sem gente lê melhor, mas ficou mais abstrato.
- **Pontos menores**:
  - a moto da cena anda devagar (0,6 px/q, uns 16 px CSS por segundo no desktop): é um cruzeiro;
  - o garçom fica na mesa até a cena dobrar;
  - os colchetes de 16 px cobrem os cantos das cenas, e a arte foi afastada deles.

## Para a fase 2 (integração, só depois de o dono aprovar)

- O filme ocupa o lugar do `.visao__grid`: caixa com o espaço medido e cover no desktop; 16:9 contain no
  tablet; 350 × 262,5 (4:3) no celular. O viewBox vem do master (`0 0 1440 810`).
- `film.js` e `cenas.mjs` vão para `siteMaWall/src/film/pulso/`. Os imports do kit do login
  (`pessoa.mjs`, `util.mjs`, `kit-b.mjs`, `C2.mjs`, `E4.mjs`) e do motor passam a apontar para a cópia do
  site.
- Modo parado e Save-Data: `render/poster/poster.svg` (q 428). A abertura do ao vivo: `abertura.svg` (q 0).
- Decidido pelo dono (16/10): o ✦ da Sinapse é azul (`#2f7fe8` no fundo claro, `#7cb4ff` na noite), igual
  nos dois filmes. É a única exceção ao "sem azul" da gramática; o resto da paleta continua a da marca.
