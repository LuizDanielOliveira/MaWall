# Onda R0 — revisão de segurança (02/10/2026)

Revisor: agente de segurança, **só leitura** (nenhum arquivo do repositório foi alterado além deste relatório).
Árvore: `fix/loja-v5-r0` sobre `6a7196bd`, com as mudanças não commitadas dos agentes + integração (`git diff` / `git status` em `C:/Users/Luiz/Documents/GitHub/MaWall`).
Sondas executáveis em `scratchpad/r0-sec/` (`probe-trim.mjs`, `probe-xff.mjs`, `probe-trust.mjs`, `probe-cross.mjs`), rodadas com Node 22.23.3 portátil e `--experimental-transform-types` sobre cópias de `client-ip.ts`/`trust-proxy.ts`.

## Veredito

**Nenhum bloqueador para o merge do código.** Com as envs novas ausentes, nada abre: admissão do canário desligada, ponte de IP ignorada, lista de cupons anônima byte a byte igual.

**Dois achados *major* barram as mudanças de env** de §9 do `r0-gate.md`:
- **M1** barra a troca do `TRUST_PROXY`;
- **M2** barra a gravação do `STOREFRONT_CLIENT_IP_SECRET`.

Os demais são *minor*, com correção concreta.

| # | Sev. | Título | Barra |
|---|---|---|---|
| M1 | major | A prova proposta para `TRUST_PROXY=100.64.0.0/10` não detecta X-Forwarded-For forjável. A API é a única peça que confia na cadeia XFF, e em vários saltos | troca do `TRUST_PROXY` na Railway |
| M2 | major | O IP assinado da ponte vale em **toda** `/api/public/`, inclusive `POST /orders`, tentativas de cartão, OTP e cadastro. A ponte só fala por 5 rotas de auth | gravar `STOREFRONT_CLIENT_IP_SECRET` |
| m1 | minor | Segredo da ponte com espaços: o schema aceita, e o middleware usa uma chave HMAC de 2 bytes | idem M2 |
| m2 | minor | Preflight aceita qualquer CIDR público como `TRUST_PROXY` de produção (`100.0.0.0/8`, `0.0.0.0/1,128.0.0.0/1`) | idem M1 |
| m3 | minor | Admissão do canário usa lista **negativa** de pagamento (nega Pix e cartão online). Deveria ser lista positiva do que o robô manda | — |
| m4 | minor | Admissão recusada não deixa rastro no servidor, e a admitida não tem origem para auditoria | — |
| m5 | minor | Replay do cabeçalho da ponte entre réplicas e entre ambientes (a assinatura não amarra host) | — |
| m6 | minor | O relatório de integração cita uma conferência cruzada ponte × API que não existe no repositório | — |
| m7 | minor | Teste do XFF prova o Express, não a Railway: codifica a suposição "a borda anexa" | — |
| m8 | minor | `couponReason` no envio, para conta de **senha**, descreve o histórico do telefone **digitado** (de qualquer pessoa) | decisão do dono (§10.3) |
| m9 | minor | `/coupons` personaliza sem conferir `publicCustomerLoginEnabled` da filial (a cotação confere) | — |
| m10 | minor | Com o IP real, cliente IPv6 troca de balde a cada /128. Throttler e regra do 1º pedido não agregam /64 | — |
| m11 | minor | Janela entre o merge e o `TRUST_PROXY`: a regra de IP do 1º pedido fica desligada e o boas-vindas pode ser colhido trocando telefone | ordem de deploy |
| m12 | minor | A ponte confia no `X-Real-IP` de **qualquer** par privado (rede privada da Railway inclusa) e agora o assina para a API | — |

---

## 1. Admissão do canário (`antifraud/synthetic-monitor-admission.ts` + `public-store.controller.ts`)

### O que foi atacado e segurou

