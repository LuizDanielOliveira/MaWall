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

## Fase 2 — continuação (11/10)

Árvore de partida: a branch de integração `permis/great-pasteur-ktpk60` mesclada na worktree (`38e39e5b`). Mesmo método e mesmas regras do §1: o teste novo executa o código real — componente montado no jsdom do harness com o react-query real, módulo puro, ou spec da API com o controller real no Nest e requisição HTTP —, um mutante feito à mão na regra é rodado contra o teste novo **e** contra o contrato antigo ainda intacto, e só depois o contrato sai (ou perde os casos convertidos). Ferramenta: `mut1.mjs` (scratchpad `tv12c/`), um JSON por lote; os registros brutos estão nos `mut-*.log`. O executor ganhou teto de tempo (240 s) e de memória (`--max-old-space-size=1536`) depois do incidente descrito em "Defeito de teste" abaixo.

### Resultado por contrato

| contrato | destino | teste novo: mutantes mortos | contrato antigo no mesmo mutante |
|---|---|---|---|
| `waiter-amount-authority-contract` (removido, 4 casos) | +9 casos em `waiter-checkout-receipt.behavior` (`WaiterCheckout` real; i18next e catálogo reais nos dois idiomas) | WA1–WA14 + WA7b: 13 mortos; WA9, WA11, WA15 equivalentes | 14/16; **vivos WA3 (o próprio defeito de origem) e WA4** |
| `estorno-morto-tem-botao` (removido, 5) | `estorno-morto.behavior` (novo, 8: `AlertsCenter` real + `api.ts` real com `fetch` trocado) | ER1–ER18 + ER1b: 19/19 (ER16/17 pelo `estorno-morto-tem-saida.spec` da API, ER18 pelo `api-routes-exist-contract`) | 10/19 |
| `mfa-panel-contract` (9 → 2) | `mfa-panel.behavior` (novo, 11: `MfaSecurityPanel` real, `ApiError`, tradutor de erro, `Input`/`Button`/`ConfirmDialog` reais) | MF1–MF18 + MF7b: 19/19 | 16/19 |
| `operational-rbac-contract` (3 → 2) | `operational-rbac.behavior` (novo, 6: `section-access` e `getOperationalProfile` reais) | RB1–RB10 + RB1b: 11/11 | 4/11 |
| `trilho-de-pagamento.contract` (removido, 2) | `trilho-de-pagamento.behavior` (novo, 3: catálogo fundido inteiro + `PixChargeButton` real) | TP1–TP5: 5/5 | 2/5 |
| `table-payment-method-labels` (removido, 3) e `overview-payment-methods-contract` (4 → 3) | `payment-method-labels.behavior` (novo, 5: `PaymentPanel` real + os quatro rotuladores reais contra o enum do servidor) | PM1–PM9: 9/9 | 6/9 (somando os dois) |
| `billing-outstanding-contract` (removido, 4) — a rodada anterior o manteve | `billing-outstanding.behavior` (novo, 4: `BillingCenter` real) + `services/api/src/bills/bills.controller.outstanding-route.spec.ts` (novo, 2: controller real no Nest + supertest) | BO1–BO7: 7/7 (BO7 pelo spec da API) | 5/7 |
| `vender-recebe-o-dinheiro.contract` (8 → 2) | +3 casos em `sell-center.behavior` (os outros já estavam lá; as frases são `t()` estáticas cobertas por `i18n-static-keys`) | VR1–VR9: 9/9 | 8/9 |
| `caixa-e-sacola.contract` (5 → 2) | `caixa-avisos.behavior` (novo, 5: `CashCenter` e `StuckChargesSection` reais) | CX1–CX9: 9/9 (CX5 pelo `stuck-refund-review.behavior` que já existia) | 8/9 |
| `order-alarm-contract` (15 → 4) | `chamada-de-pedido.behavior` (novo, 6: `StorefrontAlert` real) + `order-alarm-tabs.behavior` (novo, 5: `order-alarm.ts` real em duas abas de mentira) | OA1–OA20: 20/20 | 11/20 |
| `point-terminal-unpair-contract` (removido, 3) | `point-terminal-unpair.behavior` (novo, 4: `PointTerminalPanel` real) + `payment-terminals.unpair.spec` e `maquininha.adapter-proof.spec` da API, que já existiam | PU1–PU7: 7/7 (PU1–PU4 pelos specs da API) | 6/7 |

