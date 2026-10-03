# R3: correções das revisões e prova final (03/10/2026)

Ramo `fix/loja-v5-r3`, base `8a4c7355` (= `origin/main`). Tudo no mesmo checkout, **sem commit, push, stash ou checkout**, sem `pnpm install`, sem Railway. Toda corrida de navegador e o `gate:local` passaram pelo semáforo (`r3-browser.lock`, rótulo `r3-fixer`).

Entradas: o relatório do integrador (`r3-gate.md`) e as três revisões (`r3-review-payment.md`, `r3-review-ux.md`, `r3-review-engineering.md`). O pedido do dono que abriu a onda continua sendo a régua: imagens sem defeito, mensagem com **no máximo duas linhas**, botão sem aperto, nada encostado na borda.

## Veredito

**Verde depois das correções** (`green-after-fixes`). O bloqueador (B1) e os cinco maiores (UX M1, M2, M3; engenharia E1, E2) foram tratados — quatro com código e prova, E2 com a decisão no lugar certo (dono) —, e todos os menores seguros entraram. Nada ficou vermelho na prova final:

- `pnpm gate:local -- --required` (com `WORKFLOW_LINT_DOCKER=1`): **53/53** em 33,9 min, `exit=0`, numa rodada só. API 10.621/10.621 (741 suítes; +30 testes novos), integração com Postgres real 1.187/1.187, front 3.939/3.939, loja 1.464/1.464 com **JS total 247.966 B ≤ 247.983** e entrada 92.670 ≤ 93.715; lint da API 285/285 (dívida 880, igual).
- Loja nos três perfis (beta, online e link público): **PASS, 0 falha**. CLS 0 nos **42** cenários do PUB-03. INP do X16: mediana **40 ms a 360** e **32 ms a 390**. A regra das duas linhas mediu **65 superfícies** de percurso (somando os três perfis) e **44 estados** em cada perfil, com **0 violação** — agora também a regra nova "aviso a ≥ 12 px da borda da tela".
- Recusa do cartão: **dois** percursos (a 4037 da criação e a frase mais longa do **emissor**), celular e desktop, 1 token, saída por "Trocar para Pix" com 1 pedido; 0 violação a 390 **e a 360**.
- Recuperação de pagamento **PASS** (Pix sem e com recarga, cartão com recarga: 1 pedido, 1 cobrança, mesma chave, `tokenRequests: 1`). Jornada de cupom **11/11**. Recuperação de deploy **4/4**. Portal do motoboy **PASS**. Painel `--route=/app/settings` **PASS** (7 tamanhos, 177 estados da aba, clique real em 29/29 cartões). Painel inteiro, claro e escuro: 0 falha de qualidade e as mesmas 25 regressões estruturais de antes, idênticas linha a linha (nenhuma nova). Monitor sintético **24/24**.
- Pagamento: o manifesto `payments/**` foi repinado **uma vez nesta etapa do corretor** (em toda a R3 foram três: `95eee35b → 08d9ab49 → bc11e70f → fd4c53cf`; nota N2 da revisão final de pagamento, esclarecida na R4), com o diff e o motivo ao lado do pino; nenhum bloco `[freeze:…]` mudou. **Revisão de pagamento continua obrigatória antes do merge** (§6).

---

## 1. O que o corretor mudou (achado → conserto)

### 1.1 Pagamento (API), com repino do manifesto

O manifesto `payments/**` foi repinado de `bc11e70f…` para **`fd4c53cf…`** (47 arquivos, dois alterados), com o diff e o motivo escritos ao lado do pino em `payment-rail-freeze.spec.ts`. Nenhum bloco `[freeze:…]` mudou, nem da API nem da loja: `payment-rail-freeze.test.mjs` e os blocos da API seguem sem repino.

