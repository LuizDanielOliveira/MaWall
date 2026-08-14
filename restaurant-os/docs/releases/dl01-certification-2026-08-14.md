# DL-01 — Certificação do módulo admin de entregas (2026-08-14)

Escopo deste destravamento: **somente `DELIVERY_ENABLED`** (módulo administrativo
de entregas). `PUBLIC_DELIVERY` (delivery no link público) **continua hard-off**
em `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` com o código `DL_01_NOT_CERTIFIED`,
porque os itens do aceite que pertencem ao storefront seguem abertos (lista ao
final).

Aceite: auditoria de 11/08/2026, §28.3. Caminhos relativos a
`services/api/src` salvo indicação.

## Mapa aceite → teste

| Item do aceite (§28.3) | Evidência (arquivo:linha) |
| --- | --- |
| Cancelar delivery e reler Bill na mesma transação/lock | `delivery/refund-delivery-cas.integration.spec.ts:151` (cancel × payment serializados por locks Bill→Delivery, Postgres real); releitura que decide: `delivery/delivery.service.ts:2285-2296`; conta trocada entre preflight e lock derruba o cancelamento: `delivery/delivery-cancel.spec.ts` ("conta trocada entre o preflight e o lock…", novo em 14/08) |
| Nunca CANCELLED + paid>0 sem RefundIntent | `delivery/refund-delivery-cas.integration.spec.ts:208-212` (invariante direto); `delivery/delivery-cancel.spec.ts:225` (RefundIntent na MESMA `tx`); constraint de banco em `prisma/migrations/20260813010000_px02_refund_intent_dl01_delivery_cas/migration.sql:54-63` |
| Assign com versão/If-Match | CAS de versão: `delivery/refund-delivery-cas.integration.spec.ts:237`; 412 `DELIVERY_VERSION_MISMATCH` com `currentVersion`: `delivery/delivery-assign-cas.spec.ts` (novo em 14/08); parser If-Match (ETag forte, 428 sem precondição na troca, 400 malformado/W-weak): idem |
| Dois couriers: exatamente um ganha | `delivery/refund-delivery-cas.integration.spec.ts:237-238` (dois serviços em conexões distintas atrás de `FOR UPDATE`; 1 fulfilled, `version === 1`) |
| Reassign explícito com motivo/audit | `delivery/refund-delivery-cas.integration.spec.ts:287-288` (audit `delivery.reassigned` com from/to/reason/versões); 409 `DELIVERY_REASSIGN_REQUIRED` ao atribuir por cima e `DELIVERY_REASSIGN_INVALID_STATE`: `delivery/delivery-assign-cas.spec.ts` (novo); permissão própria: `delivery/delivery.controller.spec.ts:29` |
| Filial sem origem/zona nunca produz taxa zero (metade admin) | Cotação admin sem origem devolve `feeCents: null` + `originConfigured: false`, nunca `0`: `delivery/delivery-assign-cas.spec.ts` (novo) sobre `delivery/delivery.service.ts:3010-3023`; despacho sem coordenada recusa sem escrever: `delivery/delivery-charged-distance.spec.ts:175`; ligar entrega sem coordenada da filial recusa: `public-store/public-store.integration.spec.ts:845` |
| Retorno do courier por CAS | `delivery/refund-delivery-cas.integration.spec.ts:330` (dois retornos concorrentes, um vence); jornada completa: `journey/delivery-journey.integration.spec.ts:716-717`; DTO recusa km negativa: `delivery/delivery.dto.spec.ts:94` |
| Cotação expira e é revalidada | `public-store/delivery-quote.spec.ts:180` (expirado), `:142` (forjado), `:169` (outra loja), `:194` (rotação); `public-store/public-store.integration.spec.ts:1022` (422 sem quoteToken), `:1050` (cotação de outra loja); cliente: `apps/menu/src/state/quote-session.test.ts:33,128,179,311` |
| Fee por distância | `delivery/delivery-zones.spec.ts:17-49`; paridade balcão × link: `delivery/delivery-fee-parity.spec.ts:128-163`; rua vs. régua + degradação marcada: `public-store/delivery-quote.spec.ts:221-290`; distância cobrada vs. planejada: `delivery/delivery-charged-distance.spec.ts` e `.integration.spec.ts`; pagamento do courier nas mesmas faixas: `delivery/courier-pay.spec.ts:59-148` |

## Itens do §28.3 que permanecem na parede `PUBLIC_DELIVERY` (fora deste destravamento)

- **422 na cotação pública sem origem/zona**: o serviço público
  (`public-store/delivery-quote.service.ts:298-303`) hoje devolve
  `feeCents: 0, estimated: true` deliberadamente ("acerto na porta"). Antes de
  ligar o link público, esse contrato precisa ser decidido e provado.
- **`/endereco` codifica/valida DELIVERY**: coberto no app público
  (`apps/menu/src/state/steps.test.ts:107,132`), mas a superfície fica fechada
  com a flag.
- **paymentMethods por modalidade (pickup × delivery)**: sem implementação e
  sem teste (`public-store/payment-intent.ts` só filtra por política de
  pagamento online e total).
- **Piloto dedicado de delivery e geocoding** (saída do §28.3): condição de
  abertura pública, não do módulo admin.

## Catálogo

- `config/release-capabilities.ts`: `DELIVERY_ENABLED` removido de
  `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`; `PUBLIC_DELIVERY` permanece.
- Preflight de produção aceita `DELIVERY_ENABLED='true'`:
  `config/production-deploy-preflight.spec.ts` ("aceita entregas admin e IA
  read-only deterministica no contrato de producao").
- Perfil do candidato: `scripts/lib/release-candidate.mjs` (`BETA_PROFILE`) e
  `docs/releases/rel-00-beta-candidate.json` com `DELIVERY_ENABLED: "true"`.
- Frontend já reage sozinho: seção `delivery` exige a capability
  (`apps/web/src/lib/section-access.js:330-347`).
