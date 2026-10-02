# Onda R0 — correção das revisões e prova final (02/10/2026)

Árvore medida: `fix/loja-v5-r0` sobre `6a7196bd` (= `origin/main`), com as mudanças **não commitadas** da onda R0 (agentes + integração) e as correções desta rodada. Windows 11, Node 22.23.3 portátil, pnpm 11, Postgres e Redis locais (Docker). Nada foi commitado. Nada tocou a Railway.

Entradas: `r0-review-security.md` (2 major, 12 minor), `r0-review-payment.md` (1 major pré-existente, 4 minor) e `r0-review-ux.md` (4 major, 12 minor), sobre o integrador `r0-gate.md`.

## Veredito: **VERMELHO por dois itens que não são defeito desta onda — tudo o mais está verde**

**O caso que você levantou continua resolvido e agora está provado também no Pix.** O aparelho novo, sem conta e sem nenhum pedido, escolhe o boas-vindas, se cadastra no checkout, e o pedido sai com o desconto: 8 de 8 percursos do cupom passam, incluindo o novo `welcome-register-new-pix`. Nele sai 1 pedido `PIX_ONLINE` e 1 cobrança de R$ 28,80, o total com desconto. O token e o `confirmedCouponCode` levam o cupom.

**Os dois vermelhos:**

| # | Vermelho | Por que não fecha aqui | O que destrava |
|---|---|---|---|
| 1 | **Teto do JS total da loja** (`apps/menu/performance-budget.test.mjs`). O medido é **251.401 B**, contra o aprovado 246.525 B (+4.876 B). É o **único** vermelho do `gate:local` (52/53). | A `main` já estava em 246.907 B. A R0 do integrador pagou ~3,55 KB pelo cupom que atravessa login, cadastro, modalidade e recarregar (250.457 B). Esta rodada pagou mais **944 B** pelas correções de UX: saída do cupom, rodapé espelhado, foco, tela Cupons e notas. Teto não sobe para passar (regra da casa, D7 = "reapertar"). Medi os atalhos de minificação: o Terser no portal do motoboy economiza só 268 B, e os pedaços da loja já saem com Terser em 2 passes. Não há atalho seguro. | **Você decide** (§6): (a) aceitar os ~4,9 KB, com a linha pronta, ou (b) uma onda de corte de ≥ 4.876 B Brotli. |
| 2 | **X16 — INP no celular** (PUB-03 `mobile-360/390-light`, 248–272 ms, teto 200 ms). Aparece nos 3 perfis do gate de navegador. | Já existia antes da R0: a análise de 01/10 mediu 248–264 ms na `main`. Testei a hipótese da análise (o `<details>` da observação re-renderizar o checkout): deixei-o não controlado, e o INP **não mudou** (264/248 ms). Reverti. O diagnóstico do integrador continua de pé: o atraso está na apresentação do quadro dentro do scroller interno `.shop-co__grid`, no Chrome headless. | Uma frente própria (§9 passo 20 da análise). |

**O que passa** (receitas na §5):
- `gate:local --required`: **52/53 etapas**. O lint de workflows passou pelo opt-in documentado do próprio gate, `WORKFLOW_LINT_DOCKER=1`, sem achados.
- API: **731 suítes / 10.427 testes**, contra 729/10.346 do integrador.
- Integração com Postgres real: **145/145 suítes / 1.173 testes**.
- Contratos do front: 3.894/3.894. Vitrine: 1.395/1.396 (só o teto).
- Gates de navegador: **beta 10/10, online 14/14 e link público 16/16 percursos sem falha**. Pix e cartão online passam em celular e desktop, com o cartão em `tokenRequests = 1`. O único vermelho é o X16.
- Recuperação de pagamento: **PASS**. Nos 3 casos, 1 pedido, 1 cobrança, mesma chave e nova tentativa sem token de cartão.
- Monitor sintético: 24/24.
- Congelamentos de pagamento verdes, com 3 blocos novos (F3).

---

## 1. O seu pedido, provado de novo no build final

`node scripts/check-menu-coupon-journey.mjs` (PowerShell), no `dist` reconstruído pelo `gate:local` → `r0-final-coupon-journey.{txt,json}`:

| Caso | Resultado | Servidor fechou |
|---|---|---|
| `welcome-register-new` (aparelho novo, pop-up, cadastro) | PASS | 2.880 (desconto 320) |
| `welcome-delivery-register-new` (assinatura de produção: troca para entrega) | PASS | 3.670 (desconto 320) |
| **`welcome-register-new-pix`** (novo, F4: paga com Pix online) | PASS | 2.880 `PIX_ONLINE`, 1 pedido, 1 cobrança de 2.880, copia-e-cola na tela |
| `welcome-reload-register-new` (a aba recarrega) | PASS | 2.880 |
| `coupons-login-new` (tela Cupons + login de conta sem pedido) | PASS | 2.880 |
| `coupons-login-returning` (conta que já pediu: recusa antes do envio) | PASS | 3.200 sem cupom |
| `welcome-login-returning-submit` (nada sai antes da escolha; a saída tem o foco) | PASS | 3.200 sem cupom |
| `welcome-login-legacy-422` (422 do envio vira a saída ao lado do cupom) | PASS | 3.200 sem cupom |

**Se você testar com o seu próprio número em outro aparelho.** A regra "só no 1º pedido" é por **pessoa**, e a pessoa é o telefone. Se o seu número já pediu na loja, o boas-vindas é recusado no "Fazer pedido", mesmo numa conta recém-criada. Isso é a regra funcionando. Antes, a tela dizia "sua conta já tem pedido aqui", o que era falso para uma conta nova. Agora ela diz **"Só no 1º pedido — esta conta ou este telefone já fez pedido aqui"**, e a revisão avisa antes: "Cupom de 1º pedido: vale no primeiro pedido deste telefone nesta loja." Para testar o cliente novo, use um número que nunca pediu na loja.

## 2. Correções aplicadas

### 2.1 Segurança (r0-review-security.md)