| Ataque | Resultado | Evidência |
|---|---|---|
| Outro slug com o segredo certo | `false`. Compara `store.slug` **resolvido** pelo guard, não a URL | `admits()`; caso `outra loja com o segredo certo` (spec unitário e de controller) |
| Segredo vazio, curto, errado ou de 1 char a menos | `false`, sem log | `synthetic-monitor-admission.spec.ts` it.each |
| Maiúsculas no cabeçalho | Node normaliza o nome em minúsculas | — |
| Cabeçalho duplicado | Vira `"a, b"` ou array: `typeof !== 'string'` ou hash diferente, então `false` | caso `cabecalho que nao e texto` |
| Pix/cartão online, pedido agendado | `false` antes do hash; o pedido segue para o captcha estrito | 5 casos `recusa IDENTICA a de quem nao mandou o cabecalho` |
| Pular algo além do captcha | Não acontece. O `verdict` só entra em `captchaAdmission`; exigência de conta, `@Throttle(5/10min)`, `attempts`, isca e idempotência seguem. Prova: `requireAccount: true` continua recusando `CUSTOMER_SESSION_REQUIRED` | `public-order-admissao-do-canario.spec.ts` |
| Tempo constante | SHA-256 dos dois lados + `timingSafeEqual` (32 B fixos). Os retornos antecipados (slug, online, agendado, tamanho > 512) não dependem do segredo | código |
| Segredo logado, ecoado ou devolvido | Não. Log `admitted` sem segredo; `admission_disabled` só nomeia a env; a recusa é o 400 de captcha de sempre; o setup guarda só o digest; `validateEnv` imprime `error.format()` (mensagens, sem valores). No monitor: só em memória, `redirect: "error"`, origem https obrigatória, nunca no journal nem no heartbeat | spec `ligada guarda so o digest`; monitor 24/24 |
| Env presente mas vazia | As duas vazias: desligada. Uma só: o boot reprova (`superRefine`) e o preflight reprova (`SYNTHETIC_MONITOR_ADMISSION_INVALID`) | spec `env schema` |
| Env curta | `min(32)` no schema reprova o boot. A admissão confere de novo ≥ 32 **bytes após `trim`** e desliga com `warn` | — |
| Env com espaços (`' '*40`, ou 30 espaços + 2 chars) | O schema aceita (conta crua). A admissão apara, vê < 32 e **desliga** (falha fechada). O canário fica vermelho com `CAPTCHA_REQUIRED` e um `warn`. Seguro; a inconsistência é tratada em m1 | código |
| Segredo igual a outro segredo da API | O boot reprova (JWT, cofre, token, sal, captcha) | spec it.each |

### m3 — lista negativa de meio de pagamento

`admits` recusa `onlinePayment` (só `PIX_ONLINE | CARD_ONLINE`) e `scheduled`. Todo o resto é admitido:
- `CARD_ON_DELIVERY`, `PIX_ON_DELIVERY`, `VOUCHER_ON_DELIVERY`;
- `fulfillment: TABLE`;
- **qualquer intenção online que vier a existir** (ex.: carteira), sem ninguém lembrar desta porta.

O robô manda **sempre** `fulfillment: "PICKUP"` + `paymentIntent: "CASH_ON_DELIVERY"` (`synthetic-monitor/src/core.mjs:138-139`, validado em `:365-366`).

**Correção:** trocar as duas flags por uma lista **positiva** no controller, passando a `admits` um único booleano `canaryShape`, verdadeiro só quando:
- `dto.fulfillment === 'PICKUP'`;
- `dto.paymentIntent === CASH_ON_DELIVERY`;
- `!dto.scheduledFor`, `!dto.card`, `!dto.tableToken`.

Acrescentar ao spec os casos `CARD_ON_DELIVERY`, `TABLE` e `DELIVERY`.

### m4 — admissão sem rastro de recusa e sem origem

- **Recusa:** um cabeçalho presente e recusado (segredo errado, outro slug) não gera **nenhum** log. A justificativa do código ("um erro novo ensinaria a quem testa segredos qual trava falhou") vale para a **resposta**, não para o log do servidor, que o atacante não vê. Hoje, adivinhação do segredo e segredo dessincronizado na rotação são invisíveis. O operador só vê `CAPTCHA_REQUIRED` no monitor e não sabe se o cabeçalho chegou.
- **Admissão:** o `synthetic_monitor.admitted` não tem atribuição de origem. O access log também só registra a classe do IP. Se o segredo vazar, a investigação não tem por onde começar.

