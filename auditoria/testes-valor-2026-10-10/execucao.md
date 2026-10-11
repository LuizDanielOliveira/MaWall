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

## Fase 2 — continuação (11/10), segunda leva

Árvore de partida: `db427a87` (a branch de integração com a primeira leva, o GO formal e o conserto do CLS de `/app/billing`). Mesmo método e mesmas regras do §1 e da primeira leva: o teste novo executa o código real — componente montado no jsdom do harness com o react-query real, módulo puro, a config do Vite carregada pelo próprio Vite, ou spec da API com o serviço real —, cada mutante feito à mão é rodado contra o teste novo **e** contra o contrato antigo ainda intacto, e só depois o contrato sai ou perde os casos convertidos. A fila foi tomada por risco: primeiro o dinheiro e a identidade (`golden-money-loop`, `identity-action-security`), depois os painéis de recebimento, o garçom, o tempo real e o resto. Ferramenta: a mesma `mut1.mjs` (teto de 240 s e de 1,5 GB por execução), um JSON por lote; registros brutos nos `mut-*.log` do scratchpad. Mutantes do kernel offline reconstroem o `dist` do pacote antes de cada execução, e cada lote com eles termina com o `dist` reconstruído limpo.

Onde o teste de comportamento que já existia talvez cobrisse a regra, o lote começou por um **mapa de lacunas**: os mutantes rodados primeiro só contra os testes de comportamento existentes. Foi assim no tema (TH9–TH11 vivos), na Central de Entregas (7 de 8 vivos contra 82 casos que já montavam a tela) e no carregamento (os 11 vivos contra 111 casos). Os testes novos foram escritos para fechar exatamente essas lacunas.

### Resultado por contrato

| contrato | destino | teste novo: mutantes mortos | contrato antigo no mesmo mutante |
|---|---|---|---|
| `golden-money-loop-contract` (removido, 4 casos) | `golden-money-loop.behavior` (novo: `BillSplitPanel`, `BillingCenter` e `api.ts` com o módulo de idempotência reais) + 1 caso em `payment-charges.service.spec` (a ordem trava → busca); o servidor já era executado em `role-negative-authority`, `route-authority-inventory`, `bills.service`, `payment-charges.service`, `pagseguro-pix.contract` e `cash-registers.service` | GM1–GM22: 21; GM20 equivalente | 12 |
| `identity-action-security-contract` (6 → 2) | `identity-action-security.behavior` (4, `SetPasswordPage` real), `platform-one-time-links.behavior` (1, toda `mutationFn`/`queryFn` executada) + 1 caso em `identity-action.service.spec` (a chave do lock consultivo) | IA1–IA23: 23 | 9 |
| `point-terminal-panel-contract` (7 → 1) | `point-terminal-panel.behavior` (12) + 3 casos em `payment-terminals.reconcile.spec` | PT1–PT35: 35 | 24 |
| `payment-account-panel-contract` (8 → 1) | `payment-account-panel.behavior` (14) + 1 caso em `mercadopago-oauth.service.spec` | PA1–PA29: 29 | 16 |
| `settlement-reconciliation-panel-contract` (11 → 2) | `settlement-reconciliation-panel.behavior` (11) + 1 caso no spec do parser | SR1–SR33: 33 | 23 |
| `reports-payment-methods-contract` (3 → 1) | `reports-payment-methods.behavior` (2, pt-BR e en-US) | RP1–RP10: 10 | 6 |
| `floor-map-authority-ui-contract` (4 → 4, menores) | `floor-map-authority-ui.behavior` (12) | FM1–FM14: 14 | 6 |
| `shell-auth-visual-contract` (6 → 5) | `body-scroll-lock.behavior` (3) + 1 caso em `modules-open-intent.behavior` | SA1–SA13: 13 | 6 |
| `waiter-backend-concurrency-contract` (removido, 8) | `services/api/src/orders/orders-table-flow-locks.spec.ts` (novo, 20) + casos em `bills.service.spec` e `waiter-checkout-receipt.behavior` | WB1–WB30: 30 | 20 |
| `waiter-transfer-dialog-contract` (2 → 1) | `waiter-transfer-dialog.behavior` (1) | TD1–TD8: 8 | 7 |
| `floor-operations-contract` (4 → 3) | casos em `table-sessions.service.spec` | FO1–FO5: 5 | 5 |
| `waiter-journey-dead-end-contract` (removido, 14) | `waiter-order-journey.behavior` (7), `waiter-checkout-journey.behavior` (5), `waiter-journey-detail.behavior` (7), `waiter-sessionless-table` (5), `waiter-tables-empty.behavior` (3) | WJ1–WJ35: 32; WJ26, WJ30 e WJ35 equivalentes | 31 |
| `charged-distance-lives-on-the-ticket.spec` (API, 5 → 2) | `dispatch-writes-charged-distance.spec` (novo, 3) + `courier-queue-order.spec` e `public-order-inbox-delivery-run.spec`, que já existiam | CD1–CD7: 7 | 6 |
| `menu/money-core-build-contract` (removido, 3) | `menu/money-core-build.behavior` (4: o Vite carrega as duas configs nos dois comandos) | MC1–MC6: 6; MC7 (refatoração) verde | 6, e reprovava MC7 |
| `operational-dialogs-contract` (7, menores) | `dialog-lifecycle.behavior` (5) | OD1–OD9: 9 | 5 |
| `realtime-loading-contract` (5 → 2) | `realtime-transport-lifecycle.behavior` (5) + `realtime-resync-bundle.behavior` (3) | RL1–RL16: 14; RL4 e RL5 equivalentes | 12 |
| `waiter-offline-contract` (26 → 5) | `waiter-shell-offline.behavior` (11), `waiter-order-offline.behavior` (4), `waiter-offline-adapter.behavior` (5, o kernel real), casos em `waiter-journey-detail.behavior`, 2 casos reforçados em `packages/offline-sync/src/index.test.mjs` e +2 em `desktop-print-confirmation` | WO (60 mutantes): 59; WO8 equivalente | 53 |
| `waiter-mobile-operational-contract` (13 → 1, a governança do gate de navegador) | `waiter-operational-states` (3), `waiter-floor-filters.behavior` (3) + casos em `waiter-checkout-journey` e `waiter-order-journey` | WM1–WM23: 23 | 17 |
| `theme-contract` (9 → 5) | `theme-boot-and-portals.behavior` (3: o `main.tsx` real e os portais do `Toast`/`Modal`) + os testes de tema que já existiam | TH1–TH11: 11 | 7 |
| `i18n-raw-text-contract` (4 → 2) | `estoque-perda-com-motivo.behavior` (4), 1 caso em `address-precision.behavior`, `address-candidates-estimated-fee.spec` (novo, 2) | IR1–IR5: 5 | 3 |
| `ai-chat-ux-contract` (3 → 2) | `brain-chat-ux.behavior` (5) | AC1–AC14: 14 | 7 |
| `settings-center-contract` (12 → 3) | `settings-center.behavior` (14) | SC1–SC25: 25 | 19 |
| `overview-honest-sources-contract` (8 → 4) | `overview-honest-sources.behavior` (8) | OH1–OH18: 18 | 14 |
| `o-clique-no-card-responde.contract` (removido, 3) e `a-foto-nao-apaga-a-pessoa.contract` (4 → 1) | `o-cartao-e-a-ficha.behavior` (4, a Central montada) + `courier-photo-preview.behavior` (1) | AF1–AF5 e OC1–OC8: 13 | 8 — e o defeito abaixo, que eles deixavam passar |
| `loading-performance-contract` (6 → 4) | `loading-performance.behavior` (5) + `shell-palette-intent.behavior` (3) | LP1–LP14: 13; LP10 equivalente | 11 |
| `interactive-card-accessibility` (3 → 2) | `interactive-card-triggers.behavior` (3) | IC1–IC4 e PB1–PB3: 7 | 4 |
| `flat-surface-contract` (3, um reduzido) | `waiter-app-scope.behavior` (2) + 1 asserção em `waiter-shell-offline.behavior` | FS1–FS3: 3 | 3 |
| `sinapse-chat-css-contract` (10, dois reduzidos) | 1 caso em `brain-chat-ux.behavior`; a medida da barra já era executada em `shell-topbar-scope.behavior` | CH1–CH5: 5 | 3 |

Total desta leva: **494 mutantes**. Os testes novos matam **485**; os 9 restantes são 8 equivalentes e 1 refatoração inofensiva (nota abaixo). Os contratos antigos matavam **344** — 336 dos 485 não equivalentes, mais 8 dos 9 só porque prendiam o texto. Ou seja: nos mutantes que mudam o comportamento, os contratos antigos deixavam viver **149**; os testes novos, nenhum.

Os contratos que ficaram reduzidos guardam o que o jsdom não mede ou o que pediria montar uma tela inteira para afirmar uma ligação: folhas (tokens, alturas, container queries, anéis de foco, `object-fit`), a fiação do `OperationalDashboard` (rascunho de configurações por escopo, `beforeunload`, as fontes da Visão geral), a costura do editor e do salão 3D, a ordem dos scripts do `index.html`, a política do Workbox no `vite.config.ts`, o SQL das migrações e a meta de referrer, o cruzamento enum × tipo × barras dos relatórios, e a governança do gate de navegador (não tocada).

Equivalentes (os testes novos não os matam e não deveriam):

- **GM20** (reabrir o caixa sem reler o estado dentro da transação): o enum só tem `OPEN` e `CLOSED`, e a guarda "já existe caixa aberto" recusa a segunda reabertura do mesmo jeito.
- **WJ26** (o teto sem parte ignora o não alocado), **WJ30** (sessão órfã oferece recuperar — o ramo `stuckSession` é inalcançável com o resolvedor atual) e **WJ35** (o chip de limpar só difere em carregando/erro, que são telas próprias).
- **RL4** e **RL5** (cancelamento do socket depois do logout e antes do connect): camadas redundantes — não há `await` entre o portão de sessão e o `io()`, e o timer do connect é limpo no mesmo cleanup que zera o socket.
- **WO8** (retry agendado sob outra identidade): o repetir drena `context.scope`, que já é a identidade consistente da fila.
- **LP10** (o `refetchInterval` da gaveta de autonomia sem a condição): a consulta já é desligada pelo `enabled` da gaveta, e o `@tanstack/query-core` 5.102.8 não agenda intervalo de consulta desligada (`#shouldScheduleTimer`).
- **MC7** não é equivalente, é o contrário: a mesma condição do alias escrita de outro jeito. O teste novo continua verde; o contrato antigo reprovava — um falso alarme.

