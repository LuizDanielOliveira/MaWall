# Entregas V2 — corrida, recolhimento e contratos

Este documento fixa o modelo que o código implementa nesta frente. Ele descreve o que **está**
no repositório, não uma aspiração; onde algo ainda não está integrado, a matriz de
rastreabilidade diz o nível alcançado.

## 1. Eixos de estado (nenhum deles substitui outro)

| Eixo | Onde vive | Valores | Quem escreve |
| --- | --- | --- | --- |
| Pedido/produção | `Order.status`, `KitchenTicket` | aceito, em preparo, pronto, concluído, cancelado | cozinha/passe; a baixa da loja pública conclui o pedido com corrida |
| Parada física | `DeliveryOrder.status` + `deliveredAt`, `arrivedAt`, `courierReportedDeliveredAt` | PENDING, ASSIGNED, DISPATCHED, DELIVERED, CANCELLED | despacho (DISPATCHED), **portal** ("Entreguei" → DELIVERED + `deliveredAt`), baixa legada preserva `deliveredAt` |
| Corrida | `DeliveryRun` (+ `DeliveryOrder.runId`) | fase derivada: na rua → voltando → na loja → fechada | despacho cria; portal carimba `returnDueAt`/`courierReportedReturnAt`; **Recolher** registra presença, acerto e fechamento |
| Plano da corrida (Entregas V3, inc. 5) | `DeliveryRun.planRevision` + `DeliveryRunPlanRevision` (sequência, pernas, volta, ponto de partida, carimbos do portal); `DeliveryOrder.leg*` | revisão 1 no despacho; N ≥ 2 a cada replanejamento publicado | despacho (revisão 1); **Publicar a rota** (replanejamento); portal carimba recebido e ciência |
| Pagamento do cliente | `Bill`, `ExternalPaymentRecord`, `DeliveryOrder.paymentStatus/paymentMethod/amountReceivedCents/changeCents`, `courierDeclared*` | devido, declarado (motoboy), comprovado (online/parceiro), recebido (loja), parcial | intenção do ticket; **declaração** do portal; **recebimento** só no acerto da loja |
| Custódia/acerto | `DeliveryOrder.settledAt`, `DeliveryRun.changeFundCents`, `collectedCashCents`, `collectionSummary`, `settlementPendingReason` | com o motoboy, recolhido, divergente, pendente | só o acerto da loja (Recolher, ou baixa legada por parada) |
| Disponibilidade | `Courier.status`, corridas abertas | presente, em rota, indisponível | despacho (ON_ROUTE); retorno registrado libera se não sobra nada |

Invariantes: entregue não é dinheiro na gaveta (`DELIVERED` com `settledAt` nulo é o estado
normal entre a porta e o retorno); voltou não é acerto conciliado (`returnedAt` com
`settlementPendingReason`); previsão vencida não é presença; reservado não é chegou.

## 2. Autoridade por campo

| Campo | Autoridade | Nunca escrito por |
| --- | --- | --- |
| `status DELIVERED`, `deliveredAt` | portal ("Entreguei", relógio da porta); baixa legada só preenche se ausente | relógio/ETA da tela; recolhimento |
| `courierReported*`, `courierDeclared*` | portal | central |
| `settledAt`, `ExternalPaymentRecord` | acerto da loja (Recolher / baixa legada) | portal; tempo |
| `returnedAt` (parada) e `DeliveryRun.returnedAt/returnSource` | quem observa a presença: Recolher (`COLLECT`), confirmação legada (`LEGACY_STOP`); o relato do motoboy é preservado e a origem registrada | GPS/geocerca (só indício), timer |
| `returnDueAt` | servidor, no "Entreguei" da última parada (fato + volta medida) | tela |
| `runId` | despacho; materialização do grupo legado no primeiro recolhimento ou pelo `delivery:legacy-runs --apply` (Entregas V3 5.8) | qualquer tela |
| `planRevision`, revisões do plano, `leg*` | despacho (revisão 1) e publicação do replanejamento, com `If-Match` da revisão e a chave da prévia | portal; mapa; relógio |
| `portalReceivedAt`, `portalAcknowledgedAt` | portal (recebido sozinho ao aplicar a vista; "Entendi"); o primeiro carimbo vence | central |