**Correção:**
- com o cabeçalho presente e `admits` falso, `warn` `synthetic_monitor.admission_refused` com motivo fechado (`secret|slug|shape|disabled`), com amostragem ou teto;
- no `admitted`, acrescentar `sourceRef = pseudonymousOperationalRef(ip, LOG_PSEUDONYM_KEY)`, o mesmo mecanismo do `tenantRef` no interceptor. Continua sem IP em claro.

---

## 2. IP real do cliente (`security/client-ip.ts`, `customer-session-proxy.mjs`, `TRUST_PROXY`)

### M1 — a troca de `TRUST_PROXY` não tem prova capaz de reprovar

**O desenho atual:**
- A API passa a confiar na **cadeia XFF** atrás de `100.64.0.0/10`, e o Express (`proxy-addr`) caminha **vários** saltos enquanto estiverem na faixa.
- As outras duas peças da casa fazem o contrário, de propósito:
  - o `Caddyfile` usa `client_ip_headers X-Real-IP` com o comentário "evita que a cadeia X-Forwarded-For do edge vire o IP do rate limit";
  - a ponte usa `customerClientIp` (`X-Real-IP` de um par confiável, um salto só).

**A suposição que ninguém mediu:** a segurança da API depende de a borda da Railway **anexar** o cliente à direita do XFF. Se a borda repassar o XFF do cliente sem anexar, quem decide o `req.ip` é o cliente.

**A prova proposta não distingue os dois casos.** O §9 do `r0-gate.md` e o `docs/deploy-railway.md` propõem `clientIpKind=public` + `forwardedHops`. Medido (`probe-xff.mjs`, Express real, socket no papel da borda):

```
borda sobrescreve (cliente real) -> { ip: '187.180.162.21', kind: 'public', hops: 1 }
borda repassa XFF do cliente   -> { ip: '198.51.100.7', kind: 'public', hops: 1 }
```

Os dois logs são idênticos.

**Se a cadeia for forjável:**
- todo teto por IP vira escolha do cliente: pedido 5/10 min, `assertWithinAttempts` (a defesa contra teste de cartão), login, cadastro, verificação de OTP, cotação;
- quem forja enquadra a vítima, esgotando o balde do IP dela;
- quem forja pula a regra do 1º pedido por IP: XFF privado → `clientIpKindOf ≠ public` → `firstOrderIpHash = null`;
- a camada de IP do webhook do iFood cai, embora o HMAC ainda proteja.

**Correção (antes de gravar a env):**

1. **Tornar a sonda decisiva.** Em `ipRangeOf`, acrescentar a faixa `documentation`:
   - `192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`, `2001:db8::/32`;
   - `clientIpKindOf` devolve `documentation` para ela.
2. **Rodar a sonda na produção, depois da troca e antes de qualquer outra coisa:**
   - `curl -s -H 'X-Forwarded-For: 198.51.100.7' -H 'X-Real-IP: 198.51.100.8' https://<api>/api/public/v1/s/<slug>`;
   - exigir no `http.request.completed` desse `requestId`: `clientIpKind=public` (nunca `documentation`) **e** `forwardedHops=2`, o que prova que a borda anexou;
   - qualquer outro resultado: voltar para `127.0.0.1/32` na hora.
3. **Confiar num salto só,** como o Caddy e a ponte. Em produção, compilar a lista em função: `app.set('trust proxy', (addr, i) => i === 0 && list.check(addr))`. O `proxy-addr` passa o índice do salto. Assim nenhum endereço do XFF é pulado por estar na faixa, mesmo que uma origem interna da Railway apareça como `100.64.x`. Se a Railway tiver mesmo um salto interno a mais, a sonda mostra (`clientIpKind=private`) e a faixa entra medida.

### M2 — o cabeçalho assinado vale em toda `/api/public/`

**O que a ponte assina:** só as rotas da sua `ROUTE`:
- `auth/password/login`;
- `auth/password/register`;
- `auth/otp/verify`;
- `auth/session/refresh`;
- `auth/session/logout`.

**O que a API aceita:** `verifyStorefrontClientIp` aceita **qualquer** caminho com prefixo `/api/public/` (`PUBLIC_API_PREFIX`). Entram aí:
- `POST /orders`;
- as tentativas de cartão;
- envio de OTP (custo de SMS);
- `public/v1/signup`;
- carteira;
- RUM.

