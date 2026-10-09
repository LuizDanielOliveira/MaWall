# Conciliação D+1 do Mercado Pago — roteiro do dono

Escrito em 09/10/2026. O importador do relatório de liberações (#374,
`services/api/src/payments/settlement/`, migration
`20260929020000_payment_settlement_reconciliation`) está em produção desde o
deploy do schema 296, mas **nunca recebeu um relatório real**. Este roteiro diz
como obter o arquivo, conferi-lo sem banco, importá-lo, ler o resultado e o
que fecha o item (a "reconciliação D+1" do `BLK-PIX-001`).

> **O que já está provado, e é só LOCAL.** Em 09/10/2026
> `services/api/scripts/prova-conciliacao-d1-local.ts` rodou as classes de
> produção contra PostgreSQL 16 com as 296 migrations: o relatório de setembro
> (transcrição sanitizada) casou com a leitura manual (3 pagamentos, 3
> estornos, 6 reservas, saldo 0,32 → 0,32), a reimportação devolveu
> `duplicate: true` sem gravar nada, todo dia leu "sem divergência", e um
> relatório sintético de outubro acusou cada divergência injetada no seu dia
> ([evidência](../releases/evidence/mercadopago-settlement-reconciliation-local-2026-10-09.json)).
> Não houve Mercado Pago, Railway nem banco de produção.

## 1. O que o import faz e o que ele NÃO faz

- Lê **só 15 colunas** por nome (lista fechada); qualquer outra coluna — inclusive
  de pagador — é descartada e só o NOME aparece em "Colunas ignoradas".
- Casa cada linha com as cobranças (`PaymentCharge.providerChargeId` =
  `SOURCE_ID`) e os estornos (`RefundIntent`) **da filial da sessão**.
- Grava a importação, as linhas normalizadas e uma trilha de auditoria. **Não**
  altera cobrança, estorno, taxa, saldo ou caixa: só relata.
- É idempotente por conteúdo: o mesmo arquivo (mesmo SHA-256) na mesma filial é
  gravado uma vez; o segundo envio devolve "já tinha sido importado".
- **Não existe modo ensaio no servidor.** O ensaio é a prévia sem banco do
  passo 3; o primeiro import já grava (só nas tabelas de conciliação).

## 2. Como obter o relatório no Mercado Pago

1. Entre no Mercado Pago com a conta **vinculada à filial** (a mesma de
   `Configurações › Recebimento`).
2. `Relatórios › Liberações` (o painel mostrou "Relatório de liberações" na
   captura de 25/09). Escolha o período:
   - **D+1 (rotina):** o dia anterior inteiro;
   - **primeiro fechamento:** o mês anterior inteiro (ex.: 01/09 a 30/09).
3. Exporte em **CSV separado por ponto e vírgula**. As colunas precisam incluir
   pelo menos `DATE`, `SOURCE_ID`, `DESCRIPTION`, `GROSS_AMOUNT`,
   `NET_CREDIT_AMOUNT`, `NET_DEBIT_AMOUNT` e `MP_FEE_AMOUNT`; as demais
   (`TAXES_AMOUNT`, `PAYMENT_METHOD`, `TRANSACTION_APPROVAL_DATE`,
   `BUSINESS_UNIT`, `SUB_UNIT`, `BALANCE_AMOUNT`, `PAYMENT_METHOD_TYPE`,
   `PURCHASE_ID`) melhoram a conferência. Inclua as linhas de saldo inicial e
   final: sem elas o import avisa `BALANCE_ROWS_MISSING` e o saldo não fecha.
4. **Não abra e salve o arquivo no Excel.** Ele regrava `DATE` como
   `21/09/2026 23:02:28` e os valores com vírgula — o import recusa a linha
   (400 com o número da linha). Se abriu, baixe de novo.
5. Guarde o arquivo original fora do repositório (pode conter dado de pagador
   nas colunas que o MaWall ignora). O que vai para evidência é o SHA-256.

## 3. Prévia sem banco (o "ensaio" antes do primeiro import real)

Na estação do dono, com o repositório instalado:

```powershell
cd restaurant-os/services/api
npx tsx scripts/previa-relatorio-liberacoes.ts C:\relatorios\liberacoes-2026-09.csv
```

Roda o MESMO parser da API, sem banco, sem rede e sem credencial, e imprime só
contagens, período, saldo, avisos, o SHA-256 e os NOMES das colunas
ignoradas — nenhuma célula. Esperado para um arquivo bom:

- `accepted: true` e `balanceConsistent: true`;
- `ignoredColumns` com os nomes que você reconhece (são descartados);
- `warnings` vazio ou só códigos que você sabe explicar: `UNKNOWN_DESCRIPTION`
  aparece em linha que não é `payment`, `refund` ou `reserve_for_refund`
  (ex.: `chargeback`, saque) — ela vira **IGNORED** (ver §6).

`accepted: false` traz `code` e `line`: corrija o arquivo (normalmente baixando
de novo) antes de importar.

## 4. Importar em produção

