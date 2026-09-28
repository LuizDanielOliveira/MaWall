# Entregas V3 — rastreabilidade por requisito

Gerado por `node scripts/check-delivery-v3-criteria.mjs --write-trace` a partir de
[`criterios.json`](criterios.json). Não edite à mão: mude a matriz e gere de novo
(o teste `scripts/tests/delivery-v3-criteria.test.mjs` reprova quando divergem).

Dimensões separadas: implementação · integração · verificação · aceite.
`approved` só existe com verificação aprovada e evidência com comando, SHA e resultado.

## Resumo

- Requisitos: 230
- implementation: not_started 57 · partial 19 · implemented 28 · unknown 126
- integration: not_integrated 57 · partial 19 · integrated 28 · unknown 126
- verification: not_run 201 · passed 28 · failed 0 · blocked 1
- acceptance: not_evaluated 205 · approved 25 · rejected 0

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
| V3-RUN01 | Corridas distintas com entregador e horários coincidentes | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-RUN02 | Token duradouro com nova corrida | partial · partial · not_run · not_evaluated | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/api.ts`; `apps/menu/src/courier/render.ts` | — | logica de corrida no cliente pronta e testada (state: V3-RUN02), dormente ate o servidor enviar run.id (subpassos 3.1/3.4) |
| V3-RUN03 | Nova tentativa do mesmo deliveryId | implemented · integrated · passed · approved | `services/api/src/delivery/courier-link.service.ts`; `apps/menu/src/courier/app.ts`; decisão: attemptNo por despacho; assertCurrentAttempt antes e sob a trava; COURIER_STOP_ATTEMPT_STALE e COURIER_CLIENT_OUTDATED | teste: courier-portal-commands.integration: RUN03 tentativa velha recebe 409 mesmo com token valido; teste: journey-app: recusa por tentativa velha atualiza a tela sem reenviar; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904; `3c19b574` pnpm --filter api test:e2e → 5 suites, 17/17 | — |
| V3-RUN04 | A entregue antes/depois do plano | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-RUN05 | B entregue antes de A | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-RUN06 | Cancelar B em loja→A→B→C | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-RUN07 | Cancelar a última ou todas as paradas restantes | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-RUN08 | Aplicar prévia enquanto muda endereço, prontidão ou vínculo | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-RUN09 | Filtro oculta parada concluída e mapa faz culling | not_started · not_integrated · not_run · not_evaluated | — | — | — |

## V3-SYN — Sincronização do portal

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V3-SYN01 | GET antigo termina após POST de conclusão | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/api.ts`; `apps/menu/src/courier/render.ts`; decisão: ordem de leitura pela revisao da visao quando o servidor a envia; sem revisao, pela epoca de comando (leitura iniciada antes do ultimo comando e descartada) | teste: journey-app: V3-SYN01: GET antigo que termina depois do POST de conclusao nao regride a parada; teste: state: V3-SYN01 (reducer); teste: state: regua legada (API sem revisao); `2362cc7` pnpm --filter @restaurant-os/menu test → 890 pass, 0 fail, 0 skipped; `2362cc7` pnpm check:menu:browser (Chromium 141, courier-portal e courier-portal-dark) → exit 0 | — |
| V3-SYN02 | GET retorna durante POST pendente | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/api.ts`; `apps/menu/src/courier/render.ts`; decisão: leitura nunca toca a lista de comandos; busy virou seletor derivado (canStart/commandFor) | teste: journey-app: V3-SYN02: GET que responde com o POST em voo nao libera o comando nem um segundo envio; teste: state: V3-SYN02 (reducer); `2362cc7` pnpm --filter @restaurant-os/menu test → 890 pass, 0 fail, 0 skipped; `2362cc7` pnpm check:menu:browser (Chromium 141, courier-portal e courier-portal-dark) → exit 0 | — |
| V3-SYN03 | GET iniciado depois lê réplica atrasada | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; `services/api/src/delivery/courier-link.service.ts`; `services/api/prisma/migrations/20260927180100_courier_portal_revision_triggers/migration.sql`; decisão: revisao por entregador mantida pelo banco (gatilhos adiados) e lida no mesmo snapshot do conteudo; o cliente admite por revisao | teste: state: V3-SYN03 (leitura que saiu depois com revisao menor e descartada); teste: courier-portal-revision.integration: RepeatableRead — revisao e conteudo casam com escritor segurando a transacao; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904 | — |
| V3-SYN04 | Evento ocorre entre snapshot e assinatura | partial · partial · not_run · not_evaluated | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/api.ts`; `apps/menu/src/courier/render.ts` | — | releitura unica com outra em voo pronta (journey-app: V3-SYN04); falta o canal com cursor (subpasso 3.6) |
| V3-SYN05 | Loja libera código enquanto o campo está focado | partial · partial · not_run · not_evaluated | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/api.ts`; `apps/menu/src/courier/render.ts` | — | suspensao de 60 s removida e campo preservado (journey-app: V3-SYN05); a mudanca ainda espera a proxima leitura — canal no subpasso 3.6 |
| V3-SYN06 | Pagamento/cancelamento chega durante digitação | partial · partial · not_run · not_evaluated | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/api.ts`; `apps/menu/src/courier/render.ts` | — | mudanca aparece sem perder o campo (journey-app: V3-UX03 / V3-SYN06); descarte do rascunho de pagamento por base alterada no subpasso 3.7 |
| V3-SYN07 | Revogação com stream aberto e sem novo clique | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-SYN08 | Resposta de credencial/filial anterior chega depois da troca | partial · partial · not_run · not_evaluated | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/api.ts`; `apps/menu/src/courier/render.ts` | — | geracao e abort de leitura/comando apos gone testados (journey-app e state: V3-SYN08); mapa/worker da jornada ainda sem prova |
| V3-SYN09 | Somente GPS muda | implemented · integrated · passed · approved | `services/api/prisma/migrations/20260927180100_courier_portal_revision_triggers/migration.sql`; `apps/menu/src/courier/patch.ts`; decisão: GPS fora da revisao operacional no servidor e regiao propria no cliente | teste: courier-portal-revision.integration: tabela de colunas — GPS, rastro e lastSeenAt nao sobem a revisao; teste: journey-app: V3-UX04 / V3-SYN09: so a pilula do GPS e tocada; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904 | — |
| V3-SYN10 | Central, KDS, cliente e portal abertos com permissões distintas | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-SYN11 | Worker/socket cai e volta após eventos perdidos | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-SYN12 | Volta de Maps/Waze e bfcache repetidos | not_started · not_integrated · not_run · not_evaluated | — | — | — |

## V3-CMD — Comandos do portal

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V3-CMD01 | Timeout após commit de Concluir entrega | implemented · integrated · passed · approved | `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/state.ts`; `services/api/src/delivery/courier-link-public.controller.ts`; decisão: resultado incerto nunca vira 'nao foi registrado'; reconciliacao por observacao antes de reenviar | teste: journey-app: V3-CMD01 servidor grava, cliente perde a resposta -> Sem confirmacao, Conferir envio reenvia chave e corpo identicos, confirmado; teste: courier-portal-commands.integration: CMD01 replay devolve o recibo; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904; `3c19b574` pnpm --filter api test:e2e → 5 suites, 17/17 | — |
| V3-CMD02 | Mesma intenção reenviada | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/api.ts`; decisão: envelope congelado com intentId por gesto | teste: journey-app: V3-CMD02 toque duplo e Enter fazem uma chamada; reenvio da mesma intencao com bytes identicos; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904 | — |
| V3-CMD03 | Pagamento/rascunho alterado com intenção ainda incerta | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; decisão: canStart falso enquanto ha comando incerto no mesmo alvo | teste: state: V3-CMD03 rascunho mexido com comando em voo nao muda o envelope; teste: journey-app: alvo travado mostra o que foi enviado ate reconciliar; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904 | — |
| V3-CMD04 | Código correto seguido de falha no envio da conclusão | partial · partial · not_run · not_evaluated | — | — | codigo e entrega como uma intencao so e o estado intermediario explicito entram no subpasso 3.7 |
| V3-CMD05 | Código errado, replay do envio e nova tentativa legítima | implemented · integrated · passed · approved | `apps/menu/src/courier/app.ts`; `services/api/src/delivery/courier-link.service.ts`; decisão: codigo fora de log, storage, URL e fingerprint; recusa por tentativa velha antes de cobrar tentativa | teste: journey-app: V3-CMD05 replay do codigo errado da a mesma recusa; nova submissao usa chave nova; teste: courier-portal-commands.integration: CMD05; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904 | — |
| V3-CMD06 | Digitar sexto dígito sem gesto de concluir | implemented · integrated · passed · approved | `apps/menu/src/courier/app.ts`; decisão: conclusao so por gesto explicito | teste: journey-app: V3-CMD06 digitar seis digitos nao faz chamada; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923; `3c19b574` pnpm --filter @restaurant-os/menu test (worktree do 3.3, mesmo codigo do portal) → 904/904 | — |
| V3-CMD07 | Trocar de parada enquanto o comando anterior responde | implemented · integrated · passed · approved | `apps/menu/src/courier/state.ts`; `apps/menu/src/courier/app.ts`; `apps/menu/src/courier/patch.ts`; `apps/menu/src/courier/api.ts`; `apps/menu/src/courier/render.ts`; decisão: o aviso nomeia a parada do comando; a proxima parada vem da visao que ficou na tela, nunca de resposta descartada | teste: state: V3-CMD07: a resposta fala do alvo ORIGINAL; `2362cc7` pnpm --filter @restaurant-os/menu test → 890 pass, 0 fail, 0 skipped; `2362cc7` pnpm check:menu:browser (Chromium 141, courier-portal e courier-portal-dark) → exit 0 | — |
| V3-CMD08 | Dois dispositivos concluem a mesma tentativa com chaves diferentes | implemented · integrated · passed · approved | `services/api/src/delivery/courier-link.service.ts`; decisão: attemptNo no WHERE do CAS do Entreguei; o segundo recebe already-applied com a visao | teste: courier-portal-commands.integration: CMD08 duas chaves concorrentes, um fato; `3c19b574` pnpm gate:local -- --required --fail-fast → OK - 53 etapas; unitarios 647/9003; integracao 119/923 | — |