| Achado | Conserto | Prova |
|---|---|---|
| **UX B1 (bloqueador)**: a recusa do **emissor** dava 3–4 linhas a 360/390 | `CARD_DECLINE_MESSAGES` (`mercadopago-card.client.ts`) caiu para "Nada foi cobrado: …" com no máximo 46 caracteres (a mais longa: "Nada foi cobrado: confira os dados do cartão.", 45). ANTIFRAUD continua com a mesma frase do GENERIC (não diz que foi antifraude). A reserva `CARD_DECLINED_FALLBACK_MESSAGE` ficou curta e acentuada | `cartao-online.adapter-proof.spec.ts` (toda recusa do emissor começa por "Nada foi cobrado: " e tem ≤ 46); contrato `pub03-contract.test.mjs` (a tabela inteira ≤ 46 e o gate mede a mais longa); percurso novo `card-online-declined` (390 e 360, 0 violação) |
| **Pagamento m1**: causas de token "já usado" valiam como prova numa fase 2 duplicada | `2006`, `2062`, `3003`, `3006` e `3008` saíram da tabela fechada e voltaram a `unknown`, como antes do P0. Fica só `4000` (token ausente, determinístico) | `card-creation-refusal.spec.ts`: as cinco em `unknown`, com a linha PENDING e sem busca pela referência |
| **Pagamento m2**: qualquer 4xx não retentável virava prova | `IntegrationAdapterError.httpStatus` (campo opcional novo); `recusa()` do adaptador anexa o status; `recusaComprovadaNaCriacao` exige `httpStatus === 400`. O dublê do gate passou a exigir `=== 400` | `card-creation-refusal.spec.ts`: 408, 409, 404 e erro sem status em `unknown` |
| **Pagamento m3**: nenhum teste ligava o adaptador real ao classificador; a frase do dublê não estava presa à do servidor | Spec novo `card-creation-refusal.adapter.spec.ts` (o `MercadoPagoCardClient` real com transporte dublado, 21 casos: 400 com 4037/2067/4000 vira recusa; 5xx, 429, 408, 409, 404, 401, 403, HTML, 2034, 2131, 3003, 2006, 4292, 2001, 3005 seguem desconhecidos; o status viaja e 5xx/429 são retentáveis). Contrato novo em `pub03-contract.test.mjs`: a frase `AMOUNT` da API é igual à do percurso `card-online-refused`, e a do `card-online-declined` é a mais longa da tabela do emissor | `jest` e `node --test` |
| **Pagamento m4** (e **engenharia E8**): a "recusa achada pela recuperação" não existe, e a prop reaparecia a cada remontagem | A prop `rejectedTransaction` e o efeito saíram do `CheckoutScreen` e do `App.tsx` (a recuperação nunca produz `rejected`: no `sendFrozen` congelado, falha depois de tentativa vira `unknown`). A recusa é dita só pelo `catch` do envio direto. Além disso, o motivo da recusa automática do ticket (`recusarPorCartaoNaoAutorizado`) ficou neutro e verdadeiro nos dois casos: "Pagamento com cartão recusado. Nada foi cobrado." (antes "não autorizado pelo emissor", falso para valor/CPF/e-mail) | `checkout-experience.behavior.test.ts`: o envio direto explica uma vez; remontar sem envio novo não mostra nada; a recuperação que volta ociosa não inventa recusa |

### 1.2 Loja: imagens, avisos e as duas linhas

