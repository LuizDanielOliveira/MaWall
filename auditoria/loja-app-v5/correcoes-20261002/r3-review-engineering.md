# R3: revisão de engenharia e segurança (03/10/2026, ~03:10)

Revisor de engenharia e segurança da onda R3. Li o diff da árvore `fix/loja-v5-r3` sobre `8a4c7355` (R0 + R1/R2 mescladas), sem commit, com os agentes A, B e C, o polimento das duas linhas e o P0 do cartão. Não mexi em código e não abri navegador. Rodei só testes focados e uma medição de bytes em prioridade ociosa, porque o semáforo estava com `admin-sinapse-off`.

**Veredito: nenhum bloqueador.**
- 2 achados **major**, que se corrigem ou se aceitam por escrito antes do merge:
  - a linha do teto de JS;
  - o agendamento, que continua vivo no servidor sem chave para desligar.
- 12 achados **minor**, que podem ir para a R3b.

O balde IPv6 /64 está correto, e os 172 casos dos specs passam. O corte do CSS morto não tirou nenhum seletor vivo; conferi seletor por seletor, os keyframes e as variáveis CSS. O corte no `DoneScreen` não perdeu nenhuma responsabilidade.

---

## 1. Achados

### MAJOR

**E1. A linha do teto ficou 637 B acima do medido, contra a decisão D-R3-3 ("+0, nunca sobe").**
- `apps/menu/performance-budget.test.mjs:155` diz `totalJs: 248_612`.
- Medi o `dist` atual, construído às 02:50. Nenhuma fonte de produto mudou depois dele; só dois testes. Método: Brotli q11, a mesma soma do teste. Resultado:
  - JS total: **247.975 B**;
  - entrada: 92.638 B;
  - CSS: 54.913 B.
- O recibo do polimento (`r3-polish.md` §5) dá o mesmo número.
- Se a linha entrar assim, a R3 reabre 637 B de dívida que o dono mandou fechar.
- O comentário também está desatualizado:
  - ele cita "252.333 → 248.612 (−3.721)";
  - o recibo da R1+R2 diz 252.161, e o plano diz 253.218.
- **Correção (integrador):** trocar para `totalJs: <medido da etapa 47 no SHA final>`, hoje 247.975. Reescrever o comentário com os números finais e o nome do recibo (`r3-gate-local.txt`/`r3-gate-menu-chunks-depois.txt`).
- **Aviso:** com margem zero, os ±200 B de variação do Brotli nos nomes dos pedaços passam para a próxima PR. Isso fica escrito no comentário, como manda a D-R3-3. Não é motivo para deixar folga.
- Opcional, na mesma linha de raciocínio: a catraca da entrada continua em 93.715, com 92.638 medido (1.077 B de folga). O dono não decidiu sobre ela. Fica como sugestão para a R3b.

**E2. Agendamento: a tela e a chave saíram, mas o servidor continua aceitando, e o dono perdeu o interruptor.**
- **O que saiu.** `AgendadosPanel.tsx` e `AvancadoCards.tsx` não têm mais a chave `scheduleEnabled`, e `StorefrontScheduleBlock` perdeu a parte `scheduling`.
- **O que diz a aba agora:** "A loja não oferece pedido agendado".
- **O que o servidor faz.** Ele ainda aceita `scheduledFor`, inclusive com a loja **fechada**: `canScheduleFromClosedStore` e a regra datada em `public-order.service.ts`. O padrão continua ligado:
  - `storefront-vitrine.ts:355`: `enabled: settings.publicScheduleEnabled ?? true`;
  - `storefront-admin.service.ts:571`: `?? true`;
  - o adendo do plano registra a chave ligada em 15 de 16 filiais.
- **O resultado.** Uma chamada direta à API, ou uma aba antiga aberta durante o deploy, cria um pedido agendado:
  - pode ser pago por Pix online;
  - pode cair com a loja fechada;
  - entra numa fila que o dono acredita desligada.
- Agora nenhuma tela desliga isso. Antecedência, horizonte e capacidade por faixa também sumiram da vista.
- **Correção recomendada (decisão do dono, sem remover o código do servidor):**
  1. Depois de 48 h do deploy (o prazo das abas antigas), gravar `publicScheduleEnabled=false` nas 16 filiais e trocar os dois `?? true` por `?? false`. O servidor continua sabendo agendar; só passa a recusar por padrão.
  2. Ou manter no Diagnóstico uma linha só de leitura, "Servidor aceita pedido agendado: Ligado", com o interruptor.