**Medido** (`probe-trim.mjs`): um cabeçalho forjado com a chave **em `POST /api/public/v1/s/design/orders` é aceito** (`req.ip = 203.0.113.9`).

**O que isso contradiz:** o próprio cabeçalho do arquivo diz que "o pior caso de um segredo vazado é alguém escolher em qual balde de teto cair — nunca pular captcha, pagamento ou sessão". Escolher o balde das tentativas de cartão é exatamente o que um testador de cartão precisa. E o segredo vive também no serviço `menu`, uma superfície maior.

**Correção:**
- Em `verifyStorefrontClientIp`, trocar o prefixo por uma lista **exata**, espelho da `ROUTE` da ponte: `^/api/public/v1/s/[a-z0-9][a-z0-9-]{1,48}[a-z0-9]/auth/(?:password/(?:login|register)|otp/verify|session/(?:refresh|logout))$`, mais `method === 'POST'`. Fora dela, `reason: 'route'`.
- No spec, mudar o caso `levado para OUTRA rota` para esperar `route` em `/orders`. Acrescentar `/auth/otp/request` (não proxiado) e `/signup`.

### m1 — segredo da ponte com espaços vira chave curta

- **API:** `storefrontClientIpMiddleware` faz `options.secret?.trim() || null` **sem** conferir o tamanho depois do `trim`. O schema (`optionalLongSecret = z.string().min(32)`) conta o valor cru.
- **Ponte:** apara e exige ≥ 32 antes de assinar. A ponte, então, não assina, enquanto a API aceita qualquer forjador.
- **Medido:** `' '.repeat(30) + 'ab'` → schema OK (`length 32`) → a API aceita uma assinatura feita com a chave `'ab'`.

**Correção:**
- no middleware: `const secret = trimmed && Buffer.byteLength(trimmed) >= 32 ? trimmed : null`, mais o log `client_ip_bridge.disabled`;
- no schema: `preprocess` com `trim` para `STOREFRONT_CLIENT_IP_SECRET` **e** `SYNTHETIC_MONITOR_ADMISSION_SECRET`. Assim a conta de tamanho e a comparação com os outros segredos (`includes`) são feitas sobre o valor que de fato é usado.

### m2 — o preflight aceita CIDR público como proxy confiável

Medido (`probe-trust.mjs`, `isValidProductionTrustProxy`):

```
"100.64.0.0/10" -> true    "100.0.0.0/8" -> true
"0.0.0.0/1,128.0.0.0/1" -> true    "::/1,8000::/1" -> true
```

- O `docs/deploy-railway.md` avisa em prosa "não use `100.0.0.0/8`", e a fala da Railway citada é "100.x". Só o gate segura esse erro, e hoje ele não segura.
- As duas metades `/1` equivalem a "confiar em todos".

**Correção:** em produção, cada entrada precisa estar **contida** em faixa não roteável:
- `127/8`, `10/8`, `172.16/12`, `192.168/16`, `100.64/10`, `169.254/16`;
- `::1`, `fc00::/7`, `fe80::/10`.

Fora disso, `TRUST_PROXY_INVALID`. Teste com os quatro valores acima.

### m5 — replay

O que a assinatura já cobre:
- método e caminho (não leva o cabeçalho para outra rota);
- janela de ±30 s;
- nonce de uso único, registrado **só depois** da assinatura.

Restam duas aberturas:
- **Réplicas.** O cache de nonces é por processo; com N réplicas, o mesmo cabeçalho capturado vale até N vezes em 30 s. Já está documentado e o impacto é baixo.
- **Ambientes.** O texto assinado não amarra host nem ambiente. Um cabeçalho capturado em `homologacao` vale em produção dentro da janela se o segredo for o mesmo.

**Correção:**
- incluir o host da API (`new URL(upstreamUrl).host` na ponte, `req.headers.host` na API) no texto assinado, como `v2`;
- ou, no mínimo, escrever em `deploy-railway.md`: "um segredo por ambiente, nunca compartilhado entre `homologacao` e `railway`".

### m12 — a ponte assina o `X-Real-IP` de qualquer par privado