| # | O que mudou | Arquivos | Prova |
|---|---|---|---|
| **M1** (1) | Classe `documentation` (192.0.2/24, 198.51.100/24, 203.0.113/24, 2001:db8::/32) em `ipRangeOf`/`clientIpKindOf`. A sonda de produção passa a distinguir "a borda anexa o cliente" (`public`) de "a borda repassa o XFF do cliente" (`documentation`). A regra de IP do 1º pedido não conta essas faixas (só aparecem forjadas). | `services/api/src/security/client-ip.ts`, `public-order.service.ts` (comentário) | `client-ip.spec.ts`: tabela de faixas + teste com Express real "a sonda distingue as duas bordas" |
| **M1** (3) | Em produção, `TRUST_PROXY` vira **um salto só** (`compileSingleHopTrust`/`trustProxySettingFor`): só quem conectou (`hop 0`) pode ser proxy; nada do XFF é pulado por estar na faixa. Fora de produção, o comportamento de antes. Com o valor atual (`127.0.0.1/32`) nada muda: a borda não é loopback. | `config/trust-proxy.ts`, `api.bootstrap.ts` | `client-ip.spec.ts` "EM PRODUCAO, um salto so" (Express real: `187.180.162.21, 100.64.12.7` → `100.64.12.7`) |
| **M1** (2) | A sonda de produção ficou escrita com critério que reprova: `curl -H 'X-Forwarded-For: 198.51.100.7' …` → exigir `peerIpRange=cgnat`, `clientIpKind=public` e `forwardedHops=2`; `documentation` = voltar para `127.0.0.1/32` na hora. | `docs/deploy-railway.md` | — (é do dono/orquestrador: produção) |
| **M2** | O cabeçalho assinado só vale nas 5 rotas da ponte (`auth/password/login|register`, `auth/otp/verify`, `auth/session/refresh|logout`) e só com `POST`. `POST /orders`, OTP request, signup, cotação, carteira e painel: `route`. | `client-ip.ts` | `client-ip.spec.ts` (9 rotas fora da ponte assinadas certo → `route`; as 5 da ponte → aceitas) + spec cruzado |
| **m1** | Segredo da ponte contado **depois do `trim`, em bytes** (≥ 32) no middleware; curto = ponte desligada + `warn client_ip_bridge.disabled` (sem o valor). No schema, `STOREFRONT_CLIENT_IP_SECRET` e `SYNTHETIC_MONITOR_ADMISSION_SECRET` são aparados antes do `min(32)` e da comparação com os outros segredos. | `client-ip.ts`, `api.bootstrap.ts`, `config/env.schema.ts` | `client-ip.spec.ts` (30 espaços + `ab` → `disabled`, forjado com chave `ab` ignorado); `production-deploy-preflight.spec.ts` (+4 casos) |
| **m2** | Preflight de produção só aceita `TRUST_PROXY` contido em espaço não roteável (127/8, 10/8, 172.16/12, 192.168/16, 100.64/10, 169.254/16, ::1, fc00::/7, fe80::/10). `100.0.0.0/8`, `0.0.0.0/1,128.0.0.0/1`, `::/1,8000::/1` → `TRUST_PROXY_INVALID`. As fixtures de teste que usavam TEST-NET passaram a RFC 1918. | `config/trust-proxy.ts`, 3 specs | `trust-proxy-parser.spec.ts` (+26 casos), `production-deploy-preflight.spec.ts` |
| **m3** | Admissão do canário por **lista positiva** (`isSyntheticCanaryShape`): retirada + dinheiro na entrega + para agora + sem cartão + sem mesa. | `antifraud/synthetic-monitor-admission.ts`, `public-store.controller.ts` | spec unitário (12 formatos recusados) + spec do controller (+ cartão/Pix na entrega e entrega: recusa idêntica à de quem não mandou o cabeçalho) |
| **m4** | Cabeçalho presente e recusado → `warn synthetic_monitor.admission_refused` com motivo fechado (`disabled|secret|slug|shape`), teto de 10/min por processo; admitido e recusado ganham `sourceRef` (HMAC do IP com `LOG_PSEUDONYM_KEY`). Sem cabeçalho (todo cliente), nenhum log. A resposta continua a mesma. | `synthetic-monitor-admission.ts`, `docs/runbooks/synthetic-monitor.md` | spec (motivo por trava, teto 50→10, `sourceRef` sem IP em claro) |
| **m5** | Escrito: **um segredo por ambiente**, nunca copiado entre `homologacao` e `railway`. | `docs/deploy-railway.md` | — |
| **m6** | Spec cruzado de verdade: assina com `signedClientIp` da ponte REAL (processo Node à parte, ESM) e confere com `verifyStorefrontClientIp` REAL (IPv4, IPv6, `::ffff:`, replay, outra rota, `/orders` → `route`). Errata no `r0-gate.md` §2. | `security/client-ip.bridge-contract.spec.ts` (novo) | 4/4; **mutação**: contexto da ponte `v1`→`v9` derruba 2 dos 4 |
| **m7** | O teste do XFF montado à mão foi rotulado SUPOSIÇÃO e aponta para a sonda de produção. | `client-ip.spec.ts` | — |
| **m8** | Opção (a): comportamento mantido, comentário corrigido (no envio, a conta por senha confere também o telefone digitado). A frase da loja deixou de acusar a conta: **"Só no 1º pedido — esta conta ou este telefone já fez pedido aqui"** (verdade nos dois casos). E, na revisão, com o boas-vindas de 1º pedido aplicado: "Cupom de 1º pedido: vale no primeiro pedido deste telefone nesta loja." | `coupons/coupon-rules.ts`, `strings-app.ts`, `CheckoutScreen.tsx`, `strings-coupons.ts` | testes de cópia atualizados; percurso do cupom |
| **m9** | `GET /coupons` com Bearer só personaliza se a filial tem `publicCustomerLoginEnabled` (mesma regra da cotação); senão, lista anônima. | `public-catalog.controller.ts`, `public-branches.service.ts` | `public-catalog-cupons-da-conta.spec.ts` (+1 caso) |
| **m11** | Risco da janela escrito no código e no deploy doc, com a ordem: trocar `TRUST_PROXY` (com a sonda) logo após o merge. | `public-order.service.ts`, `docs/deploy-railway.md` | — |
| **m12** | A ponte só assina o `x-real-ip` de quem conecta da borda (100.64/10); serviço irmão, rede privada e loopback assinam o próprio endereço. | `apps/menu/customer-session-proxy.mjs` | `customer-session-proxy.test.mjs` (+1 teste, 10/10) |