- **Prova:**
  - spec do `public-order.service`: com a chave `false`, um `POST` com `scheduledFor` dá 4xx;
  - consulta de quantos pedidos com `scheduledFor` entraram depois do deploy (leitura só).

### MINOR

**E3. O /64 é o piso, não o teto: quem tem um bloco maior ainda gira o endereço.** (`services/api/src/security/client-ip.ts:456`)
- O /64 resolve o caso que motivou a mudança: o aparelho móvel girando o endereço temporário. Medido nos specs: throttler, guarda de tentativas, cupom de 1º pedido e senha.
- Mas um /48 do tunnelbroker (gratuito) dá 65.536 baldes, e uma delegação doméstica /56 dá 256.
- O comentário do código descarta o /56 e o /48 como teto, e está certo: juntaria vizinhos.
- **Correção:**
  - segundo nível, mais largo, só nos tetos que protegem dinheiro: tentativas de cartão `pcka:`, o `admit` da senha (30/h) e o pedido. Algo como `ipBucketOf` com `/48` e teto 8 a 16 vezes maior;
  - ou registrar no comentário que esse é um risco residual aceito.
- O campo `clientIpFamily` (v4/v6) que entrou no log mede o tamanho do problema antes de decidir.

**E4. O comentário da trilha de auditoria afirma um cruzamento que não existe.** (`store-customer-password.service.ts:569-571`)
- Os três hashes são construções diferentes, com sais diferentes:
  - o `ipHash` da auditoria é `HMAC(PUBLIC_STORE_IP_HASH_SALT, branchId:balde).slice(0,32)`;
  - o `sourceIpHash` do pedido é `sha256(keyring.current:branchId:balde)`;
  - o dos tetos é `sha256(sal:branchId:balde)`.
- Nunca casam byte a byte. A frase "a trilha cruza com o hash do pedido e dos tetos" é falsa.
- Trocar o IP pelo balde aqui também não traz ganho de segurança, só perde precisão forense na trilha da equipe.
- **Correção:** voltar a `${store.branchId}:${ip}` na trilha, ou manter o balde e corrigir o comentário: "mesmo balde dos tetos, hash próprio; não cruza".

**E5. A janela do histórico IPv6 está datada pelo dia de hoje, não pelo deploy.** (`client-ip.ts:451`)
- O comentário diz "no máximo ~1 dia". Isso só vale se a R3 entrar no ar até 03/10.
- Também passa a mudar de chave o IPv4 **mapeado** (`::ffff:a.b.c.d` → `a.b.c.d`), não só o IPv6. É inofensivo: com proxy confiável, o XFF da borda vem em IPv4 puro. Mas contradiz o "IPv4 igual a antes".
- **Correção:** escrever "de 02/10 08:15 até o deploy desta mudança" e "IPv4 mapeado passa a contar como o IPv4".

**E6. Resto do SMS no cliente: o transporte por cookie ainda aceita `otp/verify`.**
- Em `apps/menu/src/customer-session-request.ts:13`, a lista de rotas permitidas ainda tem `otp\/verify`. Ninguém mais chama essa rota: `requestOtp/verifyOtp` saíram de `api-customer.ts`.
- É a única porta que manda cookie de sessão. Lista permitida tem de ser mínima.
- **Correção:** tirar `|otp\/verify` da expressão e acrescentar o caso `customerSessionRequest('/s/x/auth/otp/verify', {method:'POST'})` que rejeita com `customer:session-route` em `customer-api.test.ts`.

**E7. As rotas OTP do servidor seguem vivas atrás de uma variável de nome genérico.**
- `public-customer.controller.ts:163,201` usam `@RequireReleaseCapability('PUBLIC_CUSTOMER_LOGIN')`.
- Em produção está `false`, então dão 404, que é o certo para esta onda.
- O risco é de configuração. Alguém liga `PUBLIC_CUSTOMER_LOGIN=true` achando que é "a conta do cliente": o plano mesmo chama a variável de "gate da conta". Aí uma rota que **envia SMS** abre sem nenhuma tela que a use.
- Atenuante: o captcha estrito continua na frente.
- **Correção:** no preflight (`production-deploy-preflight.ts`), recusar ou avisar `PUBLIC_CUSTOMER_LOGIN=true` enquanto não houver cliente OTP. Ou mudar as duas rotas para uma capacidade própria e sempre desligada, até a remoção do servidor.