Total desta rodada: **131 mutantes**; os testes novos matam **128** e os 3 restantes são equivalentes (nota abaixo); os contratos antigos matavam **90** — 87 dos 128 não equivalentes, e os 3 equivalentes só porque prendiam o texto. Nenhum mutante sobreviveu aos testes novos sem ser equivalente.

O que ficou nos contratos reduzidos é o que o jsdom não mede ou o que só uma integração com banco provaria: regras de folha (`mfa.css`, `storefront-alert.css`, `commerce-v2.css` com `:has()` que falha aberto, a sacola em subgrid, o piso de toque do motivo da carteira), a fiação do `OperationalDashboard` e os botões da Central de Entregas (pedem as telas inteiras montadas), o cruzamento enum do Prisma × tipo `PaymentMethod` × lista da visão geral (o tipo não existe em tempo de execução) e a premissa do servidor de que a venda direta nasce cobrada.

Equivalentes (WaiterCheckout): **WA9** (o `onSuccess` do pagamento sem `setSeededRemaining`) — com recibo na tela o formulário não renderiza (`if (receipt || …) return`), e as duas únicas saídas do recibo (`Continuar recebimento` e a troca de sessão) re-semeiam o campo; **WA11** (mesa nova sem conta não limpa o campo) — sem conta o formulário também não renderiza, e quando a conta chega a decisão de ancoragem semeia por cima; **WA15** (o efeito perde `remaining` nas dependências) — `nextCheckoutAnchor` não faz nada quando só o restante muda. O contrato antigo "matava" os três por prender a forma do texto.

### Mutantes desta rodada