### Defeitos de produção achados pelos testes novos (commits próprios)

1. **`417de693` — a recusa que a tela da mesa formula não chegava ao garçom.** Finalizar uma mesa cuja conta, relida do servidor, ainda tinha valor em aberto mostrava "Não foi possível finalizar a mesa" em vez de "a conta ainda tem valor em aberto": `mutationError` só repassava a mensagem de `ApiError`, e as recusas locais (conta em aberto, rascunho, mesa sem sessão, nenhum ticket pronto, demonstração) eram `Error` comum. Agora são `WaiterRefusal`. Prova: `waiter-journey-detail.behavior` reprovava antes do conserto.
2. **`f854db63` — clicar no valor do cartão da fila de entregas não selecionava o cartão.** O conserto de 18/09 ("eu fico clicando no card e nada muda") trocou a parada incondicional do `.rd-row-actions` por `paraSoNoBotao`, que procura algo interativo com `closest('button, a, …, [role="button"]')` — mas o próprio cartão é `role="button"`, então, subindo do texto do valor, o `closest` chegava nele e a parada voltava a valer para todo clique. O contrato de texto passava verde com o defeito (conferia as palavras do seletor, não o caminho do evento). Agora a parada só vale quando o elemento interativo mora dentro do contêiner. Prova: o primeiro caso de `o-cartao-e-a-ficha.behavior` reprovava antes do conserto; o mutante OC6 (o guarda de antes) morre no teste novo e vive no contrato antigo.

### Defeitos de teste achados (não de produto)

- **O assert que inspeciona a árvore do jsdom** (o mesmo da primeira leva) voltou em testes novos desta leva: `assert.equal` com um nó do DOM de um lado, quando falha, estoura o teto de memória em vez de reprovar. Nos mutantes isso apareceu como "o arquivo inteiro falhou" (AC4, SC23, WM21, AF4) — o mutante morria, mas sem dizer qual caso o pegou. `69fad39f` e os commits de SC e DL trocam essas comparações por `assert.ok(a === b)` / `assert.ok(x == null)` com a mesma mensagem.
- **Toque num produto ainda desabilitado** (`waiter-order-journey`): o detalhe da mesa ainda carregava e o clique caía num botão `disabled`; virou espera pelo botão habilitado. Era a causa dos "teste limpo reprovou" (CLEAN-FAIL) nos lotes WM e WO2, que foram refeitos.
- **Fixture que não terminava** (`settings-center.behavior`): sem `gcTime: Infinity` também nas mutações, o react-query deixava um timer vivo e o processo esperava até o teto.

### Avaliados e mantidos nesta leva, com motivo

- `orders-screen-floors-contract`, `pedidos-cabe-no-dedo.contract`, `o-foco-e-um-anel-so.contract`, `o-grupo-tem-fio-e-o-vazio-tem-forma.contract` (lê também o portão de design), `storefront-store-tokens.test`, `section-swap-stacking-contract`, `shift-command-styling-contract`, `cartao-de-corrida-uma-coluna.contract`: são regras de folha — alturas e pisos, anéis de foco, tokens espelhados, contexto de empilhamento, ordem de import das folhas. O jsdom não aplica cascata nem layout; onde leem TSX, é só para ligar a classe à regra.
- `o-foco-e-um-anel-so-em-pedidos-vender-e-conta.contract`: o próprio teste é um motor de cascata (especificidade, camada, `!important`, `@media`) que roda sobre as folhas reais; o TSX só confere que a árvore modelada é a que a tela desenha. Já é execução — de CSS, que o jsdom não faz.
- `salao-3d-custo-por-quadro.contract`: as decisões são props de WebGL/react-three-fiber (sem refração, `regress` no `OrbitControls`, `AdaptiveDpr`, sombra 2048) medidas no showroom com WebGL por software; o jsdom não tem contexto WebGL.
- `desktop/test/installer-running-guard.test.cjs`: **reclassificação** — não é contrato de texto; interpreta os guards reais do `installer.nsh` numa gramática fechada e executa os caminhos.
- `sinapse-chat-css-contract`: reduzido só na parte de TypeScript (acima); o resto é folha.
- `interactive-card-accessibility`: ficam os cartões das reservas (as frases dos gatilhos são texto cru no componente, contado pelo portão de i18n; prová-los montados pede a central de reservas inteira) e o anel de foco.
- `i18n-raw-text-contract`: ficam as ações das reservas (a função não é exportada) e o portão de i18n (governança).
- Da primeira leva, sem mudança: `delivery-session-boundary`, `channel-acceptance-sla-clock`, `menu/pix-resume-contract` e `menu/src/paid-seal.behavior`.

Com isso a fila "converter" está vazia: o que sobrou dela é a lista acima, mantida com motivo.

Correção de registro: a mensagem do commit `0d04cef7` (chat da Sinapse) diz que o contrato antigo matava 6 dos 14 mutantes; foram 7 (AC3, AC5–AC9 e AC14). A tabela abaixo é a fonte.

### Mutantes desta leva

