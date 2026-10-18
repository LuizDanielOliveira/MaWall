# Runbook — Onboarding assistido repetível (ONB-ASSISTED-001)

Como provisionar, repetir, inspecionar e reverter uma conta nova **sem conhecimento
tribal**. Todas as rotas ficam sob `/platform` (JWT + `SUPER_ADMIN_EMAILS`; as
mutações exigem step-up).

## 1. Provisionar uma conta

`POST /platform/tenants`

```json
{
  "name": "Restaurante Exemplo",
  "ownerName": "Dona Fundadora",
  "ownerEmail": "dona@exemplo.com.br",
  "branchName": "Matriz",
  "onboardingRunId": "onb-2026-08-exemplo-001"
}
```

- **Sempre envie `onboardingRunId`** (chave de operação do run, 8–120 chars
  `[A-Za-z0-9._:-]`). Se omitido, o sistema gera um e o devolve na resposta —
  guarde-o: é a alça de replay, journal e rollback.
- A resposta traz `activation.actionUrl` (convite de uso único, 24h) e
  `onboardingRunId`. Entregue o link ao titular por canal seguro.
- Tudo acontece numa única transação: tenant, trial (FOUNDATION_TRIAL, 30 dias),
  filial, mapa de salão padrão, cargos clonados da conta-modelo, dono com senha
  sentinela e convite. **Falha parcial não deixa órfãos** — ou commita tudo, ou nada.

## 2. Repetir (replay) — timeout, resposta perdida, clique duplo

Repita o MESMO `POST /platform/tenants` com o MESMO payload e a MESMA chave:

- Devolve o **tenant original** com `replayed: true`. Nada é duplicado (o índice
  único de `ProvisionAttempt.onboardingRunId` decide inclusive corrida entre duas
  conexões simultâneas).
- Se o dono ainda não ativou a conta, um **novo convite é emitido** (o anterior é
  revogado — só existe UM token válido) e vem em `activation.actionUrl`.
- A decisão de reemitir é **revalidada dentro da transação, sob o lock do run**:
  se o titular ativar a conta durante o replay, a reemissão é abortada e a
  resposta volta com `activation: null` — um link stale nunca sobrevive à
  ativação para sobrescrever a senha que o dono acabou de definir. Nesse caso,
  use `POST /platform/users/:id/password-reset-link` se o dono pedir novo acesso.
- Mesma chave com **payload diferente** → `409 PROVISION_IDEMPOTENCY_KEY_REUSED`.
  Nunca "conserte" trocando a chave sem antes conferir o journal.
- Chave de um run revertido → `409 PROVISION_RUN_ROLLED_BACK`. Use uma chave nova.

## 3. Journal do run

`GET /platform/provision-runs/:onboardingRunId`

Devolve o registro completo: status (`COMPLETED` | `ROLLED_BACK`), quem pediu,
e o `journal` — cada etapa com timestamp e ator:

`run.accepted → tenant.created → trial.provisioned → branch.created →
floor_map.seeded → roles.cloned → owner.created → owner_role.assigned →
invite.issued → run.completed` (+ `invite.reissued`, `rollback.*` quando houver).

Reconciliação: o registro é forense e **sobrevive ao rollback** (o `tenantId`
fica gravado mesmo depois de o tenant ser apagado).

## 4. Rollback de provisionamento nunca ativado

`POST /platform/provision-runs/:onboardingRunId/rollback` com corpo opcional
`{ "reason": "conta criada por engano" }`.

Fail-closed — é recusado (409) se:

- qualquer usuário do tenant já definiu senha (conta ativada);
- existe onboarding guiado `COMPLETED`;
- existem pedidos/contas (dados operacionais);
- qualquer FK de proteção impedir a remoção.

Quando aceito, remove usuários nunca ativados, runs de onboarding, a assinatura
trial e o tenant (cascata: filial, mapa, cargos, convites). O attempt vira
`ROLLED_BACK` com ator/motivo/`rolledBackAt`, o journal ganha
`rollback.requested`/`rollback.completed` com contagens, e a auditoria registra
`platform.tenant_provision_rolled_back`. **Repetir o rollback é idempotente**
(`alreadyRolledBack: true`).

Se o tenant já sumiu por outro caminho, o rollback fecha o registro com
`rollback.reconciled` sem apagar nada.

## 5. Depois do provisionamento — checklist guiado

O titular ativa a conta pelo convite e o onboarding guiado (9 etapas com
verificadores de sistema, permissão `settings.manage`) segue em
`/onboarding` (resumo por tenant em `GET /platform/tenants/:id` +
`onboarding-platform`). A etapa `fiscal_setup` é **opcional** desde 15/10/2026
(decisão do dono: o restaurante começa a usar o MaWall em horas, e a nota fiscal
liga depois). O verificador fiscal continua honesto: sem emissor NFC-e ele não
passa, mas isso não trava `go_live_review` nem a conclusão; o titular pode
ignorar a etapa. A lista canônica (`onboarding-steps.ts`) manda no que é
obrigatório, inclusive nas execuções gravadas antes dessa data. Plano:
[`nota-fiscal-e-maquininha-decisao-do-dono-2026-10-15.md`](releases/nota-fiscal-e-maquininha-decisao-do-dono-2026-10-15.md).

## 6. Prova local

```bash
cd restaurant-os
TEST_DATABASE_URL=postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os \
  pnpm --filter api test:integration tenant-provision-idempotency
```

Cobre: corrida com duas conexões e a mesma chave (converge para UM tenant),
replay pós-commit, replay abortado quando o titular ativa durante a reemissão
(TOCTOU), replay que perde a corrida para um rollback concorrente (409 mapeado),
chave reusada com payload divergente, rollback completo com journal/auditoria e
recusa de rollback de conta ativada.
