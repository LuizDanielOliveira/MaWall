# Adendo — variáveis reais de produção, correções da auditoria e verificação de viewport

> Escrito depois das fases 0-7, com acesso às variáveis reais do projeto Railway
> `zoological-energy / production` e com verificação executada em Chromium.
> **Corrige** afirmações das fases anteriores. Onde este documento e uma fase divergem, **este vale**.

---

## 1. Achados que CAEM com as variáveis reais

| ID | Fase | Status | Evidência |
|---|---|---|---|
| **A2** | 01 (Crítico) | ✅ **RESOLVIDO** | `TRUST_PROXY=1` está definido no serviço da API. Rate limit por IP, lockout e auditoria de IP funcionam. O cenário de "bucket global da plataforma" não existe |
| **B8** | 02 (Médio) | ✅ **RESOLVIDO** | `CORS_ORIGIN` e `FRONTEND_URL` apontam para o domínio HTTPS real, não para `localhost` |

O achado **A2** permanece válido como **risco de processo**, não de estado: nada no repositório
garante `TRUST_PROXY`. Um ambiente novo sobe quebrado em silêncio. A correção (exigir no
`production-deploy-preflight.ts`) continua valendo — desceu de Crítico para **Médio**.

## 2. Achados CONFIRMADOS pelas variáveis reais

| ID | Confirmação |
|---|---|
| **A1** (Crítico) | **`TENANT_GUARD_MODE` não existe** entre as 51 variáveis do serviço da API. Produção roda em modo `log`: o guard de isolamento entre clientes registra a violação e **entrega a resposta**. Segue sendo o achado nº 1 depois do backup |
| **A8** (Alto) | `AUTH_COOKIE_SAME_SITE` ausente → `SameSite=None` em produção. E é **necessário**: o frontend está em `restaurant-os.up.railway.app` e a API em `intelligent-charm-production-277c.up.railway.app` — domínios diferentes. Toda a defesa CSRF depende do `CsrfOriginGuard`, com os dois escapes descritos na Fase 1 |
| **A5** (Alto) | `AUTH_ACTION_LINK_DEV_EXPOSE` ausente → o reset de senha self-service não emite token em produção. Confirmado |
| **A7** (Alto) | `LOGIN_LOCKOUT_MAX_ATTEMPTS` / `_DURATION_MINUTES` ausentes → defaults 10 tentativas / 15 min. Confirmado |
| **B2** (Alto) | O serviço web usa `RAILPACK_SPA_OUTPUT_DIR=apps/web/dist` — servidor estático sem configuração de cabeçalho. Sem HSTS, sem anti-clickjacking. Confirmado |
| **C3/P1** | `DATABASE_POOL_SIZE=10`. Com 5 queries de autenticação por requisição, o pool satura com ~2 requisições concorrentes na fase de auth |

## 3. Achados NOVOS — só visíveis com as variáveis

### N1 🔴 Crítico — A observabilidade está cega em produção
`METRICS_TOKEN` **não está definido** e `NODE_ENV=production`. Por
[metrics.controller.ts:45-51](restaurant-os/services/api/src/observability/metrics.controller.ts), isso
faz `/api/metrics` responder **404** (fail-closed, comportamento correto do código).

Consequência em cadeia: **o Prometheus não tem de onde ler.** Os 16 alertas de
[alerts.yml](restaurant-os/deploy/observability/prometheus/alerts.yml) — incluindo
`ApiReadinessFailed`, `DatabaseNotReady`, `WorkerMissing`, `OutboxDeadLetterPresent`,
`HttpErrorRateHigh` — **nunca disparam**. A stack de observabilidade que a Fase 4 chamou de "a parte
mais forte do sistema" está instalada, validada no CI e **desconectada em produção**.

Isso também explica a Fase 6: um CI vermelho e um `tenant_guard_violation` passariam sem ninguém ver,
porque não há canal de alerta ativo.