| id | arquivo | mutacao | teste novo | contrato antigo |
|---|---|---|---|---|
| WA1 | `waiter/routes/WaiterCheckout.tsx` | faixa de conta alterada sai do disabled da CTA | morto (waiter-checkout-receipt.behavior) | morto |
| WA2 | `waiter/routes/WaiterCheckout.tsx` | seedAmount nao reancora o restante observado | morto (waiter-checkout-receipt.behavior) | morto |
| WA3 | `waiter/routes/WaiterCheckout.tsx` | o defeito de origem: efeito reescreve o campo a cada mudanca do restante | morto (waiter-checkout-receipt.behavior) | vivo |
| WA4 | `waiter/routes/WaiterCheckout.tsx` | atalho Pagamento total escreve o campo sem reancorar | morto (waiter-checkout-receipt.behavior) | vivo |
| WA5 | `waiter/routes/WaiterCheckout.tsx` | atalho Parcial escreve o campo sem reancorar | morto (waiter-checkout-receipt.behavior) | morto |
| WA6 | `waiter/routes/WaiterCheckout.tsx` | atalhos de troco escrevem o campo sem reancorar | morto (waiter-checkout-receipt.behavior) | morto |
| WA7 | `waiter/routes/WaiterCheckout.tsx` | escolher o quinhao nao re-semeia o campo | morto (waiter-checkout-receipt.behavior) | morto |
| WA7b | `waiter/routes/WaiterCheckout.tsx` | escolher o quinhao nao reancora o restante observado | morto (waiter-checkout-receipt.behavior) | morto |
| WA8 | `waiter/routes/WaiterCheckout.tsx` | Continuar recebimento nao re-semeia | morto (waiter-checkout-receipt.behavior) | morto |
| WA9 | `waiter/routes/WaiterCheckout.tsx` | sucesso do pagamento nao reancora o restante | equivalente (nota abaixo) | morto |
| WA10 | `waiter/routes/WaiterCheckout.tsx` | trocar de mesa nao limpa o recibo | morto (waiter-checkout-receipt.behavior) | morto |
| WA11 | `waiter/routes/WaiterCheckout.tsx` | mesa nova sem conta nao limpa o campo | equivalente (nota abaixo) | morto |
| WA12 | `waiter/routes/WaiterCheckout.tsx` | chegada nao semeia o campo (CTA nasce cinza) | morto (waiter-checkout-receipt.behavior) | morto |
| WA13 | `waiter/routes/WaiterCheckout.tsx` | botao da faixa escreve o novo valor sem reancorar | morto (waiter-checkout-receipt.behavior) | morto |
| WA14 | `i18n/locales/parts/pt-BR.waiter.ts` | pt-BR: a faixa deixa de dizer o novo restante | morto (waiter-checkout-receipt.behavior) | morto |
| WA15 | `waiter/routes/WaiterCheckout.tsx` | efeito de ancoragem perde `remaining` nas deps | equivalente (nota abaixo) | morto |
| ER1 | `components/alerts/AlertsCenter.tsx` | o defeito de origem: onSuccess ignora o corpo e comemora o resolve | morto (estorno-morto.behavior) | morto |
| ER1b | `components/alerts/AlertsCenter.tsx` | serverResolved acredita em qualquer corpo | morto (estorno-morto.behavior) | vivo |
| ER2 | `components/alerts/AlertsCenter.tsx` | encerrar sem devolver deixa de ser destrutivo | morto (estorno-morto.behavior) | morto |
| ER3 | `components/alerts/AlertsCenter.tsx` | confirmacao destrutiva com a cor do botao de salvar | morto (estorno-morto.behavior) | morto |
| ER4 | `components/alerts/AlertsCenter.tsx` | aviso de irreversivel some | morto (estorno-morto.behavior) | vivo |
| ER5 | `components/alerts/AlertsCenter.tsx` | acao usa o id do alerta em vez do RefundIntent | morto (estorno-morto.behavior) | vivo |
| ER6 | `components/alerts/AlertsCenter.tsx` | piso do motivo some da tela | morto (estorno-morto.behavior) | vivo |
| ER7 | `components/alerts/AlertsCenter.tsx` | botoes de dinheiro sem bill.payment.reverse | morto (estorno-morto.behavior) | vivo |
| ER8 | `components/alerts/AlertsCenter.tsx` | redrive e close trocados no mutationFn | morto (estorno-morto.behavior) | vivo |
| ER9 | `components/alerts/AlertsCenter.tsx` | motivo vai sem trim (espacos contam no piso do servidor) | morto (estorno-morto.behavior) | vivo |
| ER10 | `lib/api.ts` | cliente: confirmacao do redrive nao carrega o id | morto (estorno-morto.behavior) | morto |
| ER11 | `lib/api.ts` | cliente: confirmacao do close com prefixo errado | morto (estorno-morto.behavior) | morto |
| ER12 | `lib/api.ts` | cliente: rota do redrive troca de nome | morto (estorno-morto.behavior) | morto |
| ER13 | `lib/api.ts` | cliente: close sem o vocabulario fechado do motivo | morto (estorno-morto.behavior) | vivo |
| ER14 | `i18n/locales/pt-BR.ts` | pt-BR: rotulo de confirmar encerramento some | morto (estorno-morto.behavior) | morto |
| ER15 | `i18n/locales/en-US.ts` | en-US: ajuda do redrive some | morto (estorno-morto.behavior) | vivo |
| ER16 | `api: payments/refund-intent.service.ts` | servidor: confirmacao do redrive sem o id | morto (estorno-morto-tem-saida) | morto |
| ER17 | `api: payments/refund-intent.service.ts` | servidor: confirmacao do close com prefixo trocado | morto (estorno-morto-tem-saida) | morto |
| ER18 | `api: payments/payments.controller.ts` | servidor: rota do redrive troca de nome | morto (api-routes-exist-contract) | morto |
| MF1 | `components/settings/MfaSecurityPanel.tsx` | gerar novos codigos chama o servidor direto, sem confirmar | morto (mfa-panel.behavior) | morto |
| MF2 | `components/settings/MfaSecurityPanel.tsx` | a consequencia diz 0 codigos em vez dos que restam | morto (mfa-panel.behavior) | morto |
| MF3 | `components/settings/MfaSecurityPanel.tsx` | inscricao expirada mantem o passo 2 aberto | morto (mfa-panel.behavior) | morto |
| MF4 | `components/settings/MfaSecurityPanel.tsx` | inscricao expirada mostra a mensagem crua do servidor | morto (mfa-panel.behavior) | vivo |
| MF5 | `components/settings/MfaSecurityPanel.tsx` | inscricao expirada nao rele o estado | morto (mfa-panel.behavior) | morto |
| MF6 | `components/settings/MfaSecurityPanel.tsx` | F5 perde o passo 2 | morto (mfa-panel.behavior) | morto |
| MF7 | `components/settings/MfaSecurityPanel.tsx` | sessao de suporte consulta mesmo assim | morto (mfa-panel.behavior) | morto |
| MF7b | `components/settings/MfaSecurityPanel.tsx` | sessao de suporte cai no painel normal | morto (mfa-panel.behavior) | morto |
| MF8 | `components/settings/MfaSecurityPanel.tsx` | 403 volta a oferecer Tentar novamente | morto (mfa-panel.behavior) | morto |
| MF9 | `components/settings/MfaSecurityPanel.tsx` | zero codigo perde o tom de perigo | morto (mfa-panel.behavior) | morto |
| MF10 | `components/settings/MfaSecurityPanel.tsx` | senha invalida vira alerta solto | morto (mfa-panel.behavior) | morto |
| MF11 | `components/settings/MfaSecurityPanel.tsx` | codigo invalido vira alerta solto | morto (mfa-panel.behavior) | morto |
| MF12 | `components/settings/MfaSecurityPanel.tsx` | o QR passa a ir a um servico externo antes de desenhar | morto (mfa-panel.behavior) | vivo |
| MF13 | `components/settings/MfaSecurityPanel.tsx` | o QR nunca e desenhado (fica carregando) | morto (mfa-panel.behavior) | vivo |
| MF14 | `components/settings/MfaSecurityPanel.tsx` | desativar perde a consequencia dos aparelhos | morto (mfa-panel.behavior) | morto |
| MF15 | `components/settings/MfaSecurityPanel.tsx` | desativar perde o tom de perigo | morto (mfa-panel.behavior) | morto |
| MF16 | `components/settings/MfaSecurityPanel.tsx` | gerar novos codigos perde a ressalva | morto (mfa-panel.behavior) | morto |
| MF17 | `i18n/locales/parts/pt-BR.settings.ts` | pt-BR: a frase dos aparelhos deixa de dizer desconectar | morto (mfa-panel.behavior) | morto |
| MF18 | `i18n/locales/parts/en-US.settings.ts` | en-US: chave do aviso de sessao de suporte some | morto (mfa-panel.behavior) | morto |
| RB1 | `lib/section-access.js` | Salao abre so com o mapa (porta pintada) | morto (operational-rbac.behavior) | morto |
| RB1b | `lib/section-access.js` | Salao vira OR: qualquer uma das duas abre | morto (operational-rbac.behavior) | morto |
| RB2 | `lib/section-access.js` | Entregas passa a pedir report.view | morto (operational-rbac.behavior) | morto |
| RB3 | `lib/section-access.js` | editar o mapa com a permissao de ver | morto (operational-rbac.behavior) | vivo |
| RB4 | `lib/section-access.js` | atribuir entregador com delivery.view | morto (operational-rbac.behavior) | vivo |
| RB5 | `lib/section-access.js` | balcao abre entrega sem delivery.create | morto (operational-rbac.behavior) | vivo |
| RB6 | `pages/operational-shared.ts` | dono recebe o produto inteiro pelo nome do cargo | morto (operational-rbac.behavior) | vivo |
| RB7 | `pages/operational-shared.ts` | garcom com lista fixa de secoes | morto (operational-rbac.behavior) | vivo |
| RB8 | `pages/operational-shared.ts` | cozinha tira secoes que a permissao autoriza | morto (operational-rbac.behavior) | vivo |
| RB9 | `pages/operational-shared.ts` | candidatos ganham Caixa sem permissao | morto (operational-rbac.behavior) | morto |
| RB10 | `pages/operational-shared.ts` | secao inicial nao cai para uma permitida | morto (operational-rbac.behavior) | vivo |
| TP1 | `i18n/locales/pt-BR.ts` | pt-BR: o aviso do Pix volta a mandar configurar o PagSeguro | morto (trilho-de-pagamento.behavior) | morto |
| TP2 | `i18n/locales/en-US.ts` | en-US: o aviso do Pix volta a mandar configurar o PagSeguro | morto (trilho-de-pagamento.behavior) | morto |
| TP3 | `i18n/locales/parts/pt-BR.settings.ts` | pt-BR (parte de ajustes): a conta que recebe vira Cielo | morto (trilho-de-pagamento.behavior) | vivo |
| TP4 | `i18n/locales/parts/en-US.settings.ts` | en-US (parte de ajustes): o vinculo fala de Stone | morto (trilho-de-pagamento.behavior) | vivo |
| TP5 | `components/billing/PixChargeButton.tsx` | o botao de Pix troca o aviso de desligado por erro generico | morto (trilho-de-pagamento.behavior) | vivo |
| PM1 | `components/table-action/PaymentPanel.tsx` | o defeito de origem: a mesa chama o liquidado de Pendente | morto (payment-method-labels.behavior) | morto |
| PM2 | `components/table-action/PaymentPanel.tsx` | Pix online vira botao de registrar a mao | morto (payment-method-labels.behavior) | morto |
| PM3 | `components/table-action/PaymentPanel.tsx` | o botao do Pix da casa grava Pix online | morto (payment-method-labels.behavior) | morto |
| PM4 | `components/billing/billing.utils.ts` | contas: chave do Pix online aponta para frase inexistente | morto (payment-method-labels.behavior) | vivo |
| PM5 | `i18n/locales/pt-BR.ts` | pt-BR: o mapa da interface perde o debito da maquininha do sistema | morto (payment-method-labels.behavior) | vivo |
| PM6 | `components/cash/cash.utils.ts` | caixa: pre-pago do marketplace sem rotulo | morto (payment-method-labels.behavior) | morto |
| PM7 | `components/documents/documents.utils.ts` | documentos: pre-pago do marketplace rotulado como pendente | morto (payment-method-labels.behavior) | morto |
| PM8 | `ui/status.ts` | interface: pre-pago do marketplace sai do mapa | morto (payment-method-labels.behavior) | morto |
| PM9 | `i18n/locales/en-US.ts` | en-US: o mapa da interface perde o pre-pago | morto (payment-method-labels.behavior) | vivo |
| BO1 | `components/billing/BillingCenter.tsx` | o defeito de origem: o topo soma o restante das contas da lista | morto (billing-outstanding.behavior) | morto |
| BO2 | `components/billing/BillingHero.tsx` | contagem de contas vivas perde as parcialmente pagas | morto (billing-outstanding.behavior) | morto |
| BO3 | `components/billing/BillingHero.tsx` | saldo ausente vira zero em vez de dizer que nao veio | morto (billing-outstanding.behavior) | morto |
| BO4 | `components/billing/BillingCenter.tsx` | atualizar rele so a lista, nao o saldo | morto (billing-outstanding.behavior) | vivo |
| BO5 | `lib/api.ts` | cliente pede o saldo em outra rota | morto (billing-outstanding.behavior) | morto |
| BO6 | `components/billing/BillingHero.tsx` | chip das parcialmente pagas conta as abertas | morto (billing-outstanding.behavior) | vivo |
| BO7 | `api: bills/bills.controller.ts` | servidor: `:id` registrado antes de `outstanding` | morto (bills.controller.outstanding-route) | morto |
| VR1 | `components/sell/SellCenter.tsx` | saldo = total do pedido (ignora o que ja foi pago) | morto (sell-center.behavior) | morto |
| VR2 | `components/sell/SellCenter.tsx` | recebe sem o segundo passo (a chave fica presa) | morto (sell-center.behavior) | morto |
| VR3 | `components/sell/SellCenter.tsx` | confirma com corpo sem o motivo da carteira | morto (sell-center.behavior) | morto |
| VR4 | `components/sell/SellCenter.tsx` | balcao oferece cortesia | morto (sell-center.behavior) | morto |
| VR5 | `components/sell/SellCenter.tsx` | formulario de receber sem a permissao do servidor | morto (sell-center.behavior) | vivo |
| VR6 | `components/sell/SellCenter.tsx` | caixa fechado vira erro final, sem a escolha da carteira | morto (sell-center.behavior) | morto |
| VR7 | `components/sell/SellCenter.tsx` | motivo da carteira com 1 letra basta | morto (sell-center.behavior) | morto |
| VR8 | `components/sell/SellCenter.tsx` | a venda seguinte apaga a conta que ainda deve | morto (sell-center.behavior) | morto |
| VR9 | `components/sell/SellCenter.tsx` | a faixa do saldo devedor some da barra de cima | morto (sell-center.behavior) | morto |
| CX1 | `components/reports/GatewayPanel.tsx` | a ficha Tudo ganha a soma das classes | morto (caixa-avisos.behavior) | morto |
| CX2 | `components/reports/GatewayPanel.tsx` | o total por extenso aparece com a resposta anterior (placeholder) | morto (caixa-avisos.behavior) | morto |
| CX3 | `components/reports/GatewayPanel.tsx` | o total de conjunto aparece com uma classe escolhida | morto (caixa-avisos.behavior) | vivo |
| CX4 | `components/reports/GatewayPanel.tsx` | classe vazia diz 'nada preso' | morto (caixa-avisos.behavior) | morto |
| CX6 | `i18n/locales/parts/en-US.reports.ts` | en-US perde a frase da classe vazia | morto (caixa-avisos.behavior) | morto |
| CX7 | `components/cash/CashCenter.tsx` | os avisos aparecem tambem no Historico | morto (caixa-avisos.behavior) | morto |
| CX8 | `components/cash/CashCenter.tsx` | a fila de cobrancas presas sai do grupo e sobe para o topo | morto (caixa-avisos.behavior) | morto |
| CX9 | `components/cash/CashCenter.tsx` | os avisos vem antes do caixa | morto (caixa-avisos.behavior) | morto |
| CX5 | `components/reports/GatewayPanel.tsx` | a resposta anterior vaza entre filiais/sessoes | morto (stuck-refund-review.behavior) | morto |
| OA1 | `features/commerce/StorefrontAlert.tsx` | som bloqueado nao muda o visual | morto (chamada-de-pedido.behavior) | vivo |
| OA2 | `features/commerce/StorefrontAlert.tsx` | som bloqueado nao e dito | morto (chamada-de-pedido.behavior) | vivo |
| OA3 | `features/commerce/StorefrontAlert.tsx` | a marca do iFood ganha do icone de mudo | morto (chamada-de-pedido.behavior) | vivo |
| OA4 | `features/commerce/StorefrontAlert.tsx` | teclado deixa de destravar o audio | morto (chamada-de-pedido.behavior) | vivo |
| OA5 | `features/commerce/StorefrontAlert.tsx` | o destravar sai de dentro do gesto | morto (chamada-de-pedido.behavior) | morto |
| OA6 | `features/commerce/StorefrontAlert.tsx` | destrava uma vez so | morto (chamada-de-pedido.behavior) | vivo |
| OA7 | `features/commerce/StorefrontAlert.tsx` | a chamada nao entra na camada de topo | morto (chamada-de-pedido.behavior) | vivo |
| OA8 | `features/commerce/StorefrontAlert.tsx` | Esc dispensa a chamada | morto (chamada-de-pedido.behavior) | morto |
| OA9 | `features/commerce/StorefrontAlert.tsx` | o nome completo vai para a tela | morto (chamada-de-pedido.behavior) | morto |
| OA10 | `features/commerce/StorefrontAlert.tsx` | o endereco do link vai para a chamada | morto (chamada-de-pedido.behavior) | morto |
| OA11 | `features/commerce/StorefrontAlert.tsx` | o telefone do iFood vai para a chamada no lugar do localizador | morto (chamada-de-pedido.behavior) | morto |
| OA12 | `features/commerce/StorefrontAlert.tsx` | a fila toca o mais novo primeiro | morto (chamada-de-pedido.behavior) | morto |
| OA13 | `features/commerce/StorefrontAlert.tsx` | pedido do iFood aceito pela rota do link | morto (chamada-de-pedido.behavior) | morto |
| OA14 | `features/commerce/StorefrontAlert.tsx` | a chamada do iFood perde a classe propria | morto (chamada-de-pedido.behavior) | morto |
| OA15 | `features/commerce/StorefrontAlert.tsx` | a tela deixa de ficar acesa | morto (chamada-de-pedido.behavior) | vivo |
| OA16 | `features/commerce/order-alarm.ts` | lideranca no localStorage | morto (order-alarm-tabs.behavior) | morto |
| OA17 | `features/commerce/order-alarm.ts` | toda aba se declara lider mesmo com Web Locks | morto (order-alarm-tabs.behavior) | vivo |
| OA18 | `features/commerce/order-alarm.ts` | parar nao avisa as outras abas | morto (order-alarm-tabs.behavior) | vivo |
| OA19 | `features/commerce/order-alarm.ts` | comeca como sirene (sem escalada) | morto (order-alarm-tabs.behavior) | morto |
| OA20 | `features/commerce/order-alarm.ts` | escalada sem teto | morto (order-alarm-tabs.behavior) | morto |
| PU1 | `api: payments/mercadopago-point.client.ts` | adaptador devolve outro modo que nao o autonomo | morto (maquininha.adapter-proof) | morto |
| PU2 | `api: payments/payment-terminals.service.ts` | a linha sai ANTES de o modo voltar | morto (payment-terminals.unpair) | morto |
| PU3 | `api: payments/payment-terminals.service.ts` | provedor recusando tranca a saida (relanca) | morto (payment-terminals.unpair) | morto |
| PU4 | `api: payments/payment-terminals.service.ts` | o desfecho perde o apelido do aparelho | morto (payment-terminals.unpair) | morto |
| PU5 | `components/settings/PointTerminalPanel.tsx` | a tela descarta o desfecho | morto (point-terminal-unpair.behavior) | morto |
| PU6 | `components/settings/PointTerminalPanel.tsx` | falha pintada como sucesso | morto (point-terminal-unpair.behavior) | vivo |
| PU7 | `i18n/locales/parts/pt-BR.settings.ts` | pt-BR: o alarme deixa de dizer qual aparelho | morto (point-terminal-unpair.behavior) | morto |

