# Painel (apps/web) no Mac Intel — medição e correções (04/10/2026)

Pedido do dono: o MaWall no Mac Intel está "meio travado" (abre devagar, clique,
rolagem e troca de tela lentos, a janela engasga ao redimensionar, o Mac inteiro
esquenta). Este arquivo cobre só o **painel** (`apps/web`). A casca do app de
mesa (Electron, janela escondida, redimensionar, GPU) está em `shell.md`, do
agente do desktop.

> **Passada 2 (lisura, 04/10/2026)**: a régua virou comando, e o comando
> reprova. Na raiz `restaurant-os`, com o painel construído, rode
> `pnpm bench:web:mac-intel` (`scripts/check-web-mac-intel-smoothness.mjs`;
> `--help` lista as opções). Ele mede cada tela no Mac Intel emulado: parado,
> rolagem, clique principal, troca de tela, abertura fria e 5 min de
> memória. Sai com código 1 se qualquer orçamento estourar.
> `--arms=rotulo:<dist>;...` compara builds na mesma rodada. O que a passada
> 2 mudou, a tabela antes/depois por tela e o que ainda não cabe estão em
> [`lisura-painel.md`](lisura-painel.md).

## Resumo

- **Primeiro clique de cada abertura ficou de 27 a 52% mais rápido.** Num Mac Intel
  emulado, o primeiro clique de toda tela pagava de 46 a 180 ms de "aquecimento"
  das telas de Cozinha e Pedidos *dentro do próprio clique*. O aquecimento agora
  roda depois que o clique pinta. Exemplo: "Todos os módulos", no Início, caiu de
  536 para 256 ms. Isso vale para Windows e Mac, e nada muda na tela.
- **Painel parado deixa de esquentar no Mac Intel (modo leve).** Três telas
  trabalhavam sem parar, mesmo sem ninguém tocar:
  - Salão: o halo de mesa pedindo atenção ocupava 16,6% da thread principal e
    71 quadros/s.
  - Entregas: tracejado e radar ocupavam 9,1% e 99 quadros/s.
  - Início: o ponto "ao vivo" fazia o compositor desenhar 99 quadros/s.

  No Mac Intel esses sinais pulsam três vezes e ficam parados no próprio estado
  de atenção. O desfoque sai das superfícies grandes. Resultado: Salão 1,5%,
  Entregas 0,1% e Início 0,3%. A CPU do renderer cai de 22% para 0,1% de um
  núcleo no Salão, e a da GPU de 24% para 0%. Windows, Linux e Mac com chip
  Apple ficam idênticos (o atributo nem existe lá).
- **KDS oculto não tica mais.** O relógio de 1 s re-renderizava as comandas com a
  janela escondida. Agora pausa e volta na hora, como o `live-clock` já fazia.
