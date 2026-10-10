# Execução do plano de remoção (item 12, fases 0, 1, 2, 3 e 5)

Data: 2026-10-10. Árvore de partida: a branch de integração (`permis/great-pasteur-ktpk60`, merge `45cddb09`), não a `main` da análise (`17796c58`). Plano: [`plano-remocao.md`](plano-remocao.md); classificação e mutação de origem: [`classificacao.md`](classificacao.md), [`mutacao.md`](mutacao.md). A fase 4 (regras globais virando lint) ficou fora, como pedido.

## 1. Regra seguida

- **Remover** só quando a regra que o arquivo diz proteger (a) já é afirmada por um teste que executa o código, (b) é técnica de implementação (memo, ref, camada) sem efeito funcional, ou (c) é redundante com uma etapa do gate. Contrato de texto que guarda uma regra real **sem** cobertura executável ficou, com o motivo anotado (§3).
- **Converter**: o teste novo executa o código real (componente montado no jsdom do harness, função importada, serviço com transação falsa) e **mata um mutante feito à mão** da regra antes de o contrato sair. O mesmo mutante foi rodado contra o contrato antigo para comparar. Quando o contrato não pôde ser convertido inteiro, saíram só os casos convertidos.
- **Mutante feito à mão**: troca exata de um trecho único, teste rodado, arquivo restaurado da cópia em memória, `git status` do arquivo conferido. Ferramenta: `mut1.mjs` (scratchpad), um JSON por lote; os 102 registros brutos estão nos `mut-*.log`.
- Não foram tocados: integração/e2e, specs de congelamento (`payment-rail-freeze` e afins), testes de governança do gate, código de produção do `apps/menu`, o teto `react-hooks/exhaustive-deps` do lint do web, nem `auditoria/`/`docs/` (exceto este arquivo).

## 2. Números antes e depois

| medida | antes (`45cddb09`) | depois (HEAD) |
|---|---|---|
| arquivos de teste versionados (todos) | 1.766 | 1.765 |
| linhas nesses arquivos | 632.801 | 633.106 (+305) |
| casos estáticos (todos) | 16.101 | 16.102 |
| web `src/lib/*.test.mjs`: arquivos / linhas | 511 / 145.077 | 509 / 144.965 (−112) |
| web: casos executados / tempo | 4.325 / 269,0 s | 4.324 / 270,7 s |
| menu: arquivos / linhas | 154 / 42.342 | 153 / 42.332 |
| menu: casos executados / tempo | 1.506 / 78,1 s | 1.506 / 82,6 s |
| `scripts/tests`: arquivos / casos executados / tempo | 90 / 882 (1 skip) / 18,3 s | 92 / 902 (1 skip) / 18,8 s |
| API unit: arquivos / linhas | 749 / 265.614 | 749 / 266.012 |
| API unit: casos executados / tempo | 10.818 / 77,7 s | 10.828 / 77,7 s |
| integração / e2e (não tocados) | 143 / 13 arquivos | 143 / 13 arquivos |
| contratos de texto (classe C) removidos ou reduzidos | — | 10 removidos, 5 reduzidos |
| mutantes feitos à mão mortos pelos testes novos | — | 56 (+1 equivalente documentado, 4 refatorações inofensivas verdes) |

O saldo de linhas é quase neutro, e não por acaso: saíram 1.376 linhas de contratos de texto e de helpers copiados; entraram 1.804 (122 delas o medidor compartilhado). São testes que montam o componente ou chamam o serviço, mais longos que um regex, e os casos da fase 5, que antes não existiam. O que mudou é o que reprova. Nos 31 mutantes rodados também contra o contrato antigo, ele matava 19 e os testes novos matam os 31. Nas refatorações inofensivas medidas, os contratos antigos reprovavam em 3 de 3 (rename no KDS, rename no caixa, acento na mensagem do estorno); os testes novos reprovam em 0 de 4.