| Achado | Conserto | Prova |
|---|---|---|
| **UX M2 ("bugs nas imagens")**: no produto sem foto, o coração cobria 456 px² do disco das iniciais e a letra-fantasma vazava 8 px e 20 px da foto | `shop-app.css`: a foto de reserva é o bloco de contenção (`position: relative`; o `overflow: hidden` dela corta o fantasma) e o disco vai para o canto **superior esquerdo** do cartão de lista — longe do coração (direita), do "+" (inferior direito) e do selo "N no pedido" (inferior esquerdo, por isso não o canto inferior que a revisão sugeriu). Trilho e promo seguem com o disco centrado | Estado novo `fotos-reserva` do gate (360 e 390, claro e escuro): coração × disco = 0 px² e fantasma dentro da foto em todo cartão de lista visível |
| **UX M1**: o aviso "cupom saiu da sacola" encostava na borda e soltava o foco no `body` | `shop-coupon-refusal.css`: o aviso solto na sacola ganha o mesmo respiro do chip (`margin: 1.125rem 1rem 0`). `CartScreen`: "Dispensar" e "Aplicar de novo" levam o foco ao primeiro botão do cupom. Selo "Expirou" e frase "Ficou 6 h na sacola sem pedido." (sem repetir "saiu da sacola") | Estado novo `cupom-vencido` (360 e 390, claro e escuro, com a regra nova da borda); `coupon-selection.behavior.test.ts` (texto e foco fora do `body`) |
| **UX M3**: a guarda das duas linhas tinha lacunas | `messageLinesProbe` ganhou a regra **"aviso a ≥ 12 px da borda da tela"** (o cartão arredondado que veste a mensagem, inteiro na janela). Estados novos: `cupom-vencido`, `boas-vindas-tres-condicoes`, `conta-exigida-unica` (página única, conta exigida, cartão escolhido) e `fotos-reserva`. Percurso novo `card-online-declined` (a frase mais longa do emissor) e medida extra a **360 px** do bloco da recusa nos dois percursos de recusa (`probeMessagesAtWidth`). O estado da mesa não achada passou a reprovar se "Leia o QR code da mesa" voltar; o do cartão fechado, se o vão passar de 16 px | `pub03-contract.test.mjs` prende a regra, os estados e o percurso |
| **UX m1**: o subtítulo da página única perdeu a rede | `CheckoutScreen`: "Rede · Filial" de novo, a mesma expressão de `EntryHero` (lei L:431/L:1302) | Bancada (captura `conta-exigida-unica`) |
| **UX m2**: 56 px vazios no cartão fechado | `shop-app.css`: `padding: 0 .875rem .875rem` no aviso do cartão de lista | Estado `cartao-fechado`: 14 px |
| **UX m3**: "Fechada" ao lado do selo "Fechado" | `strings.ts`: "Fechado · abre …" e "Fechado agora" (masculino, como o selo e a lei) | `home-presentation.behavior.test.ts` e os `expect` dos estados |
| **UX m4**: "leia o QR" duas vezes | `FulfillmentPicker`: a nota da mesa some quando a mesa não foi achada (`table.failed`, vindo do App) | `home-presentation.behavior.test.ts` (teste novo) e `forbid` no estado `mesa-nao-achada` |
| **UX m5**: "31/10" sozinho e painel de 469 px com três condições | Os espaços **dentro** de cada condição viram espaço sem quebra (a linha só vira no " · "); "1º pedido" e "até 31/10" | `welcome-account.behavior.test.ts`; estado `boas-vindas-tres-condicoes`: a 390, uma linha e 449 px; a 360, duas linhas (465 px — o teto de 460 é o aceite do m30, definido a 390×844) |
| **UX m6**: "Pagar com Pix" duas vezes | A saída da recusa diz o que faz: **"Trocar para Pix"**; o rodapé segue "Pagar com Pix" | `checkout-experience.behavior.test.ts` e os percursos de recusa |
| **UX m8**: frases encurtadas ásperas | "Este envio não foi cobrado. Confira o pedido em andamento."; "Pix indisponível. Para pagar de outro jeito, cancele antes."; a família "Não abrimos / Não criamos / Não guardamos / Não salvamos" virou "Não deu para …" (entrada, Clube, cartão salvo, conta indisponível, endereço); "Acesso confirmado, mas a conta não carregou." | `checkout-failure.test.ts`, `customer-password.behavior.test.ts`, contrato financeiro de `pub03-contract.test.mjs` |
| **UX m9**: frase órfã do SMS na aba | `clients.pt-BR.ts`/`en-US`: o aceite fica guardado e só autoriza envio depois de o telefone ser confirmado; "Hoje a loja não confirma telefone." | `storefront-clients`/`storefront-v5` (49/49) e i18n |
| **UX m10**: 28 px vazios no topo de "Como receber" | `shop-checkout.css`: `.shop-co--v5 .shop-checkout-receive > .shop-fulfillment__solo { margin-top: 0 }` | Captura `conta-exigida-unica` |

### 1.3 Engenharia

