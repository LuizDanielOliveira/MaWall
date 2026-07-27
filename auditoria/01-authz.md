# Fase 1 — Segurança: autenticação, autorização e sessão

> Somente leitura. Nenhuma correção aplicada.
> Base: `auditoria/00-mapa.md` · 356 rotas HTTP · 62 controllers · 121 modelos.
> Evidência sempre em `arquivo:linha` do *working tree* atual.

## Veredito de abertura

**A camada de identidade deste sistema está acima da média do mercado.** Argon2id, MFA TOTP com
step-up e códigos de recuperação, rotação de refresh token com *compare-and-delete*, `authVersion`
para revogação imediata, teto de privilégio no RBAC (ninguém concede o que não tem), impersonação
com auditoria *fail-closed*, salas WebSocket namespaceadas por tenant+filial com checagem de
permissão, e um guard de isolamento de tenant em runtime no Prisma.

O padrão de IDOR mais comum — receber um ID e consultar sem filtrar pelo dono — **não** é o padrão
desta base. A convenção dominante é *check-then-act*: buscar o recurso com `tenantId` + `branchId`,
falhar com 404, e só então operar pelo `id`. Verifiquei isso ponto a ponto em `customers`,
`delivery`, `bills`, `orders`, `impact` e `users`.

Os riscos reais estão em outro lugar: **três controles de segurança dependem de variáveis de
ambiente que nada obriga a existir em produção**, e o mais importante deles falha silenciosamente.

---

## Sumário por severidade

| ID | Severidade | Título |
|---|---|---|
| A1 | 🔴 Crítico | Guard de isolamento multi-tenant em modo `log` (não bloqueia) em produção, com 381 queries sem escopo no baseline |
| A2 | 🔴 Crítico | `TRUST_PROXY` não obrigatório: atrás do proxy, rate-limit/lockout/auditoria-de-IP colapsam em um bucket global |
| A3 | 🟠 Alto | Autenticação é *opt-in* por controller — não existe `APP_GUARD` de JWT |
| A4 | 🟠 Alto | Teto de 100 req/min **por IP** = 100 req/min por restaurante inteiro |
| A5 | 🟠 Alto | Reset de senha self-service é inoperante em produção (não emite token) |
| A6 | 🟠 Alto | Sessão impersonada não carrega marca de ator — ações do super-admin ficam atribuídas ao cliente |
| A7 | 🟠 Alto | Lockout de conta explorável como negação de serviço direcionada |
| A8 | 🟠 Alto | `SameSite=None` por padrão em produção + duas rotas de escape no guard CSRF |
| A9 | 🟡 Médio | Enumeração de usuários por mensagem de erro distinguível (byte a byte) |
| A10 | 🟡 Médio | Enumeração de usuários por timing (e-mail inexistente não paga o custo do Argon2) |
| A11 | 🟡 Médio | MFA sem contador de tentativas por usuário/challenge |
| A12 | 🟡 Médio | Allowlist de origem do CSRF inclui `Host`/`X-Forwarded-Host` refletidos |
| A13 | 🟡 Médio | Sem detecção de reuso de refresh token (rotação sem revogação de família) |
| A14 | 🟡 Médio | Verificação de JWT sem `algorithms` pinado, sem `iss`/`aud` |
| A15 | 🟡 Médio | `roles` (417 LOC) e `settings` (366 LOC) — a superfície de autorização — sem nenhum teste |
| A16 | 🟡 Médio | Guard de tenant é cego para `count`/`aggregate`/`groupBy`/`updateMany`/`deleteMany` e para `select` sem `tenantId` |
| A17 | 🟡 Médio | E-mail globalmente único impede a mesma pessoa em dois tenants |
| A18 | 🟡 Médio | `/health/operations/outbox` sem autenticação executa trabalho de banco |
| A19 | 🔵 Baixo | Política de senha forte da filial não é aplicada no fluxo de convite/reset |
| A20 | 🔵 Baixo | Logout é global e, ao encerrar impersonação, derruba todas as sessões do usuário real |
| A21 | 🔵 Baixo | `GET /api` — endpoint "Hello World" do scaffold |

---

# 🔴 Crítico

## A1 — Guard de isolamento multi-tenant não bloqueia em produção

**Evidência**
- [tenant-guard.extension.ts:37-51](restaurant-os/services/api/src/database/tenant-guard.extension.ts) —
  `resolveTenantGuardMode()` retorna `'log'` quando `NODE_ENV === 'production'` e `TENANT_GUARD_MODE`
  está ausente:
  ```ts
  return nodeEnvironment === 'production' ? 'log' : 'enforce';
  ```
- [.env.example:120-122](restaurant-os/services/api/.env.example) — `# TENANT_GUARD_MODE=enforce`
  está **comentado**.
- `TENANT_GUARD_MODE` não é exigido por [production-deploy-preflight.ts](restaurant-os/services/api/src/config/production-deploy-preflight.ts)
  (que exige `KAFKA_BROKERS`, `SECRETS_MASTER_KEY`, `REDIS_URL`, `WORKER_HEALTH_ENABLED` e outros).
- [scripts/baselines/tenant-query-scoping.json](restaurant-os/scripts/baselines/tenant-query-scoping.json)
  — **381 chamadas Prisma sobre modelos tenant-scoped sem `tenantId` no argumento**, distribuídas em
  **73 arquivos**. Concentração:

  | Queries sem escopo | Arquivo |
  |---:|---|
  | 27 | `integrations/integration-sync.service.ts` |
  | 17 | `cash-registers/cash-registers.service.ts` |
  | 17 | `reports/reports.service.ts` |
  | 16 | `kitchen/kitchen.service.ts` |
  | 16 | `orders/orders.service.ts` |
  | 15 | `delivery/delivery.service.ts` |
  | 14 | `table-sessions/table-sessions.service.ts` |
  | 14 | `webhooks/webhook-delivery.service.ts` |
  | 13 | `bills/bills.service.ts` |
  | 13 | `commercial/billing.service.ts` |

**Impacto concreto se explorado**
Este é um SaaS multi-tenant: os dados de restaurantes concorrentes convivem no mesmo banco. O
sistema tem três camadas de defesa contra vazamento cross-tenant:
1. convenção *check-then-act* no código (funciona, mas é humana);
2. catraca AST no CI (impede **crescer** — não reduz as 381 existentes);
3. guard de runtime no Prisma (a única que pega o erro em produção).