- **Gates verdes.** typecheck, lint budget, testes web (3956/3956), i18n, tokens,
  design (30 superfícies), acessibilidade (68), orçamento de bundle (Entregas
  399,91/400 KiB), contratos de frontend, segurança, segredos, 3D do Salão e
  isolamento da loja. O gate de navegador no contêiner Linux está na seção
  [Gates](#gates).

## Como medi (e o que só o Mac de verdade responde)

Não há Mac aqui. A bancada (`panel-bench.mjs`, nesta pasta) usa um **proxi
declarado**:

- **Navegador e tela:** Chrome 154 headless, 1440×900, `deviceScaleFactor 2`
  (Retina: 4× os pixels do gate) e CPU desacelerada 4× pelo CDP. Um Ryzen 7
  5700G a 1/4 fica abaixo de um i5 de MacBook Air 2018-2020 em thread única.
- **O mesmo app do gate:** o bundle de produção (`apps/web/dist`), servido pelo
  mesmo preview com brotli e com as mesmas fixtures de
  `check-web-browser-quality.mjs`, importadas dele e não copiadas.
- **Diferenças para o gate, de propósito:**
  - sem `prefers-reduced-motion`, porque o Mac do dono não tem;
  - relógio que **anda** (congelado, um relógio de 1 s nunca re-renderiza);
  - GPU ligada;
  - Service Worker fora;
  - um **turno cheio**: 24 pedidos de iFood, loja e casa, alguns atrasados, e
    20 comandas no KDS, porque a fixture do gate tem zero.
- **Chip do turno:** em produção conectada ele fica estático. No gate, sem
  realtime, ele gira para sempre, e isso é artefato do gate. A bancada emula o
  conectado (`--connected=0` mede como o gate vê).
- **Pareada:** cada tela roda nos três braços em sequência (antes, depois,
  depois com modo leve), no mesmo navegador. Duas rodadas soltas do *mesmo*
  bundle variaram 30% com a máquina ocupada por outros agentes; pareando, a
  deriva cai igual nos três.

Por tela, a bancada mede:

- **Abertura:** pronto, LCP e TBT.
- **10 s parado:** % da thread principal, quadros/s da thread principal e do
  compositor, recálculos de estilo, timers, consultas, animações infinitas, e a
  CPU de cada processo sem desaceleração e sem trace.
- **Trace do ocioso:** Paint, Layerize, Commit, Raster e DrawAndSwap.
- **10 s oculto:** `visibilityState` simulado.
- **Camadas** (LayerTree) e varredura de `backdrop-filter`, `filter`, sombra
  grande e `will-change`.
- **Interação:** rolagem por gesto sintético, um clique que abre painel ou
  gaveta (INP aproximado, tarefas longas e LoAF com o script culpado), arrasto
  de borda 1440→1100→1440 em 25 passos e troca de tela pelo trilho, duas voltas.

**O que só o Mac de verdade responde:**

- o custo de GPU de `backdrop-filter` e do compositor numa Intel Iris/UHD com
  Retina. Na RTX 3070 Ti daqui e em composição por software, a diferença ficou
  dentro do ruído (`experimentos/ini-x*`, `inisw-x*`);
- o WindowServer do macOS;
- o Electron 44 com a redução de segundo plano do desktop;
- temperatura e ventoinha.

O **Diagnóstico de desempenho** do app de mesa (ver `shell.md`) traz CPU por
processo, quadros/s do painel e quantas animações rodam nele: é ele que fecha
estes números no Mac do dono.

## O que o painel fazia (antes)

Bancada pareada `panel-runs/par1-antes.json`. A thread principal foi medida com
CPU 4×; os quadros/s vêm do trace; a CPU de processo foi medida sem
desaceleração, em % de um núcleo do Ryzen.

| Tela | Parado: thread principal | Quadros/s principal / compositor | Renderer / GPU (% núcleo) | O que roda parado |
|---|---:|---:|---:|---|
| Início | 1,3% | 2,7 / 99 | 8,7 / 20,3 | `ros-overview-pulse` (ponto de 8 px "ao vivo"), composto, mas acorda o compositor a cada quadro |
| Pedidos (24 pedidos) | 0,9% | 0,4 / 2 | 0,9 / 0,5 | nada infinito; `GET /api/orders` a cada 5 s |
| Salão | **16,6%** | **71 / 52** | **22 / 24** | `salon-live-alert-halo` anima `stroke-width` do halo das mesas em atenção: estilo, layout e pintura do SVG inteiro a cada quadro |
| Mesas | 0,2% | 0 / 0 | 0,5 / 0 | relógio de 1 s (já pausava oculto) |
| Cozinha (20 comandas) | 0,9% | 0,6 / 0,6 | 0,9 / 0,6 | relógio de 1 s do KDS (**não** pausava oculto) |
| Entregas | **9,1%** | **99 / 50** | **11,7 / 9,8** | `rd-v2-route-flow` (`steps(12)`: pinta 8×/s, mas pede quadro com estilo a cada vsync, 179 recálculos/s) e `rd-origin-radar`, mais vidro com blur sobre o mapa |
| Loja pública | 0,1% | 0 / 0 | 0,1 / 0 | nada |

Experimentos no Salão (`panel-runs/experimentos/salao-*`): tirar o filtro de
sombra das mesas **não** mudou nada (16,9%). Parar o halo levou a tela a 0,2% e
**zero** quadros. Animar só `opacity` no mesmo halo também cai para 0,4% (o
Chrome compõe opacidade de filho de SVG). Animar `transform` não ajuda. O custo
inteiro é o `stroke-width`.

Clique (primeiro clique de cada abertura). Em **todas** as telas o LoAF apontava
o mesmo ouvinte: `DOMWindow.onpointerdown` em `web-*.js`, que é
`warmOnFirstGesture`. O `import()` de Cozinha e Pedidos, com o preload do Vite
inserindo dezenas de `<link>`, rodava dentro do `pointerdown`.

Rolagem: no Início, 5% de quadros perdidos; no Pedidos e na Loja, ~0%.

Redimensionar: de 27 a 81% de quadros perdidos. Pedidos e Cozinha somam 1,7 a
2,1 s de TBT em 25 passos, quase tudo **estilo e layout** (container queries e
o layout inteiro a 2×), não script.

Camadas: o Início tem 43 camadas, 22 delas de `will-change: transform`
permanente nos dígitos que rolam (`RollingNumber`), cada uma com a pilha 0-9.

## O que mudou

1. **`lib/first-gesture-warm.js`, em todas as plataformas.** O primeiro gesto só
   *agenda* o aquecimento: espera o próximo quadro (o clique pinta primeiro) e o
   primeiro respiro ocioso, com teto de 2 s. No Safari, sem
   `requestIdleCallback`, vira uma tarefa logo depois do quadro. Continua sendo
   o primeiro gesto, segundos antes de qualquer troca de tela, e continua fora
   da janela de carregamento. Testes novos: o trabalho não roda dentro do gesto;
   o teto do ocioso; o Safari; e cancelar depois do gesto não apaga o
   aquecimento.

2. **Modo leve do Mac Intel.** São quatro peças:
   - `lib/power-mode.js` decide.
   - `design-system/power-lite.css` aplica.
   - `main.tsx` só baixa o módulo no Mac (`navigator.platform` começando por
     "Mac", que vale para Intel e chip Apple).
   - `scripts/check-web-design-contract.mjs` e
     `lib/panel-entry-css-contract.test.mjs` passam a cobrir a folha nova.

   **Quem liga:**
   - no Mac, a preferência do aparelho (`localStorage ros-power` = `full` ou
     `lite`) vence;
   - sem ela, liga só com `navigator.userAgentData` dizendo `macOS` + `x86`;
   - Mac com chip Apple, Windows, Linux e Safari ficam sem o atributo
     `data-ros-power`, e a folha não casa nada. Um teste reprova qualquer
     seletor da folha que não comece em `html[data-ros-power="lite"]`.
   - Provado de ponta a ponta na bancada, emulando o Mac pelo CDP
     (`navigator.platform` "MacIntel" e dicas de cliente; `panel-runs/deteccao-*.json`):
     - Mac Intel emulado: modo leve ligado;
     - Mac com chip Apple emulado: idêntico ao Windows, com 13,5% no Salão e o
       halo animando.

   **O que a folha faz:**
   - movimento infinito de **sinal** (ponto ao vivo, halo de atenção do Salão,
     espera atrasada de Mesas e da Conta, pulso de atenção do KDS, linhas e
     motos de Entregas, ponto ao vivo da Loja, caixa aberto, alertas) vira
     **três pulsos**. Depois o elemento fica no próprio estado de atenção (cor,
     tracejado e ponto continuam na tela). Uma mesa que *passa* a pedir atenção
     pulsa de novo, porque a animação CSS recomeça quando o seletor volta a
     casar;
   - spinner e esqueleto **não** entram: eles dizem "trabalhando" e somem
     sozinhos;
   - Entregas herda exatamente o que o modo leve do próprio mapa já desliga:
     radar, pulso de parado, tracejado escorrendo e blur dos vidros. Isso vem
     de `delivery-map-motion.css` e de `data-map-busy`, sem esperar o medidor do
     mapa, que só mede com moto andando;
   - o `backdrop-filter` sai da topbar, que vira `--ros-canvas` sólido (era
     82% + blur, com texto rolando por baixo), do fundo do "Todos os módulos",
     dos vidros do Salão, da barra de Mesas e dos fundos de modal. Essas
     superfícies já são 88-95% opacas;
   - os dígitos parados perdem o `will-change`: 43 → 20 camadas no Início.

   **Por que o módulo é baixado sob demanda.** O script de Entregas estava a
   **0,25 KiB** do teto de 400 KiB por rota. Importado estaticamente, o módulo
   estourou o teto (400,29). Agora o entry cresce 0,16 KiB (o aquecimento
   adiado mais a checagem `/^Mac/.test(navigator.platform)`). Entregas fica em
   399,91, e Windows e Linux não baixam um byte do módulo.

   **Risco: sobram 0,09 KiB no teto de Entregas.** Antes sobravam 0,25 KiB, e
   build a build a medida varia ~0,05 KiB. A próxima mudança no caminho de
   toda rota precisa abrir espaço (dividir ou remover código), não subir o
   teto.

3. **`kds/kds-clock.ts`.** Com a página oculta o relógio de 1 s para (0
   recálculos e 0 tiques ocultos; antes eram 8 recálculos e 5 tiques em 10 s).
   Ao voltar, ele tica na hora. É a mesma regra de `lib/live-clock.js`.

**Medido e descartado (não ficou no código):**

- **Encaixe do KDS limitado a ~10×/s durante o arrasto.** Não mudou nada: o TBT
  do arrasto é estilo e layout, não o encaixe (script de 397 para 438 ms, ruído).
  Revertido.
- **Ligar o modo do mapa por JS em `RoutesDeliveries`.** Custava bytes na rota
  que está no teto. Virou CSS na folha do modo leve.
- **Tirar o filtro de sombra das mesas.** Ganho zero.
- **Aplicar em todas as plataformas** as mudanças de desfoque e de animação:
  elas mudam o visual, então ficaram só no caminho leve medido.

## Depois

Bancada pareada (`panel-runs/par1-*.json`, resumo em `panel-summary.json`).
"Depois" é o padrão em qualquer máquina que não seja Mac Intel. "Leve" é o que o
Mac Intel recebe.

Duas diferenças entre o build da pareada e o final:

- **Como o leve foi ligado.** Na pareada, o braço leve ligou o modo pela
  preferência gravada: naquele build intermediário o main também baixava o
  módulo fora do Mac quando havia preferência. A folha é a mesma do final. O
  build final foi conferido com Mac emulado (`panel-runs/deteccao-*.json`):
  - Mac Intel: Salão 1,3%, Entregas 0,1% (3,4% numa rodada em que os
    blocos do mapa ainda chegavam da rede), com 0 animação infinita;
  - Mac com chip Apple e Windows: 13,5-13,9% no Salão.
- **O encaixe limitado do KDS.** O build da pareada ainda o tinha; depois ele
  foi revertido. Só afeta o arrasto de borda no KDS, onde não mediu diferença.

### Parado, 10 s (thread principal com CPU 4×)

| Tela | Antes | Depois | Leve |
|---|---:|---:|---:|
| Início | 1,3% | 1,2% | **0,3%** |
| Pedidos | 0,9% | 0,8% | 0,7% |
| Salão | 16,6% | 16,4% | **1,5%** (os 3 pulsos caem na janela; depois 0) |
| Mesas | 0,2% | 0,2% | 0,2% |
| Cozinha | 0,9% | 0,8% | 0,9% |
| Entregas | 9,1% | 7,8% | **0,1%** |
| Loja | 0,1% | 0,1% | 0,1% |

### Parado: quadros desenhados por segundo (compositor) e CPU sem desaceleração

| Tela | Quadros/s antes → leve | Renderer % antes → leve | GPU % antes → leve |
|---|---:|---:|---:|
| Início | 99 → 6 | 8,7 → 1,9 | 20,3 → 3,7 |
| Salão | 52 → 8 | 22,0 → 0,1 | 24,4 → 0 |
| Entregas | 50 → 0 | 11,7 → 0,5 | 9,8 → 0 |

### Primeiro clique que abre painel ou gaveta (INP aproximado, CPU 4×)

| Tela (alvo) | Antes | Depois | Leve | Ouvinte de aquecimento antes |
|---|---:|---:|---:|---:|
| Início ("Todos os módulos") | 536 ms | **256 ms** | 248 ms | 180 ms |
| Pedidos (cartão do pedido) | 288 | **176** | 160 | 46 |
| Salão (mesa) | 272 | **168** | 152 | 83 |
| Mesas ("Atender") | 136 | **72** | 72 | 93 |
| Cozinha (detalhe da comanda) | 384 | **280** | 256 | 61 |
| Entregas (linha) | 88 | 80 | 64 | 0 (no mapa o aquecimento não é armado) |
| Loja ("Aparência") | 400 | **264** | 192 | 107 |

Depois da correção, o ouvinte de aquecimento é 0 ms em todas as telas.

### Abertura, redimensionar e troca de tela

- **Abertura:** pronto, LCP e TBT ficaram dentro do ruído nos três braços.
  Exemplo: Cozinha com TBT 1148 / 1107 / 747 ms e Loja com 1498 / 1429 /
  1988 ms. Nada aqui mexe no carregamento.
- **Redimensionar ao vivo:** sem mudança mensurável no painel. Pedidos e
  Cozinha seguem com 1,5 a 2,4 s de TBT em 25 passos a 4×, de estilo e layout.
  O ganho real aqui é do desktop, que coalesce o `resize` por quadro (ver
  `shell.md`).
- **Troca de tela pelo trilho:** dentro do ruído nas duas voltas, 215 a
  1068 ms a 4×. É o render do React de cada tela (scheduler).

### Oculto (item d)

`visibilityState` simulado, 10 s:

- **Consultas:** param. O react-query fica sem `refetchIntervalInBackground`;
  sobra 1 `GET /api/auth/me` a cada 30 s, a revalidação da sessão, que eu não
  mexi por ser autenticação.
- **rAF:** 0 em todas as telas.
- **Timers:** só os intervalos do react-query tiquetam sem buscar; o relógio do
  KDS agora para.
- **Animações CSS:** a simulação não para o render. No Salão oculto antes eram
  14,5% da thread, e no modo leve 0,4%.

Com página oculta de verdade, o Chromium não desenha quadro nenhum, e o desktop
agora deixa o painel do Mac realmente oculto quando a janela sai da frente
(`shell.md`). A exceção é Pedidos com impressão automática ligada: lá o painel
parado já custa 0,8% e não tem animação infinita.

## Gates

Todos rodaram com a árvore final (dist final de `check-frontend-contracts
--build-only`):

- typecheck web: OK.
- lint budget: PASS (`panel-gate-lint.txt`).
- testes web: **3956/3956** (`panel-gate-web-tests.txt`). Houve uma reprovação
  real no caminho: `panel-entry-css-contract` exige motivo escrito para toda
  folha do entry, e `power-lite.css` ganhou o seu.
- `check-frontend-contracts --app=web`, build e testes: OK
  (`panel-gate-contracts.txt`).
- i18n: OK. Tokens: OK, adoção 100%. Design: 19 contratos e 30 superfícies.
  Acessibilidade: 68 contratos. Segurança, segredos, 3D do Salão e isolamento
  da loja: OK.
- orçamento de bundle: PASS, com Entregas em 399,91/400 KiB (antes 399,75) e o
  entry em 163,54/165 KiB.
- **check-web-browser-quality no contêiner Linux** (`mawall-gate:latest`, modo
  verify do rebaseline, sem `--update-baseline`, sobre o dist final): claro e
  escuro com **exit 0**, as 185 listas de falha vazias e o dist estável do
  começo ao fim (`panel-gate-browser-light.txt`, `panel-gate-browser-dark.txt`).
  **Nenhuma baseline foi regravada** (`scripts/baselines` intocado). Nenhuma
  geometria estrutural mudou.

## O que fica para o Mac de verdade e para depois

- **Confirmar no Mac Intel do dono** com o Diagnóstico de desempenho do app de
  mesa, no Salão com mesa em atenção e em Entregas com corrida na rua: CPU do
  renderer e da GPU e quadros/s antes e depois. O modo leve liga sozinho; para
  comparar, `localStorage.setItem("ros-power","full")` no console do painel
  desliga e `"lite"` força.
- **Custo de GPU do desfoque** numa Iris/UHD: aqui não deu para medir (RTX e
  software ficam no ruído). O modo leve tira o desfoque por precaução e pelo que
  se sabe de GPU integrada com Retina. O Mac confirma ou derruba.
- **Redimensionar:** o custo restante é estilo e layout a 2× (container queries
  em Pedidos e KDS). Reduzir isso mexe em layout, e por isso não entrou em
  passada de desempenho.
- **Troca de tela e clique depois do primeiro:** o resto é render do React de
  cada tela, de 100 a 280 ms a 4×. É trabalho de perfil por componente, fora
  desta passada.
- **Service Worker:** pré-carrega 499 arquivos (7,3 MB) na primeira visita e a
  cada deploy, em paralelo à abertura. Não mexi: é política de offline coerente
  (`pwa-policy.mjs`) com gate próprio.

## Arquivos

- `panel-bench.mjs`: a bancada. Exemplo:
  `--arms=antes:<dist>;depois:<dist>;macintel:<dist>:mac-intel`. Opções:
  `--connected`, `--loaded`, `--sw`, `--power=lite|full|mac-intel|mac-arm`,
  `--css`, `--js`, `--gpu=0`, `--shots=<pasta>`, `--dump-animations`.
  Fora do Mac, só `mac-intel` liga o modo leve, porque o main só baixa o módulo
  no Mac.
- `panel-compare.mjs`: junta rodadas em `panel-summary.json`, com mediana por
  variante.
- `panel-summary.json`: resumo por tela e variante.
- `panel-runs/`:
  - `par1-*.json`: a pareada;
  - `sozinha-*.json`: a primeira rodada, sem pareamento;
  - `deteccao-*.json`: o build final com Windows, Mac Intel emulado e Mac com
    chip Apple emulado (Início, Salão e Entregas);
  - `experimentos/`: halo do Salão, desfoque e `will-change` do Início, com o
    CSS e o JS de cada experimento.
- `panel-shots/`: Início, Salão e Entregas como ficam depois de 8 s parados,
  no padrão (`depois-*`) e no modo leve (`leve-*`). No leve, as mesas 04 e 06
  ficam com o anel tracejado vermelho parado, e o painel de Entregas sem
  desfoque, com o mapa aparecendo de leve atrás. É o mesmo visual que o modo
  leve do próprio mapa já tinha.
- `panel-gate-*.txt`: recibos dos gates.