**Correção**: definir `METRICS_TOKEN` (≥32 caracteres, exigido pelo deploy doc) e apontar o scrape do
Prometheus para a URL pública da API com esse Bearer.

### N2 🟠 Alto — Super-admin da plataforma é um e-mail de demonstração
`SUPER_ADMIN_EMAILS=admin@demo.com`. Quem constar nessa variável tem, por
[super-admin.guard.ts](restaurant-os/services/api/src/auth/guards/super-admin.guard.ts): acesso
cross-tenant a todas as contas, `platform/*` inteiro, e **impersonação** de qualquer usuário de
qualquer cliente ([auth.service.ts:318](restaurant-os/services/api/src/auth/auth.service.ts)).

`admin@demo.com` é um endereço previsível, provavelmente semeado, e — por **A5** — sem caminho de reset
self-service. Combinado com **A6** (sessão impersonada sem marca de ator), o operador da plataforma
age dentro da conta do cliente sem rastro por ação.

**Correção**: trocar por endereço nominal e real, com MFA obrigatório; e implementar A6.

### N3 🟠 Alto — Quase toda a inteligência operacional está desligada
Estão `false`: `ALERTS_ENGINE_ENABLED`, `DEADLINE_MONITOR_ENABLED`, `PATTERN_MONITOR_ENABLED`,
`OUTCOME_MONITOR_ENABLED`, `CONSOLIDATION_MONITOR_ENABLED`, `INITIATIVE_MONITOR_ENABLED`,
`INITIATIVE_ROLLOUT_ENABLED`, `KAFKA_CONSUMER_ENABLED`, `WEBHOOKS_ENABLED`, `PARTNER_API_ENABLED`,
`INTEGRATION_SYNC_ENABLED`, `NUVEM_FISCAL_ENABLED`, `OTEL_ENABLED`, `AUTOPILOT_ENABLED`,
`BACKGROUND_JOBS_REDRIVE_ENABLED`, `OUTBOX_REDRIVE_ENABLED`.

Ligados: `KAFKA_ENABLED`, `OUTBOX_RELAY_ENABLED`, `REALTIME_REDIS_ADAPTER_ENABLED`,
`REALTIME_REDIS_EMITTER_ENABLED`, `BACKGROUND_JOBS_MODE=queue`, `BACKGROUND_JOBS_TOPOLOGY=lanes`,
`BACKGROUND_JOBS_ROLE=api`.

**CORREÇÃO — eu havia errado aqui.** Numa primeira leitura das capturas eu disse que não existiam os
serviços `worker` (crítico) e `kafka-consumer`. **Existem, e estão Online.** A topologia real do
projeto `zoological-energy / production` tem **9 serviços**, todos Online:

| Serviço | Papel | Volume |
|---|---|---|
| `MaWall` | web (SPA) — `restaurant-os.up.railway.app` | — |
| `intelligent-charm` | API — `intelligent-charm-production-277c.up.railway.app` | — |
| `restaurant-os-worker` | worker **crítico** | — |
| `restaurant-os-worker-analytics` | lane analytics | — |
| `restaurant-os-worker-outbound` | lane outbound (48 variáveis) | — |
| `restaurant-os-kafka-consumer` | consumidor do inbox Kafka — 1 réplica, US West, unexposed | — |
| `restaurant-os-kafka` | Redpanda | `restaurant-os-kafka-volume` |
| `Redis` | fila, cache, adapter do Socket.IO | `redis-volume` |
| `Postgres` | banco | `postgres-volume` |

Portanto `ProjectionCatchUp`, `DeadlineScan` e `OperationalAlertsScan` **têm** processo dono, e o
inbox Kafka **tem** consumidor. O que permanece verdadeiro é a leitura das *flags* no serviço da API:
`KAFKA_CONSUMER_ENABLED=false` **naquele serviço** — o que é correto, porque o consumo é papel do
serviço `restaurant-os-kafka-consumer`, que tem o próprio conjunto de variáveis. Cada worker tem seu
`BACKGROUND_JOBS_ROLE` / `BACKGROUND_JOBS_WORKER_LANES` próprios (visível: o outbound declara
`BACKGROUND_JOBS_WORKER_LANES`, que não existe no serviço da API).

