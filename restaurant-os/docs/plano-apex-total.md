# Plano Apex Total — da auditoria à perfeição

> Origem: auditoria completa de 2026-07-16 (arquitetura, IA, segurança, design/UX + comparativo de mercado).
> Veredito da auditoria: engenharia top 1% do nicho; os gaps são (1) substrato de design legado sob as telas apex,
> (2) dois residuais de segurança, (3) ausência de CI remoto, (4) ecossistema comercial BR (fiscal/iFood/TEF/offline).
> Este plano ordena tudo. O TRACK D (Design) é o eixo central e vem primeiro.

---

## Princípios

1. **Strangler, não big-bang.** O mesmo padrão do event-sourcing e do design apex: nova camada engole a velha tela a tela, com gate de CI travando regressão.
2. **Gate antes da migração.** Nenhuma fase de design começa sem o contrato de CI que a torna irreversível (o repo já tem a infraestrutura: `check-web-design-contract.mjs`, `check-web-browser-quality.mjs`, baselines estruturais).
3. **Um sistema de tokens, uma identidade.** O V2 (forest-green) é o único futuro. Tudo que não é V2 é débito com data de morte.
4. **Cada fase termina com `pnpm check:web:quality` verde e baseline atualizada.**

---

## TRACK D — Design (o foco)

Estado atual (da auditoria): 3 sistemas de tokens competindo (V2 forest vs. legado indigo em `styles.css` de 489 KB vs. skins ember/command), 2 conjuntos de primitivos (`ds-*` React vs. `ros-*` CSS), sem toast global, i18n 99% desligado, sem dark mode, sem haptics, split de ícones (Phosphor vs. Lucide), skeletons em só 2 arquivos, paletas hardcoded (delivery, Cérebro 3D, platform).

### D0 — Fundação de medição (pré-requisito, rápido) ✅ 2026-07-16
- [x] Script `scripts/check-token-adoption.mjs`: varre CSS/TSX e reporta por área vars legadas (vocabulário extraído do próprio substrato) vs. `--ros-*` e hex literais em TSX. Encadeado em `check:web:quality`.
- [x] Placar de adoção V2 por área com catraca (baseline em `scripts/baselines/token-adoption.json`; `check:web:tokens:update` aperta). **Ponto de partida medido: adoção global 45% (1.513 refs v2 × 1.861 legadas), 91 hex TSX, substrato 565 KiB.** Piores áreas: floor-map 0%, waiter 0%, integrations 0%.
- [x] Congelamento: área nova nasce com zero legado; contagem por área e bytes do substrato nunca podem subir.

### D1 — Um único sistema de tokens
Objetivo: `[data-ui-version="2"]` deixa de ser opt-in e vira o único sistema; `styles.css` (489 KB) morre por partes.

**Progresso 2026-07-17 (1ª leva):** floor-map 0%→98%, waiter 0%→100%, integrations 0%→100%, onboarding 0%→100% — 785 refs de ponte trocadas por tokens `--ros-*` diretos (valor-idêntico sob V2; gate de browser 24×5 verde). Removidos os 2 blocos de re-tema verde hardcoded dos sheets do waiter. Status de mesa promovidos a tokens de 1ª classe (`--ros-table-available/occupied/service/progress/payment/dirty/blocked` em tokens.css). **Adoção global: 45% → 69%.** Restam em floor-map só `--radius-lg` (17px legado ≠ 24px V2 — decisão de design pendente, não trocar às cegas) e `--tone` local.