**E8. "Explica a recusa uma vez por transação" vale por montagem, não por transação.** (`CheckoutScreen.tsx:862-872`)
- A marca `explainedRejection` é `useRef` dentro do `CheckoutScreen`.
- A transação recusada vive no App durante toda a aba: `writeOrderTransaction` não grava `rejected`, mas o estado em memória fica.
- O teste (`checkout-experience.behavior.test.ts:507`) só prova o caso do re-render.
- Cenário que repete a recusa:
  1. o cartão é recusado;
  2. a pessoa fecha a recusa e volta à sacola;
  3. ela volta ao checkout;
  4. o componente remonta e o bloco "Não foi possível pagar com cartão" aparece **de novo**, com a frase genérica, sem nenhum envio novo.
- **Correção:** subir a marca para o App, por exemplo com `onRejectionExplained(id)`, que zera o `rejectedTransaction` repassado, ou com a marca guardada no App ao lado de `transaction`.
- **Prova:** montar, reconhecer, desmontar e remontar com o mesmo `rejectedTransaction`. Nada deve aparecer.

**E9. Comportamento novo provado só por expressão regular no fonte.**
- Três pontos:
  - **A rota do acompanhamento.** O teste `pix-resume-contract.test.mjs` ("código pagável em mãos sempre abre a tela do Pix") prende a **grafia exata** da expressão de `App.tsx:2691`. Uma reescrita equivalente reprova, e uma errada com a mesma grafia passa.
  - **A ligação do pop-up no App.** Esperar `accountLoading`, marcar como visto só em `used`, e `unknown` poupar só a visita: nada disso tem teste de comportamento. Só o `welcomeCouponVerdict` isolado tem, e o percurso de navegador `welcome-account-returning-no-popup`.
  - **O `canOrder` sem agendamento:** em `scheduled-order.behavior.test.ts`, só por expressão regular.
- A rota do acompanhamento é o caminho do Pix pago. Ela merece uma matriz de comportamento.
- **Correção:** extrair `doneViewFor(view): "rate" | "pix" | "tracking"` como função pura e testar a matriz:
  - Pix pendente com código → `pix`;
  - status `null` com código → `pix`;
  - cartão em qualquer estado → `tracking`;
  - `PAID`, `EXPIRED` e `REFUND*` → `tracking`;
  - desfecho ruim com Pix pendente → `pix`, como hoje.
- Mesmo tratamento para a decisão do pop-up (`welcomeDecision(accountLoading, verdict)`).

**E10. Dublês mortos no teste do SMS.** (`customer-account.behavior.test.ts:24,39`)
- O teste injeta `requestOtp`, `verifyOtp` e `CaptchaDialog` num módulo que não importa mais nenhum dos três. Esses dublês nunca podem ser chamados.
- O "nenhuma chamada de rede" do título fica provado só pela ausência das funções.
- A parte que importa discrimina, e é boa: sem `customerOtpLogin`, a tela antiga mostraria "Receber código por SMS" e a nova não mostra.
- **Correção:** trocar os dublês por um espião de `globalThis.fetch` que exige zero requisições, e apagar o dublê do `CaptchaDialog`.

**E11. Gate órfão editado e quebrado.**
- `scripts/check-menu-mobile-operations.mjs` ganhou uma frase nova na R3 (linha 390). Mas a linha 333 toca `.shop-co__consent` sem condição, e essa classe não existe no produto, nem na base `8a4c7355`. O roteiro não passa daí.
- Nenhum runner o chama: `gate:local`, `package.json` e os outros roteiros não o citam.
- Há ainda um seletor sem efeito: `check-menu-browser-quality.mjs:5029` lista `.shop-co__toggle`, que não existe mais.
- **Correção:** apagar o roteiro órfão, ou tornar o toque condicional como nos irmãos (`if (await session.visible(...))`) e ligá-lo a algum runner. Tirar `.shop-co__toggle` da lista.