### Avaliados e mantidos nesta rodada, com motivo

- `delivery-session-boundary.contract`: já interpreta a expressão real da `key` do `RoutesDeliveries` por AST (valores, não forma) e prova sessão/autorização/tenant/filial; convertê-lo pede extrair a chave para um módulo de produção, fora do escopo.
- `channel-acceptance-sla-clock`: **reclassificação** — não é contrato de texto; importa o `orders.utils.ts` real (sem os imports de apresentação) por arquivo temporário e executa os relógios. A cobertura V8 não o enxergou por isso.
- `menu/pix-resume-contract` e `menu/src/paid-seal.behavior.test.ts`: o `apps/menu` não tem harness de DOM; a rodada anterior já registrou que converter pede extrair código de produção da vitrine.
- `golden-money-loop-contract`: são invariantes do servidor (catálogo RBAC, permissão da rota de estorno, transação da divisão, reuso da intenção Pix, reabertura do caixa). A maior parte já é executada por `route-authority-inventory.spec`, `role-negative-authority.spec`, `cash-registers.service.spec` e `payment-charges.service.spec`; a retirada pede um lote de mutantes da API (jest por mutante) e um caso de tela para `canReversePayment` — próximo da fila.
- `identity-action-security-contract`: atravessa web, serviço, migrations e `index.html`; o lock consultivo por usuário×ação não tem spec unitário hoje. Fica na fila.
- Fila (mesmo critério, sem leitura profunda nesta rodada): `point-terminal-panel`, `payment-account-panel`, `settlement-reconciliation-panel`, `reports-payment-methods`, `floor-map-authority-ui`, `shell-auth-visual`, `orders-screen-floors`, `pedidos-cabe-no-dedo`, os `waiter-*` (`backend-concurrency`, `journey-dead-end`, `mobile-operational`, `offline`, `transfer-dialog`), `settings-center`, `overview-honest-sources`, `operational-dialogs`, `realtime-loading`, `loading-performance`, `theme`, `i18n-raw-text`, os de foco/cartão/grupo, os de CSS do Sinapse e do salão 3D, `storefront-store-tokens`, `a-foto-nao-apaga-a-pessoa`, `ai-chat-ux`, `cartao-de-corrida-uma-coluna`, `flat-surface`, `interactive-card-accessibility`, `section-swap-stacking`, `shift-command-styling`, `menu/money-core-build-contract`, `desktop/installer-running-guard` e o `charged-distance-lives-on-the-ticket.spec` da API.

