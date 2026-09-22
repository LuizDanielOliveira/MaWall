# Mercado Pago: cancelamento e estorno — 2026-09-22

**Resultado: proteção financeira local validada; conclusão do estorno no PSP não comprovada.**
O único POST de estorno, em sandbox, recebeu HTTP 500. O worker manteve o intent
em `RETRYING`, sem registrar resultado de estorno confirmado. Duas consultas
posteriores ainda mostraram o pagamento `approved/accredited`, capturado,
`live_mode=false` e valor devolvido de zero. As consultas à lista de estornos
receberam 405 e 404; isso impede concluir que a lista estava vazia.

O [registro estruturado](./mercadopago-refund-validation-2026-09-22.json) contém
horários UTC, hashes dos artefatos originais e os limites desta prova. Identidades
de contas, pagamentos, clientes e credenciais foram omitidas desta cópia.

## Correções e prova local

Base: `74339ecb89581eb70e0adce96af77026038d2d7c`.
Correções: `013957d499a67e1b143d3790a6bd64cd78955ac8` e
`42ab308b97c11e55ee87f0390027e9f5d9b277ee`.

O adapter aceitava respostas 2xx com status pendente/ausente ou `payment_id`
divergente como devolução concluída. O worker também não comparava a conta e o
ambiente resolvidos com o snapshot da cobrança. Os casos foram reproduzidos com
transporte simulado antes da correção.

Agora são exigidos a conta e o ambiente da cobrança, ID e referência corretos,
BRL e valor exato. Uma resposta que contradiz a captura não autoriza estorno.
O recibo precisa confirmar `approved`, o mesmo pagamento e o valor exato;
pendência, corpo incompleto ou divergência não autorizam compensação contábil.
A chave de idempotência continua vinculada ao mesmo intent.

- **124 testes unitários distintos:** 121 passaram na execução de cinco suítes;
  depois foram acrescentados três casos de captura contraditória. A suíte
  alterada foi reexecutada com 43 testes aprovados, sem contar essa repetição
  como testes adicionais.
- **38 testes PostgreSQL:** quatro suítes, incluindo corridas de cancelamento,
  aceite e pagamento; três cenários novos exercitam o adapter real com HTTP
  simulado e banco real. Resposta pendente, comprovante divergente e recuperação
  após resposta perdida preservam o saldo até confirmação. Dois workers e
  replay não duplicam a compensação.
- **Total: 162 testes distintos aprovados.** Typecheck e build da API passaram.
- ESLint focal apontou oito diagnósticos já presentes na base: seis
  `require-await` e dois `no-base-to-string`. A comparação foi feita contra o
  conteúdo da base; este recorte não declara o lint global aprovado.

Os testes PostgreSQL usaram banco descartável local. O banco foi removido e o
cluster utilizado foi parado. HTTP simulado não comprova aprovação pelo PSP.

## Prova externa realizada

Foi reutilizado um pagamento de teste já existente, de **R$ 1,00**. Nenhuma nova
cobrança ou tokenização foi feita nesta etapa. Antes do estorno, GETs reais
confirmaram ID, conta, referência, moeda, valor, ambiente sandbox e captura.
O token de teste ficou somente em memória.

Em outro banco descartável, apenas a reserva `PENDING` foi reconstruída. Os
serviços reais consultaram o PSP e produziram `PAID`, liberação, aceite e
liquidação: um pedido, um pagamento e um registro de carteira de 100 centavos.
Os replays não criaram registros duplicados. O comando oficial de estorno
gravou intent/outbox e o worker executou o único POST autorizado.

| Momento UTC | Observação |
| --- | --- |
| 05:57:30.692 | Um POST de estorno de 100 centavos, com idempotência e marcador local persistido antes do envio. Resposta HTTP 500, sem recibo confirmado. |
| 05:57:31.793 | Worker: uma tentativa, zero sucessos, uma retentativa registrada; intent `RETRYING`, resultado e valor devolvido não preenchidos. |
| 06:02:30–06:02:31 | GET pagamento: 200, identidade correta, `approved/accredited`, capturado, sandbox, devolvido zero. GET `/refunds`: 405. |
| 06:04:14–06:04:15 | GET pagamento: mesma situação. GET `/refunds/`, caminho usado pelo SDK oficial: 404. |

Não houve nova tentativa de POST. O marcador que bloqueia repetição foi
preservado. O banco da prova foi removido e seu cluster parado.

O snapshot de pedido/pagamento/carteira no relatório original antecede o POST;
não é uma contagem SQL posterior à falha. O intent `RETRYING` foi lido depois da
falha, mas o harness parou antes das asserções finais de reversão/carteira.
A ausência de compensação prematura está demonstrada nos testes locais; não
se apresenta uma medição posterior de ledger que esta execução não produziu.

## O que permanece sem prova

- Confirmação de estorno deste pagamento pelo Mercado Pago e sua compensação
  local após uma confirmação real do PSP.
- Motivo do HTTP 500. O harness não guardou corpo de erro nem request ID desse
  POST; status HTTP isolado não identifica a causa.
- Lista autoritativa de estornos: 405/404 não equivalem a uma lista vazia.
- Esta prova usa serviços reais e HTTP real do PSP com banco local. Não
  certifica navegador, autenticação HTTP, OAuth, webhook entregue, dinheiro
  real, ativação de restaurante ou publicação em produção.
- A cobrança original e esta retomada usaram bancos descartáveis diferentes.
  Não constituem uma única execução contínua no mesmo banco.

## Contrato oficial e encaminhamento

A referência documenta POST de estorno com chave de idempotência e recibo que
identifica pagamento e valor; seu exemplo traz status `approved`. Informar
`amount` seleciona a operação parcial; omiti-lo seleciona a integral. O teste
usou o payload atual do sistema, `amount: 1`; isso não identifica a causa do
HTTP 500. [Referência de criação de reembolso](https://www.mercadopago.com.br/developers/pt/reference/online-payments/checkout-api-payments/create-refund/post).

A documentação cita prazo de 180 dias e saldo disponível como condições de
reembolso. O prazo deste teste era inferior a um dia; o saldo disponível não
foi comprovado. Nas fontes consultadas não foi encontrada uma afirmação de que
o sandbox da Payments API não suporta estornos.
[Requisitos de cancelamentos e reembolsos](https://www.mercadopago.com.br/developers/pt/docs/checkout-api-payments/payment-management/cancellations-and-refunds/introduction).

A segunda consulta usou exatamente a rota com barra final adotada pela
implementação pública do SDK Node.js. O 404 também não estabelece a causa da
falha. [Implementação oficial de listagem de reembolsos](https://raw.githubusercontent.com/mercadopago/sdk-nodejs/master/src/clients/paymentRefund/list/index.ts).

O próximo passo externo é esclarecer com o suporte técnico do Mercado Pago o
POST de sandbox e a disponibilidade da listagem para esse pagamento. O pacote
privado preserva pagamento, horários, chave original e request IDs dos GETs;
credenciais não devem ser incluídas no contato. Nenhuma mensagem foi enviada.
Não alterar o payload nem criar nova chave para repetir a operação enquanto
o desfecho anterior continuar incerto.
