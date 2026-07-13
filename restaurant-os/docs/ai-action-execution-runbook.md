# Runbook — execução recuperável de ações da Sinapse

## Estado seguro

`AUTOPILOT_ENABLED` é `false` por padrão. Somente o valor explícito `true`
arma o executor global; qualquer outro valor mantém a autonomia desligada.
Toggles por ação, gate de mérito e autorização do operador continuam
obrigatórios.

Enquanto os gates deste documento não estiverem comprovados em ambiente
controlado, a Sinapse deve permanecer em modo recomendação, com aprovação
humana para qualquer efeito operacional.

## Modelo de execução v2

Cada aplicação usa uma única `AiActionExecution` por recomendação. A
recomendação possui `dedupeKey`, e o banco impede duas recomendações ativas
(`PENDING` ou `EXECUTING`) para o mesmo fato observável.

```text
Recomendação: PENDING → EXECUTING → APPLIED
                           ├──────→ PENDING  (falha recuperável)
                           └──────→ EXPIRED  (falha terminal)

Execução:     PENDING → CLAIMED → EXECUTING → SUCCEEDED
                                      ├──────→ FAILED_RETRYABLE
                                      └──────→ FAILED_TERMINAL
```

O claim é feito por compare-and-swap, limitado a três tentativas e protegido
por backoff. Cada tentativa recebe `leaseToken` aleatório e
`leaseExpiresAt`; uma tentativa antiga não pode assumir ou finalizar a lease de
uma tentativa nova.

## Vínculo com a ocorrência observada

O payload não contém apenas a intenção da ação: ele registra o estado exato que
originou a recomendação.

- `table.mark_clean`: mesa, status esperado `DIRTY` e `updatedAt` observado;
- `table.request_bill`: sessão, conta, status esperado `OPEN` e `updatedAt` da
  conta observado.

Antes do efeito, a action revalida tenant, filial, identidade, `authVersion`,
permissão e esses campos de ocorrência. Mudança concorrente invalida a ação;
ela nunca é reaplicada a um fato novo apenas porque os identificadores ainda
existem.

## Fronteira transacional

O efeito continua sendo executado pelos serviços reais de domínio. Dentro da
mesma transação que altera mesa ou conta, o serviço:

1. bloqueia a linha operacional;
2. bloqueia a `AiActionExecution`;
3. valida status `EXECUTING`, token, prazo da lease e ausência de efeito prévio;
4. aplica a mutação;
5. grava o evento de domínio com `causationId = executionId`;
6. grava `effectCommittedAt`.

Assim, a mutação e sua prova operacional são atômicas: ambas confirmam ou ambas são
revertidas. O sistema não deduz sucesso olhando o estado ambiente.

A finalização do journal (`SUCCEEDED`), da recomendação (`APPLIED`), da
auditoria e do outbox de IA ocorre em uma segunda transação recuperável. Se o
processo cair após o commit de domínio, `effectCommittedAt` permite concluir a
finalização sem repetir o efeito.

## Recuperação

O `OutcomeMonitor` procura leases expiradas nos estados `CLAIMED` ou
`EXECUTING`:

- `effectCommittedAt` presente: finaliza `SUCCEEDED/APPLIED` sem executar o
  domínio novamente e audita a recuperação;
- marcador ausente e tentativa disponível: marca `FAILED_RETRYABLE`, limpa a
  lease e devolve a recomendação a `PENDING` com backoff;
- payload inválido, precondição obsoleta ou limite excedido: marca
  `FAILED_TERMINAL` e expira a recomendação.

Todas as transições usam o token esperado como condição. Um worker atrasado não
consegue finalizar, falhar nem ressuscitar outra tentativa.

## Consultas de incidente

```sql
SELECT "id", "executionKey", "tenantId", "branchId", "actionKey", "status",
       "attempts", "leaseToken", "leaseExpiresAt", "effectCommittedAt",
       "heartbeatAt", "nextAttemptAt", "errorCode", "errorMessage"
FROM "AiActionExecution"
WHERE "status" IN ('CLAIMED', 'EXECUTING', 'FAILED_RETRYABLE')
ORDER BY "updatedAt" ASC;
```

```sql
SELECT r."id", r."dedupeKey", r."status",
       e."status" AS "executionStatus", e."effectCommittedAt", e."result"
FROM "AiRecommendation" r
LEFT JOIN "AiActionExecution" e ON e."recommendationId" = r."id"
WHERE r."tenantId" = $1 AND r."branchId" = $2
ORDER BY r."createdAt" DESC;
```

## Resposta a incidente

1. desligar `AUTOPILOT_ENABLED` e confirmar o kill switch;
2. preservar journal, auditoria, eventos e logs correlacionados pelo
   `executionId`;
3. consultar leases expiradas e efeitos confirmados;
4. não editar status manualmente sem registrar decisão e evidência;
5. reconciliar projeções e confirmar ausência de drift crítico;
6. corrigir a causa, executar fault injection e só então reconsiderar o canário.

## Gate antes de rearmar

1. migrations aplicadas, backup válido e restore drill executado;
2. zero execução `SUCCEEDED` sem recomendação `APPLIED` após a reconciliação;
3. fault injection validado antes, durante e depois do commit de domínio;
4. testes concorrentes com lease expirada, worker atrasado e retry simultâneo;
5. tenancy, RBAC, revogação de sessão e trilha de auditoria verdes;
6. drift crítico das projeções igual a zero;
7. conjunto de avaliação versionado para segurança, factualidade, custo e
   latência;
8. somente uma action key de baixo risco em uma filial canário;
9. kill switch testado e responsável de incidente definido.

O atendimento desses gates autoriza apenas um canário controlado; não autoriza
expansão automática para todas as filiais.