Contagem estática de arquivos/linhas/casos: `git ls-files` de `*.test.*`, `*.spec.ts`, `*.e2e-spec.ts` (o mesmo critério do inventário); casos estáticos = chamadas `it(`/`test(` com título literal (casos gerados em laço contam uma vez). Casos executados e tempo vêm dos runners do gate, na mesma máquina compartilhada (4 CPUs, carga de outros agentes), então o tempo de parede é indicativo.

## 3. Por fase

### Fase 0 — gate verde e órfãos (`56dc24fb`)

- Linha de base reconferida na árvore integrada: web, menu, `scripts/tests`, API unit, registro de integração, `--self-test-plan`, lint da API e typecheck do web verdes. O lint do web já estava **vermelho antes de qualquer mudança** por causas fora deste item: `react-hooks/exhaustive-deps` 40/39 (outro agente) e três `react-refresh/only-export-components` em `src/lib/section-portals.tsx` e `src/lib/section-resource-owner.tsx` (commit `57b63db2`, Beta.8).
- Os 5 testes órfãos (23 casos, todos verdes) entraram na suíte por embrulhos que os importam, sem movê-los (cada um depende de import relativo à própria pasta): `apps/web/src/lib/legacy-cursor-page.test.mjs`, `scripts/tests/api-test-tooling.test.mjs`, `scripts/tests/bench-heap-reports.test.mjs`.
- Não feito: tipar as partes en-US sem tipo (a paridade já é provada em tempo de execução por `catalog-core-parts-contract`; seriam 17 catálogos mexidos sem matar defeito novo). Evidência em `auditoria/` e `docs/` não foi apagada.

### Fase 1 — remoções (`150bdda0`), 6 arquivos, 575 linhas, 18 casos

| arquivo | casos | motivo |
|---|---|---|
| `apps/web/src/lib/delivery-map-loading.test.mjs` | 2 | prova o `keepPreviousData` do próprio react-query e prende a linha no fonte |
| `apps/web/src/lib/entregas-memo-estavel.contract.test.mjs` | 5 | `memo`/`useCallback` por regex: técnica de desempenho, medida por bench |
| `apps/web/src/lib/floor-map-performance-contract.test.mjs` | 4 | nomes de refs e camadas por regex: técnica de desempenho |
| `apps/web/src/lib/fast-refresh-lint-contract.test.mjs` | 2 | redundante com `requiredRuleLevels` do lint-budget e com a própria regra |
| `apps/web/src/lib/boot-shell-experience-contract.test.mjs` | 4 | marcação do boot/trilho por regex; o foco da central é provado em `modules-open-intent.behavior` |
| `services/api/src/impact/impact-rollup-contract.spec.ts` | 1 | espaçamento do `schema.prisma` e texto de migration imutável; a tabela não tem escrita |

Avaliados e **mantidos** (dos 38 candidatos da fase 1 do inventário): `a-barra-tem-um-dono-so`, `ai-mode-ceiling`, `alerts-bell-motion`, `legacy-dialogs`, `modifier-pause`, `ui-accessibility`, `waiter-floor-visibility` (regra real sem teste que execute); `a-pilula-tem-um-dono-so`, `mesas-diretorio-rola`, `o-degrau-de-cima-nao-tapa-a-banda`, `floor-control-accessibility`, `waiter-legibility`, `uma-coluna-de-estado-so`, `o-anel-da-ficha-cabe-na-faixa`, `print-theme`, `o-valor-do-recolher-e-final` (invariante CSS/dinheiro medida); `salao-3d-desempenho-e-tema` (mistura pino de desempenho com regra de luz/tema); `storefront-hours`, `sinapse-command-center`, `entregas-nao-falham-em-silencio` (misturam cruzamento com o servidor e regra de CSS); `operational-snapshot-short-index`, `smoothness-tab-close`, `desktop/release`, `desktop/package`, `menu/first-paint`, `floor-object-types`, `integration-provider-capability`, `floor-map-concurrency`, `production-motion-performance` (reclassificados na leitura). Três foram para a fase 2: `menu/error-boundary-contract` (ficou: o caso de schema/content-type do cliente público pede montar o `api.ts` da vitrine), `http-error-boundary-contract` e `honest-error-surfaces-contract` (ficou: duas chaves dele não são pedidas por `t()` estático).

