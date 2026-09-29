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

## Loja e portal: folga do JS total

`apps/menu/performance-budget.test.mjs` soma o brotli q11 de todo `.js` do
`dist` (loja e portal no mesmo artefato) em `totalJs`, com teto de 155.648 B.
Na base `0db8f457` (portal até o 4.3) o total era 155.468 B: sobravam 180 B
para o resto da V3 no portal. Nenhum teto, arquivo medido ou teste mudou; a
folga veio de código e de configuração de build.

**Resultado: 2.959 B liberados, folga de 3.139 B.** O objetivo era 6.144 B e
**não foi atingido**. O motivo e o que falta estão no fim desta seção.

### Bytes por arquivo (brotli q11, a conta exata do teste)

"Antes" é o build da base `0db8f457`. "Depois" é o build de `421bb976`, no
mesmo worktree e com o mesmo Node 22.23.2.

| Arquivo | Antes | Depois | Diferença |
| --- | ---: | ---: | ---: |
| `3ds.js` (página do desafio do cartão) | 2.920 | 520 | −2.400 |
| `courier-*.js` (portal) | 28.485 | 28.188 | −297 |
| `index-*.js` (entrada da loja; teto 114.688) | 82.350 | 82.297 | −53 |
| `schedule-*.js` (pré-carregado pela loja) | 15.332 | 15.125 | −207 |
| `jsx-runtime-*.js` (pré-carregado pela loja) | 4.691 | 4.691 | 0 |
| `CheckoutScreen-*.js` | 6.636 | 6.632 | −4 |
| `DoneScreen-*.js` | 5.633 | 5.630 | −3 |
| `AddressStep-*.js` | 4.673 | 4.674 | +1 |
| `CardPaymentForm-*.js` | 4.748 | 4.752 | +4 |
| **Total (`totalJs`)** | **155.468** | **152.509** | **−2.959** |
| Folga até 155.648 | 180 | 3.139 | |

Uma parte das variações de poucos bytes nos chunks sob demanda e na entrada
é ruído do brotli: quando um chunk muda, muda o hash no nome dele, e esse
nome aparece nos `import` e no `__vite__mapDeps` dos outros. A entrada, por
exemplo, variou 58 B entre dois builds em que o código dela não mudou. Ela
terminou 53 B abaixo da base.

Total depois de cada commit: `f45b8c77` 153.068, `2caabd13` 152.852,
`2529403a` 152.706 e `421bb976` 152.509.

### O que foi feito, e por que não muda comportamento

1. **`3ds.js` minificado no build (−2.400 B), `f45b8c77`.** O Vite copia
   `public/` byte a byte. O `3ds.js` publicado era o fonte inteiro, com o
   comentário que explica a defesa contra a moldura de phishing: 7.515 B
   crus. O plugin `publicScriptsPlugin` (`vite.config.ts`) emite cada
   `public/*.js` pela `minifyPublicScript` (`public-scripts.mjs`). Ela usa o
   mesmo Oxc do bundle, como script clássico e com alvo `es2022`. O fonte em
   `public/` não muda.
   - Prova: `3ds-challenge-origin.test.mjs` ganhou um caso diferencial. Ele
     roda 21 cenários no fonte e no minificado e exige o mesmo resultado em
     tudo que a página deixa observável: formulário enviado, aviso, alvo,
     armazenamento, elementos criados e `replaceState`.
   - Os cenários são os do arquivo mais bordas: sem `creq`, `exp` inválido,
     JSON quebrado e URL inválida.
   - Outro caso confere que `dist/3ds.js` é exatamente essa saída.
   - Uma mutação proposital no minificado (`POST` → `GET`) derruba os dois
     casos.
2. **Portal sem o polyfill de `modulepreload` (−216 B), `2caabd13`.** O
   polyfill só age sobre `<link rel="modulepreload">` do documento e sobre os
   que o `__vitePreload` insere antes de um `import()`. O portal não tem
   nenhum dos dois: é um chunk só e não tem `import()`. A loja mantém o
   polyfill, porque Firefox 104–114 e Safari 16.4–16.x estão na política e
   lá ele ainda age.
3. **`inlineConst: { mode: 'all' }` no Rolldown (−146 B), `2529403a`.** Toda
   `export const X = <literal>` importada vira o literal onde é usada. Só
   entram literais primitivos, e `const` não troca de valor. A entrada desceu
   111 B nesse passo.
4. **Texto e desenho sem leitor (−197 B), `421bb976`.** As chaves foram
   achadas com o `findReferences` do TypeScript em cada propriedade dos
   dicionários e conferidas por grep, inclusive aliases e acesso dinâmico.
   Nenhuma chegava à tela, e nenhum teste mudou.
   - 13 chaves de `strings.ts`.
   - `tc.title` e `ct.title`.
   - Os desenhos `ticket`, `user` e `lock` de `Icon.tsx`.

### Validação

Rodado a partir de `restaurant-os/`:

- `pnpm --filter @restaurant-os/menu test`: 938 testes, 938 passam. Eram 936
  na base; os 2 novos são os de `3ds.js`.
- `pnpm --filter @restaurant-os/menu typecheck`: passa.
- `pnpm --filter @restaurant-os/menu build` e depois
  `node --test apps/menu/performance-budget.test.mjs`: 3 de 3 passam.
- `CHROME_BIN=/opt/pw-browsers/chromium-1194/chrome-linux/chrome pnpm check:menu:browser`:
  `"status": "passed"`, com baseline e catraca de desempenho comparadas e sem
  falha.
- `node scripts/capture-courier-portal.mjs --out=<scratch>`: as 18 capturas
  foram geradas com o `dist` da base e com o `dist` final.
  - Os 18 JPEG são idênticos byte a byte (mesmo sha256).
  - O registro de estado de cada captura também é idêntico: paradas, ações,
    aviso, altura do documento e erros.
- O artefato de CSS e as fontes não mudaram: os arquivos têm os mesmos
  hashes.
- `node scripts/check-frontend-contracts.mjs --app=menu --build-only` e
  depois `--test-only`: é a etapa do portão, com o build hermético do
  candidato e `MENU_ARTIFACT_REQUIRED=1`. As duas passam, com 938 testes e
  nenhum pulado.
  - O perfil hermético muda as variáveis públicas e o carimbo, então os
    bytes diferem um pouco do build local.
  - Medido nele, com a base também construída assim: total 155.571 →
    152.583 B (−2.988), folga 77 → 3.065 B, entrada 82.406 → 82.346 B.

### O que foi medido e descartado

| Ideia | Efeito medido no total | Por que ficou fora |
| --- | ---: | --- |
| Dedupe de `http-contract.ts` entre loja e portal | até −707 (custo marginal no portal) | Os builds são separados de propósito. Compartilhar o arquivo põe mais um JS no caminho crítico da loja, que é o que `vite.config.ts` recusa. |
| Juntar `jsx-runtime` e `schedule` num chunk (`codeSplitting.groups`) | −354 | A entrada sobe 19 B e aparece um chunk `rolldown-runtime` pré-carregado. |
| `@restaurant-os/money-core` como ESM na loja (alias para `src/`) | −384 | A entrada sobe 121 B. Também contradiz o contrato do dist CommonJS (`money-core-build-contract.test.mjs`). |
| Terser em vez de Oxc | −186 | O app não declara `terser`, e declarar muda o lockfile. |
| Alvo `esnext` | −75 | Reduz o suporte declarado. Com `es2022` não há transformação de sintaxe nem helper de *lowering* no bundle. |
| `react-dom` direto no build de produção (sem `checkDCE`) | −43 | Ganho pequeno demais para um alias dentro do React. |
| React e `jsx-runtime` por *shim* ESM (sem `(0,m.jsx)`) | −258 (−23 só com JSX) | A lista de exports do chunk compartilhado come quase todo o ganho. |
| Polyfill de `modulepreload` fora também da loja | ~−150 | Muda o carregamento em Firefox 104–114 e Safari 16.4–16.x, que estão na política. |
| Helpers repetidos (`shortAddress`/`shortPickupAddress`, ouvinte `online`) | dezenas de bytes | Para existir uma vez, o helper iria para um chunk pré-carregado. Isso poria bytes no caminho crítico para tirar de telas sob demanda. |

Os módulos da loja e do portal não se duplicam entre chunks. A análise por
sourcemap, com custo marginal de cada módulo, e a comparação de funções entre
arquivos só acharam três duplicatas de mais de algumas dezenas de bytes (as
menores são os helpers da última linha da tabela):

- `http-contract` entre loja e portal;
- o polyfill, que já saiu do portal;
- trechos internos do próprio React.

Os testes do portal cobrem 98% das linhas dele (7.849 de 8.006, pela
cobertura do `node --test` na base). As funções não cobertas são alcançáveis,
então não há código morto de tamanho relevante ali.

### Por que 6 KiB não saíram, e o que resta

O que sobra no total é quase todo conteúdo único e vivo:

- o React DOM, 46,1 kB de custo marginal na entrada;
- os dicionários de texto, 8,2 kB na loja e 2,9 kB no portal;
- o código das telas.

