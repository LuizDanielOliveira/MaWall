# Entregas V3 — desempenho: referência e método

Roteiro: seção 19 de [`roteiro-v3.md`](roteiro-v3.md). Medido, melhorou e
aprovado são três respostas diferentes; este arquivo só registra o que rodou,
com SHA, e o que ficou bloqueado.

## Referência de partida (incremento 1)

Base: `main` em `93616ec`. A árvore de `apps/web` e de `apps/menu` é idêntica à
de `93831da`, o SHA do roteiro: o único merge entre os dois só mexeu na API
(varreduras de progresso) e em documentos.

### Pesos de build (medidos em 27/09/2026 neste ambiente)

| Superfície | Medida | Limite do gate | Folga |
| --- | --- | --- | --- |
| Rota `/app/delivery` (central) | 399,25 KiB, 113 respostas | 400,00 KiB | **0,75 KiB** |
| JS de entrada do painel | 162,19 KiB | 165,00 KiB | 2,81 KiB |
| CSS global do painel | 64,11 KiB | 70,00 KiB | 5,89 KiB |
| Portal do entregador, JS (`courier-*.js`) | 75,64 kB (25,00 kB gzip) | — (o portal não pesa no checkout: `performance-budget.test.mjs`) | — |
| Portal do entregador, CSS (`courier-*.css`) | 47,35 kB (9,68 kB gzip) | — | — |

Fontes: saída de `check:web:bundle-budget` dentro de
`pnpm gate:local -- --required` no `0ce2530` (mesma árvore web) e
`pnpm --filter @restaurant-os/menu build` no `93616ec`.

**A folga da central é de 0,75 KiB.** Toda mudança de UI da V3 na rota de
entregas precisa sair de onde entrou: mover para um chunk sob demanda o que
não é da primeira pintura, ou remover código morto. O orçamento de 400 KiB
**não** será aumentado.

### Referência visual

- **Central:** 21 capturas do build de produção em
  `docs/reviews/entregas-v2-2026-09-26/evidencias/`, feitas no `93831da` com
  a mesma árvore web desta base. Cobrem Saídas claro e escuro, Na rua,
  inspetor, Recolher (sucesso, pendente e erro), planejador, Sinapse, modo
  leve, mapa indisponível e recuperado, 1366, 820, zoom de 200%, celular 390,
  histórico, equipe e fila vazia no escuro. O índice está no mesmo diretório.
  Elas são a referência "antes" da central para a V3.
- **Portal:** 18 capturas novas em
  [`evidencias/portal-antes/`](evidencias/portal-antes/indice.md), geradas por
  `scripts/capture-courier-portal.mjs`:
  - estados: em rota, na porta, código com cartão, retorno, sem corrida, link
    vencido, servidor fora (503) e conexão caída depois do envio;
  - claro e escuro a 390×844, e em 360×800 para em rota e código (a dobra do
    V3-UX01).

  Achados visíveis nas capturas "antes":
  - Em 360×800, com o código exigido, o campo do código e a ação principal
    ficam abaixo da primeira dobra (V3-UX01).
  - Depois de uma conexão que caiu, o portal diz "Não foi registrado. Confira
    a internet e toque de novo." sem saber se o servidor gravou (V3-CMD01).
    Além disso, a página rola até o cartão e o aviso fica fora da tela.

## Método das medições (seção 19.1)