1. Entre no painel com uma conta que tenha `settings.manage` e **segundo fator
   ativo**, já **dentro da filial** que recebe os pagamentos (sessão sem
   filial é recusada com `MERCADOPAGO_BRANCH_REQUIRED`).
2. `Configurações › Recebimento › Liberações do Mercado Pago`.
3. Escolha o CSV, confira que o "SHA-256 calculado no navegador" é o mesmo da
   prévia, escreva o motivo (ex.: "fechamento de setembro") e clique
   **Importar e conciliar**. O segundo fator será pedido.
4. Anote o recibo: `importId`, SHA-256, linhas lidas, casadas, saldo
   inicial/final e "Colunas ignoradas".

Limites: arquivo até 5 MiB e 50 mil linhas; cinco importações por minuto;
leitura por dia de até 92 dias.

## 5. Ler o resultado

`Como fechou cada dia`, com o intervalo do relatório. Cada dia tem uma de três
leituras — a mesma regra que a prova local usou:

| Leitura                    | Quando                                                                                            | O que fazer                                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **sem divergência**        | nenhuma das colunas abaixo > 0                                                                    | nada                                                                                                                                                |
| **divergência** (vermelho) | `Liberado sem cobrança`, `Cobrança sem liberação`, `Valor divergente` ou `Estorno divergente` > 0 | abrir a importação, filtrar pelo dia e ler o `mismatchDetail` de cada linha (`GROSS:<relatório>/<razão>`, `FEE:…`, `STATUS:…`, `DUPLICATE_RELEASE`) |
| **atenção** (amarelo)      | só linhas IGNORED (descrição desconhecida: chargeback, saque, mediação…)                          | conferir a linha no Mercado Pago; ela não entra em "Liberado"/"Devolvido"                                                                           |

Leitura dos códigos:

- `UNMATCHED_NO_CHARGE` — o Mercado Pago liberou um `SOURCE_ID` que esta filial
  não tem (outra filial, venda feita fora do MaWall, ou cobrança perdida).
- **Cobrança sem liberação** — o razão diz que entrou e o relatório não mostra,
  no dia em que o dinheiro **devia** ser liberado: `money_release_date` do
  provedor (`settlementDate`) ou, sem ele, o dia do pagamento. Cartão com
  recebimento em 14/30 dias não acusa o dia da venda.
- `AMOUNT_MISMATCH` — bruto diferente (`GROSS`), taxa conhecida diferente
  (`FEE`), cobrança que o razão não considera paga (`STATUS`) ou liberação em
  dobro (`DUPLICATE_RELEASE`).
- `REFUND_MISMATCH` / `REFUND_WITHOUT_INTENT` — estorno com valor/estado
  diferente da intenção, ou estorno que o MaWall não pediu.
- `FEE_UNREPORTED:<id>` (aviso do recibo) — a cobrança não tem taxa gravada;
  não é divergência.

**Status congelado no import.** O casamento de cada linha é feito na hora do
import. Se um webhook de estorno chegou depois, reimportar o MESMO arquivo não
recasa (é o mesmo hash). Exporte de novo um período que cubra o dia (o arquivo
novo tem outro hash): na leitura por dia, a importação **mais recente** vence
para as mesmas operações.

## 6. Limites conhecidos (09/10/2026)

- **Chargeback e saque** viram IGNORED ("atenção"), e o débito não entra em
  "Devolvido". Um chargeback não acusa vermelho por si só.
- **Conta Mercado Pago compartilhada entre filiais.** O casamento é por filial;
  se duas filiais usam a MESMA conta, as vendas da outra filial aparecem como
  "Liberado sem cobrança". Antes de importar, confira em
  `Configurações › Recebimento` que cada filial tem a sua conta.
- **Valor ilegível** numa célula vira 0 com aviso `UNREADABLE_AMOUNT` (não
  recusa a linha): trate qualquer `UNREADABLE_AMOUNT` da prévia como arquivo a
  baixar de novo.
- Sem rotina automática: o D+1 é o dono importando o arquivo do dia anterior.

## 7. O que fecha o item

- [ ] O primeiro relatório **real** de um período fechado (recomendado: o mês
      anterior inteiro) passou na prévia (`accepted: true`,
      `balanceConsistent: true`) e foi importado em produção.
- [ ] Recibo registrado em evidência datada:
      `docs/releases/evidence/mercadopago-settlement-production-<AAAA-MM-DD>.json`
      com SHA-256 do arquivo, `importId`, `byStatus`, saldo inicial/final,
      `ignoredColumns` (os nomes reais do cabeçalho — fecha a dúvida "o CSV
      real tem colunas a mais?") e a tabela por dia.
- [ ] Todo dia do período está "sem divergência", **ou** cada divergência tem
      explicação escrita (linha, código, causa) e decisão (corrigir o razão,
      ajustar com o Mercado Pago ou aceitar).
- [ ] Reimportação do mesmo arquivo devolve "já tinha sido importado" (prova
      de idempotência em produção).
- [ ] Assinatura do dono na evidência.

Isso fecha a parte "reconciliação D+1" do `BLK-PIX-001` para o escopo de
**importação manual**. Rotina automática (agendamento e alerta de divergência)
é decisão separada do dono.