| id | arquivo | mutação | teste novo | contrato antigo |
|---|---|---|---|---|
| GM1 | `components/billing/BillSplitPanel.tsx` | divisao por item some do seletor | morto | morto |
| GM2 | `components/billing/BillSplitPanel.tsx` | grupo da divisao por item manda o nome do item em vez do id | morto | morto |
| GM3 | `components/billing/BillSplitPanel.tsx` | divisao por item aceita pessoa sem nada | morto | vivo |
| GM4 | `components/billing/BillSplitPanel.tsx` | divisao por item incompleta sai da tela | morto | vivo |
| GM5 | `components/billing/BillSplitPanel.tsx` | so pagamento com valor trava a redivisao | morto | vivo |
| GM6 | `components/billing/BillingCenter.tsx` | a Conta oferece estorno a quem registra pagamento | morto | morto |
| GM7 | `lib/api.ts` | Pix integrado sorteia chave nova a cada toque | morto | vivo |
| GM8 | `lib/api.ts` | a intencao do Pix esquece o valor (outro valor reusa a chave) | morto | vivo |
| GM9 | `lib/api.ts` | a chave do Pix nunca e liberada depois do sucesso | morto | vivo |
| GM10 | `api: auth/rbac-catalog.ts` | garcom ganha o estorno no catalogo | morto | morto |
| GM11 | `api: auth/rbac-catalog.ts` | caixa ganha o estorno no catalogo | morto | morto |
| GM12 | `api: auth/rbac-catalog.ts` | gerente perde o estorno | morto | vivo |
| GM13 | `api: bills/bills.controller.ts` | rota de estorno com a chave de registrar | morto | morto |
| GM14 | `api: bills/bills.service.ts` | divisao planejada da conta lida FORA do lock | morto | morto |
| GM15 | `api: payments/payment-charges.service.ts` | Pix nao reusa a intencao ativa | morto | morto |
| GM16 | `api: payments/payment-charges.service.ts` | Pix procura a cobranca ativa sem travar a conta | morto | vivo |
| GM17 | `api: payments/payment-charges.service.ts` | o provedor recebe chave que nao e a da cobranca | morto | vivo |
| GM18 | `api: payments/pagseguro.client.ts` | PagSeguro cria o Pix sem a chave de idempotencia | morto | vivo |
| GM19 | `api: cash-registers/cash-registers.service.ts` | reabrir o caixa sem lock | morto | morto |
| GM20 | `api: cash-registers/cash-registers.service.ts` | reabrir nao rele o estado dentro da transacao | equivalente | morto |
| GM21 | `api: cash-registers/cash-registers.service.ts` | reabrir apaga os movimentos do fechamento | morto | morto |
| GM22 | `api: cash-registers/cash-registers.service.ts` | reabrir grava o contador em vez de somar | morto | morto |
| IA1 | `auth/SetPasswordPage.tsx` | a limpeza da barra preserva o fragmento | morto | vivo |
| IA2 | `auth/SetPasswordPage.tsx` | a limpeza da barra preserva a query (link legado) | morto | vivo |
| IA3 | `auth/SetPasswordPage.tsx` | a limpeza da barra nao acontece | morto | morto |
| IA4 | `auth/SetPasswordPage.tsx` | o segredo so e lido da query (fragmento ignorado) | morto | vivo |
| IA5 | `auth/SetPasswordPage.tsx` | convite de dono nao nasce com a politica privilegiada | morto | vivo |
| IA6 | `auth/SetPasswordPage.tsx` | recusa PRIVILEGED_PASSWORD_WEAK nao abre a lista | morto | vivo |
| IA7 | `auth/SetPasswordPage.tsx` | a nota do que so o servidor confere some | morto | vivo |
| IA8 | `auth/SetPasswordPage.tsx` | a lista avalia sempre como conta comum | morto | vivo |
| IA9 | `lib/privileged-password-policy.js` | o que a tela nao sabe (nome, e-mail) aparece como cumprido | morto | vivo |
| IA10 | `pages/PlatformAccountsPage.tsx` | o link de provisionamento passa por useMutation | morto | morto |
| IA11 | `pages/PlatformAccountsPage.tsx` | o link de recuperacao da plataforma vira useQuery da gaveta | morto | vivo |
| IA12 | `api: auth/identity-action.service.ts` | lock de emissao so por usuario (sem o tipo) | morto | morto |
| IA13 | `api: auth/identity-action.service.ts` | lock de emissao so por tipo (global entre usuarios) | morto | morto |
| IA14 | `api: auth/identity-action.service.ts` | lock tomado depois de revogar | morto | morto |
| IA15 | `api: auth/identity-action.service.ts` | emissao sem lock | morto | morto |
| IA16 | `api: auth/identity-action.service.ts` | recusa da ativacao sem o codigo | morto | vivo |
| IA17 | `api: auth/identity-action.service.ts` | recusa da ativacao sem os requisitos | morto | vivo |
| IA18 | `api: onboarding/onboarding-steps.ts` | fiscal deixa de ser etapa obrigatoria | morto | vivo |
| IA19 | `api: onboarding/onboarding.service.ts` | emissor fiscal declarado implementado | morto | morto |
| IA20 | `api: onboarding/onboarding.service.ts` | emissor e homologacao declarados | morto | morto |
| IA21 | `api: onboarding/onboarding.service.ts` | concluir nao revalida o fiscal | morto | vivo |
| IA22 | `api: onboarding/onboarding.service.ts` | downgrade de etapa preserva a evidencia verificada | morto | morto |
| IA23 | `api: onboarding/onboarding.service.ts` | prontidao confia no required persistido | morto | vivo |
| PT1 | `components/settings/PointTerminalPanel.tsx` | reativar outra maquininha sem confirmar a troca | morto | morto |
| PT2 | `components/settings/PointTerminalPanel.tsx` | parear com uma ativa sem confirmar a troca | morto | morto |
| PT3 | `components/settings/PointTerminalPanel.tsx` | 'manter a atual' confirma a troca | morto | vivo |
| PT4 | `components/settings/PointTerminalPanel.tsx` | a confirmacao nomeia a nova como a que sai | morto | vivo |
| PT5 | `components/settings/PointTerminalPanel.tsx` | a confirmacao de troca nao recebe o foco | morto | vivo |
| PT6 | `components/settings/PointTerminalPanel.tsx` | a parede de release tranca a lista | morto | morto |
| PT7 | `components/settings/PointTerminalPanel.tsx` | a lista e lida antes de a autoridade chegar | morto | morto |
| PT8 | `components/settings/PointTerminalPanel.tsx` | procurar aparece sob a parede | morto | morto |
| PT9 | `components/settings/PointTerminalPanel.tsx` | reativar/ligar modo aparece sob a parede | morto | morto |
| PT10 | `components/settings/PointTerminalPanel.tsx` | a parede pintada como erro | morto | morto |
| PT11 | `components/settings/PointTerminalPanel.tsx` | o subtitulo promete no presente sob a parede | morto | morto |
| PT12 | `components/settings/PointTerminalPanel.tsx` | procurar nao adota o retrato do servidor | morto | morto |
| PT13 | `components/settings/PointTerminalPanel.tsx` | modo autonomo sem botao de saida | morto | morto |
| PT14 | `components/settings/PointTerminalPanel.tsx` | apelido aceita 60 | morto | morto |
| PT15 | `components/settings/PointTerminalPanel.tsx` | a busca vazia nao tem como fechar | morto | vivo |
| PT16 | `components/settings/PointTerminalPanel.tsx` | Aparelho declarado dentro do painel (identidade nova a cada render) | morto | vivo |
| PT17 | `components/settings/PointTerminalPanel.tsx` | ListaDeAparelhos declarada dentro do painel | morto | vivo |
| PT18 | `components/settings/PointTerminalPanel.tsx` | confirmacao de desemparelhar nao recebe o foco | morto | morto |
| PT19 | `components/settings/PointTerminalPanel.tsx` | todo radio e tabulavel | morto | morto |
| PT20 | `components/settings/PointTerminalPanel.tsx` | a seta escolhe mas nao leva o foco | morto | vivo |
| PT21 | `components/settings/PointTerminalPanel.tsx` | a seta nao da a volta na lista | morto | vivo |
| PT22 | `components/settings/PointTerminalPanel.tsx` | a dica nao e ligada ao campo | morto | vivo |
| PT23 | `components/settings/PointTerminalPanel.tsx` | o rotulo de progresso aparece em todo aparelho | morto | morto |
| PT24 | `components/settings/PointTerminalPanel.tsx` | os outros aparelhos nao esperam a acao em voo | morto | vivo |
| PT25 | `components/settings/PointTerminalPanel.tsx` | a confirmacao diz 'cancelar' em vez de 'manter pareada' | morto | morto |
| PT26 | `components/settings/PointTerminalPanel.tsx` | o motivo da recusa vira frase generica | morto | vivo |
| PT27 | `i18n/locales/parts/pt-BR.settings.ts` | o rotulo volta a 'vista pela ultima vez' | morto | morto |
| PT28 | `i18n/locales/parts/pt-BR.settings.ts` | a frase do modo autonomo manda ao app do provedor | morto | morto |
| PT29 | `i18n/locales/parts/en-US.settings.ts` | en-US sem a frase do provedor fora do ar | morto | morto |
| PT30 | `api: payments/payment-terminals.service.ts` | discover nao grava o modo real | morto | morto |
| PT31 | `api: payments/payment-terminals.service.ts` | o retrato do discover e lido antes da reconciliacao | morto | morto |
| PT32 | `api: payments/payment-terminals.service.ts` | parear deixa a falha do provedor escapar crua | morto | morto |
| PT33 | `api: payments/payment-terminals.service.ts` | reativar deixa a falha do provedor escapar crua | morto | morto |
| PT34 | `api: payments/payment-terminals.service.ts` | falha de adaptador nao vira o setimo motivo | morto | morto |
| PT35 | `api: payments/payment-terminals.controller.ts` | DTO aceita apelido de 60 | morto | morto |
| PA1 | `components/settings/PaymentAccountPanel.tsx` | cracha de conta de teste fica verde | morto | morto |
| PA2 | `components/settings/PaymentAccountPanel.tsx` | conta de teste com o cracha comum | morto | vivo |
| PA3 | `components/settings/PaymentAccountPanel.tsx` | autorizacao vencida com o cracha verde | morto | vivo |
| PA4 | `components/settings/PaymentAccountPanel.tsx` | vencida so depois de 30 dias | morto | vivo |
| PA5 | `components/settings/PaymentAccountPanel.tsx` | explicacao ignora a conta de teste | morto | vivo |
| PA6 | `components/settings/PaymentAccountPanel.tsx` | Pix desligado na loja nao e dito | morto | morto |
| PA7 | `components/settings/PaymentAccountPanel.tsx` | cartao nao oferecido nao e dito | morto | morto |
| PA8 | `components/settings/PaymentAccountPanel.tsx` | trocar a conta redireciona em um clique | morto | morto |
| PA9 | `components/settings/PaymentAccountPanel.tsx` | a confirmacao de troca nao mostra a conta atual | morto | morto |
| PA10 | `components/settings/PaymentAccountPanel.tsx` | a confirmacao de troca nao recebe o foco | morto | vivo |
| PA11 | `components/settings/PaymentAccountPanel.tsx` | conta suspensa com botao de vincular | morto | morto |
| PA12 | `components/settings/PaymentAccountPanel.tsx` | recusa de suspensa vira frase generica | morto | vivo |
| PA13 | `components/settings/PaymentAccountPanel.tsx` | o ramo de falha de carga engole o retorno do provedor | morto | vivo |
| PA14 | `components/settings/PaymentAccountPanel.tsx` | o retorno 'vinculado' confia na URL | morto | vivo |
| PA15 | `components/settings/PaymentAccountPanel.tsx` | o parametro do provedor fica na URL | morto | vivo |
| PA16 | `components/settings/PaymentAccountPanel.tsx` | a volta do provedor nao reconsulta a maquininha | morto | morto |
| PA17 | `components/settings/PaymentAccountPanel.tsx` | desvincular nao reconsulta a maquininha | morto | morto |
| PA18 | `components/settings/PaymentAccountPanel.tsx` | desvincular nao leva o foco ao motivo | morto | morto |
| PA19 | `components/settings/PaymentAccountPanel.tsx` | aria-controls do desvincular aponta para o nada | morto | morto |
| PA20 | `components/settings/PaymentAccountPanel.tsx` | pendente oferece desvincular | morto | vivo |
| PA21 | `components/settings/PaymentAccountPanel.tsx` | vence hoje sem frase propria | morto | morto |
| PA22 | `components/settings/PaymentAccountPanel.tsx` | cadencia diferente do painel vizinho | morto | morto |
| PA23 | `i18n/locales/parts/pt-BR.settings.ts` | pt-BR: singular igual ao plural | morto | vivo |
| PA24 | `i18n/locales/parts/en-US.settings.ts` | en-US: o aviso de desvincular esquece a maquininha | morto | morto |
| PA25 | `api: payments/mercadopago-oauth.controller.ts` | controller: suspensa sai sem codigo proprio | morto | morto |
| PA26 | `api: payments/mercadopago-oauth.service.ts` | servico: suspensa vincula de novo | morto | morto |
| PA27 | `api: payments/mercadopago-oauth.service.ts` | storefront: Pix ignora a politica da filial | morto | vivo |
| PA28 | `api: payments/mercadopago-oauth.service.ts` | storefront: cartao sem chave publica e oferecido | morto | vivo |
| PA29 | `api: payments/mercadopago-oauth.service.ts` | cancelar pendente apaga linha ja autorizada | morto | morto |
| SR1 | `lib/api.ts` | cliente importa numa rota que o servidor nao tem | morto | morto |
| SR2 | `lib/api.ts` | cliente le os dias numa rota que o servidor nao tem | morto | morto |
| SR3 | `components/settings/SettlementReconciliationPanel.tsx` | o navegador normaliza o fim de linha | morto | vivo |
| SR4 | `components/settings/SettlementReconciliationPanel.tsx` | o hash nao viaja com o corpo | morto | morto |
| SR5 | `components/settings/SettlementReconciliationPanel.tsx` | o hash e do texto aparado | morto | vivo |
| SR6 | `components/settings/SettlementReconciliationPanel.tsx` | o nome vai mesmo fora do formato do DTO | morto | morto |
| SR7 | `components/settings/SettlementReconciliationPanel.tsx` | motivo com piso de 4 | morto | morto |
| SR8 | `components/settings/SettlementReconciliationPanel.tsx` | espacos contam para o piso do motivo | morto | morto |
| SR9 | `components/settings/SettlementReconciliationPanel.tsx` | botao sai sem segundo fator | morto | morto |
| SR10 | `components/settings/SettlementReconciliationPanel.tsx` | bloco de envio para quem so le | morto | morto |
| SR11 | `components/settings/SettlementReconciliationPanel.tsx` | saldo quebrado sem a faixa de aviso | morto | morto |
| SR12 | `components/settings/SettlementReconciliationPanel.tsx` | recasamento dito como duplicata comum | morto | vivo |
| SR13 | `components/settings/SettlementReconciliationPanel.tsx` | colunas ignoradas escondidas | morto | vivo |
| SR14 | `components/settings/SettlementReconciliationPanel.tsx` | estornos de chargeback/saque nao abatem | morto | vivo |
| SR15 | `components/settings/SettlementReconciliationPanel.tsx` | dinheiro pelo toLocaleString do aparelho | morto | morto |
| SR16 | `components/settings/SettlementReconciliationPanel.tsx` | dia sem a ancora do meio-dia | morto | morto |
| SR17 | `components/settings/SettlementReconciliationPanel.tsx` | estorno sem intencao some da coluna | morto | vivo |
| SR18 | `components/settings/SettlementReconciliationPanel.tsx` | coluna que nao fechou sem alerta | morto | vivo |
| SR19 | `components/settings/SettlementReconciliationPanel.tsx` | cadencia diferente dos vizinhos | morto | morto |
| SR20 | `components/settings/SettlementReconciliationPanel.tsx` | importar nao reconsulta a tabela | morto | vivo |
| SR21 | `components/settings/SettlementReconciliationPanel.tsx` | recusa de linha sem o numero | morto | morto |
| SR22 | `components/settings/SettlementReconciliationPanel.tsx` | recusa de linha vira a frase do servidor (com a celula) | morto | vivo |
| SR23 | `components/settings/SettlementReconciliationPanel.tsx` | arquivo em voo sem frase propria | morto | morto |
| SR24 | `i18n/locales/parts/pt-BR.settings.ts` | pt-BR: singular igual ao plural no recasamento | morto | vivo |
| SR25 | `i18n/locales/parts/en-US.settings.ts` | en-US sem a frase do saldo quebrado | morto | morto |
| SR26 | `api: payments/settlement/payment-settlement.controller.ts` | importar sem StepUpGuard | morto | morto |
| SR27 | `api: payments/settlement/payment-settlement.controller.ts` | importar sem teto de 5/min | morto | morto |
| SR28 | `api: payments/settlement/payment-settlement.controller.ts` | importar com settings.view | morto | morto |
| SR29 | `api: payments/settlement/payment-settlement.controller.ts` | rota de dias movida | morto | morto |
| SR30 | `api: payments/settlement/mercadopago-released-money.parser.ts` | a lista fechada passa a ler o nome do pagador | morto | morto |
| SR31 | `api: payments/settlement/mercadopago-released-money.parser.ts` | linha mais longa que o cabecalho e aceita | morto | morto |
| SR32 | `api: payments/settlement/mercadopago-released-money.parser.ts` | campo textual sem teto de 64 | morto | morto |
| SR33 | `api: payments/settlement/mercadopago-released-money.parser.ts` | nome de coluna ignorada sem teto | morto | morto |
| RP1 | `components/reports/ReportsCenter.tsx` | a barra do voucher le o dinheiro | morto | morto |
| RP2 | `components/reports/ReportsCenter.tsx` | a barra do pre-pago de canal some | morto | morto |
| RP3 | `components/reports/ReportsCenter.tsx` | a pendencia vira barra | morto | morto |
| RP4 | `components/reports/ReportsCenter.tsx` | credito e debito da maquininha do sistema numa barra so | morto | vivo |
| RP5 | `components/reports/ReportsCenter.tsx` | Pix online le o Pix externo | morto | morto |
| RP6 | `i18n/locales/parts/en-US.reports.ts` | en-US: credito na maquininha com o rotulo do credito | morto | morto |
| RP7 | `i18n/locales/parts/pt-BR.reports.ts` | pt-BR: sem o rotulo do debito na maquininha | morto | morto |
| RP8 | `api: reports/reports.service.ts` | servidor: cortesia sem linha propria | morto | vivo |
| RP9 | `api: reports/reports.service.ts` | servidor: debito da maquininha do sistema somado ao debito da adquirente | morto | vivo |
| RP10 | `api: reports/reports.service.ts` | servidor: total inclui a pendencia | morto | vivo |
| FM1 | `features/floor/FloorSection.tsx` | a consulta do mapa ativo repete sozinha | morto | vivo |
| FM2 | `features/floor/FloorSection.tsx` | janela de autoridade de 10 min | morto | morto |
| FM3 | `features/floor/FloorSection.tsx` | cadencia de 5 min (maior que a janela) | morto | morto |
| FM4 | `features/floor/FloorSection.tsx` | polling continua com a aba oculta | morto | morto |
| FM5 | `features/floor/FloorSection.tsx` | criar o mapa sem 404 confirmado | morto | vivo |
| FM6 | `features/floor/FloorSection.tsx` | criar o mapa para quem nao edita | morto | vivo |
| FM7 | `features/floor/FloorSection.tsx` | o mapa criado nao entra no cache antes da releitura | morto | morto |
| FM8 | `features/floor/FloorSection.tsx` | o salao recebe uma autoridade inventada | morto | vivo |
| FM9 | `features/floor/FloorSection.tsx` | o editor nao rele pela consulta compartilhada | morto | vivo |
| FM10 | `features/floor/FloorSection.tsx` | o editor recebe o mapa com outra autoridade | morto | vivo |
| FM11 | `components/remote-data/RemoteDataGroup.tsx` | paralelo mostra so a primeira fonte | morto | morto |
| FM12 | `components/remote-data/RemoteDataGroup.tsx` | paralelo: todas as fontes repetem a primeira | morto | vivo |
| FM13 | `components/remote-data/RemoteDataGroup.tsx` | paralelo esconde o conteudo | morto | vivo |
| FM14 | `components/remote-data/RemoteDataGroup.tsx` | aninhado com a ultima fonte por fora | morto | morto |
| SA1 | `ui/dialog-lifecycle.ts` | cada soltura destrava tudo (sem contador) | morto | vivo |
| SA2 | `ui/dialog-lifecycle.ts` | soltar duas vezes conta duas | morto | vivo |
| SA3 | `ui/dialog-lifecycle.ts` | destravar apaga o overflow de antes | morto | morto |
| SA4 | `ui/dialog-lifecycle.ts` | destravar esquece o overscroll de antes | morto | morto |
| SA5 | `ui/dialog-lifecycle.ts` | destravar apaga o padding de antes | morto | morto |
| SA6 | `ui/dialog-lifecycle.ts` | compensa a barra mesmo com a calha reservada | morto | vivo |
| SA7 | `ui/dialog-lifecycle.ts` | a compensacao troca o padding em vez de somar | morto | vivo |
| SA8 | `ui/dialog-lifecycle.ts` | o documento continua dizendo que ha camada aberta | morto | vivo |
| SA9 | `ui/dialog-lifecycle.ts` | cada trava regrava o 'antes' | morto | vivo |
| SA10 | `components/layout/AppShell.tsx` | o flyout nao trava o corpo | morto | morto |
| SA11 | `components/layout/AppShell.tsx` | o flyout trava por fora do registro | morto | morto |
| SA12 | `components/layout/AppShell.tsx` | a central de modulos nao trava o corpo | morto | morto |
| SA13 | `components/layout/AppShell.tsx` | o foco volta antes de o inert sair | morto | vivo |
| WB1 | `api: orders/orders.service.ts` | enviar trava a mesa antes da conta | morto | morto |
| WB2 | `api: orders/orders.service.ts` | enviar sem travar o pedido | morto | vivo |
| WB3 | `api: orders/orders.service.ts` | enviar nao percebe a sessao transferida de mesa | morto | morto |
| WB4 | `api: orders/orders.service.ts` | enviar nao percebe a mesa com outra sessao | morto | morto |
| WB5 | `api: orders/orders.service.ts` | enviar nao rele a sessao aberta sob a trava | morto | morto |
| WB6 | `api: orders/orders.service.ts` | enviar nao rele o rascunho sob a trava | morto | vivo |
| WB7 | `api: orders/orders.service.ts` | criar rascunho trava a mesa antes da conta | morto | morto |
| WB8 | `api: orders/orders.service.ts` | criar rascunho nao rele a sessao aberta | morto | vivo |
| WB9 | `api: orders/orders.service.ts` | criar rascunho ignora o rascunho concorrente | morto | vivo |
| WB10 | `api: orders/orders.service.ts` | mutacao do rascunho sem travar o pedido | morto | vivo |
| WB11 | `api: orders/orders.service.ts` | mutacao do rascunho aceita outra conta | morto | morto |
| WB12 | `api: orders/orders.service.ts` | mutacao do rascunho trava a mesa antes da conta | morto | morto |
| WB13 | `api: orders/orders.service.ts` | adicionar item escreve antes da trava | morto | morto |
| WB14 | `api: orders/orders.service.ts` | editar item rele sem exigir rascunho | morto | morto |
| WB15 | `api: orders/orders.service.ts` | cancelar item sem a trava | morto | vivo |
| WB16 | `api: table-sessions/table-sessions.service.ts` | fechar a sessao sem travar a conta | morto | vivo |
| WB17 | `api: table-sessions/table-sessions.service.ts` | fechar a sessao com rascunho aberto | morto | vivo |
| WB18 | `api: table-sessions/table-sessions.service.ts` | fechar a sessao transferida de mesa | morto | morto |
| WB19 | `api: table-sessions/table-sessions.service.ts` | cancelar a sessao que recebeu pedido no meio | morto | vivo |
| WB20 | `api: table-sessions/table-sessions.service.ts` | juncao trava as mesas antes das contas | morto | morto |
| WB21 | `api: table-sessions/table-sessions.service.ts` | entrega do garcom aceita ticket nao pronto | morto | morto |
| WB22 | `api: kitchen/kitchen.service.ts` | repetir a entrega bate na guarda estrita antes de convergir | morto | morto |
| WB23 | `api: kitchen/kitchen.service.ts` | jaCumprido sempre verdadeiro | morto | morto |
| WB24 | `api: kitchen/kitchen.service.ts` | trava da entrega do garcom sem o escopo da sessao | morto | morto |
| WB25 | `api: bills/bills.service.ts` | retomar ignora a conta fechada no recalculo | morto | morto |
| WB26 | `api: bills/bills.service.ts` | retomar sem travar a mesa | morto | morto |
| WB27 | `api: bills/bills.service.ts` | fechar a conta com a mesa fora de 'aguardando pagamento' | morto | morto |
| WB28 | `api: bills/bills.service.ts` | retomar nao percebe a mesa com outra sessao | morto | morto |
| WB29 | `waiter/routes/WaiterCheckout.tsx` | garcom manda o aplicado em vez do recebido | morto | vivo |
| WB30 | `waiter/routes/WaiterCheckout.tsx` | garcom nao confirma a intencao registrada | morto | morto |
| TD1 | `waiter/routes/WaiterTableDetail.tsx` | a folha nasce dentro da tela (sem portal) | morto | morto |
| TD2 | `waiter/routes/WaiterTableDetail.tsx` | sem o ciclo de dialogo (foco, trava, Escape) | morto | morto |
| TD3 | `waiter/routes/WaiterTableDetail.tsx` | a folha nao e dialogo | morto | morto |
| TD4 | `waiter/routes/WaiterTableDetail.tsx` | a folha nao e modal | morto | morto |
| TD5 | `waiter/routes/WaiterTableDetail.tsx` | o nome do dialogo aponta o texto | morto | morto |
| TD6 | `waiter/routes/WaiterTableDetail.tsx` | o dialogo sem descricao | morto | morto |
| TD7 | `waiter/routes/WaiterTableDetail.tsx` | o ciclo nao recebe o dialogo | morto | morto |
| TD8 | `waiter/routes/WaiterTableDetail.tsx` | mesa ocupada oferecida como destino | morto | vivo |
| FO1 | `api: table-sessions/table-sessions.service.ts` | juncao sem isolamento serializavel | morto | morto |
| FO2 | `api: table-sessions/table-sessions.service.ts` | juncao ignora a divisao | morto | morto |
| FO3 | `api: table-sessions/table-sessions.service.ts` | juncao ignora a cobranca externa | morto | morto |
| FO4 | `api: table-sessions/table-sessions.service.ts` | juncao ignora o pagamento registrado | morto | morto |
| FO5 | `api: table-sessions/table-sessions.controller.ts` | rota de juncao com a chave de transferir | morto | morto |
| WJ1 | `waiter/routes/WaiterOrder.tsx` | o recibo de envio esconde o envio da rodada seguinte | morto | morto |
| WJ2 | `waiter/routes/WaiterOrder.tsx` | rascunho novo nao derruba o recibo antigo | morto | morto |
| WJ3 | `waiter/routes/WaiterOrder.tsx` | recibo enfileirado morre com o rascunho novo | morto | morto |
| WJ4 | `waiter/routes/WaiterOrder.tsx` | carregando vira 'abra a mesa primeiro' | morto | morto |
| WJ5 | `waiter/routes/WaiterOrder.tsx` | falha de leitura vira 'abra a mesa primeiro' | morto | morto |
| WJ6 | `waiter/routes/WaiterTableDetail.tsx` | abrir a mesa semeia so as sessoes (sem OCCUPIED) | morto | morto |
| WJ7 | `waiter/routes/WaiterTableDetail.tsx` | abrir a mesa semeia sem a sessao corrente | morto | morto |
| WJ8 | `waiter/routes/WaiterTableDetail.tsx` | entrega parcial vira falha total | morto | morto |
| WJ9 | `waiter/routes/WaiterTableDetail.tsx` | entrega para no primeiro erro (abandona os seguintes) | morto | vivo |
| WJ10 | `waiter/routes/WaiterTableDetail.tsx` | entrega parcial vira aviso passivo | morto | vivo |
| WJ11 | `waiter/routes/WaiterTableDetail.tsx` | finalizar repete o fechamento de sessao ja fechada | morto | morto |
| WJ12 | `waiter/routes/WaiterTableDetail.tsx` | finalizar decide pela conta em cache | morto | morto |
| WJ13 | `waiter/routes/WaiterTableDetail.tsx` | erro de transferencia vai para a pagina | morto | morto |
| WJ14 | `waiter/routes/WaiterTableDetail.tsx` | trocar de destino mantem o erro anterior | morto | morto |
| WJ15 | `waiter/components/ModifierSheet.tsx` | a folha de complemento nao mostra o erro | morto | morto |
| WJ16 | `waiter/routes/WaiterOrder.tsx` | a folha mostra o erro de qualquer produto | morto | morto |
| WJ17 | `waiter/routes/WaiterOrder.tsx` | produto com grupo obrigatorio vazio abre folha morta | morto | morto |
| WJ18 | `waiter/components/ModifierSheet.tsx` | a folha nao avisa o grupo obrigatorio vazio | morto | morto |
| WJ19 | `waiter/routes/WaiterCheckout.tsx` | checkout trata falha de servidor como sessao sem conta | morto | vivo |
| WJ20 | `waiter/routes/WaiterCheckout.tsx` | checkout sem conta sem voltar | morto | morto |
| WJ21 | `waiter/routes/WaiterCheckout.tsx` | checkout sem conta sem tentar de novo | morto | morto |
| WJ22 | `waiter/routes/WaiterCheckout.tsx` | erro com conta em cache apaga a tela | morto | morto |
| WJ23 | `waiter/routes/WaiterCheckout.tsx` | caixa fechado vira erro final | morto | morto |
| WJ24 | `waiter/routes/WaiterCheckout.tsx` | motivo da carteira com piso de 1 | morto | morto |
| WJ25 | `waiter/routes/WaiterCheckout.tsx` | divisoes pagas travam o excedente | morto | morto |
| WJ26 | `waiter/routes/WaiterCheckout.tsx` | o teto sem parte ignora o nao alocado | equivalente | morto |
| WJ27 | `waiter/routes/WaiterOrder.tsx` | permissao culpada antes da fila de cancelamento | morto | morto |
| WJ28 | `waiter/routes/WaiterOrder.tsx` | carregando ganha faixa de bloqueio | morto | morto |
| WJ29 | `waiter/waiter-data.ts` | chamado em mesa livre manda servir em vez de abrir | morto | morto |
| WJ30 | `waiter/waiter-data.ts` | sessao orfa oferece recuperar (400 garantido) | equivalente | vivo |
| WJ31 | `waiter/waiter-data.ts` | recuperar manda AVAILABLE | morto | morto |
| WJ32 | `waiter/routes/WaiterTableDetail.tsx` | detalhe recupera para AVAILABLE | morto | morto |
| WJ33 | `waiter/routes/WaiterTables.tsx` | busca sem resultado vira filial sem mesa | morto | morto |
| WJ34 | `waiter/routes/WaiterTables.tsx` | filial vazia diz 'tudo em ordem' | morto | morto |
| WJ35 | `waiter/routes/WaiterTables.tsx` | nada sobrou sem filtro e o chip de limpar some | equivalente | morto |
| CD1 | `api: delivery/delivery.service.ts` | despacho sobrescreve a cobrada sempre que mede a ida | morto | morto |
| CD2 | `api: delivery/delivery.service.ts` | despacho grava a perna na coluna cobrada | morto | morto |
| CD3 | `api: delivery/delivery.service.ts` | planejamento recebe a ida da loja em vez da perna | morto | morto |
| CD4 | `api: delivery/delivery.service.ts` | parada sem cotacao recebe a perna (da parada anterior) como cobrada | morto | vivo |
| CD5 | `api: delivery/courier-queue-order.ts` | otimizador da fila escreve a cobrada | morto | morto |
| CD6 | `api: delivery/courier-queue-order.ts` | escrita da fila leva a cobrada junto | morto | morto |
| CD7 | `api: public-store/public-order-inbox.service.ts` | aceite do link nao copia a distancia do ticket | morto | morto |
| MC1 | `menu/vite.config.ts` | alias da fonte vale tambem no dev | morto | morto |
| MC2 | `menu/vite.config.ts` | alias casa subcaminhos do pacote | morto | morto |
| MC3 | `menu/vite.config.ts` | alias aponta o dist CommonJS | morto | morto |
| MC4 | `web/vite.config.ts` | web perde o pre-empacotamento do Money Core | morto | morto |
| MC5 | `menu/vite.config.ts` | loja perde o pre-empacotamento do Money Core | morto | morto |
| MC6 | `web/vite.config.ts` | web volta a carregar commonjsOptions | morto | morto |
| MC7 | `menu/vite.config.ts` | REFATORACAO inofensiva: a condicao do alias escrita de outro jeito | verde (refatoração) | reprovava (falso alarme) |
| OD1 | `ui/dialog-lifecycle.ts` | Escape fecha todas as camadas (sem 'so a de cima') | morto | vivo |
| OD2 | `ui/dialog-lifecycle.ts` | Shift+Tab no primeiro nao da a volta | morto | morto |
| OD3 | `ui/dialog-lifecycle.ts` | botao de details fechado entra no ciclo | morto | morto |
| OD4 | `ui/dialog-lifecycle.ts` | sem fallback: o foco cai no body quando quem abriu sumiu | morto | morto |
| OD5 | `ui/dialog-lifecycle.ts` | o foco nao volta a quem abriu | morto | morto |
| OD6 | `ui/dialog-lifecycle.ts` | foco inicial ignora o alvo marcado | morto | vivo |
| OD7 | `ui/dialog-lifecycle.ts` | Tab no ultimo nao da a volta | morto | vivo |
| OD8 | `ui/dialog-lifecycle.ts` | Escape tratado sobe ate o dialogo antigo da window | morto | morto |
| OD9 | `ui/dialog-lifecycle.ts` | foco que escapa para tras do dialogo fica la | morto | vivo |
| RL1 | `realtime/RealtimeProvider.tsx` | sessao de suporte abre o transporte | morto | morto |
| RL2 | `realtime/RealtimeProvider.tsx` | sem sessao o transporte e criado | morto | morto |
| RL3 | `realtime/RealtimeProvider.tsx` | logout com o import em voo ainda cria o socket | morto | morto |
| RL4 | `realtime/RealtimeProvider.tsx` | socket criado depois do logout nao e desligado na hora | equivalente | morto |
| RL5 | `realtime/RealtimeProvider.tsx` | connect agendado sem conferir o cancelamento | equivalente | morto |
| RL6 | `realtime/RealtimeProvider.tsx` | cleanup nao descarta o socket | morto | morto |
| RL7 | `realtime/RealtimeProvider.tsx` | sem janela de lote: uma invalidacao por evento | morto | morto |
| RL8 | `realtime/RealtimeProvider.tsx` | contexto re-renderiza a cada evento | morto | vivo |
| RL9 | `realtime/RealtimeProvider.tsx` | janela de pintura sem descontar o tempo ja passado | morto | morto |
| RL10 | `realtime/RealtimeProvider.tsx` | queda nao marca ressincronizacao | morto | vivo |
| RL11 | `realtime/RealtimeProvider.tsx` | tentativa de reconexao nao marca ressincronizacao | morto | morto |
| RL12 | `realtime/RealtimeProvider.tsx` | toda confirmacao ressincroniza | morto | morto |
| RL13 | `realtime/realtime-query-router.ts` | ressincronizacao refaz tambem o que ninguem observa | morto | vivo |
| RL14 | `web/vite.config.ts` | chunk do transporte deixa o engine.io de fora | morto | vivo |
| RL15 | `web/vite.config.ts` | chunk do transporte muda de nome | morto | morto |
| RL16 | `web/pwa-policy.mjs` | service worker troca sem esperar o ultimo cliente | morto | morto |
| WO1 | `packages/offline-sync/src/index.ts` | replay manda chave nova | morto | morto |
| WO2 | `packages/offline-sync/src/index.ts` | falha de rede enfileira com chave nova | morto | morto |
| WO3 | `packages/offline-sync/src/index.ts` | item de outra identidade e reenviado | morto | morto |
| WO4 | `packages/offline-sync/src/index.ts` | recusa do servidor entra na fila | morto | morto |
| WO5 | `packages/offline-sync/src/index.ts` | 429 deixa de ser transitorio | morto | morto |
| WO6 | `packages/offline-sync/src/index.ts` | backoff linear | morto | morto |
| WO7 | `packages/offline-sync/src/index.ts` | Retry-After ignorado | morto | morto |
| WO8 | `packages/offline-sync/src/index.ts` | retry agendado dispara sob outra identidade | equivalente | morto |
| WO9 | `packages/offline-sync/src/index.ts` | flush grava a copia calculada antes do await | morto | morto |
| WO10 | `packages/offline-sync/src/index.ts` | 401 descarta como permanente | morto | morto |
| WO11 | `packages/offline-sync/src/index.ts` | payload reprovado nao vai para a quarentena | morto | morto |
| WO12 | `packages/offline-sync/src/index.ts` | aplicacao nao e contada | morto | morto |
| WO13 | `packages/offline-sync/src/index.ts` | relogio no futuro conta como novo | morto | morto |
| WO14 | `packages/offline-sync/src/index.ts` | execute fura a fila com pendencia | morto | morto |
| WO15 | `packages/offline-sync/src/index.ts` | fila sem teto | morto | morto |
| WO16 | `packages/offline-sync/src/index.ts` | dead-letter perde o resumo | morto | morto |
| WO17 | `packages/offline-sync/src/index.ts` | chave do storage sem o usuario | morto | morto |
| WO18 | `packages/offline-sync/src/index.ts` | enqueue fora da trava do escopo | morto | morto |
| WO19 | `packages/offline-sync/src/index.ts` | flush fora da trava de flush | morto | morto |
| WO20 | `packages/offline-sync/src/index.ts` | passada em segundo plano sem catch | morto | morto |
| WO21 | `packages/offline-sync/src/index.ts` | dead-letters lidos antes da fila (contagem nasce desonesta) | morto | morto |
| WO22 | `packages/offline-sync/src/index.ts` | remocao nao gravada nao e lembrada (item aplicado volta) | morto | vivo |
| WO30 | `waiter/offline-queue.ts` | adapter gera a mesma chave para tudo | morto | morto |
| WO31 | `waiter/offline-queue.ts` | chave fisica da fila muda | morto | morto |
| WO32 | `waiter/offline-queue.ts` | chave fisica da dead-letter muda | morto | morto |
| WO33 | `waiter/offline-queue.ts` | 5xx vira erro de rede (entra na fila) | morto | morto |
| WO34 | `waiter/offline-queue.ts` | garcom sem prazo de validade proprio | morto | vivo |
| WO35 | `waiter/offline-queue.ts` | varredura de orfas apaga a fila alheia | morto | morto |
| WO36 | `waiter/offline-queue-schema.ts` | rota de status sem ancora final | morto | morto |
| WO37 | `waiter/offline-queue-schema.ts` | rota de item sem ancora final | morto | morto |
| WO38 | `lib/api.ts` | cabecalho de idempotencia com outro nome | morto | morto |
| WO40 | `waiter/routes/WaiterOrder.tsx` | rascunho novo offline sem explicacao | morto | morto |
| WO41 | `waiter/routes/WaiterOrder.tsx` | delta recalculado sobre o snapshot do servidor | morto | morto |
| WO42 | `waiter/routes/WaiterOrder.tsx` | reload nao recompoe a quantidade da fila | morto | morto |
| WO43 | `waiter/routes/WaiterOrder.tsx` | adicao enfileirada nao e nomeada no toque | morto | morto |
| WO44 | `waiter/routes/WaiterOrder.tsx` | linha otimista da fila nao aparece | morto | morto |
| WO45 | `waiter/routes/WaiterOrder.tsx` | linha enfileirada sem o selo de fila | morto | morto |
| WO46 | `waiter/routes/WaiterOrder.tsx` | rascunho recem-criado deixa de ser alvo | morto | morto |
| WO47 | `waiter/routes/WaiterOrder.tsx` | item enfileirado sem resumo legivel | morto | morto |
| WO50 | `waiter/routes/WaiterTableDetail.tsx` | transferencia enfileirada navega para o destino | morto | vivo |
| WO51 | `waiter/routes/WaiterTableDetail.tsx` | status enfileirado nao e dito | morto | morto |
| WO60 | `waiter/WaiterShell.tsx` | aparelho que nao grava vira 'pendente' | morto | morto |
| WO61 | `waiter/WaiterShell.tsx` | evento offline ignorado | morto | morto |
| WO62 | `waiter/WaiterShell.tsx` | shell nao registra token e identidade para o auto-flush | morto | morto |
| WO63 | `waiter/WaiterShell.tsx` | descarte nao vira estado de falha | morto | morto |
| WO64 | `waiter/WaiterShell.tsx` | dispensar nao limpa o descarte | morto | morto |
| WO65 | `waiter/WaiterShell.tsx` | confirmacao de sincronizado nunca aparece | morto | vivo |
| WO66 | `waiter/WaiterShell.tsx` | falha e conflito oferecem um replay que nao existe | morto | morto |
| WO67 | `waiter/WaiterShell.tsx` | logout nao espera o flush | morto | morto |
| WO68 | `waiter/WaiterShell.tsx` | logout decide pelo render que abriu o menu | morto | morto |
| WO69 | `waiter/WaiterShell.tsx` | logout com pendencia e silencioso | morto | vivo |
| WO70 | `waiter/WaiterShell.tsx` | faixa nao lista o que o servidor recusou | morto | morto |
| WO71 | `waiter/WaiterShell.tsx` | acao velha dita como recusada | morto | vivo |
| WO72 | `waiter/WaiterShell.tsx` | fila de outro operador some da tela | morto | vivo |
| WO80 | `lib/stale-bundle-recovery.ts` | sonda do deploy usa cache | morto | morto |
| WO90 | `components/documents/PrintButton.tsx` | clique em Imprimir carimba | morto | morto |
| WO91 | `components/documents/PrintButton.tsx` | confirmar papel nao grava o carimbo permanente | morto | morto |
| WO92 | `components/documents/PrintButton.tsx` | termica oferecida sem suporte | morto | morto |
| WO93 | `lib/thermal-printer.ts` | identidade ambigua elege a primeira porta | morto | morto |
| WO94 | `components/documents/PrintButton.tsx` | o botao nao entrega o papel do documento | morto | morto |
| WM1 | `waiter/WaiterShell.tsx` | a navegacao ganha outro destino | morto | morto |
| WM2 | `waiter/WaiterShell.tsx` | socket caido nao muda o selo (so navigator.onLine) | morto | vivo |
| WM3 | `waiter/waiter-data.ts` | mesa bloqueada vira 'suja' | morto | vivo |
| WM4 | `waiter/waiter-data.ts` | conta paga vira 'pagamento' | morto | vivo |
| WM5 | `waiter/waiter-data.ts` | consumo vira 'producao' | morto | vivo |
| WM6 | `waiter/waiter-data.ts` | conta paga esconde o ticket pronto | morto | morto |
| WM7 | `realtime/realtime-query-router.ts` | evento de pagamento nao invalida [bill, session, id] | morto | morto |
| WM8 | `waiter/waiter-demo-data.ts` | demo perde o ticket pronto | morto | morto |
| WM9 | `waiter/waiter-demo-data.ts` | demo perde a mesa suja | morto | morto |
| WM10 | `waiter/routes/WaiterTables.tsx` | filtros trocam de ordem | morto | morto |
| WM11 | `waiter/routes/WaiterTables.tsx` | filtro guardado sem o operador (vaza entre garcons) | morto | vivo |
| WM12 | `waiter/routes/WaiterTables.tsx` | filtro escolhido nao e lembrado | morto | morto |
| WM13 | `waiter/routes/WaiterTableDetail.tsx` | acao Agora habilitada sem permissao | morto | morto |
| WM14 | `waiter/routes/WaiterTableDetail.tsx` | acoes secundarias saem do disclosure | morto | morto |
| WM15 | `waiter/routes/WaiterTableDetail.tsx` | trilha perde a etapa do pagamento | morto | vivo |
| WM16 | `waiter/routes/WaiterOrders.tsx` | fila Agora perde a categoria de incidente | morto | morto |
| WM17 | `waiter/routes/WaiterOrders.tsx` | prioridade sem permissao fica clicavel | morto | morto |
| WM18 | `waiter/routes/WaiterCheckout.tsx` | recibo destaca o saldo em vez do recebido | morto | morto |
| WM19 | `waiter/routes/WaiterCheckout.tsx` | recibo registra o aplicado como recebido | morto | morto |
| WM20 | `waiter/routes/WaiterTableDetail.tsx` | finalizar forca DIRTY depois do fechamento | morto | morto |
| WM21 | `waiter/routes/WaiterTableDetail.tsx` | finalizar oferecido com rascunho aberto | morto | morto |
| WM22 | `waiter/routes/WaiterOrder.tsx` | envio enfileirado cai no recibo de enviado | morto | morto |
| WM23 | `waiter/routes/WaiterOrder.tsx` | replay recusado (pedido ainda DRAFT) vira enviado | morto | morto |
| TH1 | `design-system/v2/theme.ts` | sem preferencia salva o tema e claro, nao o do sistema | morto | morto |
| TH2 | `design-system/v2/theme.ts` | circulo nao cobre o canto mais distante | morto | morto |
| TH3 | `design-system/v2/theme.ts` | animacao do circulo no html inteiro | morto | morto |
| TH4 | `design-system/v2/theme.ts` | movimento reduzido ignorado | morto | vivo |
| TH5 | `design-system/v2/theme.ts` | nunca usa transicao de vista | morto | vivo |
| TH6 | `design-system/v2/theme.ts` | classe do crossfade diverge da folha | morto | vivo |
| TH7 | `design-system/v2/theme.ts` | preferencia salva ignorada | morto | vivo |
| TH8 | `components/layout/AppShell.tsx` | botao do shell nao alterna | morto | morto |
| TH9 | `ui/components/Toast.tsx` | toast portalado sem o escopo V2 | morto | morto |
| TH10 | `ui/components/Modal.tsx` | modal sem a marca de portal (recebe pintura de raiz) | morto | morto |
| TH11 | `main.tsx` | boot nao estampa o tema antes do primeiro render | morto | morto |
| IR1 | `components/inventory/InventoryDialogs.tsx` | perda volta a dispensar motivo | morto | morto |
| IR2 | `components/inventory/InventoryDialogs.tsx` | motivo de uma letra basta | morto | morto |
| IR3 | `api: delivery/delivery.service.ts` | servidor deixa de marcar a taxa como estimativa | morto | morto |
| IR4 | `components/delivery/AddressPicker.tsx` | lista mostra a estimativa como valor final | morto | vivo |
| IR5 | `components/delivery/AddressPicker.tsx` | lista sem a explicacao da estimativa | morto | vivo |
| AC1 | `components/brain/BrainChat.tsx` | parar so aborta no cliente (o servidor continua gerando) | morto | vivo |
| AC2 | `components/brain/BrainChat.tsx` | pergunta sem a identidade do pedido | morto | vivo |
| AC3 | `components/brain/BrainChat.tsx` | Escape nao fecha o historico | morto | morto |
| AC4 | `components/brain/BrainChat.tsx` | historico nao prende o Tab | morto | vivo |
| AC5 | `components/brain/BrainChat.tsx` | historico deixa de ser modal | morto | morto |
| AC6 | `components/brain/BrainChat.tsx` | campo sem rotulo | morto | morto |
| AC7 | `components/brain/BrainChat.tsx` | resposta nao anunciada | morto | morto |
| AC8 | `components/brain/BrainChat.tsx` | copiar sem nome | morto | morto |
| AC9 | `components/brain/BrainChat.tsx` | util sem nome | morto | morto |
| AC10 | `components/brain/BrainChat.tsx` | resposta que falhou sem repetir | morto | vivo |
| AC11 | `components/brain/BrainChat.tsx` | conversa seguinte nao continua a do servidor | morto | vivo |
| AC12 | `lib/api.ts` | cliente sem a chave de idempotencia do pedido | morto | vivo |
| AC13 | `lib/api.ts` | cancelar pelo metodo errado | morto | vivo |
| AC14 | `i18n/locales/parts/pt-BR.brain.ts` | rotulo de parar encurtado | morto | morto |
| SC1 | `components/settings/SettingsCenter.tsx` | aba com rascunho sem marca | morto | morto |
| SC2 | `components/settings/SettingsCenter.tsx` | cabecalho nao avisa que o rascunho e retido | morto | vivo |
| SC3 | `components/settings/SettingsCenter.tsx` | dirty compara contra o retrato mais recente | morto | vivo |
| SC4 | `components/settings/SettingsCenter.tsx` | conflito com outro gerente calado | morto | vivo |
| SC5 | `components/settings/SettingsCenter.tsx` | salvar nao invalida a regionalizacao | morto | morto |
| SC6 | `realtime/realtime-query-router.ts` | evento de outro aparelho nao chega a regionalizacao | morto | morto |
| SC7 | `components/settings/SettingsCenter.tsx` | moeda salva sem confirmar | morto | morto |
| SC8 | `components/settings/SettingsCenter.tsx` | confirmacao da moeda nao diz que nada e convertido | morto | morto |
| SC9 | `components/settings/SettingsCenter.tsx` | regra cruzada nao trava o Salvar | morto | morto |
| SC10 | `components/settings/SettingsCenter.tsx` | numero fora do limite nao trava o Salvar | morto | morto |
| SC11 | `components/settings/SettingsCenter.tsx` | campo apagado vira 0 | morto | morto |
| SC12 | `components/settings/SettingsCenter.tsx` | Salvar habilitado com bloqueio | morto | morto |
| SC13 | `components/settings/SettingsCenter.tsx` | descartar num clique so | morto | morto |
| SC14 | `components/settings/SettingsCenter.tsx` | 'aplicado' nunca some | morto | morto |
| SC15 | `components/settings/SettingsCenter.tsx` | so-leitura sem explicacao | morto | morto |
| SC16 | `components/settings/SettingsCenter.tsx` | select sem a descricao ligada | morto | vivo |
| SC17 | `components/settings/SettingsCenter.tsx` | aviso Sensivel fora do describedby | morto | vivo |
| SC18 | `components/settings/SettingsCenter.tsx` | aba nao vai para a URL | morto | vivo |
| SC19 | `components/settings/SettingsCenter.tsx` | 'Geral' sai do caminho da secao | morto | morto |
| SC20 | `components/settings/SettingsCenter.tsx` | a aba da URL e ignorada | morto | morto |
| SC21 | `components/settings/SettingsCenter.tsx` | cargo so de entregas trancado | morto | morto |
| SC22 | `components/settings/SettingsCenter.tsx` | impressoras presas a consulta das configuracoes | morto | morto |
| SC23 | `components/settings/SettingsCenter.tsx` | loja publica mantem a coluna de secoes | morto | morto |
| SC24 | `components/settings/SettingsCenter.tsx` | loja publica sem os botoes na migalha | morto | morto |
| SC25 | `components/settings/SettingsCenter.tsx` | numero invalido nao e marcado | morto | morto |
| OH1 | `features/overview/OverviewSection.tsx` | fonte de sessoes sem selo | morto | morto |
| OH2 | `features/overview/OverviewSection.tsx` | historico de caixa herda o estado do caixa | morto | morto |
| OH3 | `features/overview/OverviewSection.tsx` | 403 oferece abrir a secao | morto | morto |
| OH4 | `features/overview/OverviewSection.tsx` | 403 oferece repetir | morto | vivo |
| OH5 | `features/overview/OverviewSection.tsx` | salao com falha conta como conhecido | morto | morto |
| OH6 | `features/overview/OverviewSection.tsx` | ocupacao mostra numero sem salao | morto | morto |
| OH7 | `features/overview/OverviewSection.tsx` | fluxo mostra numero sem fonte | morto | morto |
| OH8 | `features/overview/OverviewSection.tsx` | alertas inventados sem salao | morto | morto |
| OH9 | `features/overview/OverviewSection.tsx` | Sinapse recomenda sem salao (so 'indisponivel' cala) | morto | morto |
| OH10 | `features/overview/OverviewSection.tsx` | alerta de pagamento vai ao caixa e perde a mesa | morto | morto |
| OH11 | `features/overview/OverviewSection.tsx` | total da fila igual ao mostrado | morto | morto |
| OH12 | `features/overview/OverviewSection.tsx` | sem caminho para as decisoes restantes | morto | vivo |
| OH13 | `features/overview/OverviewSection.tsx` | botao para secao fechada fica clicavel | morto | morto |
| OH14 | `features/overview/OverviewSection.tsx` | repetir sem estado ocupado | morto | vivo |
| OH15 | `features/overview/OverviewSection.tsx` | historico com falha vira 'base em formacao' | morto | morto |
| OH16 | `features/overview/OverviewSection.tsx` | falta de caixa sem a cor de falta | morto | vivo |
| OH17 | `features/overview/OverviewSection.tsx` | legenda conta mesa suja como em uso | morto | morto |
| OH18 | `i18n/locales/pt-BR.ts` | rotulo de acesso volta a 'Restrito' | morto | morto |
| AF1 | `components/delivery/RoutesDeliveries.tsx` | foto da ficha conta de onde veio | morto | morto |
| AF2 | `components/delivery/CourierOperationsModal.tsx` | previa do cadastro conta de onde veio | morto | morto |
| AF3 | `components/delivery/RoutesDeliveries.tsx` | iniciais trocadas pela foto (buraco quando o link morre) | morto | vivo |
| AF4 | `components/delivery/CourierOperationsModal.tsx` | previa pede link sem https | morto | vivo |
| AF5 | `components/delivery/CourierOperationsModal.tsx` | previa que quebrou nunca tenta de novo | morto | vivo |
| OC1 | `components/delivery/RoutesDeliveries.tsx` | conteiner de acoes engole todo clique | morto | morto |
| OC2 | `components/delivery/RoutesDeliveries.tsx` | guarda para em qualquer alvo | morto | vivo |
| OC3 | `components/delivery/RoutesDeliveries.tsx` | guarda deixa o clique do botao subir (brasa dupla) | morto | morto |
| OC4 | `components/delivery/RoutesDeliveries.tsx` | '...' so aparece com o cartao selecionado | morto | morto |
| OC5 | `components/delivery/RoutesDeliveries.tsx` | abrir o '...' nao seleciona o cartao | morto | morto |
| OC6 | `components/delivery/RoutesDeliveries.tsx` | o defeito de origem: o guarda sobe ate o proprio cartao (role=button) | morto | vivo |
| OC7 | `components/delivery/RoutesDeliveries.tsx` | pointerdown do botao sobe (brasa dupla) | morto | morto |
| OC8 | `components/delivery/RoutesDeliveries.tsx` | abrir o '...' da pilha nao seleciona o cartao | morto | morto |
| LP1 | `web/public/theme-boot.js` | boot sempre claro | morto | morto |
| LP2 | `web/public/theme-boot.js` | boot ignora a preferencia salva | morto | morto |
| LP3 | `pages/LoadingPanel.tsx` | carregamento de rota sem status | morto | morto |
| LP4 | `pages/OperationalDashboard.tsx` | aquecimento baixa secao que o perfil nao abre | morto | morto |
| LP5 | `components/layout/AppShell.tsx` | intencao de secao dispara sem esperar 140 ms | morto | morto |
| LP6 | `components/layout/AppShell.tsx` | falha ao carregar a paleta fica muda | morto | morto |
| LP7 | `components/layout/AppShell.tsx` | teclas digitadas antes da paleta se perdem | morto | morto |
| LP8 | `features/floor/FloorSection.tsx` | editor do mapa sem transicao (o salao some) | morto | morto |
| LP9 | `features/floor/FloorSection.tsx` | chunk do editor nao e pre-carregado | morto | morto |
| LP10 | `components/brain/BrainCenter.tsx` | Sinapse refaz autonomia sem a gaveta aberta | equivalente | morto |
| LP11 | `components/brain/BrainCenter.tsx` | auditoria da Sinapse busca sem a gaveta | morto | morto |
| LP12 | `components/brain/BrainCenter.tsx` | aprendizados da Sinapse buscam sem a gaveta | morto | vivo |
| LP13 | `pages/OperationalDashboard.tsx` | aquecimento baixa a mesma secao de novo | morto | vivo |
| LP14 | `components/layout/AppShell.tsx` | passagem do mouse nao cancela a intencao | morto | vivo |
| IC1 | `components/production/ProductionTicketCard.tsx` | clique do gatilho sobe e seleciona de novo | morto | morto |
| IC2 | `components/production/ProductionTicketCard.tsx` | gatilho sem nome | morto | morto |
| IC3 | `components/production/ProductionTicketCard.tsx` | cartao sem gatilho de teclado | morto | vivo |
| IC4 | `components/production/ProductionTicketCard.tsx` | cartao sem selecao finge ser clicavel | morto | vivo |
| PB1 | `components/documents/PrintButton.tsx` | imprimir desabilitado enquanto carrega (perde o foco) | morto | morto |
| PB2 | `components/documents/PrintButton.tsx` | imprimir sem estado ocupado | morto | morto |
| PB3 | `components/documents/PrintButton.tsx` | segundo toque carrega de novo | morto | vivo |
| FS1 | `waiter/WaiterApp.tsx` | negacao do garcom fora do escopo V2 | morto | morto |
| FS2 | `waiter/WaiterApp.tsx` | app do garcom fora do escopo V2 | morto | morto |
| FS3 | `waiter/WaiterShell.tsx` | shell do garcom fora do escopo V2 | morto | morto |
| CH1 | `components/brain/BrainChat.tsx` | rolagem sempre animada (ignora menos movimento) | morto | morto |
| CH2 | `components/brain/BrainChat.tsx` | resposta nova puxa para o fim quem estava relendo | morto | vivo |
| CH3 | `components/brain/BrainChat.tsx` | distancia ate o fim nunca e lida | morto | morto |
| CH4 | `lib/use-shell-topbar-height.ts` | medida da barra arredonda para baixo | morto | morto |
| CH5 | `lib/use-shell-topbar-height.ts` | medida da barra nao acompanha o redimensionamento | morto | vivo |

