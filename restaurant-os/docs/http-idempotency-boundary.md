# Fronteira de idempotencia HTTP

## Garantia do wrapper global

O header opcional `Idempotency-Key` cria uma chave duravel antes de uma mutacao
HTTP autenticada. Uma resposta gravada como `COMPLETED` pode ser repetida para a
mesma chave e o mesmo payload.

No wrapper HTTP comum, a janela minima de replay e de aproximadamente oito
dias: `expiresAt` nasce 24 horas depois da aquisicao e a retencao remove somente
respostas `COMPLETED` sete dias depois dessa data. Reutilizar uma chave depois
do purge representa um novo comando. Dominios que exigem deduplicacao por toda
a vida do ledger nao usam esse horizonte curto.

Esse wrapper generico nao compartilha a transacao PostgreSQL de todos os
servicos de dominio. Por isso, uma chave que nao chegou a `COMPLETED` nunca e
readquirida automaticamente, mesmo depois de `expiresAt` ou quando existe um
status legado `FAILED`. O efeito pode ter sido confirmado antes de uma falha de
rede, auditoria ou persistencia da resposta; reexecuta-lo seria inseguro.

Os retornos operacionais sao:

- `IDEMPOTENCY_COMMAND_PENDING`: a primeira execucao ainda pode estar em voo;
- `IDEMPOTENCY_OUTCOME_UNKNOWN`: houve uma execucao anterior sem resposta
  duravelmente confirmada;
- payload diferente com a mesma chave: `400 Bad Request`;
- `COMPLETED`: a resposta persistida e devolvida sem executar o handler.

Em `PENDING` ou `UNKNOWN`, o cliente deve consultar o recurso, o ledger ou a
auditoria e reconciliar a operacao antes de emitir uma nova chave. Trocar a
chave sem reconciliacao elimina a protecao contra duplicidade.

Chaves `IN_PROGRESS` e o status legado `FAILED` nunca sao removidos
automaticamente. A admissao e serializada por tenant e limitada a 10.000
comandos ambiguos; ao atingir o limite, novas chaves recebem
`IDEMPOTENCY_AMBIGUOUS_LIMIT_REACHED` ate a reconciliacao operacional. Esse
limite nao e um lockout irreversivel: um gestor com `settings.manage` consulta
`GET /api/idempotency/commands/ambiguous` e, depois de verificar o recurso,
usa step-up MFA em `POST /api/idempotency/commands/:id/reconcile`. A operacao
grava auditoria, consome a chave permanentemente e **nunca reexecuta** o comando.
Retries dessa chave recebem `IDEMPOTENCY_RECONCILED_NO_RETRY`.

## Operacoes com garantia mais forte

Billing, webhooks de provedores e outros fluxos que possuem receipt/journal
proprio concluem deduplicacao e mutacao na mesma transacao do dominio. Novas
mutacoes financeiras ou operacionais criticas devem seguir esse modelo:

1. adquirir o command journal por chave e fingerprint;
2. validar escopo de tenant/filial;
3. aplicar mutacao, auditoria e outbox com o mesmo `TransactionClient`;
4. concluir o journal na mesma transacao;
5. executar efeitos externos somente por outbox recuperavel.

O wrapper global e uma barreira conservadora contra reexecucao, nao uma
declaracao de atomicidade universal nem de exactly-once.

O registro de pagamento possui uma politica financeira especifica: exige
`Idempotency-Key` com 8 a 200 caracteres seguros, ignora o cache HTTP externo,
grava somente `{ billId }` na resposta do journal e usa
`9999-12-31T23:59:59.999Z` como expiracao. Assim a chave de pagamento nao entra
no purge normal.

**Cuidado com o NOME do escopo.** O kernel PARTICIONA o escopo declarado antes
de persistir: a rota HTTP real grava `branch:<filial>:bill.payment.register`,
enquanto o caminho legado (`IdempotencyService.run`, usado pela liquidacao de
cobranca Pix) grava `bill.register-payment` cru. Ate 15/08/2026 a guarda de
retencao estava escrita a mao como `"scope" NOT LIKE 'bill.register-payment%'`
— o mesmo nome defasado que fez todo pagamento do garcom morrer em 409 — e por
isso protegia zero linha do caminho vivo. Hoje a lista canonica mora em
`services/api/src/domain-events/money-command-scopes.ts` e a politica de
retencao deriva o predicado dela, tolerando o prefixo de particao. Quem
precisar reconhecer "isto e um comando de dinheiro" importa de la, nunca
reescreve a string.

A migration `20260714121700_onda3_payment_idempotency_redaction` reduz respostas
legadas ao identificador da conta e remove o payload completo que poderia conter
PII. O replay reconstrui a conta atual sem persistir novamente esse payload.

Uma reconciliacao administrativa e persistida como resposta-sentinel sem PII e
tambem fica fora da retencao. Ela libera a capacidade de admissao, mas nao torna
a chave reutilizavel; se a operacao realmente nao ocorreu, o operador deve
confirmar isso no recurso antes de autorizar uma nova chave.

## Segredos exibidos uma unica vez

Endpoints que retornam segredo em texto claro usam `SkipHttpIdempotency`: o
plaintext nao pode ser serializado no cache de respostas. Uma resposta perdida
deve ser tratada como resultado desconhecido; o operador consulta o recurso e
revoga/substitui a credencial conforme o runbook, sem presumir que repetir a
requisicao devolvera o mesmo segredo.
