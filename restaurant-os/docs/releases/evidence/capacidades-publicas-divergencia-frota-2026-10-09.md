# PUBLIC_* divergentes entre a API e os workers — leitura do código, 09/10/2026

Base: `main` `17796c58`. Candidato com as mudanças: `c57769e2`. Nada aqui foi
lido da Railway; o estado de produção é o da
[leitura de 26/09](./owner-reports-2026-09-26-sessao-local.md) (A6):
`PUBLIC_DELIVERY`, `PUBLIC_ADDRESS_MAP`, `PUBLIC_CARD_ONLINE` e
`PUBLIC_PIX_ONLINE` em `true` na API e `false` nos quatro workers;
`PUBLIC_COUPON`, `PUBLIC_VOUCHER_ON_DELIVERY`, `PUBLIC_PICKUP`,
`PUBLIC_STOREFRONT` e `COURIER_LINK` em `true` nos cinco.

## 1. Quem lê cada flag

Toda leitura passa por `resolveReleaseCapabilitiesFrom`
(`services/api/src/config/release-capabilities.ts`), sobre a env **do processo
que roda**. API e workers sobem do mesmo `AppModule`; o que muda é o que cada
processo executa: a API serve HTTP, `worker` (papel `critical`) roda a lane
crítica, `worker-outbound` a lane de saída, `worker-analytics` a analítica e
`kafka-consumer` só o inbox de Kafka.

| Flag                 | API (HTTP)                                                                                                                                      | worker crítico (jobs)                                                                                    | outbound / analytics / kafka |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `PUBLIC_DELIVERY`    | cotação, criação e aceite do pedido do link (`public-store.controller.ts`, `public-order.service.ts:768`, `public-order-inbox.service.ts:1352`) | **sim**: aceite automático do pedido pago liberado pela varredura (`public-order-inbox.service.ts:1352`) | não alcançam leitor          |
| `PUBLIC_PIX_ONLINE`  | emissão, payload da loja, recebimento manual (`payments.controller.ts:213`, `bills.service.ts:1466`, `mercadopago-oauth.service.ts:877`)        | **sim**: mesmo aceite (`public-order-inbox.service.ts:1363`)                                             | não alcançam leitor          |
| `PUBLIC_CARD_ONLINE` | idem, trilho de cartão                                                                                                                          | **sim**: mesmo aceite (`public-order-inbox.service.ts:1363`)                                             | não alcançam leitor          |
| `PUBLIC_ADDRESS_MAP` | pino/GPS na cotação e colunas de endereço (`public-store.controller.ts:1030`, `public-order.service.ts:943,1532`)                               | não                                                                                                      | não                          |

O caminho do worker: `public-order.expire` e `payment.reconcile` são da lane
crítica (`background-jobs.types.ts:146,163`). Os dois liquidam cobrança presa
(`background-job.processor.ts:335,394`) e chamam
`releaseAfterPayment` (`payment-charges.service.ts:4937`,
`public-order-expiry.service.ts:486,593`), que roda o aceite automático
(`public-order-inbox.service.ts:833` → `aceitarAutomaticamente` → `aceitarTicket`,
linha 1244), e é ali que as três flags são lidas.

## 2. A divergência muda comportamento hoje?

Sim, num caso, e não move dinheiro:

- **Entrega:** pedido de entrega retido até o pagamento, numa filial com
  aceite automático, liberado pela **varredura** do worker crítico (webhook
  perdido ou atrasado): `aceitarTicket` recusa com "Entrega indisponível neste
  momento", o automático falha (`public_order_auto_accept_failed`) e o pedido
  cai na fila humana. O mesmo pedido liberado pelo webhook, na API, é aceito
  sozinho. Nada é perdido; o operador precisa aceitar à mão.
- **Pix e cartão online:** com a flag `false`, o worker usa o caminho de
  "dreno" — só aceita se houver cobrança `PAID`/`SETTLED`. Depois da
  liberação a cobrança já está paga, então o desfecho é o mesmo; só há uma
  consulta a mais.
- **Liquidação, estorno e conciliação** não leem nenhuma `PUBLIC_*`: a
  varredura de cobrança e o executor de `RefundIntent` andam igual nos dois
  valores.
- `PUBLIC_ADDRESS_MAP` não é lida em worker.

## 3. Valores decididos

| Flag                                    | Decisão registrada                                                                                             | Valor                             |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `PUBLIC_DELIVERY`, `PUBLIC_ADDRESS_MAP` | [delivery público, 27/08](../delivery-publico-decisao-do-dono-2026-08-27.md), passo operacional 1              | `true` (canário; piloto pendente) |
| `PUBLIC_PIX_ONLINE`                     | [Pix online, 18/08](../px-online-decisao-do-dono-2026-08-18.md) e canário de 25/08 (`release-capabilities.ts`) | `true`                            |
| `PUBLIC_CARD_ONLINE`                    | [cartão online, 26/08](../cartao-online-decisao-do-dono-2026-08-26.md)                                         | `true`                            |

O manifesto beta dizia `false` para as duas primeiras — consequência da
parede `DL_01_NOT_CERTIFIED`, que caiu em 27/08 — e foi alinhado à decisão
(perfil, manifesto e template REL-01), com `false` como freio em
`BETA_PROFILE_CANARY_REVERSIBLE`. A decisão manda ligar em produção; ela não
certifica nada: o piloto do dono e o critério de reversão seguem no arquivo de
27/08.

**Decisão que falta, não inventada:** `COURIER_LINK` está `true` nos cinco
serviços (leitura de 26/09) e o perfil diz `false`. Não há decisão registrada
de ligar o portal do entregador; o manifesto não foi mudado. O dono decide:
registrar a decisão (e então o perfil vira `true`) ou desligar nos cinco.

**Atualização no mesmo dia:** o dono decidiu manter `COURIER_LINK` ligado
([decisão de 09/10](../courier-link-decisao-do-dono-2026-10-09.md)); perfil,
manifesto e template REL-01 passaram a `"true"`, com `false` como freio. O
parágrafo acima fica como o estado antes da decisão.

## 4. O que impede a próxima divergência

- `/health/fleet` compara as capacidades **pedidas** (env crua) pelos cinco
  processos. Divergência vira `capability-drift` com a chave e quem pede cada
  valor; a rota responde 503 e o vigia externo avisa o dono ("discorda sobre
  quais recursos estão ligados"). Fica fora da métrica operacional, como a
  deriva de commit, para uma troca de variável em andamento não tocar SEV1.
- Compara-se o pedido, não o resolvido: `PUBLIC_CUSTOMER_LOGIN` resolve
  `false` nos workers sem captcha por desenho (`servesAnonymousRoutes`).
- O inventário de capacidades (`deploy/railway/capability-inventory.json`)
  dizia que a API é o serviço `MaWall` na Railway; `MaWall` é o painel. Agora
  diz `intelligent-charm` e um teste amarra os nomes aos do coletor.

Os passos na Railway estão em
[railway-inventory.md](../../runbooks/railway-inventory.md), seção "Alinhar
as capacidades nos cinco serviços".
