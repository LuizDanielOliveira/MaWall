# Onda R0 — integração e prova local (02/10/2026)

Árvore medida: `fix/loja-v5-r0` sobre `6a7196bd` (= `origin/main`), com as mudanças **não commitadas** dos três agentes (API, loja, admin) mais as correções desta integração. Windows 11, Node 22.23.3 portátil, pnpm 11.26.0, Postgres e Redis locais (Docker). Nada foi commitado, nada tocou a Railway.

## Veredito: **VERMELHO — dois vermelhos dependem de decisão, nenhum é defeito de código desta onda**

O caso que você levantou foi corrigido e está provado: o aparelho novo, sem conta e sem pedido, agora fica com o cupom.

**O que ainda reprova:**

| # | Vermelho | Por que não fecha aqui | O que destrava |
|---|---|---|---|
| 1 | **Teto do JS total da loja** (`apps/menu/performance-budget.test.mjs`). Medido 250.457 B contra o aprovado 246.525 B (+3.932 B). | O agente da loja **subiu** o teto para "medido + 1 KiB" (251.479). A regra da casa e a D7 ("reapertar") proíbem isso, então devolvi o teto aprovado. A `main` já estourava (246.907 B). | **Você decide:** (a) pagar os ~3,9 KB do cupom que atravessa o cadastro, com a decisão escrita no teste; ou (b) uma onda de corte para ficar abaixo de 246.525 B. |
| 2 | **X16 — INP no celular** (PUB-03 `mobile-360/390-light`, 248–264 ms > 200 ms) nos 3 perfis do gate de navegador. | Já existia antes desta onda: a análise de 01/10 mediu 248–264 na `main`. O container Linux também mede 248 em 390. Os três agentes e eu localizamos a causa, mas consertar exige investigação dedicada (§9 passo 20). Diagnóstico abaixo. | Uma frente própria. |
| — | **Lint de workflows** (passo 11) trava no Windows. | O `actionlint` trava ao chamar o `shellcheck` do WinGet em `security.yml`, nesta máquina. | **Já verde** pelo caminho Docker oficial do próprio gate: `WORKFLOW_LINT_DOCKER=1`, `actionlint 1.7.12` + `shellcheck 0.11.0`, sem achados. Não depende de código. |

**O que passa:**
- `gate:local --required`: **51 de 53 etapas verdes** na rodada final. As duas restantes são o teto do item 1 e o lint de workflows.
- Integração Postgres: **145/145 suítes**.
- API: **729 suítes, 10.346 testes**.
- Percurso do cupom: **7/7** agora e **7/7 reprovando** no HEAD.
- Pix e cartão: verdes em todos os gates de pagamento.
- CLS: zero em todo o PUB-03, depois de uma correção desta integração.

---

## 1. O pedido do dono: cupom em aparelho sem conta e sem primeiro pedido

O defeito de produção na loja `design`, em 01/10, que exige conta:
1. iPhone novo: o cupom aparece aplicado na sacola anônima.
2. O cliente se cadastra no checkout.
3. As cotações refeitas com a conta saem **sem o código**.
4. O pedido nasce pelo preço cheio, sem nenhuma mensagem.

O mesmo desenho apareceu num Android às 23:25. Havia ainda uma segunda causa, que só afeta lojas **sem** exigência de conta: o IP compartilhado do proxy da Railway (X11).

**O que protege o cliente novo agora** (cada item tem prova executada):

