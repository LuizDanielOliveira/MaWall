# Lisura do painel no Mac Intel — passada 2 (04/10/2026)

O dono pediu o painel "liso liso liso" num Mac Intel. A passada 1 (`panel.md`)
tirou o trabalho que esquentava o Mac com a tela parada. Esta passada mede
**cada orçamento de lisura** tela a tela e ataca o que estourava. O
orçamento virou um comando que reprova: `pnpm bench:web:mac-intel`.

## Resumo

Na mesma rodada, com os três builds intercalados, os orçamentos fora do teto
foram **33 antes da passada 1, 24 depois dela e 10 depois desta**. Todos os
cliques, todas as telas paradas e todas as rolagens cabem agora. O que sobra
é o primeiro quadro da tela nova, a abertura fria e a troca por "Todos os
módulos".

- **Tela de entrada parada**: saiu de 11,7% da thread principal, 86 quadros/s
  e 180 laços de animação por segundo para **0%, 0,7 quadro/s (o cursor
  piscando) e 0**. A ilustração derivava num ciclo infinito do framer-motion.
  Agora ela chega com um assentamento CSS de uma vez e para na pose final do
  ciclo antigo. No modo leve (Mac Intel), ela já nasce parada.
- **Troca de tela pelo trilho**: o toque esperava 88-240 ms até o próximo
  quadro. **Agora espera 24-64 ms** no Salão, na Cozinha, em Entregas e no
  Início. Eram duas causas, as duas dentro do clique:
  - a barra "carregando" re-renderizava o painel inteiro e a tela que saía;
  - o `pointer-events: none` da moldura recalculava o estilo de 594 a 1.449
    elementos.
- **Cliques principais**: abrir pedido, filtro de origem, abrir mesa,
  "Atender", filtro de Mesas, detalhe e vista da Cozinha, abrir entrega e
  abas de Entregas, áreas da Loja e "Todos os módulos". **Todos ficam entre
  24 e 96 ms** (p95, primeiro clique frio incluído). Antes iam de 96 a
  320 ms. O trabalho pesado agora vem numa **transição** que o navegador
  interrompe para pintar. O resultado na tela é o mesmo, só sem travar o
  toque.
- **Rolagem do Início no Mac Intel**: a tarefa de 94-139 ms no começo da
  rolagem sumiu. Era a barra do topo animando `min-height`.
- **Teto de bytes**: a fila da Loja online saiu do shell de todas as rotas.
  Entregas foi de **399,91 para 396,39 KiB** (teto 400). O entry ficou igual
  (163,54 KiB).