### Números

| medida | antes (`db427a87`) | depois (HEAD) |
|---|---|---|
| arquivos de teste versionados (todos) | 1.784 | 1.817 (+38 novos, −5 removidos) |
| linhas nesses arquivos | 641.122 | 649.777 |
| casos estáticos (todos) | 15.928 | 16.007 |
| web `src/lib/*.test.mjs`: arquivos / linhas | 517 / 147.803 | 547 / 155.540 |
| arquivos com "contract" no nome: arquivos / linhas / casos | 197 / 58.144 / 1.609 | 192 / 54.884 / 1.485 |
| os 29 contratos tocados nesta leva: casos / linhas | 201 / 5.599 | 73 / 2.241 (5 removidos, 24 reduzidos) |
| web: casos executados | 4.374 ¹ | 4.451 (4.450 ok, 1 skip) |
| API unit: suites / casos | 748 / 10.931 ¹ | 751 / 10.966 |
| menu: casos executados | 1.506 ¹ | 1.507 (1.498 ok, 9 skips) |
| `scripts/tests`: casos executados | 918 ¹ | 965 (964 ok, 1 skip) |

¹ Medidos no fim da primeira leva, antes de o merge com a integração trazer o GO formal e o conserto do CLS (que também acrescentaram testes); a coluna "depois" é a árvore final.

