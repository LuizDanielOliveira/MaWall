# Auditoria técnica completa — Relatório executivo

**Sistema**: MaWall / Restaurant OS — SaaS multi-tenant de operação de restaurantes
**Data**: 26 de julho de 2026 · **Branch**: `main` · **Commit base**: `6b466b96`
**Escopo**: 356 rotas HTTP, 121 modelos de dados, 69 superfícies de interface, ~316 mil linhas
**Fases**: [00-mapa](00-mapa.md) · [01-authz](01-authz.md) · [02-injecao-config](02-injecao-config.md) · [03-performance](03-performance.md) · [04-escalabilidade](04-escalabilidade.md) · [05-design](05-design.md) · [06-codigo](06-codigo.md)

> **Aviso de estado**: a auditoria foi feita sobre a árvore de trabalho, que tinha 82 arquivos
> modificados não commitados. Onde isso importou (o gate de i18n), isolei e verifiquei também o
> commit — está indicado no achado.

---

## 1. Sumário executivo

Este sistema foi construído com **disciplina de engenharia acima da média do mercado**. Não é uma
avaliação de cortesia; é o que os números mostram. Em 200 mil linhas de TypeScript não existe **um
único** `any`, `@ts-ignore`, `TODO`, `FIXME` ou `catch {}` vazio. Há 1.322 testes automatizados no
backend, um pipeline de CI com 24 etapas que sobe Kafka, Redis e Postgres reais para **provar** que o
outbox transacional recupera eventos após falha, e um pipeline de segurança de seis camadas que inclui
SAST com regras próprias validadas por fixture, varredura de segredos no histórico completo e um DAST
semanal contra produção. A proteção contra SSRF é imune a DNS rebinding. A defesa contra injeção de
SQL é integral. Não existe um único ponto de XSS em 109 mil linhas de interface.

E é justamente por isso que os problemas encontrados chamam atenção: **quase nenhum deles é falha de
arquitetura ou de código. São lacunas de configuração e de operação** — e três delas põem o negócio em
risco desproporcional ao esforço de correção.

A mais grave: **não existe backup do banco de produção.** A própria documentação do projeto registra,
com data, que o plano contratado da Railway não oferece backup nem recuperação a ponto no tempo, e que
"não existe agenda nativa nem evidência de restore do volume de produção". Existe uma ferramenta de
backup pronta e testável no repositório — nada a executa. Todos os clientes compartilham um único banco.
Se aquele volume for perdido, perde-se o histórico financeiro, o caixa, os clientes e a auditoria de
todos os restaurantes, ao mesmo tempo, sem caminho de recuperação.

A segunda: **a última linha de defesa contra vazamento de dados entre clientes está desligada em
produção.** Existe um guard de isolamento por tenant no banco, bem construído, que em produção roda em
modo "apenas registrar" por padrão — e a variável que o ativaria não é exigida pelo mecanismo de
validação de deploy que já exige quinze outras. Ao mesmo tempo, o próprio CI documenta 381 consultas
ao banco sem filtro de cliente, aceitas como dívida conhecida.

A terceira: **os dois pipelines de CI estão vermelhos no `main`**, verificado por execução. Um por um
gate de tradução, outro por vulnerabilidades de dependência — sendo que duas delas existem porque o
próprio repositório fixou versões que depois se tornaram vulneráveis. O efeito colateral é pior que a
causa: o gate de tradução falha na sexta posição de uma cadeia com `&&`, e por isso o gate mais
valioso do frontend — que roda Chromium de verdade e faz 24 verificações de acessibilidade em 24 rotas
× 5 tamanhos de tela × 2 temas — **nunca chega a executar**.

Fora dos riscos, o achado de produto mais relevante é de identidade visual: existe um design system
com 14 componentes e 327 tokens, e ele é usado em **4%** do código — `<button>` cru aparece 816 vezes
contra 34 usos do componente. Há 189 tamanhos de fonte distintos e 632 valores de espaçamento distintos.
Isso não é um problema estético isolado: é a razão pela qual o arquivo mais editado do repositório
inteiro é uma folha de estilo, com 70 commits.

### Os 5 riscos que mais importam

| # | Risco | Consequência |
|---|---|---|
| **1** | **Sem backup de produção** ([C1](04-escalabilidade.md)) | Perda total e irreversível dos dados de todos os clientes. RPO e RTO indeterminados |
| **2** | **Isolamento entre clientes não bloqueia em produção** ([A1](01-authz.md)) | Dados financeiros de um restaurante podem retornar na resposta de outro; o sistema registra e entrega |
| **3** | **Os dois CIs vermelhos apagam todo o sinal de qualidade** ([E1](06-codigo.md), [E2](06-codigo.md)) | 23 provas automatizadas deixam de comunicar; o gate de acessibilidade do frontend nunca executa |
| **4** | **Rate limit por IP quebra com 1 restaurante em rede instável** ([C2](04-escalabilidade.md), [A2](01-authz.md), [P2](03-performance.md)) | Uma oscilação de Wi-Fi vira indisponibilidade total do salão no horário de pico |
| **5** | **Retenção LGPD documentada e não implementada** ([B1](02-injecao-config.md)) | Acúmulo indefinido de nome, telefone, CPF e endereço georreferenciado; nenhum caminho técnico para atender pedido de titular |

