# CONTINUAR — Campanha Loja App v5

> Arquivo de passagem de bastão. Uma sessão nova do Claude Code que ler SÓ este
> arquivo consegue continuar a campanha sem a conversa que a originou.
> Escrito em 30/09/2026. Tudo que está aqui foi medido, não suposto — onde algo
> não foi verificado, está escrito "NÃO VERIFICADO".

---

## 0. Como começar a sessão nova (cole isto)

```
Leia C:\Users\Luiz\Documents\GitHub\MaWall\auditoria\loja-app-v5\CONTINUAR-LOJA-APP-V5.md
inteiro e continue a campanha Loja App v5 a partir da seção 4 ("Próximo passo").
Está no ultracode: use workflows com verificação independente e revisão adversarial,
como nas ondas anteriores. Pagamento continua congelado.
```

---

## 1. O que o dono pediu (29/09/2026, palavras dele resumidas)

- A loja pública (`restaurant-os/apps/menu`, link `/pedir/:slug`) tem de ficar
  **exatamente como o design** do projeto Claude Design "Aplicativo mobile loja
  pública" (https://claude.ai/design/p/dbe2f226-3016-4c5c-8199-01bfb29220c2).
  Daqui a alguns meses vira app (iOS/Android).
- Tudo que o design mostra e o sistema ainda não tem deve ser **criado de verdade**
  no sistema (backend, dados, configuração), com cada entrada e saída analisada
  para nada quebrar.
- A aba **Configurações → Loja pública** do painel (`restaurant-os/apps/web`) é
  onde o dono configura TUDO da loja; vai crescer muito e pode ser **redesenhada
  por completo** para ficar MUITO fácil, com imagens.
- **Pagamento não pode mudar de modo algum.**
- Qualidade acima de velocidade ("tudo extremamente bem feito", "veja cada detalhe").

## 2. Onde está tudo

| O quê | Onde |
| --- | --- |
| Design aprovado (LEI) | `restaurant-os/docs/mockups/loja-app-v5/Loja App.dc.html` (template linhas 16-1036, script 1037-1408) |
| Índice das 25 telas (1a-1y) | `restaurant-os/docs/mockups/loja-app-v5/Loja App - Telas.dc.html` |
| README dos mockups | `restaurant-os/docs/mockups/loja-app-v5/README.md` |
| Plano revisado (A FONTE) | `auditoria/loja-app-v5/09-plan-v1.md` — §1 inventário design→sistema (127 linhas), §2 superfície de configuração, §3 modelo/rotas, §4 congelamento do pagamento, §5 decisões D1-D31, §6 ondas e posse de arquivos, §7 paredes externas, §8 definição de pronto |
| Relatórios de leitura | `auditoria/loja-app-v5/01..06-*.md` (loja, backend público, admin, domínio, gates/CI, trilho de pagamento) |
| Síntese e críticas | `auditoria/loja-app-v5/07-gap-analysis.md`, `08-critic-*.md` |
| Handoffs/verificações/revisões das ondas feitas | `auditoria/loja-app-v5/ondas/*.md` |
| Roteiros PRONTOS das próximas ondas | `auditoria/loja-app-v5/ondas/wave2-3.workflow.js`, `auditoria/loja-app-v5/ondas/wave4.workflow.js` |
| Memória da campanha | `C:\Users\Luiz\.claude\projects\C--Users-Luiz-Documents-GitHub-MaWall\memory\loja-app-v5-campanha.md` |

**Para reler o design no Claude Design** (se precisar de algo além do que está
versionado): o MCP `DesignSync` exige `/design-login` e não roda headless. A
receita que funcionou: abrir o projeto no navegador interno logado em claude.ai
e, com `javascript_tool` na aba do projeto, chamar
`POST /design/anthropic.omelette.api.v1alpha.OmeletteService/GetFile` com
`content-type: application/json` + `connect-protocol-version: 1` e corpo
`{"projectId":"dbe2f226-3016-4c5c-8199-01bfb29220c2","path":"Loja App.dc.html"}`
(`content` vem em base64). Arquivos do projeto: `Loja App.dc.html`,
`Loja App - Telas.dc.html`, `support.js` (runtime do editor, não é produto),
`Loja Atual.dc.html` (o "antes"), `AppLoja.dc.html` (protótipo superado).