Contagem estática com o mesmo critério do §2 (`git ls-tree` do ref, `*.test.*`, `*.spec.ts`, `*.e2e-spec.ts`; casos = `it(`/`test(` com título literal). As linhas sobem pelo mesmo motivo das levas anteriores: um teste que monta a tela é mais longo que um regex. O que mudou é o que reprova: nos 494 mutantes, os contratos antigos deixavam viver 149 que mudam o comportamento; os testes novos, nenhum — e acharam dois defeitos de produção que os contratos deixavam passar.

### Comandos e resultados (sob `flock /opt/heavy.lock`, `PATH=/opt/toolchain/node-v22.23.3-linux-x64/bin:$PATH`)

| comando | resultado |
|---|---|
| `cd packages/offline-sync && pnpm run build && node --test ./src/index.test.mjs ./test/injected-runtime.test.mjs` | build ok; 35 casos, 0 falhas |
| `cd apps/web && node --test ./src/lib/*.test.mjs` | 4.451 casos: 4.450 ok, **0 falhas**, 1 skip (`dist` ausente, anterior a esta leva). A primeira passada achou 1 falha — o comentário de `f854db63` contava como terceira linha de teclado no `delivery-map-performance.test`; corrigido em `8fe85c67` e a suíte inteira rodada de novo |
| `cd apps/web && tsc --noEmit` | 0 erros |
| `cd apps/web && node ./scripts/lint-budget.mjs` | PASS (`exhaustive-deps` 39/39); o lint do web só vê `.ts/.tsx`, e as remoções desta leva são `.mjs`, então nenhum teto foi liberado |
| `cd apps/menu && node --test ./src/*.test.ts ./src/state/*.test.ts ./src/courier/*.test.ts ./*.test.mjs` | 1.507 casos: 1.498 ok, 0 falhas, 9 skips (`dist` ausente) |
| `node --test scripts/tests/*.test.mjs` | 965 casos: 964 ok, 0 falhas, 1 skip |
| `cd services/api && DATABASE_URL=postgresql://dummy@127.0.0.1:5432/mawall_test_dummy jest --config ./test/jest-unit.json --maxWorkers=2` | 751 suites, 10.966 casos, 0 falhas |
| `pnpm --filter api lint` (lint-budget) | PASS, dívida 879, todo teto igual ao medido — nada liberado, nenhum diagnóstico novo dos specs desta leva |
| `node scripts/check-integration-specs-registered.mjs` | OK — 900 specs, todos numa das 7 suítes vivas |
| `node scripts/gate-local.mjs --self-test-plan` | OK, 28 cenários e 3 contratos |