### Fase 2 — conversões

Commits `9e7192d1` (pagamentos, caixa, pedidos) e `4199a0e7` (auth). Antes deles, `b9cbba7e` corrige um defeito que a conversão achou (§4).

| contrato | destino | mutantes (teste novo) | contrato antigo no mesmo mutante |
|---|---|---|---|
| `waiter-checkout-safety-contract` (removido, 6 casos) | +8 casos em `waiter-checkout-receipt.behavior` (o `WaiterCheckout` montado) | WC1–WC5, WC3b: 6/6 mortos | WC1 vivo, WC2 vivo, WC5 morto |
| `kds-undo-contract` (removido, 4 casos) | +3 casos em `kds-card-props.behavior` (Section, Board e card reais) | K1–K6: 6/6 mortos; rename inofensivo `pendingCount`→`pendingCountRef`: verde | K1, K2, K3, K4, K6 vivos; o rename **reprova** o contrato |
| `cash-blind-count-contract` (removido, 4 casos) | `cash-blind-count.behavior` (novo, `CloseCashDialog` real, 5 casos) | CB1–CB7: 7/7 mortos; rename `revealed`→`isRevealed`: verde | CB1–CB6 mortos (são as âncoras do regex), CB7 vivo; o rename reprova 3 casos |
| `menu/order-transaction-contract` (removido, 1 caso) | já coberto por `checkout-dispatch.behavior` (executa o `sendFrozen` real) | MT1, MT2 mortos lá | mortos |
| `refund-provider-contract` (11 → 5 casos) | `provider-refund.behavior` (novo, 8 casos: painel real + `api.ts` real com `fetch` trocado); o contrato fica só com o cruzamento tela × servidor, por conjuntos | R1–R16: 16/16 mortos; reordenar a lista do servidor e acentuar a mensagem (D2-refactor): verdes | R3 e R10 vivos |
| `http-error-boundary-contract` (3 → 2 casos) | o caso Accept/Content-Type foi para `provider-refund.behavior` | R9 morto | morto |
| `support-session-contract` (3 → 3 casos, um trocado) | +2 casos em `auth-session-restore.behavior` (`AuthProvider` real) | S1, S3, S4 mortos | S3 vivo |

Mutantes da fase 2 (o que cada um faz no código de produção):