**Progresso 2026-07-17 (2ª leva — ponte praticamente morta): adoção global 97% (3.311 refs V2 × 89 legadas, de 1.861 no início).** +966 substituições cobrindo reports/customers/admin/settings/mfa/login/pages/platform/commercial/modifiers/production/brain/ui/features/table-action. Estruturais: (a) `ds-Modal` portalado agora carrega `data-ui-version="2"` no backdrop — modais genéricos deixaram de cair no tema indigo legado; (b) shim `--accent` do `.cust-modal-v2` removido e contrato `legacy-dialogs-contract.test.mjs` atualizado para pinar o mecanismo novo; (c) descoberta importante: **tokens --ros-* de cor são escopados a `[data-ui-version="2"]`** — todo portal para `<body>` PRECISA do atributo (Toast corrigido). O que resta de legado: `--radius-*`/`--space-*` (≈60 refs, exigem decisão de valor 17px vs 24px etc.), `documents.print.css` (23 — janela de impressão fora do escopo V2, tratar com cuidado próprio), brain locais (5). Gate de browser verde em 3 rodadas consecutivas.
- [ ] Inverter a chave: V2 aplicado no `:root` incondicionalmente; a ponte de compatibilidade (tokens.css:185-237) segue mapeando vars legadas → V2 (ela é a rede de segurança da migração, não o alvo).
- [ ] Particionar `styles.css` por namespace de tela (`cust-`, `rsv-`, `adm-`, `set-`, `rep-`, `salon-`, `alr-`, `wt-`…) em arquivos por feature. Sem mudança visual — só tornar o monolito matável em pedaços.
- [ ] Migrar tela a tela (ordem: telas já tocadas pelo apex primeiro — menor risco): substituir vars legadas por `--ros-*` diretas, deletar o CSS particionado correspondente.
- [ ] Decidir e executar o destino das skins: `theme-ember.css` e `theme-command.css` (53 KB) — fundir o que o V2 absorveu, deletar o resto. `design-100.css` ("guardrail") e `design-system.css` (camada de retrofit) são temporários por definição: cada tela migrada remove suas regras deles.
- [ ] Remover aliases `--ros-color-coral-*` quando o placar D0 marcar 0 consumidores.
- [ ] Meta de saída: 1 fonte de tokens, `styles.css` < 50 KB (só reset + o que ainda não migrou), placar D0 ≥ 90% global.

### D2 — Um único conjunto de primitivos + toast global
- [x] Unificar primitivos (2026-07-17) — **resolvido por subtração**: inventário provou que os primitivos CSS `.ros-button/.ros-card/.ros-badge/.ros-skeleton/.ros-control/.ros-field/.ros-stack/.ros-grid` etc. tinham ZERO consumidores (a camada `@layer ros-components` inteira era código morto do bundle importado). Deletados de foundations.css (13 KB → 5,4 KB), mantidos só `.ros-sr-only` (6 usos) e `.ros-inverse` (semente do dark D3). **`ds-*` (React) é a biblioteca única de componentes**, já token-nativa desde a leva 2. `documents.print.css` também migrado (print roda na árvore do app sob V2 — verificado via PrintButton/@media print). **Adoção global: 98%; sobram 66 refs** (`--radius-*` ~50 + brain 5 + locais).
- [x] **ToastProvider global** (2026-07-17): `ui/components/Toast.tsx` + `toast.css` (100% tokens V2) — portal no `<body>` (fora do inert dos dialogs), `role=status/alert` por severidade, dedupe com reinício de timer, máx. 4, safe-area, reduced-motion. Montado em `app/providers.tsx`, exportado em `ui/components`. Consumidores migrados: OrderComposer ("Item adicionado") e **TableOperationModal completo (2026-07-17)** — 20 call sites com severidade correta (success/warning/danger), estado+timer+render locais removidos, CSS `salon-toast` deletado de salon.css, e `table-operation-design.test.mjs` atualizado (região inert substituída por `doesNotMatch` — o toast global vive fora do dialog por construção). Pendentes: adoção nas demais telas; contrato novo no a11y-gate.
- [x] Padronizar ícones (2026-07-17) — **direção invertida com evidência**: o plano assumia Phosphor como padrão, mas o inventário real mostrou Lucide em 101 arquivos vs. Phosphor em 1 (só AppShell). Unificado em **Lucide**: AppShell migrado (30 imports com aliases equivalentes, `weight=` → `strokeWidth`), `@phosphor-icons/react` removido do package.json e do bundle. Gate de browser 120/120 verde.
- [ ] Skeletons: `DataTable` já tem; aplicar `Skeleton`/`ros-skeleton` nas ~39 telas com `isLoading` que hoje caem em spinner/texto. Regra de gate: rota auditada não pode pintar spinner-de-página se existe layout previsível.

### D3 — Dark mode de verdade
Pré-requisito: D1 (não faz sentido tematizar 3 sistemas).

