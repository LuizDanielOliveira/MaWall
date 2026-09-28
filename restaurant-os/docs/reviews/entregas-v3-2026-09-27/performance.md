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