| Camada | Proteção | Prova |
|---|---|---|
| Loja: o cupom escolhido sobrevive | O código fica até a pessoa tocar em "Remover", concluir o pedido ou bater na parede da mesa. Sobrevive a login, cadastro, troca de conta, troca de modalidade, endereço e recotação. | Percurso `welcome-delivery-register-new` (a assinatura exata de produção) |
| Loja: **sobrevive ao recarregar** *(integração)* | Puxar para atualizar, a aba que o iPhone descarta, recarregar depois de deploy. O pop-up de boas-vindas não volta por 30 dias, então antes o cupom simplesmente sumia. Agora o código fica em `sessionStorage` (só nesta aba, só esta loja, até 6 h) e volta como "conferindo"; a cotação decide de novo. | Caso novo `welcome-reload-register-new` (HEAD: `RELOAD_LOST_COUPON`) e `state/chosen-coupon.test.ts`, 8/8 |
| Loja: nada sai com cupom não conferido | Se o cupom escolhido não está no token, nenhum envio acontece. O cupom aparece como "Conferindo…" ou "Não aplicado", com o motivo, e a saída "Remover cupom e fazer o pedido · R$ X" fica ao lado dele. | Casos `*-returning*` e `legacy-422` |
| API: o token tem de carregar o cupom que a tela mostrou | `confirmedCouponCode` diferente do cupom do token resulta em 422 `QUOTE_STALE` **antes** de qualquer escrita ou cobrança. A tela recota com o cupom. | `public-order-cupom.spec.ts` (fluxo de 01/10 reproduzido contra cotador, cupom e pedido reais) |
| API: conta nunca usa IP | Com conta, a regra "só no 1º pedido" olha a conta e o telefone, nunca o IP. | `coupons.service.first-order.spec.ts` |
| API: IP só conta como pessoa quando é o IP de alguém *(integração)* | Sem conta, a regra contava o IP do proxy da Railway: um cliente que levava o boas-vindas recusava o 1º pedido de quem viesse depois. Agora loopback, rede privada, CGNAT (100.64/10), link-local e IPv6 local **não entram** na regra. O telefone continua conferido. Com `TRUST_PROXY` certo, o IP volta a ser público e a regra volta sozinha. | 7 testes novos em `public-order-cupom.spec.ts`. Com a guarda revertida, 6 reprovam (prova de mutação). O IP público que já levou boas-vindas continua recusado. |

**Leia antes de testar de novo com o seu próprio número.** A regra "só no 1º pedido" confere o telefone **digitado no envio**. Se você usar o **mesmo celular** em vários aparelhos:
- o segundo pedido recebe "Só no 1º pedido", com a saída "Remover cupom e fazer o pedido". Isso é a regra funcionando;
- a conta por **senha** não consulta o telefone declarado antes do envio, porque isso seria um oráculo sobre o histórico de outra pessoa (decisão de privacidade do agente da API, a confirmar);
- por isso, nesse caso, a sacola mostra o cupom aplicado e só o "Fazer pedido" recusa, com o motivo e a saída ao lado.

Para testar o cliente novo de verdade, use um número que nunca pediu na loja.

## 2. Reconciliação do contrato API × loja (lido dos dois lados)