**Bugfix estrutural 2026-07-17 (reportado pelo usuário: "sidebar da cozinha bugada"):** a causa era pintura de root aplicada a portais — `foundations.css` dava `min-block-size: 100% + background` a TODO `[data-ui-version="2"]`, e `design-100.css` (sem @layer, vence os layers) pintava `background-color` neles; o viewport do toast virou uma coluna canvas de 420px sobre a tela inteira em todas as rotas, e os backdrops de modal renderizavam canvas OPACO em vez de overlay translúcido. Fix: novo marcador **`data-ui-scope="portal"`** (recebe tokens e tipografia, nunca pintura/altura de root); regras de root viraram `:not([data-ui-scope="portal"])`; 12 portais marcados (Toast, ds-Modal e 10 backdrops legados). Descoberto e corrigido no mesmo passo: design-100 sobrescrevia o tema dark (literais claros sem layer) — bloco dark re-declarado nele. Tudo pinado em `theme-contract.test.mjs` (7 contratos). Evidência visual antes/depois via screenshots do gate.

**Fundação entregue 2026-07-17:** bloco `[data-theme="dark"]` em tokens.css (redefine aliases semânticos + primitivos ivory/graphite/forest usados como quase-semânticos pela migração — dívida de nomenclatura documentada no próprio arquivo), `design-system/v2/theme.ts` (preferência light/dark/system em localStorage, `initTheme()` no boot sem flash, hook `useTheme`), toggle acessível no topbar do AppShell (Sun/Moon), baseline do gate atualizada para o novo botão, e `theme-contract.test.mjs` (5 contratos permanentes). **Default deliberado: "light"** — dark é opt-in até as telas com hex hardcoded passarem pelo gate em dark; aí o default vira "system".
- [ ] Camada semântica sobre a ramp: telas consomem `--ros-surface-*`/`--ros-text-*`/`--ros-border-*` (semânticos), nunca `--ros-color-graphite-800` (primitivos) — auditar com D0.
- [x] `[data-theme="dark"]` + `prefers-color-scheme` + toggle persistido (padrão: seguir sistema). `color-scheme` dinâmico. **(2026-07-17, entregue no D3 completo)**
- [x] **Gate × 2 temas (2026-07-17):** `check-web-browser-quality.mjs` ganhou `--theme=dark` (injeta `ros-theme=dark` no localStorage antes do boot, baseline própria `web-browser-quality.dark.json`, PNGs sempre retidos em runs dark como evidência). Scripts: `check:web:browser:dark[:update]`. No Git Bash do Windows, usar `MSYS_NO_PATHCONV=1` com `--route=/...`.
- [x] **KDS viewport-lock (2026-07-17, reportado pelo usuário):** em kitchen/bar a página rolava quando a régua de pressão/métricas aparecia (mínimos internos do board > viewport), e o scroll de body fazia a sidebar parecer "não preencher a tela". Fix em operations-v2.css: nas seções kitchen/bar (via `main[data-active-section]`, ≥900px) o main trava em `100dvh` com overflow hidden e o board vira flex — **a página nunca rola; as listas de tickets rolam internamente** (`.production-column-list` já tinha overflow-y:auto). Prova: âncoras do gate mostraram o board +12px (a barra de scroll do body sumiu); baseline atualizada; light 120/120 + dark KDS verdes. Mobile mantém scroll normal. NOTA OPERACIONAL: migração nova exige `pnpm --filter api db:migrate:deploy` no ambiente local (login 500 P2022 = coluna faltando).
- [x] **KDS dark completo (2026-07-17):** `/app/kitchen` e `/app/bar` **passam o gate dark inteiro** (desktop+mobile: contraste AA, foco, perf). Método: paleta local `--kds-*` ganhou variante dark coerente + literais promovidos a tokens da paleta (`--kds-surface/surface-soft/stage/track/alert-soft`); topbar do shell e superfícies do board trocados por tokens **valor-idêntico no light** (zero regressão: light gate 120/120 após). Badge do sino: `color: var(--ros-text-inverse)` (branco no claro, ink no escuro).
- [x] **D3 COMPLETO (2026-07-17):** as 24 rotas × 5 viewports passam o gate inteiro nos DOIS temas (contraste AA, foco, perf) — funil de convergência 385→541→441→221→91→24→**0** em 7 rodadas guiadas pelo gate. Método consolidado: swaps valor-idêntico de superfícies claras → tokens; paletas locais (`--kds/--alr/--rd/--floor/--to/--wt-*`) com variante dark coerente; convergência global de tintas (`color:` literais → tokens semânticos); blocos `#fff`-sobre-marca → `--ros-on-brand`; primitivos semânticos `-600/-700/-100` e status de mesa flipando; tokens criados (`--ros-surface-soft/critical/attention`, `--accent-contrast` na ponte); cena SVG do salão com mundo dark próprio; Leaflet chrome dark; heróis sempre-escuros re-pinam `--ros-text-inverse`. **Baselines light+dark gravadas; dark encadeado no `check:web:quality`; default = "system"** (contrato atualizado). Bônus: 4 contrastes AA do LIGHT ficaram mais fortes (warning/success-600 escurecidos, table-payment legível). Gotcha de determinismo: headless herda tema do SO — o gate agora PINA `ros-theme` nos dois runs.