### 2.2 Pagamento (r0-review-payment.md)

| # | O que mudou | Prova |
|---|---|---|
| **F1** (pré-existente) | Escrito em `docs/deploy-railway.md` que a troca do `TRUST_PROXY` é **mudança de pagamento** (balde de tentativas de Pix/cartão, `@Throttle`, `remoteip` do captcha): ler antes os `429 PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED`, e depois fazer 1 Pix real + 1 cartão real. A medição em produção é do dono/orquestrador (não toquei a Railway). | — |
| **F2** | Comentário do re-pino: o #405 também pôs a carteira atrás de `publicCustomerSavedCardsEnabled` (padrão desligado), recusa antes de qualquer escrita; o teste D1 começa ligando "Permitir cartões salvos nesta filial". | — |
| **F3** | 3 blocos congelados novos, pinados no estado revisado (corpo byte-idêntico ao HEAD `6a7196bd`): `savedCard:authorization` (`authorizeSavedCard` + `preflightSavedCard`), `wallet:gate` (`enabled`/`context`/`profile`) e `wallet:authorizePayment`; `store-customer-wallet.service.ts` entrou em `MARKED_FILES`; origem dos imports congelada. Só comentários de linha foram inseridos nos fontes. | `payment-rail-freeze.spec.ts` verde; **mutação**: `if (!card && false)` em `authorizePayment` → "mudou (sha256 632b6052…)" |
| **F4** | A sonda do revisor virou spec do repositório: Pix e cartão online com `QUOTE_STALE` → 0 ticket e 0 reserva; com cupom confirmado → 1 ticket e 1 reserva de 7.000 (10.000 − 30%); corpo antigo → caminho de antes; identidade do pedido. E o percurso do cupom ganhou `welcome-register-new-pix`. | `public-order-cupom-pagamento-online.spec.ts` 7/7; percurso: 1 pedido, `PIX_ONLINE`, token e `confirmedCouponCode` = cupom, cobrança 2.880 = total com desconto, copia-e-cola na tela |
| **F5** (pré-existente) | **Não aplicado aqui** — ver §3. | — |

### 2.3 UX do cupom (r0-review-ux.md)

| # | O que mudou | Prova |
|---|---|---|
| **M1** | A saída "Remover cupom e fazer o pedido" ganhou a linha inteira do cartão, com a anatomia do rodapé (rótulo à esquerda, valor à direita, valor nunca partido). O "Remover" foi para a 1ª linha, ao lado do código, e o motivo usa a largura toda (antes a coluna do "Remover" roubava ~100 px de cada linha). Com a saída aberta, o **rodapé espelha a mesma ação**: "Fazer pedido sem o cupom · R$ 32,00" (cartão online: "Conferir pagamento sem o cupom"). | `coupon-selection.behavior.test.ts` "M1"; fotos `r0-final-ux/B3-04`, `B4-02`, `B5-01` (motivo genérico: 5 → 3 linhas; saída: 3 → 2 linhas) |
| **M2** | Recusado ou conferindo aparece em **qualquer** etapa (inclusive "Pagar", onde o total sobe depois do login de quem já pediu); aplicado ou vazio continua só na revisão. | teste "M2"; foto `B3-02-pos-login-pagar` |
| **M3** | Cabeçalho da tela Cupons = só o nome da filial (sem "Válidos na …"); com conta e nada utilizável: "Nenhum cupom disponível para sua conta agora."; código digitado que a lista já sabe que não vale **não é selecionado**: a linha de status diz o motivo, sem toast e sem "Conferir na sacola"; e um canal só (o toast duplicado saiu). | teste "M3 tela Cupons"; fotos `B1-01`, `B1-02` |
| **M4** | Foco nunca no `body` nos 4 caminhos: sacola, recusa → "Remover" do cartão; sacola, "Remover" → "Adicionar cupom" + "Cupom removido." anunciado; checkout, "Conferir cupom" que dá certo → nota "Cupom X conferido. Confira o total…" + foco em "Fazer pedido"; `QUOTE_STALE` → foco na nota e depois em "Fazer pedido". | testes "M4 sacola" e "m5 + M4"; log de foco da sonda (B2, B8, B9) |
| **m1** | Toast do cadastro: "Conta criada. Seu cupom X continua no pedido." (sem cupom: "Conta criada. Você já está conectado."). | sonda A1 |
| **m2** | Porta da conta: "… Sua sacola e o cupom X continuam aqui. Primeira vez? Toque em Criar uma conta." | — |
| **m3** | Alerta do leitor de tela: "Cupom X não aplicado. <motivo>. Toque em Remover cupom e fazer o pedido para pedir sem o desconto. Nada foi cobrado." (não diz mais "envie de novo"). | percurso do cupom (alerta lido) |
| **m4** | `QUOTE_STALE`: "Estamos conferindo o cupom de novo com a loja…" enquanto confere; "Cupom conferido de novo com a loja. Confira o total…" depois. | teste QUOTE_STALE |
| **m5** | Na revisão, um "Conferir cupom" só (o do rodapé); nas etapas em que o rodapé é "Continuar", o do cartão. | teste "M2"/"m5 + M4" |
| **m8** | Cartão apagado sem o resumo redundante; face em cinza sólido com texto escuro. | foto `B1-01` |
| **m9** | "Não conseguimos conferir" só depois de uma conferência que falhou de verdade (`couponCheckFailed`); antes disso, "Conferindo…". | `checkout-account-gate.adversarial.test.mjs` (+1 teste) |
| **m10** | Loja que desligou o cupom: "O cupom X não está mais disponível nesta loja." na região viva, uma vez. | — |
| **m11** | "Selecionado/Conferindo" em cinza neutro (não mais o tom da marca, que lia como erro). | foto `B8-02` |