### Defeito de teste achado (não de produto)

Uma asserção `assert.equal(<nó do jsdom>, null)` que falha faz o `assert` montar a mensagem inspecionando a árvore inteira do jsdom: o mutante WA2 levou o processo do teste a **12 GB** de memória em vez de reprovar (e, com o runner sem teto, um mutante seguinte ficou aplicado enquanto outro teste rodava — foi detectado, o arquivo restaurado pelo `git checkout` e o lote inteiro refeito do zero). Corrigido sem mudar o que se afirma: `waiter-checkout-receipt.behavior` ganhou `absent(no)` (compara `no == null`) e `sell-center.behavior` passou a comparar `== null` nas três asserções de nó; o `mut1.mjs` ganhou teto de tempo e memória. Também em `waiter-checkout-receipt.behavior`: `publishBill` passou a esperar o aviso do react-query (`setTimeout(0)`), sem o qual a tela ainda mostrava a conta anterior.

Defeitos de produção: **nenhum** nesta rodada — todos os mutantes partiram do código verde e os testes novos passaram na árvore como estava.

### Números

| medida | antes (`38e39e5b`) | depois |
|---|---|---|
| arquivos de teste versionados (todos) | 1.776 | 1.781 (+10 do web e +1 da API, −6 contratos) |
| linhas nesses arquivos | 638.002 | 640.184 |
| casos estáticos (todos) | 15.868 | 15.880 |
| web `src/lib/*.test.mjs`: arquivos / linhas | 513 / 146.222 | 517 / 148.320 |
| contratos de texto: linhas | — | −1.358 / +82 (comentários dos reduzidos) |
| contratos de texto: casos | — | −50 (21 em 6 removidos, 29 em 6 reduzidos) |
| casos de comportamento executados acrescentados | — | +71 (69 no web, 2 na API) |
| web: casos executados | 4.355 (calculado) | 4.374 (4.373 + 1 skip de `dist` ausente), 0 falhas |
| API unit: suites / casos | 747 / 10.929 (calculado) | 748 / 10.931 |