### O que acontece se nada for feito

**Em semanas.** O CI vermelho deixa de ser olhado (é o comportamento humano previsível). Uma regressão
de acessibilidade, de bundle ou de contrato de isolamento passa sem ser vista, porque o passo que a
pegaria vem depois do passo que já falha. Um restaurante com Wi-Fi instável recebe HTTP 429 em todos os
dispositivos no sábado à noite e conclui que o produto não funciona sob pressão.

**Em meses.** A dívida de escala tipográfica e de espaçamento cresce — sem escala, o caminho de menor
resistência para caber mais informação é diminuir a fonte em 0,5px, e já existem 1.105 declarações de
texto abaixo de 12px. O produto fica progressivamente mais difícil de mudar visualmente e mais difícil
de ler no salão. As tabelas de dados pessoais continuam crescendo sem retenção, aumentando o dano de
qualquer incidente futuro e a exposição regulatória.

**Em qualquer momento, sem aviso.** Um incidente no volume do Postgres da Railway encerra o negócio de
todos os clientes simultaneamente. Não há degradação, não há recuperação parcial, não há restore. É o
único risco desta lista cuja materialização não tem plano B — e o único cuja mitigação inicial pode ser
feita esta semana com ferramenta que já existe no repositório.

---

## 2. Nota por eixo

| Eixo | Nota | Justificativa em uma linha |
|---|:---:|---|
| **Segurança** | **7/10** | Camada de identidade excepcional (Argon2id, MFA com step-up, teto de privilégio, rotação de refresh) e superfície de injeção praticamente nula; perde 3 pontos porque os dois controles mais críticos — isolamento de tenant e `TRUST_PROXY` — dependem de variáveis que nada obriga a existir |
| **Performance** | **5/10** | Cinco viagens ao banco por requisição só para autenticar, 158 de 214 consultas sem limite, zero cache de resposta e o índice do sort padrão da listagem principal ausente; compensado por 386 índices, projeções por evento e push em vez de polling |
| **Escalabilidade** | **4/10** | O código está pronto para escalar horizontalmente e o outbox transacional é exemplar, mas **não existe backup**, o rate limit rompe com um único restaurante degradado e nenhuma réplica ou limite de recurso é declarado |
| **Design / UX** | **5/10** | Design system existe e é usado em 4%; 189 tamanhos de fonte e 632 valores de espaçamento; tradução quebrada em 41 arquivos; compensado por um gate Chromium genuinamente rigoroso e por telas de referência de altíssima qualidade |
| **Qualidade de código** | **8/10** | Zero `any`, zero `TODO`, zero `catch` vazio, 1.322 testes, CI de 24 etapas com provas de infraestrutura real e segurança em 6 camadas; perde 2 pontos pelos dois CIs vermelhos e por ~6.100 linhas de produção sem nenhum teste |

**Média ponderada pela consequência: 5,8/10** — um sistema tecnicamente muito bem construído operando
com três seguranças desligadas.

---

## 3. Tabela consolidada de achados

**91 achados.** Esforço: **P** = até 1 dia · **M** = até 1 semana · **G** = mais de 1 semana.

### 🔴 Críticos (8)

| ID | Título | Eixo | Esf. | Arquivo | Correção |
|---|---|---|:---:|---|---|
| C1 | Não existe backup de produção; RPO/RTO indeterminados | Escal. | M | [postgres-backup.mjs](restaurant-os/scripts/postgres-backup.mjs), [docs/backup-e-restore.md](restaurant-os/docs/backup-e-restore.md) | Agendar `db:backup` cifrado para destino externo + `db:backup:drill` semanal |
| A1 | Guard de isolamento multi-tenant em modo `log` em produção + 381 queries sem escopo | Seg. | M | [tenant-guard.extension.ts:37-51](restaurant-os/services/api/src/database/tenant-guard.extension.ts) | Alertar sobre `tenant_guard_violation`, então exigir `enforce` no preflight; injetar filtro em vez de auditar |
| A2 | `TRUST_PROXY` não obrigatório: rate limit, lockout e auditoria de IP colapsam num bucket global | Seg. | P | [api.bootstrap.ts:34-37](restaurant-os/services/api/src/api.bootstrap.ts) | Exigir no `production-deploy-preflight.ts` e documentar no `.env.example` |
| C2 | Rate limit por IP é o primeiro gargalo: rompe com 1 restaurante degradado | Escal. | P | [redis-throttler.storage.ts:151-160](restaurant-os/services/api/src/rate-limit/redis-throttler.storage.ts) | Tracker por `tenantId:userId` + limites por classe de rota |
| E1 | `restaurant-os-ci` vermelho em `main` (gate de i18n) — bloqueia os 2 gates de browser | Cód. | P | [i18n-adoption.json](restaurant-os/scripts/baselines/i18n-adoption.json) | Atualizar baseline **ou** converter; e agregar falhas em vez de curto-circuitar `&&` |
| E2 | `restaurant-os-security` vermelho em `main` (`pnpm audit --audit-level=moderate`) | Cód. | P | [pnpm-workspace.yaml](restaurant-os/pnpm-workspace.yaml) | `js-yaml: 5.2.2`, `brace-expansion@5.0.6: 5.0.8`, `react-router-dom >=7.18.0` |
| D1 | Design system usado em 4%: `<button>` 816× vs `<Button>` 34×; 7 componentes sem consumidor | UX | G | [ui/components/](restaurant-os/apps/web/src/ui/components) | Gate com catraca de `<button>` cru; adotar por arquivo tocado; deletar o DS morto |
| D2 | Sem escala: 189 valores de `font-size`, 632 de espaçamento; 0,5% do espaçamento usa token | UX | G | 51 arquivos CSS | Fixar escala; estender `check-token-adoption.mjs` para medir escala com catraca |