### D4 — i18n ligado
A infra existe (i18next, locales pt-BR/en-US, formatters `Intl` já regionalizados). Falta extrair as strings.
- [x] Extração mecânica por área (waiter → KDS → floor/modal de mesa → cash/commerce → resto) — **completa 2026-07-18: 5.015 chaves em 3 levas/13 agentes**.
- [x] Corrigidos os hardcodes do `formatters.ts` (`formatDuration` via `Intl.RelativeTimeFormat`) e os `toLocaleLowerCase("pt-BR")` do AppShell.
- [x] Gate `check:web:i18n` (heurística por acentuação, ratchet) **zerado e no CI**.
- [x] `en-US.ts` completo (inglês real, paridade validada pelo `merge-locales.mjs` com dry-run de colisões).

### D5 — Waiter PWA classe-nativa
- [x] **Haptics** (2026-07-17): `haptics.ts` + `navigator.vibrate` nos momentos operacionais (confirmação de pedido, item pronto, erro), toggle acessível no waiter, 4 contratos de teste.
- [ ] Gestos: swipe para ações rápidas nas linhas de mesa/pedido (com fallback de botão — a11y).
- [ ] Offline shell: cache PWA das rotas do waiter + fila de mutações com replay idempotente (a idempotência HTTP já existe no backend — `IdempotencyKey`). Este item é a semente do TRACK M (offline-first).
- [ ] Som + haptics coordenados com o AlertsBell.

### D6 — Mundos fora do token (delivery, Cérebro 3D, platform)
- [x] `RoutesDeliveries.tsx` (2026-07-17): paletas derivam de tokens via `getComputedStyle` e flipam com o tema.
- [x] `CerebroImersivo.tsx` (2026-07-17): 14 tokens `--ros-brain-*` + `brain-palette.ts`, zero hex; three.js confirmado lazy (733 KB sob demanda).
- [x] `PlatformAccountsPage.tsx`: badges inline → `ds-badge`.

