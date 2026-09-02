# Onda 3 — auditoria de conclusão

> **HISTÓRICO** — baseline declarado: corte de 15/07/2026. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../README.md).

**Data de corte:** 15 de julho de 2026.

**Régua:** implementação, prova automatizada no mesmo SHA e evidência operacional
quando a cláusula exige produção. Volume de código, fixture isolada e intenção de
roadmap não contam como conclusão.

## Veredito

A **Onda 3 técnica** está apta a ser encerrada quando o SHA que contém este
registro passar pelos workflows obrigatórios `CI` e `Security` e a topologia
continuar saudável no Railway. Ela entrega o control plane, a separação dos
workers, o consumer Kafka com Inbox, a plataforma de integrações, o primeiro
adapter fiscal em modo sombra, o Cockpit de Impacto, onboarding e o control plane
comercial.

Esse aceite não transforma capacidade técnica em validação de mercado. Ele não
afirma que existe um PDV brasileiro homologado, emissão fiscal produtiva,
cobrança por PSP, preço validado ou impacto comprovado em restaurantes reais.
Esses resultados permanecem nos gates externos de P2.

## Fonte dos gates

O critério executivo não foi redefinido para caber na implementação:

- `INT-001`: primeiro adapter PDV/fiscal read-only, com sync, replay,
  reconciliação de pelo menos 95% e contract tests;
- `BILL-001`: planos, entitlements e quotas, com ledger de uso, limites e
  override auditado;
- `CI-001`, `WRK-001`, `API-001`, `UX-001`, `UX-002` e `SEC-006`: pipeline
  obrigatório, workers independentes, contrato público, URLs restauráveis,
  performance budget e programa de segurança.

Homologar um fornecedor externo, pilotar 3–10 restaurantes, validar preço e
provar resultado comercial são gates posteriores e continuam explicitamente
abertos.

## Matriz requisito → evidência → decisão

| Requisito da macrofrente               | Evidência verificável                                                                                                                                                                                                                                                           | Decisão                                           |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Promover e validar o control plane     | API, worker legado/critical, outbound, analytics, consumer Kafka e broker estão separados no Railway; os serviços e dependências aparecem `Online`; o endpoint operacional reporta topologia `lanes` e quatro workers ativos                                                    | **Provado em produção**                           |
| Isolar jobs críticos                   | Lanes versionadas, ownership por profile, heartbeat, lease/fencing, retries, DLQ e provas multiprocesso com PostgreSQL/Redis/BullMQ reais fazem parte do CI                                                                                                                     | **Provado**                                       |
| Consumer Kafka produtivo com Inbox     | Redpanda privado com TLS, SCRAM e volume; grupo `restaurant-os.realtime-v1`; Outbox → Kafka → Inbox → Redis, poison pill, restart, offsets e deduplicação foram exercitados; a regressão adversarial também cobre redelivery de posição já `QUARANTINED` sem reexecutar o Inbox | **Provado**                                       |
| Integrações por adapters               | Contrato canônico, registry versionado e fail-closed, sync, cursor, replay, mapping, reconciliação, webhooks, OpenAPI, Partner API e SDK possuem testes unitários, PostgreSQL e HTTP E2E                                                                                        | **Provado como plataforma**                       |
| Primeiro adapter PDV/fiscal read-only  | `NuvemFiscalAdapter` v1 é sandbox-only, `SHADOW_READ_ONLY`, consulta NFC-e, normaliza documento fiscal e é cercado por política de segredo, versão e reconciliação; o gate interno de cobertura não aceita amostra vazia                                                        | **Provado como implementação interna de INT-001** |
| Cockpit de Impacto                     | Endpoint tenant/filial, oito KPIs, baseline temporal comparável, qualidade/cobertura, SQL parametrizado e limitado, linguagem observacional, CSV protegido e rota restaurável                                                                                                   | **Provado como capacidade técnica**               |
| Onboarding                             | Sete etapas persistidas, lock por run, evidência obrigatória, bloqueio com motivo, etapa obrigatória não ignorável, conclusão somente em `READY`, escopo tenant/filial e auditoria                                                                                              | **Provado como workflow transacional**            |
| Planos, entitlements, quotas e billing | Catálogo/versionamento, subscription, overrides, usage ledger, reservas, limites concorrentes, invoices/payments idempotentes e state machine sandbox; mutações de plataforma exigem superadmin e step-up                                                                       | **Provado para BILL-001**                         |
| Segurança                              | Tenant isolation, MFA runtime, RBAC fail-closed, Semgrep, audit de dependências, secret scan e SBOM são gates; endpoints sensíveis usam CSRF/step-up/rate limit conforme o contrato                                                                                             | **Provado no baseline automatizado**              |
| Acessibilidade e performance           | Contratos estáticos e navegação Chrome/Edge headless em desktop/mobile cobrem login, impacto, integrações, onboarding, assinatura e superfícies comerciais; budgets de LCP, CLS, carga, transferência, JS e CSS bloqueiam o CI                                                  | **Provado no gate automatizado**                  |