### 🟠 Altos (19)

| ID | Título | Eixo | Esf. | Arquivo |
|---|---|---|:---:|---|
| P1 | 5 round-trips ao Postgres por requisição só para autenticar | Perf. | P | [users.service.ts:60-78](restaurant-os/services/api/src/users/users.service.ts) |
| A3 | Autenticação é opt-in por controller — sem `APP_GUARD` de JWT | Seg. | M | [app.module.ts:125-135](restaurant-os/services/api/src/app.module.ts) |
| A4 | Teto de 100 req/min por IP = por restaurante inteiro | Seg. | P | idem C2 |
| A5 | Reset de senha self-service inoperante em produção | Seg. | M | [identity-action.service.ts:157-166](restaurant-os/services/api/src/auth/identity-action.service.ts) |
| A6 | Sessão impersonada sem marca de ator — ações do super-admin atribuídas ao cliente | Seg. | P | [auth.service.ts:318-377](restaurant-os/services/api/src/auth/auth.service.ts) |
| A7 | Lockout de conta explorável como negação de serviço direcionada | Seg. | M | [auth.service.ts:77-118](restaurant-os/services/api/src/auth/auth.service.ts) |
| A8 | `SameSite=None` padrão em produção + 2 rotas de escape no guard CSRF | Seg. | M | [csrf-origin.guard.ts:37-83,110-121](restaurant-os/services/api/src/auth/guards/csrf-origin.guard.ts) |
| B1 | Retenção LGPD de dados pessoais documentada, não implementada; sem direitos do titular | Seg. | M | [retention-policy.ts](restaurant-os/services/api/src/data-retention/retention-policy.ts) |
| B2 | Frontend sem cabeçalhos de segurança — sem anti-clickjacking, sem HSTS | Seg. | P | [deploy/railway/web/railway.json](restaurant-os/deploy/railway/web/railway.json) |
| P2 | Uma aba com WebSocket caído gera ~97 req/min contra teto de 100 | Perf. | P | [OperationalDashboard.tsx:356-439](restaurant-os/apps/web/src/pages/OperationalDashboard.tsx) |
| P3 | Falta índice `[tenantId, branchId, createdAt]` no `Order` | Perf. | P | [schema.prisma:1501-1506](restaurant-os/services/api/prisma/schema.prisma) |
| P4 | 30 índices de coluna única sobre enums/booleanos custam escrita e não são usados | Perf. | P | schema.prisma |
| P5 | Faltam índices de data compostos em 4 tabelas de relatório | Perf. | P | schema.prisma |
| P7 | Anthropic dentro do request HTTP, sem timeout, até 5 rodadas | Perf. | P | [anthropic-composer.ts:117](restaurant-os/services/api/src/core-ai/reasoning/anthropic-composer.ts) |
| P8 | Laços sequenciais de escrita em transação de 5 s no caminho mais quente | Perf. | M | [orders.service.ts:1054](restaurant-os/services/api/src/orders/orders.service.ts), [stock.service.ts:355](restaurant-os/services/api/src/inventory/stock.service.ts) |
| C3 | Pool de 10 conexões consumido 5× por requisição | Escal. | P | idem P1 |
| C4 | Redpanda com 1 broker e replication factor 1 | Escal. | G | [broker-entrypoint.sh:263](restaurant-os/deploy/railway/redpanda/broker-entrypoint.sh) |
| C5 | Nenhuma réplica declarada; nenhum limite de CPU/memória | Escal. | P | `deploy/railway/*/railway.json` |
| C6 | Sem `statement_timeout` global: query lenta vira incidente de instância | Escal. | P | [prisma.service.ts:102-111](restaurant-os/services/api/src/database/prisma.service.ts) |
| D3 | 1.105 declarações de texto abaixo de 12px; 367 abaixo de 10px | UX | M | 18 arquivos CSS |
| D4 | Gate de i18n falha: 1.440 chars em 41 arquivos; inglês não traduz KDS, Sinapse e salão | UX | M | 41 arquivos |
| D5 | 3 padrões de confirmação, incluindo `window.confirm` no módulo que o proibiu | UX | P | 9 ocorrências |
| D6 | Estado offline em 12 de 69 telas — ausente nos fluxos de dinheiro | UX | M | `waiter/checkout`, `PaymentPanel`, `cash` |
| E3 | ~6.100 LOC de produção sem teste: `roles`, `settings`, `audit`, `reports` | Cód. | M | `services/api/src/{roles,settings,audit,reports,customers,documents}` |
| E4 | Sem staging; deploy não encadeado ao CI | Cód. | M | `.github/workflows/`, `deploy/railway/` |
| E5 | Frontend com 226 asserções estáticas e zero teste de comportamento | Cód. | M | `apps/web/src/lib/*.test.mjs` |