As linhas sobem pelo mesmo motivo da rodada anterior: um teste que monta a tela é mais longo que um regex. O que mudou é o que reprova: nos 131 mutantes, os contratos antigos deixavam viver 41, todos não equivalentes; os testes novos, nenhum.

### Comandos e resultados (sob `flock /opt/heavy.lock`, `PATH=/opt/toolchain/node-v22.23.3-linux-x64/bin:$PATH`, depois de `pnpm install --frozen-lockfile`, `pnpm build:packages` e `prisma generate`)

| comando | resultado |
|---|---|
| `cd apps/web && node --test ./src/lib/*.test.mjs` | 4.374 casos: 4.373 ok, 0 falhas, 1 skip (`dist` ausente, anterior a esta rodada) |
| `cd apps/menu && node --test ./src/*.test.ts ./src/state/*.test.ts ./src/courier/*.test.ts ./*.test.mjs` | 1.506 casos: 1.497 ok, 0 falhas, 9 skips (`dist` ausente) |
| `node --test scripts/tests/*.test.mjs` | 918 casos: 917 ok, 0 falhas, 1 skip |
| `cd services/api && jest --config ./test/jest-unit.json --maxWorkers=2` | 748 suites, 10.931 casos, 0 falhas |
| `pnpm --filter api lint` (lint-budget) | PASS, dívida 879 — nenhum teto mudou; o spec novo não gera diagnóstico |
| `cd apps/web && node ./scripts/lint-budget.mjs` | PASS (`exhaustive-deps` 39/39); o lint do web só vê `.ts/.tsx`, então as remoções de `.mjs` não liberam teto |
| `node scripts/check-integration-specs-registered.mjs` | OK — 897 specs, todos numa suíte viva |
| `node scripts/gate-local.mjs --self-test-plan` | OK, 28 cenários e 3 contratos |

Mutantes na árvore final: os 131 foram rodados de novo contra os testes novos depois do último commit (`final-mut-web.log`, `final-mut-api.log`): 128 mortos, os 3 equivalentes (WA9, WA11, WA15) vivos como esperado, 131/131 com o teste verde antes do mutante. Todos os arquivos restaurados e conferidos com `git status`.

Não tocados: integração/e2e, specs de congelamento, testes de governança do gate, código de produção do `apps/menu`, budgets/baselines/oráculos. Única mudança fora de teste: o comentário de `components/billing/bill-queue.ts` passa a citar o teste novo do saldo.

### Commits (sem push)

`48a2019d` valor do garçom e estorno morto · `4d6bff75` MFA e RBAC operacional · `8c74fd57` rótulos de pagamento e trilho · `55905a8e` saldo em aberto (web + API) · `0878b27d` Vender recebe e avisos do Caixa · `28e2a4fb` chamada de pedido e alarme entre abas · `4f4edfb5` desemparelhar a maquininha · e o commit deste registro.