- `edgePeers` (ponte) inclui RFC 1918, `fc00::/7` (rede privada da Railway) e loopback, além de `100.64/10`.
- **Antes,** o `X-Real-IP` assim aceito ia para a API, que o ignorava.
- **Agora,** vai **assinado**: qualquer serviço irmão no projeto da Railway que chame a ponte pela rede privada escolhe o IP do cliente na API.
- É risco de dentro de casa, e baixo.

**Correção:** só assinar quando o par estiver na faixa **medida** da borda (a mesma de M1). Para os demais pares privados, assinar o próprio par.

### O que segurou

| Ponto | Evidência |
|---|---|
| Sem segredo, o cabeçalho é ignorado. Com ele, o forjado, o velho, o de outro verbo e o repetido não mudam `req.ip`. O cabeçalho é apagado antes das rotas | `client-ip.spec.ts` |
| HMAC comparado em tempo constante (43 B fixos) | — |
| Lixo sem assinatura não ocupa o cache de nonces | — |
| O navegador não escolhe o IP: a ponte monta os cabeçalhos de saída do zero e ignora `x-storefront-client-ip` vindo do cliente | `customer-session-proxy.test.mjs` 9/9 |
| Ponte e API são compatíveis **hoje** | `probe-cross.mjs`: IPv4, IPv6 e `::ffff:` aceitos; o replay dá `replayed` |
| O throttler lê `req.ip` (`redis-throttler.storage.ts:265`), então o IP da ponte chega ao balde | — |
| O log de acesso publica só a classe e a faixa, nunca o IP | — |

---

## 3. Elegibilidade e motivo do cupom (oráculo, cache, conta de outra loja)

### O que segurou

| Ataque | Resultado | Evidência |
|---|---|---|
| Anônimo aprende mais que antes | Não. Na cotação sem conta, o caminho é o de antes: `reason: null`, sem ler conta nem ticket. No envio sem conta, o corpo do 422 é byte a byte igual. `QUOTE_STALE` só compara o que o próprio cliente mandou (código confirmado × token que ele recebeu) | `coupon-reason-for-account.spec.ts:437-460, 516` |
| Cupom não público explica o motivo | Não: a resposta é genérica com conta. Cupom de outra conta: genérico, sem ler a conta | idem `:372, :379, :527` |
| Conta de senha (telefone só declarado) consultando o histórico de terceiro **antes do envio** | Fechado. `phoneProven = passwordChangedAt === null`. O cadastro por senha grava `passwordChangedAt: now` (`store-customer-password.service.ts:132`). A coluna nasceu junto com `passwordHash` (`20261001000500_customer_password_auth`), então não existe conta de senha legada com nulo. A anonimização zera a coluna junto com `erasedAt` (filtrado). O spec prova que nenhuma contagem por telefone acontece | `:229` (args do `count` sem `customerPhone`) |
| Lista pessoal guardada em cache compartilhado | Não. Com `Authorization`: `private, no-store`, sem o ETag da lista anônima, `Vary: Authorization` somado ao `Vary: Origin`. Sem ele: a lista pública de antes, com o mesmo `Vary`. Medido pela pilha HTTP do Nest. A loja chama com `cache: 'no-store'` e **não tem service worker** (sem PWA no `apps/menu`) | `public-catalog-cupons-da-conta.spec.ts:308-343` |
| 304 trocando lista anônima por pessoal | Não: as respostas são distintas por `Vary`, e a pessoal não é armazenada. O ETag fraco automático do Express no corpo pessoal é inofensivo com `no-store` | — |
| Bearer de outra rede (tenant) | Recusado. `StoreCustomerSessionResolver.resolve` busca por `tenantId + tokenHash` e confere `session.tenantId` (`store-customer.guard.ts:105-119`). Bearer inválido vira visitante, nunca 401 | — |

### m8 — o motivo no envio fala do telefone digitado, não da conta

- Para conta de senha, `resolveForOrder` responde `couponReason: FIRST_ORDER_ONLY` (ou `PER_CUSTOMER_LIMIT`) com base no **telefone digitado no envio**, que pode ser de qualquer pessoa. O spec `coupon-reason-for-account.spec.ts:229-257` crava esse comportamento.
- O ganho de informação sobre o 422 genérico de antes é pequeno: com cupom válido, sacola acima do piso e conta e IP limpos, a recusa genérica já significava "este telefone tem histórico".
- Mesmo assim, o comentário de `COUPON_CUSTOMER_REASON` ("o que a resposta acrescenta é só a situação DA PRÓPRIA CONTA") não vale para telefone não provado.