### 🟡 Médios (37) e 🔵 Baixos (27)

Detalhados nos arquivos de fase. Consolidação por eixo:

| Eixo | Médios | Baixos |
|---|---|---|
| Segurança | A9 (enumeração por mensagem), A10 (enumeração por timing), A11 (MFA sem contador por conta), A12 (allowlist de origem reflete `Host`), A13 (sem detecção de reuso de refresh), A14 (JWT sem `algorithms`/`iss`/`aud`), A15 (superfície de autorização sem teste), A16 (guard cego para agregações e escritas em massa), A17 (e-mail único global), A18 (`/health/operations/outbox` sem auth faz trabalho de banco), B3 (PII sem criptografia em repouso), B4 (overrides pinam versão vulnerável), B5 (CSP sem proteção de exfiltração), B6 (CDN de terceiro sem SRI), B7 (redação de PII por regex falha em nomes), B8 (`CORS_ORIGIN` default localhost em produção) | A19-A21, B9-B14 |
| Performance | P6 (32 queries na aba IA), P9 (158/214 `findMany` sem `take`), P11 (sem `statement_timeout`), P12 (`count` por página + OFFSET), P13 (`reports.overview` em memória), P14 (zero cache de resposta), P15 (sem virtualização) | P16-P18 |
| Escalabilidade | C7 (rate limit degrada para memória), C8 (idempotência opt-in), C9 (um único primário para OLTP e relatório), C10 (34/51 migrações sem `CONCURRENTLY`), C11 (faltam alertas para os riscos desta auditoria), C12 (sem breaker de disponibilidade) | C13, C14 |
| Design/UX | D7 (sucesso ausente em 43/69), D8 (45 superfícies fora do gate), D9 (alvos de toque de 24 a 88px), D10 (`brain-legacy.css` sem reduced-motion), D11 (`aria-live` ausente em 20 telas) | D12 |
| Código | E6 (73 funções >80 linhas), E7 (115 blocos duplicados), E8 (nenhum README), E9 (46 warnings em orçamento) | E10, E11 |

---

## 4. Plano de ação em 3 ondas

### Onda 1 — Emergencial (esta semana)

Tudo aqui é crítico ou explorável, e **cada item cabe em um dia ou menos**, exceto o primeiro.

| # | Item | Critério objetivo de "pronto" |
|---|---|---|
| **1.1** | **Backup de produção** (C1) | Um dump lógico cifrado, com chave fora do repositório, aparece em destino externo diariamente; `pnpm db:backup:drill` roda e passa; existe um alerta que dispara se o backup mais recente tiver mais de 30 h; RPO e RTO estão escritos num documento com nome de responsável |
| **1.2** | **Destravar os dois CIs** (E1, E2) | `pnpm check:web:quality` passa localmente; `pnpm audit --audit-level=moderate` sai com 0; os dois workflows aparecem verdes no último run de `main`; `check:web:quality` agrega falhas em vez de curto-circuitar, e os gates `browser` e `browser:dark` executam |
| **1.3** | **Proteção de branch em `main`** (E4) | `gh api repos/:owner/:repo/branches/main/protection` mostra `required_status_checks` com `restaurant-os-ci` e `restaurant-os-security`; um PR com CI vermelho não pode ser mesclado |
| **1.4** | **`TRUST_PROXY` obrigatório** (A2) | `production-deploy-preflight.ts` falha sem a variável; está no `.env.example` com o valor correto para Railway; um teste prova que `req.ip` reflete `X-Forwarded-For`; a auditoria de login grava o IP do cliente, não do proxy |
| **1.5** | **Visibilidade do isolamento de tenant** (A1, passo 1) | Métrica `tenant_guard_violation_total` exposta em `/metrics`; alerta Prometheus com severidade crítica; **48 h de observação em produção com contagem zero** antes de exigir `enforce` no preflight |
| **1.6** | **Timeout no cliente Anthropic** (P7) | `new Anthropic({ timeout: 30_000, maxRetries: 1 })`; o laço de tool-use tem deadline absoluto de 60 s verificado por rodada; teste prova que a requisição encerra dentro do prazo |
| **1.7** | **`statement_timeout` global** (P11, C6) | Pool com `-c statement_timeout=10000`; os jobs que precisam de mais têm valor próprio; teste prova que uma query longa é interrompida e não segura o slot |
| **1.8** | **Timeout de transação nos 2 caminhos quentes** (P8, mitigação) | `orders.service.send()` e `stock.service` com `timeout: 15_000, maxWait: 5_000`; busca por `P2028` nos logos de produção retorna zero nos 7 dias seguintes |
| **1.9** | **Cabeçalhos de segurança no frontend** (B2) | `curl -sI` na origem do frontend retorna `X-Frame-Options: DENY` (ou `frame-ancestors 'none'` em header), `Strict-Transport-Security`, `X-Content-Type-Options`; `check-web-security-baseline.mjs` exige `frame-ancestors` |
| **1.10** | **Mensagem de login uniforme** (A9) | Os 4 caminhos de falha (`unknown_email`, `activation_pending`, `invalid_password`, `account_locked`) retornam corpo idêntico byte a byte; o motivo real aparece só no `AuditLog`; teste prova a igualdade |