## 3. Estado das ondas

| Onda | Conteúdo | Estado |
| --- | --- | --- |
| 0 | Contratos do cliente (chaves opcionais v5 em `api.ts`/`public-response-schemas.ts`), `publicRequest`, `api-catalog.ts`, 3 folhas CSS vazias (`shop-app/catalog/account.css`), 3 dicionários (`ta`/`tp`/`tu`), `BagBar.tsx` extraído, `customer.ts` v3 (endereços), relógio de boot (S-10), teto de bytes D1 (128/256/96 KiB), allowlist `TENANT_WIDE_ALLOWLIST` no gate de isolamento, **prova de congelamento do pagamento** nos dois lados | FEITA · MESCLADA |
| 1a | 11 modelos novos + 9 estendidos, 7 migrations `20260929100000..160000`, contrato de isolamento v15, retenção LGPD com executores nomeados, capacidades `PUBLIC_CUSTOMER_LOGIN` e `PUBLIC_TABLE` | FEITA · MESCLADA |
| 1a-menores | offboarding revoga sessões; FK de `preferredBranchId`; `RESET` na migration CONCURRENTLY; índice renomeado; sandbox full com login `false` | FEITA · MESCLADA |
| 1b | B1 vitrine/catálogo/config/cupons/agendamento/banners/stories; B2 contas + OTP (WhatsApp/SMS por porta de mensageria), sessões, endereços, `me/orders`, LGPD admin; B3 avaliações, Clube (ganho só em sucesso terminal, resgate com CAS), enriquecimento do `/t/:token` (atrás de D30), mapa estático, consentimento do entregador | FEITA · MESCLADA |
| 1c | Mesa por QR: emissão/rotação do token (admin), admissão só com mesa ABERTA (409), aceite ligando à sessão da mesa, fora do aceite automático | FEITA · MESCLADA (ver §6 para o veredito da verificação) |
| 2 | Loja: S1 casca/navegação/home/overlays; S2 produto/travessa meio a meio/sacola; S3a checkout/cartão; S3b Pix/acompanhamento/avaliar/endereço; integrador I1 | **PENDENTE** — roteiro pronto |
| 3 | Loja: S4 pedidos/cupons; S5 conta/login; integrador I2 (gate de navegador + baseline + capturas das 25 telas); revisão de fidelidade ao design + engenharia; fixer | **PENDENTE** — mesmo roteiro da onda 2 |
| 4 | Aba "Loja pública" redesenhada (preview vivo do celular, checklist, uploads, banners/stories, Clube, avaliações, cupons, QR das mesas, LGPD, campos do cardápio); I3 + revisão de usabilidade + engenharia; fixer | **PENDENTE** — roteiro pronto |
| 5 | Prova ponta a ponta (`gate:local`, `release:verify`), reaperto do teto de bytes (D1), evidências, PR final com a lista de desvios para o dono assinar, deploy vigiado | **PENDENTE** |

## 4. Próximo passo (exatamente isto)

1. Conferir a árvore: `git -C C:\Users\Luiz\Documents\GitHub\MaWall status`
   (deve estar limpa, só o `pnpm-lock.yaml` vazio de 114 bytes na raiz do git —
   **nunca commitar esse arquivo**). Criar a branch da onda a partir da main:
   `git checkout -b feat/loja-app-v5-ondas-2-3 origin/main`.
2. Conferir o Docker (Postgres/Redis/Kafka): `docker compose ps` em `restaurant-os`.
   Se caiu, pedir ao dono para reiniciar o Docker Desktop (exige elevação).
3. Rodar a onda 2+3 com a ferramenta Workflow:
   `Workflow({ scriptPath: "C:\\Users\\Luiz\\Documents\\GitHub\\MaWall\\auditoria\\loja-app-v5\\ondas\\wave2-3.workflow.js" })`.
   Estrutura: S1 sozinho → S2 ∥ S3a ∥ S3b → I1 → S4 ∥ S5 → I2 (gate + baseline +
   capturas) → revisão de fidelidade ∥ engenharia → fixer. Nunca mais de 3
   agentes pesados ao mesmo tempo.