| Achado | Conserto |
|---|---|
| **E1 (major)**: a linha do teto | Re-medida na árvore final pelo mesmo método do integrador (12 SHAs) e **baixada** de 248.097 para **247.983** (o pior medido), com o comentário reescrito com os números finais e os recibos. Detalhe e o porquê de não usar "+0 num SHA só" no §3 |
| **E2 (major)**: agendamento aceito pelo servidor sem interruptor | Decisão do dono, com o procedimento no §6 (ver §2) |
| E3 | Registrado no comentário de `ipBucketOf` como **risco residual aceito**, com o caminho (segundo nível /48 só nos tetos de dinheiro, depois de medir `clientIpFamily`) |
| E4 | A trilha forense da redefinição pela equipe voltou ao **IP inteiro** (como na base); o comentário diz que o hash é próprio e não cruza com o do pedido nem com o dos tetos |
| E5 | Comentário datado pelo deploy ("de 02/10/2026 08:15 até o deploy desta mudança"), IPv4 mapeado passa a contar como IPv4, e NAT64/Teredo/loopback colapsam e não chegam da internet |
| E6 | `customer-session-request.ts`: `otp/verify` saiu da lista do cookie; teste novo em `customer-api.test.ts` (recusa antes da rede) |
| E9 | `doneViewFor` (função pura em `state/order-view.ts`) com a matriz de estados em `state/order-view.test.ts` (6 testes); o App escolhe a tela por ela e `pix-resume-contract.test.mjs` prende só a fiação |
| E10 | Os dublês de `requestOtp`/`verifyOtp` saíram; ficam módulos vazios (necessários para carregar a entrada por senha no harness) e um espião de `fetch` que exige zero requisições |
| E11 | `check-menu-mobile-operations.mjs`: toque no `.shop-co__consent` condicional; `.shop-co__toggle` saiu da lista do gate |
| E14 | "hoje", "amanhã", "às" e o dia sem "-feira" foram para `t.menu.closedOpens` |

## 2. O que **não** foi feito, e por quê

| Achado | Decisão | Motivo |
|---|---|---|
| UX B1, item 3 (PagBank) | Não mexido | O registro de cartão online é só Mercado Pago (`mercadopago-card.registry.ts`); o PagBank só concilia cobranças antigas, e o contrato dele (`pagseguro-card.contract.spec.ts`) afirma as frases atuais. Nenhuma loja vê essas frases hoje |
| UX m7 (motivo no 402, esconder "Usar outro cartão" no AMOUNT) | R4 | Exige mudar o bloco congelado `cobrarCartaoSeNecessario`. A frase curta atual ("valor não aceito no cartão") já orienta |
| Pagamento m4, parte R4 (acompanhamento de FAILED por recusa mostrando "O prazo de pagamento terminou") | R4 | Precisa de um estado público novo ou de mudar `schemas:paymentStatus`, que é congelado. Feito agora: o motivo da recusa ficou neutro e verdadeiro (§1.1) |
| E2 (agendamento aceito no servidor sem interruptor) | **Dono** | A decisão de 02/10 manda o servidor continuar aceitando `scheduledFor`; a coluna é `NOT NULL DEFAULT true`, então trocar `?? true` não muda nada. O desligamento é dado de produção (ver §6). A prova de que o desligado recusa já existe: `public-order-agendamento-v5.spec.ts` ("a filial que DESLIGOU o agendamento recusa a data com 400") |
| E7 (rotas OTP atrás de `PUBLIC_CUSTOMER_LOGIN`) | Rejeitado | O boot já recusa `PUBLIC_CUSTOMER_LOGIN=true` sem canal real (`CUSTOMER_OTP_CHANNEL`), referência do cofre e captcha (`release-capabilities.ts`, `PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_REQUIRED`). Ligar exige configurar um provedor de SMS de propósito |
| E9, partes do pop-up e do `canOrder` | Não extraído | O pop-up depende do tempo do efeito (conta restaurada, 2 s), que uma função pura não cobre; o percurso `welcome-account-returning-no-popup` prova o comportamento integrado, e `welcomeCouponVerdict` tem teste próprio |
| E12 (texto livre do dono passando de 2 linhas) | **Dono** | Cortar com reticência o aviso que o dono publicou esconde informação dele; `@MaxLength(80)` no servidor pode recusar o próximo salvamento de um aviso já gravado com mais. O conserto certo é um contador com prévia a 360 px na aba (R4) |
| E13 (Sinapse no mesmo checkout) | Declarado | Não é desta onda; declarar no corpo da PR. O painel foi provado de novo (§4) |
| UX "Observação sobre o m36" (dados repetidos com a conta exigida) | R4 | Não é achado |

