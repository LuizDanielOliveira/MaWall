# Onda 2 — segurança, observabilidade e recuperabilidade

**Data de corte:** 13 de julho de 2026  
**Estado:** quinto incremento executável validado localmente; a recuperação da
API no Railway foi comprovada no corte anterior, mas esta nova fatia ainda
precisa ser promovida e exercitada em homologação compartilhada.

## Resultado executivo

A Onda 2 agora possui, em ambiente local descartável, uma cadeia operacional
comprovada entre API, PostgreSQL, Redis, worker, broker compatível com Kafka e
uma pilha de observabilidade completa. Projeções, deadlines e relay de outbox
têm caminho recuperável; a operação enxerga heartbeat, profundidade, idade,
falhas, lag, leases expirados e dead-letter; API e worker podem produzir traces
redigidos por OTLP.

Os incrementos mais recentes acrescentaram dez capacidades ao corte anterior:

1. prova real com API produtora e worker consumidor em PIDs separados, Redis
   real, PostgreSQL em schema descartável e limpeza automática;
2. heartbeat distribuído, snapshot fail-closed, métricas Prometheus e readiness
   operacional do BullMQ;
3. redrive manual da DLQ com superadmin, MFA/step-up, CSRF, rate limit, lock,
   confirmação exata, job idempotente e auditoria antes do enqueue;
4. extração de `outbox.relay` para o worker, sem manter transação de banco
   aberta durante I/O com Kafka;
5. OpenTelemetry iniciado antes do framework na API e no worker, com spans de
   HTTP/Express/PostgreSQL/jobs/outbox e propagação confiável até o Kafka;
6. preflight de produção sanitizado antes de migrations e start, manifests
   separados de API/worker, readiness de banco e contrato executável no CI;
7. claim atômico do outbox com `SKIP LOCKED`, fencing, recuperação de leases
   expirados, backoff limitado, ordem por tenant/partição e dead-letter;
8. listagem sanitizada e redrive transacional do dead-letter do outbox, com
   confirmação exata, superadmin vigente, MFA/step-up, rate limit e auditoria;
9. FKs independentes de tenant para Event Store, outbox e idempotência, além de
   versão de agregado protegida por lock transacional;
10. stack local de Collector, Tempo, Prometheus, Alertmanager, Blackbox e
    Grafana, com dashboard, regras testadas e canary sintético de trace.

Isso **não equivale a prontidão de produção**. Collector/backend, dashboard,
alertas e um broker real foram exercitados somente no notebook local, em
topologia single-node e com receiver de alertas nulo. Homologação compartilhada,
TLS/mTLS, armazenamento durável, alta disponibilidade, error tracking e carga
sustentada continuam pendentes. Retenção com KMS/object lock, timers restantes,
RLS universal, OpenAPI/webhooks/SDK, design system/WCAG, pentest e pilotos
continuam sendo gates. O autopilot permanece suspenso.

## Controles acumulados

### Identidade, autorização e recuperação

- MFA TOTP e códigos de recuperação Argon2id;
- desafios opacos, replay bloqueado e step-up em mutações privilegiadas;
- superadmin e impersonação endurecidos;
- revogação por `authVersion` e refresh tokens;
- auditoria fail-closed nas alterações críticas;
- backup verificável e restore drill em banco temporário.

Runbooks: [MFA TOTP](./mfa-totp-operacao.md) e
[backup e restore](./backup-e-restore.md).

### Isolamento multitenant e consistência

- inventário de 80 models Prisma;
- 35 relações críticas protegidas por chaves compostas;
- 36 constraints verificadas por contrato executável;
- testes PostgreSQL reais que rejeitam relações cruzadas entre tenants;
- locks/invariantes para mesa, caixa, pagamentos e execução de ações de IA;
- reconciliação de eventos e projeções nos agregados operacionais principais.

RLS continua condicionada a contexto transacional universal com `SET LOCAL`
em API, worker, jobs e superadmin. Ativá-la parcialmente criaria isolamento
inconsistente. Matriz: [isolamento multitenant](./matriz-isolamento-multitenant.md).

### Background jobs e outbox

- processo `worker` dedicado e BullMQ para `projection.catch-up`,
  `deadline.scan` e `outbox.relay`;