| Ponto | API | Loja | Situação |
|---|---|---|---|
| Campo do envio | `CreatePublicOrderDto.confirmedCouponCode?: string` (`@MaxLength(64)`), checado em `confirmed-coupon.ts` logo após o token | `PlaceOrderPayload.confirmedCouponCode`. Vai só se `capabilities.couponConfirmation === true` **e** o cupom escolhido estiver `applied` no token da mesma cotação (`quote.coupon.code`) | Igual. Mesma normalização (`NFD`, sem espaço, maiúsculas, 32) |
| Capacidade | `capabilities.couponConfirmation = release.PUBLIC_COUPON` em `GET /s/:slug` | `public-response-schemas.ts` aceita como booleano opcional | Igual. A ordem de deploy é livre: loja sem API fica inerte; API sem loja mantém o caminho antigo |
| Corpo do 422 | `{ code: 'PUBLIC_COUPON_UNAVAILABLE', message, couponReason? }`. Exatamente essas 3 chaves; `couponReason` só aparece com conta e cupom público, ou como `QUOTE_STALE` | `api.ts` lê `couponReason` só nesse código, por `couponSubmitReasonOf` | Igual |
| Enum de recusa (cotação) | `COUPON_CUSTOMER_REASON` = `FIRST_ORDER_ONLY`, `PER_CUSTOMER_LIMIT`, `MIN_SUBTOTAL` | `coupon-reason.ts`: os mesmos três; valor desconhecido vira "sem motivo" | Igual |
| Enum do envio | `COUPON_SUBMIT_REASON` = os três + `QUOTE_STALE` | `CouponSubmitReason` = os três + `QUOTE_STALE` (tratado à parte: recota, não remove) | Igual |
| Elegibilidade na lista | `ELIGIBLE`, `FIRST_ORDER_USED`, `LIMIT_REACHED`. Só com Bearer, `private, no-store`, `Vary: Authorization` | `public-coupons.ts`: os mesmos três; a única chave extra aceita é `eligibility`; valor desconhecido é descartado | Igual |
| Cabeçalho do IP assinado | `x-storefront-client-ip: v1;<ms 13>;<nonce 22>;<ip>;<sig 43>`. HMAC-SHA256 base64url sobre `mawall-storefront-client-ip:v1\n ms\n nonce\n ip\n POST\n pathname`. Segredo com `trim()`, ≥ 32 caracteres. ±30 s. Nonce de uso único. Só em `/api/public/` | `customer-session-proxy.mjs` `signedClientIp`: o mesmo contexto, a mesma ordem, `trim()`, `POST`, `new URL(upstreamUrl).pathname`. Só sai com segredo ≥ 32 | Igual. **Errata (r0-final.md, achado m6 da revisão de segurança):** esta frase estava errada — nenhum dos dois testes importava o outro lado. A conferência cruzada de verdade (ponte real × `verifyStorefrontClientIp` real: aceita, replay, outra rota, IPv6, `::ffff:`) passou a existir em `services/api/src/security/client-ip.bridge-contract.spec.ts`. Desde a correção M2, a API aceita o cabeçalho só nas 5 rotas de sessão da ponte, com `POST`, e não mais em todo `/api/public/` |
| Nome da variável | `STOREFRONT_CLIENT_IP_SECRET` (env schema + preflight) | `STOREFRONT_CLIENT_IP_SECRET` (lido na ponte; o `serve.mjs` congelado ficou intacto) | Igual |
| Admissão do canário | Cabeçalho `x-synthetic-monitor-admission`, env `SYNTHETIC_MONITOR_ADMISSION_SECRET` + `SYNTHETIC_MONITOR_STORE_SLUG` | Monitor: `SYNTHETIC_ADMISSION_HEADER = "x-synthetic-monitor-admission"`, env `SYNTHETIC_MONITOR_ADMISSION_SECRET`, só no `POST /orders` | Igual. Monitor 24/24 |
| Pacotes de contrato | Nenhum pacote em `packages/` carrega esses formatos (busca por `quoteToken`, `couponConfirmation`, `PUBLIC_COUPON_UNAVAILABLE` sem resultado) | — | Nada a versionar. O tipo do admin (`StorefrontPublishedState`) é só tipo, sem schema estrito |

Nenhuma divergência encontrada. A loja manda o código só para o cupom que a pessoa **escolheu**. A promoção automática (frete grátis) sem código continua sem o campo, o mesmo comportamento de antes, o que é mais conservador que o permitido pela API.

## 3. Percurso de regressão do cupom: HEAD reprova, agora passa

Comando, rodado pelo PowerShell: `node scripts/check-menu-coupon-journey.mjs [--dist=…] --report=…`. O build `6a7196bd` foi conferido arquivo a arquivo contra `git show HEAD:` (355 fontes, 0 diferenças de conteúdo).