**E12. A regra das duas linhas é medida no texto da fixture, mas o texto real vem do cadastro.**
- `messageLinesProbe` mede as frases da loja e da fixture.
- Em produção, os campos livres do dono podem passar de 2 linhas a 360 px, e nada impede:
  - o aviso da loja, `notice`, aceita até 200 caracteres (`update-storefront.dto.ts:337`), o que dá de 4 a 5 linhas no `.shop-home-aviso`;
  - o texto do banner, a manchete do cupom e o rótulo da filial também são livres.
- **Correção:**
  - `@MaxLength(80)` no `notice`, com contador na aba;
  - ou `line-clamp: 2` com reticência em `.shop-home-aviso p` e `.shop-banner__copy`.
- A regra do dono ("até 2 linhas no máximo") vale para a loja no ar, não só para o gate.

**E13. Escopo misturado na mesma árvore.**
- O diff traz, junto com a R3, o "Pergunte à Sinapse" desligado:
  - `apps/web` (`AppShell.tsx`, `sinapse-launcher-yield` apagado);
  - CSS de KDS, Entregas e `operations-shell-v2`;
  - mudanças no `check-web-browser-quality.mjs`.
- Não é do plano R3.
- O código parece correto (`SINAPSE_FLOATING_LAUNCHER = false`, consulta `brainInitiative` desligada junto), e o gate ganhou a guarda "o botão voltou".
- **Correção:** separar numa PR própria, ou declarar no corpo da PR da R3. Nos dois casos, o integrador roda `check-web-browser-quality` (claro e escuro) e os testes do `apps/web` na prova final.

**E14. Texto fora do dicionário (m20 de volta).**
- `HomeContent.tsx:18` monta "hoje", "amanhã" e "às" em português literal.
- O `replace(/-feira$/, "")` depende da grafia do `Intl` em pt-BR.
- **Correção:** levar para `t.menu.closedOpens` e afins, com o dia curto vindo do dicionário.

### Informativo (sem ação na R3)

- **A9 (extrair do `App.tsx`) não foi feito.** O `App.tsx` foi de 3.155 para 3.180 linhas, e o m18 segue aberto. Conferi as mudanças da R3 dentro do App:
  - **`selectTable`:** as dependências trocaram `store` por `tableOffered`, e o corpo não lê mais `store`. Sem closure velha.
  - **Efeito do pop-up:** `account?.token`, `accountLoading` e `store?.welcomeCoupon` estão nas dependências. O `cancelled` cobre a troca no meio da consulta.
  - **`dismissWelcome`:** o rAF só foca o h1 se o foco caiu no `body`.
  - **Efeito da mesa com `store === null`:** o booleano vira uma vez e não entra em laço.
  - **`rejectedTransaction`:** é objeto novo a cada render, mas o efeito depende de `rejectedId` (texto). Sem laço.
- **P0 do cartão** (`payment-charges.service.ts`). Para o revisor de pagamento, que é dono do tema:
  - O desenho de dois fatos está certo: 4xx não retentável com todas as causas na tabela fechada, mais `findChargeByReference` vazio, mais escrita CAS.
  - O que sobra: a busca do Mercado Pago por `external_reference` é eventualmente consistente, então um pagamento criado segundos antes pode não aparecer. O risco é baixo, porque a mesma chave de idempotência devolveria a resposta original e não um 400. Vale uma linha no comentário.
  - O spec novo e o `cartao-online-no-link` passam (66/66 com os de conta e ponte).

---

## 2. Os pontos atacados

### 2.1 IPv6 /64 (`client-ip.ts`, 6 pontos de uso)

**Pontos convertidos:**
- `getTracker` do throttler global;
- `attemptKey` (tentativas de cartão);
- `hashPublicStoreIp` (OTP);
- `hashIp` (pedido e 1º pedido);
- `admit` da senha (30/h);
- trilha da auditoria.

**Pontos que ficam com o IP cru, de propósito:**
- `captcha.verify(remoteip)`, `buyerIp` do Mercado Pago e lista do iFood: precisam do endereço real;
- pseudônimos do cadastro: auditoria, não teto.