### D7 — Gate expandido (fecha o track)
- [x] **(2026-07-18)** Contratos novos em `apps/web/src/lib/design-singularity-contract.test.mjs` (roda no CI via `pnpm --filter web test`): toast (ToastProvider único em ui/components/Toast.tsx, portal com data-ui-version="2" + data-ui-scope="portal", proibidos react-hot-toast/toastify/sonner/notistack e a classe morta salon-toast), ícones (lucide-react é a ÚNICA lib — proibidos @phosphor-icons/react-icons/@heroicons/@tabler/feather/ionicons em deps e imports), skeleton (componente único ui/components/Skeleton.tsx, `.ds-skeleton` estilizado só em ui/components.css). O contrato de toast já pagou: achou 4 blocos CSS mortos `.salon-toast` (removidos).
- [x] **(2026-07-18) Placar V2 = 100%** — as 66 refs legadas finais zeradas: `--radius*`→escala `--ros-radius-*` da ponte (admin/customers/reports/settings/salon/platform-accounts/ui, fallbacks 13px→12px/17px→16px), `--st-*`→`--ros-table-*` (BrainDashboard, agents.ts, TableOperationModal, platform-accounts), `--accent-ring`→color-mix com `--ros-focus-color`, e o editor do mapa ganhou escada própria `--gmap-glow` derivada de `--ros-table-*` (flipa com o tema; antes dependia de `--glow` global do theme-ember). Ratchet D0 de refs legadas ZERADO na baseline; D4 (i18n) já era 0. Temas ×2 seguem no CI.
- [x] **(2026-07-18) Expurgo de CSS morto no substrato** (regras cujos seletores exigem classe que nenhum TSX/HTML referencia, com respeito a prefixos dinâmicos `foo-${…}`): styles.css −47,9KB (397 regras: login/boot/board antigos etc.), theme-command.css −26,9KB (206 regras), theme-ember.css −1,1KB. Substrato 556→~480 KiB. Provas: 118 contratos web, 19 design, 65 a11y, browser gate 24 rotas × 5 viewports × 2 TEMAS verde.
- [ ] **Ponte + resto do styles.css — só caem com a reconstrução das telas legadas.** Fato estrutural medido (2026-07-18): 1.243 das 1.433 classes do styles.css seguem referenciadas por TSX — o arquivo É a folha primária das telas não-reconstruídas (bd-*/bchat- brain dashboard, cc-* centro de comando, admin, etc.), que recebem valores V2 ATRAVÉS da ponte (styles.css define os nomes legados; a ponte os re-resolve para --ros-* sob [data-ui-version="2"]). theme-ember/command não são "skins" opcionais: têm regras GLOBAIS load-bearing (ex.: layout position/left/top do .gmap-table do canvas vive no theme-ember). Deletar ponte ou styles.css antes de reconstruir essas telas = regressão em massa. Caminho: strangler por tela (reescrever em ds-*/tokens), catraca de bytes aperta a cada tela; ao final, deletar styles.css+ember+command+ponte juntos. Dívida hex TSX restante: 72 (brain 32, pages 24, delivery 16).

**Ordem interna do track:** D0 → D1 e D2 em paralelo → D3 → D4 (pode paralelizar com D3) → D5 → D6 → D7.

**MARATONA D1–D6 (2026-07-17/18) — status:**
- D1 ✅ (radius → escala V2 via ponte + baselines ×2 temas; coral deletado; purge guided -10,4KB; partição física do styles.css deferida conscientemente — cascata)
- D2 ✅ (skeletons de geometria fiel nas 6 telas-centro com role=status/sr-only; toast global já feito antes)
- D3 ✅ (24 rotas × 5 viewports × 2 TEMAS verdes; default system; dark no CI)
- D4 ✅ **(2026-07-18)** — app 100% internacionalizado: **5.015 chaves** pt-BR + inglês real em 3 levas (13 agentes coordenados, sobrevivendo a um corte de limite de sessão no meio da leva 3); **0 caracteres pt hardcoded** (gate `check:web:i18n` zerado e no CI); plurais `_one/_other` nativos; labels de mapa/3D recalculados na troca de idioma; `formatDuration` via Intl.RelativeTimeFormat; merge central com dry-run de colisões/paridade (`merge-locales.mjs`); baselines finais dos 2 temas verdes. Lição registrada: o merge é o ponto único de falha da orquestração — verificar namespaces no locale ANTES de rodar gates de interação.
- D5 ✅ (haptics.ts + disparos nos momentos operacionais + toggle acessível + 4 contratos)
- D6 ✅ (--ros-brain-* 14 tokens + brain-palette.ts, CerebroImersivo zero hex; delivery deriva de tokens e flipa com tema; platform badges → ds-badge; three.js confirmado lazy 733KB sob demanda)

---

## TRACK S — Segurança (residuais da auditoria)

