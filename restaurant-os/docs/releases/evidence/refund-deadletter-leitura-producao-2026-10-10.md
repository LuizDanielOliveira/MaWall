# Estornos mortos em produção: leitura de 10/10/2026

Leitura feita na máquina do dono, com a autorização dele dada no chat da
sessão local, pela ferramenta `refunds:dead-letter-disposition` desta branch,
**sem `--apply`**. O relatório da própria ferramenta registra métodos no
provedor `["GET"]`, 0 escritas no provedor e 0 itens aplicados. Como segunda
trava, a sessão do Postgres foi aberta com `default_transaction_read_only=on`.
Os ids abaixo são os 8 primeiros caracteres do SHA-256 do id do estorno, os
mesmos do [recibo de 23/09](refund-deadletter-provider-audit-2026-09-23T19-13-59-663Z.json);
os relatórios com ids crus ficam em `restaurant-os/artifacts/sessao-local/`,
fora do Git.

## Os 9 estornos em `DEAD_LETTER` (18:52 UTC)

Todos os nove têm a cobrança local `EXPIRED`, nunca paga, sem pagamento no
caixa e com zero estornado. Oito tentativas cada.

| Estorno     | Ambiente | Valor    | Criado | Erro final                       | Classe          | Motivo                                         | Como fecha            |
| ----------- | -------- | -------- | ------ | -------------------------------- | --------------- | ---------------------------------------------- | --------------------- |
| `f939d6cd…` | produção | R$ 1,00  | 27/08  | `REFUND_CHARGE_TARGET_CHANGED`   | `UNKNOWN`       | `ORIGINAL_CREDENTIAL_UNAVAILABLE`              | declaração do titular |
| `ed133ab5…` | produção | R$ 16,00 | 27/08  | `REFUND_PROVIDER_CHARGE_PENDING` | `UNKNOWN`       | `ORIGINAL_CREDENTIAL_UNAVAILABLE`              | declaração do titular |
| `00a1e06c…` | produção | R$ 8,00  | 27/08  | `REFUND_PROVIDER_CHARGE_PENDING` | `UNKNOWN`       | `ORIGINAL_CREDENTIAL_UNAVAILABLE`              | declaração do titular |
| `96ed4729…` | produção | R$ 8,00  | 27/08  | `REFUND_PROVIDER_CHARGE_PENDING` | `UNKNOWN`       | `ORIGINAL_CREDENTIAL_UNAVAILABLE`              | declaração do titular |
| `6edba330…` | produção | R$ 8,00  | 27/08  | `REFUND_PROVIDER_CHARGE_PENDING` | `UNKNOWN`       | `ORIGINAL_CREDENTIAL_UNAVAILABLE`              | declaração do titular |
| `fb92a939…` | produção | R$ 8,00  | 27/08  | `REFUND_PROVIDER_CHARGE_PENDING` | `UNKNOWN`       | `ORIGINAL_CREDENTIAL_UNAVAILABLE`              | declaração do titular |
| `24572819…` | produção | R$ 13,00 | 28/08  | `REFUND_PROVIDER_CHARGE_PENDING` | `UNKNOWN`       | `ORIGINAL_CREDENTIAL_UNAVAILABLE`              | declaração do titular |
| `dea29342…` | produção | R$ 1,00  | 21/09  | `REFUND_PROVIDER_CHARGE_PENDING` | `UNKNOWN`       | `ORIGINAL_RECEIVER_OR_ENVIRONMENT_UNAVAILABLE` | declaração do titular |
| `b7bb92ce…` | sandbox  | R$ 1,00  | 22/09  | `REFUND_PROVIDER_CHARGE_PENDING` | `NEVER_CHARGED` | `PROVIDER_NO_PAYMENT_FOR_REFERENCE`            | conciliação pelo PSP  |

Resumo da ferramenta: 1 conciliável pela prova do provedor, 8 encerráveis pela
declaração do titular (`ownerAttestable: true`), 16 avisos de outbox não
publicados (os mesmos descritos no runbook; não movem dinheiro).

## O que mudou em relação ao runbook

O runbook listava dez estornos mortos e esperava seis para a declaração.
Hoje:

- **São nove, não dez.** O Pix de R$ 12,00 (`b2eabf69…`) já está
  `SUCCEEDED / NOT_CAPTURED` desde 23/09/2026 21:04 UTC.
- **São oito para a declaração, não seis.** O Pix de R$ 1,00 (`f939d6cd…`) e o
  cartão de R$ 13,00 (`24572819…`) tinham prova do provedor em 23/09
  ("cancelled/expired" e busca exata vazia). Hoje a credencial da conta que
  recebeu não está mais disponível, e a ferramenta não consulta outra conta:
  os dois saem `UNKNOWN`, encerráveis pela declaração. A prova de 23/09
  continua valendo como histórico no recibo daquele dia.
- No banco inteiro: 3 estornos `SUCCEEDED / REFUNDED`, 2
  `SUCCEEDED / NOT_CAPTURED` e estes 9 em `DEAD_LETTER`.

## Pix real 180817615060 (18:52 UTC)

Verificação de um pagamento, só leitura (um GET no provedor, 0 escritas no
provedor e no banco):

| Onde              | O que mostra                                                          |
| ----------------- | --------------------------------------------------------------------- |
| Cobrança local    | `SETTLED`, R$ 1,00, ligada a uma conta                                |
| Estorno no MaWall | `SUCCEEDED / REFUNDED`, 1 tentativa, R$ 1,00 devolvido                |
| Caixa             | pagamento lançado e **uma** compensação `REFUND` de R$ 1,00, em 25/09 |
| Mercado Pago      | `refunded/refunded`, R$ 1,00 devolvido, 1 devolução                   |

Veredito da ferramenta: **`CONFIRMED_REFUNDED_ONCE`** (`INTENT_SUCCEEDED`). A
devolução saiu uma vez e foi registrada uma vez.

## O que fica para o dono (fase C)

- Conciliar o estorno de sandbox pela prova do provedor (`--apply`).
- Encerrar os oito de produção pela declaração do titular, citando o id
  completo de cada um. Um rascunho com os ids e valores foi deixado em
  `restaurant-os/artifacts/sessao-local/` para o dono conferir, completar com
  o nome e assinar; ele tem o nome do titular e não é versionado.
