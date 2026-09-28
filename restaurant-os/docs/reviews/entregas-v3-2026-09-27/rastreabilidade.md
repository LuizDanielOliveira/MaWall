# Entregas V3 — rastreabilidade por requisito

Gerado por `node scripts/check-delivery-v3-criteria.mjs --write-trace` a partir de
[`criterios.json`](criterios.json). Não edite à mão: mude a matriz e gere de novo
(o teste `scripts/tests/delivery-v3-criteria.test.mjs` reprova quando divergem).

Dimensões separadas: implementação · integração · verificação · aceite.
`approved` só existe com verificação aprovada e evidência com comando, SHA e resultado.

## Resumo

- Requisitos: 230
- implementation: not_started 43 · partial 16 · implemented 48 · unknown 123
- integration: not_integrated 43 · partial 16 · integrated 48 · unknown 123
- verification: not_run 182 · passed 47 · failed 0 · blocked 1
- acceptance: not_evaluated 183 · approved 47 · rejected 0

## V3-PHY — Conclusão física

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V3-PHY01 | Entreguei em pedido público com ON_ITEM_DELIVERED | implemented · integrated · passed · approved | — | `0ce2530` cd services/api && pnpm test:integration physical-completion.integration (codigo de 0ce2530 com o spec vermelho aplicado por cima; o spec nao existe nesse commit, conteudo em 10bbea0) → failed (vermelho esperado: base 0ce2530 + o spec vermelho do desenho, antes da correcao) — V3-PHY01: Order.status READY, esperado DELIVERED; Tests: 1 failed, 1 total; `328de71` cd services/api && pnpm test:integration physical-completion.integration (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — "V3-PHY01: so o Entreguei do portal..." e "V3-PHY01 (autoria, journal e Recolher)": pedido/item/comanda DELIVERED, 1 movimento SALE_CONSUMPTION autorado courier:<id>, insumo -1, zero ExternalPaymentRecord, conta OPEN com 0 pago, settledAt nulo; Recolher com caixa fechado e depois aberto nao baixa de novo; `328de71` cd services/api && pnpm test:e2e delivery-physical-completion (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — 1/1: link emitido pela Central, POST /api/public/v1/run/:token/stops/:id/delivered com Idempotency-Key courier.delivered.<id>, banco certo, replay sem linha nova, acompanhamento publico ENTREGUE; `328de71` cd services/api && pnpm test:e2e (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — Test Suites: 4 passed, 4 total; Tests: 14 passed, 14 total; `328de71` cd services/api && pnpm test:integration (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — Test Suites: 114 passed, 114 total; Tests: 880 passed, 880 total; `b0dee39` pnpm gate:local -- --required --fail-fast → OK - 53 etapas verdes; integracao 115 suites/891 testes; unitarios 642/8929; `b0dee39` pnpm --filter api test:e2e (worktree das correcoes, arvore identica a b0dee39) → 5 suites, 16/16 | Nucleo DeliveryPhysicalCompletion.applyEffectsWithin na transacao do fato; o toque trava Bill -> DeliveryOrder dentro da transacao ambiente do kernel. Pagamento na porta continua declaracao. |
| V3-PHY02 | ON_BILL_CLOSED ou consumo já realizado na produção | implemented · integrated · passed · approved | — | `328de71` cd services/api && pnpm test:integration physical-completion.integration (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — "V3-PHY02: ON_BILL_CLOSED nao e antecipado" e "V3-PHY02: consumo ja feito no envio ou no pronto nao se repete; pedido misto baixa so o que e da entrega"; `328de71` cd services/api && npx jest --config ./test/jest-unit.json (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — delivery-pass-stock.spec.ts e stock-consumption-*.spec.ts dentro da suite unitaria completa: Test Suites 637/637, Tests 8601/8601; `328de71` cd services/api && pnpm test:integration (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — Test Suites: 114 passed, 114 total; Tests: 880 passed, 880 total; `b0dee39` pnpm gate:local -- --required --fail-fast → OK - 53 etapas verdes; integracao 115 suites/891 testes; unitarios 642/8929 | O timing congelado por item decide; ON_BILL_CLOSED so baixa no fechamento financeiro; stockConsumedAt e a unicidade do movimento impedem a segunda baixa. |
| V3-PHY03 | Entrega física repetida com mesma chave e com outra chave | implemented · integrated · passed · approved | — | `328de71` cd services/api && pnpm test:integration physical-completion.integration (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — "V3-PHY03: a mesma chave devolve o recibo sem rodar o handler; outra chave nao produz efeito novo"; `328de71` cd services/api && pnpm test:integration physical-completion-concurrency (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — reenvio concorrente com a mesma chave pelo kernel real espera, recebe o mesmo recibo, handler nao reexecuta, journal COMPLETED com 1 tentativa; `328de71` cd services/api && pnpm test:e2e delivery-physical-completion (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — 1/1: link emitido pela Central, POST /api/public/v1/run/:token/stops/:id/delivered com Idempotency-Key courier.delivered.<id>, banco certo, replay sem linha nova, acompanhamento publico ENTREGUE; `b0dee39` pnpm gate:local -- --required --fail-fast → OK - 53 etapas verdes; integracao 115 suites/891 testes; unitarios 642/8929; `b0dee39` pnpm --filter api test:e2e (worktree das correcoes, arvore identica a b0dee39) → 5 suites, 16/16 | Uma conclusao por tentativa: o toque repetido sem efeito volta cedo; outra chave roda o handler mas a parada ja relatada nao reabre nada. |
| V3-PHY04 | Rollback da transação ambiente depois do handler | implemented · integrated · passed · approved | — | `328de71` cd services/api && pnpm test:integration physical-completion.integration (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — "V3-PHY04: rollback do kernel depois do handler": zero emits com RealtimeService e AuditLogService reais, zero EventStoreEntry/OutboxEvent/auditoria de estoque, journal FAILED; a retentativa com a mesma chave emite cada aviso uma vez, nas salas certas; `328de71` cd services/api && npx jest --config ./test/jest-unit.json (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — physical-completion.spec.ts (announce so pendura dentro de transacao ambiente), na suite unitaria completa: Test Suites 637/637, Tests 8601/8601; `b0dee39` pnpm gate:local -- --required --fail-fast → OK - 53 etapas verdes; integracao 115 suites/891 testes; unitarios 642/8929 | Eventos duraveis pelo outbox na transacao; KDS, Central, pedido, estoque e alertas so depois do commit (prisma.deferAfterCommit). |
| V3-PHY05 | Fato aceito e efeito operacional temporariamente indisponível | implemented · integrated · passed · approved | — | `328de71` cd services/api && pnpm test:integration physical-completion.integration (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — "V3-PHY05: piso de estoque depois do fato" (conclui, nao baixa, evento pending + alerta CRITICAL sem PII; entrada + POST /delivery/:id/physical-effects/apply resolvem) e "V3-PHY05: falha TECNICA desfaz tudo (fato inclusive) e a mesma chave aplica depois"; `328de71` cd services/api && npx jest --config ./test/jest-unit.json (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — physical-completion.spec.ts (politica de falha) e delivery-physical-pending-alert.spec.ts (varredura), na suite unitaria completa: Test Suites 637/637, Tests 8601/8601; `328de71` cd services/api && pnpm test:integration (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — Test Suites: 114 passed, 114 total; Tests: 880 passed, 880 total; `b0dee39` pnpm gate:local -- --required --fail-fast → OK - 53 etapas verdes; integracao 115 suites/891 testes; unitarios 642/8929 | Recusa deterministica (piso, insumo ausente) nao desfaz o fato: pendencia derivada + evento + OperationalAlert DELIVERY_PHYSICAL_EFFECT_PENDING. Erro tecnico propaga sem catch; o kernel reverte e a mesma chave reexecuta. |
| V3-PHY06 | Duas conclusões/recolhimentos com ingredientes cruzados | implemented · integrated · passed · approved | — | teste: concorrencia: tirar o entregador x Entreguei, os dois lados da trava (d96258c); `328de71` cd services/api && pnpm test:integration physical-completion-concurrency (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — 5/5 em Postgres real com dois pools e gate: Entreguei x Recolher com insumos cruzados, Entreguei x baixa unitaria da mesma parada, dois Entreguei com insumos cruzados, Entreguei x pagamento, reenvio concorrente da mesma chave pelo kernel; contencao verificada em todos, nenhum 40P01, um movimento por item, saldo = razao; `328de71` cd services/api && pnpm test:integration (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — Test Suites: 114 passed, 114 total; Tests: 880 passed, 880 total; `b0dee39` pnpm gate:local -- --required --fail-fast → OK - 53 etapas verdes; integracao 115 suites/891 testes; unitarios 642/8929 | Ordem: kernel -> Bill -> DeliveryOrder -> [caixa FOR SHARE] -> insumos (superconjunto pre-travado, ordenado) -> comanda -> item -> pedido -> corrida. Cancelamento do pedido concorrente foi analisado (conta primeiro nos dois caminhos) mas nao tem teste dedicado. |
| V3-PHY07 | Balcão, link público e canal com autoridade distinta | implemented · integrated · passed · approved | — | `328de71` cd services/api && pnpm test:integration physical-completion.integration (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — "V3-PHY07: pedido INTERNO" (so o fato; o passe conclui depois) e "V3-PHY07: pedido do iFood" (so o fato; nada de pedido, conta ou estoque); PUBLIC_LINK coberto por V3-PHY01; `328de71` cd services/api && npx jest --config ./test/jest-unit.json (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — physical-completion.spec.ts (quem conclui, por origem) e kitchen.service.spec.ts (frase nova da recusa do passe), na suite unitaria completa: Test Suites 637/637, Tests 8601/8601; `b0dee39` pnpm gate:local -- --required --fail-fast → OK - 53 etapas verdes; integracao 115 suites/891 testes; unitarios 642/8929 | Autoridade pelo passReleaseVerdict: ROUTE_OWNS_CONCLUSION conclui; CHANNEL_OWNS_CONCLUSION (iFood) e FLOOR (INTERNAL) ficam so com o fato. |
| V3-PHY08 | Reparar legado já entregue e ainda não concluído internamente | implemented · integrated · passed · approved | — | `328de71` cd services/api && pnpm test:integration physical-completion-repair (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — 2/2: dry-run classifica APPLY, PENDING_STOCK_FLOOR, SKIP_OUT_OF_AUTHORITY, SKIP_ORDER_CANCELLED, SKIP_BLOCKED_LIVE_PRODUCTION, SKIP_NO_EVIDENCE e razao parcial sem gravar nada; --apply exige --confirm-tenant, conclui com a hora fisica, autor system:delivery-physical-repair, DeliveryOrder byte a byte igual, segunda rodada sem APPLY; `328de71` cd services/api && npx jest --config ./test/jest-unit.json (rodado em ad26f76 no worktree do agente; mesmo codigo do commit 328de71 da branch) → passed — physical-completion-repair.cli.spec.ts (parser do CLI), na suite unitaria completa: Test Suites 637/637, Tests 8601/8601; `b0dee39` pnpm gate:local -- --required --fail-fast → OK - 53 etapas verdes; integracao 115 suites/891 testes; unitarios 642/8929 | Rodou so no banco descartavel; nenhuma execucao contra dados reais nesta sessao. |

## V3-RUN — Identidade de corrida e tentativa

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V3-RUN01 | Corridas distintas com entregador e horários coincidentes | implemented · integrated · passed · approved | `services/api/src/delivery/courier-portal-departure.ts`; `services/api/src/delivery/delivery-run-state.ts`; `services/api/src/delivery/courier-link.service.ts`; decisão: o portal mostra a corrida que activeRunOf da (mesma resposta do despacho); legado agrupado por courierId + dispatchedAt | teste: courier-portal-departure.spec: V3-RUN01 duas corridas com o mesmo entregador e a mesma hora ficam separadas pela id; teste: courier-portal-departure.spec: o portal e o despacho respondem a mesma corrida para as mesmas linhas; teste: courier-portal-departure.spec: LEGADO cada hora de saida e uma saida; teste: delivery-run-state.spec: V3-RUN01 duas corridas com a mesma saida, o id desempata sem fundir; teste: delivery-run-identity.integration: duas corridas do mesmo entregador no mesmo horario ficam separadas; grupo legado misto nao e unido; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter @restaurant-os/menu test → 936/936 | — |
| V3-RUN02 | Token duradouro com nova corrida | partial · partial · not_run · not_evaluated | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/api.ts`; `apps/menu/src/courier/render.ts` | — | logica de corrida no cliente pronta e testada (state: V3-RUN02), dormente ate o servidor enviar run.id (subpassos 3.1/3.4) |
| V3-RUN03 | Nova tentativa do mesmo deliveryId | implemented · integrated · passed · approved | `services/api/src/delivery/courier-link.service.ts`; `apps/menu/src/courier/app.ts`; decisão: attemptNo por despacho; assertCurrentAttempt antes e sob a trava; COURIER_STOP_ATTEMPT_STALE e COURIER_CLIENT_OUTDATED | teste: courier-portal-commands.integration: RUN03 tentativa velha recebe 409 mesmo com token valido; teste: journey-app: recusa por tentativa velha atualiza a tela sem reenviar; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904; `3c19b574` pnpm --filter api test:e2e → 5 suites, 17/17 | — |
| V3-RUN04 | A entregue antes/depois do plano | implemented · integrated · passed · approved | `services/api/src/delivery/run-progress.ts`; `services/api/src/delivery/courier-link.service.ts`; `apps/web/src/components/delivery/geo-sim.ts`; decisão: a referencia operacional e so do servidor (run-progress); o mapa anima so a perna que ela autoriza | teste: delivery-run-progress.integration: RUN04 20:07 e 20:18; teste: run-progress.fixtures: tabela do roteiro; teste: a-perna-seguinte-nasce-do-fato: a perna B nasce do fato de A; `08cf7bab` pnpm test:integration delivery-run-progress → 5/5 (RUN04 20:07 e 20:18); `08cf7bab` npx jest src/delivery/run-progress.spec.ts → 23/23; `cf5f16ef` node --test apps/web/src/lib/a-perna-seguinte-nasce-do-fato.test.mjs apps/web/src/lib/a-corrida-do-servidor-no-mapa.test.mjs → 12/12 e 7/7 (moto de B no fato de A, 20:07 e 20:18, nos recortes dos dois motores; fixtures de paridade); `cf5f16ef` node --test apps/web/src/lib/a-doca-reconstroi-do-servidor.behavior.test.mjs → 7/7 (jsdom: B ativa logo depois de A, mesma perna e posicao depois do F5); `cf5f16ef` npx jest --config ./test/jest-unit.json src/delivery/run-progress.fixtures.spec.ts → 6/6 (tabela 20:07, 20:18, volta 20:34); `cf5f16ef` pnpm gate:local -- --required --fail-fast → OK, 53 etapas (integracao 123 suites / 947 testes; unitarios 653 / 9.063) | Servidor (5.3) e mapa (5.4): a perna B nasce do fato aceito de A, sem espera, sem salto e sem dinheiro; mesma referencia no painel, nos dois motores e nas fixtures de paridade. |
| V3-RUN05 | B entregue antes de A | partial · partial · not_run · not_evaluated | — | `08cf7bab` pnpm test:integration delivery-run-progress → 5/5 (RUN05 roteado e linha reta); `cf5f16ef` node --test apps/web/src/lib/a-perna-seguinte-nasce-do-fato.test.mjs apps/web/src/lib/a-corrida-do-servidor-no-mapa.test.mjs → 12/12 e 7/7 (sem moto em loja->A depois de B; volta de B nunca desenhada; volta de A as 20:35) | Servidor (5.3) e mapa (5.4). Falta o portal (5.7): proxima A e a legenda da volta nomeando A. |
| V3-RUN06 | Cancelar B em loja→A→B→C | partial · partial · not_run · not_evaluated | `services/api/src/delivery/run-progress.ts`; `apps/web/src/components/delivery/geo-sim.ts` | teste: a-corrida-do-servidor-no-mapa: RUN06 sem vertice de B->C e sem moto de B; `cf5f16ef` node --test apps/web/src/lib/a-corrida-do-servidor-no-mapa.test.mjs → 7/7 (nenhum vertice de B->C no traco, nenhuma moto partindo de B, trecho ate C saindo de A); `cf5f16ef` npx jest --config ./test/jest-unit.json src/delivery/run-progress.fixtures.spec.ts → 6/6 (cancelar B: referencia A, proxima C, B->C recusada, STOP_REMOVED) | Referencia (5.3) e mapa (5.4) sem linha residual de B. Falta o replanejamento que liga o restante ao ponto operacional (5.5) e a UI (5.6). |
| V3-RUN07 | Cancelar a última ou todas as paradas restantes | partial · partial · not_run · not_evaluated | — | — | cancelar todas com o entregador na rua mantem ON_ROUTE e a corrida RETURNING em runs[] (5.1, RUN07b); a volta a partir do ponto real e o destino da mercadoria dependem de 5.3/5.5 e da ocorrencia (4.5) |
| V3-RUN08 | Aplicar prévia enquanto muda endereço, prontidão ou vínculo | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-RUN09 | Filtro oculta parada concluída e mapa faz culling | implemented · integrated · passed · approved | `services/api/src/delivery/delivery.service.ts`; `apps/web/src/components/delivery/geo-sim.ts`; `apps/web/src/components/delivery/MapboxDeliveryMap.tsx`; `apps/web/src/components/delivery/LeafletDeliveryMap.tsx`; decisão: corridas e progress no mesmo retrato, independentes do filtro; o mapa planeja o instantaneo inteiro com runs[] | teste: delivery-run-progress.integration: RUN09 includeReturned; teste: a-corrida-do-servidor-no-mapa: filtro, F5, dois motores, fixtures de paridade; `cf5f16ef` pnpm test:integration delivery-run-progress → 6/6 (includeReturned verdadeiro/falso com A retornada por parada: mesmo progress e plan); `cf5f16ef` node --test apps/web/src/lib/a-corrida-do-servidor-no-mapa.test.mjs → 7/7 (filtro que esconde concluida: mesma perna ativa e motionSignature; F5 identico; os dois motores planejam o instantaneo inteiro com runs[]; fixtures de paridade); `cf5f16ef` npx jest --config ./test/jest-unit.json src/delivery/run-progress.fixtures.spec.ts → 6/6 (as mesmas fixtures no servidor) | Retrato unico (5.1), referencia (5.3) e mapa pela corrida do servidor (5.4): filtro, culling e F5 nao mudam a proxima perna; mesma leitura nos dois motores. |

## V3-SYN — Sincronização do portal

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V3-SYN01 | GET antigo termina após POST de conclusão | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/api.ts`; `apps/menu/src/courier/render.ts`; decisão: ordem de leitura pela revisao da visao quando o servidor a envia; sem revisao, pela epoca de comando (leitura iniciada antes do ultimo comando e descartada) | teste: journey-app: V3-SYN01: GET antigo que termina depois do POST de conclusao nao regride a parada; teste: state: V3-SYN01 (reducer); teste: state: regua legada (API sem revisao); `2362cc7` pnpm --filter @restaurant-os/menu test → 890 pass, 0 fail, 0 skipped; `2362cc7` pnpm check:menu:browser (Chromium 141, courier-portal e courier-portal-dark) → exit 0 | — |
| V3-SYN02 | GET retorna durante POST pendente | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/api.ts`; `apps/menu/src/courier/render.ts`; decisão: leitura nunca toca a lista de comandos; busy virou seletor derivado (canStart/commandFor) | teste: journey-app: V3-SYN02: GET que responde com o POST em voo nao libera o comando nem um segundo envio; teste: state: V3-SYN02 (reducer); `2362cc7` pnpm --filter @restaurant-os/menu test → 890 pass, 0 fail, 0 skipped; `2362cc7` pnpm check:menu:browser (Chromium 141, courier-portal e courier-portal-dark) → exit 0 | — |
| V3-SYN03 | GET iniciado depois lê réplica atrasada | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; `services/api/src/delivery/courier-link.service.ts`; `services/api/prisma/migrations/20260927180100_courier_portal_revision_triggers/migration.sql`; decisão: revisao por entregador mantida pelo banco (gatilhos adiados) e lida no mesmo snapshot do conteudo; o cliente admite por revisao | teste: state: V3-SYN03 (leitura que saiu depois com revisao menor e descartada); teste: courier-portal-revision.integration: RepeatableRead — revisao e conteudo casam com escritor segurando a transacao; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904 | — |
| V3-SYN04 | Evento ocorre entre snapshot e assinatura | implemented · integrated · passed · approved | `services/api/src/delivery/courier-portal-changes.ts`; `apps/menu/src/courier/sync.ts`; decisão: long-poll com cursor da revisao na tela; toda reconexao do LISTEN acorda quem espera para reler | teste: courier-portal-changes.integration: resposta imediata quando a revisao ja passou de after; COMMIT acorda; sem ouvido a releitura entrega; teste: sync.test: V3-SYN04 o cursor e a revisao da tela; teste: journey-app: V3-SYN04 a mudanca entre a leitura e a escuta volta pelo cursor; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter @restaurant-os/menu test → 936/936 | — |
| V3-SYN05 | Loja libera código enquanto o campo está focado | implemented · integrated · passed · approved | `services/api/prisma/migrations/20260927180100_courier_portal_revision_triggers/migration.sql`; `services/api/src/delivery/courier-portal-changes.ts`; `apps/menu/src/courier/sync.ts`; `apps/menu/src/courier/patch.ts` | teste: courier-portal-changes.integration: V3-SYN05 a mesma escrita de waiveDeliveryCode acorda o pedido segurado pelo aviso, sem a releitura de 60 s (sem a coluna deliveryCodeWaivedAt o teste falha); teste: delivery-code-waive.spec: o servico grava deliveryCodeWaivedAt com o CAS; teste: journey-app: V3-SYN04 o canal pergunta com a revisao da tela e a tela le a nova; teste: journey-app: V3-UX03 / V3-SYN06 a view nova com o campo do codigo focado mantem no, digitos e cursor; teste: journey-app: V3-SYN05 a leitura de 60 s passa com o dedo no campo (o caminho sem canal); `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter @restaurant-os/menu test → 936/936 | — |
| V3-SYN06 | Pagamento/cancelamento chega durante digitação | implemented · integrated · passed · approved | `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/app.ts`; `services/api/src/delivery/courier-link.service.ts` | teste: journey-app: V3-UX03 / V3-SYN06 a view nova com o campo do codigo focado mantem no, digitos e cursor, e a mudanca aparece; teste: door-payment.test: V3-PAY10 a base mudou entre encostar e soltar, nenhum POST; teste: door-payment.test: V3-PAY10 (409) a base recusada e definitiva; teste: door-payment-commands.integration: V3-PAY06 base diferente = 409 COURIER_PAYMENT_BASIS_CHANGED sem escrita; teste: courier-portal-commands.integration: V3-RUN03 intencao da tentativa anterior recebe 409; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter @restaurant-os/menu test → 936/936 | — |
| V3-SYN07 | Revogação com stream aberto e sem novo clique | implemented · integrated · passed · approved | `services/api/prisma/migrations/20260928090000_courier_portal_notify/migration.sql`; `services/api/src/delivery/courier-portal-changes.ts`; `apps/menu/src/courier/sync.ts` | teste: courier-portal-changes.integration: revogacao e desativacao com o pedido segurado viram o 404 do guard; teste: sync.test: V3-SYN07 404 do canal, quem decide e a leitura; teste: journey-app: V3-SYN07 a pagina vira Vencido, os dados pessoais somem e nenhuma chamada sai depois; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter @restaurant-os/menu test → 936/936 | — |
| V3-SYN08 | Resposta de credencial/filial anterior chega depois da troca | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/sync.ts`; `apps/menu/src/courier/app.ts` | teste: state.test: V3-SYN08 (reducer) depois do Vencido nenhuma resposta atrasada reaparece; teste: sync.test: V3-SYN12 e V3-SYN08 parado, o pedido e abortado e a resposta atrasada nao mexe em nada; teste: journey-app: V3-SYN08 a leitura e o comando em voo quando o link morreu nao reaparecem; teste: journey-app: V3-SYN08 depois do Vencido a leitura que o canal acordou chega atrasada e nada dela reaparece; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter @restaurant-os/menu test → 936/936 | o portal nao tem worker; o mapa do portal e uma imagem estatica gerada da vista, e no Vencido a vista e nula (os testes afirmam view null e a ausencia dos dados pessoais no DOM, nao a ausencia da imagem em si) |
| V3-SYN09 | Somente GPS muda | implemented · integrated · passed · approved | `services/api/prisma/migrations/20260927180100_courier_portal_revision_triggers/migration.sql`; `apps/menu/src/courier/patch.ts`; decisão: GPS fora da revisao operacional no servidor e regiao propria no cliente | teste: courier-portal-revision.integration: tabela de colunas — GPS, rastro e lastSeenAt nao sobem a revisao; teste: journey-app: V3-UX04 / V3-SYN09: so a pilula do GPS e tocada; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904 | — |
| V3-SYN10 | Central, KDS, cliente e portal abertos com permissões distintas | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-SYN11 | Worker/socket cai e volta após eventos perdidos | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-SYN12 | Volta de Maps/Waze e bfcache repetidos | implemented · integrated · passed · approved | `apps/menu/src/courier/sync.ts`; `apps/menu/src/courier/app.ts` | teste: journey-app: V3-SYN12 volta do Maps/Waze e bfcache repetidos, exatamente um long-poll em voo; pagehide aborta e para os relogios; teste: sync.test: V3-SYN12 start repetido nao abre outro; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter @restaurant-os/menu test → 936/936 | — |

## V3-CMD — Comandos do portal

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V3-CMD01 | Timeout após commit de Concluir entrega | implemented · integrated · passed · approved | `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/state.ts`; `services/api/src/delivery/courier-link-public.controller.ts`; decisão: resultado incerto nunca vira 'nao foi registrado'; reconciliacao por observacao antes de reenviar | teste: journey-app: V3-CMD01 servidor grava, cliente perde a resposta -> Sem confirmacao, Conferir envio reenvia chave e corpo identicos, confirmado; teste: courier-portal-commands.integration: CMD01 replay devolve o recibo; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904; `3c19b574` pnpm --filter api test:e2e → 5 suites, 17/17 | — |
| V3-CMD02 | Mesma intenção reenviada | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/api.ts`; decisão: envelope congelado com intentId por gesto | teste: journey-app: V3-CMD02 toque duplo e Enter fazem uma chamada; reenvio da mesma intencao com bytes identicos; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904 | — |
| V3-CMD03 | Pagamento/rascunho alterado com intenção ainda incerta | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; decisão: canStart falso enquanto ha comando incerto no mesmo alvo | teste: state: V3-CMD03 rascunho mexido com comando em voo nao muda o envelope; teste: journey-app: alvo travado mostra o que foi enviado ate reconciliar; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904 | — |
| V3-CMD04 | Código correto seguido de falha no envio da conclusão | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/render.ts` | teste: door-payment.test: V3-CMD04 codigo certo e a conclusao sem resposta, 'Codigo conferido · conclusao pendente', o Conferir envio leva o MESMO envelope e o codigo nao e gasto de novo; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter @restaurant-os/menu test → 936/936 | — |
| V3-CMD05 | Código errado, replay do envio e nova tentativa legítima | implemented · integrated · passed · approved | `apps/menu/src/courier/app.ts`; `services/api/src/delivery/courier-link.service.ts`; decisão: codigo fora de log, storage, URL e fingerprint; recusa por tentativa velha antes de cobrar tentativa | teste: journey-app: V3-CMD05 replay do codigo errado da a mesma recusa; nova submissao usa chave nova; teste: courier-portal-commands.integration: CMD05; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904 | — |
| V3-CMD06 | Digitar sexto dígito sem gesto de concluir | implemented · integrated · passed · approved | `apps/menu/src/courier/app.ts`; decisão: conclusao so por gesto explicito | teste: journey-app: V3-CMD06 digitar seis digitos nao faz chamada; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904 | — |
| V3-CMD07 | Trocar de parada enquanto o comando anterior responde | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/api.ts`; `apps/menu/src/courier/render.ts`; decisão: o aviso nomeia a parada do comando; a proxima parada vem da visao que ficou na tela, nunca de resposta descartada | teste: state: V3-CMD07: a resposta fala do alvo ORIGINAL; `2362cc7` pnpm --filter @restaurant-os/menu test → 890 pass, 0 fail, 0 skipped; `2362cc7` pnpm check:menu:browser (Chromium 141, courier-portal e courier-portal-dark) → exit 0 | — |
| V3-CMD08 | Dois dispositivos concluem a mesma tentativa com chaves diferentes | implemented · integrated · passed · approved | `services/api/src/delivery/courier-link.service.ts`; decisão: attemptNo no WHERE do CAS do Entreguei; o segundo recebe already-applied com a visao | teste: courier-portal-commands.integration: CMD08 duas chaves concorrentes, um fato; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923 | — |

## V3-PAY — Pagamento na porta

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V3-PAY01 | Cliente escolheu cartão e pagou Pix na porta | implemented · integrated · passed · approved | `services/api/src/delivery/door-declaration-write.ts`; `services/api/src/delivery/courier-link.service.ts`; `services/api/src/delivery/delivery-run-collect.ts`; `apps/menu/src/courier/render.ts` | teste: delivery-run-collect-door.spec: V3-PAY01 cartao na porta sem bandeira era desconhecido; declarado Pix, eletronico declarado sem resolucao; teste: door-payment.test: V3-PAY01 so as formas aceitas aparecem e cada escolha reescreve o botao; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter @restaurant-os/menu test → 936/936 | — |
| V3-PAY02 | Pagamento dividido em dinheiro + eletrônico | implemented · integrated · passed · approved | `services/api/src/delivery/door-declaration-write.ts`; `services/api/src/delivery/courier-link.service.ts`; `services/api/src/delivery/delivery-run-collect.ts`; `apps/menu/src/courier/render.ts` | teste: delivery-run-collect-door.spec: V3-PAY02 o split declarado vira as partes da baixa; teste: door-payment-commands.integration: V3-PAY02; teste: door-payment.test: V3-PAY02 dividir em duas formas; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter @restaurant-os/menu test → 936/936 | — |
| V3-PAY03 | Pagamento parcial | partial · partial · not_run · not_evaluated | `services/api/src/delivery/door-declaration-write.ts`; `services/api/src/delivery/courier-link.service.ts`; `services/api/src/delivery/delivery-run-collect.ts`; `apps/menu/src/courier/render.ts` | — | 4.3 aceita a entrega com pagamento parcial e declara a parte recebida sem completar a diferenca; o Recolher ainda planeja como desconhecido (UNDERPAID_DECLARED). Baixa parcial e ocorrencia entram no 4.4/4.5 |
| V3-PAY04 | Entregue e não recebeu pagamento | partial · partial · not_run · not_evaluated | `services/api/src/delivery/door-declaration-write.ts`; `services/api/src/delivery/courier-link.service.ts`; `services/api/src/delivery/delivery-run-collect.ts`; `apps/menu/src/courier/render.ts` | — | 4.3 declara NOT_RECEIVED e o Recolher planeja NOT_RECEIVED sem resolucao (zero quitacao ficticia, testado); a ocorrencia explicita para o funcionario entra no 4.5 |
| V3-PAY05 | PIX_ONLINE escolhido, mas não liquidado | implemented · integrated · passed · approved | `services/api/src/delivery/door-payment.ts`; `services/api/src/delivery/courier-stop-payment.ts`; `apps/menu/src/courier/model.ts`; decisão: 'Ja pago' so com prova: carimbo da baixa, conta sem saldo ou cobranca PAID/SETTLED do ticket | teste: courier-link.service.spec: V3-PAY05 intencao online SEM conta nao e 'ja pago' sozinha; teste: door-payment-view.integration: V3-PAY05; teste: door-payment.test: V3-PAY05 o DOM nunca diz 'Ja pago' fora do estado PAID do servidor; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter @restaurant-os/menu test → 936/936 | — |
| V3-PAY06 | Pagamento online comprovado durante preparação do comando | implemented · integrated · passed · approved | `services/api/src/delivery/door-declaration-write.ts`; `services/api/src/delivery/courier-link.service.ts`; `services/api/src/delivery/delivery-run-collect.ts`; `apps/menu/src/courier/render.ts` | teste: door-payment-commands.integration: V3-PAY06 base diferente = 409 COURIER_PAYMENT_BASIS_CHANGED antes do CAS, zero escritas; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962 | — |
| V3-PAY07 | Dinheiro efetivamente recebido e pagamento online posterior | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PAY08 | Fundo 30; A=70; nota100; troco30; B=50 pré-pago | implemented · integrated · passed · approved | `services/api/src/delivery/door-declaration-write.ts`; `services/api/src/delivery/courier-link.service.ts`; `services/api/src/delivery/delivery-run-collect.ts`; `apps/menu/src/courier/render.ts` | teste: delivery-door-payment.e2e: V3-PAY08 o Recolher espera 100, vendas 70, fundo 30, pre-pago 50, e o razao ganha so CASH 70; teste: delivery-run-collect-door.spec: V3-PAY08 a especie esperada e 70 + o fundo de 30; teste: door-payment.test: V3-PAY08 no portal; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter @restaurant-os/menu test → 936/936; `31eeb67b` pnpm --filter api test:e2e → 6 suites, 19/19 | — |
| V3-PAY09 | Meio proibido para a loja/canal ou payload inválido | implemented · integrated · passed · approved | `services/api/src/delivery/door-declaration-write.ts`; `services/api/src/delivery/courier-link.service.ts`; `services/api/src/delivery/delivery-run-collect.ts`; `apps/menu/src/courier/render.ts`; decisão: a politica de formas da loja vale tambem para o corpo antigo {paymentMethod} (mudanca para portais antigos) | teste: courier-link.dto.spec: V3-PAY09 PIX_ONLINE, CARD_ONLINE, cortesia e pendente nao sao formas da porta; teste: delivery-door-payment.e2e: V3-PAY09 a forma que a loja desligou e 400 em pt-BR; nada e escrito; teste: door-payment-commands.integration: V3-PAY09; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter api test:e2e → 6 suites, 19/19 | — |
| V3-PAY10 | Valor monetário muda durante pointerdown/submit | implemented · integrated · passed · approved | `services/api/src/delivery/door-declaration-write.ts`; `services/api/src/delivery/courier-link.service.ts`; `services/api/src/delivery/delivery-run-collect.ts`; `apps/menu/src/courier/render.ts` | teste: door-payment-commands.integration: V3-PAY10; teste: door-payment.test: V3-PAY10 a base mudou entre encostar e soltar, nenhum POST; teste: door-payment.test: V3-PAY10 (409) a base recusada e definitiva; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter @restaurant-os/menu test → 936/936 | — |

## V3-INC — Ocorrências

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V3-INC01 | Cliente ausente | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-INC02 | Endereço incorreto | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-INC03 | Mercadoria deve voltar | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-INC04 | Loja envia instrução | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-INC05 | Mesma ocorrência reenviada por rede | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-INC06 | Ocorrência pede estorno ou ajuste de estoque | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-INC07 | Pessoa retorna com acerto pendente | not_started · not_integrated · not_run · not_evaluated | — | — | — |

## V3-UX — Experiência do portal

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V3-UX01 | Primeira dobra em 360×800 com tarefa ativa | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-UX02 | Endereço/nome/observação longos | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-UX03 | Teclado virtual, IME, autofill e novo snapshot | implemented · integrated · blocked · not_evaluated | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/api.ts`; `apps/menu/src/courier/render.ts` | teste: journey-app: V3-UX03 / V3-SYN06 (no, digitos e caret preservados com visao nova); `2362cc7` pnpm --filter @restaurant-os/menu test → 890 pass, 0 fail, 0 skipped; `2362cc7` pnpm check:menu:browser (Chromium 141, courier-portal e courier-portal-dark) → exit 0 | bloqueio: teclado virtual, IME e autofill exigem aparelho fisico; jsdom e Chromium headless provam no, valor e caret preservados |
| V3-UX04 | Portal recebe GPS/estado de conexão | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/api.ts`; `apps/menu/src/courier/render.ts`; decisão: DOM por regioes com chave (patch.ts); raiz inteira so em troca de fase ou abertura/fechamento da jornada | teste: journey-app: V3-UX04 / V3-SYN09: so a posicao mudou — so a pilula do GPS e tocada; `2362cc7` pnpm --filter @restaurant-os/menu test → 890 pass, 0 fail, 0 skipped; `2362cc7` pnpm check:menu:browser (Chromium 141, courier-portal e courier-portal-dark) → exit 0 | — |
| V3-UX05 | Concluir A com movimento habilitado e reduzido | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-UX06 | Evento de fundo muda a fila enquanto há foco | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/api.ts`; `apps/menu/src/courier/render.ts`; decisão: reordenacao por insertBefore sem mover o no focado | teste: journey-app: V3-UX06: uma mudanca de fundo na fila nao rouba foco nem scroll; `2362cc7` pnpm --filter @restaurant-os/menu test → 890 pass, 0 fail, 0 skipped; `2362cc7` pnpm check:menu:browser (Chromium 141, courier-portal e courier-portal-dark) → exit 0 | — |
| V3-UX07 | Leitor de tela e teclado | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-UX08 | Retorno, recolhido e acerto pendente | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-UX09 | Tema claro/escuro e texto ampliado | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-UX10 | Central em zoom 200% e portal em 320 px | not_started · not_integrated · not_run · not_evaluated | — | — | — |

## V3-FIN — Recolhimento, recibo e histórico

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V3-FIN01 | Recolher normal depois da conclusão física | partial · partial · not_run · not_evaluated | `services/api/src/delivery/delivery-run.service.ts`; `services/api/test/delivery-run-receipt.e2e-spec.ts` | — | resolver a forma desconhecida na doca deixou de dar 409 sempre (D-A): e2e com AppModule e guards reais, corpo de buildCollectBody (test/delivery-run-receipt.e2e-spec.ts, 45a8e13/e03d85a); falta provar que o recolher nao refaz pedido/estoque (depende do incremento 2) e os casos 400/428/403 |
| V3-FIN02 | Abrir recibo depois de corrida sair do snapshot | implemented · integrated · passed · approved | `apps/web/src/components/delivery/run-receipt`; `services/api/src/delivery/delivery-run-receipt.service.ts` | teste: delivery-run-receipt.e2e: V3-FIN02 o recibo e o MESMO pelas rotas da operacao e do caixa; teste: delivery-run-dock.behavior: V3-FIN02 (6.3) doca recem-montada, corrida fora do instantaneo, historico e recibo; teste: delivery-run-dock.behavior: V3-FIN02 (6.4) o caixa e a doca desenham o MESMO texto do recibo; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter api test:e2e → 6 suites, 19/19; `31eeb67b` cd apps/web && node --test ./src/lib/*.test.mjs (dentro do gate) → 3533/3533 | — |
| V3-FIN03 | Acerto posterior à contagem inicial | partial · partial · not_run · not_evaluated | — | — | historico so de acrescimo com R1 intacto provado (6.1: FIN03a/c); falta o fluxo de correcao e a tela (6.5) |
| V3-FIN04 | Tudo pré-pago e caixa fechado | implemented · integrated · passed · approved | `services/api/src/delivery/delivery-run-receipt.ts`; `apps/web/src/components/delivery/run-receipt` | teste: delivery-run-receipt.integration: FIN04 tudo pre-pago e nenhum caixa aberto, SETTLED_NOTHING_TO_RECEIVE, nenhum pagamento novo, NOT_APPLICABLE; teste: delivery-run-dock.behavior: V3-FIN04 (6.3) o recibo nunca imprime 'Contado R$ 0,00'; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` cd apps/web && node --test ./src/lib/*.test.mjs (dentro do gate) → 3533/3533 | — |
| V3-FIN05 | Caixa fechado com valores a acertar | implemented · integrated · passed · approved | `services/api/src/delivery/delivery-run.service.ts`; `apps/web/src/components/delivery/run-receipt` | teste: delivery-run-collect.integration: caixa fechado, 200 PENDENTE com retorno registrado e zero pagamento; com o caixa aberto acerta e fecha; teste: delivery-run-dock.behavior: V3-FIN05 (6.0) a corrida com acerto pendente diz 'Acertar agora' e oferece 'Ver recibo'; teste: caixa (6.4): corridas pendentes em 'O que precisa de voce' com o recibo na gaveta; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` cd apps/web && node --test ./src/lib/*.test.mjs (dentro do gate) → 3533/3533 | — |
| V3-FIN06 | Resumo visto no portal versus resumo da central | partial · partial · not_run · not_evaluated | — | — | lado da equipe provado (snapshot = GET runs/:id = recibo); falta o resumo do portal (6.6) |
| V3-FIN07 | Ganhos do motoboy e dinheiro da loja | partial · partial · not_run · not_evaluated | — | — | custodia e remuneracao blocos irmaos, paid NOT_TRACKED (6.2); falta o portal com ganhos pelo fato fisico (6.7) |

## V3-PER — Desempenho

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V3-PER01 | Confirmar despacho no pico, parado e em movimento | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PER02 | Rajada de GPS de muitos entregadores | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PER03 | Mil paradas sintéticas | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PER04 | Mapa e portal por 30 min com eventos | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PER05 | 20 ciclos de abertura/fechamento e troca de motor | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PER06 | Geometria curva e teto menor que conjunto de âncoras | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PER07 | Hover, tema, contador e mudança financeira | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PER08 | Mapa WebGL/SDK/chunk realmente indisponível | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PER09 | Modo completo versus leve no mesmo hardware | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PER10 | Aba oculta por 5 min e volta | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PER11 | Solver em carga e plano obsoleto retornando tarde | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PER12 | Benchmark antes/depois do motor real | not_started · not_integrated · not_run · not_evaluated | — | — | — |

## V3-AI — Sinapse Chegada

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V3-AI01 | Matriz com mão única e trechos inacessíveis | partial · partial · not_run · not_evaluated | `services/api/src/core-ai/routing/directional-matrix.ts`; `services/api/src/core-ai/routing/run-planner.ts` | — | nucleo puro pronto: mergeProviderBlocks separa sem rota de desconhecido, nulo nunca vira zero, oraculo dirigido 40 instancias (run-planner.directed-oracle.spec.ts, 77a9f83); falta matriz do provedor em producao (8.6) |
| V3-AI02 | Roteador indisponível/cota esgotada | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-AI03 | Configurar capacidades distintas por entregador | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-AI04 | Previsão de pronto vencida e motoboy ainda na rua | partial · partial · not_run · not_evaluated | `services/api/src/core-ai/arrival/arrival.service.ts` | — | DEPART_NOW exige pronto observado (arrival.service.spec: previsao presa exatamente em agora NUNCA e DEPART_NOW, 77a9f83); falta presenca returned, forecastExpired dos dados e blockedBy na cozinha (8.2) |
| V3-AI05 | Perfil de embalagem/qualidade cadastrado | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-AI06 | Sem amostra de qualidade | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-AI07 | Aplicar sugestão versus atribuição manual concorrente | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-AI08 | Prévia aceita e corrida efetivamente despachada | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-AI09 | Duas filiais com modos diferentes e kill switch global | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-AI10 | Corrida termina ou é cancelada | not_started · not_integrated · not_run · not_evaluated | — | — | — |

## V3-MIG — Migração e convivência de versões

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V3-MIG01 | Frontend antigo durante corrida V3 | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-MIG02 | Uma corrida em andamento atravessa rollout | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-MIG03 | Migrations e backfill repetidos | partial · partial · not_run · not_evaluated | — | — | migracoes da V3 reaplicaveis sem efeito (drill PG18) e reparo do legado idempotente (PHY08); falta a materializacao do legado de corridas (5.8) |
| V3-MIG04 | Rollback com novos fatos já gravados | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-MIG05 | Atualização em tenant/filial distintos | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-MIG06 | Fonte externa indisponível para validação | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-MIG07 | Matriz de conclusão inclui critério reprovado ou não executado | implemented · integrated · passed · approved | `scripts/check-delivery-v3-criteria.mjs`; `docs/reviews/entregas-v3-2026-09-27/criterios.json`; decisão: quatro dimensoes separadas; --gate lista rejeitados, reprovados, bloqueados e nao executados em grupos distintos e sai 1 enquanto houver requisito sem aprovacao | teste: aprovado sem verificacao aprovada, sem evidencia ou so implementado e reprovado; teste: bloqueado exige motivo e nao conta como aprovado no resumo; teste: valor fora do vocabulario e reprovado; `26b7c04` node --test scripts/tests/delivery-v3-criteria.test.mjs (tambem em pnpm check:recovery-contract) → 7 pass, 0 fail | o gate deste escopo nao entra no gate global de CI (roteiro: nao alterar a politica global sem necessidade) |

## V2-A (herdados da V2)

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V2-A01 | Duas paradas; A entregue pelo portal | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-A02 | A entregue antes/depois do previsto | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-A03 | Três paradas | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-A04 | Só `Cheguei` em A | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-A05 | Última entrega realizada | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-A06 | ETA de ida/volta vencido | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-A07 | Primeira parada oculta por filtro | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-A08 | F5, reconexão, outro tablet | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-A09 | Mapbox indisponível | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-A10 | GPS atual, velho e depois ausente | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-A11 | Dois tablets observando | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-A12 | Respostas/eventos fora de ordem | unknown · unknown · not_run · not_evaluated | — | — | — |

## V2-B (herdados da V2)

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V2-B01 | Corrida com valores conhecidos | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-B02 | Recolhimento normal | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-B03 | Duplo clique/timeout após commit | implemented · integrated · passed · approved | `services/api/src/delivery/delivery-run.service.ts`; decisão: recoverCollect le a revisao pelo commandId | teste: delivery-run-receipt.integration: B03 retomar K1 depois de R2 devolve R1; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923 | — |
| V2-B04 | Dois operadores, chaves diferentes | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-B05 | Recolhimento concorre com caixa/pagamento | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-B06 | Todos os pedidos pré-pagos | partial · partial · not_run · not_evaluated | — | — | mesmo estado do V3-FIN04 na projecao; falta a tela |
| V2-B07 | Fundo de troco do exemplo | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-B08 | Pagamento parcial/online durante a viagem | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-B09 | Cartão/Pix externo não comprovado | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-B10 | Diferença real | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-B11 | Caixa fechado | partial · partial · not_run · not_evaluated | `apps/web/src/components/delivery/RunCard.tsx` | — | mesma prova do V3-FIN05 (cartao recarregado mostra o acerto pendente) |
| V2-B12 | Duas corridas do mesmo motoboy | unknown · unknown · not_run · not_evaluated | — | — | — |

## V2-C (herdados da V2)

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V2-C01 | Pedido do balcão/link/iFood | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-C02 | Agendado futuro | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-C03 | Pedido ainda na cozinha | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-C04 | Endereço alterado após prévia | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-C05 | Parada cancelada/entrega frustrada | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-C06 | Entrega física versus estoque | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-C07 | Reserva com motoboy ainda na rua | implemented · integrated · passed · approved | `services/api/src/delivery/delivery-run-state.ts`; `services/api/src/delivery/delivery.service.ts`; `apps/web/src/components/delivery/DispatchPresenceConfirm.tsx`; decisão: activeRunOf unico; confirmacao de presenca registra so presenca, o acerto continua no Recolher | teste: delivery-run-identity.integration: trava com corrida ON_ROUTE recusa (409 DELIVERY_COURIER_RUN_ACTIVE); teste: delivery-run-identity.integration: dois despachos concorrentes nao criam duas corridas; teste: delivery-run-identity.integration: RETURNING exige courierPresent e so registra presenca (sem pagamento, conta ou caixa); teste: web: 409 PRESENCE_REQUIRED mostra a confirmacao; confirmar envia UM pedido com courierPresent e chave nova; `e671eb04` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 649/9022; integracao 121/936; `e671eb04` cd apps/web && node --test ./src/lib/*.test.mjs (worktree da confirmacao de presenca, mesmo codigo) → 3508/3508 | — |
| V2-C08 | Entregador externo ativo | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-C09 | Worker parado por mais de 15 minutos | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-C10 | Volume superior a 200 transições | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-C11 | Parceiro aceitou, resposta se perdeu | unknown · unknown · not_run · not_evaluated | — | — | — |

## V2-D (herdados da V2)

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V2-D01 | Token de outra pessoa/filial/tenant | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-D02 | Link revogado e comando offline antigo | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-D03 | Código correto/errado/limite/retry | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-D04 | Troca de filial/sessão | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-D05 | Cliente público | unknown · unknown · not_run · not_evaluated | — | — | — |

## V2-E (herdados da V2)

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V2-E01 | Matriz dirigida com mão única | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-E02 | Capacidade/prazos/produção | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-E03 | Prefixo já executado | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-E04 | Sem dados/roteador/timeout | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-E05 | Plano expirado/duas aceitações simultâneas | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-E06 | Previsão versus promessa | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-E07 | Qualidade sem amostra | unknown · unknown · not_run · not_evaluated | — | — | — |

## V2-F (herdados da V2)

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V2-F01 | Clientes antigos e novos | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-F02 | Regressão visual e acessibilidade | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-F03 | Carga representativa | unknown · unknown · not_run · not_evaluated | — | — | — |

## V2-U (herdados da V2)

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V2-U01 | Primeira abertura com API lenta | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U02 | Vazio confirmado versus consulta falha | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U03 | Corrida com duas/três paradas | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U04 | Pronto, cozinha e reserva futura | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U05 | Despacho com composição conhecida | partial · partial · not_run · not_evaluated | — | `890fe975` pnpm test:integration delivery-run-plan → 5/5 (U05: 409 sem escrita e sem roteirizador) | Servidor (5.2): expectedStopIds no despacho recusa composicao mudada com 409 sem escrita. Falta o planejador enviar a composicao (5.6). |
| V2-U06 | Recolhimento normal | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U07 | Valor muda durante a interação | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U08 | Lista reordena durante pointerdown | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U09 | Card selecionado recebe atualização | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U10 | Cards/valores/endereços longos | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U11 | Seleção mapa↔lista | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U12 | Pan manual após acompanhar | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U13 | Inspetor e bottom sheet | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U14 | Teclado e leitor de tela | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U15 | Temas claro/escuro | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U16 | Tablet e notebook baixo | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U17 | Celular, teclado virtual e zoom 200% | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U18 | Motoboy entrega A | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U19 | Portal com rede ruim | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U20 | Cliente acompanha entrega concluída | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U21 | KDS/expedição recebem previsão | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U22 | Histórico/caixa após recolhimento | implemented · integrated · passed · approved | `apps/web/src/components/delivery/run-receipt`; `apps/web/src/components/cash` | teste: delivery-run-dock.behavior: V3-FIN02 (6.4) o caixa e a doca desenham o MESMO texto do recibo para a mesma resposta; teste: delivery-run-receipt.e2e: V3-FIN02 o recibo e o MESMO pelas rotas da operacao e do caixa; `31eeb67b` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 653/9077; integracao 125/962; `31eeb67b` pnpm --filter api test:e2e → 6 suites, 19/19; `31eeb67b` cd apps/web && node --test ./src/lib/*.test.mjs (dentro do gate) → 3533/3533 | capturas 22-30 em evidencias/central-recibo (historico, recibo, caixa) |
| V2-U23 | Busca local de pedido/telefone | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-U24 | Plano Sinapse expirado/incompleto | unknown · unknown · not_run · not_evaluated | — | — | — |

## V2-M (herdados da V2)

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V2-M01 | Refetch sem mudança | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-M02 | Entrega A antes/depois da previsão | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-M03 | Animação interrompida/desativada | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-M04 | Última entrega | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-M05 | Falha do recolhimento | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-M06 | Sucesso do recolhimento | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-M07 | Preferência de movimento reduzido | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-M08 | Troca rápida de seleção | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-M09 | GPS recente→velho→novo | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-M10 | Aba suspensa e retomada | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-M11 | Card saindo durante interação | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-M12 | Inspetor abre/fecha | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-M13 | Dinheiro atualiza | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-M14 | Eventos duplicados | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-M15 | Moto e rótulo no motor do mapa | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-M16 | Teste visual e teste temporal | unknown · unknown · not_run · not_evaluated | — | — | — |

## V2-P (herdados da V2)

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V2-P01 | Baseline antes/depois | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P02 | Pico com pan/zoom e GPS | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P03 | Buscar enquanto o mapa move | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P04 | Despachar/recolher com mapa ocupado | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P05 | 30 min de operação | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P06 | 20 montagens/desmontagens | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P07 | GPS sem mudança de rota | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P08 | Tick do ETA | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P09 | Hover/seleção | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P10 | Fonte dinâmica | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P11 | Mil paradas sintéticas | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P12 | Rotas com muitos vértices | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P13 | Simplificação visual | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P14 | Muitos motoboys | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P15 | CPU-bound no planejador | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P16 | Worker entrega plano obsoleto | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P17 | Rajada de eventos | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P18 | Snapshot atrasado após evento novo | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P19 | Mudança financeira isolada | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P20 | Troca de tema | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P21 | Abrir doca/inspetor repetidamente | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P22 | Sem intenção de câmera | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P23 | Snapshot leve | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P24 | Portal recebe/envia posição | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P25 | CDN/tiles/estilo falham | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P26 | Perda/restauração WebGL | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P27 | Automático detecta carga sustentada | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P28 | Modo leve | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P29 | Aba oculta por 5 min | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P30 | Histórico de 10 mil registros | implemented · integrated · passed · approved | `services/api/src/delivery/delivery-run-receipt.service.ts`; decisão: historico por cursor keyset; a central nao carrega historico no mapa | teste: delivery-run-receipt.service integration: P30 list() com 10 e 10.000 corridas faz as mesmas 5 consultas; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923 | — |
| V2-P31 | Sessão/filial muda | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P32 | Vários componentes observam operação | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P33 | Cálculo pesado de distância | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P34 | Leitura de snapshot em carga | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P35 | Long tasks e frame pacing | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P36 | Responsividade versus rede | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P37 | Máquina de referência limitada | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P38 | Bundle/SDK | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P39 | Telemetria de performance | unknown · unknown · not_run · not_evaluated | — | — | — |
| V2-P40 | Sem mapa, backend saudável | unknown · unknown · not_run · not_evaluated | — | — | — |