4. Ao terminar: ler os relatórios (`ondas/wave2-*.md`, `wave3-*.md`), olhar as
   capturas em `restaurant-os/docs/releases/evidence/loja-app-v5-screens/`
   COMPARANDO com o design, commitar por caminho (nunca `git add -A`), abrir PR.
5. Depois, onda 4: `Workflow({ scriptPath: "...\\ondas\\wave4.workflow.js" })`.
6. Depois, onda 5 (ainda sem roteiro — escrever a partir do plano §6 "Wave 5" e §8).
7. **Cada merge na main termina com** (sem Actions, nada disso é automático):
   prova local (§5) → `gh pr merge <n> --squash` → vigiar os 7 serviços na
   Railway até SUCCESS no SHA novo (CLI oficial
   `/c/Users/Luiz/AppData/Roaming/npm/railway deployment list -p e479532f-934b-48c4-a03b-e4fb52b685e2 -e production -s <svc> --json`)
   → re-tag do vigia externo no mesmo SHA (receita na §9) → sondas de
   `version.json` da loja e do painel e `GET /api/health`.

Se a sessão for retomada no MEIO de um workflow, use `resumeFromRunId` (os
agentes concluídos voltam do cache).

## 5. Regras que não se negociam (valem para todo agente)

- **Pagamento congelado e PROVADO.** `apps/menu/payment-rail-freeze.test.mjs` e
  `services/api/src/public-store/payment-rail-freeze.spec.ts` hasheiam os blocos
  marcados `[freeze:*]`, os arquivos inteiros do trilho e um manifesto de
  `services/api/src/payments/**`. Hash mudou = só com aprovação escrita do dono.
  O cartão pode ser RE-VESTIDO (plano §4.2), nunca ter comportamento mudado:
  `seal()` só em `CheckoutScreen.submit`; campos seguros do Mercado Pago nunca
  `display:none`; nenhum input novo com `cc-number/cc-exp/cc-csc`.
- **Isolamento:** toda query Prisma em `services/api/src/public-store/**` leva
  `tenantId` E `branchId` literais; leitura de tenant inteiro só pela
  `TENANT_WIDE_ALLOWLIST` (`scripts/check-public-store-isolation.mjs`).
- **Rotas anônimas novas** entram nos DOIS inventários
  (`route-authentication-contract.spec.ts`, `route-authority-inventory.spec.ts`)
  com `@PublicRoute` de ≥40 caracteres.
- **Loja:** toda folha dentro de UMA `@layer`; zero `!important` nas folhas
  novas; `font-size` só por token; gradiente NUNCA em ancestral de texto (o gate
  de navegador conta contraste não medível); nada de trocar classe por timer;
  toda tela menos a Home é chunk lazy nomeado em `performance-budget.test.mjs`;
  textos pelos dicionários (`t`, `ta`, `tp`, `tu`, `tc`) acessados como
  `dict.secao.chave`.
- **Painel:** zero texto cru em TSX (i18n pt-BR + en-US), só `var(--ros-*)`,
  zero hex em `.ts/.tsx`, rota de configurações < 400 KiB (o `StorefrontPanel`
  vira fronteira lazy).
- **Máquina:** Node portátil na frente do PATH —
  Bash: `export PATH="/c/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64:$PATH"`;
  PowerShell: `$env:Path = "C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;" + $env:Path`.
  O gate recusa Node 24 (o do sistema). Banco/Redis locais:
  `DATABASE_URL=TEST_DATABASE_URL=postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os`,
  `REDIS_URL=redis://127.0.0.1:6379`. Gate de navegador SÓ por PowerShell
  (Git Bash converte LF→CRLF). Nunca `pnpm install`.
- **Git:** agentes nunca fazem `git add`/`commit`; o orquestrador commita por
  caminho ao fim de cada onda. Nada de `git add -A` com agente vivo.
