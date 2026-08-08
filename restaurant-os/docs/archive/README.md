# Índice de documentos — o que ainda vale e o que é história

> **Por que este arquivo existe.** `restaurant-os/docs/` tem 56 documentos (sem
> contar `docs/program/` e este índice), e pelo menos cinco deles declaram um
> baseline de commit **diferente** — nenhum igual ao HEAD. Nenhum trazia marca de supersessão, então quem chegava novo
> tinha que reconciliar narrativas na mão para descobrir o estado do programa. O
> gate `G-1-C03` proíbe exatamente isso: *planos históricos estão classificados
> e não competem com o ledger*.
>
> **Nada foi movido.** Mover arquivo quebra link dentro e fora do repositório. A
> classificação vive aqui e, nos documentos históricos, numa linha de cabeçalho.

## A régua

| Marca | Significa |
|---|---|
| **VIGENTE** | Descreve como o sistema **opera** ou **como operá-lo**: runbook, contrato, regra de produto, ação pendente. Pode ter data de corte antiga e continuar valendo — o que ele afirma não é estado de programa. |
| **HISTÓRICO** | Declara **estado do programa**: veredito, progresso, plano datado ou auditoria. Vale como contexto e evidência; **não decide nada hoje**. Quem decide é [`docs/program/README.md`](../program/README.md). |

Precedência quando duas fontes discordam: ledger do control plane →
`docs/program/` → snapshots do control plane → runbooks → planos e auditorias.

---

## 1. Os documentos que competiam por "qual é o baseline"

Estes cinco foram os citados pela auditoria. Todos declaram um SHA ou corte
diferente, e nenhum bate com o HEAD `748c147a`.

| Documento | Baseline declarado | Marca | Nota |
|---|---|---|---|
| [`auditoria-total-liberacao-9-ondas-2026-08-04.md`](../auditoria-total-liberacao-9-ondas-2026-08-04.md) | `main@768a9373` (documental) e `main@693f00ba` (checkout) | **HISTÓRICO** | Corte de 04/08. Cita `scripts/backup-restore-drill.mjs` na remediação — arquivo que **não existe** no repositório; ver item 23 de `docs/program/README.md` §5 |
| [`plano-paridade-consolidado.md`](../plano-paridade-consolidado.md) | `HEAD 4fdbbbf5`, 28/07 | **VIGENTE como estratégia**, nunca como estado | `program.yml` o aponta como `strategy.canonical_document`. Ele responde *o que construir*; **não** responde *o que está provado*. O SHA que ele declara está morto |
| [`plano-paridade-competitiva.md`](../plano-paridade-competitiva.md) | 28/07, 206 capacidades | **HISTÓRICO** | Já se autodeclara superado como decisão. Continua sendo a única evidência linha a linha das 206 capacidades — não apagar |
| [`programa-mestre/entrada-externa.md`](../programa-mestre/entrada-externa.md) | `main@d303acce`, 24 commits atrás | **HISTÓRICO** | Superado por [`docs/program/blockers.md`](../program/blockers.md), que projeta os mesmos 20 blockers agrupados por dono |
| `current-state.yml` (control plane, fora do repo) | `5630e08b`, 8 commits atrás | **HISTÓRICO** | Lista 9 P0 como `OPEN` enquanto o ledger da mesma pasta tem 7 `ACCEPTED`. O ledger vence |

---

## 2. Planos e auditorias — HISTÓRICO

Contexto e evidência. Nenhum deles decide estado.