## 3. Achados que NÃO apliquei, e por quê

| # | Decisão | Motivo |
|---|---|---|
| seg **m5** (assinar o host, `v2`) | **Só a regra escrita**: um segredo por ambiente. | Assinar o host muda o protocolo dos dois lados, e o `Host` que a API vê atrás da borda da Railway não foi medido. Uma divergência desligaria a ponte em silêncio, sem quebrar nada visível. O revisor aceitou a regra escrita como mínimo, e ela fecha o replay entre ambientes. |
| seg **m8** opção (b) (genérico quando o telefone não foi provado) | **Escolhi a (a)** e corrigi a frase (§2.1). | A (b) mostraria o genérico "Confira o código com a loja…" exatamente no seu teste: conta nova com um número que já pediu. Seria mais vago, sem ganho de privacidade: o 422 genérico de antes já significava "este telefone tem histórico", e o envio passa por captcha e teto de 5 a cada 10 min por IP. **Se preferir a (b), é uma linha na API.** |
| seg **m10** (IPv6 por /64) | **Adiado**, com plano. | Hoje o efeito é zero: com o `TRUST_PROXY` atual, `req.ip` é o IPv4 da borda. A metade do "1º pedido" exige mudar o significado do `sourceIpHash` gravado, porque os tickets antigos têm o hash do /128. E ninguém mediu se a borda entrega cliente IPv6. Plano: depois da sonda do M1, se aparecer cliente IPv6, normalizar /64 no `getTracker` e criar um hash próprio do 1º pedido. |
| pag **F5** (teto global do cupom no aceite, com pedido já pago) | **Frente própria.** | É pré-existente e não é regressão da R0. Mudar o aceite de um ticket **pago** é mudança no caminho do dinheiro: pede desenho (honrar o desconto congelado ou reservar o uso no envio) e um spec de corrida, com revisão de pagamento. |
| UX **m6** (pop-up de boas-vindas para conta que já pediu) | **Adiado.** | Exige consultar a elegibilidade com Bearer no caminho da Home: um pedido de rede a mais e bytes na entrada, que está em 93.263 de 93.715 B. É para um caso raro (sessão que existe antes do 1º cardápio do aparelho, ou depois dos 30 dias). |
| UX **m7** (quanto falta para o mínimo) | **Adiado.** | A recusa não traz o piso: a cotação recusada vem com `rule: null`. Seria preciso levar a lista pública até a sacola e o checkout, e só a conta dona recebe `MIN_SUBTOTAL`. |
| UX **m10** (prazo de 6 h) | **Parcial.** | A loja que desliga o cupom agora anuncia. O código escolhido há mais de 6 h continua saindo calado: anunciar, ao abrir a página, um cupom que a pessoa escolheu horas antes seria ruído. |
| UX **m12** | Fora do escopo do cupom | Numeração dos blocos e foco ao fechar o pop-up: vão para quem cuida da estrutura do checkout. |
| UX **B3b** da sonda de UX | Agora "falha", **de propósito**. | O roteiro da sonda toca `.shop-bar button[type='submit']` uma segunda vez com a saída aberta. Esse botão deixou de existir nesse estado: o rodapé virou "Fazer pedido sem o cupom" (M1). |