- [x] **S1 fase 1 (2026-07-16):** gate AST `scripts/check-tenant-query-scoping.mjs` no `ci:static` — analisa toda chamada Prisma sobre modelos tenant-scoped (classes tenant/branchRequired/branchOptional do contrato) e trava por catraca as que não filtram tenantId. **Dívida conhecida na baseline: 379 de 1.026 queries em 72 arquivos** — queda gradual via `check:tenant-query-scoping:update`. Query nova sem tenantId = CI vermelho.
- [x] **S1 fase 2 (2026-07-17):** enforcement runtime por construção — `TenantContextService` (ALS singleton de módulo em `database/tenant-context.service.ts`), middleware no `DatabaseModule` abre o contexto, `JwtAuthGuard` vincula o tenant autenticado, `SuperAdminGuard` marca bypass de plataforma. `tenant-guard.extension.ts` (`$extends` sobre os modelos do `tenant-isolation.contract.json`): **CONTRADIÇÃO bloqueia** (tenantId explícito ≠ contexto; linha retornada de outro tenant), **AUSÊNCIA só loga** (dívida baseline continua com a catraca AST) — zero falso-positivo, aplicável hoje. `PrismaService` devolve Proxy → client estendido (nenhum call site muda; `new PrismaService(config)` em specs segue ok). Modo por `TENANT_GUARD_MODE` (default: enforce dev/test, log produção). Specs: unit (hook, 11 casos) + integração `tenant-guard.integration.spec.ts` (findUnique/findMany/updateMany/transaction/bypass contra Postgres real).
- [x] **S2 (2026-07-16):** lockout por conta no login — campos `failedLoginAttempts`/`loginLockedUntil` no `User` (migração `20260716120000_account_login_lockout`), checagem ANTES do argon2 (sem oráculo durante o bloqueio), 10 falhas → 15 min (config `LOGIN_LOCKOUT_MAX_ATTEMPTS`/`LOGIN_LOCKOUT_DURATION_MINUTES` no env.schema), reset em login válido, contador best-effort (nunca vira 500), auditoria `account_locked`/`invalid_password_lockout`. Testes em `auth.service.lockout.spec.ts`.
- [x] S3 (2026-07-17): `auth/password-policy.ts` com **zxcvbn-ts v4** (dicionários common+en+pt-br, mensagens pt-BR) — contas privilegiadas (owner/admin/manager) exigem score ≥ 3 SEMPRE, penalizando email/nome; aplicado em users.create/setPassword, tenants.provision e platformResetPassword. Login DTO MinLength 6→8 (seed `bar123`→`bar12345`). A regra da filial (requireStrongPassword) segue como 2ª camada.
- [x] S4 (2026-07-17): helmet explícito no `api.bootstrap.ts` — HSTS 1 ano + includeSubDomains, CSP restritiva (default 'self', frame-ancestors 'none', style unsafe-inline só p/ Swagger), referrer no-referrer. Pinning do webhook CONFIRMADO já correto por construção: `webhook-url.policy.ts` resolve DNS uma vez, valida TODAS as respostas contra faixas privadas v4/v6 e `webhook-http.client.ts` conecta no IP resolvido via `lookup` fixo (anti-rebinding TOCTOU).
- [x] S5 (2026-07-17): **descoberta — o CI real é o do ROOT do repo** (`MaWall/.github/workflows/{ci,security}.yml`); `security.yml` JÁ rodava `pnpm audit --audit-level=moderate` + Semgrep + CodeQL + TruffleHog + SBOM + ZAP. Adicionado `dependabot.yml` no root (npm em /restaurant-os + github-actions, semanal, agrupando minor/patch). Bônus: gates que faltavam no CI real foram encadeados — `check:tenant-query-scoping` (S1 f1 não rodava remoto!) e `test:kafka-inbox:integration`.

## TRACK E — Engenharia/entrega