Mutantes na árvore final: os 494 foram rodados de novo contra os testes novos depois do último commit de código (`mut-final2w1.log`, `mut-final2w2.log` e `mut-final2a.log`, em três lotes para caber no teto de duas horas por lote): 494/494 com o teste verde antes do mutante e o arquivo restaurado, **485 mortos**, e vivos exatamente os 9 esperados — os 8 equivalentes (GM20, WJ26, WJ30, WJ35, RL4, RL5, WO8, LP10) e a refatoração MC7. O `dist` do kernel offline foi reconstruído limpo no fim de cada lote, e o `git status` da worktree conferido vazio.

Não tocados: integração/e2e, specs de congelamento, testes de governança do gate (o caso que sobrou do `waiter-mobile-operational-contract` e o do portão de i18n ficaram como estavam), budgets/baselines/oráculos. Fora de teste, só os dois consertos de produção (`WaiterTableDetail.tsx`, `RoutesDeliveries.tsx`, este com uma correção de comentário em `8fe85c67`) e a linha U11 de `docs/reviews/entregas-v2-2026-09-26/matriz-rastreabilidade.md`, que apontava para o contrato removido.

### Commits (sem push)

`effd4baa` ciclo do dinheiro · `22b0f482` links de uso único e senha · `10a18494` maquininha · `fb93cb8f` conta que recebe · `25dc2ec7` conciliação D+1 · `6f9c1297` gráfico de métodos · `0b6e3d72` autoridade do mapa · `a05bfc7a` trava de rolagem · `27e0b5d0` travas do fluxo da mesa · `afd90523` transferência de mesa · `314e86fd` junção de mesas · `55ac6cad` jornada do garçom · `417de693` **conserto**: a recusa da tela da mesa · `0bb13cd2` distância cobrada · `2f4133ab` Money Core nos bundles · `5d883dbb` ciclo de diálogo · `18a42894` transporte do tempo real · `f854db63` **conserto**: clique no valor do cartão · `0d04cef7` chat da Sinapse · `6b317e6a` tema no boot e nos portais · `62f90049` garçom offline e salão móvel · `228f791b` perda com motivo e taxa estimada · `69fad39f` nó do DOM sem inspecionar a árvore · `7476c713` Configurações · `c3b9e7f1` cartão e foto do entregador · `221cc94c` Visão geral · `9e9e19de` carregamento · `593e211f` gatilho do KDS e imprimir · `4978271b` raízes do garçom no V2 · `5bd7c34e` rolagem do chat · `8fe85c67` **conserto** do comentário de `f854db63` e o commit deste registro.

### Depois do registro: merge com a integração

A integração andou durante a leva (`96764017` os sinais do turno da Visão geral, `b551017d` o esqueleto dos KPIs, `ecea6f77` as fontes do boot e o recibo vazio). Para a leva chegar sem conflito, `permis/great-pasteur-ktpk60` foi mesclada de novo (`ddecce8e`). O merge foi limpo no texto, mas o caso novo de `96764017` em `overview-honest-sources-contract` lê o texto da `OverviewSection`, leitura que a conversão desta leva tinha tirado; `eeafcbd6` a devolve só para esse caso (nenhuma asserção muda). Na árvore do merge, sob o lock: `node --test ./src/lib/*.test.mjs` do web com 4.459 casos, 4.458 ok, **0 falhas**, 1 skip; `tsc --noEmit` sem erro; lint do web PASS (39/39); e os 19 mutantes que tocam os arquivos que a integração mudou (OH1–OH17 na `OverviewSection`, GM6 no `BillingCenter`, TH11 no `main.tsx`, que agora também espera as fontes do boot) rodados de novo: 19/19 mortos, árvore limpa.