## 4. Congelamentos de pagamento: o que mudou e por quê

- **Pix e cartão:** nenhum bloco ou arquivo congelado do trilho mudou de conteúdo. `payment-rail-freeze.test.mjs` (loja) e `payment-rail-freeze.spec.ts` (API) estão verdes. O manifesto de `payments/**` continua 47 arquivos, `95eee35b…`.
- **Pinos novos (F3):** os três foram pinados no estado já revisado pelo revisor de pagamento. O corpo de cada bloco é byte-idêntico ao HEAD `6a7196bd`, conferido por script:
  - `savedCard:authorization` → `ffac5b9f…` (59 linhas);
  - `wallet:gate` → `a7788418…` (59 linhas);
  - `wallet:authorizePayment` → `3a28cfdd…` (32 linhas).

  Nos fontes entraram só comentários de linha (marcadores). O motivo está escrito ao lado do pino.
- **Cupom e dinheiro:** as correções de UX ficam fora do `submit` congelado do App. O rodapé espelhado chama a mesma `removeFailedCoupon` da saída, que já existia. No cartão online, essa função só tira o cupom e devolve o pedido para conferência, sem enviar. O `QUOTE_STALE` continua antes de qualquer escrita ou reserva, provado agora no repo com Pix e cartão online (F4).

## 5. Gate final (PowerShell, Node 22.23.3, DB/Redis locais)

### 5.1 `gate:local --required`: **52/53**, 34,1 min → `r0-final-gate-local.txt`

Comando: `pnpm gate:local -- --required` com `DATABASE_URL`, `TEST_DATABASE_URL`, `REDIS_URL` e `WORKFLOW_LINT_DOCKER=1`.

O opt-in é do próprio `check-workflow-lint.mjs` ("Windows subprocesses hang"). A 1ª tentativa sem ele travou no `actionlint` nativo, como em 30/09 e na R0. Matei o processo e rodei de novo com o opt-in. O mesmo lint, sozinho, está em `r0-final-workflow-lint-docker.txt` (exit 0).

| Etapa | Resultado | Contagem |
|---|---|---|
| 1–31 | OK | 11 workflow lint (Docker, sem achados); 20 monitor sintético 24/24; 21 watchdog 183 + 15; 22 recovery/release 790/790 |
| 32 unitários da API | OK | **731/731 suítes, 10.427/10.427 testes** |
| 33 lint budget API | OK | — |
| 34–36 front (typecheck, lint, build) | OK | — |
| 37 contratos do front | OK | 3.894/3.894 |
| 38–46 | OK | 46: build da vitrine |
| **47 contratos da vitrine** | **VERMELHO** | **1.395/1.396**. O único vermelho é `JS TOTAL Brotli 251401 > 246525`. Entrada 93.263 ≤ 93.715 B (Home, catraca da campanha) |
| 48–51 | OK | — |
| 52 integração (Postgres real) | OK | **145/145 suítes, 1.173 testes** |
| 53 conta nova ponta a ponta | OK | 40 invariantes / 40 chamadas HTTP |

### 5.2 Gates de navegador (build do `gate:local`)