## 3. Bytes e a linha do teto

Medido com Brotli q11 e a mesma soma de `performance-budget.test.mjs` (todo `.js` do `dist`, incluindo o portal do motoboy).

| Grandeza | Antes do corretor (SHA `8a4c7355`) | Depois (SHA `8a4c7355`, etapa 47 do `gate:local`) |
|---|---|---|
| JS total | 247.975 | **247.966** (−9) |
| Entrada | 92.638 | 92.670 (catraca 93.715) |
| CSS | 54.913 | 54.990 (teto 98.304) |

O corretor mexeu em bytes nos dois sentidos, e o saldo ficou negativo de propósito: a primeira versão das correções somava **+82 B** (o foco do cupom vencido com dois seletores, as condições do boas-vindas em `<span>`, três funções de "quando abre" no dicionário). Como o teto não sobe, cada uma foi refeita mais curta — foco num seletor só, espaço sem quebra no lugar dos `<span>`, uma função `closedOpens` —, e a saída da prop `rejectedTransaction` pagou o resto. Por pedaço (mesma SHA): sacola +38, boas-vindas +25, entrada +32, aviso do cupom +17; `store-core` −56, fechamento −37; o resto é ruído de nome de pedaço.

**A linha do teto (E1).** O build hermético grava o commit no bundle e os nomes dos pedaços carregam hash: a mesma árvore construída com **12 SHAs** mediu de **247.752 a 247.983 B** (amplitude 231 B, média 247.876, desvio ~73 B; recibo `r3-final-js-budget.txt`). A linha agora é:

```js
totalJs: 247_983,
```

É o **pior medido** dos 12 — o mesmo método do integrador —, **114 B abaixo** do teto anterior (248.097) e 4.442 B abaixo do teto da R1+R2 (252.425). O comentário ao lado registra os números, o recibo e a regra para o merge: se o SHA do merge cair acima (~7% das vezes), refaz-se o commit (outro SHA); **nunca** se sobe a linha. Sobre a revisão de engenharia, E1: o comentário velho foi reescrito com os números finais; o "+0 no SHA de um commit só" não foi adotado porque reprovaria por sorteio — o ruído é medido, não inventado, e a cura definitiva (normalizar commit e hashes antes do Brotli) fica para a R3b junto com a volta a 246.525 (faltam ~1,46 KB).

Recibos: `r3-final-js-budget.txt` (os 12 SHAs) e `r3-final-menu-chunks-depois.txt` (pedaços do `dist` do `gate:local`).

## 4. Provas (comando → resultado)

Tudo pelo PowerShell, com o Node 22.23.3 portátil, Postgres e Redis locais e a máquina quieta (o semáforo ficou com o corretor do começo ao fim; nenhum outro Chrome). O `gate:local` também com `WORKFLOW_LINT_DOCKER=1`. Os navegadores mediram o `apps/menu/dist` que o próprio `gate:local` construiu (etapa 46, SHA `8a4c7355`). Recibos `r3-final-*` nesta pasta, em LF e sem BOM.

