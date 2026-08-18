# Pix online no link público — decisão do dono

**18/08/2026.** `PUBLIC_PIX_ONLINE` sai de `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`.

**Isto não é um certificado.** É uma decisão operacional com risco aceito, no
mesmo formato do INT-01 (iFood, 16/08/2026) — e explicitamente **não** no formato
do DL-01, que foi certificação de verdade.

---

## Por que não dá para certificar

`BLK-PIX-001` exige quatro evidências. Três estão provadas:

| Aceite | Estado | Onde |
|---|---|---|
| Cobrança limitada — nunca cobra acima do devido, nunca gera segundo QR | ✅ | `payment-charges.service.ts` (releitura do alvo ativo + chave `charge.id`) |
| Callback perdido — o reconciliador acha, e o corpo do webhook não tem autoridade | ✅ | `pagseguro-webhook.controller.ts`, `pix-charge-reconciler.monitor.ts` |
| Estorno — validado por centavo, durável, com jornal | ✅ | `refund-intent.service.ts` (PX-02) |
| **Conciliação D+1 contra o extrato** | ❌ | **não existe o outro lado** |

O quarto **não é teste faltando**. O client sabe criar, consultar e estornar — e
mais nada, porque o PagSeguro **não expõe endpoint de extrato**. O golden real
(`test/fixtures/providers/pagseguro/order-paid.json`) confirma: `amount.summary`
traz total, pago e estornado, e **nenhum campo de taxa**.

É o mesmo buraco que deixa `feeCents` nascer nulo. Não são dois problemas.

Manter a parede esperando esse aceite seria esperar por um dado que o provedor
não publica.

---

## O risco aceito, nomeado

**O cliente paga no link, recebe a comida, e não há como provar contra o extrato
do gateway quanto entrou nem quando.**

O que isso significa na prática:

- O **faturamento continua correto**: a venda é registrada pelo valor cheio.
- O **fechamento do mês fica sem o outro lado**: não dá para casar "o que o
  PagSeguro depositou" com "o que a gente vendeu", porque a taxa e a data de
  liquidação chegam nulas.
- Uma divergência entre o depósito e a venda só apareceria por conferência
  manual no painel do provedor.

**Quem aceitou:** o dono, em 18/08/2026, depois de a ressalva ter sido levantada
mais de uma vez nesta mesma sessão.

---

## O que NÃO mudou com esta decisão

**`PIX_ONLINE` segue fora de `reconciliationMethods`.** O operador nunca confere
na gaveta dinheiro que está no gateway. Essa separação é anterior e independente
desta decisão, e continua valendo.

**O estorno continua provado.** Pedido recusado, expirado ou cancelado devolve o
dinheiro por caminho durável, validado por centavo.

**A parede do cartão continua de pé.** `PUBLIC_CARD_ONLINE` é
`BLK_CARD_001_NOT_APPROVED` — falta de **contrato**, não de certificação. Nenhuma
decisão escrita aqui a derruba.

---

## O que fecha esta pendência de verdade

Quando o PagSeguro publicar extrato (ou a conta migrar para EDI, que tem API de
extrato própria), preencher `feeCents`, `netCents` e `settlementDate`, e então a
conciliação D+1 vira teste como os outros três. Até lá, o risco acima está aceito
e registrado.
