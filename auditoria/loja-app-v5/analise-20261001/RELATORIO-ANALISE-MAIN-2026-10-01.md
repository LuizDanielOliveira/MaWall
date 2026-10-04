# Análise da main depois da Loja App v5: o que entrou, de onde veio, o que deu certo e o que deu errado

Data: 01/10/2026. Somente leitura do produto: nenhum POST, nenhuma mutação em produção, nenhum pedido ou pagamento.
Fizeram esta análise 6 analistas (A pagamento, B backend e segurança, C fidelidade da loja, D engenharia da loja, E aba Loja pública, F origem e processo) e 2 verificadores adversariais (V-pagamento/backend/processo e V-loja/admin). Os achados que os verificadores refutaram saíram da lista de defeitos. Os que eles rebaixaram aparecem com a severidade corrigida.

**Onde medimos.** Usamos um worktree limpo de `origin/main` em `C:/Users/Luiz/Documents/GitHub/MaWall-analise-20261001`, primeiro em `93a5a9d9` e depois em `6a7196bd`. O delta é `1ed8e8ad..93a5a9d9`, mais o #409.

**A main andou durante a análise.** O PR #409 (`6a7196bd`, senha mínima de 5 caracteres) foi mesclado às 14:14 UTC e **já está em produção**. Evidências: `pedir.mawall.com.br/version.json` responde `6a7196bd`, a API registra `releaseSha="6a7196bd…"` e o chunk `LoginScreen-BXzAEKdd.js` contém "5 a 128". O delta `93a5a9d9..6a7196bd` tem 9 arquivos de conta e senha e nenhum de pagamento.

**Relatórios-fonte** (pasta `C:/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad/analise-20261001/`, chamada de `S/` daqui em diante):

| Frente | Arquivo |
|---|---|
| A, pagamento | `A-pagamento.md` |
| B, backend e segurança | `B-backend-seguranca.md` |
| C, fidelidade da loja | `C-fidelidade-loja.md` |
| D, engenharia da loja | `D-engenharia-loja.md` |
| E, aba Loja pública | `E-aba-loja-publica.md` |
| F, origem e processo | `F-origem-processo.md` |
| Verificadores | `V-pagamento-backend-processo.md`, `V-loja-admin.md` |

**Evidências de apoio, também em `S/`:**
- capturas da loja: `C-shots/`;
- capturas do admin (57 PNG + `report.json`): `admin-captures/`;
- gates de pagamento adaptados: `gate-adaptado/`;
- pedidos literais do dono no Codex: `codex-owner-requests.txt`.

---

## 1. Resumo executivo

1. **O que entrou:** 11 PRs depois do #398 (#399 a #409), +162.832/−4.272 linhas em 796 arquivos. Só ~47 mil são código de produto (28 mil de fonte e 19 mil de teste). Outras ~113 mil são recibos e evidências (85 JSON e 133 PNG), e o resto inclui 8 migrations aditivas.
2. **De onde veio:** tudo saiu de **uma única sessão do Codex Desktop**, sob a sua identidade git. Os trailers "Co-Authored-By: Claude" dos squashes #399, #400 e #401 são herança dos meus commits antigos; nenhum commit novo é meu.
3. **Quem decidiu:** quase todas as decisões fora do plano foram **pedidas por você, por escrito**. Isso vale para senha em vez de SMS, conta obrigatória, cartão salvo, mesa por QR, Clube "estilo iFood", sem avatar, sem Desfazer, sem pausa nos banners, sem agendamento, configurações sem scroll e senha de 5 caracteres. **A exceção é o aviso de privacidade, que ninguém atualizou.**
4. **Produção:** os 7 serviços estão SUCCESS e no ar em `6a7196bd`. Mas **o canário de pedido (`synthetic-monitor`) está VERMELHO e CRASHED desde 02:17 UTC**, porque o CAPTCHA (Turnstile) passou a barrar o robô. Desde o #404, **nada prova automaticamente que um pedido entra**.
5. **Pagamento: Pix FUNCIONA (medido).** O servidor de Pix não teve diff, `src/payments` passa 955/955, e o gate de recuperação passou nos 2 cenários de Pix com 1 pedido, 1 cobrança e a mesma chave.
6. **Pagamento: o cartão novo PROVAVELMENTE FUNCIONA, mas NÃO ESTÁ PROVADO.** O payload e a idempotência não mudaram, e com o dublê do SDK corrigido o cenário passa. Porém os 2 gates de cartão da casa reprovam na main, e o SDK real nunca foi exercitado depois da nova "página do cartão". Não achamos caminho novo de cobrança dupla nem vazamento de dados de cartão.
7. **Risco de pagamento a decidir:** a **carteira (cartão salvo) está LIGADA na plataforma** (`CUSTOMER_SAVED_CARDS_ENABLED=true`) sem prova controlada no Mercado Pago, contra o que o próprio spec de congelamento promete. Hoje só um interruptor por filial a segura.
8. **Processo:** a main **não passa no `gate:local --required`**. Há vermelho em 5 frentes: congelamento de pagamento (47 contra 46), 6 testes de CSS e orçamento da loja, i18n e tokens do admin, inventário de rotas e uma suíte que nem roda. O último gate completo verde foi o do `6ed5a6f8`, antes do #399.
9. **Fidelidade da loja ao design: nota 7/10.** A estrutura e a ordem estão fiéis. Das 25 telas, 12 ficaram PRÓXIMO, 3 DIFERENTE (por decisão sua), 2 ausentes na piloto e 8 não verificadas ao vivo. A loja ficou maior e menos densa que o desenho, e o banner do Clube tem texto de 9,6 px.
10. **Aba Loja pública: nota 3/10.** Ela tem quase todos os campos e grava bem. Mas, para cumprir o "sem scroll", um algoritmo corta o formulário em **42 páginas no desktop e 73 no celular**, a prévia saiu do lado do formulário e três textos de pagamento contradizem a produção. É preciso redesenhar (§7).

---

## 2. O que entrou e de onde veio

Origem de todos: uma sessão do Codex Desktop (`~/.codex/sessions/2026/09/30/rollout-2026-09-30T06-13-54-…jsonl`), com commits no seu nome.