### Onda 2 — Estrutural (30 dias)

Alto impacto, esforço médio. A ordem importa: 2.1 multiplica a capacidade de todo o resto.

| # | Item | Critério objetivo de "pronto" |
|---|---|---|
| **2.1** | **Eliminar o preâmbulo de 5 queries por requisição** (P1, C3) | `relationJoins` habilitado **ou** cache Redis com chave `${userId}:${authVersion}`; medição em produção mostra ≤1 round-trip de autenticação por requisição; `pg_stat_activity` no pico mostra folga no pool; revogação imediata de usuário desativado continua provada por teste |
| **2.2** | **Rate limit por usuário e por classe de rota** (C2, A4, P2) | Tracker composto (IP para anônimo, `tenantId:userId` para autenticado); limites distintos para leitura operacional, escrita financeira e auth; polling de fallback com backoff progressivo e jitter; **um restaurante com WebSocket caído gera menos de 30 req/min**; taxa de 429 monitorada e alertada |
| **2.3** | **Índices e cache de relatório** (P3, P4, P5, P13, P14, C9) | Os 5 índices compostos criados com `CONCURRENTLY`; `pg_stat_user_indexes` confirma uso; os 30 índices de coluna única com `idx_scan = 0` removidos; `reports.overview` sem `findMany` de sessões; cache Redis para intervalo encerrado; p95 do relatório mensal abaixo de 2 s |
| **2.4** | **Retenção e direitos do titular** (B1) | `Customer`, `CustomerNote`, `Reservation`, `WaitlistEntry`, `Courier`, `DeliveryOrder` na política de retenção com os prazos do documento LGPD; job agendado (não CLI); `POST /customers/:id/anonymize` com step-up e auditoria; `GET /customers/:id/export`; um pedido de titular percorre o fluxo ponta a ponta em teste |
| **2.5** | **Autenticação por padrão** (A3) | `JwtAuthGuard` como `APP_GUARD`; decorador `@Public()` nas 13 rotas abertas; teste que enumera as 356 rotas e falha se alguma sem `@Public()` responder sem token |
| **2.6** | **Fechar as brechas de CSRF e cookie** (A8, A12, B5, B8) | CSRF exigido em `/auth/logout` e `/auth/refresh`; caminho de graça sem cookie removido; allowlist de origem estática (sem `Host` refletido); `connect-src`/`img-src` sem curinga `https:`; `CORS_ORIGIN` rejeitado se contiver `localhost` em produção |
| **2.7** | **Teste nas 4 áreas sem cobertura** (E3, A15) | `roles`, `audit`, `settings`, `reports` com teste de invariante (teto de privilégio, gravação de trilha, janela de data); teste de integração cross-tenant que percorre os handlers de leitura com IDs de outro tenant e exige 404 |
| **2.8** | **Escrita em lote nos caminhos quentes** (P8, estrutural) | `send()` e o consumo de estoque usam `createMany`/`updateMany` agrupado; de ~60 queries por operação para ≤10; a extração deixa `send()` abaixo de 150 linhas; teste cobre pedido de 10 itens com modificadores |
| **2.9** | **Réplicas, limites e alertas** (C5, C11, C7) | `numReplicas` e limites de CPU/memória declarados nos `railway.json`; alertas novos para 429, throttler degradado, idade do backup, falha de login acima da linha de base, uso do pool, `P2028`, e **um sinal de negócio** (nenhum pedido em X minutos no horário de serviço) |
| **2.10** | **Marca de ator na impersonação** (A6) | Claim `act` no JWT da sessão impersonada; `AuditLog` grava `actOnBehalfOf` em toda ação; evento `platform.impersonation_ended`; banner persistente na UI; teste prova a atribuição correta |
| **2.11** | **Confirmação e feedback unificados** (D5, D7) | As 9 ocorrências de `window.confirm` substituídas por `ConfirmDialog`; regra de lint proíbe `window.confirm|alert|prompt`; as 43 telas sem estado de sucesso passam a usar `useToast`, começando por salvar configuração, salvar produto, movimento de caixa e lançar pedido |
| **2.12** | **Offline nos fluxos de dinheiro** (D6, C8) | `waiter/checkout` e `PaymentPanel` bloqueiam ação financeira quando offline, com mensagem que diz o que fazer; retry manual reusa a mesma `Idempotency-Key`; rotas financeiras exigem o header (400 se ausente) |
| **2.13** | **Migrações seguras e staging** (C10, E4) | O contrato de CI exige `CONCURRENTLY` + `lock_timeout` em **toda** migração que indexe tabela pré-existente; existe um ambiente de staging com banco próprio, onde o drill de restore roda |

