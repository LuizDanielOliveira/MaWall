# 25/09/2026, noite: capturas do titular, merges e o que falta ler

Registro da noite para o Program Truth. A base é o `main`
`17f48fbef683af9e4e0f22da7d6199fd2f25ad8a`, o merge da #353. Continua o
[registro do dia](./publication-and-owner-reports-2026-09-25.md). Nada aqui foi
lido com acesso à Railway, ao banco de produção ou ao Mercado Pago: o que veio
do titular é **relato** ou **captura de tela**, e está marcado assim. As
imagens não são versionadas; fica o hash SHA-256 de cada cópia recebida.

## As cinco capturas (mensagem recebida às ~23:18 UTC)

| #   | SHA-256 da cópia recebida                                          | Hora (UTC)                                | O que mostra                                                                                                                                                                                                                                                | O que não prova                                                                                                                                   |
| --- | ------------------------------------------------------------------ | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `4a86e3c6bfee49d9f5a80e3a9f8f75c674b8e7eefe4c2410619f73b8b30243d3` | ~23:18 (recebida)                         | Railway, variável `AI_MODE` = `read-only`.                                                                                                                                                                                                                  | Não mostra `AI_PROVIDER` nem chave de provedor; o inventário de 23/09 (só nomes) não os lista, e o preflight recusa provedor externo em produção. |
| 2   | `134a1277cf72a4474718f3b54f74eed2934b66c3323d6374dc85f4b1c0572443` | ~23:18 (recebida)                         | Mercado Pago, "Detalhe da transação": venda R$ 1,00, taxa R$ 0,01, reembolso R$ 0,99 mais cancelamento de taxa R$ 0,01, total R$ 0,00, 25/set 11:31, "Você devolveu o dinheiro ao comprador", meio "Transferência bancária", N.º da transação 180817615060. | GET ao PSP, RefundIntent no banco, compensação no razão, commit da API e crédito na conta do comprador.                                           |
| 3   | `38c079c6b99c1bd245eec1b8d04cdfd0596e759e892a362fe5888dbcf0f3f3c0` | ~23:18 (recebida)                         | Continuação: referência adicional `cc50c1f4-5b5…f1abb3d72e56` (truncada; forma de UUID = `PaymentCharge.id`), ID de transação `PIXE00000000…219426968083` (truncado), descrição "Pedido", histórico com 2 alterações de status.                             | O `PaymentCharge.id` completo; o casamento com o razão. O e-mail do pagador aparece na tela e **não** foi transcrito.                             |
| 4   | `a1fb94ef25d9e3d2881981754733f9f53a6732d1ecb5bbbf42af939b15258ad9` | hora da captura não lida; recebida ~23:18 | Railway, projeto "Mawall Tecnology Sistems" / production, `postgres-volume`: "High Volume Usage — postgres-volume is at 77% capacity"; gráfico dos últimos 15 min plano a ~3,8 GB de 5,00 GB; deployments dos seis serviços "successful" há 51–59 min.      | É leitura de painel num instante, não a série de métricas; não mostra ritmo de crescimento nem prazo de esgotamento.                              |
| 5   | `72244a3d19e8247fe4817f7a62927c69a63be3ecaedf48379c1b7ce243788879` | ~23:18 (recebida)                         | Mercado Pago, relatório de liberações de setembro/2026 (CSV): três transações, 180264030918 (cartão, 21/09 pago, 22/09 estornado), 180561088968 (cartão, 23/09 pago e estornado) e 180817615060 (Pix, 25/09 pago e estornado); saldo abre e fecha em 0,32.  | O CSV original não foi recebido como arquivo; não há importador no código; não é conciliação com o razão nem a conciliação D+1 recorrente.        |

**Hora da captura 4:** o relógio da tela não foi lido; a captura chegou na
mesma mensagem das outras, às ~23:18 UTC. O que a tela mostra são os
deployments dos seis serviços "successful" há 51–59 min. Com os merges das
22:05–22:06 UTC e o build do painel das 22:18:10 UTC, isso põe a captura por
volta de 23:00–23:17 UTC, coerente com a recepção. É inferência a partir da
tela, não leitura de relógio; por isso nenhum registro dá hora exata a essa
captura.

Transcrições e limites, campo a campo:

- [mercadopago-pix-refund-owner-observation-2026-09-25.json](./mercadopago-pix-refund-owner-observation-2026-09-25.json)
  (capturas 2 e 3);
- [mercadopago-released-money-report-transcription-2026-09-25.json](./mercadopago-released-money-report-transcription-2026-09-25.json)
  (captura 5).

**Casamento documental:** SHA-256 da string `180264030918` é
`b40daaa670acc9a285aeae742eb89b35367afe5d77457c8e332cd2f198c185c0`, o mesmo
`providerReferenceSha256` da
[leitura do estorno de cartão de 23/09](./refund-live-confirmation-2026-09-23T02-56-39-717Z.json).
O relatório lança esse refund às 23:54:47 -03:00 de 22/09, que é 02:54:47 UTC
de 23/09, o `providerConfirmedAt` daquela leitura. Isso liga o relatório do PSP
à evidência lida; não liga nenhum dos dois ao razão do MaWall.

**Coerência de horário do Pix:** o relatório mostra o `payment` às 11:32:40 e o
`refund` às 11:34:47 (-03:00), ou seja, 14:34:47 UTC; o relato do titular
("ESTORNO PIX CONFIRMADO") chegou às 14:35:13 UTC. A tela do detalhe mostra
11:31 como hora da transação.

