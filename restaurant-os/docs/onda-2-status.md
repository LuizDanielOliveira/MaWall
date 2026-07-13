# Onda 2 — segurança, observabilidade e recuperabilidade

**Data de corte:** 13 de julho de 2026  
**Estado:** primeiro incremento executável concluído e validado localmente; ainda
não promovido para produção.

## Resultado executivo

Este incremento transformou cinco riscos da Onda 2 em controles verificáveis:
MFA e step-up para operações privilegiadas, isolamento multitenant abrangente
por constraints compostas, observabilidade HTTP com métricas e readiness,
backup com restore drill e um gate real de lint para o frontend principal.

O sistema está mais próximo de uma plataforma pré-piloto defensável: uma ação
administrativa sensível agora depende de identidade revalidada e segundo fator;
relações críticas não podem atravessar tenants silenciosamente; falhas de banco
aparecem no readiness; requisições podem ser correlacionadas; e a capacidade de
restaurar dados foi exercitada, não apenas documentada.

Isto **não encerra toda a Onda 2** e não equivale a prontidão para produção.
Tracing distribuído completo, workers, retenção/particionamento, gestão externa
de segredos, backup de produção, testes frontend especializados, pentest e prova
operacional em restaurantes continuam sendo gates.

## O que foi entregue

### MFA, recuperação e step-up

- TOTP compatível com aplicativos autenticadores, com segredo cifrado em
  AES-256-GCM, AAD vinculada ao usuário, versão de chave e rotação preguiçosa;
- enrollment provisório e expirável, promovido de forma transacional;
- desafio de login opaco, armazenado somente como SHA-256 e consumido uma vez;
- proteção contra replay de TOTP por timestep e compare-and-swap no banco;
- códigos de recuperação Argon2id, de uso único, nunca relidos pela API;
- incremento de `authVersion`, revogação de refresh tokens e reautenticação após
  ativar ou desativar MFA;
- `StepUpGuard` em mutações de usuários, papéis, plataforma e impersonação;
- auditoria fail-closed no mesmo limite transacional das alterações críticas;
- defesa concorrente para impedir que um enrollment antigo confirme ou apague
  um enrollment mais novo.

No frontend foram entregues login por TOTP ou recovery code, ativação em
Configurações, chave/URI `otpauth` efêmeras, confirmação, códigos de recuperação
em tela única, regeneração, desativação e modal global de step-up. O retry da
operação original preserva a mesma chave de idempotência e os códigos não são
gravados em storage nem em logs.

Runbook: [MFA TOTP](./mfa-totp-operacao.md).

### Isolamento multitenant

- inventário automatizado dos 78 models Prisma;
- classificação explícita das tabelas globais e tenant-scoped;
- 27 relações críticas protegidas por chaves compostas;
- migration transacional com preflight, backfill, `NOT VALID` e `VALIDATE`;
- contrato executável que valida 28 constraints esperadas no schema e no SQL;
- teste real provando rejeição de `UserRole` e pedido entre tenants em schema
  PostgreSQL descartável.

RLS não foi ativada de forma cosmética. Ela permanece condicionada a um
contexto de tenant confiável com `SET LOCAL` em todas as transações, workers,
jobs e caminhos de superadmin; ativá-la antes disso criaria risco de isolamento
fail-open ou indisponibilidade difícil de diagnosticar.

Matriz: [isolamento multitenant](./matriz-isolamento-multitenant.md).

### Observabilidade operacional

- `x-request-id` seguro e propagação de `traceparent` W3C v00;
- contexto assíncrono com `AsyncLocalStorage`;
- access logs JSON sem body, query, credenciais, usuário ou tenant;
- métricas Prometheus de volume, status, latência, requisições em voo, memória,
  uptime e PostgreSQL, com labels de baixa cardinalidade;
- `/api/metrics` protegido por bearer token e fail-closed em produção;
- readiness com consulta real ao PostgreSQL e timeout configurável;
- SLOs iniciais, PromQL, alertas e matriz de dependências documentados.

Baseline: [observabilidade](./observabilidade-baseline.md).

### Backup, restore e desenvolvimento local

- backup PostgreSQL em formato custom com manifesto SHA-256;
- restauração em banco temporário e comparação de tabelas, migrations, tenants,
  usuários e eventos;
- limpeza garantida do banco e dos artefatos temporários após o drill;
- bootstrap local idempotente para infraestrutura, Prisma, migrations e seed;
- chave MFA aleatória criada somente em `development`, salva no `.env` ignorado,
  nunca impressa e nunca sobrescrita;
- ausência de chave MFA fora de desenvolvimento agora interrompe o startup.

Runbooks: [backup e restore](./backup-e-restore.md) e
[desenvolvimento local](./desenvolvimento-local.md).

### CI e frontend

- `apps/web` passou a participar de `turbo lint` e do CI obrigatório;
- zero erros de lint e rejeição de qualquer warning desconhecido;
- orçamento explícito e não expansível para 39 ocorrências históricas de
  `exhaustive-deps` e 7 de Fast Refresh;
- remoção de código morto e suppressions obsoletas;
- frontend MFA responsivo, com labels, estados de erro, foco e códigos somente
  em memória;