### Onda 3 — Evolução (90 dias)

| # | Item | Critério objetivo de "pronto" |
|---|---|---|
| **3.1** | **Zerar a dívida de isolamento de tenant** (A1, A16) | `TENANT_GUARD_MODE=enforce` exigido no preflight; o guard **injeta** `tenantId` em vez de auditar o resultado; a baseline de `tenant-query-scoping` sai de 381 para 0; `$queryRaw` exige comentário justificando |
| **3.2** | **Escala de tipo e espaçamento** (D2, D3) | Escala de 8 degraus de tipo e 7 de espaçamento; `check-token-adoption.mjs` mede `font-size`/`padding`/`gap`/`margin` com catraca; nenhuma declaração nova abaixo de 11px; piso de 14px no KDS e no app do garçom |
| **3.3** | **Adoção do design system** (D1) | `<button>` cru abaixo de 200 (de 816), com catraca; `Button`/`Input` cobrem os casos reais; os 7 componentes sem consumidor adotados ou removidos |
| **3.4** | **i18n completo** (D4) | Baseline de i18n em 0; `en-US` traduz KDS, app do garçom, Sinapse, mapa do salão e navegação; rótulos em arquivo de dados usam chave, não literal |
| **3.5** | **Ampliar o gate de browser** (D8, D11) | As 45 superfícies fora do gate incluídas, com prioridade para `/app/ai`, `/kds*` e os 3 destinos de `/waiter/tables/:id`; `aria-live` presente nas 20 telas que atualizam de forma assíncrona |
| **3.6** | **Resiliência do pipeline de eventos** (C4) | 3 brokers Redpanda com RF=3, ou a dependência do outbox como fonte de verdade documentada explicitamente como decisão; alerta de `retention.bytes` aproximando do limite do volume |
| **3.7** | **Chat da IA assíncrono** (P7, estrutural) | `POST /assistant/chat` devolve 202 com id; o worker `analytics` processa; o resultado chega por WebSocket com progresso visível |
| **3.8** | **Criptografia de PII e limpeza de CSS** (B3, D12) | Criptografia em repouso confirmada no provedor, com backups cifrados; `Courier.document`, `CustomerNote.note` e `DeliveryOrder.addressLine` cifrados no nível de coluna; cobertura de CSS medida nas 24 rotas e regra morta removida |
| **3.9** | **Funções longas e duplicação** (E6, E7) | As 10 funções acima de 200 linhas divididas, cada uma com teste antes da extração; `PreBillDocument`/`FinalBillDocument` com base compartilhada; `reservations`/`waitlist` com a lógica de disponibilidade unificada |
| **3.10** | **Limpeza do workspace** (E11, B13, E8) | `apps/admin`, `apps/bar` e os 5 pacotes vazios removidos ou movidos para fora do workspace; `tsbuildinfo` fora do índice do Git; `restaurant-os/.github/workflows/ci.yml` removido; 4,2 MB de logs apagados; README de 20 linhas na raiz apontando para os 41 documentos |

---

## 5. Quick wins — menos de 1 hora, impacto desproporcional

Ordenados por retorno. Todos verificáveis imediatamente.