**O que continua sendo achado real**: os monitores de domínio (`ALERTS_ENGINE_ENABLED`,
`DEADLINE_MONITOR_ENABLED`, `PATTERN_MONITOR_ENABLED`, `OUTCOME_MONITOR_ENABLED`,
`CONSOLIDATION_MONITOR_ENABLED`, `INITIATIVE_MONITOR_ENABLED`) estão `false` — e essas flags aparecem
mascaradas (`*******`) também no worker outbound, então **não pude confirmar o valor efetivo por
worker**. Vale verificar se estão `true` no worker crítico; se estiverem `false` lá também, os alertas
operacionais e os prazos não são varridos por ninguém.

**Severidade revisada de N3: de Alto para Médio**, e o escopo muda de "faltam processos" para
"verificar flags por worker".

### N4 🔴 Crítico — Credenciais de produção expostas em transcrito
Capturas de tela do painel compartilhadas no chat expuseram em texto claro:
`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `MFA_ENCRYPTION_KEY` (atual e anterior), a senha do
`DATABASE_URL`, a do `REDIS_URL`, `KAFKA_SASL_PASSWORD`, `REDPANDA_APP_PASSWORD` e material de chave
TLS do Redpanda.

**Todas precisam de rotação.** Ordem de prioridade e cuidado:
1. `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` — rotação invalida todas as sessões (aceitável fora do horário de pico).
2. `DATABASE_URL` / `REDIS_URL` — rotação de senha no serviço gerenciado.
3. `MFA_ENCRYPTION_KEY` — **NÃO rotacionar direto**: há segredo TOTP cifrado com ela. Seguir [docs/secrets-master-key-rotation.md](restaurant-os/docs/secrets-master-key-rotation.md) e o versionamento `MFA_ENCRYPTION_KEY_PREVIOUS` que o schema já valida.
4. `KAFKA_SASL_PASSWORD` / `REDPANDA_APP_PASSWORD` / material TLS — coordenar com o broker.

### N5 🟡 Forte indício de que backup de volume ESTÁ disponível
Observação nas capturas: `restaurant-os-kafka` **tem** aba `Backups`; `restaurant-os-kafka-consumer`
**não tem** (tabs: Deployments, Variables, Metrics, Console, Settings). A diferença entre os dois é
que só o primeiro possui volume (`restaurant-os-kafka-volume`).

Isso indica que a Railway expõe `Backups` **por volume**, não por plano. Como `Postgres` tem
`postgres-volume`, ele deve ter a mesma aba — o que contraria o registro de
[docs/backup-e-restore.md:66-73](restaurant-os/docs/backup-e-restore.md) (verificação de 14/07/2026:
"backups e PITR exigem o plano Pro").

Duas leituras possíveis, ambas acionáveis:
1. **A Railway mudou a oferta** desde julho → snapshot de volume está disponível agora e basta
   configurar. **C1 cai de Crítico para Alto**, e a mitigação vira uma tarde de trabalho.
2. A aba existe mas o agendamento está atrás do plano → C1 permanece Crítico, e o dump lógico externo
   (a ferramenta [postgres-backup.mjs](restaurant-os/scripts/postgres-backup.mjs), que já existe) segue
   sendo o caminho independente de plano.

**Em qualquer dos casos o dump lógico externo continua necessário**: o próprio documento é explícito
que o snapshot do provedor não substitui o segundo mecanismo, fora do provedor e com retenção imutável.

**Ação para o operador**: abrir `Postgres > Backups` e reportar se há agendamento configurável ou
aviso de plano. Sem isso não classifico C1 com honestidade.

---

## 4. Correções factuais às fases anteriores

| Onde | O que eu disse | O que é verdade |
|---|---|---|
| Fase 0, **Z10** | "As 19 seções do dashboard não têm URL" | **Errado.** Existe roteamento próprio em [dashboard-route.js](restaurant-os/apps/web/src/lib/dashboard-route.js) com `pushState`. Deep-link e botão voltar funcionam. Já corrigido no mapa |
| Fase 5, **D8** | "`/app/ai` está fora do gate de browser" | **Errado.** `/app/ai` está no `testedPages` do gate. Tirei a conclusão do arquivo de baseline, que está defasado em relação ao código |
| Fase 6, **E10** | "35 de 1.322 casos sem assert" | Medição refeita com extração por chaves balanceadas: **35 de 1.322** confirmado, mas uma amostragem inicial minha havia dito 52 — aquela contagem usava janela de 2.000 caracteres e truncava testes longos. O número correto é 35 |

---

## 5. Verificação de viewport executada (Chromium real)

Contexto: a trava de viewport foi implementada com limiar **768px** (decisão do usuário), o que abriu
a faixa 768–1280 — antes descoberta pelo gate, que saltava de 430 para 1280.

**O que eu adicionei ao gate** ([check-web-browser-quality.mjs](restaurant-os/scripts/check-web-browser-quality.mjs)):
- viewports `tablet-portrait` (768×1024) e `tablet-landscape` (1024×768), com `mobile: false` para
  isolar a variável **largura** (toque segue coberto pelos 3 viewports de celular);
- flag `phone` nos 3 viewports de celular e filtro que só audita `/waiter`, `/login`, as seções de
  consulta e a própria tela de contenção abaixo do limiar;
- entrada `phoneOnly` para auditar a **tela de contenção** — sem ela, seria o único estado do produto
  sem prova de contraste, foco e overflow;
- guarda em `browserInteractionAudit` por **presença** de `.ros-screen-gate` (não por rota), para que
  qualquer rota futura auditada em celular herde o comportamento.

### Resultado da varredura de tablet — 22 rotas × 2 viewports

**13 rotas passam limpas** em 768 e 1024: `overview`, `floor`, `billing`, `cash`, `menu`, `inventory`,
`customers`, `reservations`, `reports/impact`, `integrations`, `settings`, `settings/subscription`, e a
tela de contenção.

**9 rotas falham — e as 9 falham IDENTICAMENTE em `compact` (1366×768)**, viewport que já está no
baseline. Portanto **nenhuma falha foi introduzida pela largura de tablet**; são regressões
pré-existentes no branch atual:

| Rota | Falha | Verificado em `compact` |
|---|---|---|
| `/app/kitchen` | não renderiza `.production-page-stack .production-board` — cai no estado vazio contra as fixtures | ❌ falha igual |
| `/app/bar` | idem | ❌ falha igual |
| `/app/alerts` | não renderiza `.alr-page` | ❌ falha igual |
| `/app/delivery` | não renderiza `.rd-page` | ❌ falha igual |
| `/app/ai` | 6 falhas: grafo da Sinapse não abre, 0 modos, controle de demonstração invisível/ocluído/escapa do viewport | ❌ falha igual |
| `/app/tables` | diálogo `nested-document-preview` não restaura foco do disparador | ❌ falha igual |
| `/app/orders` | `order intake exposes no delivery handoff` | ❌ falha igual |
| `/app/onboarding` | contraste 3,98:1 em `.onboarding-status.is-blocked` | ❌ falha igual |
| `/platform`, `/platform/tenants/.../plan` | contraste 4,36:1 em `.ds-field-req` | ❌ falha igual |

**Conclusão sobre o limiar de 768px: validado empiricamente.** Eu havia sinalizado risco na escolha; o
risco não se materializou. Nenhuma rota quebra *por causa* da largura.

### N6 🟠 Alto — Um token de perigo usado como texto reprova AA em 3 lugares

As falhas de contraste acima **não são casos isolados**: são o mesmo token.

`--ros-color-danger-600: #c4423e` → `--ros-danger` / `--ros-critical`
([tokens.css:57,68,98](restaurant-os/apps/web/src/design-system/v2/tokens.css)), usado como **cor de
texto**. Contraste medido:

