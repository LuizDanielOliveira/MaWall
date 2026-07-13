# Onda 2 — segurança, observabilidade e recuperabilidade

**Data de corte:** 13 de julho de 2026  
**Estado:** segundo incremento executável concluído e validado localmente; ainda
não promovido para homologação ou produção.

## Resultado executivo

A Onda 2 avançou de uma fundação local para um control plane pré-piloto com
identidade forte, isolamento multitenant verificável, jobs prioritários
recuperáveis, retenção governada e regressão básica da Sinapse mensurável.

Este corte entregou quatro capacidades novas sobre o primeiro incremento:

1. projeções e varredura de deadlines saíram dos timers da API no caminho de
   produção e ganharam BullMQ, retry, backoff, lock, idempotência e DLQ;
2. retenção passou a ter política versionada, dry-run, legal hold, arquivo
   cifrado e purge limitado e opt-in;
3. a Sinapse ganhou eval set versionado para factualidade, segurança, custo e
   latência, bloqueando regressões conhecidas no CI;
4. afirmações causais sem experimento foram substituídas por associação
   observacional, inclusive no contrato de API e na interface.

Isto **não equivale a prontidão de produção**. OpenTelemetry distribuído,
extração dos timers restantes, operação de filas com Redis em homologação,
gestão externa de segredos, retenção exercitada fora do ambiente local,
OpenAPI/webhooks/SDK, pentest e pilotos em restaurantes continuam sendo gates.
O autopilot permanece suspenso.

## Controles acumulados da Onda 2

### Identidade, autorização e recuperação

- MFA TOTP, códigos de recuperação Argon2id, proteção contra replay e desafios
  opacos de login;
- step-up obrigatório em mutações privilegiadas, superadmin e impersonação;
- revogação de sessões por `authVersion` e refresh tokens;
- auditoria fail-closed no limite transacional das alterações críticas;
- backup PostgreSQL verificável e restore drill em banco temporário.

Runbooks: [MFA TOTP](./mfa-totp-operacao.md) e
[backup e restore](./backup-e-restore.md).

### Isolamento multitenant

- inventário automatizado de 80 models Prisma;
- 29 relações críticas protegidas por chaves compostas;
- 30 constraints verificadas por contrato executável;
- testes PostgreSQL reais que rejeitam relações cruzadas entre tenants;
- retenção vinculada a tenant/filial por FK composta e lock por tenant.

RLS continua condicionada a um contexto transacional confiável com `SET LOCAL`
em API, workers, jobs e caminhos de superadmin. Ativá-la antes desse contexto
ser universal criaria risco de isolamento inconsistente.

Matriz: [isolamento multitenant](./matriz-isolamento-multitenant.md).

### Observabilidade operacional

- request ID seguro, W3C Trace Context e contexto assíncrono local;
- logs HTTP JSON sem body, query, credenciais, usuário ou tenant;
- métricas Prometheus de HTTP, processo e PostgreSQL;
- endpoint de métricas protegido e readiness com consulta real ao banco;
- endpoint `/api/health/background-jobs` expondo modo, papel e capacidade de
  producer/worker sem revelar conexão ou segredo.

Baseline: [observabilidade](./observabilidade-baseline.md).

### Jobs recuperáveis

- processo dedicado `worker` e filas BullMQ para projeções e deadlines;
- schedulers repetíveis com IDs determinísticos;
- retry e backoff explícitos, advisory lock transacional e envelopes de falha
  sanitizados na DLQ;
- bootstrap dedicado fixa papel, modo e timers antes de carregar `AppModule`,
  com teste de ordem para impedir regressão;
- transição de deadline e publicação de evento no mesmo limite transacional;
- produção sem Redis falha fechado para esse caminho, sem timer silencioso;
- fallback inline permanece apenas para desenvolvimento local.

Ainda não há heartbeat do worker, redrive automatizado da DLQ ou dashboards de
fila. Timers de outbox, alertas/carga e monitores da Sinapse continuam na API.

Runbook: [background jobs](./background-jobs-operacao.md).

### Retenção e LGPD

- política `2026-07-13.v1` por classe de dado;
- modo padrão `report`, sem exclusão durante validações;
- legal hold persistente, archive AES-256-GCM, manifest e SHA-256;
- purge limitado, serializado, idempotente e habilitado somente por opt-in e
  confirmação exata;
- eventos de domínio, auditoria e decisões de IA permanecem sem caminho de
  exclusão; arquivo é a única ação prevista para essas classes;
- baseline LGPD atualizado com papéis, inventário, incidentes, direitos e gates
  jurídicos explícitos.

A política ainda precisa de ratificação do controlador, privacy owner e
jurídico. Particionamento físico só deve ser implantado após medir volume,
latência, planos de consulta e replay em homologação.

