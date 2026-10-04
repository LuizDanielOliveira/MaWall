# Fechamento da campanha Loja App v5 — verificação independente (03/10/2026)

> **Atualização R5 (04/10/2026):** o estado de cada item que a R5 tratou está na seção [Atualização R5](#atualização-r5-04102026-fixer-da-r5), no fim. O texto da verificação abaixo ficou como estava.

Verificador final, só leitura. Medi tudo de novo entre 22:30 e 23:18 UTC, sem nenhuma escrita em produção: só GET público, `railway logs`, `railway deployment list`, `railway variables` (só nomes e valores não secretos) e `wrangler versions list`. A `main` é `c5dbbc63`; os serviços rodam `215a0044`. Capturas e saídas brutas em [fechamento-20261003/](fechamento-20261003/).

## Veredito para o dono (10 linhas)

1. **A produção está certa e saudável.** Loja, painel e API rodam a R4 (`215a0044`); os 7 serviços estão em SUCCESS e o robô que faz um pedido de teste a cada 15 min passou nas 14 vezes que li (a última às 22:30 UTC).
2. **Os downloads da /baixar conferem byte a byte**: Windows beta.3, Mac chip Apple e Mac Intel beta.4 têm exatamente o tamanho e o SHA-256 publicados.
3. **Na loja no ar** (360 e 390 px, claro e escuro), nenhuma mensagem passou de 2 linhas, o pop-up de boas-vindas mostra as condições em 1 linha e a loja não deu nenhum erro.
4. **O agendamento está desligado** e o IP real do cliente chega certo à API (sonda refeita agora).
5. **Dos 64 achados da análise de 01/10:** 54 fechados com prova, 3 fechados por decisão sua, 5 com você e 2 abertos (dívida de código e recibos antigos, sem efeito para o cliente).
6. **Ainda não dá para dizer "tudo certo".** A galeria final achou 3 defeitos pequenos de tela que estão no ar: o aviso "Saiu para entrega" tem 3 linhas; o checkout com texto ampliado rola para o lado; o "Tentar novamente" do Clube quase some no modo escuro. Nenhum mexe em dinheiro.
7. **Com você, o que importa:** testar um cartão real (R$ 5 ou mais) e estornar; testar o app num Mac de verdade, com a térmica; decidir a frase do Clube e se troca o texto antigo no banco.
8. **Com você, menores:** aceitar por escrito que o cadastro revela se o telefone já tem conta; limpar a loja Design (logo, capa e cupons de exemplo); dizer se a regra das 2 linhas vale também para textos de instrução e para linhas de lista.
9. **Recomendação:** uma onda curta (R5) com os 3 defeitos e as 2 folgas de botão, com o gate passando a visitar essas telas. Depois disso, fechar.
10. **Veredito: VERMELHO**, só por esses defeitos de tela. Produção e downloads estão verdes, e a prova local completa (`gate:local --required`) passou de novo no código exato da `main`: 53 de 53. O pagamento passa em todas as provas locais; o cartão real ainda depende do seu teste.

---

## 1. Matriz de fechamento

Status:
- **CLOSED-PROVEN**: conferi agora a evidência (sonda em produção, log da Railway, código em `c5dbbc63` e recibo).
- **CLOSED-BY-OWNER-DECISION**: fechado por decisão do dono (citada).
- **WITH-OWNER**: depende de uma ação do dono (escrita).
- **OPEN**: defeito ou dívida aberta.

"Código" quer dizer `git grep`/`git show` em `c5dbbc63`. "Ao vivo" quer dizer as sondas da seção 2.

### 1.1 Bloqueadores e maiores (X1–X24)

| # | Achado de 01/10 | Status | Evidência conferida agora |
|---|---|---|---|
| X1 | Canário de pedido vermelho (captcha) | CLOSED-PROVEN | `railway logs -s synthetic-monitor`: 14/14 ciclos `HEALTHY`, de 19:15 a 22:30:37 UTC (os 2 últimos depois do deploy da R4). Log da API às 22:30: `SyntheticMonitorAdmission`, `public-order.create`. `SYNTHETIC_MONITOR_ADMISSION_SECRET` presente; `SYNTHETIC_MONITOR_STORE_SLUG=monitorsintetico`. O monitor roda o build `1e567491`, e não há diff em `services/synthetic-monitor` de lá até `c5dbbc63` |
| X2 | Aba Loja pública picotada (42/73 páginas) | CLOSED-PROVEN | `StorefrontWorkspace.tsx`, `storefront-workspace-layout.ts` e `storefront-workspace.css` não existem em `c5dbbc63`. A aba nova está em `components/settings/storefront/` (Shell, Stage, Nav, Drawer, cartões). Recibo `r4-final-web-browser-settings.txt` com exit 0. Painel no ar em `215a0044` (`version.json` e meta `app-commit`). Não abri o painel logado, porque exige senha |
| X3 | Carteira (cartão salvo) ligada sem prova no MP | CLOSED-BY-OWNER-DECISION (Rel. D1 / S33: fica ligada, com teste real) | `CUSTOMER_SAVED_CARDS_ENABLED=true`, lido agora. O teste real está em WITH-OWNER (X5) |
| X4 | Gates de cartão reprovando na main | CLOSED-PROVEN | `check-menu-payment-recovery.mjs:548` exige `tokenRequests >= 1`. Recibos `r4-final-menu-payment-recovery.txt` (PASS, 4 casos) e `r4-final-menu-browser-online.json` (`status: passed`, `coveredControls: []`) |
| X5 | Nenhuma prova real de pagamento | WITH-OWNER | Pix de R$ 1,00 em 02/10: ok, segundo o registro do orquestrador (sem recibo). **Cartão real depois das correções R3/R4: não feito.** O canário prova pedido, não cobrança |
| X6 | `gate:local --required` vermelho | CLOSED-PROVEN (refeito por mim) | Rodei `gate:local --required` em `c5dbbc63`: **53/53 em 31,6 min** (22:45–23:17 UTC, com `WORKFLOW_LINT_DOCKER=1` e Postgres/Redis locais), o primeiro na árvore exata da `main` com o app do Mac. Recibo `fechamento-20261003/gate-local-c5dbbc63.txt`. Antes: `r4-final-gate-local.txt` (53/53, árvore da R4 antes do squash) |
| X7 | Senha de 5 sem lista proibida | CLOSED-PROVEN | `customer-password-blocklist.ts` e `customer-password-policy.ts` (+ spec) em `c5dbbc63` |
| X8 | "Exigir conta" sem trava | CLOSED-PROVEN (+ Rel. D3) | `store-account-requirement.ts` + spec. Ao vivo, a Design publica `requireCustomerAccountBeforePayment: true` com `customerPasswordLogin: true` |
| X9 | Senha esquecida sem e-mail | CLOSED-PROVEN | "Fale com a loja" (`strings-account.ts`; teste `customer-password.behavior.test.ts:313`). "Redefinir acesso" no painel (`clients.pt-BR.ts:369,485`). `CUSTOMER_ACCOUNT_PUBLIC_ORIGIN=https://pedir.mawall.com.br` e `PUBLIC_STORE_ORIGIN` presentes na API |
| X10 | Telefone nunca verificado | CLOSED-PROVEN | `store-customer-marketing.ts:52` (`marketingOptInUsable: marketingOptIn && phoneVerified`). Teto de cadastro por filial com integração (`branch-signup-cap`). As variáveis do teto não existem na API, então valem os padrões |
| X11 | Balde único de IP atrás da ponte | CLOSED-PROVEN (ao vivo) | Refiz a sonda de `docs/deploy-railway.md`: um GET com XFF forjado. No log da requisição `363c6787…`: `forwardedHops=2`, `clientIpKind`=**public**, `peerIpRange`=**cgnat** e família v4, conferidos pelo SHA-256 dos valores. `TRUST_PROXY=100.64.0.0/10`; `STOREFRONT_CLIENT_IP_SECRET` presente; `ipBucketOf` em `client-ip.ts:471` |
| X12 | Aviso de privacidade velho | CLOSED-PROVEN (+ Rel. D2) | `PRIVACY_NOTICE_VERSION = '2026-10-02'`. O chunk de entrada no ar (`index-Co9K8uQ4.js`) contém `2026-10-02`. A revisão jurídica está em WITH-OWNER |
| X13 | Abas quebram depois do deploy | CLOSED-PROVEN | `state/lazy-recovery.ts:75` consulta `/version.json`. Recibo `r4-final-menu-deploy-recovery.txt`: 4/4 |
| X14 | 503 do #399 e redeploy da frota inteira | CLOSED-PROVEN | O #414 (só `apps/desktop`) ficou SKIPPED nos 8 serviços: só redeploya quem mudou (Rel. D11). Canário HEALTHY |
| X15 | Clube em texto miúdo, fora de `@layer` | CLOSED-PROVEN | `shop-loyalty-teaser.css:11 @layer screens`. Ao vivo, a frase do Clube mede 2 linhas pela sonda do gate |
| X16 | INP de 248–264 ms | CLOSED-PROVEN (recibo local) | R4 PUB-03: mediana de 40 ms a 360 px e 32 ms a 390 px. Não existe medição de INP em produção |
| X17 | "Fazer pedido" fora da janela a 1280 | CLOSED-PROVEN | Recibo online da R4: `coveredControls` vazio. m36 corrigido (`CheckoutScreen.tsx:318`) |
| X18 | Prévia saiu do lado | CLOSED-PROVEN | Aba nova (`StorefrontStage`, `preview/PhoneFrame.tsx`) e recibo de settings da R4 |
| X19 | Componentes desmontados | CLOSED-PROVEN | Some com X2 (arquivos apagados) |
| X20 | Navegação em 4 níveis | CLOSED-PROVEN | `StorefrontNav` + `PanelTabs`; recibo de settings |
| X21 | Textos de pagamento falsos | CLOSED-PROVEN | `pt-BR.settings.ts:665-667` ("Ativo na loja" / "Aguardando liberação"), lidos do estado publicado |
| X22 | Prévia infiel | CLOSED-PROVEN | Prévia nova em `storefront/preview/` (`StorefrontPreview.tsx:164-273` usa o catálogo real, `preview-accent.ts` a cor); recibo de settings |
| X23 | Sinapse tapando o "Próximo" | CLOSED-PROVEN (+ decisão de 03/10) | `AppShell.tsx`: `SINAPSE_FLOATING_LAUNCHER = false` |
| X24 | Nenhum gate cobre a aba | CLOSED-PROVEN | `check-web-browser-quality.mjs --route=/app/settings` (`settings-storefront`): exit 0 no recibo da R4 |

### 1.2 Menores (m1–m40)

| # | Achado | Status | Evidência conferida agora |
|---|---|---|---|
| m1 | `store-appearance.spec` não rodava | CLOSED-PROVEN | `store-appearance.spec.ts:28 import 'reflect-metadata'`; está dentro do `gate:local` |
| m2 | Falha da carteira virava "verificando" | CLOSED-PROVEN | `payment-charges.service.ts:2992-3013`: `PaymentMethodUnresolvedError` com marcador próprio; a recusa comprovada vira FAILED tipado |
| m3 | Cartão dependente de `validityChange` | CLOSED-PROVEN (código) | Saída de segurança em `CardPaymentForm.tsx:134`. Com o SDK real, só o teste de cartão do dono prova (X5) |
| m4 | 3 rotas fora do inventário | CLOSED-PROVEN | Inventários de rota dentro do `gate:local` |
| m5 | `security.js` do MP já na home | CLOSED-PROVEN (ao vivo) | Em 4 cargas da home ao vivo, nenhum pedido a `mercadopago.com/v2/security.js` |
| m6 | Cadastro revela se o telefone tem conta (409) | WITH-OWNER | Continua: `ConflictException REGISTRATION_UNAVAILABLE` (`store-customer-password.service.ts:272`). Não achei a aceitação do risco por escrito |
| m7 | Sem prazo de retenção e sem autoexclusão | CLOSED-PROVEN | `retention-policy.ts:1343-1355`: conta com senha vira lápide após 730 dias. "Excluir minha conta" em `strings-account.ts:131` |
| m8 | Parede do rastreio v5 às 21:00 | CLOSED-PROVEN | O canário lê `t/<token>` em todo ciclo (`core.mjs:29-36`): 14/14 HEALTHY |
| m9 | Design com chave de produção e produtos de exemplo | WITH-OWNER (Rel. D10) | Ao vivo: `card.environment: "production"`, Pix `offered`, `status.open: true`, 115 itens no cardápio |
| m10 | Logo e capa de terceiros | WITH-OWNER | Ao vivo: `logoUrl` em `imgs.search.brave.com`, `coverUrl` em `images.unsplash.com` |
| m11 | Cupons de exemplo contraditórios | WITH-OWNER | Ao vivo: `BEMVINDO10` dá 30% e `10DO10` dá 15%, ambos "1º pedido" |
| m12 | Turnstile ligado junto com o #402 | CLOSED-BY-OWNER-DECISION (Rel. D11 / S42) | Rotina de merge, item 9: uma variável de cada vez, cada uma verificada |
| m13 | CONTINUAR desatualizado; recibos de #401–#409 fora do repo | OPEN (só documentação) | O CONTINUAR foi reescrito (ainda sem commit). Os recibos de #401–#409 seguem só em `Documents/Codex/2026-09-30/…`, com 0 arquivos no git |
| m14 | Galeria DoD20 velha | CLOSED-PROVEN (falta o commit) | Índice novo com 70 fotos; 82 links, 0 quebrado; identidade `c5dbbc63`. A galeria achou A1–A5 (§1.4) |
| m15 | Atribuição e história duplicada | CLOSED-BY-OWNER-DECISION (Rel. D11) | #410–#414 são squash (1 pai cada), com o trailer certo |
| m16 | Home e total acima do teto | CLOSED-PROVEN (ao vivo) | A entrada no ar mede 92.439 B (Brotli q11), dentro de 93.715. Teto `totalJs: 246_246` (`performance-budget.test.mjs:235`), medido 246.220 na R4, com commit e hashes normalizados (`:291`) |
| m17 | Sonda do "Desfazer" | CLOSED-PROVEN | `catalog-navigation.behavior.test.ts:162` exige que ele não exista |
| m18 | `App.tsx` gigante | OPEN (dívida técnica) | 3.200 linhas e 168 KB (eram 2.967 e 153 KB). A A9 não foi feita (`r3-review-engineering.md:154`) |
| m19 | Código e CSS mortos | CLOSED-PROVEN | `UndoToast`, `.shop-cart__undo`, `.shop-identity`/`.shop-header` só aparecem em comentários ou em teste de ausência |
| m20 | Textos fora dos dicionários | CLOSED-PROVEN | A R4 moveu as frases (`r4-gate.md:25,39`). O que sobrou no código são comentários |
| m21 | Fila de avisos sem dedupe | CLOSED-PROVEN | `state/toasts.ts:35` |
| m22 | Carrossel com `__menuGate` | CLOSED-PROVEN | 0 ocorrências em `apps/menu/src` |
| m23 | LCP em rede lenta | CLOSED-PROVEN (recibo local) | PUB-03 nos recibos da R4 |
| m24 | Contraste do "Confirmar" e CSP inline | CLOSED-PROVEN | R0 (`shop-checkout-v5.css`). R4 P1: 0 violação de CSP no gate |
| m25 | Alça da folha e leitor de tela | CLOSED-PROVEN (alça) + WITH-OWNER | Inventário do gate corrigido. NVDA e VoiceOver são teste manual do dono |
| m26 | Cartões menos densos que o desenho | CLOSED-PROVEN (ao vivo) | 43 cartões: 134–139 px sem etiqueta e 159 px com etiqueta. Os de 182 px têm nome em 2 linhas, caso que o critério do plano não cobre |
| m27 | Etiqueta "Novo" cortada | CLOSED-PROVEN (ao vivo) | 41 etiquetas, 0 cortadas a 360 e a 390 px |
| m28 | "Na mesa" sem QR | CLOSED-PROVEN (código) | `tableOptionOffered` (`state/table-tab-proof.ts:37`) exige token ou mesa escolhida. Ao vivo, a Design está com a mesa desligada (`fulfillment.table: false`), e "Na mesa" não aparece em nenhuma tela. A prova ao vivo é trivial |
| m29 | Tela de entrada sem logo nem filial | CLOSED-PROVEN (ao vivo) | Logo em imagem, degradê e "Fishop Peixaria · Fishop" (`live2-entrada-390.png`) |
| m30 | Pop-up de boas-vindas alto | CLOSED-PROVEN (ao vivo) | 446 px a 360 e 449 px a 390; condições em 1 linha ("mínimo R$ 20,00 · até 31/10") |
| m31 | Título do montador | CLOSED-PROVEN (ao vivo) | h1 = nome do produto, a 21 px |
| m32 | Chips cortados na borda | CLOSED-PROVEN (ao vivo) | 1º chip em x = 16 |
| m33 | Rede no lugar da filial | CLOSED-PROVEN (ao vivo) | "Cupons / Fishop"; entrada "Fishop Peixaria · Fishop" |
| m34 | Anel de foco no título | CLOSED-PROVEN | `shop-accessibility.css:86` |
| m35 | Banner sem cor sólida | CLOSED-PROVEN (ao vivo) | `background-color: rgb(66, 69, 155)` em todo banner |
| m36 | Conta exigida força as etapas | CLOSED-PROVEN | `CheckoutScreen.tsx:318` `steps = variants.checkout === "STEPS"` |
| m37 | Checklist "4 de 4" falso | CLOSED-PROVEN | `essentials()` em `storefront/signals.ts:221` |
| m38 | Páginas escondidas (Ctrl+F) | CLOSED-PROVEN | Some com X2 |
| m39 | 3 controles e jargão | CLOSED-PROVEN (por recibo) | Redesenho R2 + recibo de settings. Não reabri a aba logado |
| m40 | Toast e desligar sem confirmar | CLOSED-PROVEN | `SaveSummary.tsx`; `storefront-defense-gesture.ts` |

Placar: **54 CLOSED-PROVEN, 3 CLOSED-BY-OWNER-DECISION, 5 WITH-OWNER, 2 OPEN** (m13 só de documentação e m18 de dívida de código). O X6 foi re-medido por mim (§2.8).

Decisões Rel. D1–D12: D1–D9, D11 e D12 foram decididas (S33–S43 do `09-plan-v1.md`). D10 (reativar a Design) segue com o dono.

### 1.3 O que sobrou das ondas e do Mac

| Origem | Item | Status | Evidência |
|---|---|---|---|
| r3-final §6.1 | Revisão de pagamento antes do merge | CLOSED-PROVEN | `r3-review-payment-final.md` e `r4-review-payment-final.md`: APPROVE-WITH-NOTES, 0 bloqueador |
| r3-final §6.2 | Agendamento aceito pelo servidor (E2) | CLOSED-PROVEN | Migração `20261003120000_loja_r4_agendamento_desligado` (`UPDATE … SET "publicScheduleEnabled" = false` + default false), rodada no pré-deploy da API (`db:migrate:deploy`), deploy SUCCESS. Ao vivo, `schedule.enabled: false` nas 2 lojas públicas que consigo ler (`design`, `monitorsintetico`). As outras 14 filiais não têm slug público conhecido; o `UPDATE` vale para todas |
| r3-final §6.3 | Texto livre do dono passando de 2 linhas (E12) | CLOSED-PROVEN | Contador "No celular: N linhas" (`storefront/PhoneLines.tsx`, `usePhoneLines`) |
| r3-final §6.4 | Sinapse no mesmo checkout | CLOSED-PROVEN | Entrou declarado no #412 |
| r3-final §6.5 | R3b: bytes, normalização, C7, m20 | CLOSED-PROVEN | 246.220 B ≤ 246.246 < 246.525; Brotli com commit e hashes normalizados (`performance-budget.test.mjs:291`); m20 movido na R4 |
| r3-final §6.6 | Recusa no acompanhamento, motivo no 402, contador | CLOSED-PROVEN | `r4-gate.md` k1/k2; recibo `r4-final-menu-payment-recovery` (k2 "Cartão recusado") |
| r4-final §5.1 | Revisão de pagamento do diff da R4 | CLOSED-PROVEN | `r4-review-payment-final.md`: 0 bloqueador, 0 maior |
| r4-final §5.2 | As 25 regressões do painel | CLOSED-BY-OWNER-DECISION ("Aceito as 4", 03/10) | `r4-baseline-painel.md`: baseline regravada no Linux, 0 regressão, 185/185 nos dois temas |
| r4-final §5.3 | Texto antigo do Clube salvo no banco | WITH-OWNER | Aprovar a frase e decidir a troca no banco (escrita em produção; SQL em `r4-final.md` §5). A Design já mostra a frase nova |
| r4-final §5.4 | "Confirmar" do cartão abaixo da dobra com o teclado aberto | WITH-OWNER | Decisão de desenho |
| r4-final §5.5 | "Pedir de novo" só com a memória do aparelho | WITH-OWNER | Aceitar ou pedir mudança. Sem memória, a saída é "Fazer outro pedido" |
| r4-final §5.6 | `delivery-pin-adjust` sem nova medida | OPEN (falta prova, sem defeito conhecido) | Precisa de um build com `VITE_MAPBOX_PUBLIC_TOKEN` |
| r4-final §5.7 | Cartão salvo + recusa por dado: "Confirmar" não destrava ao reabrir | OPEN (defeito de borda) | Registrado pelo fixer; não há conserto em `c5dbbc63` |
| r4-final, pendências | Dica congelada da mesa emendaria títulos | Registrado, sem efeito hoje | O fluxo da mesa mostra só o título (r4-final §2) |
| verify.md (Mac) | Gatekeeper no M1, Mac Intel, impressão pelo CUPS e o resto do port | WITH-OWNER | Só um Mac de verdade fecha |
| verify.md (Mac) | Passos de instalação do Windows com 3 a 5 linhas | WITH-OWNER | Decidir se a regra das 2 linhas vale para instrução. O guia do Mac tem parágrafos do mesmo tipo |
| verify.md (Mac) | Commit, PR e site no ar | CLOSED-PROVEN (ao vivo) | #414 = `c5dbbc63`; /baixar no ar com os 3 arquivos conferidos (§2.6) |
| verify.md (Mac) | Itens de lista da /baixar em até 2 linhas | CLOSED-PROVEN (ao vivo) | 12 itens por aba (Mac e Windows), 0 com mais de 2 linhas a 360 e 390 px; sem rolagem lateral |
| verify.md (Mac) | `package-mac.mjs` sem lockfile | OPEN (dívida) | Fixar antes do próximo build do Mac |
| CONTINUAR, técnicas | ~200 chaves `storefrontV5` com cara de mortas | OPEN (dívida) | Sem prova estática; não removidas |

### 1.4 Achados da galeria final, conferidos por mim

| # | Achado | Status | O que eu conferi |
|---|---|---|---|
| A1 | Aviso "Saiu para entrega" com 3 linhas a 390 px (1p) | OPEN | Foto `1p-tracking-390.png`: título + 2 linhas. Código: `NotificationBanner.tsx:18` (`<strong>` título + `<p>`), `strings.ts:630` "O pedido está a caminho do endereço que você informou.". É o mesmo código que está no ar. Conserto: corpo em 1 linha ("A caminho do seu endereço.") ou título fora da contagem, e o gate passa a visitar o acompanhamento com aviso |
| A2 | Checkout de página única rola para o lado a 200% de texto | OPEN | `diagnostico-reflow-200.json`: `scrollWidth` 409 contra 375 (linha do item no resumo, preço sem quebra, e um bloco do topo). Só com a filial de cartão online |
| A3 | "Tentar novamente" do Clube sem estilo (quase invisível no escuro) | OPEN | Foto `extra-account-club-failed-390-dark.png`. Código: `AccountLoyalty.tsx:86`, `<button>` sem classe, e nenhuma regra `.shop-club button` no CSS. O mesmo vale para o segundo botão do `pendingPanel` (`:83`) |
| A4 | Código do cupom a 4 px da borda do botão (1s) | OPEN (menor) | **Confirmado ao vivo** na Design: `button.shop-coupons__details-toggle` a 4 px, em 360/390, claro e escuro |
| A5 | Linhas da Conta a 0 px da borda (1t) | OPEN (menor; a regra pode isentar) | **Confirmado ao vivo** na Conta do visitante (4 linhas). Na foto não parece espremido |

Nota minha (N1), sem violar a regra do gate: na Conta do visitante, o texto "Seu telefone identifica sua conta nesta rede…" tem 3 linhas a 360 px. É explicação, não aviso, e o gate não mede. Entra na decisão do dono sobre o alcance da regra.

---

## 2. Sondas (comando e saída bruta)

Saídas completas em [fechamento-20261003/](fechamento-20261003/).

### 2.1 Versões no ar (22:30–22:31 UTC)

```
GET https://pedir.mawall.com.br/version.json
{"service":"restaurant-os-menu","commit":"215a0044e9f8d19626a914d364605537f6f93940","builtAt":"2026-10-03T21:48:40.174Z","configFingerprint":"sha256:2ecfbc39e78d5447"}  HTTP 200
GET https://restaurant-os.up.railway.app/version.json
{"service":"restaurant-os-web","commit":"215a0044e9f8d19626a914d364605537f6f93940","builtAt":"2026-10-03T21:58:51.916Z","configFingerprint":"sha256:09a65ffe870b80bd"}  HTTP 200
GET https://restaurant-os.up.railway.app/  →  <meta name="app-commit" content="215a0044e9f8d19626a914d364605537f6f93940" />
GET https://intelligent-charm-production-277c.up.railway.app/api/health/ready
{"status":"ok","service":"restaurant-os-api","database":"connected","checks":{"database":{"status":"up"},"backgroundJobs":{"status":"up","mode":"queue","role":"api","producerState":"up"},"alertChannel":{"status":"up","state":"PRONTO","missing":[]}},"timestamp":"2026-10-03T22:31:09.862Z"}  HTTP 200
API logs (500 linhas, 22:20–22:33): 0 warn/erro; http 200×152, 202×1; releaseSha=215a0044e9f8d19626a914d364605537f6f93940
```

### 2.2 Loja pública na API (GET, 22:31 UTC)

```
GET /api/public/v1/s/design → 200
schedule: {"enabled":false,"minLeadMinutes":30,"maxDays":7,"slotMinutes":30}
fulfillment: {"pickup":true,"delivery":true,"table":false}
capabilities: {"customerLogin":true,"customerPasswordLogin":true,"customerOtpLogin":false,"loyalty":true,"table":false,...}
requireCustomerAccountBeforePayment: true    variants: {"home":"CAPA","product":"PAGE","checkout":"STEPS"}
onlinePayment: {"pix":"offered","card":{"mode":"offered","provider":"mercadopago","environment":"production",...}}
loyaltyTeaser.description: "Peça e troque seus pontos por recompensas."
logoUrl: https://imgs.search.brave.com/…   coverUrl: https://images.unsplash.com/…
GET /api/public/v1/s/design/status → {"open":true,...}    /menu → 200 (115 itens)    /coupons → BEMVINDO10 30%, 10DO10 15%
GET /api/public/v1/s/monitorsintetico → 200   schedule: {"enabled":false,...}   checkout: "SINGLE"
```

### 2.3 Canário (`railway logs --service synthetic-monitor --environment production --lines 40 --json`)

```
14 ciclos, 14 HEALTHY, 0 outros
2026-10-03T19:15:22.913Z HEALTHY … 2026-10-03T21:47:15.843Z HEALTHY
2026-10-03T22:01:05.232Z HEALTHY 1704ms
2026-10-03T22:15:50.221Z HEALTHY 1258ms
2026-10-03T22:30:37.183Z HEALTHY 1391ms recovered=false
```

### 2.4 Frota na Railway (`railway deployment list -s <serviço> --json`, 22:32 UTC)

```
intelligent-charm               SKIPPED c5dbbc63 21:51:33 || SUCCESS 215a0044 21:47:10
MaWall                          SKIPPED c5dbbc63 21:51:33 || SUCCESS 215a0044 21:47:10
storefront                      SKIPPED c5dbbc63 21:51:33 || SUCCESS 215a0044 21:47:10
restaurant-os-worker            SKIPPED c5dbbc63 21:51:34 || SUCCESS 215a0044 21:47:10
restaurant-os-worker-outbound   SKIPPED c5dbbc63 21:51:33 || SUCCESS 215a0044 21:47:10
restaurant-os-worker-analytics  SKIPPED c5dbbc63 21:51:34 || SUCCESS 215a0044 21:47:10
restaurant-os-kafka-consumer    SKIPPED c5dbbc63 21:51:33 || SUCCESS 215a0044 21:47:10
synthetic-monitor               SKIPPED c5dbbc63 || SKIPPED 93533cfd || SKIPPED 8a4c7355 || SUCCESS 1e567491 (sem diff no monitor desde então)
Vigia externo: wrangler deployments status → versão bcda677c-26a2-4745-b018-468c41d031ae 100%, tag 215a0044…; GET raiz → {"code":"NOT_FOUND"} 404 (etiqueta válida)
```

### 2.5 Variáveis da API (só as não secretas; segredo só como "presente")

```
total 149 chaves (o link do projeto respondeu)
PUBLIC_CUSTOMER_PASSWORD_LOGIN=true  PUBLIC_CUSTOMER_LOGIN=false  PUBLIC_CHECKOUT_CAPTCHA_PROVIDER=turnstile
PUBLIC_TABLE=true  PUBLIC_COUPON=true  PUBLIC_PIX_ONLINE=true  PUBLIC_CARD_ONLINE=true  CUSTOMER_SAVED_CARDS_ENABLED=true
TRUST_PROXY=100.64.0.0/10  SYNTHETIC_MONITOR_STORE_SLUG=monitorsintetico
SYNTHETIC_MONITOR_ADMISSION_SECRET, STOREFRONT_CLIENT_IP_SECRET: presentes
CUSTOMER_ACCOUNT_PUBLIC_ORIGIN=https://pedir.mawall.com.br
PUBLIC_STORE_ORIGIN=https://storefront-production-aa20.up.railway.app,https://pedir.mawall.com.br
```

Sonda do IP (X11), um GET:

```
curl -H 'X-Forwarded-For: 198.51.100.7' -H 'X-Real-IP: 198.51.100.8' …/api/public/v1/s/monitorsintetico → 200, x-request-id 363c6787-7b0e-4fc8-8e33-2858bf1ad554
log: {"route":"/api/public/v1/s/:storeSlug","statusCode":200,"forwardedHops":2,
      "clientIpKindFingerprint":"efa1f375…" (= sha256("public")),
      "peerIpRangeFingerprint":"ed3826bf…" (= sha256("cgnat")),
      "clientIpFamilyFingerprint":"8e38a1ea…" (= sha256("v4"))}
```

### 2.6 /baixar e os arquivos (22:33–22:34 UTC)

```
GET https://mawall.com.br/baixar → 200 (https://www.mawall.com.br/baixar); baixar.json → 200
/baixar/mac/apple[/0.1.0-beta.4] → 307 …/macos/0.1.0-beta.4/MaWall-0.1.0-beta.4-macos-arm64.zip → 200 application/zip Content-Length 130100374
/baixar/mac/intel[/0.1.0-beta.4] → 307 …/macos/0.1.0-beta.4/MaWall-0.1.0-beta.4-macos-x64.zip  → 200 application/zip Content-Length 135709801
/baixar/windows[/0.1.0-beta.3]   → 307 …/MaWall-0.1.0-beta.3-windows-x64-setup.exe          → 200 Content-Length 120356773
Download inteiro + sha256sum (sem gravar em disco):
mac/apple  bytes=130100374 sha256=054b260b2e0c39b87f7244e7f863b0e7cee1724f8cf0a90f1f2341b766f9972f  = baixar.json = página
mac/intel  bytes=135709801 sha256=f251e781746386cb45033be8066970f18a8ce7f014e17a9a70468685070b40b6  = baixar.json = página
windows    bytes=120356773 sha256=8582f4bf94456cbd485681ddef60659dfb2b73ca17bc533d1100c3043dee6c41  = baixar.json = página (maiúsculas)
Listas da página a 360/390 (headless): 12 itens por aba, 0 com mais de 2 linhas; scrollWidth = clientWidth
```

### 2.7 Loja no ar no navegador (Edge 154 headless, com trava)

Rodei `live-loja.mjs`, `live-2.mjs` e `live-3.mjs` em `https://pedir.mawall.com.br/pedir/design`, segurando a trava `r3-browser.lock`. Usei um perfil novo por rodada, 360 e 390 px, claro e escuro. **Todo pedido que não fosse GET/HEAD/OPTIONS foi barrado no navegador**: os 12 barrados por rodada eram POSTs do Kaspersky desta máquina, nenhum da loja. A medida é o `messageLinesProbe` do próprio gate.

```
360/light welcome=true consoleDaLoja=0 excecoes=0 http>=400=0 | home-boas-vindas:0 home:0 rolada-50:0 rolada-100:0 produto:0 pedidos:0 cupons:2 conta:4
360/dark  (idem)   390/light (idem)   390/dark (idem)
→ mensagens com mais de 2 linhas: 0 em todas as telas. As 6 violações por rodada são da regra de folga do botão: cupons 2 (A4, 4 px) e conta 4 (A5, 0 px)
pop-up: termsLines=1 "mínimo R$ 20,00 · até 31/10"; painel 446 px (360) e 449 px (390)
"Na mesa": nenhum elemento visível em nenhuma tela (a mesa está desligada na Design)
security.js do MP na home: não carregado
etiquetas cortadas: 0/41 · 1º chip x=16 · banner background-color rgb(66,69,155) · cartões 134–182 px
entrada: logo <img> (imgs.search.brave.com), "Fishop Peixaria · Fishop", 0 violação · montador: h1 = nome, 21 px, 0 violação
```

O console mostrou 2 avisos de CSP (`object-src … child-src`) em toda página. Eles vêm do Kaspersky desta máquina, que reescreve a meta CSP no navegador e acrescenta `child-src https://me.kis.v2.scr.kaspersky-labs.com`. A CSP servida (lida por `curl`) termina em `object-src 'none'`, sem `child-src`. Não é defeito de produção.

### 2.8 `gate:local --required` em `c5dbbc63` (refeito por mim)

Rodei porque nenhum `gate:local` tinha passado na árvore exata da `main`. O da R4 foi na árvore antes do squash, sem a baseline regravada e sem o app do Mac, e o gate inclui os testes do desktop (etapa 29). Segurei a trava o tempo todo (renovada a cada 2 min) e a devolvi no fim.

```
gate-local verificador final: HEAD=c5dbbc63f348780bc12e708fc1491587e0cdc9cb start=2026-10-03T22:45:50Z
[29/53] app desktop (Electron com runtime simulado): OK (3.2s)
[32/53] unitarios da API: OK (328.3s)
[36/53] build do front: OK (98.0s)
[40/53] salao 3D no navegador (WebGL real, console e troca de tema): OK (35.1s)
[47/53] contratos da vitrine publica: OK (48.2s)
  # Brotli Q11 (commit e hashes normalizados): entrada 92310 B; entrada + preloads 118695 B; JS total 246246 B
[52/53] integracao (Postgres real): OK (710.7s)
[53/53] conta nova ponta a ponta (Postgres + Redis reais): OK (38.4s)
[gate:local] OK - 53 etapas verdes em 31.6 min (required).
end=2026-10-03T23:17:50Z
```

Duas notas honestas:
- **JS total da loja = 246.246 B, exatamente o teto** (folga zero). Passa, mas qualquer byte novo na loja vai reprovar. Isso é o "teto nunca sobe" funcionando; a próxima onda precisa pagar cada byte com corte.
- **Eu não rodei `pnpm install`.** Mesmo assim, na etapa 36 o próprio `pnpm` fez a conferência automática de dependências antes do build: "Lockfile is up to date, resolution step is skipped / Already up to date". Não mudou nada (o `node_modules/.modules.yaml` só teve a data regravada), e o recibo da R4 mostra a mesma coisa. As variáveis de ambiente que pus para desligar isso não pegaram.

---

## 3. Antes do commit (para o orquestrador)

- O topo novo do `CONTINUAR-LOJA-APP-V5.md`, em "Pendências técnicas", ainda diz que a galeria DoD20 "não foi feita". Ela foi feita em `c5dbbc63`: trocar a frase e listar A1–A5. Faltam os recibos #401–#409 (m13).
- `restaurant-os/docs/releases/evidence/loja-app-v5-screens/README.md`, linha 1i: a nota "O 'desfazer' da sacola saiu na R3" está errada. Ele saiu no #408, em 01/10, a pedido do dono (S31).
- `auditoria/loja-app-v5/galeria-final/`, `analise-20261001/`, as pastas novas de `correcoes-20261002/` e `fechamento-20261003/` estão fora do git. Os links do índice e dos documentos só funcionam se entrarem no mesmo commit.

---

## Atualização R5 (04/10/2026, fixer da R5)

O texto acima é o da verificação independente de 03/10 e ficou como estava. Esta seção diz o estado de cada item que a R5 tratou, depois da integração ([r5-gate.md](correcoes-20261002/r5-gate.md)), das duas revisões independentes ([pagamento](correcoes-20261002/r5-review-payment.md) e [UX](correcoes-20261002/r5-review-ux.md)) e do fixer ([r5-final.md](correcoes-20261002/r5-final.md)). Tudo isto é **local, sem commit**: a produção continua em `215a0044` até o merge da R5.

**Veredito do fixer: VERDE depois das correções.** Os defeitos de tela que deixaram esta verificação vermelha (A1–A5) estão fechados, assim como os 2 maiores que a revisão de UX da R5 achou na mesma classe. As guardas novas do gate reprovam a produção atual e passam na árvore final; a prova completa passou numa árvore só. O pagamento não mudou. O que sobra é do dono (lista no fim) ou dívida de código (m18).

### Os itens que a R5 tratou

| # | Item | Status agora | Evidência |
|---|---|---|---|
| A1 | Aviso "Saiu para entrega" com 3 linhas | CLOSED-PROVEN | 2 linhas em todas as 11 etapas do aviso, a 360 e 390 px (estados `aviso-*` do gate; `r5-final-menu-message-states.json`, 0 violação). Galeria 1p refeita: 2 linhas. Em `c5dbbc63` as mesmas guardas reprovam (`r5-final-antes-c5dbbc63-menu-message-states.txt`) |
| A2 | Checkout a 200% rolando para o lado | CLOSED-PROVEN | Estado `checkout-200-cartao`: `scrollWidth` = `clientWidth` (345 e 375); era 409. A revisão de UX achou valores partidos no mesmo resumo (m4): consertados e agora guardados (`unbrokenText`, `wholeWords`) |
| A3 | "Tentar novamente" do Clube sem estilo | CLOSED-PROVEN | Estado `conta-clube-fora`: texto a 17 px da borda, alvo de 45 px; contraste 14,5:1 no escuro (revisão de UX). Foto extra da galeria nos dois temas |
| A4 | Código do cupom a 4 px da borda | CLOSED-PROVEN | 8 px, alvo de 44 px (estado `cupons-codigo`). A revisão de UX achou o mesmo cupom quebrado a 200% (M1, maior): consertado (o cupom empilha com texto ampliado) e guardado pelo estado `cupons-codigo-200` (sem rolagem, "Aplicar" inteiro, código numa linha) |
| A5 | Linhas da Conta a 0 px | CLOSED-PROVEN pela regra escrita na sonda (`listRowCard`: 16 px contra o cartão) | A leitura da regra para linhas de lista continua WITH-OWNER (item 8 do veredito acima) |
| r4-final §5.7 | Cartão salvo + recusa por dado: "Confirmar" não destrava ao reabrir | CLOSED-PROVEN (jsdom com os componentes reais) | `saved-card-refusal.behavior.test.ts` com `CheckoutScreen`, `AccountCardPaymentForm` e `SavedCardPaymentForm` reais; mutações da revisão de pagamento reprovam o teste. No navegador (SDK dublado) a linha diz "Confirmar" e depois "Trocar" (`r5-final-ux/`). Contra o Mercado Pago de verdade: só o teste de cartão do dono (X5) |
| m13 | Recibos de #401–#409 fora do repositório | CLOSED-PROVEN no ramo (entra no commit) | `recibos-codex-401-409/` (1.313 arquivos, manifesto com SHA-256, varredura de segredos sem ocorrência), [r5-repositorio.md](correcoes-20261002/r5-repositorio.md) §1 |
| m14 | Galeria DoD20 | CLOSED-PROVEN, refeita na árvore final | 70 fotos, 0 violação das duas linhas em 56 medidas, 0 rolagem lateral; identidade `544cc57b…` (fontes). [RELATORIO](galeria-final/RELATORIO.md) |
| verify.md (Mac) | `package-mac.mjs` sem lockfile | CLOSED-PROVEN (zips não refeitos) | `apps/desktop/build/mac-builder/` com `package-lock.json` (283 pacotes, sha512); `npm ci` no contêiner dá a árvore idêntica à do comando antigo; testes do desktop 116/116 dentro do `gate:local` |
| §3 | Correções de documentação (CONTINUAR dizia que a galeria não estava feita; nota 1i do índice) | CLOSED-PROVEN | [r5-repositorio.md](correcoes-20261002/r5-repositorio.md) §3; índice regerado; checagem de links (233 links, 0 quebrado) |
| r4-final §5.6 | `delivery-pin-adjust` sem nova medida | CLOSED-PROVEN | Medido com o token do Mapbox pelo agente da loja: gravação escopada e verificação sem update, exit 0 (`r5-loja-menu-browser-delivery-pin-adjust.*`). O `pub03-contract` (dentro dos 1.478 testes da loja) prende as 2 entradas novas. Não refeito na prova final: o percurso só existe num build com o token, e o fixer não mexeu no pino nem no mapa |
| CONTINUAR | ~200 chaves `storefrontV5` com cara de mortas | CLOSED-PROVEN | 25 removidas por idioma com prova estática; 18 mantidas por dúvida, com motivo (r5-repositorio §4) |
| m18 | `App.tsx` gigante | OPEN (dívida de código, fora da R5) | — |

### O que as revisões da R5 acharam, e o que o fixer fez

| Origem | Item | Status | Evidência |
|---|---|---|---|
| UX M1 (maior) | Cupons a 200%: rolagem lateral a 360, "Aplicar" cortado a 390, código uma letra por linha | CLOSED-PROVEN | 345/345 e 375/375, corte 0, código em 1 linha; em `c5dbbc63` a guarda reprova (370 em 345; cortes de 113 e 107 px; 4 linhas) |
| UX M2 (maior) | "Cartão pronto para confirmar" com 3 linhas a 360 px (no ar) | CLOSED-PROVEN | "Cartão pronto": 2 linhas (estado `checkout-100-cartao`); em `c5dbbc63` reprova por 3 linhas |
| UX m2, m3, m4 | Linha do cartão salvo pulando de altura; selo de pago e valores partidos a 200% | CLOSED-PROVEN | r5-final §1; `selo-pago-200` e `checkout-200-cartao` com as provas novas |
| UX m1, m5, n1, n2 | Dois verbos no cartão salvo; o Clube fora do ar repetido; o aviso que fica 6 s; frases repetidas | OPEN (menores, com motivo em r5-final §7) | m1 mexe em `CheckoutScreen` (pagamento); m5 tira o único aviso falado; n1/n2 custam JS |
| Pagamento N1 | Título do expirado culpava a loja | CLOSED-PROVEN | "O pedido expirou" (neutro). A segunda metade ("Nada foi cobrado" num ticket pago que expira e é estornado) é texto de dinheiro anterior à R5: WITH-OWNER |
| Pagamento N2 | Cartão salvo só provado com o SDK dublado | WITH-OWNER (X5) | O teste de cartão real do dono |

### Placar dos 64 achados de 01/10, depois da R5

**55 CLOSED-PROVEN, 3 CLOSED-BY-OWNER-DECISION, 5 WITH-OWNER, 1 OPEN** (m18, dívida de código). Mudou só o m13 (OPEN → CLOSED-PROVEN). Fora dos 64: A1–A5, o cartão salvo, o lockfile do Mac, o `delivery-pin-adjust` e as correções de documentação estão fechados (tabela acima).

### A prova final (fixer, 04/10, 00:26–01:30 de Brasília, mesma árvore do começo ao fim)

| Prova | Resultado | Recibo |
|---|---|---|
| `gate:local --required` | 53/53 em 28,5 min | `correcoes-20261002/r5-final-gate-local.txt` |
| Loja beta, online e link público | PASS (10, 20 e 16 percursos; cartão e Pix com 0 controle coberto e 0 morto) | `r5-final-menu-browser-*` |
| Estados de mensagem | 40 estados, 106 rodadas, 108 mensagens e 203 botões, 0 violação | `r5-final-menu-message-states.*` |
| Os mesmos estados em `c5dbbc63` | Reprovam (78 violações em 16 estados): as guardas pegam os defeitos que estão no ar | `r5-final-antes-c5dbbc63-menu-message-states.*` |
| Recuperação de pagamento, cupom, deploy | 4/4, 11/11, 4/4 | `r5-final-menu-*` |
| Congelamento do pagamento, monitor sintético | 6/6 (sem repino), 24/24 | `r5-final-payment-rail-freeze.txt`, `r5-final-synthetic-monitor.txt` |
| Painel inteiro no contêiner Linux | 185/185, claro e escuro, `mode: verified` | `r5-final-web-browser-{light,dark}.txt` |
| Sonda da revisão de UX no build final | 57 cenários, 0 violação, 0 rolagem lateral | `r5-final-ux/` |
| JS total da loja | 246.188 B (teto 246.246, sem mudança; a base media 246.246) | etapa 47 do `gate:local` |
| Impressão da árvore | `9b538d52…` antes e depois | `r5-final-tree-fp.txt` |

**Com o dono, sem mudança:** cartão real de R$ 5 ou mais com estorno (X5); o app num Mac de verdade; a frase do Clube salva no banco; a loja Design (logo, capa e cupons de exemplo); a aceitação do 409 do cadastro (m6); o "Confirmar" do cartão com o teclado aberto; "Pedir de novo" sem memória do aparelho; o alcance da regra das 2 linhas para instruções e linhas de lista; e, novo, o corpo do expirado num ticket pago (N1).