## V3-PAY — Pagamento na porta

| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |
| --- | --- | --- | --- | --- | --- |
| V3-PAY01 | Cliente escolheu cartão e pagou Pix na porta | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PAY02 | Pagamento dividido em dinheiro + eletrônico | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PAY03 | Pagamento parcial | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PAY04 | Entregue e não recebeu pagamento | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PAY05 | PIX_ONLINE escolhido, mas não liquidado | partial · partial · not_run · not_evaluated | `services/api/src/delivery/door-payment.ts` | — | funcao pura doorPaymentView pronta e testada (door-payment.spec.ts, 17f003b): intencao online sozinha nunca vira pago; ainda nao ligada ao portal/central (subpasso 4.2) |
| V3-PAY06 | Pagamento online comprovado durante preparação do comando | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PAY07 | Dinheiro efetivamente recebido e pagamento online posterior | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PAY08 | Fundo 30; A=70; nota100; troco30; B=50 pré-pago | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PAY09 | Meio proibido para a loja/canal ou payload inválido | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-PAY10 | Valor monetário muda durante pointerdown/submit | not_started · not_integrated · not_run · not_evaluated | — | — | — |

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
| V3-FIN02 | Abrir recibo depois de corrida sair do snapshot | partial · partial · not_run · not_evaluated | `apps/web/src/components/delivery/RunInspector.tsx` | — | leitura pelo id persistente pronta e provada (6.2: recibos da doca e do caixa iguais, corrida fora do snapshot); falta a tela (6.3) |
| V3-FIN03 | Acerto posterior à contagem inicial | partial · partial · not_run · not_evaluated | — | — | historico so de acrescimo com R1 intacto provado (6.1: FIN03a/c); falta o fluxo de correcao e a tela (6.5) |
| V3-FIN04 | Tudo pré-pago e caixa fechado | partial · partial · not_run · not_evaluated | — | — | estado SETTLED_NOTHING_TO_RECEIVE e countKind NOT_APPLICABLE provados na projecao (6.2); falta a tela |
| V3-FIN05 | Caixa fechado com valores a acertar | partial · partial · not_run · not_evaluated | `apps/web/src/components/delivery/RunCard.tsx` | — | PENDING_REGISTER_CLOSED e varredura sem falso SETTLED provados na projecao (6.2); falta painel do caixa (6.4) |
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
| V3-AI03 | Configurar capacidades distintas por entregador | implemented · integrated · passed · not_evaluated | `services/api/src/core-ai/arrival/arrival-data.service.ts`; `services/api/src/delivery/delivery.service.ts`; `services/api/prisma/migrations/20260928130000_sinapse_chegada_capacidade/migration.sql` | `37f1d7a` cd services/api && pnpm test:integration arrival.integration → passed — 20/20; entregadores com 2 e 8 itens (aprox.): a parada de 5 vai para o de 8 e a corrida traz capacity {ITEMS_APPROX, load 5, limit 8, COURIER, stops 1, maxStops 3}; sem o grande, STOP_UNPLACED diz 5 itens e limite 2; `37f1d7a` cd services/api && pnpm test:e2e sinapse-arrival-config → passed — 4/4; PATCH /delivery/couriers/:id 403 sem delivery.courier.manage e 400 fora da faixa; remuneracao igual; trilha metadata.changed = [capacityUnits, maxStops]; o plano le 8 (COURIER) e, depois do null, 6 (BRANCH); `37f1d7a` cd apps/web && node --test ./src/lib/sinapse-departures.test.mjs ./src/lib/sinapse-arrival-config.test.mjs → passed — o cartao diz '5 de 8 itens (aprox.) · 1 de 4 paradas'; o painel manda so o que mudou (null herda); `37f1d7a` pnpm gate:local -- --required --fail-fast → passed — 53 etapas verdes em 25,7 min (required) | 8.4 (37f1d7a): capacidade por entregador (NULL herda) e padrao da filial, fonte de cada numero, carga no DTO e no cartao, unidade 'itens (aprox.)' dita; nada toca remuneracao |
| V3-AI04 | Previsão de pronto vencida e motoboy ainda na rua | partial · partial · passed · not_evaluated | `services/api/src/core-ai/arrival/arrival.service.ts`; `services/api/src/core-ai/arrival/arrival-data.service.ts`; `services/api/src/delivery/delivery-kitchen-schedule.ts` | `21cddfa` cd services/api && npx jest --config ./test/jest-unit.json arrival-data.service (spec de e2d8de7 sobre o arrival-data.service.ts de 21cddfa) → failed (vermelho esperado) — 7 falhas: presenca returned, pronto pelo predicado do despacho, forecastExpired do retrato, rotulo ticket-duration-approx e a contagem de consultas escopadas; `21cddfa` cd services/api && pnpm test:integration arrival.integration (spec de e2d8de7 sobre o codigo de 21cddfa) → failed (vermelho esperado) — 4 falhas: comanda pronta com pedido IN_PREPARATION virava observado; previsao vencida fora da virada do minuto sem KITCHEN_FORECAST_EXPIRED e sem blockedBy COURIER; entregador recolhido com parada ATRIBUIDA fora do plano; versao das entradas; `e2d8de7` cd services/api && pnpm test:integration arrival.integration && npx jest --config ./test/jest-unit.json src/core-ai/arrival src/delivery/departure-eligibility → passed — integracao 15/15 (WAIT com [KITCHEN_FORECAST_EXPIRED, COURIER_RETURN_OVERDUE] e dica blockedBy COURIER; recolhido com parada atribuida vira DEPART_NOW aplicavel); unitarios 171/171 (tabela de blockedBy, presenca returned, predicado unico); `c1da120` pnpm gate:local -- --required --fail-fast → passed — 53 etapas verdes em 25,0 min (required), inclusive integracao 926/926 e orcamento de peso (delivery 398,25 KiB) | 8.1: DEPART_NOW exige pronto observado (77a9f83). 8.2 (e2d8de7): predicado unico departureEligibility no despacho e na Sinapse, presenca returned, forecastExpired do retrato no DTO, blockedBy na dica da cozinha e 'previsao vencida, ainda em preparo' no cartao. Falta a aplicacao do plano com 409 SINAPSE_NOT_APPLICABLE (8.7) e a trava de presenca no despacho (5.1) |
| V3-AI05 | Perfil de embalagem/qualidade cadastrado | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-AI06 | Sem amostra de qualidade | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-AI07 | Aplicar sugestão versus atribuição manual concorrente | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-AI08 | Prévia aceita e corrida efetivamente despachada | not_started · not_integrated · not_run · not_evaluated | — | — | — |
| V3-AI09 | Duas filiais com modos diferentes e kill switch global | implemented · integrated · passed · not_evaluated | `services/api/src/core-ai/arrival/arrival-mode.ts`; `services/api/src/core-ai/arrival/arrival-config.ts`; `services/api/prisma/migrations/20260928120000_sinapse_chegada_config_da_filial/migration.sql` | `fd4c574` cd services/api && pnpm test:integration arrival.integration → passed — 19/19; duas filiais (ASSIST e OBSERVE) com sugestao e dica so na ASSIST e 409 SINAPSE_DECISION_NOT_SHOWN na OBSERVE; ambiente OFF grava zero AiDecisionLog e /action e 409 SINAPSE_MODE_OFF; configuracao com revisao, 412, motivo, ASSIST acima do teto 400, auditoria e aviso depois do commit; ligar o ASSIST e rodar a doca nao muda filial, BranchSettings, pedido, entrega, pagamentos nem pedidos ao parceiro; `fd4c574` cd services/api && pnpm test:e2e sinapse-arrival-config && npx jest --config ./test/jest-unit.json arrival-mode → passed — e2e 3/3 pela porta HTTP com login real (403 sem delivery.config.manage, 428 sem If-Match, 400 sem Idempotency-Key, replay igual, 412, 400 ASSIST acima do teto do tenant); tabela-verdade das 18 combinacoes de resolveArrivalMode; `fd4c574` node scripts/drill-migration-review-local.mjs --postgres-bin <pg18> --report docs/releases/evidence/migration-sinapse-chegada-local-2026-09-28.json → passed — PostgreSQL 18.4, 32 grupos PASS; janela da Sinapse com 0 findings depois da excecao exata do ADD VALUE; leitor e escritor N-1 do livro de flags provados; `8faca27` pnpm gate:local -- --required --fail-fast → passed — 53 etapas verdes em 24,9 min (required) | 8.3 (fd4c574): modo em tres camadas (ambiente x chave do tenant x filial), OFF sem leitura nem escrita, /action so em decisao ASSIST, configuracao da filial com If-Match, auditoria e realtime, painel lazy nas Configuracoes. Aceite pendente: a recusa da APLICACAO em filial nao-ASSIST e 8.7, e o spec de arquitetura (core-ai/arrival sem import de pagamentos, integracoes ou precos) entra no 8.4 |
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
| V2-C07 | Reserva com motoboy ainda na rua | unknown · unknown · not_run · not_evaluated | — | — | — |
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
| V2-U05 | Despacho com composição conhecida | unknown · unknown · not_run · not_evaluated | — | — | — |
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
| V2-U22 | Histórico/caixa após recolhimento | unknown · unknown · not_run · not_evaluated | — | — | — |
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