**Decisão do dono** (`r0-gate.md` §10 item 3). As duas saídas:
- (a) manter, e corrigir o comentário;
- (b) com `!phoneProven`, explicar só a recusa derivada do histórico **da conta**, e genérica no resto. A tela já tem a saída "Remover cupom e fazer o pedido" para o genérico.

### m9 — `/coupons` não confere o login da filial

- A cotação (`quoteCustomer`) recusa a conta quando `branchSettings.publicCustomerLoginEnabled` é falso.
- `PublicCatalogController.optionalAccountId` confere só as capacidades de release.
- Uma sessão da mesma rede, vinda de filial irmã com login ligado, recebe elegibilidade numa filial cujo dono desligou o login.
- São dados da própria conta, então não há vazamento para terceiro, mas a regra fica divergente.

**Correção:** no `optionalAccountId`, ler `publicCustomerLoginEnabled` e devolver `null` se for falso. Isso mantém a lista anônima, e não a recusa.

---

## 4. Tetos de requisição nas rotas tocadas

- **Nenhum `@Throttle`, `@RateLimitFailClosed` ou `@SkipThrottle` mudou.** Medido com `git diff services/api/src | grep '^[-+].*(Throttle|RateLimit|SkipThrottle|limit:|ttl:)'`, sem linhas de decorator alteradas.
- Valores mantidos: `/coupons` 120/min, `/orders` 5/10 min, `/quote` e auth iguais.
- As 3 rotas do #405 registradas nos inventários (`session/refresh` 60/min, `session/logout` 30/min, `email/add` 5/h por IP + 3/h por conta + `@RequireCustomerSession`) **conferem com o controller** (`public-customer-password.controller.ts:74-134`): o repino só registra o que já existia.
- `/coupons` com Bearer custa até 4 leituras por chamada, dentro dos 120/min por IP.

### m10 — IPv6 por /128

Com o IP real, o `getTracker` (`req.ip` cru) e o `sourceIpHash` tratam cada /128 como uma pessoa. Um cliente IPv6 troca de endereço dentro do /64 à vontade, e assim escapa de:
- login, cadastro e verificação de OTP;
- pedido 5/10 min e `attempts`;
- regra de IP do 1º pedido.

O desenho é anterior a esta onda; o comentário em `create` já cita o /64. O efeito, porém, passa a ser real com o M1.

**Correção:** normalizar IPv6 para /64 no `getTracker` e em `hashIp` (só para a regra do 1º pedido). Conferir primeiro se a borda da Railway entrega cliente IPv6; se não entregar, registrar como não aplicável.

### m11 — janela de ordem de deploy

- **Enquanto o `TRUST_PROXY` não muda,** `req.ip` é o nó da borda (`100.64.x`, não público). Com isso, `firstOrderIpHash` é **sempre** `null` (`public-order.service.ts`, guarda da integração).
- **Efeito:** em loja que **não** exige conta, o boas-vindas pode ser colhido trocando o telefone digitado, que não é verificado.
- Antes, a regra acertava o alvo errado (o defeito X11). Agora fica desligada.

**Correção:** trocar o `TRUST_PROXY` (depois da sonda do M1) logo após o merge, ou registrar o risco aceito com data.

---

## 5. Testes tautológicos ou que não provam o que dizem