- scheduler e IDs estáveis, retry/backoff, locks e DLQ sanitizada;
- worker fixa papel, modo, timers e `service.name` antes de carregar AppModule;
- heartbeat efêmero com TTL e remoção do próprio membro no shutdown;
- readiness falha fechado por ausência de worker, snapshot expirado, DLQ, lag
  ou producer indisponível;
- redrive exclusivamente manual e desabilitado por padrão;
- outbox reivindica um evento atomicamente com `FOR UPDATE SKIP LOCKED`,
  fencing por lease, recuperação de `PROCESSING` expirado e publicação fora da
  transação;
- ordem é preservada por tenant/partição; dead-letter bloqueia sucessores até
  reconciliação e redrive manual transacional, desabilitado por padrão;
- produção sem Redis nunca cai silenciosamente para timers na API.

Timers de carga, alert engine e monitores da Sinapse continuam na API. Runbook:
[background jobs](./background-jobs-operacao.md).

### Observabilidade e tracing

- request ID seguro, W3C Trace Context e contexto assíncrono mínimo;
- logs HTTP estruturados sem body, query, credenciais, usuário ou tenant;
- métricas de HTTP, processo, PostgreSQL e operação BullMQ;
- `/api/health/background-jobs` retorna 503 quando a fila está degradada ou a
  produção ficou sem Redis/tentou usar `inline` bloqueado;
- OTel/OTLP na API e no worker, desabilitado por padrão;
- instrumentação HTTP/Express/`pg`, spans de jobs e `outbox.publish`;
- allowlist final remove URL, IP, SQL, parâmetros, mensagens, stacks, host e
  argumentos do processo antes da rede;
- `traceparent` gerado pelo servidor segue HTTP → outbox → Kafka; valor
  fornecido pelo chamador é removido do envelope confiável;
- composição local com Collector, Tempo, Prometheus, Alertmanager, Blackbox e
  Grafana; imagens fixadas por digest, filesystem endurecido, dashboard
  provisionado e 15 regras de alerta testadas.

BullMQ não recebe contexto externo nesta fatia e WebSocket ainda não propaga
trace. Baselines: [observabilidade](./observabilidade-baseline.md) e
[OpenTelemetry/OTLP](./opentelemetry-otlp.md).

### Retenção, LGPD e Sinapse

- política `2026-07-13.v1`, dry-run, legal hold, archive AES-256-GCM, manifest e
  SHA-256;
- purge limitado, serializado e protegido por opt-in/confirmação;
- eventos, auditoria e decisões de IA sem exclusão destrutiva automática;
- baseline LGPD com papéis, inventário, incidentes, direitos e gates jurídicos;
- eval set sintético/versionado com nove cenários de grounding, recusa, prompt
  injection e isolamento entre tenants;
- gate offline para segurança, factualidade, custo e latência;
- linguagem de “associação observacional” no lugar de causalidade indevida.

Ainda faltam ratificação jurídica, infraestrutura KMS/object lock, shadow
traffic, red team e dados representativos de restaurantes reais.

### CI e frontend

- workflow com instalação imutável, gates de tenant/MFA/IA/linguagem,
  observabilidade, lint, typecheck, build, unitários, integração e E2E;
- Redis e Redpanda efêmeros, prova API ↔ worker e prova outbox → broker após o
  build no workflow;
- quatro pacotes passam no lint, typecheck aplicável e build;
- MFA responsivo e orçamento explícito para warnings históricos.

O workflow foi atualizado, mas a execução remota do GitHub Actions ainda não
foi observada neste corte. O frontend continua sem design system único, WCAG
sistemático, cobertura especializada e URLs reais por entidade.

## Evidência executada sobre o estado combinado

