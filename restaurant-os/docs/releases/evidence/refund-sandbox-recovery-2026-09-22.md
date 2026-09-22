# Estorno Mercado Pago: confirmação e recuperação local

Em 22/09/2026, o estorno de **R$ 1,00 em sandbox** que antes respondeu HTTP 500 foi confirmado pelo Mercado Pago. A retomada usou o mesmo pagamento, valor e chave de idempotência da intenção original. Não foi criada outra cobrança.

- 17:27:41–43 UTC: consulta anterior `approved/captured`, uma repetição do POST de estorno respondeu **201/approved**, consulta posterior `refunded`, total estornado 100 centavos. Identidade do pagamento, recebedor, referência, moeda e `live_mode=false` conferidos em memória.
- 17:51:54–56 UTC: os serviços reais `PaymentChargesService`, `RefundIntentService`, `BillsService` e PostgreSQL processaram a recuperação usando **somente GET do pagamento no PSP**. Resultado: intenção `SUCCEEDED/REFUNDED`, uma reversão de 100 centavos, saldo da carteira e valor pago da conta zerados.
- Repetir o comando não criou outra reversão nem outro POST. O banco descartável foi removido e seu PostgreSQL local encerrado.

## Proveniência e limites

O código executado foi exportado do SHA `41105334d072e3f3671e5a11da38c18ed55b7c49`. O banco isolado recebeu as 254 migrations. Como o banco descartável da primeira prova de pagamento já havia sido removido, a conta liquidada foi reconstruída a partir daquela evidência. Isso comprova a recuperação do domínio financeiro a partir do estado real do PSP; **não é uma nova captura nem um fluxo integral contínuo**.

O diagnóstico nunca acessou o banco de produção, não enviou dinheiro real e não certifica o endpoint HTTP, entrega de webhook ou execução do worker produtivo. A cerimônia de estorno em produção, desafio 3DS e chargeback continuam pendentes. A falha anterior permanece no histórico; não se deve reinterpretá-la como sucesso nem afirmar que sandbox não suporta estorno.

O [JSON sanitizado](refund-sandbox-recovery-2026-09-22.json) contém horários, resultados, hashes dos módulos compilados e dos três scripts de diagnóstico. Os scripts e identificadores completos permanecem nos artefatos privados locais da investigação; tokens só foram usados em memória. O hash da resposta do PSP permite conferir a proveniência sem publicar seu corpo.