| Teste | Situação |
|---|---|
| `public-order-admissao-do-canario.spec.ts` | **Não é tautológico.** Com `verify → 'failed'`, se a admissão ignorasse Pix, cartão ou agendado, o veredito seria `passed` e `orders.create` seria chamado; o teste reprovaria |
| `coupon-reason-for-account.spec.ts` | Confere os **argumentos** do Prisma (sem `customerPhone`; contagens que não acontecem), não só a saída |
| `public-catalog-cupons-da-conta.spec.ts` | Passa pela pilha HTTP do Nest de verdade (`@Header` estático × `setHeader`, `Vary` somado ao CORS) |
| **m7** `client-ip.spec.ts:129` | Prova o **Express**, não a Railway: o caso "o proxy ANEXA o cliente" é a suposição não medida do M1 escrita como fato. Manter, mas renomear como suposição e apontar para a sonda de produção do M1 |
| **m6** conferência cruzada ponte × API | O `r0-gate.md` §2 afirma que a conferência com o `verifyStorefrontClientIp` **real** da API (aceita, replay, outra rota, IPv6) está em `customer-session-proxy.test.mjs`, 9/9. **Não está**: os dois lados reimplementam o contrato à mão (`contractSignature` na ponte; `signStorefrontClientIp` na API) e nenhum importa o outro. A compatibilidade **hoje** está provada só pela sonda fora do repo (`probe-cross.mjs`). Correção: um spec na API que faz `import()` dinâmico de `apps/menu/customer-session-proxy.mjs` (`signedClientIp`) e verifica com `verifyStorefrontClientIp` (aceito, replay, outra rota, IPv6, `::ffff:`). Corrigir também a frase do relatório |

---

## 6. Trilho de pagamento (conferido de passagem, regra do dono)

- `submit` da loja, HEAD × agora: **28 linhas acrescentadas, nenhuma removida** (`diff` dos blocos `[freeze:submit:*]`, 279 → 307 linhas).
  - O conteúdo bate com o pino comentado: guarda do cupom escolhido antes do journal, mais `confirmedCouponCode` só com `couponConfirmation` e cupom `applied`.
  - O comentário do pino diz "305 linhas"; o medido é 307 (cosmético).
- O repino da API (46 → 47 arquivos) tem o motivo escrito ao lado.
- Nada nesta onda muda o caminho de cobrança.

## Medições (comando → fim da saída)

```
# API, specs novos de segurança (Node 22.23.3)
npx jest src/antifraud/synthetic-monitor-admission.spec.ts src/public-store/public-order-admissao-do-canario.spec.ts \
  src/security/client-ip.spec.ts src/public-store/public-catalog-cupons-da-conta.spec.ts \
  src/public-store/confirmed-coupon.spec.ts src/coupons/coupon-reason-for-account.spec.ts
Test Suites: 6 passed, 6 total
Tests:       113 passed, 113 total

node --test services/synthetic-monitor/test/synthetic-monitor.test.mjs   # tests 24, pass 24, fail 0
node --test apps/menu/customer-session-proxy.test.mjs                   # tests 9,  pass 9,  fail 0

node --experimental-transform-types scratchpad/r0-sec/probe-trim.mjs
schema min(32) raw length ok = true
forged with 2-byte key on POST /orders -> req.ip = 203.0.113.9          # M2 + m1

node --experimental-transform-types scratchpad/r0-sec/probe-xff.mjs     # M1 (saída acima)
node --experimental-transform-types scratchpad/r0-sec/probe-trust.mjs   # m2 (saída acima)

node --experimental-transform-types scratchpad/r0-sec/probe-cross.mjs   # m6
187.180.162.21 -> {"status":"accepted","ip":"187.180.162.21"} | replay -> replayed
2804:14c:5b80:8000::1 -> {"status":"accepted","ip":"2804:14c:5b80:8000::1"} | replay -> replayed
::ffff:187.180.162.21 -> {"status":"accepted","ip":"187.180.162.21"} | replay -> replayed
```

## Ordem sugerida

1. **Antes do merge (barato, só código):**
   - M2: lista exata de rotas;
   - m1: `trim` + tamanho na API e no schema;
   - m2: o preflight recusa CIDR público;
   - m3: lista positiva do canário;
   - m6: spec cruzado ponte × API.
2. **Antes de gravar `TRUST_PROXY`:**
   - M1(1) e M1(3) no código: faixa `documentation` e confiança de um salto;
   - depois do deploy, a sonda M1(2) decide se a env fica ou volta.
3. **Antes de gravar `STOREFRONT_CLIENT_IP_SECRET`:**
   - M2 e m1 já mesclados;
   - segredo próprio por ambiente (m5).
4. **Sem pressa:** m4, m7, m8 (decisão do dono), m9, m10, m11, m12.
