# /app/alerts — Alertas operacionais

Auditada por mim, no laço principal, em 03/09/2026.

## Arquivos lidos
- `apps/web/src/components/alerts/AlertsCenter.tsx`, `AlertsBell.tsx`,
  `alerts.utils.ts`, `apps/web/src/lib/stuck-charge-link.ts`
- `services/api/src/operational-alerts/alert.constants.ts`

## Veredito
Passou na pergunta central: os três alertas de dinheiro que o servidor emite
(`PAYMENT_CHARGE_STUCK`, `PAYMENT_REFUND_DEAD_LETTER`,
`PAYMENT_CHARGE_DISPUTED`) têm tratamento na tela e nas locales (6, 3 e 4
referências), e o de cobrança travada aponta para `/app/reports/gateway` — que
desde o #176 tem página de ajuda. Nenhum tipo emitido pelo servidor cai num
"desconhecido".

## Achados
Nenhum próprio nesta leitura.

## Não consegui
- Não conferi a entrega por canal (e-mail/WhatsApp) — é o painel
  "Entrega de alertas" em Configurações, ainda não varrido.