| Barreira                              |                                               Resultado |
| ------------------------------------- | ------------------------------------------------------: |
| Instalação `--frozen-lockfile`        |                                                aprovada |
| Auditoria de dependências de produção |                       nenhuma vulnerabilidade conhecida |
| Contrato multitenant                  |                80 models / 35 relações / 36 constraints |
| Runtime MFA                           |            geração, verificação, replay e URI aprovados |
| Eval offline da Sinapse               |                              9/9; 0 falhas de segurança |
| Linguagem científica                  |                                           gate aprovado |
| Lint do monorepo                      |                                   4/4 pacotes aprovados |
| Typecheck do monorepo                 |                                                aprovado |
| Build de produção                     |                 API, worker, web, admin e bar aprovados |
| Testes unitários da API               |                       114 suítes / 568 testes aprovados |
| Preflight de produção                 |                          2 suítes / 24 testes aprovados |
| Contrato Railway                      |   migration owner, readiness e worker isolado aprovados |
| Testes de integração                  |                          7 suítes / 26 testes aprovados |
| E2E                                   |                              1 suíte / 1 teste aprovado |
| Banco descartável                     |                        42 migrations; schemas removidos |
| API + worker + Redis reais            |               PIDs separados; `deadline.scan` concluído |
| Limpeza da prova                      |          13 chaves, 2 PIDs, porta e container removidos |
| Outbox + broker Redpanda local        |       falha → retry → `PUBLISHED`; 1 mensagem consumida |
| Deadline absoluto do publish          |          timeout → DLQ por CAS; publisher em quarentena |
| Compatibilidade KafkaJS/Node 24       |             patch mínima; prova real sem timer negativo |
| Validadores de observabilidade        | 6 componentes por parsers oficiais; 15 regras aprovadas |
| Stack local de observabilidade        | serviços/targets internos saudáveis; dashboard presente |
| Canary OTLP local                     |     Collector 200; span encontrado no Tempo na 1ª busca |
| Smoke OTel com config inválida        |             health 200; tracing desligado com segurança |
| Smoke OTel com collector indisponível |                  health 200 antes/depois; processo vivo |
| Privacidade do smoke OTel             |     segredo, e-mail, token e endpoint ausentes dos logs |

As suítes e a stack de observabilidade não tocaram produção. Separadamente, o
incidente do Railway confirmou a aplicação da migration aditiva
`20260713220000_retention_controls`; o redeploy corrigido terminou `SUCCESS` e
liveness/readiness responderam `200`.
Nenhum purge real foi executado. A migration mais recente de invariantes do
outbox foi aplicada apenas em schemas descartáveis; ela falha fechado se
encontrar vínculos legados entre tenants e ainda não foi observada no Railway.
A prova de processo exercitou Redis/BullMQ/PostgreSQL e um Redpanda single-node,
mas não failover, TLS, carga, Redis multi-host ou Kafka multi-broker. O canary
OTLP comprovou o pipeline local e um span sintético sem dados pessoais; ainda
falta uma inspeção representativa em homologação compartilhada.

## Riscos residuais explícitos

- observabilidade restrita a composição local single-node, sem TLS, HA,
  armazenamento durável, receiver real, SSO ou error tracking;
- propagação distribuída ainda incompleta em BullMQ e WebSocket;
- Kafka/Redpanda provado somente em broker local único; falha prolongada,
  multi-broker, TLS, rebalanceamento e idempotência dos consumidores ainda não;
- timers de carga, alertas e monitores da IA ainda vivem na API;
- Redis de rate limit/realtime e Anthropic sem probes operacionais completos;
- retenção sem KMS/object lock, scheduler/alertas e restore de arquivo em
  homologação; particionamento depende de medição;
- RLS depende de contexto transacional universal;
- recuperação administrativa de MFA ainda sem dupla aprovação;
- CSS global em aproximadamente 621 kB, chunk principal em 504 kB e Three.js em
  732 kB;
- faltam OpenAPI estável, webhook assinado, SDK, billing, PDV/fiscal, pentest e
  pilotos reais.

## Próximo incremento imediato

1. promover a fatia com migration fail-closed e monitorar API/worker no Railway,
   sem corrigir dados legados por mutação silenciosa;
2. levar a stack de observabilidade para homologação compartilhada com rede
   privada, TLS/mTLS, storage durável, receiver real, SSO/RBAC e error tracking;
3. provar outbox/Kafka em topologia de homologação, incluindo indisponibilidade
   prolongada, multi-broker, deduplicação do consumidor e reconciliação;
4. extrair carga, alert engine e monitores da Sinapse em fatias idempotentes;
5. exercer retenção com KMS/object lock e restore de arquivo;
6. publicar OpenAPI, primeiro webhook assinado e SDK mínimo;
7. iniciar design system, rotas reais, testes frontend, WCAG e orçamento de
   performance mobile;
8. preparar pentest e selecionar 3–10 design partners.

## Critério de passagem

A passagem para piloto exige observabilidade exercitada fora da máquina local,
Redis/Kafka operados com runbooks e alertas, retenção/restauração em
homologação, integração observável ponta a ponta e fluxo crítico de frontend
testado. Autonomia só pode abrir em canário com kill switch, responsável de
incidente e métricas financeiras previamente definidas.