| Gate | Percursos | Vermelho | Recibo |
|---|---|---|---|
| `check-menu-browser-quality.mjs` (beta) | **10/10** sem falha | só X16: 360 → 264 ms, 390 → 264 ms | `r0-final-menu-browser-beta.{txt,json}` |
| `--include-conditional-online-payment` | **14/14** sem falha. `pix-online` celular/desktop: 1 pedido. `card-online` celular/desktop: `tokenRequests = 1`, token cobrado | só X16: 272 / 272 ms | `r0-final-menu-browser-online.{txt,json}` |
| `--include-conditional-public-link` | **16/16**, com `coupon-applied`, `coupon-refused` (nada sai antes de "Remover cupom e fazer o pedido") e `voucher-on-delivery` | só X16: 248 / 264 ms | `r0-final-menu-browser-public-link.{txt,json}` |
| `check-menu-payment-recovery.mjs` | **PASS**: Pix sem reload, Pix com reload, cartão com reload. Em todos: 1 pedido, 1 cobrança, mesma chave, nova tentativa sem token. Cartão com `tokenRequests = 1` | — | `r0-final-menu-payment-recovery.{txt,json}` |
| `check-menu-coupon-journey.mjs` | **8/8** (§1) | — | `r0-final-coupon-journey.{txt,json}` |
| Monitor sintético | 24/24 | — | `r0-final-synthetic-monitor.txt` |

### 5.3 Recibos focados

| Arquivo | Conteúdo |
|---|---|
| `r0-final-api-focused.txt` | segurança, preflight, schema, canário, cupons da conta, congelamento, cupom × pagamento online, `confirmed-coupon`, `coupons/**`: **21 suítes, 540 testes** |
| `r0-final-menu-focused.txt` | ponte, comportamento do cupom (+6 casos), App adversarial (+1), congelamento da loja, teto. 33/34: o único vermelho é o teto |
| `r0-final-js-budget.json` | o teto, pedaço a pedaço (Brotli Q11) |
| `r0-final-ux/` | a sonda de UX do revisor, rodada de novo **depois** (fotos 390×844 claro/escuro de A1, B1–B5, B8, B9 + `probe-report-*.json` com o log de foco) |

## 6. A decisão do teto (D7): precisa da sua resposta

| | Bytes (Brotli Q11) |
|---|---|
| Teto aprovado (`238_333 + 8 * 1024`) | **246.525** |
| `main` `6a7196bd` | 246.907 (+382) |
| R0 do integrador (cupom que atravessa login/cadastro/modalidade/recarregar) | 250.457 (+3.932) |
| **Agora** (+ correções das 3 revisões) | **251.401 (+4.876)** |
| Entrada (Home), catraca da campanha 93.715 | 93.263 ✔ |

- **(a) Aceitar:** pagar ~4,9 KB pelo cupom do cliente novo e pelas correções de UX. A linha fica `totalJs: 251_401 + 1024` (ou o medido no SHA final), com a sua decisão citada no comentário. Eu **não** a escrevi: teto não sobe sem você.
- **(b) Cortar:** uma onda de corte de **≥ 4.876 B Brotli**, cerca de 15–17 KB minificados, ou ~1.400–1.600 linhas de fonte a 3,2–3,5 B/linha. Sem tocar o trilho congelado. Não há atalho no minificador: medi o Terser no portal do motoboy (−268 B), e os pedaços da loja já saem com Terser em 2 passes.

## 7. Railway: variáveis e ordem (nada foi tocado; tudo é do dono/orquestrador)

**O merge sozinho não exige variável nova.** Com as envs ausentes:
- a admissão do canário fica desligada;
- a ponte é ignorada;
- a lista de cupons anônima fica igual.

O `TRUST_PROXY=127.0.0.1/32` de hoje continua igual com o salto único, porque a borda não é loopback, e passa no preflight novo (127/8).

**Antes do merge, só leitura:** confira o `TRUST_PROXY` da `homologacao`. Com o preflight novo (m2), um valor fora do espaço não roteável reprova o deploy daquele ambiente.

**Depois do merge, nesta ordem**, cada uma sozinha e verificada antes da próxima:

1. **Canário (D6)**
   - Variáveis:
     - `api` (`intelligent-charm`): `SYNTHETIC_MONITOR_ADMISSION_SECRET` (≥ 32 bytes **depois do trim**, próprio, recomendado 64 hex) + `SYNTHETIC_MONITOR_STORE_SLUG=monitorsintetico` (a sentinela **não** pode exigir conta);
     - `synthetic-monitor`: o **mesmo** segredo.
   - Verificar:
     - `synthetic_monitor.admitted` com `sourceRef`, sem IP;
     - o canário volta a HEALTHY;
     - se aparecer `synthetic_monitor.admission_refused`, o `reason` diz o que corrigir (`secret`, `slug`, `shape` ou `disabled`).
