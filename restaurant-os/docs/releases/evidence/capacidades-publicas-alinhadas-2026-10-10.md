# Capacidades públicas alinhadas na frota em 10/10/2026

Fecha a divergência descrita em
[capacidades-publicas-divergencia-frota-2026-10-09.md](capacidades-publicas-divergencia-frota-2026-10-09.md):
a API tinha `PUBLIC_DELIVERY`, `PUBLIC_ADDRESS_MAP`, `PUBLIC_CARD_ONLINE` e
`PUBLIC_PIX_ONLINE` em `true` e os quatro workers em `false`, o que fazia um
pedido de entrega pago e liberado pela varredura cair na fila manual.

O dono autorizou a troca no chat da sessão local em 10/10/2026 ("Agora"), em
resposta à pergunta sobre quando alinhar. Nenhum valor de segredo está neste
arquivo; só nomes de variáveis e os quatro valores booleanos.

## Antes (leitura das 18:5x UTC)

| Serviço                          | As quatro flags | Pré-requisitos (`PUBLIC_STOREFRONT`, `PUBLIC_STORE_ENABLED`, `DELIVERY_ENABLED`) |
| -------------------------------- | --------------- | -------------------------------------------------------------------------------- |
| `intelligent-charm` (API)        | `true`          | `true`                                                                           |
| `restaurant-os-worker`           | `false`         | `true`                                                                           |
| `restaurant-os-worker-analytics` | `false`         | `true`                                                                           |
| `restaurant-os-worker-outbound`  | `false`         | `true`                                                                           |
| `restaurant-os-kafka-consumer`   | `false`         | `true`                                                                           |

`PUBLIC_CUSTOMER_LOGIN` (`false`), `PUBLIC_CUSTOMER_PASSWORD_LOGIN` (`true`),
`PUBLIC_TABLE` (`true`) e `COURIER_LINK` (`true`) já eram iguais nos cinco.

## A troca

As quatro variáveis de cada serviço entraram na mesma alteração
(`railway variable set`, com projeto e ambiente de produção explícitos), que
dispara um deploy. Um serviço de cada vez no começo: o primeiro serviu de
canário para o pré-deploy aceitar a combinação.

| Serviço                          | Troca (UTC) | Deployment | Estado final       |
| -------------------------------- | ----------- | ---------- | ------------------ |
| `restaurant-os-worker-analytics` | 20:16:28    | `200bf902` | `SUCCESS`          |
| `restaurant-os-kafka-consumer`   | 20:25:07    | `ce61a0e5` | `SUCCESS` às 20:31 |
| `restaurant-os-worker-outbound`  | 20:25:14    | `7e14f701` | `SUCCESS` às 20:31 |
| `restaurant-os-worker`           | 20:31:54    | `040e612a` | `SUCCESS` às 20:36 |

Os quatro deployments são do mesmo commit que já estava no ar (`51edf937`):
mudou só a configuração.

## Depois (leitura das 20:37 UTC)

Os cinco serviços com as quatro flags em `true`. A API não foi tocada.

## O que ainda não está provado

A leitura protegida `/api/health/fleet` (campo `capabilityDrift`) só existe a
partir do release da PR #422. Até ela ser publicada, a prova de coerência é
esta leitura das variáveis e os deployments em `SUCCESS`; a etapa `frota` do
roteiro confirma depois.