Nenhum outro teto por IP na API ficou sem balde. Conferi todos os `@Ip()` e todo `req.ip`.

**Desvio, colisão e IPv4 mapeado:**
- **IPv4:** o próprio texto. O hash é idêntico ao de antes; o spec prova `sha256('sal:filial-1:203.0.113.7')`.
- **IPv4 mapeado:** as formas `::ffff:a.b.c.d`, `::FFFF:` e hexadecimal `::ffff:bbb4:a215` viram o IPv4.
- **IPv6:** qualquer grafia vira o mesmo `/64` normalizado. Não há colisão entre famílias (`::/64` ≠ ponto decimal ≠ `unknown`).
- **Formas que colapsam num balde só** (todas em `0:0:0:0::/64`, ou `64:ff9b:0:0::/64` no caso do NAT64): NAT64, Teredo, IPv4-compatível e loopback.
  - Não são alcançáveis como `req.ip` público. A borda escreve o IP do par TCP, e a ponte valida com `isIP`.
  - Vale uma linha no comentário.
- **`unknown`:** é balde único para o que não se lê, como antes. O atacante não consegue induzi-lo: com `TRUST_PROXY` o `proxy-addr` para no primeiro salto não confiável, que é o da borda.

**O hash do 1º pedido muda de sentido:**
- Para IPv6 ele passa a significar "linha" (/64), o mesmo que o IPv4 atrás de NAT doméstico já significava.
- O histórico /128 deixa de casar (ver E5).
- O `repeatFromSender` da caixa de entrada passa a contar por /64.
- Não há `@@unique` em `sourceIpHash` no Prisma, então não há risco de violação.

**Specs:** `client-ip`, `redis-throttler.storage`, `account-rate-limit.tracker`, `checkout-attempt-guard`, `store-customer-password.ip-bucket` (novo), `public-order-cupom` (2º "1º pedido" no mesmo /64 recusado, /64 vizinho aceito) e `payment-rail-freeze`.
- **Resultado: 7 suítes, 172/172.**
- São todos de comportamento; nenhum é tautológico.

### 2.2 Corte no `DoneScreen`

- O render antigo já tinha saído na R1+R2: a base exige `renderView`.
- A R3 tirou o copia-e-cola duplicado do cartão de pagamento (`payHowTo`, botão, QR, relógio, `formatCountdown`) e trocou a escolha de tela no App.
- **Conferido:**
  - o `pixCode` só existe com `paymentNote === null` (`paymentNoteFor`: não é cartão, não está pago, nem estornado, nem com desfecho ruim pendente, tem `charge` e não está vencido);
  - por isso a nova `pixCode !== null || (PIX && (awaiting || PENDING))` só difere da antiga no caso `paymentStatus === null` com código em mãos e sem `awaitingPayment`. Antes esse caso caía no `TrackingScreen` com o bloco que saiu; agora vai para a `PixScreen`. É coerente com o corte;
  - a `PixScreen` desenha o relógio a partir de `view.secondsLeft` e cai em `paymentContent` sem código.
- **Nada se perdeu.** Continuam no `DoneScreen` o polling (`TRACK_INTERVAL_MS` com recuo), o `visibilitychange`, o `copyText`/`navigator.share` do link e o `document.title`.
- As chaves `payHowTo`/`payExpiresIn`/`payCopy` saíram do `strings.ts`. As que ficaram (`payCopied`, `payCopyFailed`, `payQrAlt`) são lidas.

### 2.3 Remoção do SMS/OTP

- **Na loja:**
  - `VerifiedLogin`, `requestOtp/verifyOtp` e `CaptchaDialog` saíram do pedaço `LoginScreen` (5.737 → 4.980 B);
  - a loja e o servidor espelham "só a senha conta" (`customerLoginAvailable` e `public-response-schemas`), com spec dos dois lados.
- **Na aba:** o painel `sms`, o cartão, o link, o ícone, o índice e as frases saíram, e não sobrou referência pendurada.
- **Restos:** E6 (a lista de rotas do cookie) e E7 (rotas do servidor atrás de uma variável genérica).
- `customerOtpLogin` segue na carga pública e na lista do schema. Está certo: o servidor ainda manda o campo, e tirá-lo do schema derrubaria a loja.