| id | arquivo | mutação |
|---|---|---|
| WC1 | `waiter/routes/WaiterCheckout.tsx` | `hasPaymentHistory`: `\|\|` → `&&` (divisão reabre depois de pagamento parcial; o bug do §7 da classificação) |
| WC2 | idem | divisão por item manda `quantity: 1` em toda linha |
| WC3 / WC3b | idem | demo deixa de curto-circuitar o fechamento / o pagamento |
| WC4 | idem | `aria-checked` fixo em `false` nos métodos |
| WC5 | idem | recibo usa o valor local em vez do aplicado/troco gravados pelo servidor |
| K1 | `kds/KdsSection.tsx` | `beforeunload` sem `preventDefault`/`returnValue` (o bug do §7) |
| K2 | `kds/KdsBoard.tsx` | o pendente deixa de ser gravado no storage |
| K3 | idem | restauração descarta a conclusão vencida dentro da carência |
| K4 | idem | baseline de chegada ancorado em fila não autoritativa |
| K5 | `kds/KdsTicketCard.tsx` | card pendente perde `is-pending` |
| K6 | `kds/KdsBoard.tsx` | board informa 0 pendentes à Section |
| CB1–CB6 | `components/cash/CashDialogs.tsx` | esperado antes de revelar; contado editável; Enter fecha; fechar sem contagem; conta pendente não segura; confirmar sem valor |
| CB7 | idem | o esperado vaza na dica da conferência cega (fora do bloco que o contrato recortava) |
| MT1 / MT2 | `apps/menu/src/App.tsx` | falha da gravação durável não segura o POST / resultado da gravação ignorado |
| R1–R3 | `components/billing/BillDetailPanel.tsx` | estorno oferecido a provedor sem integração / a cobrança `PENDING` / a estorno em andamento |
| R4–R7, R10 | idem | confirmar sem motivo; sem trava de duplo clique; erro genérico; sucesso não recarrega; botão sem permissão |
| R8, R9 | `lib/api.ts` | cliente manda valor no estorno; GET passa a declarar Content-Type |
| R11–R14 | servidor (`payment-charges.service`, `refund-intent.service`, `payments.controller`) | lista de provedores, estados, marcador e permissão mudam só de um lado |
| R15, R16 | `components/billing/BillAdjustmentsPanel.tsx` | volta o defeito do §4 / estorno manual externo sem NSU |
| S1, S3, S4 | `auth/auth-context.tsx` | logout ignora o suporte; o caminho do suporte também revoga o ator; não relê o ator |

Mantidos, com motivo (críticos da lista de conversão que não saíram nesta rodada): `menu/pix-resume-contract` (a regra mora num `.then` de componente da vitrine; convertê-la pede extrair uma função em `apps/menu/src`, fora do escopo desta rodada); `estorno-morto-tem-botao` (dois casos são cruzamento cliente × servidor; os de tela pedem montar o `AlertsCenter`); `billing-outstanding-contract` (as proibições "não derivar da lista" não têm forma comportamental fiel; a ordem da rota no controller é invariante do servidor); os demais 25 críticos (`operational-rbac`, `waiter-amount-authority`, `mfa-panel`, `order-alarm`, `point-terminal-*`, `reports-payment-methods`, `settlement-reconciliation-panel`, …) seguem na fila de conversão com o mesmo critério.

### Fase 3 — casos (`df2a769b`), com o conserto `cc16326f`

- **Teste global de chaves** `apps/web/src/lib/i18n-static-keys.contract.test.mjs`: toda chamada estática `t("a.b.c")` sem texto padrão resolve para texto em pt-BR e en-US pelo caminho real (núcleo + todas as partes). Na árvore integrada ele achou **52 chaves cruas** (corrigidas em `cc16326f`, §4) e mata I1–I4. I1 devolve o bloco `settlement` para `admin` — o defeito original — e o contrato do próprio painel (`settlement-reconciliation-panel-contract`, que procurava cada nome no arquivo) **passa** com ele.
- Catraca exata das 22 chamadas com texto padrão cuja chave não existe (o operador vê o padrão em português em qualquer idioma): `floor.editorShell.*` (15), `shell.search.*` (4), `alerts.center.noPermission`, `brain.chat.dockAria`, `remoteData.authorityRequired`.
- **Medidor de contraste único** `apps/web/src/lib/testing/contrast-meter.mjs` (−279 linhas copiadas em `catalog-publication-contrast`, `personal-data-contrast`, `platform-console-contrast`; os mesmos 31 casos) e `contrast-meter.test.mjs` contra pares de referência da WCAG. CT1 (medidor que soma 3 a todo ratio) **sobrevivia às três cópias** e agora morre; CT2 (medidor ignora o pino escuro do shell) morre.
- `admin-users-roles-honesty-contract`: sai a lista de 21 nomes procurados como texto (todas pedidas por `t()` estático, agora provadas pelo caminho); fica a proibição de frase.
- Os três testes "por recorte" do plano ficaram: o do preload do desktop executa o arquivo inteiro num `vm` com o `electron` falso (é o jeito certo de rodar um preload); `orders-period-range.behavior` extrai a função pela AST, por nome; `rail-tooltip-contract` pediria montar o `AppShell` inteiro.
- Os ~100 casos de "chave existe nos dois catálogos" restantes só saem quando cada chave listada for pedida por `t()` estático: vários conferem chaves montadas em tempo de execução, que a varredura global não vê (ex.: `honest-error-surfaces`, `estorno-morto-tem-botao`).

