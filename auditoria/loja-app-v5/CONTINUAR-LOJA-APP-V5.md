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
- **Railway:** toda mutação termina vigiada até estado terminal, e o dono é
  avisado antes de ver vermelho (memória `ficar-de-olho-no-railway`).

## 6. O que foi mesclado e em que estado a produção ficou

(preenchido no fim da sessão de 30/09 — ver §9)

## 7. Paredes externas (só o dono resolve) e o que o produto faz enquanto isso

| # | Parede | Enquanto não resolve |
| --- | --- | --- |
| W1 | Hospedagem de imagens (R2 + `MEDIA_PUBLIC_BASE_URL` ativos em produção — NÃO VERIFICADO) | uploader desligado com aviso; campos de imagem recusam escrita (regra de origem); loja usa gradiente + iniciais |
| W2 | Provedor de WhatsApp Business (Meta Cloud API, `BLK-META-001`) ou SMS para o código de login | `PUBLIC_CUSTOMER_LOGIN` resolve `false`: sem login, sem Clube, aba "Conta" mostra a conta do aparelho |
| W3 | Captcha de produção (`PUBLIC_CHECKOUT_CAPTCHA_*`) — NÃO VERIFICADO | login continua desligado mesmo com W2 |
| W4 | `MAPBOX_PUBLIC_TOKEN` (pk.*) restrito por URL | sem mapa no acompanhamento; entregador aparece sem mapa |
| W5 | `PUBLIC_COUPON=true` | sem lista de cupons nem pop-up de boas-vindas |
| W6 | `PUBLIC_CUSTOMER_LOGIN` e `PUBLIC_TABLE` nos 5 serviços | FEITO em 30/09 com valor `false` (ver §9) |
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

(preenchido no fim — PR, SHA mesclado, variáveis criadas na Railway, deploys vigiados)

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