### 2.4 CSS morto

Roteiros em `scratchpad/rev-eng/` (`dead-css.mjs`, `live-selectors.mjs`):
- **178 nomes de classe removidos.** Para cada **seletor** removido cujas classes ainda existem no TSX, procurei o mesmo seletor nas folhas atuais. Os 15 casos são todos reescrita intencional:
  - m34: `.shop [tabindex]:focus-visible`;
  - aviso de fechada (`.shop-home-aviso.*`), pop-up (`.shop-welcome__ticket > div`) e números de bloco (`::before` → contador);
  - classes de estado que o TSX nunca põe: `.shop-note.is-stale/.is-action` e `.shop-cardpay__status.is-ok`. O teste do cartão afirma `is-ok` ausente.
- **Keyframes:** 0 animação apontando para keyframe inexistente.
- **Variáveis CSS:** 0 variável usada que perdeu a definição.
- **Classes dinâmicas:** `is-${state}` (`is-stale`, `is-arrival`, `is-reject`) não vêm de nenhum template vivo para os seletores removidos.
- `css-cascade.test.mjs` passou.
- Os seletores removidos que os gates ainda citam (`.shop-co__consent`, `.shop-co__toggle`) já estavam mortos na base. Ver E11.

### 2.5 Bytes e teto

- **Medição própria do `dist` das 02:50** (Brotli q11, a mesma soma):

  | Grandeza | Bytes |
  |---|---|
  | JS total | **247.975** |
  | Entrada | 92.638 |
  | CSS | 54.913 |

- **Maiores pedaços:**

  | Pedaço | Bytes |
  |---|---|
  | `courier` | 34.666 |
  | `store-core` | 25.921 |
  | `AccountScreen` | 11.033 (+425 sobre a R1+R2: frases do m20 mudaram de lugar) |
  | `CheckoutScreen` | 10.512 |
  | `CardPaymentForm` | 7.587 |
  | `LoginScreen` | 4.980 |
  | `DoneScreen` | 3.894 |

- Faltam **1.450 B** para 246.525. O caminho é a R3b.
- A linha do teto está em E1.

### 2.6 Testes tautológicos

- **Corrigido pela própria R3:** o `dictionary-keys.test.mjs` afirmava a ausência de `tablePending`, uma chave que não existia. Conferi que as quatro chaves novas (`tableClosed`, `proofRequired`, `addressSaveFailed`, `geoError`) existem em `ta` e são lidas no pedaço de entrada.
- **Sobram:** E9 (expressão regular no lugar de comportamento) e E10 (dublês mortos).
- **Frágil:** `pub03-contract.test.mjs:251` reprova se a palavra "children" aparecer em qualquer lugar do `StoreInfoDrawer.tsx`, até num comentário. Melhor afirmar a falta da prop no tipo.

---

## 3. O que rodei

**Testes do cardápio** (`node --test`, Node 22.23.3), todos verdes:
- `payment-rail-freeze`, `pub03-contract`, `pix-resume-contract`, `public-response-schemas`, `css-cascade`: 54/54;
- `customer-account`, `customer-api`, `welcome-account`, `table-tab-proof`, `scheduled-order`, `paid-seal`, `schedule`, `receipt-progress`, `refund-pending`, `3ds-challenge-origin` e `payment-rail-freeze`: 84/84.

**Specs da API** (`jest --runInBand`), todos verdes:
- IPv6 e congelamento: 7 suítes, 172/172;
- `card-creation-refusal`, `cartao-online-no-link`, `store-account-requirement` e `client-ip.bridge-contract`: 4 suítes, 66/66.

**Bytes:** `scratchpad/rev-eng/measure-js.mjs` em prioridade ociosa, sem navegador, enquanto `admin-sinapse-off` estava com o semáforo.

**Final de linha:** tudo LF. Conferido com `git ls-files --eol`: arquivos modificados `w/lf` e os três novos sem CR.

**O congelamento:**
- `payment-rail-freeze.test.mjs` da loja: verde **sem novo pino**.
- `payment-rail-freeze.spec.ts` da API: novo pino **só** no manifesto de `payments/`, pelo P0 e com o motivo ao lado, como o adendo manda. Pede revisão de pagamento antes do merge.