O brotli já comprime quase de graça a repetição dentro de um arquivo. Por
isso refatorar para "não se repetir" rende poucos bytes.

A única alavanca grande medida é **encurtar os nomes das chaves dos
dicionários no bundle** (`t.menu.closedBannerHint` e similares).

- **Ganho estimado** (teto: a simulação troca o nome em todo o `dist`,
  inclusive onde a mesma propriedade não é do dicionário):
  - chaves do `t`: de −1.374 B (só nomes com 10+ letras) a −2.208 B (todos);
  - chaves do `ct` no portal: −376 B.
- **Por que ficou fora:**
  - O `mangleProps` do Oxc/Rolldown recusa build com mais de um chunk, que é
    o caso da loja. Na loja, seria preciso um pós-processador próprio com
    mapa fixo e um analisador para provar que cada nome não aparece como
    propriedade fora do dicionário. Isso inclui o React, os JSON da API e o
    acesso dinâmico (`ct.stop.door[estado]`).
  - Os testes de DOM rodam no fonte, não no bundle. Um erro desse
    renomeador só apareceria no portão de navegador ou em produção.
- **Mesmo com essa alavanca, o total ficaria perto de −5.000 B.** Os 6.144 B
  pedem uma decisão do dono entre três caminhos:
  - aceitar esse renomeador, com o analisador e os testes de bundle que ele
    exige;
  - reescrever para tamanho módulos quentes da V3 (`render.ts`, `api.ts`,
    `state.ts`), com risco de conflito com as frentes em andamento;
  - rever como o orçamento trata o portal. Isso é uma mudança de teto ou de
    medição, e está fora do que este trabalho podia fazer.

## Incremento 6, subpasso 6.5 — "Corrigir contagem" no recibo

`pnpm --filter web build && node scripts/check-web-bundle-budget.mjs` no
worktree do agente, Node 22.23.2. "Antes" é a árvore web da base `0db8f457`
(mais os dois cherry-picks da integração, que não tocam a web) construída no
mesmo worktree; "depois" é o `7e6fc3c7`, reconstruído no `83f9e30f` com o
mesmo resultado. Bytes pela conta do gate (brotli q9 + 300 B por resposta).

| Superfície | Antes | Depois | Limite |
| --- | --- | --- | --- |
| Rota `/app/delivery` | 399,01 KiB (408.586 B), 113 respostas | 398,88 KiB (408.451 B), 113 respostas | 400,00 KiB |
| Rota `/app/cash` | 353,94 KiB (362.433 B), 112 respostas | 353,78 KiB (362.273 B), 112 respostas | 400,00 KiB |
| JS de entrada (gzip) | 162,24 KiB | 162,24 KiB | 165,00 KiB |
| Rota de configurações | 390,13 KiB (399.492 B) | 389,99 KiB (399.347 B) | 400,00 KiB |
| Fora do fecho de `delivery` e `cash` | `RunReceiptView-*`, `RunHistoryList-*`, `CashDeliveryRuns-*`: PASS | os mesmos: PASS | guarda do 6.3/6.4 |

O código novo mora nos chunks sob demanda (brotli q9, arquivo a arquivo):

| Chunk | Antes | Depois | Variação |
| --- | --- | --- | --- |
| `RunReceiptView` (formulário, regras da correção, `correctRunCount`) | 1.441 B | 3.444 B | +2.003 B |
| `pt-BR.runReceipt` (chaves `correction.*`) | 2.726 B | 3.250 B | +524 B |
| `en-US.runReceipt` | 2.470 B | 2.948 B | +478 B |
| `RoutesDeliveries` | 22.479 B | 22.479 B | 0 (o mesmo tamanho cru, 86.333 B) |

Por que todas as rotas caíram ~0,14 KiB: o chunk compartilhado `web-*` passou
a exportar o `AuthContext`, que o chunk do recibo lê para decidir se o
formulário nasce (+9 B crus: uma entrada a mais na lista de `export`). A
renomeação dos identificadores minificados que isso provocou comprime melhor
(−76 B em `web-*`, −58 B em `OperationalDashboard-*`, −21 B em
`CashCenter-*`, o resto de 1 a 5 B). Nenhum código entrou no fecho estático de
`/app/delivery` nem de `/app/cash`, e o `RoutesDeliveries` não importa nada
novo.

Saídas: `s65/budget-bytes-base.log` e `s65/budget-bytes-after.log` no
scratchpad do agente; a conta por chunk em `s65/chunk-sizes.mjs` e
`s65/chunk-diff.mjs`.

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

## 4.7, 6.6 e 6.7 — as telas do portal do entregador

Medido como o gate mede: build do menu com o ambiente hermético
(`createHermeticViteBuildEnvironment`) e brotli q11 de todo `.js` do `dist`
(`performance-budget.test.mjs`). Todas as linhas usam o mesmo SHA, o da base
`221ba054`, para que a diferença seja só de código (a entrada da loja embute
o SHA; ver 5.8). O teto de 155.648 B, o conjunto medido e o teste não
mudaram.

| Etapa (árvore medida) | Portal | Entrada da loja | Outros chunks da loja | JS total | Folga |
| --- | --- | --- | --- | --- | --- |
| Base (`221ba054`) | 28.541 B | 82.394 B | 42.038 B | 152.973 B | 2.675 B |
| + 4.7 | 30.776 B | 82.394 B | 42.038 B | 155.208 B | 440 B |
| + chaves curtas | 29.984 B | 81.652 B | 39.755 B | 151.391 B | 4.257 B |
| + 6.6 | 31.504 B | 81.652 B | 39.755 B | 152.911 B | 2.737 B |
| + 6.7 (a árvore do `d0e41dd1`) | 31.553 B | 81.652 B | 39.755 B | 152.960 B | 2.688 B |
| + ajustes das capturas (`f256d3eb`) | 31.566 B | 81.652 B | 39.755 B | **152.973 B** | **2.675 B** |

- **O que cada tela custou no portal:** 4.7 +2.235 B, 6.6 +1.520 B, 6.7
  +49 B e os ajustes das capturas +13 B. As chaves curtas devolveram 792 B.
- **De onde veio a folga — chaves curtas dos dicionários de texto**
  (`apps/menu/dictionary-keys.mjs`, plugin só do `vite build`).
  - Cada chave de `t` e `ct` vira um nome curto por renomeio de SÍMBOLO do
    TypeScript (`findRenameLocations`). Objetos usados de forma dinâmica
    ficam inteiros, e o programa renomeado tem de compilar sem diagnóstico.
  - Liberou 3.817 B: entrada da loja −742, agenda −1.391, checkout −313,
    tela final −371, endereço −208, portal −792.
  - A prova está em `dictionary-keys.test.mjs`. Ver `execucao.md`.
- **Com o 4.7 sozinho** o total ficaria a 440 B do teto, sem espaço para o
  6.6. Com as chaves curtas, os três subpassos cabem e o total termina igual
  ao da base.
- **O CSS não entra na conta do JS.** O do menu foi de 30.727 B para
  30.992 B com as regras do 4.7, do 6.6 e das capturas. O teto próprio de
  CSS é de 72 KiB (73.728 B).
- **Com o SHA do commit**, a entrada da loja varia ~160 B entre p10 e p90
  (5.8). A folga de 2.675 B fica muito acima dessa faixa.

## 4.8 e 4.6 — As ocorrências na central e a correção do destino

Medido por `pnpm --filter web build && node scripts/check-web-bundle-budget.mjs`
(brotli q9 + 300 B por resposta) na base (`221ba054`, a junção dos
incrementos 5 e 8) e depois de cada passo. O teto de `/app/delivery` não
subiu.

| Superfície | Base (`221ba054`) | 4.8a (`4cbda6e2`) | 4.8 (`d61de369`) | 4.6 (`9b572979`) | Final (`ebb5c2d3`) | Limite |
| --- | --- | --- | --- | --- | --- | --- |
| Rota `/app/delivery` | 397,54 KiB, 111 respostas | 396,19 KiB, 110 | 396,58 KiB, 110 | 396,54 KiB, 110 | **396,65 KiB, 110 respostas** | 400,00 KiB |
| JS de entrada | 162,44 KiB | — | 162,48 KiB | 162,47 KiB | 162,48 KiB | 165,00 KiB |
| Rota de configurações | 391,75 KiB | — | 391,69 KiB | 391,71 KiB | 391,73 KiB | 400,00 KiB |
| Rota de pedidos | 367,34 KiB | — | — | 367,27 KiB | 367,38 KiB | 400,00 KiB |
| Rota do caixa | 354,05 KiB | — | 354,04 KiB | 354,00 KiB | 354,08 KiB | 400,00 KiB |

A junção registrou 397,58 KiB para a mesma base num build dela; a
diferença de ±0,05 KiB entre builds da mesma árvore é o nome dos chunks
(hash) dentro do brotli.

- **O que abriu espaço (−1,35 KiB, −1 resposta, 4.8a).** O recolhimento
  vivia num chunk estático próprio (`run-collect`, 1.711 B) com as decisões
  do cartão. As decisões foram para `run-collect-view` (1.940 B, sob
  demanda: só o cartão e o inspetor o importam). O que a rota precisa (o
  estado, a chave, a leitura das respostas) voltou para dentro do chunk da
  rota.