### Fase 5 — sobreviventes da mutação (`c5b288fe`)

| id | mutante | teste que mata | resultado |
|---|---|---|---|
| B5 | `bills.service.reversePayment`: saldo reversível ignora estornos anteriores | `bills.service.spec`: segundo estorno acima do saldo recusado; saldo exato passa | morto |
| O1 | `orders.service.createSentForSession`: subtotal sem a quantidade | `orders.service.spec`: subtotal gravado e entregue ao `extend` | morto |
| O2 | `orders.service.recalculateBill`: `paid < total` → `<=` | `orders.service.spec`: pago == total vira `PAID` | morto |
| B4 | `bill-financial-floor`: piso aceita 1 centavo abaixo | `bill-financial-floor.spec` | morto |
| C2 | `cash-custody`: aceita valor zero | `cash-custody.spec` (novo) | morto |
| W2 | `table-action.utils.getRemainingCents` ignora o pago | `table-action-money.test` (novo) | morto |
| W3 | `getOrderTotalCents` sem a quantidade | idem | morto |
| W4 | `PaymentPanel`: parte quitada clicável | `billing-drafts.behavior` (PaymentPanel real) | morto |
| M4 | `cart.validQuantity` até 200 | — | **equivalente**: `sanitizeCartLines` repete o teto de 20; nenhum teste pode matá-lo sozinho |
| M4b / M4+M4b | teto de 200 no `sanitize` / nos dois | `cart.test.ts`: 21 unidades não entram por nenhuma porta | mortos |

Correção ao `mutacao.md`: O1 aparecia como "ninguém mata"; a integração `public-store/tables/table-qr.integration.spec.ts` (fora das pastas da área de pedidos na seleção daquela rodada) exercita `createSentForSession` com quantidade 2 e provavelmente o mataria — não foi reexecutada aqui; o caso unitário novo o mata sem banco.

## 4. Defeitos de produção achados pelos testes novos

1. **`b9cbba7e` — estorno manual de maquininha sem campo de NSU.** `BillAdjustmentsPanel.EXTERNAL_METHODS` (espelho declarado de `bills.service.reversePayment.externallyCaptured`) não tinha `CARD_TERMINAL_CREDIT`/`CARD_TERMINAL_DEBIT`: a tela mandava um estorno que o servidor só podia recusar (400 pedindo o NSU). Achado pelo cruzamento de conjuntos do novo `refund-provider-contract`; R15 reproduz o defeito e é morto pelos dois testes.
2. **`cc16326f` — 52 chaves de tradução cruas.** A conciliação D+1 inteira (`settings.settlement.*`, 49 chaves: o bloco morava em `admin.settlement`), `common.cancel` (StoreMediaField, FeatureFlagsPanel), `floor.hero.avgTicket` (SalonView), `tableOp.header.orders` (TableActionDrawer; a chave existente é `rounds`).

## 5. Comandos e resultados finais

Tudo sob `flock /opt/heavy.lock`, com `PATH=/opt/toolchain/node-v22.23.3-linux-x64/bin:$PATH`. Antes: `45cddb09`. Depois: HEAD com todos os commits deste item. `pnpm build:packages` e `prisma generate` rodaram antes das duas baterias.

