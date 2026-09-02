# Tenant guard: canário API e promoção global

Este runbook fecha o STOP-SHIP de `TENANT_GUARD_MODE` sem fingir que um
canário parcial vale para workers. Há duas fases separadas e dois receipts JIT.

## Contrato imutável

- O canário roda **somente no serviço API principal**, no mesmo SHA candidato.
- API: `FLEET_PROCESS_ROLE=api`, `BACKGROUND_JOBS_ROLE=api`,
  `BACKGROUND_JOBS_MODE=queue`, `BACKGROUND_JOB_SCHEDULERS_ENABLED=false` e
  `KAFKA_CONSUMER_ENABLED=false`. A fila continua aceitando enqueues duráveis
  originados por requests, mas o candidate não cria/remove schedulers BullMQ.
- `TENANT_GUARD_CANARY_SCOPES` é JSON estrito, máximo 8 KiB/32 scopes, UUIDs
  minúsculos canônicos, `change_id` de 8–64 caracteres e exatamente um scope
  com `action=enforce`. Chaves extras ou duplicadas (inclusive por escape JSON),
  alvos duplicados e casing alternativo bloqueiam o boot.
- Um scope pode ser `{tenant_id, action}` ou
  `{tenant_id, branch_id, action}`. Um canário de filial nunca é ampliado para
  o tenant: porta que não consegue provar a filial falha fechada. O mesmo
  tenant não pode combinar scope tenant-level e branch-level no mesmo JSON.
- `branch_id` seleciona somente a coorte/tráfego do Tenant Guard. O guard
  Prisma continua impondo isolamento de **tenant**, não isolamento de dados
  entre filiais; branch isolation pertence ao contrato/query-scoping separado
  e não é certificado por este canário.
- JWT/HTTP é vinculado somente após reconsulta autoritativa do usuário no DB;
  storefront após resolução de slug; webhook após resolução da conexão; e
  realtime antes de cada query tenant-scoped. O storefront é sempre estrito.
- O processo valida no boot que tenant e filial existem e que a filial pertence
  ao tenant. Nenhum request é aceito antes disso.
- Métricas e frota publicam apenas `observe|enforce`, modo e `scopeHash`
  canônico. Nunca publicam IDs brutos nem o JSON.
- Worker critical/outbound/analytics e Kafka consumer continuam no
  `beforeDeploymentId`, com `TENANT_GUARD_MODE=log`, e **não são redeployados**
  na fase canário. Um binário candidato desses perfis com `mode=canary` falha no
  preflight/boot.

## Compatibilidade N/N-1

O SHA candidato do canário não pode depender de migration destrutiva. Antes da
mudança de tráfego, execute a matriz de compatibilidade contra o mesmo banco:

1. deployment N-1 (API/workers atuais) com schema corrente;
2. deployment N (API canário) com o mesmo schema;
3. queries críticas de ambos sem erro de coluna/enum/constraint;
4. retenha os IDs exatos `apiBeforeDeploymentId` e `apiCanaryDeploymentId`.

Se houver migration expand-only no SHA, ela deve ser aplicada antes do canário
e permanecer compatível com N-1. Contract/drop fica proibido até toda a frota
estar em N e a janela de rollback encerrar.

## Fase 1 — API canário

1. Gere o JSON localmente, fora de logs/tickets, e calcule o `scopeHash` usando
   o parser do mesmo SHA. Preencha JIT-3 com `change_id`, hash e janela.
2. Capture deployment IDs N-1 de API, critical, outbound, analytics e Kafka.
3. Defina na API candidata:
   - `TENANT_GUARD_MODE=canary`;
   - `TENANT_GUARD_CANARY_SCOPES=<JSON aprovado>`;
   - `BACKGROUND_JOB_SCHEDULERS_ENABLED=false` (hard-off no candidate).
4. Redeploy **somente API**. Confirme preflight, boot DB e frota com o
   `scopeHash` aprovado. Não redeploy workers, consumer, web ou menu por esta
   mudança.
5. Rode probes do tenant/filial selecionado e um controle não selecionado:
   leitura, escrita reescopada, raw SQL helper, websocket join e storefront.
   Uma query contraditória sintética no selecionado deve bloquear; o controle
   deve observar sem retornar dado cross-tenant. As sondas cruzadas de
   leitura, escrita e exclusão e o controle são executadas pelo harness
   GO-TOOL-06 (`pnpm probe:tenant-enforce --expect-mode=canary`), com
   evidência sanitizada e veredito fail-closed — ver
   [`tenant-enforce.md`](./tenant-enforce.md); raw SQL helper, websocket join
   e storefront continuam manuais.
6. Observe por no mínimo 60 minutos contínuos. Se limpa, mantenha por 24 horas.
   Registre contadores `tenant_guard_actions_total`, violations, passthrough,
   erro 5xx/latência e incidentes, sempre sem IDs brutos.

### Abort imediato

- dado de outro tenant retornado;
- request legítimo bloqueado sem explicação;
- scopeHash/change_id diferente do aprovado;
- worker/consumer no SHA candidato ou em `canary`;
- API executando scheduler tenant-affecting;
- boot sem validação DB, métrica ausente ou passthrough novo;
- incompatibilidade N/N-1.

Rollback da fase 1: redeploy do `apiBeforeDeploymentId`. Não editar o JSON para
“corrigir rápido”; qualquer alvo/ação exige novo `change_id` e novo hash.

## Fase 2 — promoção global enforce

Após 60 min + 24 h limpas, aprovação JIT nova e CI do mesmo SHA:

1. remova `TENANT_GUARD_CANARY_SCOPES` de todos os serviços;
2. defina `TENANT_GUARD_MODE=enforce` em API, critical, outbound, analytics e
   Kafka consumer;
3. restaure `BACKGROUND_JOB_SCHEDULERS_ENABLED=true` somente no owner API;
4. promova o **mesmo SHA** na ordem operacional do release e confirme
   preflight/health de cada componente;
5. exija frota completa no mesmo SHA/schema e `tenantGuardMode=enforce`;
6. repita probes selecionado/controle com o harness
   (`pnpm probe:tenant-enforce --expect-mode=enforce`, ver
   [`tenant-enforce.md`](./tenant-enforce.md)) e monitore mais 24 h.

Rollback depois da promoção só pode usar artefato compatível com o schema e
voltar toda a frota de forma coordenada. Se migrations já forem incompatíveis
com N-1, use forward-fix/restore do runbook de release; não faça rollback de
artefato isolado.

## Evidência mínima

- SHA completo; schema fingerprint/head; CI verde;
- request JIT + receipt reservado/consumido;
- deployment IDs N-1, canário e promoção;
- `scopeHash` e `change_id`, nunca IDs do scope;
- preflight/boot DB; provas selecionado/controle;
- séries de 60 min e 24 h; incidentes/abort/rollback;
- veredito final da frota após `enforce` global.