| Caso | HEAD `6a7196bd` | Agora |
|---|---|---|
| `welcome-register-new` | FAILED: `ORDER_WITHOUT_CONFIRMED_COUPON` | PASS. Token e confirmado `QUALIDADE10`; servidor fecha desconto 320, total 2.880 |
| `welcome-delivery-register-new` (**assinatura de produção**) | FAILED: `ACCOUNT_QUOTE_WITHOUT_COUPON` (2 cotações com Bearer **sem** o código), `ORDER_TOKEN_WITHOUT_COUPON`, `REVIEW_WITHOUT_DISCOUNT`, `ORDER_FULL_PRICE` (total 3.990) | PASS. Desconto 320, total 3.670 |
| `welcome-reload-register-new` (**novo**) | FAILED: `RELOAD_LOST_COUPON` + cupom perdido + `ORDER_FULL_PRICE` (3.200) | PASS. A sacola volta "Cupom − R$ 3,20" depois de recarregar; total 2.880 |
| `coupons-login-new` | FAILED: `ORDER_WITHOUT_CONFIRMED_COUPON` | PASS |
| `coupons-login-returning` | FAILED: `REVIEW_WITHOUT_REASON`, `REFUSAL_NOT_ANNOUNCED`, `NO_REMOVE_ACTION` | PASS. Recusa com motivo antes do envio; pedido sem cupom a 3.200 |
| `welcome-login-returning-submit` | FAILED: `NO_REMEDIATION` | PASS. Nenhum envio antes da escolha; "Remover cupom e fazer o pedido · R$ 32,00" com o foco nela |
| `welcome-login-legacy-422` | FAILED: preso em "Remova o cupom e envie" | PASS. O 422 vira a saída ao lado do cupom; o segundo envio sai sem cupom, a 3.200 |

Recibos: `r0-gate-coupon-journey-head-6a7196bd.{txt,json}` (7/7 FAILED) e `r0-gate-coupon-journey-now.{txt,json}` (7/7 PASS, rodado de novo no build final).

**Ainda fora do `gate:local`.** O percurso do cupom roda à parte, como os outros gates de navegador. A proposta de rodá-lo em todo merge que toque checkout, cupom ou conta continua de pé.

## 4. `gate:local --required` (PowerShell, Node portátil, DB/Redis locais)

Comando, a partir de `restaurant-os`, com `DATABASE_URL`, `TEST_DATABASE_URL` (`postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os`) e `REDIS_URL` (`redis://127.0.0.1:6379`) definidos: `pnpm gate:local -- --required`.

### Rodada 1: árvore como os agentes entregaram (45,3 min, 50/53)

Recibo: `r0-gate-local-run1.txt`.

| Etapa | Resultado | Causa | Correção |
|---|---|---|---|
| 11 lint de workflows | travou; `actionlint` morto após ~6 min | `actionlint → shellcheck` (WinGet 0.11.0) trava em `security.yml` nesta máquina | ver §6 |
| 32 unitários da API | **728/729 suítes, 2 testes vermelhos** em `http-idempotency-route-inventory.spec.ts` | As 3 rotas do #405 (`auth/session/refresh`, `auth/session/logout`, `auth/email/add`) estavam fora do **terceiro** inventário. Os agentes repararam só os outros dois. Já existia no HEAD (o spec do HEAD não tem as rotas; o controller tem) | Registradas como `AUTH_PROTOCOL`, com justificativa (os decorators já as declaram). Repinado 352→355 / skips 61→64 / sha `01087c5f…`, com a revisão escrita ao lado do pino. Spec: 11/11 |
| 52 integração | **143/145 suítes, 2 testes vermelhos** | (a) `store-customer.integration.spec.ts` "strict schema…" fazia a leitura **ao vivo** do preflight. A aresta de dados `data.tenant.current-subscription` contou 19 tenants **de outras suítes**, o sorteio de ordem que `src/testing/onda3-preflight-snapshot.ts` já documenta. (b) `secret-vault-rotation…` "gate de drenagem" estourou os 5 s padrão com a máquina carregada | (a) Passou a usar a foto do `globalSetup` (`onda3PreflightSnapshot()`): a mesma exigência (`ready:true`, `findings:[]`), medida no banco recém-migrado, como já faz `refund-delivery-cas`. (b) Sem mudança: sozinho passa (2 suítes, 55/55) e na rodada 2 passou |