A camada 3 está **desligada para bloqueio em produção por padrão**. Se qualquer uma das 381 queries
sem escopo estiver num caminho alcançável com um ID vindo do cliente, o resultado é faturamento,
vendas, clientes ou conciliação de **outro restaurante** retornando numa resposta HTTP — e o sistema
apenas registra a linha `tenant_guard_violation` no log, entrega a resposta, e continua.

> **Honestidade sobre o que não pude verificar**: não tenho acesso ao painel Railway. É possível que
> `TENANT_GUARD_MODE=enforce` esteja setado lá. O achado é que **nada no repositório garante isso** —
> nem o `.env.example`, nem o preflight que já falha por outras variáveis.

**Correção sugerida**
1. Exigir `TENANT_GUARD_MODE=enforce` no `production-deploy-preflight.ts` (falha fechada, como já
   é feito para `SECRETS_MASTER_KEY`).
2. Inverter o padrão: `enforce` sempre, com `log` como opt-in explícito de rollout.
3. Atacar as 381 queries por ordem de exposição HTTP (não por volume): começar por `reports`,
   `cash-registers` e `bills`, que servem dados financeiros diretamente a endpoints.

---

## A2 — `TRUST_PROXY` não é obrigatório em produção

**Evidência**
- [api.bootstrap.ts:34-37](restaurant-os/services/api/src/api.bootstrap.ts):
  ```ts
  const trustProxy = configService.get<string>('TRUST_PROXY', '');
  if (trustProxy.trim()) {
    app.set('trust proxy', parseTrustProxy(trustProxy));
  }
  ```
  Default `''` → falsy → `trust proxy` **nunca é setado** → Express usa o default `false`.
- [redis-throttler.storage.ts:151-158](restaurant-os/services/api/src/rate-limit/redis-throttler.storage.ts) —
  o tracker do rate limit é `req.ip`:
  ```ts
  getTracker: (req) => String(req.ip ?? req.socket?.remoteAddress ?? 'unknown'),
  ```
- `TRUST_PROXY` aparece em **exatamente 3 lugares** no repositório: o `get()` acima, o schema Zod
  (`z.string().optional()` — [env.schema.ts:548](restaurant-os/services/api/src/config/env.schema.ts)),
  e uma menção em prosa em [docs/deploy-railway.md:183](restaurant-os/docs/deploy-railway.md).
  **Não está no `.env.example` e não é exigido pelo preflight.**
- Todos os 7 serviços rodam em Railway ([deploy/railway/](restaurant-os/deploy/railway)) — isto é,
  atrás de um reverse proxy.

**Impacto concreto se explorado**
Com `trust proxy = false` atrás do proxy da Railway, `req.ip` é o IP **do proxy** para 100% das
requisições. Consequências em cascata:

1. **Rate limit global colapsa.** `{ ttl: 60_000, limit: 100 }` deixa de ser 100 req/min por cliente
   e passa a ser **100 req/min para a plataforma inteira**. Qualquer restaurante em horário de pico
   torna todos os outros indisponíveis (HTTP 429). Não precisa de atacante — o produto se
   auto-nega serviço.
2. **Throttle de login colapsa.** `@Throttle({ limit: 5, ttl: 60_000 })` em `/auth/login`
   ([auth.controller.ts:153](restaurant-os/services/api/src/auth/auth.controller.ts)) passa a
   permitir **5 tentativas de login por minuto no mundo todo**. Um atacante fazendo brute-force
   consome a cota e **impede que qualquer usuário legítimo faça login**. Inversamente, o controle
   anti-brute-force por IP deixa de existir como conceito.
3. **Auditoria de IP fica falsa.** `@Ip() ip` alimenta `auth.login`, `auth.login_failed`,
   `AccountActionToken.requestedIp` e `MfaLoginChallenge.ip`. Todos gravam o IP do proxy. Numa
   investigação de incidente, a trilha aponta para o balanceador.

> **Não verificável estaticamente**: se `TRUST_PROXY` estiver setado na Railway, nada disso ocorre.
> Mas o cenário 1 é tão visível em produção que a ausência de reclamação sugere que **está** setado —
> o que reforça o achado: um controle desta gravidade não pode depender de configuração manual
> silenciosa. Se alguém provisionar um novo ambiente sem essa variável, o sistema sobe quebrado sem
> nenhum aviso.

**Correção sugerida**
Exigir `TRUST_PROXY` no `production-deploy-preflight.ts` e adicioná-lo ao `.env.example` com o valor
correto para Railway (`TRUST_PROXY=1`). Adicionar um teste de contrato que prove que `req.ip` difere
do IP do socket quando `X-Forwarded-For` está presente.

---

# 🟠 Alto

## A3 — Autenticação é *opt-in* por controller

**Evidência**
[app.module.ts:125-135](restaurant-os/services/api/src/app.module.ts) registra como `APP_GUARD`
apenas `CsrfOriginGuard` e `ThrottlerGuard`. **Não há `APP_GUARD` de `JwtAuthGuard`.** Cada
controller declara o seu:
```ts
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('customers')
```
Extração automática dos 62 controllers: **311 das 356 rotas** têm guard de classe. As 13 sem guard
(§3.5 do mapa) são intencionais: `/auth/*`, `/health/*`, `/metrics`, `GET /`.

**Impacto concreto se explorado**
Não há vulnerabilidade **hoje** — as 13 rotas sem guard foram verificadas uma a uma e todas têm
proteção adequada (throttle, token dedicado, ou são públicas por design). O risco é de **regressão
por omissão**: um `@Get('export')` adicionado a um controller que herda o guard fica protegido, mas
um controller novo criado sem a linha `@UseGuards` fica **totalmente público** — sem erro de
compilação, sem falha de teste, sem alerta de CI. Numa base com 356 rotas e 45 commits só no
`OperationalDashboard`, é uma questão de tempo.

**Correção sugerida**
Inverter o default: registrar `JwtAuthGuard` como `APP_GUARD` e criar um decorador `@Public()`
explícito para as 13 rotas que precisam ser abertas. Isso transforma "esquecer de proteger" em
"precisar declarar que é público" — que é revisável em code review.

---

## A4 — Teto de 100 req/min por IP = por restaurante inteiro

**Evidência**
[redis-throttler.storage.ts:151-160](restaurant-os/services/api/src/rate-limit/redis-throttler.storage.ts):
`getTracker` usa **apenas** o IP, nunca `user.sub` ou `user.tenantId`. Limite único global:
`throttlers: [{ ttl: 60_000, limit: 100 }]`.