- **NÃO HÁ GITHUB ACTIONS** (dono, 30/09) e o repo não permite auto-merge: o PR
  não recebe check nenhum. Antes de mesclar QUALQUER onda, rodar pelo
  PowerShell `pnpm gate:local -- --required` (53 etapas, ~50 min, inclui os
  ORÇAMENTOS DE LINT da API e do painel — os verificadores da onda 1 não
  rodaram e o gate pegou +200 violações novas) e, se `apps/menu` mudou, os dois
  perfis do gate de navegador da loja (`node ./scripts/check-menu-browser-quality.mjs`
  e `... --include-conditional-online-payment --include-conditional-public-link`).
  Etapa que termina INDETERMINADA por timeout roda de novo sozinha, com a
  máquina livre. Depois: `gh pr merge <n> --squash`, e vigiar a Railway.
- **Railway:** toda mutação termina vigiada até estado terminal, e o dono é
  avisado antes de ver vermelho (memória `ficar-de-olho-no-railway`).

## 6. O que foi mesclado e em que estado a produção ficou

- PR [LuizDanielOliveira/MaWall#397](https://github.com/LuizDanielOliveira/MaWall/pull/397)
  (branch `feat/loja-app-v5`, commits `350cb905` ondas 0+1a, `85036da2` ondas
  1a-menores+1b+1c e `b829f80f` dívida de lint paga), squash na main em
  **`1ed8e8ad`**; produção inteira nesse SHA desde 30/09 09:09 UTC (§9). A
  branch `feat/loja-app-v5` pode ser apagada; a próxima onda nasce da main.
- **Nada muda para o cliente com este merge.** Login, mesa, avaliações e Clube
  nascem desligados (capacidade de release + configuração da filial com default
  `false`); o payload público só ganhou chaves OPCIONAIS que a loja atual
  ignora; as chaves novas do acompanhamento só saem depois de
  `TRACKING_V5_KEYS_EMIT_AFTER`; as 7 migrations são aditivas.
- Provas do merge: API typecheck, 9.797 unit, 1.094 integração (banco limpo,
  285 migrations), isolamento 0 violações, congelamento 23/23; loja typecheck +
  1.071 testes + contratos de front-end com build hermético.

## 7. Paredes externas (só o dono resolve) e o que o produto faz enquanto isso

| # | Parede | Enquanto não resolve |
| --- | --- | --- |
| W1 | Hospedagem de imagens (R2 + `MEDIA_PUBLIC_BASE_URL` ativos em produção — NÃO VERIFICADO) | uploader desligado com aviso; campos de imagem recusam escrita (regra de origem); loja usa gradiente + iniciais |
| W2 | Provedor de WhatsApp Business (Meta Cloud API, `BLK-META-001`) ou SMS para o código de login | `PUBLIC_CUSTOMER_LOGIN` resolve `false`: sem login, sem Clube, aba "Conta" mostra a conta do aparelho |
| W3 | Captcha de produção (`PUBLIC_CHECKOUT_CAPTCHA_*`) — NÃO VERIFICADO | login continua desligado mesmo com W2 |
| W4 | `MAPBOX_PUBLIC_TOKEN` (pk.*) restrito por URL | sem mapa no acompanhamento; entregador aparece sem mapa |
| W5 | `PUBLIC_COUPON=true` | sem lista de cupons nem pop-up de boas-vindas |
| W6 | `PUBLIC_CUSTOMER_LOGIN` e `PUBLIC_TABLE` nos 5 serviços | FEITO em 30/09 com valor `false` (ver §9) — virar `true` só quando W2+W3 (login) / fluxo de mesa na loja (onda 2) + W8 existirem |
| W10 | (ver acima) | FEITO em 30/09: `PUBLIC_STORE_IP_HASH_SALT` aleatório de 64 hex na API |
| W7 | Consentimento de cada entregador (portal) | nome/veículo do entregador nunca aparecem |
| W8 | `PUBLIC_TABLE=true` + mesa aberta pelo garçom + QR impresso | pedido na mesa recusado (409) |
| W9 | Texto novo do aviso de privacidade (nomeia provedor de mensagens e Mapbox) | login não pode ser ligado |
| W10 | `PUBLIC_STORE_IP_HASH_SALT` | cai no segredo do keyring com aviso no boot |
| W11 | Aprovação escrita do dono: D1 (teto de bytes), D24 (allowlist), lista de desvios | onda 5 não fecha sem isso |
| W12 | Push (VAPID + service worker) | fora da campanha; banner dentro do app |
| D30 | `TRACKING_V5_KEYS_EMIT_AFTER` (data ISO ≥ 24 h após o deploy da loja que aceita as chaves novas) | acompanhamento sem as chaves novas (fail-closed) |

## 8. Decisões assumidas em nome do dono (a confirmar na PR final)

D1 teto de bytes da loja 128/256/96 KiB durante a campanha (reaperta no fim);
OTP de 6 dígitos (o design mostra 4); cartão salvo, "Prefiro pagar com Pix",
toggles de notificação e PWA/manifest FORA (trilho congelado / sem provedor);
Clube só existe com login; mapa só com token Mapbox e só durante "saiu para
entrega", sem o ponto do cliente; token da mesa no fragmento `#mesa=`; chaves
novas do acompanhamento só após `TRACKING_V5_KEYS_EMIT_AFTER`; nomes de arquivo
da loja preservados (os testes de contrato leem por nome); a lista completa de
desvios visuais está no plano §5 "Open questions (4)".

## 9. Registro desta sessão (30/09)

**Variáveis criadas na Railway** (projeto `zoological-energy`
`e479532f-934b-48c4-a03b-e4fb52b685e2`, ambiente `production`), todas com
`--skip-deploys` (nenhum serviço reiniciou; o deploy do merge as carrega):

| Serviço | Variáveis |
| --- | --- |
| `intelligent-charm` (API) | `PUBLIC_CUSTOMER_LOGIN=false`, `PUBLIC_TABLE=false`, `TRACKING_V5_KEYS_EMIT_AFTER=2026-10-02T00:00:00Z`, `PUBLIC_STORE_IP_HASH_SALT` (64 hex aleatório, nunca exibido) |
| `restaurant-os-worker`, `restaurant-os-worker-outbound`, `restaurant-os-worker-analytics`, `restaurant-os-kafka-consumer` | `PUBLIC_CUSTOMER_LOGIN=false`, `PUBLIC_TABLE=false` |

`TRACKING_V5_KEYS_EMIT_AFTER` foi fixada ≥24 h depois do deploy da loja de
30/09 (regra D30). **Se algum deploy futuro da loja alargar de novo os
`allowedKeys` do `/t/:token`, empurre essa data para ≥24 h depois dele.**

**Prova do pré-deploy com as variáveis REAIS contra o código novo** (feita
antes do merge; nenhum valor impresso): `PRODUCTION_DEPLOY_PREFLIGHT_OK` em
api/worker×3/consumer; o controle SEM as duas variáveis reprova com
`RELEASE_CAPABILITY_REQUIRED`. Receita (Git Bash, na pasta `restaurant-os`):
leia as variáveis com o CLI OFICIAL
(`/c/Users/Luiz/AppData/Roaming/npm/railway variables -p <proj> -e production -s <svc> --kv`),
passe por stdin a um script Node que monta o `env` + as variáveis de papel do
`railway.json` + `RAILWAY_GIT_COMMIT_SHA=<sha>` e roda
`services/api/src/config/production-deploy-preflight.ts <perfil>` com o CLI real
do tsx (`node_modules/.pnpm/tsx@4.23.13/node_modules/tsx/dist/cli.mjs`).
**Armadilha medida:** com o Node portátil na frente do PATH, `npx railway`
resolve OUTRO pacote npm chamado `railway` (uma ferramenta de IaC) — o
`railway run` "vira" `plan` e o `railway variables` trava. Use sempre o
caminho do CLI oficial.

**Produção antes do merge:** os 7 serviços (API, 4 workers, `storefront`,
`MaWall`) em `df8bfda7`, todos SUCCESS.

**Prova local antes do merge** (sem Actions; árvore `b829f80f`): `gate:local --required`
50/53 de primeira; o orçamento de lint da API estava estourado pela dívida nova
das ondas 1b/1c (+~200) — pago sem `eslint-disable` e tetos apertados
(240→238, 294→285, 161→155); o teste irmão do gate de isolamento cobrava a
allowlist vazia da onda 0 — reescrito para o contrato de cada entrada; o lint
de workflows TRAVA nesta máquina com o shellcheck do WinGet (sem ele passa
em 0 s; nenhum workflow mudou). Depois: API 9.797/9.797, recovery 790/790,
gate de navegador da loja `passed` nos dois perfis do CI.

**Merge:** PR #397 mesclado por squash em **`1ed8e8ad`** (30/09 ~08:55 UTC).

**Deploy vigiado até o estado terminal (30/09):** os 7 serviços em SUCCESS no
`1ed8e8ad` às 09:09 UTC — `storefront` 08:58, `intelligent-charm` (API, com o
pré-deploy que roda `db:migrate:deploy` das 7 migrations novas),
`restaurant-os-worker`, `-worker-outbound`, `-worker-analytics`,
`-kafka-consumer` e `MaWall` (painel). Sondas: `GET /api/health` → `ok`;
`https://pedir.mawall.com.br/version.json` e
`https://restaurant-os.up.railway.app/version.json` → `commit 1ed8e8ad…`.
**Vigia re-marcado** em `1ed8e8ad` às 09:09:48 UTC (versão `26d4fee5`), raiz
responde `404` (sondando). O deploy da loja que alargou os `allowedKeys` saiu
às 08:58 UTC de 30/09; `TRACKING_V5_KEYS_EMIT_AFTER=2026-10-02T00:00:00Z` fica
~39 h depois (D30 cumprida).

**Vigia externo (worker Cloudflare `mawall-external-watchdog`) estava
DESALINHADO desde 23/09** (tag `5d627692`): o re-tag automático é o workflow
`watchdog-release-tag.yml`, que é do GitHub Actions — e o repo não roda
Actions. Todo merge agora exige o re-tag MANUAL (README do vigia,
"Re-sincronizacao manual"), depois que a frota convergir:
`cd restaurant-os/services/external-watchdog && RELEASE_SHA=<sha> node ./scripts/emit-release-roster.mjs`
e `pnpm exec wrangler deploy --tag <sha> --var "WATCHDOG_RELEASE_ROSTER:<linha impressa>"`
(o `wrangler.jsonc` tem `keep_vars: true`, as vars do R2 ficam); prova =
`curl https://mawall-external-watchdog.tisoudrop.workers.dev/` devolver `404`
(503 = etiqueta inválida). O `wrangler` já está logado (tisoudrop@gmail.com).

## 10. Pendências técnicas conhecidas (não bloqueiam a onda 2)

1. `TRACKING_V5_KEYS_EMIT_AFTER`, `MESSAGING_WHATSAPP_*`, `STORE_CUSTOMER_ANONYMIZE_*`
   são lidas com default, fora do `env.schema.ts` — declarar quando ligar cada uma.
2. Menores da revisão da 1b não tratados: teto global de OTP por telefone entre
   redes; trava do teto de 5 endereços sob PUT paralelo; índice
   `(tenantId, branchId, sourceIpHash, createdAt)` em `PublicOrderTicket` (exige
   migration nova CONCURRENTLY); `Tenant.publicNetworkName` gravável com
   `branch.manage` (deveria ser `tenant.manage`); `thanksPoints` revela vínculo
   com o Clube a quem tem o link encaminhado.
3. Alerta `PUBLIC_TRACKING_MAP_CAP_REACHED` sem cópia no painel (onda 4).
4. Tela do portal do entregador para o consentimento (onda 3 · S4 já prevê).
5. `scripts/report-storefront-image-origins.mjs` não rodado em produção (exige
   autorização do dono).
6. Aviso do `prisma generate` sobre `onDelete: SetNull` com `tenantId` obrigatório
   na relação composta de `preferredBranchId` — inofensivo (o SQL usa
   `ON DELETE SET NULL ("preferredBranchId")`), aceito.