Runbooks: [retenção e particionamento](./retencao-particionamento.md) e
[baseline LGPD](./lgpd-baseline-operacional.md).

### Sinapse mensurável e linguagem científica honesta

- eval set sintético e versionado com nove cenários de grounding, recusa,
  prompt injection e isolamento entre tenants;
- gate offline no CI para segurança, factualidade, custo e latência;
- marcador de prompt injection no Truth Guard;
- gate de linguagem científica proibindo causalidade indevida;
- endpoint novo `/brain/observed-association` e alias legado temporário
  `/brain/causal`;
- hipóteses exibidas como padrões observados, com força do sinal, não como
  efeito causal confirmado.

O eval atual não substitui shadow traffic, revisão humana, red team, dataset
representativo nem medição de impacto em restaurante real.

Runbook: [evals da Sinapse](./sinapse-evals.md).

### CI e frontend

- instalação imutável, lint, typecheck, build, testes unitários, integração,
  E2E, contrato multitenant, runtime MFA, evals e linguagem científica no CI;
- quatro pacotes passam no lint e no build;
- fluxo MFA responsivo com login, ativação, recuperação e step-up;
- orçamento explícito para warnings históricos, sem expansão silenciosa.

O frontend ainda precisa de testes especializados, URLs reais por entidade,
design system unificado, WCAG sistemático e redução de CSS/chunks.

## Evidência executada sobre o estado combinado

| Barreira | Resultado |
| --- | ---: |
| Instalação `--frozen-lockfile` | aprovada; lockfile imutável |
| Contrato multitenant | 80 models / 29 relações / 30 constraints |
| Runtime MFA | geração, verificação, replay e URI aprovados |
| Eval offline da Sinapse | 9/9; 0 falhas de segurança |
| Linguagem científica | gate aprovado |
| Lint do monorepo | 4/4 pacotes aprovados |
| Typecheck do monorepo | aprovado |
| Build de produção | API, worker, web, admin e bar aprovados |
| Testes unitários da API | 96 suítes / 457 testes aprovados |
| Testes de integração | 7 suítes / 20 testes aprovados |
| E2E | 1 suíte / 1 teste aprovado |
| Schema descartável | 41 migrations aplicadas e schema removido |
| Retenção em banco real | dry-run auditado; 0 exclusões |
| Smoke da API | readiness 200 |
| Smoke do frontend | HTTP 200 |
| Modo local dos jobs | fallback inline explícito; Redis não configurado |

Nenhuma migration desta entrega foi aplicada a produção. Nenhum purge real foi
executado. O smoke local não valida o worker dedicado porque o ambiente atual
não possui `REDIS_URL`; essa validação é gate de homologação.

## Riscos residuais explícitos

- métricas continuam locais a cada réplica e não há exportação OTLP/tracing
  completo por HTTP, BullMQ, outbox, Kafka e WebSocket;
- faltam heartbeat, lag, idade do job, profundidade, falhas e redrive como sinais
  operacionais completos das filas;
- timers de outbox, alertas/carga e monitores da IA ainda vivem na API;
- Redis, Kafka e provedor de IA não possuem probes completos no readiness;
- retenção ainda não roda com KMS/object lock, scheduler e alertas em
  homologação; particionamento depende de medição;
- RLS depende da infraestrutura universal de contexto transacional;
- falta processo de recuperação administrativa de MFA com dupla aprovação;
- faltam testes frontend de MFA, rotas reais, WCAG e design system único;
- CSS global está em aproximadamente 621 kB, o chunk principal em 504 kB e o
  chunk Three.js em 732 kB;
- faltam OpenAPI, webhook assinado, SDK, billing, integração fiscal/PDV, pentest
  externo e pilotos reais.

## Próximo incremento imediato

1. completar OpenTelemetry/OTLP e propagação por API, worker, jobs, outbox,
   Kafka e WebSocket, com error tracking e dashboards;
2. validar BullMQ com Redis em homologação e adicionar heartbeat, métricas de
   fila, alertas e redrive operacional da DLQ;
3. extrair outbox, alertas/carga e monitores da Sinapse para workers;
4. exercer retenção em homologação com KMS/object lock, scheduler, alertas e
   restore de arquivo, antes de autorizar purge;
5. publicar OpenAPI, primeiro webhook assinado e SDK mínimo;
6. criar testes frontend MFA, rotas reais e primeira fatia do design system;
7. preparar pentest e selecionar 3–10 design partners para a prova operacional.

## Critério de passagem

A próxima passagem exige tracing entre processos, jobs observáveis fora da API,
retenção exercitada em homologação, restore automatizado, regressão mensurável
da IA e um fluxo de integração observável de ponta a ponta. Só depois disso deve
ser aberto um canário de autonomia com kill switch, responsável de incidente e
métrica financeira definida.