**Impacto concreto se explorado**
Todo o staff de um restaurante compartilha um IP público (NAT do estabelecimento). Um salão real
opera com: tablets de garçom (`/waiter`), 1-2 monitores KDS (`/kds`), o caixa, e o dashboard do
gerente. Cada cliente faz polling via TanStack Query além do WebSocket. Com 8 dispositivos ativos a
~15 req/min cada, o restaurante estoura 100 req/min **em operação normal** e recebe 429 no meio do
serviço — exatamente no horário de pico, quando o custo de indisponibilidade é máximo.

Simetricamente: o limite não protege contra abuso autenticado. Um usuário malicioso com credenciais
válidas distribuído em 20 IPs tem 2.000 req/min.

**Correção sugerida**
Tracker composto: IP para rotas anônimas, `tenantId:userId` para rotas autenticadas. Limites por
classe de rota (leitura de listagem ≫ escrita financeira). Considerar `@SkipThrottle()` nas rotas de
polling operacional e depender do WebSocket para atualização.

---

## A5 — Reset de senha self-service é inoperante em produção

**Evidência**
[identity-action.service.ts:157-166](restaurant-os/services/api/src/auth/identity-action.service.ts):
```ts
const exposePreview =
  this.config.get<string>('NODE_ENV') !== 'production' &&
  this.config.get<string>('AUTH_ACTION_LINK_DEV_EXPOSE') === 'true';
if (!exposePreview) return GENERIC_ACCEPTED;
```
Em produção, `POST /api/auth/password-reset/request` retorna
`"Se a conta estiver ativa, as instrucoes de recuperacao serao enviadas"` — e **não emite token, não
grava auditoria, não faz nada**. Não existe provedor de e-mail no monorepo (confirmado: nenhuma
dependência de SMTP/SendGrid/SES em [services/api/package.json](restaurant-os/services/api/package.json)).

**Impacto concreto se explorado**
Não é explorável — é uma falha de produto com consequência de segurança indireta. Um garçom que
esquece a senha depende de um administrador emitir manualmente o link
(`issuePlatformResetLink`, rota de plataforma). Na prática isso gera o comportamento que sempre
gera: **senhas compartilhadas entre a equipe**, escritas em papel no balcão, ou um administrador
resetando para uma senha previsível. O controle de acesso por usuário — toda a base do RBAC e da
auditoria deste sistema — se degrada por falta de um transportador de e-mail.

A mensagem retornada é **honesta na forma e falsa no conteúdo**: o usuário espera um e-mail que
nunca chega.

**Correção sugerida**
Duas opções, nesta ordem de preferência:
1. Integrar um provedor de e-mail transacional e ativar o fluxo. A infraestrutura de token já está
   pronta e é boa (§ análise de tokens abaixo).