- **O que entrou na rota (+0,46 KiB desde o 4.8a).**
  - a pílula (número, palavra e nome acessível) e a ordenação da doca pela
    ocorrência não vista;
  - `focusedIncident` e `?incident=`;
  - a tentativa encerrada nos guardas;
  - as props até o cartão e o inspetor;
  - os carregadores da parte `deliveryIncident` na entrada;
  - duas chaves na parte `delivery` (`incidents.pill`, `incidents.word`).

  `RoutesDeliveries`: 21.937 B na base → 22.965 B, com o antigo
  `run-collect` dentro. `pt-BR.delivery`: 8.219 → 8.253 B.
- **O que ficou fora (sob demanda, brotli q9):**

  | Chunk | Base | Final |
  | --- | --- | --- |
  | `RunCard` | 4.336 B | 5.318 B |
  | `RunInspector` | 2.769 B | 3.383 B |
  | `DeliveryIncidentPanel` (novo) | — | 4.158 B |
  | `DeliveryDestinationForm` (novo, 4.6) | — | 1.930 B |
  | `incident-api` (novo; o painel e o formulário dividem) | — | 456 B |
  | `delivery-incident` (novo; as decisões que o cartão, o inspetor e o painel dividem) | — | 875 B |
  | `pt-BR.deliveryIncident` (parte nova) | — | 2.926 B |
  | `run-collect-view` (novo, 4.8a) | — | 1.940 B |

  O gate reprova se o fecho estático da rota alcançar qualquer um deles
  (`LAZY_ONLY_BY_SECTION`: `run-collect-view-`, `RunInspector-`,
  `DeliveryIncidentPanel-`, `delivery-incident-`, `pt-BR.deliveryIncident-`,
  `DeliveryDestinationForm-`, `incident-api-`).
- **Uma resposta a mais evitada.** Um ícone que o AppShell também usa
  (`PackageOpen`) virava chunk próprio compartilhado e somava uma resposta em
  toda rota; o inspetor usa `CornerUpLeft`, que ninguém mais usa.
- **O minimapa do formulário** (`AddressMiniMap`, já um chunk próprio
  dividido com o pedido novo e a localização da filial) não mudou de fronteira.
  `/app/orders` ficou igual, dentro do ruído de ±0,05 KiB: o formulário não
  importa o `AddressPicker`.

## 8.7 — "Despachar esta corrida" (confirmação sob demanda)

Medido pela conta do gate (`check-web-bundle-budget.mjs`: brotli q9 + 300 B
por resposta; entrada em gzip), com os bytes exatos lidos por uma cópia de
medição do mesmo script. "Antes" é a base `221ba054` construída no mesmo
worktree (fontes do painel de volta à base, o resto igual). "Depois" é o
`b012e0af`.

| Superfície | Antes (`221ba054`) | Depois (8.7) | Teto |
| --- | --- | --- | --- |
| Rota `/app/delivery` | 397,54 KiB (407.084 B), 111 respostas | **397,54 KiB (407.085 B)**, 111 respostas | 400,00 KiB |
| Rota de configurações | 391,75 KiB (401.150 B) | 391,75 KiB (401.147 B) | 400,00 KiB |
| JS de entrada (gzip) | 162,44 KiB (166.335 B) | 162,49 KiB (166.388 B) | 165,00 KiB |
| Fora do fecho de `delivery` | — | `SinapseDispatchDialog-*` e `pt-BR.sinapseDispatch-*`: PASS | guarda nova |

- **A rota não cresceu:** +1 B, da lista de dependências dos chunks sob
  demanda que o Vite embute no código estático. Nada novo entra no fecho
  estático.
- **Entrada +53 B:** o carregador da parte `sinapseDispatch` nos dois idiomas
  (cada parte custa um carregador no chunk de entrada).
- **O cartão** (`SinapseDepartureCard`, sob demanda, só em ASSIST): 5.308 →
  6.208 B. É o botão, o estado da confirmação e o carregador dela; "Preparar
  despacho" e o ACCEPTED saíram. O texto do cartão (`pt-BR.sinapse`) foi de
  2.298 para 2.341 B.
- **Só no toque:** a confirmação (`SinapseDispatchDialog`, 2.944 B, mais a
  folha, 913 B) e o texto dela (`pt-BR.sinapseDispatch`, 1.462 B;
  `en-US.sinapseDispatch`, 1.388 B).

No navegador (`check-web-browser-quality.mjs --route=/app/delivery`, claro e
escuro), 356.388 B de script na abertura, com a fixture em OBSERVE (sem
cartão). Nos dois temas, 6 viewports sem falha.

## 8.8 — Resultados da Sinapse nas Configurações (seção sob demanda)

Mesma conta e mesma cópia de medição do 8.7. "Antes" é o 8.7 (`e0346149`),
"depois" é o `45c75d61`, os dois construídos neste worktree.

| Superfície | Antes (8.7) | Depois (8.8) | Teto |
| --- | --- | --- | --- |
| Rota `/app/delivery` | 397,54 KiB (407.085 B), 111 respostas | **397,56 KiB (407.106 B)**, 111 respostas | 400,00 KiB |
| Rota de configurações | 391,75 KiB (401.147 B), 126 respostas | **391,71 KiB (401.110 B)**, 126 respostas | 400,00 KiB |
| JS de entrada (gzip) | 162,49 KiB (166.388 B) | 162,54 KiB (166.441 B) | 165,00 KiB |
| Fora do fecho de `settings` | — | `SinapseOutcomeSection-*` e `pt-BR.sinapseOutcome-*`: PASS | guarda nova |

- **`/app/delivery` +21 B e entrada +53 B (gzip):** o carregador da parte
  `sinapseOutcome` nos dois idiomas, no chunk de entrada que toda rota baixa.
  Nada novo entra no fecho estático da doca.
- **Configurações −37 B:** o `SettingsCenter` não mudou no código-fonte; a
  diferença é a compressão dos nomes com hash que ele cita. O painel da
  Sinapse (sob demanda) foi de 6.339 para 7.106 B: o cabeçalho, o botão e o
  carregador da seção. A parte `pt-BR.sinapseConfig` foi de 3.508 para
  3.612 B.
- **Só no toque:** a seção (`SinapseOutcomeSection`, 1.784 B) e o texto dela
  (`pt-BR.sinapseOutcome`, 1.349 B).
- **CSS:** as regras da seção entraram em `settings.css` (a folha das
  Configurações, 7.381 → 7.483 B). Uma folha própria no chunk da seção foi
  medida antes e descartada: o arquivo de estilo a mais levou
  `/app/delivery` a 407.200 B (+81 B em todas as rotas).

No navegador (`check-web-browser-quality.mjs`, claro e escuro), na abertura:
- `/app/settings`: 350.413 B de script, 7 viewports sem falha em cada tema;
- `/app/delivery`: 356.409 B (8.7: 356.388 B, +21 B), 6 viewports sem falha
  em cada tema, com a fixture em OBSERVE.

## 8.9 — A doca em ASSIST no navegador (medição avulsa, PD14)

O gate de navegador mede `/app/delivery` com a fixture em OBSERVE, em que o
cartão da Sinapse não monta. Uma cópia avulsa do gate, com o instantâneo e a
resposta de saídas em ASSIST (só essas duas linhas mudam), mediu a abertura
com o cartão, sobre o build do 8.8:

| Modo | Script na abertura | Viewports sem falha |
| --- | --- | --- |
| OBSERVE (o gate) | 356.409 B | 6 de 6, claro e escuro |
| ASSIST (cópia) | **364.958 B** (356,40 KiB) | 6 de 6, claro e escuro |

A diferença, +8.549 B, é exatamente o cartão (`SinapseDepartureCard`,
6.208 B) e a parte `pt-BR.sinapse` (2.341 B). A confirmação do 8.7 fica
fora da abertura: só chega no toque. Com a doca em ASSIST, a rota fica
44.642 B abaixo do teto de 400 KiB. O cenário ASSIST dentro do gate continua
pendente (ver `execucao.md`, 8.9).

## Incremento 7 — refinamento visual e de acessibilidade

Nenhum teto subiu. Não houve benchmark de tempo, porque a máquina estava
dividida com outras frentes. As medidas abaixo são de bytes.

### Loja e portal: o JS total do menu

Mesmo método do 4.7: build hermético com o SHA fixo da base (`172dd0d8`) e
brotli q11 de todo `.js` do `dist`. O script está em
`scratchpad/inc7-ux/measure-menu.mjs`. O gate (`check-frontend-contracts.mjs
--app=menu`, com `performance-budget.test.mjs`) passou na árvore final.

| Árvore | Portal | Entrada da loja | Outros chunks | JS total | Folga (teto 155.648 B) |
| --- | --- | --- | --- | --- | --- |
| Base (`172dd0d8`) | 31.566 B | 81.717 B | 39.755 B | 153.038 B | 2.610 B |
| Final (`4bf3110d` em diante; o menu não mudou depois) | 31.667 B | 81.717 B | 39.755 B | **153.139 B** | **2.509 B** |

