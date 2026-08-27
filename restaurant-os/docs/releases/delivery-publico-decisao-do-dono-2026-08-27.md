# Delivery público — decisão do dono, 27/08/2026

## O que foi decidido

A entrada `PUBLIC_DELIVERY: 'DL_01_NOT_CERTIFIED'` sai de
`BETA_BLOCKED_CONDITIONAL_CAPABILITIES`. A decisão foi dada pelo dono na
sessão de 27/08/2026, por escrito ("pode derrubar essa parede... derruba
agora"), depois de informado do estado dos aceites e do ciclo fechado descrito
abaixo.

## O estado dos quatro aceites de DL-01 (storefront) no momento da decisão

| Aceite | Estado | Evidência |
| --- | --- | --- |
| 422 na cotação pública sem origem/zona | NO CÓDIGO | `delivery-quote.service.ts` recusa filial sem origem/config; a UI pública degrada para retirada |
| paymentMethods por modalidade | NO CÓDIGO | o payload público separa `onDeliveryPayment` por modalidade desde que nasceu (`public-store.controller.ts:484-509`) |
| geocoding | NO CÓDIGO + CONFIG | `public-geocoding.service.ts` (Mapbox + ViaCEP), `MAPBOX_TOKEN` presente na API de produção e `VITE_MAPBOX_PUBLIC_TOKEN` no build do storefront |
| piloto dedicado de delivery público | **IMPOSSÍVEL COM A PAREDE** | o piloto é um pedido de entrega real pelo link; o link só oferece entrega com a capacidade ligada. Mesmo ciclo do Pix (25/08) |

O módulo ADMIN de entregas (`DELIVERY_ENABLED`) foi certificado em 14/08/2026
(`docs/releases/dl01-certification-2026-08-14.md`) e não faz parte desta
decisão.

## Critério de reversão — escrito ANTES de ligar

1. O primeiro pedido de entrega é o **piloto do dono**: endereço próprio,
   valor mínimo, acompanhado da cotação à baixa (cotação → taxa → aceite →
   despacho → entregue), com os números conferidos contra a configuração de
   zonas da filial.
2. Se a cotação pública aceitar uma filial **sem origem/zona configurada**, ou
   produzir **taxa/zona divergente** do configurado, a entrada VOLTA para
   `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`.
3. **Qualquer pedido de entrega perdido** (pago/aceito que não chegou à
   operação) ou divergência de dinheiro no trilho faz a entrada VOLTAR.
4. Até o piloto fechar, o cartório mantém a capacidade como PARCIAL — o
   canário não promove nada sozinho.

## O que NÃO afrouxou junto

- `PUBLIC_DELIVERY` continua opt-in por env (`safeDefault: false`).
- A cascata continua: só resolve true com `PUBLIC_STOREFRONT` e
  `DELIVERY_ENABLED` ligados.
- Cada filial continua com `acceptsDelivery` desligado por default; ligar exige
  origem (lat/lng) configurada — o servidor recusa o aceite sem ela.
- `PUBLIC_ADDRESS_MAP` continua dependente de `PUBLIC_DELIVERY`.
- A defesa pública (caps de cotação por hora, quote token HMAC com TTL de 30
  min congelando taxa/distância) continua como está.

## Passos operacionais após o deploy (ordem)

1. Env de produção: `PUBLIC_DELIVERY=true`, `PUBLIC_ADDRESS_MAP=true`
   (serviço da API; exige redeploy para valer — variável trocada sem deploy
   fica no container velho).
2. Admin → Configurações: origem da filial (endereço + pino) e zonas/taxas em
   Entrega; depois ligar "aceita entrega" na Loja online.
3. Piloto do dono (critério 1 acima).
4. Registrar o desfecho do piloto neste arquivo.

## Desfecho do piloto

_Pendente — preencher após o piloto._