| Documento | Data / baseline declarado | Nota |
|---|---|---|
| [`auditoria-total-liberacao-9-ondas-2026-08-04.md`](../auditoria-total-liberacao-9-ondas-2026-08-04.md) | 04/08 · `768a9373`/`693f00ba` | Ver §1 |
| [`audits/2026-07-24-system-readiness.md`](../audits/2026-07-24-system-readiness.md) | 24/07 | Avaliação de prontidão comercial |
| [`plano-apex-total.md`](../plano-apex-total.md) | auditoria de 16/07 | Citado nos cabeçalhos de três catracas (i18n, tenant scoping, tokens) como origem — a citação é comentário, não dependência |
| [`plano-correcao-riscos-auditoria.md`](../plano-correcao-riscos-auditoria.md) | 02/08 | 11 riscos da auditoria adversarial de 28 agentes |
| [`plano-fechar-tudo.md`](../plano-fechar-tudo.md) | 03/08 | Nota 6,0 na abertura |
| [`plano-delivery-apex.md`](../plano-delivery-apex.md) | 18/07 | |
| [`plano-gerente-invisivel.md`](../plano-gerente-invisivel.md) | 03/07 | Fase 8 do CoreAI |
| [`plano-sinapse-viva.md`](../plano-sinapse-viva.md) | — | Fase 9 |
| [`plano-sinapse-evolucao.md`](../plano-sinapse-evolucao.md) | 07/2026 | |
| [`plano-ifood-integracao-completa.md`](../plano-ifood-integracao-completa.md) | 29/07 | Trabalho travado em `BLK-IFOOD-001` |
| [`plano-mestre-execucao-2026.md`](../plano-mestre-execucao-2026.md) | 13/07 | Primeiro plano executivo; taxonomia própria |
| [`plano-paridade-competitiva.md`](../plano-paridade-competitiva.md) | 28/07 | Ver §1 |
| [`roteiro-auditoria-total.md`](../roteiro-auditoria-total.md) | — | Roteiro de execução; a auditoria já rodou |
| [`script-mestre-liberacao-plano.md`](../script-mestre-liberacao-plano.md) | — | Idem |
| [`progresso-plano.md`](../progresso-plano.md) | corte 15/07 | |
| [`onda-1-fundacao-status.md`](../onda-1-fundacao-status.md) | corte 13/07 | Já se autodeclara fotografia histórica |
| [`onda-2-status.md`](../onda-2-status.md) | corte 14/07 · `fcb4e6ca` | |
| [`onda3-completion-audit-2026-07-15.md`](../onda3-completion-audit-2026-07-15.md) | corte 15/07 | |
| [`onda3-production-acceptance-2026-07-15.md`](../onda3-production-acceptance-2026-07-15.md) | aceite 15/07 | Registro de aceite: preservar intacto |
| [`programa-mestre/entrada-externa.md`](../programa-mestre/entrada-externa.md) | `d303acce` | Ver §1 |

---

## 3. Runbooks e contratos de operação — VIGENTE

Dizem **como fazer**. São mudos sobre estado do programa, e por isso não
competem com o ledger. Três deles são lidos por catracas do CI e não podem ser
editados sem rodar o gate correspondente.

| Documento | Lido por gate |
|---|---|
| [`deploy-railway.md`](../deploy-railway.md) | `check:deploy-contract` |
| [`onda3-kafka-broker-railway.md`](../onda3-kafka-broker-railway.md) | `check:deploy-contract` |
| [`resposta-a-incidentes.md`](../resposta-a-incidentes.md) | `check:operations-contract` |
| [`observabilidade-homologacao.md`](../observabilidade-homologacao.md) | `check:operations-contract` |
| [`ai-action-execution-runbook.md`](../ai-action-execution-runbook.md) | — |
| [`background-jobs-operacao.md`](../background-jobs-operacao.md) | — |
| [`backup-e-restore.md`](../backup-e-restore.md) | — |
| [`desenvolvimento-local.md`](../desenvolvimento-local.md) | — |
| [`dlq-runbook.md`](../dlq-runbook.md) | — |
| [`mail-runbook.md`](../mail-runbook.md) | — |
| [`mfa-totp-operacao.md`](../mfa-totp-operacao.md) | — |
| [`onboarding-assistido-runbook.md`](../onboarding-assistido-runbook.md) | — |
| [`secrets-master-key-rotation.md`](../secrets-master-key-rotation.md) | — |
| [`onda3-schema-rollout.md`](../onda3-schema-rollout.md) | — |
| [`retencao-particionamento.md`](../retencao-particionamento.md) | — |
| [`programa-mestre/pedidos-jit.md`](../programa-mestre/pedidos-jit.md) | — |
| [`programa-mestre/protecao-de-branch.md`](../programa-mestre/protecao-de-branch.md) | — |
| [`programa-mestre/README.md`](../programa-mestre/README.md) | — |