### Rodada 2: árvore final da API (37,6 min, **51/53**)

Recibo: `r0-gate-local-run2.txt`.

- **Verdes:**
  - 1–10 e 12–31;
  - 32 unitários da API: **729/729 suítes, 10.346 testes**;
  - 33 lint budget: dívida 880, PASS;
  - 34–46;
  - 48–51;
  - 52 integração: **145/145 suítes, 1.173 testes**;
  - 53 conta nova: OK.
- Contagens `node --test`:
  - monitor sintético 24/24;
  - watchdog 183 + 15;
  - recovery/release 790/790;
  - contratos do front (web) 3.894/3.894.
- **Vermelhos:**
  - 11, workflow lint: o `actionlint` foi morto após 150 s; verde pelo caminho Docker (§6);
  - 47, contratos da vitrine: **1388/1389**. O único vermelho é `JS TOTAL Brotli 250473 > 246525`, o teto aprovado que devolvi (§7).

**Depois da rodada 2, só três coisas mudaram, e cada uma foi medida de novo:**
- `apps/menu/src/shop-tokens.css` (§5):
  - build hermético → `r0-gate-menu-build.txt`;
  - contratos da vitrine 1388/1389, de novo só o teto: entrada 92.953 B, total 250.457 B → `r0-gate-menu-contracts.txt`.
- Diagnóstico de CLS em `scripts/check-menu-browser-quality.mjs`: a etapa 22 foi rodada de novo, 790/790 → `r0-gate-step22-rerun.txt`.

## 5. Gates de navegador (PowerShell; build hermético final)

| Gate | Percursos | Vermelho | Recibo |
|---|---|---|---|
| `check-menu-browser-quality.mjs` (beta) | 10/10 sem falha | só X16: 360 → 264, 390 → 264 ms | `r0-gate-menu-browser-beta.{txt,json}` |
| `--include-conditional-online-payment` | **14/14**, incluindo `pix-online` e `card-online` em celular e desktop. O cartão chega a "Pagamento aprovado" com `tokenRequests = 1` nos 2 percursos de cartão (exigido ≥ 1) | só X16: 264 / 248 ms | `r0-gate-menu-browser-online.{txt,json}` |
| `--include-conditional-public-link` | **16/16**: `coupon-applied`, `coupon-refused` (nada sai antes de "Remover cupom e fazer o pedido") e `voucher-on-delivery` | só X16: 264 / 264 ms | `r0-gate-menu-browser-public-link.{txt,json}` |
| `check-menu-payment-recovery.mjs` | **PASS**: Pix sem reload, Pix com reload e cartão com reload. Em todos: 1 pedido, 1 cobrança, mesma chave e nova tentativa sem token de cartão. Cartão com `tokenRequests = 1` | — | `r0-gate-menu-payment-recovery.{txt,json}` |
| Beta no **container Linux** canônico (`mawall-gate-menu-v5-node22.23.3`, Chrome 151) | 10/10 | só X16 em 390 (248 ms); 360 = 40 ms | `r0-gate-menu-browser-beta-linux.{txt,json}` |
| Monitor sintético | 24/24, incluindo a admissão: só no `POST /orders` e o segredo nunca vai ao journal | — | `r0-gate-synthetic-monitor.txt` |

**CLS: um vermelho por sorteio corrigido.**

O sintoma: numa rodada `public-link`, a catraca reprovou com "mobile-320-extreme-100-items-cart-8: cls piorou de 0 para 0.0248". O agente da loja também tinha visto isso uma vez.

A causa, medida por atribuição de layout-shift:
- `div.shop-orderbar` (a pill da sacola) nascia em y=381 e pulava para y=373 em 200–340 ms, em **todo** carregamento com sacola cheia, com CLS 0,0043 determinístico. Abaixo da tolerância de 0,02, exceto quando somava.
- O motivo: `--shop-tabbar-height` tinha 4,5rem (72 px) como padrão no CSS, mas a barra de abas real mede 80 px (borda 1 + 8 + botão 63 + 8). O `TabBar` corrigia o valor só depois de medir.