- **O portal custou +101 B:**
  - o anúncio da correção (`correctedAddress` e `ct.inc.fixed`);
  - o selo "Endereço corrigido pela loja";
  - `renderRunReport` (o relato da corrida depois das paradas);
  - as condições de `role` e `aria-live` do aviso e da conexão.
- **O CSS do menu subiu de 30.992 para 31.236 B (+244 B).** O do portal foi
  de 8.949 para 9.193 B, com a hierarquia da parada, o selo, a ênfase de 180
  ms e o bloco do alto contraste. O CSS não entra na conta do JS. O teto
  próprio de CSS é de 72 KiB.

### Central: `check-web-bundle-budget.mjs`

Brotli q9 mais 300 B por resposta. A base foi medida nesta sessão, com as
fontes de `172dd0d8` restauradas sobre a árvore.

| Superfície | Base (`172dd0d8`) | Central (`8257ab60`) | Final (`33a10795`) | Limite |
| --- | --- | --- | --- | --- |
| Rota `/app/delivery` | 396,65 KiB, 110 respostas | 396,66 KiB, 110 | **396,88 KiB, 110 respostas** | 400,00 KiB |
| JS de entrada | 162,48 KiB | 162,52 KiB | 162,59 KiB | 165,00 KiB |
| CSS global | 64,11 KiB | 64,11 KiB | 64,11 KiB | 70,00 KiB |
| Caminho inicial do painel | 257,52 KiB | 257,55 KiB | 257,64 KiB | 300,00 KiB |
| Rota de configurações | 391,73 KiB | 391,75 KiB | 391,91 KiB | 400,00 KiB |
| Rota de pedidos | 367,38 KiB | 367,31 KiB | 367,57 KiB | 400,00 KiB |
| Rota do caixa | 354,08 KiB | 354,04 KiB | 354,26 KiB | 400,00 KiB |
| Rota do salão | 353,25 KiB | 353,22 KiB | 353,44 KiB | 400,00 KiB |
| Rota de vendas | 314,98 KiB | 314,95 KiB | 315,17 KiB | 400,00 KiB |

- **O que cada passo custou:**
  - **Central (`8257ab60`), +0,01 KiB em `/app/delivery`:**
    - o piso de 600 px e a media query dele, na entrada;
    - a etapa que abre a folha e o `data-rd-dock`, na rota;
    - a faixa "Dados de HH:MM" com o `status` interno.

    O resto é CSS da folha, e a conta da rota é só de script. O CSS global
    ficou igual.
  - **A trava na navegação (`33a10795`), cerca de +0,2 KiB em toda rota do
    painel:**
    - `DASHBOARD_NAVIGATION_EVENT` e os dois ouvintes do hook, num chunk
      estático da entrada;
    - o disparo em `navigateDashboard`, no `OperationalDashboard`.

    A constante aparece uma vez só no `dist`.
- **Nenhuma UI nova sob demanda.** O incremento não criou componente. São
  regras de CSS, a decisão da trava e poucas linhas na rota, então
  `LAZY_ONLY_BY_SECTION` não mudou, e o fecho "só sob demanda" continua
  passando.
- **O ruído de ±0,05 KiB** entre builds da mesma árvore (o nome dos chunks
  dentro do brotli, ver 4.8) explica as quedas de 0,03 a 0,07 KiB em pedidos,
  caixa, salão e vendas no `8257ab60`.

## Incremento 7: provas funcionais

Base `172dd0d8` (main), worktree próprio. Seção 19 e Anexo A do roteiro:
V3-PER02, 05, 06, 07, 08, 10 e 11; herdados da V2: P08, P23, P27, P34 e a
parte funcional de P03, P21, P29, P39 e U23; depois, por ampliação da
coordenação, os de movimento e mapa: M01, M02, M03, M06, M07, M09, M12, M14,
M15 e M16.

**Nenhum tempo foi medido.** A máquina estava ocupada por outras frentes. Tudo
abaixo é contagem: requisições, vértices lidos, nós do DOM escritos, renders
por commit, statements SQL, listeners, timers, bytes. As provas rodam no
`node --test` com jsdom e relógio falso. O `RoutesDeliveries.tsx` é o de
verdade, com os dois motores de verdade: Mapbox sobre um SDK dublado que conta
e o Leaflet de verdade. O servidor é o Postgres local, em banco descartável. O
Chromium entrou uma vez, no M16, para comparar bytes de captura, não tempo.

Os instrumentos ficam em `apps/web/src/lib/testing/` e nenhum entra no bundle:
- `fake-mapbox-gl.mjs`: `Map`, `Marker` e fontes que contam;
- `dom-writes.mjs`: toda escrita de DOM, com o nó dono;
- `counted-geometry.mjs`: vértices de rota lidos;
- `render-counter.mjs`: quais componentes executaram render em cada commit,
  pelo gancho do DevTools;
- `central-engines-harness.mjs`: a Central com os dois motores, com
  listeners, timers, quadros, observadores, workers e contextos de canvas
  contados.

### O que foi medido