2. Se o e-mail vai demorar: mudar a resposta para dizer a verdade ("solicite ao administrador da sua
   unidade") e expor o fluxo administrativo de emissão de link na tela de Configurações → Usuários,
   com o link copiável.

---

## A6 — Sessão impersonada não carrega marca de ator

**Evidência**
[auth.service.ts:318-377](restaurant-os/services/api/src/auth/auth.service.ts) — `impersonate()`
emite tokens **para o usuário-alvo**, via o mesmo `signAccessToken(target)`. O payload
([auth.service.ts:124-132](restaurant-os/services/api/src/auth/auth.service.ts)) contém
`sub, tenantId, branchId, email, authVersion, amr` — **nenhuma claim de ator** (`act`, `impersonatedBy`).
A auditoria registra só o **início** (`platform.impersonation_started`).

**Impacto concreto se explorado**
O super-admin da plataforma entra na conta de um cliente para dar suporte. Daquele momento em diante,
tudo que ele faz — cancelar um pedido, aplicar desconto, fechar caixa, apagar um cliente, alterar
preço — é gravado em `AuditLog` com `userId` = **o usuário do cliente**. Se houver disputa
("alguém apagou meu faturamento de terça"), a trilha de auditoria acusa o funcionário do restaurante.
Para reconstruir a verdade é preciso correlacionar manualmente o timestamp de
`platform.impersonation_started` com o do evento e inferir a janela — e não há evento de *fim* de
impersonação para fechar essa janela.

Em contexto de LGPD isso é agravado: o operador da plataforma acessa dados pessoais de titulares
(clientes do restaurante: nome, telefone, e-mail, histórico de consumo) sob a identidade do
controlador, sem registro por ação.

**Correção sugerida**
Adicionar `act: { sub, email }` ao payload quando a sessão nasce de impersonação, propagar para o
`AuditLog` (`metadata.actOnBehalfOf`), e emitir `platform.impersonation_ended` no logout. Exibir um
banner persistente na UI enquanto a sessão for impersonada.

---

## A7 — Lockout de conta explorável como negação de serviço direcionada

**Evidência**
[auth.service.ts:77-118](restaurant-os/services/api/src/auth/auth.service.ts) — 10 senhas erradas
(`LOGIN_LOCKOUT_MAX_ATTEMPTS=10`) bloqueiam a conta por 15 minutos
(`LOGIN_LOCKOUT_DURATION_MINUTES=15`). O contador é **por conta**, não por IP. O check ocorre antes
da verificação de senha ([auth.service.ts:180-185](restaurant-os/services/api/src/auth/auth.service.ts)).

**Cadeia de ataque**
1. Atacante conhece um e-mail de funcionário (ou o descobre — ver A9/A10).
2. Envia 10 tentativas com senha inválida. O throttle de 5/min por IP custa **~2 minutos**.
3. A conta fica bloqueada por **15 minutos**. Razão custo/dano: 1 para 7,5.
4. Repete indefinidamente. Com 2 IPs alternados, mantém a conta permanentemente bloqueada.
5. Escala: 10 funcionários × 10 tentativas = 100 requisições bloqueiam o **turno inteiro** de um
   restaurante. Durante o jantar, a operação para.

A mensagem de bloqueio é explícita e distinta
(`'Conta temporariamente bloqueada por excesso de tentativas'`), o que dá ao atacante confirmação
imediata de sucesso — e, de graça, confirma que o e-mail existe.

**Correção sugerida**
- Lockout progressivo (backoff exponencial: 1min, 2, 4, 8…) em vez de janela fixa, para inverter a
  razão custo/dano.
- Contabilizar tentativas por `(conta, IP)` e só escalar para lockout de conta quando houver
  múltiplos IPs — assim o atacante de um IP só bloqueia a si mesmo.
- Não revelar o estado de bloqueio: retornar a mesma mensagem genérica e registrar o motivo apenas
  na auditoria.
- Caminho de desbloqueio operacional (o gerente destrava um garçom) — hoje só o tempo destrava.

---

## A8 — `SameSite=None` por padrão em produção + duas rotas de escape no guard CSRF

**Evidência**
- [auth.controller.ts:69-84](restaurant-os/services/api/src/auth/auth.controller.ts):
  ```ts
  const sameSite = configuredSameSite ?? (isProd ? 'none' : 'lax');
  ```
  Em produção, sem `AUTH_COOKIE_SAME_SITE` configurado, **todos os cookies de sessão são
  `SameSite=None`** — ou seja, o navegador os envia em requisições cross-site. `Secure` acompanha
  corretamente (linha 81), e `httpOnly` está presente. Mas a proteção estrutural do navegador contra
  CSRF é abandonada por configuração padrão.
- Isso é uma decisão deliberada e coerente (frontend e API em domínios diferentes na Railway), o que
  transfere **toda** a defesa CSRF para o `CsrfOriginGuard`. Esse guard tem duas rotas de escape:

  **Escape 1 — rotas de auth totalmente isentas**
  [csrf-origin.guard.ts:110-121](restaurant-os/services/api/src/auth/guards/csrf-origin.guard.ts):
  ```ts
  return path.endsWith('/auth/login') || path.endsWith('/auth/refresh') ||
         path.endsWith('/auth/logout') || ... ;
  ```
  Combinado com [linha 37-39](restaurant-os/services/api/src/auth/guards/csrf-origin.guard.ts) — se
  a rota é de auth, retorna `true` **antes** de exigir o token CSRF. Consequências:
  - **CSRF de logout**: qualquer página pode derrubar a sessão do usuário. Pior que incômodo —
    `logout()` incrementa `authVersion` e apaga **todos** os refresh tokens, então derruba o usuário
    de todos os dispositivos, inclusive o tablet no meio de um pedido.
  - **CSRF de login**: atacante força o navegador da vítima a autenticar numa conta controlada por
    ele. Se a vítima então lança um pedido ou um pagamento, os dados vão para a conta do atacante.

  **Escape 2 — caminho de "graça" sem cookie CSRF**
  [csrf-origin.guard.ts:77-83](restaurant-os/services/api/src/auth/guards/csrf-origin.guard.ts):
  ```ts
  if (!cookieToken && hasTrustedOrigin && this.looksLikeIssuedCsrfToken(headerToken)) {
    return;   // passa sem comparar nada
  }
  ```
  Se o cookie `csrf_token` estiver ausente, basta uma Origin confiável e **qualquer** header
  `X-CSRF-Token` que combine `/^[A-Za-z0-9_-]{32,256}$/`. Não há comparação com valor emitido. A
  defesa que sobra é a allowlist de Origin — que tem o problema de A12.

**Impacto concreto se explorado**
Cenário completo, sem exploit funcional:
1. Vítima (gerente, sessão ativa) visita uma página qualquer controlada pelo atacante.
2. A página submete um `<form method="POST" action="https://api.../api/auth/logout">`.
3. Cookies vão junto (`SameSite=None`). A rota é isenta de CSRF. `Origin` de um form cross-site é
   enviado, mas o guard já retornou `true` na checagem de rota de auth antes de exigir token.
4. `authVersion` do gerente incrementa. Todos os dispositivos daquele usuário caem simultaneamente.
   Em pleno serviço, os tablets voltam para a tela de login.

**Correção sugerida**
- Isentar de CSRF **apenas** `/auth/login`, `/auth/password-reset/request` e
  `/auth/account-action/complete` (rotas que legitimamente não têm sessão prévia). Exigir token em
  `/auth/logout` e `/auth/refresh` — ambas operam sobre uma sessão existente e o cliente já envia o
  header ([api.ts:174](restaurant-os/apps/web/src/lib/api.ts) inclui `csrfHeader()` no refresh).
- Remover o Escape 2 ou substituí-lo por *double-submit* real com valor emitido em Redis.
- Se o domínio permitir, migrar para `SameSite=Lax` com API e frontend em subdomínios do mesmo site.

---

# 🟡 Médio

## A9 — Enumeração de usuários por mensagem distinguível

**Evidência** — [auth.service.ts](restaurant-os/services/api/src/auth/auth.service.ts), bytes exatos:

| Linha | Caminho | Mensagem |
|---|---|---|
| 175 | e-mail desconhecido | `'Credenciais inválidas'` (com **í**) |
| 192 | conta existe, ativação pendente | `'Credenciais invalidas'` (**sem acento**) |
| 199 | senha errada | `'Credenciais inválidas'` (com **í**) |
| 183 | conta bloqueada | `'Conta temporariamente bloqueada por excesso de tentativas…'` |
| 215 | usuário inativo | `'Usuário inativo ou bloqueado'` |

A diferença entre 192 e 175/199 é um caractere acentuado — provavelmente um deslize de digitação, não
uma decisão. Mas o corpo da resposta difere **byte a byte**.

**Impacto concreto se explorado**
Um atacante envia uma senha arbitrária para uma lista de e-mails e classifica as respostas:
- `Credenciais invalidas` → a conta **existe** e está **aguardando ativação**. É o alvo ideal: nunca
  fez login, provavelmente não tem MFA, e o titular não notará atividade.
- `Conta temporariamente bloqueada` → a conta existe (e o atacante acabou de confirmar que seu
  próprio ataque de A7 funcionou).
- `Usuário inativo ou bloqueado` → a conta existe (mas esta só aparece **depois** da senha correta,
  então não é enumerável — corretamente ordenado, linha 213 vem depois da verificação em 195).
- `Credenciais inválidas` → indistinguível entre "não existe" e "senha errada" (correto).

Com a lista de e-mails válidos em mãos, A7 (lockout DoS) e A11 (brute-force de MFA) ficam
direcionáveis.

**Correção sugerida**
Uma única string idêntica para os caminhos 175, 183, 192 e 199. Registrar o motivo real apenas em
`AuditLog`/log de aplicação, que já é o que `logFailedLogin` faz.

## A10 — Enumeração de usuários por timing

**Evidência** [auth.service.ts:170-200](restaurant-os/services/api/src/auth/auth.service.ts) — o
`argon2.verify()` (linha 195) só executa se o usuário existe **e** já configurou senha. Os caminhos
de e-mail desconhecido (173) e ativação pendente (190) retornam sem tocar o KDF.

**Impacto concreto se explorado**
Argon2id com parâmetros default (m=64MiB, t=3, p=4) custa ~50-200ms. O caminho de e-mail inexistente
custa uma query indexada (~1-5ms). A diferença é de uma ordem de magnitude — mensurável de forma
confiável mesmo sobre a internet, com poucas amostras e mediana. Enumeração completa de um domínio
corporativo. Uniformizar A9 sem corrigir A10 não fecha o vazamento.

**Correção sugerida**
Verificar sempre um hash: manter um `passwordHash` dummy pré-computado e chamar
`argon2.verify(DUMMY_HASH, password)` nos caminhos de "usuário não existe" e "ativação pendente",
descartando o resultado.

## A11 — MFA sem contador de tentativas por usuário/challenge

**Evidência** [mfa.service.ts:356-435](restaurant-os/services/api/src/auth/mfa.service.ts) —
`prepareFactor()` (que valida o código TOTP) é chamado **antes** da transação que consome o
challenge (linha 388). Código errado → exceção → **o challenge não é consumido** e o mesmo
`challengeToken` continua válido até `MFA_CHALLENGE_TTL_SECONDS` (default 300s). Não existe
`failedMfaAttempts` no modelo `MfaLoginChallenge` nem em `MultiFactorCredential`. A única barreira é
`@Throttle({ limit: 5, ttl: 60_000 })` — **por IP** (e portanto sujeito a A2).

**Impacto concreto se explorado**
Atacante que já tem a senha (phishing, vazamento, reuso) precisa vencer só o TOTP de 6 dígitos.
Com um challenge válido por 5 minutos e reutilizável, e 5 tentativas/min/IP, obtém 25 tentativas por
challenge — e pode gerar challenges novos pelo login (também 5/min). Distribuindo por 200 IPs
residenciais: ~5.000 tentativas/min contra um espaço efetivo de 10⁶ (menor, considerando a janela de
tolerância do TOTP). Isso põe o comprometimento em horas, não em anos — e o defensor não tem sinal
algum, porque nada conta tentativas de MFA por conta.

**Correção sugerida**
Contador de falhas no `MfaLoginChallenge` (invalidar o challenge em 5 falhas) **e** contador
acumulado por usuário que arme o lockout de conta. Auditar `auth.mfa_failed`.

## A12 — Allowlist de origem inclui `Host`/`X-Forwarded-Host` refletidos

**Evidência** [csrf-origin.guard.ts:138-144](restaurant-os/services/api/src/auth/guards/csrf-origin.guard.ts):
```ts
const host = request.header('x-forwarded-host') ?? request.header('host');
if (host) {
  const proto = request.header('x-forwarded-proto') ?? ...;
  out.add(this.normalizeOrigin(`${proto}://${host}`));
}
```
A allowlist de origens confiáveis é construída em parte a partir de **headers da própria requisição**.

**Impacto concreto se explorado**
Não é explorável por um navegador: numa requisição cross-site o browser define `Host` para o domínio
real da API e não permite definir `X-Forwarded-Host` sem preflight (que a allowlist de CORS
rejeitaria). O risco é de infraestrutura: qualquer proxy, CDN ou service mesh na frente da API que
repasse `X-Forwarded-Host` recebido do cliente transforma isso em bypass completo da checagem de
Origin — que, por A8, é a última defesa CSRF que sobrou.

**Correção sugerida**
Allowlist estritamente estática, derivada de `CORS_ORIGIN`/`FRONTEND_URL`. Se o self-host é
necessário para dev, condicioná-lo a `NODE_ENV !== 'production'`.

## A13 — Sem detecção de reuso de refresh token

**Evidência** [auth.service.ts:383-434](restaurant-os/services/api/src/auth/auth.service.ts) — a
rotação é correta (compare-and-delete atômico, `rotated.count !== 1` → 401), mas o token antigo é
**deletado**, não marcado como usado. Não há noção de família/linhagem de token.

**Impacto concreto se explorado**
Atacante rouba um refresh token (backup de dispositivo, extensão de navegador maliciosa, proxy
corporativo). Ele o usa: recebe um par novo. A vítima, no próximo refresh, recebe 401 e é levada de
volta ao login — o que ela interpreta como "a sessão caiu, normal". O atacante mantém a sessão viva
indefinidamente rotacionando. **O sistema nunca sabe que houve roubo**, apesar de ter a evidência
exata (um token já rotacionado foi apresentado). Detecção de reuso é o único sinal disponível para
esse ataque, e ele é descartado.

**Correção sugerida**
Marcar `revokedAt` + `replacedById` em vez de deletar. Se um token já revogado for apresentado,
revogar a **família inteira**, incrementar `authVersion` e emitir `auth.refresh_reuse_detected`.

## A14 — Verificação de JWT sem `algorithms` pinado, sem `iss`/`aud`

**Evidência**
[jwt-auth.guard.ts:35-37](restaurant-os/services/api/src/auth/guards/jwt-auth.guard.ts) e
[realtime.gateway.ts:154-156](restaurant-os/services/api/src/realtime/realtime.gateway.ts):
```ts
await this.jwtService.verifyAsync<JwtPayload>(token, {
  secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
});
```
Sem `algorithms: ['HS256']`, sem `issuer`, sem `audience`.
[auth.module.ts:18](restaurant-os/services/api/src/auth/auth.module.ts) — `JwtModule.register({})`,
sem defaults.

**Impacto concreto se explorado**
`alg: none` **não** é aceito (o `jsonwebtoken` exige assinatura quando uma chave é fornecida), e não
há chave assimétrica em jogo, então confusão de algoritmo RS↔HS não se aplica. O risco residual é
real mas menor: o mesmo segredo aceita HS256/384/512 indistintamente, e a ausência de `iss`/`aud`
significa que qualquer token assinado com `JWT_ACCESS_SECRET` — por qualquer outro processo que
compartilhe esse segredo hoje ou no futuro (worker, script, ambiente de staging com o mesmo valor) —
é aceito como sessão válida de usuário. Reforço positivo: o guard revalida `sub/tenant/branch/email/
authVersion` contra o banco em toda requisição, o que limita muito o dano.

**Correção sugerida**
`algorithms: ['HS256']`, `issuer`/`audience` fixos, declarados no `JwtModule.register()` para valer
nos dois pontos de verificação.

## A15 — A superfície de autorização não tem teste

**Evidência** Contagem de LOC de produção vs. `*.spec.ts` por módulo (§6.2 do mapa):

| Módulo | LOC produção | LOC teste |
|---|---:|---:|
| `roles` (papéis + permissões) | 417 | **0** |
| `settings` | 366 | **0** |
| `tenants` | 498 | **0** |
| `customers` (dados pessoais) | 634 | **0** |
| `reports` (dados financeiros) | 1.633 | **0** |
| `documents` | 728 | **0** |
| `reservations` | 731 | **0** |
| `waitlist` | 486 | **0** |
| `audit` (trilha de auditoria!) | 162 | **0** |
| `branches` | 87 | **0** |

Total: **~6.100 LOC de produção sem um único teste**. Em contraste, `auth` tem 2.638/1.650 e
`domain-events` 4.787/4.111 — o esforço de teste existe e é sério; simplesmente não alcançou estes
módulos.

**Impacto concreto se explorado**
`roles` é onde se define quem pode fazer o quê. O teto de privilégio (`assertPermissionCeiling`,
[user-authorization.service.ts:214-227](restaurant-os/services/api/src/users/user-authorization.service.ts))
é um controle de segurança excelente — e não há teste que prove que ele continua funcionando após um
refactor. `audit` sem teste significa que a trilha usada para investigar incidentes pode parar de
gravar sem ninguém notar (e ela é `best-effort` com `.catch(() => {})` em vários pontos:
[auth.service.ts:67-69, 244-246](restaurant-os/services/api/src/auth/auth.service.ts)).

**Correção sugerida**
Priorizar por consequência, não por tamanho: `roles` → `audit` → `settings` → `reports`. Um teste
por invariante de segurança (teto de privilégio, não-remoção do último owner, escopo de tenant no
`findAll`), não cobertura de linha.

## A16 — Guard de tenant é cego para agregações e escritas em massa

**Evidência** [tenant-guard.extension.ts:158-174](restaurant-os/services/api/src/database/tenant-guard.extension.ts):
```ts
const rows = Array.isArray(result) ? result : [result];
for (const row of rows) {
  if (row !== null && typeof row === 'object' && 'tenantId' in row && ...)
```
A verificação do **resultado** só detecta violação se a linha retornada tiver a propriedade
`tenantId`. Portanto passa em branco por:
- `count`, `aggregate`, `groupBy` — retornam números/agregados, sem `tenantId`;
- `updateMany`, `deleteMany` — retornam `{ count }`;
- qualquer query com `select` que **omita** `tenantId` (o caso mais comum em código otimizado);
- `$queryRaw` / `$executeRaw` — nem passam pelo hook `$allModels`.

A verificação de **argumentos** só pega **contradição** (`tenantId` explícito ≠ contexto), nunca
**ausência** — e a ausência é justamente a dívida das 381 queries de A1.

**Impacto concreto se explorado**
Um `deleteMany` ou `updateMany` sem filtro de tenant executa cross-tenant e o guard reporta sucesso.
Um `count`/`aggregate` sem escopo devolve o total da plataforma como se fosse do restaurante —
poluindo relatórios e vazando ordem de magnitude de faturamento de concorrentes. Um `findMany` com
`select: { id: true, totalCents: true }` sem `tenantId` retorna dados de outro tenant sem disparar
violação.

**Correção sugerida**
Injetar o filtro em vez de auditar o resultado: no hook, para modelos tenant-scoped e com contexto
ativo, **adicionar** `tenantId: context.tenantId` ao `where` quando ausente (e ao `data` em
`create`). Isso transforma o guard de detector em enforcer e resolve as 381 queries de A1 de uma vez.
Para `$queryRaw`, um gate de CI que exija comentário justificando cada uso.

## A17 — E-mail globalmente único impede a mesma pessoa em dois tenants

**Evidência** [users.service.ts:39-41](restaurant-os/services/api/src/users/users.service.ts):
```ts
return this.prisma.user.findUnique({ where: { email }, ... });
```
`findUnique` por `email` só compila se houver `@unique` global no campo — ou seja, `User.email` é
único em **toda** a plataforma, não por tenant. O reset de senha precisa fazer o caminho inverso
(descobrir o tenant a partir do e-mail:
[identity-action.service.ts:170-184](restaurant-os/services/api/src/auth/identity-action.service.ts)),
com o comentário explícito: *"O e-mail e globalmente unico, mas User continua sendo tenant-scoped"*.

**Impacto concreto se explorado**
Não é vulnerabilidade — é uma restrição de produto com custo de crescimento. Um contador que atende
duas redes, um garçom que trabalha em dois restaurantes da plataforma, ou um grupo com múltiplas
razões sociais **não podem** usar o mesmo e-mail. O onboarding falha com "e-mail já existe" sem
explicar que o conflito é com outro cliente — e revelar isso seria vazamento cross-tenant. Também é
um oráculo de existência global: a criação de usuário informa se um e-mail já está na plataforma.

**Correção sugerida**
Migrar para `@@unique([tenantId, email])`. Para o login, exigir seleção de tenant (subdomínio, ou
resolver por `Host`) ou apresentar um seletor quando o e-mail existir em múltiplos tenants.

## A18 — `/health/operations/outbox` sem autenticação executa trabalho de banco

**Evidência** [health.controller.ts:67-78](restaurant-os/services/api/src/health/health.controller.ts) —
sem `@UseGuards`, chama `this.outboxObservability.refreshNow()`. Coberto apenas pelo teto global de
100 req/min (que é o de A4/A2). Também expõe `snapshotAgeSeconds` e `reason` sem autenticação.

**Impacto concreto se explorado**
Amplificação: uma requisição HTTP barata dispara um refresh de observabilidade do outbox (agregação
sobre `OutboxEvent`, uma tabela de alto volume). Um atacante anônimo converte 100 req/min em 100
agregações/min. Menor: `reason`/`snapshotAgeSeconds` informam a um terceiro se o pipeline de eventos
da plataforma está degradado — inteligência útil para escolher o momento de um ataque.

**Correção sugerida**
Proteger com `METRICS_TOKEN` (o mesmo padrão fail-closed de
[metrics.controller.ts:40-58](restaurant-os/services/api/src/observability/metrics.controller.ts),
que está bem feito), ou servir de um snapshot em cache com TTL em vez de `refreshNow()`.

---

# 🔵 Baixo

## A19 — Política de senha forte da filial não vale no convite/reset
[identity-action.service.ts:251-265](restaurant-os/services/api/src/auth/identity-action.service.ts)
valida `length >= 8` e, para papéis privilegiados, `privilegedPasswordIssue` (zxcvbn ≥ 3). Não
consulta `BranchSettings.requireStrongPassword` — que
[users.service.ts:453-468](restaurant-os/services/api/src/users/users.service.ts) aplica no fluxo
administrativo. Um usuário comum que define a senha pelo link de convite escapa da política que a
filial ativou. **Correção**: extrair a validação para um serviço único usado pelos dois caminhos.

## A20 — Logout global e efeito colateral da impersonação
[auth.service.ts:436-459](restaurant-os/services/api/src/auth/auth.service.ts) — logout apaga
**todos** os refresh tokens do usuário e incrementa `authVersion`, derrubando todos os dispositivos.
Documentado como deliberado ("Sessões por dispositivo virão depois"). Efeito não documentado: ao
encerrar uma impersonação, o super-admin executa `logout` **na sessão do alvo** — derrubando o
usuário real de todos os seus dispositivos, no meio do serviço, sem explicação na tela.
**Correção**: sessões por dispositivo (`RefreshToken.deviceId`); e, para impersonação, revogar
somente o token emitido para a sessão de suporte.

## A21 — `GET /api` do scaffold
[app.controller.ts:8](restaurant-os/services/api/src/app.controller.ts) — `getHello()` público,
resíduo do template NestJS. Sem impacto além de superfície desnecessária. **Correção**: remover, ou
substituir por um redirect para `/api/openapi/v1`.

---

# Anexo: o que foi verificado e está correto

Registrado para que a próxima auditoria não gaste tempo re-verificando.

### Armazenamento de senha ✅
`argon2.hash()` com defaults da biblioteca v0.44 = **Argon2id, m=64 MiB, t=3, p=4** — atende à
recomendação OWASP 2024. Salt automático por hash. Nenhum MD5/SHA1/SHA256 puro em nenhum caminho de
senha ([users.service.ts:212,348](restaurant-os/services/api/src/users/users.service.ts),
[identity-action.service.ts:278](restaurant-os/services/api/src/auth/identity-action.service.ts)).
SHA-256 é usado apenas para **hash determinístico de tokens de alta entropia** (refresh, action,
challenge) — uso correto, KDF seria inútil ali.

### Tokens de ação (reset/convite) ✅ — a melhor parte do sistema
[identity-action.service.ts](restaurant-os/services/api/src/auth/identity-action.service.ts):
- 48 bytes aleatórios base64url = **384 bits** de entropia (linha 55);
- persistido só como SHA-256 (linha 71), cru devolvido uma única vez;
- uso único garantido por `updateMany` condicional + `consumed.count !== 1` (267-276);
- `pg_advisory_xact_lock` serializa emissão e consumo (52-54, 227-229);
- TTL 60 min (reset) / 24 h (convite), configurável (321-331);
- **token no fragmento da URL** (`url.hash`, linhas 88-93) — não viaja no request, portanto não
  contamina `Referer`, logs, cache ou observabilidade. Isso é um detalhe que a maioria das bases erra;
- ao consumir, revoga todos os outros tokens do usuário e apaga todos os refresh tokens (294-303);
- resposta genérica idêntica, sem enumeração (`GENERIC_ACCEPTED`).

### IDOR — padrão dominante correto ✅
Todos os 356 handlers recebem `@CurrentUser() user: JwtPayload` junto do `@Param('id')`; o `tenantId`
**nunca** vem do cliente em rotas de tenant. `@Param('tenantId')` existe apenas nos 11 handlers de
`platform/*`, todos sob `SuperAdminGuard`.

Verificação ponto a ponto do padrão *check-then-act*:
- `customers.getCustomer(user, id)` → `findFirst({ id, tenantId, branchId })` → 404
  ([customers.service.ts:369-376](restaurant-os/services/api/src/customers/customers.service.ts));
  `updateNote` valida `{ id: noteId, customerId, tenantId }` **antes** do update (352-355).
- `delivery.updateCourier` → `findCourier(user.tenantId, branchId, id)` antes do `courier.update`
  ([delivery.service.ts:414-416](restaurant-os/services/api/src/delivery/delivery.service.ts)).
- `orders` → `lockBillForUpdate(tx, tenantId, branchId, billId)` antes do `bill.findUnique`
  ([orders.service.ts:2104-2110](restaurant-os/services/api/src/orders/orders.service.ts)).
- `impact.cockpit` → `resolveBranchId` rejeita filial diferente da do usuário (403) e valida a filial
  contra o tenant ([impact.service.ts:130-143, 40-44](restaurant-os/services/api/src/impact/impact.service.ts)).

Dos 172 candidatos que meu scanner apontou (`where: { id }` sem `tenantId` no bloco), os que inspecionei
eram todos **helpers privados que recebem um ID já validado** pelo chamador. O scanner não sabe
distinguir — motivo pelo qual A16 propõe injeção em vez de detecção.

### Escalação de privilégio ✅ — bem defendida
- `ValidationPipe` global com `whitelist: true, forbidNonWhitelisted: true`
  ([api.bootstrap.ts:93-99](restaurant-os/services/api/src/api.bootstrap.ts)) — **mass assignment
  fechado por construção**: campo não declarado no DTO faz a requisição falhar com 400.
- **Teto de privilégio**: `assertPermissionCeiling` impede conceder permissão que o próprio ator não
  tem ([user-authorization.service.ts:214-227](restaurant-os/services/api/src/users/user-authorization.service.ts)),
  aplicado em `assertCanAssignRoles` (91-123) e `assertCanGrantPermissions` (125+).
- **Auto-promoção bloqueada**: `targetUserId === actor.sub` → 403 (96-100).
- Invariante do último owner protegida com lock (`lockLastActiveOwnerInvariantWithin`,
  [users.service.ts:379-391](restaurant-os/services/api/src/users/users.service.ts)).
- Toda mutação de usuário exige `user.manage` **+ `StepUpGuard`** (MFA recente) —
  [users.controller.ts:49-101](restaurant-os/services/api/src/users/users.controller.ts).
- Trocar papéis revoga sessões: `authVersion++`, apaga refresh tokens, `disconnectUser` no WebSocket
  (405-416).

### Impersonação ✅ (exceto A6)
[auth.service.ts:318-377](restaurant-os/services/api/src/auth/auth.service.ts): `SuperAdminGuard` +
`StepUpGuard`, alvo precisa estar `ACTIVE`, **super-admin não pode impersonar super-admin** (impede
encadeamento), e a auditoria é *fail-closed* (sem `.catch()` — se a auditoria falha, a impersonação
falha).

### Endpoints administrativos e de debug ✅
Todos verificados individualmente:

| Rota | Proteção |
|---|---|
| `platform/*` (tenants, commercial, billing, integrations, onboarding) | `JwtAuthGuard + SuperAdminGuard` (+ `StepUpGuard` nas escritas) |
| `platform/background-jobs/*`, `platform/outbox/*` | `JwtAuthGuard + SuperAdminGuard` (+ `StepUpGuard` no redrive) |
| `/simulator/what-if`, `/forensics/*` | `JwtAuthGuard + PermissionGuard` + `@RequirePermissions('report.view')` |
| `/metrics` | Token dedicado, `timingSafeEqual` sobre digests, **fail-closed em produção** se `METRICS_TOKEN` ausente ([metrics.controller.ts:40-58](restaurant-os/services/api/src/observability/metrics.controller.ts)) |
| `/api/openapi/v1` | Somente contrato do `PartnerApiModule`; `@ApiExcludeController()` nos internos |

Nenhum endpoint de debug, nenhum `/admin` aberto, nenhum console exposto.

### Sessão no cliente ✅
- Access token **apenas** em cookie `httpOnly` — o frontend guarda só um sentinela
  ([auth-context.tsx:25-27](restaurant-os/apps/web/src/auth/auth-context.tsx): *"O access token vive
  apenas em cookie httpOnly (inacessivel ao JS)"*). **Nada de token em `localStorage`** — verificado.
- Refresh cookie com `path: '/api/auth'` — não é enviado para o resto da API.
- Cookie CSRF `httpOnly: false` por necessidade (double-submit), espelhado em `sessionStorage`.
- Refresh transparente com deduplicação de promessa e um único retry
  ([api.ts:152-185, 225-232](restaurant-os/apps/web/src/lib/api.ts)).
- `Idempotency-Key` gerado automaticamente em todo método não-seguro
  ([api.ts:187-197](restaurant-os/apps/web/src/lib/api.ts)).

### Revogação imediata ✅
`JwtAuthGuard` recarrega o usuário do banco em **toda** requisição e compara
`sub/tenantId/branchId/email/authVersion` ([jwt-auth.guard.ts:49-53, 81-98](restaurant-os/services/api/src/auth/guards/jwt-auth.guard.ts)).
Usuário desativado perde acesso no mesmo instante, sem esperar a expiração do JWT. O mesmo vale no
WebSocket, que ainda tem *sweep* periódico de reautorização e timer de expiração de token
([realtime.gateway.ts:107, 174-176](restaurant-os/services/api/src/realtime/realtime.gateway.ts)).
*(Custo em performance: ver Fase 3 — é uma query com 4 níveis de join por requisição.)*

### WebSocket ✅
- Token do `handshake.auth` / `Authorization` / cookie — **nunca de query string**
  ([realtime.gateway.ts:584-611](restaurant-os/services/api/src/realtime/realtime.gateway.ts)).
- Salas namespaceadas por tenant e filial; `table.join`/`session.join` verificam **permissão** e
  confirmam que o recurso existe **dentro** do tenant+filial antes de entrar na sala
  ([realtime.gateway.ts:284-303, 358-375](restaurant-os/services/api/src/realtime/realtime.gateway.ts)).
- Salas por permissão: um garçom não recebe eventos de cozinha se não tem `kitchen.queue.view`.

### Partner API ✅
`X-API-Key` em header (não em query), comparação com `timingSafeEqual` em todos os caminhos
([partner-api.crypto.ts:62,101,146](restaurant-os/services/api/src/partner-api/partner-api.crypto.ts)),
cursor de paginação assinado com HMAC e verificado em tempo constante
([partner-api.cursor.ts:42](restaurant-os/services/api/src/partner-api/partner-api.cursor.ts)),
guard de escopos separado (`partner-scope.guard.ts`), API declaradamente read-only.

### MFA ✅ (exceto A11)
TOTP com segredo cifrado por chave dedicada e versionada (`MFA_ENCRYPTION_KEY`, com preflight que
exige versão — [production-deploy-preflight.ts:45](restaurant-os/services/api/src/config/production-deploy-preflight.ts));
challenge de login opaco (32 bytes), hash persistido, TTL, uso único com
`claimed.count !== 1`, invalidado por mudança de `authVersion`; step-up com TTL de 300s validado
contra `amr` **e** `mfaVerifiedAt` ([step-up.guard.ts:22-39](restaurant-os/services/api/src/auth/guards/step-up.guard.ts));
códigos de recuperação com regeneração exigindo step-up. **Não encontrei caminho de bypass** — todas
as rotas privilegiadas que revisei (`users`, `webhook-endpoints`, `platform/*`, `auth/mfa`) têm
`StepUpGuard`, e `check:mfa-runtime` roda no CI.

### Headers e transporte ✅
`helmet` com HSTS 1 ano + `includeSubDomains`, CSP restritiva (`default-src 'self'`,
`frame-ancestors 'none'`, `object-src 'none'`, `script-src-attr 'none'`),
`referrerPolicy: no-referrer` ([api.bootstrap.ts:67-90](restaurant-os/services/api/src/api.bootstrap.ts)).
CORS com allowlist explícita — **nunca `*` com credentials**, nunca reflexão de Origin
([api.bootstrap.ts:43-62](restaurant-os/services/api/src/api.bootstrap.ts)).
*(A CSP da API é analisada na Fase 2 junto com a do frontend.)*

---

## O que não pude verificar nesta fase

| Item | Por que | Como verificar |
|---|---|---|
| Valores reais de `TENANT_GUARD_MODE`, `TRUST_PROXY`, `AUTH_COOKIE_SAME_SITE`, `METRICS_TOKEN` em produção | Sem acesso ao painel Railway | `railway variables` no serviço `api`; ou adicionar as três ao preflight e deixar o deploy provar |
| Se as 381 queries sem escopo são de fato alcançáveis com ID do cliente | Exige rastreamento de fluxo de dados dos 356 handlers até cada query | Teste de integração cross-tenant: dois tenants semeados, percorrer os handlers de leitura com IDs do outro tenant e afirmar 404 |
| Exploitabilidade real do timing de A10 | Requer medição sobre a rede real, não análise estática | Benchmark: 200 requisições de login com e-mail inexistente vs. e-mail válido com senha errada; comparar medianas |
| Se o CSRF de logout (A8) funciona ponta a ponta | Depende do `SameSite` efetivo em produção | Página de teste em outro domínio com um form POST para `/api/auth/logout` e sessão ativa |
| Resistência do lockout (A7) a um atacante distribuído | Precisa de múltiplos IPs de origem | Teste controlado com 3 IPs alternando 10 tentativas |

---

*Próxima fase: `02-injecao-config.md` — injeção, dados e configuração.*