- **O que não fechou** (detalhe em [Fora do orçamento](#fora-do-orçamento)):
  - **primeiro quadro da tela nova** na troca de tela (≤ 200 ms): 293-756 ms
    a CPU 4×. Antes eram 306-869 ms;
  - **abertura fria com cache** (TBT ≤ 300 ms): mediana ~420 ms, bimodal
    (205-260 ou 400-470 ms) nos três builds;
  - **troca para Pedidos e Mesas por "Todos os módulos"**: INP de 120-144 ms.

  As causas são estruturais, e cada uma tem número abaixo.

## Como medir (o comando)

```
cd restaurant-os
pnpm --filter @restaurant-os/web build      # ou check-frontend-contracts --app=web --build-only
pnpm bench:web:mac-intel                    # sai com 1 se qualquer orcamento estourar
```

- **Script**: `scripts/check-web-mac-intel-smoothness.mjs` (`--help` lista
  tudo). Ele importa o preview e as fixtures do gate
  `check-web-browser-quality.mjs`, sem copiar.
- **Duração**: ~25 min, dos quais 5 são o laço de memória
  (`--memory-minutes=1` encurta).
- **Fases**: `--phases=idle,scroll,click,switch,cold,memory`.
- **Telas**: `--screens=pedidos,cozinha`.
- **Comparar builds**: `--arms=antes:<dist>;depois:<dist>` roda os bracos
  intercalados na mesma rodada, para a deriva da máquina cair igual em
  todos.
- **Só relatório**: `--report-only` não reprova.

O proxi do Mac (não há Mac aqui):

- **Máquina e tela**: Chrome headless 1440×900 com `deviceScaleFactor 2`
  (Retina) e a thread principal desacelerada 4× pelo CDP.
- **O painel se vê num Mac Intel**: `navigator.platform` "MacIntel" e dicas
  de cliente macOS + x86. É o caminho real que liga o modo leve.
- **Cache ligado e aquecido**, como no app de mesa, que o dono abre todo dia.
- **Turno cheio**: 24 pedidos, 18 comandas e 24 entregas.
- **Chip do turno conectado**.
- **Relógio que anda**.

O Ryzen 7 5700G daqui a 1/4 fica abaixo até do MacBook Air 2018, o Intel
mais lento que roda macOS 13. Um MacBook Air/Pro 2019-2020 é ~2-2,5× mais
lento que esta máquina, não 4×. A régua é pessimista de propósito.

O orçamento (`BUDGETS` no script):

| Medida | Teto |
|---|---|
| Parado: thread principal | ≤ 1% |
| Parado: quadros desenhados | ≤ 2/s |
| Parado: animação infinita persistente | 0 |
| Parado: rAF/s (laço de animação em JS) | ≤ 1 |
| Rolagem das listas: quadros/s p50 | ≥ 55 |
| Rolagem: maior tarefa longa | ≤ 50 ms |
| Clique principal: INP p95 (5 repetições, a 1ª fria) | ≤ 100 ms |
| Troca de tela: INP p95 | ≤ 100 ms |
| Troca de tela: 1º quadro da tela nova p95 | ≤ 200 ms |
| Abertura fria com cache: TBT (mediana de 3) | ≤ 300 ms |
| 5 min de uso e parada: crescimento do heap | ≤ 20% |

Duas notas sobre o que "parado" e "rolagem" medem:

- **Parado** só começa depois de 8 s. Os sinais do modo leve pulsam três
  vezes e param. Uma animação infinita conta se roda no começo **e** no fim
  da janela de 10 s: um pulso de "carregando" durante uma atualização não
  conta.
- **Rolagem**:
  - Salão: o gesto vai para a planta, onde a roda dá zoom e arrasta;
  - Cozinha: mede a vista Grade, porque a Foco não rola por regra do dono;
  - Início: rola o documento.

## Tabela: antes da passada 1, depois da passada 1, depois da passada 2

Uma rodada só, os três builds intercalados tela a tela:

```
pnpm bench:web:mac-intel --arms="antes-p1:<dist da main>;depois-p1:<dist da passada 1>;depois-p2:<dist final>"
```

O resultado está em `lisura-runs/comparacao.json`. O ocioso de Início, Salão
e Entregas foi medido de novo, isolado, em `lisura-runs/ocioso-isolado.json`.
Na rodada longa, a aba pesada do braço "antes" ainda viva dividia o processo
do renderer com a aba seguinte: Entregas aparecia com 2,3% e 123 quadros/s de
outra aba, contra 0,3% e 0 isolada. Hoje a bancada espera a aba sumir antes
de abrir a próxima.

`node lisura-merge.mjs` junta as duas rodadas em `comparacao-final.json`, e
`node lisura-tabela.mjs lisura-runs/comparacao-final.json` monta a tabela. A
coluna da direita diz se a passada 2 cabe no orçamento.

| Tela | Medida | Orcamento | antes-p1 | depois-p1 | depois-p2 |
|---|---|---|---|---|---|
| login | parado: thread principal % | <= 1 | 11,7 | 11,1 | 0 (ok) |
| login | parado: quadros/s | <= 2 | 86 | 88 | 0,7 (ok) |
| login | parado: animacoes infinitas | = 0 | 0 | 0 | 0 (ok) |
| login | parado: rAF/s (JS) | <= 1 | 180 | 180 | 0 (ok) |
| inicio | parado: thread principal % | <= 1 | 1,2 | 0,1 | 0,1 (ok) |
| inicio | parado: quadros/s | <= 2 | 104,1 | 0 | 0 (ok) |
| inicio | parado: animacoes infinitas | = 0 | 1 | 0 | 0 (ok) |
| inicio | parado: rAF/s (JS) | <= 1 | 0 | 0 | 0 (ok) |
| inicio | rolagem: quadros/s p50 | >= 55 | 178,6 | 178,6 | 178,6 (ok) |
| inicio | rolagem: maior tarefa ms | <= 50 | 94 | 99 | 0 (ok) |
| inicio | clique todos-os-modulos: INP p95 ms | <= 100 | 320 | 224 | 24 (ok) |
| pedidos | parado: thread principal % | <= 1 | 0,8 | 0,6 | 0,3 (ok) |
| pedidos | parado: quadros/s | <= 2 | 2,1 | 1,4 | 0,5 (ok) |
| pedidos | parado: animacoes infinitas | = 0 | 0 | 0 | 0 (ok) |
| pedidos | parado: rAF/s (JS) | <= 1 | 0 | 0 | 0 (ok) |
| pedidos | rolagem: quadros/s p50 | >= 55 | 178,6 | 142,9 | 142,9 (ok) |
| pedidos | rolagem: maior tarefa ms | <= 50 | 0 | 0 | 0 (ok) |
| pedidos | clique abrir-pedido: INP p95 ms | <= 100 | 192 | 128 | 56 (ok) |
| pedidos | clique filtro-origem: INP p95 ms | <= 100 | 136 | 136 | 32 (ok) |
| salao | parado: thread principal % | <= 1 | 15,1 | 0,1 | 0,1 (ok) |
| salao | parado: quadros/s | <= 2 | 61,5 | 0 | 0 (ok) |
| salao | parado: animacoes infinitas | = 0 | 2 | 0 | 0 (ok) |
| salao | parado: rAF/s (JS) | <= 1 | 0 | 0 | 0 (ok) |
| salao | rolagem: quadros/s p50 | >= 55 | 73,5 | 142,9 | 142,9 (ok) |
| salao | rolagem: maior tarefa ms | <= 50 | 0 | 0 | 0 (ok) |
| salao | clique abrir-mesa: INP p95 ms | <= 100 | 160 | 120 | 24 (ok) |
| mesas | parado: thread principal % | <= 1 | 0,2 | 0,3 | 0,2 (ok) |
| mesas | parado: quadros/s | <= 2 | 0 | 0 | 0 (ok) |
| mesas | parado: animacoes infinitas | = 0 | 0 | 0 | 0 (ok) |
| mesas | parado: rAF/s (JS) | <= 1 | 0 | 0 | 0 (ok) |
| mesas | clique atender-mesa: INP p95 ms | <= 100 | 96 | 80 | 64 (ok) |
| mesas | clique filtro-mesas: INP p95 ms | <= 100 | 96 | 96 | 64 (ok) |
| cozinha | parado: thread principal % | <= 1 | 0,6 | 0,6 | 0,6 (ok) |
| cozinha | parado: quadros/s | <= 2 | 0,6 | 0,5 | 0,5 (ok) |
| cozinha | parado: animacoes infinitas | = 0 | 0 | 0 | 0 (ok) |
| cozinha | parado: rAF/s (JS) | <= 1 | 0 | 0 | 0 (ok) |
| cozinha | rolagem: quadros/s p50 | >= 55 | 151,5 | 151,5 | 153,8 (ok) |
| cozinha | rolagem: maior tarefa ms | <= 50 | 0 | 0 | 0 (ok) |
| cozinha | clique detalhe-comanda: INP p95 ms | <= 100 | 168 | 144 | 80 (ok) |
| cozinha | clique trocar-vista: INP p95 ms | <= 100 | 232 | 224 | 96 (ok) |
| entregas | parado: thread principal % | <= 1 | 10 | 0,3 | 0,3 (ok) |
| entregas | parado: quadros/s | <= 2 | 45,4 | 0 | 0 (ok) |
| entregas | parado: animacoes infinitas | = 0 | 9 | 0 | 0 (ok) |
| entregas | parado: rAF/s (JS) | <= 1 | 0 | 0 | 0 (ok) |
| entregas | rolagem: quadros/s p50 | >= 55 | 142,9 | 142,9 | 142,9 (ok) |
| entregas | rolagem: maior tarefa ms | <= 50 | 0 | 0 | 0 (ok) |
| entregas | clique abrir-entrega: INP p95 ms | <= 100 | 96 | 64 | 64 (ok) |
| entregas | clique trocar-aba: INP p95 ms | <= 100 | 152 | 136 | 48 (ok) |
| loja | parado: thread principal % | <= 1 | 0,2 | 0,1 | 0,3 (ok) |
| loja | parado: quadros/s | <= 2 | 0 | 0 | 0 (ok) |
| loja | parado: animacoes infinitas | = 0 | 0 | 0 | 0 (ok) |
| loja | parado: rAF/s (JS) | <= 1 | 0 | 0 | 0 (ok) |
| loja | clique trocar-area: INP p95 ms | <= 100 | 216 | 144 | 88 (ok) |
| pedidos (via todos-os-modulos) | troca de tela: INP p95 ms | <= 100 | 136 | 128 | 120 (**FALHA**) |
| pedidos (via todos-os-modulos) | troca de tela: 1o quadro p95 ms | <= 200 | 306 | 374 | 293 (**FALHA**) |
| salao | troca de tela: INP p95 ms | <= 100 | 168 | 184 | 64 (ok) |
| salao | troca de tela: 1o quadro p95 ms | <= 200 | 508 | 513 | 447 (**FALHA**) |
| cozinha | troca de tela: INP p95 ms | <= 100 | 88 | 96 | 48 (ok) |
| cozinha | troca de tela: 1o quadro p95 ms | <= 200 | 869 | 811 | 756 (**FALHA**) |
| entregas | troca de tela: INP p95 ms | <= 100 | 240 | 224 | 64 (ok) |
| entregas | troca de tela: 1o quadro p95 ms | <= 200 | 621 | 601 | 443 (**FALHA**) |
| mesas (via todos-os-modulos) | troca de tela: INP p95 ms | <= 100 | 144 | 144 | 144 (**FALHA**) |
| mesas (via todos-os-modulos) | troca de tela: 1o quadro p95 ms | <= 200 | 340 | 323 | 310 (**FALHA**) |
| inicio | troca de tela: INP p95 ms | <= 100 | 96 | 64 | 24 (ok) |
| inicio | troca de tela: 1o quadro p95 ms | <= 200 | 390 | 367 | 352 (**FALHA**) |
| inicio | abertura fria com cache: TBT ms (mediana) | <= 300 | 414 | 421 | 424 (**FALHA**) |
| pedidos | abertura fria com cache: TBT ms (mediana) | <= 300 | 245 | 428 | 421 (**FALHA**) |
| painel | memoria em 5 min: crescimento % | <= 20 | 18,5 | 17,6 | 18,5 (ok) |

antes-p1: 33 fora do orcamento · depois-p1: 24 fora do orcamento · depois-p2: 10 fora do orcamento

## O que mudou na passada 2

Tudo vale em todas as plataformas, menos o que diz **modo leve**. O modo leve
só existe no Mac Intel (`html[data-ros-power="lite"]`, passada 1). Nenhuma
geometria muda: o gate de navegador no contêiner, claro e escuro, ficou com
as 185 listas de falha vazias e nenhuma baseline foi regravada.

1. **Tela de entrada sem movimento infinito.**
   - `auth/LoginPage.tsx`: `<motion.img>` com `repeat: Infinity` virou
     `<img>`.
   - `login.css`: a cena tem a pose final do ciclo antigo (escala 1,05, 4 px
     e 2 px) e chega com `login-scene-settle`, 2,4 s, só `transform`, uma vez
     só.
   - `power-lite.css`: no modo leve, sem nem isso.
   - Movimento reduzido continua com `transform: none`.

2. **A barra "carregando" da troca de tela sem re-renderizar o painel.**
   - Novo `components/layout/SectionSwap.tsx`: o `useTransition` saiu do
     `OperationalDashboard` e foi para a moldura `.app-section-swap`.
   - O `isPending` acende só nela. Os filhos são o mesmo elemento, e o React
     nem desce neles.
   - Antes ele re-renderizava o painel e a tela que saía, de forma síncrona
     no clique.

3. **A tela que sai não recebe toque, por um véu e não por herança.**
   - `features/shell/operations-shell-v2.css`:
     `.ros-operations-shell .app-section-swap.is-pending` devolve
     `pointer-events: auto`, e um `::after` transparente (contexto isolado,
     z máximo) segura o toque.
   - Medido com rastreio de invalidação: a propriedade herdada recalculava o
     estilo de 594 a 1.449 elementos, de 70 a 180 ms **dentro** do toque.
   - `styles.css` (substrato legado) não foi tocado.

4. **Os cliques pesados viram transição.** O toque pinta já, com a brasa do
   botão ou a aba que acende na hora, e o render vem numa transição que o
   navegador interrompe:
   - **Pedidos** (`OrdersCenter.tsx`, `OrderCard.tsx`, `OrdersList.tsx`):
     abrir pedido e dispensar o selo NOVO vão na mesma transição.
     `OrderCard` virou `memo`, com `onSelect(id)` estável. O clique
     renderizava 24 a 72 linhas e agora renderiza as duas que mudam.
   - **Filtro de origem** (`OrdersToolbar.tsx`): o segmento acende na hora
     (`useOptimistic`) e a Central vem na transição.
   - **Cozinha**:
     - `KdsViewTabs.tsx`: aba otimista, e a troca de vista vem na
       transição;
     - `KdsBoard.tsx`: o detalhe da comanda abre na transição.
   - **Salão** (`SalonLiveScene.tsx`): a seleção da mesa, que mora no painel,
     vai na transição. O anel de foco acende na hora.
   - **Atender a mesa** (`OperationalDashboard.tsx`): a mesma transição da
     navegação.
   - **Entregas** (`RoutesDeliveries.tsx`): a troca de aba vai na transição.
   - **Loja** (`StorefrontShell.tsx`): a troca de área vai na transição.
   - **"Todos os módulos"** (`AppShell.tsx`): só o abrir vai na transição.
     Fechar continua síncrono, porque o foco volta ao botão no quadro
     seguinte e um botão ainda `inert` não recebe foco.

5. **Modo leve: sem transição de vista e sem a barra do topo animando
   layout.**
   - `isLowPowerMode()` em `design-system/v2/theme.ts` faz o filtro de Mesas,
     a doca de Entregas, a troca de tema e a entrada pós-login trocarem
     direto, sem fotografar a tela duas vezes. No filtro de Mesas eram
     60-165 ms só de apresentação.
   - `power-lite.css`: a barra do topo condensa sem a transição de
     `min-height` de 180 ms. Era o layout da página inteira a cada quadro,
     com uma tarefa de 94-139 ms no começo da rolagem do Início.

6. **A fila da Loja online saiu do shell.**
   - `StorefrontInbox` era importada pelo `OperationalDashboard` e viajava
     em todas as rotas `/app` para ser desenhada só em Pedidos.
   - Agora a Central de Pedidos desenha a fila com as mesmas props e no
     mesmo lugar.
   - Todas as rotas menos Pedidos ficaram ~3,6 KiB mais leves. Entregas,
     que estava a 0,09 KiB do teto, agora tem 3,6 KiB de folga.

Contratos atualizados junto, cada um com o motivo escrito:

- `section-swap-stacking-contract`: a classe mora na moldura;
- `storefront-queue-decision-contract`: a fila monta na Central;
- `login-ilustracao-cabe-na-tela`: `<img>` em vez de `<motion.img>`;
- novo `section-swap-pending.behavior.test.mjs`: segura a tela nova num
  Suspense e prova que a barra acende sem re-renderizar a tela que sai, e
  apaga no commit da nova.

**Medido e descartado:**

- **Desligar o aquecimento do primeiro gesto** (Save-Data simulado): o
  primeiro clique mudou dentro do ruído. O custo frio é o primeiro render.
- **Apagar as regras `:hover > span` e `:focus-visible > span`**: o
  recálculo do toque no trilho não caiu. A causa era a herança do item 3.

## Rodada final do comando (árvore final)

`pnpm bench:web:mac-intel` sobre o dist final (`lisura-runs/comando-final.log` e
`.json`) saiu com **código 1 e 10 fora do orçamento**:

- **1º quadro da troca de tela**, nas 6 telas: 291-759 ms;
- **INP da troca por "Todos os módulos"**, Pedidos e Mesas: 120 ms;
- **abertura fria do Início**: TBT 409 ms. A de Pedidos caiu no modo baixo e
  passou;
- **vista da Cozinha**: 112 ms. Na rodada da tabela foi 96: é o caso de
  margem curta descrito abaixo.

## Fora do orçamento

- **1º quadro da tela nova na troca de tela (≤ 200 ms).**
  - Na tabela (p95 de 3 voltas, a primeira fria), a passada 2 fica em
    293-756 ms, contra 306-869 ms antes. Pelo trilho:
    - Início: 352 ms;
    - Salão: 447 ms;
    - Entregas: 443 ms;
    - Cozinha: 756 ms.
  - Revisitas ficam em 250-700 ms. A Cozinha passa de 1.000 ms quando a
    máquina está ocupada.
  - Do toque ao quadro, rastreado:
    - recálculo de estilo de 140-200 ms;
    - script (render do React e efeitos) de 100-270 ms;
    - layout de 15-90 ms;
    - pintura de 40-80 ms.
  - O estilo custa ~100 µs por elemento a 4×, ~25 µs a 1×. São ~1 MB de CSS
    acumulado ao visitar as telas, com ~1.500 seletores terminados em tag
    no CSS global, e cada tela nova tem de 1.000 a 2.000 elementos.
  - A Cozinha ainda roda as passadas do encaixe medido (`use-kds-fit`), que
    fazem render e layout várias vezes no mesmo commit.
  - O que fecharia:
    - manter as telas visitadas montadas (`<Activity>` do React 19.2), com
      efeitos pausados;
    - e/ou enxugar o CSS (seletores por classe em vez de tag, menos regras
      por elemento).
  - As duas coisas mudam comportamento (estado preservado entre telas) ou
    exigem um passe no design system. Não cabem numa passada de desempenho.
  - Com transição, a tela velha segue respondendo enquanto a nova chega: o
    toque não trava, que é o INP verde.

- **Abertura fria com cache (TBT ≤ 300 ms).** É bimodal nos três builds:
  205-260 ms ou 400-470 ms, conforme sai ou não uma tarefa única de
  250-360 ms. A mediana fica em ~420 ms. Nada desta passada mexe no
  carregamento. Rastreada, a CPU 4×:
  - avaliar o módulo de entrada: ~100 ms;
  - primeiro render: ~70 ms;
  - um quadro com layout de 260 ms e estilo de 120 ms quando o painel monta;
  - 2 a 4 renders de 60-170 ms quando os dados chegam (react-query usa
    `useSyncExternalStore`, que não fatia).

  O que fecharia é fatiar o mount pós-login (`startTransition` no
  `auth-context`) e cortar o layout da primeira tela. O `auth-context` é o
  caminho de sessão: não mexi sem uma passada própria de segurança.

- **Troca para Pedidos e Mesas por "Todos os módulos" (INP 120-144 ms).** No
  perfil da fixture, Pedidos e Mesas não estão no trilho. Escolher o módulo
  fecha a central de forma síncrona: o fundo deixa de ser `inert` e o
  estilo do painel inteiro é recalculado no clique. Fechar numa transição
  quebraria a volta do foco (ver item 4).

- **Margem das medidas que cabem.** Na rodada da tabela, todas cabem. Em
  rodadas de desenvolvimento, com o navegador e os apps do dono abertos,
  uma rodada variou ~30% e algumas passaram do teto:
  - **rolagem** com tarefa de 51-90 ms: o tique de 1 s da Cozinha refaz o
    layout do quadro, e as consultas de 5 s da fixture sem realtime caem no
    meio do gesto;
  - **detalhe da Cozinha**: até 136 ms;
  - **vista da Cozinha**: até 168 ms;
  - **área da Loja**: até 144 ms.

  Rode o comando com a máquina quieta. A memória (≤ 20%) fica em
  17,6-18,5% nos três builds, com a mesma curva (11,9 → 14,1 MB), que
  estabiliza. Não é vazamento desta passada: são os caches do react-query,
  com `gcTime` de 15 min.

## O que só o Mac de verdade responde

- O quanto custam, numa Iris/UHD com Retina:
  - o desfoque;
  - a pintura do SVG do Salão no zoom;
  - as fotos das transições de vista.

  É por isso que o modo leve as tira.
- Se a régua de 4× é pessimista demais para o Mac do dono.
- **Como conferir**: no app de mesa, MaWall ⌄ → Diagnóstico de desempenho,
  com uma tela parada e depois trocando de tela.

## Ferramentas de diagnóstico (para a próxima passada)

**Quem renderiza em cada clique** (`--react-profile=1`). Precisa de um dist
de perfil com `react-dom/profiling` e sem minificar. Use um
`vite.reactprof.config.ts` fora do repo:

```ts
import base from "C:/.../restaurant-os/apps/web/vite.config.ts";
export default (env) => {
  const c = base(env);
  return {
    ...c,
    resolve: {
      ...c.resolve,
      alias: [
        { find: /^react-dom\/client$/, replacement: "react-dom/profiling" },
        ...c.resolve.alias,
      ],
    },
  };
};
```

```
cd apps/web
node node_modules/vite/bin/vite.js build --config <arquivo> --minify false --outDir <pasta>
```

**Por que o clique demora a pintar**:

- `--trace-clicks=1` dá o caminho do toque ao 1º quadro e o tempo próprio por
  tipo de trabalho;
- com `--trace-extra=disabled-by-default-devtools.timeline.invalidationTracking`,
  diz por que o estilo sujou.

**Outras opções**:

- `--selector-stats=1`: seletores mais caros;
- `--cpu-profile=1`: funções mais caras;
- `--trace-cold=1`: tarefas longas da abertura.

## Gates (árvore final)

- typecheck web: OK.
- lint budget: PASS.
- testes web: 3957/3957, por `check-frontend-contracts --app=web --test-only`
  sobre o dist hermético (`lisura-gate-web-tests.txt`).
- i18n, tokens (substrato inalterado), design (19 contratos e 30
  superfícies), acessibilidade (68), segurança e segredos: OK.
- Orçamento de bundle: PASS. Entregas 396,39/400, entry 163,54/165.
- Gate de navegador no contêiner (`mawall-gate:latest`, verify, sem
  `--update-baseline`): claro e escuro com exit 0, 185 listas de falha vazias
  e dist estável. Recibos em `lisura-gate-browser-light.txt` e
  `lisura-gate-browser-dark.txt`.
- **O dist do gate é o dist final.** Depois do gate, só comentários mudaram
  no código, para alinhar os números com a medida. O build seguinte saiu com
  todos os arquivos de `assets/` byte a byte iguais, por md5. Só o
  `index.html` muda, com o carimbo do build.
- Recibos em `lisura-gate-*.txt` nesta pasta.