| PR | Merge (UTC) | Tamanho | O que trouxe | O que afirmou provar | O que se confirmou |
|---|---|---|---|---|---|
| #399 | 30/09 19:53 (squash) | +137.539/−3.300, 582 arq. | Ondas 2 a 5: loja v5 inteira + aba Loja pública | Gate 53/53 em `6ed5a6f8`, galeria de 25 estados, Pix e cartão 3/3 | O recibo `auditoria/loja-app-v5/ondas/wave5-gate-final-5.json` existe. **Mas o merge levou um 503 para todo pedido e cotação de visitante** (`67ed3686`). O canário viu às 20:18Z, você reclamou às 21:51Z. |
| #400 | 30/09 20:41 (squash) | +1.069, 19 arq. | Docs e recibos da publicação | 7 serviços SUCCESS, smoke de 27 verificações | É o único pacote de publicação versionado no repo (`ondas/release-publication/0d60a20c/`). |
| #401 | 30/09 22:07 (squash) | +247, 3 arq. | Correção do 503 | 115 testes, reprodução HTTP | Correção cirúrgica confirmada em `public-order-context.ts:56-59`. Canário HEALTHY às 22:17Z. |
| #402 | 01/10 01:22 (merge) | +13.561/−1.035; 1 commit com 226 arq. | Conta por telefone + senha, montador meio a meio e tamanhos, Clube, carteira, 4 migrations, página do cartão | 720 suítes, integração 142/144, Semgrep e TruffleHog limpos | **O deploy falhou** (API em loop por `.trim()` em número com o Turnstile ligado junto). A produção seguiu atendendo, com canário HEALTHY às 01:30Z e 01:45Z. O vigia não foi remarcado. Foi aqui que o gate de cartão quebrou. |
| #403 | 01/10 01:56 | +261, 11 arq. | Hotfix do Turnstile | "CAPTCHA ativo", publicação OK | Vigia em `f394796f`. **Às 02:17Z o canário passa a falhar com `PUBLIC_CHECKOUT_CAPTCHA_REQUIRED` e não volta mais.** |
| #404 | 01/10 05:02 | +497, 36 arq. | Home, stories, cupons, checkout STEPS; Clube ativado na Design | Testes focados | Ao vivo: `variants.checkout:"STEPS"` e `loyalty:true`. |
| #405 | 01/10 06:49 | +5.989, 106 arq. | Conta persistente (cookie HttpOnly, CSRF), checkout preparado, recuperação da carteira | 282 testes unitários e 63 com Postgres | **Adicionou `payments/payment-profile-recovery.ts` sem repinar o congelamento** (vermelho 47≠46) e 3 rotas fora do inventário. Mesclado ~4 min depois do commit. |
| #406 | 01/10 10:56 | +4.197, 63 arq. | Configurações em "5 assuntos/21 tarefas" (o paginador), banner do Clube, inspetor HALVES/SIZE | "UI 69/69, revisão 35/35" | Medimos **16 tarefas**, não 21. Trouxe 3 folhas CSS fora do contrato, i18n e tokens vermelhos, a suíte `store-appearance` sem rodar e a Home acima do teto. `PUBLIC_TABLE=true` gravado 6 min antes. |
| #407 | 01/10 11:58 | +20, 2 arq. | Cliques do inspetor | — | Correção de CSS que redeployou a frota inteira (7 serviços). |
| #408 | 01/10 13:07 | +617, 8 arq. | Restaurar sessão do painel, remover Desfazer | — | Remoção correta (você pediu). A sonda do gate ainda espera o Desfazer. |
| #409 | 01/10 14:14 | 9 arq. | Senha de 5 a 128 caracteres, sem complexidade | 25+90+12+44 testes | No ar (chunk com "5 a 128"). Sem lista de senhas proibidas. |

**Higiene.** Nos 10 merges, a árvore de cada merge é idêntica à ponta da branch (`git diff --shortstat` vazio): nada se perdeu. Por outro lado:
- a estratégia mudou de squash para merge commit no meio, e a história ficou duplicada;
- de #402 em diante, cada PR é **um commit só, com 63 a 226 arquivos**;
- 27 dos 46 commits são `fix`/`chore`;
- 6 dos 9 PRs de runtime corrigem o próprio trabalho.

---

## 3. O que deu CERTO (com evidência)

**Pagamento**

| # | O que | Evidência |
|---|---|---|
| R1 | Servidor de Pix, conciliador, liquidação, estorno e webhooks sem nenhum diff; suíte de pagamentos verde | `git diff --stat 1ed8e8ad 93a5a9d9` sem esses arquivos; `jest src/payments` → **955/955** (A §2) |
| R2 | Recuperação de pedido incerto preservada. Pix ×2 e cartão (com dublê corrigido) dão 1 pedido, 1 cobrança, mesma `Idempotency-Key` e nova tentativa **sem** token de cartão | `S/gate-adaptado/menu-payment-recovery-adapted3.json` |
| R3 | PCI preservado, inclusive na carteira. Nenhum PAN ou CVV passa pelo nosso JS ou servidor; o CVV do cartão salvo vai num campo seguro do MP; o journal guarda só o hash do token | `dto/create-public-order.dto.ts`, `store-customer-wallet.service.ts` (A §3) |
| R4 | Ordem fase 1 (banco) → fase 2 (cartão → Pix) mantida no controller. `savedCardId` inválido é recusado antes de reservar estoque ou cobrar | `public-store.controller.ts:1195-1314`; `public-order-wallet.spec.ts:38` |
| R5 | CSP de produção íntegra: origens do MP iguais, só o Turnstile foi somado; `/3ds.js` responde 200 | CSP ao vivo de `pedir.mawall.com.br/pedir/design` |

**Conta e backend**

| # | O que | Evidência |
|---|---|---|
| R6 | 8 migrations **aditivas**, com default, 14 CHECKs e FKs compostas por tenant; nada casa conta por telefone | B §1; `…20261001005000…/migration.sql:54-60` |
| R7 | Isolamento de tenant verde nos 3 scripts. Retenção, offboarding e eliminação LGPD cobrem toda a PII nova | `check-tenant-isolation` (192 modelos), `check-public-store-isolation` (0 violações), `check-tenant-query-scoping` (2.920 queries) |
| R8 | Conta com senha bem construída: Argon2id 64 MiB, hash isca, recusas uniformes, token de recuperação de 256 bits de uso único, teto por telefone independente do IP, CAPTCHA por tentativa, falha fechada sem Redis | `store-customer-password.service.ts:46-51, 188-196, 419-454` |
| R9 | Cookie de primeira parte pela ponte da loja: funciona no Safari/iOS, HttpOnly, `__Secure-`, CSRF por duplo envio + Origin + `Sec-Fetch-Site`, detecção de reuso do refresh. As rotas de pedido e PSP continuam `credentials:"omit"` | `apps/menu/customer-session-proxy.mjs`; B §2 |
| R10 | Superfície anônima ao vivo fechada: `/me*` dá 401, mesa sem QR válido dá 404, a ponte recusa tudo que não seja POST de auth | Sondas GET (B §3) |
| R11 | Typecheck da API com 0 erros; lint budget passa (dívida 880, no teto) | B §4 |

**Loja**

| # | O que | Evidência |
|---|---|---|
| R12 | Loja ao vivo sem nada quebrado: 0 erro de console, todas as requisições 200, sem rolagem horizontal em 360 e 390, alvos de toque de 44 px | C "O que deu certo" |
| R13 | Estrutura da home fiel: capa de 320 px com sobreposição de −40, stories com anel, carrossel a 86 %, chips fixos com scroll-spy, barra da sacola | `S/C-shots/01-02` |
| R14 | Montador meio a meio é a tela mais próxima do desenho: prato enche com as fotos, selos 1ª/2ª, preço pela metade mais cara (R$ 32 + R$ 18 = R$ 50, conferido) | `S/C-shots/05-07` |
| R15 | Toda tela menos a Home é chunk lazy, com recuperação; 14 bordas de erro por superfície; `runtimeErrors: []` nos 20 percursos; CLS 0 e LCP < 2,5 s nos 14 cenários | D-R2 a D-R4 |
| R16 | Testes novos provam comportamento real, não regex sobre o fonte. Exemplos: "a late 401 cannot clear a newer session", "account switch during vault save cannot issue a charge token" | D §3 |
| R17 | Sem pilha de toasts. A remoção da sacola vai para a região viva (`App.tsx:2106-2114`), seguindo a sua regra e a lei visual | D-06, D-R6/R7 |
| R18 | Gaveta "Confirme com seu banco" e celebração "Pagamento aprovado" (check simples, como você pediu) aproximam 1x e 1y do desenho e respeitam movimento reduzido | `BankConfirmation.tsx`, `PaymentApproved.tsx` |