| Comando | Resultado | Recibo |
|---|---|---|
| `pnpm gate:local -- --required` | **53/53** em 33,9 min, `exit=0`, rodada única. API 741 suítes e 10.621/10.621; lint da API `require-await` 285/285 e dívida 880; front 3.939/3.939; loja 1.464/1.464 (`JS total 247966 B`, entrada 92.670, entrada + pré-carregados 118.687); integração 145 suítes e 1.187/1.187; conta nova 40 invariantes | `r3-final-gate-local.txt` |
| `check-menu-browser-quality.mjs` (beta) | **PASS**: 10 percursos, 14 cenários PUB-03, 44 estados de mensagem; 11 superfícies e 0 violação; 0 obstruído | `r3-final-menu-browser-beta.{txt,json}` |
| `… --include-conditional-online-payment` | **PASS**: 18 percursos (Pix, cartão, cartão recusado na criação **e pelo emissor**, celular e desktop); `card-online`, `card-online-refused` e `card-online-declined` com `tokenRequests = 1`; 29 superfícies e 0 violação | `r3-final-menu-browser-online.{txt,json}` |
| `… --include-conditional-public-link` | **PASS**: 16 percursos (cupom aplicado, recusado e vale na entrega); 25 superfícies e 0 violação | `r3-final-menu-browser-public-link.{txt,json}` |
| `check-menu-browser-quality.mjs --only-message-states --message-shots=r3-final-shots/mensagens` | **PASS**: 16 estados, 44 medições (360 e 390, claro e escuro), 0 violação, 44 capturas | `r3-final-menu-message-states.{txt,json}`, `r3-final-shots/mensagens/` |
| `check-menu-payment-recovery.mjs` | **PASS**: Pix sem e com recarga, cartão com recarga; 1 pedido, 1 cobrança, `sameKey: true`, `tokenRequests: 1`, nova tentativa sem token | `r3-final-menu-payment-recovery.{txt,json}` |
| `check-menu-coupon-journey.mjs` | **PASS, 11/11**, incluindo `welcome-account-returning-no-popup` e `checkout-account-single-{desktop,mobile}` | `r3-final-menu-coupon-journey.{txt,json}` |
| `check-menu-deploy-recovery.mjs` | **PASS, 4/4** | `r3-final-menu-deploy-recovery.{txt,json}` |
| `check-courier-browser-quality.mjs` | **PASS** | `r3-final-courier-browser.{txt,json}` |
| `check-web-browser-quality.mjs --route=/app/settings` | **PASS** (`exit=0`): 7 tamanhos; `settings-storefront` com 177 estados e 0 falha; clique real em 29 cartões, 0 pulado | `r3-final-web-browser-settings.txt` |
| `check-web-browser-quality.mjs` inteiro, claro e `--theme=dark` (E13) | **0 falha de qualidade** nos dois temas. `exit=1` só pelas **25 regressões estruturais** que já existiam: as linhas são **idênticas, uma a uma**, às da integração da R3 (`r3-gate-web-browser-{light,dark}.txt`, `diff` vazio) e são as mesmas telas da R1+R2 e da base (`/app/settings`, `/app/settings/subscription`, `/app/delivery`, `visualAnchors` do `short`). Nenhuma nova; nenhuma baseline regravada por este corretor | `r3-final-web-browser-{light,dark}.txt` |
| `node --test services/synthetic-monitor/test/synthetic-monitor.test.mjs` | 24/24 | `r3-final-synthetic-monitor.txt` |
| JS total em 12 SHAs | 247.752–247.983 B | `r3-final-js-budget.txt`, `r3-final-menu-chunks-depois.txt` |
| Antes da prova, focados: API `jest src/payments src/public-store src/security src/rate-limit` | 139 suítes, 2.399/2.399 | — |

**A catraca da loja não foi regravada.** Só registrou melhoras (passos e mortos que caíram), que **não** foram gravadas. O `cart-eight-items/desktop` segue com `ctaBelowFold: 1`, que já é a baseline. O "drift" de LCP do `mobile-320-extreme-100-items-cart-8` é informativo (máquina), como nas rodadas anteriores.

## 5. INP (PUB-03, em ms; CLS 0 nos 42 cenários)

| Cenário | beta | online | link público | Mediana |
|---|---|---|---|---|
| `mobile-360-light` (X16) | 40 | 40 | 48 | **40** |
| `mobile-390-light` (X16) | 32 | 40 | 32 | **32** |
| `mobile-360-android-slow-cpu` | 64 | 56 | 64 | 64 |
| `mobile-320-extreme-100-items-cart-8` | 88 | 96 | 88 | 88 |

Na R1+R2 o X16 media 248–272 ms; na integração da R3, 40/40. Nenhum `PUB03_BUDGET` mudou e nenhuma baseline da loja foi regravada.

## 6. O que o dono precisa fazer