## Evidência de produção observada

Em `2026-07-15T09:04Z`, uma leitura independente confirmou:

- `GET /api/health/ready`: `status=ok`, PostgreSQL conectado;
- `GET /api/health/background-jobs`: `ready=true`, `topology=lanes`, workers
  `legacy=1`, `critical=1`, `outbound=1` e `analytics=1`, DLQ igual a zero e lag
  do relay do Outbox próximo de zero;
- `GET /api/health/operations/outbox`: `outbox=operational`;
- Railway: API, web, worker legado/critical, outbound, analytics, consumer Kafka,
  Redpanda, PostgreSQL e Redis em estado `Online`.

Os canários detalhados de Kafka, DLQ, restart e persistência estão no registro de
aceite de produção da mesma data.

## Regressão local do SHA candidato

A matriz final foi repetida depois da correção concorrente do consumer:

- unitários: 198 suítes e 1.105 testes aprovados;
- integração PostgreSQL: 24 suítes e 127 testes aprovados, com 78 migrations em
  schema descartável removido ao final;
- E2E HTTP: 3 suítes e 13 testes aprovados, também em schema descartável;
- lint imutável, typecheck e build: todos os pacotes aprovados;
- browser real: 12/12 cenários aprovados em mobile e desktop, com LCP máximo de
  892 ms e CLS máximo de 0,0053;
- 41 contratos determinísticos de acessibilidade e contratos de deploy,
  operação, multitenancy, MFA, linguagem científica e segurança web aprovados.

A suíte de concorrência cobre explicitamente `cleanup × quarantine`, falha na
publicação da DLQ e idempotência do estado terminal. A tentativa de executar duas
matrizes com migrations simultâneas confirmou que o lock global do Prisma exige
serialização; a execução sequencial, igual ao workflow remoto, passou.

## Limites que permanecem abertos

Estes itens não são escondidos pelo rótulo de conclusão da Onda 3:

1. não existe adapter de fornecedor PDV brasileiro homologado nem emissão ou
   cancelamento fiscal produtivo;
2. Nuvem Fiscal ainda precisa de credencial sandbox real, sync externo limitado
   e reconciliação observada antes de qualquer promoção além de shadow;
3. billing externo, checkout, renovação, cobrança automática, dunning, plano
   pago e preço validado ainda não existem;
4. o onboarding registra evidência do operador, mas a prova factual de cada
   artefato e a meta de até oito horas dependem do piloto;
5. os oito KPIs ainda não foram medidos em 3–10 restaurantes com baseline real;
6. WCAG manual com leitor de tela, pentest externo, CodeQL no repositório privado,
   DAST bloqueante e observabilidade gerenciada permanecem como gates de
   maturidade;
7. o broker atual é single-node: há persistência, não alta disponibilidade;
8. restart foi provado, mas rollback completo, restore em volume novo e
   saturação das lanes contra banco/Redis compartilhados ainda não foram
   exercitados como drills de produção;
9. CPU/memória por lane e o bloqueio de public networking ainda dependem da
   configuração do Railway e podem sofrer drift fora dos manifests;
10. o MFA da conta superadmin deve ser reativado após a janela operacional. O
    `StepUpGuard` não foi removido nem contornado.

## Regra de encerramento

Este documento só é um aceite válido se, no SHA que o contém:

1. a regressão focada das correções adversariais estiver verde;
2. `CI` e `Security` estiverem concluídos com sucesso;
3. o deploy do mesmo SHA estiver estável;
4. os endpoints de readiness, jobs e Outbox continuarem operacionais;
5. o worktree estiver limpo e nenhuma exceção for tratada como evidência.