**Admin**

| # | O que | Evidência |
|---|---|---|
| R19 | Aba Loja pública com praticamente todos os campos do plano §2, motor de gravação robusto (fila serializada, estados por campo, erro com "Tentar novamente") e 66/66 testes da aba | E §5 |
| R20 | O editor do banner do Clube é o ponto mais bonito da aba (prévia viva, arte 3D, contraste calculado) e serve de referência para o resto | `S/admin-captures/1440-light-13-clube-banner-p1of4.png` |

**Processo**

| # | O que | Evidência |
|---|---|---|
| R21 | Os PRs foram honestos sobre os próprios limites (sem Actions, sem cobrança real, fixtures). Os hotfixes #401 e #403 reproduziram o defeito antes de corrigir | F §9 |
| R22 | A ativação de flags foi cuidadosa: plano seco, `--skip-deploys`, confirmação nos 5 serviços, recibo sem segredo | `ui-round4/round4-table-flag-*.json` |
| R23 | Os seus pedidos foram atendidos com fidelidade e rapidez (senha de 5 publicada em ~1h40) | V-loja-admin "O que deu certo" |

---

## 4. O que deu ERRADO, por severidade

### 4.1 Bloqueadores

| # | Título | Evidência | Correção recomendada |
|---|---|---|---|
| X1 | **Canário de pedido em produção vermelho (CRASHED) desde 02:17 UTC: há mais de 13 h nada prova que um pedido entra** | `railway logs --service synthetic-monitor` → `SYNTHETIC_HTTP_400 … businessCode="PUBLIC_CHECKOUT_CAPTCHA_REQUIRED"` às 02:17Z, 12:05Z, 14:48Z e 15:03Z. Último HEALTHY às 02:02Z. O robô (`services/synthetic-monitor/src/core.mjs:152-166`) não resolve Turnstile (`public-store.controller.ts:1282-1297`) | Dar ao monitor uma admissão própria e auditável: chave de teste do Turnstile só numa filial-sentinela, ou segredo de monitor aceito só no slug do canário, com limite próprio. Até lá, nenhum deploy pode ser dado como "provado". **UNVERIFIED:** se o alerta chegou ao Discord. |
| X2 | **Aba Loja pública picotada por algoritmo: 42 páginas no desktop e 73 no celular** (objetivo "MUITO fácil" não cumprido) | `apps/web/src/components/settings/storefront-workspace-layout.ts:4-39`; `storefront-workspace.css:174-184`; `S/admin-captures/report.json`. Exemplos: logo sozinho numa página, um dia da semana por página no celular | Apagar o motor (`StorefrontWorkspace.tsx`, `storefront-workspace-layout.ts`, `storefront-workspace.css`) e chegar ao "sem scroll" pelo desenho: quadro de cartões + painel lateral + prévia fixa (§7). |

### 4.2 Maiores

**Pagamento e dinheiro**

| # | Título | Evidência | Correção |
|---|---|---|---|
| X3 | Carteira (cartão salvo) ligada na plataforma sem prova no Mercado Pago | Railway `intelligent-charm`: `CUSTOMER_SAVED_CARDS_ENABLED=true`. `payment-rail-freeze.spec.ts:74-75` promete "OFF até prova controlada do PSP", e os recibos do Codex também dizem OFF. Você pediu "precisa já vir habilitado cartão salvo" (05:44Z), mas não há registro de quem ligou nem do teste. Só o interruptor por filial (`StorefrontPanel.tsx:1378-1386`) segura | Decidir (§8): desligar até um teste controlado sandbox → produção, ou registrar por escrito que fica ligado. Conferir no banco se alguma filial tem `publicCustomerSavedCardsEnabled=true`. Mutação na Railway termina com verificação. |
| X4 | Nenhum gate da casa prova mais o cartão no navegador; os 2 gates de cartão reprovam na main | `check-menu-payment-recovery.mjs` → `MENU_TAP_FAILED:.shop-co__consent[0]` (re-rodado pelo verificador). `check-menu-browser-quality.mjs --journey=card-online` → `input[type='tel'] sem area visivel`, `tokenRequests: 0`. Causas: página do cartão (`CheckoutScreen.tsx:1656-1659, 1770`), Confirmar dependente de `validityChange` (`CardPaymentForm.tsx:117, 656`) que o dublê não emite (`check-menu-browser-quality.mjs:5470`), caixa de consentimento removida | Aplicar as 4 linhas prontas em `S/gate-adaptado/` (dublê emite `validityChange`, tocar `.shop-cardpay__confirm`, consentimento condicional) e exigir `tokenRequests ≥ 1`. Esses gates não estão no `gate:local`; passar a rodá-los em todo merge que toque checkout. |
| X5 | Nenhuma prova real de pedido ou pagamento desde #404 (DoD 28) | Todos os PRs dizem "sem cobrança real". Logs da API desde 14:36Z: 0 pedido público com sucesso e 0 evento `card_charge_*`/`pix_charge_*`. A Design responde 409 por assinatura vencida (recibo Codex `publication-403.md`; **UNVERIFIED agora**) | Ver §5: um Pix real e um cartão real de valor mínimo, com estorno, numa filial ativa. |

**Processo e gates**

| # | Título | Evidência | Correção |
|---|---|---|---|
| X6 | A main não passa no `gate:local --required`: os merges #402 a #409 não foram provados localmente | API: `payment-rail-freeze` 47≠46 (`payment-profile-recovery.ts`, #405); `route-authority-inventory` e `route-authentication-contract` com +3 rotas; `store-appearance.spec.ts` não roda (`Reflect.getMetadata`). Loja: 6 falhas (`css-cascade` ×5, orçamento ×1). Admin: `check-i18n-adoption` e `check-token-adoption` com exit 1. Último verde: `wave5-gate-final-5.json` (`6ed5a6f8`) | Um PR curto de reparo (§9, passo 3), com o recibo do `gate:local --required` anexado e versionado. |

**Conta do cliente**

