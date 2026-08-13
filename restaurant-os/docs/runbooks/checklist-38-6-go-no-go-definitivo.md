# Checklist 38.6 — Go/No-Go definitivo da beta

Fonte: auditoria exaustiva 2026-08-11, §38.6. Este é o checklist **único e
versionado** da decisão final. GO somente se **todas** as 14 caixas forem
verdadeiras; qualquer caixa aberta significa NO_GO ou redução explícita de
escopo por feature flag. Integridade de tenant/dinheiro/idempotência, backup
mínimo, release identity e monitoramento **não podem ser aceitos
informalmente** — cada caixa aponta o verificador que a prova: um comando
local, uma evidência persistida ou uma parede externa nomeada.

Decisão: `GO / NO_GO`  Data: `____________`  Aprovador: `Luiz`

| # | Caixa | Verificador |
|---|-------|-------------|
| 1 | **Zero P0 incondicional aberto** | `pnpm check:program-truth` (auto-consistência de `docs/program/blockers.md` e `README.md`); a fase `program-truth` de `pnpm release:preflight`/`release:verify` reprova documento defasado. Julgamento final: dono, sobre a lista impressa — parede humana nomeada. |
| 2 | **Recursos com P0 condicional estão off** | Perfil beta congelado em `docs/releases/rel-00-beta-candidate.json` (todas as flags de risco `"false"`/`"off"`), validado contra o catálogo canônico do backend pela fase `versioned-candidate-manifest` (`pnpm release:preflight`). |
| 3 | **Zero cross-tenant em testes/canário** | `pnpm check:tenant-isolation`, `pnpm check:tenant-query-scoping`, `pnpm check:public-store-isolation` + suítes PostgreSQL (`api-postgres-integration`/`api-postgres-e2e` no `pnpm release:verify`). Canário vivo: `docs/runbooks/tenant-guard-canary.md`. |
| 4 | **Zero duplicidade/total divergente nos testes** | Cobertura MONEY-01 na integração canônica (`pnpm --filter api test:integration`, fase do `release:verify`); fingerprint financeira do backup reconciliada em `pnpm backup:verify --manifest <id>` (relatório `VERIFIED`, tolerância zero). |
| 5 | **Comandos críticos idempotentes** | Suítes de idempotência das famílias de comando migradas (fases `api-unit`/`api-postgres-integration` do `release:verify`); contrato em `docs/http-idempotency-boundary.md`. |
| 6 | **Workers/health/alertas aprovados** | `pnpm test:job01:canary` (processos reais), `pnpm observability:validate` e `pnpm check:production-observability` (config), `/health/fleet` no ambiente. Parede externa: um alerta real entregue no canal de incidente (evidência do teste de canal). |
| 7 | **Backup R2/restore/RPO/RTO aprovados** | `pnpm backup:run` (três execuções automáticas consecutivas no Railway), watchdog horário, `pnpm backup:verify --manifest <id>` com relatório `VERIFIED`, RPO ≤24h e RTO ≤60min medidos. Parede externa: ativação final de `docs/runbooks/backup-r2.md` (bucket real, chave age offline, crons). |
| 8 | **SHA/config/schema comprovados** | `pnpm release:verify` fases `release-identity-format`/`release-identity-strict` (evidência em `artifacts/release/<sha>/evidence.json`); no ambiente, `pnpm release:smoke --env <ambiente> --base-url ... --api-url ...` compara SHA servido, e `pnpm check:published-sha:strict` fecha o laço. |
| 9 | **Release/rollback ensaiados** | Ensaio REL-01 completo validado por `releaseRehearsalProblems` (relatório no formato `docs/releases/rel-01-rehearsal.template.json`, rollback executado e cronometrado). `pnpm release:rollback-check` deve ser PASS — hoje é NO_GO por `EXTERNAL_INVENTORY_PENDING`. Parede externa: deployment IDs reais conferidos no Railway. |
| 10 | **21 telas honestas ou off** | Gates de navegador reais: `pnpm check:web:quality` e `pnpm check:menu:browser` (fases `admin-browser-quality`/`storefront-browser-quality` do `release:verify`), com estados honestos cobertos pelo contrato estrutural. |
| 11 | **Link público seguro/acessível/rápido** | `pnpm check:menu:browser` (a11y + interação real), orçamento de artefato (`storefront-artifact-budget`), `pnpm check:web:secrets` e headers (`pnpm check:prod:headers` no ambiente). Suporte mínimo de browser: `docs/runbooks/browsers-minimos.md`. Parede externa: domínio público real medido de um aparelho básico. |
| 12 | **Site honesto/legal/funcional** | **Excluído deste candidato** por decisão do dono (SITE-01 adiado; registrado no `coverage.excluded` do evidence REL-00). Parede externa nomeada: esforço separado do site; esta caixa só fecha lá — ou fecha-se o escopo declarando a beta sem site. |
| 13 | **Teste com pessoas aprovado** | Estudo moderado do ensaio FIELD-01: relatório no formato `docs/field/field-01-rehearsal.template.json`, validado por `fieldRehearsalProblems` (`pnpm release:field`) — 8–12 participantes, cortes mínimos de acessibilidade, conclusão ≥90%. Parede externa: pessoas reais, sessões conduzidas. |
| 14 | **Suporte e runbooks prontos** | Runbooks versionados presentes e atuais (`docs/runbooks/`: backup, synthetic, watchdog, REL-00/REL-01, canário de tenant, checklists 38.3–38.5) + treinamento do operador registrado no FIELD-01 (`training.comprehensionChecked`). Parede externa: canal de suporte ativo com responsável nomeado. |

## Regra de fechamento

1. Caixa provada por **comando local**: anexar a saída/evidence do comando na
   data da decisão (não vale execução antiga de outro SHA).
2. Caixa provada por **evidência**: o arquivo referenciado precisa existir,
   validar no seu validador e apontar para o SHA candidato.
3. Caixa atrás de **parede externa**: enquanto a parede não for atravessada, a
   caixa fica aberta e o resultado é NO_GO ou redução de escopo por flag —
   escrita aqui, com data, qual flag e por quê.