| Requisito | Estado | Medida | Onde |
| --- | --- | --- | --- |
| V3-PER02 rajada de GPS | **corrigido com prova** | Perfil pico, 40 entregadores × 3 batidas: antes 3 releituras de `/delivery/map-snapshot` e 272.580 vértices lidos, depois 0 e 0; a batida vira ajuste do cache. Por rodada no Mapbox: 771 vértices e 19 nós fora das motos ao vivo antes, 0 e 0 depois. No Leaflet: 12 a 20 nós fora e 1 laço reerguido antes, 0 e 0 depois (78 escritas, só nos 6 marcadores ao vivo) | `a-rajada-de-gps-nao-refaz-o-mapa`, `o-gps-no-mapa-toca-so-a-moto`, `o-gps-no-leaflet-toca-so-a-moto` |
| V3-PER05 20 ciclos e troca de motor | **provado** | 20 ciclos abrir/fechar Central e inspetor, com troca de motor nos pares: 50 Maps do Mapbox e 10 Leaflets criados. Depois de cada ciclo: 0 Map vivo, 0 Leaflet, 0 marcador, 0 canvas, 0 timer, 0 quadro, 0 observador, 0 Worker, 0 listener de `matchMedia`. Os listeners da janela ficam na linha de base do ciclo 1 (5, os que o React e o Leaflet registram uma vez por documento) | `vinte-ciclos-sem-sobra` |
| V3-PER06 teto menor que as paradas | **corrigido com prova** | Corrida curva, 12 paradas, teto 8: antes 5 paradas fora do traço nos dois motores, sem aviso; depois 0. Distância financeira, zonas e propriedades das fontes iguais com e sem teto | `teto-menor-que-as-paradas`; B6 de `geometria-progressiva` |
| V3-PER07 hover, tema, contador, dinheiro | **corrigido com prova** | Antes: todo reconcile e a troca de tema reescreviam o rumo de 7 motos ao vivo. Depois, em cada caso 1 Map e 0 escrita na fonte de rotas. Hover: 0 escrita, 0 requisição. Tema: 0 marcador reescrito. Pedido novo: só a linha nova, as abas e os contadores. Dinheiro no Recolher: só o cartão da corrida | `zero-recriacao-do-mapa` |
| V3-PER08 mapa indisponível | **corrigido com prova** | Sem WebGL, `new Map` lançava; a Central ia a "Mapa indisponível" sem tentar o Leaflet. Agora o Leaflet assume uma vez (1 construção, nenhuma tentativa sozinha; "Tentar mapa completo" é uma tentativa). Sem os dois mapas, o selo "Mapa simplificado" sumiu e a fila textual segue | `sem-mapa-completo-o-simples-assume`, `sem-nenhum-mapa-a-central-continua` |
| V3-PER10 aba oculta 5 min | **provado** | Relógio falso, 10 batidas do intervalo de 30 s ocultas: 0 releitura, 0 quadro, 0 escrita no mapa. Na volta: 1 releitura. Quem parou de mandar GPS volta como estimativa ("há 5 min"); quem continuou volta ao vivo no ponto novo | `aba-oculta-cinco-minutos` |
| V3-PER11 roteirizador em carga | **corrigido com prova** (tela); **provado** (servidor) | Tela: a prévia obsoleta que voltava tarde ficava publicável; agora é descartada, e só o painel fica `aria-busy` enquanto as abas trocam e a busca filtra. Servidor: com o roteirizador segurado, 0 transação aberta; o "Entreguei" conclui no meio; a aplicação atrasada volta `DELIVERY_RUN_REPLAN_STALE` sem escrita | `roteirizador-em-carga`; `delivery-run-replan.integration` (V3-PER11) |
| V2-P08 re-render por tique | **provado** | 3 tiques de 1 min: 0 render de `RoutesDeliveries` e de `MapboxDeliveryMap`, 0 `setData`, 0 escrita no mapa. Renderizam só as folhas do tempo (linhas, fichas, frescor); um controle prova que o contador vê a página | `o-tique-so-renderiza-as-folhas` |
| V2-P23 geometria em todo instantâneo | **medido e decidido** | Ver "Bytes do instantâneo", abaixo | `o-instantaneo-em-bytes` |
| V2-P27 três modos do mapa | **provado** | Automático, completo e leve dão a mesma doca nas três abas (texto e 50, 49 e 96 botões com estado) e o mesmo desenho (27 marcadores, 13 rotas, 48 pinos leves) | `tres-modos-mesmos-dados` |
| V2-P34 CPU do servidor em carga (parte por contagem) | **provado**; o tempo **precisa de medição** | Statements por leitura, iguais com 10 e com 60 entregas: `map-snapshot` 36, com histórico 42, `overview` 27. A batida de GPS com trilha ligada (guard + `reportPosition`) custa 10 statements com 10 e com 60. Não toca corrida, pedido, conta, comanda, ticket nem vínculo do canal, e só avisa `courier.position` | `delivery-snapshot-load.integration` |
| V2-P03 e V2-U23 busca (parte funcional) | **corrigido com prova** | O código `#D-1042` ia ao geocodificador pago 320 ms depois (a guarda só olhava dígitos). Agora vai 0 vez. Por tecla: 0 render do motor, 0 nó do mapa escrito, a fila filtra no mesmo commit | `digitar-na-busca-nao-mexe-no-mapa` |
| V2-P21 inspetor repetido (parte funcional) | **provado** | 5 aberturas: do segundo ciclo em diante o conteúdo nasce no mesmo commit do toque. 1 Map, 0 `resize`, 2 leituras de layout por abertura e 2 por fechamento, sem crescer | `inspetor-repetido-sem-tela-branca` |
| V2-P29 aba oculta (parte funcional) | **provado** pelo V3-PER10 | Idem V3-PER10 | `aba-oculta-cinco-minutos` |
| V2-P39 telemetria (parte funcional) | **provado** | Diagnóstico ligado e instantâneo cheio de dado pessoal: 0 nome, endereço, bairro, telefone, placa ou código no objeto exposto. 20 quadros com 0 chamada de `console` e 0 evento anotado. Buffer em 8 de 64 | `diagnostico-do-mapa-sem-pii` |
| V2-M01 refetch sem mudança | **provado** | 3 releituras iguais (3 GET): 0 classe de movimento; os 7 cartões são os mesmos nós; 0 escrita na doca, nas abas e no mapa (as 3 escritas da janela são o atributo `value` da busca); 0 fonte reescrita; 0 marcador trocado. O controle, com uma corrida nova, toca o anel | `refetch-igual-nada-se-mexe` |
| V2-M02 perna B durante o efeito de A | **provado** | Motor montado: o burst de chegada de A aceso; o fato chega 1 min depois da previsão; 3 min depois a moto é o mesmo marcador, na metade de B. Com o fato na hora do instantâneo, o teste reprova (controle de sensibilidade) | `o-mapa-mostra-agora` (M02) |
| V2-M03 animação interrompida no comando | **corrigido com prova** | Com a transição de vista pulada no meio e os efeitos do mapa com `animationcancel`: 1 POST de recolher e a corrida sai pela resposta. 0 `animationend`/`transitionend` disparado; 0 listener de `transitionend` do app. Defeito achado: a transição pulada apagava o `data-vt` da transição em curso | `animacao-interrompida-no-comando` |
| V2-M06 foco quando o cartão sai | **corrigido com prova** | Antes o foco caía no `<body>`; agora vai ao cartão vizinho ou, com a faixa vazia, à aba ativa | `delivery-run-dock.behavior` (V2-M06) |
| V2-M07 movimento reduzido montado | **provado** | O mesmo roteiro com e sem a preferência dá doca e desenho idênticos. Reduzido: câmera com duração 0, 0 classe de movimento, tracejado parado. Completo: câmera 760 ms e as classes aparecem | `movimento-reduzido-mesmas-acoes` |
| V2-M09 fresco→velho→novo no Leaflet | **provado** | Sempre 1 veículo; o ao vivo nasce no ponto novo; 0 posição intermediária escrita; nenhuma polilinha pelas observações. Com uma mutação de controle (manter o ao vivo velho), reprova | `o-mapa-leaflet-mostra-agora` (M09) |
| V2-M12 sem roubo de gesto | **corrigido com prova** | Com o operador arrastando, abrir/fechar o inspetor dava 4 `panTo` no Mapbox e 1 no Leaflet por baixo do dedo; agora 0, e o fim do gesto não reencena. Sem gesto continua reenquadrando; a animação do próprio painel não conta como gesto | `inspetor-sem-roubo-de-gesto` |
| V2-M14 evento duplicado | **provado** | `delivery.run.updated` duas vezes depois de publicar a rota: 1 toast, 1 linha no cartão, 0 região `role=status` reescrita, 0 POST além do toque, 1 releitura; o motor recebe o mesmo `data` | `evento-duplicado-um-aviso` |
| V2-M15 wrapper do SDK | **provado** | 84 escritas de `transform` do SDK dublado e 0 do app nas propriedades de posição do wrapper; o `transform` dos 27 marcadores é o do SDK; os 38 rótulos ficam dentro de um wrapper vivo | `o-wrapper-do-sdk-intacto` |
| V2-M16 captura × prova temporal | **corrigido com prova** | Antes: 2 de 2 capturas com bytes diferentes em duas execuções seguidas. Depois: relógio da página parado no instante do instantâneo, fuso da loja e movimento reduzido em todo caso, e os dois JPEG iguais byte a byte | `scripts/tests/delivery-evidence-clock.test.mjs`; `capture-delivery-evidence.mjs` |

### Bytes do instantâneo (V2-P23)

Fixtures no formato de `GET /delivery/map-snapshot`, com coordenadas de 6
casas, como o roteirizador grava. Compressão como o `compression()` da API:
gzip no nível padrão e brotli q4.

| Perfil | Entregas | Vértices | Cru | gzip | brotli q4 | Geometria (gzip) | Parte da geometria |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 10 | 2.341 | 76.023 B | 17.066 B | 16.616 B | 13.747 B | 80,6% |
| operação | 60 | 16.181 | 506.106 B | 105.609 B | 108.316 B | 93.936 B | 88,9% |
| pico | 250 | 68.272 | 2.119.785 B | 436.714 B | 452.941 B | 396.571 B | 90,8% |

- A geometria é estável: duas releituras com 30 s de diferença trazem as
  mesmas pernas, byte a byte.
- O histórico só entra com `includeReturned`: 17.041 B sem ele e 1.263.781 B
  com as 10.000 retornadas. A retornada não traz geometria.
- Com o poll de 30 s e nenhum evento: cerca de 12 MiB por hora por tablet na
  operação e 50 MiB no pico.

**Decisão:** o instantâneo continua inteiro neste incremento. Depois do
V3-PER02, a batida de GPS não relê o instantâneo; a geometria só viaja na
releitura por evento de entrega e no poll. Separar a geometria seria mudar o
contrato da API e dos dois motores: chave por hash e recurso imutável no
cache. O chunk da Central está a 2,8 KiB do teto, então fica como próximo
passo, com a tabela acima como gatilho. O teste fixa um teto por releitura
(20, 116 e 470 KiB): se o contrato engordar, ele reprova e a decisão volta à
mesa.

### Peso do build

`pnpm --filter @restaurant-os/web build && node scripts/check-web-bundle-budget.mjs`
(brotli q9 + 300 B por resposta). Nenhum teto subiu.

| Superfície | Base (`172dd0d8`) | Depois do PER02 (`0262e68f`) | Depois do M12 (`5cd1889f`) | Final (`8f049483`) | Limite |
| --- | --- | --- | --- | --- | --- |
| Rota `/app/delivery` | ~396,7 KiB (o número do roteiro) | 397,02 KiB | 397,20 KiB | **397,13 KiB, 110 respostas** | 400,00 KiB |
| JS de entrada | não medido (162,48 KiB na última junção registrada) | 162,79 KiB | 162,79 KiB | 162,78 KiB | 165,00 KiB |

O incremento custou cerca de +0,4 KiB na rota. A maior parte é o ajuste da
posição no cache (PER02) e a guarda do gesto nos dois motores (M12); o
Leaflet está no fecho estático. A diferença de ±0,07 KiB entre builds da
mesma árvore é o hash dos chunks dentro do brotli.

- O `RunCard` (M06) é sob demanda e fica fora do fecho estático da rota.
- O `apps/menu` não mudou; o teto de 155.648 B do JS do menu não foi tocado.
- Os instrumentos de teste não entram no bundle: moram em `src/lib/testing/`
  e em `scripts/`.

### O que precisa de medição de tempo (máquina ociosa)

Cada linha é o comando exato. Nenhum rodou aqui. **Rodaram em 28/09/2026:** ver
"Medição final de tempo", mais abaixo.

