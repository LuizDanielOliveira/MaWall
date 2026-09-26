# Entregas V2 — registro de execução

Base revalidada: `main@6dfcae9271d515e532e73ec30d98add7d90fc4b2` (26/09/2026), branch de
trabalho `permis/gracious-albattani-ej9gob`. Este registro é atualizado por incremento; os
níveis de cada requisito estão em [`checklist-mestre.md`](checklist-mestre.md) e a
cadeia entrada→escrita→evento→consumo→prova em [`matriz-rastreabilidade.md`](matriz-rastreabilidade.md).

Vocabulário dos níveis (nunca cumulativos): `não iniciado` · `implementado` · `integrado` ·
`testado automaticamente` · `validado visualmente` · `medido em laboratório` ·
`validado em aparelho` · `validado com parceiro` · `validado em produção`.

## Ambiente desta execução

| Item | Valor |
| --- | --- |
| Node / pnpm | v22.22.2 / 11.26.0 (o manifesto pede 22.23.2; `pnpm install --frozen-lockfile` avisa e segue) |
| Postgres | 16.13 local, cluster descartável em `/var/lib/postgresql/mawall`, usuário `restaurant` |
| Redis | 7 local, sem persistência |
| Navegador | Chromium 1194 (Playwright) em `/opt/pw-browsers`; sem GPU dedicada; sem acesso a tiles/SDK externos |
| Aparelho físico / sandbox iFood / produção | não disponíveis nesta sessão — provas marcadas como pendentes |

## Incremento 1 — inventário, reprodução e baseline (26/09)

- **Inventário** da cadeia (produtores/consumidores) registrado na matriz. Pontos de entrada
  confirmados: `courier-link.service.ts#reportDelivered` já grava `DELIVERED` + `deliveredAt`
  sem `settledAt` (19/09); `confirmReturn` ainda exige `settledAt`; `geo-sim.ts#movementStart`
  ancorava a perna k>1 em `saída + soma das pernas planejadas`; `readOverview` envia
  `routeDurationSec` nulo para parada não-`DISPATCHED`; não existe identidade persistente de
  corrida (`runKeyOf = courierId@dispatchedAt`).
- **Reprodução do defeito A→B** em teste executável:
  `apps/web/src/lib/a-perna-seguinte-nasce-do-fato.test.mjs`. Na base, 5 de 8 cenários falham:
  B parte às 20:10 (plano) com A entregue às 20:07 ou 20:18 (fato); com `simSpeed` 10 a moto
  fica parada em A porque o offset planejado não era escalado.
- **Baseline** (build de produção do painel, mesma máquina, sem GPU):
  `RoutesDeliveries` 101,63 kB (29,50 kB gzip); `LeafletDeliveryMap` 165,56 kB (49,16 kB gzip);
  CSS da rota 111,4 kB bruto; `pnpm check:web:bundle` PASS em todas as rotas. Suíte web:
  3.283 testes em 78 s. Smoke da suíte de integração contra o Postgres local: OK (schema
  descartável criado, migrations aplicadas).
- **Limitações registradas**: sem acesso de rede aos provedores de mapa (Mapbox/tiles), o
  benchmark de fluidez com o renderizador real depende de fixtures locais; sem aparelho físico,
  toda meta "em aparelho" fica pendente.

## Incremento 2 — A→B→retorno pelo fato (26/09)

- `geo-sim.ts`: novo `RunStop.startsAt` e `completionStamp()`; `movementStart` ancora a perna k>1
  no fato aceito da anterior e mantém `startedAt − offsetSec = saída da loja` para a promessa; a
  volta nasce da conclusão da última parada, nunca de `settledAt`; o fato entra na assinatura
  da corrida (reconcile dos dois motores).
- `RoutesDeliveries.tsx` (ActiveRow): cronômetro da volta conta da conclusão, sem exigir
  `settledAt`; "voltou" por ETA vencido foi removido — o rótulo passou a ser
  `timerReturnSpent` ("volta prevista passou").
- `uma-moto-por-corrida.contract.test.mjs`: o cenário que fixava o plano foi substituído pelo
  contrato novo, com explicação.