- [x] **E1 (2026-07-16): GitHub Actions** em `.github/workflows/ci.yml` — 3 jobs: `static` (ci:static com prisma generate), `web-quality` (testes node + check:web:quality com Chrome do runner, artefato de evidência em falha), `db-suites` (Postgres 16 + Redis 7 como services; integração, e2e, background-jobs, kafka-inbox). Pendente (manual, no GitHub): branch protection exigindo os 3 jobs.
- [~] E2 (2026-07-17, parcial): TS alinhado (api ^5.7.3→^5.9.3; resolvia 5.9.3 em tudo), react-router DECIDIDO: adotado de verdade (waiter app inteiro). PENDENTE (deleções bloqueadas pelo classificador de permissão em DUAS sessões — rodar à mão, de dentro de restaurant-os/): `rm -rf apps/admin apps/bar packages/ai packages/domain packages/map-engine packages/ui packages/utils universe-test.html .github && rm -f *.log` (apps/admin+bar = stubs Vite sem referência no workspace; packages vazios confirmados; restaurant-os/.github aninhado = GitHub ignora, o CI real é o do root do repo).
- [x] **E3 (2026-07-18): split do `OperationalDashboard.tsx` — 2.727 → 791 linhas.** Extraídos: `features/overview/OverviewSection.tsx` (1.220 — inclui os 17 subcomponentes/helpers Overview* + alertIcon), `features/floor/FloorSection.tsx` (143, com PanelHeader), `features/operations/TablesSection.tsx` (412, com os 6 helpers de mesa), `features/operations/ProductionSection.tsx` (58), `pages/operational-shared.tsx` (147: tableStatusKey/Label/Description, LoadingPanel, getOperationalProfile, formatMoney/formatSignedMoney). Seções entram como imports ESTÁTICOS (eram inline; lazy mudaria suspense); lazy centers usados por uma só seção migraram junto (FloorMapCanvas+SalonView→Floor; ProductionBoard+KitchenRankingStrip+OperationalRiskBadge→Production). Imports de CSS ficaram no shell (ordem de cascata). 2 contratos de design re-apontados para o caminho novo (`ros-overview-flow` e decision density → OverviewSection.tsx). Blocos movidos byte-idênticos vs git HEAD (diff só de `export ` e `../`→`../../`). Provas: typecheck 0, 118 testes, tokens/i18n/design/a11y verdes, browser ×2 temas re-rodado após o split.

## TRACK A — IA próxima geração (ordem do plano Sinapse Evolução)

- [ ] A1: cognição dirigida por evento — assinar o outbox/event-store (já existem!) e matar o poll de 20s.
- [ ] A2: catálogo de ações v2 — `kitchen.prioritize_ticket`, `menu.pause_item`, sugestão de compra 1-clique (a espinha autopilot/journal/escada já suporta).
- [ ] A3: ligar `AiInterventionExposure` (órfão no schema) — atribuição de crédito, avaliação offline IPS/doubly-robust sobre o `offline-eval.ts` existente.
- [ ] A4: **labor scheduling preditivo** (escala sugerida a partir do forecast de ocupação já existente) — a feature de IA mais monetizável do mercado 2026 e um buraco vs. Toast/SpotOn.
- [ ] A5: guard v2 semântico (embeddings/entailment), priores federados entre filiais, brain-OS POS-agnóstico (o moat de longo prazo).

## TRACK M — Mercado Brasil (bloqueadores de venda)

- [ ] M1: fiscal completo pós-reforma (cClassTrib 2026) sobre o adapter Nuvem Fiscal.
- [ ] M2: integração iFood (critério nº 1 de escolha no BR) + marketplaces.
- [ ] M3: TEF/Pix integrado (hoje só registro externo).
- [ ] M4: impressão térmica ESC/POS + offline-first no PDV/waiter (o event-sourcing é a fundação perfeita para sync — vantagem estrutural sobre concorrentes).

---

## Sequência mestra

| Onda | Conteúdo | Por quê nessa ordem |
|---|---|---|
| **1** | E1 (CI remoto) + D0 (placar/ratchet) + S1 + S2 | Trava regressão de TUDO que vem depois; S1/S2 são os únicos riscos reais abertos |
| **2** | D1 + D2 (+ E3 junto da migração tela a tela) | O coração do design: um sistema, um conjunto de primitivos, toast global |
| **3** | D3 (dark) + D4 (i18n) em paralelo | Só possíveis com D1 pronto; independentes entre si |
| **4** | D5 (waiter nativo) + D6 (mundos fora do token) + D7 (gate final) | Fecha o Apex Total de design |
| **5** | A1–A4 (IA) intercalado com M1–M4 (mercado) | Produto perfeito por dentro → diferenciais que vendem |

**Definição de "perfeito" (critério de saída do design):** placar V2 = 100%, `styles.css` morto, 1 botão/1 skeleton/1 toast/1 biblioteca de ícones, 2 temas auditados pelo gate em 24 rotas × 5 viewports, UI 100% via `t()` com en-US completo, haptics+som+motion coordenados, zero hex fora de token — tudo garantido por CI remoto, não por disciplina.