| Requisito | O que falta | Comando |
| --- | --- | --- |
| V3-PER02 | Quadro e long task durante uma rajada de GPS no navegador. O `bench-delivery-scenarios.mjs` não tem cenário de GPS; o mais perto é o custo por instantâneo no bench da doca | `node scripts/bench-delivery-dock.mjs --profiles=operacao,pico --runs=5 --warmup=1 --out=<dir>` |
| V3-PER05 | Heap e nós DOM depois de 20 ciclos, e 30 min de uso | `node scripts/bench-delivery-scenarios.mjs --scenarios=inspetor --runs=3 --out=<dir>` e `node scripts/bench-delivery-scenarios.mjs --scenarios=permanencia --soak-min=30 --out=<dir>` |
| V3-PER07, V3-PER11 (tela) | Toque→quadro e "em andamento" com o servidor lento | `node scripts/bench-delivery-scenarios.mjs --scenarios=comandos --latencies=0,800,3000 --runs=3 --out=<dir>` |
| V3-PER10, V2-P29 | Retomada com a aba oculta de verdade (rAF parado): primeiro quadro, salto das motos, releitura | `node scripts/bench-delivery-scenarios.mjs --scenarios=aba-oculta --hidden-min=5 --out=<dir>` |
| V3-PER11 (servidor), V2-P34 | Mediana de CPU das leituras e da batida com 10 e 60 entregas (o spec imprime a mediana; aqui só a contagem vale) | `cd services/api && P34_STATEMENTS=1 pnpm test:integration --verbose delivery-snapshot-load.integration delivery-run-replan.integration` |
| V2-P08, V2-P03 | FPS e digitação com o mapa em movimento | `node scripts/bench-delivery-dock.mjs --profiles=operacao,pico --runs=5 --warmup=1 --out=<dir>` |
| V2-P21 | Custo das leituras de layout e tela branca no navegador | `node scripts/bench-delivery-scenarios.mjs --scenarios=inspetor --runs=3 --out=<dir>` |
| V2-P27 | Quadros e long tasks nos três modos | `node scripts/bench-delivery-scenarios.mjs --scenarios=qualidade --runs=3 --out=<dir>` |
| V2-P39 | Overhead do diagnóstico ligado × desligado. O bench liga o diagnóstico sempre (`storagePinScript`) e não há chave para desligar. A comparação é rodar o bench duas vezes, a segunda sem a linha `mawall.mapDiag` do `storagePinScript` | `node scripts/bench-delivery-dock.mjs --profiles=operacao,pico --runs=5 --warmup=1 --out=<dir>` (×2) |

A repetição das capturas do M16 não é tempo e já rodou aqui: o comando abaixo,
duas vezes, com `sha256sum` dos JPEG, deu os mesmos bytes.

`node scripts/capture-delivery-evidence.mjs --only=saidas-desktop-claro,na-rua-corridas --out=<dir>`

## Medição final de tempo: antes da V3 × depois (28/09/2026)

A medição que faltava desde o incremento 1 rodou com a máquina parada: sem
suíte, sem agente e sem build em paralelo. Os dois lados usaram a mesma VM
(4 vCPUs, 16 GiB), o mesmo Chromium 141 headless com `--disable-gpu`, a mesma
semente, os mesmos perfis, viewport 1440×900, DPR 1, tema claro e o mesmo
roteiro. Cada célula teve 5 execuções medidas, e a doca teve ainda 1
aquecimento descartado.

- **Antes:** `93616ec7`, a base da V3. A cópia é um `git archive` conferido
  arquivo por arquivo contra o commit (`apps/web/src`, `packages`, `scripts`:
  idênticos), com build de produção próprio.
  - Os scripts de bench são os de depois, copiados para a árvore.
  - O dublê dos endpoints (`delivery-fixtures.mjs`) e o gate de navegador são
    os da própria árvore: o app antigo recebe o instantâneo que ele entende.
- **Depois:** `main` em `4149f50b`, com build de produção de 22:06 UTC. O
  relatório diz `6ccd8bc1` com mudanças não commitadas: `6ccd8bc1` é a `main`
  mais o merge `-s ours`, sem código; as mudanças eram os instrumentos do
  bench, commitados depois em `fd090967`.
- **Relatórios:** estão em [`bench-final/`](bench-final/): `antes/`,
  `depois/` e `comparacao.md`. Cada um tem o JSON bruto e o markdown.
- **Instrumentos novos** (commit `fd090967`), usados nos dois lados:
  - custo do thread principal por janela (`Performance.getMetrics`: layouts,
    estilo, script);
  - tecla → quadro na busca;
  - `--map-diag=off`;
  - no cenário do inspetor: layouts por ciclo, tela branca e foco conferido
    dois quadros depois.

**O que isto não mede:**
- Mapbox e GPU reais: aqui é Leaflet, com renderização por software.
- Aparelho da loja e INP de campo.
- Servidor real: os comandos são respondidos pelo dublê.

Os números de quadro valem como comparação entre os dois lados, não como
veredito para a máquina de referência de 60 Hz (V2-P37).

### Doca (mediana das 5 execuções; antes → depois)

| perfil | doca com cartões (ms) | gestos: rAF p95 (ms) | gestos: long tasks (n / maior / total ms) | trabalho próprio por quadro, média (ms) | tecla → quadro p95 (ms) | nós DOM |
| --- | --- | --- | --- | --- | --- | --- |
| pequeno (10/3) | 585 → 611 | 33,4 → 33,3 | 0 → 0 | 1,25 → 1,18 | 41,0 → 29,7 | 712 → 700 |
| operação (60/17) | 628 → 661 | 16,8 → 16,8 | 1 / 67 / 55 → 0 | 1,94 → 1,62 | 26,7 → 23,7 | 1.252 → 1.198 |
| pico (250/83) | 779 → 784 | 33,4 → 33,4 | 5 / 148 / 531 → 3 / 119 / 234 | 4,64 → 3,60 | 54,0 → 48,3 | 4.077 → 3.785 |
| estresse (1.000/318) | 1.095 → 1.162 | 117 → 83,3 | 37 / 508 / 4.889 → 22 / 306 / 1.964 | 17,90 → 9,54 | 270 → 76,0 | 12.881 → 11.311 |

- **Melhorou:**
  - No pico, as long tasks dos gestos caíram de 531 para 234 ms no total.
  - No estresse, caíram de 4.889 para 1.964 ms, e a tecla aparece em 76 ms no
    p95, contra 270 antes.
  - O trabalho próprio por quadro caiu em todos os perfis.
  - O mapa limita os marcadores: 191 no estresse, contra 269 antes.
- **Piorou pouco:** a doca com cartões ficou 5% a 6% mais lenta na primeira
  pintura (operação 628 → 661 ms, estresse 1.095 → 1.162 ms). É o chunk da
  Central, que cresceu com a V3 (397 KiB de 400).
- **Não cumpre a meta:**
  - O rAF p95 dos gestos fica em 33,4 ms no pico, igual ao de antes, contra a
    meta de p95 ≤ 20 ms. A meta vale para a referência de 60 Hz com GPU, e
    aqui a pintura é por software (V2-P02, bloqueado por GPU).
  - Com mil paradas, ainda há 22 long tasks, a maior de 306 ms (V2-P11,
    reprovado).

### Comandos no pico (30 toques por linha: 5 execuções × 6 células de latência e mapa; antes → depois)

| toque | p50 (ms) | p95 (ms) | máximo (ms) | meta |
| --- | --- | --- | --- | --- |
| confirmar o despacho: toque → quadro | 107 → 65,1 | 246 → **114** | 540 → 122 | feedback p95 ≤ 100 |
| "Despachando" na tela | 126 → 60,9 | 255 → **135** | 563 → 173 | feedback p95 ≤ 100 |
| abrir o planejador: toque → quadro | 121 → 108 | 181 → **158** | 195 → 171 | feedback p95 ≤ 100 |
| recolher: toque → quadro | 85,1 → 60,8 | 129 → **123** | 135 → 134 | feedback p95 ≤ 100 |
| recolher: botão em andamento | 48,4 → 43,1 | 82,8 → 65,1 | 84,8 → 75,1 | feedback p95 ≤ 100 (cumpre) |
| Event Timing do confirmar (duração) | 136 → 80,0 | 274 → 144 | 576 → 144 | interação p95 ≤ 200 (cumpre) |
| Event Timing do recolher (duração) | 88,0 → 72,0 | 112 → 95,2 | 112 → 112 | interação p95 ≤ 200 (cumpre) |

- O toque → quadro não cresce com a latência: as medianas vão de 65 a 91 ms a
  0, 800 e 3.000 ms. Só a conclusão cresce (154 → 903 → 3.101 ms): a rede não
  mascara bloqueio (V2-P36).
- **O feedback continua acima de 100 ms no p95** em quatro dos cinco toques,
  mesmo tendo caído à metade (V3-PER01 e V2-P04, reprovados).
- **A causa, medida:**
  - No Event Timing do confirmar, o tratador gasta menos de 5 ms e o atraso de
    entrada fica entre 4 e 36 ms.
  - Quase toda a duração (104 a 144 ms) é a espera pelo próximo quadro. É o
    re-render da Central inteira, disparado pelo `isPending` da mutação.
- **A correção proposta:** pintar o ocupado localmente no botão e disparar o
  comando no quadro seguinte. Ela não entrou aqui porque mexe no caminho do
  comando, coberto por dezenas de testes de despacho, e fica como próximo
  passo.