- **Central:** `scripts/bench-delivery-dock.mjs` e
  `scripts/bench-delivery-scenarios.mjs`. Usam build de produção, preview
  comprimido, Chromium 141 headless, instantâneo sintético de
  `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente fixa), perfis
  vazio, 10/3, 60/15, 250/60 e 1.000/200, cinco ou mais rodadas por célula com
  aquecimento, e p50/p95 com dispersão (`scripts/lib/bench-report.mjs`).
- **Antes × depois:** o "antes" roda num worktree limpo do `93616ec`, com a
  mesma máquina, perfis, viewport, DPR e modo visual do "depois". Nunca
  compare a mediana anterior com o p95 posterior.
- **Máquina ociosa:** a medição principal só roda com a máquina sem outras
  suítes em paralelo, porque este ambiente tem 4 vCPUs compartilhadas. Perfil
  e vídeo rodam separados da medição principal.

### O que ainda não rodou

- **Bench "antes" da V3:** não rodou neste incremento. A máquina estava
  ocupada por duas suítes de teste em paralelo, e medir assim enviesaria a
  referência. Fica para o incremento 7, antes das otimizações, no worktree do
  `93616ec`.
- **Bloqueado neste ambiente:**
  - Mapbox real com GPU representativa: sem credencial de mapa e sem GPU.
    Aqui o Chromium roda com `--disable-gpu` e tiles indisponíveis, então a
    fluidez cartográfica não é provada.
  - Aparelho físico do entregador.
  - INP de campo: não há amostra de usuários.

  Os resultados de laboratório não substituem nenhum desses.
- **Resultados da V2:** os relatórios em
  `docs/reviews/entregas-v2-2026-09-26/bench/` foram produzidos pela execução
  anterior. Servem para localizar causas e não são medidas desta V3.

## Incremento 5, subpassos 5.0 e 5.1 — peso da central

`node scripts/check-web-bundle-budget.mjs` depois de `pnpm --filter web build`,
no worktree do agente (base `cc9d1b1`, a mesma árvore medida antes e depois).
A única mudança da web são duas frases de erro do despacho em
`operatorErrors.codes`, na parte `delivery` do catálogo (só a rota de
entregas a carrega).

| Superfície | Antes | Depois | Limite |
| --- | --- | --- | --- |
| Rota `/app/delivery` | 399,17 KiB, 113 respostas | 399,25 KiB, 113 respostas | 400,00 KiB (alvo do inc. 5: 399,25) |
| JS de entrada | 162,15 KiB | 162,15 KiB | 165,00 KiB (alvo do inc. 5: 162,24) |
| Rota de configurações | 389,95 KiB | 389,92 KiB | 400,00 KiB |

A primeira versão das frases deu 399,28 KiB; encurtadas (as mesmas no
servidor), 399,25. As variações de centésimos em outras rotas vêm do hash dos
chunks, não de código.

## Incremento 5, subpasso 5.6 (parte adiantada) — confirmação de presença

`node scripts/check-web-bundle-budget.mjs` depois de `pnpm --filter web build`,
no worktree do agente. "Antes" é a base `ff35f43` construída no mesmo
worktree (os três arquivos alterados voltaram à base, o resto sem
referência). Bytes exatos pela mesma conta do gate (brotli q9 + 300 B por
resposta).

| Superfície | Antes | Depois | Limite |
| --- | --- | --- | --- |
| Rota `/app/delivery` | 399,25 KiB (408.836 B), 113 respostas | 399,11 KiB (408.688 B), 113 respostas | 400,00 KiB (alvo do inc. 5: 399,25) |
| JS de entrada (gzip) | 162,15 KiB | 162,22 KiB | 165,00 KiB (alvo do inc. 5: 162,24) |
| Rota de configurações | 389,92 KiB | 390,08 KiB | 400,00 KiB |
| Fora do fecho de `delivery` | — | `DispatchPresenceConfirm-*`, `RouteSimulationPanel-*` e `pt-BR.deliveryOnDemand-*`: PASS | guarda nova |

Onde os bytes foram, no fecho de `delivery`:

| Chunk | Variação |
| --- | --- |
| `RoutesDeliveries` | −74 B |
| `pt-BR.delivery` | −240 B |
| `i18n` (carregador da parte nova) | +49 B |
| `api` (opção do despacho) | +14 B |
| Hash dos chunks (`web`, `OperationalDashboard`, `section-access`) | +108 B |

A variação de `RoutesDeliveries` é a soma de duas coisas. A recusa custa
~+0,28 KiB de ligação estática; o painel do ensaio fora do fecho devolve
~−0,35 KiB, porque a linha do repasse ficou na rota.

A variante com o painel inteiro no chunk dele deu 399,58 KiB. Nela, o
`courier-pay-view` foi partido do `courier-link`: +1 resposta, +0,40 KiB.

Com duas partes (uma por painel), a entrada foi a 162,27 KiB. Com uma parte
só, ficou em 162,22 KiB.

O navegador (`check-web-browser-quality.mjs --route=/app/delivery`) mediu
362.565 B de script na abertura. O gate passou nos dois temas.

## Incremento 5, subpasso 5.4 — peso da central

`node scripts/check-web-bundle-budget.mjs` depois de `pnpm --filter web build`,
neste ambiente, sobre o 5.3 (`08cf7bab`, a mesma árvore web do 5.1). Duas
medidas: primeiro só as compensações (o que sai da primeira pintura), depois o
subpasso inteiro.

| Superfície | Antes (5.3) | Só as compensações | 5.4 inteiro | Limite |
| --- | --- | --- | --- | --- |
| Rota `/app/delivery` | 399,25 KiB, 113 respostas | 397,09 KiB, 112 respostas | **398,12 KiB, 112 respostas** | 400,00 KiB |
| JS de entrada | 162,15 KiB | 162,16 KiB | 162,16 KiB | 165,00 KiB |
| Rota de configurações | 389,92 KiB | 390,00 KiB | 390,87 KiB | 400,00 KiB |

- **Compensações (−2,16 KiB na central):** o modal de acerto
  (`DeliverySettlementModal.tsx`) e o painel da simulação
  (`RouteSimulationPanel.tsx`) saíram de `RoutesDeliveries` para chunks sob
  demanda (`retryableLazyComponent` no clique, dentro de `Suspense`). O
  fallback do acerto é o diálogo de carregamento de sempre; o da simulação,
  nada.
- **O que entrou (+1,03 KiB):** os motores recebem `runs[]`, a corrida do
  geo-sim passou a ser montada da referência do servidor (perna ativa, trecho
  sem rua pontilhado, assinaturas separadas, veículo por corrida), o merge
  simétrico e o contador `uncoveredStops`. Saíram `runKeyOf`, `groupRuns`,
  `compareRunStops`, `leadIndexOf`, o `planRuns` antigo e o agrupamento de
  reserva da doca (C1–C3).
- **Saldo na central: −1,13 KiB** (folga de 0,75 → 1,88 KiB).
- **Configurações +0,95 KiB:** `AddressMiniMap` (usado pelo seletor de
  endereço da filial) importa só `deliveryPalette` do `geo-sim`, e com isso a
  rota de configurações carrega o chunk `geo-sim` inteiro, que cresceu. Continua
  abaixo do teto. Separar a paleta num módulo próprio tiraria o `geo-sim`
  dessa rota; fica anotado para o 5.8 (mexe nos stubs de
  `address-precision.behavior.test.mjs`).
- A variação de 0,08 KiB em configurações entre "antes" e "só as
  compensações" é do hash dos chunks: `OperationalDashboard` tem o mesmo
  tamanho bruto (112.413 B) nos dois builds, e só o nome de um chunk muda.

### Depois da junção com a base (`8a56fbab`)

A base chegou a 399,11 KiB na central (confirmação de presença e o painel da
simulação já sob demanda, recibo 6.3/6.4 "sem crescer a rota"). Com o 5.4 por
cima, medido pelo `check:web:bundle-budget` do gate:

| Superfície | Base (`9d9a9a9e`) | Base + 5.4 | Limite |
| --- | --- | --- | --- |
| Rota `/app/delivery` | 399,11 KiB, 113 respostas | **397,94 KiB, 111 respostas** | 400,00 KiB |
| JS de entrada | 162,22 KiB | 162,27 KiB | 165,00 KiB |
| Rota de configurações | 390,08 KiB | 391,04 KiB | 400,00 KiB |

Saldo do 5.4 sobre a base: **−1,17 KiB** na central (o modal de acerto sob
demanda paga o mapa por corrida). Configurações +0,96 KiB pelo mesmo motivo
anotado acima (`AddressMiniMap` → `geo-sim`).

## 5.6 — A UI do replanejamento na central

Medido por `pnpm --filter web build && node scripts/check-web-bundle-budget.mjs`
(brotli q9 + 300 B por resposta), antes (`55318af5`, o 5.5) e depois:

| Superfície | Antes (`55318af5`) | Depois (5.6) | Limite |
| --- | --- | --- | --- |
| Rota `/app/delivery` | 397,91 KiB, 111 respostas | **398,45 KiB, 111 respostas** | 400,00 KiB (meta do 5.x: ≤ 399,25) |
| JS de entrada | 162,30 KiB | 162,32 KiB | 165,00 KiB |
| Rota de configurações | 391,01 KiB | 391,02 KiB | 400,00 KiB |

- **O que entrou na rota (+0,54 KiB):** a lista "Sai nesta corrida / Ficam
  na bancada" do planejador e a recusa da composição dentro dele (V2-U05),
  seis chaves novas na parte `delivery` (a lista é estática, o planejador
  também), o `plan`/`progress` na corrida da doca e o `onReplan` até o
  cartão.
- **O que ficou fora (sob demanda, brotli q9):** o painel da prévia
  (`RunReplanPanel`, 2,28 KiB), a linha do plano (`RunPlanLine`, 0,75 KiB),
  o modelo e o cliente do replanejamento (`run-replan`, 0,80 KiB) e o texto
  (`pt-BR.deliveryRun`, 1,40 KiB). O painel chega pelo inspetor; o texto,
  com o cartão de corrida e com o inspetor. O gate reprova se o fecho
  estático da rota alcançar `RunReplanPanel-`, `RunCard-` ou
  `pt-BR.deliveryRun-` (`LAZY_ONLY_BY_SECTION`).
- **Entrada +0,02 KiB:** o carregador da parte nova nos dois idiomas e o
  `expectedStopIds` no `deliveryDispatch` de `lib/api.ts`.
- Configurações +0,01 KiB: é a entrada (acima); nenhum módulo da rota mudou.

## 5.7 — A rota atualizada no portal

Medido como o gate mede: build do menu com o ambiente hermético
(`createHermeticViteBuildEnvironment`, SHA do candidato) e brotli q11 de todo
`.js` do `dist` (`performance-budget.test.mjs`). "Antes" é o 5.6
(`0a9ce21b`) e "depois", a árvore do 5.7, os dois com o mesmo SHA:

| Peça | Antes (`0a9ce21b`) | Depois (5.7) | Limite |
| --- | --- | --- | --- |
| Portal (`courier-*.js`) | 28.524 B | **28.576 B** | — |
| Loja, entrada (`index-*.js`) | 82.373 B | 82.373 B | 114.688 B |
| JS total do menu | 155.531 B | **155.583 B** | 155.648 B |

- **O que o 5.7 pôs no portal:** parse de `planUpdate` e `removedStops`, o
  carimbo (`stampPlan`), o banner, as linhas das paradas tiradas, o
  "Entendi", o recebido automático e a frase do anunciador.
- **O que saiu para caber (sem subir o teto):**
  - polyfill de `modulepreload` no build do portal (código morto ali: um
    chunk, sem `import()`, sem pré-carga no `courier.html`): ~240 B;
  - validadores primitivos repetidos em `journey-types.ts` e escape de HTML
    repetido em `journey-view.ts`: ~50 B;
  - a linha "Próxima: …" do banner, que repetia o cartão ativo logo abaixo.
- **O SHA mexe no total.** A telemetria de erro da loja embute o SHA do
  commit no chunk de entrada, e só essa string muda o brotli dele: em 200
  SHAs aleatórios, 82.304 B (p10), 82.378 B (p50), 82.464 B (p90). Com o
  5.7, o total passa em ~81% dos SHAs (a base sem ele, ~94%). A medida que
  vale é a do gate, no SHA do commit; os números acima são os do SHA do
  5.6.
- O CSS do portal ganhou quatro regras curtas (`.crun-plan`); o CSS do
  menu segue abaixo do teto de 72 KiB.

## 5.8 — Legado, regressão e capturas

O 5.8 não muda código de tela. Web e portal só ganharam testes, harness e
scripts de captura, e os fechos estáticos são os do 5.7.

### O orçamento do JS do menu reprovou por causa do SHA

O gate sobre `89f409f2` (a correção de escopo do 5.8) reprovou na etapa
"contratos da vitrine pública": `JS TOTAL Brotli 155678 > 155648`, 30 B
acima do teto. O código do menu é o mesmo do 5.7, que passou com outros
SHAs:

| SHA do build hermético | Entrada da loja (`index-*.js`) | Portal | JS total | Teto |
| --- | --- | --- | --- | --- |
| `0a9ce21b` (5.6, sem o 5.7) | 82.373 B | 28.524 B | 155.531 B | 155.648 B |
| `cf48a78c` (5.7) | 82.352 B | 28.576 B | 155.582 B | 155.648 B |
| `696d5487` (5.7, matriz) | 82.367 B | 28.576 B | 155.574 B | 155.648 B |
| `89f409f2` (5.8) | 82.468 B (calculado) | 28.576 B | **155.678 B** | 155.648 B |

A causa é a telemetria de erro da loja (`client-error-telemetry.ts`,
`compiledReleaseSha`), que compila os 40 caracteres do SHA no chunk de
entrada. O brotli q11 desse chunk varia só com essa string: com o build do
5.7 e 200 SHAs aleatórios no lugar do real, a entrada da loja vai de
82.304 B (p10) a 82.378 B (p50) e 82.464 B (p90). O JS total **passa em
~81% dos SHAs** com o 5.7; a base sem o 5.7 passava em ~94%. A margem na
mediana é de ~70 B.

O que foi tentado sem subir o teto e sem trocar de SHA:
- as declarações de campo redundantes das classes de erro (`declare`),
  no portal e no contrato HTTP compartilhado: −13 B no portal sozinho, e
  com as duas a mediana da loja não muda (82.378 B) e a taxa vai a ~84%;
  desfeito, porque o ganho está dentro do ruído;
- nenhum código morto sobrou no portal (a cobertura dos testes do portal
  é de 98% das linhas, e o que falta é produto: copiar endereço, avisos de
  localização).

A correção de raiz não é deste subpasso: tirar o SHA do JS da loja (a meta
`app-commit` do `index.html` já o tem) ou medir o orçamento de um jeito que
não dependa dele é decisão da loja e da coordenação. Enquanto isso, qualquer
tela nova no portal reprova na maioria dos SHAs.

### Benchmark pontual da doca (P02; roteiro do 5.8)

`node scripts/bench-delivery-dock.mjs --profiles=operacao,pico --runs=3
--warmup=1` sobre `89f409f2` com a máquina ociosa depois do gate. Relatório
em [`bench-5.8/dock.md`](bench-5.8/dock.md). A referência é a da V2
(`entregas-v2-2026-09-26/bench/dock.md`, 26/09), no mesmo script e na mesma
máquina de nuvem, mas em outro momento:

| Medida (mediana) | V2 operação | 5.8 operação | V2 pico | 5.8 pico |
| --- | --- | --- | --- | --- |
| Doca com cartões | 626 ms | 825 ms | 736 ms | 976 ms |
| Aba Na rua → 1º cartão de corrida | 325 ms | 348 ms | 345 ms | 390 ms |
| Gestos: long tasks (n / total) | 13 / 863 ms | **0 / 0 ms** | 27 / 2.836 ms | **10 / 812 ms** |
| Gestos: rAF p95 | 33,3 ms | 33,4 ms | 83,4 ms | **50,1 ms** |
| Parado: rAF p95 | 16,8 ms | 16,8 ms | 16,8 ms | **33,26 ms** |

- **Melhorou:** o roteiro de gestos (rolar, selecionar, digitar, pan e
  zoom). No pico, o total de long tasks caiu de 2,8 s para 0,8 s; é o mapa
  por corrida do 5.4 com as assinaturas de caminho e movimento.
- **Piorou, e fica anotado:**
  - a prontidão da doca ficou ~200 ms mais lenta nos dois perfis;
  - parado, no pico, o rAF p95 dobrou (16,8 → 33,3 ms): há trabalho de
    quadro sem interação com 83 corridas.

  Duas rodadas em momentos diferentes de uma CPU compartilhada não bastam
  para atribuir causa.
- **Não é aprovação de P02 nem de P04.** Chromium com `--disable-gpu`,
  Leaflet sem tiles (sem Mapbox), CPU de nuvem compartilhada (P37). O P04
  (despachar e recolher com o mapa ocupado) não está neste roteiro.