- Comentários contraditórios atualizados (`courier-run.ts`, `api.ts`).
- Prova: 8/8 no teste novo; suíte web completa 3.283/3.283.

## Incremento 3 — corrida persistente, Recolher em um comando, declaração no portal (26/09)

Executado por duas frentes paralelas (backend da corrida; portal do motoboy) e integrado nesta
árvore. CI remoto não executa nesta data (ver seção "CI"); toda prova abaixo é local.

- **Despacho** cria a `DeliveryRun` na mesma transação que carimba `DISPATCHED` e grava `runId`
  em todas as paradas embarcadas; `changeFundCents` opcional no `DispatchDeliveryDto`; `unassign`
  zera `runId`. Entrega sem entregador continua sem corrida (nulo é nulo).
- **Módulo puro** `delivery-run-collect.ts`: espécie esperada, composição (vendas em dinheiro,
  fundo devolvido, eletrônicos, pré-pagos, já acertados, desconhecidos), bloqueios
  (`STOP_PENDING`, `CODE_PENDING`, `ALREADY_COLLECTED`, `PAYMENT_UNKNOWN`), fase derivada e
  `summaryVersion` (sha256 das entradas). Exemplo do roteiro provado: fundo 30 + A dinheiro 70
  com nota 100 + B 50 online → espécie 100, receita em dinheiro 70, fundo 30, pré-pago 50.
- **Comando** `POST /delivery/runs/:runId/collect` (`delivery.deliver` **e** `delivery.return`,
  `Idempotency-Key` obrigatório, `If-Match` com a versão): journal de domínio
  `delivery.run.collect` (escopo registrado em `money-command-scopes.ts`, expiração permanente);
  uma transação: travas conta→entrega ordenadas por id → materialização do grupo legado → releitura
  → versão/resumo/bloqueios → caixa `FOR SHARE` só com dinheiro a acertar → baixa parada a parada
  pelo **mesmo núcleo** da baixa unitária (`settleDeliveryWithin`) → retorno em todas as paradas
  entregues e na corrida (`returnSource COLLECT`, relato do motoboy preservado) → recibo único,
  composição, `settlementPendingReason`, `closedAt`, `version++` por CAS → auditoria
  (`delivery.settled` por parada com `via RUN_COLLECT`, `delivery.run.returned`,
  `delivery.run.collected`, `delivery.run.difference`). Caixa fechado = `200` com `settlement
  PENDING` e nenhum pagamento gravado; a segunda chamada acerta e fecha.
- **Leituras**: `GET /delivery/runs/:runId`, `GET /delivery/runs/:runId/receipt`; `map-snapshot`
  e `overview` passam a trazer `runs[]` (persistidas e legadas por `courierId+dispatchedAt`) e
  `runId`/`courierDeclared*` por entrega.
- **Legado**: `confirmReturn` deixa de exigir `settledAt` e passa pelo helper comum de retorno;
  baixa unitária e retorno unitário recalculam o fechamento da corrida
  (`refreshRunClosureWithin`); ambos emitem `delivery.run.updated`.
- **Portal**: `POST /run/:token/stops/:id/delivered` aceita a declaração
  `{ paymentMethod?, tenderedCents? }` (recusa em pré-pago; nota só com dinheiro), gravada no
  mesmo CAS do `DELIVERED`; `payment.declared`/`needsDeclaration` na view; seletor segmentado no
  cartão ativo (alvos 48 px) só quando a forma é desconhecida; após "Entreguei": "Próxima: código ·
  bairro" com foco no próximo cartão, sem voltar ao topo; resumo curto na última parada.
  `DeliveryRun.returnDueAt` e `courierReportedReturnAt` carimbados pelo portal quando há `runId`.
- **Inventários**: autoridade de rotas, idempotência HTTP e DI atualizados; `check:tenant-query-scoping`
  OK (uma melhoria, baseline não apertada); `check:tenant-isolation` OK.