### Inspetor, qualidade, aba oculta e diagnóstico

| cenário | antes | depois |
| --- | --- | --- |
| Inspetor, 5 × 20 ciclos: layouts por ciclo / layout ms por ciclo | 2,9 / 4,22 | 2,8 / 4,28 |
| Inspetor: tela branca / foco de volta ao gatilho | 0/100 / 100/100 | 0/100 / 100/100 |
| Qualidade no pico: long tasks dos gestos (completo / leve / automático) | 616 / 550 / 692 ms | 259 / 116 / 232 ms |
| Qualidade: comandos iguais nos três modos | sim (203) | sim (203) |
| Aba oculta 5 min: leituras enquanto oculta / na volta | 2 / 4 | 0 / 2 |
| Aba oculta: primeiro quadro na volta / deslocamento 200 ms → 2 s (p95) | 30,0 ms / 0,25 px | 52,8 ms / 0,40 px |

- **V2-P39:** o diagnóstico do mapa foi medido ligado, depois desligado e
  depois ligado de novo.
  - No perfil operação, o script em repouso deu 73,1, 73,9 e 70,6 ms.
  - No pico, o script nos gestos deu 474, 475 e 440 ms.
  - O heap ficou igual. O custo do diagnóstico ligado não é medível nesta VM.
- **Ouvintes JS depois de 20 trocas de aba:** 688 → 744 depois da V3 e
  684 → 709 antes. Não é vazamento: nos dois códigos o número alterna entre os
  mesmos patamares, conforme a vista montada no fim (684, 709, 715 e 740 antes;
  688, 713, 719 e 744 depois). A permanência abaixo confirma no tempo.

### Servidor (V2-P34)

`delivery-snapshot-load.integration`, no Postgres local, com a CPU do processo
Node por leitura (`process.cpuUsage`, mediana de 5; a CPU do Postgres fica de
fora):

| leitura | statements | relógio N=10 / N=60 (ms) | CPU da API N=10 / N=60 (ms) |
| --- | --- | --- | --- |
| map-snapshot | 36 | 33,8 / 58,4 | 41,3 / 60,6 |
| map-snapshot com histórico | 42 | 35,8 / 49,2 | 28,3 / 43,9 |
| overview | 27 | 25,4 / 48,0 | 17,8 / 42,6 |
| batida de GPS | 10 | 10,3 / 10,6 | 8,5 / 7,1 |

- A contagem de statements é a mesma com 10 e com 60 entregas: não há N+1.
- A CPU pode passar do relógio: o `cpuUsage` soma as threads do processo.

### Permanência: 30 minutos no perfil operação (só depois)

A cada minuto o roteiro faz: rolar a doca, 2 seleções, Na rua ↔ Recolher com o
inspetor, pan e zoom. O instantâneo é renovado a cada 5 min.

| minuto | heap JS | nós DOM | ouvintes JS | long tasks no minuto | rAF p95 (ms) |
| --- | --- | --- | --- | --- | --- |
| 1 | 13,9 MiB | 2.280 | 727 | 2 (213 ms) | 16,8 |
| 5 | 14,1 MiB | 2.579 | 751 | 1 (52 ms) | 16,8 |
| 15 | 14,8 MiB | 2.587 | 752 | 0 | 16,8 |
| 25 | 15,2 MiB | 2.577 | 752 | 0 | 16,7 |
| 27 | 15,1 MiB | 2.577 | 752 | 0 | 16,7 |
| 28 | 17,5 MiB | 2.581 | 794 | 0 | 16,7 |
| 30 | 16,7 MiB | 2.581 | 794 | 0 | 16,7 |

- Um só mapa criado, um laço vivo, 0 erros. Nenhuma long task do minuto 12
  em diante.
- Nós e ouvintes ficam parados entre os minutos 3 e 27.
- **Inconclusivo, e por isso não aprovado:**
  - o heap sobe devagar entre os minutos 4 e 27, de 13,9 para 15,1 MiB
    (cerca de 50 KiB por minuto);
  - no minuto 28 há um degrau único (+42 ouvintes e +2,4 MiB) que não se
    repete.
  - Nenhum dos dois está explicado.
- **Próximo passo, pelo roteiro (§19.3, "aumente a janela"):** 60 minutos
  com instantâneo de heap antes e depois do degrau:
  `node scripts/bench-delivery-scenarios.mjs --scenarios=permanencia --soak-min=60`.
- **Leituras por minuto**, constantes do minuto 1 ao 30: `map-snapshot` 3,03,
  `summary` 3,03, mesas, cozinha e bar 4,03. Nenhuma chamada paga.

### O que isto decide na matriz

Decisão de 28/09. Em 29/09, V2-P23, V3-PER03, V3-PER04 e V2-P05 passaram a
aprovados; V3-PER01, V2-P04 e V2-P11 continuam reprovados. Ver "Quatro frentes
finais", no fim deste arquivo.

| Requisito | Decisão | Por quê |
| --- | --- | --- |
| V2-P01 | aprovado | antes × depois na mesma VM, build, perfil, carga e roteiro |
| V2-P03, V2-U23 | aprovado | tecla → quadro p95 de 48 ms no pico e 76 ms com mil paradas; nenhuma geocodificação por tecla |
| V2-P21 | aprovado | 2,8 layouts por ciclo, 0/100 tela branca |
| V2-P28, V3-PER09 | aprovado | o modo leve corta as long tasks à metade com os mesmos 203 comandos |
| V2-P29 | aprovado | 0 leituras oculta, instantâneo novo na volta, sem replay |
| V2-P34 | aprovado | statements e CPU da API medidos, sem N+1 |
| V2-P35 | aprovado | long tasks, Event Timing e custo do thread por janela; o rAF sozinho não decide |
| V2-P36 | aprovado | o toque → quadro não cresce com a latência |
| V2-P39 | aprovado | diagnóstico ligado × desligado sem diferença medível |
| V2-F03 | aprovado | ritmo de leitura constante, nenhuma chamada paga |
| V3-UX02 | aprovado | teste dedicado no portal e medida no navegador (0 cortado, 14 px no mínimo, também com texto a 130%) |
| V3-PER01, V2-P04 | **reprovado** | feedback p95 de 114 a 158 ms contra a meta de 100 ms; causa medida acima |
| V2-P11 | **reprovado** | com mil paradas ainda há long task de 306 ms (antes 508) |
| V2-P23 | **reprovado** | a geometria estável volta em toda releitura (decisão do inc. 7, com gatilho) |
| V3-PER03 | sem avaliação | DOM limitado e desvio de quadro documentado; falta a prova dedicada de contadores e busca com mil paradas |
| V3-PER04, V2-P05 | sem avaliação | permanência inconclusiva (acima) |
| V2-P02, V3-PER12 | bloqueado (GPU) | a meta de quadro e o motor real exigem Mapbox com GPU; aqui é Leaflet por software |

## Quatro frentes finais (29/09/2026)

Depois da medição final de 28/09 sobraram quatro reprovados e três sem
avaliação que dependiam desta VM. Quatro frentes atacaram cada um, e a mesma
bateria rodou de novo com a máquina parada, sobre a branch com as quatro
integradas (`43a605de`):

- mesmos scripts;
- mesmos perfis, semente, viewport e Chromium;
- 5 execuções por célula;
- relatórios em [`bench-final/final/`](bench-final/final/).

As comparações estão em
[`bench-final/comparacao-final.md`](bench-final/comparacao-final.md)
(`main` antes das frentes × final) e
[`bench-final/comparacao-antes-final.md`](bench-final/comparacao-antes-final.md)
(antes da V3 × final). Nenhuma meta mudou.

### O que cada frente fez

| Frente | Requisitos | O que entrou | Commits |
| --- | --- | --- | --- |
| A | V3-PER01, V2-P04 | O toque pinta o ocupado no próprio render (painel, linha, cartão) e o comando sai depois do quadro (`afterPaint`). O alarme de pedido cria o contexto de áudio na tela ociosa, fora do primeiro toque, e o primeiro gesto continua destravando o som. | `f3b77bcf`, `3164fcee`, `0febb155` |
| B | V2-P23 | Instantâneo do mapa por referência. A geometria estável viaja uma vez e a releitura traz só as referências. | `31f84a8a`, `c30455f7`, `2b73d235` |
| C | V2-P11 | Selecionar, trocar zoom, arrastar e o cartão da corrida deixam de refazer trabalho com as mil paradas. Bench por gesto e com `--trace`. | `e2ede9f1` a `6fce438f` |
| D | V3-PER03, V3-PER04, V2-P05 | Prova de contadores e busca com mil paradas. Permanência com censo de ouvintes e heap por construtor. | `b172f11e`, `319426df`, `94ccb463` |

O alarme da frente A foi refeito na integração, e o motivo precisa ficar
registrado:
- A versão da frente criava o contexto de áudio depois do gesto.
- No Safari, contexto criado fora do gesto nasce suspenso. O primeiro toque do
  tablet do balcão deixaria de destravar o som, contra o item 1 de
  `order-alarm.ts`.