2. **Ponte da loja (X11)**
   - Variáveis: `STOREFRONT_CLIENT_IP_SECRET` em `api` **e** `menu`, com o mesmo valor, próprio deste ambiente e nunca o da `homologacao` (m5).
   - Agora é seguro gravar: M2, m1 e m12 estão no código.
   - Verificar: `clientIpBridge=accepted` só nas rotas `auth/*` da ponte. Nas outras rotas, `route`.
3. **`TRUST_PROXY=100.64.0.0/10` na `api`.** É **mudança de pagamento** (F1).
   - **Antes:**
     - leia os `429 PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED` de `POST /api/public/v1/s/*/orders`;
     - leia `IFOOD_WEBHOOK_ALLOWED_IPS`.
   - **Logo depois, a sonda decisiva (M1)**, uma requisição com o XFF escrito à mão:
     ```bash
     curl -s -o /dev/null -w '%{http_code}\n' \
       -H 'X-Forwarded-For: 198.51.100.7' -H 'X-Real-IP: 198.51.100.8' \
       "https://<dominio-da-api>/api/public/v1/s/<slug>"
     ```
     - exija `peerIpRange=cgnat`, `clientIpKind=public` e `forwardedHops=2`;
     - **`documentation` = a borda repassa o XFF do cliente: volte para `127.0.0.1/32` na hora.**
   - **Depois:** 1 pedido Pix real e 1 cartão real, de valor mínimo, com estorno.
   - **Janela (m11):** até esta troca, a perna de IP do "1º pedido" fica desligada para visitantes, e o telefone continua conferido. Faça a troca logo depois do merge.
4. **Teste D1 (cartão salvo):** antes do teste real, ligue "Permitir cartões salvos nesta filial" no painel (F2). Sem isso, o pedido com `savedCardId` é recusado antes de qualquer escrita.

## 8. Arquivos tocados nesta rodada (todos LF; sem `add`/`commit`)

- **API:**
  - `security/client-ip.ts`, `security/client-ip.spec.ts`, `security/client-ip.bridge-contract.spec.ts` (novo);
  - `config/trust-proxy.ts`, `config/trust-proxy-parser.spec.ts`, `config/env.schema.ts`, `config/production-deploy-preflight.spec.ts`, `config/rel-sha-001-release-identity.spec.ts`;
  - `api.bootstrap.ts`;
  - `antifraud/synthetic-monitor-admission.{ts,spec.ts}`;
  - `public-store/public-store.controller.ts`, `public-order-admissao-do-canario.spec.ts`, `public-catalog.controller.ts`, `public-branches.service.ts`, `public-catalog-cupons-da-conta.spec.ts`;
  - `coupons/coupon-rules.ts`;
  - `public-store/payment-rail-freeze.spec.ts`, `public-order.service.ts` (marcadores e comentários), `customer/store-customer-wallet.service.ts` (marcadores);
  - `public-order-cupom-pagamento-online.spec.ts` (novo), `public-order-cupom.spec.ts`.
- **Loja:**
  - `customer-session-proxy.{mjs,test.mjs}`;
  - `components/CouponRefusalNotice.tsx`, `components/CouponChip.tsx`;
  - `screens/CheckoutScreen.tsx`, `screens/CouponsScreen.tsx`, `screens/PasswordLogin.tsx`;
  - `App.tsx` (fora dos blocos congelados);
  - `shop-coupon-refusal.css`, `shop-coupons.css`;
  - `strings-app.ts`, `strings-coupons.ts`;
  - `coupon-selection.behavior.test.ts`, `state/coupon.test.ts`, `checkout-account-gate.adversarial.test.mjs`.
- **Scripts e documentação:**
  - `scripts/check-menu-coupon-journey.mjs` (caso Pix);
  - `docs/deploy-railway.md` (as CRLF que chegaram na integração voltaram a LF);
  - `docs/runbooks/synthetic-monitor.md`;
  - errata em `auditoria/…/r0-gate.md` §2 (m6).