- instalação imutável, contrato multitenant e runtime MFA adicionados ao CI.

Política: [gate de lint do frontend](./frontend-lint-budget.md).

## Evidência executada sobre o estado combinado

| Barreira | Resultado |
| --- | ---: |
| Instalação `--frozen-lockfile` | aprovada, lockfile imutável |
| Auditoria de dependências de produção | nenhuma vulnerabilidade conhecida |
| Contrato multitenant | 78 models / 27 relações / 28 constraints |
| Runtime MFA | geração, verificação, replay e URI aprovados |
| Lint do monorepo | 4/4 pacotes aprovados |
| Typecheck do monorepo | aprovado |
| Build de produção | API, web, admin e bar aprovados |
| Testes unitários da API | 86 suítes / 419 testes aprovados |
| Testes de integração | 7 suítes / 18 testes aprovados |
| E2E | 1 suíte / 1 teste aprovado |
| Schema descartável | 40 migrations aplicadas e schema removido |
| Restore drill | 79 tabelas / 40 migrations / 7 tenants / 19 usuários / 270 eventos |
| Smoke da API | readiness 200, PostgreSQL conectado, request ID presente |
| Smoke de métricas | 200, contadores HTTP e histograma de latência presentes |
| Smoke do frontend | 200, desktop e 390×844 sem overflow ou erro de console |

O restore drill validou um backup de 3.541.321 bytes, SHA-256
`8a6d226a68d4adbe74572c6a47cc7da352ad80ef310f714f5c2fdcec3df0a523`,
em 8.494 ms. Os testes de banco usaram schemas aleatórios e os removeram em
`finally`. Nenhuma migration foi aplicada por este trabalho a produção.

## Posição atual

O Restaurant OS evolui de “fundação pré-piloto” para **control plane operacional
pré-piloto com identidade forte, isolamento verificável e recuperação
ensaiada**. Isso eleva a credibilidade técnica do diferencial Sinapse: decisões
e ações podem ser construídas sobre uma base que começa a ser mensurável e
auditável.

Ainda não existe paridade operacional com suítes maduras em fiscal brasileiro,
offline, hardware, integrações, billing, suporte 24×7 e evidência pública de
resultado. O autopilot permanece desarmado; segurança estrutural não substitui
prova de consistência e impacto financeiro em ambiente real.

## Riscos residuais explícitos

- métricas ainda são locais a cada réplica e não há exportação OTLP/tracing
  distribuído completo por HTTP, filas, outbox e WebSocket;
- timers operacionais e monitores da IA ainda vivem no processo da API;
- Redis, Kafka e provedor de IA ainda não possuem probes próprios no readiness;
- retenção e particionamento de eventos, auditoria, snapshots e logs de IA ainda
  precisam ser implantados;
- RLS depende da infraestrutura confiável de contexto transacional descrita na
  matriz multitenant;
- recuperação administrativa de conta MFA e rotação centralizada de segredos
  ainda precisam de processo operacional e dupla aprovação;
- backup atual prova o mecanismo local, não object storage imutável, KMS,
  replicação, RPO/RTO de produção ou restore em outra região;
- faltam testes automatizados frontend dos fluxos MFA; a ativação usa chave
  manual/URI segura, ainda sem QR visual;
- o lint frontend ainda carrega 46 warnings históricos sob ratchet;
- CSS global tem 620,44 kB e o chunk Three.js 731,94 kB; divisão e carregamento
  sob demanda continuam prioritários;
- OpenAPI, webhooks, SDK, eval set versionado, billing, integração fiscal/PDV,
  pentest externo e pilotos reais ainda não foram concluídos.

## Próximo incremento imediato da Onda 2

1. extrair timers e monitores para workers BullMQ, com leases, idempotência,
   DLQ, backoff e painéis de fila;
2. completar OpenTelemetry/OTLP e propagação de contexto por HTTP, jobs,
   outbox, Kafka e WebSocket, além de error tracking e dashboards;
3. implantar política de retenção, particionamento, arquivamento e purge
   auditável para eventos, snapshots, auditoria e logs de IA;
4. criar eval set versionado da Sinapse para factualidade, segurança, custo,
   latência e regressão, mantendo o autopilot bloqueado;
5. adicionar testes frontend MFA, QR local, rotas reais e iniciar a redução do
   orçamento de lint e dos bundles;
6. levar segredos e backups para infraestrutura de homologação com KMS/object
   lock, restore drill automatizado e alertas de RPO/RTO;
7. publicar OpenAPI, primeiro webhook assinado e SDK mínimo para preparar uma
   integração PDV/fiscal brasileira;
8. preparar pentest externo e selecionar 3–10 design partners para a prova
   operacional.

## Critério de passagem

A próxima passagem não depende de volume de funcionalidades. Ela exige tracing
entre processos, jobs recuperáveis fora da API, retenção exercitada, restore de
homologação, regressão mensurável da IA e um fluxo de integração observável de
ponta a ponta. Só depois disso deve ser aberto um canário de autonomia, com kill
switch, responsável de incidente e métrica financeira definida.