`backup-e-restore.md` merece uma ressalva: ele descreve o procedimento
corretamente, e o último drill executado é de 13/07 sobre 40 migrations — `main`
tem 175. O procedimento vale; o drill está vencido (`BLK-BACKUP-001`).

---

## 4. Contratos técnicos e referências de produto — VIGENTE

Descrevem invariantes, superfícies e regras de negócio implementadas.

| Documento | Assunto |
|---|---|
| [`frontend-lint-budget.md`](../frontend-lint-budget.md) | Orçamento de lint do frontend |
| [`frontend-quality-gates.md`](../frontend-quality-gates.md) | Gates de qualidade; os números do corte são de Onda 3 e envelheceram |
| [`geocoding-e-nominatim.md`](../geocoding-e-nominatim.md) | Os dois caminhos de geocoding |
| [`http-idempotency-boundary.md`](../http-idempotency-boundary.md) | Fronteira de idempotência HTTP |
| [`lgpd-baseline-operacional.md`](../lgpd-baseline-operacional.md) | Baseline LGPD; pendente de validação jurídica (`BLK-PRIVACY-001`) |
| [`matriz-isolamento-multitenant.md`](../matriz-isolamento-multitenant.md) | Matriz de isolamento; auditoria de 13/07 |
| [`modelo-operacional-integrado.md`](../modelo-operacional-integrado.md) | Modelo operacional; referência de 10/07 |
| [`observabilidade-baseline.md`](../observabilidade-baseline.md) | Fundação de observabilidade |
| [`opentelemetry-otlp.md`](../opentelemetry-otlp.md) | OTLP; desabilitado por padrão |
| [`partner-api-e-webhooks.md`](../partner-api-e-webhooks.md) | Partner API v1 |
| [`onda3-commercial-integrations-ui.md`](../onda3-commercial-integrations-ui.md) | Superfícies comerciais entregues |
| [`onda3-impact-cockpit.md`](../onda3-impact-cockpit.md) | Contrato do Cockpit de Impacto |
| [`plano-operacional-delivery-360.md`](../plano-operacional-delivery-360.md) | Máquina de estados do delivery |
| [`plano-operacional-garcom-360.md`](../plano-operacional-garcom-360.md) | Regra de negócio do Modo Garçom |
| [`prova-operacional-90-dias.md`](../prova-operacional-90-dias.md) | Desenho do piloto de 90 dias |
| [`sinapse-evals.md`](../sinapse-evals.md) | Eval set versionado da Sinapse |
| [`testing-and-ci.md`](../testing-and-ci.md) | Testes e CI |

---

## 5. Como manter isto verdadeiro

1. **Documento novo que declara estado de programa nasce em `docs/program/`.**
   Fora dali, ele vira mais um plano concorrente em uma semana.
2. **Plano datado nasce com a data no cabeçalho** e entra em §2 no dia em que o
   trabalho dele acaba.
3. **Nunca apague um histórico.** Ele é a evidência de que a decisão anterior
   existiu. Marcar custa uma linha; apagar custa a rastreabilidade.
4. `pnpm check:program-truth` cobre a âncora e a auto-consistência de
   `docs/program/`. Este índice ainda depende de disciplina humana — se um dia
   alguém quiser automatizá-lo, o sinal barato é procurar `HEAD [0-9a-f]{7,40}`
   nos `.md` e exigir que cada acerto esteja listado aqui.