- A versão integrada cria o contexto na tela ociosa, depois da montagem, e o
  gesto só faz o `resume()`. A prova
  `o-alarme-destrava-no-primeiro-gesto.behavior.test.mjs` usa um navegador
  falso com a regra do Safari.

### V2-P23: aprovado

| Perfil | Instantâneo inteiro (gzip) | Releitura por referência (gzip) | Economia | Poll por hora |
| --- | --- | --- | --- | --- |
| pequeno | 17.065 B | 3.468 B | 79,7% | 2.000 → 406 KiB |
| operação | 105.604 B | 12.595 B | 88,1% | 12.375 → 1.476 KiB |
| pico | 436.697 B | 43.875 B | 90,0% | 51.175 → 5.142 KiB |

- Três releituras não pedem geometria nem reescrevem fonte do mapa.
- Só a perna nova é pedida, em lotes de até 100.
- A API antiga (400 no parâmetro) cai no instantâneo inteiro, e a referência
  perdida também.
- Provas:
  - `o-instantaneo-por-referencia.test.mjs`;
  - `a-geometria-por-referencia-no-mapa.behavior.test.mjs`;
  - `o-instantaneo-em-bytes.test.mjs`;
  - `a-geometria-vem-por-referencia.spec.ts`, 15/15.

### V3-PER03: aprovado; V2-P11: continua reprovado

A prova da frente D é `mil-paradas-contadores-e-busca.behavior.test.mjs`
(perfil estresse, semente 7):
- **Contagem:** Saídas 230 linhas, Na rua 128 corridas com 309 paradas,
  Recolher 193 com 461. 230 + 309 + 461 = 1.000, sem repetição nem corte.
- **Busca:** por código e por telefone acha exatamente o pedido, sem chamada
  paga.
- **Sensibilidade:** o teste reprova se a regra de elegível sair, se o
  Recolher for cortado em 150 ou se a busca por dígitos for desligada.

A doca com mil paradas, na medição final:

| gesto | long tasks (mediana / max) | ≥ 100 ms | maior |
| --- | --- | --- | --- |
| rolar | 0 / 1 | 0 | 50 ms |
| selecionar | 0 / 0 | 0 | — |
| digitar | 0 / 0 | 0 | — |
| pan + zoom do mapa | 22 / 25 | 4 / 6 | 302 / 528 ms |

- A lista, os contadores e o DOM cumprem: 11.314 nós e 191 marcadores.
  - Isso aprova o V3-PER03, que pede "desvio documentado se houver". O
    desvio é este: o gesto de mapa.
- O V2-P11 segue reprovado pelo mesmo desvio.
  - A tabela 19.2 pede nenhuma long task própria ≥ 100 ms e nenhuma pausa
    ≥ 250 ms atribuível ao mapa, "tratar SDK também".
  - A frente C baixou o script dos gestos de 1.155 para 817 ms e o trabalho
    por quadro de 9,5 para 8,4 ms.
  - As long tasks do pan/zoom ficaram iguais (22 antes, 22 agora; maior 306 →
    302 ms).
  - O que sobra é o redesenho de ~880 caminhos SVG no `moveend` do Leaflet e o
    raster por software.
  - O motor real com GPU é o V2-P02, bloqueado.

### V3-PER04 e V2-P05: aprovados (60 minutos, código final)

| minuto | heap sem o instrumento (mesma câmera) | censo de ouvintes | nós DOM | long tasks no minuto | rAF p95 |
| --- | --- | --- | --- | --- | --- |
| 5 | 16,8 MiB | 734 | 2.555 | 4 (264 ms) | 16,8 ms |
| 15 | 17,1 MiB | 752 | 2.601 | 1 (56 ms) | 16,8 ms |
| 30 | 17,3 MiB | 751 | 2.581 | 1 (65 ms) | 16,7 ms |
| 45 | 17,3 MiB | 750 | 2.577 | 3 (210 ms) | 16,7 ms |
| 60 | 17,3 MiB | 751 | 2.581 | 1 (67 ms) | 16,8 ms |

- **Heap:** sobe 0,5 MiB até o minuto 30 e fica plano até o 60. A frente D
  mostrou o que satura: o cache de geometria de rota (64 chaves) e o código
  compilado no aquecimento.
  - A subida de ~50 KiB/min da medição de 28/09 era o próprio instrumento
    (`bench.eventTimings`). Ele agora zera a cada minuto.
- **Ouvintes:** o censo fica entre 712 e 751, só ladrilhos do mapa entrando e
  saindo.
  - O degrau do contador reapareceu nos minutos 27 a 31 (+45, depois −42), com
    o censo em +1.
  - É o `jsEventListeners` contando ouvinte que nada segura e que o Blink ainda
    não finalizou. A investigação completa está em
    [`bench-final/permanencia-60min/`](bench-final/permanencia-60min/).
- **O resto:** um mapa, um laço, 0 erros. O ritmo de leitura é constante:
  `map-snapshot` e `summary` 3,02 por minuto.

### V3-PER01 e V2-P04: continuam reprovados, com a causa atribuída

Amostra agrupada das 6 células (30 toques por linha), p95, antes das frentes → final:

| toque | p95 | meta |
| --- | --- | --- |
| confirmar: toque → quadro | 114 → 145 ms | ≤ 100 |
| confirmar: "Despachando" no DOM | 135 → 84 ms | ≤ 100 |
| abrir o planejador: toque → quadro | 158 → 141 ms | ≤ 100 |
| recolher: toque → quadro | 123 → 127 ms | ≤ 100 |
| recolher: botão em andamento | 65 → 63 ms | ≤ 100 |
| Event Timing do confirmar | 144 → 160 ms | interação ≤ 200 |

**A amostra é pequena.** Com 10 toques por célula, o p95 oscila cerca de
±50 ms entre rodadas. A célula de 3000 ms repetida
(`final/comandos-3000-repeticao/`) deu estes p95:
- confirmar: 94 ms (a rodada final tinha dado 161);
- recolher: 104 ms;
- abrir o planejador: 156 ms.

Não há regressão da frente A, e também não há prova de ≤ 100 ms.

**O "Despachando" é medido por `MutationObserver`.** Ele diz quando o DOM
mudou, não quando a tela pintou; por isso não aprova sozinho. O que decide é o
toque → quadro e o Event Timing.

**Trace do toque de confirmar** (`--trace`, latência 0, mapa parado, 3 páginas):
- **O nosso trabalho é pequeno.** O `pointerdown` leva 11 ms e o click 12 ms.
  O `mutate` e o re-render da Central (~125 ms sob trace) rodam depois do
  quadro, como a frente A queria. O busy está localizado.
- **O quadro espera o Commit.** A thread principal fica 34 a 66 ms parada em
  Commit. Nos 130 ms seguintes ao toque, o raster por software soma 94 a
  194 ms de `RasterTask`, e o compositor do Viz 100 a 126 ms.
- **De onde vem a invalidação.** O rastreio de invalidação aponta a animação
  CSS do tracejado das rotas vivas: `path.rd-live-route-flow`, com 162
  recálculos por `Animation` em 110 ms.
  - Cada degrau dela (8 por segundo) repinta a camada SVG das rotas, e por
    software isso ocupa o raster.
- **Com o mapa em movimento, o mesmo toque sai em 25 a 29 ms.** O raster no
  mesmo trecho é 11 ms.

**Modo do mapa fixo** (`--quality`, latência 0, 10 toques cada), p95:

| modo | confirmar | recolher | abrir o planejador |
| --- | --- | --- | --- |
| leve (sem o tracejado andando) | 81 ms | 71 ms | 146 ms |
| completo | 99 ms | 114 ms | 177 ms |
| automático (como o operador abre) | 111 ms | 93 ms | 153 ms |

- No modo leve, confirmar e recolher cabem na meta.
- Abrir o planejador fica acima em todos os modos. O quadro do toque carrega
  a rolagem da doca, porque o bench rola a linha para a vista logo antes de
  tocar. Soma-se a página ainda assentando: o toque chega com 37 a 73 ms de
  atraso de entrada, cerca de 2 s depois de carregar.

**Próximo passo** (não feito aqui, com o gatilho acima):
1. Tirar o tracejado para uma camada composta própria, ou fazer o automático
   cair para leve quando o raster atrasa (o medidor atual olha o rAF, que não
   vê o raster). Depois, medir de novo.
2. Medir o abrir do planejador com um intervalo entre a rolagem e o toque,
   para separar o custo da rolagem do custo do toque.

### Os aprovados que a bateria cobre, de novo

| Requisito | Final |
| --- | --- |
| V2-P21 | inspetor: 2,5 layouts por ciclo, 0/100 tela branca, foco devolvido 100/100 |
| V2-P28, V3-PER09 | o modo leve corta as long tasks dos gestos à metade (106 × 246 ms) com os mesmos 203 comandos |
| V2-P29 | 0 leituras com a aba oculta |
| V2-P03, V2-U23 | tecla → quadro p95 70,5 ms no pico e 80,8 ms no estresse |

### Peso

`/app/delivery` 398,20 KiB de 400 (110 respostas). Na branch com a `main`
de 29/09 junto, a medida está em `execucao.md`. Nenhum teto subiu.