A correção:
- o padrão passou a ser `5rem`, a altura real (`shop-tokens.css`);
- depois disso, o CLS ficou em **0** nos 14 cenários do PUB-03, nos 3 perfis e no Linux;
- o diagnóstico (`layoutShiftSources`, até 8 deslocamentos, sem mudar veredito) ficou no gate para o próximo que investigar.

**X16 — o que medi.** Isso não fecha o item, mas encurta a investigação:
- **Qual toque é lento:** o toque que **abre** a observação (`<details>`). O que fecha leva 16 ms. Uma cópia do caminho do gate mede 904 ms.
- **O que não é:**
  - não é a thread principal: o `requestAnimationFrame` do toggle roda na hora;
  - não é ResizeObserver nem IntersectionObserver: com os dois desligados, o número não muda.
- **Onde acontece:** só quando o checkout rola dentro do contêiner interno `.shop-co__grid` (`overflow-y:auto` no celular).
  - No desktop, onde rola a janela, a mesma interação fecha em 24 ms.
  - Em 360 no Linux, 40 ms.
- **O sintoma:** a entrada do Event Timing desse toque só se fecha na **próxima** interação. Isso sugere que o quadro com o dano dentro do scroller interno não gera retorno de apresentação no Chrome headless.
- **Não é regressão desta onda:** a análise de 01/10 mediu 248–264 ms na `main`.
- Harness: `scratchpad/r0/debug-inp-x.mjs`.

**Não re-baselinei nada.** A rodada só avisa que alguns percursos ficaram com menos passos (a caixa de aceite saiu do checkout).

## 6. Lint de workflows (etapa 11)

Recibo: `r0-gate-workflow-lint.txt`.

- **Travamento:** `actionlint 1.7.12` com `shellcheck 0.11.0` (WinGet) passa em `ci.yml`, `go-promotion.yml` e `watchdog-release-tag.yml`, e **trava** em `security.yml` (> 240 s, exit 124). O mesmo travamento aparece no `gate-local-397.log` de 30/09: o passo 11 já estava INDETERMINADO.
- **O conteúdo está limpo:**
  - o `shellcheck` direto em cada um dos 12 blocos `run:` de `security.yml` dá rc=0, em menos de 1 s cada;
  - `.github/` não mudou nesta onda (último commit em `security.yml`: `ffb109de`, 29/09).
- **Caminho oficial do próprio gate** (`scripts/check-workflow-lint.mjs`, opt-in documentado para "Windows subprocesses hang"): `WORKFLOW_LINT_DOCKER=1 node scripts/check-workflow-lint.mjs` → "4 arquivo(s), actionlint 1.7.12 + ShellCheck 0.11.0 (Docker explicito), sem achados", **exit 0**.
- **Sem shellcheck:** `actionlint -shellcheck=` nos 4 workflows → exit 0.

## 7. O teto do JS total (D7): precisa da sua decisão

| | Bytes (Brotli Q11) |
|---|---|
| Teto aprovado (`238_333 + 8 * 1024`, 30/09) | **246.525** |
| `main` `6a7196bd` | 246.907 (já 382 acima) |
| Proposta do agente da loja: "medido + 1 KiB" | 251.479 (**sobe** o teto em 4.954 B) |
| Medido agora (build final) | **250.457** |
| Entrada (Home), teto da campanha 93.715 | 92.953 ✔ (`main`: 94.503 ✘) |

**De onde vêm os bytes:**
- o cupom que atravessa login, cadastro, modalidade e recarregar: ~3,3 KB;
- menos 422 B de chaves mortas.

**O que fiz com o teto:** a regra da casa diz que teto não sobe para passar, e a D7 é "reapertar". Por isso devolvi o teto **aprovado** em `apps/menu/performance-budget.test.mjs`. A explicação e as duas saídas estão escritas ali. O teste reprova até você escolher:

- **(a) Aceitar:** pagar os ~3,9 KB pelo cupom do cliente novo. A linha fica `totalJs: 250_455 + 1024`, ou o número medido no SHA final, com a sua decisão citada.
- **(b) Cortar:** uma onda de corte para trazer o total abaixo de 246.525 B. Em JS de verdade, são ~1.200 linhas de fonte. Não existe atalho seguro, e `vite.config.ts`/`serve.mjs` são congelados.

## 8. Correções feitas nesta integração (todas LF; nenhum teto subiu, nenhuma asserção afrouxou)

| Arquivo | O quê |
|---|---|
| `services/api/src/domain-events/http-idempotency-route-inventory.spec.ts` | Registra as 3 rotas `AUTH_PROTOCOL` do #405 e repina 355/64/sha, com a revisão escrita |
| `services/api/src/public-store/customer/store-customer.integration.spec.ts` | Preflight estrito pela foto do `globalSetup` (fim do sorteio de ordem) |
| `services/api/src/public-store/public-order.service.ts` | `firstOrderIpHash`: o IP só entra no "só no 1º pedido" quando `clientIpKindOf(ip) === 'public'`. O ticket continua com o hash de sempre. Fora dos blocos congelados (`payment-rail-freeze.spec` verde) |
| `services/api/src/public-store/public-order-cupom.spec.ts` | +7 testes do visitante sem conta. Prova de mutação: sem a guarda, 6 reprovam |
| `apps/menu/src/state/chosen-coupon.ts` (novo) + `chosen-coupon.test.ts` (novo, 8/8) | O cupom escolhido em `sessionStorage` (`shop:coupon-choice:v1:<slug>`): só o código normalizado e a hora; TTL de 6 h; tolera o relógio voltando 10 min; nunca lança |
| `apps/menu/src/App.tsx` | Restaura a escolha na abertura (nunca na mesa), grava a cada mudança e limpa quando a loja desliga o cupom. Fora dos blocos congelados (`payment-rail-freeze.test.mjs` verde; o pino `submit` revisado pelo agente segue `3690c76e…`) |
| `apps/menu/src/shop-tokens.css` | `--shop-tabbar-height` padrão 4,5rem → 5rem (altura real): fim do salto da pill |
| `apps/menu/performance-budget.test.mjs` | Teto do JS total de volta ao aprovado (§7) |
| `scripts/check-menu-coupon-journey.mjs` | Caso `welcome-reload-register-new` (recarrega com a sacola montada e preserva o armazenamento, como o aparelho) |
| `scripts/check-menu-browser-quality.mjs` | Só diagnóstico: `layoutShiftSources` no PUB-03 quando o CLS > 0 |

**Revisão dos congelamentos.** Revisei o diff exato do bloco `submit` da loja (HEAD × agora): **28 linhas, só acréscimos**.
- A guarda do cupom escolhido entra antes do journal.
- `confirmedCouponCode` vai no corpo só com a capacidade **e** com o cupom aplicado.
- Pix, cartão, journal, idempotência e recuperação não mudam.

O re-pino da API (46→47, `payment-profile-recovery.ts`) foi revisado pelo agente da API, com o motivo escrito ao lado do pino.

## 9. Railway: variáveis e ordem (nada foi tocado; tudo do dono/orquestrador)

**Variáveis:**

1. `api` (`intelligent-charm`):
   - `SYNTHETIC_MONITOR_ADMISSION_SECRET` (novo, ≥ 32, recomendado 64 hex, diferente de todo outro segredo);
   - `SYNTHETIC_MONITOR_STORE_SLUG=monitorsintetico`. Confirme que é igual ao `SYNTHETIC_STORE_SLUG` do monitor e que essa loja **não** exige conta. Se exigir, o canário passa a falhar com `CUSTOMER_SESSION_REQUIRED`, que agora tem nome próprio.
   - O boot e o preflight recusam a admissão meio configurada.