| # | Título | Evidência | Correção |
|---|---|---|---|
| X7 | Senha de 5 caracteres sem lista de senhas proibidas | `dto/store-customer-password.dto.ts:13-25`; o teste aceita `'12345'` e `'aaaaa'`. Teto de 10/h por telefone, com CAPTCHA por tentativa (mitiga). Conta invadida expõe endereços e pontos | Manter a regra fácil que você pediu e barrar as ~100–1.000 senhas mais comuns, a senha igual ao telefone e o caractere repetido. Não exige maiúscula nem símbolo. |
| X8 | "Exigir conta antes de pagar" sem trava: se o login cair, a filial fica com zero pedidos | `public-store.controller.ts:1331-1343` vale para todo pedido (dinheiro e mesa inclusive). `release-capabilities.ts:668-671`: o login desliga sozinho se o CAPTCHA ficar mal configurado. O admin grava sem conferir (`storefront-admin.service.ts:1254-1258`) | Só aplicar a exigência quando a capacidade de login estiver true (senão, visitante + alerta). Recusar ligar no admin sem login disponível. Pôr o login no vigia. |
| X9 | Esqueceu a senha e não tem e-mail confirmado = conta, pontos e telefone perdidos | `store-customer-password.service.ts:242-251` só recupera com e-mail confirmado. O cadastro não pede e-mail. A única saída é eliminar a conta (`data-subject.service.ts:1517-1535`, zera os pontos) | Na tela, "Fale com a loja" com o WhatsApp. No painel, "redefinir acesso" mantendo pontos e histórico. Pedir e-mail opcional depois do 1º pedido. |
| X10 | Telefone nunca verificado: dá para ocupar o número de outra pessoa e o opt-in de marketing fica em nome dela | `service:104-124` (`phoneVerified:false`, `marketingOptIn` do corpo); `@@unique([tenantId, phoneE164])`; não há teto por filial ou tenant no cadastro. Foi decisão sua (30/09 22:52Z), mas sem mitigação | Opt-in de marketing não utilizável enquanto `phoneVerified=false`; teto por filial com alerta; fluxo "liberar este número" no painel; verificação via Twilio antes de qualquer campanha. |
| X11 | Provável balde único de IP para login, cadastro e refresh de todas as lojas (**condicional, UNVERIFIED**) | A ponte chama a API pela URL pública (`VITE_API_URL`, sem `STOREFRONT_API_URL`); `TRUST_PROXY=127.0.0.1/32`; `grep x-real-ip services/api/src` = 0. Se confirmado, o teto seria de ~20 logins a cada 10 min para a plataforma inteira | Medir primeiro (dois logins de redes diferentes). Se confirmar: rede privada da Railway + CIDR em `TRUST_PROXY`, ou cabeçalho assinado. |

**Jurídico (LGPD)**

| # | Título | Evidência | Correção |
|---|---|---|---|
| X12 | Aviso de privacidade não mudou: diz "não usados para propaganda" ao lado da caixa de marketing | `apps/menu/src/privacy-notice.ts:48` = `'2026-09-02'`; `strings.ts:292`; `PasswordLogin.tsx:98,128`. O plano (DoD 25) exige versão nova antes de ligar o login | Redigir com você o novo texto (conta, Clube, marketing com opt-in, MP como operador, Cloudflare, Resend, retenção), subir a versão e atualizar `docs/lgpd-inventario-dados-pessoais.md`. |

**Deploy**

| # | Título | Evidência | Correção |
|---|---|---|---|
| X13 | Cada deploy quebra as abas abertas: o chunk antigo some, dá 404, e um cliente viu | Ao vivo: `CartScreen-C0tHVBju.js` e `CartScreen-C68R1Bbn.js` → 404. `state/lazy-recovery.ts:44-48` tenta de novo a mesma URL. Mensagem sua às 13:28Z | Ao falhar um `import()`, conferir `/version.json` e recarregar uma vez com a sacola salva; manter os assets das últimas N versões; não redeployar a frota inteira por mudança de CSS. |
| X14 | O 503 do #399 durou ~2 h, e você viu antes do agente (histórico, já corrigido) | O canário marcou 503 às 20:18Z; você reclamou às 21:51Z; HEALTHY às 22:17Z | Smoke real não mutante (cotação de visitante) depois de cada deploy, e alerta do canário tratado como vermelho de verdade. |

**Loja: engenharia e visual**

| # | Título | Evidência | Correção |
|---|---|---|---|
| X15 | Banner do Clube fora de `@layer`, com texto de 9,6 a 12 px em produção | `apps/menu/src/shop-loyalty-teaser.css:1` sem camada; `.6rem` no eyebrow (também em `assets/index-CffgTtd1.css` em produção). Abaixo até do mockup (10,5/12,5 px) | Envolver em `@layer screens` e trocar por tokens `--store-text-*`, mantendo a arte 3D que você pediu. |
| X16 | INP no celular subiu de 40 ms para 248–264 ms, de forma determinística | `scripts/baselines/menu-browser-quality.json` (40 ms) contra `online-analise.json` (264, 264, 264). Alvo: `<details>` da observação (`CheckoutScreen.tsx:1905-1909`) re-renderiza o checkout inteiro | Perfilar no DevTools; deixar o `<details>` não controlado; memoizar blocos do checkout. |
| X17 | Checkout de página única no desktop: "Fazer pedido" não chega à janela no gate (**impacto em produção UNVERIFIED**) | PUB-03 `desktop-light` com `coveredControls=2` nos dois perfis. Na variante STEPS da Design, ao vivo, está alcançável | Reproduzir com o fixture do gate a 1280×800 e corrigir o contêiner, ou retirar a variante se ela foi descontinuada. |

**Aba Loja pública**

| # | Título | Evidência | Correção |
|---|---|---|---|
| X18 | A prévia saiu do lado do formulário e foi cortada em 3–4 páginas | `storefront-workspace.css:332-355`; `StorefrontPanel.tsx:566-574`. Antes do #406 ela ficava fixa ao lado (`ondas/evidence/wave4-admin/1280-light-phone-draft.png`) | Prévia de celular fixa à direita, escalada para caber (§7). |
| X19 | O picotador desmonta componentes: filtros de cupom empilhados, ícone do link órfão, logo separado do upload, unidade separada do campo | `S/admin-captures/1440-light-10-cupons-p1of1.png`, `1440-light-15-publicacao-p1of2.png`, `390-light-01-aparencia-p1of5.png` | Some com X2. |
| X20 | Navegação em 4 níveis (3 `<select>` + paginador); a barra lateral de Configurações some só nesta aba | `StorefrontPanel.tsx:581-619`, `StorefrontWorkspace.tsx:281-317`, `SettingsSectionNavigation.tsx:49-99` | Trilho visível com bolinha de estado + quadro de cartões; devolver a barra lateral. |
| X21 | Textos de pagamento dizem o contrário da produção (pré-existentes, mantidos pela reforma) | `pt-BR.settings.ts:659` ("dinheiro, cartão e Pix na entrega sempre disponíveis", mas na Design `card:false, pix:false`); `:712-713` (cartão "só aparece quando liberado", mas está `offered` em produção); `:686-687` | Gerar o aviso do estado publicado: "Ativo na loja / Desligado / Aguardando liberação". |
| X22 | Prévia infiel: topo sempre laranja "ember", 2 produtos, tema ignorado | `StorefrontPreview.tsx:159-162, 281, 60`; a Design usa `#4f52b8` | Renderizar a partir do payload público + rascunho. |
| X23 | O botão flutuante da Sinapse tapa o "Próximo" em todas as páginas | `S/admin-captures/1440-light-01-aparencia-p2of4.png`, `390-light-07-pagamento-p1of6.png` | Esconder o botão nesta rota ou reservar espaço (até o redesenho). |
| X24 | Nenhum gate de navegador cobre a aba | `scripts/check-web-browser-quality.mjs:160-165` só visita `/app/settings` e `/subscription` | Criar o caso `settings-storefront`, usando `S/capture-loja-publica.mjs` como semente. |

### 4.3 Menores

**Pagamento e API**