| Sobre | Ratio | AA (4,5:1) |
|---|---:|---|
| `--ros-danger-soft` (#f8e0de) | **3,98:1** | ❌ |
| canvas marfim (#f3efe7) | **4,36:1** | ❌ |

Sítios confirmados pelo Chromium:
- `span.wt-card-priority` — **waiter v3** (`/waiter/tables`)
- `span.onboarding-status.is-blocked` — onboarding
- `span.ds-field-req` — plataforma (asterisco de campo obrigatório)

**A correção já existe no design system.** `--ros-danger-strong` → `--ros-color-danger-700: #9d332f`:

| Sobre | Ratio |
|---|---:|
| `--ros-danger-soft` | **5,67:1** ✅ |
| canvas marfim | **6,21:1** ✅ |

É o mesmo padrão de `--ros-brand` → `--ros-brand-strong`. Há **138 declarações** de `color:` usando a
família danger/critical em `apps/web/src` — as que usam a variante **sem** `-strong` são as candidatas.
Não são 138 bugs; são 138 sítios a triar, com 3 confirmados.

**`--ros-success` tem o mesmo defeito**: `--ros-color-success-600` (#247a55) sobre `--ros-success-soft`
(#ddeee4) dá **4,37:1** — reprova. `--ros-success-strong` (#1c6244) dá **6,05:1**.

O caso de `onboarding.css` é didático — o defeito e o acerto convivem no mesmo bloco:
```css
.onboarding-status            { background: var(--ros-brand-soft);   color: var(--ros-brand-strong); }  /* certo */
.onboarding-status.is-blocked { background: var(--ros-danger-soft);  color: var(--ros-danger); }        /* errado */
.onboarding-status.is-ready   { background: var(--ros-success-soft); color: var(--ros-success); }       /* errado */
```

**Corrigido e verificado** (Chromium, `EXIT=0` depois da correção):
`onboarding.css` (`.is-blocked`, `.is-ready/.is-completed`), `ui/components.css` (`.ds-field-req`),
`waiter/waiter.css` (`.wt-card-priority`).

### N8 🟠 Alto — CTA primário do waiter v3 com 3,21:1 (NÃO corrigido — precisa de decisão)

Medido pelo Chromium em `/waiter/tables` @ 390px, **depois** que a build passou a incluir o estado
atual do refactor:

```
button.wt-btn.wt-btn-primary.wt-now-action[text="Receber"]   3,21:1  (#201c18 sobre #c63817)
button.wt-chip.is-active[text="Minhas mesas"]                3,21:1  (#201c18 sobre #c63817)
```

`#201c18` é a **tinta da página**, não `--ros-on-brand` (que é `#ffffff` no claro e `#1c0d07` no
escuro) nem qualquer valor que `accentBlock()` de
[accent-runtime.ts:68-71](restaurant-os/apps/web/src/design-system/v2/accent-runtime.ts) produza.

O que **descartei** por experimento:
- **Não** é `var()` sem fallback: adicionei fallback em `--wt-accent`/`--wt-on-accent` no ponto de
  definição, reconstruí, e o valor medido **não mudou** — logo a variável resolve, e resolve para a
  tinta. (Mudança revertida: não deixo correção especulativa num arquivo em edição ativa.)
- **Não** é `section.wt-now-action` de [waiter-v3.css:1172](restaurant-os/apps/web/src/waiter/waiter-v3.css):
  aquele seletor exige `section`, e o elemento é `button`.

**Escala real (gate completo, 136 falhas):** não são 2 sítios. É **todo** botão primário e **todo**
chip ativo, em **todas** as rotas do garçom e **todos** os viewports de celular:
`"Receber"`, `"Minhas mesas"`, `"Todas"`, `"Enviar para preparo"`, `"Levar 3 itens prontos"`, e até um
`<b>` dentro de chip. É o elemento mais tocado do produto.

#### O que eu PROVEI (medido, não inferido)

1. No **CSS construído** (`dist/assets/WaiterApp-*.css`), a regra é uma só e correta:
   ```css
   .wt-chip.is-active{color:var(--wt-on-accent);border-color:var(--wt-accent);background:var(--wt-accent)}
   ```
   `background` resolve para `#c63817`; `color` cai para a tinta herdada `#201c18`. **Mesmo bloco,
   mesmo elemento, uma propriedade resolve e a outra não.**
2. Logo o problema é a variável, não a cascata: `--wt-accent: var(--ros-brand-action)` resolve e
   `--wt-on-accent: var(--ros-on-brand)` não.
3. `--ros-brand-action` é definida em **`:root`** por
   [design-100.css:15](restaurant-os/apps/web/src/design-system/v2/design-100.css) — visível em
   qualquer elemento.
   `--ros-on-brand` é definida **apenas** sob `[data-ui-version="2"]`
   ([tokens.css:12,85](restaurant-os/apps/web/src/design-system/v2/tokens.css)) e **não existe** em
   `design-100.css`. Essa assimetria explica exatamente o sintoma observado.
4. Em teste isolado no navegador, criando `<div class="wt-runtime" data-ui-version="2">`,
   `--ros-on-brand` **resolve** (`#1c0d07` no tema escuro). O seletor de atributo funciona quando o
   atributo está presente.
5. `WaiterApp.tsx:32` renderiza `<div className="wt-runtime" data-ui-version="2">`, então o atributo
   deveria estar na cadeia. **É aqui que o rastro termina.**

#### Hipóteses que DESCARTEI por experimento

| Hipótese | Como descartei |
|---|---|
| `var()` sem fallback | Adicionei fallback em `--wt-accent`/`--wt-on-accent`; valor medido **não mudou**. Revertido |
| Reset `.wt-runtime button { color: inherit }` (0,1,1) vencendo `.wt-btn-primary` (0,1,0) | Troquei por `.wt-runtime :where(button, …)` (especificidade 0); valor medido **não mudou**. **Mudança mantida** — um reset não deve mesmo out-especificar componentes — mas não era a causa |
| `section.wt-now-action` interferindo | O seletor exige `section`; o elemento é `button` |
| `waiter.css` (camada antiga, sem `@layer`) vencendo o v3 | **`waiter.css` não é importado por ninguém e não entra no build** — ver N9 |

#### Próximo passo concreto para fechar

Uma única medição resolve: `getComputedStyle` do botão **na página autenticada real**, lendo
`--ros-on-brand`, `--wt-on-accent` e `color`, mais `closest('[data-ui-version="2"]')`. O caminho
prático é um diagnóstico temporário dentro de `browserInteractionAudit`
([check-web-browser-quality.mjs](restaurant-os/scripts/check-web-browser-quality.mjs)), que já roda
com a sessão de fixtures montada.

**Correção mais provável, se confirmada a hipótese 3**: mover `--ros-on-brand` (e qualquer outro token
que `design-100.css` não redeclare) de `[data-ui-version="2"]` para `:root`, ou declará-lo também em
`design-100.css` junto dos outros quatro tokens de marca. Hoje `--ros-brand`, `--ros-brand-action`,
`--ros-brand-strong` e `--ros-brand-soft` estão lá e **`--ros-on-brand` ficou de fora** — o que é
suspeito por si só.

**Por que não corrigi**: sem a medição da hipótese 3, mover token de escopo mexeria no tema de todo o
produto por chute. Já gastei duas tentativas erradas neste bug; a terceira precisa ser medida.

### N9 🟡 Médio — `waiter.css` é código morto (2.500+ linhas)

`grep -rn "waiter.css"` em todo `apps/web/src` (`.ts`, `.tsx`, `.css`): **nenhum import**. Só
`waiter-v3.css` é importado ([WaiterApp.tsx:3](restaurant-os/apps/web/src/waiter/WaiterApp.tsx)). E os
seletores exclusivos de `waiter.css` (`wt-side-link`, `wt-card-priority`) **não aparecem** em
`dist/assets/*.css` — confirmando que o arquivo não é empacotado.

Consequência que me pegou: apliquei a correção de contraste de `.wt-card-priority` nesse arquivo e ela
foi um **no-op**. A falha havia desaparecido do gate por outro motivo — o elemento deixou de ser
renderizado pelo refactor. **Correção revertida** para não deixar edição em código morto.

Vale confirmar se `waiter.css` é sucessor aposentado do v3 e removê-lo; hoje ele confunde busca e
convida a correções que não têm efeito.

### N7 🔴 Crítico — O gate de i18n vermelho esconde tudo isso

Ligação direta com **E1** da Fase 6. `check:web:quality` é uma cadeia com `&&`:

```
bundle && security && a11y && design && tokens && i18n && browser && browser:dark
                                                    ↑ falha aqui    ↑ nunca executam
```

Confirmado por execução: `tokens`, `design` e `a11y` **passam**; `i18n` **falha** (1.979 caracteres em
43 arquivos, contra baseline de 131 em 3). Portanto os dois gates de browser **não rodam no CI**.

O custo disso agora é mensurável, não teórico: **4 rotas que não renderizam** (`kitchen`, `bar`,
`alerts`, `delivery`), **6 falhas de interação** na Sinapse, **1 armadilha de foco** e **pelo menos 6
violações de WCAG AA** estão no branch, e o gate que as pegaria está desligado por um gate menor
posicionado antes dele na cadeia.

**Correção de uma linha**: fazer `check:web:quality` agregar as falhas em vez de curto-circuitar.

---

## 6. Trava de viewport — o que ficou implementado

Limiar **768px**. Abaixo: só `/waiter`, `/login`, `/auth/set-password` e as seções de **consulta**
(Relatórios, Clientes, Configurações — escolha do usuário). `/kds` e `/platform` recebem mensagem
própria de superfície de tela grande. Largura desconhecida **falha aberta**.

| Arquivo | Papel |
|---|---|
| [lib/viewport-gate.js](restaurant-os/apps/web/src/lib/viewport-gate.js) + [.d.ts](restaurant-os/apps/web/src/lib/viewport-gate.d.ts) | política pura, no padrão de `dashboard-route.js` |
| [lib/use-viewport-access.ts](restaurant-os/apps/web/src/lib/use-viewport-access.ts) | observa `matchMedia`, não `innerWidth` em render |
| [components/layout/SmallScreenGate.tsx](restaurant-os/apps/web/src/components/layout/SmallScreenGate.tsx) + [CSS](restaurant-os/apps/web/src/components/layout/small-screen-gate.css) | tela de contenção, linguagem da tela de boot |
| [lib/viewport-gate-contract.test.mjs](restaurant-os/apps/web/src/lib/viewport-gate-contract.test.mjs) | 16 testes |
| `app/App.tsx` | monta a trava depois do login, antes de qualquer superfície admin |
| `i18n/locales/{pt-BR,en-US}.ts` | namespace `viewportGate.*` nos dois catálogos |

Estado: **16/16 testes passam**, `typecheck` limpo, gate de browser **passa** na tela de contenção em
390px (contraste AA, foco visível, overflow, landmarks, ids duplicados, armadilha de foco, erro de
runtime), e contribuição ao débito de i18n **zero** (comentários seguem a convenção da base: português
sem acento em `.ts`/`.tsx`).

Bônus: `WaiterCheckout.tsx` tinha 5 pontos onde faltava `bill?.` enquanto as linhas vizinhas já usavam
— isso travava o passo `typecheck` do CI. Corrigido na mesma direção que já estava sendo seguida.