2. `synthetic-monitor`: `SYNTHETIC_MONITOR_ADMISSION_SECRET`, com o **mesmo** valor da API.
3. `api`: `STOREFRONT_CLIENT_IP_SECRET` (≥ 32, diferente de todos). `menu`: o **mesmo** valor. Sem ele na loja, nada muda; na API sozinho, também nada muda.
4. `api`: `TRUST_PROXY=100.64.0.0/10` no lugar de `127.0.0.1/32`.
   - **Antes, leia `IFOOD_WEBHOOK_ALLOWED_IPS`:** com o IP real, a lista passa a valer contra os IPs do iFood.
   - Não use `100.0.0.0/8`.
   - A faixa vem de fala de funcionários e da comunidade da Railway, **não foi medida por nós**.

**Ordem:** livre entre loja e API, porque os dois lados são compatíveis com versão anterior. Ligue cada chave nova sozinha e verifique antes da próxima (m12).

**Depois do deploy (só leitura de logs):**
- `synthetic_monitor.admitted` aparece e o canário volta a HEALTHY;
- `http.request.completed` em `/api/public` mostra `peerIpRange=cgnat` e `clientIpKind=public`;
- com o segredo na loja, `clientIpBridge=accepted` nas rotas de auth;
- um pedido real de aparelho novo, com um número que nunca pediu, sai com o cupom: `couponId` no ticket e desconto no acompanhamento.

## 10. O que fica aberto

1. **D7 / teto do JS total.** Decisão do dono (§7).
2. **X16 (INP no celular).** Já existia; frente própria com o diagnóstico do §5. Enquanto isso, os 3 perfis do gate de navegador ficam vermelhos só por ele.
3. **Privacidade da conta por senha × "só no 1º pedido".** O agente da API desviou do contrato: antes do envio, o telefone da conta só conta se foi provado por OTP. É o motivo de a recusa por telefone aparecer só no "Fazer pedido" para conta por senha. **Confirmar com o dono.**
4. **Percurso do cupom fora do `gate:local`.** Rodar em todo merge que toque checkout, cupom ou conta (PowerShell): `node scripts/check-menu-coupon-journey.mjs`.
5. **Gate de navegador do admin** (`check-web-browser-quality.mjs`). Não fazia parte desta prova. O agente do admin mediu 25 regressões estruturais **idênticas** no `6a7196bd` limpo, escondidas atrás da falha da sonda de Configurações que ele consertou. Pedem revisão tela a tela; não re-baselinar às cegas.
6. **`secret-vault-rotation` "gate de drenagem".** Estourou os 5 s padrão uma vez, com carga. Passou sozinho e na rodada 2. Se voltar, dar a ele o `jest.setTimeout` que as outras suítes de varredura global têm.

## Recibos nesta pasta

| Arquivo | Conteúdo |
|---|---|
| `r0-gate-local-run1.txt` | gate completo, árvore dos agentes |
| `r0-gate-local-run2.txt` | gate completo, árvore final da API |
| `r0-gate-api-recheck.txt` | tsc + lint budget da API depois das correções |
| `r0-gate-menu-build.txt` | build hermético final da loja |
| `r0-gate-menu-contracts.txt` | contratos da vitrine, 1388/1389 |
| `r0-gate-step22-rerun.txt` | etapa 22 de novo, 790/790 |
| `r0-gate-coupon-journey-head-6a7196bd.{txt,json}` | percurso do cupom no HEAD |
| `r0-gate-coupon-journey-now.{txt,json}` | percurso do cupom no build final |
| `r0-gate-menu-browser-{beta,online,public-link}.{txt,json}` | gate de navegador, 3 perfis |
| `r0-gate-menu-browser-beta-linux.{txt,json}` | gate de navegador no container Linux |
| `r0-gate-menu-payment-recovery.{txt,json}` | recuperação de pagamento |
| `r0-gate-synthetic-monitor.txt` | testes do monitor sintético |
| `r0-gate-workflow-lint.txt` | lint de workflows |