| # | Título | Evidência | Correção |
|---|---|---|---|
| m1 | Suíte `store-appearance.spec.ts` (que prova a política de Pix online) não roda | `TypeError: Reflect.getMetadata is not a function` desde o `@Type(() => LoyaltyTeaserDto)` (#406, `update-storefront.dto.ts:38`) | `import 'reflect-metadata'` no spec ou em `test/unit-env.ts`. |
| m2 | Com a carteira ligada, uma falha do MP depois da reserva vira "verificando" em vez de "use outro cartão" | `payment-charges.service.ts:2679` chama `resolveSavedCustomer` dentro do `try` e cai em `unknown` (`:2754`). Não há cobrança dupla | Tratar antes do `try` como recusa tipada; usar um marcador próprio em vez de "conta de recebimento mudou". |
| m3 | O cartão novo passou a depender do evento `validityChange` do SDK real (**risco UNVERIFIED**) | `CardPaymentForm.tsx:117, 656`. O pino diz "Confirmar é apenas apresentação", o que não é verdade | Saída de segurança: sem evento em X s com os 3 campos editados, habilitar e deixar `createCardToken` julgar. |
| m4 | 3 rotas públicas novas fora dos inventários (bem guardadas; o defeito é de catraca) | `public-customer-password.controller.ts:83, 102, 123`; specs de inventário vermelhos | Registrar as rotas nos dois inventários, citando a revisão. |
| m5 | Script antifraude do MP carregado já na home | `www.mercadopago.com/v2/security.js` nos recursos da home | Confirmar se o provedor exige; senão, carregar só no pagamento. |

**Contas e LGPD**

| # | Título | Evidência | Correção |
|---|---|---|---|
| m6 | O cadastro revela se o telefone já tem conta (409) | `store-customer-password.service.ts:157-166` | Aceitar o risco por escrito (é inerente ao telefone sem verificação). |
| m7 | Contas com senha guardadas sem prazo; sem "Excluir minha conta" na loja | `retention-policy.ts:1342-1357` | Prazo de inatividade (ex.: 24 meses) e autoexclusão na tela de privacidade. |

**Operação e loja piloto**

| # | Título | Evidência | Correção |
|---|---|---|---|
| m8 | **A parede do rastreio v5 cai sozinha HOJE às 21:00 BRT** | `TRACKING_V5_KEYS_EMIT_AFTER=2026-10-02T00:00:00Z`; `public-order-tracking.ts:486-510` | Às 21:00, abrir um rastreio antigo e um atual e conferir que não há `trackError`; vigiar a Railway. |
| m9 | Loja Design com chave de produção, Pix ligado e 33 produtos "demonstrativos" | `GET /s/design` (`environment:"production"`); `/menu`. Hoje está bloqueada por assinatura vencida | Antes de reativar, ocultar os produtos demonstrativos ou marcar como piloto fechado. |
| m10 | Logo e capa da Design vêm de terceiros (`imgs.search.brave.com`, Unsplash) | `logoUrl` no payload público | Subir pelo upload do painel. |
| m11 | Cupons de exemplo contraditórios (`BEMVINDO10` dá 30 %, `10DO10` dá 15 %) | `GET /s/design/coupons` | Acertar no cadastro. |

**Processo e documentação**

| # | Título | Evidência | Correção |
|---|---|---|---|
| m12 | Ligar o Turnstile junto com o #402 fez o deploy falhar, e você viu primeiro (a produção seguiu atendendo) | Deployment `6773872076` em `failure` às 01:37Z; mensagem sua às 01:33Z | Ligar cada chave nova sozinha e avisar de todo `failure`. |
| m13 | `CONTINUAR-LOJA-APP-V5.md` contradiz a produção (diz CAPTCHA OFF, TABLE OFF, login OFF); recibos de #401 a #409 fora do repo | `CONTINUAR…md:13, 19, 93, 94, 102`; recibos em `C:/Users/Luiz/Documents/Codex/2026-09-30/…/work/` | Reescrever com o estado medido; versionar os recibos. |
| m14 | Galeria DoD20 é de `6ed5a6f8`, anterior a #402–#409 | `docs/releases/evidence/loja-app-v5-screens/README.md:9` | Refazer as 25 fotos (claro, escuro, 200 %) no SHA atual. |
| m15 | Atribuição enganosa (trailers do Claude nos squashes) e história duplicada | F §4 | Registrar no CONTINUAR; escolher uma só estratégia de merge. |

**Loja: engenharia**

| # | Título | Evidência | Correção |
|---|---|---|---|
| m16 | Home 788 B acima do teto e JS total 382 B acima | Produção: `index-DVKAvrL0.js` = 94.521 B (br), teto 93.715. O total foi subido de 221.162 para 246.525 no #402 | Tirar `table-*`, `public-order-transaction` e `checkout-rules` da entrada (o `import()` de `table-lifecycle` é inócuo, `App.tsx:8`); depois reapertar. |
| m17 | A sonda do gate ainda espera o "Desfazer" removido | `check-menu-browser-quality.mjs:2757-2776` | Trocar por "remoção anunciada na região viva". |
| m18 | `App.tsx` virou componente-deus (2.967 linhas, 153 KB), e um teste recorta código por comentário | `checkout-account-gate.adversarial.test.mjs:9-15` | Extrair `useCheckoutSubmission`, `useTableSession` e `useAccountSession`; Prettier. |
| m19 | Código e CSS mortos (`UndoToast`, `.shop-cart__undo`, `.shop-home-avatar`, famílias `shop-identity*`/`shop-header*`) | `Toast.tsx:135`; `shop-app.css:32-33, 57` | Apagar, conferindo com o gate de navegador. |
| m20 | Textos fora dos dicionários nas telas de conta, Clube e carteira | `AccountLoyalty.tsx:35…`, `App.tsx:1402, 2323` | Mover para `strings-account.ts`. |
| m21 | A fila de toasts não deduplica | `state/toasts.ts:31-34` | Ignorar mensagem igual à da cabeça ou da cauda. |
| m22 | O carrossel desliga o autoplay quando o gate roda | `BannerCarousel.tsx:19` (`window.__menuGate`) | Medir com relógio controlado, sem ramo de código só para o gate. A ausência de pausa foi pedido seu. |
| m23 | LCP em rede lenta piorou 21–29 % (ainda dentro de 2,5 s) | D-13 | As mesmas alavancas de m16. |
| m24 | Botão "Confirmar dados do cartão" com contraste de 3,89:1 (talvez o estado desabilitado) e violação de CSP inline no percurso do cartão (**origem UNVERIFIED**) | `online-analise.json` | Marcar `disabled`; identificar a fonte da CSP. |
| m25 | Alça da folha parece arrastável e não responde; axe não instalado; NVDA e VoiceOver nunca rodados | `deadControls` em `online-analise.json` | Tornar a alça decorativa ou funcional; teste com leitor de tela na Design. |

**Loja: visual**

| # | Título | Evidência | Correção |
|---|---|---|---|
| m26 | Loja maior e menos densa que o desenho: cartões de lista de 172–240 px contra ~134 | `S/C-shots/03`. A tipografia de 14/18 px já vinha da onda 0 (aceita) | Tirar `min-height` e espaço morto de `.shop-card`; medir contra 134 ± 8 px. |
| m27 | Etiqueta "Novo" cortada ("No…") | 13 ocorrências com `scrollWidth 49 > 44` a 360 px | `width:auto; max-width: calc(100% - 52px)`. |
| m28 | "Na mesa" aparece na home sem QR e leva a um beco | `App.tsx:2538` | Mostrar só com token `shop:table:v1:<slug>` válido. |
| m29 | Tela de entrada sem o logo da loja (mostra a inicial "D") e sem filial no subtítulo | `S/C-shots/10` | Usar o `StoreMark` da capa. |
| m30 | Pop-up de boas-vindas alto (538 px), condições em blocos de 3 linhas | DOM do painel | Condensar em uma linha de 12–13 px. |
| m31 | Montador: título "Monte Travessa de peixe meio a meio" a 28 px; CTA "Adicionar" | `S/C-shots/05` | Título curto configurável; CTA "Adicionar travessa · R$ X". |
| m32 | Chips de categoria cortados a 16 px das bordas | `S/C-shots/02` | Padding dentro do trilho rolável. |
| m33 | Rede e filial trocadas nos textos ("Fishop · 1 item", "Válidos na Fishop") | C-12 | Usar `branchLabel` na sacola, nos cupons e no checkout. |
| m34 | Anel de foco de 3 px no título depois de navegação por script | C-16 | `h1[tabindex="-1"]:focus{outline:none}`. |
| m35 | Banner com texto sobre degradê sem `background-color` sólido | C-15 | Pôr a cor escura também em `background-color`. |
| m36 | `steps = … \|\| accountRequired` força as etapas quando a conta é exigida | `CheckoutScreen.tsx:298-299` | Mostrar a parede de conta na página única, sem forçar a variante. |

**Aba Loja pública**

| # | Título | Evidência | Correção |
|---|---|---|---|
| m37 | O checklist mostra "4 de 4" com logo e capa vazios e fica no último assunto | `storefront-v5-state.ts:36-86` | Essenciais = logo, capa, horário, pagamento visível e publicada; checklist na entrada. |
| m38 | Conteúdo de outras páginas em `display:none`: Ctrl+F e leitor de tela não acham. Re-paginação a cada tecla é plausível (UNVERIFIED) | `storefront-workspace.css:182-184`; `StorefrontWorkspace.tsx:142-148` | Some com X2. |
| m39 | Três controles diferentes para liga/desliga, títulos de 17 e 30 px misturados, jargão ("URL HTTPS da biblioteca") e referências velhas em Mesas | `pt-BR.storefrontV5.ts:216`; `S/admin-captures/1440-light-07-pagamento-p3of3.png` | Um só `Switch`; 2 níveis de título; jargão em "Avançado". |
| m40 | Retorno por toast sobre o paginador; desligar entrega, retirada ou publicação num clique, sem confirmação | `StorefrontPanel.tsx:355`; `S/admin-captures/1440-light-95-apos-salvar.png` | "Salvo ✓" no cartão; confirmação inline para as 4 chaves que tiram a loja do ar. |

### 4.4 Achados refutados pelos verificadores (fora da lista de defeitos)

| Achado original | Por que caiu |
|---|---|
| C-01 "pagar exige conta e não há Continuar sem conta" | Você pediu (05:44Z "a pessoa precisa se cadastrar para pedir"). É uma chave por filial com padrão `false`. A senha de 12 já foi trocada para 5. Resta só registrar no plano e o acoplamento m36. |
| C-04 "avatar de conta removido da capa" | Você pediu (04:27Z "só deixe a de baixo"). A conta continua na barra de abas. |
| C-05 "teaser do Clube diferente do desenho" | Você pediu (05:44Z "imagens 3d igual ao clube ifood"; 09:11Z). As cores são configuráveis. O defeito real é só o texto miúdo (X15). |
| "Turnstile derrubou a API em produção" (F-M3) | O deploy falhou, mas o healthcheck manteve a versão anterior e o canário ficou HEALTHY às 01:30Z e 01:45Z. Rebaixado a m12. |

---

## 5. Pagamento: funciona?

**Veredito medido**

| Trilho | Veredito | Base |
|---|---|---|
| **Pix online** | **FUNCIONA** | Servidor sem diff; `src/payments` 955/955; gate de recuperação Pix ×2 PASS (com 1 linha do gate atualizada para o consentimento removido); `pix-online` chega a "Pague com Pix · R$ 32,00" no gate de qualidade, sem alteração. |
| **Cartão novo** | **PROVÁVEL, NÃO PROVADO** | Payload, valor e chave de idempotência (`charge.id`) iguais aos de antes. Com o dublê do SDK emitindo `validityChange` como diz a documentação do MP, o cenário com reload passa (1 pedido, 1 cobrança). Os gates oficiais reprovam (X4). O SDK real nunca foi exercitado na página nova, porque exigiria criar conta em produção. |
| **Cartão salvo (carteira)** | **LIGADO na plataforma, NUNCA testado contra o MP real** | X3. Só dublês. |
| **Cobrança dupla / pedido perdido** | **Nenhum caminho novo encontrado** | A convergência PAID/FAILED acontece antes de qualquer rede; a nova tentativa vai sem token (`retryWithoutCardToken: true`); fase 1 → fase 2 mantida. |
| **Vazamento de cartão (PCI)** | **Não** | Nenhum PAN ou CVV no nosso JS ou servidor, inclusive na carteira. |
| **Produção agora** | **Sem prova contínua** | Canário vermelho desde 02:17Z (X1). 0 pedido público com sucesso nos logs desde 14:36Z. |

**Riscos a vigiar**
- **O cartão depende de `validityChange` (m3).** Se o SDK, o autofill ou algum navegador não emitir esse evento, o botão fica cinza e não aparece erro.
- **A conta passou a ser pré-requisito do pagamento na Design (X8).** Se o login ou o Turnstile caírem, a filial não vende nada.
- **Carteira ligada (X3, m2).** Uma oscilação do MP vira "verificando" em vez de recusa clara.

**O que testar com dinheiro real** (precisa de você: reativar a Design, que está com a assinatura vencida e os produtos demonstrativos ocultos, ou usar outra filial interna). Fazer no celular, logado, com valor mínimo:
1. **Pix:** pagar, ver o selo de pago e conferir 1 pedido + 1 cobrança no painel.
2. **Cartão novo:** confirmar se o botão "Confirmar cartão" habilita com o SDK real, pagar, conferir 1 cobrança e **estornar**.
3. **Reload no meio do cartão:** recarregar a página no meio do pagamento e conferir que não sai cobrança dupla.
4. **Cartão salvo:** só se você decidir manter a carteira ligada. Salvar, pagar com o CVV e remover.
5. **Canário:** só depois disso, e com o canário consertado, declarar "pagamento provado em produção".

---

## 6. A loja vs o design

Lei: `restaurant-os/docs/mockups/loja-app-v5/Loja App.dc.html`. Loja medida ao vivo em `https://pedir.mawall.com.br/pedir/design` a 390×844. Estados atrás do login foram julgados pelas fotos de `6ed5a6f8` e pelo código.

| ID | Estado | Veredito | Nota principal |
|---|---|---|---|
| 1a | Home · capa | PRÓXIMO | Estrutura e números batem. A pílula da filial virou texto (filial única); o avatar saiu (pedido seu); chip de tempo na cor de destaque. |
| 1b | Home · promo | NÃO VERIFICADO | A filial usa capa. |
| 1c | Pop-up de cupom | PRÓXIMO | Condições em blocos e painel alto (m30). |
| 1d | Trocar filial | AUSENTE ao vivo / PRÓXIMO na evidência | Filial única. |
| 1e | Filial fechada | NÃO VERIFICADO | — |
| 1f | Produto · página | PRÓXIMO | Falta a pílula de etiqueta; "R$" do tamanho do valor. |
| 1g | Produto · gaveta | NÃO VERIFICADO | A filial usa página. |
| 1h | Montador meio a meio | PRÓXIMO | A melhor tela; o título concatena o nome do produto (m31). |
| 1i | Sacola | PRÓXIMO | Título maior; sem "N cupons disponíveis"; rede no lugar da filial. |
| 1j | Checkout página única | AUSENTE na piloto | A exigência de conta força as etapas (m36). |
| 1k | Checkout mesa | NÃO VERIFICADO | Precisa de QR. |
| 1l | Etapas 1/3 | PRÓXIMO | Sem "Quando" (agendamento removido, pedido seu). |
| 1m | Etapas 2/3 cartão | DIFERENTE no fluxo | Leva ao login (decisão sua). |
| 1n | Etapas 3/3 revisão | NÃO VERIFICADO | Atrás do login. |
| 1o | Pix | PRÓXIMO | Evidência de `6ed5a6f8`. |
| 1p | Acompanhamento | PRÓXIMO | — |
| 1q | Avaliar | IGUAL/PRÓXIMO | Fiel. |
| 1r | Meus pedidos | PRÓXIMO | Linhas a mais; h1 menor. |
| 1s | Cupons | PRÓXIMO | Rede no lugar da filial. |
| 1t | Conta | DIFERENTE (aceito, D25) | A visão logada não foi verificada. |
| 1u | Login | DIFERENTE | A senha foi decisão sua. O desvio que sobra é a linguagem: sem logo, sem degradê e sem "Entre e peça em 3 toques" (m29). |
| 1v | Cartão frente | PRÓXIMO | Evidência anterior à página nova do cartão. |
| 1w | Cartão verso | NÃO VERIFICADO | — |
| 1x | Banco pede confirmação | NÃO VERIFICADO (o código já é a gaveta do desenho) | A foto oficial está velha. |
| 1y | Cartão aprovado | NÃO VERIFICADO (o código é a sobreposição do desenho) | A foto oficial está velha. |

**Placar:** 1 IGUAL/PRÓXIMO, 11 PRÓXIMO, 3 DIFERENTE (todos por decisão sua ou aceitos), 2 AUSENTE na piloto e 8 NÃO VERIFICADOS. **Nota 7/10:** a estrutura está fiel e nada está quebrado, mas a densidade, o texto miúdo do Clube e metade dos estados ficaram sem prova atual.

**Desvios que mais aparecem**
1. **Escala maior e menos densa:** cartões de lista 30–75 % mais altos, títulos de 28 px contra 21 (m26).
2. **Rede no lugar da filial** nos subtítulos (m33).
3. **Cortes nas bordas:** etiqueta "No…" e chips cortados (m27, m32).
4. **Identidade da loja perdida na tela de entrada** (m29).
5. **Galeria oficial velha** (m14): as telas 1u, 1x e 1y não têm prova atual.

---

## 7. A aba Loja pública: por que está ruim e como refazer

**Por que está ruim.**

Você pediu duas coisas: "sem scroll, não quero mesmo" e "muito fácil para leigo, com tudo". O #406 atendeu a primeira de forma mecânica e sacrificou a segunda: um motor mede a altura de cada campo e corta o formulário em páginas do tamanho da janela.

O resultado:
- **42 páginas no desktop e 73 no celular**, atrás de 3 `<select>` aninhados e de um "Próximo" que a Sinapse tapa;
- horários espalhados por 4 a 5 páginas, com um dia por página no celular;
- logo e capa cada um sozinho numa página;
- a prévia, que antes ficava ao lado (onda 4), virou outro modo, também picotado;
- componentes desmontados;
- checklist que diz "4 de 4" com logo e capa vazios;
- três frases de pagamento falsas.

**O que se aproveita.** O motor de gravação é sólido, praticamente todos os campos existem e o editor do banner do Clube é bonito. Evidências: `S/admin-captures/` (57 PNG + `report.json`), E §3–§4 e V-loja-admin itens 14 a 23.

**Proposta (continua sem scroll, mas pelo desenho):**

| Prioridade | O que fazer | Resolve |
|---|---|---|
| **P0, verdade e gates (pequeno, antes do redesenho)** | Avisos de pagamento lidos do estado publicado ("Ativo / Desligado / Aguardando"); checklist honesto (logo, capa, horário, pagamento visível, publicada) na entrada; deixar verdes `check-i18n-adoption` e `check-token-adoption`; corrigir as referências velhas em Mesas; esconder a Sinapse nesta rota | X21, m37, X6, m39, X23 |
| **P1, estrutura** | Apagar `StorefrontWorkspace.tsx`, `storefront-workspace-layout.ts` e `storefront-workspace.css`. No lugar: **Início** (status da loja, link, QR, checklist, funil) + trilho de 5 assuntos sempre visível (Aparência · Cardápio e vitrine · Pedidos e pagamento · Clientes e fidelidade · Avançado) + **quadro de cartões-resumo** (valor atual + miniatura) + **painel lateral com UMA tarefa**, dividido em abas com nome (ex.: Horários = Semana / Datas especiais / Pausa), nunca "Página 3 de 8". Devolver a barra lateral de Configurações | X2, X19, X20, m38 |
| **P1, prévia** | Celular fixo à direita em ≥1200 px, escalado para caber na altura, alimentado pelo payload público + rascunho (cor real, 3–4 produtos com foto, tema salvo). No celular, folha "Ver como o cliente vê" | X18, X22 |
| **P2, "incrível, com imagens"** | `StoreMediaField` v2 (soltar imagem, ponto focal arrastando sobre a foto, jargão em Avançado); `CampaignStrip` com miniaturas reais dos banners e stories; `WeekHoursGrid` com a semana inteira num cartão; um só `Switch`; 2 níveis de título | E §4.11, §3.3 |
| **P3, acabamento e proteção** | "Salvo ✓" no cartão em vez de toast; confirmação inline para publicar, retirada, entrega e mesa; um nome só ("Loja online" ou "Loja pública", você escolhe); tirar o agendamento da interface; gate de navegador `settings-storefront` (1440/390, claro/escuro, prévia visível junto ao editor) | m40, X24 |

**Ponto para você decidir:** no celular, se um assunto tiver mais cartões do que cabem em 844 px, aceitar rolagem só dentro do quadro de cartões, ou dividir em mais pílulas.

---

## 8. Decisões tomadas sem você (ou sem registro) que precisam da sua confirmação

| # | Decisão | Situação | O que você precisa dizer |
|---|---|---|---|
| D1 | Carteira ligada na plataforma (`CUSTOMER_SAVED_CARDS_ENABLED=true`) | Você pediu "já vir habilitado cartão salvo" (05:44Z), mas os recibos diziam OFF, o spec promete OFF até prova no MP, e não há registro de quem ligou nem de teste real | Mantém ligada sem teste real, ou desliga até um teste controlado? |
| D2 | Aviso de privacidade continua dizendo "não usado para propaganda" | Ninguém decidiu; contradiz a caixa de marketing e a sua intenção de WhatsApp | Aprovar o texto novo (eu redijo). |
| D3 | "Exigir conta" vale também para dinheiro e mesa, não só para pagamento online | O código bloqueia todo pedido; o nome da chave diz "antes de pagar" | Vale para tudo, ou só para pagamento online? |
| D4 | Teto por filial e tenant no cadastro (D8) caiu junto com o SMS | Hoje só IP 30/h e telefone 5/h + CAPTCHA | Aceita pôr teto por filial com alerta? |
| D5 | Opt-in de marketing de telefone não verificado | Grava como consentimento de quem digitou | Aceita marcar como "não utilizável" até o telefone ser verificado? |
| D6 | CAPTCHA ligado sem caminho para o canário | Consequência não medida (X1) | Aprova uma admissão própria para o monitor numa filial-sentinela? |
| D7 | Teto de JS subido de 221.162 para 246.525 B (#402) e ultrapassado no #406 | Decisão do Codex | Reapertar (recomendado) ou aceitar o novo teto? |
| D8 | Eventos do SDK do cartão (D19) e `serve.mjs` (D17/D21) mudados dentro do #402, não num PR separado aprovado | Coerente com o seu "não pode parar de funcionar", mas o plano dizia PR separado | Registrar como aceito. |
| D9 | Paginador como forma de cumprir "sem scroll" | Interpretação do Codex | Aprovar o redesenho do §7 no lugar. |
| D10 | Loja Design: chave de produção + produtos demonstrativos + reativação pendente | Você disse "deixe a reativação pendente" | Quando reativar para o teste real, e com quais produtos? |
| D11 | Estratégia de merge (squash → merge commit) e redeploy da frota inteira por CSS | Decisão do Codex | Padronizar squash e redeploy só do serviço afetado? |
| D12 | Desvios pedidos por você mas não anotados no plano (`09-plan-v1.md`) | Senha, conta obrigatória, sem avatar, Clube 3D, multiplicador D6, sem Desfazer, sem pausa nos banners, sem agendamento, mesa ligada | Só autorizar que eu anexe a tabela "decisões supervenientes". |

---

## 9. Plano de correção, em ordem (pronto para a próxima sessão)

**Hoje, antes de qualquer outra coisa**
1. **Canário (X1).** Avisar você e dar ao `synthetic-monitor` uma admissão própria no slug-sentinela (com D6 aprovada). Medir até o canário voltar a HEALTHY. Até lá, tratar todo deploy como não provado.
2. **Rastreio v5 às 21:00 BRT (m8).** Abrir um rastreio antigo e um atual; vigiar a Railway na janela.
3. **Carteira (X3/D1).** Aplicar a sua decisão. Se for desligar: `CUSTOMER_SAVED_CARDS_ENABLED=false`, verificar os 5 serviços e conferir no banco se nenhuma filial tem `publicCustomerSavedCardsEnabled=true` nem `StoreCustomerPaymentProfile`.

**PR de reparo do gate (X6, X4, m1, m4, m16, m17, X15, X23), um PR pequeno, provado**

4. **API:**
   - revisar o diff de `69fca707` em `payments/` e repinar o manifesto do congelamento para 47 arquivos, citando a revisão;
   - `import 'reflect-metadata'` no `store-appearance.spec.ts`;
   - registrar as 3 rotas nos dois inventários.
5. **Loja:**
   - registrar `shop-approval-motion.css`, `shop-loyalty-teaser.css` e `shop-checkout-privacy.css` em `LAYER_OF` e `IMPORTANT_BUDGET`;
   - envolver o teaser em `@layer screens`, com tokens de fonte;
   - tirar `table-*`, `public-order-transaction` e `checkout-rules` da entrada até a Home voltar a ≤ 93.715 B.
6. **Gates de navegador:**
   - aplicar `S/gate-adaptado/` (dublê com `validityChange`, toque em `.shop-cardpay__confirm`, consentimento condicional) e exigir `tokenRequests ≥ 1`;
   - trocar a sonda do Desfazer pela checagem da região viva.
7. **Admin:**
   - strings da aba para `pt-BR.storefrontV5.ts`;
   - hex do banner do Clube para `storefront-gradient-presets.ts`;
   - esconder a Sinapse na rota da aba.
8. **Prova do PR:** rodar `gate:local --required`, `check-menu-browser-quality` (beta + online) e `check-menu-payment-recovery`; versionar os recibos no repo. Só depois, `gh pr merge --squash` e vigiar a Railway.

**Prova real de pagamento (X5, §5)**

9. Reativar uma filial interna (com D10). Fazer 1 Pix real + 1 cartão real de valor mínimo com estorno + 1 reload no meio do cartão, e conferir 1 pedido e 1 cobrança cada. Resolver m3 (saída de segurança do `validityChange`) se o botão não habilitar com o SDK real.

**Conta resiliente (X7 a X11, D3 a D5)**

10. Lista de senhas proibidas (sem exigir complexidade).
11. Trava cruzada de "exigir conta": cair para visitante se o login estiver indisponível, recusar a ativação no admin e pôr o login no vigia.
12. Senha esquecida sem e-mail: "Fale com a loja" + "redefinir acesso" no painel, mantendo os pontos.
13. Teto de cadastro por filial com alerta e opt-in de marketing "não utilizável" enquanto o telefone não for verificado.
14. Medir o IP atrás da ponte (X11); corrigir com rede privada + `TRUST_PROXY` se confirmar.

**LGPD e deploy (X12, X13)**

15. Novo aviso de privacidade aprovado por você + `PRIVACY_NOTICE_VERSION` + inventário LGPD.
16. Recuperação de chunk após deploy (`/version.json` + reload com a sacola salva; manter os assets anteriores) e redeploy só do serviço afetado.

**Aba Loja pública (§7)**

17. Fazer P0 numa PR.
18. Fazer P1 (quadro + painel + prévia fixa) com bancada de navegador antes e depois e um verificador independente, como você aprovou.
19. Depois, P2 e P3, mais o gate `settings-storefront`.

**Loja vs design (X16, X17, m26 a m36)**

20. INP do checkout (perfilar o `<details>`).
21. Reproduzir o "Fazer pedido" no desktop em página única.
22. Densidade dos cartões, etiqueta "Novo", chips, "Na mesa" sem QR, logo na tela de entrada, pop-up, título do montador e rede/filial nos textos.

**Documentação (m13, m14, D12)**

23. Reescrever o topo do `CONTINUAR-LOJA-APP-V5.md` com o estado medido em `6a7196bd`.
24. Anexar ao `09-plan-v1.md` a tabela de decisões supervenientes.
25. Versionar os recibos de #401 a #409.
26. Refazer a galeria DoD20 das 25 telas no SHA final.

---

### Limites desta análise (UNVERIFIED)

- Cartão com o SDK real do MP na página nova, e qualquer cobrança real depois dos deploys.
- Valor de `publicCustomerSavedCardsEnabled` por filial e linhas da carteira no banco de produção.
- Se o alerta do canário chegou ao Discord.
- O 409 atual da Design.
- O efeito real do IP atrás da ponte (X11).
- A visão logada da conta e os estados 1b, 1e, 1g, 1k, 1n, 1w, 1x e 1y ao vivo.
- A aba Loja pública logada em produção (medida com fixture de API).
- Re-paginação a cada tecla (m38).
- Specs de integração com Postgres da carteira.