1. **Revisão de pagamento antes do merge.** Cobre o repino `bc11e70f… → fd4c53cf…` (m1, m2, B1 nas frases do emissor e na reserva), o campo novo `IntegrationAdapterError.httpStatus` e o motivo neutro da recusa automática do ticket. Todas as mudanças só podem **deixar de gravar FAILED** ou **trocar texto**; nenhuma cria cobrança.
2. **Agendamento ainda aceito pelo servidor (E2).** A loja e a aba não oferecem mais agendar, mas o servidor aceita `scheduledFor` (inclusive com a loja fechada) enquanto `publicScheduleEnabled` for `true` — e é `true` em 15 das 16 filiais. Recomendação: **48 h depois do deploy** (prazo das abas antigas), gravar `publicScheduleEnabled = false` nas filiais (dado de produção, com o dono) e, numa PR própria, trocar o padrão da coluna. A recusa com o interruptor desligado já é provada por `public-order-agendamento-v5.spec.ts` (400, nada criado). Até lá, vale conferir em leitura quantos pedidos com `scheduledFor` entraram depois do deploy.
3. **Texto livre da loja (E12).** O aviso da loja aceita até 200 caracteres e o banner é livre: a regra das duas linhas vale para o que o dono escreve. Manter o aviso em até ~80 caracteres até a aba ganhar contador com prévia a 360 px (R4).
4. **A frente "Sinapse desligada" (E13)** está no mesmo checkout (`AppShell.tsx`, `sinapse-launcher-yield`, baselines estruturais do painel). Declarar no corpo da PR ou separar. O painel inteiro foi medido de novo (§4).
5. **R3b**: faltam ~1,46 KB para 246.525 (primeiro alvo: o portal do motoboy, 34,7 KB); normalizar commit e hashes antes do Brotli; C7 (textos duplicados); m20 nas telas grandes da conta.
6. **R4** (fora dos blocos congelados, com revisor de pagamento): acompanhamento de pedido recusado por cartão sem "O prazo de pagamento terminou" (pede estado público novo ou mudar `schemas:paymentStatus`); `reason` no 402 para esconder "Usar outro cartão" na recusa por valor (UX m7, bloco `cobrarCartaoSeNecessario`); contador do aviso na aba.

## 7. Notas

- **Revisão de UX M2, posição do disco.** A revisão sugeria o canto inferior esquerdo; o selo "N no pedido" (`.shop-card__inorder`) mora ali quando o item está na sacola. O disco foi para o canto **superior** esquerdo: a medida pedida (coração × disco = 0 e fantasma dentro da foto) vale do mesmo jeito, e o selo não cobre as iniciais.
- **Revisão de UX m5 a 360 px.** Com as três condições, a 390 a linha cabe numa só (449 px); a 360 vira em duas, sempre entre condições, e o painel mede 465 px. O teto de 460 do m30 é o aceite "a 390×844" e ficou preso a essa largura no estado novo (`panelMaxAtWidth: 390`); a 360 o que reprova é a terceira linha.
- **Revisão de engenharia E10.** Os dublês de módulo não eram todos mortos: a entrada por senha (`PasswordLogin`, importada pelo `LoginScreen`) importa `api-customer` e o CAPTCHA, e o harness não carrega os originais. Ficaram módulos vazios, sem função nenhuma, mais o espião de `fetch`.
- **Pré-checagem.** Antes do `gate:local`, os três perfis da loja rodaram num build de rascunho da árvore final (`--dist=`), todos PASS; a primeira passada da guarda nova pegou só o painel de 465 px a 360 (nota acima).
- **CRLF.** Todos os arquivos tocados em LF; `git diff --check` limpo. Os recibos `.txt` saíram do PowerShell 5.1 e foram normalizados para LF e sem BOM.
- **Arquivos fora do produto** (scratchpad da sessão, `r3-fix/`): `jitter.mjs` do integrador, `chunks.mjs` (bytes por pedaço), `summ.mjs`, `nbsp.mjs`, `gate-local.ps1`, `browser-proof.ps1` e `web-full.ps1`.
- **Trava** devolvida no fim, sem Chrome vivo.
