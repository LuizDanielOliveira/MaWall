# Chargeback, replay e reconciliação: prova controlada PostgreSQL

Entre **05:20:35 e 05:22:02 UTC de 23/09/2026**, duas suites existentes passaram
**23/23 testes** no runner oficial de banco, contra PostgreSQL 18.6 descartável.
O [recibo sanitizado](financial-recovery-local-2026-09-23.json) registra o resultado,
horários, hashes dos arquivos na coleta, encerramento do servidor e remoção do
cluster. O código financeiro não foi alterado por este ensaio.

`mercadopago-chargeback-notice.integration.spec.ts` executa três cenários com
Prisma e tenant guard reais, sem sessão de usuário no método de entrada:

- A cobrança liquidada passa a CHARGED_BACK, gera uma única reversão do valor
  integral e um alerta. Reentregar o aviso não consulta novamente o pagamento
  nem duplica a reversão.
- Pagamento que não pertence à filial indicada não altera cobrança de outro
  escopo; conta não vinculada não consulta o provedor.

`pix-charge-lifecycle.integration.spec.ts` executa vinte casos de ciclo de vida,
incluindo webhook perdido/duplicado/concorrente, idempotência da criação,
timeout depois da criação, reconciliação de pagamento confirmado pelo provedor
e ainda pendente local, recuperação após interrupção entre estados locais,
recusa do domínio sem duplicar dinheiro e fila de estorno. Respostas de estorno
inconclusivas ou incompatíveis não se tornam devolução confirmada; a fila tenta
novamente e a confirmação/reentrega converge uma única vez.

A execução usou Node 22.23.2 e o comando canônico, com um `TEST_DATABASE_URL`
**gerado exclusivamente para o cluster privado loopback**:

```text
node test/run-db-suite.mjs ./test/jest-integration.json --runTestsByPath
  src/payments/mercadopago-chargeback-notice.integration.spec.ts
  src/payments/pix-charge-lifecycle.integration.spec.ts --runInBand
```

O wrapper criou diretório com ACL privada, PostgreSQL autenticado por SCRAM e
senha aleatória; o runner criou e removeu seu banco `mawall_test_*`. O wrapper
parou o servidor e removeu somente o diretório conferido pelo marcador de
ownership. DATABASE_URL e REDIS_URL herdados foram substituídos, e nenhum `.env`
produtivo foi carregado. Somente o recibo sem credenciais é versionado.

**Limite da prova:** o banco é real; as respostas de Mercado Pago e PagSeguro
são doubles/transportes falsos controlados pelos testes. Não houve chargeback,
pagamento Pix, estorno, chamada de rede ao PSP ou job de produção neste ensaio.
Também não foi executado um consumidor N-1. Portanto esta é evidência local
controlada de consistência e recuperação, não conclusão da cerimônia financeira
externa nem liberação dos dois enums financeiros pendentes. A execução ocorreu
na working tree, com HEAD `3c7b5209ba51c0d4c73e18ee0592b4cb5094d577`; o candidato
final ainda precisa ser congelado e validado como tal.

O processo emitiu aviso de depreciação do driver `pg` por consulta simultânea
no mesmo client, sem falha das assertions; isso não foi silenciosamente tratado
como teste de compatibilidade com uma futura versão 9 desse driver.