## 3. Corrida (`DeliveryRun`) — o que é fato, o que é derivado

Fatos: saída (`dispatchedAt`, `dispatchedBy`), fundo de troco entregue (`changeFundCents`, nulo
= não registrado), volta prevista, relato de volta, presença observada e sua origem,
recolhimento (`collectedAt/By`, `collectedCashCents`, `collectionSummary`, `collectionReceiptId`),
acerto pendente e seu motivo, fechamento. Derivados na leitura: contagens, parada da vez
(`leadIndexOf`), fase, espécie esperada e `summaryVersion`.

Legado: linhas anteriores a 26/09 têm `runId` nulo. Só o SERVIDOR as agrupa, por `courierId +
dispatchedAt` idêntico (`readRunSources`), e expõe a corrida legada com id
`legacy:<courierId>@<ISO>`; desde as Entregas V3 (5.4) o mapa e a doca leem `runs[]` do servidor
e não agrupam nada no cliente (`runKeyOf` saiu). Duas saídas materializam a `DeliveryRun` e
carimbam `runId` no grupo:
- o primeiro recolhimento sobre o id legado, na mesma transação;
- o CLI `delivery:legacy-runs --tenant=<id> --apply --confirm-tenant=<id>` (Entregas V3 5.8),
  grupo a grupo, sob trava, só para grupo ABERTO e não ambíguo, com `dispatchedBy` nulo e
  revisão 1 sem linha de revisão (o plano do legado é inferido da cadeia). Sem `--apply` o mesmo
  comando é só leitura: o inventário e o plano do que seria materializado. Produção só com
  autorização por escrito, e sempre depois do dry-run.

Linha ambígua (o mesmo par com e sem `runId`) fica legada nos dois caminhos
(`DELIVERY_RUN_SPLIT`). Retirada do adaptador: quando o legado aberto ficar em zero em todos os
tenants por sete dias seguidos (o inventário e a métrica `delivery_legacy_run_groups` dizem),
saem os ramos legados de `readRunSources`, `readRun` e do recolhimento, e o id `legacy:` passa a
responder 410 com mensagem legível.

Plano (Entregas V3, inc. 5): a revisão em vigor é a referência operacional da corrida
(`run-progress.ts`): próxima parada pela ordem do plano, perna seguinte a partir do último fato
aceito, volta a partir do último fato, divergências (parada tirada, ordem da rua, endereço,
origem da perna ou da volta). O mesmo cálculo alimenta a central, o mapa e o portal.

## 4. Fluxo normal e exceções

```
Despachar (delivery.dispatch) ─ cria DeliveryRun, carimba runId, ON_ROUTE
Portal: Entreguei A ─ DELIVERED + deliveredAt; perna B parte deste fato (geo-sim.startsAt)
Portal: Entreguei B ─ DELIVERED; returnDueAt = fato + volta medida (parada e corrida)
[Portal: Voltei] ─ courierReportedReturnAt (relato; opcional)
[Central: Revisar a corrida] ─ prévia (revisão base) → Publicar a rota (If-Match revisão, chave da
  prévia): revisão N+1, pernas refeitas a partir do ponto operacional, dinheiro intacto; o portal
  acorda pela revisão e mostra "Rota atualizada pela loja", carimba recebido e, no "Entendi", ciência
Recolher (delivery.deliver + delivery.return, Idempotency-Key, If-Match versão) ─ uma transação:
  locks conta→entrega→caixa (ordem por id) · relê tudo · confere versão e summaryVersion
  · acerta cada parada não acertada pelo núcleo da baixa · registra presença · libera entregador
  · recibo único · fecha a corrida
```

Exceções, todas no mesmo contexto do cartão/inspetor: parada ainda na rua (409
`DELIVERY_RUN_STOPS_PENDING`), código da porta pendente, método desconhecido (400
`DELIVERY_RUN_PAYMENT_UNKNOWN` → resolução por parada), diferença de espécie (exige motivo;
nunca ajusta receita), resumo/versão mudou (409 com o resumo atual; novo gesto), caixa fechado
(**200** com `settlement: PENDING` e `settlementPendingReason: CASH_REGISTER_CLOSED`: retorno
registrado, nenhum pagamento gravado, corrida aberta até "Acertar agora").