| comando | antes | depois |
|---|---|---|
| `cd apps/web && node --test ./src/lib/*.test.mjs` | 4.325/4.325 | 4.324/4.324, 0 falhas |
| `cd apps/menu && node --test ./src/*.test.ts ./src/state/*.test.ts ./src/courier/*.test.ts ./*.test.mjs` | 1.506/1.506 | 1.506/1.506 |
| `node --test scripts/tests/*.test.mjs` | 881 + 1 skip | 901 + 1 skip |
| `cd services/api && jest --config ./test/jest-unit.json --maxWorkers=2` | 10.818 passed | 10.828 passed |
| `node scripts/check-integration-specs-registered.mjs` | exit 0 | exit 0 |
| `node scripts/gate-local.mjs --self-test-plan` | OK, 28 cenários e 3 contratos | idem |
| `pnpm --filter api lint` (lint-budget) | PASS, dívida 880 | PASS, dívida 880 (*) |
| `cd apps/web && node ./scripts/lint-budget.mjs` | exit 1 | exit 1, **mesma saída** (**) |
| `cd apps/web && tsc --noEmit` | exit 0 | exit 0 |

(*) A primeira bateria "depois" pegou o caso O1 novo com um `no-unsafe-assignment` (156 > 155) e uma quebra fora do prettier do eslint. O caso foi ajustado no `9f35b7ed`: lê a chamada tipada e continua matando O1. A reexecução deu PASS 880/880, sem subir teto nenhum.

(**) As únicas mensagens são as anteriores a este item: `react-hooks/exhaustive-deps` 40 > 39 (o outro agente cuida) e os três `react-refresh/only-export-components` de `section-portals.tsx` e `section-resource-owner.tsx`. Nenhum arquivo deste item é `.ts/.tsx` de teste. Os dois `.tsx` de produção tocados (`BillAdjustmentsPanel`, `TableActionDrawer`) não geram aviso.

Mutantes: depois do último commit, os 14 lotes (sem as comparações com contratos que já saíram) foram reexecutados na árvore final. Os 61 registros saíram como esperado: 56 mortos, M4 vivo (equivalente) e 4 refatorações verdes. Todos os arquivos foram restaurados e conferidos com `git status`. Nenhum banco `mawall_test_tc_tv12_*` ficou criado.

## 6. Lista final

- Removidos (10): `apps/web/src/lib/{delivery-map-loading,entregas-memo-estavel.contract,floor-map-performance-contract,fast-refresh-lint-contract,boot-shell-experience-contract,waiter-checkout-safety-contract,kds-undo-contract,cash-blind-count-contract}.test.mjs`, `apps/menu/order-transaction-contract.test.mjs`, `services/api/src/impact/impact-rollup-contract.spec.ts`.
- Convertidos em parte (5): `refund-provider-contract`, `http-error-boundary-contract`, `support-session-contract`, `admin-users-roles-honesty-contract`, e os três de contraste (helpers).
- Adicionados (11 arquivos): `apps/web/src/lib/{legacy-cursor-page,provider-refund.behavior,cash-blind-count.behavior,i18n-static-keys.contract,contrast-meter,table-action-money}.test.mjs`, `apps/web/src/lib/testing/contrast-meter.mjs`, `scripts/tests/{api-test-tooling,bench-heap-reports}.test.mjs`, `services/api/src/cash-registers/cash-custody.spec.ts`; e casos novos em `waiter-checkout-receipt.behavior`, `kds-card-props.behavior`, `auth-session-restore.behavior`, `billing-drafts.behavior`, `bills.service.spec`, `orders.service.spec`, `bill-financial-floor.spec`, `menu/src/state/cart.test.ts`.
- Lint: nenhum teto liberado pelas remoções (os arquivos removidos não tinham achado; API 880/880 antes e depois).

## 7. Commits (sem push)

`56dc24fb` fase 0 · `150bdda0` fase 1 · `b9cbba7e` fix NSU da maquininha · `9e7192d1` fase 2a · `cc16326f` fix das 52 chaves cruas · `df2a769b` fase 3 · `c5b288fe` fase 5 · `4199a0e7` fase 2b · `9f35b7ed` ajuste de lint do caso O1 · e o commit deste arquivo.