| # | Ação | Comando / mudança | Por que vale |
|---|---|---|---|
| 1 | Corrigir 5 vulnerabilidades *high* | Em [pnpm-workspace.yaml](restaurant-os/pnpm-workspace.yaml): `js-yaml: 5.2.2`, `brace-expansion@5.0.6: 5.0.8`; e `react-router-dom` para `>=7.18.0` | Deixa `restaurant-os-security` verde. **Duas dessas vulnerabilidades existem porque o próprio override fixou a versão vulnerável** — `pnpm update` nunca as corrigiria |
| 2 | Destravar os gates de browser | Reordenar `check:web:quality` para agregar falhas em vez de `&&` | Devolve ao CI 2 gates que fazem 24 verificações de acessibilidade em 120 combinações de rota/viewport/tema. Uma linha |
| 3 | Timeout no cliente Anthropic | `new Anthropic({ apiKey, timeout: 30_000, maxRetries: 1 })` — [anthropic-composer.ts:117](restaurant-os/services/api/src/core-ai/reasoning/anthropic-composer.ts) | Remove um caminho onde uma requisição pode prender conexão e pool por minutos. Uma linha |
| 4 | `statement_timeout` no pool | `options: '-c statement_timeout=10000'` — [prisma.service.ts:102](restaurant-os/services/api/src/database/prisma.service.ts) | Impede que uma query lenta vire loop de restart via healthcheck. Uma linha |
| 5 | Timeout de transação nos 2 caminhos quentes | `{ timeout: 15_000, maxWait: 5_000 }` em `orders.service.send()` e `stock.service` | Evita falha ao enviar pedido grande à cozinha — no pior momento possível. Duas linhas |
| 6 | Uniformizar a mensagem de login | [auth.service.ts:192](restaurant-os/services/api/src/auth/auth.service.ts): `'Credenciais invalidas'` → `'Credenciais inválidas'` | Fecha um oráculo de enumeração de usuários. **Um caractere** |
| 7 | Índice do sort padrão | `@@index([tenantId, branchId, createdAt])` no `Order`, criado com `CONCURRENTLY` | A listagem mais usada do sistema para de ordenar a tabela inteira a cada página |
| 8 | `TRUST_PROXY` no `.env.example` e no preflight | Adicionar `TRUST_PROXY=1` e a checagem em [production-deploy-preflight.ts](restaurant-os/services/api/src/config/production-deploy-preflight.ts) | Impede que um ambiente novo suba com rate limit e auditoria de IP quebrados, silenciosamente |
| 9 | Cabeçalhos do frontend | `X-Frame-Options: DENY` + HSTS + `nosniff` na origem do web | Fecha clickjacking contra uma origem cujos cookies são `SameSite=None` |
| 10 | README na raiz | 20 linhas apontando para [docs/desenvolvimento-local.md](restaurant-os/docs/desenvolvimento-local.md) e os outros 40 documentos | Existe documentação operacional excelente e invisível para quem clona o repositório |
| 11 | Tirar o artefato de build do Git | `git rm --cached restaurant-os/apps/web/tsconfig.tsbuildinfo` | 30 commits de ruído; o `.gitignore` já o cobre |
| 12 | Apagar os logs de boot | `rm restaurant-os/api-*.log restaurant-os/web-*.log api-boot*.log` | 4,2 MB de ruído (verifiquei: sem segredos nem PII) |

---

## 6. O que eu não consegui verificar

Sou explícito aqui porque análise estática tem limites, e confiança inventada é pior que lacuna
declarada.

### Não verificável sem acesso ao ambiente

| Item | Impacto se eu estiver errado | Como verificar |
|---|---|---|
| **Valores reais de `TENANT_GUARD_MODE`, `TRUST_PROXY`, `AUTH_COOKIE_SAME_SITE`, `CORS_ORIGIN`, `METRICS_TOKEN` em produção** | Se `TENANT_GUARD_MODE=enforce` e `TRUST_PROXY` estiverem setados na Railway, **A1 e A2 caem de crítico para "risco de configuração não reprodutível"**. O achado sobrevive (nada no repositório garante) mas a urgência muda | `railway variables` no serviço `api` |
| **Se `main` tem proteção de branch exigindo CI verde** | Decide se E1/E2 são "sinal apagado" ou "código não testado no ar". É o item de maior alavancagem desta lista | `gh api repos/:owner/:repo/branches/main/protection` |
| **Se existe algum backup manual, e onde** | C1 é o achado mais grave do relatório. Se houver rotina manual não versionada, muda de crítico para alto | Perguntar ao operador; verificar `restaurant-os/artifacts/backups/` (gitignorado) |
| **`max_connections` do Postgres da Railway** | Define se as 50 conexões de C3 são folgadas ou apertadas | `SHOW max_connections;` e `SELECT count(*) FROM pg_stat_activity;` no pico |
| **Se o Postgres e os backups da Railway são cifrados em repouso** | Decide se B3 exige criptografia de coluna ou se está coberto pela infra | Painel Railway → Postgres → encryption |
| **Se E1/E2 são conhecidos e aceitos** | Muda a recomendação de "corrigir" para "registrar a decisão" | Último run verde de cada workflow em Actions |

### Não verificável por análise estática — exige medição