Idempotência: journal de domínio (`IdempotencyService.run`, scope `delivery.run.collect`,
expiração permanente como a baixa). Mesma chave → mesmo recibo; chave diferente sobre corrida já
recolhida → 409 `DELIVERY_RUN_ALREADY_COLLECTED`; timeout após commit → replay recupera pelo
`collectionReceiptId`. O unique de `ExternalPaymentRecord.idempotencyKeyId` continua protegendo
contra segundo recebimento.

## 5. Contrato da API (resumo; o texto completo está no prompt das frentes e nos DTOs)

- `GET /delivery/map-snapshot`: por entrega `runId`, `courierDeclared*`; no topo `runs: DeliveryRunDto[]`
  com `collect` (espécie esperada, composição, eletrônicos, pré-pagos, desconhecidos, bloqueios,
  `summaryVersion`).
- `GET /delivery/runs/:runId`, `POST /delivery/runs/:runId/collect`, `GET /delivery/runs/:runId/receipt`.
- Portal: `POST /run/:token/stops/:id/delivered` aceita `{ paymentMethod?, tenderedCents? }`
  (declaração; recusada em parada pré-paga); a view expõe `payment.declared` e `needsDeclaration`.
- Realtime: `delivery.updated` por parada e `delivery.run.updated` por corrida; `courier.position`
  invalida só mapa e entregadores.
- Replanejamento (Entregas V3 5.5): `POST /delivery/runs/:runId/replan/preview` e
  `.../replan/apply` (`If-Match: "<revisão>"`, chave da prévia; 409 STALE com as mudanças
  legíveis, `PLAN_REVISION_CONFLICT`, `REPLAN_EXPIRED`; nada aplicado pela metade). O DTO da
  corrida traz `plan` (revisão, hora, carimbos do portal, `ackRequired`) e `progress`.
- Portal (Entregas V3 5.7): a vista traz `planUpdate` e `run.removedStops` (só código e bairro);
  `POST /run/:token/plan/received` e `.../plan/ack` com `{runId, revision}`, só a corrida ativa e
  a revisão em vigor (409 `COURIER_PLAN_STALE`), sem subir a revisão do portal.

Endpoints legados (`/deliver`, `/return` por parada) continuam existindo, delegando ao mesmo
núcleo, sem exigir baixa para registrar presença; no painel eles vivem como exceção no inspetor.

## 6. Permissões e privacidade

Recolher exige `delivery.deliver` (dinheiro) **e** `delivery.return` (presença) — nenhuma
permissão genérica de visualização ou despacho herda poder financeiro. O portal só atua nas
paradas da sua credencial e o código da porta continua sem viajar para o painel. Eventos de
socket carregam só identificadores. O cliente público vê só o próprio pedido (allow-list
inalterada; `ENTREGUE` nasce do fato físico).

## 7. Compatibilidade e rollback

- Migração `20260926150000_delivery_run_e_recolhimento` é aditiva (tabela nova, colunas nulas,
  índice, FKs compostas validadas). Clientes antigos ignoram `runId`/`runs` e continuam lendo
  `status`, `settledAt`, `returnedAt`. Nenhum enum mudou.
- Rollback de código: reverter os commits desta frente mantém dados íntegros; corridas já
  recolhidas permanecem com `settledAt`/`returnedAt` nas paradas (o legado lê isso). Rollback de
  schema (derivado): derrubar índice e colunas novas de `DeliveryOrder` e a tabela `DeliveryRun`
  — nenhum evento físico ou financeiro vive só nela (pagamentos estão em `ExternalPaymentRecord`
  e nas colunas de acerto da parada).
- Flags: o novo recolhimento não liga integrações, automações de IA nem capacidades públicas. O
  modo visual do mapa (Automático/Completo/Leve) é preferência por aparelho, não flag de negócio.
- Durante o rollout, uma corrida tem uma só geração de autoridade: o comando por corrida recusa
  paradas já acertadas por outro caminho (entram em `alreadySettledCents`) e a baixa legada
  recusa parada já recolhida (CAS `settledAt null`).

## 8. O que este documento não afirma

Nenhuma validação em produção, com parceiro (sandbox iFood) ou em aparelho físico foi feita
nesta sessão. Os níveis por requisito estão no checklist mestre.