- **Provas (locais)**: API typecheck OK; unit `src/delivery` + inventários + grafo: 51 suítes /
  593 testes (frente) e 50 suítes / 557 testes (re-execução do orquestrador após integrar);
  integração Postgres real `delivery/`: 7 suítes / 60 testes (inclui
  `delivery-run-collect.integration.spec.ts`, 9 cenários: caminho normal, mesma chave → mesmo
  recibo e um recebimento, chave nova → 409, caixa fechado → pendente → acerto posterior, parada em
  rota → 409, If-Match velho, pagamento parcial na viagem, legado materializado, duas corridas do
  mesmo motoboy, concorrência); portal: 227 testes (+23) e typecheck OK.
- **Follow-up aplicado**: `journey-harness.ts` apaga `DeliveryRun` antes de `Courier` (FK RESTRICT).

## Incremento 5a — a doca por corrida (26/09)

- Três vistas de trabalho (**Saídas**, **Na rua**, **Recolher**) sobre os eixos do domínio
  (`delivery-dock-views.ts`: `projectDockRuns`, `viewOf` sem `settledAt`, contadores com unidade
  "N corridas · M paradas"); cartão de corrida (`RunCard.tsx`, key = `run.id`, `data-phase`),
  linha da corrida (`RunLine.tsx`: nós de 44 px, estados por contraste **e** padrão, ligada à
  seleção do mapa), inspetor único não modal (`RunInspector.tsx`, foco devolvido ao gatilho).
- Recolher em um gesto: resumo do próprio snapshot (`collect`), CTA "Recolher R$ X" com valor
  tabular e nunca animado; `Idempotency-Key` por gesto (reaproveitada em rede/timeout, trocada só
  em sucesso/recusa nomeada) e `If-Match` com a versão; estados `collecting → confirming →
  uncertain/conflict/stopsPending/paymentUnknown/alreadyCollected/differenceUnresolved/pending/done`
  (`run-collect.ts`, puro); 409 com `current` aplicado ao cache sem refetch; caixa fechado mostra
  "Retorno registrado · acerto pendente" e nunca "recolhido"; baixa/retorno por parada viram exceção
  atrás de "Mais" no inspetor.
- Estados honestos: skeleton só de opacidade, erro, dados velhos com idade, vazio confirmado
  distinto de consulta falha; refetch não remonta cartões; reordenação ancorada com "N novas".
- Seletor de qualidade do mapa (Automático/Completo/Leve, `localStorage rd-map-quality`) passa
  `qualityMode`/`onEffectiveQualityChange` aos dois motores.
- Provas: `delivery-run-dock.behavior.test.mjs` (19 casos: U01–U03, U05–U11, U13, U14, U23, M01,
  M05, M06, M13, caixa fechado), `run-collect.test.mjs`, `delivery-dock-views.test.mjs`; typecheck
  OK; build OK; `check-web-design-contract` PASS; `check-token-adoption` OK;
  `check-web-accessibility-contract` PASS 68; gate de navegador `--route=/app/delivery` em 6
  viewports sem falhas nem erros de runtime.
- **Bloqueio aberto**: `check-web-bundle-budget` reprova a rota `/app/delivery` em 410,35 KiB
  (teto 400): a rota tinha ~3,7 KiB de folga na base; a doca soma ≈7 KiB e os motores de mapa
  ≈6,9 KiB. Tratamento planejado: carregar o invólucro do Mapbox sob demanda (no ambiente sem
  token ele é peso morto) e modelar no gate os dois motores como alternativas, nunca subir o teto.
- Follow-ups registrados: `DELIVERY_RUN_SPLIT` cai no ramo genérico; prontidão de cozinha não
  viaja no DTO (frases "Aguardando cozinha"/"Pronto para sair" dependem disso).

## CI remoto

Todos os runs do GitHub Actions desta branch — e da `main` desde ~18/09 — terminam em
`startup_failure` sob o pseudo-workflow "BuildFailed", antes de qualquer job. Não é deste diff
(`.github/workflows` intocado; o problema precede a branch e está registrado em
`docs/program/current-state.md`). Comentário único no PR #375 explica; a validação segue local.