| Item | Como medir |
|---|---|
| **Latência real por rota (p50/p95/p99)** | Já está instrumentado: `restaurant_os_http_request_duration_seconds` em `/metrics`, com dashboard Grafana provisionado. É só consultar — não precisa construir nada |
| **Quais dos 30 índices de P4 estão de fato mortos** | `SELECT relname, indexrelname, idx_scan FROM pg_stat_user_indexes WHERE idx_scan < 50` após 2+ semanas de produção. **Não remover antes desta evidência** |
| **Plano de execução real das queries de P3/P5** | `EXPLAIN (ANALYZE, BUFFERS)` com dados de produção; `pg_stat_statements` por `total_exec_time` |
| **Se P8 já quebra hoje** | Buscar `P2028` / `Transaction already closed` nos logs; medir a distribuição de itens por pedido |
| **Carga real de ruptura dos 3 gargalos** | Não existe teste de carga no repositório. k6/Artillery com rampa de 1→50 usuários no fluxo real: login → abrir mesa → pedido de 10 itens → cozinha → fechar conta, medindo p95 e taxa de 429/500 |
| **Quanta PII de texto livre chega à Anthropic (B7)** | Consultar `AiPromptLog` em produção com os padrões de PII e medir a taxa de escape da redação por regex |
| **Se o outbox recupera após perda do volume do broker (C4)** | O CI prova o caminho felizes. Ensaio: apagar o volume do Redpanda em staging com eventos pendentes e verificar o redrive |
| **LCP/CLS/INP reais por tela (P10)** | Minha estimativa é analítica, não medida. Lighthouse CI sobre o preview — o harness Chromium do `check:web:browser` já existe |
| **Quanto do CSS é regra morta (D12)** | DevTools Coverage / `CSS.startRuleUsageTracking` nas 24 rotas do gate |
| **Exploitabilidade do timing de A10** | 200 requisições de login com e-mail inexistente vs. e-mail válido com senha errada; comparar medianas |

### Não verificável sem pessoas

| Item | Como verificar |
|---|---|
| **Se os operadores entendem a ação primária de cada tela** | 5 sessões de teste com usuário, tarefas reais: abrir mesa, lançar pedido, dividir conta, fechar caixa |
| **Legibilidade real das fontes abaixo de 10px (D3)** | Teste com 2 operadores em serviço: KDS a 1 metro, tablet em movimento, cozinha com vapor |
| **Qualidade da microcópia e das mensagens de erro** | Revisão de conteúdo com redator sobre os catálogos i18n (7.805 chaves) — varredura estática não avalia se um texto ajuda |
| **Comportamento com teclado virtual cobrindo campo** | Dispositivo real: iOS Safari e Android Chrome em `/waiter/checkout` e no login |
| **Se `apps/admin`/`apps/bar` são trabalho parado ou morto** | Perguntar. É intenção, não código |
| **Pentest e revisão de segurança adversarial** | Esta auditoria é leitura de código, não teste de intrusão. Os achados de A7 (DoS de lockout), A8 (CSRF de logout) e A11 (brute-force de MFA) são cadeias lógicas, não exploits comprovados. Um pentest com escopo autorizado confirmaria ou descartaria cada um |

### Uma correção que devo à precisão

Na Fase 0 registrei como zona de incerteza (Z10) que "as 19 seções do dashboard não têm URL". **Estava
errado.** Existe roteamento próprio, sem `react-router`, em
[lib/dashboard-route.js](restaurant-os/apps/web/src/lib/dashboard-route.js): `parseDashboardRoute()`
resolve `/app/<seção>` e a sub-rota de relatório, e o `OperationalDashboard` usa `pushState`/
`replaceState`. Deep-link e botão voltar funcionam. Corrigi o mapa; registro aqui porque a conclusão
errada estava num documento que você pode ter lido antes.

---

## 7. Uma observação final sobre este sistema

É raro auditar uma base onde a maior parte do trabalho consiste em **confirmar que as coisas estão
certas**. Registrei em cada fase um anexo do que verifiquei e está correto — não por gentileza, mas
porque a próxima auditoria não deve gastar tempo re-verificando: a proteção contra SSRF é imune a DNS
rebinding, os tokens de identidade têm 384 bits de entropia e viajam no fragmento da URL para não
contaminar logs, o webhook de pagamento é anti-spoof por construção em vez de depender de HMAC, o teto
de privilégio impede que um administrador conceda o que não tem, e o CI prova que o outbox transacional
recupera eventos através de um Kafka real.

O padrão dos problemas encontrados é consistente e vale nomear: **o sistema construiu mecanismos
excelentes e deixou de exigi-los.** O guard de isolamento existe e não bloqueia. O preflight de deploy
valida quinze variáveis e não valida as duas mais críticas. A ferramenta de backup existe e nada a
executa. O design system existe e é usado em 4%. Os gates de acessibilidade existem e não executam.
`ConfirmDialog` existe e há `window.confirm` no módulo que o proibiu por escrito.

Isso é uma boa notícia operacional: quase nada aqui precisa ser construído. Precisa ser **ligado**.

---

**Nenhum arquivo do produto foi alterado nesta auditoria.** Os únicos arquivos criados estão em
`auditoria/`.

## Por onde começar?

Recomendo **1.1 (backup de produção)** — é o único achado cujo dano não tem plano B, a ferramenta já
existe no repositório, e a mitigação inicial (dump diário cifrado para destino externo) não depende de
decisão comercial nem de mudança de plano.

Se preferir um retorno visível mais rápido antes disso, **1.2 (destravar os dois CIs)** cabe em uma
hora, devolve ao pipeline 25 verificações que hoje não rodam, e faz os itens seguintes ficarem
protegidos por CI enquanto são feitos.

**Por qual item da Onda 1 devo começar?**