## Merges e publicação

| Hora (UTC)          | Fato                                                                                                                                                                                                                                                            | Fonte               |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| antes do merge      | Primeira rodada do portão local na árvore combinada `6118b40d`: 51 de 53. Falharam o teste da prontidão do iFood, que ainda esperava o app "em revisão", e o orçamento da rota de Integrações do painel, a 400,04 KiB. Os dois foram corrigidos antes do merge. | comentários nas PRs |
| antes do merge      | Segunda rodada, `pnpm gate:local -- --required`: 53 de 53 em 12,7 min, na árvore combinada `fac41a42`.                                                                                                                                                          | comentários nas PRs |
| 22:05:11 a 22:06:04 | #350, #351, #352 e #353 entram no `main`, nessa ordem: `db32508c`, `30ea9c37`, `4e6b25bc` e `17f48fbe`.                                                                                                                                                         | git                 |
| 22:29               | `/version.json` do painel: commit `30ea9c37`, build 22:18:10 UTC. A #352 (LGPD) e a #353 (registro) não mexem no painel, então ele não tinha o que republicar. Loja em `4e1122d7`. `/api/health/ready`: HTTP 200.                                               | leitura pública     |

A tree de `fac41a42` é `58d8bb5c60f2f8d5748ac9313797357ce0a79417`, a mesma do
`main` `17f48fbe` (conferido com `git rev-parse <sha>^{tree}` nesta árvore). O
portão rodou sobre exatamente o que está no `main`.

**Não prova:** o commit da API em produção, que só aparece na rota autenticada
e não foi lido; CI oficial, que continua indisponível. Sem promoção, `NO_GO`
preservado.

## Ambiente, pelo titular

- **`AI_MODE=read-only`** (captura 1). `AI_PROVIDER` e `OPENAI_API_KEY` não
  existem no inventário de nomes de 23/09
  ([railway-inventory-close-five-2026-09-23.json](./railway-inventory-close-five-2026-09-23.json)),
  então a IA roda sobre o motor determinístico e nenhum dado sai para OpenAI ou
  Anthropic. O preflight de produção recusa provedor externo
  (`services/api/src/config/production-deploy-preflight.ts:394-412`).
- **`MAIL_ENABLED`:** o titular disse que não viu a variável na Railway. O
  inventário de 23/09 lista os nomes `MAIL_ENABLED` e `MAIL_PROVIDER` no serviço
  `api`; o valor não foi lido. O default do código é `'false'`/`'noop'`
  (`services/api/src/config/env.schema.ts:860-861`). **Tratado como desligado**
  até o titular ler o valor. Sem e-mail, convite e reset de senha funcionam pelo
  link copiado no painel ([mail-runbook](../../mail-runbook.md)), e a fatura por
  e-mail fica `SKIPPED_DISABLED`.
- **Região da Railway:** não informada pelo titular. O inventário de 23/09
  registra `sfo` (Estados Unidos) para Postgres, Redis e os serviços. Fica
  "Estados Unidos (sfo) pelo inventário de 23/09; confirmar no painel".
- **Nome do projeto na Railway:** "Mawall Tecnology Sistems" (captura 4). É
  diferente da razão social; anotado, sem consequência técnica.

## Dados da empresa, informados pelo titular

- Razão social: **Mawall Tecnologia LTDA**.
- CNPJ: **68.980.106/0001-32**.
- Canal de privacidade: **mawalltecnologia@gmail.com**, lido pelo titular.
  `privacidade@mawall.com.br` fica como migração futura, quando o DNS existir.
- Endereço da sede: **não informado**; continua `[preencher: endereço]` nos
  documentos da LGPD.

Os documentos em [docs/lgpd](../../lgpd/README.md) foram preenchidos com esses
três dados. O e-mail do pagador da captura 3 **não** foi registrado em lugar
nenhum.

## Termos do piloto

O titular pediu "veja o que é melhor". O rascunho está em
[termos-do-piloto-decisao-do-dono-PENDENTE-2026-09-25.md](../termos-do-piloto-decisao-do-dono-PENDENTE-2026-09-25.md)
e **aguarda aceite do dono**; nada nele está em vigor.

## O que fecharia cada pendência

| Pendência               | Leitura que fecha                                                                                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Estorno Pix real        | GET READ ONLY a `/v1/payments/180817615060` (`refunded`, `live_mode`, valor devolvido) e a `RefundIntent` `SUCCEEDED`/`REFUNDED` com uma compensação, no mesmo script de 23/09 |
| Relatório de liberações | receber o CSV como arquivo (com hash) e casar cada `SOURCE_ID` com `PaymentCharge`/`RefundIntent`; o importador e a conciliação D+1 recorrente continuam sem código            |
| Volume a 77%            | duas leituras da série de métricas com data e hora, para medir o ritmo; decisão de TTL/dimensionamento do memorando de capacidade                                              |
| `MAIL_ENABLED`          | o valor da variável no serviço `api` (Railway → Variables), com data                                                                                                           |
| Região                  | Settings do projeto → Region, com data                                                                                                                                         |
| Endereço da sede        | o dono informa; entra no contrato e no aviso                                                                                                                                   |
| Termos do piloto        | aceite do dono no rascunho, depois revisão jurídica do DPA e do aviso                                                                                                          |
| Commit da API publicada | leitura da rota autenticada de identidade da frota                                                                                                                             |
